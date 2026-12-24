// The two states' data against the hub's registry schemas (hub-apps contracts/schemas/data/garde-manger.etat.*), when
// the hub-apps checkout sits beside this repo (skipped otherwise: the schemas are hub-apps', not copied here).
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { coursesData, firstData } from "../src/core/bus.ts";
import { SEED } from "../src/core/seed.ts";
import { memoryStores, NOW } from "./helpers.ts";

const HUB = process.env.HUB_APPS_ROOT ?? fileURLToPath(new URL("../../hub-apps/", import.meta.url));
const schemaFile = (name: string) => `${HUB}/contracts/schemas/data/garde-manger.etat.${name}.schema.json`;
const ready = existsSync(schemaFile("courses")) && existsSync(`${HUB}/contracts/tools/schema.mjs`);

describe.skipIf(!ready)("the states' data against the hub's schemas", () => {
  it("validates the list and « à consommer d'abord » as the app makes them", async () => {
    const { validate } = (await import(/* @vite-ignore */ `file:///${HUB.replace(/\\/g, "/")}/contracts/tools/schema.mjs`)) as { validate: (s: unknown, v: unknown) => string[] };
    const s = memoryStores();
    await s.catalogue.seed(SEED);
    await s.stock.ensurePlaces();
    const r = await s.recipes.create({ titre: "Gratin", portions: 4, ingredients_texte: "1 kg pommes de terre\nune pincée de muscade" });
    await s.week.add({ recette: r.id });
    await s.list.addHand({ texte: "lessive" });
    await s.stock.add({ ingredient: "lait", quantity: null, unit: null, niveau: "entame", ouvert_le: "2026-12-01" });
    const courses = coursesData(await s.list.view("2026-W50"), NOW);
    const first = firstData(await s.stock.firstToEat(), "2026-12-09", NOW);
    expect(courses.total).toBeGreaterThan(2);
    expect(first.total).toBe(1);
    const load = (n: string) => JSON.parse(readFileSync(schemaFile(n), "utf8")) as unknown;
    expect(validate(load("courses"), JSON.parse(JSON.stringify(courses)))).toEqual([]);
    expect(validate(load("a_consommer"), JSON.parse(JSON.stringify(first)))).toEqual([]);
  });
});
