import { hAll, hDel, hGet, hSet, kvDel, kvGet, kvSet } from "./store";
import type { Scan, SessionConfig } from "./types";

const K = { cfg: "rn:cfg", scans: "rn:scans", thumb: (id: string) => `rn:thumb:${id}` };

export const DEFAULT_CONFIG: SessionConfig = {
  people: ["Moi", "Mon pote"],
  boxes: [
    { id: "flagship1", name: "Flagship #1", setId: "2026-27-topps-flagship", cost: 0 },
    { id: "flagship2", name: "Flagship #2", setId: "2026-27-topps-flagship", cost: 0 },
    { id: "stadium", name: "Stadium Club", setId: "2025-26-topps-stadium-club", cost: 0 },
  ],
};

export async function getConfig(): Promise<SessionConfig> {
  return (await kvGet<SessionConfig>(K.cfg)) ?? DEFAULT_CONFIG;
}
export const setConfig = (c: SessionConfig) => kvSet(K.cfg, c);
export const saveScan = (s: Scan) => hSet(K.scans, s.id, { ...s, updatedAt: Date.now() });
export const getScan = (id: string) => hGet<Scan>(K.scans, id);
export const deleteScan = (id: string) => hDel(K.scans, id);
export async function listScans(since = 0): Promise<Scan[]> {
  const all = Object.values(await hAll<Scan>(K.scans));
  return all.filter((s) => s.updatedAt > since).sort((a, b) => b.ts - a.ts);
}
export const saveThumb = (id: string, dataUrl: string) => kvSet(K.thumb(id), dataUrl, 7 * 86400);
export const getThumb = (id: string) => kvGet<string>(K.thumb(id));
export async function resetSession() {
  await kvDel(K.scans);
}
