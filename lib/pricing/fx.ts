import { kvGet, kvSet } from "../store";

const FALLBACK = 0.86;
let local: { rate: number; ts: number } | null = null;

/** Taux USD→EUR du jour (frankfurter.app), cache 24 h. */
export async function usdToEur(): Promise<number> {
  if (local && Date.now() - local.ts < 864e5) return local.rate;
  const cached = await kvGet<number>("fx:usd-eur").catch(() => null);
  if (cached) return (local = { rate: cached, ts: Date.now() }).rate;
  try {
    const r = await fetch("https://api.frankfurter.app/latest?from=USD&to=EUR", { signal: AbortSignal.timeout(3000) });
    const rate = (await r.json())?.rates?.EUR;
    if (typeof rate === "number" && rate > 0.5 && rate < 1.5) {
      local = { rate, ts: Date.now() };
      await kvSet("fx:usd-eur", rate, 86400).catch(() => {});
      return rate;
    }
  } catch {}
  return FALLBACK;
}
