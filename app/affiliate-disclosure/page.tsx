import type { Metadata } from "next";
import { company, site } from "@/lib/config";
import { getDb } from "@/lib/db";
import { currentCountry } from "@/lib/request-country";
import { liveNetworksAndShops, sourcesInWords } from "@/lib/named-check";
import { Prose } from "@/components/Page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "How we are paid" };

export default async function Disclosure() {
  const c = await currentCountry();
  const live = await liveNetworksAndShops(await getDb(), c.code).catch(() => ({ networks: new Set<string>(), shops: [] }));
  const affiliate = [...live.networks].some((n) => n !== "direct");
  return (
    <Prose eyebrow="Transparency" title="How we are paid">
      <p>
        Many links on {site.name} are affiliate links. If you follow one and buy something, the shop may pay{" "}
        {company.legalName} a commission{affiliate ? ` through ${sourcesInWords(new Set([...live.networks].filter((n) => n !== "direct")))}` : ""}. You pay
        the same price either way.
      </p>
      <p>
        Shops that list with us directly are linked without tracking and pay nothing. Commission does not change which
        offers we show or their order, which is always by price including delivery where the shop states it. Links
        that may earn us money are marked as sponsored in the page code.
      </p>
    </Prose>
  );
}
