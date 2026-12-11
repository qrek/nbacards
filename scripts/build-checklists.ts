/**
 * Construit data/checklists/*.json depuis Checklist Insider.
 * Usage : npx tsx scripts/build-checklists.ts [--html-dir <dossier avec flagship.html / stadium-club.html>]
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

type Parallel = {
  name: string;
  serial: number | null; // /99 -> 99, 1/1 -> 1
  color: string | null;
  finish: string | null;
  group: string; // "Parallels", "Retail Exclusive Parallels"…
  megaOdds: string | null;
  inMega: boolean; // trouvable dans la Mega Box standard
  megaExclusive: boolean; // groupe retail/mega exclusif
};
type Card = { number: string; player: string; team: string; rc: boolean };
type Section = {
  id: string;
  name: string;
  category: string;
  type: "base" | "variation" | "insert" | "auto" | "relic";
  notes: string[];
  megaOdds: string | null;
  inMega: boolean;
  usesBaseCards: boolean;
  parallels: Parallel[];
  cards: Card[];
};

const SETS = [
  {
    id: "2026-27-topps-flagship",
    file: "flagship.html",
    year: "2026-27",
    name: "Topps Flagship Basketball",
    short: "Topps",
    url: "https://www.checklistinsider.com/2026-27-topps-flagship-basketball",
    megaBox: { packs: 12, cardsPerPack: 15 },
  },
  {
    id: "2025-26-topps-stadium-club",
    file: "stadium-club.html",
    year: "2025-26",
    name: "Topps Stadium Club Basketball",
    short: "Stadium Club",
    url: "https://www.checklistinsider.com/2025-26-topps-stadium-club-basketball",
    megaBox: { packs: 10, cardsPerPack: 10 },
  },
];

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'" };
function htmlToLines(html: string): string[] {
  let s = html.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, "");
  s = s.replace(/<(br|\/p|\/li|\/h\d|\/tr|\/div)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "");
  s = s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/ /g, " ");
  return s.split("\n").map((l) => l.trim()).filter(Boolean);
}

const COLORS = [
  "Rose Gold", "Light Blue", "Lime Green", "Turquoise", "Aqua", "Yellow", "Purple", "Blue", "Green", "Gold", "Orange",
  "Black", "Red", "Pink", "Gray", "Grey", "Silver", "Bronze", "Platinum", "White", "Teal", "Sepia", "Magenta", "Wood",
];
const FINISHES: [RegExp, string][] = [
  [/holo foil/i, "holo foil"],
  [/foilfractor|superfractor/i, "fractor 1/1"],
  [/refractor|chrome|mojo/i, "chrome refractor"],
  [/rainbow foilboard/i, "rainbow foilboard"],
  [/rainbow/i, "rainbow foil"],
  [/sandglitter/i, "sandglitter"],
  [/diamante/i, "diamante"],
  [/wood/i, "wood"],
  [/storm/i, "storm pattern"],
  [/foil/i, "foil"],
  [/wave|shimmer|lava|mini.?diamond|geometric|ray.?wave|speckle/i, "pattern"],
];

function parseParallel(line: string, group: string): Parallel {
  const m = line.match(/^(.*?)(?:\s*\((.*)\))?$/)!;
  let name = m[1].trim();
  const odds = m[2] ?? null;
  let serial: number | null = null;
  const s1 = name.match(/\s*(?:\/\s?(\d[\d,]*)|\b1\/1|\s(\d+))$/);
  if (s1) {
    serial = /1\/1$/.test(s1[0]) ? 1 : parseInt((s1[1] ?? s1[2]).replace(/,/g, ""), 10);
    name = name.slice(0, s1.index).trim();
  }
  let megaOdds: string | null = null;
  let hasFormatOdds = false;
  let formats = 0;
  if (odds) {
    for (const part of odds.split(";")) {
      const pm = part.trim().match(/^(1:[\d,]+)\s+(.+)$/);
      if (pm) {
        hasFormatOdds = true;
        formats++;
        if (/^Mega$/i.test(pm[2].trim())) megaOdds = pm[1];
      }
    }
  }
  const color = COLORS.find((c) => new RegExp(`\\b${c}\\b`, "i").test(name)) ?? null;
  const finish = FINISHES.find(([re]) => re.test(name))?.[1] ?? null;
  const megaExclusive = megaOdds !== null && ((/mega|retail/i.test(group) && !/all-star|asg/i.test(group)) || formats === 1);
  return {
    name,
    serial,
    color,
    finish,
    group,
    megaOdds,
    // sans cotes par format on ne sait pas : on garde le parallèle possible
    inMega: megaOdds !== null || (!hasFormatOdds && !/exclusive/i.test(group)),
    megaExclusive,
  };
}

function isCardLine(l: string): RegExpMatchArray | null {
  const noParen = l.replace(/\(.*?\)/g, "");
  if (!noParen.includes(" - ")) return null;
  const m = l.match(/^(\S+)\s+(.+)\s-\s(.+?)(\s+RC)?$/);
  if (!m) return null;
  if (!/\d/.test(m[1]) && !/^[A-Z0-9]+-[A-Z0-9]+$/.test(m[1])) return null;
  if (/^1:/.test(m[1])) return null;
  return m;
}

function megaOddsFromNote(l: string): string | null {
  const m = l.match(/(1:[\d,]+)\s+Mega\b/);
  return m && !/ASG Mega/.test(m[0]) ? m[1] : null;
}

function parseSet(lines: string[], set: (typeof SETS)[number]) {
  const title = `${set.year} ${set.name}`;
  const start = lines.findIndex((l) => l === `${title} Checklist`);
  let end = lines.findIndex((l, i) => i > start && /Team Set (Checklist|List)/.test(l));
  if (start < 0) throw new Error(`Début de checklist introuvable pour ${set.id}`);
  if (end < 0) end = lines.length;
  const sections: Section[] = [];
  let category = "Base";
  let cur: Section | null = null;
  let group: string | null = null;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    const catM = l.startsWith(title) && l.match(/Basketball (.+) Checklist$/);
    if (catM) {
      category = catM[1];
      continue;
    }
    if (/ Checklist$/.test(l) && !isCardLine(l)) {
      const name = l.replace(/ Checklist$/, "").trim();
      const lc = `${category} ${name}`.toLowerCase();
      const type: Section["type"] = /auto|signature|signed|marks|script|signers|ink /.test(lc)
        ? "auto"
        : /relic|fabric|remnant|own the game|redemption/.test(lc)
          ? "relic"
          : /variation/.test(lc) || (/^base /i.test(name) && name !== "Base")
            ? "variation"
            : name === "Base"
              ? "base"
              : "insert";
      cur = {
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        name,
        category,
        type,
        notes: [],
        megaOdds: null,
        inMega: type === "base",
        usesBaseCards: false,
        parallels: [],
        cards: [],
      };
      sections.push(cur);
      group = null;
      continue;
    }
    if (!cur) continue;
    if (/Parallels:$/.test(l)) {
      group = l.replace(/:$/, "");
      continue;
    }
    if (/^Full base set above/i.test(l)) {
      cur.usesBaseCards = true;
      group = null;
      continue;
    }
    const cm = isCardLine(l);
    if (cm) {
      group = null;
      cur.cards.push({ number: cm[1], player: cm[2].trim(), team: cm[3].trim(), rc: !!cm[4] });
      continue;
    }
    if (group) {
      cur.parallels.push(parseParallel(l, group));
      continue;
    }
    if (/^(Buy on|\$\d|Check out|SUBJECT|Please reach)/i.test(l)) continue;
    cur.notes.push(l);
    const mo = megaOddsFromNote(l);
    if (mo) {
      cur.megaOdds = mo;
      cur.inMega = true;
    }
  }
  // sections sans cotes du tout : on ne peut pas exclure -> inMega sauf exclusivité explicite ailleurs
  for (const s of sections) {
    const txt = s.notes.join(" ");
    const hasOdds = /1:[\d,]+/.test(txt);
    const exclusiveElsewhere = /(hobby|jumbo|blaster|hanger|fat pack|costco|all-star game mega|fanatics)[^.]*exclusive/i.test(txt);
    if (!hasOdds && !exclusiveElsewhere && s.type !== "base") s.inMega = true;
    if (exclusiveElsewhere && !s.megaOdds) s.inMega = false;
  }
  return sections;
}

async function main() {
  const dirArg = process.argv.indexOf("--html-dir");
  const htmlDir = dirArg > 0 ? process.argv[dirArg + 1] : null;
  const out = join(process.cwd(), "data", "checklists");
  mkdirSync(out, { recursive: true });
  for (const set of SETS) {
    let html: string;
    if (htmlDir && existsSync(join(htmlDir, set.file))) html = readFileSync(join(htmlDir, set.file), "utf8");
    else {
      const r = await fetch(set.url, { headers: { "User-Agent": UA } }).catch(() => null);
      html = r?.ok ? await r.text() : "";
      // le site sert un challenge anti-bot à fetch() de Node : curl passe
      if (!html.includes("Base Checklist")) html = execFileSync("curl", ["-sL", "-m", "40", "-A", UA, set.url], { encoding: "utf8", maxBuffer: 1 << 26 });
      if (!html.includes("Base Checklist")) throw new Error(`${set.url} : scraping bloqué, fournir le HTML via --html-dir`);
    }
    const sections = parseSet(htmlToLines(html), set);
    const data = { id: set.id, year: set.year, name: set.name, short: set.short, source: set.url, builtAt: new Date().toISOString(), megaBox: set.megaBox, sections };
    writeFileSync(join(out, `${set.id}.json`), JSON.stringify(data, null, 1));
    console.log(`\n== ${set.id}: ${sections.length} sections, ${sections.reduce((a, s) => a + s.cards.length, 0)} cartes`);
    for (const s of sections)
      console.log(
        `${s.inMega ? "M" : "-"} [${s.type}] ${s.name}: ${s.cards.length}${s.usesBaseCards ? "+base" : ""} cartes, ${s.parallels.length} //, mega ${s.megaOdds ?? "?"}`,
      );
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
