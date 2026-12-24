import { describe, expect, it } from "vitest";
import { InputError, parseNewIngredient } from "../src/core/catalogue.ts";
import { againstStock, lineBase, lineText, matches, parseIngredientLine, parseRecipe, rankWithStock, type WithStock } from "../src/core/recipes.ts";
import { SEED } from "../src/core/seed.ts";
import { Conflict } from "../src/store/catalogue.ts";
import { UnknownIngredients } from "../src/store/recipes.ts";
import { memoryStores, NOW } from "./helpers.ts";

const refused = (fn: () => unknown, field: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(InputError);
    expect((e as InputError).field).toBe(field);
    return;
  }
  throw new Error(`expected a refusal of ${field}`);
};

describe("an ingredient line as people write it", () => {
  it("reads a quantity, a unit and the ingredient", () => {
    expect(parseIngredientLine("500 g de bœuf haché")).toEqual({ ingredient: "bœuf haché", quantite: 500, unite: "g", libelle: null, optionnel: false });
    expect(parseIngredientLine("2 gousses d'ail")).toEqual({ ingredient: "gousses d'ail", quantite: 2, unite: null, libelle: null, optionnel: false });
    expect(parseIngredientLine("1,5 c. à s. d'huile d'olive")).toMatchObject({ ingredient: "huile d'olive", quantite: 1.5, unite: "cas" });
    expect(parseIngredientLine("20 cl crème liquide")).toMatchObject({ ingredient: "crème liquide", quantite: 20, unite: "cl" });
  });

  it("reads « un » as one, an amount in words, a bare name, and « facultatif »", () => {
    expect(parseIngredientLine("un oignon")).toMatchObject({ ingredient: "oignon", quantite: 1, unite: null });
    expect(parseIngredientLine("une pincée de sel")).toEqual({ ingredient: "sel", quantite: null, unite: null, libelle: "une pincée", optionnel: false });
    expect(parseIngredientLine("un peu de persil")).toMatchObject({ ingredient: "persil", libelle: "un peu" });
    expect(parseIngredientLine("un filet d'huile d'olive")).toMatchObject({ ingredient: "huile d'olive", libelle: "un filet" });
    expect(parseIngredientLine("  poivre ")).toEqual({ ingredient: "poivre", quantite: null, unite: null, libelle: null, optionnel: false });
    expect(parseIngredientLine("parmesan (facultatif)")).toMatchObject({ ingredient: "parmesan", optionnel: true });
    expect(parseIngredientLine("50 g de parmesan, optionnel")).toMatchObject({ ingredient: "parmesan", quantite: 50, optionnel: true });
  });
});

describe("a recipe's checks", () => {
  it("keeps its fields, its tags as lower-case words, its lines from a text or a list", () => {
    const r = parseRecipe({ titre: "  Bolognaise ", portions: "4", temps: 45, tags: "Pâtes, rapide, pâtes", favori: true, ingredients_texte: "500 g bœuf haché\n\n1 oignon\n" });
    expect(r).toMatchObject({ titre: "Bolognaise", portions: 4, temps: 45, tags: ["pâtes", "rapide"], favori: true, etapes: "", source: null });
    expect(r.ingredients.map((l) => l.ingredient)).toEqual(["bœuf haché", "oignon"]);
    const objects = parseRecipe({ titre: "x", portions: 2, ingredients: [{ ingredient: "sel", libelle: "une pincée" }, { ingredient: "lait", quantite: "25", unite: "cl", optionnel: true }] });
    expect(objects.ingredients).toEqual([
      { ingredient: "sel", quantite: null, unite: null, libelle: "une pincée", optionnel: false },
      { ingredient: "lait", quantite: 25, unite: "cl", libelle: null, optionnel: true },
    ]);
  });

  it("refuses a missing title or portions, wrong numbers, units, tags or lines", () => {
    refused(() => parseRecipe(null), "body");
    refused(() => parseRecipe({ portions: 4 }), "titre");
    refused(() => parseRecipe({ titre: "x" }), "portions");
    refused(() => parseRecipe({ titre: "x", portions: 2.5 }), "portions");
    refused(() => parseRecipe({ titre: "x", portions: 2, temps: 0 }), "temps");
    refused(() => parseRecipe({ titre: "x", portions: 2, tags: 3 }), "tags");
    refused(() => parseRecipe({ titre: "x", portions: 2, favori: "oui" }), "favori");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: "sel" }), "ingredients");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: [3] }), "ingredients.0");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: [{ quantite: 1 }] }), "ingredients.0.ingredient");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: [{ ingredient: "sel", quantite: -1 }] }), "ingredients.0.quantite");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: [{ ingredient: "sel", unite: "poignée" }] }), "ingredients.0.unite");
    refused(() => parseRecipe({ titre: "x", portions: 2, ingredients: Array(61).fill("sel") }), "ingredients");
    refused(() => parseRecipe({ titre: "x", portions: 2, etapes: 5 }), "etapes");
  });
});

describe("a line in words and in the base unit, scaled", () => {
  it("writes the amount, the name and « facultatif »", () => {
    expect(lineText({ quantite: 500, unite: "g", libelle: null, optionnel: false }, "bœuf haché", 1.5)).toBe("750 g · bœuf haché");
    expect(lineText({ quantite: 1, unite: null, libelle: null, optionnel: false }, "oignon", 1.5)).toBe("1,5 · oignon");
    expect(lineText({ quantite: null, unite: null, libelle: "une pincée", optionnel: false }, "sel")).toBe("une pincée · sel");
    expect(lineText({ quantite: null, unite: null, libelle: null, optionnel: true }, "parmesan")).toBe("parmesan (facultatif)");
  });

  it("turns it into the ingredient's base unit, « à vérifier » when it cannot", () => {
    const onion = { unite: "piece" as const, poids_piece: 150, densite: null };
    expect(lineBase({ quantite: 2, unite: null }, onion, 1.5)).toEqual({ base: 3, a_verifier: false });
    expect(lineBase({ quantite: 300, unite: "g" }, onion)).toEqual({ base: 2, a_verifier: false });
    expect(lineBase({ quantite: 2, unite: null }, { unite: "g", poids_piece: null, densite: null })).toEqual({ base: null, a_verifier: true });
    expect(lineBase({ quantite: null, unite: null }, onion)).toEqual({ base: null, a_verifier: false });
  });
});

describe("search and « avec ce que j'ai »", () => {
  const line = (id: string, nom: string, optionnel = false) => ({ ingredient: { id, nom, unite: "g" as const }, optionnel }) as never;
  const recipe = { titre: "Gratin dauphinois", tags: ["four"], ingredients: [line("pdt", "pomme de terre"), line("cr", "crème liquide"), line("par", "parmesan", true)] };

  it("finds a recipe by its title, a tag or an ingredient, accents and plurals aside", () => {
    expect(matches(recipe, "gratin")).toBe(true);
    expect(matches(recipe, "FOUR")).toBe(true);
    expect(matches(recipe, "pommes de terre")).toBe(true);
    expect(matches(recipe, "creme gratin")).toBe(true);
    expect(matches(recipe, "poulet")).toBe(false);
    expect(matches(recipe, "  ")).toBe(true);
  });

  it("counts the required ingredients the stock holds, the missing ones and those to finish", () => {
    expect(againstStock(recipe, new Set(["pdt", "par"]), new Set(["par"]))).toEqual({ en_stock: 1, total: 2, manquants: ["crème liquide"], a_finir: ["parmesan"] });
  });

  it("ranks: what uses the products to finish, then the share in stock, then the fewest missing, then favourites", () => {
    const s = (en_stock: number, total: number, a_finir: string[] = []): WithStock => ({ en_stock, total, manquants: Array(total - en_stock).fill("x"), a_finir });
    const ranked = rankWithStock([
      { titre: "B", favori: false, stock: s(1, 2) },
      { titre: "A", favori: false, stock: s(2, 2) },
      { titre: "C", favori: false, stock: s(0, 3, ["lait"]) },
      { titre: "D", favori: true, stock: s(1, 2) },
      { titre: "E", favori: false, stock: s(0, 0) },
    ]);
    expect(ranked.map((r) => r.titre)).toEqual(["C", "A", "D", "B", "E"]);
  });
});

const bolognaise = {
  titre: "Bolognaise",
  portions: 4,
  temps: 45,
  tags: ["pâtes"],
  etapes: "Faire revenir l'oignon, puis la viande.",
  ingredients_texte: "500 g de bœuf haché\n400 g de pâtes\n1 oignon\n400 g de tomates concassées\nune pincée de sel\nparmesan (facultatif)",
};

async function book() {
  const stores = memoryStores();
  await stores.catalogue.seed(SEED);
  return stores;
}

describe("the recipe book's store", () => {
  it("creates a recipe whose lines name the catalogue's ingredients, and reads it scaled", async () => {
    const { recipes } = await book();
    const r = await recipes.create(bolognaise);
    expect(r).toMatchObject({ id: "rec-0001", titre: "Bolognaise", portions: 4, favori: false, created_at: NOW.toISOString() });
    expect(r.ingredients.map((l) => l.texte)).toEqual(["500 g · bœuf haché", "400 g · pâtes", "1 · oignon", "400 g · tomates concassées", "une pincée · sel", "parmesan (facultatif)"]);
    const six = await recipes.get(r.id, 6);
    expect(six?.portions).toBe(6);
    expect(six?.ingredients.slice(0, 3).map((l) => [l.texte, l.base])).toEqual([
      ["750 g · bœuf haché", 750],
      ["600 g · pâtes", 600],
      ["1,5 · oignon", 1.5],
    ]);
    expect(await recipes.get("nope")).toBeNull();
  });

  it("refuses a recipe whose lines name unknown ingredients, naming them all", async () => {
    const { recipes } = await book();
    const p = recipes.create({ ...bolognaise, ingredients_texte: "2 topinambours\n1 oignon\n3 kumquats\n2 topinambours" });
    await expect(p).rejects.toThrow(UnknownIngredients);
    await expect(recipes.create({ ...bolognaise, ingredients_texte: "2 topinambours\n3 kumquats" })).rejects.toMatchObject({ noms: ["topinambours", "kumquats"] });
    await expect(recipes.create({ ...bolognaise, ingredients_texte: "2 topinambours" })).rejects.toThrow("« topinambours » n'est pas dans les ingrédients");
    expect(await recipes.list()).toEqual([]);
  });

  it("lists favourites first then by title, and searches", async () => {
    const { recipes } = await book();
    await recipes.create(bolognaise);
    await recipes.create({ titre: "Crêpes", portions: 4, favori: true, ingredients_texte: "250 g farine\n4 œufs\n50 cl lait" });
    await recipes.create({ titre: "Assiette de radis", portions: 2, ingredients_texte: "1 radis\nune noix de beurre" });
    expect((await recipes.list()).map((r) => r.titre)).toEqual(["Crêpes", "Assiette de radis", "Bolognaise"]);
    expect((await recipes.list("oeufs")).map((r) => r.titre)).toEqual(["Crêpes"]);
    expect((await recipes.list("pates")).map((r) => r.titre)).toEqual(["Bolognaise"]);
  });

  it("updates the fields given and keeps the lines unless new ones are given", async () => {
    const { recipes } = await book();
    const r = await recipes.create(bolognaise);
    const fav = await recipes.update(r.id, { favori: true, notes: "Mijoter longtemps." });
    expect(fav).toMatchObject({ favori: true, notes: "Mijoter longtemps.", titre: "Bolognaise" });
    expect(fav?.ingredients.length).toBe(6);
    const lines = await recipes.update(r.id, { ingredients_texte: "500 g bœuf haché\n2 oignons" });
    expect(lines?.ingredients.map((l) => l.texte)).toEqual(["500 g · bœuf haché", "2 · oignon"]);
    await expect(recipes.update(r.id, { ingredients_texte: "1 kumquat" })).rejects.toThrow(UnknownIngredients);
    await expect(recipes.update(r.id, "x")).rejects.toThrow(InputError);
    expect(await recipes.update("nope", {})).toBeNull();
  });

  it("removes a recipe and its lines; keeps an ingredient a recipe uses in the catalogue", async () => {
    const { recipes, catalogue } = await book();
    const r = await recipes.create(bolognaise);
    const beef = await catalogue.find("bœuf haché");
    await expect(catalogue.remove(beef?.id as string)).rejects.toThrow(Conflict);
    expect(await recipes.remove(r.id)).toBe(true);
    expect(await recipes.remove(r.id)).toBe(false);
    expect(await catalogue.remove(beef?.id as string)).toBe(true);
  });

  it("marks a line that does not convert « à vérifier »", async () => {
    const { recipes, catalogue } = await book();
    await catalogue.create(parseNewIngredient({ nom: "Bouillon maison", rayon: "Épicerie salée", unite: "ml" }));
    const r = await recipes.create({ titre: "Soupe", portions: 2, ingredients_texte: "2 bouillon maison" });
    expect(r.ingredients[0]).toMatchObject({ base: null, a_verifier: true });
  });
});
