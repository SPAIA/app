// Shared types for the habitat-feature evaluation set (/admin/habitat-eval).
// The vocabulary itself lives in the eval_features table so it can be edited;
// only the fixed enums from the experiment design are hard-coded here.

export const PRESENCE_VALUES = ['present', 'absent', 'unknown', 'not_assessable'] as const;
export type Presence = (typeof PRESENCE_VALUES)[number];

export const CHANGE_VALUES = ['appeared', 'disappeared', 'increased', 'decreased', 'unchanged', 'uncertain'] as const;
export type ChangeType = (typeof CHANGE_VALUES)[number];

export const QUALITY_FLAGS = [
	{ id: 'blur', label: 'Blur' },
	{ id: 'glare', label: 'Glare / hard shadow' },
	{ id: 'rain_on_lens', label: 'Rain on lens' },
	{ id: 'occlusion', label: 'Occlusion' },
	{ id: 'exposure', label: 'Exposure / white balance' },
	{ id: 'framing', label: 'Different framing' }
] as const;
export type QualityFlag = (typeof QUALITY_FLAGS)[number]['id'];

export const ALIGNMENT_VALUES = ['aligned', 'shifted', 'not_comparable'] as const;
export type Alignment = (typeof ALIGNMENT_VALUES)[number];

export const SPLIT_VALUES = ['unassigned', 'dev', 'test'] as const;
export type Split = (typeof SPLIT_VALUES)[number];

export const VIEWPOINT_VALUES = ['handheld', 'fixed'] as const;
export type Viewpoint = (typeof VIEWPOINT_VALUES)[number];

export type PairKind = 'consecutive' | 'control_identical' | 'manual';

/** A visible state a present feature can be in, e.g. grass that's mostly brown. */
export interface FeatureCondition {
	id: string;
	label: string;
}

export interface EvalFeature {
	id: string;
	label: string;
	group_name: string;
	definition: string;
	sort_order: number;
	active: number;
	revision: number;
	/** Empty for presence-only features. */
	conditions: FeatureCondition[];
}

/** Offered after every feature's own conditions, like 'unknown' is for presence. */
export const CONDITION_UNCLEAR: FeatureCondition = { id: 'unclear', label: 'Unclear' };

/** The choices a reviewer gets once a feature is marked present; empty when it has no conditions. */
export function conditionOptions(f: Pick<EvalFeature, 'conditions'>): FeatureCondition[] {
	return f.conditions.length ? [...f.conditions, CONDITION_UNCLEAR] : [];
}

export function isCondition(f: Pick<EvalFeature, 'conditions'>, v: unknown): v is string {
	return conditionOptions(f).some((c) => c.id === v);
}

export function parseConditions(json: string | null): FeatureCondition[] {
	try {
		const arr = JSON.parse(json ?? '[]');
		return Array.isArray(arr)
			? arr.filter((c): c is FeatureCondition => typeof c?.id === 'string' && typeof c?.label === 'string')
			: [];
	} catch {
		return [];
	}
}

const CONDITION_ID = /^[a-z][a-z0-9_]*$/;

/**
 * The feature editor's condition field: one per line, "id: Label". The label
 * is optional and defaults to the id with spaces. Returns an error string for
 * anything that would make labels ambiguous.
 */
export function parseConditionList(text: string): FeatureCondition[] | string {
	const out: FeatureCondition[] = [];
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		const colon = line.indexOf(':');
		const id = (colon === -1 ? line : line.slice(0, colon)).trim();
		const label = (colon === -1 ? '' : line.slice(colon + 1)).trim() || id.replaceAll('_', ' ');
		if (!CONDITION_ID.test(id)) return `Condition id “${id}” must be lower_snake_case, starting with a letter.`;
		if (id === CONDITION_UNCLEAR.id) return '“unclear” is always offered; leave it out of the list.';
		if (out.some((c) => c.id === id)) return `Condition “${id}” is listed twice.`;
		out.push({ id, label });
	}
	if (out.length === 1) return 'Give at least two conditions, or none.';
	if (out.length > 8) return 'Keep it to 8 conditions or fewer.';
	return out;
}

export const formatConditionList = (conditions: FeatureCondition[]) =>
	conditions.map((c) => `${c.id}: ${c.label}`).join('\n');

export const conditionLabel = (f: Pick<EvalFeature, 'conditions'>, id: string | null | undefined) =>
	conditionOptions(f).find((c) => c.id === id)?.label ?? id ?? undefined;

/**
 * Whether a reviewer has labelled every active feature of a photo under its
 * current definition, with a condition where one is due: the same rule as the
 * labelling queue (ITEM_LABELLED_SQL in $lib/server/db/habitatEval).
 */
export function isFullyLabelled(
	features: Pick<EvalFeature, 'id' | 'revision' | 'conditions'>[],
	labels: { feature_id: string; feature_revision: number; presence: Presence; condition: string | null }[]
): boolean {
	return features.every((f) => {
		const l = labels.find((x) => x.feature_id === f.id);
		if (!l || l.feature_revision !== f.revision) return false;
		return l.presence !== 'present' || !f.conditions.length || isCondition(f, l.condition);
	});
}

export const isPresence = (v: unknown): v is Presence => PRESENCE_VALUES.includes(v as Presence);
export const isChange = (v: unknown): v is ChangeType => CHANGE_VALUES.includes(v as ChangeType);

/**
 * The change a reviewer would most likely record for a pair, derived from
 * their own per-photo presence labels. Presence alone can only settle
 * appeared/disappeared/unchanged-absent; when the feature is present in both
 * it returns null, because increased/decreased/unchanged needs someone to
 * look at both photos. Only a pre-fill — the reviewer confirms every value.
 */
export function suggestChange(
	from: Presence | undefined,
	to: Presence | undefined,
	kind: PairKind
): ChangeType | null {
	if (kind === 'control_identical') return 'unchanged';
	if (!from || !to) return null;
	if (from === 'unknown' || from === 'not_assessable' || to === 'unknown' || to === 'not_assessable') {
		return 'uncertain';
	}
	if (from === 'absent' && to === 'present') return 'appeared';
	if (from === 'present' && to === 'absent') return 'disappeared';
	if (from === 'absent' && to === 'absent') return 'unchanged';
	return null;
}

export function parseQualityFlags(json: string | null): QualityFlag[] {
	try {
		const arr = JSON.parse(json ?? '[]');
		return Array.isArray(arr) ? arr.filter((f) => QUALITY_FLAGS.some((q) => q.id === f)) : [];
	} catch {
		return [];
	}
}

/** "2026-09-06 08:54" in UTC — fixed-width and unambiguous for comparing captures side by side. */
export function formatCapturedAt(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 16).replace('T', ' ');
}

export const mediaUrl = (mediaId: string) => `/api/media/${mediaId}`;

/**
 * The labelling rubric for the current taxonomy, exported from its Claude Doc
 * (https://claude.ai/artifact/VMTvsqktUs245Vpo15soE5). Re-export and bump the
 * file name when the taxonomy changes, so an old link never shows new rules.
 */
export const RUBRIC_PDF_URL = '/docs/habitat-eval-rubric-v0.3.pdf';
