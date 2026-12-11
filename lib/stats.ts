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
  const sorted = [...scans].sort((a, b) => rarity(b).boxes - rarity(a).boxes || eur(b) - eur(a));
  const cost = cfg.boxes.reduce((t, b) => t + (b.cost || 0), 0);
  return { boxes, people, sorted, top: sorted.filter((s) => rarity(s).boxes > 0).slice(0, 5), hits: sorted.filter((s) => rarity(s).boxes >= 1), total: sum(scans), cost, count: scans.length };
}

// ---------- rareté : chances de tirer ce type de carte dans une Mega Box ----------
const PACKS_PER_BOX: Record<string, number> = { "2026-27-topps-flagship": 12, "2025-26-topps-stadium-club": 10 };
const nf = (n: number) => Math.round(n).toLocaleString("fr-FR");
export type Rarity = { boxes: number; label: string; short: string; detail: string; tier: string };
/** boxes = nombre moyen de Mega Box à ouvrir pour en tirer une (0 = carte commune, -1 = inconnu). */
export function rarity(s: Scan): Rarity {
  const perBox = PACKS_PER_BOX[s.card?.setId ?? ""] ?? 12;
  const m = /1\s*:\s*([\d.,\s]+)/.exec(s.parallel?.megaOdds ?? "");
  const packs = m ? Number(m[1].replace(/[^\d]/g, "")) : 0;
  if (!packs) {
    if (s.card && s.parallel?.name === "Base" && s.card.sectionType === "base") return { boxes: 0, label: "Commune", short: "com.", detail: "carte de base, dans chaque paquet", tier: "gray" };
    return { boxes: -1, label: "Rareté inconnue", short: "?", detail: "pas de probabilité publiée pour la Mega Box", tier: "none" };
  }
  const boxes = packs / perBox;
  const detail = `1 paquet sur ${nf(packs)}`;
  if (boxes < 1) {
    const n = perBox / packs;
    return { boxes, label: n >= 1.5 ? `${nf(n)} par box` : "1 par box", short: `×${nf(Math.max(1, n))}`, detail, tier: "white" };
  }
  const b = nf(boxes);
  return { boxes, label: `1 box sur ${b}`, short: `1/${b}`, detail, tier: boxes >= 10 ? "gold" : boxes >= 1.5 ? "green" : "white" };
}
export const isHit = (s: Scan) => rarity(s).boxes >= 10 || eur(s) > 50;
