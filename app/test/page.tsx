"use client";
import { useState } from "react";

export default function TestPage() {
  const [out, setOut] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [img, setImg] = useState<string | null>(null);
  const [set, setSet] = useState("2026-27-topps-flagship");
  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    setImg(URL.createObjectURL(f));
    const fd = new FormData();
    fd.set("image", f);
    fd.set("set", set);
    fd.set("dry", "1");
    fd.set("price", "1");
    const r = await fetch("/api/identify", { method: "POST", body: fd });
    setOut(await r.json());
    setBusy(false);
  }
  const scan = (out as { scan?: { candidates: { key: string; player: string; setLabel: string; sectionName: string; number: string; score: number }[]; parallel: { name: string }; price?: { eur: number | null } } })?.scan;
  return (
    <main className="mx-auto max-w-2xl p-4 text-sm">
      <h1 className="mb-3 text-xl font-bold">Test identification</h1>
      <select className="mb-3 rounded bg-zinc-800 p-2" value={set} onChange={(e) => setSet(e.target.value)}>
        <option value="2026-27-topps-flagship">Box : Flagship 2026-27</option>
        <option value="2025-26-topps-stadium-club">Box : Stadium Club 2025-26</option>
      </select>
      <input className="block w-full rounded bg-zinc-800 p-3" type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0])} />
      {busy && <p className="mt-3">Analyse…</p>}
      {img && <img src={img} alt="" className="mt-3 max-h-64 rounded" />}
      {scan && (
        <div className="mt-3 space-y-2">
          <p className="text-base">
            Parallèle : <b>{scan.parallel.name}</b> — Prix : <b>{scan.price?.eur ?? "?"} €</b>
          </p>
          {scan.candidates.map((c, i) => (
            <div key={c.key} className="rounded bg-zinc-800 p-3">
              #{i + 1} <b>{c.player}</b> — {c.setLabel} · {c.sectionName} #{c.number} <span className="opacity-60">({c.score})</span>
            </div>
          ))}
        </div>
      )}
      <pre className="mt-3 overflow-auto rounded bg-zinc-900 p-3 text-xs">{out ? JSON.stringify(out, null, 2) : ""}</pre>
    </main>
  );
}
