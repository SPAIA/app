import { describe, expect, it } from 'vitest';
import {
	COL_XR_CHECKLIST,
	confidenceFor,
	groupFor,
	parseProposals,
	resolveUtterance,
	spellingSimilarity,
	replacedSightings,
	supersededBy,
	type ResolvedSighting,
	type Taxon
} from './resolve';

const taxon = (name: string, rank: string, lineage: [string, string][]): Pick<Taxon, 'name' | 'rank' | 'classification'> => ({
	name,
	rank,
	classification: lineage.map(([r, n]) => ({ rank: r, name: n }))
});
const HYM: [string, string][] = [['CLASS', 'Insecta'], ['ORDER', 'Hymenoptera']];

describe('groupFor', () => {
	it('splits Hymenoptera into bees, ants and wasps by family', () => {
		expect(groupFor(taxon('Bombus', 'GENUS', [...HYM, ['SUPERFAMILY', 'Apoidea'], ['FAMILY', 'Apidae']]), 'adult')).toBe('Bees');
		expect(groupFor(taxon('Apoidea', 'SUPERFAMILY', HYM), 'adult')).toBe('Bees');
		expect(groupFor(taxon('Formicidae', 'FAMILY', HYM), 'adult')).toBe('Ants');
		expect(groupFor(taxon('Vespula', 'GENUS', [...HYM, ['FAMILY', 'Vespidae']]), 'adult')).toBe('Wasps');
		expect(groupFor(taxon('Hymenoptera', 'ORDER', [['CLASS', 'Insecta']]), 'adult')).toBe('Other');
	});

	it('uses the order elsewhere, with caterpillars for Lepidoptera larvae', () => {
		const lep = taxon('Lepidoptera', 'ORDER', [['CLASS', 'Insecta']]);
		expect(groupFor(lep, 'adult')).toBe('Butterflies');
		expect(groupFor(lep, 'larva')).toBe('Caterpillars');
		expect(groupFor(taxon('Syrphidae', 'FAMILY', [['ORDER', 'Diptera']]), 'adult')).toBe('Flies');
		expect(groupFor(taxon('Arionidae', 'FAMILY', [['CLASS', 'Gastropoda']]), 'adult')).toBe('Other');
	});
});

describe('confidenceFor', () => {
	it('follows how the animal was named', () => {
		expect(confidenceFor('latin', 'EXACT')).toBe('high');
		expect(confidenceFor('common', 'EXACT')).toBe('medium');
		expect(confidenceFor('description', 'EXACT')).toBe('low');
		expect(confidenceFor('latin', 'HIGHERRANK')).toBe('medium');
	});

	it('trusts a rebuilt Latin name only when it is spelled like what was heard', () => {
		expect(spellingSimilarity('Terrestrius', 'Bombus terrestris')).toBeGreaterThan(0.7);
		expect(confidenceFor('latin', 'EXACT', { said: 'Terrestrius', name: 'Bombus terrestris' })).toBe('medium');
		expect(confidenceFor('latin', 'EXACT', { said: 'Episcifers, Valtitas', name: 'Bombus terrestris' })).toBe('low');
		expect(confidenceFor('common', 'EXACT', { said: 'eine Feuerwanse', name: 'Pyrrhocoris apterus' })).toBe('low');
	});
});

describe('parseProposals', () => {
	it('counts a vague amount as null and drops sightings without names', () => {
		const p = parseProposals({
			sightings: [
				{ said: 'a lot of ants', count: null, amount: 'exact', identified_by: 'common', names: ['Formicidae'] },
				{ said: 'two bees', count: 2, identified_by: 'common', names: ['Apoidea', ' ', 3] }
			],
			ignored: ['what time is it']
		});
		expect(p).toMatchObject({
			sightings: [
				{ count: null, amount: 'vague', misheard: false, stage: 'adult' },
				{ count: 2, amount: 'exact', names: ['Apoidea'] }
			],
			ignored: ['what time is it']
		});
		expect(parseProposals({ sightings: [{ said: 'something', names: [] }] })).toMatch(/No candidate names/);
		expect(parseProposals({})).toMatch(/no sightings list/);
	});
});

describe('resolveUtterance', () => {
	/** GBIF stand-in: known names match exactly; "Animalia" only as a useless fallback. */
	const gbif: typeof fetch = async (url) => {
		const name = new URL(String(url)).searchParams.get('scientificName');
		const known: Record<string, object> = {
			Syrphidae: { usage: { key: 'GVS', name: 'Syrphidae', rank: 'FAMILY' }, classification: [{ rank: 'ORDER', name: 'Diptera' }], diagnostics: { matchType: 'EXACT' } },
			Nonsensia: { usage: { key: 'N', name: 'Animalia', rank: 'KINGDOM' }, diagnostics: { matchType: 'HIGHERRANK' } }
		};
		return new Response(JSON.stringify(known[name ?? ''] ?? { diagnostics: { matchType: 'NONE' } }));
	};
	const llm = async () =>
		JSON.stringify({
			sightings: [{ said: 'a hoverfly', count: 1, amount: 'exact', identified_by: 'common', names: ['Nonsensia', 'Syrphidae'] }],
			ignored: ['no, sorry']
		});

	it('takes the first candidate GBIF matches usefully, and pairs its key with the checklist', async () => {
		const r = await resolveUtterance({ transcript: 'A wasp, no, sorry, a hoverfly.', llm, fetch: gbif });
		expect(r.sightings).toHaveLength(1);
		expect(r.sightings[0]).toMatchObject({
			taxon: { key: 'GVS', checklistKey: COL_XR_CHECKLIST },
			unmatched: ['Nonsensia'],
			group: 'Flies',
			confidence: 'medium'
		});
		expect(r.ignored).toEqual(['no, sorry']);
	});

	it('asks again after an unreadable answer, then gives up clearly', async () => {
		let calls = 0;
		const flaky = async () => (++calls === 1 ? 'not json' : llm());
		expect((await resolveUtterance({ transcript: 'a hoverfly', llm: flaky, fetch: gbif })).sightings).toHaveLength(1);
		await expect(resolveUtterance({ transcript: 'x', llm: async () => 'nope', fetch: gbif })).rejects.toThrow(/Couldn't read/);
	});
});

describe('supersededBy', () => {
	const sighting = (name: string | null, completes = false) =>
		({ completes_previous: completes, taxon: name ? { name } : null }) as unknown as ResolvedSighting;

	it('replaces the genus a completed name starts with, or else an unmatched fragment', () => {
		expect(supersededBy({ sightings: [sighting('Bombus')] }, { sightings: [sighting('Bombus terrestris', true)] })).toEqual([0]);
		expect(supersededBy({ sightings: [sighting('Syrphidae'), sighting(null)] }, { sightings: [sighting('Episyrphus balteatus', true)] })).toEqual([1]);
	});

	it('leaves the previous sightings alone when nothing completes them', () => {
		expect(supersededBy({ sightings: [sighting('Bombus')] }, { sightings: [sighting('Bombus terrestris')] })).toEqual([]);
		expect(supersededBy({ sightings: [sighting('Apoidea')] }, { sightings: [sighting('Bombus terrestris', true)] })).toEqual([]);
	});
});

describe('replacedSightings', () => {
	const sighting = (name: string, completes = false) =>
		({ completes_previous: completes, taxon: { name } }) as unknown as ResolvedSighting;

	it('maps each replaced sighting to the utterance that finished it', () => {
		const list = [
			{ id: 'u2', resolution: { previous_utterance_id: 'u1', sightings: [sighting('Bombus terrestris', true)] } },
			{ id: 'u1', resolution: { previous_utterance_id: null, sightings: [sighting('Syrphidae'), sighting('Bombus')] } },
			{ id: 'u3', resolution: { previous_utterance_id: 'gone', sightings: [sighting('Osmia cornuta', true)] } },
			{ id: 'u4', resolution: null }
		];
		const replaced = replacedSightings(list);
		expect([...replaced.entries()].map(([id, m]) => [id, [...m.entries()]])).toEqual([['u1', [[1, 'u2']]]]);
	});
});
