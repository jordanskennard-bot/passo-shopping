import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listSubcategories } from "@/lib/catalogue";
import { departmentBySlug, subSlug } from "@/lib/taxonomy";
import { Results, readParams } from "@/components/Results";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string; sub?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Resolves /department/health-beauty/personal-care/haircare to the Google category path below the department. */
async function resolve(slug: string, sub: string[] | undefined, country: string) {
  const dept = departmentBySlug(slug);
  if (!dept) return null;
  let rel: string | null = null;
  const trail: { name: string; href: string }[] = [];
  for (const part of (sub ?? []).slice(0, 2)) {
    const children = await listSubcategories(dept.slug, rel, country);
    const hit = children.find((ch) => subSlug(ch.name) === part);
    if (!hit) return null;
    rel = hit.path;
    trail.push({ name: hit.name, href: `/department/${dept.slug}/${[...trail.map((t) => subSlug(t.name)), part].join("/")}` });
  }
  return { dept, rel, trail };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, sub } = await params;
  const r = await resolve(slug, sub, (await currentCountry()).code);
  if (!r) return { title: "Department" };
  const name = r.trail.length ? r.trail[r.trail.length - 1].name : r.dept.name;
  return { title: `${name}: compare prices`, description: `Compare prices for ${name.toLowerCase()} across shops, lowest first.` };
}

export default async function DepartmentPage({ params, searchParams }: Props) {
  const { slug, sub } = await params;
  const c = await currentCountry();
  const r = await resolve(slug, sub, c.code);
  if (!r) notFound();
  const children = r.trail.length < 2 ? await listSubcategories(r.dept.slug, r.rel, c.code) : [];
  const here = r.trail.length ? r.trail[r.trail.length - 1].name : r.dept.name;
  const base = localPath(c, `/department/${r.dept.slug}${(sub ?? []).length ? `/${(sub ?? []).slice(0, 2).join("/")}` : ""}`);
  const query = { ...readParams(await searchParams), department: r.dept.slug, sub: r.rel };

  return (
    <>
      <nav className="crumbs small" aria-label="Breadcrumb">
        <Link href={localPath(c, "/departments")}>Departments</Link>
        {" / "}
        {r.trail.length ? <Link href={localPath(c, `/department/${r.dept.slug}`)}>{r.dept.name}</Link> : <span>{r.dept.name}</span>}
        {r.trail.map((t, i) => (
          <span key={t.href}>
            {" / "}
            {i < r.trail.length - 1 ? <Link href={localPath(c, t.href)}>{t.name}</Link> : <span>{t.name}</span>}
          </span>
        ))}
      </nav>
      <h1>{here}</h1>
      {children.length > 0 && (
        <ul className="chips" aria-label={`Categories in ${here}`}>
          {children.slice(0, 24).map((ch) => (
            <li key={ch.path}>
              <Link href={`${base}/${subSlug(ch.name)}`}>
                {ch.name} <span className="muted">{ch.products.toLocaleString("en-GB")}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Results base={base} params={query} country={c} fixed={["department", "sub"]} />
    </>
  );
}
