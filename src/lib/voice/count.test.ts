import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { resetSession, sessionStore, type SessionState } from '$lib/stores/session';
import type { InsectType } from '$lib/types';
import { addVoiceSightings, editVoiceSighting, removeVoiceSighting, suggestionsFor, withTaps } from './count';
import type { Resolution, ResolvedSighting } from './resolve';

function sighting(group: ResolvedSighting['group'], count: number | null, name: string | null, extra: Partial<ResolvedSighting> = {}): ResolvedSighting {
	return {
		said: name ?? group,
		count,
		amount: count === null ? 'vague' : 'exact',
		identified_by: 'common',
		misheard: false,
		names: name ? [name] : [],
		stage: 'adult',
		completes_previous: false,
		taxon: name
			? { key: `K-${name}`, checklistKey: 'col', name, rank: 'GENUS', matchType: 'EXACT', classification: [] }
			: null,
		group,
		confidence: name ? 'high' : null,
		unmatched: [],
		...extra
	};
}

const resolution = (sightings: ResolvedSighting[], previous: string | null = null): Resolution => ({
	version: 'test',
	sightings,
	ignored: [],
	previous_utterance_id: previous
});

const SAID_AT = '2026-12-02T10:00:05.000Z';
let ids = 0;
const makeId = () => `tap-${++ids}`;

let base: SessionState;
beforeEach(() => {
	resetSession();
	ids = 0;
	base = withTaps(get(sessionStore), [{ id: 'button-1', name: 'Bees', tappedAt: '2026-12-02T10:00:00.000Z' }]);
});

const flies = { name: 'Flies', taxon_key: 'D2P', taxon_name: 'Diptera', taxon_rank: 'order' } as InsectType;

describe('addVoiceSightings', () => {
	it('adds one tap per animal, timed when it was said, alongside button taps', () => {
		const s = addVoiceSightings(
			base,
			{ utteranceId: 'u1', saidAt: SAID_AT, resolution: resolution([sighting('Ants', 2, 'Lasius'), sighting('Bees', 1, 'Bombus')]) },
			makeId
		);
		expect(s.totalCount).toBe(4);
		expect(s.counts).toEqual({ Bees: 2, Ants: 2 });
		expect(s.taps.slice(1).map((t) => [t.name, t.tappedAt, t.voice?.sighting, t.voice?.taxon?.name])).toEqual([
			['Ants', SAID_AT, 0, 'Lasius'],
			['Ants', SAID_AT, 0, 'Lasius'],
			['Bees', SAID_AT, 1, 'Bombus']
		]);
		expect(s.taps[1].voice?.taxon?.rank).toBe('genus');
	});

	it('counts a vague amount as one, marked vague', () => {
		const s = addVoiceSightings(base, { utteranceId: 'u1', saidAt: SAID_AT, resolution: resolution([sighting('Ants', null, null)]) });
		expect(s.totalCount).toBe(2);
		expect(suggestionsFor(s.taps, 'u1')).toMatchObject([{ group: 'Ants', count: 1, vague: true, taxon: null }]);
	});

	it('adds a recording only once', () => {
		const rec = { utteranceId: 'u1', saidAt: SAID_AT, resolution: resolution([sighting('Ants', 2, 'Lasius')]) };
		const once = addVoiceSightings(base, rec);
		expect(addVoiceSightings(once, rec)).toBe(once);
	});

	it('replaces the sighting a recording finishes instead of counting it twice', () => {
		const first = addVoiceSightings(base, {
			utteranceId: 'u1',
			saidAt: SAID_AT,
			resolution: resolution([sighting('Ants', 1, 'Lasius'), sighting('Bees', 1, 'Bombus')])
		});
		const second = addVoiceSightings(first, {
			utteranceId: 'u2',
			saidAt: SAID_AT,
			resolution: resolution([sighting('Bees', 1, 'Bombus terrestris', { completes_previous: true })], 'u1')
		});
		expect(second.totalCount).toBe(3);
		expect(suggestionsFor(second.taps, 'u1').map((s) => s.taxon?.name)).toEqual(['Lasius']);
		expect(suggestionsFor(second.taps, 'u2').map((s) => s.taxon?.name)).toEqual(['Bombus terrestris']);
	});
});

describe('corrections', () => {
	let s: SessionState;
	const target = { utteranceId: 'u1', sighting: 0 };
	beforeEach(() => {
		s = addVoiceSightings(
			base,
			{ utteranceId: 'u1', saidAt: SAID_AT, resolution: resolution([sighting('Bees', 2, 'Eristalis', { confidence: 'low' })]) },
			makeId
		);
	});

	it('moves a suggestion to another group, taking that group’s taxon', () => {
		const out = editVoiceSighting(s, target, { group: flies });
		expect(out.counts).toEqual({ Bees: 1, Flies: 2 });
		expect(suggestionsFor(out.taps, 'u1')).toMatchObject([
			{ group: 'Flies', count: 2, taxon: { key: 'D2P', name: 'Diptera', rank: 'order' }, confidence: null, checked: true }
		]);
	});

	it('changes how many, making a vague amount exact', () => {
		const more = editVoiceSighting(s, target, { count: 5 }, makeId);
		expect(more.totalCount).toBe(6);
		expect(new Set(more.taps.map((t) => t.id)).size).toBe(6);
		const fewer = editVoiceSighting(more, target, { count: 1 });
		expect(suggestionsFor(fewer.taps, 'u1')).toMatchObject([{ count: 1, vague: false, taxon: { name: 'Eristalis' }, checked: true }]);
		expect(fewer.taps[0].id).toBe('button-1');
	});

	it('marks a suggestion checked when kept as it is', () => {
		expect(suggestionsFor(editVoiceSighting(s, target, {}).taps, 'u1')[0].checked).toBe(true);
	});

	it('removes a suggestion and leaves button taps alone', () => {
		const out = removeVoiceSighting(s, target);
		expect(out.taps.map((t) => t.id)).toEqual(['button-1']);
		expect(out.counts).toEqual({ Bees: 1 });
		expect(removeVoiceSighting(out, target)).toBe(out);
	});
});
