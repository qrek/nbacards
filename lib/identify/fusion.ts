import { BASE_OPTION, findPlayer, norm, parallelOptions, resolveSection, resolveSet, setLabel, SET_IDS, type Entry } from "../checklist";
import type { CardCandidate, EngineResult, Identification, ParallelOption, SetId } from "../types";

export type FusionHint = { boxSetId?: SetId | null; borderColor?: string | null };

const COLOR_ALIASES: Record<string, string[]> = {
  aqua: ["aqua", "teal", "cyan", "turquoise"],
  turquoise: ["turquoise", "teal", "aqua", "cyan"],
  "light blue": ["light blue", "sky blue", "baby blue"],
  blue: ["blue", "navy"],
  gold: ["gold", "golden"],
  yellow: ["yellow"],
  gray: ["gray", "grey", "silver"],
  "rose gold": ["rose gold"],
  wood: ["wood", "brown", "woodgrain"],
};
function colorMatches(optionColor: string | null, seen?: string | null) {
  if (!optionColor || !seen) return false;
  const oc = optionColor.toLowerCase();
  const s = seen.toLowerCase();
  return (COLOR_ALIASES[oc] ?? [oc]).some((a) => s.includes(a));
}

function toCandidate(e: Entry, score: number, engine: string | null, flags: { auto?: boolean; relic?: boolean; externalId?: string }): CardCandidate {
  return {
    key: e.key,
    inChecklist: true,
    setId: e.setId,
    setLabel: setLabel(e.setId),
    sectionId: e.sectionId,
    sectionName: e.sectionName,
    sectionType: e.sectionType,
    number: e.number,
    player: e.player,
    team: e.team,
    rc: e.rc,
    isAuto: e.sectionType === "auto" || !!flags.auto,
    isRelic: e.sectionType === "relic" || !!flags.relic,
    score,
    engines: engine ? [engine] : [],
    externalId: flags.externalId,
  };
}

function matchOption(options: ParallelOption[], guess: string): ParallelOption | null {
  const g = norm(guess).replace(/\bparallel\b/g, "").trim();
  if (!g || g === "base" || g === "none") return options[0];
  const gt = new Set(g.split(" "));
  let best: ParallelOption | null = null;
  let bestScore = 0;
  for (const o of options.slice(1)) {
    const ot = norm(o.name).split(" ");
    const inter = ot.filter((t) => gt.has(t)).length;
    const j = inter / (ot.length + gt.size - inter);
    const s = norm(o.name) === g ? 2 : j;
    if (s > bestScore) [best, bestScore] = [o, s];
  }
  return bestScore >= 0.6 ? best : null;
}

export function fuse(results: EngineResult[], hint: FusionHint = {}): Identification {
  const t0 = Date.now();
  const merged = new Map<string, CardCandidate & { perEngine: Record<string, number> }>();
  const add = (c: CardCandidate, engine: string | null, score: number) => {
    const cur = merged.get(c.key);
    const eng = engine ?? "_alt";
    if (!cur) merged.set(c.key, { ...c, perEngine: { [eng]: score } });
    else {
      cur.perEngine[eng] = Math.max(cur.perEngine[eng] ?? 0, score);
      if (engine && !cur.engines.includes(engine)) cur.engines.push(engine);
      cur.externalId ??= c.externalId;
    }
  };

  for (const r of results) {
    if (!r.ok) continue;
    for (const c of r.candidates) {
      if (!c.player) continue;
      let engineSet = resolveSet(c.set, c.year);
      // La box sélectionnée fait foi : un LLM qui annonce l'autre set alors que le joueur est dans le set de la box se trompe de produit.
      if (hint.boxSetId && engineSet && engineSet !== hint.boxSetId && r.engine.startsWith("llm") && findPlayer(hint.boxSetId, c.player).some((h) => h.sim === 1)) engineSet = hint.boxSetId;
      const trySets: SetId[] = engineSet ? [engineSet] : hint.boxSetId ? [hint.boxSetId, ...SET_IDS.filter((s) => s !== hint.boxSetId)] : SET_IDS;
      let found = false;
      for (const s of trySets) {
        const hits = findPlayer(s, c.player);
        if (!hits.length) continue;
        found = true;
        const sec = engineSet ? resolveSection(s, c.subset) : null;
        const ranked = hits
          .map(({ entry, sim }) => {
            const secMatch = sec ? entry.sectionId === sec.id : entry.sectionType === "base";
            let score = c.confidence * sim;
            if (!engineSet) score *= 0.6; // le moteur a répondu hors checklist
            if (hint.boxSetId && s !== hint.boxSetId) score *= 0.75;
            if (!secMatch) score *= sec ? 0.45 : 0.7;
            if (!entry.inMega) score *= 0.85;
            return { entry, score, secMatch };
          })
          .sort((a, b) => b.score - a.score);
        ranked.forEach((h, i) =>
          add(toCandidate(h.entry, h.score, i === 0 ? r.engine : null, { auto: i === 0 && c.isAuto, relic: i === 0 && c.isRelic, externalId: h.secMatch && engineSet ? c.externalId : undefined }), i === 0 ? r.engine : null, h.score),
        );
        break;
      }
      if (!found) {
        const key = `off|${norm(c.player)}|${norm(c.set ?? "")}|${norm(c.subset ?? "")}|${c.cardNumber ?? ""}`;
        add(
          {
            key, inChecklist: false, setId: null, setLabel: `${c.year ?? ""} ${c.set ?? "?"}`.trim(), sectionId: null, sectionName: c.subset ?? "?", sectionType: "unknown",
            number: c.cardNumber ?? "", player: c.player, team: "", rc: !!c.isRookie, isAuto: !!c.isAuto, isRelic: !!c.isRelic, score: 0, engines: [r.engine], externalId: c.externalId,
          },
          r.engine,
          c.confidence * 0.5,
        );
      }
    }
  }

  // Le nom imprimé lu par le LLM (présent tel quel dans la checklist) prime sur la reco visuelle en cas de désaccord.
  const llmNames = new Set<string>();
  for (const m of merged.values()) if (m.inChecklist && m.engines.some((e) => e.startsWith("llm"))) llmNames.add(norm(m.player));
  if (llmNames.size)
    for (const m of merged.values())
      if (!llmNames.has(norm(m.player))) for (const k of Object.keys(m.perEngine)) m.perEngine[k] *= 0.6;

  const candidates: CardCandidate[] = [...merged.values()]
    .map(({ perEngine, ...c }) => {
      const vals = Object.entries(perEngine);
      const real = vals.filter(([k]) => k !== "_alt").map(([, v]) => v);
      const score = real.length ? 1 - real.reduce((a, v) => a * (1 - v), 1) : Math.max(...vals.map(([, v]) => v));
      return { ...c, score: Math.round(Math.min(0.99, score) * 100) / 100 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const best = candidates[0] ?? null;

  // ---------- parallèle ----------
  const tops = results.filter((r) => r.ok && r.candidates[0]).map((r) => ({ engine: r.engine, c: r.candidates[0] }));
  const serialRaw = tops.map((t) => t.c.serial).find((s) => s && /\d+\s*\/\s*\d+/.test(s)) ?? null;
  const denom = serialRaw ? parseInt(serialRaw.split("/")[1].replace(/\D/g, ""), 10) : null;
  const seenColor = tops.map((t) => t.c.borderColor).find(Boolean) ?? hint.borderColor ?? null;
  const seenFinish = tops.map((t) => t.c.finish).find(Boolean) ?? null;
  const guesses = tops.flatMap((t) => (t.c.parallelGuesses ?? []).map((g) => ({ ...g, engine: t.engine }))).sort((a, b) => Number(b.engine.startsWith("llm")) - Number(a.engine.startsWith("llm")) || b.confidence - a.confidence);

  let options: ParallelOption[] = [BASE_OPTION];
  let parallel = BASE_OPTION;
  let pConf = 0.5;
  if (best?.setId && best.sectionId) {
    options = parallelOptions(best.setId, best.sectionId, true);
    const pickByLook = (pool: ParallelOption[]) =>
      pool.find((o) => guesses.some((g) => matchOption([BASE_OPTION, o], g.name) === o)) ??
      pool.find((o) => colorMatches(o.color, seenColor) && (!seenFinish || !o.finish || o.finish.includes(seenFinish.toLowerCase()))) ??
      pool.find((o) => colorMatches(o.color, seenColor)) ??
      null;
    if (denom) {
      // une numérotation lue prime sur tout
      let pool = options.filter((o) => o.serial === denom);
      if (!pool.length) pool = parallelOptions(best.setId, best.sectionId, false).filter((o) => o.serial === denom);
      if (pool.length === 1) [parallel, pConf] = [pool[0], 0.95];
      else if (pool.length > 1) {
        const p = pickByLook(pool);
        [parallel, pConf] = p ? [p, 0.88] : [pool.find((o) => o.megaExclusive) ?? pool[0], 0.65];
      } else pConf = 0.5;
      if (!options.includes(parallel)) options = [...options, parallel];
    } else {
      // Avis de chaque moteur, ramené aux parallèles possibles en Mega ("Base" = options[0]).
      const per = tops.map((t) => {
        const gs = t.c.parallelGuesses ?? [];
        let opt: ParallelOption | null = null;
        for (const g of gs) if ((opt = matchOption(options, g.name))) break;
        return { llm: t.engine.startsWith("llm"), said: gs.length > 0, opt, conf: gs[0]?.confidence ?? 0 };
      });
      const llmDown = results.some((r) => r.engine.startsWith("llm") && !r.candidates?.length);
      const llm = per.find((x) => x.llm);
      const vis = per.find((x) => !x.llm);
      const llmOpt = llm?.said ? llm.opt : null; // null = pas d'avis exploitable
      const visOpt = vis ? (vis.said ? vis.opt : options[0]) : null; // CardSight sans suggestion = base
      if (llm && vis) {
        if (llmOpt && visOpt && llmOpt === visOpt) [parallel, pConf] = [llmOpt, llmOpt === options[0] ? 0.92 : 0.95];
        else if (llmOpt && llmOpt !== options[0]) [parallel, pConf] = [llmOpt, 0.7]; // le LLM voit un parallèle précis
        else if (visOpt && visOpt !== options[0]) [parallel, pConf] = [visOpt, 0.6]; // un moteur voit un parallèle, l'autre dit base
        else if (llmOpt === options[0]) pConf = vis.said ? 0.6 : 0.9; // suggestion visuelle hors Mega => doute
        else pConf = 0.55;
      } else if (llm) {
        if (llmOpt) [parallel, pConf] = [llmOpt, llmOpt === options[0] ? 0.82 : 0.7];
      } else if (vis) {
        if (vis.said && vis.opt && vis.opt !== options[0]) [parallel, pConf] = [vis.opt, Math.min(0.7, vis.conf)]; // un seul moteur qui annonce un parallèle = à confirmer
        else pConf = vis.said ? 0.55 : llmDown ? 0.75 : 0.85; // LLM en panne : on ne valide pas un parallèle à l'aveugle
      }
      if (parallel === options[0] && pConf < 0.8 && seenColor) {
        const byColor = options.slice(1).filter((o) => colorMatches(o.color, seenColor));
        if (byColor.length && !/white|blanc|none|aucun/i.test(seenColor)) parallel = byColor.find((o) => !o.serial) ?? byColor[0];
      }
    }
  }

  const cardScore = best?.score ?? 0;
  const confidence = Math.round(Math.min(cardScore, pConf) * 100) / 100;
  return {
    best,
    candidates,
    parallel,
    parallelConfidence: Math.round(pConf * 100) / 100,
    parallelOptions: options,
    serial: serialRaw,
    confidence,
    needsConfirm: !best || !best.inChecklist || confidence < 0.8,
    engines: results.map((r) => ({ engine: r.engine, ok: r.ok, ms: r.ms, error: r.error, top: r.candidates[0] ? `${r.candidates[0].player} · ${r.candidates[0].set ?? ""} · ${r.candidates[0].subset ?? ""} · ${(r.candidates[0].parallelGuesses ?? []).map((p) => p.name).join("/") || "-"}` : undefined })),
    ms: Date.now() - t0,
  };
}
