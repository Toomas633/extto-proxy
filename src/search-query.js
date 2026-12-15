const { config } = require("./config");
const { log } = require("./log");

function padNumberText(value, width) {
  const n = String(value || "").replace(/\D+/g, "");
  if (!n) return "";
  return n.padStart(width, "0");
}

function buildTvToken(params) {
  const rawSeason = String(params.get("season") || "").trim();
  const rawEp = String(params.get("ep") || params.get("episode") || "").trim();

  if (/^(?:19|20)\d{2}$/.test(rawSeason)) {
    const dailyMatch = /^(\d{1,2})[/. -](\d{1,2})$/.exec(rawEp);
    if (dailyMatch) {
      const mm = String(dailyMatch[1]).padStart(2, "0");
      const dd = String(dailyMatch[2]).padStart(2, "0");
      return `${rawSeason}.${mm}.${dd}`;
    }
    if (!rawEp) {
      return rawSeason;
    }
  }

  const season = padNumberText(rawSeason, 2);
  const ep = padNumberText(rawEp, 2);

  if (season && ep) {
    return `S${season}E${ep}`;
  }

  if (season) {
    return `S${season}`;
  }

  return "";
}

function normalizeSearchQueryText(q) {
  return (
    String(q || "")
      // Sonarr/Prowlarr can send "Title : S02". EXT searches work better without the colon.
      .replaceAll(":", " ")
      // "Season 2 Episode 4" / "Season 2 Ep 4" / "Season 2 E4" -> "S02E04"
      .replace(
        /\bSeason\s*(\d{1,2})\s*(?:Episode|Ep|E)\s*(\d{1,3})\b/gi,
        (_, s, e) => {
          return `S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}`;
        },
      )
      // "Season 2" -> "S02"
      .replace(/\bSeason\s*(\d{1,2})\b/gi, (_, s) => {
        return `S${String(s).padStart(2, "0")}`;
      })
      // "S 2 E 4" / "S2E4" / "S02E4" -> "S02E04"
      .replace(/\bS\s*(\d{1,2})\s*E\s*(\d{1,3})\b/gi, (_, s, e) => {
        return `S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}`;
      })
      // "S 2" / "S2" -> "S02"
      .replace(/\bS\s*(\d{1,2})\b/gi, (_, s) => {
        return `S${String(s).padStart(2, "0")}`;
      })
      .replace(/\s+/g, " ")
      .trim()
  );
}

function queryHasTvToken(q) {
  return /\b(?:S\d{2}(?:E\d{2,3})?|(?:19|20)\d{2}\.\d{2}\.\d{2})\b/i.test(
    String(q || ""),
  );
}

function queryHasEpisodeToken(q) {
  return /\b(?:S\d{2}E\d{2,3}|(?:19|20)\d{2}\.\d{2}\.\d{2})\b/i.test(
    String(q || ""),
  );
}

function normalizeImdbId(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";

  const m = /^(?:tt)?(\d{1,10})$/i.exec(raw);
  if (!m) return "";

  const digits = m[1];
  if (!/[1-9]/.test(digits)) return "";

  return `tt${digits.padStart(7, "0")}`;
}

const SORT_FIELD_ALIASES = {
  age: "age",
  created: "age",
  date: "age",
  time: "age",
  seed: "seed",
  seeds: "seed",
  seeders: "seed",
  leech: "leech",
  leechs: "leech",
  leechers: "leech",
  peers: "leech",
  size: "size",
  files: "files",
  comments: "comments",
};

function extractBrowseFilters(params) {
  if (!params || typeof params.get !== "function") {
    return {
      userNick: "",
      sort: "",
      order: "",
      age: "",
      extCat: "",
      subCat: "",
      page: "",
      withAdult: "",
      hasFilters: false,
    };
  }

  const rawUserNick = String(
    params.get("user_nick") ?? params.get("uploader") ?? "",
  )
    .replace(/[\x00-\x1F\x7F]/g, "")
    .trim()
    .slice(0, 64);
  const userNick = /^[\w.-]+$/.test(rawUserNick) ? rawUserNick : "";

  const rawSort = String(params.get("sort") || "")
    .trim()
    .toLowerCase();
  const sort = SORT_FIELD_ALIASES[rawSort] || "";

  const rawOrder = String(params.get("order") || "")
    .trim()
    .toLowerCase();
  const order = rawOrder === "asc" || rawOrder === "desc" ? rawOrder : "";

  const rawAge = String(params.get("age") ?? "").trim();
  const age = /^[0-4]$/.test(rawAge) ? rawAge : "";

  const rawExtCat = String(
    params.get("ext_cat") ?? params.get("site_cat") ?? "",
  ).trim();
  const rawCat = String(params.get("cat") ?? "").trim();
  let extCat = "";
  if (/^(?:[1-8]|10)$/.test(rawExtCat)) {
    extCat = rawExtCat;
  } else if (/^(?:[1-8]|10)$/.test(rawCat)) {
    extCat = rawCat;
  }

  const rawSubCat = String(params.get("sub_cat") ?? "").trim();
  const subCat =
    /^\d{1,3}$/.test(rawSubCat) && Number(rawSubCat) > 0
      ? String(Number(rawSubCat))
      : "";

  const rawPage = String(params.get("page") ?? "").trim();
  const page =
    /^\d{1,3}$/.test(rawPage) && Number(rawPage) >= 1 && Number(rawPage) <= 100
      ? String(Number(rawPage))
      : "";

  const rawWithAdult = String(params.get("with_adult") ?? "")
    .trim()
    .toLowerCase();
  let withAdult = "";
  if (rawWithAdult === "1" || rawWithAdult === "true") {
    withAdult = "1";
  } else if (rawWithAdult === "0" || rawWithAdult === "false") {
    withAdult = "0";
  }

  const hasFilters = Boolean(
    userNick || sort || order || age || extCat || subCat || page,
  );

  return {
    userNick,
    sort,
    order,
    age,
    extCat,
    subCat,
    page,
    withAdult,
    hasFilters,
  };
}

function inferExtCatFromTorznabCat(catParam = "", searchType = "") {
  const rawCats = String(catParam || "")
    .split(",")
    .map((c) => Number(c.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const allowMovies = rawCats.some((c) => c >= 2000 && c < 3000);
  const allowAnime = rawCats.includes(5070);
  const allowTv = rawCats.some((c) => c >= 5000 && c < 6000 && c !== 5070);
  const t = String(searchType || "").toLowerCase();

  if (allowMovies && !allowTv && !allowAnime) return "1";
  if (allowTv && !allowMovies && !allowAnime) return "2";
  if (allowAnime && !allowMovies && !allowTv) return "7";

  if (!rawCats.length) {
    if (t === "movie") return "1";
    if (t === "tvsearch") return "2";
  }

  return "";
}

function extractRawSearchIdentity(params, imdbEnabled) {
  const anyImdbParam = String(
    params.get("imdbid") ?? params.get("imdb_id") ?? "",
  ).trim();
  const rawImdbParam = imdbEnabled ? anyImdbParam : "";
  let rawQ = String(params.get("q") || params.get("search") || "").trim();
  let extractedImdb = "";

  if (rawQ) {
    const braceMatch = /\{ImdbId:([^}]*)\}/i.exec(rawQ);
    if (braceMatch) {
      if (imdbEnabled) {
        extractedImdb = normalizeImdbId(braceMatch[1].trim());
      }
      rawQ = rawQ.replace(braceMatch[0], " ").replace(/\s+/g, " ").trim();
    } else if (imdbEnabled) {
      const ttMatch = /\b(tt\d{5,10})\b/i.exec(rawQ);
      if (ttMatch) {
        extractedImdb = normalizeImdbId(ttMatch[1]);
        rawQ = rawQ.replace(ttMatch[0], " ").replace(/\s+/g, " ").trim();
      }
    }
  }

  let imdbId = extractedImdb;
  if (rawImdbParam) {
    imdbId = normalizeImdbId(rawImdbParam);
  } else if (!imdbEnabled) {
    imdbId = "";
  }

  return { anyImdbParam, rawImdbParam, rawQ, imdbId };
}

function hasUnsupportedExternalId(params) {
  return ["tmdbid", "tvdbid", "tvmazeid", "rid", "traktid", "doubanid"].some(
    (key) => String(params.get(key) || "").trim().length > 0,
  );
}

function detectUnsupportedIdOnly(
  rawQ,
  imdbId,
  filters,
  anyImdbParam,
  imdbEnabled,
  params,
) {
  return (
    !rawQ &&
    !imdbId &&
    !filters.hasFilters &&
    (hasUnsupportedExternalId(params) ||
      (!imdbEnabled && Boolean(anyImdbParam)))
  );
}

function applyRssSyncFilters(
  filters,
  params,
  rawQ,
  imdbId,
  tvToken,
  unsupportedIdOnly,
) {
  const isRssSync =
    !rawQ && !imdbId && !tvToken && !unsupportedIdOnly && !filters.hasFilters;

  if (isRssSync) {
    const inferredExtCat = inferExtCatFromTorznabCat(
      params.get("cat") || "",
      params.get("t") || "",
    );
    filters.extCat = inferredExtCat;
    filters.age = inferredExtCat ? "" : "0";
    filters.sort = "age";
    filters.order = "desc";
    filters.hasFilters = true;
    filters.isRssSync = true;
  }

  return isRssSync;
}

function appendTvTokenToQuery(q, tvToken, normalizeTv) {
  if (!tvToken) return q;

  if (!queryHasTvToken(q)) {
    const combined = `${q} ${tvToken}`.replace(/\s+/g, " ").trim();
    return normalizeTv ? normalizeSearchQueryText(combined) : combined;
  }

  if (/^S\d{2}E\d{2,3}$/i.test(tvToken) && !queryHasEpisodeToken(q)) {
    const seasonPrefix = tvToken.slice(0, 3);
    const seasonOnlyRe = new RegExp(String.raw`\b${seasonPrefix}\b`, "i");
    if (seasonOnlyRe.test(q)) return q.replace(seasonOnlyRe, tvToken);
    const combined = `${q} ${tvToken}`.replace(/\s+/g, " ").trim();
    return normalizeTv ? normalizeSearchQueryText(combined) : combined;
  }

  return q;
}

function extractSearchInputs(params) {
  const imdbEnabled = config.enableImdbSearch;
  const { anyImdbParam, rawImdbParam, rawQ, imdbId } = extractRawSearchIdentity(
    params,
    imdbEnabled,
  );
  const filters = extractBrowseFilters(params);
  const unsupportedIdOnly = detectUnsupportedIdOnly(
    rawQ,
    imdbId,
    filters,
    anyImdbParam,
    imdbEnabled,
    params,
  );
  const tvToken = unsupportedIdOnly ? "" : buildTvToken(params);
  const isRssSync = applyRssSyncFilters(
    filters,
    params,
    rawQ,
    imdbId,
    tvToken,
    unsupportedIdOnly,
  );
  const normalizeTv = config.stripSeasonFromSearch;
  let q = normalizeTv
    ? normalizeSearchQueryText(rawQ)
    : String(rawQ).replace(/\s+/g, " ").trim();
  q = appendTvTokenToQuery(q, tvToken, normalizeTv);

  if (normalizeTv) {
    q = normalizeSearchQueryText(q);
  }

  const titleOnlyQ = normalizeSearchQueryText(rawQ)
    .replace(/\b(?:S\d{2}(?:E\d{2,3})?|(?:19|20)\d{2}\.\d{2}\.\d{2})\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    q,
    rawQ,
    titleOnlyQ,
    imdbId,
    rawImdbParam,
    unsupportedIdOnly,
    isRssSync,
    filters,
  };
}

function buildSearchQuery(params) {
  const { q, imdbId, filters } = extractSearchInputs(params);

  log(
    "[query]",
    "built",
    JSON.stringify({
      t: params.get("t") || "",
      q,
      imdbId,
      season: params.get("season") || "",
      ep: params.get("ep") || params.get("episode") || "",
      ...(filters.hasFilters ? { filters } : {}),
    }),
  );

  return q;
}

function buildBrowsePath(q, imdbId = "", filters = null) {
  const withAdult = filters?.withAdult || (config.withAdult ? "1" : "0");
  const normalizedImdb = normalizeImdbId(imdbId);
  const queryText = String(q || "").trim();
  const parts = [];

  if (queryText) {
    parts.push(`q=${encodeURIComponent(queryText).replaceAll("%20", "+")}`);
  }

  if (normalizedImdb) {
    parts.push(`imdb_id=${encodeURIComponent(normalizedImdb)}`);
  }

  for (const [source, target] of [
    ["userNick", "user_nick"],
    ["extCat", "cat"],
    ["subCat", "sub_cat"],
    ["age", "age"],
    ["sort", "sort"],
    ["order", "order"],
    ["page", "page"],
  ]) {
    if (filters?.[source]) {
      parts.push(`${target}=${encodeURIComponent(filters[source])}`);
    }
  }

  if (!parts.length) {
    parts.push("q=warm");
  }

  parts.push(`with_adult=${withAdult}`);

  return `/browse/?${parts.join("&")}`;
}

module.exports = {
  buildBrowsePath,
  buildSearchQuery,
  extractBrowseFilters,
  extractSearchInputs,
  normalizeImdbId,
  normalizeSearchQueryText,
};
