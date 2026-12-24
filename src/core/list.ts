// The computed shopping list (SPEC §4): for the week's dishes not yet cooked, each ingredient's need (its lines
// scaled to the dishes' portions, in its base unit) summed across dishes, minus what the stock holds, plus what brings
// a staple back to its threshold after the week, rounded to the pack sold or to a readable figure; each line names
// the dishes it serves. An ingredient written without a quantity (« une pincée de sel ») is listed only when the
// stock has none; a line that does not convert is listed « à vérifier ». No Node import.
import type { Ingredient } from "./catalogue.ts";
import { formatQuantity, packs, readable } from "./units.ts";

/** What one dish asks of one ingredient: its line, scaled to the dish's portions. */
export interface NeedLine {
  ingredient: { id: string };
  base: number | null;
  a_verifier: boolean;
  optionnel: boolean;
}

export interface DishNeeds {
  titre: string;
  lines: NeedLine[];
}

export type IngredientInfo = Pick<Ingredient, "id" | "nom" | "rayon" | "unite" | "paquet" | "base" | "seuil">;

export type LineOrigin = "calcul" | "base" | "a_prevoir" | "a_verifier";

export interface ComputedLine {
  ingredient: Pick<Ingredient, "id" | "nom" | "rayon" | "unite">;
  /** The week's need, in the base unit (0 for a staple alone or a line without quantity). */
  besoin: number;
  /** What the stock holds, in the base unit. */
  en_stock: number;
  /** What is missing, before rounding. */
  manque: number;
  /** Packs to buy, when the ingredient has a pack; null otherwise. */
  paquets: number | null;
  /** What buying the line brings, in the base unit (the packs, or the readable figure); null for a line to plan or check. */
  achat: number | null;
  /** The line in words: « 3 × barquette de 400 g », « 1,15 kg », « 4 », « à prévoir », « quantité à vérifier ». */
  texte: string;
  /** Why: « besoin 1,15 kg, en stock 0 g », or « produit de base sous son seuil ». */
  detail: string;
  /** The dishes it serves, and « produit de base » for a staple's refill. */
  pour: string[];
  origine: LineOrigin;
}

const FRENCH = new Intl.Collator("fr", { sensitivity: "base" });

/**
 * The list. `stock` gives, per ingredient, what the stock holds (core `have`): a quantity, and `incertain` when a
 * product counted by level without a pack is there; such an ingredient is taken as present.
 */
export function computeList(
  dishes: DishNeeds[],
  ingredients: Map<string, IngredientInfo>,
  stock: Map<string, { quantite: number; incertain: boolean }>,
): ComputedLine[] {
  interface Acc {
    need: number;
    measured: boolean;
    unmeasured: boolean;
    check: boolean;
    pour: string[];
  }
  const acc = new Map<string, Acc>();
  for (const dish of dishes) {
    for (const l of dish.lines) {
      if (l.optionnel) continue;
      const a = acc.get(l.ingredient.id) ?? { need: 0, measured: false, unmeasured: false, check: false, pour: [] };
      if (l.a_verifier) a.check = true;
      else if (l.base === null) a.unmeasured = true;
      else {
        a.need += l.base;
        a.measured = true;
      }
      if (!a.pour.includes(dish.titre)) a.pour.push(dish.titre);
      acc.set(l.ingredient.id, a);
    }
  }
  // The staples come in even when no dish asks for them.
  for (const ing of ingredients.values()) if (ing.base && ing.seuil !== null && !acc.has(ing.id)) acc.set(ing.id, { need: 0, measured: false, unmeasured: false, check: false, pour: [] });

  const out: ComputedLine[] = [];
  for (const [id, a] of acc) {
    const ing = ingredients.get(id);
    if (!ing) continue;
    const held = stock.get(id) ?? { quantite: 0, incertain: false };
    if (held.incertain) continue;
    const staple = ing.base && ing.seuil !== null;
    const missing = Math.max(0, a.need - held.quantite);
    const toBuy = staple ? Math.max(missing, a.need + (ing.seuil as number) - held.quantite) : missing;
    const base = { ingredient: { id: ing.id, nom: ing.nom, rayon: ing.rayon, unite: ing.unite }, besoin: a.need, en_stock: held.quantite };
    const q = (v: number) => formatQuantity(v, ing.unite);
    if (toBuy > 1e-9) {
      const p = ing.paquet ? packs(toBuy, ing.paquet.quantite) : null;
      const achat = p !== null && ing.paquet ? p * ing.paquet.quantite : readable(toBuy, ing.unite);
      const label = ing.paquet ? (ing.paquet.libelle ?? `paquet de ${q(ing.paquet.quantite)}`) : "";
      const refill = staple && toBuy > missing + 1e-9;
      out.push({
        ...base,
        manque: toBuy,
        paquets: p,
        achat,
        texte: p !== null ? `${p} × ${label}` : q(achat),
        detail: a.need > 0 ? `besoin ${q(a.need)}, en stock ${q(held.quantite)}${refill ? `, seuil ${q(ing.seuil as number)}` : ""}` : `produit de base sous son seuil (${q(ing.seuil as number)})`,
        pour: refill ? [...a.pour, "produit de base"] : a.pour,
        origine: a.need > 0 ? "calcul" : "base",
      });
    } else if (a.check && !a.measured) {
      out.push({ ...base, manque: 0, paquets: null, achat: null, texte: "quantité à vérifier", detail: "une ligne de recette ne se convertit pas", pour: a.pour, origine: "a_verifier" });
    } else if (a.unmeasured && !a.measured && held.quantite <= 0) {
      out.push({ ...base, manque: 0, paquets: null, achat: null, texte: "à prévoir", detail: "aucun en stock", pour: a.pour, origine: "a_prevoir" });
    }
  }
  return out.sort((x, y) => FRENCH.compare(x.ingredient.rayon, y.ingredient.rayon) || FRENCH.compare(x.ingredient.nom, y.ingredient.nom));
}
