// Describe once, score many times. A vision model writes a structured
// description of everything visible in a photo, without our rubric. Scoring
// the rubric is then a text-only step (buildSystemPrompt(..., 'description')
// in habitatEvalModel.ts), cheap enough to re-run whenever the rubric changes.
// The descriptions are also an archive to search when a new question comes up.
//
// The prompt is meant to be iterated on. Edit it, bump
// DESCRIBE_PROMPT_VERSION, and run `npm run eval:run -- --remote --describe`.
// Every scored run records the version that made its descriptions.
//
// Shared with scripts/eval-run.ts, which runs under plain Node.

// v2 (1 Dec 2026): background things listed as items (v1 lost hedges and
// shrubs in a background sentence); numbers for small things; mulch kept
// apart from bare soil; sward evenness for grass; why for unsure items.
export const DESCRIBE_PROMPT_VERSION = 'describe-v2';

/** Sections that are lists of things seen. An empty list means "looked, saw none". */
export const DESCRIPTION_LISTS = [
	'ground_cover',
	'plants',
	'dead_material',
	'stones',
	'water',
	'built',
	'animals',
	'management'
] as const;
export type DescriptionList = (typeof DESCRIPTION_LISTS)[number];

export interface Description extends Record<DescriptionList, Record<string, unknown>[]> {
	view: Record<string, unknown>;
	scene: string;
	background: string;
	unclear: string[];
}

export function buildDescribePrompt(): string {
	return `You describe photos of small urban green spaces for a long-term record of habitat for small creatures: insects, spiders and other invertebrates. Each photo is one visit to a spot, taken by hand or by a fixed camera. People and other models will read your description later and judge the habitat from your words alone, without seeing the photo. Some of the questions they will ask haven't been thought of yet, so record everything you can see, not only what seems important.

How to describe
1. Describe only what is visible in this photo. Don't guess what is outside the frame, what the place is like at other times, or why something looks as it does. "Brown, dry grass" is a description; "drought-stressed grass" is a guess about the cause.
2. Scan the whole frame, edges and corners included. Small things matter: a single stick, one stone, a few fallen leaves, one flower, a spider's web.
3. The patch is the ground and plants in the foreground, within a few metres of the camera. The background is everything beyond it, such as hedges, trees, buildings and roads. List background things too, in the same sections as everything else, with where set to "background". Hedges, shrubs and trees in the background belong under plants.
4. Say where each thing is, using these positions: top left, top, top right, left, centre, right, bottom left, bottom, bottom right, whole frame, background.
5. Give amounts as numbers, not words like "a few" or "many": a count for things you can count (exact up to about 30, then roughly), sizes and heights in centimetres, shares of the frame in percent rounded to the nearest 5. Small things need numbers most: how many sticks, leaves or stones, and how big. Judge scale from objects of known size in the frame, such as a shoe, a brick, a paving slab or the monitor box, and say which one you used.
6. When you can't tell what something is, describe how it looks and list it under unclear. Don't force a name on it.
7. Name plants only as precisely as you are sure of: "grass", "dandelion", "Rudbeckia" or "broad-leaved herb". Give a confidence (high, medium or low) for each thing you list. For anything below high, say in why what you saw that makes you think so.
8. A grey or white plastic box on a pole is the SPAIA insect monitor. List it under built.
9. Every section must be present. An empty list means you looked and saw none, so use one rather than leaving a section out.

Sections
- view: how the photo was taken.
  kind: "close-up of the ground" (looking down, under about 1 m across), "patch from standing height" (about 1 to 4 m across) or "wide view" (more than 4 m across, or mostly background).
  frame_width_m: how wide the ground is across the bottom of the frame, in metres.
  scale_reference: the object you judged scale from, or null.
  quality: what limits what can be seen (blur, darkness, glare, hard shadow, overexposure, something covering the lens, a photo of a screen), or "good".
- scene: two sentences on what the place is and what dominates the patch.
- ground_cover: what covers the ground of the patch, one entry per surface, with shares adding up to about 100. Ground hidden under tall plants counts as those plants. Keep these surfaces apart:
  bare soil: mineral soil or sand you can see, with nothing on it.
  mulch: bark, wood chips, compost or straw spread over the ground. Mulch isn't bare soil, even where it's thin.
  fallen leaves: dead leaves lying on the ground.
  Other surfaces include short grass, long grass, broad-leaved plants, moss, gravel, paving, stone and water; name anything else.
  When a surface is broken into separate patches, give patches (how many) and patch_size_cm (a typical patch's width).
- plants: one entry per distinct group of plants, background included.
  kind: grass, herb (a non-woody broad-leaved plant), shrub, hedge, tree, climber, moss, fern or other.
  name: as precise as you are sure of, or null.
  height_cm, where, and extent (a share of the frame or a count).
  colour: green, yellow-green, yellowing, brown, or mixed; for mixed, say roughly what share is still green.
  condition: fresh, wilting, scorched, dry, damaged or eaten.
  flowering: none, buds, open, spent or seed heads; with open_flower_count and flower_colours. Count a flower head, umbel or spike as one.
  cut: whether the group shows signs of cutting, such as cut stem ends, clippings or mowing stripes: "yes", "no" or "unsure".
  sward, for grass only: "even" when the grass is all about one height, as after mowing or grazing; "uneven" when heights vary, with tussocks, long stems or seed heads standing above the rest; null for other plants.
- dead_material: dead plant matter that isn't part of a living plant group: fallen leaves, dead standing stems, seed heads on dead stems, grass clippings, twigs, sticks, branches, logs, stumps and brush piles. One entry per kind and place, with count (or null when there are too many to count), size_cm (a typical piece's length or a leaf's width) and share_percent of the frame (for anything that covers an area).
- stones: loose stones, rocks, rock piles, and stone edging or walls with gaps. Give where, count and size_cm.
- water: open water of any kind: puddle, pond, stream, ditch, birdbath or dish. Give where and extent. Ground that is only wet isn't water; mention it under ground_cover instead.
- built: everything made by people: paving, kerbs, edging, walls, fences, posts, the monitor, pots, signs, nesting aids such as insect hotels, and rubbish. Give where and extent.
- animals: animals or their traces: insects, spiders, webs, snails, slugs, birds, droppings, holes, nests and feeding damage. Give where, count, and why when you aren't sure.
- management: visible signs of what people have done: mowing, cutting back, raking, leaf blowing, weeding, digging, mulching, fresh planting, trampled paths and wheel ruts. Give where.
- background: one or two sentences on what lies beyond the patch. List the things themselves in their sections too.
- unclear: things you could see but not identify, each in a short phrase.

Output
Return one JSON object and nothing else, with every section present:
{"view": {"kind": "…", "frame_width_m": 1.5, "scale_reference": "…", "quality": "good"},
 "scene": "…",
 "ground_cover": [{"surface": "…", "share_percent": 40, "where": "…", "patches": null, "patch_size_cm": null, "notes": "…"}],
 "plants": [{"kind": "…", "name": "…", "height_cm": 20, "where": "…", "extent": "…", "colour": "…", "condition": "…", "flowering": "…", "open_flower_count": 0, "flower_colours": [], "cut": "no", "sward": null, "confidence": "high", "why": null}],
 "dead_material": [{"kind": "…", "where": "…", "count": 3, "size_cm": 20, "share_percent": null, "confidence": "…", "why": null}],
 "stones": [{"kind": "…", "where": "…", "count": 1, "size_cm": 15, "confidence": "…", "why": null}],
 "water": [{"kind": "…", "where": "…", "extent": "…", "confidence": "…", "why": null}],
 "built": [{"kind": "…", "where": "…", "extent": "…", "confidence": "…", "why": null}],
 "animals": [{"kind": "…", "where": "…", "count": 1, "confidence": "…", "why": "…"}],
 "management": [{"sign": "…", "where": "…", "confidence": "…", "why": null}],
 "background": "…",
 "unclear": ["…"]}`;
}

/**
 * Checks a description has every section in the right shape. Returns an
 * error string when it doesn't, so the photo can be asked about again.
 * `unclear` may be left out; it defaults to an empty list.
 */
export function parseDescription(raw: unknown): Description | string {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'Description is not an object.';
	const d = raw as Record<string, unknown>;
	if (typeof d.view !== 'object' || d.view === null || Array.isArray(d.view)) return 'Description has no view section.';
	if (typeof d.scene !== 'string') return 'Description has no scene.';
	if (typeof d.background !== 'string') return 'Description has no background.';
	for (const k of DESCRIPTION_LISTS) {
		const list = d[k];
		if (!Array.isArray(list)) return `Description has no ${k} list.`;
		if (list.some((item) => typeof item !== 'object' || item === null || Array.isArray(item)))
			return `Description's ${k} list holds something other than objects.`;
	}
	const unclear = Array.isArray(d.unclear) ? d.unclear.map(String) : [];
	return { ...(d as unknown as Description), unclear };
}

/** The text the scoring model reads in place of the photo. */
export const descriptionMessage = (d: Description) =>
	`Description of the photo:\n${JSON.stringify(d, null, 1)}\n\nLabel the photo from this description. Return the JSON object.`;
