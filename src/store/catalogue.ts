// The ingredient catalogue's store over the kit's SqlDb (@hub/web-kit/store: SQLite on the PC, D1 if it is ever
// hosted). Every name an ingredient answers to (its name and its aliases) is a row of ingredient_noms, held by one
// ingredient only: a name already taken is a Conflict, never a second ingredient (SPEC §3).
import type { SqlDb, Statement } from "@hub/web-kit/store";
import {
  applyPatch,
  CATALOGUE_VERSION,
  namesOf,
  type Ingredient,
  type NewIngredient,
  type Place,
} from "../core/catalogue.ts";
import { nameKey, type BaseUnit } from "../core/units.ts";

/** French order: accents and case after the letter, never after « z ». */
const FRENCH = new Intl.Collator("fr", { sensitivity: "base" });

/** A write refused by what is stored: a name another ingredient holds. Answered as a 409. */
export class Conflict extends Error {}

interface Row {
  id: string;
  nom: string;
  alias: string;
  rayon: string;
  unite: BaseUnit;
  poids_piece: number | null;
  densite: number | null;
  paquet_quantite: number | null;
  paquet_libelle: string | null;
  lieu_defaut: Place | null;
  base: number;
  seuil: number | null;
  duree_conseillee: number | null;
  origine: "graine" | "main";
  version: number;
  created_at: string;
  updated_at: string;
}

function fromRow(r: Row): Ingredient {
  return {
    id: r.id,
    nom: r.nom,
    alias: JSON.parse(r.alias) as string[],
    rayon: r.rayon,
    unite: r.unite,
    poids_piece: r.poids_piece,
    densite: r.densite,
    paquet: r.paquet_quantite === null ? null : { quantite: r.paquet_quantite, libelle: r.paquet_libelle },
    lieu_defaut: r.lieu_defaut,
    base: r.base === 1,
    seuil: r.seuil,
    duree_conseillee: r.duree_conseillee,
    origine: r.origine,
    version: r.version,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const COLUMNS =
  "nom, alias, rayon, unite, poids_piece, densite, paquet_quantite, paquet_libelle, lieu_defaut, base, seuil, duree_conseillee";

function values(n: NewIngredient): (string | number | null)[] {
  return [
    n.nom,
    JSON.stringify(n.alias),
    n.rayon,
    n.unite,
    n.poids_piece,
    n.densite,
    n.paquet?.quantite ?? null,
    n.paquet?.libelle ?? null,
    n.lieu_defaut,
    n.base ? 1 : 0,
    n.seuil,
    n.duree_conseillee,
  ];
}

function nameRows(id: string, n: NewIngredient): Statement[] {
  return namesOf(n).map((cle) => ({ sql: "INSERT INTO ingredient_noms (cle, ingredient_id) VALUES (?, ?)", params: [cle, id] }));
}

export interface CatalogueOptions {
  now?: () => Date;
  newId?: () => string;
}

export class Catalogue {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: SqlDb,
    { now = () => new Date(), newId = () => crypto.randomUUID() }: CatalogueOptions = {},
  ) {
    this.now = now;
    this.newId = newId;
  }

  /** The ingredients, by aisle then name in French order (« Épicerie » with the E); with `q`, those one of whose names holds it. */
  async list(q?: string): Promise<Ingredient[]> {
    const key = q ? nameKey(q) : "";
    const rows = key
      ? await this.db.all<Row>(
          "SELECT DISTINCT i.* FROM ingredients i JOIN ingredient_noms n ON n.ingredient_id = i.id WHERE n.cle LIKE ?",
          [`%${key.replace(/[%_]/g, "")}%`],
        )
      : await this.db.all<Row>("SELECT * FROM ingredients");
    return rows.map(fromRow).sort((a, b) => FRENCH.compare(a.rayon, b.rayon) || FRENCH.compare(a.nom, b.nom));
  }

  async get(id: string): Promise<Ingredient | null> {
    const r = await this.db.first<Row>("SELECT * FROM ingredients WHERE id = ?", [id]);
    return r ? fromRow(r) : null;
  }

  /** The ingredient a name designates (its name or one of its aliases, singular or plural), or null. */
  async find(name: string): Promise<Ingredient | null> {
    const r = await this.db.first<Row>(
      "SELECT i.* FROM ingredients i JOIN ingredient_noms n ON n.ingredient_id = i.id WHERE n.cle = ?",
      [nameKey(name)],
    );
    return r ? fromRow(r) : null;
  }

  /** The aisles in use, for the page's choices, in French order. */
  async rayons(): Promise<string[]> {
    return (await this.db.all<{ rayon: string }>("SELECT DISTINCT rayon FROM ingredients")).map((r) => r.rayon).sort(FRENCH.compare);
  }

  async count(): Promise<number> {
    return (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM ingredients"))?.n ?? 0;
  }

  /** Refuses names another ingredient holds than `self`. */
  private async checkNames(n: NewIngredient, self: string | null): Promise<void> {
    const keys = namesOf(n);
    const marks = keys.map(() => "?").join(", ");
    const taken = await this.db.all<{ cle: string; nom: string }>(
      `SELECT n.cle, i.nom FROM ingredient_noms n JOIN ingredients i ON i.id = n.ingredient_id WHERE n.cle IN (${marks}) AND n.ingredient_id <> ?`,
      [...keys, self ?? ""],
    );
    const first = taken[0];
    if (first) {
      const asked = [n.nom, ...n.alias].find((x) => nameKey(x) === first.cle) ?? first.cle;
      // Shown as is on the page: in French.
      throw new Conflict(`« ${asked} » est déjà un nom de « ${first.nom} »`);
    }
  }

  private insertStatements(n: NewIngredient, origine: "graine" | "main"): { id: string; statements: Statement[] } {
    const id = this.newId();
    const at = this.now().toISOString();
    const params = [id, ...values(n), origine, CATALOGUE_VERSION, at, at];
    return {
      id,
      statements: [
        {
          sql: `INSERT INTO ingredients (id, ${COLUMNS}, origine, version, created_at, updated_at) VALUES (${params.map(() => "?").join(", ")})`,
          params,
        },
        ...nameRows(id, n),
      ],
    };
  }

  async create(n: NewIngredient): Promise<Ingredient> {
    await this.checkNames(n, null);
    const { id, statements } = this.insertStatements(n, "main");
    await this.db.batch(statements);
    return (await this.get(id)) as Ingredient;
  }

  /** Applies a patch (the fields given), the whole checked again; null when the ingredient is not there. */
  async update(id: string, body: unknown): Promise<Ingredient | null> {
    const stored = await this.get(id);
    if (!stored) return null;
    const n = applyPatch(stored, body);
    await this.checkNames(n, id);
    const sets = COLUMNS.split(", ").map((c) => `${c} = ?`).join(", ");
    await this.db.batch([
      { sql: `UPDATE ingredients SET ${sets}, updated_at = ? WHERE id = ?`, params: [...values(n), this.now().toISOString(), id] },
      { sql: "DELETE FROM ingredient_noms WHERE ingredient_id = ?", params: [id] },
      ...nameRows(id, n),
    ]);
    return this.get(id);
  }

  /** Removes an ingredient and its names; refused while the stock holds it; false when it was not there. */
  async remove(id: string): Promise<boolean> {
    const held = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM produits WHERE ingredient_id = ?", [id]);
    if (held && held.n > 0) throw new Conflict(`Cet ingrédient est encore en stock (${held.n} produit(s)) : retire-les d'abord`);
    const used = await this.db.first<{ n: number }>("SELECT COUNT(DISTINCT recette_id) AS n FROM recette_ingredients WHERE ingredient_id = ?", [id]);
    if (used && used.n > 0) throw new Conflict(`Cet ingrédient sert dans ${used.n} recette(s) : retire-le d'abord de ces recettes`);
    // A line of the shopping list checked for it goes with it (the product it added is already gone: see above).
    const [, , removed] = await this.db.batch([
      { sql: "DELETE FROM courses_coches WHERE ingredient_id = ?", params: [id] },
      { sql: "DELETE FROM ingredient_noms WHERE ingredient_id = ?", params: [id] },
      { sql: "DELETE FROM ingredients WHERE id = ?", params: [id] },
    ]);
    return (removed ?? 0) > 0;
  }

  /**
   * Writes the seed into an empty catalogue, in one batch, each row marked « graine »; does nothing once the catalogue
   * holds anything (the household's edits are never overwritten). Answers how many were written. A seed whose names
   * repeat is refused whole.
   */
  async seed(rows: NewIngredient[]): Promise<number> {
    if ((await this.count()) > 0) return 0;
    const seen = new Map<string, string>();
    for (const n of rows) {
      for (const k of namesOf(n)) {
        const other = seen.get(k);
        if (other !== undefined) throw new Conflict(`the seed names « ${k} » twice: « ${other} » and « ${n.nom} »`);
        seen.set(k, n.nom);
      }
    }
    const statements = rows.flatMap((n) => this.insertStatements(n, "graine").statements);
    await this.db.batch(statements);
    return rows.length;
  }
}
