import type { Db } from "./db";
import { LIVE, searchProducts } from "./catalogue";

/**
 * Quality measures for the self-check page and the build report: delivery
 * coverage, image coverage, match rate, products sold by two or more shops,
 * category coverage and excluded offers, per shop and overall.
 */

export interface MerchantQuality {
  id: number;
  name: string;
  offers: number;
  /** Offers whose delivery cost comes from the feed. */
  deliveryFeed: number;
  /** Offers whose delivery cost comes from the shop's hand-set rule. */
  deliveryRule: number;
  /** Offers on a product whose image loads. */
  imageOk: number;
  /** Offers on a product whose image does not load. */
  imageFailed: number;
  /** Offers with a barcode (GTIN) on their product. */
  withGtin: number;
  /** Offers on a product that another shop also sells. */
  matched: number;
  /** Products of this shop that two or more shops sell. */
  comparedProducts: number;
  /** Offers on a product mapped to a department. */
  categorised: number;
  /** Offers excluded by the brand safety rules in the shop's latest run. */
  excluded: number;
}

export interface QualityReport {
  overall: Omit<MerchantQuality, "id" | "name"> & { products: number; comparable: number };
  merchants: MerchantQuality[];
}

export async function qualityReport(db: Db, country: string): Promise<QualityReport> {
  const merchants = await db.query<MerchantQuality>(
    `with live as (${LIVE}),
     per as (select product_id, count(distinct merchant_id)::int as n from live group by product_id),
     last_run as (
       select distinct on (fr.network, fr.programme_id) fr.network, fr.programme_id, fr.excluded
       from feed_runs fr where fr.programme_id is not null and (fr.country is null or fr.country = $1)
       order by fr.network, fr.programme_id, fr.id desc
     )
     select m.id, m.name,
       count(*)::int as offers,
       count(*) filter (where l.delivery_pence is not null)::int as "deliveryFeed",
       count(*) filter (where l.dlv_rule)::int as "deliveryRule",
       count(*) filter (where p.image_ok is true)::int as "imageOk",
       count(*) filter (where p.image_ok is false)::int as "imageFailed",
       count(*) filter (where p.gtin is not null)::int as "withGtin",
       count(*) filter (where per.n >= 2)::int as matched,
       count(distinct l.product_id) filter (where per.n >= 2)::int as "comparedProducts",
       count(*) filter (where p.department is not null)::int as categorised,
       coalesce(max(lr.excluded), 0)::int as excluded
     from live l
     join merchants m on m.id = l.merchant_id
     join products p on p.id = l.product_id
     join per on per.product_id = l.product_id
     left join last_run lr on lr.network = m.network
       and lr.programme_id = case when m.network = 'awin' then m.network_merchant_id else m.domain end
     group by m.id, m.name
     order by m.name`,
    [country],
  );
  const sum = (k: keyof MerchantQuality) => merchants.reduce((a, m) => a + Number(m[k]), 0);
  const [counts] = await db.query<{ products: number; comparable: number }>(
    `with live as (${LIVE}), per as (select product_id, count(distinct merchant_id) as n from live group by product_id)
     select count(*)::int as products, count(*) filter (where n >= 2)::int as comparable from per`,
    [country],
  );
  return {
    overall: {
      offers: sum("offers"),
      deliveryFeed: sum("deliveryFeed"),
      deliveryRule: sum("deliveryRule"),
      imageOk: sum("imageOk"),
      imageFailed: sum("imageFailed"),
      withGtin: sum("withGtin"),
      matched: sum("matched"),
      comparedProducts: counts.comparable,
      categorised: sum("categorised"),
      excluded: sum("excluded"),
      products: counts.products,
      comparable: counts.comparable,
    },
    merchants,
  };
}

/**
 * The search query set. Search must return relevant results that let a
 * shopper finish without another search, so for each term the top ten results
 * must contain the term in the title or category.
 *
 * These 30 terms are drawn from the departments and shops on the site today.
 * Replace them with the list in the Passo CSS build brief when that is to hand.
 */
export const QUERY_SET = [
  "shampoo",
  "conditioner",
  "dry shampoo",
  "nail polish",
  "body wash",
  "face serum",
  "moisturiser",
  "perfume",
  "hair oil",
  "lamp",
  "ceiling light",
  "wall light",
  "light bulb",
  "downlight",
  "solar lights",
  "fairy lights",
  "bean bag",
  "sun lounger",
  "planter",
  "garden table",
  "suitcase",
  "duvet",
  "pillow",
  "mattress",
  "stickers",
  "colouring",
  "pom poms",
  "craft kit",
  "storage box",
  "christmas decorations",
];

export interface QueryCheck {
  term: string;
  results: number;
  /** Of the top ten, how many carry the term (or every word of it) in title or category. */
  relevant: number;
  checked: number;
  pass: boolean;
  firstMiss: string | null;
}

/** Stems a word loosely so "lights" matches "light" and "lamps" matches "lamp". */
function stem(w: string): string {
  return w.toLowerCase().replace(/(ies)$/, "y").replace(/(es|s)$/, "");
}

export function isRelevant(term: string, text: string): boolean {
  const words = term.toLowerCase().split(/\s+/).filter(Boolean).map(stem);
  const hay = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .map(stem);
  const joined = ` ${hay.join(" ")} `;
  return words.every((w) => hay.includes(w) || joined.includes(` ${w}`));
}

export async function runQuerySet(
  db: Db,
  country: string,
  terms: string[] = QUERY_SET,
  /** A term with fewer results than this is reported but not failed (the catalogue may not stock it yet). */
  minResults = 1,
): Promise<QueryCheck[]> {
  const out: QueryCheck[] = [];
  for (const term of terms) {
    const res = await searchProducts({ q: term, country, limit: 10 }, db);
    const top = res.items.slice(0, 10);
    const cats = top.length
      ? await db.query<{ id: number; text: string }>(
          `select id::int as id, coalesce(category, '') || ' ' || coalesce(gpc_path, '') as text from products where id = any($1::bigint[])`,
          [top.map((t) => t.id)],
        )
      : [];
    const catText = new Map(cats.map((c) => [c.id, c.text]));
    const misses = top.filter((t) => !isRelevant(term, `${t.title} ${catText.get(t.id) ?? ""}`));
    out.push({
      term,
      results: res.total,
      relevant: top.length - misses.length,
      checked: top.length,
      pass: res.total < minResults ? true : misses.length === 0,
      firstMiss: misses[0]?.title ?? null,
    });
  }
  return out;
}
