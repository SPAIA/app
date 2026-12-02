-- What the voice resolver ($lib/voice/resolve) made of each utterance: the
-- sightings it found, with Catalogue of Life XR taxa matched on GBIF. This is
-- the resolver's own record, kept for review and testing; sightings reach the
-- count in a later step.
ALTER TABLE voice_utterances ADD COLUMN resolution TEXT;       -- JSON Resolution; null until resolved, or when it failed
ALTER TABLE voice_utterances ADD COLUMN resolver_version TEXT;
ALTER TABLE voice_utterances ADD COLUMN resolver_model TEXT;   -- provider/model that proposed the names
ALTER TABLE voice_utterances ADD COLUMN resolution_error TEXT;
ALTER TABLE voice_utterances ADD COLUMN resolved_at TEXT;
