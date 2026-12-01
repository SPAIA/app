import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	countPhotosResavedSince,
	getRun,
	getRunLabels,
	getRunPredictions,
	requireAdmin
} from '$lib/server/db/habitatEval';
import { parseSnapshot, type ImagePrediction } from '$lib/habitatEvalModel';
import { scoreRun, type Disagreement, type DisagreementKind } from '$lib/habitatEvalScore';

const KIND_ORDER: DisagreementKind[] = ['missed', 'extra', 'condition', 'undecided'];

export const load: PageServerLoad = async ({ locals, platform, params, url }) => {
	if (!locals.user) throw redirect(303, `/auth/login?next=${encodeURIComponent(url.pathname)}`);
	const { db, userId } = await requireAdmin(locals, platform);
	const run = await getRun(db, params.runId);
	if (!run) throw error(404, 'No such run');

	const [rows, labels, resaved] = await Promise.all([
		getRunPredictions(db, run.id),
		getRunLabels(db, run.id, userId),
		countPhotosResavedSince(db, run.id, userId, run.created_at)
	]);
	const features = parseSnapshot(run.taxonomy_snapshot);

	// Photos excluded from the set since the run don't count.
	const predictions = new Map<string, ImagePrediction>();
	for (const r of rows) if (r.parsed && r.included) predictions.set(r.media_id, JSON.parse(r.parsed));
	const score = scoreRun(features, predictions, labels);

	const featureOrder = new Map(features.map((f, i) => [f.id, i]));
	const byPhoto = Map.groupBy(score.disagreements, (d) => d.mediaId);
	const sortDisagreements = (list: Disagreement[]) =>
		list.toSorted(
			(a, b) =>
				KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
				(featureOrder.get(a.featureId) ?? 0) - (featureOrder.get(b.featureId) ?? 0)
		);

	const labelled = new Set(labels.map((l) => l.media_id));
	return {
		run: {
			id: run.id,
			model: run.model,
			provider: run.provider,
			notes: run.notes,
			prompt_version: run.prompt_version,
			// SQLite's datetime('now') is UTC without a zone marker.
			created_at: `${run.created_at.replace(' ', 'T')}Z`,
			settings: JSON.parse(run.settings) as { effort?: string }
		},
		features,
		featureScores: score.features,
		totals: score.totals,
		photosScored: score.photos,
		staleLabels: score.staleLabels,
		predicted: rows.length,
		errors: rows.filter((r) => r.error).map((r) => ({ media_id: r.media_id, error: r.error })),
		// Predictions on photos you haven't labelled stay hidden, so labelling them stays blind.
		hiddenPredictions: rows.filter((r) => r.included && !labelled.has(r.media_id)).length,
		resaved,
		photos: rows
			.filter((r) => byPhoto.has(r.media_id))
			.map((r) => ({
				media_id: r.media_id,
				spot_name: r.spot_name,
				captured_at: r.captured_at,
				scene: predictions.get(r.media_id)?.scene ?? '',
				disagreements: sortDisagreements(byPhoto.get(r.media_id) ?? [])
			}))
	};
};
