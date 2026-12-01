-- Descriptions of photos written by a vision model without any rubric
-- (src/lib/habitatEvalDescribe.ts): what is visible, where, how much. Kept so
-- a rubric can be applied, and applied again when it changes, from the text
-- alone, and so the record can be searched for questions nobody has asked
-- yet. The photo stays the source of truth.
--
-- One row per description. A photo can have several: one made by the app on
-- upload (run_id null), and any number made by eval describe runs
-- (scripts/eval-run.ts --describe), each under that run's id.

CREATE TABLE media_descriptions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  prompt_version  TEXT NOT NULL,
  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  description     TEXT, -- JSON; null when the call failed
  error           TEXT,
  latency_ms      INTEGER,
  run_id          TEXT,
  created_at      TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_media_descriptions_media ON media_descriptions(media_id, created_at);
-- Lets a describe run be saved again (after --fill) without duplicating rows.
CREATE UNIQUE INDEX idx_media_descriptions_run ON media_descriptions(run_id, media_id) WHERE run_id IS NOT NULL;
