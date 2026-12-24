// The recipe book's store over the kit's SqlDb (SPEC §2 Recettes, §3 Recette). A recipe's lines name ingredients of
// the catalogue; a line whose name the catalogue does not know refuses the whole recipe, naming every unknown one, so
// the page can offer to add them (UnknownIngredients, a 404).
import type { SqlDb, Statement } from "@hub/web-kit/store";
import { InputError, type Ingredient } from "../core/catalogue.ts";
import { lineBase, lineText, matches, parseRecipe, RECIPES_VERSION, type Recipe, type RecipeInput } from "../core/recipes.ts";
import type { Catalogue } from "./catalogue.ts";

/** Lines naming ingredients the catalogue does not know: answered as a 404 with their names. */
export class UnknownIngredients extends Error {
  constructor(readonly noms: string[]) {
    super(noms.length === 1 ? `« ${noms[0]} » n'est pas dans les ingrédients` : `${noms.map((n) => `« ${n} »`).join(", ")} ne sont pas dans les ingrédients`);
  }
}

const FRENCH = new Intl.Collator("fr", { sensitivity: "base" });

interface RecipeRow {
  id: string;
  titre: string;
  portions: number;
  temps: number | null;
  tags: string;
  favori: number;
  etapes: string;
  notes: string;
  variantes: string;
  source: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

interface LineRow {
  id: string;
  recette_id: string;
  position: number;
  ingredient_id: string;
  quantite: number | null;
  unite: string | null;
  libelle: string | null;
  optionnel: number;
  i_nom: string;
  i_unite: Ingredient["unite"];
  i_poids: number | null;
  i_densite: number | null;
}

export interface RecipesOptions {
  now?: () => Date;
  newId?: () => string;
}

export class Recipes {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: SqlDb,
    private readonly catalogue: Catalogue,
    { now = () => new Date(), newId = () => crypto.randomUUID() }: RecipesOptions = {},
  ) {
    this.now = now;
    this.newId = newId;
  }

  private build(r: RecipeRow, lines: LineRow[], portions?: number): Recipe {
    const factor = portions ? portions / r.portions : 1;
    return {
      id: r.id,
      titre: r.titre,
      portions: portions ?? r.portions,
      temps: r.temps,
      tags: JSON.parse(r.tags) as string[],
      favori: r.favori === 1,
      etapes: r.etapes,
      notes: r.notes,
      variantes: r.variantes,
      source: r.source,
      version: r.version,
      created_at: r.created_at,
      updated_at: r.updated_at,
      ingredients: lines
        .filter((l) => l.recette_id === r.id)
        .sort((a, b) => a.position - b.position)
        .map((l) => {
          const written = { quantite: l.quantite, unite: l.unite, libelle: l.libelle, optionnel: l.optionnel === 1 };
          return {
            id: l.id,
            position: l.position,
            ingredient: { id: l.ingredient_id, nom: l.i_nom, unite: l.i_unite },
            ...written,
            quantite: l.quantite === null ? null : l.quantite * factor,
            texte: lineText(written, l.i_nom, factor),
            ...lineBase(written, { unite: l.i_unite, poids_piece: l.i_poids, densite: l.i_densite }, factor),
          };
        }),
    };
  }

  private async lines(recipeId?: string): Promise<LineRow[]> {
    return this.db.all<LineRow>(
      `SELECT l.*, i.nom AS i_nom, i.unite AS i_unite, i.poids_piece AS i_poids, i.densite AS i_densite
       FROM recette_ingredients l JOIN ingredients i ON i.id = l.ingredient_id${recipeId ? " WHERE l.recette_id = ?" : ""}`,
      recipeId ? [recipeId] : [],
    );
  }

  /** The recipes, favourites first then by title; with `q`, those whose title, a tag or an ingredient holds it. */
  async list(q?: string): Promise<Recipe[]> {
    const [rows, lines] = await Promise.all([this.db.all<RecipeRow>("SELECT * FROM recettes"), this.lines()]);
    return rows
      .map((r) => this.build(r, lines))
      .filter((r) => !q || matches(r, q))
      .sort((a, b) => Number(b.favori) - Number(a.favori) || FRENCH.compare(a.titre, b.titre));
  }

  /** A recipe, its lines scaled to `portions` when asked. */
  async get(id: string, portions?: number): Promise<Recipe | null> {
    const r = await this.db.first<RecipeRow>("SELECT * FROM recettes WHERE id = ?", [id]);
    return r ? this.build(r, await this.lines(id), portions) : null;
  }

  /** The lines' ingredients, each found by id or name; every unknown name refused at once. */
  private async resolve(input: RecipeInput): Promise<{ ingredient: Ingredient; line: RecipeInput["ingredients"][number] }[]> {
    const out: { ingredient: Ingredient; line: RecipeInput["ingredients"][number] }[] = [];
    const unknown: string[] = [];
    for (const line of input.ingredients) {
      const ing = (await this.catalogue.get(line.ingredient)) ?? (await this.catalogue.find(line.ingredient));
      if (ing) out.push({ ingredient: ing, line });
      else if (!unknown.includes(line.ingredient)) unknown.push(line.ingredient);
    }
    if (unknown.length) throw new UnknownIngredients(unknown);
    return out;
  }

  private lineStatements(recipeId: string, resolved: Awaited<ReturnType<Recipes["resolve"]>>): Statement[] {
    return resolved.map(({ ingredient, line }, position) => ({
      sql: "INSERT INTO recette_ingredients (id, recette_id, position, ingredient_id, quantite, unite, libelle, optionnel) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      params: [this.newId(), recipeId, position, ingredient.id, line.quantite, line.unite, line.libelle, line.optionnel ? 1 : 0],
    }));
  }

  private values(r: RecipeInput): (string | number | null)[] {
    return [r.titre, r.portions, r.temps, JSON.stringify(r.tags), r.favori ? 1 : 0, r.etapes, r.notes, r.variantes, r.source];
  }

  async create(body: unknown): Promise<Recipe> {
    const input = parseRecipe(body);
    const resolved = await this.resolve(input);
    const id = this.newId();
    const at = this.now().toISOString();
    await this.db.batch([
      {
        sql: "INSERT INTO recettes (titre, portions, temps, tags, favori, etapes, notes, variantes, source, id, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params: [...this.values(input), id, RECIPES_VERSION, at, at],
      },
      ...this.lineStatements(id, resolved),
    ]);
    return (await this.get(id)) as Recipe;
  }

  /** Replaces a recipe with the fields given over its stored ones (its lines too, when given); null when not there. */
  async update(id: string, body: unknown): Promise<Recipe | null> {
    const stored = await this.get(id);
    if (!stored) return null;
    if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
    const merged: Record<string, unknown> = {
      ...stored,
      ingredients: stored.ingredients.map((l) => ({ ingredient: l.ingredient.id, quantite: l.quantite, unite: l.unite, libelle: l.libelle, optionnel: l.optionnel })),
      ...(body as Record<string, unknown>),
    };
    const input = parseRecipe(merged);
    const resolved = await this.resolve(input);
    await this.db.batch([
      {
        sql: "UPDATE recettes SET titre = ?, portions = ?, temps = ?, tags = ?, favori = ?, etapes = ?, notes = ?, variantes = ?, source = ?, updated_at = ? WHERE id = ?",
        params: [...this.values(input), this.now().toISOString(), id],
      },
      { sql: "DELETE FROM recette_ingredients WHERE recette_id = ?", params: [id] },
      ...this.lineStatements(id, resolved),
    ]);
    return this.get(id);
  }

  async remove(id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM recettes WHERE id = ?", [id])).changes > 0;
  }
}
