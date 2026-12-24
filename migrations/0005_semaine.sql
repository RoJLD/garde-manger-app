-- Garde-manger's week (SPEC §2 Semaine, §3 Plat; GM-3): the dishes planned for an ISO week, each a recipe and its
-- portions, a day optional; a dish cooked keeps the day it was, its ingredients taken out of the stock then. A recipe
-- removed takes its dishes with it. The same file runs on SQLite and D1.

CREATE TABLE plats (
  id         TEXT PRIMARY KEY,
  semaine    TEXT NOT NULL,                                   -- ISO week, YYYY-Www
  recette_id TEXT NOT NULL REFERENCES recettes(id) ON DELETE CASCADE,
  portions   INTEGER NOT NULL CHECK (portions > 0),
  jour       TEXT,                                            -- YYYY-MM-DD, a day of that week, optional
  cuisine_le TEXT,                                            -- YYYY-MM-DD once cooked
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX plats_semaine ON plats(semaine, jour);
