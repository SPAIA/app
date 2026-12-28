-- The kinds of each group a count told apart, one row per kind instead of a
-- number per group (0048): a hoverfly and a fruit fly are kinds 1 and 2 of
-- Flies. After the count the observer sorts their animals into kinds and
-- confirms or changes each kind's name; sightings.kind says which kind each
-- animal went into. A group with sightings but no rows wasn't sorted.
CREATE TABLE session_kinds (
  session_id     TEXT NOT NULL REFERENCES sessions(id),
  insect_type_id INTEGER REFERENCES insect_types(id),
  insect_name    TEXT NOT NULL,
  kind           INTEGER NOT NULL CHECK (kind >= 1),
  -- The kind's name: the observer's when checked, otherwise the one said
  -- aloud for its animals (null when none was). Catalogue of Life XR.
  taxon_key      TEXT,
  taxon_name     TEXT,
  taxon_rank     TEXT,
  checklist_key  TEXT,
  -- 1 when the observer confirmed or chose the name, or said they don't know it.
  checked        INTEGER NOT NULL DEFAULT 0,
  -- What the observer typed to name it, e.g. "small black fly, red eyes".
  description    TEXT,
  PRIMARY KEY (session_id, insect_name, kind)
);

ALTER TABLE sightings ADD COLUMN kind INTEGER;

-- Counts saved as a number of kinds per group become that many unnamed kinds.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
INSERT INTO session_kinds (session_id, insect_type_id, insect_name, kind)
SELECT k.session_id, k.insect_type_id, k.insect_name, n.i
FROM session_group_kinds k JOIN n ON n.i <= k.kinds;

DROP TABLE session_group_kinds;
