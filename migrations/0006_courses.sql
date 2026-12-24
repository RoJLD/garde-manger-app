-- Garde-manger's shopping list (SPEC §2 Courses, §4; GM-4). The computed lines are not stored: they are recomputed
-- from the week's dishes, the stock and the staples at each read. What is stored is what the household did with the
-- list: the lines checked at the shop (each a product it added to the stock, removed when unchecked), and the lines
-- written by hand (non-food ones included). The same file runs on SQLite and D1.

CREATE TABLE courses_coches (
  id            TEXT PRIMARY KEY,
  semaine       TEXT NOT NULL,                  -- the week the list was computed for, YYYY-Www
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  produit_id    TEXT,                           -- the product it added to the stock (it may be gone since)
  quantite      REAL,                           -- in the ingredient's base unit, as bought
  texte         TEXT NOT NULL,                  -- what the line said when checked
  created_at    TEXT NOT NULL
);
CREATE INDEX courses_coches_semaine ON courses_coches(semaine);

CREATE TABLE courses_main (
  id         TEXT PRIMARY KEY,
  texte      TEXT NOT NULL,
  rayon      TEXT NOT NULL,
  coche      INTEGER NOT NULL DEFAULT 0 CHECK (coche IN (0, 1)),
  created_at TEXT NOT NULL
);
