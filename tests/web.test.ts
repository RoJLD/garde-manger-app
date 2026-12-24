import { describe, expect, it } from "vitest";
import {
  byAisle,
  byPlace,
  cookText,
  dayFr,
  dayLabel,
  listLineText,
  listSummary,
  weekTitle,
  firstToEat,
  fromForm,
  lineToText,
  productPatch,
  QUICK_EMPTY,
  quickEntry,
  recipeFromForm,
  recipeSummary,
  recipeToForm,
  stateText,
  stockSummary,
  summary,
  toForm,
} from "../web/logic.js";
import { parseIngredientLine } from "../src/core/recipes.ts";

const ing = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  nom: "Oignon",
  alias: ["oignon jaune"],
  rayon: "Fruits et légumes",
  unite: "piece" as const,
  poids_piece: 150,
  densite: null,
  paquet: null,
  lieu_defaut: "cellier",
  base: false,
  seuil: null,
  duree_conseillee: null,
  origine: "graine",
  ...over,
});

describe("the page's logic", () => {
  it("groups the ingredients by aisle in the order given", () => {
    const list = [ing({ id: "1", rayon: "A" }), ing({ id: "2", rayon: "A" }), ing({ id: "3", rayon: "B" })];
    expect(byAisle(list).map((g) => [g.rayon, g.items.map((i) => i.id)])).toEqual([
      ["A", ["1", "2"]],
      ["B", ["3"]],
    ]);
    expect(byAisle([])).toEqual([]);
  });

  it("sums an ingredient up in one line", () => {
    expect(summary(ing())).toBe("pièces · 150 g la pièce · Cellier");
    expect(
      summary(ing({ unite: "ml", poids_piece: null, densite: 1.03, paquet: { quantite: 1000, libelle: "brique de 1 l" }, lieu_defaut: "placard", base: true, seuil: 1000 })),
    ).toBe("millilitres · 1,03 g/ml · brique de 1 l · Placard · de base, seuil 1000 ml");
    expect(summary(ing({ unite: "g", poids_piece: null, paquet: { quantite: 500, libelle: null }, lieu_defaut: null }))).toBe(
      "grammes · paquet de 500 g",
    );
  });

  it("fills the editor from an ingredient and reads it back as the API's body", () => {
    const f = toForm(ing({ densite: 1.5, paquet: { quantite: 7, libelle: "filet" } }));
    expect(f).toMatchObject({ nom: "Oignon", alias: "oignon jaune", poids_piece: "150", densite: "1,5", paquet_quantite: "7" });
    expect(fromForm(f)).toEqual({
      nom: "Oignon",
      alias: ["oignon jaune"],
      rayon: "Fruits et légumes",
      unite: "piece",
      poids_piece: 150,
      densite: 1.5,
      paquet: { quantite: 7, libelle: "filet" },
      lieu_defaut: "cellier",
      base: false,
      seuil: null,
      duree_conseillee: null,
    });
  });

  it("gives a new ingredient's editor its defaults, and empty fields as null", () => {
    const f = toForm(null);
    expect(f).toMatchObject({ nom: "", unite: "g", base: false });
    expect(fromForm({ ...f, nom: " Ail ", alias: "gousse d'ail, , ail rose", base: true, seuil: "2" })).toMatchObject({
      nom: "Ail",
      alias: ["gousse d'ail", "ail rose"],
      paquet: null,
      lieu_defaut: null,
      base: true,
      seuil: 2,
    });
  });
});

describe("the stock screen's logic", () => {
  const state = (over: Record<string, unknown>) => ({ statut: null, limite: null, limite_estimee: false, ouvert_le: null, date: null, ...over });

  it("writes a day the French way", () => {
    expect(dayFr("2026-12-07")).toBe("7 déc.");
    expect(dayFr("2027-01-15")).toBe("15 janv.");
  });

  it("says a product's state in words", () => {
    expect(stateText(state({ statut: "perime", limite: "2026-12-07" }))).toBe("périmé depuis le 7 déc.");
    expect(stateText(state({ statut: "bientot", limite: "2026-12-11", limite_estimee: true, ouvert_le: "2026-12-08" }))).toBe("à finir avant le 11 déc. (estimé)");
    expect(stateText(state({ statut: "ouvert", ouvert_le: "2026-12-08" }))).toBe("ouvert le 8 déc.");
    expect(stateText(state({ date: "2026-12-31" }))).toBe("jusqu'au 31 déc.");
    expect(stateText(state({}))).toBe("");
  });

  it("sorts what to eat first and groups by place, an empty place too", () => {
    const p = (id: string, statut: string | null, limite: string | null, lieu_id = "l1") => ({ id, statut, limite, lieu_id });
    expect(firstToEat([p("a", null, null), p("b", "ouvert", null), p("c", "bientot", "2026-12-11"), p("d", "perime", "2026-12-01")]).map((x) => x.id)).toEqual(["d", "c", "b"]);
    const groups = byPlace([p("a", null, null, "l2")], [{ id: "l1", nom: "Frigo" }, { id: "l2", nom: "Placards" }]);
    expect(groups.map((g) => [g.lieu.nom, g.items.length])).toEqual([["Frigo", 0], ["Placards", 1]]);
  });

  it("turns the product editor into a patch: a quantity with its unit, else a level", () => {
    const f = { quantite: "1,5", unite: "kg", niveau: "plein", lieu_id: "l1", date: "", ouvert_le: "2026-12-08" };
    expect(productPatch(f)).toEqual({ lieu_id: "l1", date: null, ouvert_le: "2026-12-08", quantite: 1.5, unite: "kg" });
    expect(productPatch({ ...f, quantite: " " })).toEqual({ lieu_id: "l1", date: null, ouvert_le: "2026-12-08", niveau: "plein" });
    expect(productPatch({ ...f, quantite: "", niveau: "" })).toEqual({ lieu_id: "l1", date: null, ouvert_le: "2026-12-08" });
  });

  it("says what to type when « Ajouter » is clicked on an empty field, never nothing", () => {
    expect(quickEntry("  2 yaourts frigo ")).toEqual({ texte: "2 yaourts frigo" });
    for (const empty of ["", "   ", "\t\n"]) expect(quickEntry(empty)).toEqual({ message: QUICK_EMPTY });
    expect(QUICK_EMPTY).toMatch(/^Tapez .*« 2 yaourts frigo »/);
  });
});

describe("the shopping list screen's logic", () => {
  it("writes a line: what to buy, for which dishes, its need and stock", () => {
    expect(listLineText({ type: "calcul", texte: "3 × barquette de 400 g", ingredient: { nom: "bœuf haché" }, pour: ["Bolognaise", "Chili"], detail: "besoin 1,15 kg, en stock 0 g" })).toEqual({
      titre: "bœuf haché · 3 × barquette de 400 g",
      sous: "pour Bolognaise, Chili · besoin 1,15 kg, en stock 0 g",
    });
    expect(listLineText({ type: "calcul", texte: "1 × brique de 1 l", ingredient: { nom: "lait" }, pour: [], detail: "produit de base sous son seuil (1 l)" }).sous).toBe("produit de base sous son seuil (1 l)");
    expect(listLineText({ type: "coche", texte: "2 × paquet de 500 g", ingredient: { nom: "pâtes" }, detail: "1 kg ajouté au stock" })).toEqual({ titre: "pâtes · 2 × paquet de 500 g", sous: "1 kg ajouté au stock" });
    expect(listLineText({ type: "main", texte: "lessive" })).toEqual({ titre: "lessive", sous: "à la main" });
  });

  it("sums the list up", () => {
    expect(listSummary({ a_acheter: 3, plats: 2 })).toBe("3 à acheter · 2 plats comptés");
    expect(listSummary({ a_acheter: 0, plats: 1 })).toBe("rien à acheter · 1 plat compté");
  });
});

describe("the week screen's logic", () => {
  it("names a day and a week", () => {
    expect(dayLabel("2026-12-07")).toBe("lun. 7 déc.");
    expect(dayLabel("2026-12-13")).toBe("dim. 13 déc.");
    expect(weekTitle(["2026-12-07", "2026-12-13"])).toBe("du 7 au 13 déc.");
    expect(weekTitle(["2026-12-28", "2027-01-03"])).toBe("du 28 déc. au 3 janv.");
  });

  it("says what cooking did", () => {
    const r = { plat: { recette: { titre: "Bolognaise" } }, pris: [{ nom: "bœuf haché", texte: "750 g" }], manquants: [{ nom: "oignon", texte: "1,5" }], niveaux: ["pâtes"], a_verifier: ["bouillon"] };
    expect(cookText(r)).toBe("Bolognaise cuisiné. Retiré du stock : bœuf haché 750 g. Il manquait : oignon 1,5. Au niveau, à corriger à la main : pâtes. À vérifier : bouillon.");
    expect(cookText({ ...r, pris: [], manquants: [], niveaux: [], a_verifier: [] })).toBe("Bolognaise cuisiné. Rien retiré du stock.");
  });
});

describe("the recipes screen's logic", () => {
  const l = (over: Record<string, unknown>) => ({ quantite: null, unite: null, libelle: null, optionnel: false, ingredient: { nom: "sel" }, ...over });

  it("writes a stored line back as text the server reads the same way", () => {
    const lines = [
      l({ quantite: 500, unite: "g", ingredient: { nom: "bœuf haché" } }),
      l({ quantite: 1.5, unite: "cas", ingredient: { nom: "huile d'olive" } }),
      l({ quantite: 2, ingredient: { nom: "oignon" } }),
      l({ libelle: "une pincée" }),
      l({ libelle: "un filet", ingredient: { nom: "huile d'olive" } }),
      l({ ingredient: { nom: "parmesan" }, optionnel: true }),
    ];
    const texts = lines.map(lineToText);
    expect(texts).toEqual(["500 g bœuf haché", "1,5 c. à s. huile d'olive", "2 oignon", "une pincée de sel", "un filet d'huile d'olive", "parmesan (facultatif)"]);
    // Round trip: each text reads back to its line.
    expect(texts.map(parseIngredientLine)).toEqual([
      { ingredient: "bœuf haché", quantite: 500, unite: "g", libelle: null, optionnel: false },
      { ingredient: "huile d'olive", quantite: 1.5, unite: "cas", libelle: null, optionnel: false },
      { ingredient: "oignon", quantite: 2, unite: null, libelle: null, optionnel: false },
      { ingredient: "sel", quantite: null, unite: null, libelle: "une pincée", optionnel: false },
      { ingredient: "huile d'olive", quantite: null, unite: null, libelle: "un filet", optionnel: false },
      { ingredient: "parmesan", quantite: null, unite: null, libelle: null, optionnel: true },
    ]);
  });

  it("fills the editor from a recipe, and reads it back as the API's body", () => {
    const r = { titre: "Gratin", portions: 4, temps: 75, tags: ["four", "hiver"], favori: true, ingredients: [l({ quantite: 1, unite: "kg", ingredient: { nom: "pomme de terre" } })], etapes: "Cuire.", notes: "", variantes: "", source: null };
    const f = recipeToForm(r);
    expect(f).toEqual({ titre: "Gratin", portions: "4", temps: "75", tags: "four, hiver", favori: true, ingredients_texte: "1 kg pomme de terre", etapes: "Cuire.", notes: "", variantes: "", source: "" });
    expect(recipeFromForm(f)).toEqual({ titre: "Gratin", portions: 4, temps: 75, tags: "four, hiver", favori: true, ingredients_texte: "1 kg pomme de terre", etapes: "Cuire.", notes: "", variantes: "", source: null });
    expect(recipeToForm(null)).toMatchObject({ titre: "", portions: "4", ingredients_texte: "" });
    expect(recipeFromForm({ ...recipeToForm(null), portions: "", temps: "" })).toMatchObject({ portions: null, temps: null });
  });

  it("sums a recipe up, and how it stands against the stock", () => {
    expect(recipeSummary({ portions: 4, temps: 75, tags: ["four"] })).toBe("4 portions · 1 h 15 · four");
    expect(recipeSummary({ portions: 1, temps: 20, tags: [] })).toBe("1 portion · 20 min");
    expect(recipeSummary({ portions: 2, temps: 120, tags: [] })).toBe("2 portions · 2 h");
    expect(stockSummary({ en_stock: 1, total: 3, manquants: ["crème", "lait"], a_finir: ["œuf"] })).toBe("1/3 en stock · finit : œuf · il manque : crème, lait");
  });
});
