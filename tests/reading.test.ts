import { describe, expect, it } from "vitest";
import { createAi, memoryCap, type AiRunner, type RunnerRequest } from "@hub/web-kit/ai";
import { createApp } from "../src/app.ts";
import { InputError } from "../src/core/catalogue.ts";
import { lineNames, parseReadRequest, readPrompt, toProposal } from "../src/core/reading.ts";
import { SEED } from "../src/core/seed.ts";
import { memoryStores } from "./helpers.ts";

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

const ANSWER = {
  titre: "Gratin dauphinois",
  portions: 6,
  temps: 90,
  tags: ["Four", "hiver"],
  ingredients: ["1,5 kg de pommes de terre", "50 cl de crème liquide", "2 gousses d'ail", "une pincée de muscade", "30 g de topinambours"],
  etapes: "Éplucher.\nCuire 1 h 30.",
};

/** A runner that answers what it is given and keeps the requests it saw; images or not. */
function fakeRunner(reply: string | ((r: RunnerRequest) => string), images = false): AiRunner & { seen: RunnerRequest[] } {
  const seen: RunnerRequest[] = [];
  return {
    name: images ? "api" : "claude-cli",
    seen,
    ...(images ? { images: { maxCount: 4, maxInputBytes: 5 * 1024 * 1024, mediaTypes: ["image/jpeg", "image/png", "image/webp"] } } : {}),
    async run(r) {
      seen.push(r);
      return { text: typeof reply === "string" ? reply : reply(r), truncated: false, modelTierApplied: r.modelTier };
    },
  };
}

describe("the reading's request and answer", () => {
  it("takes a text, a photo, or both; never neither", () => {
    expect(parseReadRequest({ texte: "  Crêpes : farine, lait  " })).toEqual({ texte: "Crêpes : farine, lait", image: null });
    expect(parseReadRequest({ image: { mediaType: "image/jpeg", data: "AAAA" } })).toEqual({ texte: null, image: { mediaType: "image/jpeg", data: "AAAA" } });
    refused(() => parseReadRequest({}), "texte");
    refused(() => parseReadRequest(null), "body");
    refused(() => parseReadRequest({ texte: 3 }), "texte");
    refused(() => parseReadRequest({ texte: "x".repeat(20001) }), "texte");
    refused(() => parseReadRequest({ image: { mediaType: "image/gif", data: "AAAA" } }), "image");
    refused(() => parseReadRequest({ image: { mediaType: "image/jpeg" } }), "image");
    refused(() => parseReadRequest({ image: { mediaType: "image/png", data: "A".repeat(7_000_001) } }), "image");
  });

  it("asks for the editor's line format and gives the catalogue's names", () => {
    const p = readPrompt({ texte: "Crêpes", image: null }, ["farine", "lait"]);
    expect(p).toContain("« 500 g de bœuf haché »");
    expect(p).toContain("Ingredient names of the household's catalogue: farine, lait.");
    expect(p.endsWith("The recipe:\nCrêpes")).toBe(true);
    expect(readPrompt({ texte: null, image: { mediaType: "image/jpeg", data: "A" } }, [])).toMatch(/^The photo shows a recipe/);
  });

  it("tidies the answer into the editor's fields", () => {
    const p = toProposal({ ...ANSWER, portions: 0, temps: -5, tags: [" Four ", "", "x".repeat(31)], ingredients: ["  1 oignon ", "", "sel"], notes: undefined });
    expect(p).toEqual({ titre: "Gratin dauphinois", portions: 4, temps: null, tags: ["four"], ingredients_texte: "1 oignon\nsel", etapes: "Éplucher.\nCuire 1 h 30.", notes: "" });
    expect(toProposal({ titre: "  ", ingredients: [], etapes: "" }).titre).toBe("Recette lue");
    expect(lineNames({ ingredients_texte: "2 gousses d'ail\n1 gousse d'ail\nune pincée de sel" })).toEqual(["gousses d'ail", "gousse d'ail", "sel"]);
  });
});

async function withReader(runner: AiRunner | null, cap = 20) {
  const s = memoryStores();
  await s.catalogue.seed(SEED);
  const ai = runner ? createAi({ runner, cap: memoryCap(cap) }) : null;
  const a = createApp({ ...s, ai });
  const call = (method: string, path: string, body?: unknown) =>
    a.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
  return { ...s, call };
}

describe("the reading's API", () => {
  it("says it is off without a reader", async () => {
    const { call } = await withReader(null);
    expect(await (await call("GET", "/api/recettes/lire")).json()).toEqual({ ok: false, lecteur: null, photo: false, plafond: null });
    const off = await call("POST", "/api/recettes/lire", { texte: "Crêpes" });
    expect(off.status).toBe(503);
    expect(await off.json()).toMatchObject({ code: "sampling_disabled" });
  });

  it("reads a pasted text into a proposal, names the unknown ingredients, saves nothing", async () => {
    const runner = fakeRunner(JSON.stringify(ANSWER));
    const { call, recipes } = await withReader(runner);
    expect(await (await call("GET", "/api/recettes/lire")).json()).toEqual({ ok: true, lecteur: "claude-cli", photo: false, plafond: 20 });
    const res = await call("POST", "/api/recettes/lire", { texte: "Gratin : pommes de terre, crème, ail, muscade" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { proposition: Record<string, unknown>; inconnus: string[]; lecteur: string };
    expect(body.proposition).toMatchObject({ titre: "Gratin dauphinois", portions: 6, temps: 90, tags: ["four", "hiver"] });
    expect(body.proposition.ingredients_texte).toBe(ANSWER.ingredients.join("\n"));
    expect(body.inconnus).toEqual(["topinambours"]);
    expect(body.lecteur).toBe("claude-cli");
    expect(runner.seen[0]?.messages[0]?.content).toContain("Gratin : pommes de terre");
    expect(runner.seen[0]?.images).toEqual([]);
    expect(await recipes.list()).toEqual([]);
  });

  it("sends a photo to a reader that takes images, refuses it to one that does not", async () => {
    const photo = { mediaType: "image/jpeg", data: "AAAA" };
    const api = fakeRunner(JSON.stringify(ANSWER), true);
    const withApi = await withReader(api);
    expect(((await (await withApi.call("GET", "/api/recettes/lire")).json()) as { photo: boolean }).photo).toBe(true);
    expect((await withApi.call("POST", "/api/recettes/lire", { image: photo })).status).toBe(200);
    expect(api.seen[0]?.images).toEqual([photo]);
    const cli = await withReader(fakeRunner(JSON.stringify(ANSWER)));
    const refusedPhoto = await cli.call("POST", "/api/recettes/lire", { image: photo });
    expect(refusedPhoto.status).toBe(400);
    expect(await refusedPhoto.json()).toMatchObject({ code: "images_unavailable", error: expect.stringContaining("ANTHROPIC_API_KEY") });
  });

  it("answers in French when the reply cannot be read, and when the day's cap is reached", async () => {
    const garbled = await withReader(fakeRunner("Je ne sais pas."));
    const bad = await garbled.call("POST", "/api/recettes/lire", { texte: "x" });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ code: "invalid_json", error: expect.stringContaining("n'a pas pu être lue") });
    const capped = await withReader(fakeRunner(JSON.stringify(ANSWER)), 1);
    expect((await capped.call("POST", "/api/recettes/lire", { texte: "x" })).status).toBe(200);
    const second = await capped.call("POST", "/api/recettes/lire", { texte: "x" });
    expect(second.status).toBe(429);
    expect(await second.json()).toMatchObject({ code: "rate_limited", error: "Le plafond de lectures du jour est atteint : réessaie demain." });
    expect((await capped.call("POST", "/api/recettes/lire", {})).status).toBe(400);
  });

  it("says why for the other failures", async () => {
    const refusing = await withReader({ name: "api", async run() { const { AiError } = await import("@hub/web-kit/ai"); throw new AiError("refused", "no"); } });
    expect(await (await refusing.call("POST", "/api/recettes/lire", { texte: "x" })).json()).toMatchObject({ code: "refused", error: "Claude n'a pas voulu lire ce contenu." });
    const down = await withReader({ name: "api", async run() { const { AiError } = await import("@hub/web-kit/ai"); throw new AiError("upstream_error", "timeout"); } });
    expect(await (await down.call("POST", "/api/recettes/lire", { texte: "x" })).json()).toMatchObject({ code: "upstream_error", error: "Claude n'a pas répondu : timeout" });
  });
});
