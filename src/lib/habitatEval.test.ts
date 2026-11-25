import { describe, expect, it } from 'vitest';
import { parseQualityFlags, suggestChange } from './habitatEval';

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
