import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import Link from "next/link";
import { listDepartments, listMerchants, searchProducts } from "@/lib/catalogue";
import { rules } from "@/lib/config";
import { ProductGrid } from "@/components/ProductGrid";
import { ProductImage } from "@/components/ProductImage";
import { SearchBox } from "@/components/SearchBox";

export const dynamic = "force-dynamic";

export default async function Home() {
  const c = await currentCountry();
  const [compared, departments, merchants] = await Promise.all([
    searchProducts({ sort: "compared", minMerchants: 2, country: c.code, limit: 12 }),
    listDepartments(c.code),
    listMerchants(c.code),
  ]);
  const showCompared = compared.items.length >= rules.homeComparedMin;
  const empty = departments.length === 0 && merchants.length === 0;

  return (
    <>
      <section className="hero">
        <h1>The same product, every shop&apos;s price, delivery included.</h1>
        <p className="lede">
          Search once and see what each shop charges for exactly the same item, with delivery added wherever the shop
          states it. Every offer links straight to the shop.
        </p>
        <SearchBox action={localPath(c, "/search")} large />
      </section>

      {empty && <p className="muted">The catalogue is being loaded. Please check back soon.</p>}

      {showCompared && (
        <section aria-labelledby="most-compared">
          <div className="section-head">
            <h2 id="most-compared">Most compared</h2>
            <Link href={localPath(c, "/search?multi=1&sort=compared")} className="small">
              All products sold by 2 or more shops
            </Link>
          </div>
          <ProductGrid items={compared.items} country={c} priority={4} />
        </section>
      )}

      {departments.length > 0 && (
        <section aria-labelledby="departments">
          <div className="section-head">
            <h2 id="departments">Departments</h2>
            <Link href={localPath(c, "/departments")} className="small">
              All departments
            </Link>
          </div>
          <ul className="tiles">
            {departments.map((d, i) => (
              <li key={d.slug}>
                <Link href={localPath(c, `/department/${d.slug}`)} className="tile">
                  <div className="thumb">
                    <ProductImage src={d.image_url} alt="" sizes="(max-width: 480px) 45vw, 180px" priority={!showCompared && i < 4} />
                  </div>
                  <span className="tile-name">{d.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="how" className="how">
        <h2 id="how">How it works</h2>
        <ol className="steps">
          <li>
            <strong>Search.</strong> Look up a product by name, brand or barcode, or browse a department.
          </li>
          <li>
            <strong>Compare.</strong> We match the same product across shops by its barcode, then list every
            shop&apos;s price and delivery, lowest first.
          </li>
          <li>
            <strong>Go to the shop.</strong> Pick an offer and buy on the shop&apos;s own website. We never take orders
            or payments.
          </li>
        </ol>
      </section>

      {merchants.length > 0 && (
        <section aria-labelledby="shops">
          <div className="section-head">
            <h2 id="shops">Shops we compare</h2>
            <Link href={localPath(c, "/merchants")} className="small">
              About our shops
            </Link>
          </div>
          <ul className="name-tiles">
            {merchants.map((m) => (
              <li key={m.id}>
                <Link href={localPath(c, `/shops/${m.slug}`)}>
                  <span className="tile-name">{m.name}</span>
                  <span className="muted small">{m.offers.toLocaleString("en-GB")} offers</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="independence">
        Shops cannot pay to rank higher. Offers are ordered by price, and commission never changes the order.{" "}
        <Link href={localPath(c, "/how-we-rank")}>How we rank</Link>.
      </p>
    </>
  );
}
