const { decodeEntities, stripTags } = require("./text");

function normalizeTitle(s) {
  const placeholders = [];
  const protect = (match) => {
    const token = `__DOT_TOKEN_${placeholders.length}__`;
    placeholders.push(match);
    return token;
  };

  let out = stripTags(s)
    .replaceAll("_", " ")
    // Preserve YYYY.MM.DD daily episode dates
    .replace(/\b(?:19|20)\d{2}\.\d{2}\.\d{2}\b/g, protect)
    // Preserve H.264 / H.265 video codec tokens
    .replace(/\bH\.26[45]\b/gi, protect)
    // Preserve audio channel tokens such as 5.1, 7.1, 2.0 (including DDP5.1, AAC2.0, DD+5.1)
    .replace(/(?:[A-Za-z+]|\b)[1257]\.[01]\b/g, protect)
    .replaceAll(".", " ");

  out = out.replace(
    /__DOT_TOKEN_(\d+)__/g,
    (_, idx) => placeholders[Number(idx)],
  );

  return out.replace(/\s+/g, " ").trim();
}

const SIZE_UNIT_MULTIPLIERS = {
  B: 1,
  KB: 1024,
  KIB: 1024,
  MB: 1024 ** 2,
  MIB: 1024 ** 2,
  GB: 1024 ** 3,
  GIB: 1024 ** 3,
  TB: 1024 ** 4,
  TIB: 1024 ** 4,
};

function isSizeNumberCharacter(char) {
  return (char >= "0" && char <= "9") || char === "." || char === ",";
}

function isAsciiLetter(char) {
  return (char >= "A" && char <= "Z") || (char >= "a" && char <= "z");
}

function findSizeParts(raw) {
  for (let start = 0; start < raw.length; start++) {
    if (raw[start] < "0" || raw[start] > "9") continue;
    let numberEnd = start;
    while (numberEnd < raw.length && isSizeNumberCharacter(raw[numberEnd])) {
      numberEnd++;
    }

    let unitStart = numberEnd;
    while (unitStart < raw.length && /\s/.test(raw[unitStart])) unitStart++;
    let unitEnd = unitStart;
    while (unitEnd < raw.length && isAsciiLetter(raw[unitEnd])) unitEnd++;

    const unit = raw.slice(unitStart, unitEnd).toUpperCase();
    const multiplier = SIZE_UNIT_MULTIPLIERS[unit];
    if (typeof multiplier === "number") {
      return { numberText: raw.slice(start, numberEnd), multiplier };
    }
  }
  return null;
}

function parseSizeNumber(numberText) {
  let normalized = numberText;
  if (normalized.includes(",") && normalized.includes(".")) {
    normalized = normalized.replaceAll(",", "");
  } else if (normalized.includes(",")) {
    normalized = normalized.replaceAll(",", ".");
  }
  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function parseSizeToBytes(s) {
  const parts = findSizeParts(String(s || ""));
  if (!parts) return 0;
  const number = parseSizeNumber(parts.numberText);
  if (number === null) return 0;
  return Math.max(0, Math.floor(number * parts.multiplier));
}

const RELATIVE_AGE_UNITS = {
  s: "second",
  sec: "second",
  secs: "second",
  second: "second",
  seconds: "second",
  m: "minute",
  min: "minute",
  mins: "minute",
  minute: "minute",
  minutes: "minute",
  h: "hour",
  hr: "hour",
  hrs: "hour",
  hour: "hour",
  hours: "hour",
  d: "day",
  day: "day",
  days: "day",
  w: "week",
  wk: "week",
  wks: "week",
  week: "week",
  weeks: "week",
  mo: "month",
  mos: "month",
  month: "month",
  months: "month",
  y: "year",
  yr: "year",
  yrs: "year",
  year: "year",
  years: "year",
};

function subtractRelativeAgeUnit(date, amount, unit) {
  const unitType = Object.hasOwn(RELATIVE_AGE_UNITS, unit)
    ? RELATIVE_AGE_UNITS[unit]
    : null;
  if (!unitType) return null;

  if (unitType === "month") {
    date.setUTCMonth(date.getUTCMonth() - amount);
    return "long";
  }
  if (unitType === "year") {
    date.setUTCFullYear(date.getUTCFullYear() - amount);
    return "long";
  }

  const multipliers = {
    second: 1000,
    minute: 60 * 1000,
    hour: 3600 * 1000,
    day: 86400 * 1000,
    week: 7 * 86400 * 1000,
  };
  date.setTime(date.getTime() - amount * multipliers[unitType]);
  return ["second", "minute", "hour"].includes(unitType) ? "subday" : "long";
}

function parseNamedRelativeAge(lower, nowMs) {
  const namedAges = {
    "just now": { offset: 0, isSubDay: true },
    now: { offset: 0, isSubDay: true },
    today: { offset: 0, isSubDay: false },
    yesterday: { offset: -86400 * 1000, isSubDay: false },
  };
  if (!Object.hasOwn(namedAges, lower)) return null;
  const namedAge = namedAges[lower];
  return namedAge
    ? { ms: nowMs + namedAge.offset, isSubDay: namedAge.isSubDay }
    : null;
}

function parseRelativeAgeDurations(lower) {
  const cleaned = lower
    .replace(/\b(?:a|an)\b/gi, "1")
    .replace(/\bago\b/gi, "")
    .replaceAll(",", " ")
    .replaceAll("&", " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const durations = [];
  for (let index = 0; index < cleaned.length; index++) {
    const token = cleaned[index].toLowerCase();
    if (token === "and") continue;
    const combined = /^(\d+)([a-z]+)$/i.exec(token);
    if (combined) {
      durations.push([Number(combined[1]), combined[2]]);
      continue;
    }
    if (!/^\d+$/.test(token) || index + 1 >= cleaned.length) return null;
    const unit = cleaned[++index].toLowerCase();
    if (unit === "and" || !/^[a-z]+$/i.test(unit)) return null;
    durations.push([Number(token), unit]);
  }
  return durations.length ? durations : null;
}

function parseRelativeAge(lower, nowMs) {
  if (!lower) return null;
  const namedAge = parseNamedRelativeAge(lower, nowMs);
  if (namedAge) return namedAge;

  const durations = parseRelativeAgeDurations(lower);
  if (!durations) return null;

  const d = new Date(nowMs);
  let hasSubDay = false;
  let hasDayOrLonger = false;

  for (const [amount, unit] of durations) {
    const durationType = subtractRelativeAgeUnit(d, amount, unit);
    if (!durationType) return null;
    hasSubDay ||= durationType === "subday";
    hasDayOrLonger ||= durationType === "long";
  }

  return { ms: d.getTime(), isSubDay: hasSubDay && !hasDayOrLonger };
}

function parseAbsoluteCalendarDate(raw, nowMs) {
  const text = stripTags(raw).trim();
  if (!text || !/\b(?:19|20)\d{2}\b/.test(text)) return null;

  let ms = Number.NaN;
  const dmyMatch = /^(\d{1,2})[./-](\d{1,2})[-./]((?:19|20)\d{2})$/.exec(text);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      ms = Date.UTC(year, month - 1, day, 0, 0, 0);
    }
  } else {
    const hasTz = /GMT|UTC|Z$|[+-]\d{2}:?\d{2}/i.test(text);
    const candidate = hasTz ? text : `${text} UTC`;
    const d = new Date(candidate);
    ms = d.getTime();
  }

  if (Number.isNaN(ms)) return null;

  // Clamp minor server-timezone ahead-of-UTC dates so pubDate is never in the future
  if (ms > nowMs) {
    if (ms - nowMs <= 36 * 3600 * 1000) {
      return nowMs;
    }
    return null;
  }

  return ms;
}

function parseDateToRfc822(s, nowMs = Date.now(), explicitTitle = "") {
  const rawHtml = String(s || "");
  let titleAttr = String(explicitTitle || "").trim();

  if (!titleAttr && /title\s*=/i.test(rawHtml)) {
    const titleMatch =
      /<span\b[^>]*\btitle\s*=\s*(["'])(.*?)\1/i.exec(rawHtml) ||
      /\btitle\s*=\s*(["'])(.*?)\1/i.exec(rawHtml);
    if (titleMatch) {
      titleAttr = decodeEntities(titleMatch[2]).trim();
    }
  }

  const withoutLabelSpan = rawHtml.replace(
    /<span[^>]*class=["'][^"']*add-block[^"']*["'][^>]*>[\s\S]*?<\/span>/gi,
    " ",
  );
  const text = stripTags(withoutLabelSpan)
    .replace(/^(?:age|added|date)\s*:?\s*/i, "")
    .trim();
  const lower = text.toLowerCase();

  const rel = parseRelativeAge(lower, nowMs);

  // For sub-day relative ages (seconds/minutes/hours/just now), relative text is more precise than a day-only title attribute
  if (rel?.isSubDay) {
    return new Date(rel.ms).toUTCString();
  }

  // For day/week/month/year ages, prefer EXT's exact calendar date from title="dd MMMM yyyy" when available
  if (titleAttr) {
    const absFromTitle = parseAbsoluteCalendarDate(titleAttr, nowMs);
    if (absFromTitle !== null) {
      return new Date(absFromTitle).toUTCString();
    }
  }

  if (rel) {
    return new Date(rel.ms).toUTCString();
  }

  const absFromText = parseAbsoluteCalendarDate(text, nowMs);
  if (absFromText !== null) {
    return new Date(absFromText).toUTCString();
  }

  return new Date(nowMs).toUTCString();
}

module.exports = { normalizeTitle, parseDateToRfc822, parseSizeToBytes };
