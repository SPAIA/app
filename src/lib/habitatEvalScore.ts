// Scores a model run against one reviewer's labels. Shared by the admin run
// report and scripts/eval-run.ts (plain Node, hence the .ts imports).
//
// Presence is compared only where both sides committed to present or absent;
// unknown and not_assessable are counted apart, since neither is wrong. A
// label made under a different feature revision than the run was given is
// left out: the two were answering different questions.

import type { Presence } from './habitatEval.ts';
import type { FeaturePrediction, ImagePrediction, SnapshotFeature } from './habitatEvalModel.ts';

export interface ReferenceLabel {
	media_id: string;
	feature_id: string;
	presence: Presence;
	condition: string | null;
	feature_revision: number;
}

export interface Counts {
	/** Labels where both sides said present or absent. */
	compared: number;
	agree: number;
	bothPresent: number;
	/** Reviewer said present, model said absent. */
	missed: number;
	/** Model said present, reviewer said absent. */
	extra: number;
	/** Either side said unknown or not_assessable. */
	undecided: number;
	/** Both present, each with a real condition (not 'unclear'). */
	conditionCompared: number;
	conditionAgree: number;
}

export type DisagreementKind = 'missed' | 'extra' | 'condition' | 'undecided';

export interface Disagreement {
	mediaId: string;
	featureId: string;
	kind: DisagreementKind;
	reviewer: { presence: Presence; condition: string | null };
	model: FeaturePrediction;
}

export interface RunScore {
	/** Photos with a prediction and at least one label to compare it with. */
	photos: number;
	features: ({ featureId: string } & Counts)[];
	totals: Counts;
	disagreements: Disagreement[];
	/** Labels left out because they were made under another feature revision. */
	staleLabels: number;
}

const emptyCounts = (): Counts => ({
	compared: 0,
	agree: 0,
	bothPresent: 0,
	missed: 0,
	extra: 0,
	undecided: 0,
	conditionCompared: 0,
	conditionAgree: 0
});

const decisive = (p: Presence) => p === 'present' || p === 'absent';

export function scoreRun(
	features: SnapshotFeature[],
	predictions: Map<string, ImagePrediction>,
	labels: ReferenceLabel[]
): RunScore {
	const byFeature = new Map(features.map((f) => [f.id, { featureId: f.id, ...emptyCounts() }]));
	const revision = new Map(features.map((f) => [f.id, f.revision]));
	const totals = emptyCounts();
	const disagreements: Disagreement[] = [];
	const photos = new Set<string>();
	let staleLabels = 0;

	for (const label of labels) {
		const counts = byFeature.get(label.feature_id);
		const model = predictions.get(label.media_id)?.features[label.feature_id];
		if (!counts || !model) continue;
		if (label.feature_revision !== revision.get(label.feature_id)) {
			staleLabels++;
			continue;
		}
		photos.add(label.media_id);
		const reviewer = { presence: label.presence, condition: label.condition };
		const add = (k: keyof Counts) => {
			counts[k]++;
			totals[k]++;
		};
		const disagree = (kind: DisagreementKind) =>
			disagreements.push({ mediaId: label.media_id, featureId: label.feature_id, kind, reviewer, model });

		if (!decisive(label.presence) || !decisive(model.presence)) {
			add('undecided');
			if (label.presence !== model.presence) disagree('undecided');
			continue;
		}
		add('compared');
		if (label.presence === model.presence) add('agree');
		if (label.presence === 'present' && model.presence === 'absent') {
			add('missed');
			disagree('missed');
		} else if (label.presence === 'absent' && model.presence === 'present') {
			add('extra');
			disagree('extra');
		} else if (label.presence === 'present') {
			add('bothPresent');
			const real = (c: string | null) => c !== null && c !== 'unclear';
			if (real(label.condition) && real(model.condition)) {
				add('conditionCompared');
				if (label.condition === model.condition) add('conditionAgree');
				else disagree('condition');
			}
		}
	}

	return { photos: photos.size, features: [...byFeature.values()], totals, disagreements, staleLabels };
}

/** A share as a whole percentage, or null when there's nothing to divide. */
export const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : null);
