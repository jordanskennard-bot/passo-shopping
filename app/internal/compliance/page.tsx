import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { runCompliance } from "@/lib/compliance";
import { catalogueStats } from "@/lib/catalogue";
import { enabledCountries } from "@/lib/countries";
import { feedHealth } from "@/lib/feed-health";
import { qualityReport, runQuerySet } from "@/lib/quality";
import { percent } from "@/lib/format";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
export const metadata: Metadata = { title: "Compliance self-check", robots: { index: false, follow: false } };

type Props = { searchParams: Promise<{ country?: string }> };

export default async function CompliancePage({ searchParams }: Props) {
  const countries = enabledCountries();
  const wanted = ((await searchParams).country ?? "GB").toUpperCase();
  const country = countries.find((c) => c.code === wanted) ?? countries[0];
  const db = await getDb();
  const [report, stats, quality, health, queries] = await Promise.all([
    runCompliance({ country }),
    catalogueStats(country.code),
    qualityReport(db, country.code),
    feedHealth(
      db,
      countries.map((c) => c.code),
    ),
    runQuerySet(db, country.code),
  ]);
  const runs = await db.query<{
    label: string | null;
    network: string;
    started_at: string;
    rows_in: number;
    rows_ok: number;
    errors: number;
    excluded: number;
    failed: boolean;
  }>(
    `select label, network, started_at::text, rows_in, rows_ok, errors, excluded, failed
     from feed_runs order by id desc limit 15`,
  );
  const o = quality.overall;
  const delivery = o.deliveryFeed + o.deliveryRule;
  const unchecked = o.offers - o.imageOk - o.imageFailed;
  const healthRows = health.filter((h) => h.region === country.code || h.status === "wrong region" || h.status === "feed missing");

  return (
    <>
      <div className="eyebrow">Internal</div>
      <h1>Google CSS self-check: {country.code === "GB" ? "United Kingdom" : country.inName}</h1>
      {countries.length > 1 && (
        <p className="small">
          {countries.map((c) => (
            <a key={c.code} href={`/internal/compliance?country=${c.code}`} style={{ marginRight: 12 }}>
              {c.code}
            </a>
          ))}
          <a href="/internal/merchants">Delivery rules</a> · <a href="/internal/stores">Shop requests</a>
        </p>
      )}
      <p className="lede">
        Overall: <span className={`status ${report.passed ? "pass" : "fail"}`}>{report.passed ? "passing" : "failing"}</span>{" "}
        · {stats.merchants} merchants · {stats.products} products · {stats.comparable} with 2+ shops · {stats.offers} live
        offers. Link and page-copy checks run in the daily monitor only.
      </p>

      <h2>Quality</h2>
      <dl className="specs kpis">
        <div>
          <dt>Match rate</dt>
          <dd>
            {percent(o.matched, o.offers)} of offers ({o.matched.toLocaleString("en-GB")} of {o.offers.toLocaleString("en-GB")})
            sit on a product another shop also sells
          </dd>
        </div>
        <div>
          <dt>Products with 2+ shops</dt>
          <dd>
            {o.comparable.toLocaleString("en-GB")} of {o.products.toLocaleString("en-GB")}
          </dd>
        </div>
        <div>
          <dt>Delivery coverage</dt>
          <dd>
            {percent(delivery, o.offers)} ({percent(o.deliveryFeed, o.offers)} from feeds, {percent(o.deliveryRule, o.offers)} from
            delivery rules)
          </dd>
        </div>
        <div>
          <dt>Image coverage</dt>
          <dd>
            {percent(o.imageOk, o.offers)} working, {percent(o.imageFailed, o.offers)} broken (hidden),{" "}
            {percent(unchecked, o.offers)} not checked yet
          </dd>
        </div>
        <div>
          <dt>Barcodes</dt>
          <dd>{percent(o.withGtin, o.offers)} of offers have a valid GTIN</dd>
        </div>
        <div>
          <dt>Mapped to a department</dt>
          <dd>{percent(o.categorised, o.offers)} of offers</dd>
        </div>
        <div>
          <dt>Excluded (brand safety)</dt>
          <dd>{o.excluded.toLocaleString("en-GB")} offers in the latest runs</dd>
        </div>
      </dl>

      <table className="offers compact">
        <thead>
          <tr>
            <th scope="col">Shop</th>
            <th scope="col">Offers</th>
            <th scope="col">Matched</th>
            <th scope="col">2+ shop products</th>
            <th scope="col">GTIN</th>
            <th scope="col">Delivery</th>
            <th scope="col">Images</th>
            <th scope="col">Mapped</th>
            <th scope="col">Excluded</th>
          </tr>
        </thead>
        <tbody>
          {quality.merchants.map((m) => (
            <tr key={m.id}>
              <td>{m.name}</td>
              <td className="num">{m.offers.toLocaleString("en-GB")}</td>
              <td className="num">{percent(m.matched, m.offers)}</td>
              <td className="num">{m.comparedProducts.toLocaleString("en-GB")}</td>
              <td className="num">{percent(m.withGtin, m.offers)}</td>
              <td className="num">
                {percent(m.deliveryFeed + m.deliveryRule, m.offers)}
                {m.deliveryRule > 0 && <span className="muted small"> (rule)</span>}
              </td>
              <td className="num">
                {percent(m.imageOk, m.offers)}
                {m.imageFailed > 0 && <span className="muted small"> ({m.imageFailed} broken)</span>}
              </td>
              <td className="num">{percent(m.categorised, m.offers)}</td>
              <td className="num">{m.excluded}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ marginTop: 32 }}>Feed status</h2>
      <p className="small muted">
        Every programme we are approved on. &ldquo;Late&rdquo; means approved three or more days ago with nothing live.
        Approvals without any feed show only when AWIN_API_TOKEN is set.
      </p>
      <table className="offers compact">
        <thead>
          <tr>
            <th scope="col">Shop</th>
            <th scope="col">Network</th>
            <th scope="col">Region</th>
            <th scope="col">Status</th>
            <th scope="col">Detail</th>
            <th scope="col">Last run</th>
          </tr>
        </thead>
        <tbody>
          {healthRows.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                No programmes recorded yet. They appear after the next nightly feed run.
              </td>
            </tr>
          )}
          {healthRows.map((h) => (
            <tr key={`${h.network}-${h.programmeId}-${h.region}`}>
              <td>{h.name}</td>
              <td>{h.network}</td>
              <td>{h.region}</td>
              <td>
                <span className={`status ${h.status === "live" ? "pass" : h.overdue ? "fail" : "warn"}`}>
                  {h.overdue ? `late: ${h.status}` : h.status}
                </span>
              </td>
              <td className="muted small">{h.detail}</td>
              <td className="muted small">{h.lastRun?.slice(0, 16) ?? "never"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ marginTop: 32 }}>Requirements</h2>
      <table className="offers">
        <thead>
          <tr>
            <th scope="col">Requirement</th>
            <th scope="col">Status</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          {report.checks.map((c) => (
            <tr key={c.id}>
              <td>{c.requirement}</td>
              <td>
                <span className={`status ${c.status}`}>{c.status}</span>
              </td>
              <td className="muted small">{c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ marginTop: 32 }}>Search test ({queries.filter((q) => q.pass).length} of {queries.length} pass)</h2>
      <table className="offers compact">
        <thead>
          <tr>
            <th scope="col">Search</th>
            <th scope="col">Results</th>
            <th scope="col">Relevant in top 10</th>
            <th scope="col">First miss</th>
          </tr>
        </thead>
        <tbody>
          {queries.map((q) => (
            <tr key={q.term}>
              <td>
                <a href={`/search?q=${encodeURIComponent(q.term)}`}>{q.term}</a>
              </td>
              <td className="num">{q.results}</td>
              <td>
                <span className={`status ${q.results === 0 ? "warn" : q.pass ? "pass" : "fail"}`}>
                  {q.results === 0 ? "no results" : `${q.relevant}/${q.checked}`}
                </span>
              </td>
              <td className="muted small">{q.firstMiss ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ marginTop: 32 }}>Recent feed runs</h2>
      <table className="offers compact">
        <thead>
          <tr>
            <th scope="col">Feed</th>
            <th scope="col">Started</th>
            <th scope="col">Rows</th>
            <th scope="col">Loaded</th>
            <th scope="col">Excluded</th>
            <th scope="col">Errors</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r, i) => (
            <tr key={i}>
              <td>
                {r.label ?? r.network}
                {r.failed && <span className="status fail"> failed</span>}
              </td>
              <td className="muted small">{r.started_at.slice(0, 16)}</td>
              <td className="num">{r.rows_in}</td>
              <td className="num">{r.rows_ok}</td>
              <td className="num">{r.excluded}</td>
              <td className="num">{r.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
