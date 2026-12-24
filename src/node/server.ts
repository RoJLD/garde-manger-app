// Garde-manger on this PC: the kit's Node server (@hub/web-kit, ADR-017) on 127.0.0.1, its routes, then web/, the
// devkit, the kit's UI layer under /ui (tokens.css, base.css: ADR-056) and the kit's page modules under /kit (the
// offline outbox, hub-apps ADR-028; the push helper, ADR-038). The hub starts its bundle (`pnpm build` writes
// dist/server.js; `hub.ps1 launch garde-manger`, its manifest's launcher) with --port; `pnpm start` runs these sources alone,
// through tsx.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { apiRunner, createAi, storeCap } from "@hub/web-kit/ai";
import { brainUsageGuard, cliRunner } from "@hub/web-kit/ai/node";
import { fileURLToPath, pathToFileURL } from "node:url";
import { connectStates, storeSource } from "../bus/states.ts";
import { devRoutes } from "@hub/web-kit/dev/node";
import { createPush } from "@hub/web-kit/push";
import { loadPushKeys, nodeSender } from "@hub/web-kit/push/node";
import { buildServer, portFrom, startServer } from "@hub/web-kit/server/node";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { createApp } from "../app.ts";
import { SEED } from "../core/seed.ts";
import { Catalogue } from "../store/catalogue.ts";
import { ShoppingList } from "../store/list.ts";
import { Recipes } from "../store/recipes.ts";
import { Stock } from "../store/stock.ts";
import { Week } from "../store/week.ts";

// The app's folder: the nearest one up with a package.json, from src/node/ (the sources) or dist/ (the bundle).
function appRoot(from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir) return from;
  }
}

const REPO = appRoot(dirname(fileURLToPath(import.meta.url)));
// Not named after the placeholder in braces, which the kit replaces by the app's port, template literals included.
const listen = portFrom(process.argv.slice(2), process.env, { envVar: "GARDE_MANGER_PORT", fallback: 8830, name: "garde-manger" });
// The notifications' title: the app's name, from its web manifest.
function appName(): string {
  try {
    return String(JSON.parse(readFileSync(join(REPO, "web", "manifest.webmanifest"), "utf8")).name || "garde-manger");
  } catch {
    return "garde-manger";
  }
}
// The app's store: SQLite in data/ (out of git), its migrations applied at each start.
mkdirSync(join(REPO, "data"), { recursive: true });
const raw = openSqlite(join(REPO, "data", "app.db"));
migrate(raw, join(REPO, "migrations"));
const db = sqliteDb(raw);
// The ingredient catalogue, seeded once when it is empty (SPEC §3); the household's edits are never overwritten.
const catalogue = new Catalogue(db);
const seeded = await catalogue.seed(SEED);
if (seeded) console.log(`garde-manger: the catalogue seeded with ${seeded} ingredients`);
// The stock, and the household's first places when it has none (Frigo, Congélateur, Placards, Cellier).
const stock = new Stock(db, catalogue);
if (await stock.ensurePlaces()) console.log("garde-manger: the default places written");
// The devkit's Backlog panel (hub-apps ADR-032): GET /api/hub/dev, the brain's reads for this app's project, on
// 127.0.0.1 only, never a write. Its project is the manifest's dev.project.
const recipes = new Recipes(db, catalogue);
const week = new Week(db, recipes, stock);
// A recipe read by Claude (GM-2, kit ADR-027): the Claude API with this host's key when it has one (text and photo;
// ANTHROPIC_API_KEY, a secret its owner adds himself, read here only and never logged), else the Claude CLI on this PC
// (text only, his subscription, under the brain's usage guard). GARDE_MANGER_AI_CAP calls a day (20; 0 turns it off),
// GARDE_MANGER_CLAUDE the CLI's path (~\.local\bin\claude.exe when it is there, else `claude` on the PATH).
const aiCap = Number(process.env.GARDE_MANGER_AI_CAP ?? 20);
if (!Number.isInteger(aiCap) || aiCap < 0 || aiCap > 1000) throw new Error(`garde-manger: GARDE_MANGER_AI_CAP must be 0 to 1000, not ${process.env.GARDE_MANGER_AI_CAP}`);
const aiKey = process.env.ANTHROPIC_API_KEY;
const localCli = join(homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
const cli = process.env.GARDE_MANGER_CLAUDE || (existsSync(localCli) ? localCli : "claude");
const ai =
  aiCap === 0
    ? null
    : createAi({
        runner: aiKey ? apiRunner({ apiKey: aiKey, maxTokens: 4096 }) : cliRunner({ command: cli }),
        cap: storeCap(db, aiCap),
        ...(aiKey ? {} : { guard: brainUsageGuard() }),
        userOf: () => "local",
      });
console.log(`garde-manger: recipe reading ${ai ? (aiKey ? "on (the Claude API: text and photo)" : "on (the Claude CLI: text)") : "off"}`);
const list = new ShoppingList(db, catalogue, stock, recipes, week);
// The hub's bus (SPEC §6): the list and « à consommer d'abord » as retained states; off without HUB_BUS_URL (hub.ps1
// launch sets it and HUB_BUS_PASSWORD_GARDE_MANGER from the brain's vault).
const bus = await connectStates({
  source: storeSource({ list, stock }),
  kitBus: pathToFileURL(join(REPO, "bus", "node.js")).href,
  log: (line) => console.log(line),
});
const routes = createApp({ catalogue, stock, recipes, week, list, ai, bus });
routes.route("/", devRoutes({ project: "garde-manger", root: REPO }));
// Web Push (hub-apps ADR-038): the page subscribes with push.json's public key; the server sends once the private
// key is in the brain's secrets store and push.json names a contact (install.ps1's step push, then its subject).
const keys = loadPushKeys(REPO);
const push = createPush({
  db,
  publicKey: keys.publicKey,
  send: keys.state === "ready" ? nodeSender(keys.vapid) : null,
  ...(keys.state === "ready" ? {} : { offReason: keys.why }),
  testMessage: { title: appName(), body: "Les notifications arrivent sur cet appareil.", url: "/", tag: "push-test" },
});
routes.route("/", push.routes);
const server = buildServer({
  routes,
  port: listen,
  webRoot: join(REPO, "web"),
  mounts: [
    { prefix: "/devkit", dir: join(REPO, "devkit") },
    { prefix: "/ui", dir: join(REPO, "ui") },
    { prefix: "/kit", dir: join(REPO, "vendor", "hub-web-kit", "src", "client") },
  ],
});
startServer({ fetch: server.fetch, port: listen }, () => {
  console.log(`garde-manger: http://127.0.0.1:${listen}/`);
  console.log(`garde-manger: push ${keys.state === "ready" ? "on" : `off (${keys.why})`}`);
  const b = bus.status();
  console.log(`garde-manger: the bus ${b.available ? `on (${process.env.HUB_BUS_URL})` : `off (${b.why})`}`);
});
