import { getDb } from "@/lib/db";
import { countryUrls, indexableCountries, urlset } from "@/lib/sitemap";

export const dynamic = "force-dynamic";

/** /sitemaps/gb.xml, /sitemaps/ie.xml: one country's pages. A country not yet indexable returns 404. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const code = file.replace(/\.xml$/i, "").toUpperCase();
  const db = await getDb();
  const country = (await indexableCountries(db)).find((c) => c.code === code);
  if (!country) return new Response("Not found", { status: 404 });
  const body = urlset(await countryUrls(country, db));
  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
