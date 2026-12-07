import { currentCountry } from "@/lib/request-country";
import { localPath, type Country } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getMerchantBySlug, searchProducts, type MerchantDetail } from "@/lib/catalogue";
import { checkedAt, money, plural } from "@/lib/format";
import { ProductGrid } from "@/components/ProductGrid";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await currentCountry();
  const m = await getMerchantBySlug((await params).slug, c.code);
  if (!m) return { title: "Shop not found" };
  return {
    title: `${m.name}: prices compared`,
    description: `${plural(m.offers, "offer")} from ${m.name} (${m.domain}), with prices and delivery compared against other ${c.adjective} shops.`,
  };
}

/** One plain sentence on what delivery costs at this shop, from its rule or its feed. */
function deliverySummary(m: MerchantDetail, c: Country): string {
  if (m.rule?.flat !== undefined) {
    const flat = m.rule.flat === 0 ? "Free delivery" : `Delivery ${money(m.rule.flat, c)}`;
    const free = m.rule.freeOver !== undefined && m.rule.flat !== 0 ? `, free on orders over ${money(m.rule.freeOver, c)}` : "";
    return `${flat}${free}, from the shop's published delivery rates.`;
  }
  if (m.deliveryKnownShare === 0) return `${m.name} does not state delivery costs in its feed, so we show item prices only. Check delivery on the shop's site.`;
  if (m.freeShare >= 0.99) return "Free delivery on every product listed.";
  const range =
    m.minDelivery !== null && m.maxDelivery !== null && m.maxDelivery > m.minDelivery
      ? `${money(m.minDelivery, c)} to ${money(m.maxDelivery, c)}`
      : m.minDelivery !== null
        ? money(m.minDelivery, c)
        : null;
  const share = m.deliveryKnownShare >= 0.99 ? "every product" : `${Math.round(m.deliveryKnownShare * 100)}% of products`;
  return `Delivery is stated for ${share}${range ? `: ${range}` : ""}${m.freeShare > 0 ? `, free on some` : ""}.`;
}

export default async function ShopPage({ params }: Props) {
  const { slug } = await params;
  const c = await currentCountry();
  const m = await getMerchantBySlug(slug, c.code);
  if (!m) notFound();
  const [compared, products] = await Promise.all([
    searchProducts({ merchant: m.id, minMerchants: 2, sort: "compared", limit: 8, country: c.code }),
    searchProducts({ merchant: m.id, sort: "compared", limit: 12, country: c.code }),
  ]);
  const comparedIds = new Set(compared.items.map((x) => x.id));
  const rest = products.items.filter((x) => !comparedIds.has(x.id)).slice(0, compared.items.length ? 8 : 12);

  return (
    <>
      <nav className="crumbs small" aria-label="Breadcrumb">
        <Link href={localPath(c, "/merchants")}>Shops</Link> / <span>{m.name}</span>
      </nav>
      <h1>{m.name}</h1>
      <p className="lede">
        {m.domain} · {plural(m.offers, "offer")} on {plural(m.products, "product")}
        {m.compared > 0 ? `, ${m.compared.toLocaleString("en-GB")} compared with other shops` : ""}.
      </p>
      <dl className="specs shop-facts">
        <div>
          <dt>Website</dt>
          <dd>{m.domain}</dd>
        </div>
        <div>
          <dt>Delivery</dt>
          <dd>{deliverySummary(m, c)}</dd>
        </div>
        {m.departments.length > 0 && (
          <div>
            <dt>Departments</dt>
            <dd>
              {m.departments.map((d, i) => (
                <span key={d.slug}>
                  {i > 0 && ", "}
                  <Link href={localPath(c, `/department/${d.slug}?merchant=${m.id}`)}>{d.name}</Link>{" "}
                  <span className="muted">({d.products.toLocaleString("en-GB")})</span>
                </span>
              ))}
            </dd>
          </div>
        )}
        {m.lastSeen && (
          <div>
            <dt>Prices updated</dt>
            <dd>{checkedAt(m.lastSeen, c)}, from the shop&apos;s own feed</dd>
          </div>
        )}
      </dl>
      <p className="small muted">
        Products appear with {m.name}&apos;s own name, prices and links. {m.name} cannot pay to rank higher.{" "}
        <Link href={localPath(c, "/how-we-rank")}>How we rank</Link>.
      </p>

      {compared.items.length > 0 && (
        <section aria-labelledby="compared">
          <div className="section-head">
            <h2 id="compared">Compared with other shops</h2>
            <Link className="small" href={localPath(c, `/search?merchant=${m.id}&multi=1`)}>
              All {compared.total.toLocaleString("en-GB")}
            </Link>
          </div>
          <ProductGrid items={compared.items} country={c} priority={4} />
        </section>
      )}

      {rest.length > 0 && (
        <section aria-labelledby="products">
          <div className="section-head">
            <h2 id="products">{compared.items.length ? "More from" : "Products from"} {m.name}</h2>
            <Link className="small" href={localPath(c, `/search?merchant=${m.id}`)}>
              All {products.total.toLocaleString("en-GB")}
            </Link>
          </div>
          <ProductGrid items={rest} country={c} priority={compared.items.length ? 0 : 4} />
        </section>
      )}
    </>
  );
}
