import { norm, SETS } from "../checklist";
import { kvGet, kvSet } from "../store";
import type { CardCandidate, ParallelOption, PriceResult } from "../types";
import { usdToEur } from "./fx";
import { searchCardsight, type Listing } from "./cardsight";

/** Adapters de prix : ajouter SportsCardsPro / HobbyCardIndex ici (même signature). */
type PriceSource = { name: string; enabled: () => boolean; search: (q: string) => Promise<Listing[]> };
const SOURCES: PriceSource[] = [{ name: "cardsight", enabled: () => !!process.env.CARDSIGHT_API_KEY, search: searchCardsight }];

const OTHER_PRODUCTS = /\b(hoops|chrome|finest|cosmic|bowman|sapphire|pristine|midnight|signature class|now|inception|motif|three|holiday)\b/;
const GRADED = /\b(psa|bgs|sgc|cgc|tag|hga|csg)\s?-?\d|\bgraded\b|\bgem mint\b|\bpop \d/;
const LOTS = /\blots?\b|\bx ?\d\b|\b\d ?x\b|you pick|u pick|pick your|complete set|team set|\bset of\b|\bbundle\b|\bplayset\b|\+ ?base|\band base\b/;
const PARALLEL_WORDS = /\b(holo|foil|rainbow|foilboard|refractor|parallel|storm|wood|sandglitter|diamante|victory|tip off|blackout|golden mirror|clear|gold|pink|aqua|yellow|purple|blue|green|orange|black|red|bronze|turquoise|gray|grey|platinum|lime|night vision|club reserve|shimmer|ssp|sp|variation|numbered)\b|\/ ?\d{1,4}\b|#'?d/;

export function buildQuery(card: CardCandidate, parallel: ParallelOption) {
  const product = card.setId ? `${SETS[card.setId].year} ${SETS[card.setId].name.replace(" Basketball", "")}` : card.setLabel;
  const parts = [product, card.player];
  if (card.sectionType !== "base" && card.sectionName && card.sectionName !== "?") parts.push(card.sectionName);
  if (parallel.name !== "Base") parts.push(parallel.name + (parallel.serial && parallel.serial > 1 ? ` /${parallel.serial}` : ""));
  return parts.join(" ");
}

export function links(card: CardCandidate, parallel: ParallelOption) {
  const q = buildQuery(card, parallel) + (card.number && /^\d+$/.test(card.number) === false ? ` ${card.number}` : "");
  const e = encodeURIComponent(q);
  return { ebay: `https://www.ebay.com/sch/i.html?_nkw=${e}&LH_Sold=1&LH_Complete=1&_sop=13`, p130: `https://130point.com/sales/?q=${e}` };
}

function filterListings(all: Listing[], card: CardCandidate, parallel: ParallelOption): Listing[] {
  const set = card.setId ? SETS[card.setId] : null;
  const nameTokens = norm(card.player).split(" ");
  const last = nameTokens[nameTokens.length - 1];
  const isSC = card.setId === "2025-26-topps-stadium-club";
  const yearTok = set ? set.year.slice(0, 4) : "";
  const inserts = set ? set.sections.filter((s) => s.type !== "base" && s.id !== card.sectionId).map((s) => norm(s.name)).filter((n) => n.length > 5 && !/^base /.test(n)) : [];
  const secNorm = norm(card.sectionName);
  const parTokens = parallel.name === "Base" ? [] : norm(parallel.name).split(" ");
  const section = set?.sections.find((s) => s.id === card.sectionId);
  const siblingColors = parallel.name === "Base" ? [] : (section?.parallels ?? []).filter((p) => p.name !== parallel.name && norm(p.name).includes(norm(parallel.name)) ).map((p) => norm(p.name).replace(norm(parallel.name), "").trim()).filter(Boolean);
  return all.filter((l) => {
    const t = norm(l.title);
    const raw = l.title.toLowerCase();
    if (!t.includes(last)) return false;
    if (yearTok && !t.includes(yearTok)) return false;
    if (GRADED.test(raw) || LOTS.test(raw)) return false;
    if (isSC ? !t.includes("stadium club") : !t.includes("topps") || OTHER_PRODUCTS.test(t) || t.includes("stadium club")) return false;
    if (!card.isAuto && /\bauto(graph)?s?\b|\bsigned\b|signature/.test(t)) return false;
    if (!card.isRelic && /\brelic\b|\bpatch\b|\bjersey\b|fabrics|remnants/.test(t)) return false;
    if (card.sectionType === "base") {
      if (inserts.some((n) => t.includes(n))) return false;
    } else if (secNorm && !t.includes(secNorm)) {
      const prefix = card.number.includes("-") ? card.number.split("-")[0].toLowerCase() + " " : null;
      if (!prefix || !t.includes(prefix)) return false;
    }
    if (parallel.name === "Base") {
      const rest = t.replace(secNorm, " ");
      if (PARALLEL_WORDS.test(raw.replace(card.sectionName.toLowerCase(), " ")) && PARALLEL_WORDS.test(rest)) return false;
    } else {
      if (!parTokens.every((tok) => t.includes(tok))) return false;
      if (siblingColors.some((c) => c.split(" ").every((w) => t.split(" ").includes(w)))) return false;
      if (parallel.serial && parallel.serial > 1) {
        const m = raw.match(/\/ ?(\d{1,4})\b/);
        if (m && parseInt(m[1], 10) !== parallel.serial) return false;
      } else if (/\/ ?\d{1,4}\b/.test(raw.replace(/\d{4}\/\d{2}/, ""))) return false;
    }
    return true;
  });
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function isTriageBase(card: CardCandidate, parallel: ParallelOption) {
  return card.inChecklist && card.sectionType === "base" && parallel.name === "Base" && !card.rc && !card.isAuto && !card.isRelic;
}

export async function getPrice(card: CardCandidate, parallel: ParallelOption): Promise<PriceResult> {
  const rate = await usdToEur();
  const query = buildQuery(card, parallel);
  const base = { rate, query, links: links(card, parallel) };
  if (isTriageBase(card, parallel))
    return { ...base, usd: 0.25, eur: Math.round(0.25 * rate * 100) / 100, sold: 0, asks: 0, lastSale: null, reliability: "none", basis: "triage", cached: true };

  const cacheKey = `price:v2:${norm(query)}`;
  let listings = await kvGet<Listing[]>(cacheKey).catch(() => null);
  const cached = !!listings;
  if (!listings) {
    listings = [];
    for (const s of SOURCES.filter((x) => x.enabled())) {
      listings = await s.search(query).catch(() => []);
      if (listings.length) break;
    }
    await kvSet(cacheKey, listings, 6 * 3600).catch(() => {});
  }
  const kept = filterListings(listings, card, parallel);
  const sold = kept.filter((l) => l.type === "auction");
  const asks = kept.filter((l) => l.type !== "auction");
  let usd: number | null = null;
  let basis: PriceResult["basis"] = "none";
  if (sold.length >= 3) [usd, basis] = [median(sold.map((l) => l.price)), "sold"];
  else if (sold.length + asks.length > 0) {
    // peu de ventes : médiane des ventes + prix demandés décotés (un prix demandé n'est pas une vente)
    usd = median([...sold.map((l) => l.price), ...asks.map((l) => l.price * 0.8)]);
    basis = sold.length ? "sold" : "asks";
  }
  const lastSale = sold.map((l) => l.date).filter(Boolean).sort().pop() ?? null;
  const reliability: PriceResult["reliability"] = usd === null ? "none" : sold.length >= 5 ? "high" : sold.length >= 2 || asks.length >= 8 ? "medium" : "low";
  return { ...base, usd: usd === null ? null : Math.round(usd * 100) / 100, eur: usd === null ? null : Math.round(usd * rate * 100) / 100, sold: sold.length, asks: asks.length, lastSale, reliability, basis, cached };
}
