// Garde-manger's page: the Stock screen (the products by place, a typed line to add one, « à consommer d'abord »,
// SPEC §2), the Ingrédients screen (the catalogue: search, read, add, edit, remove, SPEC §3), its server's health, its
// service worker (/sw.js, the kit's PWA piece) and the app's notifications (the kit's push helper, /kit/push.js,
// hub-apps ADR-038). The logic without the DOM is in logic.js, tested.
import {
  byAisle,
  byPlace,
  cookText,
  dayFr,
  dayLabel,
  firstToEat,
  fromForm,
  listLineText,
  listSummary,
  productPatch,
  quickEntry,
  recipeFromForm,
  recipeSummary,
  recipeToForm,
  stateText,
  stockSummary,
  summary,
  toForm,
  weekTitle,
} from "./logic.js";

const $ = (id) => document.getElementById(id);

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `erreur ${res.status}`), { field: data.field, inconnu: data.inconnu, inconnus: data.inconnus });
  return data;
}

// --- the catalogue ---

let current = null; // the ingredient in the editor, null for a new one
let afterSave = null; // what to do once a new ingredient is saved (the Stock screen's retry)
let searchTimer;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  // aria-* and data-* are attributes, not properties: assigned, they would do nothing.
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("aria-") || k.startsWith("data-")) node.setAttribute(k, String(v));
    else node[k] = v;
  }
  for (const c of children) node.append(c);
  return node;
}

async function load() {
  const q = $("search").value.trim();
  const list = await api("GET", `/api/ingredients${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  $("count").textContent = q ? `${list.length} ingrédient(s) pour « ${q} »` : `${list.length} ingrédients`;
  const box = $("list");
  box.replaceChildren();
  for (const group of byAisle(list)) {
    box.append(el("h2", { className: "aisle", textContent: group.rayon }));
    const ul = el("ul", { className: "items" });
    for (const ing of group.items) {
      const names = ing.alias.length ? ` (${ing.alias.join(", ")})` : "";
      const btn = el("button", { type: "button" }, el("strong", { textContent: ing.nom + names }), el("span", { className: "sub", textContent: summary(ing) }));
      btn.addEventListener("click", () => open(ing));
      ul.append(el("li", {}, btn));
    }
    box.append(ul);
  }
}

async function loadAisles() {
  const aisles = await api("GET", "/api/rayons");
  $("rayons").replaceChildren(...aisles.map((r) => el("option", { value: r })));
}

function open(ing, prefill = {}) {
  current = ing;
  if (ing) afterSave = null;
  const form = $("form");
  const values = { ...toForm(ing), ...prefill };
  for (const [name, value] of Object.entries(values)) {
    const input = form.elements.namedItem(name);
    if (!input) continue;
    if (input.type === "checkbox") input.checked = value === true;
    else input.value = value;
    input.removeAttribute("aria-invalid");
  }
  $("editor-title").textContent = ing ? ing.nom : "Nouvel ingrédient";
  $("remove").hidden = !ing;
  $("error").hidden = true;
  $("editor").showModal();
}

function readForm() {
  const form = $("form");
  const f = {};
  for (const input of form.elements) {
    if (!input.name) continue;
    f[input.name] = input.type === "checkbox" ? input.checked : input.value;
  }
  return f;
}

// A refused field (the API's 400) is named by its label; a conflict (409) says itself, in French.
function showError(e) {
  const name = e.field && (e.field.startsWith("paquet") ? "paquet_quantite" : e.field);
  const input = name && $("form").elements.namedItem(name);
  const label = input && document.querySelector(`label[for="${input.id}"]`);
  $("error").textContent = label ? `À corriger : « ${label.textContent.trim()} ».` : e.message;
  $("error").hidden = false;
  if (input) input.setAttribute("aria-invalid", "true");
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = fromForm(readForm());
  try {
    if (current) await api("PATCH", `/api/ingredients/${current.id}`, body);
    else await api("POST", "/api/ingredients", body);
    $("editor").close();
    await Promise.all([load(), loadAisles()]);
    const then = afterSave;
    afterSave = null;
    if (then) await then();
  } catch (e) {
    showError(e);
  }
});

$("remove").addEventListener("click", async () => {
  if (!current || !window.confirm(`Supprimer « ${current.nom} » du catalogue ?`)) return;
  try {
    await api("DELETE", `/api/ingredients/${current.id}`);
    $("editor").close();
    await load();
  } catch (e) {
    showError(e);
  }
});

$("cancel").addEventListener("click", () => {
  afterSave = null;
  $("editor").close();
});
$("add").addEventListener("click", () => {
  afterSave = null;
  open(null);
});
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => load().catch(() => undefined), 150);
});

Promise.all([load(), loadAisles()]).catch(() => {
  $("count").textContent = "Le serveur ne répond pas.";
});

// --- the tabs: Stock first (the owner's order), Ingrédients last; the address keeps the one shown (#ingredients) ---

const TABS = ["stock", "recettes", "semaine", "courses", "ingredients"];
function show(tab) {
  for (const name of TABS) {
    $(`tab-${name}`).setAttribute("aria-selected", String(name === tab));
    $(`panel-${name}`).hidden = name !== tab;
  }
  if (location.hash !== `#${tab}`) window.history.replaceState(null, "", `#${tab}`);
  if (tab === "recettes") loadRecipes().catch(() => undefined);
  if (tab === "semaine") loadWeek().catch(() => undefined);
  if (tab === "courses") loadList().catch(() => undefined);
  if (tab === "stock") loadStock().catch(() => say("Le serveur ne répond pas.", true));
}
for (const name of TABS) $(`tab-${name}`).addEventListener("click", () => show(name));

// --- the stock ---

let places = [];
let units = [];
let product = null; // the product in its editor

function say(text, isError = false, action = null) {
  const box = $("quick-msg");
  box.replaceChildren(text);
  box.className = isError ? "err" : "mute";
  if (action) box.append(" ", action);
  box.hidden = false;
}

async function loadStock() {
  const [{ produits }, lieux] = await Promise.all([api("GET", "/api/stock"), api("GET", "/api/lieux")]);
  places = lieux;
  const first = firstToEat(produits);
  $("first-box").hidden = !first.length;
  $("first").replaceChildren(...first.map((p) => row(p, true)));
  const list = $("stock-list");
  list.replaceChildren();
  for (const group of byPlace(produits, lieux)) {
    list.append(el("h2", { className: "aisle", textContent: group.lieu.nom }));
    if (!group.items.length) list.append(el("p", { className: "empty", textContent: "Vide." }));
    else list.append(el("ul", { className: "items" }, ...group.items.map((p) => row(p, false))));
  }
  renderPlaces(lieux, produits);
}

function row(p, inFirst) {
  const state = stateText(p);
  const where = inFirst ? ` · ${p.lieu.nom}` : "";
  const main = el("button", { type: "button" }, el("strong", { textContent: `${p.ingredient.nom} · ${p.texte}` }), el("span", { className: "sub", textContent: (state || "—") + where }));
  main.addEventListener("click", () => openProduct(p));
  const actions = [];
  if (!p.ouvert_le) {
    const opened = el("button", { type: "button", className: "quick", textContent: "Ouvert", title: "Ouvert aujourd'hui" });
    opened.addEventListener("click", () => act(() => api("POST", `/api/stock/${p.id}/ouvrir`)));
    actions.push(opened);
  }
  const done = el("button", { type: "button", className: "quick", textContent: "Fini", title: "Retirer du stock" });
  done.addEventListener("click", () => act(() => api("DELETE", `/api/stock/${p.id}`), `${p.ingredient.nom} retiré du stock.`));
  return el("li", { className: inFirst ? `first ${p.statut}` : "" }, el("div", { className: "stock-row" }, main, ...actions, done));
}

async function act(fn, message) {
  try {
    await fn();
    if (message) say(message);
    await loadStock();
  } catch (e) {
    say(e.message, true);
  }
}

$("quick").addEventListener("submit", async (event) => {
  event.preventDefault();
  const entry = quickEntry($("quick-text").value);
  if ("message" in entry) {
    say(entry.message, true);
    $("quick-text").focus();
    return;
  }
  const { texte } = entry;
  const add = () => api("POST", "/api/stock/saisie", { texte });
  try {
    const p = await add();
    $("quick-text").value = "";
    say(`Ajouté : ${p.ingredient.nom}, ${p.texte}, ${p.lieu.nom}.`);
    await loadStock();
  } catch (e) {
    if (!e.inconnu) return say(e.message, true);
    // An unknown product: the ingredient's editor, its name filled in; once saved, the line is added again.
    const create = el("button", { type: "button", textContent: "L'ajouter aux ingrédients" });
    create.addEventListener("click", () => {
      afterSave = async () => {
        await act(add, `Ajouté au stock : ${texte}.`);
        $("quick-text").value = "";
      };
      open(null, { nom: e.inconnu });
    });
    say(`« ${e.inconnu} » n'est pas encore dans les ingrédients.`, true, create);
  }
});

function openProduct(p) {
  product = p;
  $("p-title").textContent = p.ingredient.nom;
  const base = units.filter((u) => u.base === p.ingredient.unite);
  $("p-unite").replaceChildren(...(base.length ? base : units).map((u) => el("option", { value: u.id, textContent: u.label, selected: u.id === p.ingredient.unite })));
  $("p-quantite").value = p.quantite === null ? "" : String(p.quantite).replace(".", ",");
  $("p-niveau").value = p.niveau ?? "";
  $("p-lieu").replaceChildren(...places.map((l) => el("option", { value: l.id, textContent: l.nom, selected: l.id === p.lieu_id })));
  $("p-date").value = p.date ?? "";
  $("p-ouvert").value = p.ouvert_le ?? "";
  $("p-error").hidden = true;
  $("p-editor").showModal();
}

$("p-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("p-form").elements;
  const f = Object.fromEntries(["quantite", "unite", "niveau", "lieu_id", "date", "ouvert_le"].map((n) => [n, form.namedItem(n).value]));
  try {
    await api("PATCH", `/api/stock/${product.id}`, productPatch(f));
    $("p-editor").close();
    await loadStock();
  } catch (e) {
    $("p-error").textContent = e.message;
    $("p-error").hidden = false;
  }
});
$("p-remove").addEventListener("click", async () => {
  $("p-editor").close();
  await act(() => api("DELETE", `/api/stock/${product.id}`), `${product.ingredient.nom} retiré du stock.`);
});
$("p-cancel").addEventListener("click", () => $("p-editor").close());

function renderPlaces(lieux, produits) {
  $("places").replaceChildren(
    ...lieux.map((l) => {
      const n = produits.filter((p) => p.lieu_id === l.id).length;
      const remove = el("button", { type: "button", className: "quick", textContent: "Retirer", disabled: n > 0, title: n ? "Il contient des produits" : "" });
      remove.addEventListener("click", () => act(() => api("DELETE", `/api/lieux/${l.id}`)));
      return el("div", { className: "stock-row" }, el("span", { textContent: `${l.nom} · ${n} produit(s)` }), remove);
    }),
  );
}

$("place-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("POST", "/api/lieux", { nom: $("place-nom").value, type: $("place-type").value });
    $("place-nom").value = "";
    $("place-msg").hidden = true;
    await loadStock();
  } catch (e) {
    $("place-msg").textContent = e.message;
    $("place-msg").hidden = false;
  }
});

api("GET", "/api/unites")
  .then((u) => {
    units = u;
  })
  .catch(() => undefined);

// --- the recipes ---

let recipe = null; // the recipe shown or edited, null for a new one
let recipeTimer;

async function loadRecipes() {
  const q = $("r-search").value.trim();
  const avec = $("r-avec").checked;
  const params = new window.URLSearchParams();
  if (q) params.set("q", q);
  if (avec) params.set("avec", "stock");
  const query = params.toString();
  const list = await api("GET", `/api/recettes${query ? `?${query}` : ""}`);
  $("r-count").textContent = list.length
    ? `${list.length} recette(s)${q ? ` pour « ${q} »` : ""}`
    : q
      ? `Aucune recette pour « ${q} ».`
      : "Aucune recette pour l'instant : « Nouvelle recette ».";
  $("r-list").replaceChildren(
    ...list.map((r) => {
      const sub = avec && r.stock ? `${recipeSummary(r)} · ${stockSummary(r.stock)}` : recipeSummary(r);
      const btn = el("button", { type: "button" }, el("strong", { textContent: `${r.favori ? "★ " : ""}${r.titre}` }), el("span", { className: "sub", textContent: sub }));
      btn.addEventListener("click", () => viewRecipe(r.id));
      return el("li", {}, btn);
    }),
  );
}

async function viewRecipe(id, portions) {
  recipe = await api("GET", `/api/recettes/${id}${portions ? `?portions=${portions}` : ""}`);
  $("rv-title").textContent = recipe.titre;
  $("rv-sub").textContent = recipeSummary(recipe);
  $("rv-portions").value = String(recipe.portions);
  $("rv-fav").textContent = recipe.favori ? "★ Favorite" : "☆ Mettre en favori";
  $("rv-ingredients").replaceChildren(
    ...recipe.ingredients.map((l) => el("li", {}, l.texte, ...(l.a_verifier ? [" ", el("span", { className: "check", textContent: "à vérifier" })] : []))),
  );
  for (const [box, field, key] of [
    ["rv-steps-box", "rv-steps", "etapes"],
    ["rv-notes-box", "rv-notes", "notes"],
    ["rv-variants-box", "rv-variants", "variantes"],
  ]) {
    $(field).textContent = recipe[key];
    $(box).hidden = !recipe[key];
  }
  $("rv-source").textContent = recipe.source ? `Source : ${recipe.source}` : "";
  if (!$("r-view").open) $("r-view").showModal();
}

$("rv-portions").addEventListener("change", () => {
  const n = Number($("rv-portions").value);
  if (recipe && Number.isInteger(n) && n > 0) viewRecipe(recipe.id, n).catch(() => undefined);
});
$("rv-fav").addEventListener("click", async () => {
  await api("PATCH", `/api/recettes/${recipe.id}`, { favori: !recipe.favori });
  await viewRecipe(recipe.id, recipe.portions);
  await loadRecipes();
});
$("rv-close").addEventListener("click", () => $("r-view").close());
$("rv-remove").addEventListener("click", async () => {
  if (!window.confirm(`Supprimer la recette « ${recipe.titre} » ?`)) return;
  await api("DELETE", `/api/recettes/${recipe.id}`);
  $("r-view").close();
  await loadRecipes();
});
$("rv-edit").addEventListener("click", async () => {
  // The editor takes the recipe at its own portions, not the ones shown.
  const stored = await api("GET", `/api/recettes/${recipe.id}`);
  $("r-view").close();
  editRecipe(stored);
});

function editRecipe(r) {
  recipe = r;
  const form = $("r-form");
  for (const [name, value] of Object.entries(recipeToForm(r))) {
    const input = form.elements.namedItem(name);
    if (input.type === "checkbox") input.checked = value === true;
    else input.value = value;
  }
  $("re-title").textContent = r ? `Modifier : ${r.titre}` : "Nouvelle recette";
  $("re-error").hidden = true;
  $("re-read-msg").hidden = true;
  $("re-read-text").value = "";
  $("re-read-photo").value = "";
  $("re-read").open = false;
  readerInfo().catch(() => undefined);
  $("r-editor").showModal();
}

// --- a recipe read by Claude (GM-2): on the owner's gesture, one call, a proposal to review; nothing saved here ---

let reader = null; // GET /api/recettes/lire, once

async function readerInfo() {
  reader = reader ?? (await api("GET", "/api/recettes/lire"));
  $("re-read").hidden = !reader.ok;
  $("re-read-photo-box").hidden = !reader.photo;
  $("re-read-hint").textContent = reader.ok
    ? `Une lecture par clic, envoyée à Claude (${reader.lecteur === "api" ? "l'API Claude" : "Claude sur ce PC"}), au plus ${reader.plafond} par jour.${reader.photo ? "" : " La photo demande la clé de l'API Claude (ANTHROPIC_API_KEY)."} Rien n'est enregistré avant que tu relises.`
    : "";
}

/** A photo as JPEG base64, its longest side brought to 1600 px (the API's size limit, and less to send). */
function photoData(file) {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      window.URL.revokeObjectURL(img.src);
      resolve({ mediaType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1] });
    };
    img.onerror = () => reject(new Error("La photo n'a pas pu être lue."));
    img.src = window.URL.createObjectURL(file);
  });
}

function readSay(text, isError = false) {
  $("re-read-msg").textContent = text;
  $("re-read-msg").className = isError ? "err" : "mute";
  $("re-read-msg").hidden = false;
}

$("re-read-go").addEventListener("click", async () => {
  const texte = $("re-read-text").value.trim();
  const file = $("re-read-photo").files?.[0];
  if (!texte && !file) return readSay("Colle le texte d'une recette ou choisis une photo.", true);
  if (!window.confirm(`Envoyer ${file ? "cette photo" : "ce texte"} à Claude pour le lire ? Une lecture, comptée dans le plafond du jour.`)) return;
  const go = $("re-read-go");
  go.disabled = true;
  go.setAttribute("aria-busy", "true");
  readSay("Claude lit la recette…");
  try {
    const body = { ...(texte ? { texte } : {}), ...(file ? { image: await photoData(file) } : {}) };
    const { proposition: p, inconnus } = await api("POST", "/api/recettes/lire", body);
    const form = $("r-form").elements;
    const set = (name, value) => {
      form.namedItem(name).value = value;
    };
    set("titre", p.titre);
    set("portions", String(p.portions));
    set("temps", p.temps ? String(p.temps) : "");
    set("tags", p.tags.join(", "));
    set("ingredients_texte", p.ingredients_texte);
    set("etapes", p.etapes);
    if (p.notes) set("notes", p.notes);
    readSay(
      `Proposé par Claude : relis tout avant d'enregistrer.${inconnus.length ? ` Pas encore dans les ingrédients : ${inconnus.join(", ")} (« Enregistrer » te proposera de les ajouter, ou corrige leur nom).` : ""}`,
    );
    $("re-read").open = false;
  } catch (e) {
    readSay(e.message, true);
  } finally {
    go.disabled = false;
    go.removeAttribute("aria-busy");
  }
});

$("r-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const f = {};
  for (const input of $("r-form").elements) if (input.name) f[input.name] = input.type === "checkbox" ? input.checked : input.value;
  const body = recipeFromForm(f);
  try {
    const saved = recipe ? await api("PATCH", `/api/recettes/${recipe.id}`, body) : await api("POST", "/api/recettes", body);
    $("r-editor").close();
    await loadRecipes();
    await viewRecipe(saved.id);
  } catch (e) {
    const box = $("re-error");
    box.replaceChildren(e.inconnus ? `Pas encore dans les ingrédients : ${e.inconnus.map((n) => `« ${n} »`).join(", ")}.` : e.message);
    // Each unknown ingredient can be added from here, its name filled in; the recipe is saved again after each one.
    for (const nom of e.inconnus ?? []) {
      const add = el("button", { type: "button", textContent: `Ajouter « ${nom} »` });
      add.addEventListener("click", () => {
        afterSave = async () => $("r-form").requestSubmit();
        open(null, { nom });
      });
      box.append(el("br"), add);
    }
    box.hidden = false;
  }
});
$("re-cancel").addEventListener("click", () => $("r-editor").close());
$("r-add").addEventListener("click", () => editRecipe(null));
$("r-avec").addEventListener("change", () => loadRecipes().catch(() => undefined));
$("r-search").addEventListener("input", () => {
  clearTimeout(recipeTimer);
  recipeTimer = setTimeout(() => loadRecipes().catch(() => undefined), 150);
});

// --- the week ---

let shownWeek = null; // the week shown (YYYY-Www), this week at first
let weekData = null;
let dish = null; // the dish in its editor
let weekRecipes = [];

function dayOptions(select, days, selected) {
  select.replaceChildren(
    el("option", { value: "", textContent: "Sans jour", selected: !selected }),
    ...days.map((d) => el("option", { value: d, textContent: dayLabel(d), selected: d === selected })),
  );
}

function weekSay(text, isError = false) {
  $("w-msg").textContent = text;
  $("w-msg").className = isError ? "err" : "mute";
  $("w-msg").hidden = false;
}

async function loadWeek() {
  const [data, recipes] = await Promise.all([api("GET", `/api/semaine${shownWeek ? `?semaine=${shownWeek}` : ""}`), api("GET", "/api/recettes")]);
  weekData = data;
  shownWeek = data.semaine;
  weekRecipes = recipes;
  const thisWeek = data.jours.includes(data.aujourdhui);
  $("w-title").textContent = `Semaine ${weekTitle(data.jours)}`;
  $("w-now").hidden = thisWeek;
  const pick = $("w-recette");
  const keep = pick.value;
  pick.replaceChildren(
    ...(recipes.length ? [] : [el("option", { value: "", textContent: "Ajoute d'abord une recette (onglet Recettes)" })]),
    ...recipes.map((r) => el("option", { value: r.id, textContent: `${r.favori ? "★ " : ""}${r.titre}` })),
  );
  if (recipes.some((r) => r.id === keep)) pick.value = keep;
  if (!$("w-portions").value) $("w-portions").value = String(recipes.find((r) => r.id === pick.value)?.portions ?? "");
  dayOptions($("w-jour"), data.jours, thisWeek ? data.aujourdhui : null);
  $("w-empty").hidden = data.plats.length > 0;
  $("w-list").replaceChildren(...data.plats.map(dishRow));
}

function dishRow(d) {
  const when = d.jour ? dayLabel(d.jour) : "sans jour";
  const state = d.cuisine_le ? ` · cuisiné le ${dayFr(d.cuisine_le)}` : "";
  const main = el("button", { type: "button" }, el("strong", { textContent: `${d.recette.titre} · ${d.portions} portion${d.portions > 1 ? "s" : ""}` }), el("span", { className: "sub", textContent: when + state }));
  main.addEventListener("click", () => editDish(d));
  const actions = [];
  if (!d.cuisine_le) {
    const cook = el("button", { type: "button", className: "quick", textContent: "Cuisiné", title: "Retire ses ingrédients du stock" });
    cook.addEventListener("click", async () => {
      try {
        weekSay(cookText(await api("POST", `/api/semaine/${d.id}/cuisine`)));
        await loadWeek();
      } catch (e) {
        weekSay(e.message, true);
      }
    });
    actions.push(cook);
  }
  const remove = el("button", { type: "button", className: "quick", textContent: "Retirer", title: "Retirer de la semaine" });
  remove.addEventListener("click", async () => {
    await api("DELETE", `/api/semaine/${d.id}`);
    await loadWeek();
  });
  return el("li", { className: d.cuisine_le ? "done" : "" }, el("div", { className: "stock-row" }, main, ...actions, remove));
}

function editDish(d) {
  dish = d;
  $("d-title").textContent = d.recette.titre;
  $("d-portions").value = String(d.portions);
  dayOptions($("d-jour"), weekData.jours, d.jour);
  $("d-error").hidden = true;
  $("d-editor").showModal();
}

$("d-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("PATCH", `/api/semaine/${dish.id}`, { portions: Number($("d-portions").value), jour: $("d-jour").value || null });
    $("d-editor").close();
    await loadWeek();
  } catch (e) {
    $("d-error").textContent = e.message;
    $("d-error").hidden = false;
  }
});
$("d-cancel").addEventListener("click", () => $("d-editor").close());

$("w-recette").addEventListener("change", () => {
  $("w-portions").value = String(weekRecipes.find((r) => r.id === $("w-recette").value)?.portions ?? "");
});
$("w-add").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!$("w-recette").value) return;
  try {
    await api("POST", "/api/semaine", { recette: $("w-recette").value, portions: Number($("w-portions").value) || null, jour: $("w-jour").value || null, semaine: shownWeek });
    $("w-msg").hidden = true;
    await loadWeek();
  } catch (e) {
    weekSay(e.message, true);
  }
});
for (const [id, step] of [["w-prev", -1], ["w-next", 1]]) {
  $(id).addEventListener("click", () => {
    shownWeek = step < 0 ? weekData.precedente : weekData.suivante;
    $("w-msg").hidden = true;
    loadWeek().catch(() => undefined);
  });
}
$("w-now").addEventListener("click", () => {
  shownWeek = null;
  loadWeek().catch(() => undefined);
});

// --- the shopping list ---

let listWeek = null; // the week the list is computed for, this week at first
let listData = null;

function listSay(text) {
  $("c-msg").textContent = text;
  $("c-msg").hidden = !text;
}

async function loadList() {
  const v = await api("GET", `/api/courses${listWeek ? `?semaine=${listWeek}` : ""}`);
  const w = await api("GET", `/api/semaine?semaine=${v.semaine}`);
  listData = { ...v, precedente: w.precedente, suivante: w.suivante };
  listWeek = v.semaine;
  $("c-title").textContent = `Courses · semaine ${weekTitle(w.jours)}`;
  $("c-now").hidden = w.jours.includes(w.aujourdhui);
  $("c-summary").textContent = listSummary(v);
  $("c-empty").hidden = v.rayons.length > 0;
  $("c-list").replaceChildren(
    ...v.rayons.flatMap((r) => [el("h2", { className: "aisle", textContent: r.rayon }), el("ul", { className: "items" }, ...r.lignes.map(listRow))]),
  );
}

function listRow(l) {
  const { titre, sous } = listLineText(l);
  const box = el("input", { type: "checkbox", checked: l.coche, "aria-label": titre });
  const label = el("label", { className: `buy${l.coche ? " checked" : ""}` }, box, el("span", {}, el("strong", { textContent: titre }), el("span", { className: "sub", textContent: sous })));
  box.addEventListener("change", () =>
    listAct(() => {
      if (l.type === "calcul") return api("POST", "/api/courses/coches", { ingredient: l.ingredient.id, semaine: listWeek });
      if (l.type === "coche") return api("DELETE", `/api/courses/coches/${l.id}`);
      return api("PATCH", `/api/courses/main/${l.id}`, { coche: box.checked });
    }),
  );
  if (l.type === "main") {
    const remove = el("button", { type: "button", className: "quick", textContent: "×", title: "Retirer de la liste", "aria-label": `Retirer ${l.texte}` });
    remove.addEventListener("click", (event) => {
      event.preventDefault();
      listAct(() => api("DELETE", `/api/courses/main/${l.id}`));
    });
    label.append(remove);
  }
  return el("li", {}, label);
}

async function listAct(fn) {
  try {
    await fn();
    listSay("");
    await loadList();
  } catch (e) {
    listSay(e.message);
  }
}

$("c-add").addEventListener("submit", (event) => {
  event.preventDefault();
  const texte = $("c-text").value.trim();
  if (!texte) return;
  listAct(async () => {
    await api("POST", "/api/courses/main", { texte });
    $("c-text").value = "";
  });
});
$("c-clear").addEventListener("click", () => listAct(() => api("POST", "/api/courses/vider", { semaine: listWeek })));
for (const [id, step] of [["c-prev", -1], ["c-next", 1]]) {
  $(id).addEventListener("click", () => {
    listWeek = step < 0 ? listData.precedente : listData.suivante;
    loadList().catch(() => undefined);
  });
}
$("c-now").addEventListener("click", () => {
  listWeek = null;
  loadList().catch(() => undefined);
});

// The tab the address names, once every screen's state above is declared (a load before would hit them uninitialised).
show(TABS.find((t) => location.hash === `#${t}`) ?? "stock");

// --- the server's health, the PWA, the notifications ---

fetch("/api/health")
  .then((r) => r.json())
  .then((h) => { $("health").textContent = h.ok ? "en marche" : "en panne"; })
  .catch(() => { $("health").textContent = "ne répond pas"; });

// The browser installs the app and opens it offline (hub-apps ADR-028); a refusal (a browser without it) changes nothing.
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);

// The notifications: shown only where they can work (a secure page, a service worker, the server's key). The
// permission is asked from the click alone. Loaded apart, so the page works when the module is missing.
import("/kit/push.js")
  .then(async (push) => {
    if (!push.pushSupported()) return;
    const state = await push.pushState();
    if (!state.publicKey) return;
    const show = async (note) => {
      const on = !!(await push.currentSubscription());
      $("push-state").textContent = note || (on ? "actives sur cet appareil" : push.permission() === "denied" ? "refusées dans ce navigateur" : "désactivées");
      $("push-on").hidden = on;
      $("push-off").hidden = !on;
      $("push-test").hidden = !on || !state.sending;
    };
    const act = (fn) => () => fn().then(() => show(), (e) => show(e.message));
    $("push-on").addEventListener("click", act(() => push.subscribe({ label: navigator.platform || "" })));
    $("push-off").addEventListener("click", act(() => push.unsubscribe()));
    $("push-test").addEventListener("click", act(() => push.sendTest()));
    $("push").hidden = false;
    await show();
  })
  .catch(() => undefined);
