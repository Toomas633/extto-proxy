const { config } = require("./config");
const { getPublicBaseUrl } = require("./http");
const { xmlEscape } = require("./text");
const { checkSolverStatus } = require("./upstream");

const favicon = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    '<rect width="64" height="64" rx="14" fill="#76e3cd"/>' +
    '<path d="M27 21H14v22h13M14 32h11m11-11 14 22m0-22L36 43" fill="none" stroke="#0c111b" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
    "</svg>",
);

async function landingPageHtml(req) {
  const baseUrl = xmlEscape(getPublicBaseUrl(req));
  const apiKey = xmlEscape(config.apiKey);
  const solver = config.solverUrl ? new URL(config.solverUrl) : null;
  const solverEndpoint = solver
    ? xmlEscape(solver.origin + solver.pathname)
    : "Not configured";
  const solverStatus = solver
    ? await checkSolverStatus(solver.href)
    : "Disabled";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>EXT Proxy</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${favicon}">
  <style>
    :root {
      color-scheme: dark;
      font: 16px/1.6 system-ui, sans-serif;
      --background: #0c111b;
      --surface: #151d2b;
      --ink: #edf3fa;
      --muted: #aab8ca;
      --border: #2f3d50;
      --accent: #76e3cd;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      background: radial-gradient(ellipse at 70% 0, #153537 0, transparent 34rem), var(--background);
      color: var(--ink);
    }
    main { width: min(100% - 2rem, 68rem); margin: 0 auto; padding: 1.5rem 0 3rem; }
    h1, h2, h3 { margin: 0; line-height: 1.15; }
    h1 { margin: .55rem 0 .8rem; font-size: clamp(2.5rem, 7vw, 4.5rem); letter-spacing: -.05em; }
    h2 { font-size: 1.3rem; }
    h3 { font-size: 1.1rem; }
    p { margin: .7rem 0 0; color: var(--muted); }
    code { overflow-wrap: anywhere; }
    a { color: var(--accent); text-underline-offset: .22em; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
    .topbar, nav { display: flex; align-items: center; flex-wrap: wrap; gap: .75rem 1.2rem; }
    .topbar { justify-content: space-between; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
    .brand { display: inline-flex; align-items: center; gap: .7rem; font-weight: 750; }
    .mark { padding: .2rem .5rem; border-radius: .45rem; color: var(--background); background: var(--accent); }
    nav a { font-size: .9rem; }
    .hero { padding: clamp(2rem, 6vw, 4.5rem) 0 2rem; }
    .eyebrow { color: var(--accent); font-size: .75rem; font-weight: 750; letter-spacing: .14em; text-transform: uppercase; }
    .hero > p:last-child { max-width: 45ch; font-size: 1.1rem; }
    .overview, .guides { display: grid; gap: 1rem; }
    .card { min-width: 0; background: var(--surface); border: 1px solid var(--border); border-radius: 1rem; padding: clamp(1rem, 3vw, 1.55rem); }
    .subheading { margin-top: .35rem; }
    label { display: block; font-weight: 650; margin-top: 1rem; }
    input {
      width: 100%;
      min-width: 0;
      margin-top: .35rem;
      padding: .65rem .85rem;
      border: 1px solid #52647a;
      border-radius: .55rem;
      background: var(--background);
      color: var(--ink);
      font: .9rem/1.5 ui-monospace, monospace;
    }
    .status strong {
      display: inline-block;
      padding: .12rem .55rem;
      border-radius: 1rem;
      background: #413018;
      color: #ffda8b;
      font-size: .85rem;
    }
    .status[data-status="Reachable"] strong { color: var(--accent); background: #163d3b; }
    .status[data-status="Disabled"] strong { color: var(--ink); background: #344255; }
    .warning { margin-top: 1rem; padding: .75rem .9rem; border-inline-start: .2rem solid #e8ba69; background: #2c231b; color: #f8dca8; }
    .setup { margin-top: 2rem; }
    .guides { margin-top: 1rem; }
    ol { padding-inline-start: 1.35rem; margin-block: .8rem; }
    li { padding-inline-start: .2rem; margin-block: .5rem; }
    li::marker { color: var(--accent); font-weight: 750; }
    @media (min-width: 48rem) {
      .overview { grid-template-columns: 3fr 2fr; }
      .guides { grid-template-columns: repeat(2, 1fr); }
    }
  </style>
</head>
<body>
  <main>
    <header class="topbar">
      <div class="brand"><span class="mark" aria-hidden="true">EX</span> EXT Proxy</div>
      <nav aria-label="On this page">
        <a href="#connection">Connection</a>
        <a href="#solver">Solver</a>
        <a href="#setup">Setup</a>
      </nav>
    </header>
    <div class="hero">
      <p class="eyebrow">EXT Proxy / Torznab</p>
      <h1>Connect EXT to your media stack.</h1>
      <p>Set up EXT as a Torznab indexer for Prowlarr, Sonarr, or Radarr.</p>
    </div>
    <div class="overview">
      <section class="card" aria-labelledby="connection">
        <h2 id="connection">Connection details</h2>
        <p class="subheading">Use these values when configuring your indexer.</p>
        <label for="torznab-url">Torznab URL</label>
        <input id="torznab-url" type="text" readonly value="${baseUrl}/api" spellcheck="false">
        <label for="api-key">API key</label>
        <input id="api-key" type="text" readonly value="${apiKey}" spellcheck="false">
        <p><a href="/api?t=caps">View Torznab capabilities</a></p>
        <p>Use an address your client can reach. In Docker, use the proxy service name and port <code>8998</code> on a shared network, or the Docker host's address and published port.</p>
        <p class="warning"><strong>Keep this page private.</strong> Anyone who can access this page can see your API key. Replace <code>generate_your_api_key_here</code> with your own secret <code>API_KEY</code>.</p>
      </section>
      <section class="card" aria-labelledby="solver">
        <h2 id="solver">Challenge solver</h2>
        <p>Endpoint: <code>${solverEndpoint}</code></p>
        <p class="status" data-status="${xmlEscape(solverStatus)}">Status: <strong>${xmlEscape(solverStatus)}</strong></p>
        <p>This checks whether the solver API responds, not whether it can solve an EXT challenge.</p>
      </section>
    </div>
    <section class="setup" aria-labelledby="setup">
      <h2 id="setup">Indexer setup</h2>
      <div class="guides">
        <section class="card" aria-labelledby="prowlarr">
          <h3 id="prowlarr">Add to Prowlarr</h3>
          <ol>
            <li>Open <strong>Indexers &gt; Add Indexer</strong> and select <strong>Generic Torznab</strong>.</li>
            <li>Set the name to <strong>EXT</strong> and the URL to <code>${baseUrl}</code> (without <code>/api</code>).</li>
            <li>Enable advanced settings if needed and set <strong>API Path</strong> to <code>/api</code>.</li>
            <li>Paste the API key shown above into <strong>API Key</strong>.</li>
            <li>Click <strong>Test</strong>, then <strong>Save</strong>. Configure <strong>Settings &gt; Apps</strong> to sync to Sonarr or Radarr.</li>
          </ol>
          <p><a href="https://wiki.servarr.com/en/prowlarr/indexers">Prowlarr indexer documentation</a></p>
        </section>
        <section class="card" aria-labelledby="jackett">
          <h3 id="jackett">Using Jackett</h3>
          <p>Jackett does not offer a Generic Torznab URL import. Add this proxy directly to Sonarr or Radarr alongside your existing Jackett indexers:</p>
          <ol>
            <li>Open <strong>Settings &gt; Indexers &gt; Add &gt; Torznab &gt; Custom</strong>.</li>
            <li>Set the name to <strong>EXT</strong>, the URL to <code>${baseUrl}</code>, and <strong>API Path</strong> to <code>/api</code>.</li>
            <li>Paste this proxy's API key shown above, not your Jackett API key.</li>
            <li>Select Movies (2000) in Radarr or TV (5000) / Anime (5070) in Sonarr, then click <strong>Test</strong> and <strong>Save</strong>.</li>
          </ol>
          <p><a href="https://github.com/Jackett/Jackett#introduction">How Jackett works</a></p>
        </section>
      </div>
    </section>
  </main>
</body>
</html>`;
}

module.exports = { landingPageHtml };
