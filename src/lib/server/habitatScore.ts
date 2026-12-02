import type { Cookies } from '@sveltejs/kit';
import { z } from 'zod';
import type { HabitatRead } from '$lib/habitat';
import { buildScorePrompt, scoreMessage, type HabitatLang } from '$lib/habitatScorePrompt';
import { describePhoto } from '$lib/server/describePhoto';
import { chatJson, parseJsonAnswer, type LlmEnv } from '$lib/server/llm';

export type { HabitatLang };

/** Anonymous visitors get this many scans before /habitat asks them to sign up. */
export const FREE_HABITAT_SCANS = 3;

const SCAN_COOKIE = 'spaia_habitat_scans';

// A cookie, not a DB row: anonymous visitors have no id to key on, and this
// only needs to stop casual reuse — clearing cookies resets it, which is fine.
export function readHabitatScanCount(cookies: Cookies): number {
	const n = Number(cookies.get(SCAN_COOKIE));
	return Number.isInteger(n) && n > 0 ? n : 0;
}

export function writeHabitatScanCount(cookies: Cookies, count: number) {
	cookies.set(SCAN_COOKIE, String(count), {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 365
	});
}

export function toHabitatLang(value: unknown): HabitatLang {
	return value === 'de' || value === 'nl' ? value : 'en';
}

// Lenient on the score (models sometimes send 78.0 or "78") but strict on
// shape — a missing feature means the card would render broken.
const HabitatReadSchema = z.object({
	score: z.coerce.number().min(0).max(100).transform(Math.round),
	features: z
		.array(z.object({ emoji: z.string().trim().min(1).max(16), text: z.string().trim().min(1).max(80) }))
		.min(3)
		.transform((a) => a.slice(0, 3))
});

export class HabitatScoreError extends Error {}

const SCORE_ATTEMPTS = 2;

/**
 * An insect-friendliness score plus the three features behind it, in two
 * steps: describe the photo without any rubric, then score the description
 * ($lib/habitatScorePrompt). Nothing is stored; /habitat promises that.
 */
export async function scoreHabitatPhoto(params: {
	llm: LlmEnv;
	imageBytes: ArrayBuffer;
	mimeType: string;
	lang?: HabitatLang;
}): Promise<HabitatRead> {
	const described = await describePhoto(params.llm, { bytes: params.imageBytes, mimeType: params.mimeType });
	if (!described.description) throw new HabitatScoreError(`Describing the photo failed: ${described.error}`);

	let problem = '';
	for (let attempt = 1; attempt <= SCORE_ATTEMPTS; attempt++) {
		const { text, finishReason } = await chatJson(params.llm, {
			system: buildScorePrompt(params.lang ?? 'en'),
			text: scoreMessage(described.description)
		});
		if (!text) {
			problem = `empty answer (${finishReason ?? 'no finish reason'})`;
			continue;
		}
		let parsed: unknown;
		try {
			parsed = parseJsonAnswer(text);
		} catch {
			problem = `invalid JSON: ${text.slice(0, 200)}`;
			continue;
		}
		const result = HabitatReadSchema.safeParse(parsed);
		if (result.success) return result.data;
		problem = `unexpected shape: ${result.error.message}`;
	}
	throw new HabitatScoreError(`Scoring the description failed: ${problem}`);
}
