// What a model is asked about one eval photo, and how its answer is checked.
// Shared by scripts/eval-run.ts, which runs under plain Node (hence the .ts
// import extension), and the admin run report. Every provider gets the same
// text; only how the JSON shape is enforced differs (a schema for Claude,
// JSON mode plus the Output section for DeepSeek).
//
// The instructions follow the labelling rubric (habitat_eval_labelling_rubric.md
// in the docs repo) and the feature definitions reviewers see on each row, so
// the model gets the same information a reviewer does. Change either and bump
// PROMPT_VERSION, or runs made before and after can't be compared.

import { PRESENCE_VALUES, conditionOptions, type EvalFeature, type Presence } from './habitatEval.ts';

export const PROMPT_VERSION = 'image-v1';

export interface FeaturePrediction {
	/** What the model saw and where in the frame, or why it's absent. */
	evidence: string;
	presence: Presence;
	/** Only for present features that have conditions; 'unclear' when the model couldn't judge it. */
	condition: string | null;
}

export interface ImagePrediction {
	/** One sentence on what the photo shows. */
	scene: string;
	features: Record<string, FeaturePrediction>;
}

/** The feature list as sent to the model, frozen into eval_runs.taxonomy_snapshot. */
export type SnapshotFeature = Pick<EvalFeature, 'id' | 'label' | 'group_name' | 'definition' | 'revision' | 'conditions'>;

export const snapshotFeatures = (features: EvalFeature[]): SnapshotFeature[] =>
	features.map(({ id, label, group_name, definition, revision, conditions }) => ({
		id,
		label,
		group_name,
		definition,
		revision,
		conditions
	}));

export function parseSnapshot(json: string): SnapshotFeature[] {
	try {
		const arr = JSON.parse(json);
		return Array.isArray(arr) ? arr : [];
	} catch {
		return [];
	}
}

/**
 * What the model labels from: the photo itself (PROMPT_VERSION), or a written
 * description of it made earlier by a vision model (TEXT_PROMPT_VERSION; see
 * habitatEvalDescribe.ts). Only the lines about what the model looks at
 * differ; the rules, scales and features are shared, so the two stay
 * comparable.
 */
export type LabelSource = 'photo' | 'description';

export const TEXT_PROMPT_VERSION = 'text-v1';

export function buildSystemPrompt(features: SnapshotFeature[], source: LabelSource = 'photo'): string {
	const list = features
		.map((f) => {
			const conditions = conditionOptions(f)
				.map((c) => `${c.id} = ${c.label}`)
				.join('; ');
			return `- ${f.id} (${f.label}): ${f.definition}\n  condition: ${conditions || 'none, always null'}`;
		})
		.join('\n');

	const fromPhoto = source === 'photo';
	const intro = fromPhoto
		? 'You label photos for a habitat-monitoring evaluation set. Each photo shows a patch of urban green space, such as a garden bed, lawn, verge or meadow, taken by hand or by a fixed camera. For every feature listed below, say whether this photo shows it.'
		: "You label photos for a habitat-monitoring evaluation set, but you don't see the photo. You get a description of it, written by another model that was asked to list everything visible. Each photo shows a patch of urban green space, such as a garden bed, lawn, verge or meadow, taken by hand or by a fixed camera. For every feature listed below, say whether the photo shows it, judging from the description alone.";
	const looking = fromPhoto
		? `1. Label what this photo shows. Don't use what you might guess about the site, the season or the weather.
2. Judge the whole frame, edges included.`
		: `1. Label what the description says the photo shows. Don't add what it doesn't say, and don't use what you might guess about the site, the season or the weather.
2. Use the whole description, background included.`;
	const presence = fromPhoto
		? `   - present: the photo shows it.
   - absent: the photo shows where it would be, and it isn't there.
   - unknown: the photo shows the area but you can't decide, for example grass and grass-like herbs you can't tell apart at that distance.
   - not_assessable: the photo can't answer the question at all, for example the place the feature would be is blurred, dark or out of frame.`
		: `   - present: the description says it is there.
   - absent: the description covers where it would be, and it isn't there. An empty list in the description means the describer looked and saw none.
   - unknown: the description covers the area but is too vague to decide, for example "low green plants" when the question is grass.
   - not_assessable: the description says that part of the photo can't be seen, for example it is blurred, dark or out of frame.`;
	const sizes = fromPhoto
		? '6. For heights, use things of known size in the frame, such as a shoe, a brick or a pot.'
		: '6. For heights, sizes and counts, use the numbers the description gives.';
	const evidence = fromPhoto
		? '7. evidence: one short sentence saying what you saw and where in the frame (for example "a stick lying across the lower left"), or why you chose absent, unknown or not_assessable.'
		: '7. evidence: one short sentence quoting or paraphrasing the part of the description you relied on, or why you chose absent, unknown or not_assessable.';

	return `${intro}

Rules
${looking}
3. Features overlap. A meadow photo can have long grass, herbaceous plants and open flowers all present.
4. presence is one of:
${presence}
5. condition: give one only when the feature is present and has conditions; otherwise null. When it's present but you can't judge its condition, use "unclear". Don't guess.
${sizes}
${evidence}
8. scene: one sentence describing what the photo shows.
9. A grey plastic box on a pole is the SPAIA insect monitor. It isn't a nesting aid.

Condition scales
- Greenness (the four vegetation features): the share of that kind of plant material in the frame that is green. Yellow, straw and autumn colours count as not green.
- Flower count: count open flowers in the frame. A flower head, umbel or spike counts as one. Clover and dandelions in a lawn count.
- Bare soil: a trodden path or a newly turned bed counts as an open area, not patches.

Features
${list}

Output
Return one JSON object and nothing else, with an entry for every feature id above:
{"scene": "…", "features": {"${features[0]?.id ?? 'feature_id'}": {"evidence": "…", "presence": "present", "condition": "…"}, …}}`;
}

/** JSON schema for structured output: every feature is required, with a condition enum of its own. */
export function predictionSchema(features: SnapshotFeature[]): Record<string, unknown> {
	const featureSchema = (f: SnapshotFeature) => ({
		type: 'object',
		properties: {
			evidence: { type: 'string' },
			presence: { type: 'string', enum: [...PRESENCE_VALUES] },
			condition: f.conditions.length
				? { anyOf: [{ type: 'string', enum: conditionOptions(f).map((c) => c.id) }, { type: 'null' }] }
				: { type: 'null' }
		},
		required: ['evidence', 'presence', 'condition'],
		additionalProperties: false
	});
	return {
		type: 'object',
		properties: {
			scene: { type: 'string' },
			features: {
				type: 'object',
				properties: Object.fromEntries(features.map((f) => [f.id, featureSchema(f)])),
				required: features.map((f) => f.id),
				additionalProperties: false
			}
		},
		required: ['scene', 'features'],
		additionalProperties: false
	};
}

/**
 * Checks a model's answer against the feature list and normalises it: a
 * condition is kept only on present features that have conditions, and a
 * present feature with no condition becomes 'unclear', as a reviewer's would.
 * Returns an error string when the answer can't be used.
 */
export function parsePrediction(features: SnapshotFeature[], raw: unknown): ImagePrediction | string {
	if (typeof raw !== 'object' || raw === null) return 'Answer is not an object.';
	const { scene, features: given } = raw as { scene?: unknown; features?: unknown };
	if (typeof given !== 'object' || given === null) return 'Answer has no features object.';

	const out: Record<string, FeaturePrediction> = {};
	for (const f of features) {
		const p = (given as Record<string, unknown>)[f.id] as Partial<FeaturePrediction> | undefined;
		if (!p || !PRESENCE_VALUES.includes(p.presence as Presence)) return `No valid presence for ${f.id}.`;
		const options = conditionOptions(f).map((c) => c.id);
		let condition: string | null = null;
		if (p.presence === 'present' && options.length) {
			condition = typeof p.condition === 'string' && options.includes(p.condition) ? p.condition : 'unclear';
		}
		out[f.id] = {
			evidence: typeof p.evidence === 'string' ? p.evidence : '',
			presence: p.presence as Presence,
			condition
		};
	}
	return { scene: typeof scene === 'string' ? scene : '', features: out };
}
