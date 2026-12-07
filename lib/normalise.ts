/**
 * Returns a 14-digit GTIN if the input is a valid GTIN-8, 12, 13 or 14, else null.
 * Spaces, hyphens and other separators are ignored, as are leading zeros, so
 * the same barcode written as UPC-A (12), EAN-13 or GTIN-14, or exported from
 * a spreadsheet with its leading zero dropped, always gives the same key. The
 * check digit must be valid.
 */
export function normaliseGtin(input: string | number | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  // Spreadsheet exponents ("5.01234E+12") have lost digits and cannot be trusted.
  if (/e\+?\d+$/i.test(raw)) return null;
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length < 7 || digits.length > 14) return null;
  const padded = digits.padStart(14, "0");
  const body = padded.slice(0, 13);
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    sum += Number(body[i]) * (i % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(padded[13]) ? padded : null;
}

/**
 * Brand names that shops write differently for the same brand. Keys and
 * values are match keys (lower case letters and digits only).
 */
export const BRAND_ALIASES: Record<string, string> = {
  lorealparis: "loreal",
  lorealprofessionnel: "loreal",
  maybellinenewyork: "maybelline",
  nyxprofessionalmakeup: "nyx",
  nyxcosmetics: "nyx",
  esteelauder: "esteelauder",
  johnsonandjohnson: "johnsons",
  johnsonsbaby: "johnsons",
  philipshue: "philips",
  boschhome: "bosch",
  tefalsas: "tefal",
  thebodyshop: "bodyshop",
  thebodyshopinternational: "bodyshop",
  theordinarybydeciem: "theordinary",
  batistedryshampoo: "batiste",
  dysonltd: "dyson",
  legogroup: "lego",
  thelegogroup: "lego",
};

/** Match key for a brand: case, accents, punctuation, "&" versus "and" and a small alias table. */
export function brandKey(value: string | null | undefined): string | null {
  if (!value) return null;
  let key = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/\+/g, " and ")
    .replace(/\b(ltd|limited|plc|inc|uk|official)\b\.?/g, " ")
    .replace(/[^a-z0-9]/g, "");
  key = BRAND_ALIASES[key] ?? key;
  return key.length >= 2 ? key : null;
}

/** Key used to match MPNs (and other codes) across merchants: case, spaces, hyphens and punctuation ignored. */
export function matchKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const key = value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
  return key.length >= 2 ? key : null;
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function domainFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** "Health & Beauty > Men's Grooming > Shavers" becomes "Shavers". */
export function leafCategory(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.split(/>|\/|\|/).map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

/**
 * Parses a price into pence. Handles "12.99", "£12.99", "12,99", "£1,299.00",
 * "10.00 GBP" and Google shipping strings such as "GB:::4.99 GBP" (the last
 * number wins).
 */
export function toPence(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
  const cleaned = String(value).replace(/,(?=\d{3}(\D|$))/g, "");
  const numbers = cleaned.match(/\d+(?:[.,]\d+)?/g);
  if (!numbers) return null;
  const n = Number(numbers[numbers.length - 1].replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function isHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Appends the GS1 check digit to a 12-digit body, giving an EAN-13. */
export function ean13(body12: string): string {
  const d = body12.padStart(12, "0");
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3);
  return d + String((10 - (sum % 10)) % 10);
}

/**
 * Repairs text that was UTF-8 but got decoded as Latin-1 or Windows-1252
 * upstream ("WomenÃ¢Â€Â™s", "CafÃƒÂ©"). Text that does not convert cleanly is returned unchanged.
 */
const CP1252_REVERSE: Record<string, number> = {
  "\u20ac": 0x80, "\u201a": 0x82, "\u0192": 0x83, "\u201e": 0x84, "\u2026": 0x85, "\u2020": 0x86, "\u2021": 0x87,
  "\u02c6": 0x88, "\u2030": 0x89, "\u0160": 0x8a, "\u2039": 0x8b, "\u0152": 0x8c, "\u017d": 0x8e, "\u2018": 0x91,
  "\u2019": 0x92, "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97, "\u02dc": 0x98,
  "\u2122": 0x99, "\u0161": 0x9a, "\u203a": 0x9b, "\u0153": 0x9c, "\u017e": 0x9e, "\u0178": 0x9f,
};
const MOJIBAKE = /[\u00c2-\u00f4][\u0080-\u00bf\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]/;

export function fixMojibake(text: string): string;
export function fixMojibake(text: string | null): string | null;
export function fixMojibake(text: string | null): string | null {
  if (!text || !MOJIBAKE.test(text)) return text;
  let current = text;
  // Text can be double-encoded; undo up to twice.
  for (let pass = 0; pass < 2 && MOJIBAKE.test(current); pass++) {
    const bytes: number[] = [];
    for (const ch of current) {
      const code = ch.codePointAt(0)!;
      if (code <= 0xff) bytes.push(code);
      else if (CP1252_REVERSE[ch] !== undefined) bytes.push(CP1252_REVERSE[ch]);
      else return current;
    }
    try {
      current = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
    } catch {
      return current;
    }
  }
  return current;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€", copy: "©", reg: "®",
  trade: "™", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "-", mdash: "-", deg: "°",
  eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ouml: "ö", uuml: "ü", auml: "ä", szlig: "ß", times: "×",
};

/**
 * Feed descriptions are often HTML. Returns plain text: tags removed, block
 * tags turned into line breaks, entities decoded, whitespace tidied, mojibake
 * repaired. Capped at 5,000 characters.
 */
export function cleanDescription(input: string | null | undefined): string | null {
  if (!input) return null;
  let t = input
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/?\s*(p|div|li|ul|ol|h[1-6]|tr|table)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  t = t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
  t = fixMojibake(t)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (t.length < 20) return null;
  return t.length > 5000 ? `${t.slice(0, 4999).replace(/\s+\S*$/, "")}…` : t;
}

/**
 * Delivery cost in minor units from a feed value. Understands plain numbers,
 * "Free", and Google's shipping attribute ("GB:::4.99 GBP", or several entries
 * separated by commas, of which the one for the country is used).
 */
export function parseShipping(value: string | null | undefined, country = "GB"): number | null {
  if (value === null || value === undefined) return null;
  const v = String(value).trim();
  if (!v) return null;
  if (/^free(\s+(delivery|shipping))?$/i.test(v)) return 0;
  if (v.includes(":")) {
    const entries = v.split(/,(?=\s*[A-Z]{2}\s*:)|;/).map((e) => e.trim()).filter(Boolean);
    const want = country === "GB" ? ["GB", "UK"] : [country];
    const mine = entries.find((e) => want.includes(e.split(":")[0].trim().toUpperCase())) ?? entries[0];
    const price = mine.split(":").pop() ?? "";
    if (/free/i.test(price)) return 0;
    return toPence(price);
  }
  return toPence(v);
}
