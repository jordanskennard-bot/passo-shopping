import { getDb, type Db } from "./db";
import { countryByCode } from "./countries";
import { brandKey, domainFromUrl, fixMojibake, isHttpUrl, leafCategory, matchKey, normaliseGtin, slugify } from "./normalise";
import { classify, TAXONOMY_VERSION, type Classified } from "./taxonomy";
import { exclusionReason } from "./brand-safety";

/** One offer from any feed, after the network adapter has mapped its columns. */
export interface FeedRow {
  merchantName: string;
  merchantDomain?: string | null;
  networkMerchantId?: string | null;
  sku: string;
  gtin?: string | null;
  brand?: string | null;
  mpn?: string | null;
  title: string;
  category?: string | null;
  imageUrl?: string | null;
  pricePence: number | null;
  deliveryPence?: number | null;
  inStock: boolean;
  /** The merchant's own product page. */
  url: string;
  /** Tracked link the shopper follows (affiliate deep link), or the url itself. */
  clickUrl?: string | null;
  /** Plain-text description (HTML already removed). */
  description?: string | null;
  /** Every category value the feed gives (Google category, product type, the shop's own path). */
  categoryHints?: string[];
  /** Size, colour and material where the feed has them. */
  attrs?: Record<string, string>;
  /** Further image links, tried when the main image does not load. */
  extraImageUrls?: string[];
}

export interface IngestResult {
  runId: number;
  rowsIn: number;
  rowsOk: number;
  errors: number;
  excluded: number;
  errorSample: string[];
}

export interface IngestOptions {
  country?: string;
  db?: Db;
  deadline?: number;
  /** Shown on the self-check page: "Baker Ross", "Foul Play (Shopify)". */
  label?: string;
  /** The network's id for the programme (Awin advertiser id) or the shop's domain, for feed health. */
  programmeId?: string;
}

type IdRow = { id: number | string };

/**
 * Writes feed rows into the catalogue. Matching order for the product:
 * the offer's existing product, then GTIN, then brand plus MPN, then a new
 * single-merchant product. Title similarity never merges products.
 *
 * Rows in excluded categories (lib/brand-safety.ts) are counted, not stored,
 * and an offer already on the site from an earlier run is hidden at once.
 */
export async function ingestRows(
  network: string,
  source: string,
  rows: Iterable<FeedRow> | AsyncIterable<FeedRow>,
  opts: IngestOptions = {},
): Promise<IngestResult> {
  const db = opts.db ?? (await getDb());
  const country = countryByCode(opts.country).code;
  const currency = countryByCode(country).currency;
  const [run] = await db.query<IdRow>(
    "insert into feed_runs (network, source, label, programme_id, country) values ($1, $2, $3, $4, $5) returning id",
    [network, source, opts.label ?? null, opts.programmeId ?? null, country],
  );
  const merchantIds = new Map<string, number>();
  let rowsIn = 0;
  let rowsOk = 0;
  let excluded = 0;
  const excludedSample: string[] = [];
  const errorSample: string[] = [];

  let stoppedEarly = false;
  for await (const row of rows as AsyncIterable<FeedRow>) {
    // Finish cleanly rather than be cut off by the platform's time limit.
    if (opts.deadline && Date.now() > opts.deadline) {
      stoppedEarly = true;
      break;
    }
    rowsIn++;
    try {
      const problem = validate(row);
      if (problem) throw new Error(problem);
      const domain = (row.merchantDomain ?? domainFromUrl(row.url))!;
      let merchantId = merchantIds.get(domain);
      if (!merchantId) {
        merchantId = await upsertMerchant(db, network, domain, row, country);
        merchantIds.set(domain, merchantId);
      }

      const title = fixMojibake(row.title.trim());
      const hints = [...(row.categoryHints ?? []), row.category ?? ""].filter(Boolean);
      const cls = classify(hints, title);
      const reason = exclusionReason({ title, gpcPath: cls?.gpcPath, categories: hints });
      if (reason) {
        excluded++;
        if (excludedSample.length < 10) excludedSample.push(`${reason}: ${title.slice(0, 80)}`);
        // Hide an offer that was loaded before the rule existed.
        await db.query(
          "update offers set last_seen = 'epoch' where merchant_id = $1 and merchant_sku = $2 and country = $3",
          [merchantId, row.sku, country],
        );
        continue;
      }

      const productId = await findOrCreateProduct(db, merchantId, { ...row, title }, country, cls);
      await db.query(
        `insert into offers (merchant_id, product_id, merchant_sku, title, price_pence, delivery_pence,
           in_stock, url, click_url, country, currency, last_seen)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
         on conflict (merchant_id, merchant_sku, country) do update set
           product_id = excluded.product_id, title = excluded.title, price_pence = excluded.price_pence,
           delivery_pence = excluded.delivery_pence, in_stock = excluded.in_stock, url = excluded.url,
           click_url = excluded.click_url, currency = excluded.currency, last_seen = now()`,
        [
          merchantId,
          productId,
          row.sku,
          title,
          row.pricePence,
          row.deliveryPence ?? null,
          row.inStock,
          row.url,
          row.clickUrl && isHttpUrl(row.clickUrl) ? row.clickUrl : row.url,
          country,
          currency,
        ],
      );
      rowsOk++;
    } catch (err) {
      if (errorSample.length < 10) errorSample.push(`row ${rowsIn}: ${(err as Error).message}`);
    }
  }

  const errors = rowsIn - rowsOk - excluded;
  if (stoppedEarly) errorSample.unshift(`stopped after ${rowsIn} rows: time limit`);
  await db.query(
    `update feed_runs set finished_at = now(), rows_in = $2, rows_ok = $3, errors = $4, error_sample = $5,
       excluded = $6, excluded_sample = $7
     where id = $1`,
    [run.id, rowsIn, rowsOk, errors, errorSample.join("\n") || null, excluded, excludedSample.join("\n") || null],
  );
  return { runId: Number(run.id), rowsIn, rowsOk, errors, excluded, errorSample };
}

/** Records a feed that could not be read at all (download or parse failure), so feed health can show it. */
export async function recordFailedRun(
  db: Db,
  network: string,
  source: string,
  message: string,
  meta: { label?: string; programmeId?: string; country?: string } = {},
): Promise<void> {
  await db.query(
    `insert into feed_runs (network, source, label, programme_id, country, finished_at, failed, error_sample)
     values ($1, $2, $3, $4, $5, now(), true, $6)`,
    [network, source, meta.label ?? null, meta.programmeId ?? null, meta.country ?? null, message.slice(0, 500)],
  );
}

function validate(row: FeedRow): string | null {
  if (!row.title?.trim()) return "missing title";
  if (!row.sku?.trim()) return "missing merchant SKU";
  if (!row.merchantName?.trim()) return "missing merchant name";
  if (!isHttpUrl(row.url)) return "product URL is not a web address";
  if (!row.pricePence || row.pricePence <= 0) return "missing or zero price";
  if (!(row.merchantDomain ?? domainFromUrl(row.url))) return "cannot work out merchant domain";
  return null;
}

/** A shop seen in a country's feed delivers there; the country is added to its list. */
async function upsertMerchant(db: Db, network: string, domain: string, row: FeedRow, country: string): Promise<number> {
  const name = fixMojibake(row.merchantName.trim());
  const [m] = await db.query<IdRow>(
    `insert into merchants (domain, name, network, network_merchant_id, delivers_to, slug)
     values ($1, $2, $3, $4, array[$5]::text[], $6)
     on conflict (domain) do update set name = excluded.name, slug = excluded.slug,
       network_merchant_id = coalesce(excluded.network_merchant_id, merchants.network_merchant_id),
       delivers_to = case when $5 = any(merchants.delivers_to) then merchants.delivers_to
                          else merchants.delivers_to || array[$5]::text[] end,
       updated_at = now()
     returning id`,
    [domain, name, network, row.networkMerchantId ?? null, country, slugify(name) || slugify(domain)],
  );
  return Number(m.id);
}

interface Keys {
  gtin: string | null;
  brandKey: string | null;
  mpnKey: string | null;
}

function keysOf(row: FeedRow): Keys {
  // Some feeds (Awin's Google format among them) put the barcode in the MPN
  // field. A 12 to 14 digit MPN with a valid check digit is treated as a GTIN.
  const mpnDigits = row.mpn?.trim() ?? "";
  const gtin = normaliseGtin(row.gtin) ?? (/^\d{12,14}$/.test(mpnDigits) ? normaliseGtin(mpnDigits) : null);
  return { gtin, brandKey: brandKey(row.brand), mpnKey: matchKey(row.mpn) };
}

async function findOrCreateProduct(
  db: Db,
  merchantId: number,
  row: FeedRow,
  country: string,
  cls: Classified | null,
): Promise<number> {
  const keys = keysOf(row);
  const { gtin } = keys;
  const fill = (id: number, g: string | null) => fillProduct(db, id, merchantId, row, cls, g, keys);

  // 1. Keep an existing offer on its product, unless it now matches another product:
  //    a GTIN that belongs elsewhere, or (for a product only this offer uses) an
  //    older product with the same GTIN or brand plus MPN, found now that keys are
  //    normalised better than when the offer was first loaded.
  const [existing] = await db.query<{ product_id: number | string; gtin: string | null; shared: boolean }>(
    `select o.product_id, p.gtin,
            exists (select 1 from offers o2 where o2.product_id = o.product_id and o2.id <> o.id) as shared
     from offers o join products p on p.id = o.product_id
     where o.merchant_id = $1 and o.merchant_sku = $2 and o.country = $3`,
    [merchantId, row.sku, country],
  );
  if (existing && (!gtin || existing.gtin === gtin)) {
    const current = Number(existing.product_id);
    if (!existing.shared) {
      const better = await findMatch(db, keys, current);
      if (better && better < current) {
        await fill(better, existing.gtin ? null : gtin);
        return better;
      }
    }
    await fill(current, gtin);
    return current;
  }

  const match = await findMatch(db, keys, null);
  if (match) {
    await fill(match, gtin);
    return match;
  }
  // The offer now carries a GTIN no product has yet: give it to the offer's own product.
  if (existing && !existing.gtin) {
    await fill(Number(existing.product_id), gtin);
    return Number(existing.product_id);
  }

  // 4. New product.
  const category = leafCategory(row.category);
  const [p] = await db.query<IdRow>(
    `insert into products (gtin, brand, brand_key, mpn_key, title, category, category_slug, image_url,
       image_candidates, description, description_merchant_id, attrs, gpc_id, gpc_path, department, dept_rel,
       taxonomy_version)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning id`,
    [
      gtin,
      row.brand?.trim() || null,
      keys.brandKey,
      keys.mpnKey,
      row.title.trim(),
      category,
      category ? slugify(category) : null,
      row.imageUrl && isHttpUrl(row.imageUrl) ? row.imageUrl : null,
      imageCandidates(row),
      row.description ?? null,
      row.description ? merchantId : null,
      JSON.stringify(row.attrs ?? {}),
      cls?.gpcId ?? null,
      cls?.gpcPath ?? null,
      cls?.department ?? null,
      cls?.deptRel ?? null,
      TAXONOMY_VERSION,
    ],
  );
  return Number(p.id);
}

/** 2. GTIN, then 3. brand plus MPN among products without a GTIN. */
async function findMatch(db: Db, keys: Keys, notId: number | null): Promise<number | null> {
  if (keys.gtin) {
    const [p] = await db.query<IdRow>("select id from products where gtin = $1 and id <> coalesce($2, -1)", [
      keys.gtin,
      notId,
    ]);
    return p ? Number(p.id) : null;
  }
  if (keys.brandKey && keys.mpnKey) {
    const [p] = await db.query<IdRow>(
      `select id from products where gtin is null and brand_key = $1 and mpn_key = $2 and id <> coalesce($3, -1)
       order by id limit 1`,
      [keys.brandKey, keys.mpnKey, notId],
    );
    return p ? Number(p.id) : null;
  }
  return null;
}

function imageCandidates(row: FeedRow): string[] {
  const all = [row.imageUrl ?? "", ...(row.extraImageUrls ?? [])].filter((u) => isHttpUrl(u));
  return [...new Set(all)].slice(0, 5);
}

/**
 * Fills gaps on a product from a new offer without overwriting what is there,
 * except: a longer clean description replaces a shorter one (and records which
 * shop it came from), new image links are added to the candidates and a failed
 * image is checked again, and the Google category is re-mapped when the
 * mapping rules have changed.
 */
async function fillProduct(
  db: Db,
  id: number,
  merchantId: number,
  row: FeedRow,
  cls: Classified | null,
  gtin: string | null,
  keys: Keys,
) {
  const category = leafCategory(row.category);
  await db.query(
    `update products set
       gtin = coalesce(products.gtin, $2),
       brand = coalesce(products.brand, $3),
       brand_key = case when products.brand is null or lower(products.brand) = lower($3) then coalesce($4, products.brand_key)
                        else products.brand_key end,
       mpn_key = coalesce(products.mpn_key, $15),
       category = coalesce(products.category, $5),
       category_slug = coalesce(products.category_slug, $6),
       image_url = coalesce(products.image_url, $7),
       image_candidates = (select coalesce(array_agg(distinct u), '{}') from unnest(products.image_candidates || $8::text[]) u),
       image_ok = case when products.image_ok = false and not ($8::text[] <@ products.image_candidates) then null
                       else products.image_ok end,
       description = case when length(coalesce($9, '')) > length(coalesce(products.description, '')) then $9
                          else products.description end,
       description_merchant_id = case when length(coalesce($9, '')) > length(coalesce(products.description, '')) then $10
                                      else products.description_merchant_id end,
       attrs = $11::jsonb || products.attrs,
       gpc_id = case when $12::int is not null and (products.gpc_id is null or products.taxonomy_version < $16) then $12 else products.gpc_id end,
       gpc_path = case when $12::int is not null and (products.gpc_id is null or products.taxonomy_version < $16) then $13 else products.gpc_path end,
       department = case when $12::int is not null and (products.gpc_id is null or products.taxonomy_version < $16) then $14 else products.department end,
       dept_rel = case when $12::int is not null and (products.gpc_id is null or products.taxonomy_version < $16) then $17 else products.dept_rel end,
       taxonomy_version = $16,
       updated_at = now()
     where id = $1`,
    [
      id,
      gtin,
      row.brand?.trim() || null,
      keys.brandKey,
      category,
      category ? slugify(category) : null,
      row.imageUrl && isHttpUrl(row.imageUrl) ? row.imageUrl : null,
      imageCandidates(row),
      row.description ?? null,
      merchantId,
      JSON.stringify(row.attrs ?? {}),
      cls?.gpcId ?? null,
      cls?.gpcPath ?? null,
      cls?.department ?? null,
      keys.mpnKey,
      TAXONOMY_VERSION,
      cls ? cls.deptRel : null,
    ],
  );
}
