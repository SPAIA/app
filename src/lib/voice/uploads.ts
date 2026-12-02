import { CAPTURE_CONFIG, type UtteranceUpload } from './config';
import type { SessionAuth } from './capture';
import type { CapturedUtterance } from './segmenter';
import { encodeWav } from './wav';
import type { Resolution } from './resolve';

export type UploadState = 'saving' | 'saved' | 'failed';

export interface UploadOutcome {
	state: UploadState;
	transcript: string | null;
	/** The sightings the server named in it; null when it found none it could name, or failed. */
	resolution: Resolution | null;
}

/** Backoff between attempts. 409 (session not synced yet), 5xx and network errors are retried; other 4xx are final. */
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000, 120000];

class FinalUploadError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Uploads one utterance's audio and metadata, retrying in the background
 * until the server has it. The server dedupes on the utterance id, so a
 * retry after a lost response can't store it twice.
 *
 * Kept in memory only: an utterance still unsent when the page is closed is
 * lost. Fine for testing; persist to IndexedDB if voice becomes the main
 * way to count.
 */
export async function uploadUtterance(
	utterance: CapturedUtterance,
	ctx: { auth: SessionAuth; language: string | null; consentedAt: string }
): Promise<UploadOutcome> {
	const meta: UtteranceUpload = {
		id: utterance.id,
		sessionId: ctx.auth.sessionId,
		writeToken: ctx.auth.writeToken,
		audioStartedAt: utterance.audioStartedAt,
		speechStartedAt: utterance.speechStartedAt,
		speechEndedAt: utterance.speechEndedAt,
		closedAt: utterance.closedAt,
		closeReason: utterance.closeReason,
		turnChecks: utterance.turnChecks,
		captureConfig: CAPTURE_CONFIG,
		language: ctx.language,
		consentedAt: ctx.consentedAt
	};
	const audio = encodeWav(utterance.samples, utterance.sampleRate);

	for (let attempt = 0; ; attempt++) {
		try {
			const form = new FormData();
			form.set('meta', JSON.stringify(meta));
			form.set('audio', audio, `${utterance.id}.wav`);
			const res = await fetch('/api/voice/utterances', { method: 'POST', body: form });
			if (res.ok) {
				const body = (await res.json()) as { transcript: string | null; resolution?: Resolution | null };
				return { state: 'saved', transcript: body.transcript, resolution: body.resolution ?? null };
			}
			if (res.status !== 409 && res.status < 500) throw new FinalUploadError(`upload ${res.status}`);
		} catch (err) {
			if (err instanceof FinalUploadError) return { state: 'failed', transcript: null, resolution: null };
			// Network error — retry below.
		}
		if (attempt >= RETRY_DELAYS_MS.length) return { state: 'failed', transcript: null, resolution: null };
		await sleep(RETRY_DELAYS_MS[attempt]);
	}
}
