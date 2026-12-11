import type { EngineResult, Identification } from "../types";
import { identifyCardsight } from "./cardsight";
import { fuse, type FusionHint } from "./fusion";
import { identifyLlm, llmEnabled, type LlmOpts } from "./llm";

type Engine = { name: string; enabled: () => boolean; run: (img: Uint8Array, mime: string, opts?: LlmOpts) => Promise<EngineResult> };
/** Ajouter/retirer un moteur = une ligne ici (ex. Ximilar sport_id). */
export const ENGINES: Engine[] = [
  { name: "cardsight", enabled: () => !!process.env.CARDSIGHT_API_KEY, run: identifyCardsight },
  { name: "llm", enabled: llmEnabled, run: identifyLlm },
];

export async function identify(img: Uint8Array, mime: string, hint: FusionHint, mode?: string, opts?: LlmOpts): Promise<Identification> {
  const t0 = Date.now();
  const active = ENGINES.filter((e) => e.enabled());
  opts = { ...opts, setId: hint.boxSetId ?? null };
  // LLM_MODE=always (défaut) : les 2 moteurs en parallèle. LLM_MODE=fallback : le LLM seulement si le 1er moteur doute (coût/quota minimal).
  const always = (mode || process.env.LLM_MODE || "always") !== "fallback";
  const first = active.filter((e) => always || e.name !== "llm");
  const results = await Promise.all(first.map((e) => e.run(img, mime, opts)));
  let id = fuse(results, hint);
  const llm = active.find((e) => e.name === "llm");
  if (!always && llm && id.needsConfirm) {
    results.push(await llm.run(img, mime, opts));
    id = fuse(results, hint);
  }
  id.ms = Date.now() - t0;
  return id;
}
