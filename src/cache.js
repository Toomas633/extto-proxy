const { log } = require("./log");

let timersStarted = false;

const searchCache = new Map();
const magnetCache = new Map();
const imdbTitleCache = new Map();

function removeExpiredCacheEntries(map, now) {
  let removed = 0;
  for (const [key, item] of map) {
    if (now > item.expiresAt) {
      map.delete(key);
      removed++;
    }
  }
  return removed;
}

function setLimitedCache(map, key, value, maxItems, ttlMs) {
  const now = Date.now();

  if (!map.has(key) && map.size >= maxItems) {
    removeExpiredCacheEntries(map, now);
  }

  if (!map.has(key) && map.size >= maxItems) {
    let oldestKey = null;
    let oldestTime = Infinity;

    for (const [k, v] of map.entries()) {
      const t = v.lastHitAt || v.createdAt || 0;
      if (t < oldestTime) {
        oldestTime = t;
        oldestKey = k;
      }
    }

    if (oldestKey) {
      map.delete(oldestKey);
    }
  }

  map.set(key, {
    value,
    createdAt: now,
    lastHitAt: now,
    expiresAt: now + ttlMs,
    hits: 0,
  });
}

function getCache(map, key) {
  const item = map.get(key);
  if (!item) return null;

  if (Date.now() > item.expiresAt) {
    map.delete(key);
    return null;
  }

  item.hits++;
  item.lastHitAt = Date.now();

  return item.value;
}

function clearExpiredCache() {
  const now = Date.now();
  return {
    removedSearches: removeExpiredCacheEntries(searchCache, now),
    removedMagnets: removeExpiredCacheEntries(magnetCache, now),
    removedImdbTitles: removeExpiredCacheEntries(imdbTitleCache, now),
  };
}

function clearCaches() {
  const counts = {
    clearedSearches: searchCache.size,
    clearedMagnets: magnetCache.size,
    clearedImdbTitles: imdbTitleCache.size,
  };
  searchCache.clear();
  magnetCache.clear();
  imdbTitleCache.clear();
  return counts;
}

function startBackgroundTimers() {
  if (timersStarted) return;
  timersStarted = true;

  setInterval(
    () => {
      const r = clearExpiredCache();

      if (r.removedSearches > 0 || r.removedMagnets > 0) {
        log(
          "[cache] expired removed searches=",
          r.removedSearches,
          "magnets=",
          r.removedMagnets,
        );
      }
    },
    5 * 60 * 1000,
  ).unref();
}

module.exports = {
  searchCache,
  magnetCache,
  imdbTitleCache,
  clearCaches,
  getCache,
  setLimitedCache,
  startBackgroundTimers,
};
