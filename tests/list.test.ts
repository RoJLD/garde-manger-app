import { describe, expect, it } from "vitest";
import { InputError } from "../src/core/catalogue.ts";
import { computeList, type DishNeeds, type IngredientInfo } from "../src/core/list.ts";
import { SEED } from "../src/core/seed.ts";
import type { ListItem, ListView } from "../src/store/list.ts";
import { memoryStores } from "./helpers.ts";

const ing = (id: string, nom: string, rayon: string, unite: IngredientInfo["unite"], over: Partial<IngredientInfo> = {}): IngredientInfo => ({
  id,
  nom,
  rayon,
  unite,
  paquet: null,
  base: false,
  seuil: null,
  ...over,
});
const catalogue = new Map(
  [
    ing("boeuf", "bœuf haché", "Boucherie", "g", { paquet: { quantite: 400, libelle: "barquette de 400 g" } }),
    ing("pates", "pâtes", "Épicerie salée", "g", { paquet: { quantite: 500, libelle: "paquet de 500 g" } }),
    ing("oignon", "oignon", "Fruits et légumes", "piece"),
    ing("tomates", "tomates concassées", "Épicerie salée", "g", { paquet: { quantite: 400, libelle: "boîte de 400 g" } }),
    ing("sel", "sel", "Épices et condiments", "g", { base: true, seuil: 100, paquet: { quantite: 1000, libelle: null } }),
    ing("lait", "lait", "Crèmerie", "ml", { base: true, seuil: 1000, paquet: { quantite: 1000, libelle: "brique de 1 l" } }),
    ing("bouillon", "bouillon maison", "Épicerie salée", "ml"),
    ing("persil", "persil", "Fruits et légumes", "piece"),
  ].map((i) => [i.id, i]),
);
const line = (id: string, base: number | null, over: Partial<{ a_verifier: boolean; optionnel: boolean }> = {}) => ({ ingredient: { id }, base, a_verifier: false, optionnel: false, ...over });

// SPEC §4's example: a bolognese for 6 (recipe for 4) and a chili for 4; in stock 1 kg of pasta and one can of tomatoes.
const bolognese6: DishNeeds = { titre: "Bolognaise", lines: [line("boeuf", 750), line("pates", 600), line("oignon", 1.5), line("tomates", 600)] };
const chili4: DishNeeds = { titre: "Chili", lines: [line("boeuf", 400), line("oignon", 2), line("tomates", 800)] };
const stocked = (entries: [string, number, boolean?][]) => new Map(entries.map(([id, q, inc]) => [id, { quantite: q, incertain: inc ?? false }]));

describe("the computed list", () => {
  it("adds the week's dishes up, subtracts the stock and rounds to the pack: the SPEC's example", () => {
    const lines = computeList([bolognese6, chili4], catalogue, stocked([["pates", 1000], ["tomates", 400], ["sel", 500], ["lait", 2000]]));
    expect(lines.map((l) => [l.ingredient.nom, l.texte, l.pour])).toEqual([
      ["bœuf haché", "3 × barquette de 400 g", ["Bolognaise", "Chili"]],
      ["tomates concassées", "3 × boîte de 400 g", ["Bolognaise", "Chili"]],
      ["oignon", "4", ["Bolognaise", "Chili"]],
    ]);
    const beef = lines[0];
    expect(beef).toMatchObject({ besoin: 1150, en_stock: 0, manque: 1150, paquets: 3, achat: 1200, detail: "besoin 1,15 kg, en stock 0 g", origine: "calcul" });
    expect(lines[1]).toMatchObject({ besoin: 1400, en_stock: 400, manque: 1000, paquets: 3 });
    expect(lines[2]).toMatchObject({ besoin: 3.5, paquets: null, achat: 4 });
  });

  it("brings a staple back to its threshold after the week, and lists one no dish asks for", () => {
    const salt: DishNeeds = { titre: "Pâtes", lines: [line("sel", 20)] };
    const lines = computeList([salt], catalogue, stocked([["sel", 110], ["lait", 300]]));
    expect(lines.map((l) => [l.ingredient.nom, l.texte, l.origine, l.pour])).toEqual([
      ["lait", "1 × brique de 1 l", "base", ["produit de base"]],
      ["sel", "1 × paquet de 1 kg", "calcul", ["Pâtes", "produit de base"]],
    ]);
    expect(lines[0]?.detail).toBe("produit de base sous son seuil (1 l)");
    expect(lines[1]?.detail).toBe("besoin 20 g, en stock 110 g, seuil 100 g");
  });

  it("lists an ingredient without quantity only when the stock has none, and a line that does not convert « à vérifier »", () => {
    const soup: DishNeeds = { titre: "Soupe", lines: [line("persil", null), line("bouillon", null, { a_verifier: true }), line("oignon", null)] };
    const lines = computeList([soup], catalogue, stocked([["oignon", 2], ["sel", 500], ["lait", 2000]]));
    expect(lines.map((l) => [l.ingredient.nom, l.texte, l.origine])).toEqual([
      ["bouillon maison", "quantité à vérifier", "a_verifier"],
      ["persil", "à prévoir", "a_prevoir"],
    ]);
  });

  it("skips optional lines, takes an ingredient counted by level without pack as present, and sums the same dish twice", () => {
    const dish: DishNeeds = { titre: "Bolognaise", lines: [line("boeuf", 500), line("oignon", 1, { optionnel: true }), line("persil", 2)] };
    const lines = computeList([dish, dish], catalogue, stocked([["persil", 0, true], ["sel", 500], ["lait", 2000]]));
    expect(lines.map((l) => [l.ingredient.nom, l.texte, l.pour])).toEqual([["bœuf haché", "3 × barquette de 400 g", ["Bolognaise"]]]);
    expect(lines[0]?.besoin).toBe(1000);
  });

  it("is empty when the stock covers the week, and ignores an ingredient the catalogue no longer has", () => {
    const lines = computeList([{ titre: "x", lines: [line("boeuf", 300), line("gone", 5)] }], catalogue, stocked([["boeuf", 400], ["sel", 500], ["lait", 2000]]));
    expect(lines).toEqual([]);
  });
});

/** The household of SPEC §4's example, on the real seed: the staples are well stocked so only the dishes show. */
async function household() {
  const s = memoryStores();
  await s.catalogue.seed(SEED);
  await s.stock.ensurePlaces();
  for (const staple of (await s.catalogue.list()).filter((i) => i.base)) {
    await s.stock.add({ ingredient: staple.id, quantity: (staple.seuil ?? 0) * 10, unit: null });
  }
  const bolo = await s.recipes.create({ titre: "Bolognaise", portions: 4, ingredients_texte: "500 g bœuf haché\n400 g pâtes\n1 oignon\n400 g tomates concassées" });
  const chili = await s.recipes.create({ titre: "Chili", portions: 4, ingredients_texte: "400 g bœuf haché\n2 oignons\n800 g tomates concassées" });
  await s.stock.quickAdd("400 g tomates concassées");
  await s.week.add({ recette: bolo.id, portions: 6 });
  await s.week.add({ recette: chili.id });
  return { ...s, bolo, chili };
}

const lines = (v: ListView) => v.rayons.flatMap((r) => r.lignes);
const shown = (v: ListView) => lines(v).map((l: ListItem) => [l.type, l.type === "main" ? l.texte : l.ingredient.nom, l.texte]);

describe("the shopping list's store", () => {
  it("computes the week's list by aisle, the SPEC's example on the real catalogue", async () => {
    const { list } = await household();
    const v = await list.view("2026-W50");
    expect(v).toMatchObject({ semaine: "2026-W50", plats: 2, a_acheter: 3 });
    expect(v.rayons.map((r) => r.rayon)).toEqual(["Boucherie", "Épicerie salée", "Fruits et légumes"]);
    expect(shown(v)).toEqual([
      ["calcul", "bœuf haché", "3 × barquette de 400 g"],
      ["calcul", "tomates concassées", "3 × boîte de 400 g"],
      ["calcul", "oignon", "4"],
    ]);
  });

  it("checks a line: what it buys enters the stock, the line stays checked; unchecking takes it out again", async () => {
    const { list, stock } = await household();
    const beef = (await list.compute("2026-W50")).lines.find((l) => l.ingredient.nom === "bœuf haché");
    const after = (await list.check("2026-W50", beef?.ingredient.id as string)) as ListView;
    expect(shown(after)[0]).toEqual(["coche", "bœuf haché", "3 × barquette de 400 g"]);
    expect(lines(after).find((l) => l.type === "coche")).toMatchObject({ coche: true, detail: "1,2 kg ajouté au stock" });
    expect(after.a_acheter).toBe(2);
    expect((await stock.list()).some((p) => p.ingredient.nom === "bœuf haché" && p.quantite === 1200 && p.lieu.nom === "Frigo")).toBe(true);
    const checked = lines(after).find((l) => l.type === "coche") as ListItem;
    expect(await list.uncheck(checked.id)).toBe(true);
    expect(await list.uncheck(checked.id)).toBe(false);
    expect((await stock.list()).some((p) => p.ingredient.nom === "bœuf haché")).toBe(false);
    expect(shown(await list.view("2026-W50"))[0]).toEqual(["calcul", "bœuf haché", "3 × barquette de 400 g"]);
    expect(await list.check("2026-W50", "nope")).toBeNull();
  });

  it("forgets the dishes cooked, and recomputes when the stock moves", async () => {
    const { list, week, stock } = await household();
    const [bolo] = await week.list("2026-W50");
    await stock.quickAdd("3 oignons");
    await week.cook(bolo?.id as string);
    const v = await list.view("2026-W50");
    expect(v.plats).toBe(1);
    expect(shown(v)).toEqual([
      ["calcul", "bœuf haché", "1 × barquette de 400 g"],
      ["calcul", "tomates concassées", "2 × boîte de 400 g"],
      // 3 onions bought, 1,5 taken by the bolognese, 2 for the chili: one missing.
      ["calcul", "oignon", "1"],
    ]);
  });

  it("keeps lines by hand, in the catalogue's aisle or « Divers », checks and clears them with the checked lines", async () => {
    const { list } = await household();
    const soap = await list.addHand({ texte: "lessive" });
    const milk = await list.addHand({ texte: "2 l lait" });
    await list.addHand({ texte: "ampoules", rayon: "Bricolage" });
    expect([soap.rayon, milk.rayon]).toEqual(["Divers", "Crèmerie"]);
    await expect(list.addHand({ texte: " " })).rejects.toThrow(InputError);
    await expect(list.addHand(null)).rejects.toThrow(InputError);
    expect(await list.setHand(soap.id, true)).toBe(true);
    await expect(list.setHand(soap.id, "oui")).rejects.toThrow(InputError);
    const v = await list.view("2026-W50");
    expect(v.rayons.map((r) => r.rayon)).toEqual(["Boucherie", "Bricolage", "Crèmerie", "Épicerie salée", "Fruits et légumes", "Divers"]);
    expect(v.a_acheter).toBe(5);
    const beef = (await list.compute("2026-W50")).lines[0];
    await list.check("2026-W50", beef?.ingredient.id as string);
    expect(await list.clear("2026-W50")).toBe(2);
    expect(shown(await list.view("2026-W50")).map((l) => l[1])).toEqual(["ampoules", "2 l lait", "tomates concassées", "oignon"]);
    expect(await list.removeHand(milk.id)).toBe(true);
    expect(await list.removeHand(milk.id)).toBe(false);
    expect(await list.setHand(milk.id, true)).toBe(false);
  });

  it("lists the staples under their threshold when the stock is empty", async () => {
    const s = memoryStores();
    await s.catalogue.seed(SEED);
    const v = await s.list.view("2026-W50");
    expect(v.plats).toBe(0);
    expect(lines(v).every((l) => l.type === "calcul" && l.origine === "base")).toBe(true);
    expect(lines(v).map((l) => (l.type === "main" ? "" : l.ingredient.nom))).toContain("lait");
  });

  it("checks the week asked", () => {
    const s = memoryStores();
    expect(s.list.weekOf()).toBe("2026-W50");
    expect(s.list.weekOf("2026-W51")).toBe("2026-W51");
    expect(() => s.list.weekOf("2026-51")).toThrow(InputError);
  });
});
