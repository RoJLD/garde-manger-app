-- Garde-manger's recipe book (SPEC §2 Recettes, §3 Recette; GM-2): a recipe for a number of portions, and its
-- ingredients, each an ingredient of the catalogue with the quantity and unit as written (turned into the base unit
-- when the list is computed), or a free label (« une pincée »). The same file runs on SQLite and D1.

CREATE TABLE recettes (
  id         TEXT PRIMARY KEY,
  titre      TEXT NOT NULL,
  portions   INTEGER NOT NULL CHECK (portions > 0),
  temps      INTEGER CHECK (temps IS NULL OR temps > 0),   -- minutes
  tags       TEXT NOT NULL DEFAULT '[]',                    -- a JSON array of words
  favori     INTEGER NOT NULL DEFAULT 0 CHECK (favori IN (0, 1)),
  etapes     TEXT NOT NULL DEFAULT '',
  notes      TEXT NOT NULL DEFAULT '',
  variantes  TEXT NOT NULL DEFAULT '',
  source     TEXT,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE recette_ingredients (
  id            TEXT PRIMARY KEY,
  recette_id    TEXT NOT NULL REFERENCES recettes(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  quantite      REAL CHECK (quantite IS NULL OR quantite > 0),  -- as written, for the recipe's portions
  unite         TEXT,                                           -- a unit's id (src/core/units.ts), null: pieces
  libelle       TEXT,                                           -- an amount in words (« une pincée »)
  optionnel     INTEGER NOT NULL DEFAULT 0 CHECK (optionnel IN (0, 1))
);
CREATE INDEX recette_ingredients_recette ON recette_ingredients(recette_id, position);
CREATE INDEX recette_ingredients_ingredient ON recette_ingredients(ingredient_id);
