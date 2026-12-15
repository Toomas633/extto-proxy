function xmlEscape(s) {
  return String(s ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function safeFromCodePoint(cp, fallback) {
  if (
    !Number.isInteger(cp) ||
    cp < 0 ||
    cp > 0x10ffff ||
    (cp >= 0xd800 && cp <= 0xdfff)
  ) {
    return fallback;
  }
  return String.fromCodePoint(cp);
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (match, dec) => safeFromCodePoint(Number(dec), match))
    .replace(/&#x([0-9a-f]+);/gi, (match, hex) =>
      safeFromCodePoint(Number.parseInt(hex, 16), match),
    )
    .replace(/&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function stripTags(s) {
  return decodeEntities(
    String(s || "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^<>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function pick(re, s) {
  const m = re.exec(String(s || ""));
  return m ? m[1] : "";
}

module.exports = { xmlEscape, decodeEntities, stripTags, pick };
