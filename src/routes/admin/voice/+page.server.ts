import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/db/habitatEval';
import { listRecentVoiceUtterances } from '$lib/server/db/voiceUtterances';
import type { TurnCheck } from '$lib/voice/config';

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/voice');
	const { db } = await requireAdmin(locals, platform);
	const rows = await listRecentVoiceUtterances(db, 200);

	return {
		utterances: rows.map((r) => ({
			id: r.id,
			sessionId: r.session_id,
			spotName: r.spot_name,
			speechStartedAt: r.speech_started_at,
			durationMs: r.duration_ms,
			closeReason: r.close_reason,
			turnChecks: JSON.parse(r.turn_checks) as TurnCheck[],
			language: r.language,
			transcript: r.transcript,
			sttError: r.stt_error,
			hasAudio: r.r2_key != null
		}))
	};
};
