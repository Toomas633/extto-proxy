const crypto = require("node:crypto");

const { getCache, magnetCache, setLimitedCache } = require("./cache");
const { config, normalizeBaseUrl } = require("./config");
const { send } = require("./http");
const { log, warn } = require("./log");
const { decodeEntities, pick } = require("./text");
const {
  REQUEST_TIMEOUT_MS,
  UpstreamChallengeError,
  fetchSolvedPage,
  fetchUpstreamPage,
  formatFetchError,
  isUpstreamChallenge,
} = require("./upstream");

const MAGNET_AJAX_PATH = "/ajax/getTorrentMagnet.php";
const MAGNET_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MAGNET_CACHE_ITEMS = 5000;

function parseMagnetJson(text) {
  const body = pick(/<pre>([\s\S]*?)<\/pre>/, text) || text;
  return JSON.parse(body);
}

async function postMagnetDirect({
  id,
  ts,
  hmac,
  csrf,
  referer,
  cookies,
  userAgent,
}) {
  const postData = new URLSearchParams({
    torrent_id: id,
    action: "get_magnet",
    timestamp: ts,
    hmac,
    sessid: csrf,
  }).toString();

  const ajaxUrl = normalizeBaseUrl(config.baseUrl) + MAGNET_AJAX_PATH;
  const timeoutMs = REQUEST_TIMEOUT_MS;

  let r;
  try {
    r = await fetch(ajaxUrl, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        "x-requested-with": "XMLHttpRequest",
        referer: referer,
        origin: normalizeBaseUrl(config.baseUrl),
        accept: "application/json, text/javascript, */*; q=0.01",
        ...(cookies && { cookie: cookies }),
        ...(userAgent && { "user-agent": userAgent }),
      },
      body: postData,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw formatFetchError("Magnet AJAX request failed", ajaxUrl, e);
  }

  if (isUpstreamChallenge(r)) {
    await r.body?.cancel();
    throw new UpstreamChallengeError(
      `Upstream magnet POST challenged: HTTP ${r.status}`,
    );
  }
  const text = await r.text();

  let json;
  try {
    json = parseMagnetJson(text);
  } catch {
    throw new Error(
      "magnet ajax bad JSON: HTTP " + r.status + " " + text.slice(0, 300),
    );
  }

  if (!r.ok) {
    throw new Error("magnet ajax HTTP " + r.status + ": " + text.slice(0, 300));
  }

  return json;
}

function extractDetailTokens(page) {
  const html = String(page || "");
  const pageToken = pick(/window\.pageToken\s*=\s*['"]([^'"]+)['"]/, html);
  const csrf =
    pick(/window\.csrfToken\s*=\s*['"]([^'"]+)['"]/, html) ||
    pick(
      /<meta[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i,
      html,
    ) ||
    pick(
      /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i,
      html,
    );
  const rawInline = pick(
    /href=["'](magnet:\?xt=urn:btih:[^"'\s<>]+)["']/i,
    html,
  );
  const inlineMagnet = rawInline ? decodeEntities(rawInline) : "";

  return { pageToken, csrf, inlineMagnet };
}

function extractAjaxMagnet(json) {
  if (!json || typeof json !== "object") {
    throw new Error("magnet failed");
  }

  const rawMagnet = String(json.magnet || json.url || "").trim();
  if (json.success === false || !rawMagnet) {
    throw new Error(json.error || "magnet failed");
  }

  return normalizeMagnet(rawMagnet);
}

function solverCookieHeader(solution, target) {
  const cookies = Array.isArray(solution.cookies) ? solution.cookies : [];
  return cookies
    .filter((cookie) => solverCookieMatches(cookie, target))
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
}

function solverCookieMatches(cookie, target) {
  const domain = String(cookie?.domain ?? "").toLowerCase();
  const path = cookie?.path;
  const matchesDomain = domain.startsWith(".")
    ? target.hostname === domain.slice(1) || target.hostname.endsWith(domain)
    : target.hostname === domain;
  if (!matchesDomain || typeof path !== "string" || !path.startsWith("/"))
    return false;
  const prefix = path.endsWith("/") ? path : `${path}/`;
  return (
    (target.pathname === path || target.pathname.startsWith(prefix)) &&
    (!cookie.secure || target.protocol === "https:") &&
    typeof cookie.name === "string" &&
    /^[\w!#$%&'*+.^`|~-]+$/.test(cookie.name) &&
    typeof cookie.value === "string" &&
    /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/.test(cookie.value)
  );
}

async function resolvePageMagnet(page, url, id) {
  const { pageToken, csrf, inlineMagnet } = extractDetailTokens(page.html);

  if (!pageToken || !csrf) {
    if (inlineMagnet) {
      return normalizeMagnet(inlineMagnet);
    }
    throw new Error("token parse failed");
  }

  if (new URL(page.url).origin !== new URL(url).origin) {
    throw new Error("Upstream detail page redirected to a different origin");
  }

  const cookies = page.solution
    ? solverCookieHeader(
        page.solution,
        new URL(normalizeBaseUrl(config.baseUrl) + MAGNET_AJAX_PATH),
      )
    : page.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";", 1)[0])
        .join("; ");
  const userAgent = page.solution?.userAgent;
  const ts = Math.floor(Date.now() / 1000).toString();

  const hmac = crypto
    .createHash("sha256")
    .update(`${id}|${ts}|${pageToken}`)
    .digest("hex");

  const json = await postMagnetDirect({
    id,
    ts,
    hmac,
    csrf,
    referer: page.url,
    cookies,
    userAgent,
  });

  return extractAjaxMagnet(json);
}

async function fetchMagnet(relPath, id) {
  const url = normalizeBaseUrl(config.baseUrl) + relPath;
  const page = await fetchUpstreamPage(url);
  try {
    return await resolvePageMagnet(page, url, id);
  } catch (e) {
    if (
      !(e instanceof UpstreamChallengeError) ||
      !config.solverUrl ||
      page.solution
    ) {
      throw e;
    }
    return resolvePageMagnet(await fetchSolvedPage(url), url, id);
  }
}

function normalizeMagnet(value) {
  if (typeof value !== "string") {
    throw new TypeError("invalid magnet: expected string");
  }

  // 1. Strip control characters (CR, LF, null byte, del, etc.) and trim outer whitespace
  let magnet = value.replace(/[\x00-\x1F\x7F]/g, "").trim();

  if (!magnet.startsWith("magnet:?")) {
    throw new Error("invalid magnet URI: missing magnet:? prefix");
  }

  // 2. Percent-encode spaces and non-ASCII characters (> 127) for HTTP Location header compliance (RFC 7230 / RFC 3986).
  // Printable ASCII characters (33 to 126, including existing %3A, %2F, +, &, etc.) remain completely untouched.
  magnet = magnet.replace(/[^\x21-\x7E]/g, (ch) =>
    ch === " " ? "%20" : encodeURIComponent(ch),
  );

  return magnet;
}

async function handleDownload(res, u) {
  const id = u.searchParams.get("id") || "";
  const relPath = u.searchParams.get("path") || "";

  if (
    !/^\d+$/.test(id) ||
    !relPath?.startsWith("/") ||
    relPath.startsWith("//") ||
    relPath.includes("..") ||
    !relPath.endsWith("/")
  ) {
    return send(
      res,
      400,
      "text/plain; charset=utf-8",
      "bad download parameters",
    );
  }

  const cached = getCache(magnetCache, id);
  if (cached) {
    log("[cache] magnet hit", id);
    try {
      const loc = normalizeMagnet(cached);
      res.writeHead(302, {
        Location: loc,
        "cache-control": "private, max-age=86400",
      });
      return res.end();
    } catch (e) {
      warn("[cache] invalid cached magnet, purging:", e.message || e);
      magnetCache.delete(id);
    }
  }

  try {
    log("[upstream] magnet fetch", id);
    const magnet = await fetchMagnet(relPath, id);

    setLimitedCache(
      magnetCache,
      id,
      magnet,
      MAX_MAGNET_CACHE_ITEMS,
      MAGNET_CACHE_TTL_MS,
    );
    log("[cache] magnet stored", id);

    res.writeHead(302, {
      Location: magnet,
      "cache-control": "private, max-age=86400",
    });
    return res.end();
  } catch (err) {
    warn(
      "[download] failed to resolve or normalize magnet for",
      id,
      ":",
      err.message || err,
    );
    return send(
      res,
      502,
      "text/plain; charset=utf-8",
      "failed to resolve upstream magnet: " + (err.message || err),
    );
  }
}

module.exports = { extractAjaxMagnet, extractDetailTokens, handleDownload, normalizeMagnet };
