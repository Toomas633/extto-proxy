const test = require("node:test");
const assert = require("node:assert/strict");
const srv = require("../server.js");

const upstream = "https://upstream.example";
const solverUrl = "http://solver.example:8191/v1";
const apiKey = "test-key";

async function request(url, method = "GET", headers = {}) {
  const [handler] = srv.server.listeners("request");
  const result = {};
  await handler(
    { url, method, headers: { host: "proxy.example", ...headers } },
    {
      writeHead(status, headers) {
        Object.assign(result, { status, headers });
      },
      end(body) {
        result.body = body;
      },
    },
  );
  return result;
}

test.beforeEach(async () => {
  srv.setConfigForTest({
    baseUrl: upstream,
    solverUrl: "",
    apiKey,
    enableImdbSearch: true,
    stripSeasonFromSearch: true,
    withAdult: true,
  });
  await request("/cache/clear", "POST");
});

test("decodeEntities: does not double-unescape &amp;lt; and decodes numeric entities", () => {
  assert.equal(srv.decodeEntities("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
  assert.equal(
    srv.decodeEntities("Movie &#39;Title&#39; &#8211; 2026"),
    "Movie 'Title' \u2013 2026",
  );
  assert.equal(srv.decodeEntities("Hex &#x27;Test&#x27;"), "Hex 'Test'");
});

test("decodeEntities: does not throw on out-of-range numeric entities", () => {
  assert.doesNotThrow(() =>
    srv.decodeEntities("Title &#99999999; &#x110000; &#55296; &NBSP; Test"),
  );
  assert.equal(
    srv.decodeEntities("Hello&NBSP;World &#99999999;"),
    "Hello World &#99999999;",
  );
});

test("xmlEscape: strips XML 1.0 invalid control characters", () => {
  assert.equal(
    srv.xmlEscape("Bad\x00Title\x07 & <Test>"),
    "BadTitle &amp; &lt;Test&gt;",
  );
});

test("torznabCapsXml: advertises Movies/TV/Anime and respects enableImdbSearch", () => {
  const prev = srv.getConfig().enableImdbSearch;
  try {
    srv.setConfigForTest({ enableImdbSearch: true });
    const xml = srv.torznabCapsXml();
    assert.match(xml, /<limits\s+max="100"\s+default="100"\s*\/>/);
    assert.match(xml, /<category\s+id="2000"\s+name="Movies"\s*\/>/);
    assert.match(xml, /<category\s+id="5000"\s+name="TV"\s*\/>/);
    assert.match(xml, /<category\s+id="5070"\s+name="Anime"\s*\/>/);
    assert.doesNotMatch(xml, /id="7000"/);
    assert.match(
      xml,
      /<movie-search\s+available="yes"\s+supportedParams="q,imdbid"\s*\/>/,
    );
    assert.match(
      xml,
      /<tv-search\s+available="yes"\s+supportedParams="q,season,ep,imdbid"\s*\/>/,
    );

    srv.setConfigForTest({ enableImdbSearch: false });
    const disabled = srv.torznabCapsXml();
    assert.match(
      disabled,
      /<movie-search\s+available="yes"\s+supportedParams="q"\s*\/>/,
    );
    assert.match(
      disabled,
      /<tv-search\s+available="yes"\s+supportedParams="q,season,ep"\s*\/>/,
    );
  } finally {
    srv.setConfigForTest({ enableImdbSearch: prev });
  }
});

test("normalizeImdbId: normalizes tt-prefixed, unprefixed, and short IMDb IDs", () => {
  assert.equal(srv.normalizeImdbId("tt1533395"), "tt1533395");
  assert.equal(srv.normalizeImdbId("1533395"), "tt1533395");
  assert.equal(srv.normalizeImdbId("111161"), "tt0111161");
  assert.equal(srv.normalizeImdbId("  TT0111161 "), "tt0111161");
  assert.equal(srv.normalizeImdbId(""), "");
  assert.equal(srv.normalizeImdbId("0"), "");
  assert.equal(srv.normalizeImdbId("invalid"), "");
});

test("parseSizeToBytes: handles supported units and invalid sizes", () => {
  assert.equal(srv.parseSizeToBytes("1 GiB"), 1024 ** 3);
  assert.equal(srv.parseSizeToBytes("1.5 GB"), Math.floor(1.5 * 1024 ** 3));
  assert.equal(srv.parseSizeToBytes("Size: 2 TB"), 2 * 1024 ** 4);
  assert.equal(srv.parseSizeToBytes("4 PB"), 0);
});

test("parseDateToRfc822: handles compound relative ages and named relative times", () => {
  const now = Date.UTC(2026, 10, 18, 12);
  assert.equal(
    srv.parseDateToRfc822("1 day and 2 hours ago", now),
    new Date(now - 26 * 60 * 60 * 1000).toUTCString(),
  );
  assert.equal(
    srv.parseDateToRfc822("a week ago", now),
    new Date(now - 7 * 24 * 60 * 60 * 1000).toUTCString(),
  );
  assert.equal(srv.parseDateToRfc822("just now", now), new Date(now).toUTCString());
});

test("extractSearchInputs: extracts IMDb IDs from {ImdbId:...} and tt tokens without misclassifying numeric titles", () => {
  const p1 = srv.extractSearchInputs(
    new URLSearchParams("t=search&q=%7BImdbId%3Att0903747%7D"),
  );
  assert.equal(p1.imdbId, "tt0903747");
  assert.equal(p1.q, "");

  const p2 = srv.extractSearchInputs(
    new URLSearchParams("t=tvsearch&q=%7BImdbId%3A903747%7D+Season+1+Ep+2"),
  );
  assert.equal(p2.imdbId, "tt0903747");
  assert.equal(p2.q, "S01E02");

  const p3 = srv.extractSearchInputs(
    new URLSearchParams("t=tvsearch&q=tt0903747&season=1&ep=3"),
  );
  assert.equal(p3.imdbId, "tt0903747");
  assert.equal(p3.q, "S01E03");

  const p4 = srv.extractSearchInputs(
    new URLSearchParams("t=tvsearch&q=90210&season=1"),
  );
  assert.equal(p4.imdbId, "");
  assert.equal(p4.q, "90210 S01");

  const p5 = srv.extractSearchInputs(new URLSearchParams("t=movie&q=1917"));
  assert.equal(p5.imdbId, "");
  assert.equal(p5.q, "1917");
});

test("buildSearchQuery: respects stripSeasonFromSearch, season upgrades, and daily episodes", () => {
  const prev = srv.getConfig().stripSeasonFromSearch;
  try {
    srv.setConfigForTest({ stripSeasonFromSearch: true });
    assert.equal(
      srv.buildSearchQuery(new URLSearchParams("t=tvsearch&q=Show+Season+2+Ep+4")),
      "Show S02E04",
    );
    assert.equal(
      srv.buildSearchQuery(
        new URLSearchParams("t=tvsearch&q=Show+Season+2&season=2&ep=4"),
      ),
      "Show S02E04",
    );
    assert.equal(
      srv.buildSearchQuery(
        new URLSearchParams("t=tvsearch&q=The+Daily+Show&season=2026&ep=11/18"),
      ),
      "The Daily Show 2026.11.18",
    );

    srv.setConfigForTest({ stripSeasonFromSearch: false });
    assert.equal(
      srv.buildSearchQuery(new URLSearchParams("t=tvsearch&q=Show+Season+2+Ep+4")),
      "Show Season 2 Ep 4",
    );
  } finally {
    srv.setConfigForTest({ stripSeasonFromSearch: prev });
  }
});

test("extractSearchInputs: routes RSS sync to latest uploads and protects unsupported IDs", () => {
  const radarr = srv.extractSearchInputs(
    new URLSearchParams("t=movie&cat=2000&extended=1&offset=0&limit=100"),
  );
  assert.equal(radarr.isRssSync, true);
  assert.equal(radarr.filters.extCat, "1");
  assert.equal(radarr.filters.sort, "age");
  assert.equal(radarr.filters.order, "desc");
  assert.equal(radarr.filters.age, "");

  const tvAnime = srv.extractSearchInputs(
    new URLSearchParams("t=tvsearch&cat=5000,5070&extended=1"),
  );
  assert.equal(tvAnime.isRssSync, true);
  assert.equal(tvAnime.filters.extCat, "");
  assert.equal(tvAnime.filters.age, "0");

  const tmdbOnly = srv.extractSearchInputs(
    new URLSearchParams("t=movie&tmdbid=12345"),
  );
  assert.equal(tmdbOnly.unsupportedIdOnly, true);
  assert.equal(tmdbOnly.isRssSync, false);
});

test("filterItemsByCategory: keeps unclassified rows and drops explicit non-video categories", () => {
  const items = [
    { id: "1", category: 2000 },
    { id: "2", category: 5000 },
    { id: "3", category: 5070 },
    { id: "4", category: 7000 },
    { id: "5", category: 4050 },
    { id: "6", category: 6000 },
  ];

  assert.deepEqual(
    srv.filterItemsByCategory(items, "2000").map((x) => x.id),
    ["1", "4"],
  );
  assert.deepEqual(
    srv.filterItemsByCategory(items, "5000,5070").map((x) => x.id),
    ["2", "3", "4"],
  );
  assert.equal(srv.filterItemsByCategory(items, "").length, 6);
});

test("resolveItemCategories: maps unclassified items to the requested media category", () => {
  const rawItems = [
    {
      id: "1",
      title: "Breaking Bad Season 1 COMPLETE 1080p BluRay x265-PSA",
      category: 7000,
    },
    { id: "2", title: "Dune Part Two 2024 1080p BluRay x264", category: 7000 },
    { id: "3", title: "Explicit TV Item", category: 5000 },
  ];

  assert.deepEqual(
    srv.resolveItemCategories(rawItems, "5000", "tvsearch").map((x) => x.category),
    [5000, 5000, 5000],
  );
  assert.deepEqual(
    srv.resolveItemCategories(rawItems, "2000", "movie").map((x) => x.category),
    [2000, 2000, 5000],
  );
  assert.deepEqual(
    srv.resolveItemCategories(rawItems, "5070", "tvsearch").map((x) => x.category),
    [5070, 5070, 5000],
  );
  assert.deepEqual(
    srv
      .resolveItemCategories(rawItems, "2000,5000,5070", "search")
      .map((x) => x.category),
    [5000, 2000, 5000],
  );
});

test("mergeSearchItems: deduplicates by id and keeps item-level imdbId", () => {
  const imdbItems = [{ id: "1001", title: "A", imdbId: "tt0903747" }];
  const textItems = [
    { id: "1001", title: "A" },
    { id: "1002", title: "B", category: 7000 },
  ];

  const merged = srv.mergeSearchItems(imdbItems, textItems);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].imdbId, "tt0903747");
  assert.equal(merged[1].imdbId, undefined);
});

test("paginateItems: slices by offset and limit", () => {
  const items = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1) }));

  const page1 = srv.paginateItems(
    items,
    new URLSearchParams("offset=0&limit=10"),
  );
  assert.equal(page1.length, 10);
  assert.equal(page1[0].id, "1");

  const page2 = srv.paginateItems(
    items,
    new URLSearchParams("offset=20&limit=10"),
  );
  assert.deepEqual(
    page2.map((x) => x.id),
    ["21", "22", "23", "24", "25"],
  );

  const capped = srv.paginateItems(items, new URLSearchParams("limit=500"));
  assert.equal(capped.length, 25);
});

test("setLimitedCache: does not evict other keys when updating an existing key", () => {
  const map = new Map();
  srv.setLimitedCache(map, "a", "1", 2, 60000);
  srv.setLimitedCache(map, "b", "2", 2, 60000);
  srv.setLimitedCache(map, "a", "1-updated", 2, 60000);

  assert.equal(map.size, 2);
  assert.equal(map.has("a"), true);
  assert.equal(map.has("b"), true);
});

test("torznabResultsXml: includes imdb attributes, freeleech factors, and download links", () => {
  const items = [
    {
      id: "999",
      title: "Life.2009.S01E01.1080p",
      downloadUrl: "http://proxy.example/download?id=999&path=%2Flife-999%2F",
      commentsUrl: "https://ext.to/life-999/",
      pubDate: "Wed, 18 Nov 2026 12:00:00 GMT",
      category: 5000,
      size: 1024,
      seeders: 10,
      leechers: 2,
      imdbId: "tt1533395",
    },
  ];

  const xml = srv.torznabResultsXml(items);
  assert.match(xml, /name="imdb" value="1533395"/);
  assert.match(xml, /name="imdbid" value="tt1533395"/);
  assert.match(xml, /name="downloadvolumefactor" value="0"/);
  assert.match(xml, /name="uploadvolumefactor" value="1"/);
  assert.match(
    xml,
    /<enclosure url="http:\/\/proxy\.example\/download\?id=999&amp;path=%2Flife-999%2F"/,
  );
  assert.match(
    xml,
    /<comments>https:\/\/ext\.to\/life-999\/<\/comments>/,
  );

  const noImdb = srv.torznabResultsXml([{ ...items[0], imdbId: "" }]);
  assert.doesNotMatch(noImdb, /name="imdbid"/);
});

test("/api: rejects unauthorized and invalid queries without contacting the upstream", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected upstream request");
  });

  assert.equal((await request("/api?t=caps")).status, 200);
  const unauthorized = await request("/api?t=search&q=Example");
  assert.equal(unauthorized.status, 403);
  assert.match(unauthorized.body, /code="100"/);

  const invalid = await request(`/api?t=movie&imdbid=invalid&apikey=${apiKey}`);
  assert.equal(invalid.status, 400);
  assert.match(invalid.body, /code="201"/);

  const unsupported = await request(
    `/api?t=tvsearch&tvdbid=123&season=1&apikey=${apiKey}`,
  );
  assert.equal(unsupported.status, 200);
  assert.doesNotMatch(unsupported.body, /<item>/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("/api: fetches upstream HTML directly, caches it, and returns Torznab XML", async (t) => {
  srv.setConfigForTest({ solverUrl });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(`
    <table class="search-table"><tr>
      <td><a href="/example-123/">Example Release</a></td>
      <td>1 GiB</td><td></td><td>1 day</td><td>10</td><td>2</td>
    </tr></table>`),
  );
  const path = `/api?t=search&q=Example&apikey=${apiKey}`;

  const res = await request(path);
  assert.equal(res.status, 200);
  assert.match(res.body, /<title>Example Release<\/title>/);
  assert.match(res.body, /\/download\?id=123&amp;path=%2Fexample-123%2F/);
  assert.equal((await request(path)).status, 200);
  assert.equal(fetch.mock.callCount(), 1);
  const url = new URL(fetch.mock.calls[0].arguments[0]);
  assert.equal(url.origin, upstream);
  assert.equal(url.pathname, "/browse/");
  assert.equal(url.searchParams.get("q"), "Example");
  assert.equal(url.searchParams.has("apikey"), false);

  const health = JSON.parse((await request("/health")).body);
  assert.equal(health.ok, true);
  assert.equal(health.baseUrl, upstream);
  assert.equal(health.searchCacheItems, 1);

  const cleared = JSON.parse((await request("/cache/clear")).body);
  assert.equal(cleared.clearedSearches, 1);
  const clearedAgain = JSON.parse((await request("/cache/clear", "POST")).body);
  assert.equal(clearedAgain.clearedSearches, 0);
});

test("/api: reports blocked upstream requests instead of returning an empty feed", async (t) => {
  srv.setConfigForTest({ solverUrl });
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response("Blocked", { status: 403 }),
  );
  const res = await request(`/api?t=search&q=Example&apikey=${apiKey}`);
  assert.equal(res.status, 500);
  assert.match(res.body, /code="900".*HTTP 403/);
  assert.equal(fetch.mock.callCount(), 1);
});

test("/api: retries a challenged EXT search through the shared solver", async (t) => {
  srv.setConfigForTest({ solverUrl });
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url !== solverUrl) {
      return new Response("Challenge", {
        status: 403,
        headers: { "cf-mitigated": "challenge" },
      });
    }

    const request = JSON.parse(options.body);
    assert.equal(options.method, "POST");
    assert.equal(request.cmd, "request.get");
    assert.equal(request.url, `${upstream}/browse/?q=Example&with_adult=1`);
    return Response.json({
      status: "ok",
      solution: {
        status: 200,
        url: request.url,
        response: '<table class="search-table"><tr><td><a href="/example-123/">Solved Release</a></td></tr></table>',
      },
    });
  });

  const res = await request(`/api?t=search&q=Example&apikey=${apiKey}`);
  assert.equal(res.status, 200);
  assert.match(res.body, /<title>Solved Release<\/title>/);
  assert.equal(fetch.mock.callCount(), 2);
});

test("/api: rejects a solver response from another origin", async (t) => {
  srv.setConfigForTest({ solverUrl });
  t.mock.method(globalThis, "fetch", async (url) =>
    url === solverUrl
      ? Response.json({
          status: "ok",
          solution: { status: 200, url: "https://other.example/", response: "<html></html>" },
        })
      : new Response("Challenge", {
          status: 403,
          headers: { "cf-mitigated": "challenge" },
        }),
  );
  const res = await request(`/api?t=search&q=Example&apikey=${apiKey}`);
  assert.equal(res.status, 500);
  assert.match(res.body, /code="900".*same-origin EXT page/);
});

test("/download: refreshes the detail page after an AJAX challenge and retries directly", async (t) => {
  srv.setConfigForTest({ solverUrl });
  const detailUrl = `${upstream}/example-123/`;
  const ajaxUrl = `${upstream}/ajax/getTorrentMagnet.php`;
  const detail = (csrf) => `<script>window.pageToken = 'page'; window.csrfToken = '${csrf}';</script>`;
  let posts = 0;
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === detailUrl) {
      const response = new Response(detail("direct"));
      Object.defineProperty(response, "url", { value: url });
      return response;
    }
    if (url === solverUrl) {
      const request = JSON.parse(options.body);
      assert.equal(request.cmd, "request.get");
      assert.equal(request.url, detailUrl);
      return Response.json({
        status: "ok",
        solution: {
          status: 200,
          url: detailUrl,
          response: detail("solved"),
          userAgent: "Test Solver",
          cookies: [
            { name: "clearance", value: "ok", domain: "upstream.example", path: "/" },
            { name: "wrong", value: "omit", domain: "other.example", path: "/" },
          ],
        },
      });
    }
    assert.equal(url, ajaxUrl);
    assert.equal(options.method, "POST");
    if (++posts === 1) {
      return new Response("Challenge", {
        status: 403,
        headers: { "cf-mitigated": "challenge" },
      });
    }
    assert.equal(options.headers.cookie, "clearance=ok");
    assert.equal(options.headers["user-agent"], "Test Solver");
    assert.equal(new URLSearchParams(options.body).get("sessid"), "solved");
    return Response.json({ magnet: "magnet:?xt=urn:btih:12345" });
  });

  const res = await request("/download?id=123&path=%2Fexample-123%2F");
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, "magnet:?xt=urn:btih:12345");
  assert.equal(fetch.mock.callCount(), 4);
});

test("/download: resolves an inline upstream magnet and caches the redirect", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response(
      '<a href="magnet:?xt=urn:btih:12345&amp;dn=Example%20Release">Download</a>',
    ),
  );
  const path = "/download?id=123&path=%2Fexample-123%2F";

  for (let i = 0; i < 2; i++) {
    const res = await request(path);
    assert.equal(res.status, 302);
    assert.equal(res.headers.Location, "magnet:?xt=urn:btih:12345&dn=Example%20Release");
  }
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], `${upstream}/example-123/`);
});

test("/download: rejects invalid parameters without contacting the upstream", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected upstream request");
  });
  for (const query of [
    "",
    "id=abc&path=/example/",
    "id=123&path=//example.test/",
    "id=123&path=/../example/",
  ]) {
    assert.equal((await request(`/download?${query}`)).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("/: shows connection details and client setup instructions without upstream requests", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected upstream request");
  });
  const res = await request("/");
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.match(res.body, /id="torznab-url"[^>]*value="http:\/\/proxy\.example\/api"/);
  assert.match(res.body, /id="api-key"[^>]*value="test-key"/);
  assert.match(res.body, /Endpoint: <code>Not configured<\/code>/);
  assert.match(res.body, /Status: <strong>Disabled<\/strong>/);
  assert.match(res.body, /Generic Torznab/);
  assert.match(res.body, /Using Jackett/);
  assert.match(res.body, /does not offer a Generic Torznab URL import/);
  assert.match(res.body, /Anyone who can access this page can see your API key/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("/: checks the configured solver API without exposing URL parameters", async (t) => {
  const url = `${solverUrl}?token=private-value`;
  srv.setConfigForTest({ solverUrl: url });
  const fetch = t.mock.method(globalThis, "fetch", async (target, options) => {
    assert.equal(target, url);
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, "manual");
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  });

  const res = await request("/");
  assert.equal(res.status, 200);
  assert.ok(res.body.includes(`<code>${solverUrl}</code>`));
  assert.match(res.body, /Status: <strong>Reachable<\/strong>/);
  assert.doesNotMatch(res.body, /private-value/);
  assert.equal((await request("/health")).status, 200);
  assert.equal(fetch.mock.callCount(), 1);
});

test("/: renders solver errors without failing the landing page", async (t) => {
  srv.setConfigForTest({ solverUrl });
  t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 404 }),
  );
  const wrongEndpoint = await request("/");
  assert.equal(wrongEndpoint.status, 200);
  assert.match(wrongEndpoint.body, /Check failed \(unexpected HTTP 404\)/);

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const unreachable = await request("/");
  assert.equal(unreachable.status, 200);
  assert.match(unreachable.body, /Status: <strong>Unreachable<\/strong>/);
});

test("/: uses reverse-proxy headers and escapes connection details", async () => {
  srv.setConfigForTest({ apiKey: 'secret"><script>alert(1)</script>&' });
  const res = await request("/", "GET", {
    "x-forwarded-proto": "https, http",
    "x-forwarded-host": 'proxy.example:8443"><script>alert(2)</script>, internal',
  });
  assert.equal(res.status, 200);
  assert.match(
    res.body,
    /value="https:\/\/proxy\.example:8443&quot;&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt;\/api"/,
  );
  assert.match(
    res.body,
    /value="secret&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;&amp;"/,
  );
  assert.doesNotMatch(res.body, /<script>/);
  assert.doesNotMatch(res.body, /, internal/);
});

test("removed management routes and non-GET landing requests return 404", async () => {
  for (const path of ["/warm", "/session/reset"]) {
    assert.equal((await request(path)).status, 404);
  }
  assert.equal((await request("/", "POST")).status, 404);
});
