const http = require("node:http");

const {
  clearCaches,
  magnetCache,
  searchCache,
  setLimitedCache,
  startBackgroundTimers,
} = require("./src/cache");
const { APP_VERSION, PORT, config, readEnvConfig } = require("./src/config");
const {
  extractAjaxMagnet,
  extractDetailTokens,
  handleDownload,
  normalizeMagnet,
} = require("./src/download");
const { getPublicBaseUrl, send } = require("./src/http");
const { landingPageHtml } = require("./src/landing");
const { error, log } = require("./src/log");
const {
  normalizeTitle,
  parseDateToRfc822,
  parseSizeToBytes,
} = require("./src/release-metadata");
const {
  buildBrowsePath,
  buildSearchQuery,
  extractBrowseFilters,
  extractSearchInputs,
  normalizeImdbId,
} = require("./src/search-query");
const {
  filterItemsByCategory,
  mergeSearchItems,
  paginateItems,
  parseResults,
  resolveItemCategories,
} = require("./src/search-results");
const { decodeEntities, xmlEscape } = require("./src/text");
const {
  handleApi,
  resolveImdbTitle,
  torznabCapsXml,
  torznabResultsXml,
} = require("./src/torznab");
const { getIdleSeconds } = require("./src/upstream");

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "https://x");

    if (req.method === "GET" && u.pathname === "/") {
      return send(
        res,
        200,
        "text/html; charset=utf-8",
        await landingPageHtml(req),
      );
    }

    if (req.method === "GET" && u.pathname === "/health") {
      return send(
        res,
        200,
        "application/json; charset=utf-8",
        JSON.stringify(
          {
            ok: true,
            app: "extto-torznab-proxy",
            version: APP_VERSION,
            baseUrl: config.baseUrl,
            idleSeconds: getIdleSeconds(),
            searchCacheItems: searchCache.size,
            magnetCacheItems: magnetCache.size,
          },
          null,
          2,
        ),
      );
    }

    if (
      (req.method === "GET" || req.method === "POST") &&
      u.pathname === "/cache/clear"
    ) {
      return send(
        res,
        200,
        "application/json; charset=utf-8",
        JSON.stringify({ ok: true, ...clearCaches() }, null, 2),
      );
    }

    if (req.method === "GET" && u.pathname === "/api") {
      return await handleApi(req, res, u);
    }

    if (req.method === "GET" && u.pathname === "/download") {
      return await handleDownload(res, u);
    }

    return send(res, 404, "text/plain; charset=utf-8", "not found");
  } catch (e) {
    error("[error]", e?.stack ? e.stack : e);
    return send(res, 500, "text/plain; charset=utf-8", String(e.message || e));
  }
});

if (require.main === module) {
  Object.assign(config, readEnvConfig(process.env));
  server.listen(PORT, "0.0.0.0", () => {
    log(`extto-proxy listening at ${getPublicBaseUrl()}/`);
    log("base:", config.baseUrl);
    startBackgroundTimers();
  });
}

module.exports = {
  APP_VERSION,
  normalizeMagnet,
  normalizeImdbId,
  normalizeTitle,
  parseSizeToBytes,
  parseDateToRfc822,
  decodeEntities,
  xmlEscape,
  torznabCapsXml,
  torznabResultsXml,
  extractBrowseFilters,
  extractSearchInputs,
  buildSearchQuery,
  buildBrowsePath,
  parseResults,
  filterItemsByCategory,
  resolveItemCategories,
  mergeSearchItems,
  resolveImdbTitle,
  extractDetailTokens,
  extractAjaxMagnet,
  paginateItems,
  setLimitedCache,
  getConfig: () => config,
  setConfigForTest: (partial) => {
    Object.assign(config, partial);
  },
  server,
};
