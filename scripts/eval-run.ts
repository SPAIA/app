// Runs vision models over the habitat eval photos and stores their answers as
// eval runs. /admin/habitat-eval/runs/<run-id> scores a run against your
// labels; this script prints the same scorecard when it finishes.
//
// Usage:
//   npm run eval:run -- --remote --labelled          only photos someone has labelled
//   npm run eval:run -- --remote                     every included photo, production DB
//   npm run eval:run -- --remote --repeat 3          three runs, how consistent they are,
//                                                    and a majority-vote run of the three
//   npm run eval:run -- --remote --describe          describe each photo without the rubric
//                                                    (src/lib/habitatEvalDescribe.ts), then
//                                                    score the rubric from the descriptions alone
//   npm run eval:run -- --remote --from-descriptions <describe-run-id>
//                                                    score existing descriptions again, e.g.
//                                                    after the rubric changed
//   npm run eval:run -- --remote --fill <run-id>     ask the photos a run failed on or never reached
//                                                    (resumes a stopped run); on a majority run,
//                                                    fills its runs and re-votes
//   npm run eval:run -- --remote --import <run-id>   store a finished run that wasn't saved
//
// Options:
//   --provider verda    verda      Verda inference, VERDA_INFERENCE_BASE_URL + VERDA_INFERENCE_API_KEY
//                       deepseek   DeepSeek's own API, DEEPSEEK_API_KEY
//                       cloudflare Workers AI via the app's AI binding and your wrangler login
//                                  (`npx wrangler ai models list` shows the models; vision ones work)
//                       anthropic  Claude, ANTHROPIC_API_KEY
//   --model <id>        defaults to the provider's vision model (see PROVIDERS)
//   --reasoning <level> how much the model reasons before answering; leave out for the
//                       provider's default. Claude: low | medium | high | xhigh | max (default
//                       high). Others: the model's reasoning_effort levels, e.g. none | low |
//                       high for Inkling (`npx wrangler ai models list` shows each model's).
//   --skip-spot <text>  leave out spots whose name contains <text>; repeat for several
//   --describe-only     with --describe: stop after describing
//   --limit N           stop after N photos (try a prompt cheaply first)
//   --concurrency 4     requests in flight at once (Verda rate-limits at 8)
//   --no-save           keep the results in .eval/runs/ only
//
// Keys come from the environment or .dev.vars. Photos come from the app's
// media endpoint and are cached in .eval/photos/. Each run file
// .eval/runs/<id>.json is rewritten after every photo, so a crash keeps what
// was already paid for, and --import can store it later. Description runs
// are stored in media_descriptions (migration 0045) under the run's id.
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
	DESCRIBE_PROMPT_VERSION,
	DESCRIPTION_LISTS,
	buildDescribePrompt,
	descriptionMessage,
	parseDescription,
	type Description
} from '../src/lib/habitatEvalDescribe.ts';
import {
	PROMPT_VERSION,
	TEXT_PROMPT_VERSION,
	buildSystemPrompt,
	parsePrediction,
	predictionSchema,
	snapshotFeatures,
	type ImagePrediction,
	type LabelSource,
	type SnapshotFeature
} from '../src/lib/habitatEvalModel.ts';
import { majorityVote, pct, runConsistency, scoreRun, type ReferenceLabel } from '../src/lib/habitatEvalScore.ts';

const DB = 'bugmeister';
const root = fileURLToPath(new URL('..', import.meta.url));

const PROVIDERS: Record<string, { key: string | null; model: string }> = {
	verda: { key: 'VERDA_INFERENCE_API_KEY', model: 'deepseek-4-1-flash-1017' },
	deepseek: { key: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash-vision-exp' },
	// Workers AI through the app's AI binding; uses your wrangler login, no key.
	cloudflare: { key: null, model: '@cf/qwen/qwen3.8-27b' },
	anthropic: { key: 'ANTHROPIC_API_KEY', model: 'claude-opus-5-5' }
};
type Provider = 'verda' | 'deepseek' | 'cloudflare' | 'anthropic';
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

// Cleanup to run before exiting, e.g. the local Workers proxy.
const disposers: (() => Promise<void>)[] = [];

async function finish(code = 0): Promise<never> {
	for (const dispose of disposers) await dispose().catch(() => {});
	process.exit(code);
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

/** A run id from the model name; Workers AI names (`@cf/qwen/…`) would otherwise break file paths. */
const modelSlug = (model: string) => model.replace(/^@cf\//, '').replaceAll('/', '-');

const stamp = () => {
	const d = new Date();
	const p2 = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
};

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
	/** 'describe' runs hold descriptions, not labels, and stay local. */
	mode: 'image' | 'describe';
	prompt_version: string;
	taxonomy_snapshot: string;
	settings: string;
	notes: string | null;
	created_at: string;
}

interface PredictionRow {
	media_id: string;
	raw_response: string | null;
	/** Labels (ImagePrediction) for image runs, a Description for describe runs. */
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
	reasoning_effort?: string;
	majority_of?: string[];
	labelled_only?: boolean;
	skip_spots?: string[];
	/** Set on runs scored from descriptions rather than photos. */
	source?: LabelSource;
	description_run?: string;
}

const zeroUsage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 });
const runPath = (id: string) => `${root}/.eval/runs/${id}.json`;
const writeRun = (file: RunFile) => writeFileSync(runPath(file.run.id), JSON.stringify(file, null, '\t'));
const settingsOf = (file: RunFile) => JSON.parse(file.run.settings) as RunSettings;
const sqliteNow = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const snapshotOf = (file: RunFile) => JSON.parse(file.run.taxonomy_snapshot) as SnapshotFeature[];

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
	if (r.mode === 'describe') return saveDescriptionsToD1(file, row);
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

/** A describe run's descriptions go to media_descriptions, one row per photo under the run's id. */
function saveDescriptionsToD1(file: RunFile, row: (values: (string | number | null)[]) => string) {
	const r = file.run;
	const lines = file.predictions.map(
		(p) =>
			`INSERT INTO media_descriptions (media_id, prompt_version, provider, model, description, error, latency_ms, run_id) VALUES ${row([
				p.media_id,
				r.prompt_version,
				r.provider,
				r.model,
				p.parsed,
				p.error,
				p.latency_ms,
				r.id
			])} ON CONFLICT(run_id, media_id) WHERE run_id IS NOT NULL DO UPDATE SET ` +
			'description = excluded.description, error = excluded.error, latency_ms = excluded.latency_ms;'
	);
	const sqlPath = `${root}/.eval/runs/${r.id}.sql`;
	writeFileSync(sqlPath, lines.join('\n') + '\n');
	console.log(`Saving ${r.id} (${file.predictions.length} descriptions) to the ${where.slice(2)} database…`);
	try {
		execFileSync('npx', ['wrangler', 'd1', 'execute', DB, where, '--yes', '--file', sqlPath], {
			cwd: root,
			env,
			stdio: ['ignore', 'ignore', 'inherit']
		});
	} catch {
		console.error(
			`Couldn't save the descriptions; has migration 0045 been applied (npm run db:migrate${remote ? ':remote' : ''})? ` +
				`They're kept in ${runPath(r.id)}; store them later with --import ${r.id}.`
		);
	}
}

const predictionsOf = (file: RunFile) => {
	const out = new Map<string, ImagePrediction>();
	for (const p of file.predictions) if (p.parsed) out.set(p.media_id, JSON.parse(p.parsed));
	return out;
};

const descriptionsOf = (file: RunFile) => {
	const out = new Map<string, Description>();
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
	if (file.run.mode === 'describe') return printDescriptionSummary(file);
	const features = snapshotOf(file);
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

/** How full the descriptions are: per section, how many photos list anything, and how much. */
function printDescriptionSummary(file: RunFile) {
	const all = [...descriptionsOf(file).values()];
	if (!all.length) return;
	console.log(`\nDescriptions of ${all.length} photos (${file.run.prompt_version})`);
	console.log('  section          photos with any  items per photo');
	for (const k of DESCRIPTION_LISTS) {
		const counts = all.map((d) => d[k].length);
		const any = counts.filter((n) => n > 0).length;
		console.log(`  ${k.padEnd(16)} ${`${any}/${all.length}`.padEnd(16)} ${(counts.reduce((a, b) => a + b, 0) / all.length).toFixed(1)}`);
	}
	const unclear = all.reduce((n, d) => n + d.unclear.length, 0);
	console.log(`  unclear things: ${unclear} across all photos`);
}

/** Prints how consistent the runs are, then rebuilds `majority` from them, saves and scores it. */
function finishRepeat(runs: RunFile[], majority: RunFile) {
	const snapshot = snapshotOf(majority);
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
interface Image {
	mime: string;
	data: string;
}
/** One request: a system prompt, the user's text, and the photo when there is one. */
type Ask = (system: string, text: string, image?: Image) => Promise<Answer>;

class BadKey extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Rejects if `promise` hasn't settled after `ms`, so a dropped connection can't hang a run. */
function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expiry = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000} s`)), ms);
	});
	return Promise.race([promise, expiry]).finally(() => clearTimeout(timer));
}

/** Claude, with structured output when a schema is given. */
function claudeAsk(key: string, model: string, effort: Effort, schema?: Record<string, unknown>): Ask {
	const client = new Anthropic({ apiKey: key, maxRetries: 6 });
	return async (system, text, image) => {
		try {
			const response = await client.messages.create({
				model,
				max_tokens: MAX_TOKENS,
				system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
				output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
				messages: [
					{
						role: 'user',
						content: [
							...(image
								? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: image.mime as 'image/jpeg', data: image.data } }]
								: []),
							{ type: 'text', text }
						]
					}
				]
			});
			const usage = {
				input_tokens: response.usage.input_tokens,
				output_tokens: response.usage.output_tokens,
				cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0
			};
			const out = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
			if (response.stop_reason === 'refusal') {
				const category = response.stop_details?.category;
				return { text: out, error: `Refused${category ? ` (${category})` : ''}`, usage };
			}
			if (response.stop_reason === 'max_tokens') return { text: out, error: 'Hit max_tokens before finishing', usage };
			return { text: out, error: null, usage };
		} catch (e) {
			if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new BadKey(e.message);
			throw e;
		}
	};
}

// OpenAI-style chat completions, as DeepSeek's API, Verda's inference and
// Workers AI serve them (and as src/lib/server/deepseekVision.ts uses
// DeepSeek). JSON mode guarantees valid JSON but not the shape; each job's
// parse checks that.

const chatMessages = (system: string, text: string, image?: Image) => [
	{ role: 'system', content: system },
	{
		role: 'user',
		content: image
			? [
					{ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data}` } },
					{ type: 'text', text }
				]
			: text
	}
];

interface ChatCompletion {
	choices?: { finish_reason?: string; message?: { content?: string | null } }[];
	usage?: {
		prompt_tokens?: number;
		completion_tokens?: number;
		prompt_cache_hit_tokens?: number;
		prompt_tokens_details?: { cached_tokens?: number } | null;
	};
}

function readChatCompletion(body: ChatCompletion): Answer {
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

/** Waits before retry `attempt`: the server's own wait if it gave one, else backoff with jitter. */
const backoff = (attempt: number, retryAfterSeconds = 0) =>
	sleep(retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : Math.min(60_000, 2000 * 2 ** attempt) * (0.5 + Math.random()));

function chatCompletionsAsk(url: string, key: string, model: string, reasoning?: string): Ask {
	const RETRY = new Set([429, 500, 502, 503, 504]);
	return async (system, text, image) => {
		for (let attempt = 0; ; attempt++) {
			const res = await fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
				signal: AbortSignal.timeout(300_000),
				body: JSON.stringify({
					model,
					max_tokens: MAX_TOKENS,
					response_format: { type: 'json_object' },
					...(reasoning ? { reasoning_effort: reasoning } : {}),
					messages: chatMessages(system, text, image)
				})
			});
			if (res.status === 401 || res.status === 402 || res.status === 403) throw new BadKey(`${res.status} ${await res.text()}`);
			if (RETRY.has(res.status) && attempt < 8) {
				await backoff(attempt, Number(res.headers.get('retry-after')));
				continue;
			}
			if (!res.ok) return { text: null, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`, usage: zeroUsage() };
			return readChatCompletion((await res.json()) as ChatCompletion);
		}
	};
}

// Workers AI through the app's AI binding, by way of wrangler's local proxy,
// which signs requests with your wrangler login just as `npm run dev` does.
async function workersAiAsk(model: string, reasoning?: string): Promise<Ask> {
	const { getPlatformProxy } = await import('wrangler');
	const proxy = await getPlatformProxy<{ AI: { run(model: string, input: unknown): Promise<unknown> } }>({
		configPath: `${root}/wrangler.jsonc`
	});
	disposers.push(proxy.dispose);
	return async (system, text, image) => {
		for (let attempt = 0; ; attempt++) {
			try {
				const call = proxy.env.AI.run(model, {
					max_completion_tokens: MAX_TOKENS,
					response_format: { type: 'json_object' },
					...(reasoning ? { reasoning_effort: reasoning } : {}),
					// On Workers AI, reasoning_effort 'none' still lets Inkling reason (checked
					// 1 Dec 2026); only the chat template switch turns it off.
					...(reasoning === 'none' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
					messages: chatMessages(system, text, image)
				});
				const body = await withTimeout(call, 300_000, 'Workers AI request');
				return readChatCompletion(body as ChatCompletion);
			} catch (e) {
				const message = e instanceof Error ? e.message : String(e);
				if (/not logged in|authenticat|unauthori[sz]ed/i.test(message)) throw new BadKey(message);
				if (attempt < 5) {
					await backoff(attempt);
					continue;
				}
				return { text: null, error: message.slice(0, 300), usage: zeroUsage() };
			}
		}
	};
}

const CLAUDE_EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** `schema` is used only by Claude, which can be held to it; the others are checked after. */
async function makeAsk(provider: Provider, model: string, reasoning?: string, schema?: Record<string, unknown>): Promise<Ask> {
	if (provider === 'cloudflare') return workersAiAsk(model, reasoning);
	const keyName = PROVIDERS[provider].key!;
	const key = secret(keyName) ?? fail(`Set ${keyName} in the environment or in .dev.vars.`);
	if (provider === 'anthropic') {
		const effort = (reasoning ?? 'high') as Effort;
		if (!CLAUDE_EFFORTS.includes(effort)) fail(`Claude's reasoning levels are ${CLAUDE_EFFORTS.join(', ')}.`);
		return claudeAsk(key, model, effort, schema);
	}
	if (provider === 'deepseek') return chatCompletionsAsk('https://api.deepseek.com/chat/completions', key, model, reasoning);
	const base = secret('VERDA_INFERENCE_BASE_URL') ?? fail('Set VERDA_INFERENCE_BASE_URL in the environment or in .dev.vars.');
	return chatCompletionsAsk(`${base.replace(/\/+$/, '')}/v1/chat/completions`, key, model, reasoning);
}

// ------------------------------------------------------------------- jobs

mkdirSync(`${root}/.eval/photos`, { recursive: true });
mkdirSync(`${root}/.eval/runs`, { recursive: true });

interface Item {
	media_id: string;
	mime_type: string;
}

async function photo(item: Item): Promise<Image> {
	if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(item.mime_type))
		throw new Error(`Unsupported type ${item.mime_type}`);
	const path = `${root}/.eval/photos/${item.media_id}`;
	if (!existsSync(path)) {
		const res = await fetch(`${mediaBase}/api/media/${item.media_id}`);
		if (!res.ok) throw new Error(`Photo fetch failed: HTTP ${res.status}`);
		writeFileSync(path, Buffer.from(await res.arrayBuffer()));
	}
	return { mime: item.mime_type, data: readFileSync(path).toString('base64') };
}

/** What a run asks about each photo, and how it checks the answer. */
interface Job {
	system: string;
	/** Claude's structured-output schema, when the answer has a fixed one. */
	schema?: Record<string, unknown>;
	request(item: Item): Promise<{ text: string; image?: Image }>;
	/** The checked answer, or an error string that makes the photo be asked again. */
	parse(raw: unknown): object | string;
}

/** Label the rubric from the photo. */
const photoJob = (snapshot: SnapshotFeature[]): Job => ({
	system: buildSystemPrompt(snapshot, 'photo'),
	schema: predictionSchema(snapshot),
	request: async (item) => ({ text: 'Label this photo. Return the JSON object.', image: await photo(item) }),
	parse: (raw) => parsePrediction(snapshot, raw)
});

/** Describe the photo, without the rubric. */
const describeJob = (): Job => ({
	system: buildDescribePrompt(),
	request: async (item) => ({ text: 'Describe this photo. Return the JSON object.', image: await photo(item) }),
	parse: (raw) => parseDescription(raw)
});

/** Label the rubric from a stored description; the model never sees the photo. */
const descriptionJob = (snapshot: SnapshotFeature[], descriptions: Map<string, Description>): Job => ({
	system: buildSystemPrompt(snapshot, 'description'),
	schema: predictionSchema(snapshot),
	request: async (item) => {
		const d = descriptions.get(item.media_id);
		if (!d) throw new Error('No description for this photo');
		return { text: descriptionMessage(d) };
	},
	parse: (raw) => parsePrediction(snapshot, raw)
});

/** The job a run file was made with, so --fill asks the same question. */
function jobFor(file: RunFile): Job {
	if (file.run.mode === 'describe') return describeJob();
	const s = settingsOf(file);
	if (s.source === 'description') return descriptionJob(snapshotOf(file), descriptionsOf(readRun(s.description_run!)));
	return photoJob(snapshotOf(file));
}

/** Asks about one photo, asking again on a malformed answer. Adds the tokens spent to `usage`. */
async function answerOne(ask: Ask, job: Job, item: Item, usage: Usage): Promise<PredictionRow> {
	const started = Date.now();
	const row: PredictionRow = { media_id: item.media_id, raw_response: null, parsed: null, error: null, latency_ms: null };
	try {
		const { text, image } = await job.request(item);
		for (let attempt = 1; attempt <= ATTEMPTS_PER_PHOTO; attempt++) {
			const answer = await ask(job.system, text, image);
			for (const k of Object.keys(usage) as (keyof Usage)[]) usage[k] += answer.usage[k];
			row.raw_response = answer.text;
			row.error = answer.error;
			if (answer.error) break; // refusals, filters, HTTP errors: asking again won't help
			let parsed: object | string;
			try {
				parsed = job.parse(JSON.parse(answer.text!));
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
		if (e instanceof BadKey) fail(`Credentials were rejected (API key, credit or wrangler login): ${e.message}`);
		row.error = e instanceof Error ? e.message : String(e);
	}
	row.latency_ms = Date.now() - started;
	return row;
}

/** Answers `items` into `file`, `concurrency` at a time, rewriting the run file after each photo. */
async function answerInto(file: RunFile, items: Item[], ask: Ask, job: Job) {
	let next = 0;
	let done = 0;
	await Promise.all(
		Array.from({ length: Math.min(concurrency, items.length) }, async () => {
			while (next < items.length) {
				const item = items[next++];
				const row = await answerOne(ask, job, item, file.usage);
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

/** Every included photo with its type, in overview order, minus spots whose name contains a `skipSpots` text. */
function evalItems(labelledOnly: boolean, skipSpots: string[] = []): Item[] {
	const like = (text: string) => sqlValue(`%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`);
	return d1<Item>(`
		SELECT i.media_id, m.mime_type FROM eval_items i
		JOIN media m ON m.id = i.media_id JOIN spots sp ON sp.id = i.spot_id
		WHERE i.included = 1
		${labelledOnly ? 'AND EXISTS (SELECT 1 FROM eval_labels l WHERE l.media_id = i.media_id)' : ''}
		${skipSpots.map((t) => `AND sp.name NOT LIKE ${like(t)} ESCAPE '\\'`).join(' ')}
		ORDER BY i.spot_id, i.captured_at, i.media_id
	`);
}

// ------------------------------------------------------------------- fill

const fillId = option('fill');
if (fillId) {
	const target = readRun(fillId);
	const memberIds = settingsOf(target).majority_of;
	const members = memberIds ? memberIds.map(readRun) : [target];
	for (const file of members) {
		// The run's own photo selection: anything that failed, or that the run never reached.
		const settings = settingsOf(file);
		const answered = new Set(file.predictions.filter((p) => !p.error).map((p) => p.media_id));
		const todo = evalItems(!!settings.labelled_only, settings.skip_spots ?? []).filter((i) => !answered.has(i.media_id));
		console.log(`\n${file.run.id}: ${todo.length} photos to ask (failed or not reached)`);
		if (!todo.length) continue;
		const job = jobFor(file);
		const level = settings.reasoning_effort;
		const ask = await makeAsk(file.run.provider as Provider, file.run.model, level === 'default' ? undefined : level, job.schema);
		await answerInto(file, todo, ask, job);
		if (save) saveToD1(file);
		printScorecard(file, true);
	}
	if (memberIds) finishRepeat(members, target);
	else printScorecard(target);
	await finish(0);
}

// ------------------------------------------------------------------- new runs

const provider = option('provider', 'verda') as Provider;
if (!(provider in PROVIDERS)) fail(`Unknown provider ${provider}; use ${Object.keys(PROVIDERS).join(', ')}.`);
const model = option('model', PROVIDERS[provider].model)!;
const reasoning = option('reasoning');
const skipSpots = args.flatMap((a, i) => (a === '--skip-spot' && args[i + 1] ? [args[i + 1]] : []));
const fromDescriptions = option('from-descriptions');

const features: EvalFeature[] = d1<Omit<EvalFeature, 'conditions'> & { conditions: string }>(
	'SELECT id, label, group_name, definition, sort_order, active, revision, conditions FROM eval_features WHERE active = 1 ORDER BY sort_order, id'
).map((f) => ({ ...f, conditions: parseConditions(f.conditions) }));
const snapshot = snapshotFeatures(features);

function newRun(
	id: string,
	notes: string | null,
	settings: Record<string, unknown>,
	kind: { mode: RunRow['mode']; prompt_version: string; photos: number } = {
		mode: 'image',
		prompt_version: PROMPT_VERSION,
		photos: 0
	}
): RunFile {
	return {
		run: {
			id,
			model,
			provider,
			mode: kind.mode,
			prompt_version: kind.prompt_version,
			taxonomy_snapshot: kind.mode === 'describe' ? '[]' : JSON.stringify(snapshot),
			settings: JSON.stringify({
				reasoning_effort: reasoning ?? (provider === 'anthropic' ? 'high' : 'default'),
				...(provider === 'anthropic' ? {} : { response_format: 'json_object' }),
				max_tokens: MAX_TOKENS,
				attempts_per_photo: ATTEMPTS_PER_PHOTO,
				labelled_only: flag('labelled'),
				skip_spots: skipSpots,
				photos: kind.photos,
				...settings
			}),
			notes,
			created_at: sqliteNow()
		},
		predictions: [],
		usage: zeroUsage()
	};
}

const header = (file: RunFile, n: number, what: string) =>
	console.log(
		`\n${what} ${file.run.id}: ${n} photos, ${provider}/${model}` +
			`${reasoning ? `, reasoning ${reasoning}` : ''}, ${concurrency} at a time`
	);

/** Scores the rubric from a description run's descriptions; saves and prints the scored run. */
async function scoreDescriptions(described: RunFile) {
	const descriptions = descriptionsOf(described);
	const items = [...descriptions.keys()].map((media_id) => ({ media_id, mime_type: '' }));
	const scored = newRun(
		`${modelSlug(model)}_text_${stamp()}`,
		`Scored from descriptions ${described.run.id} (${described.run.prompt_version}), without the photo`,
		{
			source: 'description',
			description_run: described.run.id,
			describe_prompt_version: described.run.prompt_version,
			describe_model: `${described.run.provider}/${described.run.model}`
		},
		{ mode: 'image', prompt_version: TEXT_PROMPT_VERSION, photos: items.length }
	);
	const job = descriptionJob(snapshot, descriptions);
	header(scored, items.length, 'Scoring');
	await answerInto(scored, items, await makeAsk(provider, model, reasoning, job.schema), job);
	if (save && scored.predictions.length) saveToD1(scored);
	printScorecard(scored);
}

if (fromDescriptions) {
	await scoreDescriptions(readRun(fromDescriptions));
	await finish(0);
}

const items = evalItems(flag('labelled'), skipSpots).slice(0, limit);

if (flag('describe')) {
	if (repeat > 1) fail('--repeat works with photo runs only.');
	const described = newRun(
		`${DESCRIBE_PROMPT_VERSION}_${modelSlug(model)}_${stamp()}`,
		null,
		{ describe_prompt_version: DESCRIBE_PROMPT_VERSION },
		{ mode: 'describe', prompt_version: DESCRIBE_PROMPT_VERSION, photos: items.length }
	);
	const job = describeJob();
	header(described, items.length, 'Describing');
	await answerInto(described, items, await makeAsk(provider, model, reasoning, job.schema), job);
	if (save && described.predictions.length) saveToD1(described);
	printDescriptionSummary(described);
	console.log(`Descriptions: ${runPath(described.run.id)}`);
	if (!flag('describe-only')) await scoreDescriptions(described);
	await finish(0);
}

const photoAsk = await makeAsk(provider, model, reasoning, predictionSchema(snapshot));
const runs: RunFile[] = [];
for (let pass = 1; pass <= repeat; pass++) {
	const notes = [repeat > 1 ? `Run ${pass} of ${repeat}` : '', reasoning ? `reasoning ${reasoning}` : ''].filter(Boolean).join(', ');
	const file = newRun(`${modelSlug(model)}_${stamp()}`, notes || null, {}, {
		mode: 'image',
		prompt_version: PROMPT_VERSION,
		photos: items.length
	});
	header(file, items.length, 'Run');
	await answerInto(file, items, photoAsk, photoJob(snapshot));
	if (save && file.predictions.length) saveToD1(file);
	runs.push(file);
	printScorecard(file, repeat > 1);
}

if (repeat > 1) {
	const majority = newRun(
		`${modelSlug(model)}_majority-of-${repeat}_${stamp()}`,
		`Majority vote of ${runs.map((r) => r.run.id).join(', ')}`,
		{ majority_of: runs.map((r) => r.run.id) },
		{ mode: 'image', prompt_version: PROMPT_VERSION, photos: items.length }
	);
	finishRepeat(runs, majority);
} else if (!save) {
	console.log(`Not saved. Store it later with --import ${runs[0].run.id}`);
}
await finish(0);
