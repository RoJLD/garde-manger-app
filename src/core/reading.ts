// A recipe read by Claude (GM-2, the hub's D7): a pasted text or a photo of a page, sent on the owner's gesture through
// the kit's AI entry (src/node/server.ts: the Claude API with the host's key, else the Claude CLI on this PC under the
// brain's usage guard), proposed as a recipe whose ingredient lines are written the way the editor reads them
// (« 500 g de bœuf haché »), the catalogue's names preferred. Nothing is saved: the proposal fills the editor, and
// the owner reviews it. No Node import.
import { InputError } from "./catalogue.ts";
import { parseIngredientLine } from "./recipes.ts";

/** The JSON shape Claude answers with (the kit checks it: `invalid_json` otherwise). */
export const READ_SHAPE = {
  type: "object" as const,
  properties: {
    titre: { type: "string" as const },
    portions: { type: "integer" as const },
    temps: { type: "integer" as const },
    tags: { type: "array" as const, items: { type: "string" as const } },
    ingredients: { type: "array" as const, items: { type: "string" as const } },
    etapes: { type: "string" as const },
    notes: { type: "string" as const },
  },
  required: ["titre", "ingredients", "etapes"],
};

/** The largest text sent, in characters (a recipe, not a book). */
export const MAX_TEXT = 20000;
/** The image types the page may send, and the largest one, in bytes of base64. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_IMAGE_BASE64 = 7_000_000;

export interface ReadRequest {
  texte: string | null;
  image: { mediaType: string; data: string } | null;
}

/** The request checked: a text, a photo, or both; never neither. */
export function parseReadRequest(body: unknown): ReadRequest {
  if (!body || typeof body !== "object") throw new InputError("body", "the body must be an object");
  const b = body as Record<string, unknown>;
  let texte: string | null = null;
  if (b.texte !== undefined && b.texte !== null && b.texte !== "") {
    if (typeof b.texte !== "string") throw new InputError("texte", "texte must be text");
    texte = b.texte.trim() || null;
    if (texte && texte.length > MAX_TEXT) throw new InputError("texte", `Le texte dépasse ${MAX_TEXT} caractères.`);
  }
  let image: ReadRequest["image"] = null;
  if (b.image !== undefined && b.image !== null) {
    const im = b.image as Record<string, unknown>;
    if (typeof im !== "object" || typeof im.mediaType !== "string" || typeof im.data !== "string" || !im.data) {
      throw new InputError("image", "image must be { mediaType, data (base64) }");
    }
    if (!IMAGE_TYPES.includes(im.mediaType)) throw new InputError("image", `La photo doit être en ${IMAGE_TYPES.map((t) => t.slice(6).toUpperCase()).join(", ")}.`);
    if (im.data.length > MAX_IMAGE_BASE64) throw new InputError("image", "La photo est trop grande.");
    image = { mediaType: im.mediaType, data: im.data };
  }
  if (!texte && !image) throw new InputError("texte", "Colle le texte d'une recette ou choisis une photo.");
  return { texte, image };
}

/** The prompt: what to read, how to write the lines, the catalogue's names to prefer. */
export function readPrompt(r: ReadRequest, names: string[]): string {
  const source = r.image
    ? "The photo shows a recipe (a cookbook page, a card, a screen)." + (r.texte ? " The text below adds to it." : "")
    : "The text below is a recipe, as someone pasted it.";
  return [
    `${source} Read it and give it back as JSON, in French, for a household recipe book:`,
    "- titre: the recipe's name;",
    "- portions: how many people it serves (a whole number; 4 when it does not say);",
    "- temps: the total time in minutes, when it says (leave the key out otherwise);",
    "- tags: two or three lower-case words (« pâtes », « four », « rapide »), maybe none;",
    "- ingredients: one string per ingredient, written « <quantity> <unit> de <ingredient> » with units among g, kg, ml, cl, l, c. à s., c. à c. (« 500 g de bœuf haché », « 20 cl de crème liquide », « 2 c. à s. d'huile d'olive »), a count without unit for things counted (« 2 oignons », « 3 œufs »), an amount in words when there is no number (« une pincée de sel », « un peu de persil »), and « (facultatif) » after an optional one. Convert cups, ounces and spoons to those units. Name each ingredient as in the list below when one matches, else in plain French;",
    "- etapes: the steps, one per line, without numbers;",
    "- notes: anything else worth keeping (a tip, a variant), maybe empty.",
    "Write only what the recipe says; invent no ingredient.",
    "",
    `Ingredient names of the household's catalogue: ${names.join(", ")}.`,
    ...(r.texte ? ["", "The recipe:", r.texte] : []),
  ].join("\n");
}

export interface Proposal {
  titre: string;
  portions: number;
  temps: number | null;
  tags: string[];
  /** The ingredient lines as one text, one per line: the editor's field. */
  ingredients_texte: string;
  etapes: string;
  notes: string;
}

/** Claude's answer as the editor's fields, tidied: portions and time kept in range, empty lines dropped. */
export function toProposal(value: unknown): Proposal {
  const v = value as { titre: string; portions?: number; temps?: number; tags?: string[]; ingredients: string[]; etapes: string; notes?: string };
  const portions = Number.isInteger(v.portions) && (v.portions as number) > 0 && (v.portions as number) <= 100 ? (v.portions as number) : 4;
  const temps = Number.isInteger(v.temps) && (v.temps as number) > 0 && (v.temps as number) < 10000 ? (v.temps as number) : null;
  return {
    titre: v.titre.trim().slice(0, 120) || "Recette lue",
    portions,
    temps,
    tags: (v.tags ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t && t.length <= 30).slice(0, 5),
    ingredients_texte: v.ingredients.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 60).join("\n"),
    etapes: v.etapes.trim(),
    notes: (v.notes ?? "").trim(),
  };
}

/** The ingredient names of a proposal's lines, each once, as the editor will read them. */
export function lineNames(p: Pick<Proposal, "ingredients_texte">): string[] {
  const out: string[] = [];
  for (const line of p.ingredients_texte.split("\n")) {
    const name = parseIngredientLine(line).ingredient;
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
