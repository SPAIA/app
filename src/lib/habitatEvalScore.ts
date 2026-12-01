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

// ---------------------------------------------------------------- repeat runs
// The same model run several times over the same photos. How often the runs
// agree with each other is a ceiling on how well any one of them can agree
// with a reviewer; the majority answer is steadier than any single run.

export interface FeatureConsistency {
	featureId: string;
	/** Photo × run-pair comparisons, and how many gave the same presence. */
	pairs: number;
	pairsAgree: number;
	/** Photos where every run gave the same presence. */
	unanimous: number;
	/** Photos where every run said present, and how many of those also share one condition. */
	allPresent: number;
	conditionUnanimous: number;
}

export interface Consistency {
	/** Photos every run answered. */
	photos: number;
	runs: number;
	features: FeatureConsistency[];
	totals: Omit<FeatureConsistency, 'featureId'>;
}

export function runConsistency(features: SnapshotFeature[], runs: Map<string, ImagePrediction>[]): Consistency {
	const photos = [...(runs[0]?.keys() ?? [])].filter((m) => runs.every((r) => r.has(m)));
	const empty = () => ({ pairs: 0, pairsAgree: 0, unanimous: 0, allPresent: 0, conditionUnanimous: 0 });
	const totals = empty();
	const out = features.map((f) => {
		const c = { featureId: f.id, ...empty() };
		for (const m of photos) {
			const answers = runs.map((r) => r.get(m)!.features[f.id]);
			for (let i = 0; i < answers.length; i++)
				for (let j = i + 1; j < answers.length; j++) {
					c.pairs++;
					if (answers[i].presence === answers[j].presence) c.pairsAgree++;
				}
			if (answers.every((a) => a.presence === answers[0].presence)) c.unanimous++;
			if (answers.every((a) => a.presence === 'present')) {
				c.allPresent++;
				if (answers.every((a) => a.condition === answers[0].condition)) c.conditionUnanimous++;
			}
		}
		for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += c[k];
		return c;
	});
	return { photos: photos.length, runs: runs.length, features: out, totals };
}

/** The most common value, or null when two or more tie for most. */
function mode<T>(values: T[]): T | null {
	const counts = new Map<T, number>();
	for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
	const top = Math.max(...counts.values());
	const winners = [...counts].filter(([, n]) => n === top);
	return winners.length === 1 ? winners[0][0] : null;
}

/**
 * One answer per photo from several runs: the most common presence (unknown
 * on a tie), and among the runs that said present, the most common condition
 * (unclear on a tie). Evidence comes from the first run whose answer matches
 * the result. Photos some run didn't answer are left out.
 */
export function majorityVote(features: SnapshotFeature[], runs: Map<string, ImagePrediction>[]): Map<string, ImagePrediction> {
	const out = new Map<string, ImagePrediction>();
	for (const m of runs[0]?.keys() ?? []) {
		const all = runs.map((r) => r.get(m));
		if (all.some((p) => !p)) continue;
		const answers = all as ImagePrediction[];
		const voted: Record<string, FeaturePrediction> = {};
		for (const f of features) {
			const given = answers.map((a) => a.features[f.id]);
			const presence = mode(given.map((g) => g.presence)) ?? 'unknown';
			const agreeing = given.filter((g) => g.presence === presence);
			const condition =
				presence === 'present' && f.conditions.length ? (mode(agreeing.map((g) => g.condition)) ?? 'unclear') : null;
			const source = agreeing.find((g) => g.condition === condition) ?? agreeing[0];
			voted[f.id] = { evidence: source?.evidence ?? '', presence, condition };
		}
		out.set(m, { scene: answers[0].scene, features: voted });
	}
	return out;
}
