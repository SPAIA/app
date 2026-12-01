// Runs a vision model over the habitat eval photos and stores its answers as
// an eval run. /admin/habitat-eval/runs/<run-id> scores the run against your
// labels; this script prints the same scorecard when it finishes.
//
// Usage:
//   npm run eval:run -- --remote --labelled          only photos someone has labelled
//   npm run eval:run -- --remote                     every included photo, production DB
//   npm run eval:run -- --remote --repeat 3          three runs, how consistent they are,
//                                                    and a majority-vote run of the three
//   npm run eval:run -- --remote --fill <run-id>     re-ask the photos a run got no answer for;
//                                                    on a majority run, fills its runs and re-votes
//   npm run eval:run -- --remote --import <run-id>   store a finished run that wasn't saved
//
// Options:
//   --provider verda    verda     Verda inference, VERDA_INFERENCE_BASE_URL + VERDA_INFERENCE_API_KEY
//                       deepseek  DeepSeek's own API, DEEPSEEK_API_KEY
//                       anthropic Claude, ANTHROPIC_API_KEY
//   --model <id>        defaults to the provider's vision model (see PROVIDERS)
//   --effort high       Claude only: low | medium | high | xhigh | max
//   --limit N           stop after N photos (try the prompt cheaply first)
//   --concurrency 4     requests in flight at once (Verda rate-limits at 8)
//   --no-save           keep the results in .eval/runs/ only
//
// Keys come from the environment or .dev.vars. Photos come from the app's
// media endpoint and are cached in .eval/photos/. Each run file
// .eval/runs/<id>.json is rewritten after every photo, so a crash keeps what
// was already paid for, and --import can store it later.
//
// A malformed answer (wrong shape, a feature missing) is asked again, up to
// twice; the error is kept only if every attempt fails. No refusal fallback
// for Claude: a run must be one model's answers. Sampling settings are left
// at each provider's defaults, so repeat runs show a normal run's variation.

import Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseConditions, type EvalFeature } from '../src/lib/habitatEval.ts';
import {
	PROMPT_VERSION,
	buildSystemPrompt,
	parsePrediction,
	predictionSchema,
	snapshotFeatures,
	type ImagePrediction,
	type SnapshotFeature
} from '../src/lib/habitatEvalModel.ts';
import { majorityVote, pct, runConsistency, scoreRun, type ReferenceLabel } from '../src/lib/habitatEvalScore.ts';

const DB = 'bugmeister';
const root = fileURLToPath(new URL('..', import.meta.url));

const PROVIDERS = {
	verda: { key: 'VERDA_INFERENCE_API_KEY', model: 'deepseek-4-1-flash-1017' },
	deepseek: { key: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash-vision-exp' },
	anthropic: { key: 'ANTHROPIC_API_KEY', model: 'claude-opus-5-5' }
} as const;
type Provider = keyof typeof PROVIDERS;
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback?: string) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? fallback : args[i + 1];
};

const remote = flag('remote');
const where = remote ? '--remote' : '--local';
const limit = Number(option('limit', '0')) || Infinity;
const concurrency = Math.max(1, Number(option('concurrency', '4')));
const repeat = Math.max(1, Number(option('repeat', '1')));
const save = !flag('no-save');
const mediaBase = option('media-base', remote ? 'https://app.spaia.earth' : 'http://localhost:5173')!;
const MAX_TOKENS = 16000;
const ATTEMPTS_PER_PHOTO = 3;

const env = { ...process.env };
const accountId = readFileSync(`${root}/wrangler.jsonc`, 'utf8').match(/"account_id"\s*:\s*"([^"]+)"/)?.[1];
if (!env.CLOUDFLARE_ACCOUNT_ID && accountId) env.CLOUDFLARE_ACCOUNT_ID = accountId;

function secret(name: string): string | undefined {
	if (env[name]) return env[name];
	const vars = existsSync(`${root}/.dev.vars`) ? readFileSync(`${root}/.dev.vars`, 'utf8') : '';
	return vars.match(new RegExp(`^${name}\\s*=\\s*"?([^"\\n]+)"?\\s*$`, 'm'))?.[1];
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

// ------------------------------------------------------------------- D1

function d1<T>(sql: string): T[] {
	const out = execFileSync('npx', ['wrangler', 'd1', 'execute', DB, where, '--json', '--command', sql], {
		cwd: root,
		env,
		encoding: 'utf8',
		maxBuffer: 256 * 1024 * 1024
	});
	return JSON.parse(out)[0].results as T[];
}

const sqlValue = (v: string | number | null) =>
	v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${v.replaceAll("'", "''")}'`;

// ------------------------------------------------------------------- run files

interface RunRow {
	id: string;
	model: string;
	provider: string;
	mode: 'image';
	prompt_version: string;
	taxonomy_snapshot: string;
	settings: string;
	notes: string | null;
	created_at: string;
}

interface PredictionRow {
	media_id: string;
	raw_response: string | null;
	parsed: string | null;
	error: string | null;
	latency_ms: number | null;
}

interface Usage {
	input_tokens: number;
	output_tokens: number;
	cache_read_input_tokens: number;
}

interface RunFile {
	run: RunRow;
	predictions: PredictionRow[];
	usage: Usage;
}

interface RunSettings {
	effort?: Effort;
	majority_of?: string[];
}

const zeroUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 });
const runPath = (id: string) => `${root}/.eval/runs/${id}.json`;
const writeRun = (file: RunFile) => writeFileSync(runPath(file.run.id), JSON.stringify(file, null, '\t'));
const settingsOf = (file: RunFile) => JSON.parse(file.run.settings) as RunSettings;
const sqliteNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

function readRun(id: string): RunFile {
	if (!existsSync(runPath(id))) fail(`No run file at ${runPath(id)}`);
	return JSON.parse(readFileSync(runPath(id), 'utf8')) as RunFile;
}

/** Adds or replaces the prediction for its photo. */
function putPrediction(file: RunFile, row: PredictionRow) {
	const i = file.predictions.findIndex((p) => p.media_id === row.media_id);
	if (i === -1) file.predictions.push(row);
	else file.predictions[i] = row;
}

/** Stores the run and its predictions; a prediction already stored for the photo is replaced. */
function saveToD1(file: RunFile) {
	const r = file.run;
	const row = (values: (string | number | null)[]) => `(${values.map(sqlValue).join(', ')})`;
	const lines = [
		`INSERT OR IGNORE INTO eval_runs (id, model, provider, mode, prompt_version, taxonomy_snapshot, settings, notes, created_at) VALUES ${row(
			[r.id, r.model, r.provider, r.mode, r.prompt_version, r.taxonomy_snapshot, r.settings, r.notes ?? null, r.created_at]
		)};`,
		...file.predictions.map(
			(p) =>
				`INSERT INTO eval_predictions (run_id, media_id, raw_response, parsed, error, latency_ms) VALUES ${row([
					r.id,
					p.media_id,
					p.raw_response,
					p.parsed,
					p.error,
					p.latency_ms
				])} ON CONFLICT(run_id, media_id) WHERE media_id IS NOT NULL DO UPDATE SET ` +
				'raw_response = excluded.raw_response, parsed = excluded.parsed, error = excluded.error, latency_ms = excluded.latency_ms;'
		)
	];
	const sqlPath = `${root}/.eval/runs/${r.id}.sql`;
	writeFileSync(sqlPath, lines.join('\n') + '\n');
	console.log(`Saving ${r.id} (${file.predictions.length} predictions) to the ${where.slice(2)} database…`);
	execFileSync('npx', ['wrangler', 'd1', 'execute', DB, where, '--yes', '--file', sqlPath], {
		cwd: root,
		env,
		stdio: ['ignore', 'ignore', 'inherit']
	});
}

const predictionsOf = (file: RunFile) => {
	const out = new Map<string, ImagePrediction>();
	for (const p of file.predictions) if (p.parsed) out.set(p.media_id, JSON.parse(p.parsed));
	return out;
};

// ------------------------------------------------------------------- reports

let labelCache: Map<string, ReferenceLabel[]> | undefined;
function labelsByReviewer() {
	labelCache ??= Map.groupBy(
		d1<ReferenceLabel & { labeler_id: string }>(
			'SELECT labeler_id, media_id, feature_id, presence, condition, feature_revision FROM eval_labels'
		),
		(l) => l.labeler_id
	);
	return labelCache;
}

function printScorecard(file: RunFile, brief = false) {
	const features = JSON.parse(file.run.taxonomy_snapshot) as SnapshotFeature[];
	const predictions = predictionsOf(file);
	for (const [labeler, own] of labelsByReviewer()) {
		const s = scoreRun(features, predictions, own);
		if (!s.photos) continue;
		const t = s.totals;
		const headline =
			`presence ${pct(t.agree, t.compared)}% (${t.agree}/${t.compared}), ` +
			`found ${t.bothPresent}/${t.bothPresent + t.missed} of your "present", ` +
			`${t.bothPresent}/${t.bothPresent + t.extra} of its "present" agreed, ` +
			`condition ${pct(t.conditionAgree, t.conditionCompared) ?? '–'}% (${t.conditionAgree}/${t.conditionCompared})`;
		if (brief) {
			console.log(`  vs reviewer ${labeler.slice(0, 8)} on ${s.photos} photos: ${headline}`);
			continue;
		}
		console.log(
			`\nAgainst reviewer ${labeler.slice(0, 8)} on ${s.photos} photos` +
				(s.staleLabels ? ` (${s.staleLabels} labels from older feature definitions left out)` : '')
		);
		console.log(`  ${headline}`);
		console.log(`  unknown / not assessable on either side: ${t.undecided}\n`);
		console.log('  feature                 agree   missed  extra  cond');
		for (const f of s.features) {
			const agree = `${f.agree}/${f.compared}`.padEnd(7);
			const cond = f.conditionCompared ? `${f.conditionAgree}/${f.conditionCompared}` : '';
			console.log(`  ${f.featureId.padEnd(22)}  ${agree} ${String(f.missed).padEnd(7)} ${String(f.extra).padEnd(6)} ${cond}`);
		}
	}
	if (!brief) console.log(`\nDisagreements: ${mediaBase}/admin/habitat-eval/runs/${encodeURIComponent(file.run.id)}`);
}

/** Prints how consistent the runs are, then rebuilds `majority` from them, saves and scores it. */
function finishRepeat(runs: RunFile[], majority: RunFile) {
	const snapshot = JSON.parse(majority.run.taxonomy_snapshot) as SnapshotFeature[];
	const maps = runs.map(predictionsOf);
	const c = runConsistency(snapshot, maps);
	const t = c.totals;
	console.log(`\nConsistency across ${c.runs} runs on ${c.photos} photos`);
	console.log(
		`  presence: same answer in ${pct(t.pairsAgree, t.pairs)}% of run pairs; ` +
			`all runs agree on ${pct(t.unanimous, c.photos * c.features.length)}% of photo × feature`
	);
	console.log(
		`  condition: where every run said present, all agree on ${pct(t.conditionUnanimous, t.allPresent)}% (${t.conditionUnanimous}/${t.allPresent})\n`
	);
	console.log('  feature                 pairs agree  all agree  condition all agree');
	for (const f of c.features)
		console.log(
			`  ${f.featureId.padEnd(22)}  ${`${pct(f.pairsAgree, f.pairs)}%`.padEnd(11)}  ${`${f.unanimous}/${c.photos}`.padEnd(9)}  ${f.allPresent ? `${f.conditionUnanimous}/${f.allPresent}` : ''}`
		);

	majority.predictions = [];
	for (const [media_id, p] of majorityVote(snapshot, maps))
		majority.predictions.push({ media_id, raw_response: null, parsed: JSON.stringify(p), error: null, latency_ms: null });
	writeRun(majority);
	console.log(`\nMajority vote (${majority.predictions.length} photos):`);
	if (save) saveToD1(majority);
	printScorecard(majority);
}

// ------------------------------------------------------------------- import

const importId = option('import');
if (importId) {
	const file = readRun(importId);
	saveToD1(file);
	printScorecard(file);
	process.exit(0);
}

// ------------------------------------------------------------------- providers

/** The model's reply text, or why there's no usable one. Throws BadKey on a rejected key. */
interface Answer {
	text: string | null;
	error: string | null;
	usage: Usage;
}
type Ask = (mime: string, data: string) => Promise<Answer>;

class BadKey extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function claudeAsk(key: string, model: string, effort: Effort, system: string, schema: Record<string, unknown>): Ask {
	const client = new Anthropic({ apiKey: key, maxRetries: 6 });
	return async (mime, data) => {
		try {
			const response = await client.messages.create({
				model,
				max_tokens: MAX_TOKENS,
				system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
				output_config: { effort, format: { type: 'json_schema', schema } },
				messages: [
					{
						role: 'user',
						content: [
							{ type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg', data } },
							{ type: 'text', text: 'Label this photo.' }
						]
					}
				]
			});
			const usage = {
				input_tokens: response.usage.input_tokens,
				output_tokens: response.usage.output_tokens,
				cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0
			};
			const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
			if (response.stop_reason === 'refusal') {
				const category = response.stop_details?.category;
				return { text, error: `Refused${category ? ` (${category})` : ''}`, usage };
			}
			if (response.stop_reason === 'max_tokens') return { text, error: 'Hit max_tokens before finishing', usage };
			return { text, error: null, usage };
		} catch (e) {
			if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new BadKey(e.message);
			throw e;
		}
	};
}

// OpenAI-style chat completions, as DeepSeek's API and Verda's inference serve
// them (and as src/lib/server/deepseekVision.ts uses DeepSeek). JSON mode
// guarantees valid JSON but not the shape; parsePrediction checks that.
function chatCompletionsAsk(url: string, key: string, model: string, system: string): Ask {
	const RETRY = new Set([429, 500, 502, 503, 504]);
	return async (mime, data) => {
		for (let attempt = 0; ; attempt++) {
			const res = await fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(300_000),
				body: JSON.stringify({
					model,
					max_tokens: MAX_TOKENS,
					response_format: { type: 'json_object' },
					messages: [
						{ role: 'system', content: system },
						{
							role: 'user',
							content: [
								{ type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
								{ type: 'text', text: 'Label this photo. Return the JSON object.' }
							]
						}
					]
				})
			});
			if (res.status === 401 || res.status === 402 || res.status === 403) throw new BadKey(`${res.status} ${await res.text()}`);
			if (RETRY.has(res.status) && attempt < 8) {
				// Honour the server's wait when it gives one; otherwise back off, with jitter so
				// workers that were refused together don't all come back together.
				const after = Number(res.headers.get('retry-after'));
				await sleep(after > 0 ? after * 1000 : Math.min(60_000, 2000 * 2 ** attempt) * (0.5 + Math.random()));
				continue;
			}
			if (!res.ok) return { text: null, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`, usage: zeroUsage() };
			const body = (await res.json()) as {
				choices?: { finish_reason?: string; message?: { content?: string | null } }[];
				usage?: {
					prompt_tokens?: number;
					completion_tokens?: number;
					prompt_cache_hit_tokens?: number;
					prompt_tokens_details?: { cached_tokens?: number } | null;
				};
			};
			const hit = body.usage?.prompt_cache_hit_tokens ?? body.usage?.prompt_tokens_details?.cached_tokens ?? 0;
			const usage = {
				input_tokens: (body.usage?.prompt_tokens ?? 0) - hit,
				output_tokens: body.usage?.completion_tokens ?? 0,
				cache_read_input_tokens: hit
			};
			const choice = body.choices?.[0];
			const text = choice?.message?.content?.trim() || null;
			if (choice?.finish_reason === 'length') return { text, error: 'Hit max_tokens before finishing', usage };
			if (choice?.finish_reason === 'content_filter') return { text, error: 'Content filter', usage };
			if (!text) return { text, error: 'Empty answer', usage };
			return { text, error: null, usage };
		}
	};
}

function makeAsk(provider: Provider, model: string, snapshot: SnapshotFeature[], effort: Effort): Ask {
	const keyName = PROVIDERS[provider].key;
	const key = secret(keyName) ?? fail(`Set ${keyName} in the environment or in .dev.vars.`);
	const system = buildSystemPrompt(snapshot);
	if (provider === 'anthropic') return claudeAsk(key, model, effort, system, predictionSchema(snapshot));
	if (provider === 'deepseek') return chatCompletionsAsk('https://api.deepseek.com/chat/completions', key, model, system);
	const base = secret('VERDA_INFERENCE_BASE_URL') ?? fail('Set VERDA_INFERENCE_BASE_URL in the environment or in .dev.vars.');
	return chatCompletionsAsk(`${base.replace(/\/+$/, '')}/v1/chat/completions`, key, model, system);
}

// ------------------------------------------------------------------- labelling

mkdirSync(`${root}/.eval/photos`, { recursive: true });
mkdirSync(`${root}/.eval/runs`, { recursive: true });

interface Item {
	media_id: string;
	mime_type: string;
}

async function photo(item: Item): Promise<string> {
	if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(item.mime_type))
		throw new Error(`Unsupported type ${item.mime_type}`);
	const path = `${root}/.eval/photos/${item.media_id}`;
	if (!existsSync(path)) {
		const res = await fetch(`${mediaBase}/api/media/${item.media_id}`);
		if (!res.ok) throw new Error(`Photo fetch failed: HTTP ${res.status}`);
		writeFileSync(path, Buffer.from(await res.arrayBuffer()));
	}
	return readFileSync(path).toString('base64');
}

/** Asks about one photo, asking again on a malformed answer. Adds the tokens spent to `usage`. */
async function labelPhoto(ask: Ask, snapshot: SnapshotFeature[], item: Item, usage: Usage): Promise<PredictionRow> {
	const started = Date.now();
	const row: PredictionRow = { media_id: item.media_id, raw_response: null, parsed: null, error: null, latency_ms: null };
	try {
		const data = await photo(item);
		for (let attempt = 1; attempt <= ATTEMPTS_PER_PHOTO; attempt++) {
			const answer = await ask(item.mime_type, data);
			for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += answer.usage[k];
			row.raw_response = answer.text;
			row.error = answer.error;
			if (answer.error) break; // refusals, filters, HTTP errors: asking again won't help
			let parsed: ImagePrediction | string;
			try {
				parsed = parsePrediction(snapshot, JSON.parse(answer.text!));
			} catch {
				parsed = 'Answer is not valid JSON.';
			}
			if (typeof parsed !== 'string') {
				row.parsed = JSON.stringify(parsed);
				break;
			}
			row.error = attempt === 1 ? parsed : `${parsed} (after ${attempt} attempts)`;
		}
	} catch (e) {
		if (e instanceof BadKey) fail(`The API key was rejected or the account is out of credit: ${e.message}`);
		row.error = e instanceof Error ? e.message : String(e);
	}
	row.latency_ms = Date.now() - started;
	return row;
}

/** Labels `items` into `file`, `concurrency` at a time, rewriting the run file after each photo. */
async function labelInto(file: RunFile, items: Item[], ask: Ask, snapshot: SnapshotFeature[]) {
	let next = 0;
	let done = 0;
	await Promise.all(
		Array.from({ length: Math.min(concurrency, items.length) }, async () => {
			while (next < items.length) {
				const item = items[next++];
				const row = await labelPhoto(ask, snapshot, item, file.usage);
				putPrediction(file, row);
				writeRun(file);
				done++;
				if (row.error || done % 25 === 0 || done === items.length)
					console.log(
						`  ${String(done).padStart(3)}/${items.length}  ${item.media_id.slice(0, 8)}  ` +
							(row.error ? `error: ${row.error}` : `${((row.latency_ms ?? 0) / 1000).toFixed(1)} s`)
					);
			}
		})
	);
	const errors = file.predictions.filter((p) => p.error).length;
	const u = file.usage;
	console.log(
		`  ${file.predictions.length - errors} of ${file.predictions.length} answered. ` +
			`Tokens so far: ${u.input_tokens} in (+${u.cache_read_input_tokens} cached), ${u.output_tokens} out.`
	);
}

/** Every included photo with its type, in overview order. */
function evalItems(labelledOnly: boolean): Item[] {
	return d1<Item>(`
		SELECT i.media_id, m.mime_type FROM eval_items i JOIN media m ON m.id = i.media_id
		WHERE i.included = 1 ${labelledOnly ? 'AND EXISTS (SELECT 1 FROM eval_labels l WHERE l.media_id = i.media_id)' : ''}
		ORDER BY i.spot_id, i.captured_at, i.media_id
	`);
}

// ------------------------------------------------------------------- fill

const fillId = option('fill');
if (fillId) {
	const target = readRun(fillId);
	const memberIds = settingsOf(target).majority_of;
	const members = memberIds ? memberIds.map(readRun) : [target];
	const mime = new Map(evalItems(false).map((i) => [i.media_id, i.mime_type]));

	for (const file of members) {
		const snapshot = JSON.parse(file.run.taxonomy_snapshot) as SnapshotFeature[];
		const todo = file.predictions
			.filter((p) => p.error && mime.has(p.media_id))
			.map((p) => ({ media_id: p.media_id, mime_type: mime.get(p.media_id)! }));
		console.log(`\n${file.run.id}: ${todo.length} photos to ask again`);
		if (!todo.length) continue;
		const ask = makeAsk(file.run.provider as Provider, file.run.model, snapshot, settingsOf(file).effort ?? 'high');
		await labelInto(file, todo, ask, snapshot);
		if (save) saveToD1(file);
		printScorecard(file, true);
	}
	if (memberIds) finishRepeat(members, target);
	else printScorecard(target);
	process.exit(0);
}

// ------------------------------------------------------------------- new runs

const provider = option('provider', 'verda') as Provider;
if (!(provider in PROVIDERS)) fail(`Unknown provider ${provider}; use ${Object.keys(PROVIDERS).join(', ')}.`);
const model = option('model', PROVIDERS[provider].model)!;
const effort = option('effort', 'high') as Effort;

const features: EvalFeature[] = d1<Omit<EvalFeature, 'conditions'> & { conditions: string }>(
	'SELECT id, label, group_name, definition, sort_order, active, revision, conditions FROM eval_features WHERE active = 1 ORDER BY sort_order, id'
).map((f) => ({ ...f, conditions: parseConditions(f.conditions) }));
const snapshot = snapshotFeatures(features);
const ask = makeAsk(provider, model, snapshot, effort);
const items = evalItems(flag('labelled')).slice(0, limit);

const stamp = () => {
	const d = new Date();
	const p2 = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
};

function newRun(id: string, notes: string | null, settings: Record<string, unknown>): RunFile {
	return {
		run: {
			id,
			model,
			provider,
			mode: 'image',
			prompt_version: PROMPT_VERSION,
			taxonomy_snapshot: JSON.stringify(snapshot),
			settings: JSON.stringify({
				...(provider === 'anthropic' ? { effort } : { response_format: 'json_object' }),
				max_tokens: MAX_TOKENS,
				attempts_per_photo: ATTEMPTS_PER_PHOTO,
				labelled_only: flag('labelled'),
				photos: items.length,
				...settings
			}),
			notes,
			created_at: sqliteNow()
		},
		predictions: [],
		usage: zeroUsage()
	};
}

const runs: RunFile[] = [];
for (let pass = 1; pass <= repeat; pass++) {
	const file = newRun(`${model}_${stamp()}`, repeat > 1 ? `Run ${pass} of ${repeat}` : null, {});
	console.log(
		`\nRun ${file.run.id}: ${items.length} photos, ${provider}/${model}` +
			`${provider === 'anthropic' ? ` at ${effort} effort` : ''}, ${concurrency} at a time`
	);
	await labelInto(file, items, ask, snapshot);
	if (save && file.predictions.length) saveToD1(file);
	runs.push(file);
	printScorecard(file, repeat > 1);
}

if (repeat > 1) {
	const majority = newRun(`${model}_majority-of-${repeat}_${stamp()}`, `Majority vote of ${runs.map((r) => r.run.id).join(', ')}`, {
		majority_of: runs.map((r) => r.run.id)
	});
	finishRepeat(runs, majority);
} else if (!save) {
	console.log(`Not saved. Store it later with --import ${runs[0].run.id}`);
}
