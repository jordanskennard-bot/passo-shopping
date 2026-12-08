import { currentCountry } from "@/lib/request-country";
import { enabledCountries, localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { company, cssStatus, site } from "@/lib/config";
import { listMerchants } from "@/lib/catalogue";
import { Prose } from "@/components/Page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "For shops and affiliate managers" };

type Props = { searchParams: Promise<{ sent?: string; error?: string }> };

export default async function ForShops({ searchParams }: Props) {
  const c = await currentCountry();
  const { sent, error } = await searchParams;
  const countries = enabledCountries();
  const merchants = await listMerchants(c.code).catch(() => []);
  // The sample shop page: the shop with the most products compared with other shops, else the most offers.
  const sample = [...merchants].sort((a, b) => b.compared - a.compared || b.offers - a.offers)[0] ?? null;
  return (
    <Prose eyebrow="Partners" title="For shops and affiliate managers">
      <p>
        {site.name} compares the same product across {c.adjective} shops, ranked by price including delivery. Listing is
        free, and no shop can pay to rank higher.{" "}
        <a href="#managers">Affiliate managers</a> · <a href="#shops">Shops</a>
      </p>

      <section id="managers" className="panel">
        <h2>Affiliate managers</h2>
        <ul>
          <li>
            <strong>What we are.</strong> A price comparison site: shoppers search for a product and see every
            shop&apos;s price for it, matched by barcode. We sell nothing ourselves.
          </li>
          <li>
            <strong>Google CSS.</strong>{" "}
            {cssStatus === "member"
              ? `${site.name} is a comparison shopping service in Google's CSS programme.`
              : `${site.name} is built to Google's Comparison Shopping Service (CSS) requirements and is joining Google's CSS programme.`}
          </li>
          <li>
            <strong>How your brand appears.</strong> We list your full product feed under your own shop name, with
            your own prices and links, refreshed every night.
            {sample && (
              <>
                {" "}
                See a live example: <Link href={localPath(c, `/shops/${sample.slug}`)}>{sample.name}&apos;s shop page</Link>.
              </>
            )}
          </li>
          <li>
            <strong>What we do not do.</strong> No voucher codes, cashback, incentives or loyalty schemes, and no
            bidding on your brand name. We leave out adult, weapons, tobacco, CBD and gambling products.
          </li>
          <li>
            <strong>Awin publisher ID {company.awinPublisherId}</strong> ({company.legalName}). Once you approve us,
            your feed loads the next night.
          </li>
          <li>
            <strong>Contact.</strong> <a href={`mailto:${company.contactEmail}`}>{company.contactEmail}</a>
            {company.contactPhone && <> · {company.contactPhone}</>}
          </li>
        </ul>
      </section>

      <section id="shops">
        <h2>Shops</h2>
        <p>
          <strong>Through Awin.</strong> If your affiliate programme runs on Awin, approve publisher {company.legalName}{" "}
          (ID {company.awinPublisherId}). Your product feed is picked up automatically the night after approval.
        </p>
        <p>
          <strong>Directly.</strong> Use the form below with the Google Shopping feed you already use for Google
          Merchant Center (XML or CSV), or just your Shopify store address. Links go straight to your shop with no
          tracking and no fee.
        </p>
        <p>
          <strong>What we need.</strong> You deliver to {c.inName}, and your feed has a price, a product page link and
          stock status for each product. A barcode (GTIN), or brand plus manufacturer part number, lets us match your
          products to other shops&apos;. Stating delivery cost lets us show your true total price.
        </p>

      <h3 id="apply">List your shop directly</h3>
      {sent && <p className="notice">Thanks. We check every request by hand and will email you within two working days.</p>}
      {error && <p className="notice error">{error}</p>}
      {!sent && (
        <form className="apply" method="post" action="/api/direct-stores">
          <label>
            Shop name
            <input name="name" required maxLength={120} />
          </label>
          <label>
            Website
            <input name="website" required placeholder="www.yourshop.co.uk" />
          </label>
          <fieldset>
            <legend>Your product data</legend>
            <label className="inline">
              <input type="radio" name="type" value="shopify" defaultChecked /> My shop runs on Shopify (we read your
              public product list)
            </label>
            <label className="inline">
              <input type="radio" name="type" value="google" /> I have a Google Shopping feed (XML or CSV)
            </label>
          </fieldset>
          <label>
            Feed address (Google feed only)
            <input name="feed_url" placeholder="https://" />
          </label>
          <label>
            Country your prices are for
            <select name="country" defaultValue={c.code}>
              {countries.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.code === "GB" ? "United Kingdom" : x.inName} ({x.currency})
                </option>
              ))}
            </select>
          </label>
          <label>
            Standard delivery cost, if it is the same for every order (optional)
            <input name="delivery" inputMode="decimal" placeholder="3.95" />
          </label>
          <label>
            Contact email
            <input name="email" type="email" required />
          </label>
          <label className="hp" aria-hidden="true">
            Leave this empty
            <input name="website_confirm" tabIndex={-1} autoComplete="off" />
          </label>
          <label className="inline">
            <input type="checkbox" name="consent" value="yes" required /> I run this shop, it delivers to the country
            above, and {company.legalName} may list its products on {site.name} and link to and read its product pages.
          </label>
          <button type="submit">Send request</button>
        </form>
      )}

      </section>

      <p>
        To ask a question, email <a href={`mailto:${company.contactEmail}`}>{company.contactEmail}</a> or use the{" "}
        <Link href={localPath(c, "/contact")}>contact page</Link>.
      </p>
    </Prose>
  );
}
