// Compares the taxon the software recorded with the one it should have.

import type { Taxon } from '../../../src/lib/voice/resolve';

/**
 * kept      the same taxon
 * broader   right, but less exact: Diptera for a hoverfly
 * narrower  more exact than what was said: a species for "a hoverfly"
 * wrong     another branch of the tree
 * missing   nothing recorded
 */
export type Verdict = 'kept' | 'broader' | 'narrower' | 'wrong' | 'missing';
export const VERDICTS: Verdict[] = ['kept', 'broader', 'narrower', 'wrong', 'missing'];

type Named = Pick<Taxon, 'key' | 'name' | 'rank' | 'classification'>;

const contains = (outer: Named, inner: Named) =>
	inner.classification.some((c) => c.name === outer.name && c.rank === outer.rank);

/** `expected` null means the words named no animal, so recording nothing is right. */
export function judge(expected: Named | null, got: Named | null): Verdict {
	if (!expected) return got ? 'wrong' : 'kept';
	if (!got) return 'missing';
	if (got.key === expected.key) return 'kept';
	if (contains(got, expected)) return 'broader';
	if (contains(expected, got)) return 'narrower';
	return 'wrong';
}
