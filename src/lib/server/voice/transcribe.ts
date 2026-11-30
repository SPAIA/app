import { bytesToBase64 } from '$lib/server/base64';
import type { WorkersAI } from './workersAi';

export const STT_MODEL = '@cf/openai/whisper-large-v3-turbo';

/** App locales Whisper is told to expect. Anything else is left to its own language detection. */
const STT_LANGUAGES = ['en', 'de', 'nl'];

export interface Transcription {
	text: string;
	/** Full response — segments, word timings, detected language — kept for evaluation. */
	raw: unknown;
}

/**
 * Speech-to-text for one utterance. No vocabulary hint for now: we store the
 * plain transcript and the audio, and compare hints/models on real recordings
 * before picking one (Latin names are the weak spot).
 */
export async function transcribe(ai: WorkersAI, wav: ArrayBuffer, language: string | null): Promise<Transcription> {
	const input: Record<string, unknown> = { audio: bytesToBase64(new Uint8Array(wav)) };
	if (language && STT_LANGUAGES.includes(language)) input.language = language;

	const raw = (await ai.run(STT_MODEL, input)) as { text?: unknown };
	if (typeof raw?.text !== 'string') throw new Error('Unexpected speech-to-text response');
	return { text: raw.text.trim(), raw };
}
