const PORT = 8998;
const APP_VERSION = "1.0.0";

const config = {};

function readEnvConfig(env) {
  function required(name) {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} must be set`);
    return value;
  }

  function boolean(name) {
    const value = required(name).toLowerCase();
    if (value !== "true" && value !== "false") {
      throw new Error(`${name} must be true or false`);
    }
    return value === "true";
  }

  return {
    baseUrl: normalizeBaseUrl(required("BASE_URL")),
    solverUrl: readSolverUrl(env.SOLVER_URL),
    apiKey: required("API_KEY"),
    withAdult: boolean("WITH_ADULT"),
    stripSeasonFromSearch: boolean("STRIP_SEASON_FROM_SEARCH"),
    enableImdbSearch: boolean("ENABLE_IMDB_SEARCH"),
  };
}

function readSolverUrl(value) {
  const raw = value?.trim();
  if (!raw) return "";
  const url = URL.parse(raw);
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    throw new Error(
      "SOLVER_URL must be an HTTP(S) URL to the solver's /v1 endpoint",
    );
  }
  return url.href;
}

function normalizeBaseUrl(s) {
  const value = String(s || "");
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

module.exports = {
  PORT,
  APP_VERSION,
  config,
  readEnvConfig,
  normalizeBaseUrl,
};
