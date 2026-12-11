export type SetId = "2026-27-topps-flagship" | "2025-26-topps-stadium-club";

export type EngineCandidate = {
  player?: string;
  year?: string;
  set?: string; // nom du produit ("Topps Flagship Basketball")
  subset?: string; // "Base Set", "1981-82 Topps", …
  cardNumber?: string;
  parallelGuesses?: { name: string; confidence: number; id?: string }[];
  borderColor?: string;
  finish?: string;
  serial?: string; // "12/99"
  isRookie?: boolean;
  isAuto?: boolean;
  isRelic?: boolean;
  confidence: number; // 0..1
  externalId?: string; // id carte CardSight
};
export type EngineResult = {
  engine: string;
  ok: boolean;
  ms: number;
  error?: string;
  candidates: EngineCandidate[];
};

export type ParallelOption = {
  name: string; // "Base" ou nom du parallèle
  serial: number | null;
  color: string | null;
  finish: string | null;
  megaExclusive: boolean;
  megaOdds: string | null;
};

export type CardCandidate = {
  key: string;
  inChecklist: boolean;
  setId: SetId | null;
  setLabel: string; // "2026-27 Topps Flagship"
  sectionId: string | null;
  sectionName: string;
  sectionType: string;
  number: string;
  player: string;
  team: string;
  rc: boolean;
  isAuto: boolean;
  isRelic: boolean;
  score: number;
  engines: string[];
  externalId?: string;
};

export type Identification = {
  best: CardCandidate | null;
  candidates: CardCandidate[];
  parallel: ParallelOption;
  parallelConfidence: number;
  parallelOptions: ParallelOption[];
  serial: string | null;
  confidence: number;
  needsConfirm: boolean;
  engines: { engine: string; ok: boolean; ms: number; error?: string; top?: string }[];
  ms: number;
};

export type PriceResult = {
  usd: number | null;
  eur: number | null;
  rate: number;
  sold: number; // nb ventes conclues retenues
  asks: number; // nb annonces prix fixe retenues
  lastSale: string | null;
  reliability: "high" | "medium" | "low" | "none";
  basis: "sold" | "asks" | "triage" | "none";
  query: string;
  links: { ebay: string; p130: string };
  cached: boolean;
};

export type Scan = {
  id: string;
  ts: number;
  updatedAt: number;
  who: string;
  box: string;
  card: CardCandidate | null;
  candidates: CardCandidate[];
  parallel: ParallelOption;
  parallelOptions: ParallelOption[];
  serial: string | null;
  confidence: number;
  needsConfirm: boolean;
  confirmed: boolean;
  price: PriceResult | null;
  corrections: { ts: number; field: string; from: string; to: string }[];
  ms: number;
};

export type SessionConfig = {
  people: string[];
  boxes: { id: string; name: string; setId: SetId; cost: number }[];
};
