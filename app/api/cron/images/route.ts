import { NextResponse } from "next/server";
import { authorised } from "@/lib/cron";
import { getDb } from "@/lib/db";
import { checkProductImages } from "@/lib/images";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Checks product images not yet checked, most-compared products first, for up
 * to four and a half minutes. Run daily after the feed load; it can also be
 * called by hand (with the cron secret) to clear a backlog faster.
 */
export async function GET(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const result = await checkProductImages(await getDb(), { deadline: Date.now() + 270_000, concurrency: 24 });
  return NextResponse.json(result);
}
