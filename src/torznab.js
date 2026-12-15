const { getCache, imdbTitleCache, searchCache, setLimitedCache } = require("./cache");
const { APP_VERSION, config, normalizeBaseUrl } = require("./config");
const { send } = require("./http");
const { error, log, warn } = require("./log");
const {
  buildBrowsePath,
  buildSearchQuery,
  extractSearchInputs,
  normalizeImdbId,
  normalizeSearchQueryText,
} = require("./search-query");
const {
  filterItemsByCategory,
  mergeSearchItems,
  paginateItems,
  parseResults,
  resolveItemCategories,
} = require("./search-results");
const { xmlEscape } = require("./text");
const { fetchUpstreamPage } = require("./upstream");

const SEARCH_CACHE_TTL_MS = 180000;
const MAX_SEARCH_CACHE_ITEMS = 250;

async function fetchBrowse(q, imdbId = "", filters = null) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const searchPath = buildBrowsePath(q, imdbId, filters);
  const targetUrl = baseUrl + searchPath;
  const cacheKey = targetUrl;
  const cached = getCache(searchCache, cacheKey);

  if (cached) {
    log("[cache] search hit", cacheKey);
    return cached;
  }

  log("[upstream] browse fetch", targetUrl);
  const { html } = await fetchUpstreamPage(targetUrl);

  setLimitedCache(
    searchCache,
    cacheKey,
    html,
    MAX_SEARCH_CACHE_ITEMS,
    SEARCH_CACHE_TTL_MS,
  );
  log("[cache] search stored", cacheKey);

  return html;
}

async function resolveImdbTitle(imdbId) {
  const norm = normalizeImdbId(imdbId);
  if (!norm) return null;

  const cached = getCache(imdbTitleCache, norm);
  if (cached) return cached;

  try {
    const url = `https://v3.sg.media-imdb.com/suggestion/x/${norm}.json`;
    const r = await fetch(url, {
      headers: {
        accept: "application/json",
        "user-agent": "Mozilla/5.0",
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!r.ok) return null;

    const json = await r.json();
    const list = Array.isArray(json?.d) ? json.d : [];
    const hit =
      list.find(
        (x) => String(x?.id || "").toLowerCase() === norm.toLowerCase(),
      ) || list[0];

    if (!hit?.l) return null;

    const info = {
      title: String(hit.l).replace(/\s+/g, " ").trim(),
      year: Number(hit.y) || 0,
    };

    setLimitedCache(imdbTitleCache, norm, info, 500, 24 * 60 * 60 * 1000);
    log("[imdb] resolved", norm, JSON.stringify(info));
    return info;
  } catch (e) {
    warn("[imdb] title lookup failed for", norm, ":", e.message || e);
    return null;
  }
}

function torznabCapsXml() {
  const imdbEnabled = config.enableImdbSearch;
  const movieParams = imdbEnabled ? "q,imdbid" : "q";
  const tvParams = imdbEnabled ? "q,season,ep,imdbid" : "q,season,ep";

  return `<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <server title="EXT Torznab Proxy" version="${APP_VERSION}" />
  <limits max="100" default="100" />
  <searching>
    <search available="yes" supportedParams="q" />
    <movie-search available="yes" supportedParams="${movieParams}" />
    <tv-search available="yes" supportedParams="${tvParams}" />
  </searching>
  <categories>
    <category id="2000" name="Movies" />
    <category id="5000" name="TV" />
    <category id="5070" name="Anime" />
  </categories>
</caps>`;
}

function torznabErrorXml(code, description) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<error code="${xmlEscape(code)}" description="${xmlEscape(description)}" />`;
}

function torznabResultsXml(items, defaultImdbId = "") {
  const itemXml = items
    .map((item) => {
      const peers = item.seeders + item.leechers;
      const normalizedImdb = normalizeImdbId(item.imdbId || defaultImdbId);
      const imdbDigits = normalizedImdb ? normalizedImdb.slice(2) : "";
      const imdbAttrs = normalizedImdb
        ? `\n      <torznab:attr name="imdb" value="${xmlEscape(imdbDigits)}" />\n      <torznab:attr name="imdbid" value="${xmlEscape(normalizedImdb)}" />`
        : "";

      return `    <item>
      <title>${xmlEscape(item.title)}</title>
      <guid isPermaLink="false">extto-${xmlEscape(item.id)}</guid>
      <link>${xmlEscape(item.downloadUrl)}</link>
      <comments>${xmlEscape(item.commentsUrl)}</comments>
      <pubDate>${xmlEscape(item.pubDate)}</pubDate>
      <category>${xmlEscape(item.category)}</category>
      <size>${xmlEscape(item.size)}</size>
      <enclosure url="${xmlEscape(item.downloadUrl)}" length="${xmlEscape(item.size)}" type="application/x-bittorrent" />
      <torznab:attr name="category" value="${xmlEscape(item.category)}" />
      <torznab:attr name="seeders" value="${xmlEscape(item.seeders)}" />
      <torznab:attr name="peers" value="${xmlEscape(peers)}" />
      <torznab:attr name="grabs" value="0" />
      <torznab:attr name="downloadvolumefactor" value="0" />
      <torznab:attr name="uploadvolumefactor" value="1" />${imdbAttrs}
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
  <channel>
    <title>EXT Torznab Proxy</title>
    <description>EXT results via Torznab proxy</description>
    <link>${xmlEscape(normalizeBaseUrl(config.baseUrl))}</link>
${itemXml}
  </channel>
</rss>`;
}

function apiKeyOk(params) {
  return params.get("apikey") === config.apiKey;
}

async function fetchImdbSeasonPackItems(req, q, imdbId, filters) {
  if (!/^S\d{2}$/i.test(q)) return [];
  try {
    const html = await fetchBrowse("", imdbId, filters);
    return parseResults(html, req).map((item) => ({ ...item, imdbId }));
  } catch (e) {
    warn("[api] secondary imdb pack fetch ignored:", e.message || e);
    return [];
  }
}

function buildImdbTitleFallbackQuery(type, info, q) {
  const fallbackQuery =
    type === "movie" && info.year
      ? `${info.title} ${info.year}`
      : `${info.title} ${q}`.trim();
  return config.stripSeasonFromSearch
    ? normalizeSearchQueryText(fallbackQuery)
    : fallbackQuery.replace(/\s+/g, " ").trim();
}

async function fetchImdbTitleItems(req, type, q, titleOnlyQ, imdbId, filters) {
  if (titleOnlyQ) return [];
  const info = await resolveImdbTitle(imdbId);
  if (!info?.title) return [];
  const fallbackQuery = buildImdbTitleFallbackQuery(type, info, q);
  if (!fallbackQuery) return [];

  try {
    const html = await fetchBrowse(fallbackQuery, "", filters);
    return parseResults(html, req);
  } catch (e) {
    warn("[api] secondary title fetch ignored:", e.message || e);
    return [];
  }
}

async function fetchTorznabSearchItems(req, params, type, inputs) {
  const { imdbId, titleOnlyQ, filters } = inputs;
  const q = buildSearchQuery(params);
  const html = await fetchBrowse(q, imdbId, filters);
  const results = parseResults(html, req).map((item) =>
    imdbId ? { ...item, imdbId } : item,
  );
  if (!imdbId) return { results, q };

  const seasonItems = await fetchImdbSeasonPackItems(req, q, imdbId, filters);
  const titleItems = await fetchImdbTitleItems(
    req,
    type,
    q,
    titleOnlyQ,
    imdbId,
    filters,
  );
  return { results: mergeSearchItems(results, seasonItems, titleItems), q };
}

function isTorznabSearchType(type) {
  return ["search", "movie", "tvsearch"].includes(type);
}

async function handleApi(req, res, u) {
  const type = (u.searchParams.get("t") || "search").toLowerCase();
  if (type === "caps") {
    return send(res, 200, "application/xml; charset=utf-8", torznabCapsXml());
  }
  if (!apiKeyOk(u.searchParams)) {
    return send(
      res,
      403,
      "application/xml; charset=utf-8",
      torznabErrorXml(100, "Invalid API key"),
    );
  }
  if (!isTorznabSearchType(type)) {
    return send(
      res,
      400,
      "application/xml; charset=utf-8",
      torznabErrorXml(200, "Unsupported function"),
    );
  }

  const inputs = extractSearchInputs(u.searchParams);
  if (
    config.enableImdbSearch &&
    inputs.rawImdbParam &&
    !normalizeImdbId(inputs.rawImdbParam)
  ) {
    return send(
      res,
      400,
      "application/xml; charset=utf-8",
      torznabErrorXml(201, "Incorrect parameter (imdbid)"),
    );
  }
  if (inputs.unsupportedIdOnly) {
    return send(
      res,
      200,
      "application/rss+xml; charset=utf-8",
      torznabResultsXml([]),
    );
  }

  try {
    const { results } = await fetchTorznabSearchItems(
      req,
      u.searchParams,
      type,
      inputs,
    );
    const catParam = u.searchParams.get("cat") || "";
    const filtered = filterItemsByCategory(results, catParam);
    const resolved = resolveItemCategories(filtered, catParam, type);
    const items = paginateItems(resolved, u.searchParams);
    return send(
      res,
      200,
      "application/rss+xml; charset=utf-8",
      torznabResultsXml(items),
    );
  } catch (e) {
    error("[api]", e?.stack ? e.stack : e);
    return send(
      res,
      500,
      "application/xml; charset=utf-8",
      torznabErrorXml(900, String(e.message || e)),
    );
  }
}

module.exports = { handleApi, resolveImdbTitle, torznabCapsXml, torznabResultsXml };
