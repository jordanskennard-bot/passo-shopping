import type { Db } from "./db";
import { rules, site } from "./config";
import { enabledCountries, localPath, type Country } from "./countries";
import { catalogueStats, listDepartments, listMerchants, listSubcategories, LIVE } from "./catalogue";
import { slugify } from "./normalise";
import { subSlug } from "./taxonomy";

const PAGES = ["/", "/departments", "/merchants", "/about", "/for-shops", "/contact", "/how-we-rank", "/affiliate-disclosure"];

/** Countries whose section is indexable: the UK always, others once they meet Google's merchant minimum. */
export async function indexableCountries(db?: Db): Promise<Country[]> {
  const out: Country[] = [];
  for (const c of enabledCountries()) {
    if (!c.prefix) {
      out.push(c);
      continue;
    }
    try {
      if ((await catalogueStats(c.code, db)).merchants >= rules.merchantsRequired) out.push(c);
    } catch {
      // leave it out
    }
  }
  return out;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function urlset(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `<url><loc>${xmlEscape(u)}</loc></url>`)
    .join("\n")}\n</urlset>\n`;
}

export function sitemapIndex(urls: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `<sitemap><loc>${xmlEscape(u)}</loc></sitemap>`)
    .join("\n")}\n</sitemapindex>\n`;
}

/** Every indexable page for one country: fixed pages, departments and their categories, shops and products. */
export async function countryUrls(c: Country, db: Db): Promise<string[]> {
  const abs = (p: string) => `${site.url}${localPath(c, p) === "/" ? "" : localPath(c, p)}`;
  const urls = PAGES.map(abs);
  for (const d of await listDepartments(c.code, db)) {
    urls.push(abs(`/department/${d.slug}`));
    for (const s of await listSubcategories(d.slug, null, c.code, db)) urls.push(abs(`/department/${d.slug}/${subSlug(s.name)}`));
  }
  for (const m of await listMerchants(c.code, db)) urls.push(abs(`/shops/${m.slug}`));
  const products = await db.query<{ id: number; title: string }>(
    `with live as (${LIVE})
     select p.id::int as id, p.title from products p
     where p.image_ok is not false and exists (select 1 from live l where l.product_id = p.id)
     order by p.id limit 45000`,
    [c.code],
  );
  for (const p of products) urls.push(abs(`/product/${p.id}-${slugify(p.title)}`));
  return urls;
}
