import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import { notFound, permanentRedirect } from "next/navigation";
import { legacyCategoryTarget } from "@/lib/catalogue";
import { subSlug } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

/**
 * Old links to raw feed categories ("/category/foam-magnet-kits"). Shoppers now
 * browse Google categories under departments, so these redirect to where most
 * of the category's products sit.
 */
export default async function LegacyCategory({ params }: Props) {
  const { slug } = await params;
  const c = await currentCountry();
  const target = await legacyCategoryTarget(slug, c.code);
  if (!target) notFound();
  permanentRedirect(localPath(c, `/department/${target.department}${target.sub ? `/${subSlug(target.sub)}` : ""}`));
}
