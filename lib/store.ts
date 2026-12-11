import { Redis } from "@upstash/redis";

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const redis = url && token ? new Redis({ url, token }) : null;
export const storeKind = redis ? "redis" : "memory";

type Mem = { kv: Map<string, { v: unknown; exp: number }>; h: Map<string, Map<string, unknown>> };
const g = globalThis as unknown as { __mem?: Mem };
const mem: Mem = (g.__mem ??= { kv: new Map(), h: new Map() });

export async function kvGet<T>(key: string): Promise<T | null> {
  if (redis) return ((await redis.get<T>(key)) ?? null) as T | null;
  const e = mem.kv.get(key);
  if (!e || (e.exp && e.exp < Date.now())) return null;
  return e.v as T;
}
export async function kvSet(key: string, v: unknown, ttlSec?: number) {
  if (redis) return void (await (ttlSec ? redis.set(key, v, { ex: ttlSec }) : redis.set(key, v)));
  mem.kv.set(key, { v, exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 });
}
export async function kvDel(key: string) {
  if (redis) return void (await redis.del(key));
  mem.kv.delete(key);
  mem.h.delete(key);
}
export async function hSet(key: string, field: string, v: unknown) {
  if (redis) return void (await redis.hset(key, { [field]: v }));
  if (!mem.h.has(key)) mem.h.set(key, new Map());
  mem.h.get(key)!.set(field, v);
}
export async function hGet<T>(key: string, field: string): Promise<T | null> {
  if (redis) return ((await redis.hget<T>(key, field)) ?? null) as T | null;
  return (mem.h.get(key)?.get(field) as T) ?? null;
}
export async function hDel(key: string, field: string) {
  if (redis) return void (await redis.hdel(key, field));
  mem.h.get(key)?.delete(field);
}
export async function hAll<T>(key: string): Promise<Record<string, T>> {
  if (redis) return ((await redis.hgetall<Record<string, T>>(key)) ?? {}) as Record<string, T>;
  return Object.fromEntries(mem.h.get(key) ?? []) as Record<string, T>;
}
