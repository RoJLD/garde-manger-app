// The week's store over the kit's SqlDb (SPEC §2 Semaine, §3 Plat; GM-3): the dishes of an ISO week, each a recipe
// and its portions, a day optional. Cooking a dish takes its ingredients, scaled to its portions, out of the stock
// (Stock.consume) and says what was taken, what the stock lacked, and what it could not measure.
import type { SqlDb } from "@hub/web-kit/store";
import { InputError } from "../core/catalogue.ts";
import { formatQuantity } from "../core/units.ts";
import { parseDishPatch, parseNewDish, weekDays, type Dish } from "../core/week.ts";
import { Conflict } from "./catalogue.ts";
import type { Recipes } from "./recipes.ts";
import type { Stock } from "./stock.ts";

/** A dish as the page reads it: its recipe's title and portions beside its own. */
export interface DishView extends Dish {
  recette: { id: string; titre: string; portions: number };
}

/** What cooking a dish did to the stock, line by line. */
export interface CookReport {
  plat: DishView;
  /** Taken out: the ingredient and how much (« 750 g »). */
  pris: { nom: string; texte: string }[];
  /** What the stock lacked, and how much. */
  manquants: { nom: string; texte: string }[];
  /** Products counted by level, left as they are. */
  niveaux: string[];
  /** Lines with a quantity that does not convert, left as they are. */
  a_verifier: string[];
}

interface Row extends Dish {
  r_titre: string;
  r_portions: number;
}

const SELECT = "SELECT p.*, r.titre AS r_titre, r.portions AS r_portions FROM plats p JOIN recettes r ON r.id = p.recette_id";

function view(r: Row): DishView {
  return {
    id: r.id,
    semaine: r.semaine,
    recette_id: r.recette_id,
    portions: r.portions,
    jour: r.jour,
    cuisine_le: r.cuisine_le,
    recette: { id: r.recette_id, titre: r.r_titre, portions: r.r_portions },
  };
}

export interface WeekOptions {
  now?: () => Date;
  newId?: () => string;
}

export class Week {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: SqlDb,
    private readonly recipes: Recipes,
    private readonly stock: Stock,
    { now = () => new Date(), newId = () => crypto.randomUUID() }: WeekOptions = {},
  ) {
    this.now = now;
    this.newId = newId;
  }

  /** A week's dishes: by day (the ones without a day last), then as added. */
  async list(semaine: string): Promise<DishView[]> {
    weekDays(semaine);
    const rows = await this.db.all<Row & { created_at: string }>(`${SELECT} WHERE p.semaine = ?`, [semaine]);
    return rows.sort((a, b) => (a.jour ?? "9").localeCompare(b.jour ?? "9") || a.created_at.localeCompare(b.created_at)).map(view);
  }

  async get(id: string): Promise<DishView | null> {
    const r = await this.db.first<Row>(`${SELECT} WHERE p.id = ?`, [id]);
    return r ? view(r) : null;
  }

  /** Adds a dish: a recipe, its portions (the recipe's by default), a day optional. */
  async add(body: unknown): Promise<DishView> {
    const d = parseNewDish(body, this.stock.today());
    const recipe = await this.recipes.get(d.recette);
    if (!recipe) throw new InputError("recette", "no such recipe");
    const id = this.newId();
    await this.db.run("INSERT INTO plats (id, semaine, recette_id, portions, jour, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
      id,
      d.semaine,
      recipe.id,
      d.portions ?? recipe.portions,
      d.jour,
      this.now().toISOString(),
    ]);
    return (await this.get(id)) as DishView;
  }

  async update(id: string, body: unknown): Promise<DishView | null> {
    const dish = await this.get(id);
    if (!dish) return null;
    const p = parseDishPatch(body, dish.semaine);
    if (p.portions !== undefined) await this.db.run("UPDATE plats SET portions = ? WHERE id = ?", [p.portions, id]);
    if (p.jour !== undefined) await this.db.run("UPDATE plats SET jour = ? WHERE id = ?", [p.jour, id]);
    return this.get(id);
  }

  async remove(id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM plats WHERE id = ?", [id])).changes > 0;
  }

  /**
   * Cooks a dish: its recipe's required lines, scaled to its portions and turned into each ingredient's base unit,
   * come out of the stock; the dish keeps the day. A dish already cooked is refused. Null when it is not there.
   */
  async cook(id: string): Promise<CookReport | null> {
    const dish = await this.get(id);
    if (!dish) return null;
    if (dish.cuisine_le) throw new Conflict(`Ce plat est déjà cuisiné (le ${dish.cuisine_le})`);
    const recipe = await this.recipes.get(dish.recette_id, dish.portions);
    const report: Omit<CookReport, "plat"> = { pris: [], manquants: [], niveaux: [], a_verifier: [] };
    for (const line of recipe?.ingredients ?? []) {
      if (line.optionnel) continue;
      if (line.a_verifier) {
        report.a_verifier.push(line.ingredient.nom);
        continue;
      }
      if (line.base === null) continue;
      const c = await this.stock.consume(line.ingredient.id, line.base);
      if (c.pris > 0) report.pris.push({ nom: line.ingredient.nom, texte: formatQuantity(c.pris, line.ingredient.unite) });
      if (c.manque > 0) report.manquants.push({ nom: line.ingredient.nom, texte: formatQuantity(c.manque, line.ingredient.unite) });
      if (c.niveaux) report.niveaux.push(line.ingredient.nom);
    }
    await this.db.run("UPDATE plats SET cuisine_le = ? WHERE id = ?", [this.stock.today(), id]);
    return { plat: (await this.get(id)) as DishView, ...report };
  }
}
