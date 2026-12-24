import { describe, expect, it } from "vitest";
import { applyPatch, InputError, namesOf, parseNewIngredient, type Ingredient } from "../src/core/catalogue.ts";
import { nameKey } from "../src/core/units.ts";
import { SEED } from "../src/core/seed.ts";
import { Conflict } from "../src/store/catalogue.ts";
import { memoryCatalogue, NOW } from "./helpers.ts";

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

const onion = { nom: "Oignon", rayon: "Fruits et légumes", unite: "piece", poids_piece: 150, alias: ["oignon jaune"] };

describe("an ingredient's checks", () => {
  it("keeps what it is given, trimmed, with its defaults", () => {
    expect(parseNewIngredient({ ...onion, nom: "  Oignon  ", paquet: { quantite: "10", libelle: "filet" } })).toEqual({
      nom: "Oignon",
      alias: ["oignon jaune"],
      rayon: "Fruits et légumes",
      unite: "piece",
      poids_piece: 150,
      densite: null,
      paquet: { quantite: 10, libelle: "filet" },
      lieu_defaut: null,
      base: false,
      seuil: null,
      duree_conseillee: null,
    });
  });

  it("reads aliases from a list or a comma-separated text, without repeating the name or each other", () => {
    expect(parseNewIngredient({ ...onion, alias: "oignons, Oignon jaune, oignon jaune" }).alias).toEqual(["Oignon jaune"]);
  });

  it("refuses a missing name or aisle, an unknown unit or place, a wrong number", () => {
    refused(() => parseNewIngredient(null), "body");
    refused(() => parseNewIngredient({ ...onion, nom: " " }), "nom");
    refused(() => parseNewIngredient({ ...onion, rayon: undefined }), "rayon");
    refused(() => parseNewIngredient({ ...onion, unite: "kg" }), "unite");
    refused(() => parseNewIngredient({ ...onion, lieu_defaut: "garage" }), "lieu_defaut");
    refused(() => parseNewIngredient({ ...onion, poids_piece: 0 }), "poids_piece");
    refused(() => parseNewIngredient({ ...onion, densite: "beaucoup" }), "densite");
    refused(() => parseNewIngredient({ ...onion, duree_conseillee: 1.5 }), "duree_conseillee");
    refused(() => parseNewIngredient({ ...onion, base: "oui" }), "base");
    refused(() => parseNewIngredient({ ...onion, base: true }), "seuil");
    refused(() => parseNewIngredient({ ...onion, alias: 3 }), "alias");
    refused(() => parseNewIngredient({ ...onion, paquet: [1] }), "paquet");
    refused(() => parseNewIngredient({ ...onion, nom: "x".repeat(81) }), "nom");
  });

  it("applies a patch over what is stored, then checks the whole again", () => {
    const stored = { ...parseNewIngredient(onion), id: "i", origine: "main", version: 1, created_at: "", updated_at: "" } as Ingredient;
    expect(applyPatch(stored, { poids_piece: 120, inconnu: 1 }).poids_piece).toBe(120);
    refused(() => applyPatch(stored, { base: true }), "seuil");
    refused(() => applyPatch(stored, "x"), "body");
  });

  it("lists an ingredient's names as keys, its name first", () => {
    expect(namesOf({ nom: "Oignons", alias: ["oignon jaune", "OIGNON"] })).toEqual(["oignon", "oignon jaune"]);
  });
});

describe("the seed", () => {
  it("holds about 150 ingredients that each pass the checks", () => {
    expect(SEED.length).toBeGreaterThanOrEqual(150);
    for (const n of SEED) expect(parseNewIngredient(n)).toEqual(n);
  });

  it("gives every name to one ingredient only", () => {
    const owner = new Map<string, string>();
    for (const n of SEED) {
      for (const k of namesOf(n)) {
        expect(owner.get(k), `« ${k} » is named by ${owner.get(k)} and ${n.nom}`).toBeUndefined();
        owner.set(k, n.nom);
      }
    }
  });

  it("converts what recipes write for the usual cases", () => {
    const byName = new Map(SEED.map((n) => [nameKey(n.nom), n]));
    expect(byName.get(nameKey("oignon"))?.poids_piece).toBeGreaterThan(0);
    expect(byName.get(nameKey("farine"))?.densite).toBeGreaterThan(0);
    expect(byName.get(nameKey("lait"))?.unite).toBe("ml");
  });
});

describe("the catalogue's store", () => {
  it("creates an ingredient, finds it by any of its names, singular or plural", async () => {
    const c = memoryCatalogue();
    const created = await c.create(parseNewIngredient(onion));
    expect(created).toMatchObject({ id: "ing-0001", nom: "Oignon", origine: "main", version: 1, created_at: NOW.toISOString() });
    expect((await c.find("oignons"))?.id).toBe("ing-0001");
    expect((await c.find("Oignons jaunes"))?.id).toBe("ing-0001");
    expect(await c.find("échalote")).toBeNull();
    expect(await c.get("nope")).toBeNull();
  });

  it("refuses a name another ingredient holds, as its name or its alias", async () => {
    const c = memoryCatalogue();
    await c.create(parseNewIngredient(onion));
    await expect(c.create(parseNewIngredient({ ...onion, nom: "oignons" }))).rejects.toThrow(Conflict);
    await expect(c.create(parseNewIngredient({ ...onion, nom: "Échalote", alias: ["oignon jaune"] }))).rejects.toThrow(
      "« oignon jaune » est déjà un nom de « Oignon »",
    );
  });

  it("lists by aisle then name, and searches every name", async () => {
    const c = memoryCatalogue();
    await c.create(parseNewIngredient({ nom: "Riz", rayon: "Épicerie salée", unite: "g", alias: ["riz basmati"] }));
    await c.create(parseNewIngredient(onion));
    await c.create(parseNewIngredient({ nom: "Ail", rayon: "Fruits et légumes", unite: "piece" }));
    expect((await c.list()).map((i) => i.nom)).toEqual(["Riz", "Ail", "Oignon"]);
    expect((await c.list("basmati")).map((i) => i.nom)).toEqual(["Riz"]);
    expect((await c.list("jaune")).map((i) => i.nom)).toEqual(["Oignon"]);
    // French order: « Épicerie » sorts with the E, before « Fruits », not after « z ».
    expect(await c.rayons()).toEqual(["Épicerie salée", "Fruits et légumes"]);
    await c.create(parseNewIngredient({ nom: "Surimi", rayon: "Surgelés", unite: "g" }));
    expect((await c.list()).map((i) => i.rayon)).toEqual(["Épicerie salée", "Fruits et légumes", "Fruits et légumes", "Surgelés"]);
  });

  it("updates an ingredient and its names, keeping its own names free to itself", async () => {
    const c = memoryCatalogue();
    const { id } = await c.create(parseNewIngredient(onion));
    await c.create(parseNewIngredient({ nom: "Ail", rayon: "Fruits et légumes", unite: "piece" }));
    const up = await c.update(id, { alias: ["oignon blanc"], paquet: { quantite: 7, libelle: "filet de 1 kg" } });
    expect(up).toMatchObject({ alias: ["oignon blanc"], paquet: { quantite: 7, libelle: "filet de 1 kg" } });
    expect(await c.find("oignon jaune")).toBeNull();
    expect((await c.find("oignon blanc"))?.id).toBe(id);
    await expect(c.update(id, { alias: ["ail"] })).rejects.toThrow(Conflict);
    expect(await c.update("nope", {})).toBeNull();
  });

  it("removes an ingredient and frees its names", async () => {
    const c = memoryCatalogue();
    const { id } = await c.create(parseNewIngredient(onion));
    expect(await c.remove(id)).toBe(true);
    expect(await c.remove(id)).toBe(false);
    expect(await c.find("oignon")).toBeNull();
    expect((await c.create(parseNewIngredient(onion))).nom).toBe("Oignon");
  });

  it("writes the seed once into an empty catalogue, never over the household's edits", async () => {
    const c = memoryCatalogue();
    expect(await c.seed(SEED)).toBe(SEED.length);
    expect(await c.count()).toBe(SEED.length);
    expect((await c.find("oignons jaunes"))?.origine).toBe("graine");
    expect(await c.seed(SEED)).toBe(0);
    const other = memoryCatalogue();
    await other.create(parseNewIngredient(onion));
    expect(await other.seed(SEED)).toBe(0);
  });

  it("refuses a seed whose names repeat, whole", async () => {
    const c = memoryCatalogue();
    const twice = [parseNewIngredient(onion), parseNewIngredient({ ...onion, nom: "Oignons" })];
    await expect(c.seed(twice)).rejects.toThrow("the seed names « oignon » twice");
    expect(await c.count()).toBe(0);
  });
});
