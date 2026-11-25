-- Evaluation set for habitat-feature models (see
-- docs/environmental_context/spaia_fixed_camera_habitat_change_experiment.md).
-- Kept apart from habitat_features/plant_observations on purpose: those are
-- live model output shown to users, these are human reference labels and the
-- model runs scored against them. Nothing here is read by the public app.

-- The feature vocabulary, editable from /admin/habitat-eval/features. The id
-- is permanent once created (labels and predictions key on it); retire a
-- feature with active = 0 rather than deleting it. Editing a definition bumps
-- revision, and every label records the revision it was made against, so
-- labels made under an older definition can be found and re-checked.
CREATE TABLE eval_features (
  id          TEXT PRIMARY KEY CHECK (id GLOB '[a-z]*' AND id NOT GLOB '*[^a-z0-9_]*'),
  label       TEXT NOT NULL,
  group_name  TEXT NOT NULL DEFAULT 'other',
  definition  TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  revision    INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT DEFAULT (datetime('now')),
  updated_at  TEXT DEFAULT (datetime('now'))
);

INSERT INTO eval_features (id, label, group_name, definition, sort_order) VALUES
  ('grass', 'Grass', 'ground_cover', 'Visible grass-like cover', 10),
  ('herbaceous_vegetation', 'Herbaceous vegetation', 'ground_cover', 'Non-woody vegetation other than grass where distinguishable', 20),
  ('shrub_foliage', 'Shrub foliage', 'ground_cover', 'Visible foliage associated with shrubs/low woody plants', 30),
  ('bare_soil', 'Bare soil', 'ground_cover', 'Visible exposed soil or substrate, excluding pavement', 40),
  ('leaf_litter', 'Leaf litter', 'ground_cover', 'Fallen leaves on ground', 50),
  ('deadwood', 'Deadwood', 'ground_cover', 'Visible logs, branches or woody debris', 60),
  ('open_flowers', 'Open flowers', 'phenology', 'Visible open blossoms, not species identification', 70),
  ('brown_dry_vegetation', 'Brown/dry vegetation', 'condition', 'Visibly yellow/brown or apparently dry vegetation', 80);

-- Train/test split is per site, not per photo, so near-duplicate captures of
-- one spot can't leak across the split.
CREATE TABLE eval_spots (
  spot_id     INTEGER PRIMARY KEY REFERENCES spots(id),
  split       TEXT NOT NULL DEFAULT 'unassigned' CHECK (split IN ('unassigned', 'dev', 'test')),
  notes       TEXT
);

-- A photo enrolled in the evaluation set. captured_at is copied from the
-- session at import time so ordering doesn't depend on a join that later
-- edits to the session could change.
CREATE TABLE eval_items (
  media_id      TEXT PRIMARY KEY REFERENCES media(id),
  spot_id       INTEGER NOT NULL REFERENCES spots(id),
  session_id    TEXT,
  captured_at   TEXT NOT NULL,
  viewpoint     TEXT NOT NULL DEFAULT 'handheld' CHECK (viewpoint IN ('handheld', 'fixed')),
  included      INTEGER NOT NULL DEFAULT 1,
  quality_flags TEXT NOT NULL DEFAULT '[]', -- JSON array of QUALITY_FLAGS ids
  notes         TEXT,
  created_at    TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_eval_items_spot ON eval_items(spot_id, captured_at);

-- One reviewer's call on one feature in one photo. One row per
-- (photo, feature, reviewer) so a second reviewer's labels sit alongside the
-- first's and disagreements stay visible instead of being overwritten.
CREATE TABLE eval_labels (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  media_id          TEXT NOT NULL REFERENCES eval_items(media_id),
  feature_id        TEXT NOT NULL REFERENCES eval_features(id),
  feature_revision  INTEGER NOT NULL,
  labeler_id        TEXT NOT NULL,
  presence          TEXT NOT NULL CHECK (presence IN ('present', 'absent', 'unknown', 'not_assessable')),
  created_at        TEXT DEFAULT (datetime('now')),
  updated_at        TEXT DEFAULT (datetime('now')),
  UNIQUE(media_id, feature_id, labeler_id)
);
CREATE INDEX idx_eval_labels_labeler ON eval_labels(labeler_id, media_id);

-- An ordered photo pair to judge for change. from = to is an A=A control,
-- which should always come back 'unchanged'. alignment is a property of the
-- pair itself (how far the viewpoint moved), not of any one reviewer's labels.
CREATE TABLE eval_pairs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  spot_id        INTEGER NOT NULL REFERENCES spots(id),
  from_media_id  TEXT NOT NULL REFERENCES eval_items(media_id),
  to_media_id    TEXT NOT NULL REFERENCES eval_items(media_id),
  kind           TEXT NOT NULL CHECK (kind IN ('consecutive', 'control_identical', 'manual')),
  alignment      TEXT CHECK (alignment IN ('aligned', 'shifted', 'not_comparable')),
  created_at     TEXT DEFAULT (datetime('now')),
  UNIQUE(from_media_id, to_media_id)
);

CREATE TABLE eval_pair_labels (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  pair_id           INTEGER NOT NULL REFERENCES eval_pairs(id),
  feature_id        TEXT NOT NULL REFERENCES eval_features(id),
  feature_revision  INTEGER NOT NULL,
  labeler_id        TEXT NOT NULL,
  change            TEXT NOT NULL CHECK (change IN ('appeared', 'disappeared', 'increased', 'decreased', 'unchanged', 'uncertain')),
  created_at        TEXT DEFAULT (datetime('now')),
  updated_at        TEXT DEFAULT (datetime('now')),
  UNIQUE(pair_id, feature_id, labeler_id)
);
CREATE INDEX idx_eval_pair_labels_labeler ON eval_pair_labels(labeler_id, pair_id);

-- A model run over the set. taxonomy_snapshot freezes the feature list (ids,
-- definitions, revisions) as sent to the model, since eval_features can be
-- edited afterwards. Filled by scripts/ (phase 2), not by the admin UI.
CREATE TABLE eval_runs (
  id                 TEXT PRIMARY KEY,
  model              TEXT NOT NULL,
  provider           TEXT NOT NULL,
  mode               TEXT NOT NULL CHECK (mode IN ('image', 'pair')),
  prompt_version     TEXT NOT NULL,
  taxonomy_snapshot  TEXT NOT NULL,
  settings           TEXT NOT NULL DEFAULT '{}',
  notes              TEXT,
  created_by         TEXT,
  created_at         TEXT DEFAULT (datetime('now'))
);

CREATE TABLE eval_predictions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        TEXT NOT NULL REFERENCES eval_runs(id),
  media_id      TEXT REFERENCES eval_items(media_id),
  pair_id       INTEGER REFERENCES eval_pairs(id),
  raw_response  TEXT,
  parsed        TEXT, -- JSON; null when the output failed schema validation
  error         TEXT,
  latency_ms    INTEGER,
  created_at    TEXT DEFAULT (datetime('now')),
  CHECK ((media_id IS NULL) != (pair_id IS NULL))
);
-- Two partial indexes rather than one over (run_id, media_id, pair_id):
-- SQLite treats NULLs as distinct, so the combined index would never fire.
CREATE UNIQUE INDEX idx_eval_predictions_media ON eval_predictions(run_id, media_id) WHERE media_id IS NOT NULL;
CREATE UNIQUE INDEX idx_eval_predictions_pair ON eval_predictions(run_id, pair_id) WHERE pair_id IS NOT NULL;
