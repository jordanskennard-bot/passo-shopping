import { site } from "@/lib/config";
import { getDb } from "@/lib/db";
import { indexableCountries, sitemapIndex } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

/** Sitemap index: one sitemap per indexable country (/ie joins once it has 50 Irish shops). */
export async function GET() {
  let countries;
  try {
    countries = await indexableCountries(await getDb());
  } catch {
    countries = [{ code: "GB" }];
  }
  const body = sitemapIndex(countries.map((c) => `${site.url}/sitemaps/${c.code.toLowerCase()}.xml`));
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
