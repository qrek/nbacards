"use client";
/* eslint-disable @next/next/no-img-element */
import { computeStats, eur, fmt, parLabel, tier, TIER_TEXT } from "@/lib/stats";
import type { Scan, SessionConfig } from "@/lib/types";

export function toCsv(scans: Scan[], cfg: SessionConfig) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["heure", "qui", "box", "joueur", "set", "section", "numero", "RC", "parallele", "prix_eur", "prix_usd", "ventes", "annonces", "fiabilite", "corrections"]];
  for (const s of [...scans].sort((a, b) => a.ts - b.ts))
    rows.push([new Date(s.ts).toLocaleTimeString("fr-FR"), s.who, cfg.boxes.find((b) => b.id === s.box)?.name ?? s.box, s.card?.player ?? "", s.card?.setLabel ?? "", s.card?.sectionName ?? "", s.card?.number ?? "", s.card?.rc ? "RC" : "", parLabel(s), String(s.price?.eur ?? ""), String(s.price?.usd ?? ""), String(s.price?.sold ?? ""), String(s.price?.asks ?? ""), s.price?.reliability ?? "", s.corrections.map((c) => `${c.field}: ${c.from} -> ${c.to}`).join(" ; ")]);
  return rows.map((r) => r.map(esc).join(";")).join("\n");
}

export default function SessionView({ cfg, scans, onConfig, onPick, onReset }: { cfg: SessionConfig; scans: Scan[]; onConfig: (c: SessionConfig) => void; onPick: (id: string) => void; onReset: () => void }) {
  const st = computeStats(scans, cfg);
  const corrections = scans.flatMap((s) => s.corrections.map((c) => ({ ...c, s }))).sort((a, b) => b.ts - a.ts);
  const exportCsv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + toCsv(scans, cfg)], { type: "text/csv" }));
    a.download = `rip-night-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between">
        <h1 className="text-xl font-semibold">Session</h1>
        <div className="text-right">
          <div className="text-3xl font-semibold tabular-nums">{fmt(st.total)}</div>
          <div className="text-xs text-zinc-400">{st.count} cartes{st.cost > 0 ? ` · rentabilité ${Math.round((st.total / st.cost - 1) * 100)} %` : ""}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {st.people.map((p, i) => (
          <div key={p.name} className="rounded-lg bg-zinc-900/60 ring-1 ring-white/[0.06] p-3">
            <input defaultValue={p.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) onConfig({ ...cfg, people: cfg.people.map((x, j) => (j === i ? v : x)) }); }} className="w-full bg-transparent text-sm font-medium text-zinc-300 outline-none" />
            <div className="text-2xl font-semibold tabular-nums">{fmt(p.total)}</div>
            <div className="text-xs text-zinc-500">{p.count} cartes</div>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        {st.boxes.map((b) => (
          <div key={b.id} className="flex items-center gap-3 rounded-lg bg-zinc-900/60 ring-1 ring-white/[0.06] p-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{b.name}</div>
              <div className="text-xs text-zinc-500">{b.count} cartes</div>
            </div>
            <label className="text-xs text-zinc-400">
              Achat €
              <input type="number" inputMode="decimal" defaultValue={b.cost || ""} placeholder="0" onBlur={(e) => { const v = parseFloat(e.target.value.replace(",", ".")) || 0; if (v !== b.cost) onConfig({ ...cfg, boxes: cfg.boxes.map((x) => (x.id === b.id ? { ...x, cost: v } : x)) }); }} className="ml-2 w-20 rounded-xl bg-zinc-900 p-2 text-right text-base text-white outline-none" />
            </label>
            <div className="w-24 text-right">
              <div className="text-xl font-semibold tabular-nums">{fmt(b.total)}</div>
              {b.roi !== null && <div className={`text-xs font-medium ${b.roi >= 0 ? "text-emerald-400" : "text-red-400"}`}>{b.roi > 0 ? "+" : ""}{b.roi} %</div>}
            </div>
          </div>
        ))}
      </div>

      {st.top.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-zinc-400">Les 5 plus chères</h2>
          <div className="flex gap-2 overflow-x-auto">
            {st.top.map((s) => (
              <button key={s.id} onClick={() => onPick(s.id)} className="w-28 shrink-0 rounded-lg bg-zinc-900/60 ring-1 ring-white/[0.06] p-2 text-left">
                <img src={`/api/thumb/${s.id}`} alt="" className="mb-1 h-36 w-full rounded-lg bg-zinc-900 object-cover" />
                <div className="truncate text-xs font-medium">{s.card?.player}</div>
                <div className={`text-lg font-semibold ${TIER_TEXT[tier(eur(s))]}`}>{fmt(eur(s))}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-2 text-sm font-medium uppercase tracking-wide text-zinc-400">Toutes les cartes (par valeur)</h2>
        <div className="space-y-1">
          {st.sorted.map((s) => (
            <button key={s.id} onClick={() => onPick(s.id)} className="flex w-full items-center gap-2 rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] px-3 py-2 text-left">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{s.card?.player ?? "Non reconnue"} {s.needsConfirm && <span className="text-xs font-normal text-amber-200">à vérifier</span>}</div>
                <div className="truncate text-[11px] text-zinc-500">{s.card?.sectionName} · {parLabel(s)} · {s.who} · {cfg.boxes.find((b) => b.id === s.box)?.name}</div>
              </div>
              <div className={`font-semibold tabular-nums ${TIER_TEXT[tier(s.price?.eur)]}`}>{s.price ? (s.price.basis === "triage" ? "~0 €" : fmt(s.price.eur)) : "?"}</div>
            </button>
          ))}
          {!st.sorted.length && <div className="rounded-xl bg-zinc-900/60 ring-1 ring-white/[0.06] p-4 text-center text-sm text-zinc-500">Aucune carte scannée pour l&apos;instant.</div>}
        </div>
      </div>

      {corrections.length > 0 && (
        <details className="rounded-lg bg-zinc-900/60 ring-1 ring-white/[0.06] p-3 text-xs">
          <summary className="font-medium">Corrections ({corrections.length})</summary>
          {corrections.map((c, i) => (
            <div key={i} className="mt-1 text-zinc-400">{new Date(c.ts).toLocaleTimeString("fr-FR")} · {c.s.card?.player} · {c.field} : <span className="text-red-400">{c.from}</span> → <span className="text-emerald-400">{c.to}</span></div>
          ))}
        </details>
      )}

      <div className="flex gap-2">
        <button onClick={exportCsv} className="flex-1 rounded-lg bg-zinc-900 p-3 font-medium">Export CSV</button>
        <a href="/board" target="_blank" className="flex-1 rounded-lg bg-zinc-900 p-3 text-center font-medium">Écran TV</a>
        <button onClick={() => confirm("Effacer toute la session ?") && onReset()} className="rounded-lg bg-zinc-900 p-3 font-medium text-red-400">Effacer</button>
      </div>
    </div>
  );
}
