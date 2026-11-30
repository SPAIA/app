-- One row per spoken utterance captured during a count (hands-free voice
-- ID). The observer says what they see; the phone detects when they start
-- and stop speaking, and each closed utterance is uploaded here with its
-- audio (in the MEDIA bucket under voice/, never listed in `media`, so it
-- is not publicly served) and a transcript.
--
-- Everything needed to evaluate the capture pipeline on real field audio is
-- kept: how the utterance was closed, every Smart Turn answer along the way,
-- and the capture settings in force. Nothing is classified yet — resolving
-- the transcript to a taxon comes later and will link back to these rows.
--
-- Audio is kept for testing. audio_delete_after is there so a retention
-- policy can later be enforced by the cron job (delete the R2 object, null
-- r2_key) without another migration; NULL means keep.
CREATE TABLE voice_utterances (
  id                  TEXT PRIMARY KEY, -- client-minted uuid, so a retried upload is a no-op
  session_id          TEXT NOT NULL REFERENCES sessions(id),
  r2_key              TEXT, -- NULL once the audio has been deleted
  mime_type           TEXT NOT NULL,
  bytes               INTEGER NOT NULL,
  sample_rate         INTEGER NOT NULL,
  duration_ms         INTEGER NOT NULL,
  -- All server-aligned UTC (see $lib/time), like sightings.tapped_at.
  audio_started_at    TEXT NOT NULL, -- start of the recording, including the short pre-roll
  speech_started_at   TEXT NOT NULL, -- when the voice detector first heard speech
  speech_ended_at     TEXT NOT NULL,
  closed_at           TEXT NOT NULL,
  close_reason        TEXT NOT NULL CHECK (close_reason IN ('smart_turn', 'silence_timeout', 'max_length', 'stopped')),
  turn_checks         TEXT NOT NULL DEFAULT '[]', -- JSON: every Smart Turn call for this utterance
  capture_config      TEXT, -- JSON: VAD thresholds, pause limits, models
  language            TEXT, -- app locale when captured; passed to speech-to-text
  transcript          TEXT,
  stt_model           TEXT,
  stt_prompt          TEXT, -- vocabulary hint given to speech-to-text, if any
  stt_raw             TEXT, -- full speech-to-text response (segments, word timings)
  stt_error           TEXT,
  consented_at        TEXT NOT NULL, -- when the observer agreed to voice recording on this device
  audio_delete_after  TEXT,
  created_at          TEXT DEFAULT (datetime('now'))
);
CREATE INDEX idx_voice_utterances_session ON voice_utterances(session_id);
CREATE INDEX idx_voice_utterances_created ON voice_utterances(created_at);
