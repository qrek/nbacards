import { pinOk, unauthorized } from "@/lib/auth";
import { identify } from "@/lib/identify";
import { getPrice, isTriageBase } from "@/lib/pricing";
import { getConfig, saveScan, saveThumb } from "@/lib/session";
import type { Scan } from "@/lib/types";

export const maxDuration = 30;

export async function POST(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const t0 = Date.now();
  const form = await req.formData();
  const file = form.get("image");
  if (!(file instanceof Blob)) return Response.json({ error: "image manquante" }, { status: 400 });
  const img = new Uint8Array(await file.arrayBuffer());
  const boxId = String(form.get("box") ?? "");
  const who = String(form.get("who") ?? "");
  const dry = form.get("dry") === "1";
  const cfg = await getConfig();
  const box = cfg.boxes.find((b) => b.id === boxId);
  const forcedSet = String(form.get("set") ?? "");
  const boxSetId = box?.setId ?? (forcedSet === "2026-27-topps-flagship" || forcedSet === "2025-26-topps-stadium-club" ? forcedSet : null);

  const id = await identify(img, file.type || "image/jpeg", { boxSetId, borderColor: String(form.get("borderColor") ?? "") || null }, String(form.get("llm") ?? "") || undefined, { model: String(form.get("llmModel") ?? "") || undefined, thinking: String(form.get("llmThinking") ?? "") || undefined });
  const tId = Date.now() - t0;
  // Prix tout de suite si sûr (ou triage gratuit) ; sinon on attend la confirmation pour ne pas payer un appel inutile.
  const wantPrice = id.best && form.get("noprice") !== "1" && (!id.needsConfirm || isTriageBase(id.best, id.parallel) || form.get("price") === "1");
  const price = wantPrice ? await getPrice(id.best!, id.parallel).catch(() => null) : null;

  const scan: Scan = {
    id: String(form.get("id") || crypto.randomUUID()),
    ts: Date.now(),
    updatedAt: Date.now(),
    who,
    box: boxId,
    card: id.best,
    candidates: id.candidates,
    parallel: id.parallel,
    parallelOptions: id.parallelOptions,
    serial: id.serial,
    confidence: id.confidence,
    needsConfirm: id.needsConfirm,
    confirmed: !id.needsConfirm,
    price,
    corrections: [],
    ms: Date.now() - t0,
  };
  if (!dry) {
    const thumb = form.get("thumb");
    await Promise.all([saveScan(scan), typeof thumb === "string" && thumb.startsWith("data:image/") && thumb.length < 60000 ? saveThumb(scan.id, thumb) : null]);
  }
  return Response.json({ scan, debug: { engines: id.engines, parallelConfidence: id.parallelConfidence, identifyMs: tId, totalMs: Date.now() - t0 } });
}
