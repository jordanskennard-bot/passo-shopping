import type { Db } from "./db";
import { rules } from "./config";

/**
 * Page copy must only name affiliate networks and shops that have live
 * offers on the site. Naming a network or shop we do not list is misleading,
 * which Google's CSS rules prohibit and affiliate managers check.
 *
 * The monitor fetches the public pages, looks for any network or well-known
 * shop name, and checks each one found against the merchants table.
 */

/** Networks, with the value merchants.network holds for each one we read feeds from. */
export const NETWORKS: { name: string; pattern: RegExp; code: string | null }[] = [
  { name: "Awin", pattern: /\bawin\b/i, code: "awin" },
  { name: "Webgains", pattern: /\bwebgains\b/i, code: "webgains" },
  { name: "impact.com", pattern: /\bimpact\.com\b|\bimpact radius\b/i, code: "impact" },
  { name: "Sovrn", pattern: /\bsovrn\b/i, code: "sovrn" },
  { name: "Rakuten Advertising", pattern: /\brakuten\b/i, code: "rakuten" },
  { name: "CJ", pattern: /\bcj affiliate\b|\bcommission junction\b/i, code: "cj" },
  { name: "Partnerize", pattern: /\bpartnerize\b/i, code: "partnerize" },
  { name: "TradeDoubler", pattern: /\btradedoubler\b/i, code: "tradedoubler" },
  { name: "Skimlinks", pattern: /\bskimlinks\b/i, code: "skimlinks" },
];

/** Well-known UK and Irish shops an earlier draft of the copy named, or might be tempted to. */
export const WATCHED_SHOPS = [
  "John Lewis",
  "Argos",
  "Boots",
  "Currys",
  "Marks & Spencer",
  "Next",
  "ASOS",
  "Selfridges",
  "Harrods",
  "Lookfantastic",
  "Superdrug",
  "Debenhams",
  "Dunnes Stores",
  "Arnotts",
  "Brown Thomas",
];

/** Pages whose copy is checked. Paths inside a country section get its prefix. */
export const CHECKED_PAGES = ["/about", "/for-shops", "/how-we-rank", "/affiliate-disclosure", "/merchants", "/"];

export interface NamedProblem {
  page: string;
  name: string;
  kind: "network" | "shop";
}

/** Plain text of an HTML page, without scripts, styles, the head or link targets. */
export function visibleText(html: string): string {
  return html
    .replace(/<head[\s\S]*?<\/head>/i, " ")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

/** Names in the text that the catalogue cannot back up. */
export function unbackedNames(
  text: string,
  liveNetworks: Set<string>,
  liveShopNames: string[],
): { name: string; kind: "network" | "shop" }[] {
  const out: { name: string; kind: "network" | "shop" }[] = [];
  for (const n of NETWORKS) if (n.pattern.test(text) && !(n.code && liveNetworks.has(n.code))) out.push({ name: n.name, kind: "network" });
  const shops = liveShopNames.map((s) => s.toLowerCase());
  for (const s of WATCHED_SHOPS) {
    // "Next" is a common word: only count it written as a shop name ("Next.co.uk", "at Next").
    const re = s === "Next" ? /\bnext\.co\.uk\b|\bat Next\b/ : new RegExp(`\\b${s.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}\\b`, "i");
    if (re.test(text) && !shops.some((x) => x.includes(s.toLowerCase()))) out.push({ name: s, kind: "shop" });
  }
  return out;
}

export async function liveNetworksAndShops(db: Db, country: string): Promise<{ networks: Set<string>; shops: string[] }> {
  const rows = await db.query<{ network: string; name: string }>(
    `select distinct m.network, m.name from merchants m join offers o on o.merchant_id = m.id
     where m.status = 'active' and o.country = $1 and o.last_seen > now() - make_interval(hours => ${rules.offerMaxAgeHours})`,
    [country],
  );
  return { networks: new Set(rows.map((r) => r.network)), shops: rows.map((r) => r.name) };
}

export async function checkNamedEntities(
  db: Db,
  country: { code: string; prefix: string },
  baseUrl: string,
  fetcher: (url: string) => Promise<string> = async (u) => (await fetch(u)).text(),
): Promise<NamedProblem[]> {
  const { networks, shops } = await liveNetworksAndShops(db, country.code);
  const problems: NamedProblem[] = [];
  for (const page of CHECKED_PAGES) {
    const path = country.prefix ? (page === "/" ? country.prefix : `${country.prefix}${page}`) : page;
    let html: string;
    try {
      html = await fetcher(`${baseUrl}${path}`);
    } catch {
      continue;
    }
    for (const p of unbackedNames(visibleText(html), networks, shops)) problems.push({ page: path, ...p });
  }
  return problems;
}

/**
 * How shops reach us, in words, from the networks that have live offers now:
 * "the Awin affiliate network", "the Awin and Webgains affiliate networks, or directly".
 * Page copy uses this so it never names a network we do not list.
 */
export function sourcesInWords(codes: Set<string>): string {
  const names = NETWORKS.filter((n) => n.code && codes.has(n.code)).map((n) => n.name);
  const direct = codes.has("direct");
  const nets =
    names.length === 0
      ? ""
      : names.length === 1
        ? `the ${names[0]} affiliate network`
        : `the ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} affiliate networks`;
  if (nets && direct) return `${nets}, or directly from the shop`;
  if (direct) return "the shop directly";
  return nets || "affiliate networks";
}
