import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, parsePrediction, predictionSchema, type SnapshotFeature } from './habitatEvalModel';
import { majorityVote, runConsistency, scoreRun, type ReferenceLabel } from './habitatEvalScore';

const greenness = [
	{ id: 'green', label: 'Green' },
	{ id: 'mixed', label: 'Mixed' },
	{ id: 'mostly_brown', label: 'Mostly brown' }
];
const FEATURES: SnapshotFeature[] = [
	{ id: 'grass_long', label: 'Long grass', group_name: 'vegetation', definition: 'Uncut grass.', revision: 2, conditions: greenness },
	{ id: 'stones', label: 'Stones', group_name: 'nesting', definition: 'Loose stones.', revision: 1, conditions: [] }
];

const answer = (grass: object, stones: object = { evidence: '', presence: 'absent', condition: null }) => ({
	scene: 'A verge.',
	features: { grass_long: { evidence: '', ...grass }, stones }
});

describe('buildSystemPrompt', () => {
	it('lists every feature with its definition and condition ids, plus unclear', () => {
		const prompt = buildSystemPrompt(FEATURES);
		expect(prompt).toContain('- grass_long (Long grass): Uncut grass.');
		expect(prompt).toContain('green = Green; mixed = Mixed; mostly_brown = Mostly brown; unclear = Unclear');
		expect(prompt).toContain('- stones (Stones): Loose stones.\n  condition: none, always null');
	});
});

describe('predictionSchema', () => {
	it('requires every feature and allows only its own conditions', () => {
		const schema = predictionSchema(FEATURES) as any;
		expect(schema.properties.features.required).toEqual(['grass_long', 'stones']);
		const grass = schema.properties.features.properties.grass_long.properties;
		expect(grass.condition.anyOf[0].enum).toEqual(['green', 'mixed', 'mostly_brown', 'unclear']);
		expect(schema.properties.features.properties.stones.properties.condition).toEqual({ type: 'null' });
	});
});

describe('parsePrediction', () => {
	it('keeps a valid answer', () => {
		const p = parsePrediction(FEATURES, answer({ presence: 'present', condition: 'mixed' }));
		expect(p).toMatchObject({ scene: 'A verge.', features: { grass_long: { presence: 'present', condition: 'mixed' } } });
	});

	it('drops a condition on an absent feature and fills unclear on a present one without', () => {
		const p = parsePrediction(FEATURES, answer({ presence: 'absent', condition: 'green' }));
		expect(typeof p !== 'string' && p.features.grass_long.condition).toBeNull();
		const q = parsePrediction(FEATURES, answer({ presence: 'present', condition: null }));
		expect(typeof q !== 'string' && q.features.grass_long.condition).toBe('unclear');
	});

	it('rejects an answer missing a feature or with an unknown presence', () => {
		expect(parsePrediction(FEATURES, { scene: '', features: { grass_long: { presence: 'present' } } })).toMatch(/stones/);
		expect(parsePrediction(FEATURES, answer({ presence: 'maybe' }))).toMatch(/grass_long/);
		expect(parsePrediction(FEATURES, 'nope')).toMatch(/not an object/);
	});
});

describe('scoreRun', () => {
	const predict = (grass: object, stones?: object) => {
		const p = parsePrediction(FEATURES, answer(grass, stones));
		if (typeof p === 'string') throw new Error(p);
		return p;
	};
	const label = (media_id: string, feature_id: string, presence: ReferenceLabel['presence'], condition: string | null = null, feature_revision = feature_id === 'grass_long' ? 2 : 1): ReferenceLabel =>
		({ media_id, feature_id, presence, condition, feature_revision });

	it('counts agreement, misses, extras and conditions, and lists each disagreement', () => {
		const predictions = new Map([
			['a', predict({ presence: 'present', condition: 'green' }, { evidence: 'rock lower left', presence: 'present', condition: null })],
			['b', predict({ presence: 'absent', condition: null })],
			['c', predict({ presence: 'present', condition: 'mixed' })]
		]);
		const s = scoreRun(FEATURES, predictions, [
			label('a', 'grass_long', 'present', 'green'), // agree, condition agrees
			label('a', 'stones', 'absent'), // model extra
			label('b', 'grass_long', 'present', 'mixed'), // model missed
			label('b', 'stones', 'absent'), // agree
			label('c', 'grass_long', 'present', 'mostly_brown') // presence agrees, condition doesn't
		]);
		expect(s.photos).toBe(3);
		expect(s.totals).toMatchObject({ compared: 5, agree: 3, bothPresent: 2, missed: 1, extra: 1, conditionCompared: 2, conditionAgree: 1 });
		expect(s.disagreements.map((d) => [d.mediaId, d.featureId, d.kind])).toEqual([
			['a', 'stones', 'extra'],
			['b', 'grass_long', 'missed'],
			['c', 'grass_long', 'condition']
		]);
		expect(s.disagreements[0].model.evidence).toBe('rock lower left');
	});

	it('sets unknown apart, skips labels from another revision and photos without a prediction', () => {
		const predictions = new Map([['a', predict({ presence: 'unknown', condition: null })]]);
		const s = scoreRun(FEATURES, predictions, [
			label('a', 'grass_long', 'present', 'green'),
			label('a', 'stones', 'absent', null, 0),
			label('z', 'stones', 'absent')
		]);
		expect(s.totals).toMatchObject({ compared: 0, undecided: 1 });
		expect(s.staleLabels).toBe(1);
		expect(s.disagreements.map((d) => d.kind)).toEqual(['undecided']);
		expect(s.photos).toBe(1);
	});

	it('leaves an unclear condition out of condition agreement', () => {
		const predictions = new Map([['a', predict({ presence: 'present', condition: 'unclear' })]]);
		const s = scoreRun(FEATURES, predictions, [label('a', 'grass_long', 'present', 'green')]);
		expect(s.totals).toMatchObject({ bothPresent: 1, conditionCompared: 0 });
		expect(s.disagreements).toEqual([]);
	});
});

describe('repeat runs', () => {
	const run = (grass: object, stones: object = { evidence: '', presence: 'absent', condition: null }) => {
		const p = parsePrediction(FEATURES, answer(grass, stones));
		if (typeof p === 'string') throw new Error(p);
		return p;
	};
	const present = (condition: string, evidence = '') => ({ evidence, presence: 'present', condition });
	const runs = [
		new Map([['a', run(present('green', 'first'))], ['b', run({ presence: 'absent', condition: null })]]),
		new Map([['a', run(present('mixed', 'second'))], ['b', run(present('green'))]]),
		new Map([['a', run(present('mixed', 'third'))], ['b', run({ presence: 'absent', condition: null })]])
	];

	it('measures how often runs agree with each other', () => {
		const c = runConsistency(FEATURES, runs);
		expect(c.photos).toBe(2);
		const grass = c.features.find((f) => f.featureId === 'grass_long')!;
		// a: 3 of 3 pairs agree; b: absent/present/absent agrees in 1 of 3 pairs
		expect(grass).toMatchObject({ pairs: 6, pairsAgree: 4, unanimous: 1, allPresent: 1, conditionUnanimous: 0 });
		expect(c.features.find((f) => f.featureId === 'stones')).toMatchObject({ pairs: 6, pairsAgree: 6, unanimous: 2 });
	});

	it('takes the majority presence and, among those runs, the majority condition', () => {
		const v = majorityVote(FEATURES, runs);
		expect(v.get('a')!.features.grass_long).toEqual({ evidence: 'second', presence: 'present', condition: 'mixed' });
		expect(v.get('b')!.features.grass_long).toMatchObject({ presence: 'absent', condition: null });
	});

	it('falls back to unknown or unclear on a tie, and skips photos a run missed', () => {
		const two = [
			new Map([['a', run(present('green'))], ['c', run(present('green'))]]),
			new Map([['a', run({ presence: 'absent', condition: null })]])
		];
		const v = majorityVote(FEATURES, two);
		expect(v.get('a')!.features.grass_long).toMatchObject({ presence: 'unknown', condition: null });
		expect(v.has('c')).toBe(false);
		const tied = majorityVote(FEATURES, [new Map([['a', run(present('green'))]]), new Map([['a', run(present('mixed'))]])]);
		expect(tied.get('a')!.features.grass_long).toMatchObject({ presence: 'present', condition: 'unclear' });
	});
});
