import { pinOk, unauthorized } from "@/lib/auth";
import { ENTRIES, parallelOptions, setLabel } from "@/lib/checklist";
import { getPrice } from "@/lib/pricing";
import { deleteScan, getScan, saveScan } from "@/lib/session";

/** Confirmation / correction en 1 tap : { id, cardKey?, parallel?: {name, serial}, who?, box? } */
export async function PATCH(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const b = await req.json();
  const scan = await getScan(String(b.id));
  if (!scan) return Response.json({ error: "scan introuvable" }, { status: 404 });
  const log = (field: string, from: string, to: string) => from !== to && scan.corrections.push({ ts: Date.now(), field, from, to });

  if (b.cardKey && b.cardKey !== scan.card?.key) {
    let c = scan.candidates.find((x) => x.key === b.cardKey);
    if (!c) {
      const e = ENTRIES.find((x) => x.key === b.cardKey);
      if (e)
        c = { key: e.key, inChecklist: true, setId: e.setId, setLabel: setLabel(e.setId), sectionId: e.sectionId, sectionName: e.sectionName, sectionType: e.sectionType, number: e.number, player: e.player, team: e.team, rc: e.rc, isAuto: e.sectionType === "auto", isRelic: e.sectionType === "relic", score: 1, engines: ["manuel"] };
      if (c) scan.candidates = [c, ...scan.candidates].slice(0, 4);
    }
    if (c) {
      log("card", scan.card ? `${scan.card.player} · ${scan.card.sectionName}` : "?", `${c.player} · ${c.sectionName}`);
      scan.card = c;
      scan.parallelOptions = c.setId && c.sectionId ? parallelOptions(c.setId, c.sectionId, true) : scan.parallelOptions;
      scan.parallel = scan.parallelOptions.find((o) => o.name === scan.parallel.name && o.serial === scan.parallel.serial) ?? scan.parallelOptions[0];
    }
  }
  if (b.parallel) {
    let opts = scan.parallelOptions;
    let p = opts.find((o) => o.name === b.parallel.name && o.serial === (b.parallel.serial ?? null));
    if (!p && scan.card?.setId && scan.card.sectionId) {
      opts = parallelOptions(scan.card.setId, scan.card.sectionId, false);
      p = opts.find((o) => o.name === b.parallel.name && o.serial === (b.parallel.serial ?? null));
    }
    if (p) {
      log("parallel", scan.parallel.name + (scan.parallel.serial ? ` /${scan.parallel.serial}` : ""), p.name + (p.serial ? ` /${p.serial}` : ""));
      scan.parallel = p;
    }
  }
  if (typeof b.who === "string") scan.who = b.who;
  if (typeof b.box === "string") scan.box = b.box;
  scan.confirmed = true;
  scan.needsConfirm = false;
  scan.price = scan.card ? await getPrice(scan.card, scan.parallel).catch(() => null) : null;
  await saveScan(scan);
  return Response.json({ scan });
}

export async function DELETE(req: Request) {
  if (!(await pinOk(req))) return unauthorized();
  const id = new URL(req.url).searchParams.get("id");
  if (id) await deleteScan(id);
  return Response.json({ ok: true });
}
