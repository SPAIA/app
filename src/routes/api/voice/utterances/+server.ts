import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { CAPTURE_CONFIG, UtteranceUploadSchema } from '$lib/voice/config';
import { authorizeSessionWrite } from '$lib/server/db/sessions';
import { getVoiceUtterance, insertVoiceUtterance, saveTranscription } from '$lib/server/db/voiceUtterances';
import { STT_MODEL, transcribe } from '$lib/server/voice/transcribe';
import { InvalidWavError, parseWav, VOICE_SAMPLE_RATE } from '$lib/server/voice/wav';

/** The longest utterance the client sends, as 16-bit PCM, with some slack. */
const MAX_AUDIO_BYTES = Math.ceil(((CAPTURE_CONFIG.maxUtteranceMs + 2000) / 1000) * VOICE_SAMPLE_RATE * 2) + 1024;

/**
 * Stores one spoken utterance from a count: the audio goes to R2 (MEDIA,
 * under voice/ — not a `media` row, so it's never publicly served), the row
 * goes in voice_utterances, then the audio is transcribed and the
 * transcript returned.
 *
 * Idempotent on the client-minted utterance id: a retry after a lost
 * response returns the stored row instead of storing it twice. 409 means
 * the session itself hasn't synced yet — the client retries.
 */
export const POST: RequestHandler = async ({ request, platform, locals }) => {
	const db = platform?.env?.DB;
	const bucket = platform?.env?.MEDIA;
	const ai = platform?.env?.AI;
	if (!db || !bucket) return json({ error: 'Storage unavailable' }, { status: 503 });

	const form = await request.formData();
	const metaRaw = form.get('meta');
	const audio = form.get('audio');
	if (typeof metaRaw !== 'string' || !(audio instanceof File)) {
		return json({ error: 'meta and audio are required' }, { status: 400 });
	}
	if (audio.size > MAX_AUDIO_BYTES) return json({ error: 'Audio too long' }, { status: 413 });

	let metaJson: unknown;
	try {
		metaJson = JSON.parse(metaRaw);
	} catch {
		return json({ error: 'Invalid meta' }, { status: 400 });
	}
	const parsed = UtteranceUploadSchema.safeParse(metaJson);
	if (!parsed.success) return json({ error: 'Invalid meta' }, { status: 400 });
	const meta = parsed.data;

	const auth = await authorizeSessionWrite(db, meta.sessionId, meta.writeToken, locals.user?.id ?? null);
	if (auth === 'missing') return json({ error: 'Session not synced yet' }, { status: 409 });
	if (auth === 'forbidden') return json({ error: 'Forbidden' }, { status: 403 });

	const existing = await getVoiceUtterance(db, meta.id);
	if (existing) {
		if (existing.session_id !== meta.sessionId) return json({ error: 'Forbidden' }, { status: 403 });
		return json({ id: existing.id, transcript: existing.transcript });
	}

	const bytes = await audio.arrayBuffer();
	let durationMs: number;
	try {
		durationMs = parseWav(bytes).durationMs;
	} catch (err) {
		if (err instanceof InvalidWavError) return json({ error: err.message }, { status: 400 });
		throw err;
	}

	const r2Key = `voice/${meta.sessionId}/${meta.id}.wav`;
	await bucket.put(r2Key, bytes, { httpMetadata: { contentType: 'audio/wav' } });
	await insertVoiceUtterance(db, {
		id: meta.id,
		session_id: meta.sessionId,
		r2_key: r2Key,
		mime_type: 'audio/wav',
		bytes: bytes.byteLength,
		sample_rate: VOICE_SAMPLE_RATE,
		duration_ms: durationMs,
		audio_started_at: meta.audioStartedAt,
		speech_started_at: meta.speechStartedAt,
		speech_ended_at: meta.speechEndedAt,
		closed_at: meta.closedAt,
		close_reason: meta.closeReason,
		turn_checks: JSON.stringify(meta.turnChecks),
		capture_config: JSON.stringify(meta.captureConfig),
		language: meta.language,
		consented_at: meta.consentedAt
	});

	// The recording is safely stored from here on; a failed transcription is
	// recorded (stt_error) and can be redone from the audio later.
	let transcript: string | null = null;
	if (ai) {
		try {
			const result = await transcribe(ai, bytes, meta.language);
			transcript = result.text;
			await saveTranscription(db, meta.id, { transcript, model: STT_MODEL, prompt: null, raw: result.raw, error: null });
		} catch (err) {
			console.error('Transcription failed', err);
			const message = (err instanceof Error ? err.message : String(err)).slice(0, 1000);
			await saveTranscription(db, meta.id, { transcript: null, model: STT_MODEL, prompt: null, raw: null, error: message });
		}
	}

	return json({ id: meta.id, transcript });
};
