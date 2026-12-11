import Fuse from "fuse.js";
import flagship from "@/data/checklists/2026-27-topps-flagship.json";
import stadium from "@/data/checklists/2025-26-topps-stadium-club.json";
import type { ParallelOption, SetId } from "./types";

type RawParallel = { name: string; serial: number | null; color: string | null; finish: string | null; group: string; megaOdds: string | null; inMega: boolean; megaExclusive: boolean };
type RawSection = { id: string; name: string; category: string; type: string; megaOdds: string | null; inMega: boolean; usesBaseCards: boolean; parallels: RawParallel[]; cards: { number: string; player: string; team: string; rc: boolean }[] };
type RawSet = { id: string; year: string; name: string; short: string; sections: RawSection[] };

export const SETS: Record<SetId, RawSet> = {
  "2026-27-topps-flagship": flagship as unknown as RawSet,
  "2025-26-topps-stadium-club": stadium as unknown as RawSet,
};
export const SET_IDS = Object.keys(SETS) as SetId[];

export const norm = (s: string) =>
  (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

export type Entry = {
  key: string;
  setId: SetId;
  sectionId: string;
  sectionName: string;
  sectionType: string;
  inMega: boolean;
  number: string;
  player: string;
  playerNorm: string;
  team: string;
  rc: boolean;
};

const entries: Entry[] = [];
const rcPlayers: Record<string, Set<string>> = {};
for (const setId of SET_IDS) {
  const set = SETS[setId];
  rcPlayers[setId] = new Set();
  for (const sec of set.sections) for (const c of sec.cards) if (c.rc) rcPlayers[setId].add(norm(c.player));
  for (const sec of set.sections) {
    for (const c of sec.cards) {
      const pn = norm(c.player);
      entries.push({
        key: `${setId}|${sec.id}|${c.number}|${pn}`,
        setId,
        sectionId: sec.id,
        sectionName: sec.name,
        sectionType: sec.type,
        inMega: sec.inMega,
        number: c.number,
        player: c.player,
        playerNorm: pn,
        team: c.team,
        rc: c.rc || rcPlayers[setId].has(pn),
      });
    }
  }
}
export const ENTRIES = entries;

const fuseBySet: Record<string, Fuse<Entry>> = {};
for (const setId of SET_IDS)
  fuseBySet[setId] = new Fuse(entries.filter((e) => e.setId === setId), { keys: ["playerNorm"], includeScore: true, threshold: 0.35, ignoreLocation: true });

export function setLabel(setId: SetId) {
  const s = SETS[setId];
  return `${s.year} ${s.name.replace(" Basketball", "")}`;
}

/** Associe un nom de produit moteur ("Topps Flagship Basketball", "2025-26 Stadium Club") à un de nos sets. */
export function resolveSet(name?: string, year?: string): SetId | null {
  const n = norm(`${year ?? ""} ${name ?? ""}`);
  if (!n) return null;
  if (/hoops|chrome|finest|cosmic|bowman|prizm|panini|donruss|select|mosaic|optic|sapphire|pristine|midnight|signature class/.test(n) && !/stadium club/.test(n)) return null;
  if (n.includes("stadium club")) return /2025|25 26/.test(n) || !/20\d\d/.test(n) ? "2025-26-topps-stadium-club" : null;
  if (n.includes("topps")) return /2026|26 27/.test(n) || !/20\d\d/.test(n) ? "2026-27-topps-flagship" : null;
  return null;
}

const SECTION_ALIASES: Record<string, string> = { "base set": "base", "": "base", "base cards": "base" };
export function resolveSection(setId: SetId, name?: string): RawSection | null {
  const set = SETS[setId];
  let n = norm(name ?? "");
  n = SECTION_ALIASES[n] ?? n;
  const exact = set.sections.find((s) => norm(s.name) === n);
  if (exact) return exact;
  const f = new Fuse(set.sections.map((s) => ({ s, n: norm(s.name) })), { keys: ["n"], includeScore: true, threshold: 0.3, ignoreLocation: true });
  const r = f.search(n)[0];
  return r ? r.item.s : null;
}

export function getSection(setId: SetId, sectionId: string) {
  return SETS[setId].sections.find((s) => s.id === sectionId) ?? null;
}

/** Cherche un joueur dans un set ; renvoie les entrées (toutes sections) avec un score 0..1. */
export function findPlayer(setId: SetId, player: string): { entry: Entry; sim: number }[] {
  const pn = norm(player);
  if (!pn) return [];
  const exact = entries.filter((e) => e.setId === setId && e.playerNorm === pn);
  if (exact.length) return exact.map((entry) => ({ entry, sim: 1 }));
  return fuseBySet[setId].search(pn).slice(0, 12).map((r) => ({ entry: r.item, sim: 1 - (r.score ?? 1) }));
}

export const BASE_OPTION: ParallelOption = { name: "Base", serial: null, color: null, finish: null, megaExclusive: false, megaOdds: null };

/** Parallèles possibles d'une section ; megaOnly = seulement ceux trouvables en Mega Box. */
export function parallelOptions(setId: SetId, sectionId: string, megaOnly = true): ParallelOption[] {
  const sec = getSection(setId, sectionId);
  if (!sec) return [BASE_OPTION];
  // la version « Base » d'un insert porte la rareté de l'insert lui-même
  const out: ParallelOption[] = [{ ...BASE_OPTION, megaOdds: sec.megaOdds ?? null }];
  const seen = new Set<string>();
  for (const p of sec.parallels) {
    if (megaOnly && !p.inMega) continue;
    const k = `${p.name}|${p.serial}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: p.name, serial: p.serial, color: p.color, finish: p.finish, megaExclusive: p.megaExclusive, megaOdds: p.megaOdds });
  }
  return out;
}

export function isRookie(setId: SetId, player: string) {
  return rcPlayers[setId].has(norm(player));
}
