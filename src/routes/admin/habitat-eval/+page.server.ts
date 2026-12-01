import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	generateConsecutivePairs,
	getOverview,
	importSessionPhotos,
	listFeatures,
	listRuns,
	nextUnlabelledItem,
	nextUnlabelledPair,
	requireAdmin,
	setSpotSplit
} from '$lib/server/db/habitatEval';
import { SPLIT_VALUES, type Split } from '$lib/habitatEval';

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/habitat-eval');
	const { db, userId } = await requireAdmin(locals, platform);
	const [overview, features, runs] = await Promise.all([
		getOverview(db, userId),
		listFeatures(db, { activeOnly: true }),
		listRuns(db)
	]);
	return {
		...overview,
		featureCount: features.length,
		// SQLite's datetime('now') is UTC without a zone marker.
		runs: runs.map((r) => {
			const majorityOf = (JSON.parse(r.settings) as { majority_of?: string[] }).majority_of?.length;
			return {
				...r,
				created_at: `${r.created_at.replace(' ', 'T')}Z`,
				// A majority run's notes list every run id; the count is enough here.
				note: majorityOf ? `majority of ${majorityOf} runs` : r.notes
			};
		})
	};
};

export const actions: Actions = {
	import: async ({ locals, platform }) => {
		const { db } = await requireAdmin(locals, platform);
		const added = await importSessionPhotos(db);
		return { message: `Enrolled ${added} new photo${added === 1 ? '' : 's'}.` };
	},

	pairs: async ({ locals, platform }) => {
		const { db } = await requireAdmin(locals, platform);
		const added = await generateConsecutivePairs(db);
		return { message: `Added ${added} new pair${added === 1 ? '' : 's'}.` };
	},

	split: async ({ locals, platform, request }) => {
		const { db } = await requireAdmin(locals, platform);
		const form = await request.formData();
		const spotId = Number(form.get('spot_id'));
		const split = form.get('split');
		if (!Number.isInteger(spotId) || !SPLIT_VALUES.includes(split as Split)) return fail(400, { message: 'Bad split' });
		await setSpotSplit(db, spotId, split as Split);
		return {};
	},

	nextPhoto: async ({ locals, platform }) => {
		const { db, userId } = await requireAdmin(locals, platform);
		const next = await nextUnlabelledItem(db, userId);
		if (!next) return { message: 'Every included photo is labelled.' };
		throw redirect(303, `/admin/habitat-eval/photo/${next}`);
	},

	nextPair: async ({ locals, platform }) => {
		const { db, userId } = await requireAdmin(locals, platform);
		const next = await nextUnlabelledPair(db, userId);
		if (!next) return { message: 'Every pair is labelled.' };
		throw redirect(303, `/admin/habitat-eval/pair/${next}`);
	}
};
