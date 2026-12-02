// Runs the voice resolver ($lib/voice/resolve) on a freshly transcribed
// utterance, stores the result on its row and returns it, so the upload can
// hand the sightings straight back to the count. Never throws: a failure is
// stored as resolution_error and returned as null; the transcript stays, and
// `npm run voice:resolve -- --save --unresolved` can resolve it again later.

import type { D1Database } from '$lib/server/db/d1';
import { previousUtterance, saveResolution } from '$lib/server/db/voiceUtterances';
import { chatJson, type LlmEnv } from '$lib/server/llm';
import { PREVIOUS_WITHIN_S, RESOLVER_VERSION, resolveUtterance, type Llm, type Resolution } from '$lib/voice/resolve';

export async function resolveAndStore(
	env: LlmEnv & { DB: D1Database },
	u: { id: string; sessionId: string; speechStartedAt: string; transcript: string },
	deps: { fetch?: typeof fetch } = {}
): Promise<Resolution | null> {
	let model: string | null = null;
	const llm: Llm = async (system, user) => {
		const answer = await chatJson(env, { system, text: user, temperature: 0 });
		model = `${answer.provider}/${answer.model}`;
		return answer.text;
	};
	try {
		const prev = await previousUtterance(env.DB, u.sessionId, u.speechStartedAt);
		const gapS = prev ? (Date.parse(u.speechStartedAt) - Date.parse(prev.speech_started_at) - prev.duration_ms) / 1000 : Infinity;
		const previous =
			prev?.transcript && gapS <= PREVIOUS_WITHIN_S
				? { id: prev.id, transcript: prev.transcript, secondsBefore: Math.max(0, gapS) }
				: null;
		const r = await resolveUtterance({ transcript: u.transcript, previous, llm, fetch: deps.fetch ?? fetch });
		const resolution: Resolution = { ...r, previous_utterance_id: previous?.id ?? null };
		await saveResolution(env.DB, u.id, { resolution, version: r.version, model, error: null });
		return resolution;
	} catch (e) {
		const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
		await saveResolution(env.DB, u.id, { resolution: null, version: RESOLVER_VERSION, model, error: message }).catch((err) =>
			console.error('Saving voice resolution failed', u.id, err)
		);
		return null;
	}
}
