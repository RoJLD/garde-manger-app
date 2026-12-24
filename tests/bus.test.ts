// Garde-manger's two retained states on the hub's bus (SPEC §6) through the kit's client (bus/node.js) over a fake
// mqtt: hub/garde-manger/etat/courses and hub/garde-manger/etat/a_consommer, version 1, at start, after a write
// (debounced) and on the hour.
import { describe, expect, it } from "vitest";
import { connectStates, storeSource } from "../src/bus/states.ts";
import { createApp } from "../src/app.ts";
import { coursesData, firstData, MAX_LINES } from "../src/core/bus.ts";
import { SEED } from "../src/core/seed.ts";
import { FakeBroker } from "./fake-mqtt.ts";
import { memoryStores, NOW } from "./helpers.ts";

const COURSES = "hub/garde-manger/etat/courses";
const FIRST = "hub/garde-manger/etat/a_consommer";
// an invented value for the fake broker, no secret
const FAKE_PASS = ["fake", "broker", "value"].join("-");
const ENV = { HUB_BUS_URL: "mqtt://127.0.0.1:1883", HUB_BUS_PASSWORD_GARDE_MANGER: FAKE_PASS };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function kitchen() {
  const s = memoryStores();
  await s.catalogue.seed(SEED);
  await s.stock.ensurePlaces();
  for (const staple of (await s.catalogue.list()).filter((i) => i.base)) await s.stock.add({ ingredient: staple.id, quantity: (staple.seuil ?? 0) * 10, unit: null });
  const r = await s.recipes.create({ titre: "Gratin", portions: 4, ingredients_texte: "1 kg pommes de terre\n40 cl crème liquide" });
  await s.week.add({ recette: r.id });
  await s.stock.add({ ingredient: "lait", quantity: null, unit: null, date: "2026-12-10" });
  return s;
}

async function setup(env: Record<string, string> = ENV) {
  const s = await kitchen();
  const broker = new FakeBroker();
  const lines: string[] = [];
  const link = await connectStates({ env, mqtt: broker.mqtt, source: storeSource(s), log: (l) => lines.push(l), now: () => NOW, debounceMs: 5, everyMs: 20 });
  await tick(20);
  return { ...s, broker, link, lines };
}

describe("the states' data", () => {
  it("carries the lines still to buy, and the products to finish, small", async () => {
    const s = await kitchen();
    const courses = coursesData(await s.list.view("2026-W50"), NOW);
    expect(courses).toEqual({
      semaine: "2026-W50",
      plats: 1,
      total: 2,
      lignes: [
        { nom: "crème liquide", texte: "2 × brique de 20 cl", rayon: "Crèmerie", pour: ["Gratin"] },
        { nom: "pomme de terre", texte: "1 × filet de 2,5 kg", rayon: "Fruits et légumes", pour: ["Gratin"] },
      ],
      updatedAt: NOW.toISOString(),
    });
    const first = firstData(await s.stock.firstToEat(), s.stock.today(), NOW);
    expect(first).toEqual({
      aujourdhui: "2026-12-09",
      total: 1,
      produits: [{ nom: "lait", texte: "1 l", lieu: "Placards", statut: "bientot", limite: "2026-12-10", estimee: false }],
      updatedAt: NOW.toISOString(),
    });
  });

  it("keeps at most MAX_LINES, and skips the checked lines", () => {
    const many = Array.from({ length: MAX_LINES + 5 }, (_, i) => ({ type: "main" as const, id: `m${i}`, rayon: "Divers", coche: i === 0, texte: `chose ${i}` }));
    const d = coursesData({ semaine: "2026-W50", plats: 0, a_acheter: 0, rayons: [{ rayon: "Divers", lignes: many }] }, NOW);
    expect(d.total).toBe(MAX_LINES + 4);
    expect(d.lignes).toHaveLength(MAX_LINES);
    expect(d.lignes[0]).toEqual({ nom: "chose 1", texte: "", rayon: "Divers", pour: [] });
  });
});

describe("the states on the bus", () => {
  it("connects as garde-manger with its own password and publishes both states, retained, at start", async () => {
    const { broker, link } = await setup();
    expect([...broker.clients][0]?.options).toMatchObject({ url: ENV.HUB_BUS_URL, username: "garde-manger", password: FAKE_PASS });
    // Contract 2's envelope: an event id, the data's schema version, the ledger bucket.
    expect(broker.state(COURSES)).toMatchObject({ type: "etat/courses", source: "garde-manger", schema_version: "1.0.0", ledger_bucket: "perso", data: { semaine: "2026-W50", total: 2 } });
    expect(broker.state(FIRST)).toMatchObject({ type: "etat/a_consommer", source: "garde-manger", schema_version: "1.0.0", data: { total: 1 } });
    expect(broker.state(COURSES)).toHaveProperty("event_id");
    expect(broker.log.every((m) => m.retain)).toBe(true);
    expect(link.status()).toMatchObject({ available: true, connected: true, publie: { courses: NOW.toISOString(), a_consommer: NOW.toISOString() } });
    await link.close();
  });

  it("publishes again after a change, once for a burst, and on the hour", async () => {
    const { broker, link, stock } = await setup();
    const before = broker.log.length;
    await stock.quickAdd("400 g crème liquide");
    link.changed();
    link.changed();
    await tick(8);
    expect(broker.log.length).toBeGreaterThanOrEqual(before + 2);
    expect((broker.state(COURSES)?.data as { lignes: { nom: string }[] }).lignes.map((l) => l.nom)).toEqual(["pomme de terre"]);
    await link.close();
    const closed = broker.log.length;
    link.changed();
    await tick(30);
    expect(broker.log.length).toBe(closed);
  });

  it("is off without HUB_BUS_URL and says why; changing then does nothing", async () => {
    const s = await kitchen();
    const link = await connectStates({ env: {}, source: storeSource(s) });
    expect(link.status()).toEqual({ available: false, connected: false, why: "HUB_BUS_URL is not set", publie: { courses: null, a_consommer: null } });
    link.changed();
    expect(await link.publish()).toBe(false);
    await link.close();
  });

  it("logs a state that could not be computed, and keeps the other", async () => {
    const broker = new FakeBroker();
    const lines: string[] = [];
    const link = await connectStates({
      env: { HUB_BUS_URL: "mqtt://x", HUB_BUS_PASSWORD: FAKE_PASS },
      mqtt: broker.mqtt,
      log: (l) => lines.push(l),
      source: {
        courses: async () => {
          throw new Error("no store");
        },
        aConsommer: async () => ({ aujourdhui: "2026-12-09", total: 0, produits: [], updatedAt: NOW.toISOString() }),
      },
    });
    expect(await link.publish()).toBe(false);
    expect(lines.some((l) => l.includes("courses not published: no store"))).toBe(true);
    expect(broker.state(FIRST)).toMatchObject({ data: { total: 0 } });
    expect([...broker.clients][0]?.options).toMatchObject({ password: FAKE_PASS });
    await link.close();
  });
});

describe("the API and the bus", () => {
  it("tells the bus after a successful write, not after a read, a refusal or a reading", async () => {
    const s = await kitchen();
    let changes = 0;
    const status = { available: true, connected: true, why: "", publie: { courses: null, a_consommer: null } };
    const a = createApp({ ...s, bus: { status: () => status, changed: () => void changes++ } });
    const call = (method: string, path: string, body?: unknown) =>
      a.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    await call("GET", "/api/stock");
    expect(changes).toBe(0);
    await call("POST", "/api/stock/saisie", { texte: "2 oignons" });
    expect(changes).toBe(1);
    await call("POST", "/api/stock/saisie", { texte: "3 kumquats" });
    expect(changes).toBe(1);
    await call("POST", "/api/recettes/lire", { texte: "x" });
    expect(changes).toBe(1);
    expect(await (await call("GET", "/api/bus")).json()).toEqual(status);
    const off = createApp(s);
    expect(await (await off.request("/api/bus")).json()).toMatchObject({ available: false, why: "the bus is not wired on this server" });
  });
});
