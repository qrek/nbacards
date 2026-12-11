import { SETS, SET_IDS, parallelOptions } from "../checklist";
import type { EngineResult, SetId } from "../types";

/** Moteur vision LLM — OPTIONNEL : actif si GEMINI_API_KEY (offre gratuite Google) ou ANTHROPIC_API_KEY est définie. */
export const llmEnabled = () => !!(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY);

let systemCache: string | null = null;
function systemPrompt() {
  if (systemCache) return systemCache;
  const parts: string[] = [
    "Tu identifies UNE carte NBA photographiée, sortie d'une Mega Box d'un de ces 2 sets. Lis le texte imprimé (nom du joueur, logo du set, numérotation dorée type 12/99) et décris la couleur/texture de la bordure.",
    'Réponds UNIQUEMENT en JSON strict : {"player":string,"set":string,"subset":string,"card_number":string|null,"parallel_guess":string,"border_color":string,"finish":string,"serial_number":string|null,"is_rookie":boolean,"is_auto":boolean,"is_relic":boolean,"confidence":number}',
    '"subset" doit être un nom de section ci-dessous ("Base" si carte de base). "parallel_guess" doit être "Base" ou un parallèle listé pour cette section. "finish" ∈ holo|foil|chrome|wood|matte|rainbow|autre.',
  ];
  for (const id of SET_IDS) {
    const s = SETS[id];
    parts.push(`\n## ${s.year} ${s.name}`);
    for (const sec of s.sections.filter((x) => x.inMega)) {
      const pars = parallelOptions(id as SetId, sec.id).slice(1).map((p) => p.name + (p.serial ? ` /${p.serial}` : "")).join(", ");
      const players = sec.type === "base" ? sec.cards.map((c) => c.player + (c.rc ? " (RC)" : "")).join("; ") : "";
      parts.push(`### ${sec.name} [${sec.type}] — parallèles Mega: ${pars || "aucun"}\n${players}`);
    }
  }
  return (systemCache = parts.join("\n"));
}

type Raw = Record<string, unknown>;
function toResult(o: Raw, t0: number): EngineResult {
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return {
    engine: geminiGood ? `llm:${geminiGood}` : "llm",
    ok: true,
    ms: Date.now() - t0,
    candidates: [
      {
        player: str(o.player), set: str(o.set), subset: str(o.subset), cardNumber: str(o.card_number),
        parallelGuesses: o.parallel_guess ? [{ name: String(o.parallel_guess), confidence: 0.75 }] : [],
        borderColor: str(o.border_color), finish: str(o.finish), serial: str(o.serial_number),
        isRookie: !!o.is_rookie, isAuto: !!o.is_auto, isRelic: !!o.is_relic,
        confidence: Math.max(0, Math.min(1, Number(o.confidence) || 0.6)),
      },
    ],
  };
}
function parseJson(text: string): Raw {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("JSON introuvable");
  return JSON.parse(m[0]);
}

// ordre = du plus rapide au plus costaud ; quotas gratuits séparés par modèle, donc un 429 bascule sur le suivant
const GEMINI_MODELS = () => [...new Set([process.env.GEMINI_MODEL, "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-flash-latest"].filter(Boolean) as string[])];
let geminiGood: string | null = null; // dernier modèle qui a répondu

async function geminiCall(model: string, image: Uint8Array, mime: string, key: string, ms: number, thinking?: string): Promise<Raw> {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    signal: AbortSignal.timeout(ms),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: mime || "image/jpeg", data: Buffer.from(image).toString("base64") } }, { text: "Identifie cette carte. JSON uniquement." }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 1500, ...(thinking && thinking !== "default" ? { thinkingConfig: { thinkingLevel: thinking } } : {}) },
    }),
  });
  if (!r.ok) throw new Error(`Gemini ${model} HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return parseJson((j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(""));
}

/** Essaie les modèles dans l'ordre (surcharge 503 / quota 429 / modèle inconnu 404 => suivant). */
export type LlmOpts = { model?: string; thinking?: string };
async function gemini(image: Uint8Array, mime: string, key: string, opts: LlmOpts = {}): Promise<Raw> {
  const base = opts.model ? [opts.model] : GEMINI_MODELS();
  const order = geminiGood && !opts.model ? [geminiGood, ...base.filter((m) => m !== geminiGood)] : base;
  const thinking = opts.thinking ?? process.env.GEMINI_THINKING ?? "minimal";
  const errors: string[] = [];
  const t0 = Date.now();
  for (const m of order) {
    if (Date.now() - t0 > 6000) break;
    try {
      let out: Raw;
      try {
        out = await geminiCall(m, image, mime, key, 4000, noThinking.has(m) ? undefined : thinking);
      } catch (e) {
        // certains modèles refusent le réglage de réflexion : on réessaie sans
        if (!/HTTP 400/.test(String(e)) || noThinking.has(m)) throw e;
        noThinking.add(m);
        out = await geminiCall(m, image, mime, key, 4000);
      }
      geminiGood = m;
      return out;
    } catch (e) {
      errors.push(String(e).slice(0, 200));
      if (geminiGood === m) geminiGood = null;
    }
  }
  throw new Error(errors.join(" | "));
}
const noThinking = new Set<string>();

async function anthropic(image: Uint8Array, mime: string, key: string): Promise<Raw> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    signal: AbortSignal.timeout(9000),
    body: JSON.stringify({
      model: process.env.LLM_MODEL || "claude-haiku-5-5",
      max_tokens: 300,
      system: [{ type: "text", text: systemPrompt(), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: mime || "image/jpeg", data: Buffer.from(image).toString("base64") } }, { type: "text", text: "Identifie cette carte. JSON uniquement." }] }],
    }),
  });
  if (!r.ok) throw new Error(`Anthropic HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = (await r.json()) as { content?: { text?: string }[] };
  return parseJson((j.content ?? []).map((c) => c.text ?? "").join(""));
}

export async function identifyLlm(image: Uint8Array, mime: string, opts: LlmOpts = {}): Promise<EngineResult> {
  const t0 = Date.now();
  try {
    const g = process.env.GEMINI_API_KEY, a = process.env.ANTHROPIC_API_KEY;
    if (g) return toResult(await gemini(image, mime, g, opts), t0);
    if (a) return toResult(await anthropic(image, mime, a), t0);
    return { engine: "llm", ok: false, ms: 0, error: "désactivé (pas de clé)", candidates: [] };
  } catch (e) {
    return { engine: "llm", ok: false, ms: Date.now() - t0, error: String(e), candidates: [] };
  }
}
