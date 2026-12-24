// The recipe book's model (SPEC §2 Recettes, §3 Recette): a recipe for a number of portions, its ingredients as
// written (« 500 g de bœuf haché », « 2 gousses d'ail », « une pincée de sel », « sel »), scaled to other portions, and
// ranked « avec ce que j'ai » against the stock. A line's quantity stays in the unit written; it is turned into the
// ingredient's base unit only when it is summed, « à vérifier » when it cannot be. No Node import.
import { InputError, type Ingredient } from "./catalogue.ts";
import { nameKey, parseQuantity, plain, toBase, unitById, type Unit } from "./units.ts";

/** The book's version: its rows carry it, a new field is additive. */
export const RECIPES_VERSION = 1;

/** A line as given: its ingredient by name (or id), its amount as written. */
export interface LineInput {
  ingredient: string;
  quantite: number | null;
  /** A unit's id, or null: a count of pieces. */
  unite: string | null;
  /** An amount in words, when there is no number: « une pincée ». */
  libelle: string | null;
  optionnel: boolean;
}

export interface RecipeInput {
  titre: string;
  portions: number;
  temps: number | null;
  tags: string[];
  favori: boolean;
  etapes: string;
  notes: string;
  variantes: string;
  source: string | null;
  ingredients: LineInput[];
}

export interface RecipeLine {
  id: string;
  position: number;
  ingredient: Pick<Ingredient, "id" | "nom" | "unite">;
  quantite: number | null;
  unite: string | null;
  libelle: string | null;
  optionnel: boolean;
  /** The line in words, for the recipe's portions or the ones asked. */
  texte: string;
  /** Its quantity in the ingredient's base unit; null when it has none or cannot be converted. */
  base: number | null;
  /** True when it has a quantity that does not convert to the ingredient's base unit. */
  a_verifier: boolean;
}

export interface Recipe extends Omit<RecipeInput, "ingredients"> {
  id: string;
  ingredients: RecipeLine[];
  version: number;
  created_at: string;
  updated_at: string;
}

// --- a typed ingredient line ---

const OPTIONAL = /\s*(?:\((?:facultatif|optionnel)\)|,\s*(?:facultatif|optionnel))\s*$/i;
const IN_WORDS = /^((?:une?|quelques|un peu)(?:\s+[^\s']+)?)\s+(?:de\s+|d['’]\s*)(.+)$/i;

/**
 * One ingredient line as people write it: « 500 g de bœuf haché », « 2 gousses d'ail », « 1,5 c. à s. d'huile
 * d'olive », « un oignon », « une pincée de sel », « un peu de persil », « sel », « crème (facultatif) ».
 */
export function parseIngredientLine(text: string): LineInput {
  let line = text.replace(/\s+/g, " ").trim();
  const optionnel = OPTIONAL.test(line);
  line = line.replace(OPTIONAL, "").trim();
  const q = parseQuantity(line);
  if (q.quantity !== null) {
    return { ingredient: q.rest, quantite: q.quantity, unite: q.unit?.id ?? null, libelle: null, optionnel };
  }
  const words = IN_WORDS.exec(line);
  if (words) return { ingredient: (words[2] as string).trim(), quantite: null, unite: null, libelle: (words[1] as string).toLowerCase(), optionnel };
  const one = /^(une?)\s+(.+)$/i.exec(line);
  if (one) return { ingredient: (one[2] as string).trim(), quantite: 1, unite: null, libelle: null, optionnel };
  return { ingredient: line, quantite: null, unite: null, libelle: null, optionnel };
}

// --- checks ---

function text(v: unknown, field: string, max: number): string {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new InputError(field, `${field} must be text`);
  if (v.length > max) throw new InputError(field, `${field} is ${max} characters at most`);
  return v.trim();
}

function whole(v: unknown, field: string, { required = false } = {}): number | null {
  if (v === undefined || v === null || v === "") {
    if (required) throw new InputError(field, `${field} is required`);
    return null;
  }
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > 1000) throw new InputError(field, `${field} must be a whole number above 0`);
  return n;
}

function line(v: unknown, i: number): LineInput {
  const field = `ingredients.${i}`;
  if (typeof v === "string") return parseIngredientLine(v);
  if (!v || typeof v !== "object") throw new InputError(field, "an ingredient line is text or { ingredient, quantite, unite, libelle, optionnel }");
  const o = v as Record<string, unknown>;
  const ingredient = text(o.ingredient, `${field}.ingredient`, 80);
  if (!ingredient) throw new InputError(`${field}.ingredient`, "the line names no ingredient");
  const raw = o.quantite;
  const quantite = raw === undefined || raw === null || raw === "" ? null : typeof raw === "string" ? Number(raw.replace(",", ".")) : raw;
  if (quantite !== null && (typeof quantite !== "number" || !Number.isFinite(quantite) || quantite <= 0)) {
    throw new InputError(`${field}.quantite`, "quantite must be a number above 0");
  }
  const unite = o.unite === undefined || o.unite === null || o.unite === "" ? null : o.unite;
  if (unite !== null && (typeof unite !== "string" || !unitById(unite))) throw new InputError(`${field}.unite`, "unite must be a unit's id (GET /api/unites)");
  return {
    ingredient,
    quantite: quantite as number | null,
    unite: unite as string | null,
    libelle: text(o.libelle, `${field}.libelle`, 40) || null,
    optionnel: o.optionnel === true,
  };
}

/** A recipe's fields, checked; its ingredients from a list (lines or objects) or a text, one line each. */
export function parseRecipe(body: unknown): RecipeInput {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  const titre = text(b.titre, "titre", 120).replace(/\s+/g, " ");
  if (!titre) throw new InputError("titre", "titre is required");
  const tagsRaw = typeof b.tags === "string" ? b.tags.split(",") : (b.tags ?? []);
  if (!Array.isArray(tagsRaw)) throw new InputError("tags", "tags must be a list of words");
  const tags = [...new Set(tagsRaw.map((t) => text(t, "tags", 30).toLowerCase()).filter(Boolean))];
  if (b.favori !== undefined && typeof b.favori !== "boolean") throw new InputError("favori", "favori must be true or false");
  const lines =
    typeof b.ingredients_texte === "string"
      ? b.ingredients_texte.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      : (b.ingredients ?? []);
  if (!Array.isArray(lines)) throw new InputError("ingredients", "ingredients must be a list");
  if (lines.length > 60) throw new InputError("ingredients", "60 ingredients at most");
  return {
    titre,
    portions: whole(b.portions, "portions", { required: true }) as number,
    temps: whole(b.temps, "temps"),
    tags,
    favori: b.favori === true,
    etapes: text(b.etapes, "etapes", 10000),
    notes: text(b.notes, "notes", 4000),
    variantes: text(b.variantes, "variantes", 4000),
    source: text(b.source, "source", 300) || null,
    ingredients: lines.map(line).filter((l) => l.ingredient),
  };
}

// --- lines in words, scaled ---

function fr(n: number): string {
  return n.toLocaleString("fr-FR", { maximumFractionDigits: 2, useGrouping: false });
}

/** A line in words: « 500 g · bœuf haché », « 2 · oignon », « une pincée · sel », « sel », « (facultatif) » after. */
export function lineText(l: Pick<LineInput, "quantite" | "unite" | "libelle" | "optionnel">, nom: string, factor = 1): string {
  let amount = "";
  if (l.quantite !== null) {
    const unit = l.unite ? unitById(l.unite) : null;
    amount = unit && unit.id !== "piece" ? `${fr(l.quantite * factor)} ${unit.label}` : fr(l.quantite * factor);
  } else if (l.libelle) amount = l.libelle;
  return `${amount ? `${amount} · ` : ""}${nom}${l.optionnel ? " (facultatif)" : ""}`;
}

/** A line's quantity in the ingredient's base unit, scaled; a count without unit is in pieces. */
export function lineBase(
  l: Pick<LineInput, "quantite" | "unite">,
  ing: Pick<Ingredient, "unite" | "poids_piece" | "densite">,
  factor = 1,
): { base: number | null; a_verifier: boolean } {
  if (l.quantite === null) return { base: null, a_verifier: false };
  const unit = unitById(l.unite ?? "piece") as Unit;
  const r = toBase(l.quantite * factor, unit, ing);
  return r.ok ? { base: r.value, a_verifier: false } : { base: null, a_verifier: true };
}

// --- search and « avec ce que j'ai » ---

/**
 * Whether a recipe matches a search: every word asked starts a word of its title, its tags or its ingredients'
 * names, accents and plurals aside (« oeufs » finds « œuf », not « bœuf »).
 */
export function matches(r: Pick<Recipe, "titre" | "tags" | "ingredients">, q: string): boolean {
  const asked = nameKey(q).split(" ").filter(Boolean);
  if (!asked.length) return true;
  const text = [r.titre, ...r.tags, ...r.ingredients.map((i) => i.ingredient.nom)].join(" ");
  const words = new Set([...nameKey(text).split(" "), ...plain(text).split(" ")]);
  return asked.every((w) => [...words].some((x) => x.startsWith(w)));
}

export interface WithStock {
  /** Its required ingredients the stock holds, out of how many. */
  en_stock: number;
  total: number;
  manquants: string[];
  /** Its ingredients among « à consommer d'abord ». */
  a_finir: string[];
}

/**
 * How a recipe stands against the stock: which of its required ingredients the stock holds, which are missing, and
 * which are among the products to finish first. `held` is the ingredients the stock holds; `toFinish` those to eat first.
 */
export function againstStock(r: Pick<Recipe, "ingredients">, held: Set<string>, toFinish: Set<string>): WithStock {
  const required = r.ingredients.filter((l) => !l.optionnel);
  const ids = new Set<string>();
  const out: WithStock = { en_stock: 0, total: 0, manquants: [], a_finir: [] };
  for (const l of required) {
    if (ids.has(l.ingredient.id)) continue;
    ids.add(l.ingredient.id);
    out.total++;
    if (held.has(l.ingredient.id)) out.en_stock++;
    else out.manquants.push(l.ingredient.nom);
  }
  for (const l of r.ingredients) if (toFinish.has(l.ingredient.id) && !out.a_finir.includes(l.ingredient.nom)) out.a_finir.push(l.ingredient.nom);
  return out;
}

/**
 * « Avec ce que j'ai »: the recipes that use the products to finish first, then by the share of their ingredients the
 * stock holds, then the fewest missing, favourites before the others at a tie, then by title.
 */
export function rankWithStock<R extends Pick<Recipe, "titre" | "favori">>(items: (R & { stock: WithStock })[]): (R & { stock: WithStock })[] {
  const share = (s: WithStock) => (s.total ? s.en_stock / s.total : 0);
  return [...items].sort(
    (a, b) =>
      b.stock.a_finir.length - a.stock.a_finir.length ||
      share(b.stock) - share(a.stock) ||
      a.stock.manquants.length - b.stock.manquants.length ||
      Number(b.favori) - Number(a.favori) ||
      a.titre.localeCompare(b.titre, "fr"),
  );
}
