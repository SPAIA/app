import { bytesToBase64 } from '$lib/server/base64';
import { STT_MODEL, sttOptions } from '$lib/voice/stt';
import type { WorkersAI } from './workersAi';

export { STT_MODEL };

export interface Transcription {
	text: string;
	/** The vocabulary hint Whisper was given, stored with the utterance. */
	prompt: string;
	/** Full response — segments, word timings, detected language — kept for evaluation. */
	raw: unknown;
}

/**
 * Speech-to-text for one utterance, with the vocabulary hint and language
 * from $lib/voice/stt (where the choice is written up). Re-run stored
 * recordings against a change there with `npm run voice:stt`.
 */
export async function transcribe(ai: WorkersAI, wav: ArrayBuffer, language: string | null): Promise<Transcription> {
	const options = sttOptions(language);
	const raw = (await ai.run(STT_MODEL, { audio: bytesToBase64(new Uint8Array(wav)), ...options })) as { text?: unknown };
	if (typeof raw?.text !== 'string') throw new Error('Unexpected speech-to-text response');
	return { text: raw.text.trim(), prompt: options.initial_prompt, raw };
}
