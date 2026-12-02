import type { D1Database } from './d1';

export type VoiceCloseReason = 'smart_turn' | 'silence_timeout' | 'max_length' | 'stopped';

export interface VoiceUtterance {
	id: string;
	session_id: string;
	r2_key: string | null;
	mime_type: string;
	bytes: number;
	sample_rate: number;
	duration_ms: number;
	audio_started_at: string;
	speech_started_at: string;
	speech_ended_at: string;
	closed_at: string;
	close_reason: VoiceCloseReason;
	/** JSON string — see TurnCheck in $lib/voice/segmenter. */
	turn_checks: string;
	capture_config: string | null;
	language: string | null;
	transcript: string | null;
	stt_model: string | null;
	stt_prompt: string | null;
	stt_raw: string | null;
	stt_error: string | null;
	consented_at: string;
	audio_delete_after: string | null;
	created_at: string;
	/** JSON Resolution from $lib/voice/resolve (migration 0046); null until resolved, or when it failed. */
	resolution: string | null;
	resolver_version: string | null;
	resolver_model: string | null;
	resolution_error: string | null;
	resolved_at: string | null;
}

export type NewVoiceUtterance = Omit<
	VoiceUtterance,
	| 'transcript'
	| 'stt_model'
	| 'stt_prompt'
	| 'stt_raw'
	| 'stt_error'
	| 'audio_delete_after'
	| 'created_at'
	| 'resolution'
	| 'resolver_version'
	| 'resolver_model'
	| 'resolution_error'
	| 'resolved_at'
>;

export async function getVoiceUtterance(db: D1Database, id: string): Promise<VoiceUtterance | null> {
	return db.prepare('SELECT * FROM voice_utterances WHERE id = ?').bind(id).first<VoiceUtterance>();
}

/** Inserts the row before transcription, so the audio is on record even if speech-to-text fails. A retried upload (same id) is a no-op. */
export async function insertVoiceUtterance(db: D1Database, u: NewVoiceUtterance): Promise<void> {
	await db
		.prepare(`
			INSERT INTO voice_utterances (
				id, session_id, r2_key, mime_type, bytes, sample_rate, duration_ms,
				audio_started_at, speech_started_at, speech_ended_at, closed_at, close_reason,
				turn_checks, capture_config, language, consented_at
			)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO NOTHING
		`)
		.bind(
			u.id,
			u.session_id,
			u.r2_key,
			u.mime_type,
			u.bytes,
			u.sample_rate,
			u.duration_ms,
			u.audio_started_at,
			u.speech_started_at,
			u.speech_ended_at,
			u.closed_at,
			u.close_reason,
			u.turn_checks,
			u.capture_config,
			u.language,
			u.consented_at
		)
		.run();
}

export async function saveTranscription(
	db: D1Database,
	id: string,
	result: { transcript: string | null; model: string; prompt: string | null; raw: unknown; error: string | null }
): Promise<void> {
	await db
		.prepare('UPDATE voice_utterances SET transcript = ?, stt_model = ?, stt_prompt = ?, stt_raw = ?, stt_error = ? WHERE id = ?')
		.bind(
			result.transcript,
			result.model,
			result.prompt,
			result.raw == null ? null : JSON.stringify(result.raw),
			result.error,
			id
		)
		.run();
}

/**
 * The utterance spoken just before this one in the same session, if it has a
 * transcript: context for the resolver when a name runs across two utterances.
 */
export async function previousUtterance(
	db: D1Database,
	sessionId: string,
	speechStartedAt: string
): Promise<Pick<VoiceUtterance, 'id' | 'transcript' | 'speech_started_at' | 'duration_ms'> | null> {
	return db
		.prepare(`
			SELECT id, transcript, speech_started_at, duration_ms FROM voice_utterances
			WHERE session_id = ? AND speech_started_at < ? AND transcript IS NOT NULL
			ORDER BY speech_started_at DESC LIMIT 1
		`)
		.bind(sessionId, speechStartedAt)
		.first<Pick<VoiceUtterance, 'id' | 'transcript' | 'speech_started_at' | 'duration_ms'>>();
}

/** Records what the resolver made of an utterance, or why it couldn't. Saving again replaces it. */
export async function saveResolution(
	db: D1Database,
	id: string,
	r: { resolution: unknown; version: string; model: string | null; error: string | null }
): Promise<void> {
	await db
		.prepare(`
			UPDATE voice_utterances
			SET resolution = ?, resolver_version = ?, resolver_model = ?, resolution_error = ?, resolved_at = datetime('now')
			WHERE id = ?
		`)
		.bind(r.resolution == null ? null : JSON.stringify(r.resolution), r.version, r.model, r.error, id)
		.run();
}

/** Newest first, for the admin review page — without the bulky raw speech-to-text payload. */
export async function listRecentVoiceUtterances(
	db: D1Database,
	limit = 200
): Promise<(Omit<VoiceUtterance, 'stt_raw'> & { spot_name: string | null })[]> {
	const result = await db
		.prepare(`
			SELECT
				v.id, v.session_id, v.r2_key, v.mime_type, v.bytes, v.sample_rate, v.duration_ms,
				v.audio_started_at, v.speech_started_at, v.speech_ended_at, v.closed_at, v.close_reason,
				v.turn_checks, v.capture_config, v.language, v.transcript, v.stt_model, v.stt_prompt,
				v.stt_error, v.consented_at, v.audio_delete_after, v.created_at,
				v.resolution, v.resolver_version, v.resolver_model, v.resolution_error, v.resolved_at,
				sp.name AS spot_name
			FROM voice_utterances v
			JOIN sessions s ON s.id = v.session_id
			LEFT JOIN spots sp ON sp.id = s.spot_id
			ORDER BY v.created_at DESC, v.speech_started_at DESC
			LIMIT ?
		`)
		.bind(limit)
		.all<Omit<VoiceUtterance, 'stt_raw'> & { spot_name: string | null }>();
	return result.results;
}

export async function getAllVoiceUtterancesForExport(db: D1Database): Promise<Record<string, unknown>[]> {
	const result = await db
		.prepare(`
			SELECT
				id, session_id, duration_ms, audio_started_at, speech_started_at, speech_ended_at, closed_at,
				close_reason, turn_checks, capture_config, language, transcript, stt_model, stt_prompt, stt_error,
				consented_at, r2_key IS NOT NULL AS has_audio, created_at
			FROM voice_utterances
			ORDER BY speech_started_at ASC
		`)
		.all<Record<string, unknown>>();
	return result.results;
}
