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

export interface EvalFeature {
	id: string;
	label: string;
	group_name: string;
	definition: string;
	sort_order: number;
	active: number;
	revision: number;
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
