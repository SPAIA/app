import { error } from '@sveltejs/kit';
import type { D1Database } from './d1';
import { getProfile } from './profiles';
import { parseConditions } from '$lib/habitatEval';
import type {
	Alignment,
	ChangeType,
	EvalFeature,
	PairKind,
	Presence,
	QualityFlag,
	Split,
	Viewpoint
} from '$lib/habitatEval';
import type { ReferenceLabel } from '$lib/habitatEvalScore';

/** Same gate as the rest of /admin: DB available, signed in, admin role. Throws otherwise. */
export async function requireAdmin(
	locals: App.Locals,
	platform: Readonly<App.Platform> | undefined
): Promise<{ db: D1Database; userId: string }> {
	const db = platform?.env?.DB as D1Database | undefined;
	if (!db) throw error(503, 'Database unavailable');
	if (!locals.user) throw error(401, 'Sign in required');
	const profile = await getProfile(db, locals.user.id);
	if (profile?.role !== 'admin') throw error(403, 'Admin only');
	return { db, userId: locals.user.id };
}

// ---------------------------------------------------------------- features

export async function listFeatures(db: D1Database, opts: { activeOnly?: boolean } = {}): Promise<EvalFeature[]> {
	const where = opts.activeOnly ? 'WHERE active = 1' : '';
	const { results } = await db
		.prepare(`SELECT id, label, group_name, definition, sort_order, active, revision, conditions FROM eval_features ${where} ORDER BY sort_order, id`)
		.all<Omit<EvalFeature, 'conditions'> & { conditions: string }>();
	return results.map((f) => ({ ...f, conditions: parseConditions(f.conditions) }));
}

type FeatureFields = Pick<EvalFeature, 'id' | 'label' | 'group_name' | 'definition' | 'sort_order' | 'conditions'>;

export async function createFeature(db: D1Database, f: FeatureFields): Promise<void> {
	await db
		.prepare('INSERT INTO eval_features (id, label, group_name, definition, sort_order, conditions) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(f.id, f.label, f.group_name, f.definition, f.sort_order, JSON.stringify(f.conditions))
		.run();
}

/**
 * Only a changed definition bumps the revision — that's the part presence
 * labels are made against. Relabelling or regrouping a feature doesn't
 * invalidate them, and neither does editing its conditions: a photo whose
 * condition was dropped from the list goes back in the queue on its own
 * (ITEM_LABELLED_SQL), without re-asking for presence everywhere.
 */
export async function updateFeature(db: D1Database, f: FeatureFields & Pick<EvalFeature, 'active'>): Promise<void> {
	await db
		.prepare(`
			UPDATE eval_features SET
				revision = revision + (definition != ?),
				label = ?, group_name = ?, definition = ?, sort_order = ?, active = ?, conditions = ?,
				updated_at = datetime('now')
			WHERE id = ?
		`)
		.bind(f.definition, f.label, f.group_name, f.definition, f.sort_order, f.active, JSON.stringify(f.conditions), f.id)
		.run();
}

// ---------------------------------------------------------------- enrolment

/**
 * Enrols every session photo at a spot with at least two of them. Idempotent:
 * photos already enrolled keep their flags and inclusion.
 */
export async function importSessionPhotos(db: D1Database): Promise<number> {
	const res = await db
		.prepare(`
			INSERT OR IGNORE INTO eval_items (media_id, spot_id, session_id, captured_at)
			SELECT m.id, se.spot_id, se.id, COALESCE(se.started_at, m.created_at)
			FROM media m
			JOIN sessions se ON m.entity_type = 'session' AND se.id = m.entity_id
			WHERE se.spot_id IN (
				SELECT se2.spot_id FROM media m2
				JOIN sessions se2 ON m2.entity_type = 'session' AND se2.id = m2.entity_id
				WHERE se2.spot_id IS NOT NULL
				GROUP BY se2.spot_id HAVING COUNT(*) > 1
			)
		`)
		.run();
	await db
		.prepare('INSERT OR IGNORE INTO eval_spots (spot_id) SELECT DISTINCT spot_id FROM eval_items')
		.run();
	return (res.meta as { changes?: number }).changes ?? 0;
}

/** Adds a pair for each neighbouring pair of included photos at every spot. Existing pairs are left alone. */
export async function generateConsecutivePairs(db: D1Database): Promise<number> {
	const { results } = await db
		.prepare('SELECT media_id, spot_id FROM eval_items WHERE included = 1 ORDER BY spot_id, captured_at, media_id')
		.all<{ media_id: string; spot_id: number }>();
	const stmts = [];
	for (let i = 1; i < results.length; i++) {
		const a = results[i - 1];
		const b = results[i];
		if (a.spot_id !== b.spot_id) continue;
		stmts.push(
			db
				.prepare("INSERT OR IGNORE INTO eval_pairs (spot_id, from_media_id, to_media_id, kind) VALUES (?, ?, ?, 'consecutive')")
				.bind(a.spot_id, a.media_id, b.media_id)
		);
	}
	if (!stmts.length) return 0;
	const out = await db.batch(stmts);
	return out.reduce((n, r) => n + ((r.meta as { changes?: number }).changes ?? 0), 0);
}

export async function addControlPair(db: D1Database, mediaId: string): Promise<number | null> {
	await db
		.prepare(`
			INSERT OR IGNORE INTO eval_pairs (spot_id, from_media_id, to_media_id, kind, alignment)
			SELECT spot_id, media_id, media_id, 'control_identical', 'aligned' FROM eval_items WHERE media_id = ?
		`)
		.bind(mediaId)
		.run();
	return db
		.prepare('SELECT id FROM eval_pairs WHERE from_media_id = ? AND to_media_id = ?')
		.bind(mediaId, mediaId)
		.first<number>('id');
}

export interface UploadSpot {
	id: number;
	name: string;
	enrolled: number;
}

/** Every spot, the ones already in the eval set first, for the upload picker. */
export async function listUploadSpots(db: D1Database): Promise<UploadSpot[]> {
	const { results } = await db
		.prepare(`
			SELECT sp.id, COALESCE(sp.name, sp.slug, 'Spot ' || sp.id) AS name,
				(SELECT COUNT(*) FROM eval_items i WHERE i.spot_id = sp.id) AS enrolled
			FROM spots sp ORDER BY enrolled > 0 DESC, name COLLATE NOCASE
		`)
		.all<UploadSpot>();
	return results;
}

/**
 * A photo already enrolled at this spot with the same capture time and file
 * size: almost certainly the same file, sent again after a half-finished
 * upload. Checked before anything is written so a retry is harmless.
 */
export async function findUploadedDuplicate(
	db: D1Database,
	spotId: number,
	capturedAt: string,
	bytes: number
): Promise<string | null> {
	return db
		.prepare(`
			SELECT i.media_id FROM eval_items i JOIN media m ON m.id = i.media_id
			WHERE i.spot_id = ? AND i.captured_at = ? AND m.bytes = ?
		`)
		.bind(spotId, capturedAt, bytes)
		.first<string>('media_id');
}

/**
 * Records a photo uploaded straight into the eval set, with no observation
 * session behind it. The media row hangs off the spot as a 'gallery' item
 * labelled 'habitat_eval': public spot pages only ever read the spot's
 * header_image, so these stay out of the app.
 *
 * Also enrols the spot's session photos, so a spot with a single visit photo
 * (which the session import skips) still pairs with the uploads. One batch,
 * so a failure leaves neither the media row nor the enrolment behind.
 */
export async function enrolUploadedPhoto(
	db: D1Database,
	p: {
		mediaId: string;
		spotId: number;
		capturedAt: string;
		viewpoint: Viewpoint;
		mimeType: string;
		bytes: number;
		width: number | null;
		height: number | null;
		fileName: string | null;
		uploadedBy: string;
	}
): Promise<void> {
	await db.batch([
		db
			.prepare(`
				INSERT INTO media (id, entity_type, entity_id, media_type, r2_key, mime_type, bytes, width, height, label, notes, uploaded_by)
				VALUES (?, 'spot', ?, 'gallery', ?, ?, ?, ?, ?, 'habitat_eval', ?, ?)
			`)
			.bind(p.mediaId, String(p.spotId), p.mediaId, p.mimeType, p.bytes, p.width, p.height, p.fileName, p.uploadedBy),
		db
			.prepare('INSERT INTO eval_items (media_id, spot_id, session_id, captured_at, viewpoint) VALUES (?, ?, NULL, ?, ?)')
			.bind(p.mediaId, p.spotId, p.capturedAt, p.viewpoint),
		db.prepare('INSERT OR IGNORE INTO eval_spots (spot_id) VALUES (?)').bind(p.spotId),
		db
			.prepare(`
				INSERT OR IGNORE INTO eval_items (media_id, spot_id, session_id, captured_at)
				SELECT m.id, se.spot_id, se.id, COALESCE(se.started_at, m.created_at)
				FROM media m JOIN sessions se ON m.entity_type = 'session' AND se.id = m.entity_id
				WHERE se.spot_id = ?
			`)
			.bind(p.spotId)
	]);
}

export async function setSpotSplit(db: D1Database, spotId: number, split: Split): Promise<void> {
	await db.prepare('UPDATE eval_spots SET split = ? WHERE spot_id = ?').bind(split, spotId).run();
}

// ---------------------------------------------------------------- overview

export interface OverviewItem {
	media_id: string;
	spot_id: number;
	captured_at: string;
	included: number;
	quality_flags: string;
	labelled: number; // 1 when this reviewer has a current-revision label for every active feature
}

export interface OverviewPair {
	id: number;
	spot_id: number;
	from_media_id: string;
	to_media_id: string;
	kind: PairKind;
	alignment: Alignment | null;
	labelled: number;
}

export interface OverviewSpot {
	spot_id: number;
	name: string;
	slug: string;
	split: Split;
}

// "Fully labelled" counts only labels at the feature's current revision, so
// editing a definition puts every photo labelled under the old one back in
// the queue. A 'present' label on a feature with conditions also needs one
// that's still in the feature's list ('unclear' always counts).
const ITEM_LABELLED_SQL = `
	(SELECT COUNT(*) FROM eval_labels l JOIN eval_features f ON f.id = l.feature_id AND f.active = 1 AND l.feature_revision = f.revision
	 WHERE l.media_id = i.media_id AND l.labeler_id = ?
	   AND (l.presence != 'present' OR json_array_length(f.conditions) = 0 OR l.condition = 'unclear'
	        OR EXISTS (SELECT 1 FROM json_each(f.conditions) c WHERE json_extract(c.value, '$.id') = l.condition)))
	>= (SELECT COUNT(*) FROM eval_features WHERE active = 1)`;

// A pair judged not comparable has nothing more to label, so it leaves the queue.
const PAIR_LABELLED_SQL = `
	(p.alignment = 'not_comparable' OR
	 (SELECT COUNT(*) FROM eval_pair_labels l JOIN eval_features f ON f.id = l.feature_id AND f.active = 1 AND l.feature_revision = f.revision
	  WHERE l.pair_id = p.id AND l.labeler_id = ?)
	 >= (SELECT COUNT(*) FROM eval_features WHERE active = 1))`;

// Pairs whose photos have since been excluded drop out of every list.
const PAIR_VISIBLE_SQL = `
	EXISTS (SELECT 1 FROM eval_items a WHERE a.media_id = p.from_media_id AND a.included = 1)
	AND EXISTS (SELECT 1 FROM eval_items b WHERE b.media_id = p.to_media_id AND b.included = 1)`;

export async function getOverview(db: D1Database, userId: string) {
	const [spots, items, pairs] = await Promise.all([
		db
			.prepare(`
				SELECT es.spot_id, sp.name, sp.slug, es.split FROM eval_spots es
				JOIN spots sp ON sp.id = es.spot_id
				ORDER BY (SELECT COUNT(*) FROM eval_items i WHERE i.spot_id = es.spot_id) DESC, sp.name
			`)
			.all<OverviewSpot>(),
		db
			.prepare(`
				SELECT i.media_id, i.spot_id, i.captured_at, i.included, i.quality_flags, ${ITEM_LABELLED_SQL} AS labelled
				FROM eval_items i ORDER BY i.spot_id, i.captured_at, i.media_id
			`)
			.bind(userId)
			.all<OverviewItem>(),
		db
			.prepare(`
				SELECT p.id, p.spot_id, p.from_media_id, p.to_media_id, p.kind, p.alignment, ${PAIR_LABELLED_SQL} AS labelled
				FROM eval_pairs p WHERE ${PAIR_VISIBLE_SQL}
				ORDER BY p.spot_id, p.id
			`)
			.bind(userId)
			.all<OverviewPair>()
	]);
	return { spots: spots.results, items: items.results, pairs: pairs.results };
}

// ---------------------------------------------------------------- photo labels

export interface EvalItem {
	media_id: string;
	spot_id: number;
	session_id: string | null;
	captured_at: string;
	viewpoint: Viewpoint;
	included: number;
	quality_flags: string;
	notes: string | null;
	spot_name: string;
	split: Split;
}

export async function getItem(db: D1Database, mediaId: string): Promise<EvalItem | null> {
	return db
		.prepare(`
			SELECT i.*, sp.name AS spot_name, COALESCE(es.split, 'unassigned') AS split
			FROM eval_items i JOIN spots sp ON sp.id = i.spot_id
			LEFT JOIN eval_spots es ON es.spot_id = i.spot_id
			WHERE i.media_id = ?
		`)
		.bind(mediaId)
		.first<EvalItem>();
}

export interface PhotoLabel {
	media_id: string;
	feature_id: string;
	presence: Presence;
	condition: string | null;
	feature_revision: number;
}

/** This reviewer's labels only — other reviewers' calls stay hidden so labelling is blind. */
export async function getMyLabels(
	db: D1Database,
	mediaIds: string[],
	userId: string
): Promise<PhotoLabel[]> {
	if (!mediaIds.length) return [];
	const { results } = await db
		.prepare(`
			SELECT media_id, feature_id, presence, condition, feature_revision FROM eval_labels
			WHERE labeler_id = ? AND media_id IN (${mediaIds.map(() => '?').join(',')})
		`)
		.bind(userId, ...mediaIds)
		.all<PhotoLabel>();
	return results;
}

export async function saveItem(
	db: D1Database,
	params: {
		mediaId: string;
		userId: string;
		included: boolean;
		viewpoint: Viewpoint;
		qualityFlags: QualityFlag[];
		notes: string | null;
		/** condition is only kept for 'present' labels. */
		labels: { featureId: string; revision: number; presence: Presence; condition?: string | null }[];
	}
): Promise<void> {
	const stmts = [
		db
			.prepare('UPDATE eval_items SET included = ?, viewpoint = ?, quality_flags = ?, notes = ? WHERE media_id = ?')
			.bind(params.included ? 1 : 0, params.viewpoint, JSON.stringify(params.qualityFlags), params.notes, params.mediaId),
		...params.labels.map((l) =>
			db
				.prepare(`
					INSERT INTO eval_labels (media_id, feature_id, feature_revision, labeler_id, presence, condition)
					VALUES (?, ?, ?, ?, ?, ?)
					ON CONFLICT(media_id, feature_id, labeler_id) DO UPDATE SET
						presence = excluded.presence, condition = excluded.condition,
						feature_revision = excluded.feature_revision, updated_at = datetime('now')
				`)
				.bind(
					params.mediaId,
					l.featureId,
					l.revision,
					params.userId,
					l.presence,
					l.presence === 'present' ? (l.condition ?? null) : null
				)
		)
	];
	await db.batch(stmts);
}

/** The next included photo this reviewer hasn't fully labelled, in overview order, starting after `afterMediaId`. */
export async function nextUnlabelledItem(db: D1Database, userId: string, afterMediaId?: string): Promise<string | null> {
	const { results } = await db
		.prepare(`
			SELECT i.media_id AS id, ${ITEM_LABELLED_SQL} AS labelled FROM eval_items i
			WHERE i.included = 1 OR i.media_id = ?
			ORDER BY i.spot_id, i.captured_at, i.media_id
		`)
		.bind(userId, afterMediaId ?? null)
		.all<{ id: string; labelled: number }>();
	return pickNext(results, afterMediaId);
}

// ---------------------------------------------------------------- pair labels

export interface EvalPair {
	id: number;
	spot_id: number;
	from_media_id: string;
	to_media_id: string;
	kind: PairKind;
	alignment: Alignment | null;
	spot_name: string;
	from_captured_at: string;
	to_captured_at: string;
}

export async function getPair(db: D1Database, pairId: number): Promise<EvalPair | null> {
	return db
		.prepare(`
			SELECT p.*, sp.name AS spot_name, a.captured_at AS from_captured_at, b.captured_at AS to_captured_at
			FROM eval_pairs p JOIN spots sp ON sp.id = p.spot_id
			JOIN eval_items a ON a.media_id = p.from_media_id
			JOIN eval_items b ON b.media_id = p.to_media_id
			WHERE p.id = ?
		`)
		.bind(pairId)
		.first<EvalPair>();
}

export async function getMyPairLabels(
	db: D1Database,
	pairId: number,
	userId: string
): Promise<{ feature_id: string; change: ChangeType; feature_revision: number }[]> {
	const { results } = await db
		.prepare('SELECT feature_id, change, feature_revision FROM eval_pair_labels WHERE pair_id = ? AND labeler_id = ?')
		.bind(pairId, userId)
		.all<{ feature_id: string; change: ChangeType; feature_revision: number }>();
	return results;
}

export async function savePair(
	db: D1Database,
	params: {
		pairId: number;
		userId: string;
		alignment: Alignment | null;
		labels: { featureId: string; revision: number; change: ChangeType }[];
	}
): Promise<void> {
	await db.batch([
		db.prepare('UPDATE eval_pairs SET alignment = ? WHERE id = ?').bind(params.alignment, params.pairId),
		...params.labels.map((l) =>
			db
				.prepare(`
					INSERT INTO eval_pair_labels (pair_id, feature_id, feature_revision, labeler_id, change)
					VALUES (?, ?, ?, ?, ?)
					ON CONFLICT(pair_id, feature_id, labeler_id) DO UPDATE SET
						change = excluded.change, feature_revision = excluded.feature_revision, updated_at = datetime('now')
				`)
				.bind(params.pairId, l.featureId, l.revision, params.userId, l.change)
		)
	]);
}

export async function nextUnlabelledPair(db: D1Database, userId: string, afterPairId?: number): Promise<number | null> {
	const { results } = await db
		.prepare(`
			SELECT p.id, ${PAIR_LABELLED_SQL} AS labelled FROM eval_pairs p
			WHERE (${PAIR_VISIBLE_SQL}) OR p.id = ?
			ORDER BY p.spot_id, p.id
		`)
		.bind(userId, afterPairId ?? null)
		.all<{ id: number; labelled: number }>();
	return pickNext(results, afterPairId);
}

/**
 * The first unlabelled entry after `after` in queue order, wrapping round to
 * the start. Takes the full ordered list (labelled entries included) because
 * the entry just saved is labelled now and would otherwise lose its place.
 */
function pickNext<T>(queue: { id: T; labelled: number }[], after: T | undefined): T | null {
	const idx = after === undefined ? -1 : queue.findIndex((q) => q.id === after);
	const ordered = [...queue.slice(idx + 1), ...queue.slice(0, Math.max(idx, 0))];
	return ordered.find((q) => !q.labelled && q.id !== after)?.id ?? null;
}

// ---------------------------------------------------------------- model runs
// Runs are written by scripts/eval-run.ts; the admin pages only read
// them. Queries join on the run rather than binding media ids, since D1 caps
// a statement at 100 bound parameters and a run can cover every photo.

export interface RunSummary {
	id: string;
	model: string;
	provider: string;
	prompt_version: string;
	settings: string;
	notes: string | null;
	created_at: string;
	predictions: number;
	errors: number;
}

export async function listRuns(db: D1Database): Promise<RunSummary[]> {
	const { results } = await db
		.prepare(`
			SELECT r.id, r.model, r.provider, r.prompt_version, r.settings, r.notes, r.created_at,
				COUNT(p.id) AS predictions, COALESCE(SUM(p.error IS NOT NULL), 0) AS errors
			FROM eval_runs r LEFT JOIN eval_predictions p ON p.run_id = r.id
			GROUP BY r.id ORDER BY r.created_at DESC
		`)
		.all<RunSummary>();
	return results;
}

export interface EvalRun {
	id: string;
	model: string;
	provider: string;
	mode: 'image' | 'pair';
	prompt_version: string;
	taxonomy_snapshot: string;
	settings: string;
	notes: string | null;
	created_at: string;
}

export async function getRun(db: D1Database, runId: string): Promise<EvalRun | null> {
	return db.prepare('SELECT * FROM eval_runs WHERE id = ?').bind(runId).first<EvalRun>();
}

export interface RunPrediction {
	media_id: string;
	parsed: string | null;
	error: string | null;
	included: number;
	captured_at: string;
	spot_name: string;
}

/** A run's photo predictions in overview order (spot, then capture time). */
export async function getRunPredictions(db: D1Database, runId: string): Promise<RunPrediction[]> {
	const { results } = await db
		.prepare(`
			SELECT p.media_id, p.parsed, p.error, i.included, i.captured_at, sp.name AS spot_name
			FROM eval_predictions p
			JOIN eval_items i ON i.media_id = p.media_id
			JOIN spots sp ON sp.id = i.spot_id
			WHERE p.run_id = ?
			ORDER BY i.spot_id, i.captured_at, i.media_id
		`)
		.bind(runId)
		.all<RunPrediction>();
	return results;
}

/** This reviewer's labels on the photos a run predicted. */
export async function getRunLabels(db: D1Database, runId: string, userId: string): Promise<ReferenceLabel[]> {
	const { results } = await db
		.prepare(`
			SELECT l.media_id, l.feature_id, l.presence, l.condition, l.feature_revision
			FROM eval_labels l JOIN eval_predictions p ON p.media_id = l.media_id AND p.run_id = ?
			WHERE l.labeler_id = ?
		`)
		.bind(runId, userId)
		.all<ReferenceLabel>();
	return results;
}

/**
 * Photos this reviewer had labelled before the run and saved again after it.
 * Their labels may now reflect the run's answers, which flatters its score.
 * Counted per photo because saving a photo rewrites all of its labels.
 */
export async function countPhotosResavedSince(db: D1Database, runId: string, userId: string, since: string): Promise<number> {
	const row = await db
		.prepare(`
			SELECT COUNT(DISTINCT l.media_id) AS n
			FROM eval_labels l JOIN eval_predictions p ON p.media_id = l.media_id AND p.run_id = ?
			WHERE l.labeler_id = ? AND l.created_at <= ? AND l.updated_at > ?
		`)
		.bind(runId, userId, since, since)
		.first<{ n: number }>();
	return row?.n ?? 0;
}
