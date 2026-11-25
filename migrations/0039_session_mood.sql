-- Optional before/after mood check (1 = lowest, 5 = highest) with free-text
-- notes. Only ever written when the observer agreed to share it anonymously —
-- the client strips these fields from the snapshot otherwise.
ALTER TABLE sessions ADD COLUMN mood_before INTEGER CHECK (mood_before BETWEEN 1 AND 5);
ALTER TABLE sessions ADD COLUMN mood_before_note TEXT;
ALTER TABLE sessions ADD COLUMN mood_after INTEGER CHECK (mood_after BETWEEN 1 AND 5);
ALTER TABLE sessions ADD COLUMN mood_after_note TEXT;
