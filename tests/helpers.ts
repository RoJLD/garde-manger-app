// What the tests share: an in-memory store with the app's migrations, a fixed clock and predictable ids.
import { fileURLToPath } from "node:url";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { memoryDb } from "@hub/web-kit/testing";
import { Catalogue } from "../src/store/catalogue.ts";
import { ShoppingList } from "../src/store/list.ts";
import { Recipes } from "../src/store/recipes.ts";
import { Stock } from "../src/store/stock.ts";
import { Week } from "../src/store/week.ts";

export const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
/** 10:00 in Paris on 2026-12-09: the household's day is 2026-12-09. */
export const NOW = new Date("2026-12-09T09:00:00Z");
export const TODAY = "2026-12-09";

/** A catalogue over a fresh in-memory database, its ids ing-0001, ing-0002... */
export function memoryCatalogue(): Catalogue {
  return memoryStores().catalogue;
}

/** The catalogue, the stock and the recipes over one fresh in-memory database; ids ing-0001..., id-0001..., rec-0001... */
export function memoryStores(now: () => Date = () => NOW): { catalogue: Catalogue; stock: Stock; recipes: Recipes; week: Week; list: ShoppingList } {
  const db = sqliteDb(memoryDb(MIGRATIONS));
  let n = 0;
  let m = 0;
  let k = 0;
  let w = 0;
  const catalogue = new Catalogue(db, { now, newId: () => `ing-${String(++n).padStart(4, "0")}` });
  const stock = new Stock(db, catalogue, { now, newId: () => `id-${String(++m).padStart(4, "0")}` });
  const recipes = new Recipes(db, catalogue, { now, newId: () => `rec-${String(++k).padStart(4, "0")}` });
  const week = new Week(db, recipes, stock, { now, newId: () => `plat-${String(++w).padStart(4, "0")}` });
  let c = 0;
  const list = new ShoppingList(db, catalogue, stock, recipes, week, { now, newId: () => `ligne-${String(++c).padStart(4, "0")}` });
  return { catalogue, stock, recipes, week, list };
}
