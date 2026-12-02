import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import {
	addControlPair,
	getItem,
	getMyLabels,
	listFeatures,
	nextUnlabelledItem,
	requireAdmin,
	saveItem
} from '$lib/server/db/habitatEval';
import {
	QUALITY_FLAGS,
	VIEWPOINT_VALUES,
	isCondition,
	isFullyLabelled,
	isPresence,
	parseQualityFlags,
	type QualityFlag,
	type Viewpoint
} from '$lib/habitatEval';
import { parseDescription } from '$lib/habitatEvalDescribe';
import { listMediaDescriptions } from '$lib/server/db/mediaDescriptions';

export const load: PageServerLoad = async ({ locals, platform, params, url }) => {
	if (!locals.user) throw redirect(303, `/auth/login?next=${encodeURIComponent(url.pathname)}`);
	const { db, userId } = await requireAdmin(locals, platform);
	const item = await getItem(db, params.mediaId);
	if (!item) throw error(404, 'Photo is not in the eval set');
	const [features, labels, described] = await Promise.all([
		listFeatures(db, { activeOnly: true }),
		getMyLabels(db, [item.media_id], userId),
		// Null when the table isn't there yet (migration 0045 not applied).
		listMediaDescriptions(db, item.media_id).catch(() => null)
	]);
	// Model descriptions stay off the page until the photo is labelled, so they
	// can't steer the labels. An excluded photo has nothing left to steer.
	const descriptionsHidden = !!item.included && !isFullyLabelled(features, labels);
	const descriptions = descriptionsHidden
		? []
		: (described ?? []).flatMap((row) => {
				const parsed = parseDescription(JSON.parse(row.description!));
				return typeof parsed === 'string'
					? []
					: [{ id: row.id, prompt_version: row.prompt_version, provider: row.provider, model: row.model, run_id: row.run_id, created_at: row.created_at, description: parsed }];
			});
	return {
		item,
		qualityFlags: parseQualityFlags(item.quality_flags),
		features,
		labels,
		descriptions,
		descriptionsHidden,
		descriptionCount: described?.length ?? null
	};
};

export const actions: Actions = {
	save: async ({ locals, platform, params, request }) => {
		const { db, userId } = await requireAdmin(locals, platform);
		const form = await request.formData();
		const features = await listFeatures(db, { activeOnly: true });

		const labels = features.flatMap((f) => {
			const v = form.get(`presence.${f.id}`);
			if (!isPresence(v)) return [];
			const c = form.get(`condition.${f.id}`);
			return [{ featureId: f.id, revision: f.revision, presence: v, condition: isCondition(f, c) ? c : null }];
		});
		const included = form.get('included') === 'on';
		// An excluded photo needn't be labelled; an included one must be fully labelled.
		if (included && labels.length < features.length) {
			return fail(400, { error: `Label all ${features.length} features (or mark them unknown) before saving.` });
		}
		const missingCondition = included
			? features.find((f) => f.conditions.length && labels.some((l) => l.featureId === f.id && l.presence === 'present' && !l.condition))
			: undefined;
		if (missingCondition) {
			return fail(400, { error: `${missingCondition.label} is present — pick its condition (or “Unclear”).` });
		}
		const viewpoint = form.get('viewpoint');
		const qualityFlags = form
			.getAll('quality_flags')
			.filter((f): f is QualityFlag => QUALITY_FLAGS.some((q) => q.id === f));

		await saveItem(db, {
			mediaId: params.mediaId,
			userId,
			included,
			viewpoint: VIEWPOINT_VALUES.includes(viewpoint as Viewpoint) ? (viewpoint as Viewpoint) : 'handheld',
			qualityFlags,
			notes: String(form.get('notes') ?? '').trim() || null,
			labels
		});

		if (form.get('then') !== 'next') return { saved: true };
		const next = await nextUnlabelledItem(db, userId, params.mediaId);
		throw redirect(303, next ? `/admin/habitat-eval/photo/${next}` : '/admin/habitat-eval');
	},

	control: async ({ locals, platform, params }) => {
		const { db } = await requireAdmin(locals, platform);
		const pairId = await addControlPair(db, params.mediaId);
		if (!pairId) throw error(404, 'Photo is not in the eval set');
		throw redirect(303, `/admin/habitat-eval/pair/${pairId}`);
	}
};
