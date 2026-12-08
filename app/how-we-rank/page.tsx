import { currentCountry } from "@/lib/request-country";
import type { Metadata } from "next";
import { rules, site } from "@/lib/config";
import { Prose } from "@/components/Page";

export const metadata: Metadata = { title: "How we rank" };

export default async function HowWeRank() {
  const c = await currentCountry();
  return (
    <Prose eyebrow="Transparency" title="How we rank results">
      <h2>Search results</h2>
      <p>
        When you search, products are ordered by how well their name matches your words, then their brand and
        category. Among results that match about as well, products sold by two or more shops come first, because
        those are the ones you can compare. If your search is exactly a brand name, we show that brand&apos;s
        products, with a link to search everything instead.
      </p>
      <p>
        You can sort by price or by number of shops instead, and filter by department, brand, shop, free delivery or
        products sold by two or more shops. No filter is applied until you choose one.
      </p>
      <h2>Offers on a product page</h2>
      <p>
        Offers are ordered by price including standard delivery to {c.inName}, with in-stock offers first. Where a shop
        does not state its delivery cost, we show the item price followed by &ldquo;+ delivery&rdquo; and no total, and
        that offer comes after any offer with a known total at the same item price. We label the first offer
        &ldquo;Lowest total&rdquo; only when every shop compared states delivery; otherwise it is &ldquo;Lowest
        price&rdquo;.
      </p>
      <p>
        Where a shop&apos;s feed gives no delivery cost but the shop publishes simple delivery rates (a flat charge,
        free over a set amount), we may use those rates and say so on the offer.
      </p>
      <h2>What we include</h2>
      <p>
        We list shops that deliver to {c.inName} and supply a product feed. Prices and stock are refreshed daily. An
        offer that has not appeared in a shop&apos;s feed for {rules.offerMaxAgeHours} hours is hidden. Products without
        an image that loads are left out of lists. We do not list adult products, weapons (including toy and replica
        weapons), tobacco and vapes, CBD, gambling, prescription medicines, services, gift cards or subscriptions.
      </p>
      <h2>Payment</h2>
      <p>
        {site.name} may be paid a commission when you visit or buy from a shop through our links. Commission never
        affects the order of offers or results. Shops cannot pay to rank higher.
      </p>
    </Prose>
  );
}
