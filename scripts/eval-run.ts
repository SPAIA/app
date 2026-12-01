// Runs a vision model over the habitat eval photos and stores its answers as
// an eval run. /admin/habitat-eval/runs/<run-id> scores the run against your
// labels; this script prints the same scorecard when it finishes.
//
// Usage:
//   npm run eval:run -- --remote --labelled          only photos someone has labelled
//   npm run eval:run -- --remote                     every included photo, production DB
//   npm run eval:run -- --remote --import <run-id>   store a finished run that wasn't saved
//
// Options:
//   --model <id>        the model name picks the provider:
//                         deepseek-*  DeepSeek, DEEPSEEK_API_KEY (default: deepseek-v4-flash-vision-exp)
//                         claude-*    Anthropic, ANTHROPIC_API_KEY
//   --effort high       Claude only: low | medium | high | xhigh | max
//   --limit N           stop after N photos (try the prompt cheaply first)
//   --concurrency 4     requests in flight at once
//   --no-save           keep the results in .eval/runs/ only
//
// Keys come from the environment or .dev.vars. Photos come from the app's
// media endpoint and are cached in .eval/photos/. The run file
// .eval/runs/<id>.json is rewritten after every photo, so a crash keeps what
// was already paid for, and --import can store it later.
//
// No refusal fallback for Claude: a run must be one model's answers, so a
// refusal is recorded as that photo's error rather than answered by another
// model.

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
import { pct, scoreRun, type ReferenceLabel } from '../src/lib/habitatEvalScore.ts';

const DB = 'bugmeister';
const root = fileURLToPath(new URL('..', import.meta.url));

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string, fallback?: string) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? fallback : args[i + 1];
};

const remote = flag('remote');
const where = remote ? '--remote' : '--local';
const model = option('model', 'deepseek-v4-flash-vision-exp')!;
const provider = model.startsWith('claude-') ? 'anthropic' : model.startsWith('deepseek-') ? 'deepseek' : null;
const effort = option('effort', 'high') as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const limit = Number(option('limit', '0')) || Infinity;
const concurrency = Math.max(1, Number(option('concurrency', '4')));
const importId = option('import');
const mediaBase = option('media-base', remote ? 'https://app.spaia.earth' : 'http://localhost:5173')!;
const MAX_TOKENS = 16000;

const env = { ...process.env };
const accountId = readFileSync(`${root}/wrangler.jsonc`, 'utf8').match(/"account_id"\s*:\s*"([^"]+)"/)?.[1];
if (!env.CLOUDFLARE_ACCOUNT_ID && accountId) env.CLOUDFLARE_ACCOUNT_ID = accountId;

function secret(name: string): string | undefined {
	if (env[name]) return env[name];
	const vars = existsSync(`${root}/.dev.vars`) ? readFileSync(`${root}/.dev.vars`, 'utf8') : '';
	return vars.match(new RegExp(`^${name}\\s*=\\s*"?([^"\\n]+)"?\\s*$`, 'm'))?.[1];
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

// ------------------------------------------------------------------- run file

interface RunRow {
	id: string;
	model: string;
	provider: string;
	mode: 'image';
	prompt_version: string;
	taxonomy_snapshot: string;
	settings: string;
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

const runPath = (id: string) => `${root}/.eval/runs/${id}.json`;

function saveToD1(file: RunFile) {
	const r = file.run;
	const row = (values: (string | number | null)[]) => `(${values.map(sqlValue).join(', ')})`;
	const lines = [
		`INSERT OR IGNORE INTO eval_runs (id, model, provider, mode, prompt_version, taxonomy_snapshot, settings, created_at) VALUES ${row(
			[r.id, r.model, r.provider, r.mode, r.prompt_version, r.taxonomy_snapshot, r.settings, r.created_at]
		)};`,
		...file.predictions.map(
			(p) =>
				`INSERT OR IGNORE INTO eval_predictions (run_id, media_id, raw_response, parsed, error, latency_ms) VALUES ${row(
					[r.id, p.media_id, p.raw_response, p.parsed, p.error, p.latency_ms]
				)};`
		)
	];
	const sqlPath = `${root}/.eval/runs/${r.id}.sql`;
	writeFileSync(sqlPath, lines.join('\n') + '\n');
	console.log(`Saving ${file.predictions.length} predictions to the ${where.slice(2)} database…`);
	execFileSync('npx', ['wrangler', 'd1', 'execute', DB, where, '--yes', '--file', sqlPath], {
		cwd: root,
		env,
		stdio: 'inherit'
	});
}

// ------------------------------------------------------------------- scorecard

function printScorecard(file: RunFile) {
	const features = JSON.parse(file.run.taxonomy_snapshot) as SnapshotFeature[];
	const predictions = new Map<string, ImagePrediction>();
	for (const p of file.predictions) if (p.parsed) predictions.set(p.media_id, JSON.parse(p.parsed));

	const labels = d1<ReferenceLabel & { labeler_id: string }>(
		'SELECT labeler_id, media_id, feature_id, presence, condition, feature_revision FROM eval_labels'
	);
	const byLabeler = Map.groupBy(labels, (l) => l.labeler_id);
	if (!byLabeler.size) console.log('\nNo reviewer labels to score against yet.');

	for (const [labeler, own] of byLabeler) {
		const s = scoreRun(features, predictions, own);
		if (!s.photos) continue;
		const t = s.totals;
		console.log(
			`\nAgainst reviewer ${labeler.slice(0, 8)} on ${s.photos} photos` +
				(s.staleLabels ? ` (${s.staleLabels} labels from older feature definitions left out)` : '')
		);
		console.log(`  presence agreement   ${pct(t.agree, t.compared)}%  (${t.agree}/${t.compared})`);
		console.log(`  your "present" calls it found      ${t.bothPresent}/${t.bothPresent + t.missed}`);
		console.log(`  its "present" calls you agree with ${t.bothPresent}/${t.bothPresent + t.extra}`);
		console.log(
			`  condition agreement  ${pct(t.conditionAgree, t.conditionCompared) ?? '–'}%  (${t.conditionAgree}/${t.conditionCompared})`
		);
		console.log(`  unknown / not assessable on either side: ${t.undecided}\n`);
		console.log('  feature                 agree   missed  extra  cond');
		for (const f of s.features) {
			const agree = `${f.agree}/${f.compared}`.padEnd(7);
			const cond = f.conditionCompared ? `${f.conditionAgree}/${f.conditionCompared}` : '';
			console.log(`  ${f.featureId.padEnd(22)}  ${agree} ${String(f.missed).padEnd(7)} ${String(f.extra).padEnd(6)} ${cond}`);
		}
	}
	console.log(`\nDisagreements: ${mediaBase}/admin/habitat-eval/runs/${encodeURIComponent(file.run.id)}`);
}

// ------------------------------------------------------------------- import

if (importId) {
	if (!existsSync(runPath(importId))) throw new Error(`No run file at ${runPath(importId)}`);
	const file = JSON.parse(readFileSync(runPath(importId), 'utf8')) as RunFile;
	saveToD1(file);
	printScorecard(file);
	process.exit(0);
}

// ------------------------------------------------------------------- providers

if (!provider) {
	console.error(`Don't know which provider serves ${model}; use a claude-* or deepseek-* model.`);
	process.exit(1);
}
const keyName = provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'DEEPSEEK_API_KEY';
const key = secret(keyName);
if (!key) {
	console.error(`Set ${keyName} in the environment or in .dev.vars.`);
	process.exit(1);
}

/** The model's reply text, or why there's no usable one. Throws only on a bad key. */
interface Answer {
	text: string | null;
	error: string | null;
	usage: Usage;
}

class BadKey extends Error {}

function askClaude(system: string, schema: Record<string, unknown>) {
	const client = new Anthropic({ apiKey: key, maxRetries: 4 });
	return async (mime: string, data: string): Promise<Answer> => {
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

// DeepSeek's OpenAI-style endpoint, as src/lib/server/deepseekVision.ts uses it.
// JSON mode guarantees valid JSON but not the shape; parsePrediction checks that.
function askDeepSeek(system: string) {
	const RETRY = new Set([429, 500, 502, 503, 504]);
	return async (mime: string, data: string): Promise<Answer> => {
		for (let attempt = 0; ; attempt++) {
			const res = await fetch('https://api.deepseek.com/chat/completions', {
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
			if (res.status === 401 || res.status === 402) throw new BadKey(`${res.status} ${await res.text()}`);
			if (RETRY.has(res.status) && attempt < 4) {
				await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
				continue;
			}
			if (!res.ok) return { text: null, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`, usage: zeroUsage() };
			const body = (await res.json()) as {
				choices?: { finish_reason?: string; message?: { content?: string | null } }[];
				usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number };
			};
			const hit = body.usage?.prompt_cache_hit_tokens ?? 0;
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

const zeroUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 });

// ------------------------------------------------------------------- run

const features: EvalFeature[] = d1<Omit<EvalFeature, 'conditions'> & { conditions: string }>(
	'SELECT id, label, group_name, definition, sort_order, active, revision, conditions FROM eval_features WHERE active = 1 ORDER BY sort_order, id'
).map((f) => ({ ...f, conditions: parseConditions(f.conditions) }));
const snapshot = snapshotFeatures(features);
const system = buildSystemPrompt(snapshot);
const ask = provider === 'anthropic' ? askClaude(system, predictionSchema(snapshot)) : askDeepSeek(system);

const items = d1<{ media_id: string; mime_type: string }>(`
	SELECT i.media_id, m.mime_type FROM eval_items i JOIN media m ON m.id = i.media_id
	WHERE i.included = 1 ${flag('labelled') ? 'AND EXISTS (SELECT 1 FROM eval_labels l WHERE l.media_id = i.media_id)' : ''}
	ORDER BY i.spot_id, i.captured_at, i.media_id
`).slice(0, limit);

const now = new Date();
const p2 = (n: number) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}`;
const runId = `${model}_${stamp}`;

const file: RunFile = {
	run: {
		id: runId,
		model,
		provider,
		mode: 'image',
		prompt_version: PROMPT_VERSION,
		taxonomy_snapshot: JSON.stringify(snapshot),
		settings: JSON.stringify({
			...(provider === 'anthropic' ? { effort } : { response_format: 'json_object' }),
			max_tokens: MAX_TOKENS,
			labelled_only: flag('labelled'),
			photos: items.length
		}),
		created_at: now.toISOString().slice(0, 19).replace('T', ' ')
	},
	predictions: [],
	usage: zeroUsage()
};

mkdirSync(`${root}/.eval/photos`, { recursive: true });
mkdirSync(`${root}/.eval/runs`, { recursive: true });

async function photo(mediaId: string, mime: string): Promise<string> {
	if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) throw new Error(`Unsupported type ${mime}`);
	const path = `${root}/.eval/photos/${mediaId}`;
	if (!existsSync(path)) {
		const res = await fetch(`${mediaBase}/api/media/${mediaId}`);
		if (!res.ok) throw new Error(`Photo fetch failed: HTTP ${res.status}`);
		writeFileSync(path, Buffer.from(await res.arrayBuffer()));
	}
	return readFileSync(path).toString('base64');
}

async function label(item: { media_id: string; mime_type: string }): Promise<PredictionRow> {
	const started = Date.now();
	const row: PredictionRow = { media_id: item.media_id, raw_response: null, parsed: null, error: null, latency_ms: null };
	try {
		const answer = await ask(item.mime_type, await photo(item.media_id, item.mime_type));
		row.latency_ms = Date.now() - started;
		for (const k of Object.keys(file.usage) as (keyof Usage)[]) file.usage[k] += answer.usage[k];
		row.raw_response = answer.text;
		if (answer.error) row.error = answer.error;
		else {
			const parsed = parsePrediction(snapshot, JSON.parse(answer.text!));
			if (typeof parsed === 'string') row.error = parsed;
			else row.parsed = JSON.stringify(parsed);
		}
	} catch (e) {
		if (e instanceof BadKey) {
			console.error(`${keyName} was rejected or the account is out of credit: ${e.message}`);
			process.exit(1);
		}
		row.latency_ms = Date.now() - started;
		row.error = e instanceof Error ? e.message : String(e);
	}
	return row;
}

console.log(
	`Run ${runId}: ${items.length} photos, ${model}${provider === 'anthropic' ? ` at ${effort} effort` : ''}, ${concurrency} at a time`
);
let next = 0;
let done = 0;
await Promise.all(
	Array.from({ length: Math.min(concurrency, items.length) }, async () => {
		while (next < items.length) {
			const item = items[next++];
			const row = await label(item);
			file.predictions.push(row);
			writeFileSync(runPath(runId), JSON.stringify(file, null, '\t'));
			done++;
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
	`\nDone: ${file.predictions.length - errors} answered, ${errors} errors. ` +
		`Tokens: ${u.input_tokens} in (+${u.cache_read_input_tokens} cached), ${u.output_tokens} out.`
);
console.log(`Run file: ${runPath(runId)}`);

if (!file.predictions.length) process.exit(errors ? 1 : 0);
if (flag('no-save')) console.log(`Not saved. Store it later with --import ${runId}`);
else saveToD1(file);
printScorecard(file);
