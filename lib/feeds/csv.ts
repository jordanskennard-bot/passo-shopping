import { parse } from "csv-parse";
import { gunzipSync } from "node:zlib";
import type { FeedRow } from "../ingest";
import { cleanDescription, fixMojibake, parseShipping, toPence } from "../normalise";

type BaseField =
  | "merchantName" | "merchantDomain" | "networkMerchantId" | "sku" | "gtin" | "brand" | "mpn" | "title"
  | "category" | "imageUrl" | "pricePence" | "deliveryPence" | "inStock" | "url" | "clickUrl";

/** Optional extras: every non-empty candidate is kept, not only the first. */
export interface ExtraColumns {
  description?: string[];
  /** Every column that might name a category: Google category, product type, the shop's own path. */
  categoryHints?: string[];
  colour?: string[];
  size?: string[];
  material?: string[];
  /** Further image links, used when the main image does not load. Values may hold several links. */
  extraImages?: string[];
}

/**
 * Column mapping from a network's CSV header to FeedRow fields.
 * Each entry lists candidate column names, first match wins.
 */
export type ColumnMap = Record<BaseField, string[]> & ExtraColumns;

/** Passo's own neutral CSV format, used for manual feeds and tests. */
export const passoColumns: ColumnMap = {
  merchantName: ["merchant_name"],
  merchantDomain: ["merchant_domain"],
  networkMerchantId: ["merchant_id"],
  sku: ["sku"],
  gtin: ["gtin"],
  brand: ["brand"],
  mpn: ["mpn"],
  title: ["title"],
  category: ["category"],
  imageUrl: ["image_url"],
  pricePence: ["price"],
  deliveryPence: ["delivery_cost"],
  inStock: ["in_stock"],
  url: ["url"],
  clickUrl: ["click_url"],
  description: ["description"],
  categoryHints: ["google_product_category", "category"],
  colour: ["colour", "color"],
  size: ["size"],
  material: ["material"],
  extraImages: ["additional_image_link"],
};

/**
 * Feed bytes to text: gunzipped if needed, read as UTF-8, or as Windows-1252
 * when the bytes are not valid UTF-8 (some shops still export that way).
 */
export function decode(buf: Buffer): string {
  const isGzip = buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  const bytes = isGzip ? gunzipSync(buf) : buf;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export async function* parseCsv(text: string, columns: ColumnMap, delimiter = ",", country = "GB"): AsyncGenerator<FeedRow> {
  const parser = parse(text, { columns: true, delimiter, skip_empty_lines: true, relax_column_count: true, bom: true });
  for await (const rec of parser as AsyncIterable<Record<string, string>>) {
    yield mapRecord(rec, columns, country);
  }
}

function pick(rec: Record<string, string>, names: string[]): string | null {
  for (const n of names) {
    const v = rec[n];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

function truthy(v: string | null): boolean {
  if (v === null) return true; // feeds that omit stock usually list in-stock items only
  return ["1", "true", "yes", "y", "in stock", "in_stock", "instock"].includes(v.toLowerCase());
}

function all(rec: Record<string, string>, names: string[] | undefined): string[] {
  const out: string[] = [];
  for (const n of names ?? []) {
    const v = rec[n];
    if (v !== undefined && v !== null && String(v).trim() !== "") out.push(String(v).trim());
  }
  return [...new Set(out)];
}

/** Splits fields that hold several image links (comma, pipe or space separated). */
export function splitLinks(values: string[]): string[] {
  return [...new Set(values.flatMap((v) => v.split(/[\s,|]+(?=https?:)/)).map((v) => v.trim()).filter((v) => /^https?:\/\//.test(v)))];
}

export function mapRecord(rec: Record<string, string>, c: ColumnMap, country = "GB"): FeedRow {
  const text = (v: string | null) => (v === null ? null : fixMojibake(v));
  const attrs: Record<string, string> = {};
  const colour = pick(rec, c.colour ?? []);
  const size = pick(rec, c.size ?? []);
  const material = pick(rec, c.material ?? []);
  if (colour) attrs.colour = fixMojibake(colour).slice(0, 80);
  if (size) attrs.size = fixMojibake(size).slice(0, 80);
  if (material) attrs.material = fixMojibake(material).slice(0, 80);
  const descriptions = all(rec, c.description).map(cleanDescription).filter((d): d is string => !!d);
  return {
    merchantName: text(pick(rec, c.merchantName)) ?? "",
    merchantDomain: pick(rec, c.merchantDomain),
    networkMerchantId: pick(rec, c.networkMerchantId),
    sku: pick(rec, c.sku) ?? "",
    gtin: pick(rec, c.gtin),
    brand: text(pick(rec, c.brand)),
    mpn: pick(rec, c.mpn),
    title: text(pick(rec, c.title)) ?? "",
    category: text(pick(rec, c.category)),
    imageUrl: pick(rec, c.imageUrl),
    pricePence: toPence(pick(rec, c.pricePence)),
    deliveryPence: parseShipping(pick(rec, c.deliveryPence), country),
    inStock: truthy(pick(rec, c.inStock)),
    url: pick(rec, c.url) ?? "",
    clickUrl: pick(rec, c.clickUrl),
    description: descriptions.sort((a, b) => b.length - a.length)[0] ?? null,
    categoryHints: all(rec, c.categoryHints).map((h) => fixMojibake(h)),
    attrs,
    extraImageUrls: splitLinks(all(rec, c.extraImages)),
  };
}
