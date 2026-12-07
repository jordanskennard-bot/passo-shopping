import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { listMerchants } from "@/lib/catalogue";
import { getDb } from "@/lib/db";
import { liveNetworksAndShops, sourcesInWords } from "@/lib/named-check";
import { plural } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shops we compare" };

export default async function MerchantsPage() {
  const c = await currentCountry();
  const [merchants, live] = await Promise.all([listMerchants(c.code), liveNetworksAndShops(await getDb(), c.code)]);
  return (
    <>
      <h1>Shops we compare</h1>
      <p className="lede">
        {plural(merchants.length, `${c.adjective} shop`)} with current offers. Every shop listed delivers to {c.inName}.
      </p>
      <p className="muted">
        Each shop sends us its product feed through {sourcesInWords(live.networks)}, and we refresh prices, delivery and
        stock every day. Shops cannot pay to appear higher. <Link href={localPath(c, "/how-we-rank")}>How we rank</Link>.
        Run a shop? <Link href={localPath(c, "/for-shops")}>Get listed</Link>.
      </p>
      <table className="offers shops-table" style={{ marginTop: 24 }}>
        <thead>
          <tr>
            <th scope="col">Shop</th>
            <th scope="col">Website</th>
            <th scope="col">Offers</th>
            <th scope="col">Compared</th>
          </tr>
        </thead>
        <tbody>
          {merchants.map((m) => (
            <tr key={m.id}>
              <td data-label="Shop">
                <Link href={localPath(c, `/shops/${m.slug}`)}>{m.name}</Link>
              </td>
              <td className="muted" data-label="Website">
                {m.domain}
              </td>
              <td className="num" data-label="Offers">
                {m.offers.toLocaleString("en-GB")}
              </td>
              <td className="num" data-label="Compared">
                {m.compared.toLocaleString("en-GB")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">&ldquo;Compared&rdquo; counts the shop&apos;s products that at least one other shop also sells.</p>
    </>
  );
}
