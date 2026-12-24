// The page's logic without the DOM, tested by tests/web.test.ts: the catalogue grouped by aisle, an ingredient's line
// of summary, and the editor's form turned into the API's body and back.

/** @typedef {{ id: string, nom: string, alias: string[], rayon: string, unite: "g" | "ml" | "piece", poids_piece: number | null, densite: number | null, paquet: { quantite: number, libelle: string | null } | null, lieu_defaut: string | null, base: boolean, seuil: number | null, duree_conseillee: number | null, origine: string }} Ingredient */

export const UNIT_LABEL = { g: "grammes", ml: "millilitres", piece: "pièces" };
export const PLACE_LABEL = { frigo: "Frigo", congelateur: "Congélateur", placard: "Placard", cellier: "Cellier", autre: "Ailleurs" };

/**
 * The ingredients by aisle, the aisles and their ingredients in the order given (the API's: aisle, then name).
 * @param {Ingredient[]} list
 * @returns {{ rayon: string, items: Ingredient[] }[]}
 */
export function byAisle(list) {
  /** @type {{ rayon: string, items: Ingredient[] }[]} */
  const groups = [];
  for (const ing of list) {
    const last = groups[groups.length - 1];
    if (last && last.rayon === ing.rayon) last.items.push(ing);
    else groups.push({ rayon: ing.rayon, items: [ing] });
  }
  return groups;
}

/** @param {number} n */
function fr(n) {
  return n.toLocaleString("fr-FR", { maximumFractionDigits: 2, useGrouping: false });
}

/** @param {number} value @param {"g" | "ml" | "piece"} unite */
function amount(value, unite) {
  return unite === "piece" ? fr(value) : `${fr(value)} ${unite}`;
}

/**
 * One line under an ingredient's name: its unit, what a piece weighs, its pack, its place, staple or not.
 * @param {Ingredient} ing
 */
export function summary(ing) {
  const parts = [UNIT_LABEL[ing.unite]];
  if (ing.poids_piece) parts.push(`${fr(ing.poids_piece)} g la pièce`);
  if (ing.densite && ing.unite !== "g") parts.push(`${fr(ing.densite)} g/ml`);
  if (ing.paquet) parts.push(ing.paquet.libelle || `paquet de ${amount(ing.paquet.quantite, ing.unite)}`);
  if (ing.lieu_defaut) parts.push(/** @type {Record<string, string>} */ (PLACE_LABEL)[ing.lieu_defaut] ?? ing.lieu_defaut);
  if (ing.base) parts.push(`de base, seuil ${amount(ing.seuil ?? 0, ing.unite)}`);
  return parts.join(" · ");
}

// --- the stock ---

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** A day (YYYY-MM-DD) as « 7 déc. ». @param {string} day */
export function dayFr(day) {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]}`;
}

/**
 * What a product's state says, in words: « périmé depuis le 7 déc. », « à finir avant le 11 déc. (estimé) », « ouvert
 * le 8 déc. », or its date, or nothing.
 * @param {{ statut: string | null, limite: string | null, limite_estimee: boolean, ouvert_le: string | null, date: string | null }} p
 */
export function stateText(p) {
  const est = p.limite_estimee ? " (estimé)" : "";
  if (p.statut === "perime" && p.limite) return `périmé depuis le ${dayFr(p.limite)}${est}`;
  if (p.statut === "bientot" && p.limite) return `à finir avant le ${dayFr(p.limite)}${est}`;
  if (p.ouvert_le) return `ouvert le ${dayFr(p.ouvert_le)}`;
  if (p.date) return `jusqu'au ${dayFr(p.date)}`;
  return "";
}

/**
 * « À consommer d'abord » from the stock's list: past their limit first, then by limit, then open with no limit.
 * @template {{ statut: string | null, limite: string | null }} P
 * @param {P[]} products
 * @returns {P[]}
 */
export function firstToEat(products) {
  /** @type {Record<string, number>} */
  const rank = { perime: 0, bientot: 1, ouvert: 2 };
  return products
    .filter((p) => p.statut)
    .sort((a, b) => (rank[a.statut ?? ""] ?? 3) - (rank[b.statut ?? ""] ?? 3) || (a.limite ?? "9").localeCompare(b.limite ?? "9"));
}

/**
 * The products by place, every place shown (an empty one too), in the places' order.
 * @template {{ lieu_id: string }} P
 * @param {P[]} products
 * @param {{ id: string, nom: string }[]} places
 * @returns {{ lieu: { id: string, nom: string }, items: P[] }[]}
 */
export function byPlace(products, places) {
  return places.map((lieu) => ({ lieu, items: products.filter((p) => p.lieu_id === lieu.id) }));
}

/**
 * The product editor's body: a quantity (with its unit) replaces a level, a level replaces a quantity; empty dates are
 * null. The server checks it again.
 * @param {{ quantite: string, unite: string, niveau: string, lieu_id: string, date: string, ouvert_le: string }} f
 */
export function productPatch(f) {
  const q = f.quantite.trim();
  /** @type {Record<string, unknown>} */
  const body = { lieu_id: f.lieu_id, date: f.date || null, ouvert_le: f.ouvert_le || null };
  if (q) {
    body.quantite = Number(q.replace(",", "."));
    body.unite = f.unite;
  } else if (f.niveau) body.niveau = f.niveau;
  return body;
}

/** What the Stock screen's field says when « Ajouter » is clicked with nothing typed. */
export const QUICK_EMPTY = "Tapez d'abord ce qui entre au stock : « 2 yaourts frigo », « lait », « 500 g bœuf haché congel ».";

/**
 * The Stock screen's typed line, before it is sent: the trimmed text, or, when nothing is typed, the message that says
 * what to type (« Ajouter » never does nothing in silence).
 * @param {string} value
 * @returns {{ texte: string } | { message: string }}
 */
export function quickEntry(value) {
  const texte = value.trim();
  return texte ? { texte } : { message: QUICK_EMPTY };
}

// --- the week ---

const WEEKDAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

/** A day as « lun. 7 déc. ». @param {string} day */
export function dayLabel(day) {
  return `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${dayFr(day)}`;
}

/**
 * A week's title from its days: « du 7 au 13 déc. », « du 28 déc. au 3 janv. ».
 * @param {string[]} days
 */
export function weekTitle(days) {
  const first = days[0] ?? "";
  const last = days[days.length - 1] ?? "";
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  return `du ${sameMonth ? Number(first.slice(8)) : dayFr(first)} au ${dayFr(last)}`;
}

/**
 * What cooking a dish did, in words.
 * @param {{ plat: { recette: { titre: string } }, pris: { nom: string, texte: string }[], manquants: { nom: string, texte: string }[], niveaux: string[], a_verifier: string[] }} r
 */
export function cookText(r) {
  const list = (/** @type {{ nom: string, texte: string }[]} */ xs) => xs.map((x) => `${x.nom} ${x.texte}`).join(", ");
  const parts = [`${r.plat.recette.titre} cuisiné.`];
  parts.push(r.pris.length ? `Retiré du stock : ${list(r.pris)}.` : "Rien retiré du stock.");
  if (r.manquants.length) parts.push(`Il manquait : ${list(r.manquants)}.`);
  if (r.niveaux.length) parts.push(`Au niveau, à corriger à la main : ${r.niveaux.join(", ")}.`);
  if (r.a_verifier.length) parts.push(`À vérifier : ${r.a_verifier.join(", ")}.`);
  return parts.join(" ");
}

// --- the shopping list ---

/**
 * A list line in words: its title (what to buy) and its line below (for which dishes, need and stock).
 * @param {{ type: string, texte: string, ingredient?: { nom: string }, pour?: string[], detail?: string, origine?: string }} l
 */
export function listLineText(l) {
  if (l.type === "main") return { titre: l.texte, sous: "à la main" };
  const nom = l.ingredient?.nom ?? "";
  if (l.type === "coche") return { titre: `${nom} · ${l.texte}`, sous: l.detail ?? "" };
  const pour = l.pour?.length ? `pour ${l.pour.join(", ")}` : "";
  return { titre: `${nom} · ${l.texte}`, sous: [pour, l.detail].filter(Boolean).join(" · ") };
}

/**
 * The list's count in words: « 3 à acheter · 2 plats comptés ».
 * @param {{ a_acheter: number, plats: number }} v
 */
export function listSummary(v) {
  const buy = v.a_acheter ? `${v.a_acheter} à acheter` : "rien à acheter";
  const dishes = `${v.plats} plat${v.plats > 1 ? "s" : ""} compté${v.plats > 1 ? "s" : ""}`;
  return `${buy} · ${dishes}`;
}

// --- the recipes ---

/** How a line's unit is written back in the editor (the same words the server reads). */
const UNIT_WRITTEN = { cas: "c. à s.", cac: "c. à c.", piece: "" };

/** @param {number} n */
function frNum(n) {
  return n.toLocaleString("fr-FR", { maximumFractionDigits: 2, useGrouping: false });
}

/**
 * A stored line written back as the editor's text: « 500 g bœuf haché », « 2 oignon », « une pincée de sel », « sel »,
 * « (facultatif) » after. The server reads it again the same way.
 * @param {{ quantite: number | null, unite: string | null, libelle: string | null, optionnel: boolean, ingredient: { nom: string } }} l
 */
export function lineToText(l) {
  let t = l.ingredient.nom;
  if (l.quantite !== null) {
    const u = l.unite === null ? "" : (/** @type {Record<string, string>} */ (UNIT_WRITTEN)[l.unite] ?? l.unite);
    t = `${frNum(l.quantite)}${u ? ` ${u}` : ""} ${l.ingredient.nom}`;
  } else if (l.libelle) {
    t = `${l.libelle} ${/^[aeiouyhéèêâîôû]/i.test(l.ingredient.nom) ? "d'" : "de "}${l.ingredient.nom}`;
  }
  return l.optionnel ? `${t} (facultatif)` : t;
}

/**
 * The recipe editor's fields (empty for a new one).
 * @param {any} r
 */
export function recipeToForm(r) {
  return {
    titre: r?.titre ?? "",
    portions: String(r?.portions ?? 4),
    temps: r?.temps ? String(r.temps) : "",
    tags: r?.tags?.join(", ") ?? "",
    favori: r?.favori ?? false,
    ingredients_texte: (r?.ingredients ?? []).map(lineToText).join("\n"),
    etapes: r?.etapes ?? "",
    notes: r?.notes ?? "",
    variantes: r?.variantes ?? "",
    source: r?.source ?? "",
  };
}

/**
 * The API's body from the recipe editor: numbers read, empty ones null, the lines as one text. The server checks it.
 * @param {Record<string, string | boolean>} f
 */
export function recipeFromForm(f) {
  const t = (/** @type {string} */ k) => String(f[k] ?? "").trim();
  return {
    titre: t("titre"),
    portions: t("portions") === "" ? null : Number(t("portions")),
    temps: t("temps") === "" ? null : Number(t("temps")),
    tags: t("tags"),
    favori: f.favori === true,
    ingredients_texte: String(f.ingredients_texte ?? ""),
    etapes: t("etapes"),
    notes: t("notes"),
    variantes: t("variantes"),
    source: t("source") || null,
  };
}

/**
 * A recipe's line under its title: portions, time, tags.
 * @param {{ portions: number, temps: number | null, tags: string[] }} r
 */
export function recipeSummary(r) {
  const parts = [`${r.portions} portion${r.portions > 1 ? "s" : ""}`];
  if (r.temps) parts.push(r.temps >= 60 ? `${Math.floor(r.temps / 60)} h${r.temps % 60 ? ` ${r.temps % 60}` : ""}` : `${r.temps} min`);
  if (r.tags.length) parts.push(r.tags.join(", "));
  return parts.join(" · ");
}

/**
 * How a recipe stands against the stock, in words.
 * @param {{ en_stock: number, total: number, manquants: string[], a_finir: string[] }} s
 */
export function stockSummary(s) {
  const parts = [`${s.en_stock}/${s.total} en stock`];
  if (s.a_finir.length) parts.push(`finit : ${s.a_finir.join(", ")}`);
  if (s.manquants.length) parts.push(`il manque : ${s.manquants.join(", ")}`);
  return parts.join(" · ");
}

/**
 * The editor's fields for an ingredient (empty for a new one).
 * @param {Ingredient | null} ing
 * @returns {Record<string, string | boolean>}
 */
export function toForm(ing) {
  const s = (/** @type {number | null | undefined} */ v) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
  return {
    nom: ing?.nom ?? "",
    alias: ing?.alias.join(", ") ?? "",
    rayon: ing?.rayon ?? "",
    unite: ing?.unite ?? "g",
    poids_piece: s(ing?.poids_piece),
    densite: s(ing?.densite),
    paquet_quantite: s(ing?.paquet?.quantite),
    paquet_libelle: ing?.paquet?.libelle ?? "",
    lieu_defaut: ing?.lieu_defaut ?? "",
    base: ing?.base ?? false,
    seuil: s(ing?.seuil),
    duree_conseillee: s(ing?.duree_conseillee),
  };
}

/**
 * The API's body from the editor's fields: empty fields are null, numbers read with a comma or a dot, the aliases
 * split on commas. The server checks it again.
 * @param {Record<string, string | boolean>} f
 */
export function fromForm(f) {
  const t = (/** @type {string} */ k) => String(f[k] ?? "").trim();
  const num = (/** @type {string} */ k) => (t(k) === "" ? null : Number(t(k).replace(",", ".")));
  const pack = num("paquet_quantite");
  return {
    nom: t("nom"),
    alias: t("alias").split(",").map((a) => a.trim()).filter(Boolean),
    rayon: t("rayon"),
    unite: t("unite"),
    poids_piece: num("poids_piece"),
    densite: num("densite"),
    paquet: pack === null ? null : { quantite: pack, libelle: t("paquet_libelle") || null },
    lieu_defaut: t("lieu_defaut") || null,
    base: f.base === true,
    seuil: num("seuil"),
    duree_conseillee: num("duree_conseillee"),
  };
}
