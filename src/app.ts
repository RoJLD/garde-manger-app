// Garde-manger's routes, on any host (the Node server here, a Workers entry later): its API under /api/ (SPEC §5). The
// hub's health check reads GET /api/health (the manifest's server.health, hub-apps ADR-022). The server listens on
// 127.0.0.1 only and has one user, the household on this PC (the kit's local mode): no sign-in yet.
import { Hono, type Context } from "hono";
import { InputError, parseNewIngredient } from "./core/catalogue.ts";
import { formatQuantity, toBase, unitById, unitOf, UNITS } from "./core/units.ts";
import { health } from "./health.ts";
import { Conflict, type Catalogue } from "./store/catalogue.ts";
import { UnknownIngredient, type Stock } from "./store/stock.ts";
import { UnknownIngredients, type Recipes } from "./store/recipes.ts";
import { againstStock, rankWithStock } from "./core/recipes.ts";
import { checkWeek, isoWeek, shiftWeek, weekDays } from "./core/week.ts";
import type { Week } from "./store/week.ts";
import type { ShoppingList } from "./store/list.ts";
import { AiError, statusOf, type Ai } from "@hub/web-kit/ai";
import { lineNames, parseReadRequest, READ_SHAPE, readPrompt, toProposal } from "./core/reading.ts";
import type { BusStatus } from "./bus/states.ts";

export interface AppDeps {
  catalogue: Catalogue;
  stock: Stock;
  recipes: Recipes;
  week: Week;
  list: ShoppingList;
  /** The kit's AI entry for reading a recipe (GM-2); none: the feature is off. */
  ai?: Ai | null;
  /** The two retained states on the hub's bus (src/bus/states.ts); none: off. */
  bus?: { status(): BusStatus; changed(): void } | null;
}

/** An AI failure in words, for the page. */
function aiMessage(e: AiError): string {
  switch (e.code) {
    case "rate_limited":
      return e.reason === "daily_cap" ? "Le plafond de lectures du jour est atteint : réessaie demain." : `Pas de lecture pour l'instant : ${e.message}`;
    case "sampling_disabled":
      return `Claude n'est pas joignable sur ce PC : ${e.message}`;
    case "invalid_json":
    case "empty_completion":
      return "La réponse de Claude n'a pas pu être lue : réessaie, ou saisis la recette à la main.";
    case "refused":
      return "Claude n'a pas voulu lire ce contenu.";
    case "images_unavailable":
      return "La lecture d'une photo demande la clé de l'API Claude sur ce PC (ANTHROPIC_API_KEY).";
    case "image_rejected":
      return `La photo est refusée : ${e.message}`;
    default:
      return `Claude n'a pas répondu : ${e.message}`;
  }
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

export function createApp({ catalogue, stock, recipes, week, list, ai = null, bus = null }: AppDeps): Hono {
  const app = new Hono();

  // Every write that succeeds may change the list or « à consommer d'abord »: the bus publishes them again (debounced).
  app.use("/api/*", async (c, next) => {
    await next();
    if (bus && c.req.method !== "GET" && c.res.status < 400 && !c.req.path.startsWith("/api/recettes/lire")) bus.changed();
  });

  app.get("/api/bus", (c) =>
    c.json(bus?.status() ?? { available: false, connected: false, why: "the bus is not wired on this server", publie: { courses: null, a_consommer: null } }),
  );

  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    if (err instanceof Conflict) return c.json({ error: err.message }, 409);
    if (err instanceof UnknownIngredient) return c.json({ error: err.message, inconnu: err.nom }, 404);
    if (err instanceof UnknownIngredients) return c.json({ error: err.message, inconnus: err.noms }, 404);
    if (err instanceof AiError) return c.json({ error: aiMessage(err), code: err.code }, statusOf(err.code) as 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  app.get("/api/health", (c) => c.json(health()));

  // --- the units ---

  app.get("/api/unites", (c) => c.json(UNITS.map(({ id, label, base, factor }) => ({ id, label, base, factor }))));

  /** { quantite, unite (an id or what someone wrote), ingredient (an id or a name) } in the ingredient's base unit. */
  app.post("/api/convertir", async (c) => {
    const b = (await jsonBody(c)) as Record<string, unknown>;
    const quantite = typeof b.quantite === "string" ? Number(b.quantite.replace(",", ".")) : b.quantite;
    if (typeof quantite !== "number" || !Number.isFinite(quantite)) throw new InputError("quantite", "quantite must be a number");
    const unit = typeof b.unite === "string" ? (unitById(b.unite) ?? unitOf(b.unite)) : null;
    if (!unit) throw new InputError("unite", "unite is not a known unit (GET /api/unites)");
    const ref = typeof b.ingredient === "string" ? b.ingredient : "";
    const ing = (await catalogue.get(ref)) ?? (await catalogue.find(ref));
    if (!ing) return c.json({ error: "no such ingredient" }, 404);
    const r = toBase(quantite, unit, ing);
    if (!r.ok) return c.json({ ok: false, a_verifier: true, raison: r.reason, ingredient: ing.id });
    return c.json({ ok: true, valeur: r.value, unite: ing.unite, texte: formatQuantity(r.value, ing.unite), ingredient: ing.id });
  });

  // --- the ingredient catalogue ---

  app.get("/api/ingredients", async (c) => c.json(await catalogue.list(c.req.query("q") ?? undefined)));

  app.get("/api/rayons", async (c) => c.json(await catalogue.rayons()));

  app.get("/api/ingredients/:id", async (c) => {
    const ing = await catalogue.get(c.req.param("id"));
    return ing ? c.json(ing) : c.json({ error: "no such ingredient" }, 404);
  });

  app.post("/api/ingredients", async (c) => c.json(await catalogue.create(parseNewIngredient(await jsonBody(c))), 201));

  app.patch("/api/ingredients/:id", async (c) => {
    const ing = await catalogue.update(c.req.param("id"), await jsonBody(c));
    return ing ? c.json(ing) : c.json({ error: "no such ingredient" }, 404);
  });

  app.delete("/api/ingredients/:id", async (c) =>
    (await catalogue.remove(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such ingredient" }, 404),
  );

  // --- the places ---

  app.get("/api/lieux", async (c) => c.json(await stock.places()));
  app.post("/api/lieux", async (c) => c.json(await stock.addPlace(await jsonBody(c)), 201));
  app.delete("/api/lieux/:id", async (c) =>
    (await stock.removePlace(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such place" }, 404),
  );

  // --- the stock ---

  app.get("/api/stock", async (c) => c.json({ aujourdhui: stock.today(), produits: await stock.list() }));
  app.get("/api/stock/a-consommer", async (c) => c.json(await stock.firstToEat()));

  /** { ingredient (an id or a name), lieu_id?, quantite?, unite?, niveau?, date?, ouvert_le? } */
  app.post("/api/stock", async (c) => {
    const b = (await jsonBody(c)) as Record<string, unknown>;
    if (typeof b.ingredient !== "string" || !b.ingredient.trim()) throw new InputError("ingredient", "ingredient is required");
    const raw = b.quantite;
    const quantity = raw === undefined || raw === null || raw === "" ? null : typeof raw === "string" ? Number(raw.replace(",", ".")) : raw;
    if (quantity !== null && typeof quantity !== "number") throw new InputError("quantite", "quantite must be a number");
    const unit = typeof b.unite === "string" && b.unite ? (unitById(b.unite) ?? unitOf(b.unite)) : null;
    if (typeof b.unite === "string" && b.unite && !unit) throw new InputError("unite", "unite is not a known unit (GET /api/unites)");
    const produit = await stock.add({
      ingredient: b.ingredient,
      lieu_id: typeof b.lieu_id === "string" ? b.lieu_id : null,
      quantity,
      unit,
      niveau: b.niveau,
      date: b.date,
      ouvert_le: b.ouvert_le,
    });
    return c.json(produit, 201);
  });

  /** { texte }: « 2 yaourts frigo », « lait », « 500 g bœuf haché congel ». */
  app.post("/api/stock/saisie", async (c) => {
    const b = (await jsonBody(c)) as Record<string, unknown>;
    return c.json(await stock.quickAdd(b.texte), 201);
  });

  app.get("/api/stock/:id", async (c) => {
    const p = await stock.get(c.req.param("id"));
    return p ? c.json(p) : c.json({ error: "no such product" }, 404);
  });

  app.patch("/api/stock/:id", async (c) => {
    const p = await stock.update(c.req.param("id"), await jsonBody(c));
    return p ? c.json(p) : c.json({ error: "no such product" }, 404);
  });

  app.post("/api/stock/:id/ouvrir", async (c) => {
    const p = await stock.open(c.req.param("id"));
    return p ? c.json(p) : c.json({ error: "no such product" }, 404);
  });

  app.delete("/api/stock/:id", async (c) =>
    (await stock.remove(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such product" }, 404),
  );

  // --- the recipe book ---

  /**
   * The recipes, favourites first; `q` searches the title, the tags and the ingredients; `avec=stock` ranks them
   * « avec ce que j'ai » (the products to finish first, then the share in stock) and adds each one's `stock`.
   */
  app.get("/api/recettes", async (c) => {
    const list = await recipes.list(c.req.query("q") ?? undefined);
    if (c.req.query("avec") !== "stock") return c.json(list);
    const products = await stock.list();
    const held = new Set(products.filter((p) => p.quantite !== 0).map((p) => p.ingredient_id));
    const toFinish = new Set(products.filter((p) => p.statut === "perime" || p.statut === "bientot").map((p) => p.ingredient_id));
    return c.json(rankWithStock(list.map((r) => ({ ...r, stock: againstStock(r, held, toFinish) }))));
  });

  // --- a recipe read by Claude (GM-2): proposed, never saved here ---

  /** Whether reading is on, by which reader, and whether a photo can be read. */
  app.get("/api/recettes/lire", (c) => {
    const limits = ai?.limits() ?? { ok: false, runner: null };
    return c.json({
      ok: limits.ok === true,
      lecteur: limits.runner ?? null,
      photo: limits.ok === true && limits.images !== undefined,
      plafond: limits.cap ?? null,
    });
  });

  /**
   * { texte?, image?: { mediaType, data } }: Claude reads the recipe once, on this gesture; the answer is a proposal
   * for the editor (`proposition`) and the names the catalogue does not know yet (`inconnus`). Nothing is stored.
   */
  app.post("/api/recettes/lire", async (c) => {
    const req = parseReadRequest(await jsonBody(c));
    if (!ai || !ai.limits().ok) throw new AiError("sampling_disabled", "no reader on this server");
    const names = (await catalogue.list()).map((i) => i.nom);
    const value = await ai.json(readPrompt(req, names), { shape: READ_SHAPE, images: req.image ? [req.image] : [], modelTier: "default" }, "local");
    const proposition = toProposal(value);
    const inconnus: string[] = [];
    for (const n of lineNames(proposition)) if (!(await catalogue.find(n))) inconnus.push(n);
    return c.json({ proposition, inconnus, lecteur: ai.limits().runner });
  });

  /** A recipe; `portions` scales its lines. */
  app.get("/api/recettes/:id", async (c) => {
    const raw = c.req.query("portions");
    const portions = raw === undefined ? undefined : Number(raw);
    if (portions !== undefined && (!Number.isInteger(portions) || portions <= 0 || portions > 1000)) {
      throw new InputError("portions", "portions must be a whole number above 0");
    }
    const r = await recipes.get(c.req.param("id"), portions);
    return r ? c.json(r) : c.json({ error: "no such recipe" }, 404);
  });

  app.post("/api/recettes", async (c) => c.json(await recipes.create(await jsonBody(c)), 201));

  app.patch("/api/recettes/:id", async (c) => {
    const r = await recipes.update(c.req.param("id"), await jsonBody(c));
    return r ? c.json(r) : c.json({ error: "no such recipe" }, 404);
  });

  app.delete("/api/recettes/:id", async (c) =>
    (await recipes.remove(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such recipe" }, 404),
  );

  // --- the week ---

  /** A week's dishes (`semaine`: YYYY-Www, this week by default), its days, the weeks before and after. */
  app.get("/api/semaine", async (c) => {
    const asked = c.req.query("semaine");
    const semaine = asked ? checkWeek(asked) : isoWeek(stock.today());
    return c.json({
      semaine,
      aujourdhui: stock.today(),
      jours: weekDays(semaine),
      precedente: shiftWeek(semaine, -1),
      suivante: shiftWeek(semaine, 1),
      plats: await week.list(semaine),
    });
  });

  /** { recette, portions?, jour?, semaine? } */
  app.post("/api/semaine", async (c) => c.json(await week.add(await jsonBody(c)), 201));

  app.patch("/api/semaine/:id", async (c) => {
    const d = await week.update(c.req.param("id"), await jsonBody(c));
    return d ? c.json(d) : c.json({ error: "no such dish" }, 404);
  });

  app.delete("/api/semaine/:id", async (c) =>
    (await week.remove(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such dish" }, 404),
  );

  // --- the shopping list ---

  /** The week's list (`semaine`, this week by default), by aisle: to buy, checked, by hand. */
  app.get("/api/courses", async (c) => c.json(await list.view(list.weekOf(c.req.query("semaine")))));

  /** { ingredient, semaine? }: checks a computed line; what it buys enters the stock. */
  app.post("/api/courses/coches", async (c) => {
    const b = (await jsonBody(c)) as Record<string, unknown>;
    if (typeof b.ingredient !== "string" || !b.ingredient) throw new InputError("ingredient", "ingredient is required (an ingredient's id)");
    const v = await list.check(list.weekOf(typeof b.semaine === "string" ? b.semaine : undefined), b.ingredient);
    return v ? c.json(v) : c.json({ error: "no such line on this week's list" }, 404);
  });

  app.delete("/api/courses/coches/:id", async (c) =>
    (await list.uncheck(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such checked line" }, 404),
  );

  /** « Vider les cochés »: { semaine? } */
  app.post("/api/courses/vider", async (c) => {
    const b = (await jsonBody(c).catch(() => ({}))) as Record<string, unknown>;
    return c.json({ retires: await list.clear(list.weekOf(typeof b.semaine === "string" ? b.semaine : undefined)) });
  });

  /** { texte, rayon? }: a line by hand. */
  app.post("/api/courses/main", async (c) => c.json(await list.addHand(await jsonBody(c)), 201));

  app.patch("/api/courses/main/:id", async (c) => {
    const b = (await jsonBody(c)) as Record<string, unknown>;
    return (await list.setHand(c.req.param("id"), b.coche)) ? c.body(null, 204) : c.json({ error: "no such line" }, 404);
  });

  app.delete("/api/courses/main/:id", async (c) =>
    (await list.removeHand(c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such line" }, 404),
  );

  /** Cooks a dish: its ingredients come out of the stock; the answer says what was taken and what was lacking. */
  app.post("/api/semaine/:id/cuisine", async (c) => {
    const r = await week.cook(c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "no such dish" }, 404);
  });

  return app;
}
