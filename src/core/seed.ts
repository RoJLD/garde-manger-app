// The catalogue's seed (SPEC §3): common ingredients of a French kitchen, each with its aisle, its base unit, a weight
// per piece or a density where a recipe may count it otherwise, the usual pack and where it is kept. Written once into
// an empty catalogue (origine « graine »); the household edits them freely afterwards. Weights and packs are usual
// figures, not a brand's.
import type { NewIngredient, Place } from "./catalogue.ts";
import type { BaseUnit } from "./units.ts";

const FL = "Fruits et légumes";
const BO = "Boucherie";
const PO = "Poissonnerie";
const CR = "Crèmerie";
const ES = "Épicerie salée";
const EU = "Épicerie sucrée";
const EP = "Épices et condiments";
const BL = "Boulangerie";
const SU = "Surgelés";
const BS = "Boissons";

/** Where an aisle's products are kept by default. */
const PLACE_OF: Record<string, Place> = {
  [FL]: "frigo",
  [BO]: "frigo",
  [PO]: "frigo",
  [CR]: "frigo",
  [ES]: "placard",
  [EU]: "placard",
  [EP]: "placard",
  [BL]: "placard",
  [SU]: "congelateur",
  [BS]: "placard",
};

interface Opts {
  /** Grams in one piece. */
  pp?: number;
  /** Grams in one millilitre. */
  d?: number;
  /** The pack: its quantity in the base unit and its label. */
  p?: [number, string];
  /** Where it is kept, when not its aisle's place. */
  l?: Place;
  a?: string[];
  /** A staple and its threshold, in the base unit. */
  s?: number;
  /** Days once open. */
  j?: number;
}

type Row = [nom: string, rayon: string, unite: BaseUnit, opts?: Opts];

const ROWS: Row[] = [
  // --- fruits et légumes ---
  ["oignon", FL, "piece", { pp: 150, l: "cellier", a: ["oignon jaune"] }],
  ["oignon rouge", FL, "piece", { pp: 150, l: "cellier" }],
  ["échalote", FL, "piece", { pp: 30, l: "cellier" }],
  ["ail", FL, "piece", { pp: 5, l: "cellier", p: [10, "tête d'ail"], a: ["gousse d'ail"] }],
  ["carotte", FL, "piece", { pp: 100, p: [10, "sachet de 1 kg"] }],
  ["pomme de terre", FL, "g", { pp: 150, l: "cellier", p: [2500, "filet de 2,5 kg"] }],
  ["patate douce", FL, "g", { pp: 300, l: "cellier" }],
  ["tomate", FL, "piece", { pp: 120, l: "autre" }],
  ["tomate cerise", FL, "g", { pp: 15, p: [250, "barquette de 250 g"] }],
  ["courgette", FL, "piece", { pp: 250 }],
  ["aubergine", FL, "piece", { pp: 300 }],
  ["poivron", FL, "piece", { pp: 150, a: ["poivron rouge"] }],
  ["poivron vert", FL, "piece", { pp: 150 }],
  ["concombre", FL, "piece", { pp: 350 }],
  ["salade", FL, "piece", { pp: 300, a: ["laitue", "batavia"] }],
  ["mâche", FL, "g", { p: [150, "sachet de 150 g"] }],
  ["roquette", FL, "g", { p: [125, "sachet de 125 g"] }],
  ["épinards frais", FL, "g", { p: [500, "sachet de 500 g"], a: ["pousses d'épinards"] }],
  ["champignon de Paris", FL, "g", { pp: 20, p: [250, "barquette de 250 g"], a: ["champignon"] }],
  ["poireau", FL, "piece", { pp: 200 }],
  ["brocoli", FL, "piece", { pp: 400 }],
  ["chou-fleur", FL, "piece", { pp: 800 }],
  ["chou", FL, "piece", { pp: 1000, a: ["chou vert"] }],
  ["haricots verts", FL, "g", { p: [500, "sachet de 500 g"] }],
  ["céleri", FL, "piece", { pp: 400, a: ["céleri branche"] }],
  ["céleri-rave", FL, "piece", { pp: 700, l: "cellier" }],
  ["fenouil", FL, "piece", { pp: 300 }],
  ["navet", FL, "piece", { pp: 150 }],
  ["betterave cuite", FL, "g", { pp: 125, p: [500, "paquet de 500 g"], a: ["betterave"] }],
  ["radis", FL, "piece", { pp: 200, a: ["botte de radis"] }],
  ["courge butternut", FL, "piece", { pp: 1000, l: "cellier", a: ["butternut"] }],
  ["potiron", FL, "g", { l: "cellier", a: ["citrouille"] }],
  ["avocat", FL, "piece", { pp: 200, l: "autre" }],
  ["gingembre", FL, "g", {}],
  ["citron", FL, "piece", { pp: 100, a: ["citron jaune"] }],
  ["citron vert", FL, "piece", { pp: 70 }],
  ["orange", FL, "piece", { pp: 200, l: "autre" }],
  ["pomme", FL, "piece", { pp: 150, l: "autre" }],
  ["poire", FL, "piece", { pp: 160, l: "autre" }],
  ["banane", FL, "piece", { pp: 120, l: "autre" }],
  ["kiwi", FL, "piece", { pp: 80 }],
  ["mangue", FL, "piece", { pp: 350, l: "autre" }],
  ["ananas", FL, "piece", { pp: 1200, l: "autre" }],
  ["fraise", FL, "g", { p: [250, "barquette de 250 g"] }],
  ["framboise", FL, "g", { p: [125, "barquette de 125 g"] }],
  ["raisin", FL, "g", { p: [500, "barquette de 500 g"] }],
  ["persil", FL, "piece", { pp: 30, a: ["bouquet de persil", "persil plat"] }],
  ["coriandre", FL, "piece", { pp: 30, a: ["bouquet de coriandre"] }],
  ["basilic", FL, "piece", { pp: 30, a: ["bouquet de basilic"] }],
  ["ciboulette", FL, "piece", { pp: 20 }],
  ["menthe", FL, "piece", { pp: 30 }],
  // --- boucherie ---
  ["bœuf haché", BO, "g", { p: [400, "barquette de 400 g"], a: ["viande hachée", "haché de bœuf"], j: 1 }],
  ["steak haché", BO, "piece", { pp: 100, p: [4, "boîte de 4"], a: ["steak haché surgelé"] }],
  ["blanc de poulet", BO, "g", { pp: 150, p: [300, "barquette de 2 filets"], a: ["filet de poulet", "escalope de poulet"] }],
  ["cuisse de poulet", BO, "piece", { pp: 250, p: [2, "barquette de 2"] }],
  ["poulet", BO, "piece", { pp: 1500, a: ["poulet entier", "poulet fermier"] }],
  ["escalope de dinde", BO, "g", { pp: 120, p: [400, "barquette de 400 g"] }],
  ["lardons", BO, "g", { p: [200, "barquette de 200 g"], a: ["lardons fumés"] }],
  ["jambon blanc", BO, "piece", { pp: 45, p: [4, "paquet de 4 tranches"], a: ["jambon", "tranche de jambon"] }],
  ["jambon cru", BO, "g", { p: [100, "paquet de 100 g"] }],
  ["saucisse de Toulouse", BO, "piece", { pp: 100, p: [6, "paquet de 6"], a: ["saucisse"] }],
  ["merguez", BO, "piece", { pp: 60, p: [6, "paquet de 6"] }],
  ["chorizo", BO, "g", { p: [200, "chorizo de 200 g"] }],
  ["côte de porc", BO, "piece", { pp: 200, p: [2, "barquette de 2"] }],
  ["rôti de porc", BO, "g", { p: [1000, "rôti de 1 kg"] }],
  ["bœuf à bourguignon", BO, "g", { p: [800, "barquette de 800 g"], a: ["viande à bourguignon"] }],
  ["gigot d'agneau", BO, "g", {}],
  // --- poissonnerie ---
  ["pavé de saumon", PO, "piece", { pp: 125, p: [2, "barquette de 2 pavés"], a: ["saumon"] }],
  ["saumon fumé", PO, "g", { p: [150, "paquet de 4 tranches"] }],
  ["cabillaud", PO, "g", { p: [400, "barquette de 400 g"], a: ["dos de cabillaud", "filet de cabillaud"] }],
  ["crevettes", PO, "g", { p: [200, "barquette de 200 g"], a: ["crevettes cuites"] }],
  ["moules", PO, "g", { p: [1000, "filet de 1 kg"] }],
  // --- crèmerie ---
  ["lait", CR, "ml", { d: 1.03, l: "placard", p: [1000, "brique de 1 l"], a: ["lait demi-écrémé"], s: 1000, j: 3 }],
  ["beurre", CR, "g", { p: [250, "plaquette de 250 g"], a: ["beurre doux"], s: 125 }],
  ["beurre demi-sel", CR, "g", { p: [250, "plaquette de 250 g"] }],
  ["crème fraîche", CR, "ml", { d: 1, p: [200, "pot de 20 cl"], a: ["crème fraîche épaisse"], j: 5 }],
  ["crème liquide", CR, "ml", { d: 1, l: "placard", p: [200, "brique de 20 cl"], a: ["crème fleurette", "crème entière liquide"], j: 3 }],
  ["œuf", CR, "piece", { pp: 60, l: "placard", p: [6, "boîte de 6"], s: 6 }],
  ["yaourt nature", CR, "piece", { pp: 125, p: [4, "pack de 4"], a: ["yaourt", "yogourt"] }],
  ["fromage blanc", CR, "g", { p: [500, "pot de 500 g"], j: 5 }],
  ["emmental râpé", CR, "g", { p: [200, "sachet de 200 g"], a: ["fromage râpé", "gruyère râpé"], j: 5 }],
  ["parmesan", CR, "g", { p: [150, "morceau de 150 g"], a: ["parmigiano"] }],
  ["mozzarella", CR, "g", { p: [125, "boule de 125 g"] }],
  ["comté", CR, "g", { p: [250, "morceau de 250 g"] }],
  ["fromage de chèvre", CR, "g", { p: [180, "bûche de 180 g"], a: ["bûche de chèvre", "chèvre"] }],
  ["feta", CR, "g", { p: [200, "bloc de 200 g"] }],
  ["mascarpone", CR, "g", { p: [250, "pot de 250 g"] }],
  ["ricotta", CR, "g", { p: [250, "pot de 250 g"] }],
  ["pâte feuilletée", CR, "piece", { pp: 230, p: [1, "rouleau"] }],
  ["pâte brisée", CR, "piece", { pp: 230, p: [1, "rouleau"] }],
  ["pâte à pizza", CR, "piece", { pp: 260, p: [1, "rouleau"] }],
  // --- épicerie salée ---
  ["pâtes", ES, "g", { p: [500, "paquet de 500 g"], a: ["penne", "fusilli", "coquillettes", "macaronis"], s: 500 }],
  ["spaghetti", ES, "g", { p: [500, "paquet de 500 g"] }],
  ["tagliatelles", ES, "g", { p: [500, "paquet de 500 g"] }],
  ["lasagnes", ES, "g", { p: [500, "boîte de 500 g"], a: ["feuilles de lasagne"] }],
  ["riz", ES, "g", { p: [1000, "paquet de 1 kg"], a: ["riz basmati", "riz long"], s: 500 }],
  ["riz rond", ES, "g", { p: [1000, "paquet de 1 kg"], a: ["riz arborio", "riz à risotto"] }],
  ["semoule", ES, "g", { p: [500, "paquet de 500 g"], a: ["graine de couscous"] }],
  ["quinoa", ES, "g", { p: [500, "paquet de 500 g"] }],
  ["lentilles vertes", ES, "g", { p: [500, "paquet de 500 g"], a: ["lentilles"] }],
  ["lentilles corail", ES, "g", { p: [500, "paquet de 500 g"] }],
  ["pois chiches", ES, "g", { p: [400, "boîte de 400 g"] }],
  ["haricots rouges", ES, "g", { p: [400, "boîte de 400 g"] }],
  ["tomates concassées", ES, "g", { p: [400, "boîte de 400 g"], a: ["tomates en dés", "tomates pelées"] }],
  ["coulis de tomate", ES, "g", { p: [500, "bocal de 500 g"], a: ["passata"] }],
  ["concentré de tomate", ES, "g", { p: [140, "tube de 140 g"], a: ["double concentré de tomate"] }],
  ["thon au naturel", ES, "g", { p: [140, "boîte de 140 g"], a: ["thon"] }],
  ["sardines à l'huile", ES, "g", { p: [135, "boîte de 135 g"], a: ["sardines"] }],
  ["maïs", ES, "g", { p: [285, "boîte de 285 g"], a: ["maïs doux"] }],
  ["lait de coco", ES, "ml", { d: 1, p: [400, "boîte de 40 cl"] }],
  ["huile d'olive", ES, "ml", { d: 0.91, p: [1000, "bouteille de 1 l"], s: 250 }],
  ["huile de tournesol", ES, "ml", { d: 0.92, p: [1000, "bouteille de 1 l"], a: ["huile neutre"] }],
  ["vinaigre balsamique", ES, "ml", { d: 1.1, p: [250, "bouteille de 25 cl"] }],
  ["vinaigre de vin", ES, "ml", { d: 1, p: [500, "bouteille de 50 cl"], a: ["vinaigre"] }],
  ["moutarde", ES, "g", { p: [210, "pot de 210 g"], a: ["moutarde de Dijon"] }],
  ["mayonnaise", ES, "g", { p: [235, "pot de 235 g"] }],
  ["ketchup", ES, "g", { p: [500, "flacon de 500 g"] }],
  ["sauce soja", ES, "ml", { d: 1.2, p: [250, "bouteille de 25 cl"] }],
  ["bouillon cube", ES, "piece", { pp: 10, p: [10, "boîte de 10"], a: ["cube de bouillon", "bouillon de volaille", "bouillon de légumes"] }],
  ["olives", ES, "g", { p: [150, "bocal de 150 g"], a: ["olives noires", "olives vertes"] }],
  ["cornichons", ES, "g", { p: [200, "bocal de 200 g"] }],
  ["câpres", ES, "g", { p: [60, "bocal de 60 g"] }],
  ["chapelure", ES, "g", { p: [250, "paquet de 250 g"] }],
  ["pesto", ES, "g", { p: [190, "pot de 190 g"], a: ["pesto au basilic"] }],
  ["nouilles chinoises", ES, "g", { p: [250, "paquet de 250 g"], a: ["nouilles"] }],
  // --- épicerie sucrée ---
  ["farine", EU, "g", { d: 0.55, p: [1000, "paquet de 1 kg"], a: ["farine de blé"], s: 500 }],
  ["sucre", EU, "g", { d: 0.85, p: [1000, "paquet de 1 kg"], a: ["sucre en poudre", "sucre blanc"], s: 250 }],
  ["sucre roux", EU, "g", { d: 0.85, p: [750, "paquet de 750 g"], a: ["cassonade"] }],
  ["sucre glace", EU, "g", { p: [500, "paquet de 500 g"] }],
  ["levure chimique", EU, "piece", { pp: 11, p: [6, "paquet de 6 sachets"], a: ["sachet de levure", "levure"] }],
  ["sucre vanillé", EU, "piece", { pp: 7.5, p: [10, "paquet de 10 sachets"], a: ["sachet de sucre vanillé"] }],
  ["chocolat noir", EU, "g", { p: [200, "tablette de 200 g"], a: ["chocolat pâtissier", "chocolat"] }],
  ["pépites de chocolat", EU, "g", { p: [100, "sachet de 100 g"] }],
  ["cacao en poudre", EU, "g", { p: [250, "boîte de 250 g"], a: ["cacao"] }],
  ["miel", EU, "g", { d: 1.4, p: [500, "pot de 500 g"] }],
  ["confiture", EU, "g", { p: [370, "pot de 370 g"] }],
  ["flocons d'avoine", EU, "g", { p: [500, "paquet de 500 g"] }],
  ["poudre d'amande", EU, "g", { p: [125, "sachet de 125 g"], a: ["amandes en poudre"] }],
  ["noix", EU, "g", { p: [200, "sachet de 200 g"], a: ["cerneaux de noix"] }],
  ["fécule de maïs", EU, "g", { p: [400, "boîte de 400 g"], a: ["maïzena"] }],
  ["café", EU, "g", { p: [250, "paquet de 250 g"], s: 250 }],
  ["thé", EU, "piece", { pp: 2, p: [25, "boîte de 25 sachets"], a: ["sachet de thé"] }],
  // --- épices et condiments ---
  ["sel", EP, "g", { p: [1000, "paquet de 1 kg"], a: ["sel fin"], s: 100 }],
  ["fleur de sel", EP, "g", { p: [125, "pot de 125 g"] }],
  ["poivre", EP, "g", { p: [50, "pot de 50 g"], a: ["poivre noir"] }],
  ["paprika", EP, "g", { p: [40, "pot de 40 g"] }],
  ["cumin", EP, "g", { p: [35, "pot de 35 g"] }],
  ["curry", EP, "g", { p: [40, "pot de 40 g"], a: ["curry en poudre"] }],
  ["herbes de Provence", EP, "g", { p: [20, "pot de 20 g"] }],
  ["thym", EP, "g", { p: [15, "pot de 15 g"], a: ["thym séché"] }],
  ["origan", EP, "g", { p: [15, "pot de 15 g"] }],
  ["feuille de laurier", EP, "piece", { pp: 0.2, p: [20, "sachet de 20 feuilles"], a: ["laurier"] }],
  ["cannelle", EP, "g", { p: [35, "pot de 35 g"], a: ["cannelle en poudre"] }],
  ["noix de muscade", EP, "g", { p: [35, "pot de 35 g"], a: ["muscade"] }],
  ["piment d'Espelette", EP, "g", { p: [40, "pot de 40 g"] }],
  // --- boulangerie ---
  ["baguette", BL, "piece", { pp: 250, l: "autre", a: ["pain"] }],
  ["pain de mie", BL, "piece", { pp: 25, p: [20, "paquet de 20 tranches"], a: ["tranche de pain de mie"] }],
  ["tortilla", BL, "piece", { pp: 40, p: [8, "paquet de 8"], a: ["wrap", "galette de blé"] }],
  ["pain à burger", BL, "piece", { pp: 60, p: [4, "paquet de 4"], a: ["pain à hamburger"] }],
  // --- surgelés ---
  ["petits pois", SU, "g", { p: [1000, "sachet de 1 kg"] }],
  ["épinards surgelés", SU, "g", { p: [750, "sachet de 750 g"], a: ["épinards"] }],
  ["haricots verts surgelés", SU, "g", { p: [1000, "sachet de 1 kg"] }],
  ["frites surgelées", SU, "g", { p: [1000, "sachet de 1 kg"], a: ["frites"] }],
  // --- boissons ---
  ["vin blanc", BS, "ml", { d: 1, p: [750, "bouteille de 75 cl"] }],
  ["vin rouge", BS, "ml", { d: 1, p: [750, "bouteille de 75 cl"] }],
  ["jus d'orange", BS, "ml", { d: 1.04, p: [1000, "brique de 1 l"] }],
];

/** The seed, as the catalogue's inputs. */
export const SEED: NewIngredient[] = ROWS.map(([nom, rayon, unite, o = {}]) => ({
  nom,
  alias: o.a ?? [],
  rayon,
  unite,
  poids_piece: o.pp ?? null,
  densite: o.d ?? null,
  paquet: o.p ? { quantite: o.p[0], libelle: o.p[1] } : null,
  lieu_defaut: o.l ?? PLACE_OF[rayon] ?? null,
  base: o.s !== undefined,
  seuil: o.s ?? null,
  duree_conseillee: o.j ?? null,
}));
