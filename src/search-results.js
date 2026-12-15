const { config, normalizeBaseUrl } = require("./config");
const { getPublicBaseUrl } = require("./http");
const { log } = require("./log");
const { normalizeTitle, parseDateToRfc822, parseSizeToBytes } = require("./release-metadata");
const { normalizeImdbId } = require("./search-query");
const { decodeEntities, stripTags } = require("./text");

function getRows(html) {
  const m =
    /<table[^>]*class=["'][^"']*search-table[^"']*["'][^>]*>[\s\S]*?<\/table>/i.exec(
      String(html || ""),
    );
  const table = m ? m[0] : html;

  const rows = [];
  const re = /<tr\b[^>]*>[\s\S]*?<\/tr>/gi;
  let row;

  while ((row = re.exec(table))) {
    rows.push(row[0]);
  }

  return rows;
}

function getTds(row) {
  const out = [];
  const re = /<td\b[^>]*>[\s\S]*?<\/td>/gi;
  let m;

  while ((m = re.exec(row))) {
    out.push(m[0]);
  }

  return out;
}

function categoryFromRow(row) {
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/movies\//i.test(row)) return 2000;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/anime\//i.test(row)) return 5070;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/tv\//i.test(row)) return 5000;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/music\//i.test(row)) return 3000;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/games\//i.test(row)) return 4050;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/applications\//i.test(row))
    return 4000;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/xxx\//i.test(row)) return 6000;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/books\//i.test(row)) return 7020;
  if (/href=["'](?:https?:\/\/[^"'\s/]+)?\/other\//i.test(row)) return 8000;
  return 7000;
}

function extractRowImdbId(row) {
  const m = /href=["'][^"']*[?&]imdb_id=(tt\d{5,10})(?:[&#"']|$)/i.exec(
    String(row || ""),
  );
  return m ? normalizeImdbId(m[1]) : "";
}

function attr(tag, name) {
  const re = new RegExp(String.raw`${name}\s*=\s*(["'])(.*?)\1`, "i");
  const m = re.exec(String(tag || ""));
  return m ? decodeEntities(m[2]) : "";
}

function toRelativeTorrentPath(href) {
  let rel = String(href || "").trim();
  if (!rel) return "";

  if (/^https?:\/\//i.test(rel)) {
    try {
      rel = new URL(rel).pathname;
    } catch {
      return "";
    }
  } else if (config.baseUrl && rel.startsWith(config.baseUrl)) {
    rel = rel.slice(normalizeBaseUrl(config.baseUrl).length);
  }

  return rel;
}

function findTorrentAnchor(row) {
  const re = /<a\b[^>]*>[\s\S]*?<\/a>/gi;
  let m;

  while ((m = re.exec(row))) {
    const a = m[0];
    const cls = attr(a, "class");
    const href = attr(a, "href");

    if (cls && cls.split(/\s+/).includes("torrent-title-link") && href) {
      const text = a.replace(/<a\b[^>]*>/i, "").replace(/<\/a>/i, "");
      return { href, text };
    }
  }

  // fallback: class yakalanamazsa torrent detay URL'sine benzeyen ilk link
  re.lastIndex = 0;
  while ((m = re.exec(row))) {
    const a = m[0];
    const href = attr(a, "href");
    const rel = toRelativeTorrentPath(href);

    if (rel && /^\/.+-\d+\/?$/.test(rel)) {
      const text = a.replace(/<a\b[^>]*>/i, "").replace(/<\/a>/i, "");
      return { href: rel, text };
    }
  }

  return null;
}

function filterItemsByCategory(items, catParam = "") {
  const rawCats = String(catParam || "")
    .split(",")
    .map((c) => Number(c.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (!rawCats.length) {
    return items;
  }

  const allowMovies = rawCats.some((c) => c >= 2000 && c < 3000);
  const allowAnime = rawCats.includes(5070);
  const allowTv = rawCats.some((c) => c >= 5000 && c < 6000 && c !== 5070);

  if (!allowMovies && !allowAnime && !allowTv) {
    return items;
  }

  return items.filter((item) => {
    if (item.category === 2000) return allowMovies;
    if (item.category === 5070) return allowAnime;
    if (item.category === 5000) return allowTv;
    // Truly unclassified rows (7000) pass through for resolveItemCategories();
    // explicit non-video categories (Games/Apps/Music/Books/XXX/Other) are filtered out.
    return item.category === 7000;
  });
}

function resolveItemCategories(items, catParam = "", searchType = "") {
  const rawCats = String(catParam || "")
    .split(",")
    .map((c) => Number(c.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const allowMovies = rawCats.some((c) => c >= 2000 && c < 3000);
  const allowAnime = rawCats.includes(5070);
  const allowTv = rawCats.some((c) => c >= 5000 && c < 6000 && c !== 5070);
  const t = String(searchType || "").toLowerCase();

  return items.map((item) =>
    item?.category === 7000
      ? {
          ...item,
          category: resolveUnclassifiedCategory(
            item.title || "",
            rawCats.length,
            allowMovies,
            allowTv,
            allowAnime,
            t,
          ),
        }
      : item,
  );
}

function looksLikeTvRelease(title) {
  return (
    /\bS\d{1,2}(?:E\d{1,3})?\b/i.test(title) ||
    /\bSeason\s+\d{1,2}\b/i.test(title) ||
    /\b\d{1,2}x\d{2,3}\b/i.test(title) ||
    /\b(?:19|20)\d{2}\.\d{2}\.\d{2}\b/i.test(title)
  );
}

function resolveUnclassifiedCategory(
  title,
  rawCategoryCount,
  allowMovies,
  allowTv,
  allowAnime,
  searchType,
) {
  const requestedCategory = resolveRequestedCategory(
    allowMovies,
    allowTv,
    allowAnime,
    searchType,
  );
  if (requestedCategory !== null) return requestedCategory;
  return resolveTitleCategory(
    title,
    rawCategoryCount,
    allowMovies,
    allowTv,
    allowAnime,
  );
}

function resolveRequestedCategory(
  allowMovies,
  allowTv,
  allowAnime,
  searchType,
) {
  if (allowMovies && !allowTv && !allowAnime) return 2000;
  if (allowAnime && !allowMovies && !allowTv) return 5070;
  if (allowTv && !allowMovies && !allowAnime) return 5000;
  if (searchType === "movie" && !allowTv && !allowAnime) return 2000;
  if (searchType === "tvsearch" && !allowMovies) {
    return allowAnime && !allowTv ? 5070 : 5000;
  }
  return null;
}

function resolveTitleCategory(
  title,
  rawCategoryCount,
  allowMovies,
  allowTv,
  allowAnime,
) {
  if (looksLikeTvRelease(title)) {
    if (allowTv || !rawCategoryCount) return 5000;
    return allowAnime ? 5070 : 2000;
  }
  if (allowMovies || !rawCategoryCount) return 2000;
  if (allowTv) return 5000;
  if (allowAnime) return 5070;
  return 2000;
}

function mergeSearchItems(...lists) {
  const byId = new Map();

  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item?.id) continue;
      const existing = byId.get(item.id);
      if (!existing) {
        byId.set(item.id, { ...item });
      } else if (!existing.imdbId && item.imdbId) {
        existing.imdbId = item.imdbId;
      }
    }
  }

  return Array.from(byId.values());
}

function paginateItems(items, params) {
  if (!params) return items;

  const rawOffset = Number(params.get("offset") || 0);
  const offset =
    Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;

  const rawLimit = params.has("limit") ? Number(params.get("limit")) : 100;
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 0
      ? Math.min(100, Math.floor(rawLimit))
      : 100;

  return items.slice(offset, offset + limit);
}

function extractRowCell(row, tds, label, fallbackIndex) {
  const re = new RegExp(
    String.raw`<span[^>]*class=["'][^"']*add-block[^"']*["'][^>]*>\s*${label}\s*</span>\s*<span([^>]*)>([\s\S]*?)</span>`,
    "i",
  );
  const m = re.exec(String(row || ""));
  if (m) {
    return {
      text: stripTags(m[2]),
      title: attr(`<span${m[1]}>`, "title"),
    };
  }

  const td = tds[fallbackIndex] || "";
  const titleMatch = /<span\b[^>]*\btitle\s*=\s*(["'])(.*?)\1/i.exec(td);
  const withoutLabel = td.replace(
    /<span[^>]*class=["'][^"']*add-block[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
    " ",
  );
  return {
    text: stripTags(withoutLabel),
    title: titleMatch ? decodeEntities(titleMatch[2]).trim() : "",
  };
}

function parseResults(html, req) {
  const rows = getRows(html);
  const items = [];

  for (const row of rows) {
    const found = findTorrentAnchor(row);
    if (!found) continue;

    const category = categoryFromRow(row);

    let relPath = toRelativeTorrentPath(found.href);
    const title = normalizeTitle(found.text);

    if (!title || !relPath) continue;

    if (!relPath.startsWith("/")) continue;

    if (!relPath.endsWith("/")) {
      relPath += "/";
    }

    const id = relPath.replace(/\/$/, "").split("-").pop();
    if (!id || !/^\d+$/.test(id)) continue;

    const tds = getTds(row);

    const sizeCell = extractRowCell(row, tds, "Size", 1);
    const ageCell = extractRowCell(row, tds, "Age", 3);
    const seedersCell = extractRowCell(row, tds, "Seeds", 4);
    const leechersCell = extractRowCell(row, tds, "Leechs", 5);

    const size = parseSizeToBytes(sizeCell.text);
    const seedersMatch = /\d+/.exec(
      (seedersCell.text || "0").replaceAll(",", ""),
    );
    const leechersMatch = /\d+/.exec(
      (leechersCell.text || "0").replaceAll(",", ""),
    );
    const seeders = Number(seedersMatch?.[0] || "0");
    const leechers = Number(leechersMatch?.[0] || "0");

    const publicBase = getPublicBaseUrl(req);
    const downloadUrl = `${publicBase}/download?id=${encodeURIComponent(id)}&path=${encodeURIComponent(relPath)}`;
    const commentsUrl = normalizeBaseUrl(config.baseUrl) + relPath;
    const rowImdbId = extractRowImdbId(row);

    items.push({
      id,
      title,
      relPath,
      downloadUrl,
      commentsUrl,
      category,
      size,
      seeders,
      leechers,
      imdbId: rowImdbId,
      pubDate: parseDateToRfc822(ageCell.text, Date.now(), ageCell.title),
    });
  }

  log("[parser] rows=", rows.length, "items=", items.length);

  return items;
}

module.exports = {
  filterItemsByCategory,
  mergeSearchItems,
  paginateItems,
  parseResults,
  resolveItemCategories,
};
