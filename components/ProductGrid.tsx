import { DEFAULT_COUNTRY, localPath, type Country } from "@/lib/countries";
import Link from "next/link";
import type { ProductCard } from "@/lib/catalogue";
import { money, plural } from "@/lib/format";
import { slugify } from "@/lib/normalise";
import { ProductImage } from "./ProductImage";

/** The price line on a card: a total only when every shop states delivery. */
export function cardPrice(p: ProductCard, c: Country): { price: string; note: string } {
  if (p.delivery_known) return { price: `From ${money(p.min_total, c)}`, note: "incl. delivery" };
  return { price: `From ${money(p.min_price, c)}`, note: "+ delivery" };
}

export function ProductGrid({
  items,
  country = DEFAULT_COUNTRY,
  priority = 0,
}: {
  items: ProductCard[];
  country?: Country;
  /** How many of the first images to load eagerly (above the fold). */
  priority?: number;
}) {
  return (
    <ul className="grid">
      {items.map((p, i) => {
        const price = cardPrice(p, country);
        return (
          <li key={p.id}>
            <Link href={localPath(country, `/product/${p.id}-${slugify(p.title)}`)} className="card">
              <div className="thumb">
                <ProductImage
                  src={p.image_url}
                  alt={p.title}
                  sizes="(max-width: 480px) 45vw, (max-width: 900px) 30vw, 220px"
                  priority={i < priority}
                />
              </div>
              {p.brand && <div className="meta">{p.brand}</div>}
              <div className="title">{p.title}</div>
              <div className="price">
                {price.price} <span className="meta">{price.note}</span>
              </div>
              <div className={p.merchant_count >= 2 ? "shops compared" : "shops"}>
                {p.merchant_count >= 2 ? `Compare ${p.merchant_count} shops` : "Sold by 1 shop"}
              </div>
              {p.cheapest_merchant && (
                <div className="meta">
                  {p.merchant_count >= 2 ? "Lowest at" : "At"} {p.cheapest_merchant}
                </div>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

