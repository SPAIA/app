// Runs the voice resolver (src/lib/voice/resolve.ts) over stored transcripts
// and prints the sightings it finds, so the resolver can be judged on real
// recordings. With --save it also stores them, the way the app does after
// each upload: use it for recordings made before the resolver existed, ones
// whose resolution failed, or all of them after a resolver change.
//
// Usage:
//   npm run voice:resolve                     recordings in your local dev database (from npm run dev)
//   npm run voice:resolve -- --remote         recordings on production
//   npm run voice:resolve -- --limit 10       only the newest 10
//   npm run voice:resolve -- --save           store the results on each recording
//   npm run voice:resolve -- --save --unresolved   only recordings without a stored result
//   npm run voice:resolve -- --provider deepseek   test one provider on its own
//
// It asks DeepSeek through the app's own client (src/lib/server/llm.ts):
// Verda, then DeepSeek's API, then Workers AI, with keys from .dev.vars;
// --provider verda|deepseek|cloudflare tries just one. Names are matched live
// against GBIF.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PREVIOUS_WITHIN_S, RESOLVER_VERSION, resolveUtterance, type Llm, type Resolution } from '../src/lib/voice/resolve.ts';
import { isHintEcho } from '../src/lib/voice/stt.ts';
import { chatJson, type LlmEnv, type LlmProvider } from '../src/lib/server/llm.ts';

const DB = 'bugmeister';
const root = fileURLToPath(new URL('..', import.meta.url));

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const remote = flag('remote');
const where = remote ? '--remote' : '--local';
const limitAt = args.indexOf('--limit');
const limit = limitAt === -1 ? 1000 : Number(args[limitAt + 1]) || 1000;

const env = { ...process.env };
const accountId = readFileSync(`${root}/wrangler.jsonc`, 'utf8').match(/"account_id"\s*:\s*"([^"]+)"/)?.[1];
if (!env.CLOUDFLARE_ACCOUNT_ID && accountId) env.CLOUDFLARE_ACCOUNT_ID = accountId;

function secret(name: string): string | undefined {
	if (env[name]) return env[name];
	const vars = existsSync(`${root}/.dev.vars`) ? readFileSync(`${root}/.dev.vars`, 'utf8') : '';
	return vars.match(new RegExp(`^${name}\\s*=\\s*"?([^"\\n]+)"?\\s*$`, 'm'))?.[1];
}

interface Utterance {
	id: string;
	session_id: string;
	speech_started_at: string;
	duration_ms: number;
	language: string | null;
	transcript: string | null;
	resolution: string | null;
}

const d1 = (args: string[]) =>
	execFileSync('npx', ['wrangler', 'd1', 'execute', DB, where, ...args], {
		cwd: root,
		env,
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	});

// All transcribed recordings, oldest first, so each can see the one before it.
const all = JSON.parse(
	d1([
		'--json',
		'--command',
		`SELECT id, session_id, speech_started_at, duration_ms, language, transcript, resolution FROM voice_utterances
		 WHERE transcript IS NOT NULL ORDER BY speech_started_at DESC LIMIT ${limit}`
	])
)[0].results.reverse() as Utterance[];

if (!all.length) {
	console.log(`No transcribed recordings in the ${where.slice(2)} database.`);
	process.exit(0);
}

const { getPlatformProxy } = await import('wrangler');
const proxy = await getPlatformProxy<{ AI: { run(model: string, input: unknown): Promise<unknown> } }>({
	configPath: `${root}/wrangler.jsonc`
});

// The app's own client: Verda, then DeepSeek's API, then Workers AI.
// --provider verda|deepseek|cloudflare tries just that one.
const only = args[args.indexOf('--provider') + 1] as LlmProvider | undefined;
const want = (p: LlmProvider) => !args.includes('--provider') || only === p;
const llmEnv: LlmEnv = {
	...(want('verda')
		? { VERDA_INFERENCE_BASE_URL: secret('VERDA_INFERENCE_BASE_URL'), VERDA_INFERENCE_API_KEY: secret('VERDA_INFERENCE_API_KEY') }
		: {}),
	...(want('deepseek') ? { DEEPSEEK_API_KEY: secret('DEEPSEEK_API_KEY') } : {}),
	...(want('cloudflare') ? { AI: proxy.env.AI } : {})
};
const providers = [
	llmEnv.VERDA_INFERENCE_API_KEY && llmEnv.VERDA_INFERENCE_BASE_URL && 'Verda',
	llmEnv.DEEPSEEK_API_KEY && 'DeepSeek',
	llmEnv.AI && 'Workers AI'
].filter(Boolean);

let usedModel = '';
const llm: Llm = async (system, user) => {
	const answer = await chatJson(llmEnv, { system, text: user, temperature: 0 });
	usedModel = `${answer.provider}/${answer.model}`;
	return answer.text;
};

const sqlValue = (v: string | null) => (v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`);
const updates: string[] = [];
const toResolve = flag('unresolved') ? all.filter((u) => !u.resolution) : all;

console.log(
	`Resolving ${toResolve.length} transcripts from the ${where.slice(2)} database with ` +
		`${providers.join(' → ') || 'no provider'}${flag('save') ? ', saving the results' : ''}\n`
);
let sightingCount = 0;
for (const u of toResolve) {
	const i = all.indexOf(u);
	const prev = all[i - 1];
	const secondsBefore = prev ? (Date.parse(u.speech_started_at) - Date.parse(prev.speech_started_at) - prev.duration_ms) / 1000 : Infinity;
	const previous =
		prev && prev.session_id === u.session_id && prev.transcript && secondsBefore <= PREVIOUS_WITHIN_S
			? { id: prev.id, transcript: prev.transcript, secondsBefore: Math.max(0, secondsBefore) }
			: null;
	console.log(`${u.speech_started_at.slice(11, 19)} ${u.language ?? '--'}  ${JSON.stringify(u.transcript)}`);
	// Recordings made before the app discarded hint echoes still carry them.
	if (isHintEcho(u.transcript!, u.duration_ms)) {
		console.log(`    (skipped: a ${u.duration_ms} ms clip that echoes the hint)`);
		continue;
	}
	let resolution: Resolution | null = null;
	let error: string | null = null;
	usedModel = '';
	try {
		const r = await resolveUtterance({ transcript: u.transcript!, previous, llm, fetch });
		resolution = { ...r, previous_utterance_id: previous?.id ?? null };
		for (const s of r.sightings) {
			sightingCount++;
			const amount = s.count === null ? 'vague' : `${s.count}×`;
			const taxon = s.taxon
				? `${s.taxon.name} [${s.taxon.rank.toLowerCase()}, ${s.taxon.key}, ${s.taxon.matchType.toLowerCase()}]`
				: `no match (${s.unmatched.join(', ')})`;
			console.log(
				`    → ${amount.padEnd(6)} ${taxon}  ${s.group}, ${s.confidence ?? 'no'} confidence (${s.identified_by}${s.misheard ? ', misheard' : ''})` +
					(s.completes_previous ? '  completes previous' : '')
			);
		}
		for (const words of r.ignored) console.log(`    · ignored: ${JSON.stringify(words)}`);
		if (!r.sightings.length && !r.ignored.length) console.log('    (nothing)');
	} catch (e) {
		error = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
		console.log(`    ! ${error}`);
	}
	updates.push(
		`UPDATE voice_utterances SET resolution = ${sqlValue(resolution && JSON.stringify(resolution))}, ` +
			`resolver_version = ${sqlValue(RESOLVER_VERSION)}, resolver_model = ${sqlValue(usedModel || null)}, ` +
			`resolution_error = ${sqlValue(error)}, resolved_at = datetime('now') WHERE id = ${sqlValue(u.id)};`
	);
}
console.log(`\n${sightingCount} sightings from ${toResolve.length} transcripts.`);

if (flag('save') && updates.length) {
	mkdirSync(`${root}/.eval/runs`, { recursive: true });
	const path = `${root}/.eval/runs/voice-resolutions-${Date.now()}.sql`;
	writeFileSync(path, updates.join('\n') + '\n');
	try {
		d1(['--yes', '--file', path]);
		console.log(`Saved ${updates.length} results to the ${where.slice(2)} database.`);
	} catch {
		console.error(`Couldn't save; has migration 0046 been applied (npm run db:migrate${remote ? ':remote' : ''})? SQL kept at ${path}`);
	}
}
await proxy.dispose();
