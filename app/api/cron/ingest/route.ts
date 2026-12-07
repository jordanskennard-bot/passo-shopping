import { NextResponse } from "next/server";
import { authorised } from "@/lib/cron";
import { awinFeedUrls, downloadFeedList, ingestAwinFeed, type AwinFormat } from "@/lib/feeds/awin";
import { listJoinedProgrammes } from "@/lib/feeds/awin-api";
import { recordConfiguredFeed, recordFeedList, recordJoinedProgrammes } from "@/lib/feed-health";
import { ingestWebgainsFeed, webgainsFeeds } from "@/lib/feeds/webgains";
import { directFeeds, ingestDirectFeed } from "@/lib/feeds/direct";
import { activeStoreFeeds } from "@/lib/direct-stores";
import { recordFailedRun, type IngestResult } from "@/lib/ingest";
import { sendAlert } from "@/lib/alert";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Stop starting new feeds after this long, leaving room to finish the current one. */
const BUDGET_MS = 200_000;

interface Job {
  source: string;
  label: string;
  network: string;
  programmeId: string;
  country: string;
  run: (deadline: number) => Promise<IngestResult>;
}

export async function GET(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const started = Date.now();
  const jobs: Job[] = [];
  const results: Record<string, unknown>[] = [];

  const db = await getDb();
  try {
    const list = await downloadFeedList();
    await recordFeedList(db, list);
    for (const f of list.filter((r) => r.skip === null)) {
      const format: AwinFormat = f.format;
      const source = `awin:${f.feedId}`;
      const label = f.region === "GB" ? f.advertiserName : `${f.advertiserName} (${f.region})`;
      const meta = { label, programmeId: f.advertiserId };
      jobs.push({
        source,
        label,
        network: "awin",
        programmeId: f.advertiserId,
        country: f.region,
        run: (d) => ingestAwinFeed(f.url, format, source, d, f.region, meta),
      });
    }
  } catch (err) {
    await sendAlert("Awin feed list failed", (err as Error).message);
    results.push({ feed: "feed list", error: (err as Error).message });
  }
  try {
    const joined = await listJoinedProgrammes();
    if (joined) await recordJoinedProgrammes(db, joined);
  } catch (err) {
    results.push({ feed: "Awin programmes API", error: (err as Error).message });
  }
  for (const [i, url] of awinFeedUrls().entries()) {
    const source = `awin-manual:${i + 1}`;
    const label = `Manual feed ${i + 1}`;
    jobs.push({
      source,
      label,
      network: "awin",
      programmeId: source,
      country: "GB",
      run: (d) => ingestAwinFeed(url, "awin", source, d, "GB", { label }),
    });
  }
  try {
    for (const f of webgainsFeeds()) {
      const source = `webgains:${f.country}:${f.domain}`;
      await recordConfiguredFeed(db, "webgains", f);
      jobs.push({
        source,
        label: `${f.name} (Webgains)`,
        network: "webgains",
        programmeId: f.domain ?? f.name,
        country: f.country ?? "GB",
        run: (d) => ingestWebgainsFeed(f, source, d),
      });
    }
    const stores = await activeStoreFeeds(db).catch(() => []);
    for (const f of [...directFeeds(), ...stores]) {
      const source = `direct:${f.country}:${f.domain ?? f.name}`;
      await recordConfiguredFeed(db, "direct", f);
      jobs.push({
        source,
        label: `${f.name} (direct)`,
        network: "direct",
        programmeId: f.domain ?? f.name,
        country: f.country ?? "GB",
        run: (d) => ingestDirectFeed(f, source, d),
      });
    }
  } catch (err) {
    await sendAlert("Feed config unreadable", (err as Error).message);
    results.push({ feed: "feed config", error: (err as Error).message });
  }

  // Oldest first, so feeds that missed out last time go first tonight.
  const last = new Map(
    (
      await db.query<{ source: string; at: string }>(
        "select source, max(started_at)::text as at from feed_runs group by source",
      )
    ).map((r) => [r.source, r.at]),
  );
  jobs.sort((a, b) => (last.get(a.source) ?? "").localeCompare(last.get(b.source) ?? ""));

  let skipped = 0;
  for (const job of jobs) {
    if (Date.now() - started > BUDGET_MS) {
      skipped++;
      continue;
    }
    try {
      const r = await job.run(started + 280_000);
      results.push({ feed: job.label, rowsIn: r.rowsIn, rowsOk: r.rowsOk, errors: r.errors, excluded: r.excluded });
    } catch (err) {
      const message = (err as Error).message;
      results.push({ feed: job.label, error: message });
      await recordFailedRun(db, job.network, job.source, message, {
        label: job.label,
        programmeId: job.programmeId,
        country: job.country,
      }).catch(() => undefined);
      await sendAlert(`Feed failed: ${job.label}`, message);
    }
  }
  if (skipped) await sendAlert("Feeds left for tomorrow", `${skipped} feeds did not fit in tonight's run.`);
  return NextResponse.json({ feeds: jobs.length, skipped, results });
}
