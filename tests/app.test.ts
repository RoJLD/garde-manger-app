import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { SEED } from "../src/core/seed.ts";
import { memoryStores } from "./helpers.ts";

function app() {
  const { catalogue, stock, recipes, week, list } = memoryStores();
  const a = createApp({ catalogue, stock, recipes, week, list });
  const call = (method: string, path: string, body?: unknown) =>
    a.request(path, {
      method,
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  return { catalogue, stock, recipes, week, list, call };
}

const onion = { nom: "Oignon", rayon: "Fruits et légumes", unite: "piece", poids_piece: 150 };

describe("app", () => {
  it("answers the hub's health check on /api/health", async () => {
    const res = await app().call("GET", "/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, app: "garde-manger" });
  });

  it("lists the units", async () => {
    const units = (await (await app().call("GET", "/api/unites")).json()) as { id: string }[];
    expect(units.map((u) => u.id)).toContain("cas");
  });
});

describe("the stock's API", () => {
  async function withStock() {
    const t = app();
    await t.stock.ensurePlaces();
    await t.call("POST", "/api/ingredients", { nom: "Lait", rayon: "Crèmerie", unite: "ml", paquet: { quantite: 1000 }, duree_conseillee: 3, lieu_defaut: "placard" });
    await t.call("POST", "/api/ingredients", onion);
    return t;
  }

  it("adds by a typed line, lists, reads, changes, opens and takes out a product", async () => {
    const { call } = await withStock();
    const added = await call("POST", "/api/stock/saisie", { texte: "3 oignons cellier" });
    expect(added.status).toBe(201);
    const p = (await added.json()) as { id: string; texte: string; lieu: { nom: string } };
    expect(p).toMatchObject({ texte: "3", lieu: { nom: "Cellier" } });
    const listed = (await (await call("GET", "/api/stock")).json()) as { aujourdhui: string; produits: unknown[] };
    expect(listed).toMatchObject({ aujourdhui: "2026-12-09" });
    expect(listed.produits.length).toBe(1);
    expect((await call("GET", `/api/stock/${p.id}`)).status).toBe(200);
    expect(await (await call("PATCH", `/api/stock/${p.id}`, { quantite: 2 })).json()).toMatchObject({ quantite: 2 });
    expect(await (await call("POST", `/api/stock/${p.id}/ouvrir`)).json()).toMatchObject({ ouvert_le: "2026-12-09", statut: "ouvert" });
    expect(await (await call("GET", "/api/stock/a-consommer")).json()).toHaveLength(1);
    expect((await call("DELETE", `/api/stock/${p.id}`)).status).toBe(204);
    for (const [m, path] of [["GET", ""], ["PATCH", ""], ["POST", "/ouvrir"], ["DELETE", ""]] as const) {
      expect((await call(m, `/api/stock/${p.id}${path}`, m === "PATCH" ? {} : undefined)).status).toBe(404);
    }
  });

  it("adds with fields: a quantity in a unit, a level, a date", async () => {
    const { call } = await withStock();
    const a = await call("POST", "/api/stock", { ingredient: "lait", quantite: "50", unite: "cl", date: "2026-12-10" });
    expect(await a.json()).toMatchObject({ quantite: 500, statut: "bientot" });
    const b = await call("POST", "/api/stock", { ingredient: "oignon", niveau: "entame" });
    expect(await b.json()).toMatchObject({ niveau: "entame", quantite: null });
    const c = await call("POST", "/api/stock", { ingredient: "lait", quantite: 250 });
    expect(await c.json()).toMatchObject({ quantite: 250 });
  });

  it("answers 404 with the unknown name, 400 with the field", async () => {
    const { call } = await withStock();
    const unknown = await call("POST", "/api/stock/saisie", { texte: "2 kiwis frigo" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ inconnu: "kiwis" });
    expect((await call("POST", "/api/stock", {})).status).toBe(400);
    expect((await call("POST", "/api/stock", { ingredient: "lait", quantite: "beaucoup" })).status).toBe(400);
    expect((await call("POST", "/api/stock", { ingredient: "lait", quantite: 1, unite: "poignée" })).status).toBe(400);
    expect(await (await call("POST", "/api/stock", { ingredient: "lait", quantite: 1, unite: "poignée" })).json()).toMatchObject({ field: "unite" });
  });

  it("lists, adds and removes places", async () => {
    const { call } = await withStock();
    expect(((await (await call("GET", "/api/lieux")).json()) as unknown[]).length).toBe(4);
    const cave = (await (await call("POST", "/api/lieux", { nom: "Cave", type: "cellier" })).json()) as { id: string };
    await call("POST", "/api/stock/saisie", { texte: "lait cave" });
    expect((await call("DELETE", `/api/lieux/${cave.id}`)).status).toBe(409);
    const garage = (await (await call("POST", "/api/lieux", { nom: "Garage", type: "autre" })).json()) as { id: string };
    expect((await call("DELETE", `/api/lieux/${garage.id}`)).status).toBe(204);
    expect((await call("DELETE", `/api/lieux/${garage.id}`)).status).toBe(404);
  });
});

describe("the recipes' API", () => {
  async function withBook() {
    const t = app();
    await t.catalogue.seed(SEED);
    await t.stock.ensurePlaces();
    return t;
  }
  const gratin = { titre: "Gratin", portions: 4, ingredients_texte: "1 kg pommes de terre\n40 cl crème liquide\nparmesan (facultatif)" };
  const crepes = { titre: "Crêpes", portions: 4, favori: true, ingredients_texte: "250 g farine\n4 œufs\n50 cl lait" };

  it("creates, reads scaled, lists, searches, updates and removes a recipe", async () => {
    const { call } = await withBook();
    const created = await call("POST", "/api/recettes", gratin);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const scaled = (await (await call("GET", `/api/recettes/${id}?portions=2`)).json()) as { ingredients: { texte: string }[] };
    expect(scaled.ingredients[0]?.texte).toBe("0,5 kg · pomme de terre");
    expect((await call("GET", `/api/recettes/${id}?portions=0`)).status).toBe(400);
    await call("POST", "/api/recettes", crepes);
    expect(((await (await call("GET", "/api/recettes")).json()) as { titre: string }[]).map((r) => r.titre)).toEqual(["Crêpes", "Gratin"]);
    expect(((await (await call("GET", "/api/recettes?q=creme")).json()) as { titre: string }[]).map((r) => r.titre)).toEqual(["Gratin"]);
    expect(await (await call("PATCH", `/api/recettes/${id}`, { favori: true })).json()).toMatchObject({ favori: true });
    expect((await call("DELETE", `/api/recettes/${id}`)).status).toBe(204);
    for (const [m, body] of [["GET", undefined], ["PATCH", {}], ["DELETE", undefined]] as const) {
      expect((await call(m, `/api/recettes/${id}`, body)).status).toBe(404);
    }
  });

  it("ranks « avec ce que j'ai »: what uses the products to finish, then the share in stock", async () => {
    const { call } = await withBook();
    await call("POST", "/api/recettes", gratin);
    await call("POST", "/api/recettes", crepes);
    await call("POST", "/api/stock/saisie", { texte: "2 kg pommes de terre" });
    let ranked = (await (await call("GET", "/api/recettes?avec=stock")).json()) as { titre: string; stock: { en_stock: number; total: number; manquants: string[] } }[];
    expect(ranked.map((r) => [r.titre, r.stock.en_stock, r.stock.total])).toEqual([["Gratin", 1, 2], ["Crêpes", 0, 3]]);
    expect(ranked[0]?.stock.manquants).toEqual(["crème liquide"]);
    await call("POST", "/api/stock", { ingredient: "lait", date: "2026-12-10" });
    ranked = (await (await call("GET", "/api/recettes?avec=stock")).json()) as typeof ranked;
    expect(ranked.map((r) => r.titre)).toEqual(["Crêpes", "Gratin"]);
  });

  it("answers 404 with every unknown ingredient, 400 with the field", async () => {
    const { call } = await withBook();
    const unknown = await call("POST", "/api/recettes", { ...gratin, ingredients_texte: "2 topinambours\n3 kumquats" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toMatchObject({ inconnus: ["topinambours", "kumquats"] });
    const bad = await call("POST", "/api/recettes", { titre: "x" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "portions" });
  });
});

describe("the week's API", () => {
  it("shows this week by default, adds, changes, cooks and removes a dish", async () => {
    const t = app();
    await t.catalogue.seed(SEED);
    await t.stock.ensurePlaces();
    const { id: recette } = (await (await t.call("POST", "/api/recettes", { titre: "Pâtes au beurre", portions: 2, ingredients_texte: "200 g pâtes\n20 g beurre" })).json()) as { id: string };
    await t.call("POST", "/api/stock/saisie", { texte: "pâtes" });
    const shown = (await (await t.call("GET", "/api/semaine")).json()) as Record<string, unknown>;
    expect(shown).toMatchObject({ semaine: "2026-W50", aujourdhui: "2026-12-09", precedente: "2026-W49", suivante: "2026-W51", plats: [] });
    expect((shown.jours as string[])[0]).toBe("2026-12-07");
    const added = await t.call("POST", "/api/semaine", { recette, jour: "2026-12-10" });
    expect(added.status).toBe(201);
    const { id } = (await added.json()) as { id: string };
    expect(await (await t.call("PATCH", `/api/semaine/${id}`, { portions: 4 })).json()).toMatchObject({ portions: 4 });
    const cooked = (await (await t.call("POST", `/api/semaine/${id}/cuisine`)).json()) as Record<string, unknown>;
    expect(cooked).toMatchObject({ plat: { cuisine_le: "2026-12-09" }, pris: [{ nom: "pâtes", texte: "400 g" }], manquants: [{ nom: "beurre", texte: "40 g" }] });
    expect((await t.call("POST", `/api/semaine/${id}/cuisine`)).status).toBe(409);
    expect(((await (await t.call("GET", "/api/semaine?semaine=2026-W50")).json()) as { plats: unknown[] }).plats).toHaveLength(1);
    expect((await t.call("GET", "/api/semaine?semaine=2026-50")).status).toBe(400);
    expect((await t.call("DELETE", `/api/semaine/${id}`)).status).toBe(204);
    for (const [m, path] of [["PATCH", ""], ["DELETE", ""], ["POST", "/cuisine"]] as const) {
      expect((await t.call(m, `/api/semaine/${id}${path}`, m === "PATCH" ? {} : undefined)).status).toBe(404);
    }
    expect((await t.call("POST", "/api/semaine", { recette: "nope" })).status).toBe(400);
  });
});

describe("the shopping list's API", () => {
  it("shows the week's list, checks and unchecks a line, keeps lines by hand, clears the checked ones", async () => {
    const t = app();
    await t.catalogue.seed(SEED);
    await t.stock.ensurePlaces();
    const { id: recette } = (await (await t.call("POST", "/api/recettes", { titre: "Pâtes au beurre", portions: 2, ingredients_texte: "200 g pâtes\n20 g beurre" })).json()) as { id: string };
    await t.call("POST", "/api/semaine", { recette });
    type View = { semaine: string; plats: number; a_acheter: number; rayons: { rayon: string; lignes: { type: string; id: string; texte: string; ingredient?: { nom: string; id: string } }[] }[] };
    const get = async (q = "") => (await (await t.call("GET", `/api/courses${q}`)).json()) as View;
    const v = await get();
    expect(v).toMatchObject({ semaine: "2026-W50", plats: 1 });
    const pasta = v.rayons.flatMap((r) => r.lignes).find((l) => l.ingredient?.nom === "pâtes");
    // 200 g for the dish, plus the staple's threshold of 500 g kept after the week: two packs.
    expect(pasta?.texte).toBe("2 × paquet de 500 g");
    const checked = (await (await t.call("POST", "/api/courses/coches", { ingredient: pasta?.ingredient?.id })).json()) as View;
    const line = checked.rayons.flatMap((r) => r.lignes).find((l) => l.type === "coche");
    expect(line?.texte).toBe("2 × paquet de 500 g");
    expect((await t.call("POST", "/api/courses/coches", { ingredient: "nope" })).status).toBe(404);
    expect((await t.call("POST", "/api/courses/coches", {})).status).toBe(400);
    expect((await t.call("DELETE", `/api/courses/coches/${line?.id}`)).status).toBe(204);
    expect((await t.call("DELETE", `/api/courses/coches/${line?.id}`)).status).toBe(404);
    const hand = (await (await t.call("POST", "/api/courses/main", { texte: "lessive" })).json()) as { id: string; rayon: string };
    expect(hand.rayon).toBe("Divers");
    expect((await t.call("PATCH", `/api/courses/main/${hand.id}`, { coche: true })).status).toBe(204);
    expect(await (await t.call("POST", "/api/courses/vider", {})).json()).toEqual({ retires: 1 });
    expect((await t.call("PATCH", `/api/courses/main/${hand.id}`, { coche: true })).status).toBe(404);
    expect((await t.call("DELETE", `/api/courses/main/${hand.id}`)).status).toBe(404);
    expect((await get("?semaine=2026-W51")).plats).toBe(0);
    expect((await t.call("GET", "/api/courses?semaine=x")).status).toBe(400);
  });
});

describe("the ingredients' API", () => {
  it("creates, reads, lists, searches, updates and removes an ingredient", async () => {
    const { call } = app();
    const created = await call("POST", "/api/ingredients", onion);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(((await (await call("GET", `/api/ingredients/${id}`)).json()) as { nom: string }).nom).toBe("Oignon");
    expect(((await (await call("GET", "/api/ingredients?q=oignons")).json()) as unknown[]).length).toBe(1);
    expect(((await (await call("GET", "/api/ingredients")).json()) as unknown[]).length).toBe(1);
    expect(await (await call("GET", "/api/rayons")).json()).toEqual(["Fruits et légumes"]);
    const patched = await call("PATCH", `/api/ingredients/${id}`, { poids_piece: 120 });
    expect(((await patched.json()) as { poids_piece: number }).poids_piece).toBe(120);
    expect((await call("DELETE", `/api/ingredients/${id}`)).status).toBe(204);
    expect((await call("GET", `/api/ingredients/${id}`)).status).toBe(404);
    expect((await call("PATCH", `/api/ingredients/${id}`, {})).status).toBe(404);
    expect((await call("DELETE", `/api/ingredients/${id}`)).status).toBe(404);
  });

  it("answers 400 with the field for a refused input, 409 for a name taken", async () => {
    const { call } = app();
    const bad = await call("POST", "/api/ingredients", { ...onion, unite: "kg" });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "unite" });
    expect((await call("POST", "/api/ingredients", "{not json")).status).toBe(400);
    await call("POST", "/api/ingredients", onion);
    const taken = await call("POST", "/api/ingredients", { ...onion, nom: "oignons" });
    expect(taken.status).toBe(409);
  });

  it("converts a quantity into an ingredient's base unit, or says it must be checked", async () => {
    const { call } = app();
    await call("POST", "/api/ingredients", onion);
    await call("POST", "/api/ingredients", { nom: "Bœuf haché", rayon: "Boucherie", unite: "g" });
    const ok = await call("POST", "/api/convertir", { quantite: "450", unite: "g", ingredient: "oignons" });
    expect(await ok.json()).toMatchObject({ ok: true, valeur: 3, unite: "piece", texte: "3" });
    const kg = await call("POST", "/api/convertir", { quantite: 1.15, unite: "kilos", ingredient: "bœuf haché" });
    expect(await kg.json()).toMatchObject({ ok: true, valeur: 1150, texte: "1,15 kg" });
    const check = await call("POST", "/api/convertir", { quantite: 2, unite: "piece", ingredient: "boeuf hache" });
    expect(await check.json()).toMatchObject({ ok: false, a_verifier: true });
    expect((await call("POST", "/api/convertir", { quantite: 2, unite: "g", ingredient: "rien" })).status).toBe(404);
    expect((await call("POST", "/api/convertir", { quantite: 2, unite: "poignée", ingredient: "oignon" })).status).toBe(400);
    expect((await call("POST", "/api/convertir", { quantite: "deux", unite: "g", ingredient: "oignon" })).status).toBe(400);
  });
});
