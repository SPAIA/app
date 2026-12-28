-- One row per person who agreed and started. No name, email, IP or location.
CREATE TABLE runs (
  id              TEXT PRIMARY KEY,
  token           TEXT NOT NULL,             -- lets this browser, and nobody else, add to or delete the run
  lang            TEXT NOT NULL CHECK (lang IN ('en', 'de', 'nl')),
  item_order      TEXT NOT NULL,             -- JSON: item ids in the order shown
  consent_version TEXT NOT NULL,
  is_test         INTEGER NOT NULL DEFAULT 0, -- started with ?test: not counted, not in the results
  number          INTEGER,                   -- "you are insect spotter N", set on finishing
  takes           INTEGER NOT NULL DEFAULT 0, -- recordings uploaded, retakes included; capped
  started_at      TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at     TEXT
);
CREATE INDEX idx_runs_started ON runs(started_at);

-- One row per photo or name in a run.
CREATE TABLE answers (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES runs(id),
  item        TEXT NOT NULL,
  skipped     INTEGER NOT NULL DEFAULT 0,    -- "don't know"
  r2_key      TEXT,                          -- NULL when skipped, or once the recording is deleted
  duration_ms INTEGER,
  self_ok     INTEGER,                       -- the person's own verdict: did the software catch what they meant?
  ref_text    TEXT,                          -- what a listener heard them say
  ref_taxon   TEXT,                          -- JSON Taxon those words name; NULL with ref_text set = names nothing
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (run_id, item)
);

-- What each version of the software made of each recording. See worker/variants.ts.
CREATE TABLE results (
  answer_id   TEXT NOT NULL REFERENCES answers(id),
  variant     TEXT NOT NULL,
  transcript  TEXT,
  resolution  TEXT,                          -- JSON Resolution, see src/lib/voice/resolve.ts in the app
  error       TEXT,
  ms          INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (answer_id, variant)
);

-- Kept apart from runs, so the count on the home page survives someone deleting their recordings.
CREATE TABLE counter (id INTEGER PRIMARY KEY CHECK (id = 1), people INTEGER NOT NULL);
INSERT INTO counter (id, people) VALUES (1, 0);
