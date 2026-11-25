import { describe, expect, it } from 'vitest';
import en from './en.json';
import de from './de.json';
import nl from './nl.json';

const patchKeys = Object.keys(en).filter((key) => key.startsWith('landing.patch.'));
const requiredKeys = ['landing.hero.headline', 'landing.hero.cta.login', ...patchKeys];

describe('photo-first homepage translations', () => {
	for (const [language, messages] of Object.entries({ en, de, nl })) {
		const translations: Record<string, string> = messages;

		it(`provides every homepage message in ${language}`, () => {
			for (const key of requiredKeys) {
				expect(translations[key], key).toBeTypeOf('string');
				expect(translations[key]?.trim().length, key).toBeGreaterThan(0);
			}
			expect(Object.keys(messages).filter((key) => key.startsWith('landing.patch.')).sort())
				.toEqual([...patchKeys].sort());
		});

		it(`includes the patch-size guidance and all three steps in ${language}`, () => {
			expect(translations['landing.patch.intro']).toContain('1 × 1');
			for (const step of ['find', 'photo', 'discover']) {
				for (const field of ['title', 'body']) {
					expect(translations[`landing.patch.steps.${step}.${field}`]).toBeTruthy();
				}
			}
		});
	}
});