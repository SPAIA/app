import { parseWav } from '../../../src/lib/server/voice/wav';
import { matchName, spellingSimilarity, type Resolution, type Taxon } from '../../../src/lib/voice/resolve';
import { commonName } from '../data/common';
import { ITEMS, itemById, LANGS, type Item, type Lang } from '../data/items';
import taxaJson from '../data/taxa.json';
import { report } from './report';
import { resolveText, runVariants, type Outcome, type PipelineEnv } from './pipeline';
import { judge } from './score';
import { LIVE, VARIANTS, variantsFor } from './variants';

const taxa = taxaJson as Record<string, Taxon>;

interface Env extends PipelineEnv {
	DB: D1Database;
	AUDIO: R2Bucket;
	ASSETS: Fetcher;
	START_LIMIT: RateLimit;
	ADMIN_KEY?: string;
}

const CONSENT_VERSION = '2026-12-28';
const KEEP_AUDIO_DAYS = 90;
/** A ceiling on what a flood of visitors can cost in AI calls. */
const MAX_RUNS_PER_DAY = 500;
const MAX_TAKES = 40;
const MAX_AUDIO_MS = 20_000;
const MAX_AUDIO_BYTES = 44 + (MAX_AUDIO_MS / 1000 + 1) * 16_000 * 2;

class HttpError extends Error {
	constructor(readonly status: number, message: string) {
		super(message);
	}
}
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

interface RunRow {
	id: string;
	token: string;
	lang: Lang;
	item_order: string;
	is_test: number;
	number: number | null;
	finished_at: string | null;
}

function shuffle<T>(list: T[]): T[] {
	const out = [...list];
	for (let i = out.length - 1; i > 0; i--) {
		const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

const people = async (env: Env) => (await env.DB.prepare('SELECT people FROM counter WHERE id = 1').first<number>('people')) ?? 0;

async function body(req: Request): Promise<Record<string, unknown>> {
	const b = await req.json().catch(() => null);
	if (typeof b !== 'object' || b === null) throw new HttpError(400, 'Expected JSON');
	return b as Record<string, unknown>;
}

// ------------------------------------------------------------------ participants

async function startRun(req: Request, env: Env) {
	const { success } = await env.START_LIMIT.limit({ key: req.headers.get('cf-connecting-ip') ?? 'local' });
	if (!success) throw new HttpError(429, 'Too many starts from here. Try again in a minute.');
	const b = await body(req);
	if (!LANGS.includes(b.lang as Lang)) throw new HttpError(400, 'Unknown language');
	if (b.agreed !== true) throw new HttpError(400, 'Consent is needed');
	const today = await env.DB.prepare("SELECT COUNT(*) n FROM runs WHERE started_at > datetime('now', '-1 day')").first<number>('n');
	if ((today ?? 0) >= MAX_RUNS_PER_DAY) throw new HttpError(503, 'Full for today');

	const lang = b.lang as Lang;
	const items = [...shuffle(ITEMS.filter((i) => i.kind === 'photo')), ...shuffle(ITEMS.filter((i) => i.kind === 'name'))];
	const id = crypto.randomUUID();
	const token = crypto.randomUUID();
	await env.DB.prepare('INSERT INTO runs (id, token, lang, item_order, consent_version, is_test) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(id, token, lang, JSON.stringify(items.map((i) => i.id)), CONSENT_VERSION, b.test === true ? 1 : 0)
		.run();
	return json({ id, token, items: items.map((i) => ({ id: i.id, kind: i.kind, text: i.kind === 'name' ? i.text[lang] : null })) });
}

async function ownRun(req: Request, env: Env, id: string): Promise<RunRow> {
	const run = await env.DB.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first<RunRow>();
	if (!run || run.token !== req.headers.get('x-run-token')) throw new HttpError(404, 'No such run');
	return run;
}

function itemOf(value: unknown): Item {
	const item = itemById.get(String(value));
	if (!item) throw new HttpError(400, 'Unknown item');
	return item;
}

async function saveOutcomes(env: Env, answerId: string, outcomes: Outcome[]) {
	// INSERT ... SELECT, so nothing is saved for an answer deleted or replaced meanwhile.
	await env.DB.batch(
		outcomes.map((o) =>
			env.DB.prepare(
				`INSERT OR REPLACE INTO results (answer_id, variant, transcript, resolution, error, ms)
				 SELECT id, ?, ?, ?, ?, ? FROM answers WHERE id = ?`
			).bind(o.variant, o.transcript, o.resolution && JSON.stringify(o.resolution), o.error, o.ms, answerId)
		)
	);
}

/** Forgets an earlier take of the same item. */
async function clearAnswer(env: Env, runId: string, item: string) {
	const old = await env.DB.prepare('SELECT id, r2_key FROM answers WHERE run_id = ? AND item = ?')
		.bind(runId, item)
		.first<{ id: string; r2_key: string | null }>();
	if (!old) return;
	if (old.r2_key) await env.AUDIO.delete(old.r2_key);
	await env.DB.batch([
		env.DB.prepare('DELETE FROM results WHERE answer_id = ?').bind(old.id),
		env.DB.prepare('DELETE FROM answers WHERE id = ?').bind(old.id)
	]);
}

async function saveAnswer(req: Request, env: Env, ctx: ExecutionContext, run: RunRow, item: Item) {
	if (run.finished_at) throw new HttpError(409, 'Already finished');
	const id = crypto.randomUUID();
	if (req.headers.get('content-type') !== 'audio/wav') {
		await clearAnswer(env, run.id, item.id);
		await env.DB.prepare('INSERT INTO answers (id, run_id, item, skipped) VALUES (?, ?, ?, 1)').bind(id, run.id, item.id).run();
		return json({ ok: true });
	}
	if (Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO_BYTES) throw new HttpError(413, 'Recording too long');
	const wav = await req.arrayBuffer();
	if (wav.byteLength > MAX_AUDIO_BYTES) throw new HttpError(413, 'Recording too long');
	let durationMs: number;
	try {
		durationMs = parseWav(wav).durationMs;
	} catch {
		throw new HttpError(400, 'Not a readable recording');
	}
	// Each take costs AI calls, so a run can't upload for ever.
	const takes = await env.DB.prepare('UPDATE runs SET takes = takes + 1 WHERE id = ? RETURNING takes').bind(run.id).first<number>('takes');
	if ((takes ?? 0) > MAX_TAKES) throw new HttpError(429, 'Too many recordings in this run');

	await clearAnswer(env, run.id, item.id);
	const key = `${run.id}/${id}.wav`;
	await env.AUDIO.put(key, wav, { httpMetadata: { contentType: 'audio/wav' } });
	await env.DB.prepare('INSERT INTO answers (id, run_id, item, r2_key, duration_ms) VALUES (?, ?, ?, ?, ?)')
		.bind(id, run.id, item.id, key, durationMs)
		.run();
	const work = runVariants(env, wav, durationMs, run.lang, VARIANTS.filter((v) => v.id === LIVE)).then((o) => saveOutcomes(env, id, o));
	ctx.waitUntil(work);
	// Held open until it's done: a Worker may be stopped soon after it answers.
	await work;
	return json({ ok: true });
}

async function finishRun(env: Env, run: RunRow) {
	if (!run.finished_at) {
		const done = await env.DB.prepare('SELECT COUNT(*) n FROM answers WHERE run_id = ?').bind(run.id).first<number>('n');
		if ((done ?? 0) < ITEMS.length) throw new HttpError(409, 'Not every item is answered');
		if (run.is_test) {
			await env.DB.prepare("UPDATE runs SET finished_at = datetime('now') WHERE id = ?").bind(run.id).run();
		} else {
			// One transaction; the condition keeps a double tap from counting twice.
			await env.DB.batch([
				env.DB.prepare('UPDATE counter SET people = people + 1 WHERE id = 1 AND EXISTS (SELECT 1 FROM runs WHERE id = ? AND finished_at IS NULL)').bind(run.id),
				env.DB.prepare(
					"UPDATE runs SET finished_at = datetime('now'), number = (SELECT people FROM counter WHERE id = 1) WHERE id = ? AND finished_at IS NULL"
				).bind(run.id)
			]);
		}
	}
	return json({ ok: true });
}

const brief = (t: Taxon | null | undefined) => t && { name: t.name, rank: t.rank.toLowerCase() };

async function runResult(env: Env, run: RunRow) {
	// Only after finishing: this is where the answers are.
	const finished = await env.DB.prepare('SELECT finished_at, number FROM runs WHERE id = ?').bind(run.id).first<RunRow>();
	if (!finished?.finished_at) throw new HttpError(409, 'Not finished');
	const { results: rows } = await env.DB.prepare(
		`SELECT a.item, a.skipped, a.self_ok, r.transcript, r.resolution, r.error, r.variant
		 FROM answers a LEFT JOIN results r ON r.answer_id = a.id AND r.variant = ? WHERE a.run_id = ?`
	)
		.bind(LIVE, run.id)
		.all<{ item: string; skipped: number; self_ok: number | null; transcript: string | null; resolution: string | null; error: string | null; variant: string | null }>();
	const byItem = new Map(rows.map((r) => [r.item, r]));
	return json({
		number: finished.number,
		people: await people(env),
		items: (JSON.parse(run.item_order) as string[]).map((id) => {
			const item = itemById.get(id)!;
			const row = byItem.get(id);
			const resolution = row?.resolution ? (JSON.parse(row.resolution) as Resolution) : null;
			const sighting = resolution?.sightings[0];
			const heard = sighting?.taxon ?? null;
			return {
				id,
				kind: item.kind,
				truth: { name: item.taxon, common: item.kind === 'photo' ? item.common[run.lang] : null },
				text: item.kind === 'name' ? item.text[run.lang] : null,
				state: row?.skipped ? 'skipped' : row?.error ? 'failed' : row?.variant ? 'done' : 'pending',
				transcript: row?.transcript ?? null,
				heard: heard && { ...brief(heard), common: commonName(heard, run.lang), confidence: sighting?.confidence ?? null },
				verdict: item.kind === 'name' && resolution ? judge(taxa[item.taxon], heard) : null,
				likeness: item.kind === 'name' && row?.transcript ? spellingSimilarity(row.transcript, item.text[run.lang]) : null,
				selfOk: row?.self_ok == null ? null : row.self_ok === 1,
				credit: item.kind === 'photo' ? { text: item.credit, url: item.source } : null
			};
		})
	});
}

async function deleteRun(env: Env, id: string) {
	const { results } = await env.DB.prepare('SELECT r2_key FROM answers WHERE run_id = ? AND r2_key IS NOT NULL').bind(id).all<{ r2_key: string }>();
	if (results.length) await env.AUDIO.delete(results.map((r) => r.r2_key));
	await env.DB.batch([
		env.DB.prepare('DELETE FROM results WHERE answer_id IN (SELECT id FROM answers WHERE run_id = ?)').bind(id),
		env.DB.prepare('DELETE FROM answers WHERE run_id = ?').bind(id),
		env.DB.prepare('DELETE FROM runs WHERE id = ?').bind(id)
	]);
	return json({ ok: true });
}

// ------------------------------------------------------------------ listening and scoring

async function requireAdmin(req: Request, env: Env) {
	const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
	const given = req.headers.get('x-admin-key') ?? '';
	if (!env.ADMIN_KEY || !crypto.subtle.timingSafeEqual(await digest(given), await digest(env.ADMIN_KEY))) {
		throw new HttpError(401, 'Wrong key');
	}
}

interface AnswerRow {
	id: string;
	run_id: string;
	item: string;
	lang: Lang;
	is_test: number;
	skipped: number;
	r2_key: string | null;
	duration_ms: number | null;
	self_ok: number | null;
	ref_text: string | null;
	ref_taxon: string | null;
	created_at: string;
}

/** Finished runs only: people who stopped halfway didn't get to see or delete their answers. */
async function adminData(env: Env, test: boolean) {
	const where = 'WHERE u.finished_at IS NOT NULL AND u.is_test = ?';
	const [answers, results, runs] = await Promise.all([
		env.DB.prepare(`SELECT a.*, u.lang, u.is_test FROM answers a JOIN runs u ON u.id = a.run_id ${where} ORDER BY a.created_at DESC`)
			.bind(+test)
			.all<AnswerRow>(),
		env.DB.prepare(`SELECT r.* FROM results r JOIN answers a ON a.id = r.answer_id JOIN runs u ON u.id = a.run_id ${where}`)
			.bind(+test)
			.all<{ answer_id: string; variant: string; transcript: string | null; resolution: string | null; error: string | null; ms: number }>(),
		env.DB.prepare('SELECT lang, COUNT(*) started, COUNT(finished_at) finished FROM runs WHERE is_test = ? GROUP BY lang').bind(+test).all()
	]);
	const taxonOf = (r: { resolution: string | null }) =>
		r.resolution ? ((JSON.parse(r.resolution) as Resolution).sightings[0]?.taxon ?? null) : null;
	const parsed = results.results.map((r) => ({ ...r, taxon: taxonOf(r) }));
	const refs = answers.results.map((a) => {
		const item = itemById.get(a.item)!;
		const reference = item.kind === 'name' ? taxa[item.taxon] : a.ref_taxon ? (JSON.parse(a.ref_taxon) as Taxon) : null;
		return { ...a, kind: item.kind, truth: taxa[item.taxon], reference, scored: item.kind === 'name' || a.ref_text !== null };
	});
	return json({
		runs: runs.results,
		variants: VARIANTS,
		reports: Object.fromEntries([null, ...LANGS].map((l) => [l ?? 'all', report(l, refs, parsed)])),
		answers: refs.map((a) => ({
			id: a.id,
			item: a.item,
			kind: a.kind,
			lang: a.lang,
			skipped: a.skipped === 1,
			hasAudio: a.r2_key !== null,
			seconds: a.duration_ms && a.duration_ms / 1000,
			selfOk: a.self_ok,
			truth: a.truth.name,
			refText: a.ref_text,
			reference: brief(a.reference),
			created: a.created_at,
			results: parsed
				.filter((r) => r.answer_id === a.id)
				.map((r) => ({
					variant: r.variant,
					transcript: r.transcript,
					taxon: brief(r.taxon),
					error: r.error,
					verdict: a.scored && !r.error ? judge(a.reference, r.taxon) : null
				}))
		}))
	});
}

/** What a listener heard, and the taxon those words name. An exact scientific name overrides the software's reading of them. */
async function setReference(req: Request, env: Env, id: string) {
	const b = await body(req);
	const text = String(b.text ?? '').trim();
	const name = String(b.taxon ?? '').trim();
	const row = await env.DB.prepare('SELECT u.lang FROM answers a JOIN runs u ON u.id = a.run_id WHERE a.id = ?').bind(id).first<{ lang: Lang }>();
	if (!row) throw new HttpError(404, 'No such answer');
	let taxon: Taxon | null = null;
	if (name) {
		taxon = await matchName(fetch, name);
		if (taxon?.matchType !== 'EXACT') throw new HttpError(400, `"${name}" isn't a name in the Catalogue of Life`);
	} else if (text && b.nothing !== true) {
		taxon = (await resolveText(env, text, row.lang, false)).sightings[0]?.taxon ?? null;
	}
	await env.DB.prepare('UPDATE answers SET ref_text = ?, ref_taxon = ? WHERE id = ?').bind(text, taxon && JSON.stringify(taxon), id).run();
	return json({ reference: brief(taxon) });
}

/** Runs the variants still missing for the next recording. The page calls it until `next` is null. */
async function compare(req: Request, env: Env) {
	const b = await body(req);
	const { results } = await env.DB.prepare(
		`SELECT a.id, a.r2_key, a.duration_ms, u.lang,
			(SELECT group_concat(r.variant) FROM results r WHERE r.answer_id = a.id AND r.error IS NULL) AS have
		 FROM answers a JOIN runs u ON u.id = a.run_id
		 WHERE u.finished_at IS NOT NULL AND u.is_test = ? AND a.r2_key IS NOT NULL AND a.id > ?
		 ORDER BY a.id LIMIT 1`
	)
		.bind(b.test === true ? 1 : 0, String(b.after ?? ''))
		.all<{ id: string; r2_key: string; duration_ms: number; lang: Lang; have: string | null }>();
	const a = results.at(0);
	if (!a) return json({ next: null, ran: 0, failed: 0 });
	const have = new Set(a.have?.split(','));
	const missing = variantsFor(a.lang).filter((v) => !have.has(v.id));
	const audio = missing.length ? await env.AUDIO.get(a.r2_key) : null;
	const outcomes = audio ? await runVariants(env, await audio.arrayBuffer(), a.duration_ms, a.lang, missing) : [];
	if (outcomes.length) await saveOutcomes(env, a.id, outcomes);
	const failed = outcomes.filter((o) => o.error).length;
	return json({ next: a.id, ran: outcomes.length - failed, failed });
}

async function adminAudio(env: Env, id: string) {
	const key = await env.DB.prepare('SELECT r2_key FROM answers WHERE id = ?').bind(id).first<string>('r2_key');
	const audio = key && (await env.AUDIO.get(key));
	if (!audio) throw new HttpError(404, 'Recording deleted');
	return new Response(audio.body, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' } });
}

// ------------------------------------------------------------------ routes

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const url = new URL(req.url);
	const [, , area, id, action, extra] = url.pathname.split('/');
	const m = req.method;

	if (area === 'stats' && m === 'GET') return json({ people: await people(env) });

	if (area === 'runs') {
		if (!id && m === 'POST') return startRun(req, env);
		if (id) {
			const run = await ownRun(req, env, id);
			if (!action && m === 'GET') return runResult(env, run);
			if (!action && m === 'DELETE') return deleteRun(env, run.id);
			if (action === 'finish' && m === 'POST') return finishRun(env, run);
			if (action === 'answers' && m === 'PUT') return saveAnswer(req, env, ctx, run, itemOf(extra));
			if (action === 'verdict' && m === 'POST') {
				const b = await body(req);
				await env.DB.prepare('UPDATE answers SET self_ok = ? WHERE run_id = ? AND item = ?').bind(b.ok ? 1 : 0, run.id, itemOf(b.item).id).run();
				return json({ ok: true });
			}
		}
	}

	if (area === 'admin') {
		await requireAdmin(req, env);
		if (id === 'data' && m === 'GET') return adminData(env, url.searchParams.has('test'));
		if (id === 'compare' && m === 'POST') return compare(req, env);
		if (id === 'audio' && action && m === 'GET') return adminAudio(env, action);
		if (id === 'reference' && action && m === 'POST') return setReference(req, env, action);
	}
	throw new HttpError(404, 'Not found');
}

export default {
	async fetch(req, env, ctx) {
		if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
		try {
			return await route(req, env, ctx);
		} catch (e) {
			if (e instanceof HttpError) return json({ error: e.message }, e.status);
			console.error(e);
			return json({ error: 'Something went wrong' }, 500);
		}
	},
	async scheduled(_c, env) {
		// Batches, because R2 deletes at most 1000 at a time.
		for (;;) {
			const { results } = await env.DB.prepare(
				`SELECT id, r2_key FROM answers WHERE r2_key IS NOT NULL AND created_at < datetime('now', '-${KEEP_AUDIO_DAYS} days') LIMIT 90`
			).all<{ id: string; r2_key: string }>();
			if (!results.length) return;
			await env.AUDIO.delete(results.map((r) => r.r2_key));
			await env.DB.prepare(`UPDATE answers SET r2_key = NULL WHERE id IN (${results.map(() => '?').join(',')})`)
				.bind(...results.map((r) => r.id))
				.run();
		}
	}
} satisfies ExportedHandler<Env>;
