-- Garde-manger's stock (SPEC §2 Stock, §3 Lieu and Produit; GM-1): the household's places, and the products in them,
-- each an ingredient of the catalogue with its quantity in the ingredient's base unit when it is known, else a level.
-- The date read on the pack is stored as such; an estimate is never stored as a date. The same file runs on SQLite and D1.

CREATE TABLE lieux (
  id         TEXT PRIMARY KEY,
  nom        TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('frigo', 'congelateur', 'placard', 'cellier', 'autre')),
  maison_ref TEXT,                       -- a Maison appliance or zone id, optional
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE produits (
  id            TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  lieu_id       TEXT NOT NULL REFERENCES lieux(id),
  quantite      REAL CHECK (quantite IS NULL OR quantite >= 0),   -- in the ingredient's base unit
  niveau        TEXT CHECK (niveau IS NULL OR niveau IN ('plein', 'entame', 'presque_vide')),
  date          TEXT,                    -- the date read on the pack, YYYY-MM-DD
  ouvert_le     TEXT,                    -- YYYY-MM-DD
  ajoute_le     TEXT NOT NULL,           -- an instant
  version       INTEGER NOT NULL DEFAULT 1,
  CHECK (quantite IS NOT NULL OR niveau IS NOT NULL)
);
CREATE INDEX produits_lieu ON produits(lieu_id);
CREATE INDEX produits_ingredient ON produits(ingredient_id);
