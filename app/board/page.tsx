"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { computeStats, eur, fmt, parLabel, tier, TIER_TEXT } from "@/lib/stats";
import type { Scan, SessionConfig } from "@/lib/types";

export default function Board() {
  const [cfg, setCfg] = useState<SessionConfig | null>(null);
  const [scans, setScans] = useState<Record<string, Scan>>({});
  const [needPin, setNeedPin] = useState(false);
  const [pin, setPin] = useState("");
  const [hit, setHit] = useState<Scan | null>(null);
  const since = useRef(0);
  const seenHits = useRef(new Set<string>());
  const first = useRef(true);

  useEffect(() => {
    if (needPin) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = await fetch(`/api/session?since=${since.current}`);
        if (r.status === 401) return setNeedPin(true);
        const j = (await r.json()) as { config: SessionConfig; scans: Scan[] };
        setCfg(j.config);
        if (j.scans.length) {
          since.current = Math.max(...j.scans.map((s) => s.updatedAt));
          setScans((p) => ({ ...p, ...Object.fromEntries(j.scans.map((s) => [s.id, s])) }));
          for (const s of j.scans)
            if (eur(s) > 50 && !seenHits.current.has(s.id)) {
              seenHits.current.add(s.id);
              if (!first.current) {
                setHit(s);
                setTimeout(() => setHit(null), 4000);
              }
            }
        }
        first.current = false;
      } catch {}
      if (!stop) setTimeout(tick, 2000);
    };
    tick();
    return () => { stop = true; };
  }, [needPin]);

  if (needPin)
    return (
      <form className="flex h-dvh flex-col items-center justify-center gap-4" onSubmit={async (e) => { e.preventDefault(); const r = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) }); if (r.ok) setNeedPin(false); else setPin(""); }}>
        <div className="text-sm font-medium uppercase tracking-[0.3em] text-zinc-400">Rip Night</div>
        <input autoFocus type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Code PIN" className="rounded-lg bg-zinc-900 p-4 text-center text-2xl outline-none" />
      </form>
    );
  if (!cfg) return <div className="flex h-dvh items-center justify-center text-zinc-500">Chargement…</div>;

  const all = Object.values(scans).sort((a, b) => b.ts - a.ts);
  const st = computeStats(all, cfg);
  const last = all[0];
  const lead = [...st.people].sort((a, b) => b.total - a.total);
  const max = Math.max(1, ...lead.map((p) => p.total));
  return (
    <main className="grid h-dvh grid-cols-[1.1fr_1fr_1.2fr] gap-5 overflow-hidden bg-zinc-950 p-5 text-white">
      {/* dernier scan */}
      <section className="flex flex-col rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] p-5">
        <h2 className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Dernier scan</h2>
        {last ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
            <img key={last.id} src={`/api/thumb/${last.id}`} alt="" className="max-h-[48vh] rounded-lg shadow-2xl" />
            <div className="text-4xl font-semibold leading-tight">{last.card?.player ?? "Non reconnue"}{last.card?.rc && <span className="ml-2 rounded border border-white/30 px-2 align-middle text-base font-medium text-zinc-300">RC</span>}</div>
            <div className="text-zinc-400">{last.card?.setLabel} · {last.card?.sectionName} · <b className="text-white">{parLabel(last)}</b></div>
            <div className={`text-7xl font-semibold tabular-nums ${TIER_TEXT[tier(last.price?.eur)]}`}>{last.price ? (last.price.basis === "triage" ? "~0 €" : fmt(last.price.eur)) : last.needsConfirm ? "à confirmer" : "…"}</div>
            <div className="text-sm text-zinc-500">{last.who} · {cfg.boxes.find((b) => b.id === last.box)?.name}{last.price && last.price.basis !== "triage" ? ` · ${last.price.sold} ventes, ${last.price.asks} annonces` : ""}</div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-2xl text-zinc-600">En attente du premier scan…</div>
        )}
      </section>

      {/* leaderboard + box */}
      <section className="flex min-h-0 flex-col gap-5">
        <div className="rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Classement</h2>
            <div className="text-sm text-zinc-500">{st.count} cartes · total <b className="font-medium text-white">{fmt(st.total)}</b></div>
          </div>
          {lead.map((p, i) => (
            <div key={p.name} className="mt-4">
              <div className="flex items-baseline justify-between">
                <div className="text-2xl font-semibold">{p.name}</div>
                <div className="text-4xl font-semibold tabular-nums">{fmt(p.total)}</div>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-900"><div className={`h-full rounded-full ${i === 0 ? "bg-white" : "bg-zinc-600"}`} style={{ width: `${(p.total / max) * 100}%` }} /></div>
              <div className="mt-1 text-xs text-zinc-500">{p.count} cartes{p.best && eur(p.best) > 0 ? ` · meilleure : ${p.best.card?.player} ${fmt(eur(p.best))}` : ""}</div>
            </div>
          ))}
        </div>
        <div className="min-h-0 flex-1 rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] p-5">
          <h2 className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Par box</h2>
          {st.boxes.map((b) => (
            <div key={b.id} className="mt-4 flex items-center justify-between">
              <div>
                <div className="text-xl font-medium">{b.name}</div>
                <div className="text-xs text-zinc-500">{b.count} cartes{b.cost ? ` · achat ${fmt(b.cost)}` : ""}</div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-semibold tabular-nums">{fmt(b.total)}</div>
                {b.roi !== null && <div className={`text-sm font-medium ${b.roi >= 0 ? "text-emerald-400" : "text-red-400"}`}>{b.roi > 0 ? "+" : ""}{b.roi} %</div>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* mur des hits */}
      <section className="flex min-h-0 flex-col rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] p-5">
        <h2 className="text-sm font-medium uppercase tracking-[0.2em] text-zinc-500">Cartes à 10 € et plus</h2>
        <div className="mt-3 grid min-h-0 flex-1 auto-rows-min grid-cols-3 gap-3 overflow-y-auto">
          {st.hits.map((s) => (
            <div key={s.id} className={`rounded-lg border p-2 ${eur(s) > 50 ? "border-amber-200/60" : "border-white/10"}`}>
              <img src={`/api/thumb/${s.id}`} alt="" className="aspect-[5/7] w-full rounded-lg bg-zinc-900 object-cover" />
              <div className="mt-1 truncate text-sm font-medium">{s.card?.player}</div>
              <div className="truncate text-[11px] text-zinc-400">{parLabel(s)} · {s.who}</div>
              <div className={`text-xl font-semibold ${TIER_TEXT[tier(eur(s))]}`}>{fmt(eur(s))}</div>
            </div>
          ))}
          {!st.hits.length && <div className="col-span-3 py-10 text-center text-zinc-600">Aucune pour l&apos;instant.</div>}
        </div>
      </section>

      {hit && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 text-center">
          <div className="text-xl font-medium uppercase tracking-[0.3em] text-amber-200">Plus de 50 €</div>
          <div className="mt-8 text-6xl font-semibold">{hit.card?.player}</div>
          <div className="mt-2 text-2xl text-zinc-400">{parLabel(hit)} · {hit.who}</div>
          <div className="mt-8 text-9xl font-semibold tabular-nums text-amber-200">{fmt(eur(hit))}</div>
        </div>
      )}
    </main>
  );
}
