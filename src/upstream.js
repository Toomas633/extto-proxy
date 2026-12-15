const { config } = require("./config");
const { log, warn } = require("./log");

const REQUEST_TIMEOUT_MS = 120000;
const SOLVER_STATUS_TIMEOUT_MS = 3000;

let lastUsed = Date.now();

function formatFetchError(prefix, url, err) {
  const cause = err?.cause ? err.cause : null;
  const parts = [];

  if (cause?.code) parts.push(cause.code);
  if (cause?.message && (!cause.code || !cause.message.includes(cause.code))) {
    parts.push(cause.message);
  }
  if (!parts.length && err?.message) {
    parts.push(err.message);
  }

  const detail = parts.join(" - ") || "unknown network error";
  return new Error(`${prefix} at ${url}: ${detail}`, { cause: err });
}

class UpstreamChallengeError extends Error {}

function isUpstreamChallenge(response) {
  return response.headers.get("cf-mitigated") === "challenge";
}

async function checkSolverStatus(solverUrl) {
  try {
    // Both solvers expose a POST-only API. A GET checks reachability without launching a browser.
    const response = await fetch(solverUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(SOLVER_STATUS_TIMEOUT_MS),
    });
    const allowsPost = response.headers
      .get("allow")
      ?.split(",")
      .some((method) => method.trim() === "POST");
    await response.body?.cancel();
    if (response.status === 405 && allowsPost) {
      return "Reachable";
    }

    warn("[solver] unexpected response to status check:", response.status);
    return `Check failed (unexpected HTTP ${response.status})`;
  } catch (e) {
    warn("[solver] status check failed:", e.name, e.cause?.code ?? "");
    return "Unreachable";
  }
}

async function fetchSolvedPage(url) {
  log("[upstream] using shared solver for EXT page");
  const maxTimeout = REQUEST_TIMEOUT_MS - 5000;
  const response = await fetch(config.solverUrl, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      cmd: "request.get",
      url,
      maxTimeout,
      returnOnlyCookies: false,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Shared solver request failed: HTTP ${response.status}`);
  }

  const { status, solution } = await response.json();
  const solvedUrl = URL.parse(solution?.url ?? "");
  if (
    status !== "ok" ||
    solvedUrl?.origin !== new URL(url).origin ||
    !(solution.status >= 200 && solution.status < 300) ||
    typeof solution.response !== "string" ||
    !solution.response.trim()
  ) {
    throw new Error(
      "Shared solver did not return a successful same-origin EXT page",
    );
  }
  return { html: solution.response, url: solvedUrl.href, solution };
}

async function fetchUpstreamPage(url) {
  lastUsed = Date.now();

  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw formatFetchError("Upstream page request failed", url, e);
  }

  if (isUpstreamChallenge(response)) {
    await response.body?.cancel();
    if (config.solverUrl) return fetchSolvedPage(url);
    throw new UpstreamChallengeError(
      `Upstream page challenged: HTTP ${response.status}; configure SOLVER_URL to enable fallback`,
    );
  }

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `Upstream page blocked or unavailable: HTTP ${response.status} at ${url}`,
    );
  }

  const html = await response.text();
  if (!html) {
    throw new Error(`Empty upstream HTML response at ${url}`);
  }

  return { html, url: response.url, headers: response.headers };
}

function getIdleSeconds() {
  return Math.floor((Date.now() - lastUsed) / 1000);
}

module.exports = {
  REQUEST_TIMEOUT_MS,
  UpstreamChallengeError,
  checkSolverStatus,
  fetchSolvedPage,
  fetchUpstreamPage,
  formatFetchError,
  getIdleSeconds,
  isUpstreamChallenge,
};
