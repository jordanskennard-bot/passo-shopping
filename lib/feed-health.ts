import type { Db } from "./db";
import type { FeedListRow } from "./feeds/awin";
import type { JoinedProgramme } from "./feeds/awin-api";
import { rules } from "./config";

/**
 * Feed health: one row per programme we are approved on, saying whether its
 * offers are live and, if not, why. Approvals that produce nothing used to
 * fail silently (CharGrilled, Flower Station); this makes every one visible
 * on the self-check page and in the daily monitor email.
 */

export type FeedStatus =
  | "live"
  | "feed missing"
  | "wrong region"
  | "wrong language"
  | "not loaded yet"
  | "download or parse error"
  | "feed empty"
  | "all offers excluded"
  | "all rows rejected"
  | "stopped by time limit"
  | "no live offers";

export interface FeedHealthRow {
  network: string;
  programmeId: string;
  name: string;
  region: string;
  status: FeedStatus;
  detail: string;
  liveOffers: number;
  lastRun: string | null;
  approvedSince: string | null;
  /** Approved at least three days ago and still nothing live. */
  overdue: boolean;
}

/** Saves the Awin feed list: every programme in it, whether we can load it and why not. */
export async function recordFeedList(db: Db, rows: FeedListRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db.query("update network_programmes set in_feed_list = false where network = 'awin'");
  const grouped = new Map<string, FeedListRow[]>();
  for (const r of rows) {
    if (!r.advertiserId) continue;
    const key = `${r.advertiserId}|${r.region}`;
    grouped.set(key, [...(grouped.get(key) ?? []), r]);
  }
  for (const list of grouped.values()) {
    const r = list.find((x) => x.skip === null) ?? list[0];
    const approved = list.some((x) => x.membership.toLowerCase() === "active");
    await db.query(
      `insert into network_programmes (network, programme_id, name, region, language, membership, in_feed_list,
         feed_ids, approved, approved_seen, skip_reason, last_seen)
       values ('awin', $1, $2, $3, $4, $5, true, $6, $7, case when $7 then now() end, $8, now())
       on conflict (network, programme_id, region) do update set
         name = excluded.name, language = excluded.language, membership = excluded.membership, in_feed_list = true,
         feed_ids = excluded.feed_ids, approved = excluded.approved or network_programmes.approved,
         approved_seen = case when excluded.approved then coalesce(network_programmes.approved_seen, now())
                              else network_programmes.approved_seen end,
         skip_reason = excluded.skip_reason, last_seen = now()`,
      [
        r.advertiserId,
        r.advertiserName,
        r.region,
        r.language,
        r.membership,
        list.map((x) => x.feedId).filter(Boolean),
        approved,
        r.skip,
      ],
    );
  }
}

/** Saves approvals from the Awin API, so an approval with no feed at all still shows. */
export async function recordJoinedProgrammes(db: Db, list: JoinedProgramme[]): Promise<void> {
  for (const p of list) {
    await db.query(
      `insert into network_programmes (network, programme_id, name, region, approved, approved_seen, display_url, last_seen)
       values ('awin', $1, $2, $3, true, now(), $4, now())
       on conflict (network, programme_id, region) do update set
         name = excluded.name, approved = true, display_url = excluded.display_url,
         approved_seen = coalesce(network_programmes.approved_seen, now()), last_seen = now()`,
      [p.id, p.name, p.region || "", p.displayUrl],
    );
  }
}

/** Webgains and direct feeds from config or approved shop requests count as approved programmes keyed by domain. */
export async function recordConfiguredFeed(
  db: Db,
  network: "webgains" | "direct",
  feed: { name: string; domain?: string | null; country?: string },
): Promise<void> {
  const id = feed.domain ?? feed.name;
  await db.query(
    `insert into network_programmes (network, programme_id, name, region, approved, approved_seen, in_feed_list, last_seen)
     values ($1, $2, $3, $4, true, now(), true, now())
     on conflict (network, programme_id, region) do update set
       name = excluded.name, approved = true, in_feed_list = true,
       approved_seen = coalesce(network_programmes.approved_seen, now()), last_seen = now()`,
    [network, id, feed.name, feed.country ?? "GB"],
  );
}

export async function feedHealth(db: Db, enabled: string[] = ["GB"]): Promise<FeedHealthRow[]> {
  const rows = await db.query<{
    network: string;
    programme_id: string;
    name: string;
    region: string;
    in_feed_list: boolean;
    skip_reason: string | null;
    approved_seen: string | null;
    live: number;
    run_at: string | null;
    run_failed: boolean | null;
    rows_in: number | null;
    rows_ok: number | null;
    excluded: number | null;
    error_sample: string | null;
    excluded_sample: string | null;
    overdue: boolean;
  }>(
    `select np.network, np.programme_id, np.name, np.region, np.in_feed_list, np.skip_reason,
            np.approved_seen::text as approved_seen,
            (select count(*)::int from offers o join merchants m on m.id = o.merchant_id
              where m.status = 'active' and o.country = np.region
                and o.last_seen > now() - make_interval(hours => ${rules.offerMaxAgeHours})
                and m.network = np.network
                and (case when np.network = 'awin' then m.network_merchant_id = np.programme_id
                          else m.domain = np.programme_id end)) as live,
            r.started_at::text as run_at, r.failed as run_failed, r.rows_in, r.rows_ok, r.excluded,
            r.error_sample, r.excluded_sample,
            (np.approved_seen < now() - interval '3 days') as overdue
     from network_programmes np
     left join lateral (
       select * from feed_runs fr
       where fr.network = np.network and fr.programme_id = np.programme_id
         and (fr.country is null or fr.country = np.region)
       order by fr.id desc limit 1
     ) r on true
     where np.approved
     order by np.name, np.region`,
  );

  return rows.map((r) => {
    const base = {
      network: r.network,
      programmeId: r.programme_id,
      name: r.name,
      region: r.region || "?",
      liveOffers: r.live,
      lastRun: r.run_at,
      approvedSince: r.approved_seen,
    };
    const firstLine = (t: string | null) => (t ?? "").split("\n").filter(Boolean)[0] ?? "";
    let status: FeedStatus;
    let detail: string;
    if (r.live > 0) {
      status = "live";
      detail = `${r.live.toLocaleString("en-GB")} offers live.`;
      if (r.excluded) detail += ` ${r.excluded} excluded by brand safety rules last run.`;
    } else if (r.network === "awin" && !r.in_feed_list) {
      status = "feed missing";
      detail =
        "Approved, but there is no feed for this programme in Awin's feed list. Ask the advertiser to enable a product feed, or check Create-a-Feed.";
    } else if (r.skip_reason === "wrong region" || (r.region && !enabled.includes(r.region))) {
      status = "wrong region";
      detail = `The feed is for ${r.region || "an unknown region"}, which is not switched on (COUNTRIES).`;
    } else if (r.skip_reason === "wrong language") {
      status = "wrong language";
      detail = "The feed's language does not match the country, so it is not loaded.";
    } else if (r.skip_reason === "not joined") {
      status = "feed missing";
      detail = "The feed list does not show us as joined to this programme yet.";
    } else if (!r.run_at) {
      status = "not loaded yet";
      detail = "Not loaded yet. It is first in the queue for the next nightly run.";
    } else if (r.run_failed) {
      status = "download or parse error";
      detail = firstLine(r.error_sample) || "The feed could not be read.";
    } else if ((r.rows_in ?? 0) === 0) {
      status = "feed empty";
      detail = "The feed downloaded but had no products in it.";
    } else if ((r.excluded ?? 0) >= (r.rows_in ?? 0)) {
      status = "all offers excluded";
      detail = `All ${r.rows_in} products were excluded by the brand safety rules. ${firstLine(r.excluded_sample)}`.trim();
    } else if ((r.rows_ok ?? 0) === 0 && firstLine(r.error_sample).startsWith("stopped after")) {
      status = "stopped by time limit";
      detail = "The nightly run ran out of time before this feed loaded. It goes first next night.";
    } else if ((r.rows_ok ?? 0) === 0) {
      status = "all rows rejected";
      detail = `No row could be loaded. ${firstLine(r.error_sample)}`.trim();
    } else {
      status = "no live offers";
      detail = `Last run loaded ${r.rows_ok} of ${r.rows_in} rows, but none are live now. Check the shop's status and country.`;
    }
    return { ...base, status, detail, overdue: status !== "live" && !!r.overdue };
  });
}

export function feedHealthText(rows: FeedHealthRow[]): string {
  if (rows.length === 0) return "No approved programmes recorded yet.";
  return rows
    .map(
      (r) =>
        `${r.status === "live" ? "OK  " : r.overdue ? "LATE" : "--  "}  ${r.name} (${r.network}, ${r.region}): ${r.status}. ${r.detail}${
          r.lastRun ? ` Last run ${r.lastRun.slice(0, 16)}.` : ""
        }`,
    )
    .join("\n");
}
