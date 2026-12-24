// The shopping list's store (SPEC §2 Courses, §4; GM-4). The computed lines are computed at each read from the week's
// dishes not yet cooked (Week, Recipes scaled to each dish), the stock (Stock, core `have`) and the catalogue's staples.
// A computed line checked at the shop adds what it buys to the stock (one product, in the ingredient's own place) and
// stays on the list, checked, until « Vider les cochés »; unchecking it takes that product out again. Lines written by
// hand (non-food ones too, GM-4) are stored as they are.
import type { SqlDb } from "@hub/web-kit/store";
import { InputError, type Ingredient } from "../core/catalogue.ts";
import { computeList, type ComputedLine, type DishNeeds, type IngredientInfo } from "../core/list.ts";
import { have } from "../core/stock.ts";
import { formatQuantity, nameKey, parseQuantity, unitById, type Unit } from "../core/units.ts";
import { checkWeek, isoWeek } from "../core/week.ts";
import type { Catalogue } from "./catalogue.ts";
import type { Recipes } from "./recipes.ts";
import type { Stock } from "./stock.ts";
import type { Week } from "./week.ts";

export const HAND_AISLE = "Divers";

/** One line of the list as the page reads it. */
export type ListItem =
  | ({ type: "calcul"; id: string; rayon: string; coche: false } & ComputedLine)
  | { type: "coche"; id: string; rayon: string; coche: true; ingredient: Pick<Ingredient, "id" | "nom" | "rayon" | "unite">; texte: string; detail: string }
  | { type: "main"; id: string; rayon: string; coche: boolean; texte: string };

export interface ListView {
  semaine: string;
  /** The dishes counted: the week's, not yet cooked. */
  plats: number;
  rayons: { rayon: string; lignes: ListItem[] }[];
  /** Lines still to buy. */
  a_acheter: number;
}

interface CheckRow {
  id: string;
  semaine: string;
  ingredient_id: string;
  produit_id: string | null;
  quantite: number | null;
  texte: string;
  i_nom: string;
  i_rayon: string;
  i_unite: Ingredient["unite"];
}

interface HandRow {
  id: string;
  texte: string;
  rayon: string;
  coche: number;
}

const FRENCH = new Intl.Collator("fr", { sensitivity: "base" });

export interface ListOptions {
  now?: () => Date;
  newId?: () => string;
}

export class ShoppingList {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: SqlDb,
    private readonly catalogue: Catalogue,
    private readonly stock: Stock,
    private readonly recipes: Recipes,
    private readonly week: Week,
    { now = () => new Date(), newId = () => crypto.randomUUID() }: ListOptions = {},
  ) {
    this.now = now;
    this.newId = newId;
  }

  /** The week asked (YYYY-Www), else this week. */
  weekOf(asked?: string): string {
    return asked ? checkWeek(asked) : isoWeek(this.stock.today());
  }

  /** The computed lines for a week's dishes not yet cooked, and how many dishes they count. */
  async compute(semaine: string): Promise<{ lines: ComputedLine[]; plats: number; ingredients: Map<string, Ingredient> }> {
    const dishes = (await this.week.list(semaine)).filter((d) => !d.cuisine_le);
    const needs: DishNeeds[] = [];
    for (const d of dishes) {
      const r = await this.recipes.get(d.recette_id, d.portions);
      if (r) needs.push({ titre: r.titre, lines: r.ingredients });
    }
    const ingredients = new Map((await this.catalogue.list()).map((i) => [i.id, i]));
    const byIngredient = new Map<string, { quantite: number | null; niveau: string | null }[]>();
    for (const p of await this.stock.list()) byIngredient.set(p.ingredient_id, [...(byIngredient.get(p.ingredient_id) ?? []), p]);
    const held = new Map<string, { quantite: number; incertain: boolean }>();
    for (const [id, products] of byIngredient) {
      const ing = ingredients.get(id);
      if (ing) held.set(id, have(products as Parameters<typeof have>[0], ing));
    }
    return { lines: computeList(needs, ingredients as Map<string, IngredientInfo>, held), plats: dishes.length, ingredients };
  }

  /** The list of a week, by aisle: the lines to buy, the lines checked, the lines by hand. */
  async view(semaine: string): Promise<ListView> {
    const [{ lines, plats }, checks, hand] = await Promise.all([this.compute(semaine), this.checks(semaine), this.db.all<HandRow>("SELECT * FROM courses_main")]);
    const items: ListItem[] = [
      ...lines.map((l) => ({ type: "calcul" as const, id: l.ingredient.id, rayon: l.ingredient.rayon, coche: false as const, ...l })),
      ...checks.map((c) => ({
        type: "coche" as const,
        id: c.id,
        rayon: c.i_rayon,
        coche: true as const,
        ingredient: { id: c.ingredient_id, nom: c.i_nom, rayon: c.i_rayon, unite: c.i_unite },
        texte: c.texte,
        detail: c.quantite === null ? "ajouté au stock" : `${formatQuantity(c.quantite, c.i_unite)} ajouté au stock`,
      })),
      ...hand.map((h) => ({ type: "main" as const, id: h.id, rayon: h.rayon, coche: h.coche === 1, texte: h.texte })),
    ];
    const aisles = [...new Set(items.map((i) => i.rayon))].sort((a, b) => (a === HAND_AISLE ? 1 : b === HAND_AISLE ? -1 : FRENCH.compare(a, b)));
    const name = (i: ListItem) => (i.type === "main" ? i.texte : i.ingredient.nom);
    return {
      semaine,
      plats,
      rayons: aisles.map((rayon) => ({
        rayon,
        lignes: items.filter((i) => i.rayon === rayon).sort((a, b) => Number(a.coche) - Number(b.coche) || FRENCH.compare(name(a), name(b))),
      })),
      a_acheter: items.filter((i) => !i.coche).length,
    };
  }

  private checks(semaine: string): Promise<CheckRow[]> {
    return this.db.all<CheckRow>(
      `SELECT c.*, i.nom AS i_nom, i.rayon AS i_rayon, i.unite AS i_unite
       FROM courses_coches c JOIN ingredients i ON i.id = c.ingredient_id WHERE c.semaine = ?`,
      [semaine],
    );
  }

  /**
   * Checks a computed line: what it buys (its packs, or its figure; one pack or « plein » for a line to plan) enters
   * the stock in the ingredient's own place, and the line stays checked. Null when the week's list has no such line.
   */
  async check(semaine: string, ingredientId: string): Promise<ListView | null> {
    const { lines, ingredients } = await this.compute(semaine);
    const line = lines.find((l) => l.ingredient.id === ingredientId);
    const ing = ingredients.get(ingredientId);
    if (!line || !ing) return null;
    const product = await this.stock.add({
      ingredient: ing.id,
      quantity: line.achat,
      unit: line.achat === null ? null : (unitById(ing.unite) as Unit),
    });
    await this.db.run(
      "INSERT INTO courses_coches (id, semaine, ingredient_id, produit_id, quantite, texte, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [this.newId(), semaine, ing.id, product.id, product.quantite, line.texte, this.now().toISOString()],
    );
    return this.view(semaine);
  }

  /** Unchecks a line checked by mistake: the product it added leaves the stock (when it is still there). */
  async uncheck(id: string): Promise<boolean> {
    const row = await this.db.first<CheckRow>("SELECT * FROM courses_coches WHERE id = ?", [id]);
    if (!row) return false;
    if (row.produit_id) await this.stock.remove(row.produit_id);
    await this.db.run("DELETE FROM courses_coches WHERE id = ?", [id]);
    return true;
  }

  /** « Vider les cochés »: the checked lines leave the list (what they added stays in the stock). */
  async clear(semaine: string): Promise<number> {
    const [a, b] = await this.db.batch([
      { sql: "DELETE FROM courses_coches WHERE semaine = ?", params: [semaine] },
      { sql: "DELETE FROM courses_main WHERE coche = 1", params: [] },
    ]);
    return (a ?? 0) + (b ?? 0);
  }

  /**
   * A line written by hand: « lessive », « 2 l lait ». Its aisle is the one given, else the catalogue's for the product
   * it names, else « Divers » (GM-4: the non-food lines live here).
   */
  async addHand(body: unknown): Promise<HandRow> {
    if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
    const b = body as Record<string, unknown>;
    const texte = typeof b.texte === "string" ? b.texte.replace(/\s+/g, " ").trim() : "";
    if (!texte || texte.length > 120) throw new InputError("texte", "Écris ce qu'il faut acheter (120 caractères au plus).");
    let rayon = typeof b.rayon === "string" ? b.rayon.trim() : "";
    if (!rayon) {
      const named = parseQuantity(texte).rest;
      rayon = (nameKey(named) && (await this.catalogue.find(named))?.rayon) || HAND_AISLE;
    }
    const id = this.newId();
    await this.db.run("INSERT INTO courses_main (id, texte, rayon, coche, created_at) VALUES (?, ?, ?, 0, ?)", [id, texte, rayon, this.now().toISOString()]);
    return { id, texte, rayon, coche: 0 };
  }

  /** Checks or unchecks a line by hand; false when it is not there. */
  async setHand(id: string, coche: unknown): Promise<boolean> {
    if (typeof coche !== "boolean") throw new InputError("coche", "coche must be true or false");
    return (await this.db.run("UPDATE courses_main SET coche = ? WHERE id = ?", [coche ? 1 : 0, id])).changes > 0;
  }

  async removeHand(id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM courses_main WHERE id = ?", [id])).changes > 0;
  }
}
