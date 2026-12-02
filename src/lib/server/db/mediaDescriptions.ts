import type { D1Database } from './d1';

/** One row of media_descriptions (migrations/0045_media_descriptions.sql). */
export interface MediaDescription {
	media_id: string;
	prompt_version: string;
	provider: string;
	model: string;
	/** JSON (see Description in $lib/habitatEvalDescribe); null when the call failed. */
	description: string | null;
	error: string | null;
	latency_ms: number | null;
	/** The eval describe run that made it; null when the app made it on upload. */
	run_id: string | null;
}

export async function saveMediaDescription(db: D1Database, d: MediaDescription): Promise<void> {
	await db
		.prepare(`
			INSERT INTO media_descriptions (media_id, prompt_version, provider, model, description, error, latency_ms, run_id)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`)
		.bind(d.media_id, d.prompt_version, d.provider, d.model, d.description, d.error, d.latency_ms, d.run_id)
		.run();
}

/** The newest usable description of a photo, optionally from one prompt version only. */
export async function latestMediaDescription(
	db: D1Database,
	mediaId: string,
	promptVersion?: string
): Promise<(MediaDescription & { created_at: string }) | null> {
	return db
		.prepare(`
			SELECT media_id, prompt_version, provider, model, description, error, latency_ms, run_id, created_at
			FROM media_descriptions
			WHERE media_id = ? AND description IS NOT NULL AND (? IS NULL OR prompt_version = ?)
			ORDER BY created_at DESC, id DESC LIMIT 1
		`)
		.bind(mediaId, promptVersion ?? null, promptVersion ?? null)
		.first<MediaDescription & { created_at: string }>();
}

/** Every usable description of a photo, newest first: the app's own and any from eval describe runs. */
export async function listMediaDescriptions(
	db: D1Database,
	mediaId: string
): Promise<(MediaDescription & { id: number; created_at: string })[]> {
	const { results } = await db
		.prepare(`
			SELECT id, media_id, prompt_version, provider, model, description, error, latency_ms, run_id, created_at
			FROM media_descriptions
			WHERE media_id = ? AND description IS NOT NULL
			ORDER BY created_at DESC, id DESC
		`)
		.bind(mediaId)
		.all<MediaDescription & { id: number; created_at: string }>();
	return results;
}
