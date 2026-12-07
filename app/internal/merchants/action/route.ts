import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { site } from "@/lib/config";
import { COUNTRIES } from "@/lib/countries";

export const dynamic = "force-dynamic";

/** Saves a shop's delivery rule. Behind the /internal basic auth; same-origin posts only. */
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const self = new URL(req.url).origin;
  if (origin && origin !== self && origin !== new URL(site.url).origin) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const form = await req.formData();
  const id = Number(form.get("id"));
  const country = String(form.get("country") ?? "GB").toUpperCase();
  const minor = (v: FormDataEntryValue | null) => {
    const s = String(v ?? "").replace(/[^0-9.]/g, "");
    if (!s) return undefined;
    const n = Math.round(Number(s) * 100);
    return Number.isFinite(n) && n >= 0 && n <= 100_000 ? n : undefined;
  };
  if (Number.isInteger(id) && COUNTRIES[country]) {
    const flat = minor(form.get("flat"));
    const freeOver = minor(form.get("freeOver"));
    const rule = flat === undefined ? null : { flat, ...(freeOver !== undefined ? { freeOver } : {}) };
    await (await getDb()).query(
      `update merchants set delivery_rule = case when $3::jsonb is null then coalesce(delivery_rule, '{}'::jsonb) - $2::text
                                                 else coalesce(delivery_rule, '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb) end,
         updated_at = now()
       where id = $1`,
      [id, country, rule ? JSON.stringify(rule) : null],
    );
  }
  return NextResponse.redirect(new URL(`/internal/merchants?country=${country}&saved=1`, req.url), 303);
}
