// The ingredient catalogue's model (SPEC §3): what an ingredient is, and the checks of every input before the store
// writes it. An ingredient is counted in one base unit; its weight per piece and its density let other units convert
// to it (src/core/units.ts); its pack is what the computed list rounds to. No Node import: it runs in any host.
import { BASE_UNITS, nameKey, type BaseUnit } from "./units.ts";

export const PLACES = ["frigo", "congelateur", "placard", "cellier", "autre"] as const;
export type Place = (typeof PLACES)[number];

/** The catalogue's version: its rows carry it, a new field is additive. */
export const CATALOGUE_VERSION = 1;

export interface Ingredient {
  id: string;
  nom: string;
  alias: string[];
  rayon: string;
  unite: BaseUnit;
  poids_piece: number | null;
  densite: number | null;
  paquet: { quantite: number; libelle: string | null } | null;
  lieu_defaut: Place | null;
  base: boolean;
  seuil: number | null;
  duree_conseillee: number | null;
  origine: "graine" | "main";
  version: number;
  created_at: string;
  updated_at: string;
}

/** What a caller gives to create one: everything but the id, the origin and the dates. */
export type NewIngredient = Omit<Ingredient, "id" | "origine" | "version" | "created_at" | "updated_at">;
export type IngredientPatch = Partial<NewIngredient>;

/** A refused input: its field and why, answered as a 400. */
export class InputError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

const TEXT_MAX = 80;

function text(v: unknown, field: string, required: boolean): string | null {
  if (v === undefined || v === null || v === "") {
    if (required) throw new InputError(field, `${field} is required`);
    return null;
  }
  if (typeof v !== "string") throw new InputError(field, `${field} must be text`);
  const t = v.replace(/\s+/g, " ").trim();
  if (!t) {
    if (required) throw new InputError(field, `${field} is required`);
    return null;
  }
  if (t.length > TEXT_MAX) throw new InputError(field, `${field} is ${TEXT_MAX} characters at most`);
  return t;
}

function positive(v: unknown, field: string, { zero = false } = {}): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || (!zero && n === 0)) {
    throw new InputError(field, `${field} must be a number ${zero ? "of 0 or more" : "above 0"}`);
  }
  return n;
}

function wholeDays(v: unknown, field: string): number | null {
  const n = positive(v, field);
  if (n !== null && !Number.isInteger(n)) throw new InputError(field, `${field} must be a whole number of days`);
  return n;
}

function aliases(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  const list = typeof v === "string" ? v.split(",") : v;
  if (!Array.isArray(list)) throw new InputError("alias", "alias must be a list of names");
  const out: string[] = [];
  for (const a of list) {
    const t = text(a, "alias", false);
    if (t && !out.some((o) => nameKey(o) === nameKey(t))) out.push(t);
  }
  if (out.length > 20) throw new InputError("alias", "20 aliases at most");
  return out;
}

function pack(v: unknown): Ingredient["paquet"] {
  if (v === undefined || v === null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new InputError("paquet", "paquet must be { quantite, libelle }");
  const o = v as Record<string, unknown>;
  const quantite = positive(o.quantite, "paquet.quantite");
  if (quantite === null) return null;
  return { quantite, libelle: text(o.libelle, "paquet.libelle", false) };
}

function check(n: NewIngredient): NewIngredient {
  // An ingredient's own names must not repeat each other.
  const own = nameKey(n.nom);
  n.alias = n.alias.filter((a) => nameKey(a) !== own);
  if (n.base && n.seuil === null) throw new InputError("seuil", "a staple needs its threshold (seuil)");
  return n;
}

/** The fields of a new ingredient, checked. */
export function parseNewIngredient(body: unknown): NewIngredient {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  const unite = b.unite;
  if (typeof unite !== "string" || !(BASE_UNITS as readonly string[]).includes(unite)) {
    throw new InputError("unite", `unite must be one of ${BASE_UNITS.join(", ")}`);
  }
  const lieu = b.lieu_defaut;
  if (lieu !== undefined && lieu !== null && lieu !== "" && !(PLACES as readonly unknown[]).includes(lieu)) {
    throw new InputError("lieu_defaut", `lieu_defaut must be one of ${PLACES.join(", ")}`);
  }
  if (b.base !== undefined && typeof b.base !== "boolean") throw new InputError("base", "base must be true or false");
  return check({
    nom: text(b.nom, "nom", true) as string,
    alias: aliases(b.alias),
    rayon: text(b.rayon, "rayon", true) as string,
    unite: unite as BaseUnit,
    poids_piece: positive(b.poids_piece, "poids_piece"),
    densite: positive(b.densite, "densite"),
    paquet: pack(b.paquet),
    lieu_defaut: lieu ? (lieu as Place) : null,
    base: b.base === true,
    seuil: positive(b.seuil, "seuil", { zero: true }),
    duree_conseillee: wholeDays(b.duree_conseillee, "duree_conseillee"),
  });
}

/** A patch over a stored ingredient: the fields given replace the stored ones, then the whole is checked again. */
export function applyPatch(stored: Ingredient, body: unknown): NewIngredient {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const current: Record<string, unknown> = {
    nom: stored.nom,
    alias: stored.alias,
    rayon: stored.rayon,
    unite: stored.unite,
    poids_piece: stored.poids_piece,
    densite: stored.densite,
    paquet: stored.paquet,
    lieu_defaut: stored.lieu_defaut,
    base: stored.base,
    seuil: stored.seuil,
    duree_conseillee: stored.duree_conseillee,
  };
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) if (k in current) current[k] = v;
  return parseNewIngredient(current);
}

/** Every name an ingredient answers to, as keys: its name first, then its aliases, without repeats. */
export function namesOf(n: Pick<NewIngredient, "nom" | "alias">): string[] {
  return [...new Set([n.nom, ...n.alias].map(nameKey))];
}
