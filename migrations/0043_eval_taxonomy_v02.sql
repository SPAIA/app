-- Habitat eval taxonomy v0.2. The reasoning and sources for each feature and
-- condition are in the SPAIA docs repo:
-- environmental_context/habitat_eval_labelling_rubric.md
--
-- In short:
--   * Grass splits into short and long at ~7 cm, the sward-height split used
--     by the UK statutory biodiversity metric (grassland condition criterion
--     B). Mowing then shows up as long -> short between two photos.
--   * Vegetation features share one greenness scale: USA-NPN's "what
--     percentage of the plant is green" bins, collapsed from six to three.
--     It replaces the separate brown_dry_vegetation feature.
--   * Open flowers are counted in NPN's log-scale bins, counting a flower
--     head, umbel or spike as one.
--   * Nesting features follow the Xerces Society garden habitat assessment
--     (2019): bare ground, leaf litter, dead stems, dead wood, rock piles,
--     scored there as absent / sparse / abundant.
--
-- Every feature is written in full, so the result doesn't depend on what
-- 0040/0042 or the feature editor left behind. A changed definition bumps
-- the revision, which puts photos labelled under v0.1 back in the queue for
-- that feature; an unchanged one keeps its labels.

INSERT INTO eval_features (id, label, group_name, definition, sort_order, conditions, active) VALUES
  ('grass_short', 'Short grass', 'vegetation',
   'Grass or grass-like plants cut or grazed short: a fairly even, low sward, roughly under 7 cm (below ankle height).',
   10, '[{"id":"green","label":"Green (75%+ green)"},{"id":"mixed","label":"Mixed (25–74% green)"},{"id":"mostly_brown","label":"Mostly brown (under 25% green)"}]', 1),
  ('grass_long', 'Long grass', 'vegetation',
   'Uncut grass or grass-like plants roughly over 7 cm, where individual leaves, stems, tussocks or grass flower heads can be seen.',
   20, '[{"id":"green","label":"Green (75%+ green)"},{"id":"mixed","label":"Mixed (25–74% green)"},{"id":"mostly_brown","label":"Mostly brown (under 25% green)"}]', 1),
  ('herbaceous_vegetation', 'Herbaceous plants', 'vegetation',
   'Non-woody broad-leaved plants (wildflowers, weeds, perennials, vegetables), flowering or not. Not grasses.',
   30, '[{"id":"green","label":"Green (75%+ green)"},{"id":"mixed","label":"Mixed (25–74% green)"},{"id":"mostly_brown","label":"Mostly brown (under 25% green)"}]', 1),
  ('shrub_foliage', 'Shrub foliage', 'vegetation',
   'Leaves on shrubs, hedges, climbers or low trees. Bare woody stems alone don''t count.',
   40, '[{"id":"green","label":"Green (75%+ green)"},{"id":"mixed","label":"Mixed (25–74% green)"},{"id":"mostly_brown","label":"Mostly brown or coloured (under 25% green)"}]', 1),
  ('open_flowers', 'Open flowers', 'flowers',
   'Open, fresh blossoms on any plant, including lawn weeds, shrubs and trees. Count a flower head, umbel or spike as one. Not buds, not wilted or dried flowers.',
   50, '[{"id":"few","label":"1–10"},{"id":"some","label":"11–100"},{"id":"many","label":"More than 100"}]', 1),
  ('dead_stems', 'Dead stems & seed heads', 'nesting',
   'Standing dry stems or seed heads of non-woody plants, e.g. spent flowers left standing.',
   60, '[{"id":"sparse","label":"A few stems"},{"id":"abundant","label":"A stand or clump"}]', 1),
  ('bare_soil', 'Bare soil', 'nesting',
   'Exposed soil, sand or fine gravel with no plants, mulch or paving on it.',
   70, '[{"id":"sparse","label":"Patches within vegetation"},{"id":"abundant","label":"Open area (bed, path, worn ground)"}]', 1),
  ('leaf_litter', 'Leaf litter', 'nesting',
   'Fallen dead leaves lying on the ground.',
   80, '[{"id":"sparse","label":"Scattered leaves"},{"id":"abundant","label":"Continuous layer"}]', 1),
  ('deadwood', 'Dead wood', 'nesting',
   'Dead wood: lying logs or branches, brush piles, stumps or standing dead trees. Not sawn timber, fences or decking.',
   90, '[{"id":"sparse","label":"A few sticks or small pieces"},{"id":"abundant","label":"Log, stump or brush pile"}]', 1),
  ('stones', 'Stones & rock piles', 'nesting',
   'Loose stones, rock piles, dry-stone walls or rock edging with gaps. Not paving or mortared walls.',
   100, '[]', 1),
  ('nesting_aid', 'Nesting aid', 'nesting',
   'A man-made nesting aid: insect hotel, bee block, drilled wood or bundled stems.',
   110, '[]', 1),
  ('paved_surface', 'Paved surface', 'surface',
   'Sealed surface: paving, asphalt, concrete, decking or artificial turf.',
   120, '[]', 1)
ON CONFLICT(id) DO UPDATE SET
  revision = eval_features.revision + (eval_features.definition != excluded.definition),
  label = excluded.label,
  group_name = excluded.group_name,
  definition = excluded.definition,
  sort_order = excluded.sort_order,
  conditions = excluded.conditions,
  active = 1,
  updated_at = datetime('now');

-- grass is replaced by grass_short and grass_long; brown_dry_vegetation by
-- the greenness condition on each vegetation feature. Their labels stay.
UPDATE eval_features SET active = 0, updated_at = datetime('now') WHERE id IN ('grass', 'brown_dry_vegetation');
