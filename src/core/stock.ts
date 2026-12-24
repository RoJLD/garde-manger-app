// The stock's model (SPEC §2 Stock, §3; GM-1): a product is an ingredient in a place, with its quantity in the
// ingredient's base unit when it is known, else a level. Its limit is the date read on the pack, or the day it was
// opened plus how long the ingredient keeps open (an estimate, shown as such), the earlier of the two. « À consommer
// d'abord » is what is past its limit, what reaches it within three days, and what is open. No Node import.
import { InputError, PLACES, type Ingredient, type Place } from "./catalogue.ts";
import { formatQuantity, nameKey, parseQuantity, toBase, unitById, type Unit } from "./units.ts";

export const LEVELS = ["plein", "entame", "presque_vide"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { plein: "plein", entame: "entamé", presque_vide: "presque vide" };

/** Days before its limit a product joins « à consommer d'abord ». */
export const SOON_DAYS = 3;
/** The stock's version: its rows carry it, a new field is additive. */
export const STOCK_VERSION = 1;

export interface Lieu {
  id: string;
  nom: string;
  type: Place;
  maison_ref: string | null;
  position: number;
}

export interface Produit {
  id: string;
  ingredient_id: string;
  lieu_id: string;
  quantite: number | null;
  niveau: Level | null;
  date: string | null;
  ouvert_le: string | null;
  ajoute_le: string;
}

export type Statut = "perime" | "bientot" | "ouvert" | null;

/** A product as the page reads it: its ingredient and place, its amount in words, its limit and its state. */
export interface ProduitVue extends Produit {
  ingredient: Pick<Ingredient, "id" | "nom" | "unite" | "rayon">;
  lieu: Pick<Lieu, "id" | "nom" | "type">;
  texte: string;
  limite: string | null;
  limite_estimee: boolean;
  statut: Statut;
}

/** The places a new household starts with. */
export const DEFAULT_PLACES: { nom: string; type: Place }[] = [
  { nom: "Frigo", type: "frigo" },
  { nom: "Congélateur", type: "congelateur" },
  { nom: "Placards", type: "placard" },
  { nom: "Cellier", type: "cellier" },
];

// --- days ---

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The household's day at `now` (YYYY-MM-DD), in its time zone. */
export function localDay(now: Date, timeZone = "Europe/Paris"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A day given by a caller, checked (YYYY-MM-DD, a real day); null when empty. */
export function checkDay(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !DAY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || addDays(v, 0) !== v) {
    throw new InputError(field, `${field} must be a day, YYYY-MM-DD`);
  }
  return v;
}

// --- a product's limit and state ---

/** The earlier of the pack's date and the day opened plus the ingredient's days once open; estimated when it is the latter. */
export function limitOf(p: Pick<Produit, "date" | "ouvert_le">, ing: Pick<Ingredient, "duree_conseillee">): { limite: string | null; estimee: boolean } {
  const open = p.ouvert_le && ing.duree_conseillee ? addDays(p.ouvert_le, ing.duree_conseillee) : null;
  if (p.date && (!open || p.date <= open)) return { limite: p.date, estimee: false };
  return { limite: open, estimee: open !== null };
}

export function statusOf(limite: string | null, ouvert: boolean, today: string): Statut {
  if (limite && limite < today) return "perime";
  if (limite && limite <= addDays(today, SOON_DAYS)) return "bientot";
  return ouvert ? "ouvert" : null;
}

/** A product's amount in words: « 750 g », « 2 », or its level. */
export function amountText(p: Pick<Produit, "quantite" | "niveau">, unite: Ingredient["unite"]): string {
  if (p.quantite !== null) return formatQuantity(p.quantite, unite);
  return LEVEL_LABEL[p.niveau ?? "plein"];
}

/** « À consommer d'abord »: past their limit first, then by limit, then what is open with no limit. */
export function firstToEat(items: ProduitVue[]): ProduitVue[] {
  const rank = { perime: 0, bientot: 1, ouvert: 2 } as const;
  return items
    .filter((p) => p.statut !== null)
    .sort((a, b) => rank[a.statut as "perime"] - rank[b.statut as "perime"] || (a.limite ?? "9").localeCompare(b.limite ?? "9"));
}

/**
 * What the stock holds of an ingredient, in its base unit, for the computed list (SPEC §4 step 2): quantities summed;
 * a level counts by the pack (full: one pack, opened: half, almost empty: none). A level without a pack cannot be
 * counted: the answer says so (`incertain`), and the list treats the product as present.
 */
export function have(products: Pick<Produit, "quantite" | "niveau">[], ing: Pick<Ingredient, "paquet">): { quantite: number; incertain: boolean } {
  let quantite = 0;
  let incertain = false;
  for (const p of products) {
    if (p.quantite !== null) quantite += p.quantite;
    else if (p.niveau === "presque_vide") continue;
    else if (ing.paquet) quantite += p.niveau === "entame" ? ing.paquet.quantite / 2 : ing.paquet.quantite;
    else incertain = true;
  }
  return { quantite, incertain };
}

// --- inputs ---

/**
 * A product's amount from what was given: a quantity in a unit (turned into the base unit), a count without unit (in
 * pieces when the ingredient converts them, else in packs), nothing (one pack when the ingredient has one, else
 * « plein »), or a level.
 */
export function resolveAmount(
  ing: Ingredient,
  given: { quantity: number | null; unit: Unit | null; niveau?: unknown },
): { quantite: number | null; niveau: Level | null } {
  if (given.niveau !== undefined && given.niveau !== null && given.niveau !== "") {
    if (!(LEVELS as readonly unknown[]).includes(given.niveau)) throw new InputError("niveau", `niveau must be one of ${LEVELS.join(", ")}`);
    if (given.quantity !== null) throw new InputError("niveau", "give a quantity or a level, not both");
    return { quantite: null, niveau: given.niveau as Level };
  }
  if (given.quantity === null) return ing.paquet ? { quantite: ing.paquet.quantite, niveau: null } : { quantite: null, niveau: "plein" };
  if (!Number.isFinite(given.quantity) || given.quantity < 0) throw new InputError("quantite", "quantite must be a number of 0 or more");
  if (given.unit) {
    const r = toBase(given.quantity, given.unit, ing);
    if (!r.ok) {
      const missing = ing.unite === "ml" || given.unit.base === "ml" ? "sa densité" : "le poids d'une pièce";
      throw new InputError("quantite", `« ${ing.nom} » ne se compte pas en ${given.unit.label} sans ${missing} : complète-le dans les ingrédients`);
    }
    return { quantite: r.value, niveau: null };
  }
  const asPieces = toBase(given.quantity, unitById("piece") as Unit, ing);
  if (asPieces.ok) return { quantite: asPieces.value, niveau: null };
  if (ing.paquet) return { quantite: given.quantity * ing.paquet.quantite, niveau: null };
  throw new InputError("quantite", `« ${ing.nom} » se compte en ${ing.unite} : donne une unité (« 500 g »)`);
}

/** The words that name a kind of place in a typed line. */
const PLACE_WORDS: Record<string, Place> = {
  frigo: "frigo",
  refrigerateur: "frigo",
  frigidaire: "frigo",
  congel: "congelateur",
  congelo: "congelateur",
  congelateur: "congelateur",
  placard: "placard",
  cellier: "cellier",
  cave: "cellier",
};

export interface QuickEntry {
  quantity: number | null;
  unit: Unit | null;
  /** The product's name, as written. */
  name: string;
  /** The place written at the end of the line, or null. */
  lieu: Lieu | null;
}

/**
 * A line typed in the Stock screen: a leading quantity (« 2 », « 500 g », « 1,5 kg de »), the product's name, then a
 * place at the end (one of the household's places by its name, or a kind: « frigo », « congélateur », « placard »,
 * « cellier »), optionally after « au » or « dans le ». « 2 yaourts frigo », « lait », « 500 g bœuf haché congel ».
 */
export function parseQuickEntry(text: string, lieux: Lieu[]): QuickEntry {
  const { quantity, unit, rest } = parseQuantity(text);
  const words = rest.split(/\s+/).filter(Boolean);
  let lieu: Lieu | null = null;
  // The longest run of final words that names a place, keeping at least one word for the product.
  for (let n = Math.min(3, words.length - 1); n >= 1 && !lieu; n--) {
    const key = nameKey(words.slice(-n).join(" "));
    const named = lieux.find((l) => nameKey(l.nom) === key);
    const kind = PLACE_WORDS[key];
    lieu = named ?? (kind ? (lieux.find((l) => l.type === kind) ?? null) : null);
    if (lieu) {
      words.splice(-n, n);
      while (words.length > 1 && /^(au|aux|dans|le|la|les|du)$/i.test(words[words.length - 1] as string)) words.pop();
    }
  }
  const name = words.join(" ").trim();
  if (!name) throw new InputError("texte", "Écris un produit : « 2 yaourts frigo ».");
  return { quantity, unit, name, lieu };
}

/** The checked fields of a product's patch: its place, amount, dates. */
export function parseProductPatch(body: unknown): {
  lieu_id?: string;
  quantite?: number | null;
  unite?: string;
  niveau?: Level | null;
  date?: string | null;
  ouvert_le?: string | null;
} {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  const out: ReturnType<typeof parseProductPatch> = {};
  if (b.lieu_id !== undefined) {
    if (typeof b.lieu_id !== "string" || !b.lieu_id) throw new InputError("lieu_id", "lieu_id must be a place's id");
    out.lieu_id = b.lieu_id;
  }
  if (b.quantite !== undefined) {
    const q = typeof b.quantite === "string" ? Number(b.quantite.replace(",", ".")) : b.quantite;
    if (q !== null && (typeof q !== "number" || !Number.isFinite(q) || q < 0)) throw new InputError("quantite", "quantite must be a number of 0 or more");
    out.quantite = q as number | null;
  }
  if (b.unite !== undefined) {
    if (typeof b.unite !== "string") throw new InputError("unite", "unite must be a unit's id");
    out.unite = b.unite;
  }
  if (b.niveau !== undefined) {
    if (b.niveau !== null && !(LEVELS as readonly unknown[]).includes(b.niveau)) throw new InputError("niveau", `niveau must be one of ${LEVELS.join(", ")}`);
    out.niveau = b.niveau as Level | null;
  }
  if (b.date !== undefined) out.date = checkDay(b.date, "date");
  if (b.ouvert_le !== undefined) out.ouvert_le = checkDay(b.ouvert_le, "ouvert_le");
  return out;
}

/** A new place's checked fields. */
export function parseNewPlace(body: unknown): { nom: string; type: Place } {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  const nom = typeof b.nom === "string" ? b.nom.replace(/\s+/g, " ").trim() : "";
  if (!nom || nom.length > 40) throw new InputError("nom", "nom is required, 40 characters at most");
  if (!(PLACES as readonly unknown[]).includes(b.type)) throw new InputError("type", `type must be one of ${PLACES.join(", ")}`);
  return { nom, type: b.type as Place };
}
