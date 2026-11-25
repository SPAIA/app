import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb, type TestD1Database } from './testDb';
import {
	addControlPair,
	generateConsecutivePairs,
	getOverview,
	importSessionPhotos,
	listFeatures,
	nextUnlabelledItem,
	saveItem,
	updateFeature
} from '$lib/server/db/habitatEval';

const MIGRATION = readFileSync(new URL('../../../migrations/0040_habitat_eval.sql', import.meta.url), 'utf8');
const ME = 'user-me';

let db: TestD1Database;

beforeEach(() => {
	db = createTestDb();
	db.raw.exec(`CREATE TABLE media (id TEXT PRIMARY KEY, entity_type TEXT, entity_id TEXT, created_at TEXT)`);
	db.raw.exec(MIGRATION);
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

async function labelAll(mediaId: string) {
	const features = await listFeatures(db, { activeOnly: true });
	await saveItem(db, {
		mediaId,
		userId: ME,
		included: true,
		viewpoint: 'handheld',
		qualityFlags: [],
		notes: null,
		labels: features.map((f) => ({ featureId: f.id, revision: f.revision, presence: 'present' }))
	});
}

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
		const grass = (await listFeatures(db)).find((f) => f.id === 'grass')!;

		await updateFeature(db, { ...grass, label: 'Lawn grass' });
		expect((await listFeatures(db)).find((f) => f.id === 'grass')!.revision).toBe(1);
		expect((await getOverview(db, ME)).items.find((i) => i.media_id === 'm1')!.labelled).toBe(1);

		await updateFeature(db, { ...grass, definition: 'Visible grass, excluding moss' });
		expect((await listFeatures(db)).find((f) => f.id === 'grass')!.revision).toBe(2);
		expect((await getOverview(db, ME)).items.find((i) => i.media_id === 'm1')!.labelled).toBe(0);
	});

	it("keeps each reviewer's labels separate", async () => {
		await importSessionPhotos(db);
		await labelAll('m1');
		const other = await getOverview(db, 'someone-else');
		expect(other.items.find((i) => i.media_id === 'm1')!.labelled).toBe(0);
	});
});
