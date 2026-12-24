// The week's model (SPEC §2 Semaine, §3 Plat; GM-3): ISO weeks and their days, a dish's checks (a recipe, its
// portions, a day optional within its week), and how cooking a dish takes its ingredients out of the stock: the
// products opened first, then the earliest limit, then the oldest, by quantity; a product counted by level cannot be
// measured and is left as is, said so. No Node import.
import { InputError } from "./catalogue.ts";
import { addDays, checkDay } from "./stock.ts";

const WEEK = /^(\d{4})-W(\d{2})$/;

/** The ISO week of a day (YYYY-MM-DD): « 2026-W50 ». Weeks start on Monday; week 1 holds the year's first Thursday. */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const weekday = (d.getUTCDay() + 6) % 7; // Monday 0 .. Sunday 6
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - weekday + 3);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const firstThursday = new Date(jan4);
  firstThursday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** The Monday of an ISO week. */
export function weekStart(week: string): string {
  const m = WEEK.exec(week);
  if (!m) throw new InputError("semaine", "semaine must be an ISO week, YYYY-Www");
  const year = Number(m[1]);
  const jan4 = `${year}-01-04`;
  const monday1 = addDays(jan4, -((new Date(`${jan4}T00:00:00Z`).getUTCDay() + 6) % 7));
  return addDays(monday1, (Number(m[2]) - 1) * 7);
}

/** The seven days of an ISO week, Monday first. */
export function weekDays(week: string): string[] {
  const monday = weekStart(week);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function shiftWeek(week: string, n: number): string {
  return isoWeek(addDays(weekStart(week), 7 * n));
}

/** A week given by a caller, checked: YYYY-Www, a week that exists. */
export function checkWeek(v: unknown): string {
  if (typeof v !== "string" || !WEEK.test(v)) throw new InputError("semaine", "semaine must be an ISO week, YYYY-Www");
  if (isoWeek(weekStart(v)) !== v) throw new InputError("semaine", "that week does not exist");
  return v;
}

export interface Dish {
  id: string;
  semaine: string;
  recette_id: string;
  portions: number;
  jour: string | null;
  cuisine_le: string | null;
}

function portions(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > 1000) throw new InputError("portions", "portions must be a whole number above 0");
  return n;
}

/** A new dish: its recipe (id), its portions (null: the recipe's), its day (optional) and its week (the day's, else `today`'s). */
export function parseNewDish(body: unknown, today: string): { recette: string; portions: number | null; jour: string | null; semaine: string } {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  if (typeof b.recette !== "string" || !b.recette) throw new InputError("recette", "recette is required (a recipe's id)");
  const jour = checkDay(b.jour, "jour");
  const semaine = b.semaine === undefined || b.semaine === null || b.semaine === "" ? isoWeek(jour ?? today) : checkWeek(b.semaine);
  if (jour && isoWeek(jour) !== semaine) throw new InputError("jour", "jour must be a day of that week");
  return { recette: b.recette, portions: portions(b.portions), jour, semaine };
}

/** A dish's patch: its portions, its day (null: no day), within its week. */
export function parseDishPatch(body: unknown, semaine: string): { portions?: number; jour?: string | null } {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  const out: { portions?: number; jour?: string | null } = {};
  if (b.portions !== undefined) {
    const p = portions(b.portions);
    if (p === null) throw new InputError("portions", "portions must be a whole number above 0");
    out.portions = p;
  }
  if (b.jour !== undefined) {
    const jour = checkDay(b.jour, "jour");
    if (jour && isoWeek(jour) !== semaine) throw new InputError("jour", "jour must be a day of that week");
    out.jour = jour;
  }
  return out;
}

// --- cooking: what to take out of the stock ---

export interface Held {
  id: string;
  quantite: number | null;
  niveau: string | null;
  limite: string | null;
  ouvert_le: string | null;
  ajoute_le: string;
}

export interface Consumption {
  /** Each product touched: its new quantity, or null when it is used up (taken out). */
  changes: { id: string; quantite: number | null }[];
  /** What was taken, in the base unit. */
  pris: number;
  /** What the stock lacked, in the base unit. */
  manque: number;
  /** True when products counted by level were left as they are. */
  niveaux: boolean;
}

/**
 * How `need` (in the base unit) comes out of an ingredient's products: opened first, then the earliest limit (none
 * last), then the oldest; each product by quantity gives what it holds; one used up is taken out. A product counted by
 * level is not measured: it stays, and the answer says so when some of the need is left.
 */
export function planConsume(products: Held[], need: number): Consumption {
  const order = [...products].sort(
    (a, b) =>
      Number(b.ouvert_le !== null) - Number(a.ouvert_le !== null) ||
      (a.limite ?? "9999").localeCompare(b.limite ?? "9999") ||
      a.ajoute_le.localeCompare(b.ajoute_le),
  );
  const out: Consumption = { changes: [], pris: 0, manque: 0, niveaux: false };
  let left = need;
  for (const p of order) {
    if (left <= 1e-9) break;
    if (p.quantite === null) continue;
    const take = Math.min(p.quantite, left);
    if (take <= 0) continue;
    left -= take;
    out.pris += take;
    const rest = p.quantite - take;
    out.changes.push({ id: p.id, quantite: rest <= 1e-9 ? null : rest });
  }
  if (left > 1e-9) {
    out.niveaux = order.some((p) => p.quantite === null);
    out.manque = out.niveaux ? 0 : left;
  }
  return out;
}
