const test = require("node:test");
const assert = require("node:assert/strict");
const { validateHeaderValue } = require("node:http");
const { normalizeMagnet } = require("../server.js");

test("normalizeMagnet: preserves standard valid magnet URIs", () => {
  const input = "magnet:?xt=urn:btih:3b5c3e7b1a2c4d5e6f7a8b9c0d1e2f3a4b5c6d7e&dn=Ubuntu-24.04";
  const result = normalizeMagnet(input);
  assert.equal(result, input);
});

test("normalizeMagnet: strips trailing and embedded CR, LF and control characters", () => {
  const input = "  magnet:?xt=urn:btih:1234567890abcdef\r\n\t  ";
  const result = normalizeMagnet(input);
  assert.equal(result, "magnet:?xt=urn:btih:1234567890abcdef");
  assert.equal(result.includes("\r"), false);
  assert.equal(result.includes("\n"), false);
});

test("normalizeMagnet: percent-encodes unencoded non-ASCII characters in display name", () => {
  const input = "magnet:?xt=urn:btih:12345&dn=Film Şahane (2024)";
  const result = normalizeMagnet(input);
  // Non-ASCII and spaces should be safely encoded
  assert.equal(result, "magnet:?xt=urn:btih:12345&dn=Film%20%C5%9Eahane%20(2024)");
  // Verify all characters are printable ASCII (33 to 126)
  assert.match(result, /^[\x21-\x7E]+$/);
});

test("normalizeMagnet: does NOT double-encode existing percent-encoded tracker parameters", () => {
  const input = "magnet:?xt=urn:btih:12345&dn=Test%20File&tr=udp%3A%2F%2Ftracker.example.com%3A6969%2Fannounce";
  const result = normalizeMagnet(input);
  assert.equal(result, input);
  assert.equal(result.includes("%25"), false, "Must not introduce double-encoding %25");
});

test("normalizeMagnet: throws on invalid inputs", () => {
  assert.throws(() => normalizeMagnet(null), /expected string/);
  assert.throws(() => normalizeMagnet(12345), /expected string/);
  assert.throws(() => normalizeMagnet("http://example.com/file.torrent"), /missing magnet:\? prefix/);
  assert.throws(() => normalizeMagnet(""), /missing magnet:\? prefix/);
});

test("normalizeMagnet: produces values safe for an HTTP Location header", () => {
  const problematicMagnets = [
    "magnet:?xt=urn:btih:12345&dn=Film Şahane\r\n",
    "magnet:?xt=urn:btih:12345\n\r",
    "magnet:?xt=urn:btih:12345&dn=Movie with spaces and umlauts: äöü ß",
    "magnet:?xt=urn:btih:12345&dn=Cyrillic Фильм",
  ];

  for (const raw of problematicMagnets) {
    const loc = normalizeMagnet(raw);
    validateHeaderValue("Location", loc);
    assert.match(loc, /^magnet:\?[\x21-\x7E]+$/);
  }
});
