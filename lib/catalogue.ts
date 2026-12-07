import { getDb, type Db } from "./db";
import { rules, site } from "./config";
import { brandKey, normaliseGtin } from "./normalise";
import { DEPARTMENTS, departmentBySlug } from "./taxonomy";

/**
 * Offers count as live when seen recently, from an active merchant, in the
 * site's country. `dlv` is the delivery cost used everywhere on the site: the
 * feed's own figure, or else the shop's hand-set delivery rule
 * (merchants.delivery_rule), or null when neither is known.
 */
export const LIVE = `
  select o.*,
    coalesce(o.delivery_pence,
      case when r.flat is null then null
           when r.free_over is not null and o.price_pence >= r.free_over then 0
           else r.flat end) as dlv,
    (o.delivery_pence is null and r.flat is not null) as dlv_rule
  from offers o
  join merchants m on m.id = o.merchant_id
  left join lateral (
    select nullif(m.delivery_rule -> o.country ->> 'flat', '')::int as flat,
           nullif(m.delivery_rule -> o.country ->> 'freeOver', '')::int as free_over
  ) r on true
  where m.status = 'active' and o.country = $1
    and o.last_seen > now() - make_interval(hours => ${rules.offerMaxAgeHours})`;

export type Sort = "relevance" | "price_asc" | "price_desc" | "compared";

export interface SearchParams {
  q?: string | null;
  /** Legacy raw feed category slug. */
  category?: string | null;
  /** Department slug (lib/taxonomy.ts). */
  department?: string | null;
  /** Google category path below the department root, e.g. "Personal Care > Haircare". */
  sub?: string | null;
  brand?: string | null;
  merchant?: number | null;
  freeDelivery?: boolean;
  sort?: Sort;
  page?: number;
  /** Only products sold by at least this many shops. */
  minMerchants?: number;
  /** Country section (ISO code). Defaults to the UK. */
  country?: string;
  /** Page size override (home page sections). */
  limit?: number;
  /** Leave out products whose image is known not to load. Default true. */
  requireImage?: boolean;
  /** When the query is exactly a brand name, show only that brand. Default true. */
  brandFromQuery?: boolean;
}

export interface ProductCard {
  id: number;
  title: string;
  brand: string | null;
  image_url: string | null;
  image_ok: boolean | null;
  category: string | null;
  department: string | null;
  /** Lowest item price plus delivery, delivery counted as 0 where unknown. Used for sorting. */
  min_total: number;
  /** Lowest item price. */
  min_price: number;
  /** Lowest total among offers whose delivery cost is known, or null. */
  min_known_total: number | null;
  offer_count: number;
  merchant_count: number;
  /** True when every offer for the product states its delivery cost. */
  delivery_known: boolean;
  /** The shop with the lowest total, preferring shops with the product in stock. */
  cheapest_merchant: string | null;
}

export interface Facet {
  key: string;
  label: string;
  count: number;
}

export interface SearchResult {
  items: ProductCard[];
  total: number;
  page: number;
  pages: number;
  brands: Facet[];
  merchants: Facet[];
  departments: Facet[];
  /** Set when the query was exactly a brand name and results were filtered to that brand. */
  brandFromQuery: string | null;
}

const ORDER: Record<Sort, string> = {
  // Products sold by two or more shops rank above single-shop products of similar relevance.
  relevance:
    "p.rank * (case when a.merchant_count >= 2 then 1.5 else 1 end) desc, a.merchant_count desc, (p.image_ok is true) desc, a.min_total asc, p.id",
  price_asc: "a.min_total asc, p.id",
  price_desc: "a.min_total desc, p.id",
  compared:
    "a.merchant_count desc, a.offer_count desc, (p.image_ok is true) desc, (p.description is not null) desc, a.min_total asc, p.id",
};

/** When the whole query is a brand name sold on the site, the brand's key. */
async function brandFromQuery(db: Db, q: string, country: string): Promise<string | null> {
  const key = brandKey(q);
  if (!key || key.length < 3) return null;
  const [hit] = await db.query<{ ok: boolean }>(
    `with live as (${LIVE})
     select true as ok from products p where p.brand_key = $2 and exists (select 1 from live l where l.product_id = p.id) limit 1`,
    [country, key],
  );
  return hit ? key : null;
}

async function hasTitleMatch(db: Db, q: string, country: string): Promise<boolean> {
  const [hit] = await db.query<{ ok: boolean }>(
    `with live as (${LIVE})
     select true as ok from products p
     where ts_filter(p.fts, '{a,c}') @@ websearch_to_tsquery('english', $2::text)
       and exists (select 1 from live l where l.product_id = p.id) limit 1`,
    [country, q],
  );
  return !!hit;
}

export async function searchProducts(params: SearchParams, dbIn?: Db): Promise<SearchResult> {
  const db = dbIn ?? (await getDb());
  const country = params.country ?? site.country;
  const raw = params.q?.trim() || null;
  // A barcode search finds the product by GTIN rather than by words.
  const gtinQ = raw && /^[\d\s-]{7,20}$/.test(raw) ? normaliseGtin(raw) : null;
  const q = gtinQ ? null : raw;
  const sort: Sort = params.sort && ORDER[params.sort] ? params.sort : q ? "relevance" : "compared";
  const sortSql = ORDER[sort === "relevance" && !q ? "compared" : sort];
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const size = params.limit ?? rules.pageSize;
  const fromQuery = q && !params.brand && params.brandFromQuery !== false ? await brandFromQuery(db, q, country) : null;
  const brand = params.brand ?? fromQuery;
  // "lamp" should find lamps, not every product from a brand called "Crompton Lamps".
  // When some products match the words in their name or category, products that
  // match only through their brand are left out. If nothing matches that way
  // ("crompton"), brand matches are shown.
  const strict = q && !brand && params.brandFromQuery !== false ? await hasTitleMatch(db, q, country) : false;
  const args = [
    country, // 1
    q, // 2
    params.category ?? null, // 3
    brand ?? null, // 4
    params.merchant ?? null, // 5
    params.freeDelivery === true, // 6
    size, // 7
    (page - 1) * size, // 8
    Math.max(1, Math.floor(params.minMerchants ?? 1)), // 9
    params.department ?? null, // 10
    params.sub ?? null, // 11
    params.requireImage !== false, // 12
    gtinQ, // 13
    strict, // 14
  ];

  const base = `
    with live as (${LIVE}),
    agg as (
      select product_id,
        min(price_pence + coalesce(dlv, 0))::int as min_total,
        min(price_pence)::int as min_price,
        min(price_pence + dlv) filter (where dlv is not null)::int as min_known_total,
        count(*)::int as offer_count,
        count(distinct merchant_id)::int as merchant_count,
        bool_and(dlv is not null) as delivery_known
      from live
      where ($6::boolean is not true or dlv = 0)
        and ($5::int is null or merchant_id = $5::int)
      group by product_id
      having count(distinct merchant_id) >= $9::int
    ),
    matched as (
      select p.*, a.min_total, a.offer_count, a.merchant_count, a.delivery_known,
        case when $2::text is null then 0
             else ts_rank(p.fts, websearch_to_tsquery('english', $2::text)) end as rank
      from products p join agg a on a.product_id = p.id
      where ($2::text is null or p.fts @@ websearch_to_tsquery('english', $2::text))
        and ($14::boolean is not true or ts_filter(p.fts, '{a,c}') @@ websearch_to_tsquery('english', $2::text))
        and ($3::text is null or p.category_slug = $3::text)
        and ($4::text is null or p.brand_key = $4::text)
        and ($10::text is null or p.department = $10::text)
        and ($11::text is null or p.dept_rel = $11::text or p.dept_rel like $11::text || ' > %')
        and ($12::boolean is not true or p.image_ok is not false)
        and ($13::text is null or p.gtin = $13::text)
    )`;

  // Products that the merchant filter or free-delivery filter would leave
  // with fewer shops are still counted with all their shops (agg is filtered,
  // so a.merchant_count reflects the filter, which is what the card shows).
  const items = await db.query<ProductCard & { total: number }>(
    `${base}
     select p.id::int as id, p.title, p.brand, p.image_url, p.image_ok, p.category, p.department,
            a.min_total, a.min_price, a.min_known_total, a.offer_count, a.merchant_count, a.delivery_known,
            (select m.name from live l join merchants m on m.id = l.merchant_id
              where l.product_id = p.id
                and ($6::boolean is not true or l.dlv = 0)
                and ($5::int is null or l.merchant_id = $5::int)
              order by l.in_stock desc, l.price_pence + coalesce(l.dlv, 0), (l.dlv is null), m.name
              limit 1) as cheapest_merchant,
            count(*) over ()::int as total
     from matched p join agg a on a.product_id = p.id
     order by ${sortSql}
     limit $7 offset $8`,
    args,
  );

  // Facets use the same filters without paging.
  const facetArgs = [...args.slice(0, 6), args[8], args[9], args[10], args[11], args[12], args[13]];
  const renumber: Record<string, string> = { "9": "7", "10": "8", "11": "9", "12": "10", "13": "11", "14": "12" };
  const facetBase = base.replace(/\$(9|10|11|12|13|14)\b/g, (_m, n: string) => "$" + renumber[n]);
  const [brands, merchants, departments] = await Promise.all([
    db.query<Facet>(
      `${facetBase}
       select brand_key as key, min(brand) as label, count(*)::int as count
       from matched where brand_key is not null
       group by brand_key order by count desc, label limit 20`,
      facetArgs,
    ),
    db.query<Facet>(
      `${facetBase}
       select m.id::text as key, m.name as label, count(distinct l.product_id)::int as count
       from live l join matched p on p.id = l.product_id join merchants m on m.id = l.merchant_id
       group by m.id, m.name order by count desc, label limit 20`,
      facetArgs,
    ),
    db.query<Facet>(
      `${facetBase}
       select department as key, department as label, count(*)::int as count
       from matched where department is not null
       group by department order by count desc limit 20`,
      facetArgs,
    ),
  ]);

  const total = items[0]?.total ?? 0;
  return {
    items: items.map(({ total: _t, ...rest }) => rest),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / size)),
    brands,
    merchants,
    departments: departments.map((d) => ({ ...d, label: departmentBySlug(d.key)?.name ?? d.key })),
    brandFromQuery: fromQuery,
  };
}

export interface Offer {
  id: number;
  merchant_id: number;
  merchant_name: string;
  merchant_domain: string;
  merchant_slug: string | null;
  title: string;
  price_pence: number;
  /** Delivery from the feed, or from the shop's delivery rule; null when unknown. */
  delivery_pence: number | null;
  /** True when delivery comes from the shop's published delivery rule, not the feed. */
  delivery_from_rule: boolean;
  /** Price plus delivery, or null when delivery is unknown. */
  total_pence: number | null;
  in_stock: boolean;
  click_url: string;
  last_seen: string;
}

export interface ProductDetail {
  id: number;
  title: string;
  brand: string | null;
  brand_key: string | null;
  gtin: string | null;
  category: string | null;
  category_slug: string | null;
  department: string | null;
  dept_rel: string | null;
  gpc_path: string | null;
  image_url: string | null;
  image_ok: boolean | null;
  description: string | null;
  description_merchant: string | null;
  attrs: Record<string, string>;
  offers: Offer[];
}

export async function getProduct(id: number, country: string = site.country, dbIn?: Db): Promise<ProductDetail | null> {
  const db = dbIn ?? (await getDb());
  const [p] = await db.query<Omit<ProductDetail, "offers">>(
    `select p.id::int as id, p.title, p.brand, p.brand_key, p.gtin, p.category, p.category_slug, p.department,
            p.dept_rel, p.gpc_path, p.image_url, p.image_ok, p.description, m.name as description_merchant, p.attrs
     from products p left join merchants m on m.id = p.description_merchant_id
     where p.id = $1`,
    [id],
  );
  if (!p) return null;
  const offers = await db.query<Offer>(
    `with live as (${LIVE})
     select l.id::int as id, l.merchant_id, m.name as merchant_name, m.domain as merchant_domain,
            m.slug as merchant_slug, l.title, l.price_pence, l.dlv as delivery_pence,
            coalesce(l.dlv_rule, false) as delivery_from_rule,
            case when l.dlv is null then null else (l.price_pence + l.dlv)::int end as total_pence,
            l.in_stock, l.click_url, to_json(l.last_seen) #>> '{}' as last_seen
     from live l join merchants m on m.id = l.merchant_id
     where l.product_id = $2
     order by l.in_stock desc, l.price_pence + coalesce(l.dlv, 0) asc, (l.dlv is null) asc, m.name`,
    [country, id],
  );
  if (offers.length === 0) return null;
  return { ...p, attrs: (p.attrs ?? {}) as Record<string, string>, offers };
}

/**
 * The label for the first offer on a product page. "Lowest total" only when
 * every in-stock offer compared states its delivery; otherwise "Lowest price",
 * because a total that leaves delivery out is not a total.
 */
export function bestLabel(offers: Pick<Offer, "in_stock" | "delivery_pence">[]): "Lowest total" | "Lowest price" | null {
  const inStock = offers.filter((o) => o.in_stock);
  if (inStock.length < 2) return null;
  return inStock.every((o) => o.delivery_pence !== null) ? "Lowest total" : "Lowest price";
}

export interface Category {
  slug: string;
  name: string;
  products: number;
}

/** Raw feed categories (kept for old links and search only). */
export async function listCategories(country: string = site.country, dbIn?: Db): Promise<Category[]> {
  const db = dbIn ?? (await getDb());
  return db.query<Category>(
    `with live as (${LIVE})
     select p.category_slug as slug, min(p.category) as name, count(distinct p.id)::int as products
     from products p join live l on l.product_id = p.id
     where p.category_slug is not null
     group by p.category_slug order by products desc, name`,
    [country],
  );
}

/** Where an old raw-category link should go now: the department and Google category most of its products sit in. */
export async function legacyCategoryTarget(
  slug: string,
  country: string = site.country,
  dbIn?: Db,
): Promise<{ department: string; sub: string | null; name: string } | null> {
  const db = dbIn ?? (await getDb());
  const [row] = await db.query<{ department: string; dept_rel: string | null; name: string }>(
    `with live as (${LIVE})
     select p.department, split_part(coalesce(p.dept_rel, ''), ' > ', 1) as dept_rel, min(p.category) as name
     from products p
     where p.category_slug = $2 and p.department is not null and exists (select 1 from live l where l.product_id = p.id)
     group by 1, 2 order by count(*) desc limit 1`,
    [country, slug],
  );
  if (!row) return null;
  return { department: row.department, sub: row.dept_rel || null, name: row.name };
}

export interface DepartmentSummary {
  slug: string;
  name: string;
  products: number;
  compared: number;
  image_url: string | null;
  image_title: string | null;
}

/** Departments with live products, in the site's order, each with a representative product image. */
export async function listDepartments(country: string = site.country, dbIn?: Db): Promise<DepartmentSummary[]> {
  const db = dbIn ?? (await getDb());
  const rows = await db.query<{ department: string; products: number; compared: number }>(
    `with live as (${LIVE}),
     per as (select product_id, count(distinct merchant_id)::int as n from live group by product_id)
     select p.department, count(*)::int as products, count(*) filter (where per.n >= 2)::int as compared
     from products p join per on per.product_id = p.id
     where p.department is not null and p.image_ok is not false
     group by p.department`,
    [country],
  );
  const images = await db.query<{ department: string; image_url: string; title: string }>(
    `with live as (${LIVE}),
     per as (select product_id, count(distinct merchant_id)::int as n, count(*)::int as offers from live group by product_id)
     select distinct on (p.department) p.department, p.image_url, p.title
     from products p join per on per.product_id = p.id
     where p.department is not null and p.image_url is not null and p.image_ok is not false
     order by p.department, (p.image_ok is true) desc, per.n desc, per.offers desc, p.id`,
    [country],
  );
  const img = new Map(images.map((i) => [i.department, i]));
  const counts = new Map(rows.map((r) => [r.department, r]));
  return DEPARTMENTS.filter((d) => counts.has(d.slug)).map((d) => ({
    slug: d.slug,
    name: d.name,
    products: counts.get(d.slug)!.products,
    compared: counts.get(d.slug)!.compared,
    image_url: img.get(d.slug)?.image_url ?? null,
    image_title: img.get(d.slug)?.title ?? null,
  }));
}

export interface SubCategory {
  name: string;
  /** Path below the department root, e.g. "Personal Care > Haircare". */
  path: string;
  products: number;
}

/** The Google categories one level below a department (rel null) or below a category inside it. */
export async function listSubcategories(
  department: string,
  rel: string | null,
  country: string = site.country,
  dbIn?: Db,
): Promise<SubCategory[]> {
  const db = dbIn ?? (await getDb());
  const level = rel ? rel.split(" > ").length + 1 : 1;
  const rows = await db.query<{ name: string; products: number }>(
    `with live as (${LIVE})
     select split_part(p.dept_rel, ' > ', $4::int) as name, count(*)::int as products
     from products p
     where p.department = $2 and p.dept_rel is not null and p.image_ok is not false
       and ($3::text is null or p.dept_rel like $3::text || ' > %')
       and exists (select 1 from live l where l.product_id = p.id)
     group by 1 having split_part(p.dept_rel, ' > ', $4::int) <> ''
     order by products desc, name`,
    [country, department, rel, level],
  );
  return rows.map((r) => ({ name: r.name, path: rel ? `${rel} > ${r.name}` : r.name, products: r.products }));
}

export interface MerchantRow {
  id: number;
  name: string;
  domain: string;
  slug: string;
  network: string;
  offers: number;
  compared: number;
}

export async function listMerchants(country: string = site.country, dbIn?: Db): Promise<MerchantRow[]> {
  const db = dbIn ?? (await getDb());
  return db.query<MerchantRow>(
    `with live as (${LIVE}),
     per as (select product_id, count(distinct merchant_id)::int as n from live group by product_id)
     select m.id, m.name, m.domain, coalesce(m.slug, m.id::text) as slug, m.network, count(l.id)::int as offers,
            count(distinct l.product_id) filter (where per.n >= 2)::int as compared
     from merchants m join live l on l.merchant_id = m.id join per on per.product_id = l.product_id
     where $1 = any(m.delivers_to)
     group by m.id, m.name, m.domain, m.slug, m.network order by m.name`,
    [country],
  );
}

export interface MerchantDetail extends MerchantRow {
  products: number;
  deliveryKnownShare: number;
  deliveryFromRule: boolean;
  freeShare: number;
  minDelivery: number | null;
  maxDelivery: number | null;
  rule: { flat?: number; freeOver?: number } | null;
  lastSeen: string | null;
  departments: { slug: string; name: string; products: number }[];
}

export async function getMerchantBySlug(slug: string, country: string = site.country, dbIn?: Db): Promise<MerchantDetail | null> {
  const db = dbIn ?? (await getDb());
  const all = await listMerchants(country, db);
  const m = all.find((x) => x.slug === slug) ?? all.find((x) => String(x.id) === slug);
  if (!m) return null;
  const [d] = await db.query<{
    products: number;
    known: number;
    from_rule: number;
    free: number;
    total: number;
    min_d: number | null;
    max_d: number | null;
    last_seen: string | null;
    rule: { flat?: number; freeOver?: number } | null;
  }>(
    `with live as (${LIVE})
     select count(distinct l.product_id)::int as products,
            count(*) filter (where l.dlv is not null)::int as known,
            count(*) filter (where l.dlv_rule)::int as from_rule,
            count(*) filter (where l.dlv = 0)::int as free,
            count(*)::int as total,
            min(l.dlv) filter (where l.dlv > 0)::int as min_d,
            max(l.dlv)::int as max_d,
            to_json(max(l.last_seen)) #>> '{}' as last_seen,
            (select delivery_rule -> $1 from merchants where id = $2) as rule
     from live l where l.merchant_id = $2`,
    [country, m.id],
  );
  const depts = await db.query<{ department: string; products: number }>(
    `with live as (${LIVE})
     select p.department, count(distinct p.id)::int as products
     from live l join products p on p.id = l.product_id
     where l.merchant_id = $2 and p.department is not null
     group by p.department order by products desc`,
    [country, m.id],
  );
  return {
    ...m,
    products: d.products,
    deliveryKnownShare: d.total ? d.known / d.total : 0,
    deliveryFromRule: d.from_rule > 0,
    freeShare: d.total ? d.free / d.total : 0,
    minDelivery: d.min_d,
    maxDelivery: d.max_d,
    rule: d.rule && (d.rule.flat !== undefined || d.rule.freeOver !== undefined) ? d.rule : null,
    lastSeen: d.last_seen,
    departments: depts.map((x) => ({
      slug: x.department,
      name: departmentBySlug(x.department)?.name ?? x.department,
      products: x.products,
    })),
  };
}

export async function catalogueStats(country: string = site.country, dbIn?: Db) {
  const db = dbIn ?? (await getDb());
  const [s] = await db.query<{
    merchants: number;
    products: number;
    offers: number;
    comparable: number;
    matched_offers: number;
  }>(
    `with live as (${LIVE}),
     per as (select product_id, count(distinct merchant_id) as n from live group by product_id)
     select
       (select count(distinct l.merchant_id) from live l join merchants m on m.id = l.merchant_id
          where $1 = any(m.delivers_to))::int as merchants,
       (select count(*) from per)::int as products,
       (select count(*) from live)::int as offers,
       (select count(*) from per where n >= 2)::int as comparable,
       (select count(*) from live l join per on per.product_id = l.product_id where per.n >= 2)::int as matched_offers`,
    [country],
  );
  return s;
}
