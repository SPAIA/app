import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authorizeSessionWrite } from '$lib/server/db/sessions';
import { detectTurnEnd, SMART_TURN_MAX_MS } from '$lib/server/voice/smartTurn';
import { InvalidWavError, parseWav, VOICE_SAMPLE_RATE } from '$lib/server/voice/wav';

/** A little over Smart Turn's window, as 16-bit PCM plus header — the client already trims to the window. */
const MAX_BYTES = Math.ceil(((SMART_TURN_MAX_MS + 2000) / 1000) * VOICE_SAMPLE_RATE * 2) + 1024;

/**
 * "Has the speaker finished?" for an utterance in progress — called on each
 * pause while voice capture is on. Body: the utterance's audio so far as a
 * 16 kHz mono 16-bit WAV. Nothing is stored here; the turn answers travel
 * with the finished utterance to POST /api/voice/utterances.
 *
 * Gated on the session's write credential, the same as syncing it, so the
 * endpoint can't be used as a free Workers AI proxy.
 */
export const POST: RequestHandler = async ({ request, platform, locals }) => {
	const db = platform?.env?.DB;
	const ai = platform?.env?.AI;
	if (!db || !ai) return json({ error: 'Unavailable' }, { status: 503 });

	const sessionId = request.headers.get('x-session-id');
	const writeToken = request.headers.get('x-write-token');
	if (!sessionId || !writeToken) return json({ error: 'Missing session' }, { status: 400 });

	const auth = await authorizeSessionWrite(db, sessionId, writeToken, locals.user?.id ?? null);
	if (auth === 'missing') return json({ error: 'Session not synced yet' }, { status: 409 });
	if (auth === 'forbidden') return json({ error: 'Forbidden' }, { status: 403 });

	const body = await request.arrayBuffer();
	if (body.byteLength > MAX_BYTES) return json({ error: 'Audio too long' }, { status: 413 });

	let samples: Float32Array;
	try {
		samples = parseWav(body).samples;
	} catch (err) {
		if (err instanceof InvalidWavError) return json({ error: err.message }, { status: 400 });
		throw err;
	}
	const window = samples.subarray(Math.max(0, samples.length - (SMART_TURN_MAX_MS * VOICE_SAMPLE_RATE) / 1000));

	try {
		return json(await detectTurnEnd(ai, window));
	} catch (err) {
		console.error('Smart Turn failed', err);
		return json({ error: 'Turn detection failed' }, { status: 502 });
	}
};
