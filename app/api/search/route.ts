import { pinOk, unauthorized } from "@/lib/auth";
import { ENTRIES, norm, setLabel } from "@/lib/checklist";

/** Recherche joueur dans les checklists (correction manuelle). */
export async function GET(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const u = new URL(req.url);
  const q = norm(u.searchParams.get("q") ?? "");
  const set = u.searchParams.get("set");
  if (q.length < 2) return Response.json({ results: [] });
  const toks = q.split(" ");
  const hits = ENTRIES.filter((e) => (!set || e.setId === set) && toks.every((t) => e.playerNorm.includes(t)))
    .sort((a, b) => Number(b.inMega) - Number(a.inMega) || Number(b.sectionType === "base") - Number(a.sectionType === "base") || a.player.localeCompare(b.player))
    .slice(0, 12)
    .map((e) => ({ key: e.key, player: e.player, setLabel: setLabel(e.setId), sectionName: e.sectionName, number: e.number, rc: e.rc }));
  return Response.json({ results: hits });
}
