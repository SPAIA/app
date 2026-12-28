import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { resetSession, sessionStore, type SessionState, type Tap, type TapTaxon } from '$lib/stores/session';
import type { InsectType } from '$lib/types';
import { withTaps } from '$lib/voice/count';
import { kindsIn, moveToKind, nameKind, needsCheck, sortIntoKinds, tapsOf } from './kinds';
import { toSnapshot } from './snapshot';

const types = [
	{ name: 'Flies', taxon_key: 'D2P', taxon_name: 'Diptera', taxon_rank: 'order' },
	{ name: 'Bees', taxon_key: '625GP', taxon_name: 'Apoidea', taxon_rank: 'superfamily' },
	{ name: 'Beetles', taxon_key: 'C2L', taxon_name: 'Coleoptera', taxon_rank: 'order' }
] as InsectType[];

const SYR: TapTaxon = { key: 'SYR', name: 'Syrphidae', rank: 'family', lineage: ['Insecta', 'Diptera'] };
const DRO: TapTaxon = { key: 'DRO', name: 'Drosophilidae', rank: 'family', lineage: ['Insecta', 'Diptera'] };
const BOM: TapTaxon = { key: 'BOM', name: 'Bombus', rank: 'genus' };
const BTE: TapTaxon = { key: 'BTE', name: 'Bombus terrestris', rank: 'species' };
const BEES: TapTaxon = { key: '625GP', name: 'Apoidea', rank: 'superfamily' };

let n = 0;
const button = (name: string): Tap => ({ id: `t${++n}`, name, tappedAt: `2026-12-02T10:00:${String(n).padStart(2, '0')}.000Z` });
const spoken = (name: string, taxon: TapTaxon | null, confidence: 'high' | 'low' = 'high'): Tap => ({
	...button(name),
	voice: { utteranceId: `u${n}`, sighting: 0, said: taxon?.name ?? name, taxon, vague: false, confidence }
});
const ids = () => {
	let i = 0;
	return () => `new-${++i}`;
};

let base: SessionState;
beforeEach(() => {
	resetSession();
	n = 0;
	base = { ...get(sessionStore), sessionId: 's', writeToken: 'w' };
});

const names = (s: SessionState, group: string) => kindsIn(s, group).map((k) => [k.taxon?.name ?? null, tapsOf(s, k.id).length]);

describe('sortIntoKinds', () => {
	it('puts animals counted without a name into one kind', () => {
		const s = sortIntoKinds(withTaps(base, [button('Flies'), button('Flies')]), types);
		expect(names(s, 'Flies')).toEqual([[null, 2]]);
	});

	it('gives each name said aloud its own kind, and the unnamed ones another', () => {
		const s = sortIntoKinds(
			withTaps(base, [spoken('Flies', SYR), button('Flies'), spoken('Flies', DRO), spoken('Flies', SYR), spoken('Flies', null)]),
			types
		);
		expect(names(s, 'Flies')).toEqual([
			['Syrphidae', 2],
			[null, 2],
			['Drosophilidae', 1]
		]);
	});

	it('takes a name and one inside it as the same kind, under the narrower name', () => {
		const s = sortIntoKinds(withTaps(base, [spoken('Bees', BOM), spoken('Bees', BTE), spoken('Bees', BEES)]), types);
		expect(names(s, 'Bees')).toEqual([
			['Bombus terrestris', 2],
			[null, 1]
		]);
	});

	it('gives the same kinds every time, and leaves a sorted count as it is', () => {
		const counted = withTaps(base, [spoken('Flies', SYR), button('Flies'), button('Beetles')]);
		const once = sortIntoKinds(counted, types);
		expect(sortIntoKinds(counted, types)).toEqual(once);
		expect(sortIntoKinds(once, types)).toBe(once);
	});

	it('sorts animals added later in with the kinds already there', () => {
		const once = sortIntoKinds(withTaps(base, [spoken('Flies', SYR), button('Flies')]), types);
		const later = sortIntoKinds(withTaps(once, [...once.taps, spoken('Flies', SYR), button('Flies')]), types);
		expect(names(later, 'Flies')).toEqual([
			['Syrphidae', 2],
			[null, 2]
		]);
	});
});

describe('moveToKind', () => {
	it('starts a new kind, and drops kinds left empty', () => {
		const counted = withTaps(base, [button('Flies'), button('Flies'), button('Flies')]);
		const split = moveToKind(counted, types, ['t3'], 'new', ids());
		expect(names(split, 'Flies')).toEqual([
			[null, 2],
			[null, 1]
		]);
		const back = moveToKind(split, types, ['t3'], kindsIn(split, 'Flies')[0].id);
		expect(names(back, 'Flies')).toEqual([[null, 3]]);
	});

	it('gives a new kind the name said for what moved, and renames the one it left', () => {
		const counted = withTaps(base, [spoken('Bees', BOM), spoken('Bees', BTE)]);
		const split = moveToKind(counted, types, ['t2'], 'new', ids());
		expect(names(split, 'Bees')).toEqual([
			['Bombus', 1],
			['Bombus terrestris', 1]
		]);
	});

	it('only moves animals within their group', () => {
		const counted = sortIntoKinds(withTaps(base, [button('Flies'), button('Beetles')]), types);
		const beetles = kindsIn(counted, 'Beetles')[0].id;
		expect(moveToKind(counted, types, ['t1'], beetles)).toEqual(counted);
	});
});

describe('nameKind', () => {
	it('confirms the name a kind has, and keeps it whatever is added later', () => {
		const counted = withTaps(base, [spoken('Bees', BOM)]);
		const kind = sortIntoKinds(counted, types).kinds[0].id;
		const confirmed = nameKind(counted, types, kind);
		expect(confirmed.kinds[0]).toMatchObject({ taxon: BOM, checked: true });
		const later = sortIntoKinds(withTaps(confirmed, [...confirmed.taps, spoken('Bees', BTE)]), types);
		expect(names(later, 'Bees')).toEqual([['Bombus', 2]]);
	});

	it('takes a name from another group to that group, with its animals', () => {
		const counted = withTaps(base, [spoken('Flies', SYR), button('Flies'), button('Bees')]);
		const kind = kindsIn(sortIntoKinds(counted, types), 'Flies')[0].id;
		const moved = nameKind(counted, types, kind, { taxon: BOM, group: 'Bees', description: ' fuzzy, striped ' });
		expect(moved.counts).toEqual({ Flies: 1, Bees: 2 });
		// Still in order of first sighting: the fly said aloud came before the bee's tap.
		expect(names(moved, 'Bees')).toEqual([
			['Bombus', 1],
			[null, 1]
		]);
		expect(kindsIn(moved, 'Bees')[0]).toMatchObject({ checked: true, description: 'fuzzy, striped' });
	});

	it('records that the observer doesn’t know the name, with what they typed', () => {
		const counted = withTaps(base, [spoken('Flies', SYR, 'low')]);
		const kind = sortIntoKinds(counted, types).kinds[0];
		expect(needsCheck(sortIntoKinds(counted, types), kind)).toBe(true);
		const unnamed = nameKind(counted, types, kind.id, { taxon: null, description: 'tiny, green eyes' });
		expect(unnamed.kinds[0]).toMatchObject({ taxon: null, checked: true, description: 'tiny, green eyes' });
		expect(needsCheck(unnamed, unnamed.kinds[0])).toBe(false);
	});
});

describe('toSnapshot', () => {
	it('numbers kinds within their group and tells each sighting its kind', () => {
		const counted = withTaps(base, [spoken('Flies', SYR), button('Flies'), button('Beetles')]);
		const sorted = nameKind(sortIntoKinds(counted, types), types, 'Flies:SYR');
		const snap = toSnapshot(sorted)!;
		expect(snap.sightings.map((x) => [x.insectName, x.kind])).toEqual([
			['Flies', 1],
			['Flies', 2],
			['Beetles', 1]
		]);
		expect(snap.kinds).toEqual([
			{ insectName: 'Flies', kind: 1, taxonKey: 'SYR', taxonName: 'Syrphidae', taxonRank: 'family', checked: true, description: null },
			{ insectName: 'Flies', kind: 2, taxonKey: null, taxonName: null, taxonRank: null, checked: false, description: null },
			{ insectName: 'Beetles', kind: 1, taxonKey: null, taxonName: null, taxonRank: null, checked: false, description: null }
		]);
	});

	it('leaves kinds out until the animals are sorted', () => {
		const snap = toSnapshot(withTaps(base, [button('Flies')]))!;
		expect(snap.kinds).toEqual([]);
		expect(snap.sightings[0].kind).toBeUndefined();
	});
});
