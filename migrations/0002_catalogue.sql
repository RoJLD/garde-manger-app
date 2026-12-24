-- Garde-manger's ingredient catalogue (SPEC §3, ADR « Garde-manger's data model, version 1 »): one row per ingredient,
-- every quantity of the app counted in its base unit (g, ml or piece); and every name an ingredient answers to (its
-- name and its aliases), each held by one ingredient only, so that « oignon » and « oignons jaunes » add up.
-- The same file runs on SQLite (the kit's migrate) and D1.

CREATE TABLE ingredients (
  id               TEXT PRIMARY KEY,
  nom              TEXT NOT NULL,
  alias            TEXT NOT NULL DEFAULT '[]',   -- a JSON array of other names
  rayon            TEXT NOT NULL,
  unite            TEXT NOT NULL CHECK (unite IN ('g', 'ml', 'piece')),
  poids_piece      REAL CHECK (poids_piece IS NULL OR poids_piece > 0),        -- grams in one piece
  densite          REAL CHECK (densite IS NULL OR densite > 0),                -- grams in one millilitre
  paquet_quantite  REAL CHECK (paquet_quantite IS NULL OR paquet_quantite > 0), -- the pack sold, in the base unit
  paquet_libelle   TEXT,
  lieu_defaut      TEXT CHECK (lieu_defaut IS NULL OR lieu_defaut IN ('frigo', 'congelateur', 'placard', 'cellier', 'autre')),
  base             INTEGER NOT NULL DEFAULT 0 CHECK (base IN (0, 1)),          -- a staple, kept above its threshold
  seuil            REAL CHECK (seuil IS NULL OR seuil >= 0),                   -- in the base unit
  duree_conseillee INTEGER CHECK (duree_conseillee IS NULL OR duree_conseillee > 0), -- days once open
  origine          TEXT NOT NULL DEFAULT 'main' CHECK (origine IN ('graine', 'main')),
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX ingredients_rayon ON ingredients(rayon, nom);

CREATE TABLE ingredient_noms (
  cle           TEXT PRIMARY KEY,   -- the name's key: lower case, no accent, single spaces
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE
);
CREATE INDEX ingredient_noms_ingredient ON ingredient_noms(ingredient_id);
