export type Listing = { title: string; price: number; date: string | null; type: "auction" | "fixed"; url: string | null };

/** Recherche plein-texte dans les annonces (ventes aux enchères conclues + prix fixes) — 1 appel API. */
export async function searchCardsight(q: string): Promise<Listing[]> {
  const key = process.env.CARDSIGHT_API_KEY;
  if (!key) return [];
  const u = new URL("https://api.cardsight.ai/v1/pricing/search");
  u.searchParams.set("q", q);
  u.searchParams.set("limit", "300");
  const r = await fetch(u, { headers: { "X-API-Key": key }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`cardsight pricing HTTP ${r.status}`);
  const j = (await r.json()) as { results?: { title?: string | null; price: number; date?: string | null; listing_type?: string | null; url?: string | null }[] };
  return (j.results ?? [])
    .filter((x) => x.title && x.price > 0)
    .map((x) => ({ title: x.title!, price: x.price, date: x.date ?? null, type: x.listing_type === "auction" ? "auction" : "fixed", url: x.url ?? null }));
}
