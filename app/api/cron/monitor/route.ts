import { NextResponse } from "next/server";
import { authorised } from "@/lib/cron";
import { runCompliance, summarise } from "@/lib/compliance";
import { sendAlert } from "@/lib/alert";
import { enabledCountries } from "@/lib/countries";
import { getDb } from "@/lib/db";
import { feedHealth, feedHealthText } from "@/lib/feed-health";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Google counts the CSS requirements per country, so each enabled country gets
 * its own run and alert. The feed status of every approved programme goes in
 * the email, and an approval three or more days old with nothing live raises
 * its own alert.
 */
export async function GET(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const db = await getDb();
  const countries = enabledCountries();
  const health = await feedHealth(
    db,
    countries.map((c) => c.code),
  ).catch(() => []);
  const healthText = feedHealthText(health);
  const reports = [];
  for (const country of countries) {
    const report = await runCompliance({ linkCheck: true, copyCheck: true, save: true, country });
    reports.push(report);
    const problems = report.checks.filter((c) => c.status !== "pass");
    if (problems.length) {
      await sendAlert(
        report.passed
          ? `Compliance warning (${country.code})`
          : `Compliance FAILING (${country.code}): Google CSS requirements at risk`,
        `${summarise(report)}\n\nFeed status\n${healthText}`,
      );
    }
  }
  const overdue = health.filter((h) => h.overdue);
  if (overdue.length) {
    await sendAlert(
      `${overdue.length} approved shop${overdue.length === 1 ? "" : "s"} with no live offers after 3 days`,
      `${overdue.map((h) => `${h.name} (${h.network}, ${h.region}): ${h.status}. ${h.detail}`).join("\n")}\n\nAll feeds\n${healthText}`,
    );
  }
  return NextResponse.json({ reports: reports.length === 1 ? reports[0] : reports, feeds: health });
}
