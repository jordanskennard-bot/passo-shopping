import { parse } from "csv-parse/sync";
import { decode, parseCsv, type ColumnMap } from "./csv";
import { ingestRows, type IngestResult } from "../ingest";
import { COUNTRIES, enabledCountries } from "../countries";

/**
 * Awin product feed adapter.
 *
 * Two ways in, both secret because the URLs embed the publisher API key:
 *
 * - AWIN_FEED_LIST_URL (preferred): the "Feed List Download" link at the top
 *   of Toolbox > Create-a-Feed. It lists every advertiser's feed with our
 *   membership status, so each new approval is picked up with no setup.
 * - AWIN_FEED_URLS: comma separated Create-a-Feed links, for anything the
 *   list does not cover.
 *
 * Awin serves two formats. "Awin" is the classic column set; "Google" is the
 * newer Google Merchant Center style. Never log a feed URL.
 */

/** Classic Awin columns. Candidates in order, first non-empty wins. */
export const awinColumns: ColumnMap = {
  merchantName: ["merchant_name"],
  merchantDomain: [],
  networkMerchantId: ["merchant_id"],
  sku: ["merchant_product_id", "aw_product_id"],
  gtin: ["ean", "product_GTIN", "upc", "isbn"],
  brand: ["brand_name"],
  mpn: ["mpn", "model_number", "product_model"],
  title: ["product_name"],
  category: ["merchant_category", "category_name"],
  imageUrl: ["large_image", "merchant_image_url", "aw_image_url"],
  pricePence: ["search_price", "store_price"],
  deliveryPence: ["delivery_cost", "delivery_price", "shipping"],
  inStock: ["in_stock"],
  url: ["merchant_deep_link"],
  clickUrl: ["aw_deep_link"],
  description: ["description", "product_short_description"],
  categoryHints: [
    "google_product_category",
    "merchant_product_category_path",
    "merchant_category",
    "category_name",
    "product_type",
  ],
  colour: ["colour", "color"],
  size: ["Fashion:size", "size"],
  material: ["Fashion:material", "material"],
  extraImages: ["merchant_image_url", "aw_image_url", "alternate_image", "alternate_image_two"],
};

/** Awin's Google-format feed (checked against Beauti Outlet, 11 Nov 2026). */
export const awinGoogleColumns: ColumnMap = {
  merchantName: ["advertiser_name"],
  merchantDomain: [],
  networkMerchantId: ["advertiser_id"],
  sku: ["id"],
  gtin: ["gtin"],
  brand: ["brand"],
  mpn: ["mpn"],
  title: ["title"],
  category: ["product_type", "google_product_category"],
  imageUrl: ["image_link"],
  pricePence: ["sale_price", "price"],
  deliveryPence: ["shipping", "shipping_price", "shipping(price)", "delivery_cost"],
  inStock: ["availability"],
  url: ["link"],
  clickUrl: ["aw_deep_link"],
  description: ["description"],
  categoryHints: ["google_product_category", "product_type"],
  colour: ["color", "colour"],
  size: ["size"],
  material: ["material"],
  extraImages: ["additional_image_link"],
};

/** Classic columns we ask for on top of Awin's default set: barcodes and delivery. */
const EXTRA_CLASSIC_COLUMNS = ["ean", "product_GTIN", "upc", "delivery_cost", "model_number"];

/**
 * Second tier, for the site quality build: description, colour, category path
 * and further images. Tried first; if Awin refuses any of them the first tier
 * alone is tried, then the link as Awin gave it.
 */
const QUALITY_CLASSIC_COLUMNS = [
  "description",
  "product_short_description",
  "colour",
  "large_image",
  "alternate_image",
  "merchant_product_category_path",
  "Fashion:size",
  "Fashion:material",
];

export type AwinFormat = "awin" | "google";

export interface AwinFeed {
  /** Country the feed is for (Awin's Primary Region). */
  country: string;
  advertiserId: string;
  advertiserName: string;
  feedId: string;
  format: AwinFormat;
  products: number;
  url: string;
}

/** Every row of the feed list, with whether we can load it and, if not, why. Used for feed health. */
export interface FeedListRow {
  advertiserId: string;
  advertiserName: string;
  feedId: string;
  /** Awin's Primary Region as written ("GB", "IE", "DE"). */
  region: string;
  language: string;
  membership: string;
  format: AwinFormat;
  products: number;
  url: string;
  /** Null when the feed is loaded; otherwise the reason it is not. */
  skip: null | "not joined" | "wrong region" | "wrong language" | "no download link";
}

export function parseFeedListAll(csv: string, countries: string[] = ["GB"]): FeedListRow[] {
  const rows = parse(csv, { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true }) as Record<
    string,
    string
  >[];
  return rows.map((r) => {
    const raw = (r["Primary Region"] ?? "").trim().toUpperCase();
    const region = raw === "UK" ? "GB" : raw;
    const language = r["Language"] ?? "English";
    const membership = (r["Membership Status"] ?? "").trim();
    const known = COUNTRIES[region];
    let skip: FeedListRow["skip"] = null;
    if (membership.toLowerCase() !== "active") skip = "not joined";
    else if (!known || !countries.includes(region)) skip = "wrong region";
    else if (!known.feedLanguages.some((l) => language.toLowerCase().startsWith(l))) skip = "wrong language";
    else if (!(r["URL"] ?? "").startsWith("https://")) skip = "no download link";
    return {
      advertiserId: (r["Advertiser ID"] ?? "").trim(),
      advertiserName: (r["Advertiser Name"] ?? "").trim(),
      feedId: (r["Feed ID"] ?? "").trim(),
      region,
      language,
      membership,
      format: (r["Datafeed Format"] ?? "").toLowerCase() === "google" ? "google" : "awin",
      products: Number(r["No of products"] ?? 0) || 0,
      url: r["URL"] ?? "",
      skip,
    };
  });
}

/** Reads the feed list and keeps feeds we can use: joined, in an enabled country, in that country's language. */
export function parseFeedList(csv: string, countries: string[] = ["GB"]): AwinFeed[] {
  return parseFeedListAll(csv, countries)
    .filter((r) => r.skip === null)
    .map((r) => ({
      country: r.region,
      advertiserId: r.advertiserId,
      advertiserName: r.advertiserName,
      feedId: r.feedId,
      format: r.format,
      products: r.products,
      url: r.url,
    }));
}

/** Adds the barcode and delivery columns (and, if asked, the quality columns) to a classic Awin download link. */
export function withExtraColumns(url: string, extra: string[] = EXTRA_CLASSIC_COLUMNS): string {
  const marker = "/columns/";
  const at = url.indexOf(marker);
  if (at < 0) return url;
  const head = url.slice(0, at + marker.length);
  const tail = url.slice(at + marker.length);
  const slash = tail.indexOf("/");
  const segment = slash < 0 ? tail : tail.slice(0, slash);
  const rest = slash < 0 ? "" : tail.slice(slash);
  const cols = decodeURIComponent(segment).split(",").filter(Boolean);
  for (const c of extra) if (!cols.includes(c)) cols.push(c);
  return head + encodeURIComponent(cols.join(",")) + (rest || "/");
}

/** Downloads the feed list. Returns every row; callers filter with `skip === null`. */
export async function downloadFeedList(listUrl = process.env.AWIN_FEED_LIST_URL): Promise<FeedListRow[]> {
  if (!listUrl) return [];
  const res = await fetch(listUrl);
  if (!res.ok) throw new Error(`Awin feed list download failed: HTTP ${res.status}`);
  return parseFeedListAll(
    decode(Buffer.from(await res.arrayBuffer())),
    enabledCountries().map((c) => c.code),
  );
}

export async function listAwinFeeds(listUrl = process.env.AWIN_FEED_LIST_URL): Promise<AwinFeed[]> {
  return (await downloadFeedList(listUrl))
    .filter((r) => r.skip === null)
    .map((r) => ({
      country: r.region,
      advertiserId: r.advertiserId,
      advertiserName: r.advertiserName,
      feedId: r.feedId,
      format: r.format,
      products: r.products,
      url: r.url,
    }));
}

async function download(url: string): Promise<Response> {
  return fetch(url, { headers: { "accept-encoding": "gzip" } });
}

export async function ingestAwinFeed(
  feedUrl: string,
  format: AwinFormat = "awin",
  source = "awin-feed",
  deadline?: number,
  country = "GB",
  meta: { label?: string; programmeId?: string } = {},
): Promise<IngestResult> {
  let res: Response | null = null;
  if (format === "awin") {
    // Most columns first; if Awin refuses one, fewer; then the link exactly as Awin gave it.
    for (const extra of [[...EXTRA_CLASSIC_COLUMNS, ...QUALITY_CLASSIC_COLUMNS], EXTRA_CLASSIC_COLUMNS]) {
      const extended = withExtraColumns(feedUrl, extra);
      if (extended === feedUrl) break;
      res = await download(extended);
      if (res.ok) break;
      res = null;
    }
  }
  res ??= await download(feedUrl);
  if (!res.ok) throw new Error(`Awin feed download failed: HTTP ${res.status}`);
  const text = decode(Buffer.from(await res.arrayBuffer()));
  const header = text.slice(0, 2000).split(/\r?\n/)[0] ?? "";
  // Trust the header over the list's label.
  const google = /(^|,)"?advertiser_name"?(,|$)/.test(header) || (format === "google" && !header.includes("merchant_name"));
  const columns = google ? awinGoogleColumns : awinColumns;
  return ingestRows("awin", source, parseCsv(text, columns, ",", country), { deadline, country, ...meta });
}

export function awinFeedUrls(): string[] {
  return (process.env.AWIN_FEED_URLS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
