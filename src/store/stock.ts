// The stock's store over the kit's SqlDb: the household's places and the products in them (SPEC §2 Stock, §3). A
// product's ingredient comes from the catalogue (src/store/catalogue.ts); its amount is checked by the core
// (src/core/stock.ts) and stored in the ingredient's base unit or as a level, never both.
import type { SqlDb } from "@hub/web-kit/store";
import { InputError, type Ingredient, type Place } from "../core/catalogue.ts";
import {
  amountText,
  checkDay,
  DEFAULT_PLACES,
  firstToEat,
  limitOf,
  localDay,
  parseNewPlace,
  parseProductPatch,
  parseQuickEntry,
  resolveAmount,
  statusOf,
  STOCK_VERSION,
  type Level,
  type Lieu,
  type ProduitVue,
} from "../core/stock.ts";
import { unitById, unitOf, type Unit } from "../core/units.ts";
import { planConsume, type Consumption } from "../core/week.ts";
import { Conflict, type Catalogue } from "./catalogue.ts";

/** A product named by no ingredient of the catalogue: the page offers to add it. Answered as a 404 with its name. */
export class UnknownIngredient extends Error {
  constructor(readonly nom: string) {
    super(`« ${nom} » n'est pas dans les ingrédients`);
  }
}

const FRENCH = new Intl.Collator("fr", { sensitivity: "base" });

interface Row {
  id: string;
  ingredient_id: string;
  lieu_id: string;
  quantite: number | null;
  niveau: Level | null;
  date: string | null;
  ouvert_le: string | null;
  ajoute_le: string;
  i_nom: string;
  i_unite: Ingredient["unite"];
  i_rayon: string;
  i_duree: number | null;
  l_nom: string;
  l_type: Place;
  l_position: number;
}

const SELECT = `SELECT p.*, i.nom AS i_nom, i.unite AS i_unite, i.rayon AS i_rayon, i.duree_conseillee AS i_duree,
  l.nom AS l_nom, l.type AS l_type, l.position AS l_position
  FROM produits p JOIN ingredients i ON i.id = p.ingredient_id JOIN lieux l ON l.id = p.lieu_id`;

export interface StockOptions {
  now?: () => Date;
  newId?: () => string;
  timeZone?: string;
}

/** What a caller gives to add a product (the API's POST /api/stock). */
export interface NewProduct {
  ingredient: string;
  lieu_id?: string | null;
  quantity: number | null;
  unit: Unit | null;
  niveau?: unknown;
  date?: unknown;
  ouvert_le?: unknown;
  /** A typed line's count without unit is in pieces (or packs); the API's quantity without unit is in the base unit. */
  typed?: boolean;
}

export class Stock {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly timeZone: string;

  constructor(
    private readonly db: SqlDb,
    private readonly catalogue: Catalogue,
    { now = () => new Date(), newId = () => crypto.randomUUID(), timeZone = "Europe/Paris" }: StockOptions = {},
  ) {
    this.now = now;
    this.newId = newId;
    this.timeZone = timeZone;
  }

  today(): string {
    return localDay(this.now(), this.timeZone);
  }

  // --- places ---

  /** Writes the default places into a household that has none; answers how many. */
  async ensurePlaces(): Promise<number> {
    if ((await this.places()).length) return 0;
    const at = this.now().toISOString();
    await this.db.batch(
      DEFAULT_PLACES.map((p, i) => ({
        sql: "INSERT INTO lieux (id, nom, type, position, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [this.newId(), p.nom, p.type, i, at],
      })),
    );
    return DEFAULT_PLACES.length;
  }

  async places(): Promise<Lieu[]> {
    return this.db.all<Lieu>("SELECT id, nom, type, maison_ref, position FROM lieux ORDER BY position, nom");
  }

  async addPlace(body: unknown): Promise<Lieu> {
    const { nom, type } = parseNewPlace(body);
    const id = this.newId();
    const last = await this.db.first<{ m: number | null }>("SELECT MAX(position) AS m FROM lieux");
    await this.db.run("INSERT INTO lieux (id, nom, type, position, created_at) VALUES (?, ?, ?, ?, ?)", [
      id,
      nom,
      type,
      (last?.m ?? -1) + 1,
      this.now().toISOString(),
    ]);
    return (await this.places()).find((l) => l.id === id) as Lieu;
  }

  /** Removes an empty place; a place that holds products is refused. False when it was not there. */
  async removePlace(id: string): Promise<boolean> {
    const n = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM produits WHERE lieu_id = ?", [id]);
    if (n && n.n > 0) throw new Conflict(`Ce lieu contient encore ${n.n} produit(s) : déplace-les d'abord`);
    return (await this.db.run("DELETE FROM lieux WHERE id = ?", [id])).changes > 0;
  }

  // --- products ---

  private view(r: Row, today: string): ProduitVue {
    const { limite, estimee } = limitOf(r, { duree_conseillee: r.i_duree });
    return {
      id: r.id,
      ingredient_id: r.ingredient_id,
      lieu_id: r.lieu_id,
      quantite: r.quantite,
      niveau: r.niveau,
      date: r.date,
      ouvert_le: r.ouvert_le,
      ajoute_le: r.ajoute_le,
      ingredient: { id: r.ingredient_id, nom: r.i_nom, unite: r.i_unite, rayon: r.i_rayon },
      lieu: { id: r.lieu_id, nom: r.l_nom, type: r.l_type },
      texte: amountText(r, r.i_unite),
      limite,
      limite_estimee: estimee,
      statut: statusOf(limite, r.ouvert_le !== null, today),
    };
  }

  /** The products, by place then name. */
  async list(): Promise<ProduitVue[]> {
    const today = this.today();
    const rows = await this.db.all<Row>(SELECT);
    return rows
      .sort((a, b) => a.l_position - b.l_position || FRENCH.compare(a.i_nom, b.i_nom) || a.ajoute_le.localeCompare(b.ajoute_le))
      .map((r) => this.view(r, today));
  }

  /** « À consommer d'abord »: past their limit, within three days of it, or open. */
  async firstToEat(): Promise<ProduitVue[]> {
    return firstToEat(await this.list());
  }

  async get(id: string): Promise<ProduitVue | null> {
    const r = await this.db.first<Row>(`${SELECT} WHERE p.id = ?`, [id]);
    return r ? this.view(r, this.today()) : null;
  }

  /** The products of an ingredient, for what the stock holds of it (core `have`). */
  async ofIngredient(ingredientId: string): Promise<ProduitVue[]> {
    return (await this.list()).filter((p) => p.ingredient_id === ingredientId);
  }

  private async placeFor(ing: Ingredient, lieuId: string | null | undefined): Promise<Lieu> {
    const lieux = await this.places();
    if (lieuId) {
      const l = lieux.find((x) => x.id === lieuId);
      if (!l) throw new InputError("lieu_id", "no such place");
      return l;
    }
    const l = lieux.find((x) => x.type === ing.lieu_defaut) ?? lieux[0];
    if (!l) throw new InputError("lieu_id", "the household has no place yet");
    return l;
  }

  /** Adds a product of an ingredient (its id or one of its names). */
  async add(n: NewProduct): Promise<ProduitVue> {
    const ing = (await this.catalogue.get(n.ingredient)) ?? (await this.catalogue.find(n.ingredient));
    if (!ing) throw new UnknownIngredient(n.ingredient);
    const lieu = await this.placeFor(ing, n.lieu_id);
    const unit = n.unit ?? (n.typed || n.quantity === null ? null : unitById(ing.unite));
    const amount = resolveAmount(ing, { quantity: n.quantity, unit, niveau: n.niveau });
    const id = this.newId();
    await this.db.run(
      "INSERT INTO produits (id, ingredient_id, lieu_id, quantite, niveau, date, ouvert_le, ajoute_le, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, ing.id, lieu.id, amount.quantite, amount.niveau, checkDay(n.date, "date"), checkDay(n.ouvert_le, "ouvert_le"), this.now().toISOString(), STOCK_VERSION],
    );
    return (await this.get(id)) as ProduitVue;
  }

  /** A line typed in the Stock screen: « 2 yaourts frigo », « lait », « 500 g bœuf haché congel ». */
  async quickAdd(text: unknown): Promise<ProduitVue> {
    if (typeof text !== "string" || !text.trim()) throw new InputError("texte", "Écris un produit : « 2 yaourts frigo ».");
    const q = parseQuickEntry(text, await this.places());
    return this.add({ ingredient: q.name, lieu_id: q.lieu?.id ?? null, quantity: q.quantity, unit: q.unit, typed: true });
  }

  /**
   * Changes a product: its place, its amount (a quantity, in `unite` or the base unit, replaces a level and the other
   * way round), its dates. Null when the product is not there.
   */
  async update(id: string, body: unknown): Promise<ProduitVue | null> {
    const p = await this.get(id);
    if (!p) return null;
    const patch = parseProductPatch(body);
    const ing = (await this.catalogue.get(p.ingredient_id)) as Ingredient;
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const set = (col: string, v: string | number | null) => {
      sets.push(`${col} = ?`);
      params.push(v);
    };
    if (patch.lieu_id !== undefined) set("lieu_id", (await this.placeFor(ing, patch.lieu_id)).id);
    if (patch.quantite !== undefined && patch.quantite !== null) {
      const unit = patch.unite ? (unitById(patch.unite) ?? unitOf(patch.unite)) : unitById(ing.unite);
      if (!unit) throw new InputError("unite", "unite is not a known unit");
      const a = resolveAmount(ing, { quantity: patch.quantite, unit });
      set("quantite", a.quantite);
      set("niveau", null);
    } else if (patch.niveau !== undefined && patch.niveau !== null) {
      set("niveau", patch.niveau);
      set("quantite", null);
    }
    if (patch.date !== undefined) set("date", patch.date);
    if (patch.ouvert_le !== undefined) set("ouvert_le", patch.ouvert_le);
    if (sets.length) await this.db.run(`UPDATE produits SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
    return this.get(id);
  }

  /** Marks a product open today; its limit may move earlier (the ingredient's days once open). */
  async open(id: string): Promise<ProduitVue | null> {
    // A product already open keeps the day it was opened.
    await this.db.run("UPDATE produits SET ouvert_le = ? WHERE id = ? AND ouvert_le IS NULL", [this.today(), id]);
    return this.get(id);
  }

  /**
   * Takes `need` (in the ingredient's base unit) out of its products, as `planConsume` says: opened first, then the
   * earliest limit; a product used up is taken out; a product counted by level stays.
   */
  async consume(ingredientId: string, need: number): Promise<Consumption> {
    const plan = planConsume(await this.ofIngredient(ingredientId), need);
    if (plan.changes.length) {
      await this.db.batch(
        plan.changes.map((c) =>
          c.quantite === null
            ? { sql: "DELETE FROM produits WHERE id = ?", params: [c.id] }
            : { sql: "UPDATE produits SET quantite = ? WHERE id = ?", params: [c.quantite, c.id] },
        ),
      );
    }
    return plan;
  }

  /** Takes a product out (finished, thrown away); false when it was not there. */
  async remove(id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM produits WHERE id = ?", [id])).changes > 0;
  }
}
