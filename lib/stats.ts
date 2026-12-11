import type { Scan, SessionConfig } from "./types";

export const eur = (s: Scan) => s.price?.eur ?? 0;
export function tier(v: number | null | undefined) {
  if (v == null) return "none";
  return v > 50 ? "gold" : v >= 10 ? "green" : v >= 1 ? "white" : "gray";
}
export const TIER_TEXT: Record<string, string> = { gold: "text-amber-200", green: "text-emerald-300", white: "text-white", gray: "text-zinc-500", none: "text-zinc-500" };
export const fmt = (v: number | null | undefined) => (v == null ? "?" : v >= 100 ? `${Math.round(v)} €` : `${v.toFixed(2).replace(".", ",")} €`);
export const parLabel = (s: Scan) => s.parallel.name + (s.parallel.serial ? (s.parallel.serial === 1 ? " 1/1" : ` /${s.parallel.serial}`) : "");

export function computeStats(scans: Scan[], cfg: SessionConfig) {
  const sum = (a: Scan[]) => Math.round(a.reduce((t, s) => t + eur(s), 0) * 100) / 100;
  const boxes = cfg.boxes.map((b) => {
    const list = scans.filter((s) => s.box === b.id);
    const total = sum(list);
    return { ...b, count: list.length, total, roi: b.cost > 0 ? Math.round((total / b.cost - 1) * 100) : null };
  });
  const people = cfg.people.map((p) => {
    const list = scans.filter((s) => s.who === p);
    return { name: p, count: list.length, total: sum(list), best: [...list].sort((a, b) => eur(b) - eur(a))[0] ?? null };
  });
  const sorted = [...scans].sort((a, b) => eur(b) - eur(a));
  const cost = cfg.boxes.reduce((t, b) => t + (b.cost || 0), 0);
  return { boxes, people, sorted, top: sorted.filter((s) => eur(s) > 0).slice(0, 5), hits: sorted.filter((s) => eur(s) >= 10), total: sum(scans), cost, count: scans.length };
}
