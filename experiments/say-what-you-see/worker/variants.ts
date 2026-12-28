// The versions of the software being compared. Each recording goes through
// all of them, so every comparison is between the same voices saying the same
// words. To test another speech model, add it to `transcribe` in pipeline.ts
// and list it here; "Run comparisons" on /admin fills in what's missing.

import type { Lang } from '../data/items';

/** The vocabulary a speech model is told to expect. */
export type Hint = 'none' | 'app' | 'berlin';
export type Speech = 'whisper' | 'nova';

export interface Variant {
	id: string;
	label: string;
	speech: Speech;
	hint: Hint;
	/** Whether the name-matching step also gets the Berlin list of 200 species. */
	list: boolean;
	/** Languages it works in, when not all: Nova-3 only takes a vocabulary in English. */
	langs?: Lang[];
}

/** What the SPAIA app does today, and what participants see on their result card. */
export const LIVE = 'whisper-app';

export const VARIANTS: Variant[] = [
	{ id: 'whisper-none', label: 'Whisper, no hint', speech: 'whisper', hint: 'none', list: false },
	{ id: LIVE, label: "Whisper, the app's hint (live)", speech: 'whisper', hint: 'app', list: false },
	{ id: 'whisper-berlin', label: 'Whisper, Berlin hint', speech: 'whisper', hint: 'berlin', list: false },
	{ id: 'whisper-app-list', label: "Whisper, the app's hint + Berlin list for matching", speech: 'whisper', hint: 'app', list: true },
	{ id: 'whisper-berlin-list', label: 'Whisper, Berlin hint + Berlin list for matching', speech: 'whisper', hint: 'berlin', list: true },
	{ id: 'nova-none', label: 'Nova-3, no hint', speech: 'nova', hint: 'none', list: false },
	{ id: 'nova-berlin', label: 'Nova-3, Berlin hint', speech: 'nova', hint: 'berlin', list: false, langs: ['en'] },
	{ id: 'nova-berlin-list', label: 'Nova-3, Berlin hint + Berlin list for matching', speech: 'nova', hint: 'berlin', list: true, langs: ['en'] }
];

/** The variants to compare for one language, or, without one, those that work in all of them. */
export const variantsFor = (lang: Lang | null) => VARIANTS.filter((v) => !v.langs || (lang !== null && v.langs.includes(lang)));
