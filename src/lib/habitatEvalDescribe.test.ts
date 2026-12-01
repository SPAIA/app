import { describe, expect, it } from 'vitest';
import { DESCRIPTION_LISTS, buildDescribePrompt, descriptionMessage, parseDescription } from './habitatEvalDescribe';
import { buildSystemPrompt, type SnapshotFeature } from './habitatEvalModel';

const full = () => ({
	view: { kind: 'patch from standing height', frame_width_m: 1.5, scale_reference: 'shoe', quality: 'good' },
	scene: 'A verge.',
	ground_cover: [{ surface: 'long grass', share_percent: 70, where: 'whole frame' }],
	plants: [],
	dead_material: [{ kind: 'stick', where: 'bottom left', amount: '1' }],
	stones: [],
	water: [],
	built: [],
	animals: [],
	management: [],
	background: 'A road.',
	unclear: ['a white shape']
});

describe('buildDescribePrompt', () => {
	it('asks for every list section by name and never mentions rubric feature ids', () => {
		const prompt = buildDescribePrompt();
		for (const k of DESCRIPTION_LISTS) expect(prompt).toContain(`"${k}"`);
		for (const id of ['grass_short', 'herbaceous_vegetation', 'nesting_aid', 'paved_surface']) expect(prompt).not.toContain(id);
	});
});

describe('parseDescription', () => {
	it('keeps a complete description', () => {
		expect(parseDescription(full())).toMatchObject({ scene: 'A verge.', unclear: ['a white shape'] });
	});

	it('defaults a missing unclear list to empty', () => {
		const { unclear: _, ...rest } = full();
		expect(parseDescription(rest)).toMatchObject({ unclear: [] });
	});

	it('rejects a missing or malformed section, so the photo is asked again', () => {
		const { water: _, ...noWater } = full();
		expect(parseDescription(noWater)).toMatch(/water/);
		expect(parseDescription({ ...full(), stones: ['a stone'] })).toMatch(/stones/);
		expect(parseDescription({ ...full(), view: 'close' })).toMatch(/view/);
		expect(parseDescription([])).toMatch(/not an object/);
	});

	it('hands the scorer the description as text', () => {
		const d = parseDescription(full());
		if (typeof d === 'string') throw new Error(d);
		expect(descriptionMessage(d)).toContain('"surface": "long grass"');
	});
});

describe('buildSystemPrompt from a description', () => {
	const features: SnapshotFeature[] = [
		{ id: 'stones', label: 'Stones', group_name: 'nesting', definition: 'Loose stones.', revision: 1, conditions: [] }
	];

	it('changes only what the model looks at; features and output stay the same', () => {
		const photo = buildSystemPrompt(features, 'photo');
		const text = buildSystemPrompt(features, 'description');
		expect(text).toContain("you don't see the photo");
		expect(text).toContain('An empty list in the description means the describer looked and saw none.');
		expect(photo).not.toContain('description');
		const tail = (s: string) => s.slice(s.indexOf('Condition scales'));
		expect(tail(text)).toBe(tail(photo));
	});
});
