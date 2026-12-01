import { describe, expect, it } from 'vitest';
import {
	conditionOptions,
	formatConditionList,
	isCondition,
	parseConditionList,
	parseQualityFlags,
	suggestChange
} from './habitatEval';

describe('suggestChange', () => {
	it('always suggests unchanged for an A=A control', () => {
		expect(suggestChange('present', 'absent', 'control_identical')).toBe('unchanged');
		expect(suggestChange(undefined, undefined, 'control_identical')).toBe('unchanged');
	});

	it('derives appeared/disappeared from presence', () => {
		expect(suggestChange('absent', 'present', 'consecutive')).toBe('appeared');
		expect(suggestChange('present', 'absent', 'consecutive')).toBe('disappeared');
		expect(suggestChange('absent', 'absent', 'consecutive')).toBe('unchanged');
	});

	it('leaves present→present to the reviewer', () => {
		expect(suggestChange('present', 'present', 'consecutive')).toBeNull();
	});

	it('marks a pair uncertain when either side is not assessable', () => {
		expect(suggestChange('unknown', 'present', 'consecutive')).toBe('uncertain');
		expect(suggestChange('absent', 'not_assessable', 'manual')).toBe('uncertain');
	});

	it('makes no suggestion until both photos are labelled', () => {
		expect(suggestChange('present', undefined, 'consecutive')).toBeNull();
	});
});

describe('parseQualityFlags', () => {
	it('drops unknown flags and bad JSON', () => {
		expect(parseQualityFlags('["blur","nope"]')).toEqual(['blur']);
		expect(parseQualityFlags('not json')).toEqual([]);
		expect(parseQualityFlags(null)).toEqual([]);
	});
});

describe('condition lists', () => {
	it('parses "id: Label" lines, defaulting the label from the id', () => {
		expect(parseConditionList('green: Green\n\n  some_brown  \nmostly_brown: Mostly: brown')).toEqual([
			{ id: 'green', label: 'Green' },
			{ id: 'some_brown', label: 'some brown' },
			{ id: 'mostly_brown', label: 'Mostly: brown' }
		]);
		expect(parseConditionList('  \n')).toEqual([]);
	});

	it('rejects lists that would make labels ambiguous', () => {
		expect(parseConditionList('Green\nbrown')).toMatch(/lower_snake_case/);
		expect(parseConditionList('green\nunclear')).toMatch(/always offered/);
		expect(parseConditionList('green\ngreen')).toMatch(/twice/);
		expect(parseConditionList('green')).toMatch(/at least two/);
	});

	it('round-trips through the editor format', () => {
		const list = [
			{ id: 'few', label: '1–10 blooms' },
			{ id: 'many', label: 'More than 50' }
		];
		expect(parseConditionList(formatConditionList(list))).toEqual(list);
	});

	it('always offers unclear after a feature’s own conditions, and nothing for presence-only features', () => {
		const f = { conditions: [{ id: 'green', label: 'Green' }, { id: 'brown', label: 'Brown' }] };
		expect(conditionOptions(f).map((c) => c.id)).toEqual(['green', 'brown', 'unclear']);
		expect(isCondition(f, 'unclear')).toBe(true);
		expect(isCondition(f, 'purple')).toBe(false);
		expect(conditionOptions({ conditions: [] })).toEqual([]);
		expect(isCondition({ conditions: [] }, 'unclear')).toBe(false);
	});
});
