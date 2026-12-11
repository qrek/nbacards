"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { beep, cropRect, detectQuad, haptic, loadCv, sigDiff, signature, thumbOf, toJpeg, unlockAudio, warpCard, type Quad } from "@/lib/client/capture";
import { computeStats, eur, fmt, parLabel, tier, TIER_TEXT } from "@/lib/stats";
import type { ParallelOption, Scan, SessionConfig } from "@/lib/types";
import SessionView from "./SessionView";

type Item = { id: string; thumb?: string; status: "pending" | "done" | "error"; scan?: Scan; error?: string; ts: number };
type SearchHit = { key: string; player: string; setLabel: string; sectionName: string; number: string; rc: boolean };

const PILL_COLORS: Record<string, string> = {
  Aqua: "#22d3ee", Turquoise: "#2dd4bf", Yellow: "#facc15", Purple: "#a855f7", Blue: "#3b82f6", "Light Blue": "#7dd3fc", Green: "#22c55e", Gold: "#f59e0b",
  Orange: "#f97316", Black: "#52525b", Red: "#ef4444", Pink: "#f472b6", Gray: "#a1a1aa", "Rose Gold": "#fda4af", Wood: "#a16207", Platinum: "#e5e7eb",
};
const optKey = (o: ParallelOption) => `${o.name}|${o.serial ?? ""}`;
const optLabel = (o: ParallelOption) => o.name + (o.serial ? (o.serial === 1 ? " 1/1" : ` /${o.serial}`) : "");

export default function Scanner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [needPin, setNeedPin] = useState(false);
  const [pin, setPin] = useState("");
  const [cfg, setCfg] = useState<SessionConfig | null>(null);
  const [who, setWho] = useState("");
  const [box, setBox] = useState("");
  const [tab, setTab] = useState<"scan" | "session">("scan");
  const [auto, setAuto] = useState(true);
  const [torch, setTorch] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [items, setItems] = useState<Record<string, Item>>({});
  const [focus, setFocus] = useState<string | null>(null);
  const [expand, setExpand] = useState(false);
  const [hit, setHit] = useState<Scan | null>(null);
  const [quadView, setQuadView] = useState<{ pts: string; ok: boolean } | null>(null);
  const [cvState, setCvState] = useState<"off" | "loading" | "ready" | "failed">("off");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [flash, setFlash] = useState(false);
  const sinceRef = useRef(0);
  const whoRef = useRef(who), boxRef = useRef(box), cfgRef = useRef(cfg);
  whoRef.current = who; boxRef.current = box; cfgRef.current = cfg;
  const announced = useRef(new Set<string>());

  const api = useCallback(async (url: string, init?: RequestInit) => {
    const r = await fetch(url, init);
    if (r.status === 401) {
      setNeedPin(true);
      throw new Error("PIN");
    }
    return r;
  }, []);

  // ---------- session : chargement + synchro (autres téléphones) ----------
  const sync = useCallback(async () => {
    try {
      const r = await api(`/api/session?since=${sinceRef.current}`);
      const j = (await r.json()) as { config: SessionConfig; scans: Scan[]; now: number };
      setCfg(j.config);
      if (j.scans.length) {
        sinceRef.current = Math.max(...j.scans.map((s) => s.updatedAt));
        setItems((prev) => {
          const next = { ...prev };
          for (const s of j.scans) next[s.id] = { ...(next[s.id] ?? { id: s.id, ts: s.ts }), status: "done", scan: s, ts: s.ts };
          return next;
        });
      }
    } catch {}
  }, [api]);
  useEffect(() => {
    sync();
    const t = setInterval(sync, 4000);
    return () => clearInterval(t);
  }, [sync, needPin]);
  useEffect(() => {
    if (!cfg) return;
    setWho((w) => w || localStorage.getItem("rn-who") || cfg.people[0]);
    setBox((b) => b || localStorage.getItem("rn-box") || cfg.boxes[0].id);
  }, [cfg]);
  useEffect(() => { if (who) localStorage.setItem("rn-who", who); }, [who]);
  useEffect(() => { if (box) localStorage.setItem("rn-box", box); }, [box]);

  // ---------- caméra ----------
  useEffect(() => {
    let stream: MediaStream | null = null;
    let dead = false;
    if (needPin) return; // la vidéo n'est montée qu'après le PIN
    setCamError(null);
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("navigateur sans accès caméra (HTTPS requis)");
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
        if (dead) return stream.getTracks().forEach((t) => t.stop());
        const v = videoRef.current;
        if (!v) throw new Error("vidéo non prête, recharge la page");
        v.srcObject = stream;
        await v.play().catch(() => {});
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        try {
          const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean; focusMode?: string[] };
          setTorchOk(!!caps.torch);
          if (caps.focusMode?.includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] });
        } catch {}
      } catch (e) {
        setCamError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      dead = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [needPin]);
  const toggleTorch = async () => {
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorchOk(false);
    }
  };

  // ---------- envoi (file d'attente asynchrone : un scan ne bloque jamais le suivant) ----------
  const submit = useCallback(
    async (card: HTMLCanvasElement) => {
      const id = crypto.randomUUID();
      const thumb = thumbOf(card);
      setItems((p) => ({ ...p, [id]: { id, thumb, status: "pending", ts: Date.now() } }));
      setFocus(id);
      setExpand(false);
      setFlash(true);
      setTimeout(() => setFlash(false), 120);
      beep([1100], 0.05);
      haptic(15);
      try {
        const fd = new FormData();
        fd.set("image", await toJpeg(card), "card.jpg");
        fd.set("id", id);
        fd.set("who", whoRef.current);
        fd.set("box", boxRef.current);
        fd.set("thumb", thumb);
        const r = await api("/api/identify", { method: "POST", body: fd });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setItems((p) => ({ ...p, [id]: { ...p[id], status: "done", scan: j.scan } }));
      } catch (e) {
        setItems((p) => ({ ...p, [id]: { ...p[id], status: "error", error: String(e) } }));
      }
    },
    [api],
  );

  // zone visible de la vidéo (object-cover) et cadre guide, en pixels vidéo
  const guideRect = useCallback(() => {
    const v = videoRef.current!;
    const sw = v.clientWidth, sh = v.clientHeight, vw = v.videoWidth, vh = v.videoHeight;
    const scale = Math.max(sw / vw, sh / vh);
    const gw = Math.min(sw * 0.8, sh * 0.5 * (5 / 7) * 1.25), gh = gw * 1.4;
    const gx = (sw - gw) / 2, gy = sh * 0.4 - gh / 2;
    const ox = (vw - sw / scale) / 2, oy = (vh - sh / scale) / 2;
    return { video: { x: ox + gx / scale, y: oy + gy / scale, w: gw / scale, h: gh / scale }, screen: { x: gx, y: gy, w: gw, h: gh }, scale, ox, oy };
  }, []);

  const grabFull = () => {
    const v = videoRef.current!;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    return c;
  };

  const lastQuad = useRef<Quad | null>(null); // en pixels vidéo
  const manualCapture = async () => {
    unlockAudio();
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    const full = grabFull();
    const cv = (window as unknown as { cv?: { Mat?: unknown } }).cv;
    if (lastQuad.current && cv?.Mat) {
      try {
        return void submit(warpCard(cv, full, lastQuad.current));
      } catch {}
    }
    submit(cropRect(full, guideRect().video));
  };

  // ---------- scan auto : rectangle stable (~300 ms) + net => capture ----------
  useEffect(() => {
    if (!auto || tab !== "scan") {
      setQuadView(null);
      lastQuad.current = null;
      return;
    }
    let stop = false;
    let cv: ReturnType<typeof Object> | null = null;
    setCvState((s) => (s === "ready" ? s : "loading"));
    loadCv().then((c) => { cv = c; setCvState("ready"); }).catch(() => setCvState("failed"));
    const small = document.createElement("canvas");
    let stableSince = 0;
    let prev: Quad | null = null;
    let lastSig: number[] | null = null;
    let lastShot = 0;
    let sharpAvg = 0;
    const tick = () => {
      if (stop) return;
      const v = videoRef.current;
      if (cv && v && v.videoWidth && !document.hidden) {
        try {
          const k = 420 / Math.max(v.videoWidth, v.videoHeight);
          small.width = Math.round(v.videoWidth * k);
          small.height = Math.round(v.videoHeight * k);
          small.getContext("2d", { willReadFrequently: true })!.drawImage(v, 0, 0, small.width, small.height);
          const det = detectQuad(cv, small);
          const now = performance.now();
          if (det) {
            const q = det.quad.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad;
            const diag = Math.hypot(v.videoWidth, v.videoHeight);
            const moved = prev ? Math.max(...q.map((p, i) => Math.hypot(p.x - prev![i].x, p.y - prev![i].y))) / diag : 1;
            if (moved > 0.012) stableSince = now;
            prev = q;
            lastQuad.current = q;
            sharpAvg = sharpAvg ? sharpAvg * 0.7 + det.sharp * 0.3 : det.sharp;
            const stableMs = now - stableSince;
            const sharpOk = det.sharp > 90 || (det.sharp > sharpAvg * 0.85 && stableMs > 700);
            const g = guideRect();
            setQuadView({ pts: q.map((p) => `${(p.x - g.ox) * g.scale},${(p.y - g.oy) * g.scale}`).join(" "), ok: stableMs > 300 && sharpOk });
            if (stableMs > 300 && sharpOk && now - lastShot > 900) {
              const full = grabFull();
              const card = warpCard(cv, full, q);
              const sig = signature(card);
              if (!lastSig || sigDiff(sig, lastSig) > 14) {
                lastSig = sig;
                lastShot = now;
                submit(card);
              }
            }
          } else {
            prev = null;
            lastQuad.current = null;
            stableSince = now;
            setQuadView(null);
          }
        } catch {}
      }
      setTimeout(tick, 110);
    };
    tick();
    return () => { stop = true; };
  }, [auto, tab, submit, guideRect]);

  const onUpload = async (f?: File) => {
    if (!f) return;
    unlockAudio();
    const img = new Image();
    img.src = URL.createObjectURL(f);
    await img.decode();
    const full = document.createElement("canvas");
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    full.width = img.naturalWidth * k;
    full.height = img.naturalHeight * k;
    full.getContext("2d")!.drawImage(img, 0, 0, full.width, full.height);
    try {
      const cv = await Promise.race([loadCv(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
      const s = document.createElement("canvas");
      const ks = 480 / Math.max(full.width, full.height);
      s.width = full.width * ks;
      s.height = full.height * ks;
      s.getContext("2d")!.drawImage(full, 0, 0, s.width, s.height);
      const det = detectQuad(cv, s);
      if (det) return void submit(warpCard(cv, full, det.quad.map((p) => ({ x: p.x / ks, y: p.y / ks })) as Quad));
    } catch {}
    submit(cropRect(full, { x: 0, y: 0, w: full.width, h: full.height }));
  };

  // ---------- résultats ----------
  const list = useMemo(() => Object.values(items).sort((a, b) => b.ts - a.ts), [items]);
  const scans = useMemo(() => list.filter((i) => i.scan).map((i) => i.scan!), [list]);
  const cur = (focus && items[focus]) || list[0] || null;
  const curScan = cur?.scan;

  useEffect(() => {
    for (const it of list) {
      const s = it.scan;
      if (!s || !s.price || announced.current.has(s.id + s.updatedAt)) continue;
      const first = !announced.current.has(s.id);
      announced.current.add(s.id + s.updatedAt);
      announced.current.add(s.id);
      if (Date.now() - s.updatedAt > 15000) continue;
      const v = eur(s);
      if (v > 50) {
        setHit(s);
        beep([660, 880, 1320, 1760], 0.12);
        haptic([80, 60, 80, 60, 200]);
        setTimeout(() => setHit(null), 2600);
      } else if (first && it.id === focus) beep(v >= 10 ? [880, 1320] : v >= 1 ? [700] : [300], 0.06);
    }
  }, [list, focus]);

  const patch = async (id: string, body: Record<string, unknown>) => {
    haptic(10);
    setItems((p) => ({ ...p, [id]: { ...p[id], status: "pending" } }));
    try {
      const r = await api("/api/scan", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...body }) });
      const j = await r.json();
      setItems((p) => ({ ...p, [id]: { ...p[id], status: "done", scan: j.scan ?? p[id].scan } }));
    } catch {
      setItems((p) => ({ ...p, [id]: { ...p[id], status: "done" } }));
    }
    setSearch("");
    setHits([]);
  };
  const remove = async (id: string) => {
    setItems((p) => { const n = { ...p }; delete n[id]; return n; });
    setFocus(null);
    api(`/api/scan?id=${id}`, { method: "DELETE" }).catch(() => {});
  };
  useEffect(() => {
    if (search.trim().length < 2) return setHits([]);
    const t = setTimeout(async () => {
      try {
        const r = await api(`/api/search?q=${encodeURIComponent(search)}`);
        setHits((await r.json()).results);
      } catch {}
    }, 180);
    return () => clearTimeout(t);
  }, [search, api]);

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) });
    if (r.ok) { setNeedPin(false); setPin(""); sync(); } else setPin("");
  };

  if (needPin)
    return (
      <form onSubmit={submitPin} className="flex h-dvh flex-col items-center justify-center gap-4 p-6">
        <div className="text-3xl font-black">RIP NIGHT 🔥</div>
        <input autoFocus inputMode="numeric" type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Code PIN" className="w-56 rounded-2xl bg-zinc-800 p-4 text-center text-2xl tracking-widest outline-none" />
        <button className="w-56 rounded-2xl bg-amber-400 p-4 text-lg font-bold text-black">Entrer</button>
      </form>
    );

  const stats = cfg ? computeStats(scans, cfg) : null;
  const showConfirm = !!curScan && (curScan.needsConfirm || expand);
  const g = quadView;
  const t = curScan ? tier(curScan.price?.eur) : "none";

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-black text-white" onPointerDown={unlockAudio}>
      <label id="haptic-label" className="pointer-events-none absolute -left-96 opacity-0"><input type="checkbox" {...({ switch: "" } as object)} /></label>
      <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" />
      {flash && <div className="absolute inset-0 bg-white/40" />}
      {tab === "scan" && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full">
          {g ? <polygon points={g.pts} fill="none" stroke={g.ok ? "#34d399" : "#fbbf24"} strokeWidth={4} strokeLinejoin="round" /> : <GuideFrame rect={videoRef.current?.videoWidth ? guideRect().screen : null} />}
        </svg>
      )}
      {camError && tab === "scan" && (
        <div className="absolute inset-x-6 top-1/3 rounded-2xl bg-zinc-900/90 p-4 text-center text-sm">Caméra indisponible ({camError}). Autorise la caméra dans Safari, ou utilise le bouton 🖼 pour envoyer une photo.</div>
      )}

      {/* barre du haut : qui ouvre / quelle box */}
      <div className="absolute inset-x-0 top-0 space-y-2 bg-gradient-to-b from-black/80 to-transparent px-3 pb-6 pt-[max(env(safe-area-inset-top),10px)]">
        <div className="flex gap-2">
          {cfg?.people.map((p) => (
            <button key={p} onClick={() => setWho(p)} className={`flex-1 truncate rounded-full px-3 py-2.5 text-sm font-bold ${who === p ? "bg-white text-black" : "bg-white/15"}`}>{p}</button>
          ))}
          {torchOk && <button onClick={toggleTorch} className={`rounded-full px-4 py-2.5 text-sm ${torch ? "bg-amber-300 text-black" : "bg-white/15"}`}>🔦</button>}
          <button onClick={() => setAuto(!auto)} className={`rounded-full px-3 py-2.5 text-sm font-bold ${auto ? "bg-emerald-400 text-black" : "bg-white/15"}`}>{auto ? (cvState === "ready" ? "AUTO" : cvState === "failed" ? "AUTO ✗" : "AUTO…") : "MANUEL"}</button>
        </div>
        <div className="flex gap-2">
          {cfg?.boxes.map((b) => (
            <button key={b.id} onClick={() => setBox(b.id)} className={`flex-1 truncate rounded-full px-2 py-2 text-xs font-bold ${box === b.id ? "bg-amber-400 text-black" : "bg-white/15"}`}>{b.name}</button>
          ))}
        </div>
      </div>

      {tab === "session" && cfg && stats && (
        <div className="absolute inset-0 overflow-y-auto bg-zinc-950 px-3 pb-28 pt-[max(env(safe-area-inset-top),10px)]">
          <SessionView cfg={cfg} scans={scans} onConfig={async (c) => { setCfg(c); await api("/api/session", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(c) }); }} onPick={(id) => { setFocus(id); setExpand(true); setTab("scan"); }} onReset={async () => { await api("/api/session", { method: "DELETE" }); setItems({}); sinceRef.current = 0; }} />
        </div>
      )}

      {/* bas : résultat + file + boutons */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/90 to-transparent px-3 pb-[max(env(safe-area-inset-bottom),10px)] pt-8">
        {tab === "scan" && cur && (
          <div className={`mb-2 rounded-3xl border bg-zinc-900/95 p-3 ${t === "gold" ? "border-amber-400" : t === "green" ? "border-emerald-500" : "border-white/10"}`}>
            <div className="flex items-center gap-3" onClick={() => curScan && setExpand(!expand)}>
              {cur.thumb ? <img src={cur.thumb} alt="" className="h-24 w-[68px] rounded-lg object-cover" /> : <img src={`/api/thumb/${cur.id}`} alt="" className="h-24 w-[68px] rounded-lg bg-zinc-800 object-cover" />}
              <div className="min-w-0 flex-1">
                {cur.status === "pending" && !curScan ? (
                  <div className="animate-pulse text-lg text-zinc-400">Analyse…</div>
                ) : cur.status === "error" ? (
                  <div className="text-sm text-red-400">Erreur : {cur.error}</div>
                ) : curScan?.card ? (
                  <>
                    <div className="truncate text-xl font-black leading-tight">{curScan.card.player}{curScan.card.rc && <span className="ml-1.5 rounded bg-red-500 px-1 align-middle text-[10px]">RC</span>}</div>
                    <div className="truncate text-xs text-zinc-400">{curScan.card.setLabel} · {curScan.card.sectionName} #{curScan.card.number}</div>
                    <div className="mt-0.5 truncate text-sm font-bold" style={{ color: PILL_COLORS[curScan.parallel.color ?? ""] ?? (curScan.parallel.name === "Base" ? "#a1a1aa" : "#fff") }}>{parLabel(curScan)}</div>
                    {curScan.needsConfirm && <div className="text-xs font-bold text-amber-300">À confirmer ↓</div>}
                  </>
                ) : (
                  <div className="text-base text-amber-300">Carte non reconnue — cherche le joueur ↓</div>
                )}
              </div>
              {curScan && (
                <div className="text-right">
                  <div className={`text-3xl font-black tabular-nums ${cur.status === "pending" ? "animate-pulse" : ""} ${TIER_TEXT[t]}`}>{curScan.price ? (curScan.price.basis === "triage" ? "~0 €" : fmt(curScan.price.eur)) : "…"}</div>
                  {curScan.price && curScan.price.basis !== "triage" && (
                    <div className={`text-[11px] ${curScan.price.reliability === "high" ? "text-emerald-400" : curScan.price.reliability === "medium" ? "text-zinc-300" : "text-zinc-500"}`}>
                      {curScan.price.usd != null ? `$${curScan.price.usd} · ` : ""}{curScan.price.sold} vente{curScan.price.sold > 1 ? "s" : ""}{curScan.price.asks ? ` · ${curScan.price.asks} annonces` : ""}
                    </div>
                  )}
                  {curScan.price?.basis === "triage" && <div className="text-[11px] text-zinc-500">base</div>}
                </div>
              )}
            </div>
            {showConfirm && curScan && (
              <div className="mt-3 space-y-2">
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {curScan.parallelOptions.map((o) => {
                    const on = optKey(o) === optKey(curScan.parallel);
                    return (
                      <button key={optKey(o)} onClick={() => patch(cur.id, { parallel: { name: o.name, serial: o.serial } })} className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2.5 text-sm font-bold ${on ? "bg-white text-black" : "bg-zinc-800"}`}>
                        <span className="h-3 w-3 rounded-full border border-white/30" style={{ background: PILL_COLORS[o.color ?? ""] ?? (o.name === "Base" ? "#3f3f46" : "linear-gradient(135deg,#f0abfc,#67e8f9,#fde68a)") }} />
                        {optLabel(o)}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {curScan.candidates.map((c) => (
                    <button key={c.key} onClick={() => patch(cur.id, { cardKey: c.key })} className={`rounded-2xl p-2.5 text-left ${c.key === curScan.card?.key ? "bg-white text-black" : "bg-zinc-800"}`}>
                      <div className="truncate text-sm font-black">{c.player}</div>
                      <div className="truncate text-[11px] opacity-70">{c.sectionName}</div>
                      <div className="truncate text-[10px] opacity-50">{c.setLabel.replace("Topps ", "")}</div>
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Autre joueur… (3 lettres)" className="min-w-0 flex-1 rounded-2xl bg-zinc-800 px-4 py-3 text-base outline-none" autoCapitalize="none" autoCorrect="off" />
                  {curScan.needsConfirm && curScan.card && <button onClick={() => patch(cur.id, {})} className="rounded-2xl bg-emerald-400 px-5 font-black text-black">OK ✓</button>}
                  <button onClick={() => remove(cur.id)} className="rounded-2xl bg-zinc-800 px-4 text-red-400">🗑</button>
                </div>
                {hits.length > 0 && (
                  <div className="max-h-44 space-y-1 overflow-y-auto">
                    {hits.map((h) => (
                      <button key={h.key} onClick={() => patch(cur.id, { cardKey: h.key })} className="block w-full truncate rounded-xl bg-zinc-800 px-3 py-2.5 text-left text-sm">
                        <b>{h.player}</b>{h.rc ? " RC" : ""} <span className="opacity-60">· {h.sectionName} #{h.number} · {h.setLabel.replace("Topps ", "")}</span>
                      </button>
                    ))}
                  </div>
                )}
                {curScan.price && (
                  <div className="flex gap-2 text-xs">
                    <a href={curScan.price.links.ebay} target="_blank" rel="noreferrer" className="flex-1 rounded-xl bg-zinc-800 py-2 text-center">eBay ventes terminées ↗</a>
                    <a href={curScan.price.links.p130} target="_blank" rel="noreferrer" className="flex-1 rounded-xl bg-zinc-800 py-2 text-center">130point ↗</a>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {tab === "scan" && list.length > 1 && !showConfirm && (
          <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1">
            {list.slice(0, 30).map((it) => {
              const tt = tier(it.scan?.price?.eur);
              return (
                <button key={it.id} onClick={() => { setFocus(it.id); setExpand(false); }} className={`relative shrink-0 overflow-hidden rounded-lg border-2 ${it.id === cur?.id ? "border-white" : it.scan?.needsConfirm ? "border-amber-400" : "border-transparent"}`}>
                  <img src={it.thumb ?? `/api/thumb/${it.id}`} alt="" className="h-14 w-10 bg-zinc-800 object-cover" />
                  <span className={`absolute inset-x-0 bottom-0 bg-black/75 text-center text-[9px] font-bold ${TIER_TEXT[tt]}`}>{it.status === "pending" && !it.scan ? "…" : it.scan?.price ? (it.scan.price.basis === "triage" ? "0" : fmt(it.scan.price.eur).replace(" €", "€")) : "?"}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <label className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-2xl">
            🖼<input type="file" accept="image/*" className="hidden" onChange={(e) => { onUpload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {tab === "scan" ? (
            <button onClick={manualCapture} aria-label="Capturer" className="h-[72px] w-[72px] rounded-full border-4 border-white bg-white/30 active:bg-white" />
          ) : (
            <button onClick={() => setTab("scan")} className="h-[72px] rounded-full bg-white px-8 text-lg font-black text-black">📷 Scanner</button>
          )}
          <button onClick={() => setTab(tab === "scan" ? "session" : "scan")} className="flex h-14 min-w-14 flex-col items-center justify-center rounded-full bg-white/15 px-3 text-xs font-bold leading-tight">
            <span>{stats ? fmt(stats.total) : "…"}</span>
            <span className="opacity-60">{scans.length} cartes</span>
          </button>
        </div>
      </div>

      {hit && (
        <div className="hit-overlay absolute inset-0 z-50 flex flex-col items-center justify-center bg-amber-400 text-black" onClick={() => setHit(null)}>
          <div className="hit-pop text-7xl font-black">HIT 🔥</div>
          <div className="mt-4 px-6 text-center text-3xl font-black">{hit.card?.player}</div>
          <div className="text-lg font-bold">{parLabel(hit)}</div>
          <div className="mt-3 text-6xl font-black tabular-nums">{fmt(eur(hit))}</div>
        </div>
      )}
    </div>
  );
}

function GuideFrame({ rect }: { rect: { x: number; y: number; w: number; h: number } | null }) {
  if (!rect) return null;
  return <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} rx={14} fill="none" stroke="rgba(255,255,255,.55)" strokeWidth={2} strokeDasharray="10 8" />;
}
