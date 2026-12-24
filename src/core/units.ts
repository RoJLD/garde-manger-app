// Units and names (SPEC §3): every quantity of the app is stored in its ingredient's base unit (g, ml or piece). This
// module reads the units people write (« 1,5 kg », « 2 c. à s. », « 3 »), turns a quantity into an ingredient's base
// unit through its weight per piece and its density, and says « à vérifier » when it cannot, never a wrong sum. It also
// gives a name its key, so that « Oignons » and « oignon » are one ingredient. No Node import: it runs in any host.

export const BASE_UNITS = ["g", "ml", "piece"] as const;
export type BaseUnit = (typeof BASE_UNITS)[number];

export interface Unit {
  id: string;
  /** How the page writes it. */
  label: string;
  /** The base unit it measures in, and how many of it one unit makes. */
  base: BaseUnit;
  factor: number;
  /** What people write for it, read through `unitKey`. */
  tokens: string[];
}

export const UNITS: Unit[] = [
  { id: "mg", label: "mg", base: "g", factor: 0.001, tokens: ["mg", "milligramme", "milligrammes"] },
  { id: "g", label: "g", base: "g", factor: 1, tokens: ["g", "gr", "gramme", "grammes"] },
  { id: "kg", label: "kg", base: "g", factor: 1000, tokens: ["kg", "kilo", "kilos", "kilogramme", "kilogrammes"] },
  { id: "ml", label: "ml", base: "ml", factor: 1, tokens: ["ml", "millilitre", "millilitres"] },
  { id: "cl", label: "cl", base: "ml", factor: 10, tokens: ["cl", "centilitre", "centilitres"] },
  { id: "dl", label: "dl", base: "ml", factor: 100, tokens: ["dl", "decilitre", "decilitres"] },
  { id: "l", label: "l", base: "ml", factor: 1000, tokens: ["l", "litre", "litres"] },
  {
    id: "cas",
    label: "c. à s.",
    base: "ml",
    factor: 15,
    tokens: ["c a s", "cas", "cs", "cuillere a soupe", "cuilleres a soupe", "c a soupe", "cuil a soupe"],
  },
  {
    id: "cac",
    label: "c. à c.",
    base: "ml",
    factor: 5,
    tokens: ["c a c", "cac", "cc", "cuillere a cafe", "cuilleres a cafe", "c a cafe", "cuil a cafe"],
  },
  { id: "piece", label: "pièce", base: "piece", factor: 1, tokens: ["piece", "pieces", "pc", "pcs", "unite", "unites"] },
];

/** A name's plain form: lower case, no accent, the French ligatures opened, apostrophes as spaces, single spaces. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[’'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A name's key, the one an ingredient is found by: its plain form with each word's plural mark dropped (a final s or x
 * on a word of four letters or more), so that « Oignons jaunes » and « oignon jaune » share it. The key is internal:
 * it only has to be the same on both sides.
 */
export function nameKey(text: string): string {
  return plain(text)
    .split(" ")
    .map((w) => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w))
    .join(" ");
}

function unitKey(text: string): string {
  return plain(text).replace(/\./g, " ").replace(/\s+/g, " ").trim();
}

const BY_TOKEN = new Map<string, Unit>();
for (const u of UNITS) for (const t of [u.id, ...u.tokens]) BY_TOKEN.set(unitKey(t), u);

/** The unit someone wrote, or null when it is none of the known ones. */
export function unitOf(text: string): Unit | null {
  return BY_TOKEN.get(unitKey(text)) ?? null;
}

/** The unit of an id (`UNITS[].id`). */
export function unitById(id: string): Unit | null {
  return UNITS.find((u) => u.id === id) ?? null;
}

/** What turning a quantity into an ingredient's base unit needs of the ingredient. */
export interface Convertible {
  unite: BaseUnit;
  poids_piece: number | null;
  densite: number | null;
}

export type Converted = { ok: true; value: number } | { ok: false; reason: string };

/** Grams in one unit of `base`, when the ingredient says it; null when it does not. */
function grams(base: BaseUnit, ing: Convertible): number | null {
  if (base === "g") return 1;
  if (base === "ml") return ing.densite;
  return ing.poids_piece;
}

/**
 * `quantity` of `unit` in the ingredient's base unit. Within one dimension it is the unit's factor; across dimensions
 * it goes through grams: a piece weighs `poids_piece`, a millilitre `densite`. Without what it needs, the answer says
 * why, and the line is shown « à vérifier ».
 */
export function toBase(quantity: number, unit: Unit, ing: Convertible): Converted {
  if (!Number.isFinite(quantity) || quantity < 0) return { ok: false, reason: "the quantity must be a number of 0 or more" };
  const inUnitBase = quantity * unit.factor;
  if (unit.base === ing.unite) return { ok: true, value: inUnitBase };
  const from = grams(unit.base, ing);
  const to = grams(ing.unite, ing);
  if (from === null || to === null) {
    const missing = [unit.base, ing.unite].filter((b) => b !== "g" && grams(b, ing) === null);
    const what = missing.map((b) => (b === "ml" ? "a density" : "a weight per piece")).join(" and ");
    return { ok: false, reason: `${unit.label} does not convert to ${ing.unite} without ${what}` };
  }
  return { ok: true, value: (inUnitBase * from) / to };
}

/** A quantity in a base unit as the page shows it: « 1,15 kg », « 750 g », « 1,5 l », « 3,5 ». */
export function formatQuantity(value: number, base: BaseUnit): string {
  const fr = (n: number, digits: number) =>
    n.toLocaleString("fr-FR", { maximumFractionDigits: digits, useGrouping: false });
  if (base === "piece") return fr(value, 1);
  const big = value >= 1000;
  const unit = base === "g" ? (big ? "kg" : "g") : big ? "l" : "ml";
  return `${fr(big ? value / 1000 : value, big ? 2 : 0)} ${unit}`;
}

/** The number of packs that hold `value` (in the base unit): at least what is needed, never a fraction of a pack. */
export function packs(value: number, pack: number): number {
  if (value <= 0) return 0;
  // A float's error (3 × 0.1) must not add a pack.
  return Math.ceil(value / pack - 1e-9);
}

/** A quantity to buy without a pack, rounded up to a readable figure: a whole piece, 10 g or 10 ml past 50. */
export function readable(value: number, base: BaseUnit): number {
  if (value <= 0) return 0;
  if (base === "piece" || value < 50) return Math.ceil(value - 1e-9);
  return Math.ceil(value / 10 - 1e-9) * 10;
}

export interface ParsedQuantity {
  /** The number written, or null when the text starts with none. */
  quantity: number | null;
  /** The unit written after it, or null (a count of pieces, or no unit). */
  unit: Unit | null;
  /** What follows: the product's name. */
  rest: string;
}

const NUMBER = /^(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|[½¼¾])\s*/;
const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 };

function readNumber(raw: string): number {
  const glyph = FRACTIONS[raw];
  if (glyph !== undefined) return glyph;
  const [a, b] = raw.split("/").map((s) => Number(s.trim().replace(",", ".")));
  return b === undefined ? (a as number) : (a as number) / b;
}

/**
 * A leading quantity read from a line someone typed: « 2 kg farine » is 2, kg, « farine »; « 1/2 l lait » is 0.5, l,
 * « lait »; « 3 oeufs » is 3, no unit, « oeufs »; « 2 c. à s. d'huile » is 2, c. à s., « huile »; « lait » has no
 * quantity. A unit is read only right after the number, and « de » or « d' » after the unit is dropped.
 */
export function parseQuantity(text: string): ParsedQuantity {
  const line = text.trim();
  const num = NUMBER.exec(line);
  if (!num) return { quantity: null, unit: null, rest: line };
  const quantity = readNumber((num[1] as string).replace(/\s+/g, ""));
  let rest = line.slice(num[0].length);
  // The longest run of words, up to four, that names a unit.
  const words = rest.split(/\s+/);
  let unit: Unit | null = null;
  for (let n = Math.min(4, words.length); n >= 1 && !unit; n--) {
    const candidate = words.slice(0, n).join(" ");
    // « kg de » is « kg »: a trailing « de » belongs to the name that follows.
    const found = unitOf(candidate.replace(/\s+de$/i, ""));
    if (found) {
      unit = found;
      rest = words.slice(n).join(" ");
    }
  }
  rest = rest.replace(/^(de |d[’'])/i, "").trim();
  return { quantity, unit, rest };
}
