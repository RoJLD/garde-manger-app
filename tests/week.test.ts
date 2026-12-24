import { describe, expect, it } from "vitest";
import { InputError } from "../src/core/catalogue.ts";
import { SEED } from "../src/core/seed.ts";
import { checkWeek, isoWeek, parseDishPatch, parseNewDish, planConsume, shiftWeek, weekDays, weekStart, type Held } from "../src/core/week.ts";
import { Conflict } from "../src/store/catalogue.ts";
import { memoryStores, TODAY } from "./helpers.ts";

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

describe("ISO weeks", () => {
  it("gives a day its week, Monday to Sunday, across the years", () => {
    expect(isoWeek("2026-12-09")).toBe("2026-W50");
    expect(isoWeek("2026-12-07")).toBe("2026-W50");
    expect(isoWeek("2026-12-13")).toBe("2026-W50");
    expect(isoWeek("2026-12-14")).toBe("2026-W51");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2027-01-04")).toBe("2027-W01");
    expect(isoWeek("2024-12-30")).toBe("2025-W01");
  });

  it("lists a week's days and moves between weeks", () => {
    expect(weekStart("2026-W50")).toBe("2026-12-07");
    expect(weekDays("2026-W50")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(shiftWeek("2026-W53", 1)).toBe("2027-W01");
    expect(shiftWeek("2027-W01", -1)).toBe("2026-W53");
  });

  it("refuses a week that is not one", () => {
    expect(checkWeek("2026-W53")).toBe("2026-W53");
    refused(() => checkWeek("2027-W53"), "semaine");
    refused(() => checkWeek("2026-50"), "semaine");
    refused(() => weekStart("x"), "semaine");
  });
});

describe("a dish's checks", () => {
  it("takes its week from its day, else from today; its portions as given or null", () => {
    expect(parseNewDish({ recette: "r", jour: "2026-12-15" }, TODAY)).toEqual({ recette: "r", portions: null, jour: "2026-12-15", semaine: "2026-W51" });
    expect(parseNewDish({ recette: "r", portions: "6" }, TODAY)).toEqual({ recette: "r", portions: 6, jour: null, semaine: "2026-W50" });
    expect(parseNewDish({ recette: "r", semaine: "2026-W52" }, TODAY)).toMatchObject({ semaine: "2026-W52" });
  });

  it("refuses a dish without recipe, wrong portions, a day out of its week", () => {
    refused(() => parseNewDish(null, TODAY), "body");
    refused(() => parseNewDish({}, TODAY), "recette");
    refused(() => parseNewDish({ recette: "r", portions: 0 }, TODAY), "portions");
    refused(() => parseNewDish({ recette: "r", jour: "2026-12-15", semaine: "2026-W50" }, TODAY), "jour");
    refused(() => parseNewDish({ recette: "r", jour: "mardi" }, TODAY), "jour");
  });

  it("checks a patch within the dish's week", () => {
    expect(parseDishPatch({ portions: 2, jour: null }, "2026-W50")).toEqual({ portions: 2, jour: null });
    expect(parseDishPatch({ jour: "2026-12-10" }, "2026-W50")).toEqual({ jour: "2026-12-10" });
    refused(() => parseDishPatch({ jour: "2026-12-20" }, "2026-W50"), "jour");
    refused(() => parseDishPatch({ portions: null }, "2026-W50"), "portions");
    refused(() => parseDishPatch(3, "2026-W50"), "body");
  });
});

describe("what cooking takes out of the stock", () => {
  const held = (id: string, quantite: number | null, over: Partial<Held> = {}): Held => ({
    id,
    quantite,
    niveau: quantite === null ? "plein" : null,
    limite: null,
    ouvert_le: null,
    ajoute_le: "2026-12-01T00:00:00Z",
    ...over,
  });

  it("takes from the opened product first, then the earliest limit, then the oldest", () => {
    const products = [
      held("late", 400, { limite: "2026-12-20" }),
      held("soon", 400, { limite: "2026-12-10" }),
      held("open", 200, { ouvert_le: "2026-12-08" }),
      held("old", 400, { ajoute_le: "2026-11-01T00:00:00Z" }),
    ];
    expect(planConsume(products, 750)).toEqual({
      changes: [
        { id: "open", quantite: null },
        { id: "soon", quantite: null },
        { id: "late", quantite: 250 },
      ],
      pris: 750,
      manque: 0,
      niveaux: false,
    });
  });

  it("says what the stock lacks, or that a product counted by level was left", () => {
    expect(planConsume([held("a", 300)], 500)).toEqual({ changes: [{ id: "a", quantite: null }], pris: 300, manque: 200, niveaux: false });
    expect(planConsume([held("a", 300), held("b", null)], 500)).toMatchObject({ pris: 300, manque: 0, niveaux: true });
    expect(planConsume([held("b", null)], 100)).toEqual({ changes: [], pris: 0, manque: 0, niveaux: true });
    expect(planConsume([], 100)).toEqual({ changes: [], pris: 0, manque: 100, niveaux: false });
    expect(planConsume([held("a", 300)], 0)).toEqual({ changes: [], pris: 0, manque: 0, niveaux: false });
  });
});

async function kitchen() {
  const s = memoryStores();
  await s.catalogue.seed(SEED);
  await s.stock.ensurePlaces();
  const bolo = await s.recipes.create({
    titre: "Bolognaise",
    portions: 4,
    ingredients_texte: "500 g de bœuf haché\n400 g de pâtes\n1 oignon\nune pincée de sel\nparmesan (facultatif)",
  });
  return { ...s, bolo };
}

describe("the week's store", () => {
  it("adds dishes with the recipe's portions by default, lists them by day, the ones without a day last", async () => {
    const { week, bolo } = await kitchen();
    const a = await week.add({ recette: bolo.id });
    const b = await week.add({ recette: bolo.id, portions: 6, jour: "2026-12-11" });
    const c = await week.add({ recette: bolo.id, jour: "2026-12-08" });
    expect(a).toMatchObject({ semaine: "2026-W50", portions: 4, jour: null, cuisine_le: null, recette: { titre: "Bolognaise", portions: 4 } });
    expect(b).toMatchObject({ portions: 6, jour: "2026-12-11" });
    expect((await week.list("2026-W50")).map((d) => d.id)).toEqual([c.id, b.id, a.id]);
    expect(await week.list("2026-W51")).toEqual([]);
    await expect(week.add({ recette: "nope" })).rejects.toThrow(InputError);
  });

  it("changes a dish's portions and day, and removes it", async () => {
    const { week, bolo } = await kitchen();
    const d = await week.add({ recette: bolo.id });
    expect(await week.update(d.id, { portions: 2, jour: "2026-12-13" })).toMatchObject({ portions: 2, jour: "2026-12-13" });
    expect(await week.update(d.id, { jour: null })).toMatchObject({ jour: null });
    expect(await week.update("nope", {})).toBeNull();
    expect(await week.remove(d.id)).toBe(true);
    expect(await week.remove(d.id)).toBe(false);
  });

  it("cooks a dish: its scaled ingredients come out of the stock, the report says what and what was lacking", async () => {
    const { week, stock, bolo } = await kitchen();
    await stock.quickAdd("400 g bœuf haché");
    await stock.quickAdd("500 g bœuf haché");
    await stock.quickAdd("1 kg pâtes");
    await stock.quickAdd("sel");
    const d = await week.add({ recette: bolo.id, portions: 6 });
    const r = await week.cook(d.id);
    expect(r?.plat.cuisine_le).toBe(TODAY);
    expect(r?.pris).toEqual([
      { nom: "bœuf haché", texte: "750 g" },
      { nom: "pâtes", texte: "600 g" },
    ]);
    expect(r?.manquants).toEqual([{ nom: "oignon", texte: "1,5" }]);
    expect(r?.niveaux).toEqual([]);
    const left = (await stock.list()).map((p) => [p.ingredient.nom, p.texte]);
    expect(left).toEqual([
      ["bœuf haché", "150 g"],
      ["pâtes", "400 g"],
      ["sel", "1 kg"],
    ]);
    await expect(week.cook(d.id)).rejects.toThrow(Conflict);
    expect(await week.cook("nope")).toBeNull();
  });

  it("leaves a product counted by level, and a line that does not convert, and says so", async () => {
    const { week, stock, recipes, catalogue } = await kitchen();
    await catalogue.create({ nom: "Bouillon maison", alias: [], rayon: "Épicerie salée", unite: "ml", poids_piece: null, densite: null, paquet: null, lieu_defaut: null, base: false, seuil: null, duree_conseillee: null });
    const soup = await recipes.create({ titre: "Soupe", portions: 2, ingredients_texte: "2 bouillon maison\n200 g de pâtes" });
    await stock.add({ ingredient: "pâtes", quantity: null, unit: null, niveau: "entame" });
    const r = await week.cook((await week.add({ recette: soup.id })).id);
    expect(r).toMatchObject({ pris: [], manquants: [], niveaux: ["pâtes"], a_verifier: ["Bouillon maison"] });
  });

  it("removes a recipe's dishes with it", async () => {
    const { week, recipes, bolo } = await kitchen();
    await week.add({ recette: bolo.id });
    await recipes.remove(bolo.id);
    expect(await week.list("2026-W50")).toEqual([]);
  });
});
