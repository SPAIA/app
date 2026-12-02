import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestD1Database } from '$lib/db/testDb';
import { describeAndStore } from './describePhoto';
import { DEEPSEEK_WORKERS_AI } from './llm';

let db: TestD1Database;

beforeEach(() => {
	db = createTestDb();
	db.raw.exec('CREATE TABLE media (id TEXT PRIMARY KEY)');
	db.raw.exec(readFileSync(new URL('../../../migrations/0045_media_descriptions.sql', import.meta.url), 'utf8'));
	db.raw.exec("INSERT INTO media (id) VALUES ('m1')");
});

const valid = {
	view: { kind: 'patch from standing height', quality: 'good' },
	scene: 'A verge.',
	ground_cover: [],
	plants: [],
	dead_material: [],
	stones: [],
	water: [],
	built: [],
	animals: [],
	management: [],
	background: 'A road.',
	unclear: []
};

/** A stand-in for the Workers AI binding that answers with each of `replies` in turn. */
function fakeAi(replies: (string | Error)[]) {
	const calls: { model: string; input: { messages: { role: string }[] } }[] = [];
	return {
		calls,
		run: async (model: string, input: { messages: { role: string }[] }) => {
			calls.push({ model, input });
			const reply = replies.shift();
			if (reply instanceof Error) throw reply;
			return { choices: [{ finish_reason: 'stop', message: { content: reply } }] };
		}
	};
}

const photo = { id: 'm1', bytes: new Uint8Array([1, 2, 3]).buffer, mimeType: 'image/jpeg' };
const stored = () => db.raw.prepare('SELECT * FROM media_descriptions').all() as Record<string, unknown>[];

describe('describeAndStore', () => {
	it('stores a valid description under the app (no run id)', async () => {
		const ai = fakeAi([JSON.stringify(valid)]);
		await describeAndStore({ AI: ai, DB: db }, photo);
		expect(ai.calls[0].model).toBe(DEEPSEEK_WORKERS_AI);
		expect(stored()).toMatchObject([{ media_id: 'm1', provider: 'cloudflare', run_id: null, error: null }]);
		expect(JSON.parse(stored()[0].description as string).scene).toBe('A verge.');
	});

	it('asks once more after a malformed answer', async () => {
		const ai = fakeAi(['{"scene": "no sections"}', JSON.stringify(valid)]);
		await describeAndStore({ AI: ai, DB: db }, photo);
		expect(ai.calls).toHaveLength(2);
		expect(stored()).toMatchObject([{ error: null }]);
	});

	it('stores the error instead of throwing when every attempt fails', async () => {
		await describeAndStore({ AI: fakeAi(['not json', 'still not json']), DB: db }, photo);
		await describeAndStore({ AI: fakeAi([new Error('5007: No such model')]), DB: db }, photo);
		await describeAndStore({ DB: db }, photo);
		expect(stored().map((r) => [r.description, r.error])).toEqual([
			[null, 'Answer is not valid JSON.'],
			[null, 'Workers AI: 5007: No such model'],
			[null, 'No language model configured (Verda, DeepSeek or the AI binding)']
		]);
	});
});
