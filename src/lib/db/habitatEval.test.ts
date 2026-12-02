import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb, type TestD1Database } from './testDb';
import {
	addControlPair,
	enrolUploadedPhoto,
	countPhotosResavedSince,
	findUploadedDuplicate,
	generateConsecutivePairs,
	getOverview,
	getRunLabels,
	getRunPredictions,
	importSessionPhotos,
	listFeatures,
	listRuns,
	listUploadSpots,
	nextUnlabelledItem,
	saveItem,
	updateFeature
} from '$lib/server/db/habitatEval';
import { latestMediaDescription, listMediaDescriptions, saveMediaDescription } from '$lib/server/db/mediaDescriptions';

const migration = (name: string) => readFileSync(new URL(`../../../migrations/${name}`, import.meta.url), 'utf8');
const MIGRATIONS = [
	'0040_habitat_eval.sql',
	'0042_eval_feature_conditions.sql',
	'0043_eval_taxonomy_v02.sql',
	'0044_eval_water.sql',
	'0045_media_descriptions.sql'
].map(migration);
const ME = 'user-me';

let db: TestD1Database;

beforeEach(() => {
	db = createTestDb();
	db.raw.exec(`
		CREATE TABLE media (
			id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, media_type TEXT, r2_key TEXT, mime_type TEXT,
			bytes INTEGER, width INTEGER, height INTEGER, label TEXT, notes TEXT, uploaded_by TEXT, created_at TEXT
		)
	`);
	for (const m of MIGRATIONS) db.raw.exec(m);
	db.raw.exec(`
		INSERT INTO spots (id, name, slug) VALUES (1, 'Meadow', 'meadow'), (2, 'Lonely', 'lonely');
		INSERT INTO sessions (id, user_id, spot_id, started_at) VALUES
			('s1', 'u', 1, '2026-09-01T10:00:00Z'),
			('s2', 'u', 1, '2026-09-03T10:00:00Z'),
			('s3', 'u', 1, '2026-09-02T10:00:00Z'),
			('s4', 'u', 2, '2026-09-01T10:00:00Z');
		INSERT INTO media (id, entity_type, entity_id) VALUES
			('m1', 'session', 's1'), ('m2', 'session', 's2'), ('m3', 'session', 's3'), ('m4', 'session', 's4');
	`);
});

/** Marks every active feature present, with its first condition where it has any (or `condition` for all). */
async function labelAll(mediaId: string, condition?: string | null) {
	const features = await listFeatures(db, { activeOnly: true });
	await saveItem(db, {
		mediaId,
		userId: ME,
		included: true,
		viewpoint: 'handheld',
		qualityFlags: [],
		notes: null,
		labels: features.map((f) => ({
			featureId: f.id,
			revision: f.revision,
			presence: 'present',
			condition: condition === undefined ? (f.conditions[0]?.id ?? null) : condition
		}))
	});
}

const isLabelled = async (mediaId: string) =>
	(await getOverview(db, ME)).items.find((i) => i.media_id === mediaId)!.labelled;

describe('habitat eval set', () => {
	it('enrols only spots with more than one photo, idempotently', async () => {
		expect(await importSessionPhotos(db)).toBe(3);
		expect(await importSessionPhotos(db)).toBe(0);
		const { spots, items } = await getOverview(db, ME);
		expect(spots.map((s) => s.spot_id)).toEqual([1]);
		expect(items.map((i) => i.media_id)).toEqual(['m1', 'm3', 'm2']); // capture order, not upload order
	});

	it('pairs neighbours in capture order and skips excluded photos', async () => {
		await importSessionPhotos(db);
		db.raw.exec("UPDATE eval_items SET included = 0 WHERE media_id = 'm3'");
		expect(await generateConsecutivePairs(db)).toBe(1);
		const { pairs } = await getOverview(db, ME);
		expect(pairs.map((p) => [p.from_media_id, p.to_media_id])).toEqual([['m1', 'm2']]);
	});

	it('adds an A=A control once', async () => {
		await importSessionPhotos(db);
		const id = await addControlPair(db, 'm1');
		expect(await addControlPair(db, 'm1')).toBe(id);
		const { pairs } = await getOverview(db, ME);
		expect(pairs).toMatchObject([{ kind: 'control_identical', from_media_id: 'm1', to_media_id: 'm1' }]);
	});

	it('moves on to the next unlabelled photo after the one just saved', async () => {
		await importSessionPhotos(db);
		await labelAll('m3');
		expect(await nextUnlabelledItem(db, ME, 'm3')).toBe('m2');
		await labelAll('m2');
		expect(await nextUnlabelledItem(db, ME, 'm2')).toBe('m1'); // wraps
		await labelAll('m1');
		expect(await nextUnlabelledItem(db, ME, 'm1')).toBeNull();
	});

	it('requeues photos when a definition changes, but not for a label rename', async () => {
		await importSessionPhotos(db);
		await labelAll('m1');
		const grass = (await listFeatures(db)).find((f) => f.id === 'grass_short')!;

		await updateFeature(db, { ...grass, label: 'Lawn grass' });
		expect((await listFeatures(db)).find((f) => f.id === 'grass_short')!.revision).toBe(1);
		expect((await getOverview(db, ME)).items.find((i) => i.media_id === 'm1')!.labelled).toBe(1);

		await updateFeature(db, { ...grass, definition: 'Visible grass, excluding moss' });
		expect((await listFeatures(db)).find((f) => f.id === 'grass_short')!.revision).toBe(2);
		expect((await getOverview(db, ME)).items.find((i) => i.media_id === 'm1')!.labelled).toBe(0);
	});

	it("keeps each reviewer's labels separate", async () => {
		await importSessionPhotos(db);
		await labelAll('m1');
		const other = await getOverview(db, 'someone-else');
		expect(other.items.find((i) => i.media_id === 'm1')!.labelled).toBe(0);
	});

	describe('uploaded photos', () => {
		const upload = (mediaId: string, spotId: number, capturedAt: string, bytes = 1000) =>
			enrolUploadedPhoto(db, {
				mediaId,
				spotId,
				capturedAt,
				viewpoint: 'fixed',
				mimeType: 'image/jpeg',
				bytes,
				width: 4000,
				height: 3000,
				fileName: 'IMG_0001.jpg',
				uploadedBy: ME
			});

		it('enrols the upload, and the session photo the import skipped at a one-visit spot', async () => {
			await upload('u1', 2, '2026-11-20T09:00:00.000Z');
			const { spots, items } = await getOverview(db, ME);
			expect(spots.map((s) => s.spot_id)).toEqual([2]);
			expect(items.map((i) => i.media_id)).toEqual(['m4', 'u1']);
			const media = db.raw.prepare("SELECT entity_type, entity_id, media_type, label FROM media WHERE id = 'u1'").get();
			expect(media).toEqual({ entity_type: 'spot', entity_id: '2', media_type: 'gallery', label: 'habitat_eval' });
			const item = db.raw.prepare("SELECT session_id, viewpoint FROM eval_items WHERE media_id = 'u1'").get();
			expect(item).toEqual({ session_id: null, viewpoint: 'fixed' });
		});

		it('slots a backdated upload into capture order for pairing', async () => {
			await importSessionPhotos(db);
			await upload('u1', 1, '2026-09-02T18:00:00.000Z');
			await generateConsecutivePairs(db);
			const { pairs } = await getOverview(db, ME);
			expect(pairs.map((p) => [p.from_media_id, p.to_media_id])).toEqual([
				['m1', 'm3'],
				['m3', 'u1'],
				['u1', 'm2']
			]);
		});

		it('spots a re-sent file by capture time and size', async () => {
			await upload('u1', 2, '2026-11-20T09:00:00.000Z', 1234);
			expect(await findUploadedDuplicate(db, 2, '2026-11-20T09:00:00.000Z', 1234)).toBe('u1');
			expect(await findUploadedDuplicate(db, 2, '2026-11-20T09:00:00.000Z', 999)).toBeNull();
			expect(await findUploadedDuplicate(db, 1, '2026-11-20T09:00:00.000Z', 1234)).toBeNull();
		});

		it('leaves nothing behind when the enrolment fails', async () => {
			await upload('u1', 2, '2026-11-20T09:00:00.000Z');
			// Same media id again: the media insert hits the primary key and the whole batch rolls back.
			await expect(upload('u1', 1, '2026-11-21T09:00:00.000Z')).rejects.toThrow();
			expect(db.raw.prepare("SELECT COUNT(*) AS n FROM eval_spots WHERE spot_id = 1").get()).toEqual({ n: 0 });
		});

		it('lists enrolled spots first in the picker', async () => {
			await upload('u1', 2, '2026-11-20T09:00:00.000Z');
			expect((await listUploadSpots(db)).map((s) => [s.name, s.enrolled])).toEqual([
				['Lonely', 2],
				['Meadow', 0]
			]);
		});
	});

	describe('conditions', () => {
		it('sets taxonomy v0.3: thirteen active features, grass split, shared condition scales', async () => {
			const active = await listFeatures(db, { activeOnly: true });
			expect(active.map((f) => f.id)).toEqual([
				'grass_short',
				'grass_long',
				'herbaceous_vegetation',
				'shrub_foliage',
				'open_flowers',
				'dead_stems',
				'bare_soil',
				'leaf_litter',
				'deadwood',
				'stones',
				'nesting_aid',
				'paved_surface',
				'water'
			]);
			const byId = new Map(active.map((f) => [f.id, f]));
			for (const id of ['grass_short', 'grass_long', 'herbaceous_vegetation', 'shrub_foliage']) {
				expect(byId.get(id)!.conditions.map((c) => c.id)).toEqual(['green', 'mixed', 'mostly_brown']);
			}
			expect(byId.get('open_flowers')!.conditions.map((c) => c.id)).toEqual(['few', 'some', 'many']);
			for (const id of ['dead_stems', 'bare_soil', 'leaf_litter', 'deadwood']) {
				expect(byId.get(id)!.conditions.map((c) => c.id)).toEqual(['sparse', 'abundant']);
			}
			expect(byId.get('stones')!.conditions).toEqual([]);
			expect(byId.get('water')!.conditions.map((c) => c.id)).toEqual(['temporary', 'permanent']);
		});

		it('records water as absent on photos labelled before it existed, keeping them labelled', async () => {
			// Fresh DB: drop water, label a photo, then add water back the way prod gets it.
			db.raw.exec("DELETE FROM eval_features WHERE id = 'water'");
			await importSessionPhotos(db);
			await labelAll('m1');
			db.raw.exec(MIGRATIONS[3]);
			expect(db.raw.prepare("SELECT presence, condition FROM eval_labels WHERE media_id = 'm1' AND feature_id = 'water'").get()).toEqual({
				presence: 'absent',
				condition: null
			});
			expect(await isLabelled('m1')).toBe(1);
			expect(await isLabelled('m2')).toBe(0); // never labelled: nothing backfilled
		});

		it('bumps the revision only where v0.1 definitions changed, and retires grass and brown_dry_vegetation', async () => {
			const all = new Map((await listFeatures(db)).map((f) => [f.id, f]));
			expect(all.get('grass')!.active).toBe(0);
			expect(all.get('brown_dry_vegetation')!.active).toBe(0);
			expect(all.get('herbaceous_vegetation')!.revision).toBe(2); // definition rewritten
			expect(all.get('grass_short')!.revision).toBe(1); // new
		});

		it('is safe to run again', () => {
			db.raw.exec(MIGRATIONS[2]);
			const rev = db.raw.prepare("SELECT revision FROM eval_features WHERE id = 'herbaceous_vegetation'").get();
			expect(rev).toEqual({ revision: 2 });
		});

		it("doesn't count a present feature as labelled until it has a condition", async () => {
			await importSessionPhotos(db);
			await labelAll('m1', null);
			expect(await isLabelled('m1')).toBe(0);
			await labelAll('m1', 'unclear');
			expect(await isLabelled('m1')).toBe(1);
			await labelAll('m1');
			expect(await isLabelled('m1')).toBe(1);
		});

		it('drops the condition when the feature is not present', async () => {
			await importSessionPhotos(db);
			const grass = (await listFeatures(db)).find((f) => f.id === 'grass_short')!;
			await saveItem(db, {
				mediaId: 'm1',
				userId: ME,
				included: true,
				viewpoint: 'handheld',
				qualityFlags: [],
				notes: null,
				labels: [{ featureId: 'grass_short', revision: grass.revision, presence: 'absent', condition: 'green' }]
			});
			expect(db.raw.prepare("SELECT condition FROM eval_labels WHERE media_id = 'm1'").get()).toEqual({ condition: null });
		});

		it('requeues only photos whose condition was removed from the list, without a revision bump', async () => {
			await importSessionPhotos(db);
			await labelAll('m1'); // grass_short: green
			await labelAll('m2', 'unclear');
			const grass = (await listFeatures(db)).find((f) => f.id === 'grass_short')!;

			await updateFeature(db, { ...grass, conditions: [{ id: 'lush', label: 'Lush' }, ...grass.conditions.slice(1)] });
			expect((await listFeatures(db)).find((f) => f.id === 'grass_short')!.revision).toBe(1);
			expect(await isLabelled('m1')).toBe(0); // 'green' is gone
			expect(await isLabelled('m2')).toBe(1); // 'unclear' still counts
		});
	});
});

describe('model runs', () => {
	beforeEach(async () => {
		await importSessionPhotos(db);
		db.raw.exec(`
			INSERT INTO eval_runs (id, model, provider, mode, prompt_version, taxonomy_snapshot, created_at)
			VALUES ('r1', 'claude-opus-5-5', 'anthropic', 'image', 'image-v1', '[]', '2026-12-01 12:00:00');
			INSERT INTO eval_predictions (run_id, media_id, parsed, error) VALUES
				('r1', 'm1', '{}', NULL), ('r1', 'm2', NULL, 'Refused'), ('r1', 'm3', '{}', NULL);
		`);
	});

	it('lists runs with prediction and error counts', async () => {
		expect(await listRuns(db)).toMatchObject([{ id: 'r1', predictions: 3, errors: 1 }]);
	});

	it('returns predictions in overview order and only this reviewer\'s labels on them', async () => {
		expect((await getRunPredictions(db, 'r1')).map((p) => p.media_id)).toEqual(['m1', 'm3', 'm2']);
		await labelAll('m1');
		db.raw.exec(`INSERT INTO eval_labels (media_id, feature_id, feature_revision, labeler_id, presence)
			VALUES ('m1', 'stones', 1, 'someone-else', 'absent')`);
		const labels = await getRunLabels(db, 'r1', ME);
		expect(new Set(labels.map((l) => l.media_id))).toEqual(new Set(['m1']));
		expect(labels.length).toBe((await listFeatures(db, { activeOnly: true })).length);
	});

	it('counts photos labelled before the run and saved again after it', async () => {
		await labelAll('m1');
		await labelAll('m3');
		db.raw.exec(`UPDATE eval_labels SET created_at = '2026-11-30 09:00:00', updated_at = '2026-11-30 09:00:00'`);
		expect(await countPhotosResavedSince(db, 'r1', ME, '2026-12-01 12:00:00')).toBe(0);
		db.raw.exec(`UPDATE eval_labels SET updated_at = '2026-12-01 13:00:00' WHERE media_id = 'm3'`);
		expect(await countPhotosResavedSince(db, 'r1', ME, '2026-12-01 12:00:00')).toBe(1);
	});
});

describe('media descriptions', () => {
	const row = (over: Partial<Parameters<typeof saveMediaDescription>[1]> = {}) => ({
		media_id: 'm1',
		prompt_version: 'describe-v2',
		provider: 'cloudflare',
		model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
		description: '{"scene":"A verge."}',
		error: null,
		latency_ms: 4000,
		run_id: null,
		...over
	});

	it('returns the newest usable description, optionally for one prompt version', async () => {
		await saveMediaDescription(db, row({ prompt_version: 'describe-v1', description: '{"scene":"old"}' }));
		db.raw.exec("UPDATE media_descriptions SET created_at = '2026-11-30 10:00:00'");
		await saveMediaDescription(db, row());
		await saveMediaDescription(db, row({ description: null, error: 'Empty answer' }));
		expect((await latestMediaDescription(db, 'm1'))?.description).toBe('{"scene":"A verge."}');
		expect((await latestMediaDescription(db, 'm1', 'describe-v1'))?.description).toBe('{"scene":"old"}');
		expect(await latestMediaDescription(db, 'm2')).toBeNull();
	});

	it('lists every usable description of a photo, newest first', async () => {
		await saveMediaDescription(db, row({ prompt_version: 'describe-v1', run_id: 'run-a' }));
		db.raw.exec("UPDATE media_descriptions SET created_at = '2026-11-30 10:00:00'");
		await saveMediaDescription(db, row());
		await saveMediaDescription(db, row({ description: null, error: 'Empty answer' }));
		const listed = await listMediaDescriptions(db, 'm1');
		expect(listed.map((d) => [d.prompt_version, d.run_id])).toEqual([
			['describe-v2', null],
			['describe-v1', 'run-a']
		]);
	});

	it('keeps one row per photo for an eval run, so a run can be saved again', () => {
		const insert = (description: string) =>
			db.raw
				.prepare(`INSERT INTO media_descriptions (media_id, prompt_version, provider, model, description, run_id)
					VALUES ('m1', 'describe-v2', 'verda', 'x', ?, 'run-a')
					ON CONFLICT(run_id, media_id) WHERE run_id IS NOT NULL DO UPDATE SET description = excluded.description`)
				.run(description);
		insert('{"first":1}');
		insert('{"second":2}');
		const rows = db.raw.prepare("SELECT description FROM media_descriptions WHERE run_id = 'run-a'").all();
		expect(rows).toEqual([{ description: '{"second":2}' }]);
	});
});
