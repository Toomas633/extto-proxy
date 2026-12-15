# Copilot instructions for EXT Proxy

## Runtime and code layout

- This is a dependency-free Node.js 26 service that exposes EXT search results as a Torznab indexer. Use CommonJS (`require`, `module.exports`) and built-in Node APIs. There is no package installation or build step.
- Keep HTTP routing in `server.js` and feature logic in `src/`: `torznab.js` owns API responses, `search-query.js` and `search-results.js` handle query construction and result parsing, `download.js` resolves magnets, and `upstream.js` handles upstream HTTP. Reuse the helpers in `http.js`, `text.js`, `cache.js`, and `log.js`.
- Keep `server.js` safe to import without binding a port, reading environment configuration, or starting background timers. The tests import its exports and invoke the request handler directly.

## Compatibility and configuration

- Preserve Torznab client compatibility when changing searches: check capabilities against the parameters actually accepted, and verify XML escaping, category filtering, and pagination. Search requires the configured API key; capabilities do not.
- Keep environment validation in `src/config.js`. When changing settings or defaults, check `Dockerfile`, `docker-compose.yml`, `.env.example`, and `README.md` for matching examples and documentation. Docker supplies defaults; direct Node startup requires local configuration. An empty `SOLVER_URL` disables the optional solver.
- Use placeholder API keys in examples and tests. Do not commit `.env` or log real keys. Document intentional changes to endpoint behavior or response formats in `README.md`.

## Local development and tests

- With a configured `.env`, start the service with `node --env-file=.env server.js`. Run all tests with `node --test`, or run one file with `node --test test/server.test.js` or `node --test test/normalize-magnet.test.js`.
- Use `node:test` and `node:assert/strict`. For HTTP regressions, follow the existing in-process request helper, reset shared config and caches between cases, and mock `globalThis.fetch` with `t.mock.method` rather than contacting live services.
