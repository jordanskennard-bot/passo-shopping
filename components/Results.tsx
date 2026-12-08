import { localPath, type Country } from "@/lib/countries";
import Link from "next/link";
import { searchProducts, type SearchParams, type Sort } from "@/lib/catalogue";
import { plural } from "@/lib/format";
import { ProductGrid } from "./ProductGrid";

type Raw = Record<string, string | string[] | undefined>;

export function readParams(raw: Raw): SearchParams {
  const one = (k: string) => (Array.isArray(raw[k]) ? raw[k]![0] : (raw[k] as string | undefined)) || null;
  const merchant = Number(one("merchant"));
  const brand = one("brand");
  return {
    q: one("q")?.slice(0, 120) ?? null,
    brand: brand === "all" ? null : brand,
    brandFromQuery: brand !== "all",
    merchant: Number.isInteger(merchant) && merchant > 0 ? merchant : null,
    department: one("dept"),
    freeDelivery: one("free") === "1",
    minMerchants: one("multi") === "1" ? 2 : 1,
    sort: (one("sort") as Sort) ?? undefined,
    page: Number(one("page")) || 1,
  };
}

function href(base: string, params: SearchParams, change: Partial<SearchParams>, fixed: string[] = []) {
  const p = { ...params, ...change };
  const qs = new URLSearchParams();
  if (p.q) qs.set("q", p.q);
  if (p.brand) qs.set("brand", p.brand);
  else if (p.brandFromQuery === false) qs.set("brand", "all");
  if (p.merchant) qs.set("merchant", String(p.merchant));
  if (p.department && !fixed.includes("department")) qs.set("dept", p.department);
  if (p.freeDelivery) qs.set("free", "1");
  if ((p.minMerchants ?? 1) >= 2) qs.set("multi", "1");
  if (p.sort) qs.set("sort", p.sort);
  if (p.page && p.page > 1) qs.set("page", String(p.page));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

function Toggle({ on, href: to, label }: { on: boolean; href: string; label: string }) {
  return (
    <li>
      <Link className={on ? "on" : ""} href={to} aria-current={on ? "true" : undefined}>
        <span className="box" aria-hidden="true">{on ? "✓" : ""}</span>
        {label}
      </Link>
    </li>
  );
}

/**
 * Search and browse results. Filters sit in a side column on wide screens and
 * in a drawer opened by a button on phones (a checkbox toggle, no script).
 * `fixed` names filters the page sets itself (a department page sets the department).
 */
export async function Results({
  base,
  params,
  country,
  fixed = [],
}: {
  base: string;
  params: SearchParams;
  country: Country;
  fixed?: ("department" | "sub")[];
}) {
  const res = await searchProducts({ ...params, country: country.code });
  const sort = params.sort ?? (params.q ? "relevance" : "compared");
  const sorts: [Sort, string][] = [
    ...(params.q ? ([["relevance", "Best match"]] as [Sort, string][]) : []),
    ["compared", "Most shops"],
    ["price_asc", "Price, low to high"],
    ["price_desc", "Price, high to low"],
  ];
  const multi = (params.minMerchants ?? 1) >= 2;
  const link = (change: Partial<SearchParams>) => href(base, params, { ...change, page: 1 }, fixed);
  const active = [params.freeDelivery, multi, params.brand, params.merchant, !fixed.includes("department") && params.department].filter(Boolean).length;

  return (
    <div className="layout">
      <input type="checkbox" id="filters-toggle" className="filters-toggle" />
      <label htmlFor="filters-toggle" className="filters-button">
        Filters{active ? ` (${active})` : ""}
      </label>
      <aside className="filters" aria-label="Filters">
        <h3>Compare</h3>
        <ul>
          <Toggle on={multi} href={link({ minMerchants: multi ? 1 : 2 })} label="Sold by 2 or more shops" />
          <Toggle on={!!params.freeDelivery} href={link({ freeDelivery: !params.freeDelivery })} label="Free delivery only" />
        </ul>
        {!fixed.includes("department") && res.departments.length > 0 && (
          <>
            <h3>Department</h3>
            <ul>
              {params.department && (
                <li>
                  <Link href={link({ department: null })}>All departments</Link>
                </li>
              )}
              {res.departments.map((d) => (
                <li key={d.key}>
                  <Link className={params.department === d.key ? "on" : ""} href={link({ department: d.key })}>
                    {d.label} <span className="muted">({d.count})</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {res.brands.length > 0 && (
          <>
            <h3>Brand</h3>
            <ul>
              {params.brand && (
                <li>
                  <Link href={link({ brand: null })}>All brands</Link>
                </li>
              )}
              {res.brands.map((b) => (
                <li key={b.key}>
                  <Link className={params.brand === b.key ? "on" : ""} href={link({ brand: b.key })}>
                    {b.label} <span className="muted">({b.count})</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {res.merchants.length > 0 && (
          <>
            <h3>Shop</h3>
            <ul>
              {params.merchant && (
                <li>
                  <Link href={link({ merchant: null })}>All shops</Link>
                </li>
              )}
              {res.merchants.slice(0, 12).map((m) => (
                <li key={m.key}>
                  <Link className={String(params.merchant) === m.key ? "on" : ""} href={link({ merchant: Number(m.key) })}>
                    {m.label} <span className="muted">({m.count})</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <label htmlFor="filters-toggle" className="filters-done">
          Show {plural(res.total, "product")}
        </label>
      </aside>
      <section aria-label="Results">
        {res.brandFromQuery && !params.brand && (
          <p className="small muted">
            Showing {res.items[0]?.brand ?? "this brand"}&apos;s products.{" "}
            <Link href={href(base, params, { brand: null, brandFromQuery: false, page: 1 }, fixed)}>
              Search all products instead
            </Link>
            .
          </p>
        )}
        <div className="toolbar">
          <div>{plural(res.total, "product")}</div>
          <div className="sorts">
            <span className="muted">Sort:</span>
            {sorts.map(([key, label]) => (
              <Link key={key} className={sort === key ? "on" : ""} href={link({ sort: key })}>
                {label}
              </Link>
            ))}
          </div>
        </div>
        {res.total === 0 ? (
          <p className="muted">
            No products match. Try a shorter search or remove a filter.{" "}
            <Link href={localPath(country, "/departments")}>Browse departments</Link>.
          </p>
        ) : (
          <ProductGrid items={res.items} country={country} priority={4} />
        )}
        {res.pages > 1 && (
          <nav className="pager" aria-label="Pages">
            {res.page > 1 && <Link href={href(base, params, { page: res.page - 1 }, fixed)}>Previous</Link>}
            <span className="muted">
              Page {res.page} of {res.pages}
            </span>
            {res.page < res.pages && <Link href={href(base, params, { page: res.page + 1 }, fixed)}>Next</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}
