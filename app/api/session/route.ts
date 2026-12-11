import { pinOk, unauthorized } from "@/lib/auth";
import { getConfig, listScans, resetSession, setConfig } from "@/lib/session";
import { storeKind } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const since = Number(new URL(req.url).searchParams.get("since") ?? 0);
  const [config, all] = await Promise.all([getConfig(), listScans(0)]);
  return Response.json({ config, scans: all.filter((s) => s.updatedAt > since), ids: all.map((s) => s.id), now: Date.now(), store: storeKind });
}
export async function PUT(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const cfg = await req.json();
  if (!Array.isArray(cfg?.people) || !Array.isArray(cfg?.boxes)) return Response.json({ error: "config invalide" }, { status: 400 });
  await setConfig(cfg);
  return Response.json({ ok: true });
}
export async function DELETE(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  await resetSession();
  return Response.json({ ok: true });
}
