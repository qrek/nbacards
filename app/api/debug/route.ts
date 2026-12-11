import { pinOk, unauthorized } from "@/lib/auth";
import { storeKind } from "@/lib/store";

/** Diagnostic : moteurs actifs, stockage, modèles Gemini accessibles avec la clé. */
export async function GET(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  let geminiModels: string[] | string = "pas de clé";
  if (process.env.GEMINI_API_KEY) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY } });
      const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
      geminiModels = (j.models ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace("models/", ""));
    } catch (e) {
      geminiModels = String(e);
    }
  }
  return Response.json({ store: storeKind, cardsight: !!process.env.CARDSIGHT_API_KEY, gemini: !!process.env.GEMINI_API_KEY, anthropic: !!process.env.ANTHROPIC_API_KEY, llmMode: process.env.LLM_MODE ?? "fallback", geminiModels });
}
