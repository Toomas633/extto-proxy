const { PORT } = require("./config");

function getPublicBaseUrl(req) {
  const headers = req?.headers || {};
  const forwardedProto = String(headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const proto =
    forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : "http";
  const forwardedHost = String(headers["x-forwarded-host"] || "")
    .split(",")[0]
    .trim();
  const host = forwardedHost || headers.host || `localhost:${PORT}`;

  return `${proto}://${host}`;
}

function send(res, status, type, body) {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
  });
  res.end(body);
}

module.exports = { getPublicBaseUrl, send };
