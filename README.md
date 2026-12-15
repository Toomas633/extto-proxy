# EXT Proxy

**Use EXT as a Torznab indexer for Prowlarr, Sonarr, or Radarr.**

[Docker Compose](#docker-compose) · [Local setup](#run-locally-with-env) · [Client setup](#connect-a-torznab-client) · [Shared solver](#optional-reuse-a-shared-solver) · [API](#torznab-api)

EXT Proxy runs in Docker or directly with Node.js. It searches EXT directly, resolves magnet links on request, and can reuse an existing FlareSolverr or Byparr instance. Prowlarr and Jackett are not required as search backends.

> [!IMPORTANT]
> The landing page displays your API key to anyone who can reach it. Use a private key and keep the service on a trusted network or behind access controls.

## Docker Compose

Save the following as `docker-compose.yml`. No `.env` file is required:

```yaml
services:
  extto-torznab-proxy:
    image: ghcr.io/toomas633/extto-proxy:latest
    container_name: extto-proxy
    environment:
      TZ: UTC
      BASE_URL: "${BASE_URL:-https://extranet.torrentbay.st}"
      SOLVER_URL: "${SOLVER_URL-http://flaresolverr:8191/v1}"
      API_KEY: "${API_KEY:-generate_your_api_key_here}"
      WITH_ADULT: "${WITH_ADULT:-true}"
      STRIP_SEASON_FROM_SEARCH: "${STRIP_SEASON_FROM_SEARCH:-true}"
      ENABLE_IMDB_SEARCH: "${ENABLE_IMDB_SEARCH:-true}"
    ports:
      - "8998:8998"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:8998/health >/dev/null || exit 1"]
      interval: 120s
      timeout: 10s
      retries: 3
      start_period: 60s
    restart: unless-stopped
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
```

Replace the `API_KEY` value with your own secret key, then start the service:

```sh
docker compose up -d
```

Open [http://localhost:8998/](http://localhost:8998/) on the Docker host, or use `http://YOUR_HOST:8998/` from another machine. The landing page shows your Torznab URL, API key, and solver status.

### Environment variables

The Docker image uses these defaults when you omit a variable. Compose also applies defaults to empty values, except for `SOLVER_URL`: explicitly set `SOLVER_URL=` to disable the solver.

| Variable | Docker default | Purpose |
| --- | --- | --- |
| `BASE_URL` | `https://extranet.torrentbay.st` | EXT site to search. Alternatively, use `https://ext.to`. |
| `SOLVER_URL` | `http://flaresolverr:8191/v1` | Full URL to a shared FlareSolverr or Byparr `/v1` endpoint. Set it to an empty string to disable the solver. |
| `API_KEY` | `generate_your_api_key_here` | Required for searches. Replace the placeholder before use. |
| `WITH_ADULT` | `true` | Include adult results when searching EXT. |
| `STRIP_SEASON_FROM_SEARCH` | `true` | Normalize season and episode text for EXT searches. |
| `ENABLE_IMDB_SEARCH` | `true` | Enable IMDb ID searches and advertise them in Torznab capabilities. |

## Docker without Compose

Set a private API key and omit any other variables whose defaults you want to keep. To override a default, add another `-e NAME=value` option before the image name.

```sh
docker run -d --name extto-proxy -p 8998:8998 -e API_KEY=replace_with_your_secret ghcr.io/toomas633/extto-proxy:latest
```

## Run locally with `.env`

1. Copy [`.env.example`](./.env.example) to `.env` in the repository root:
   - macOS/Linux: `cp .env.example .env`
   - PowerShell: `Copy-Item .env.example .env`
2. Set a private `API_KEY` and keep the five required variables set. Docker defaults do not apply when running Node.js directly. Leave `SOLVER_URL` blank for direct requests only.
3. Use **Node.js 26** to start the proxy and load `.env`:

   ```sh
   node --env-file=.env server.js
   ```

Open [http://localhost:8998/](http://localhost:8998/) for the landing page. Stop the Docker Compose instance first if it is already using port `8998`. The port, cache limits, and cache lifetimes are set in code rather than environment variables.

## Optional: reuse a shared solver

Set `SOLVER_URL` in the Compose environment or local `.env` to an existing solver's `/v1` endpoint, such as `http://flaresolverr:8191/v1` or `http://byparr:8191/v1`. The solver must be reachable **from the proxy**. Use its service name on a shared Docker network or its published host address. Only use a trusted solver.

> [!NOTE]
> The landing page checks whether the solver API responds, not whether it can solve a challenge. The `/health` endpoint still checks only the proxy.

The proxy still tries EXT directly first. It sends an EXT page request to the solver only when EXT identifies the response as a Cloudflare challenge. If a magnet POST is challenged, the proxy can refresh the detail page through the solver and retry the POST directly with the resulting cookies and user agent. This works only if EXT accepts those cookies on the direct connection; use the same public egress IP for both services. The fallback does not retry ordinary upstream HTTP errors.

You can share the instance already configured in Prowlarr or Jackett, but their settings do not automatically apply to this proxy's upstream requests. No additional solver container or Prowlarr indexer proxy tag is needed.

## Connect a Torznab client

The landing page at `/` displays the connection details and setup steps. The Torznab API URL is:

```text
http://YOUR_HOST:8998/api
```

> [!TIP]
> Use an address the client can reach. On a shared Docker network, use the proxy service name and port (for example `http://extto-torznab-proxy:8998/api`), not `localhost`. Otherwise, use the Docker host's address and published port. Behind a reverse proxy, set the forwarded host and protocol headers so the landing page displays the correct URL.

### Prowlarr

1. In **Indexers**, choose **Add Indexer** and select **Generic Torznab**.
2. Set the URL to the proxy base URL, such as `http://YOUR_HOST:8998` (without `/api`).
3. Set **API Path** to `/api` and enter the proxy's API key from the landing page.
4. Test and save. The advertised categories are Movies (`2000`), TV (`5000`), and Anime (`5070`).
5. Configure Prowlarr's Apps settings if you want to sync the indexer to Sonarr or Radarr.

See the [Prowlarr indexer documentation](https://wiki.servarr.com/en/prowlarr/indexers).

### Jackett, Sonarr, and Radarr

Jackett provides Torznab endpoints for the indexers it supports; it is not a Generic Torznab URL importer for arbitrary external services. To use this proxy alongside Jackett, add it directly to Sonarr or Radarr as a custom Torznab indexer:

1. In the application, open **Settings → Indexers → Add → Torznab → Custom**.
2. Use the proxy base URL (for example `http://YOUR_HOST:8998`), set **API Path** to `/api`, and enter this proxy's API key—not Jackett's key.
3. Test and save. Choose the relevant categories for the application.

Keep using Jackett's own configured indexers as usual; this proxy is a separate indexer.

## Torznab API

| Endpoint | Purpose |
| --- | --- |
| `GET /` | Connection details, solver status, and client setup. |
| `GET /api?t=caps` | Torznab capabilities XML; no key required. |
| `GET /api?t=search&apikey=KEY&q=QUERY` | General search. |
| `GET /api?t=movie&apikey=KEY&q=QUERY` | Movie search. |
| `GET /api?t=tvsearch&apikey=KEY&q=QUERY` | TV search; accepts `season` and `ep`. |
| `GET /download?id=ID&path=PATH` | Resolves a result's magnet and redirects to it. |
| `GET /health` | Proxy health and cache status (JSON). Used by Docker's health check. |
| `GET` or `POST /cache/clear` | Clears all in-memory caches. **Unauthenticated.** |

Search requests require the configured API key in the `apikey` query parameter. The capabilities endpoint does not require authentication. The proxy also accepts supported Torznab category, offset, and limit parameters. IMDb ID search is enabled by default and can be disabled with `ENABLE_IMDB_SEARCH`.

The search cache lasts 3 minutes and holds up to 250 entries. The magnet cache lasts 24 hours and holds up to 5,000 entries. Both are in-memory and are cleared when the process restarts.

## Troubleshooting

- **Proxy not responding:** Check `http://YOUR_HOST:8998/health` and the container logs.
- **Torznab authentication error:** Check that the client is using the key shown on the landing page.
- **Cloudflare challenge:** Check that `SOLVER_URL` is set and reachable from the proxy. Unsolved challenges are reported as errors.

## Development

`server.js` is the HTTP entry point. The `src/` modules handle Torznab search, EXT response parsing, downloads, the shared solver, and the landing page.

In VS Code, open **Run and Debug** and choose **Run Server (.env)** or **Run Tests**.

Run the test suite with Node.js:

```sh
node --test
```
