// The comparison table: for each variant, how its records were judged, split
// by whether the Berlin list covers the name.

import berlin from '../data/berlin.json';
import { itemById, type Lang } from '../data/items';
import type { Taxon } from '../../../src/lib/voice/resolve';
import { judge, VERDICTS, type Verdict } from './score';
import { variantsFor } from './variants';

export type Slice = 'listed' | 'unlisted' | 'photo';
export type Tally = Record<Verdict, number> & { total: number };

const onList = new Set(berlin.species.map((s) => s.name));

export function sliceOf(item: string): Slice {
	const i = itemById.get(item)!;
	if (i.kind === 'photo') return 'photo';
	return onList.has(i.taxon) ? 'listed' : 'unlisted';
}

const empty = (): Tally => ({ ...(Object.fromEntries(VERDICTS.map((v) => [v, 0])) as Record<Verdict, number>), total: 0 });

/**
 * Only recordings that every variant has an answer for are counted, so each
 * row of the table is about the same recordings. For all languages together
 * (`lang` null), that leaves out the variants that only work in one.
 */
export function report(
	lang: Lang | null,
	answers: { id: string; lang: Lang; item: string; skipped: number; scored: boolean; reference: Taxon | null }[],
	results: { answer_id: string; variant: string; taxon: Taxon | null; error: string | null }[]
) {
	const byAnswer = new Map<string, Map<string, (typeof results)[number]>>();
	for (const r of results) {
		if (!byAnswer.has(r.answer_id)) byAnswer.set(r.answer_id, new Map());
		byAnswer.get(r.answer_id)!.set(r.variant, r);
	}
	const variants = variantsFor(lang);
	const rows = variants.map((v) => ({ variant: v.id, listed: empty(), unlisted: empty(), photo: empty() }));
	let compared = 0;
	let waiting = 0;
	for (const a of answers) {
		if (a.skipped || !a.scored || (lang && a.lang !== lang)) continue;
		const mine = byAnswer.get(a.id);
		if (!mine || !variants.every((v) => mine.has(v.id) && !mine.get(v.id)!.error)) {
			waiting++;
			continue;
		}
		compared++;
		for (const row of rows) {
			const tally = row[sliceOf(a.item)];
			tally[judge(a.reference, mine.get(row.variant)!.taxon)]++;
			tally.total++;
		}
	}
	return { rows, compared, waiting };
}
