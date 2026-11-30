import { bytesToBase64 } from '$lib/server/base64';
import type { WorkersAI } from './workersAi';

export const SMART_TURN_MODEL = '@cf/pipecat-ai/smart-turn-v2';

/** Smart Turn looks at the last few seconds only; anything older is trimmed off before sending. */
export const SMART_TURN_MAX_MS = 8000;

export interface TurnResult {
	isComplete: boolean;
	probability: number;
}

/**
 * Asks Smart Turn whether the speaker has finished, from the audio alone
 * (intonation and pacing, not words).
 *
 * The audio must go as raw float32 PCM with dtype 'float32'. Sending the
 * WAV file's bytes instead is accepted without error but gives wrong
 * answers: in testing, a clearly unfinished phrase ("...looks a bit like a")
 * scored 0.95 complete as WAV and 0.009 as float32.
 */
export async function detectTurnEnd(ai: WorkersAI, samples: Float32Array): Promise<TurnResult> {
	const pcm = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
	const result = (await ai.run(SMART_TURN_MODEL, { audio: bytesToBase64(pcm), dtype: 'float32' })) as {
		is_complete?: unknown;
		probability?: unknown;
	};
	if (typeof result?.is_complete !== 'boolean' || typeof result?.probability !== 'number') {
		throw new Error('Unexpected Smart Turn response');
	}
	return { isComplete: result.is_complete, probability: result.probability };
}
