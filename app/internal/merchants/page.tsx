import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { enabledCountries } from "@/lib/countries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delivery rules", robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ country?: string; saved?: string }> };

/**
 * Hand-set delivery rules, for shops whose feeds carry no delivery cost. Copy
 * the figures from the shop's own delivery page. Used only where the feed has
 * no delivery cost; the feed's figure always wins.
 */
export default async function MerchantsInternal({ searchParams }: Props) {
  const sp = await searchParams;
  const countries = enabledCountries();
  const country = countries.find((c) => c.code === (sp.country ?? "GB").toUpperCase()) ?? countries[0];
  const db = await getDb();
  const rows = await db.query<{
    id: number;
    name: string;
    domain: string;
    rule: { flat?: number; freeOver?: number } | null;
    offers: number;
    known: number;
  }>(
    `select m.id, m.name, m.domain, m.delivery_rule -> $1 as rule,
            count(o.id)::int as offers, count(o.id) filter (where o.delivery_pence is not null)::int as known
     from merchants m join offers o on o.merchant_id = m.id
     where o.country = $1 and o.last_seen > now() - interval '48 hours'
     group by m.id order by (count(o.id) filter (where o.delivery_pence is not null))::float / count(o.id), m.name`,
    [country.code],
  );
  const units = country.currency === "EUR" ? "€" : "£";
  return (
    <>
      <div className="eyebrow">Internal</div>
      <h1>Delivery rules: {country.code}</h1>
      <p className="lede">
        For shops whose feed does not state delivery. Take the figures from the shop&apos;s delivery page. Leave blank to
        remove a rule. A rule never overrides a delivery cost the feed gives.
      </p>
      {sp.saved && <p className="notice">Saved.</p>}
      <table className="offers compact">
        <thead>
          <tr>
            <th scope="col">Shop</th>
            <th scope="col">Feed states delivery</th>
            <th scope="col">Rule ({units})</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                {m.name}
                <div className="muted small">{m.domain}</div>
              </td>
              <td className="num">
                {m.offers ? Math.round((m.known / m.offers) * 100) : 0}% of {m.offers}
              </td>
              <td>
                <form method="post" action="/internal/merchants/action" className="inline-form">
                  <input type="hidden" name="id" value={m.id} />
                  <input type="hidden" name="country" value={country.code} />
                  <label>
                    Flat{" "}
                    <input name="flat" inputMode="decimal" size={6} defaultValue={m.rule?.flat !== undefined ? (m.rule.flat / 100).toFixed(2) : ""} />
                  </label>{" "}
                  <label>
                    Free over{" "}
                    <input
                      name="freeOver"
                      inputMode="decimal"
                      size={6}
                      defaultValue={m.rule?.freeOver !== undefined ? (m.rule.freeOver / 100).toFixed(2) : ""}
                    />
                  </label>{" "}
                  <button type="submit">Save</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
