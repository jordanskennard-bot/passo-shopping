import type { Db } from "./db";

/**
 * Image checks. Each product image link is fetched once (HEAD, or a one-byte
 * GET where HEAD is refused) and the answer cached in image_checks. A product
 * whose main image fails tries its other image links in turn; if none loads,
 * image_ok is false and the product is left out of listings, category pages
 * and the home page. Its own page shows a neutral placeholder.
 *
 * Runs from /api/cron/images, most-compared products first.
 */

export interface ImageCheckResult {
  products: number;
  ok: number;
  failed: number;
  urlsFetched: number;
  stoppedEarly: boolean;
}

/** How long a cached answer is trusted before the link is fetched again. */
const RECHECK_DAYS = 30;

export async function fetchImageOk(url: string, timeoutMs = 6000): Promise<{ ok: boolean; status: number }> {
  const attempt = async (method: "HEAD" | "GET") => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        redirect: "follow",
        signal: ctrl.signal,
        headers: method === "GET" ? { range: "bytes=0-1023" } : {},
      });
      const type = res.headers.get("content-type") ?? "";
      const length = Number(res.headers.get("content-length") ?? "-1");
      if (method === "GET") await res.body?.cancel().catch(() => undefined);
      const ok = res.status < 400 && /^image\//i.test(type) && length !== 0;
      return { ok, status: res.status, type };
    } finally {
      clearTimeout(t);
    }
  };
  try {
    const head = await attempt("HEAD");
    if (head.ok) return head;
    // Some CDNs refuse HEAD or send no content type to it; try a tiny GET before giving up.
    if (head.status === 403 || head.status === 405 || head.status === 501 || (head.status < 400 && !head.type)) {
      return await attempt("GET");
    }
    return head;
  } catch {
    try {
      return await attempt("GET");
    } catch {
      return { ok: false, status: 0 };
    }
  }
}

type Fetcher = (url: string) => Promise<{ ok: boolean; status: number }>;

async function checkUrl(db: Db, url: string, fetcher: Fetcher, counter: { fetched: number }): Promise<boolean> {
  const [cached] = await db.query<{ ok: boolean }>(
    `select ok from image_checks where url = $1 and checked_at > now() - make_interval(days => ${RECHECK_DAYS})`,
    [url],
  );
  if (cached) return cached.ok;
  counter.fetched++;
  const r = await fetcher(url);
  await db.query(
    `insert into image_checks (url, ok, status, checked_at) values ($1, $2, $3, now())
     on conflict (url) do update set ok = excluded.ok, status = excluded.status, checked_at = now()`,
    [url, r.ok, r.status],
  );
  return r.ok;
}

/**
 * Checks products whose image has not been checked yet, those sold by the
 * most shops first, until the deadline or the limit.
 */
export async function checkProductImages(
  db: Db,
  opts: { deadline?: number; limit?: number; concurrency?: number; fetcher?: Fetcher } = {},
): Promise<ImageCheckResult> {
  const fetcher = opts.fetcher ?? ((u: string) => fetchImageOk(u));
  const limit = opts.limit ?? 20000;
  const concurrency = opts.concurrency ?? 16;
  const todo = await db.query<{ id: number; image_url: string | null; image_candidates: string[] }>(
    `select p.id::int as id, p.image_url, p.image_candidates
     from products p
     join lateral (
       select count(distinct o.merchant_id)::int as n from offers o
       where o.product_id = p.id and o.last_seen > now() - interval '48 hours'
     ) s on s.n > 0
     where p.image_ok is null
     order by s.n desc, p.id
     limit $1`,
    [limit],
  );
  const result: ImageCheckResult = { products: 0, ok: 0, failed: 0, urlsFetched: 0, stoppedEarly: false };
  const counter = { fetched: 0 };
  let next = 0;

  const worker = async () => {
    while (next < todo.length) {
      if (opts.deadline && Date.now() > opts.deadline) {
        result.stoppedEarly = true;
        return;
      }
      const p = todo[next++];
      const urls = [...new Set([p.image_url, ...(p.image_candidates ?? [])].filter((u): u is string => !!u))];
      let working: string | null = null;
      for (const u of urls) {
        if (await checkUrl(db, u, fetcher, counter)) {
          working = u;
          break;
        }
      }
      await db.query(
        `update products set image_ok = $2, image_url = coalesce($3, image_url), image_checked_at = now() where id = $1`,
        [p.id, working !== null, working],
      );
      result.products++;
      if (working) result.ok++;
      else result.failed++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, todo.length)) }, worker));
  result.urlsFetched = counter.fetched;
  return result;
}
