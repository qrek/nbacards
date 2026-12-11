import type { EngineCandidate, EngineResult } from "../types";

const TIER: Record<string, number> = { High: 0.95, Medium: 0.8, Low: 0.6 };

type CsCard = {
  id?: string; year?: string; releaseName?: string; setName?: string; name?: string; number?: string; numberedTo?: number;
  attributes?: string[]; parallelSuggestions?: { id?: string; name: string; confidence?: string }[]; suggestions?: CsCard[];
};

function toCandidate(c: CsCard, conf: number): EngineCandidate {
  const attrs = (c.attributes ?? []).join(" ").toLowerCase();
  const sn = (c.setName ?? "").toLowerCase();
  return {
    player: c.name,
    year: c.year,
    set: c.releaseName,
    subset: c.setName,
    cardNumber: c.number,
    parallelGuesses: (c.parallelSuggestions ?? []).map((p, i) => ({ name: p.name, id: p.id, confidence: (TIER[p.confidence ?? ""] ?? 0.6) - i * 0.05 })),
    isRookie: /\brc\b|rookie/.test(attrs) || undefined,
    isAuto: /\bau\b|auto/.test(attrs) || /auto|signature/.test(sn),
    isRelic: /relic|mem/.test(attrs) || /relic|fabric|remnant/.test(sn),
    confidence: conf,
    externalId: c.id,
  };
}

export async function identifyCardsight(image: Uint8Array, mime: string): Promise<EngineResult> {
  const t0 = Date.now();
  const key = process.env.CARDSIGHT_API_KEY;
  if (!key) return { engine: "cardsight", ok: false, ms: 0, error: "CARDSIGHT_API_KEY manquante", candidates: [] };
  try {
    const r = await fetch("https://api.cardsight.ai/v1/identify/card/basketball", {
      method: "POST",
      headers: { "X-API-Key": key, "Content-Type": mime || "image/jpeg" },
      body: image as unknown as BodyInit,
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return { engine: "cardsight", ok: false, ms: Date.now() - t0, error: `HTTP ${r.status} ${(await r.text()).slice(0, 200)}`, candidates: [] };
    const j = (await r.json()) as { detections?: { confidence: string; card: CsCard; zIndex?: number }[] };
    const dets = (j.detections ?? []).filter((d) => d.card && (d.card.name || d.card.setName));
    dets.sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    const d = dets[0];
    const candidates: EngineCandidate[] = [];
    if (d) {
      const conf = TIER[d.confidence] ?? 0.6;
      candidates.push(toCandidate(d.card, conf));
      (d.card.suggestions ?? []).slice(0, 4).forEach((s, i) => candidates.push(toCandidate(s, Math.max(0.3, conf - 0.15 - i * 0.07))));
    }
    return { engine: "cardsight", ok: true, ms: Date.now() - t0, candidates };
  } catch (e) {
    return { engine: "cardsight", ok: false, ms: Date.now() - t0, error: String(e), candidates: [] };
  }
}
