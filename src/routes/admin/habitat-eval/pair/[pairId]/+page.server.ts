import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	getMyLabels,
	getMyPairLabels,
	getPair,
	listFeatures,
	nextUnlabelledPair,
	requireAdmin,
	savePair
} from '$lib/server/db/habitatEval';
import { ALIGNMENT_VALUES, isChange, type Alignment } from '$lib/habitatEval';

function parseId(raw: string): number {
	const id = Number(raw);
	if (!Number.isInteger(id)) throw error(404, 'Not found');
	return id;
}

export const load: PageServerLoad = async ({ locals, platform, params, url }) => {
	if (!locals.user) throw redirect(303, `/auth/login?next=${encodeURIComponent(url.pathname)}`);
	const { db, userId } = await requireAdmin(locals, platform);
	const pair = await getPair(db, parseId(params.pairId));
	if (!pair) throw error(404, 'Pair not found');
	const [features, labels, photoLabels] = await Promise.all([
		listFeatures(db, { activeOnly: true }),
		getMyPairLabels(db, pair.id, userId),
		getMyLabels(db, [pair.from_media_id, pair.to_media_id], userId)
	]);
	return { pair, features, labels, photoLabels };
};

export const actions: Actions = {
	save: async ({ locals, platform, params, request }) => {
		const { db, userId } = await requireAdmin(locals, platform);
		const pairId = parseId(params.pairId);
		const form = await request.formData();
		const features = await listFeatures(db, { activeOnly: true });

		const alignmentRaw = form.get('alignment');
		const alignment = ALIGNMENT_VALUES.includes(alignmentRaw as Alignment) ? (alignmentRaw as Alignment) : null;
		const labels = features.flatMap((f) => {
			const v = form.get(`change.${f.id}`);
			return isChange(v) ? [{ featureId: f.id, revision: f.revision, change: v }] : [];
		});
		// A pair too misaligned to compare needn't have per-feature changes.
		if (alignment !== 'not_comparable' && labels.length < features.length) {
			return fail(400, { error: `Set a change for all ${features.length} features (or mark them uncertain).` });
		}
		if (!alignment) return fail(400, { error: 'Set the alignment first.' });

		await savePair(db, { pairId, userId, alignment, labels });

		if (form.get('then') !== 'next') return { saved: true };
		const next = await nextUnlabelledPair(db, userId, pairId);
		throw redirect(303, next ? `/admin/habitat-eval/pair/${next}` : '/admin/habitat-eval');
	}
};
