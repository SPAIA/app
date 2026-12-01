-- Habitat eval taxonomy v0.3: adds water. v0.2 left it out for lack of
-- examples; it's back because pollinators drink from it, and a puddle that
-- comes and goes with the rain is exactly the kind of change the pair labels
-- need to tell apart from habitat change. Rubric:
-- environmental_context/habitat_eval_labelling_rubric.md (SPAIA docs repo).

INSERT INTO eval_features (id, label, group_name, definition, sort_order, conditions, active) VALUES
  ('water', 'Water', 'water',
   'Open water in the frame: pond, stream, ditch, birdbath, water dish or puddle. Not surfaces that are only wet.',
   130, '[{"id":"temporary","label":"Temporary (puddle)"},{"id":"permanent","label":"Permanent (pond, stream, birdbath, dish)"}]', 1)
ON CONFLICT(id) DO UPDATE SET
  revision = eval_features.revision + (eval_features.definition != excluded.definition),
  label = excluded.label,
  group_name = excluded.group_name,
  definition = excluded.definition,
  sort_order = excluded.sort_order,
  conditions = excluded.conditions,
  active = 1,
  updated_at = datetime('now');

-- The one reviewer so far confirmed on 30 Nov 2026 that none of the photos
-- they had labelled show water, so record that rather than send every photo
-- back through the queue for one feature. Applies only to photos already
-- labelled when this runs; anything labelled later gets water asked as usual.
INSERT OR IGNORE INTO eval_labels (media_id, feature_id, feature_revision, labeler_id, presence)
SELECT DISTINCT l.media_id, 'water', f.revision, l.labeler_id, 'absent'
FROM eval_labels l JOIN eval_features f ON f.id = 'water';
