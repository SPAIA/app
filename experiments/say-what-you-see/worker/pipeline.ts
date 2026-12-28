// Runs a recording through one version of the software. The transcription
// settings, prompt, name matching and AI client are the SPAIA app's own,
// imported from its source, so this tests what the app does.

import { bytesToBase64 } from '../../../src/lib/server/base64';
import { chatJson, type LlmEnv } from '../../../src/lib/server/llm';
import { resolveUtterance, type Resolution } from '../../../src/lib/voice/resolve';
import { isHintEcho, STT_MODEL, sttOptions } from '../../../src/lib/voice/stt';
import berlin from '../data/berlin.json';
import type { Lang } from '../data/items';
import type { Hint, Speech, Variant } from './variants';

export interface PipelineEnv {
	AI: Ai;
	VERDA_INFERENCE_BASE_URL?: string;
	VERDA_INFERENCE_API_KEY?: string;
}

const NOVA_MODEL = '@cf/deepgram/nova-3';

type RunAi = (model: string, input: Record<string, unknown>) => Promise<any>;

/** Common and Latin names of the species in the Berlin hint, for Nova's keyterms. */
export function berlinTerms(lang: Lang): string[] {
	const inHint = new Set(berlin.hints[lang].species);
	return berlin.species
		.filter((s) => inHint.has(s.name))
		.flatMap((s) => [(s.common as Partial<Record<Lang, string>>)[lang], s.name])
		.filter((n): n is string => !!n);
}

async function transcribe(env: PipelineEnv, wav: ArrayBuffer, durationMs: number, lang: Lang, speech: Speech, hint: Hint) {
	const run = env.AI.run.bind(env.AI) as unknown as RunAi;
	if (speech === 'nova') {
		const out = await run(NOVA_MODEL, {
			audio: { body: new Response(wav).body, contentType: 'audio/wav' },
			language: lang,
			...(hint === 'berlin' ? { keyterm: berlinTerms(lang) } : {})
		});
		const text = out?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
		if (typeof text !== 'string') throw new Error('Unexpected answer from Nova-3');
		return text.trim();
	}
	const app = sttOptions(lang);
	const prompt = hint === 'app' ? app.initial_prompt : hint === 'berlin' ? berlin.hints[lang].text : undefined;
	const out = await run(STT_MODEL, {
		audio: bytesToBase64(new Uint8Array(wav)),
		language: app.language,
		...(prompt ? { initial_prompt: prompt } : {})
	});
	if (typeof out?.text !== 'string') throw new Error('Unexpected answer from Whisper');
	const text = out.text.trim();
	// The app throws these away too: Whisper repeating its hint over near-silence.
	return hint === 'app' && isHintEcho(text, durationMs) ? '' : text;
}

/** Added to the app's prompt when a variant uses the Berlin list. */
export function listPrompt(lang: Lang): string {
	const lines = berlin.species.map((s) => {
		const common = (s.common as Partial<Record<Lang, string>>)[lang];
		return common ? `${s.name} (${common})` : s.name;
	});
	return `

Insects often recorded near the observer:
${lines.join('; ')}
Use this list only to repair words that are garbled or misspelled: if they sound like a name on it, that is probably what was said. Never replace a name you can read clearly with one from the list, and never pick a species from it when the observer named only a broader group. Many insects that aren't on the list live here too.`;
}

export async function resolveText(env: PipelineEnv, transcript: string, lang: Lang, list: boolean): Promise<Resolution> {
	// Verda only. The app falls back to other providers, but the consent text
	// names one, and results from different models shouldn't be mixed.
	const llmEnv: LlmEnv = {
		VERDA_INFERENCE_BASE_URL: env.VERDA_INFERENCE_BASE_URL,
		VERDA_INFERENCE_API_KEY: env.VERDA_INFERENCE_API_KEY
	};
	return resolveUtterance({
		transcript,
		llm: async (system, text) =>
			(await chatJson(llmEnv, { system: list ? system + listPrompt(lang) : system, text, temperature: 0 })).text,
		fetch: cachedFetch
	});
}

// GBIF gets the same few names again and again; remember its answers while this Worker instance lives.
const gbif = new Map<string, string>();
const cachedFetch = (async (input: RequestInfo | URL) => {
	const url = String(input);
	const hit = gbif.get(url);
	if (hit) return new Response(hit);
	const res = await fetch(url);
	if (!res.ok) return res;
	const body = await res.text();
	if (gbif.size < 2000) gbif.set(url, body);
	return new Response(body);
}) as typeof fetch;

export interface Outcome {
	variant: string;
	transcript: string | null;
	resolution: Resolution | null;
	error: string | null;
	ms: number;
}

/** Runs a promise and says how long it took. */
async function timed<T>(work: Promise<T>): Promise<{ value: T; ms: number }> {
	const started = Date.now();
	return { value: await work, ms: Date.now() - started };
}

/**
 * Runs one recording through several variants. It transcribes once per speech
 * model and hint, and matches names once per transcript, one at a time:
 * Verda limits requests a minute, and people taking part need them too.
 */
export async function runVariants(
	env: PipelineEnv,
	wav: ArrayBuffer,
	durationMs: number,
	lang: Lang,
	variants: Variant[]
): Promise<Outcome[]> {
	const speechKey = (v: Variant) => `${v.speech}/${v.hint}`;
	const toHear = [...new Map(variants.map((v) => [speechKey(v), v])).values()];
	const settled = await Promise.allSettled(toHear.map((v) => timed(transcribe(env, wav, durationMs, lang, v.speech, v.hint))));
	const heard = new Map(toHear.map((v, i) => [speechKey(v), settled[i]]));

	const matched = new Map<string, { value: Resolution; ms: number }>();
	const outcomes: Outcome[] = [];
	for (const v of variants) {
		const h = heard.get(speechKey(v))!;
		if (h.status === 'rejected') {
			outcomes.push({ variant: v.id, transcript: null, resolution: null, error: messageOf(h.reason), ms: 0 });
			continue;
		}
		const transcript = h.value.value;
		try {
			const key = `${v.list}/${transcript}`;
			if (!matched.has(key)) {
				matched.set(
					key,
					transcript
						? await timed(resolveText(env, transcript, lang, v.list))
						: { value: { version: 'silence', sightings: [], ignored: [] }, ms: 0 }
				);
			}
			const m = matched.get(key)!;
			outcomes.push({ variant: v.id, transcript, resolution: m.value, error: null, ms: h.value.ms + m.ms });
		} catch (e) {
			outcomes.push({ variant: v.id, transcript, resolution: null, error: messageOf(e), ms: h.value.ms });
		}
	}
	return outcomes;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
