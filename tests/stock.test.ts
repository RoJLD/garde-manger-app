import { describe, expect, it } from "vitest";
import { InputError, parseNewIngredient, type Ingredient } from "../src/core/catalogue.ts";
import {
  addDays,
  amountText,
  firstToEat,
  have,
  limitOf,
  localDay,
  parseNewPlace,
  parseProductPatch,
  parseQuickEntry,
  resolveAmount,
  statusOf,
  type Lieu,
  type ProduitVue,
} from "../src/core/stock.ts";
import { unitById, type Unit } from "../src/core/units.ts";
import { Conflict } from "../src/store/catalogue.ts";
import { UnknownIngredient } from "../src/store/stock.ts";
import { memoryStores, NOW, TODAY } from "./helpers.ts";

const u = (id: string) => unitById(id) as Unit;
const ing = (over: Record<string, unknown>): Ingredient =>
  ({ id: "i", origine: "main", version: 1, created_at: "", updated_at: "", ...parseNewIngredient({ rayon: "R", ...over }) }) as Ingredient;
const milk = ing({ nom: "Lait", unite: "ml", densite: 1.03, paquet: { quantite: 1000, libelle: "brique de 1 l" }, duree_conseillee: 3 });
const onion = ing({ nom: "Oignon", unite: "piece", poids_piece: 150 });
const potato = ing({ nom: "Pomme de terre", unite: "g", poids_piece: 150 });
const beef = ing({ nom: "Bœuf haché", unite: "g", paquet: { quantite: 400 } });
const salt = ing({ nom: "Sel", unite: "g" });
const lieux: Lieu[] = [
  { id: "l1", nom: "Frigo", type: "frigo", maison_ref: null, position: 0 },
  { id: "l2", nom: "Congélateur", type: "congelateur", maison_ref: null, position: 1 },
  { id: "l3", nom: "Placard du haut", type: "placard", maison_ref: null, position: 2 },
];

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

describe("days", () => {
  it("reads the household's day in its time zone, and counts days", () => {
    expect(localDay(new Date("2026-12-09T23:30:00Z"))).toBe("2026-12-10");
    expect(localDay(new Date("2026-12-09T23:30:00Z"), "UTC")).toBe("2026-12-09");
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("a product's limit and state", () => {
  it("takes the pack's date, or the day opened plus the days once open, the earlier, estimated when it is the latter", () => {
    expect(limitOf({ date: "2026-12-20", ouvert_le: null }, milk)).toEqual({ limite: "2026-12-20", estimee: false });
    expect(limitOf({ date: "2026-12-20", ouvert_le: "2026-12-09" }, milk)).toEqual({ limite: "2026-12-12", estimee: true });
    expect(limitOf({ date: "2026-12-10", ouvert_le: "2026-12-09" }, milk)).toEqual({ limite: "2026-12-10", estimee: false });
    expect(limitOf({ date: null, ouvert_le: "2026-12-09" }, onion)).toEqual({ limite: null, estimee: false });
  });

  it("is past, soon (three days), open, or nothing", () => {
    expect(statusOf("2026-12-08", false, TODAY)).toBe("perime");
    expect(statusOf("2026-12-12", false, TODAY)).toBe("bientot");
    expect(statusOf("2026-12-13", true, TODAY)).toBe("ouvert");
    expect(statusOf("2026-12-13", false, TODAY)).toBeNull();
    expect(statusOf(null, false, TODAY)).toBeNull();
  });

  it("lists what to eat first: past, then by limit, then open", () => {
    const p = (id: string, statut: ProduitVue["statut"], limite: string | null) => ({ id, statut, limite }) as ProduitVue;
    expect(firstToEat([p("a", null, null), p("b", "ouvert", null), p("c", "bientot", "2026-12-11"), p("d", "bientot", "2026-12-10"), p("e", "perime", "2026-12-01")]).map((x) => x.id)).toEqual([
      "e",
      "d",
      "c",
      "b",
    ]);
  });

  it("says its amount in words", () => {
    expect(amountText({ quantite: 1500, niveau: null }, "g")).toBe("1,5 kg");
    expect(amountText({ quantite: null, niveau: "entame" }, "ml")).toBe("entamé");
  });
});

describe("what the stock holds of an ingredient", () => {
  it("sums quantities, and counts a level by the pack", () => {
    expect(have([{ quantite: 250, niveau: null }, { quantite: null, niveau: "plein" }, { quantite: null, niveau: "entame" }, { quantite: null, niveau: "presque_vide" }], milk)).toEqual({
      quantite: 1750,
      incertain: false,
    });
  });

  it("says when a level cannot be counted, an ingredient without pack", () => {
    expect(have([{ quantite: null, niveau: "plein" }], salt)).toEqual({ quantite: 0, incertain: true });
    expect(have([], salt)).toEqual({ quantite: 0, incertain: false });
  });
});

describe("a product's amount from what was given", () => {
  it("turns a quantity in a unit into the base unit", () => {
    expect(resolveAmount(potato, { quantity: 1.5, unit: u("kg") })).toEqual({ quantite: 1500, niveau: null });
    expect(resolveAmount(onion, { quantity: 450, unit: u("g") })).toEqual({ quantite: 3, niveau: null });
  });

  it("reads a count without unit as pieces, else as packs", () => {
    expect(resolveAmount(onion, { quantity: 2, unit: null })).toEqual({ quantite: 2, niveau: null });
    expect(resolveAmount(potato, { quantity: 4, unit: null })).toEqual({ quantite: 600, niveau: null });
    expect(resolveAmount(milk, { quantity: 2, unit: null })).toEqual({ quantite: 2000, niveau: null });
    refused(() => resolveAmount(salt, { quantity: 2, unit: null }), "quantite");
  });

  it("gives one pack, else « plein », when no quantity is given; a level when one is", () => {
    expect(resolveAmount(milk, { quantity: null, unit: null })).toEqual({ quantite: 1000, niveau: null });
    expect(resolveAmount(salt, { quantity: null, unit: null })).toEqual({ quantite: null, niveau: "plein" });
    expect(resolveAmount(milk, { quantity: null, unit: null, niveau: "entame" })).toEqual({ quantite: null, niveau: "entame" });
  });

  it("refuses a unit that does not convert, a wrong level, both a quantity and a level, a negative quantity", () => {
    refused(() => resolveAmount(beef, { quantity: 2, unit: u("piece") }), "quantite");
    refused(() => resolveAmount(salt, { quantity: 1, unit: u("l") }), "quantite");
    refused(() => resolveAmount(milk, { quantity: null, unit: null, niveau: "vide" }), "niveau");
    refused(() => resolveAmount(milk, { quantity: 1, unit: null, niveau: "plein" }), "niveau");
    refused(() => resolveAmount(milk, { quantity: -1, unit: null }), "quantite");
  });
});

describe("a typed line", () => {
  it("reads the quantity, the product and the place at the end", () => {
    expect(parseQuickEntry("2 yaourts frigo", lieux)).toMatchObject({ quantity: 2, unit: null, name: "yaourts", lieu: { id: "l1" } });
    expect(parseQuickEntry("500 g de bœuf haché au congel", lieux)).toMatchObject({ quantity: 500, unit: { id: "g" }, name: "bœuf haché", lieu: { id: "l2" } });
    expect(parseQuickEntry("riz placard du haut", lieux)).toMatchObject({ name: "riz", lieu: { id: "l3" } });
    expect(parseQuickEntry("pâtes dans le placard", lieux)).toMatchObject({ name: "pâtes", lieu: { id: "l3" } });
  });

  it("leaves the place out when the line names none, and keeps a product that is a place's word alone", () => {
    expect(parseQuickEntry("lait", lieux)).toMatchObject({ quantity: null, name: "lait", lieu: null });
    expect(parseQuickEntry("frigo", lieux)).toMatchObject({ name: "frigo", lieu: null });
    expect(parseQuickEntry("vin cave", lieux)).toMatchObject({ name: "vin cave", lieu: null });
    refused(() => parseQuickEntry("2", lieux), "texte");
  });
});

describe("the stock's inputs", () => {
  it("checks a patch", () => {
    expect(parseProductPatch({ quantite: "1,5", unite: "kg", date: "2026-12-31", ouvert_le: null, niveau: null, lieu_id: "l1" })).toEqual({
      quantite: 1.5,
      unite: "kg",
      date: "2026-12-31",
      ouvert_le: null,
      niveau: null,
      lieu_id: "l1",
    });
    refused(() => parseProductPatch("x"), "body");
    refused(() => parseProductPatch({ date: "31/12/2026" }), "date");
    refused(() => parseProductPatch({ date: "2026-02-30" }), "date");
    refused(() => parseProductPatch({ quantite: -2 }), "quantite");
    refused(() => parseProductPatch({ niveau: "vide" }), "niveau");
    refused(() => parseProductPatch({ lieu_id: 3 }), "lieu_id");
    refused(() => parseProductPatch({ unite: 3 }), "unite");
  });

  it("checks a new place", () => {
    expect(parseNewPlace({ nom: " Cave à vin ", type: "cellier" })).toEqual({ nom: "Cave à vin", type: "cellier" });
    refused(() => parseNewPlace({ nom: "", type: "frigo" }), "nom");
    refused(() => parseNewPlace({ nom: "Garage", type: "garage" }), "type");
    refused(() => parseNewPlace(null), "body");
  });
});

async function household() {
  const { catalogue, stock } = memoryStores();
  await stock.ensurePlaces();
  const lait = await catalogue.create(parseNewIngredient({ nom: "Lait", rayon: "Crèmerie", unite: "ml", densite: 1.03, paquet: { quantite: 1000, libelle: "brique" }, lieu_defaut: "placard", duree_conseillee: 3 }));
  const yaourt = await catalogue.create(parseNewIngredient({ nom: "Yaourt", rayon: "Crèmerie", unite: "piece", poids_piece: 125, lieu_defaut: "frigo" }));
  const boeuf = await catalogue.create(parseNewIngredient({ nom: "Bœuf haché", rayon: "Boucherie", unite: "g", lieu_defaut: "frigo" }));
  return { catalogue, stock, lait, yaourt, boeuf };
}

describe("the stock's store", () => {
  it("writes the default places once", async () => {
    const { stock } = memoryStores();
    expect(await stock.ensurePlaces()).toBe(4);
    expect(await stock.ensurePlaces()).toBe(0);
    expect((await stock.places()).map((l) => l.nom)).toEqual(["Frigo", "Congélateur", "Placards", "Cellier"]);
  });

  it("adds a product by a typed line, in its place or the ingredient's default one", async () => {
    const { stock } = await household();
    const y = await stock.quickAdd("2 yaourts");
    expect(y).toMatchObject({ quantite: 2, texte: "2", lieu: { nom: "Frigo" }, ingredient: { nom: "Yaourt" }, statut: null, ajoute_le: NOW.toISOString() });
    const l = await stock.quickAdd("lait cellier");
    expect(l).toMatchObject({ quantite: 1000, texte: "1 l", lieu: { nom: "Cellier" } });
    const b = await stock.quickAdd("500 g bœuf haché congel");
    expect(b).toMatchObject({ quantite: 500, lieu: { nom: "Congélateur" } });
    expect((await stock.list()).map((p) => p.ingredient.nom)).toEqual(["Yaourt", "Bœuf haché", "Lait"]);
  });

  it("says which product the catalogue does not know", async () => {
    const { stock } = await household();
    await expect(stock.quickAdd("3 kiwis frigo")).rejects.toThrow(UnknownIngredient);
    await expect(stock.quickAdd("3 kiwis frigo")).rejects.toMatchObject({ nom: "kiwis" });
    await expect(stock.quickAdd("  ")).rejects.toThrow(InputError);
  });

  it("adds with a level, a date and a day opened, and lists what to eat first", async () => {
    const { stock, lait, yaourt, boeuf } = await household();
    await stock.add({ ingredient: lait.id, quantity: null, unit: null, niveau: "entame", ouvert_le: "2026-12-08" });
    await stock.add({ ingredient: "yaourt", quantity: 4, unit: null, date: "2026-12-20" });
    await stock.add({ ingredient: boeuf.id, quantity: 400, unit: null, date: "2026-12-07" });
    const first = await stock.firstToEat();
    expect(first.map((p) => [p.ingredient.nom, p.statut, p.limite, p.limite_estimee])).toEqual([
      ["Bœuf haché", "perime", "2026-12-07", false],
      ["Lait", "bientot", "2026-12-11", true],
    ]);
    expect((await stock.ofIngredient(yaourt.id)).length).toBe(1);
    await expect(stock.add({ ingredient: lait.id, lieu_id: "nope", quantity: null, unit: null })).rejects.toThrow(InputError);
    await expect(stock.add({ ingredient: lait.id, quantity: null, unit: null, date: "demain" })).rejects.toThrow(InputError);
  });

  it("changes a product's amount, place and dates; opens it once; takes it out", async () => {
    const { stock } = await household();
    const p = await stock.quickAdd("lait");
    const [frigo] = await stock.places();
    expect(await stock.update(p.id, { quantite: 50, unite: "cl" })).toMatchObject({ quantite: 500, niveau: null });
    expect(await stock.update(p.id, { quantite: 250 })).toMatchObject({ quantite: 250 });
    expect(await stock.update(p.id, { niveau: "presque_vide" })).toMatchObject({ quantite: null, niveau: "presque_vide", texte: "presque vide" });
    expect(await stock.update(p.id, { lieu_id: frigo?.id, date: "2026-12-31" })).toMatchObject({ lieu: { nom: "Frigo" }, date: "2026-12-31" });
    expect(await stock.update(p.id, {})).toMatchObject({ id: p.id });
    await expect(stock.update(p.id, { quantite: 1, unite: "poignée" })).rejects.toThrow(InputError);
    expect(await stock.open(p.id)).toMatchObject({ ouvert_le: TODAY, limite: "2026-12-12", statut: "bientot" });
    await stock.update(p.id, { ouvert_le: "2026-12-01" });
    expect((await stock.open(p.id))?.ouvert_le).toBe("2026-12-01");
    expect(await stock.open("nope")).toBeNull();
    expect(await stock.update("nope", {})).toBeNull();
    expect(await stock.remove(p.id)).toBe(true);
    expect(await stock.remove(p.id)).toBe(false);
  });

  it("adds a place at the end, removes an empty one, refuses one that holds products", async () => {
    const { stock } = await household();
    const cave = await stock.addPlace({ nom: "Cave", type: "cellier" });
    expect(cave).toMatchObject({ nom: "Cave", position: 4 });
    await stock.quickAdd("lait cave");
    await expect(stock.removePlace(cave.id)).rejects.toThrow(Conflict);
    const garage = await stock.addPlace({ nom: "Garage", type: "autre" });
    expect(await stock.removePlace(garage.id)).toBe(true);
    expect(await stock.removePlace(garage.id)).toBe(false);
  });

  it("keeps an ingredient in the catalogue while the stock holds it", async () => {
    const { catalogue, stock, lait } = await household();
    const p = await stock.quickAdd("lait");
    await expect(catalogue.remove(lait.id)).rejects.toThrow("encore en stock");
    await stock.remove(p.id);
    expect(await catalogue.remove(lait.id)).toBe(true);
  });

  it("refuses a product when the household has no place", async () => {
    const { catalogue, stock } = memoryStores();
    await catalogue.create(parseNewIngredient({ nom: "Lait", rayon: "Crèmerie", unite: "ml" }));
    await expect(stock.quickAdd("lait")).rejects.toThrow("no place");
  });
});
