import { getDb, type Db } from "./db";
import { company, rules, site } from "./config";
import { DEFAULT_COUNTRY, type Country } from "./countries";
import { catalogueStats, searchProducts } from "./catalogue";
import { checkNamedEntities } from "./named-check";
import { qualityReport, runQuerySet } from "./quality";

export type Status = "pass" | "warn" | "fail";

export interface Check {
  id: string;
  requirement: string;
  status: Status;
  detail: string;
}

export interface ComplianceReport {
  runAt: string;
  country: string;
  passed: boolean;
  merchantCount: number;
  checks: Check[];
}

/**
 * Checks the site against Google's CSS programme requirements
 * (support.google.com/css-center/answer/7524491). Rows that are met by design
 * are listed too, so the report mirrors the requirement list in full.
 */
export async function runCompliance(
  opts: {
    linkCheck?: boolean;
    save?: boolean;
    db?: Db;
    country?: Country;
    /** Fetch the live pages and check that their copy names only networks and shops we list. */
    copyCheck?: boolean;
    pageFetcher?: (url: string) => Promise<string>;
  } = {},
): Promise<ComplianceReport> {
  const db = opts.db ?? (await getDb());
  const c = opts.country ?? DEFAULT_COUNTRY;
  const stats = await catalogueStats(c.code, db);
  const checks: Check[] = [];

  checks.push({
    id: "merchants",
    requirement: `Products from at least ${rules.merchantsRequired} distinct merchant domains delivering to ${c.inName}`,
    status:
      stats.merchants >= rules.merchantsTarget ? "pass" : stats.merchants >= rules.merchantsRequired ? "warn" : "fail",
    detail: `${stats.merchants} merchants with live ${c.adjective} offers (target ${rules.merchantsTarget} for headroom).`,
  });

  checks.push({
    id: "compare",
    requirement: "Users can compare price and selling conditions for the same product from different merchants",
    status: stats.comparable >= rules.comparableProductsTarget ? "pass" : stats.comparable > 0 ? "warn" : "fail",
    detail: `${stats.comparable} of ${stats.products} products show two or more merchants (target ${rules.comparableProductsTarget}).`,
  });

  const [fresh] = await db.query<{ total: number; fresh: number }>(
    `select count(*)::int as total,
            count(*) filter (where last_seen > now() - interval '26 hours')::int as fresh
     from offers where country = $1 and last_seen > now() - make_interval(hours => ${rules.offerMaxAgeHours})`,
    [c.code],
  );
  const freshShare = fresh.total ? fresh.fresh / fresh.total : 0;
  checks.push({
    id: "fresh",
    requirement: "Prices and stock are current",
    status: freshShare >= 0.9 ? "pass" : freshShare >= 0.6 ? "warn" : "fail",
    detail: `${Math.round(freshShare * 100)}% of live offers were refreshed in the last 26 hours.`,
  });

  // Search works: take a word from a real product title and confirm it finds results.
  const [sample] = await db.query<{ title: string }>(
    `select p.title from products p join offers o on o.product_id = p.id
     where o.country = $1 and o.last_seen > now() - interval '48 hours' order by p.id limit 1`,
    [c.code],
  );
  let searchStatus: Status = "fail";
  let searchDetail = "No live products to search yet.";
  if (sample) {
    const term = sample.title.split(/\s+/).find((w) => w.length > 3) ?? sample.title;
    const res = await searchProducts({ q: term, country: c.code }, db);
    searchStatus = res.total > 0 ? "pass" : "fail";
    searchDetail = `Searching "${term}" returned ${res.total} products, sortable by price, filterable by brand, merchant and free delivery.`;
  }
  checks.push({
    id: "search",
    requirement: "Own search box driven by an automated process; results sortable by price and filterable by another factor",
    status: searchStatus,
    detail: searchDetail,
  });

  if (opts.linkCheck) {
    const sampleOffers = await db.query<{ url: string }>(
      `select url from offers where country = $1 and last_seen > now() - interval '48 hours' order by random() limit 20`,
      [c.code],
    );
    let ok = 0;
    for (const o of sampleOffers) {
      if (await linkWorks(o.url)) ok++;
    }
    const share = sampleOffers.length ? ok / sampleOffers.length : 0;
    checks.push({
      id: "links",
      requirement: "Products lead to a page where they can be bought",
      status: sampleOffers.length === 0 ? "fail" : share >= 0.9 ? "pass" : share >= 0.7 ? "warn" : "fail",
      detail: `${ok} of ${sampleOffers.length} sampled merchant pages loaded.`,
    });
  }

  // Product pages need an image and a description; listings must not show broken images.
  const q = await qualityReport(db, c.code);
  const offers = q.overall.offers || 1;
  const imageShare = q.overall.imageOk / offers;
  const unchecked = q.overall.offers - q.overall.imageOk - q.overall.imageFailed;
  checks.push({
    id: "images",
    requirement: "Every product shown has a working image",
    status: q.overall.offers === 0 ? "fail" : unchecked / offers > 0.2 ? "warn" : "pass",
    detail: `${Math.round(imageShare * 100)}% of live offers have a checked, working image; ${q.overall.imageFailed} have none that loads (hidden from listings); ${unchecked} not checked yet.`,
  });
  const [desc] = await db.query<{ total: number; described: number }>(
    `select count(distinct p.id)::int as total, count(distinct p.id) filter (where p.description is not null)::int as described
     from products p join offers o on o.product_id = p.id
     where o.country = $1 and o.last_seen > now() - make_interval(hours => ${rules.offerMaxAgeHours})`,
    [c.code],
  );
  checks.push({
    id: "descriptions",
    requirement: "Product pages show a title, image and description",
    status: desc.total && desc.described / desc.total >= 0.8 ? "pass" : "warn",
    detail: `${desc.described} of ${desc.total} live products have a description from a shop's feed.`,
  });

  const querySet = await runQuerySet(db, c.code);
  const failing = querySet.filter((x) => !x.pass);
  const empty = querySet.filter((x) => x.results === 0).length;
  checks.push({
    id: "relevance",
    requirement: "Search results are relevant: the top 10 contain the search term in the title or category",
    status: failing.length === 0 ? "pass" : failing.length <= 3 ? "warn" : "fail",
    detail:
      failing.length === 0
        ? `All ${querySet.length} test searches pass (${empty} have no results yet).`
        : `${failing.length} of ${querySet.length} test searches fail: ${failing
            .slice(0, 5)
            .map((x) => `"${x.term}" (${x.relevant}/${x.checked}${x.firstMiss ? `, e.g. ${x.firstMiss.slice(0, 50)}` : ""})`)
            .join("; ")}.`,
  });

  if (opts.copyCheck) {
    const problems = await checkNamedEntities(db, c, site.url, opts.pageFetcher);
    checks.push({
      id: "named",
      requirement: "Page copy names only affiliate networks and shops that have live offers on the site",
      status: problems.length ? "fail" : "pass",
      detail: problems.length
        ? problems.map((p) => `${p.page} names ${p.kind} "${p.name}", which has no live offers`).join("; ")
        : "Checked About, For shops, How we rank, How we are paid, Shops and the home page.",
    });
  }

  const detailsOk = Boolean(company.legalName && company.number && company.address.length && company.contactEmail);
  checks.push({
    id: "business",
    requirement: "Business registered in a supported country, with matching address and contact details on the site",
    status: detailsOk ? "pass" : "fail",
    detail: `${company.legalName}, company ${company.number}, ${company.address.join(", ")}. Contact ${company.contactEmail}.`,
  });

  for (const [id, requirement, detail] of [
    ["filters", "No prominent filter restricts results to fewer than three merchants by default", "By design: the merchant filter is opt-in and nothing narrows results by merchant on arrival."],
    ["access", "Site accessible without sign-up", "By design: the site has no accounts."],
    ["marketplace", "Not primarily a marketplace", "By design: no checkout; every offer links to the merchant."],
    ["google-search", "Search not substantially based on Google search technology", "By design: Postgres full-text search."],
  ] as const) {
    checks.push({ id, requirement, status: "pass", detail });
  }

  const report: ComplianceReport = {
    runAt: new Date().toISOString(),
    country: c.code,
    passed: checks.every((c) => c.status !== "fail"),
    merchantCount: stats.merchants,
    checks,
  };

  if (opts.save) {
    await db.query("insert into compliance_runs (passed, merchant_count, checks) values ($1, $2, $3)", [
      report.passed,
      report.merchantCount,
      JSON.stringify(report.checks.map((x) => ({ ...x, country: c.code }))),
    ]);
  }
  return report;
}

async function linkWorks(url: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    let res = await fetch(url, { method: "HEAD", redirect: "follow", signal: ctrl.signal });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(url, { method: "GET", redirect: "follow", signal: ctrl.signal });
    }
    clearTimeout(t);
    return res.status < 400;
  } catch {
    return false;
  }
}

export function summarise(report: ComplianceReport): string {
  return report.checks
    .map((c) => `${c.status.toUpperCase().padEnd(4)}  ${c.requirement}\n      ${c.detail}`)
    .join("\n");
}
