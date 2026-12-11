import { Redis } from "@upstash/redis";

// Stockage partagé : Upstash Redis si configuré, sinon table Supabase (rip_night_kv), sinon mémoire du serveur.
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const redis = url && token ? new Redis({ url, token }) : null;

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_KEY;
const SB_SECRET = process.env.SUPABASE_RIP_SECRET;
const sb = !redis && SB_URL && SB_KEY && SB_SECRET ? `${SB_URL}/rest/v1/rip_night_kv` : null;
export const storeKind = redis ? "redis" : sb ? "supabase" : "memory";

async function sbReq(method: string, query: string, body?: unknown, prefer?: string): Promise<unknown> {
  const r = await fetch(`${sb}${query}`, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
    headers: {
      apikey: SB_KEY!,
      authorization: `Bearer ${SB_KEY}`,
      "x-rip-secret": SB_SECRET!,
      "content-type": "application/json",
      ...(prefer ? { prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Supabase ${method} HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return method === "GET" ? r.json() : null;
}
const q = encodeURIComponent;
type Row = { f: string; v: unknown; exp: string | null };
const sbUpsert = (k: string, f: string, v: unknown, ttlSec?: number) =>
  sbReq("POST", "?on_conflict=k,f", { k, f, v, exp: ttlSec ? new Date(Date.now() + ttlSec * 1000).toISOString() : null }, "resolution=merge-duplicates,return=minimal");
async function sbOne<T>(k: string, f: string): Promise<T | null> {
  const rows = (await sbReq("GET", `?k=eq.${q(k)}&f=eq.${q(f)}&select=f,v,exp`)) as Row[];
  const row = rows[0];
  if (!row || (row.exp && Date.parse(row.exp) < Date.now())) return null;
  return row.v as T;
}

// Les écrans relisent toute la session toutes les 2 s : un compteur de version évite de retélécharger
// tous les scans quand rien n'a changé (un seul petit appel au lieu de la liste complète).
const VER = "__ver";
const hCache = new Map<string, { ver: number; data: Record<string, unknown> }>();
const bump = (k: string) => sbUpsert(k, VER, Date.now());

type Mem = { kv: Map<string, { v: unknown; exp: number }>; h: Map<string, Map<string, unknown>> };
const g = globalThis as unknown as { __mem?: Mem };
const mem: Mem = (g.__mem ??= { kv: new Map(), h: new Map() });

export async function kvGet<T>(key: string): Promise<T | null> {
  if (redis) return ((await redis.get<T>(key)) ?? null) as T | null;
  if (sb) return sbOne<T>(key, "");
  const e = mem.kv.get(key);
  if (!e || (e.exp && e.exp < Date.now())) return null;
  return e.v as T;
}
export async function kvSet(key: string, v: unknown, ttlSec?: number) {
  if (redis) return void (await (ttlSec ? redis.set(key, v, { ex: ttlSec }) : redis.set(key, v)));
  if (sb) return void (await sbUpsert(key, "", v, ttlSec));
  mem.kv.set(key, { v, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
}
export async function kvDel(key: string) {
  if (redis) return void (await redis.del(key));
  if (sb) return void (await sbReq("DELETE", `?k=eq.${q(key)}`));
  mem.kv.delete(key);
  mem.h.delete(key);
}
export async function hSet(key: string, field: string, v: unknown) {
  if (redis) return void (await redis.hset(key, { [field]: v }));
  if (sb) {
    await sbUpsert(key, field, v);
    return void (await bump(key));
  }
  if (!mem.h.has(key)) mem.h.set(key, new Map());
  mem.h.get(key)!.set(field, v);
}
export async function hGet<T>(key: string, field: string): Promise<T | null> {
  if (redis) return ((await redis.hget<T>(key, field)) ?? null) as T | null;
  if (sb) return sbOne<T>(key, field);
  return (mem.h.get(key)?.get(field) as T) ?? null;
}
export async function hDel(key: string, field: string) {
  if (redis) return void (await redis.hdel(key, field));
  if (sb) {
    await sbReq("DELETE", `?k=eq.${q(key)}&f=eq.${q(field)}`);
    return void (await bump(key));
  }
  mem.h.get(key)?.delete(field);
}
export async function hAll<T>(key: string): Promise<Record<string, T>> {
  if (redis) return ((await redis.hgetall<Record<string, T>>(key)) ?? {}) as Record<string, T>;
  if (sb) {
    const ver = await sbOne<number>(key, VER);
    const c = hCache.get(key);
    if (ver && c && c.ver === ver) return c.data as Record<string, T>;
    const rows = (await sbReq("GET", `?k=eq.${q(key)}&select=f,v&limit=5000`)) as Row[];
    const data = Object.fromEntries(rows.filter((r) => r.f !== VER).map((r) => [r.f, r.v]));
    if (ver) hCache.set(key, { ver, data });
    return data as Record<string, T>;
  }
  return Object.fromEntries(mem.h.get(key) ?? []) as Record<string, T>;
}
