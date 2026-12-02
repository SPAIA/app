import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, type TestD1Database } from '$lib/db/testDb';
import { resolveAndStore } from './resolveAndStore';
import { RESOLVER_VERSION } from '$lib/voice/resolve';

let db: TestD1Database;
const migration = (name: string) => readFileSync(new URL(`../../../../migrations/${name}`, import.meta.url), 'utf8');

beforeEach(() => {
	db = createTestDb();
	db.raw.exec(`
		INSERT INTO spots (id, name, slug) VALUES (1, 'Meadow', 'meadow');
		INSERT INTO sessions (id, user_id, spot_id, started_at) VALUES ('s1', 'u', 1, '2026-12-02T09:00:00Z');
	`);
	db.raw.exec(migration('0041_voice_utterances.sql'));
	db.raw.exec(migration('0046_voice_resolution.sql'));
});

function addUtterance(id: string, speechStartedAt: string, durationMs: number, transcript: string) {
	db.raw
		.prepare(
			`INSERT INTO voice_utterances (id, session_id, mime_type, bytes, sample_rate, duration_ms, audio_started_at,
			 speech_started_at, speech_ended_at, closed_at, close_reason, consented_at, transcript)
			 VALUES (?, 's1', 'audio/wav', 1, 16000, ?, ?, ?, ?, ?, 'smart_turn', '2026-12-02T09:00:00Z', ?)`
		)
		.run(id, durationMs, speechStartedAt, speechStartedAt, speechStartedAt, speechStartedAt, transcript);
}

const row = (id: string) => db.raw.prepare('SELECT * FROM voice_utterances WHERE id = ?').get(id) as Record<string, unknown>;

/** GBIF stand-in that knows two names. */
const gbif = (async (url: string) => {
	const name = new URL(url).searchParams.get('scientificName');
	const known: Record<string, object> = {
		Bombus: { usage: { key: '62H8K', name: 'Bombus', rank: 'GENUS' }, classification: [{ rank: 'ORDER', name: 'Hymenoptera' }, { rank: 'FAMILY', name: 'Apidae' }], diagnostics: { matchType: 'EXACT' } },
		'Bombus terrestris': { usage: { key: 'MFWK', name: 'Bombus terrestris', rank: 'SPECIES' }, classification: [{ rank: 'ORDER', name: 'Hymenoptera' }, { rank: 'FAMILY', name: 'Apidae' }], diagnostics: { matchType: 'EXACT' } }
	};
	return new Response(JSON.stringify(known[name ?? ''] ?? { diagnostics: { matchType: 'NONE' } }));
}) as unknown as typeof fetch;

describe('resolveAndStore', () => {
	it('stores the sightings, passing a recording from the last 10 s as context', async () => {
		addUtterance('u1', '2026-12-02T09:15:31.000Z', 1000, 'Bombus.');
		addUtterance('u2', '2026-12-02T09:15:34.000Z', 1000, 'Terrestrius.');
		const prompts: string[] = [];
		const ai = {
			run: async (_m: string, input: { messages: { content: string }[]; temperature?: number }) => {
				prompts.push(input.messages[1].content);
				expect(input.temperature).toBe(0);
				const sighting = { said: 'Terrestrius', count: 1, amount: 'exact', identified_by: 'latin', misheard: true, names: ['Bombus terrestris'], completes_previous: true };
				return { choices: [{ message: { content: JSON.stringify({ sightings: [sighting], ignored: [] }) } }] };
			}
		};
		await resolveAndStore({ AI: ai, DB: db }, { id: 'u2', sessionId: 's1', speechStartedAt: '2026-12-02T09:15:34.000Z', transcript: 'Terrestrius.' }, { fetch: gbif });
		expect(prompts[0]).toContain('Previous utterance, 2 seconds earlier: "Bombus."');
		const r = row('u2');
		expect(r).toMatchObject({ resolver_version: RESOLVER_VERSION, resolver_model: 'cloudflare/@cf/deepseek-ai/deepseek-v4.1-flash-1017', resolution_error: null });
		expect(JSON.parse(r.resolution as string)).toMatchObject({
			previous_utterance_id: 'u1',
			sightings: [{ taxon: { key: 'MFWK' }, group: 'Bees', completes_previous: true }]
		});
	});

	it('keeps the transcript and stores the error when no model answers', async () => {
		addUtterance('u3', '2026-12-02T10:00:00.000Z', 1500, 'A bee.');
		await resolveAndStore({ DB: db }, { id: 'u3', sessionId: 's1', speechStartedAt: '2026-12-02T10:00:00.000Z', transcript: 'A bee.' }, { fetch: gbif });
		expect(row('u3')).toMatchObject({ transcript: 'A bee.', resolution: null, resolution_error: expect.stringMatching(/No language model configured/) });
	});
});
