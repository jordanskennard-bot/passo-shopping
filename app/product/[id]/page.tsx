import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bestLabel, getProduct, searchProducts } from "@/lib/catalogue";
import { site } from "@/lib/config";
import { checkedAt, delivery, money, plural } from "@/lib/format";
import { departmentBySlug, subSlug } from "@/lib/taxonomy";
import { slugify } from "@/lib/normalise";
import { ProductImage } from "@/components/ProductImage";
import { ProductGrid } from "@/components/ProductGrid";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

function idFrom(raw: string): number | null {
  const n = Number(raw.split("-")[0]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const ATTR_LABELS: Record<string, string> = { size: "Size", colour: "Colour", material: "Material", option: "Option" };
const SHORT = 600;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idFrom((await params).id);
  const c = await currentCountry();
  const p = id ? await getProduct(id, c.code) : null;
  if (!p) return { title: "Product not found" };
  const shops = new Set(p.offers.map((o) => o.merchant_id)).size;
  const first = p.offers[0];
  const price = first.total_pence !== null ? `${money(first.total_pence, c)} including delivery` : `${money(first.price_pence, c)} plus delivery`;
  return {
    title: shops > 1 ? `${p.title}: compare ${plural(shops, "shop")}` : p.title,
    description: `${p.title} from ${price}${shops > 1 ? `, compared across ${plural(shops, "shop")}` : ""}.`,
    alternates: { canonical: localPath(c, `/product/${p.id}-${slugify(p.title)}`) },
  };
}

export default async function ProductPage({ params }: Props) {
  const id = idFrom((await params).id);
  const c = await currentCountry();
  const p = id ? await getProduct(id, c.code) : null;
  if (!p) notFound();
  const shops = new Set(p.offers.map((o) => o.merchant_id)).size;
  const best = bestLabel(p.offers);
  const first = p.offers.find((o) => o.in_stock) ?? p.offers[0];
  const dept = p.department ? departmentBySlug(p.department) : null;
  const sub = p.dept_rel?.split(" > ")[0] ?? null;
  const others =
    shops < 2 && p.brand_key
      ? (await searchProducts({ brand: p.brand_key, minMerchants: 2, sort: "compared", limit: 4, country: c.code })).items.filter(
          (x) => x.id !== p.id,
        )
      : [];
  const attrs = Object.entries(p.attrs).filter(([k, v]) => ATTR_LABELS[k] && v);
  const desc = p.description;
  const long = !!desc && desc.length > SHORT + 80;
  const shortDesc = long ? `${desc!.slice(0, SHORT).replace(/\s+\S*$/, "")}…` : desc;
  const prices = p.offers.map((o) => o.price_pence);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
    ...(p.gtin ? { gtin: p.gtin.replace(/^0+(?=\d{8,13}$)/, "") } : {}),
    ...(p.image_url && p.image_ok !== false ? { image: [p.image_url] } : {}),
    ...(desc ? { description: desc.slice(0, 5000) } : {}),
    ...(dept ? { category: [dept.name, ...(p.dept_rel ? p.dept_rel.split(" > ") : [])].join(" > ") } : {}),
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: c.currency,
      lowPrice: (Math.min(...prices) / 100).toFixed(2),
      highPrice: (Math.max(...prices) / 100).toFixed(2),
      offerCount: p.offers.length,
    },
    url: `${site.url}${localPath(c, `/product/${p.id}-${slugify(p.title)}`)}`,
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      {dept && (
        <nav className="crumbs small" aria-label="Breadcrumb">
          <Link href={localPath(c, `/department/${dept.slug}`)}>{dept.name}</Link>
          {sub && (
            <>
              {" / "}
              <Link href={localPath(c, `/department/${dept.slug}/${subSlug(sub)}`)}>{sub}</Link>
            </>
          )}
        </nav>
      )}
      <div className="product">
        <div className="thumb">
          <ProductImage src={p.image_ok === false ? null : p.image_url} alt={p.title} sizes="(max-width: 760px) 90vw, 320px" priority />
        </div>
        <div>
          {p.brand && <div className="muted">{p.brand}</div>}
          <h1>{p.title}</h1>
          <p className="lede">
            {shops > 1 ? `${plural(shops, "shop")} sell this product. ` : "One shop sells this product. "}
            {first.total_pence !== null
              ? `${shops > 1 ? "Lowest total" : "Total"} ${money(first.total_pence, c)} including delivery${first.in_stock ? "" : " (out of stock)"}.`
              : `${shops > 1 ? "From" : "Price"} ${money(first.price_pence, c)} plus delivery, which the shop does not state in its feed.`}
          </p>
          {(attrs.length > 0 || p.gtin) && (
            <dl className="specs">
              {[
                ...(p.brand ? [["Brand", p.brand]] : []),
                ...attrs.map(([k, v]) => [ATTR_LABELS[k], v]),
                ...(p.gtin ? [["Barcode (GTIN)", p.gtin.replace(/^0+(?=\d{13}$)/, "")]] : []),
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <a href="#prices" className="go jump">
            Compare prices
          </a>
        </div>
      </div>

      {desc && (
        <section className="description" aria-labelledby="about-product">
          <h2 id="about-product">About this product</h2>
          {long ? (
            <details>
              <summary>
                <span className="desc-text">{shortDesc}</span> <span className="more">More</span>
              </summary>
              <div className="desc-text">{desc}</div>
            </details>
          ) : (
            <div className="desc-text">{desc}</div>
          )}
          {p.description_merchant && <p className="muted small">Description from {p.description_merchant}.</p>}
        </section>
      )}

      <section id="prices" aria-labelledby="compare">
        <h2 id="compare">Compare prices</h2>
        <table className="offers">
          <thead>
            <tr>
              <th scope="col">Shop</th>
              <th scope="col">Price</th>
              <th scope="col">Delivery</th>
              <th scope="col">Total</th>
              <th scope="col">
                <span className="visually-hidden">Link</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {p.offers.map((o, i) => (
              <tr key={o.id}>
                <td data-label="Shop">
                  <strong style={{ fontWeight: 500 }}>
                    {o.merchant_slug ? <Link href={localPath(c, `/shops/${o.merchant_slug}`)}>{o.merchant_name}</Link> : o.merchant_name}
                  </strong>
                  <div className="muted small">
                    {o.merchant_domain}
                    {!o.in_stock && <span className="out"> · Out of stock</span>}
                  </div>
                  <div className="muted small">Price checked {checkedAt(o.last_seen, c)}</div>
                </td>
                <td className="num" data-label="Price">
                  {money(o.price_pence, c)}
                </td>
                <td className="num" data-label="Delivery">
                  {delivery(o.delivery_pence, c)}
                  {o.delivery_from_rule && <div className="muted small">Shop&apos;s delivery rates</div>}
                </td>
                <td className="num" data-label="Total">
                  {o.total_pence !== null ? (
                    <span className="total">{money(o.total_pence, c)}</span>
                  ) : (
                    <span className="total">
                      {money(o.price_pence, c)} <span className="small">+ delivery</span>
                    </span>
                  )}
                  {i === 0 && o.in_stock && best && <span className="best">{best}</span>}
                </td>
                <td className="go-cell">
                  <a className="go" href={o.click_url} rel="sponsored nofollow noopener" target="_blank">
                    Go to shop<span className="visually-hidden">: {o.merchant_name} (opens in a new tab)</span>
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small" style={{ marginTop: 16 }}>
          Prices and delivery come from each shop&apos;s product feed and are checked daily. Where a shop does not state
          delivery, we show the item price only and say so. The shop&apos;s own page has the final price. We may be paid
          when you visit a shop from this page; this never changes the order, which is by price.{" "}
          <Link href={localPath(c, "/how-we-rank")}>How we rank</Link>.
        </p>
      </section>

      {others.length > 0 && (
        <section aria-labelledby="others">
          <h2 id="others">Other products from {p.brand} compared across shops</h2>
          <ProductGrid items={others.slice(0, 4)} country={c} />
        </section>
      )}
    </>
  );
}
