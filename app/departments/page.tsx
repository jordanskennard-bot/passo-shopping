import { currentCountry } from "@/lib/request-country";
import { localPath } from "@/lib/countries";
import type { Metadata } from "next";
import Link from "next/link";
import { listDepartments, listSubcategories } from "@/lib/catalogue";
import { subSlug } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Departments" };

/** Every department with the categories below it: the site's full menu on one page. */
export default async function DepartmentsPage() {
  const c = await currentCountry();
  const departments = await listDepartments(c.code);
  const subs = await Promise.all(departments.map((d) => listSubcategories(d.slug, null, c.code)));
  return (
    <>
      <h1>Departments</h1>
      {departments.length === 0 && <p className="muted">The catalogue is being loaded. Please check back soon.</p>}
      <div className="dept-index">
        {departments.map((d, i) => (
          <section key={d.slug}>
            <h2>
              <Link href={localPath(c, `/department/${d.slug}`)}>{d.name}</Link>
            </h2>
            <ul>
              {subs[i].slice(0, 10).map((s) => (
                <li key={s.path}>
                  <Link href={localPath(c, `/department/${d.slug}/${subSlug(s.name)}`)}>{s.name}</Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
