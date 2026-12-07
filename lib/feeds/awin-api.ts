/**
 * Awin Publisher API: the programmes we are approved on. Optional. With
 * AWIN_API_TOKEN set (Awin > Toolbox > API Credentials), feed health can show
 * approvals that have no product feed at all, which the feed list cannot.
 * The token is secret and never logged.
 */
export interface JoinedProgramme {
  id: string;
  name: string;
  region: string;
  displayUrl: string | null;
}

export async function listJoinedProgrammes(
  token = process.env.AWIN_API_TOKEN,
  publisherId = process.env.AWIN_PUBLISHER_ID ?? "3151486",
): Promise<JoinedProgramme[] | null> {
  if (!token) return null;
  const res = await fetch(`https://api.awin.com/publishers/${encodeURIComponent(publisherId)}/programmes?relationship=joined`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Awin programmes API failed: HTTP ${res.status}`);
  const list = (await res.json()) as {
    id: number | string;
    name: string;
    displayUrl?: string;
    primaryRegion?: { countryCode?: string };
  }[];
  return list.map((p) => {
    const code = (p.primaryRegion?.countryCode ?? "").toUpperCase();
    return {
      id: String(p.id),
      name: p.name,
      region: code === "UK" ? "GB" : code,
      displayUrl: p.displayUrl ?? null,
    };
  });
}
