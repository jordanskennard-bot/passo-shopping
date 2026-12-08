import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { company, cssStatus, rules, site } from "@/lib/config";
import { getDb } from "@/lib/db";
import { liveNetworksAndShops, sourcesInWords } from "@/lib/named-check";
import { Prose } from "@/components/Page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "About us" };

export default async function About() {
  const c = await currentCountry();
  const live = await liveNetworksAndShops(await getDb(), c.code).catch(() => ({ networks: new Set<string>(), shops: [] }));
  const org = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: company.legalName,
    alternateName: site.name,
    url: site.url,
    email: company.contactEmail,
    ...(company.contactPhone ? { telephone: company.contactPhone } : {}),
    ...(company.linkedIn ? { sameAs: [company.linkedIn, company.parentSite] } : { sameAs: [company.parentSite] }),
    identifier: { "@type": "PropertyValue", propertyID: "Companies House", value: company.number },
    address: {
      "@type": "PostalAddress",
      streetAddress: company.address[0],
      addressLocality: company.address[1],
      postalCode: company.address[2],
      addressCountry: "GB",
    },
  };
  return (
    <Prose eyebrow="About" title={`About ${site.name}`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(org).replace(/</g, "\\u003c") }} />
      <p>
        {site.name} compares prices for the same product across {c.adjective} shops, so you can see who sells it for the
        least once delivery is added. We do not sell anything: every offer links to the shop that sells it.
      </p>
      <p>
        {cssStatus === "member"
          ? `${site.name} is a comparison shopping service in Google's Comparison Shopping Services (CSS) programme.`
          : `${site.name} is a comparison shopping service built to the requirements of Google's Comparison Shopping Services (CSS) programme.`}{" "}
        It is run by {company.legalName}, which also runs <a href={company.parentSite}>The Passo Agency</a>, a paid
        media service for online shops.
      </p>

      <h2>How it works</h2>
      <p>
        Shops send us their product feeds through {sourcesInWords(live.networks)}. We load every feed each night, so
        prices, delivery costs and stock are no more than a day old. An offer missing from a shop&apos;s feed for{" "}
        {rules.offerMaxAgeHours} hours is hidden.
      </p>
      <p>
        We match the same product across shops by its barcode (GTIN), or by brand and manufacturer part number when
        there is no barcode. We never merge products on a similar name, so a comparison is always like for like.
      </p>
      <p>
        Offers are ordered by price including delivery to {c.inName}, with in-stock offers first. Where a shop does not
        state its delivery cost we show the item price and say so, rather than a total that leaves delivery out. You
        can see every shop we compare on the <Link href={localPath(c, "/merchants")}>Shops</Link> page.
      </p>

      <h2>What we do not do</h2>
      <p>
        We do not run voucher codes, cashback or loyalty schemes, and we do not bid on shops&apos; brand names in
        search ads. There are no accounts, no sign-up and no tracking cookies. We leave out adult products, weapons
        (including toy and replica weapons), tobacco and vapes, CBD, gambling, prescription medicines, gift cards and
        subscriptions.
      </p>

      <h2>How we are paid</h2>
      <p>
        A shop may pay us a commission when you buy after following one of our links. You pay the same price, and
        commission never changes the order of offers. Shops cannot pay to rank higher. More on{" "}
        <Link href={localPath(c, "/affiliate-disclosure")}>how we are paid</Link> and{" "}
        <Link href={localPath(c, "/how-we-rank")}>how we rank</Link>.
      </p>

      <h2>Company details</h2>
      <p>
        {company.legalName}
        <br />
        Registered in {company.registeredIn}, company number {company.number}
        <br />
        Registered office: {company.address.join(", ")}
        <br />
        Email: <a href={`mailto:${company.contactEmail}`}>{company.contactEmail}</a>
        {company.contactPhone && (
          <>
            <br />
            Phone: {company.contactPhone}
          </>
        )}
        {company.linkedIn && (
          <>
            <br />
            <a href={company.linkedIn}>{company.legalName} on LinkedIn</a>
          </>
        )}
      </p>
      <p>
        Shops and affiliate managers: see <Link href={localPath(c, "/for-shops")}>for shops and affiliate managers</Link>.
        Questions and corrections: <Link href={localPath(c, "/contact")}>contact us</Link>.
      </p>
    </Prose>
  );
}
