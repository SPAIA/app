-- Sightings can carry a taxon (Catalogue of Life XR, matched on GBIF) and say
-- where they came from. A tap records its button's group taxon (the defaults
-- below); a spoken sighting records what the voice resolver named, possibly a
-- genus or species. Every row is still one animal: "two ants" said aloud is two
-- rows, so the existing totals (COUNT of rows) stay right.
ALTER TABLE sightings ADD COLUMN source TEXT NOT NULL DEFAULT 'tap'; -- 'tap' or 'voice'
ALTER TABLE sightings ADD COLUMN taxon_key TEXT;                     -- Catalogue of Life XR key, e.g. 'MFWK'
ALTER TABLE sightings ADD COLUMN taxon_name TEXT;
ALTER TABLE sightings ADD COLUMN taxon_rank TEXT;
ALTER TABLE sightings ADD COLUMN checklist_key TEXT;                 -- the checklist taxon_key belongs to
ALTER TABLE sightings ADD COLUMN utterance_id TEXT;                  -- the voice recording it came from
ALTER TABLE sightings ADD COLUMN voice_sighting INTEGER;             -- which of that recording's suggestions, to trace corrections
ALTER TABLE sightings ADD COLUMN vague INTEGER NOT NULL DEFAULT 0;   -- 1: stands for an uncounted amount ("a lot of ants")

-- The broadest single taxon each count group stands for. Wasps have no taxon
-- of their own, so they get the order they belong to; Other gets none.
ALTER TABLE insect_types ADD COLUMN taxon_key TEXT;
ALTER TABLE insect_types ADD COLUMN taxon_name TEXT;
ALTER TABLE insect_types ADD COLUMN taxon_rank TEXT;
UPDATE insect_types SET taxon_key = '625GP', taxon_name = 'Apoidea', taxon_rank = 'superfamily' WHERE name = 'Bees';
UPDATE insect_types SET taxon_key = 'B6L67', taxon_name = 'Lepidoptera', taxon_rank = 'order' WHERE name IN ('Butterflies', 'Caterpillars');
UPDATE insect_types SET taxon_key = 'D2P', taxon_name = 'Diptera', taxon_rank = 'order' WHERE name = 'Flies';
UPDATE insect_types SET taxon_key = 'C2L', taxon_name = 'Coleoptera', taxon_rank = 'order' WHERE name = 'Beetles';
UPDATE insect_types SET taxon_key = 'CLRKP', taxon_name = 'Formicidae', taxon_rank = 'family' WHERE name = 'Ants';
UPDATE insect_types SET taxon_key = 'HYM', taxon_name = 'Hymenoptera', taxon_rank = 'order' WHERE name = 'Wasps';
UPDATE insect_types SET taxon_key = 'RN', taxon_name = 'Araneae', taxon_rank = 'order' WHERE name = 'Spiders';
UPDATE insect_types SET taxon_key = 'BXVWV', taxon_name = 'Hemiptera', taxon_rank = 'order' WHERE name = 'Bugs';
UPDATE insect_types SET taxon_key = 'CJBKK', taxon_name = 'Orthoptera', taxon_rank = 'order' WHERE name = 'Grasshoppers';
UPDATE insect_types SET taxon_key = 'B6LCL', taxon_name = 'Odonata', taxon_rank = 'order' WHERE name = 'Dragonflies';

-- Taps made before this migration get their button's taxon too.
UPDATE sightings SET
  taxon_key = (SELECT taxon_key FROM insect_types t WHERE t.name = sightings.insect_name),
  taxon_name = (SELECT taxon_name FROM insect_types t WHERE t.name = sightings.insect_name),
  taxon_rank = (SELECT taxon_rank FROM insect_types t WHERE t.name = sightings.insect_name),
  checklist_key = CASE WHEN EXISTS (SELECT 1 FROM insect_types t WHERE t.name = sightings.insect_name AND t.taxon_key IS NOT NULL)
    THEN '7ddf754f-d193-4cc9-b351-99906754a03b' END
WHERE taxon_key IS NULL;
