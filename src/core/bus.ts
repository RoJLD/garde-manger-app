// Garde-manger's two retained states on the hub's bus (SPEC §6, contract 2, the registry's decided topics), their
// data version 1 (hub-apps contracts/schemas/data/garde-manger.etat.*.schema.json):
//   hub/garde-manger/etat/courses     the week's list still to buy, for the phone, Foyer and the cockpit;
//   hub/garde-manger/etat/a_consommer the products to finish first, for the Ulanzi's morning card and the cockpit.
// Small on purpose: what a card shows, never the whole store. No Node import.
import type { ProduitVue } from "./stock.ts";
import type { ListView } from "../store/list.ts";

export const COURSES_STATE = "courses";
export const FIRST_STATE = "a_consommer";
/** The most lines a state carries; `total` says how many there were. */
export const MAX_LINES = 60;

export interface CoursesData {
  semaine: string;
  plats: number;
  total: number;
  lignes: { nom: string; texte: string; rayon: string; pour: string[] }[];
  updatedAt: string;
}

export interface FirstData {
  aujourdhui: string;
  total: number;
  produits: { nom: string; texte: string; lieu: string; statut: "perime" | "bientot" | "ouvert"; limite: string | null; estimee: boolean }[];
  updatedAt: string;
}

/** The list's lines still to buy (computed and by hand), aisle by aisle, as a card reads them. */
export function coursesData(v: ListView, now: Date): CoursesData {
  const lines: CoursesData["lignes"] = [];
  for (const r of v.rayons) {
    for (const l of r.lignes) {
      if (l.coche) continue;
      if (l.type === "main") lines.push({ nom: l.texte, texte: "", rayon: r.rayon, pour: [] });
      else if (l.type === "calcul") lines.push({ nom: l.ingredient.nom, texte: l.texte, rayon: r.rayon, pour: l.pour });
    }
  }
  return { semaine: v.semaine, plats: v.plats, total: lines.length, lignes: lines.slice(0, MAX_LINES), updatedAt: now.toISOString() };
}

/** The products to finish first, in the Stock screen's order (past, then soon, then open). */
export function firstData(first: ProduitVue[], today: string, now: Date): FirstData {
  const produits = first
    .filter((p): p is ProduitVue & { statut: "perime" | "bientot" | "ouvert" } => p.statut !== null)
    .map((p) => ({ nom: p.ingredient.nom, texte: p.texte, lieu: p.lieu.nom, statut: p.statut, limite: p.limite, estimee: p.limite_estimee }));
  return { aujourdhui: today, total: produits.length, produits: produits.slice(0, MAX_LINES), updatedAt: now.toISOString() };
}
