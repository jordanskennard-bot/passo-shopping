import { DEFAULT_COUNTRY, type Country } from "./countries";

/** Formats minor units (pence, cents) in the country's currency. */
export function money(minor: number | null | undefined, c: Country = DEFAULT_COUNTRY): string {
  if (minor === null || minor === undefined) return "Not stated";
  return new Intl.NumberFormat(c.locale, { style: "currency", currency: c.currency }).format(minor / 100);
}

export function delivery(minor: number | null, c: Country = DEFAULT_COUNTRY): string {
  if (minor === null) return "Not stated";
  if (minor === 0) return "Free";
  return money(minor, c);
}

/** "Price checked today at 04:23", "yesterday at 04:23" or "on 5 Dec at 04:23", in the country's time zone. */
export function checkedAt(iso: string | null, c: Country = DEFAULT_COUNTRY, now = new Date()): string {
  if (!iso) return "";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  const tz = c.code === "IE" ? "Europe/Dublin" : "Europe/London";
  const day = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(when);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(when) === day(now)) return `today at ${time}`;
  if (day(when) === day(yesterday)) return `yesterday at ${time}`;
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short" }).format(when);
  return `on ${date} at ${time}`;
}

export function percent(part: number, whole: number): string {
  if (!whole) return "0%";
  return `${Math.round((part / whole) * 100)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
}
