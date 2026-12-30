import { describe, expect, it } from 'vitest';
import { STT_HINT } from '../../../src/lib/voice/stt';
import type { Taxon } from '../../../src/lib/voice/resolve';
import berlin from '../data/berlin.json';
import { commonName } from '../data/common';
import { ITEMS, LANGS } from '../data/items';
import taxaJson from '../data/taxa.json';
import { listPrompt } from './pipeline';
import { report } from './report';
import { judge } from './score';
import { VARIANTS } from './variants';

const taxa = taxaJson as Record<string, Taxon>;
const t = (rank: string, name: string, lineage: [string, string][] = []) => ({
	key: name,
	name,
	rank,
	classification: lineage.map(([r, n]) => ({ rank: r, name: n }))
});

describe('the names people read', () => {
	it('are covered by the vocabularies as the table in data/items.ts says', () => {
		const covered = Object.fromEntries(
			ITEMS.filter((i) => i.kind === 'name').map((i) => [
				i.taxon,
				[
					STT_HINT.includes(i.taxon),
					LANGS.every((l) => [i.taxon, i.text[l]].every((n) => berlin.hints[l].text.toLowerCase().includes(n.toLowerCase()))),
					berlin.species.some((s) => s.name === i.taxon)
				]
			])
		);
		expect(covered).toEqual({
			'Vespa crabro': [false, true, true],
			'Gryllotalpa gryllotalpa': [false, false, false],
			'Orthetrum cancellatum': [false, true, true],
			'Osmia cornuta': [true, false, true],
			'Lucanus cervus': [false, false, false]
		});
		for (const l of LANGS) expect(berlin.hints[l].text).not.toMatch(/Gryllotalpa|Lucanus|Osmia/);
	});
	it('all have a taxon', () => {
		for (const i of ITEMS) expect(taxa[i.taxon]?.rank).toBe('SPECIES');
	});
	it('reach the matching step as a list', () => {
		expect(listPrompt('de')).toContain('Osmia cornuta (Gehörnte Mauerbiene)');
	});
});

describe('commonName', () => {
	it('names the taxon in the person\'s language', () => {
		expect(LANGS.map((l) => commonName(t('ORDER', 'Coleoptera'), l))).toEqual(['beetles', 'Käfer', 'kevers']);
		expect(commonName(taxa['Bombus lapidarius'], 'de')).toBe('Steinhummel');
	});
	it('falls back to the nearest group with a name', () => {
		const rare = { ...taxa['Bombus lapidarius'], name: 'Bombus rarus' };
		rare.classification = rare.classification.map((c) => (c.rank === 'SPECIES' ? { ...c, name: rare.name } : c));
		expect(commonName(rare, 'en')).toBe('bumblebees');
		expect(commonName(t('PHYLUM', 'Chordata'), 'en')).toBeNull();
	});
	it('covers everything people see or read', () => {
		for (const i of ITEMS) for (const l of LANGS) expect(commonName(taxa[i.taxon], l)).toBeTruthy();
	});
});

describe('judge', () => {
	const fly = t('ORDER', 'Diptera');
	const hoverfly = t('FAMILY', 'Syrphidae', [['ORDER', 'Diptera']]);
	it('sorts records into the five verdicts', () => {
		expect(judge(hoverfly, hoverfly)).toBe('kept');
		expect(judge(hoverfly, fly)).toBe('broader');
		expect(judge(fly, hoverfly)).toBe('narrower');
		expect(judge(hoverfly, taxa['Osmia cornuta'])).toBe('wrong');
		expect(judge(hoverfly, null)).toBe('missing');
	});
	it('treats silence as right when the words named nothing', () => {
		expect(judge(null, null)).toBe('kept');
		expect(judge(null, fly)).toBe('wrong');
	});
	it('works on real lineages', () => {
		const osmia = taxa['Osmia cornuta'];
		const genus = osmia.classification.find((c) => c.rank === 'GENUS')!;
		expect(judge(osmia, t('GENUS', genus.name))).toBe('broader');
	});
});

describe('report', () => {
	const answer = (id: string, item: string, scored = true) => ({ id, lang: 'en' as const, item, skipped: 0, scored, reference: taxa['Osmia cornuta'] });
	const all = (id: string) => VARIANTS.map((v) => ({ answer_id: id, variant: v.id, taxon: taxa['Osmia cornuta'], error: null as string | null }));
	it('counts only recordings every variant has answered', () => {
		const partial = all('b').slice(1);
		const failed = all('c').map((r, i) => (i ? r : { ...r, error: 'down' }));
		const r = report('en', [answer('a', 'n4'), answer('b', 'n4'), answer('c', 'n4'), answer('d', 'p1', false)], [...all('a'), ...partial, ...failed]);
		expect([r.compared, r.waiting]).toEqual([1, 2]);
		expect(r.rows).toHaveLength(VARIANTS.length);
		for (const row of r.rows) expect(row.listed).toMatchObject({ kept: 1, total: 1 });
	});
	it('leaves English-only variants out of the table for all languages', () => {
		const german = { ...answer('a', 'n4'), lang: 'de' as const };
		const r = report(null, [german], all('a').filter((x) => !['nova-berlin', 'nova-berlin-list'].includes(x.variant)));
		expect([r.compared, r.rows.length]).toEqual([1, 6]);
	});
});
