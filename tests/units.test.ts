import { describe, expect, it } from "vitest";
import {
  formatQuantity,
  nameKey,
  packs,
  parseQuantity,
  plain,
  readable,
  toBase,
  unitById,
  unitOf,
  type Convertible,
  type Unit,
} from "../src/core/units.ts";

const u = (id: string) => unitById(id) as Unit;
const onion: Convertible = { unite: "piece", poids_piece: 150, densite: null };
const flour: Convertible = { unite: "g", poids_piece: null, densite: 0.55 };
const milk: Convertible = { unite: "ml", poids_piece: null, densite: 1.03 };
const beef: Convertible = { unite: "g", poids_piece: null, densite: null };

describe("names", () => {
  it("drops accents, case, ligatures, apostrophes and extra spaces", () => {
    expect(plain("  Œufs  de   Pâques ")).toBe("oeufs de paques");
    expect(plain("Huile d’olive")).toBe("huile d olive");
  });

  it("gives singular and plural one key, word by word", () => {
    expect(nameKey("Oignons jaunes")).toBe(nameKey("oignon jaune"));
    expect(nameKey("Pommes de terre")).toBe(nameKey("pomme de terre"));
    expect(nameKey("noix")).toBe(nameKey("Noix"));
    // A short word keeps its last letter: « riz », « jus », « des ».
    expect(nameKey("jus de riz")).toBe("jus de riz");
  });
});

describe("units", () => {
  it("reads what people write", () => {
    expect(unitOf("kg")?.id).toBe("kg");
    expect(unitOf("Kilos")?.id).toBe("kg");
    expect(unitOf("c. à s.")?.id).toBe("cas");
    expect(unitOf("cuillère à café")?.id).toBe("cac");
    expect(unitOf("CL")?.id).toBe("cl");
    expect(unitOf("pièces")?.id).toBe("piece");
    expect(unitOf("poignée")).toBeNull();
    expect(unitById("nope")).toBeNull();
  });

  it("converts within a dimension by the unit's factor", () => {
    expect(toBase(1.5, u("kg"), beef)).toEqual({ ok: true, value: 1500 });
    expect(toBase(25, u("cl"), milk)).toEqual({ ok: true, value: 250 });
    expect(toBase(3, u("piece"), onion)).toEqual({ ok: true, value: 3 });
  });

  it("converts across dimensions through grams: a piece's weight, a millilitre's density", () => {
    expect(toBase(450, u("g"), onion)).toEqual({ ok: true, value: 3 });
    expect(toBase(1, u("kg"), onion)).toMatchObject({ ok: true });
    const spoons = toBase(2, u("cas"), flour);
    expect(spoons.ok && spoons.value).toBeCloseTo(16.5);
    const grams = toBase(103, u("g"), milk);
    expect(grams.ok && grams.value).toBeCloseTo(100);
  });

  it("says why instead of a wrong sum when it cannot convert", () => {
    const r = toBase(2, u("piece"), beef);
    expect(r).toEqual({ ok: false, reason: "pièce does not convert to g without a weight per piece" });
    const v = toBase(1, u("l"), onion);
    expect(v.ok).toBe(false);
    expect(toBase(-1, u("g"), beef)).toMatchObject({ ok: false });
  });
});

describe("quantities shown and rounded", () => {
  it("writes them as a French kitchen reads them", () => {
    expect(formatQuantity(1150, "g")).toBe("1,15 kg");
    expect(formatQuantity(750, "g")).toBe("750 g");
    expect(formatQuantity(1500, "ml")).toBe("1,5 l");
    expect(formatQuantity(3.5, "piece")).toBe("3,5");
  });

  it("rounds up to whole packs, never one too many for a float's error", () => {
    expect(packs(1150, 400)).toBe(3);
    expect(packs(1200, 400)).toBe(3);
    expect(packs(0.30000000000000004, 0.1)).toBe(3);
    expect(packs(0, 400)).toBe(0);
  });

  it("rounds a loose quantity to a readable figure", () => {
    expect(readable(3.5, "piece")).toBe(4);
    expect(readable(32, "g")).toBe(32);
    expect(readable(1143, "g")).toBe(1150);
    expect(readable(0, "ml")).toBe(0);
  });
});

describe("a typed line's leading quantity", () => {
  it("reads a number, a unit and the name", () => {
    expect(parseQuantity("2 kg farine")).toMatchObject({ quantity: 2, unit: { id: "kg" }, rest: "farine" });
    expect(parseQuantity("1,5 kg de pommes de terre")).toMatchObject({ quantity: 1.5, unit: { id: "kg" }, rest: "pommes de terre" });
    expect(parseQuantity("2 c. à s. d'huile d'olive")).toMatchObject({ quantity: 2, unit: { id: "cas" }, rest: "huile d'olive" });
    expect(parseQuantity("1/2 l lait")).toMatchObject({ quantity: 0.5, unit: { id: "l" }, rest: "lait" });
    expect(parseQuantity("½ citron")).toMatchObject({ quantity: 0.5, unit: null, rest: "citron" });
    expect(parseQuantity("250g beurre")).toMatchObject({ quantity: 250, unit: { id: "g" }, rest: "beurre" });
  });

  it("leaves a count without unit, and a line without number", () => {
    expect(parseQuantity("3 oeufs")).toEqual({ quantity: 3, unit: null, rest: "oeufs" });
    expect(parseQuantity("2 gousses d'ail")).toEqual({ quantity: 2, unit: null, rest: "gousses d'ail" });
    expect(parseQuantity("  lait ")).toEqual({ quantity: null, unit: null, rest: "lait" });
  });
});
