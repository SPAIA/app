// Re-transcribes stored voice recordings with the current speech-to-text
// settings (src/lib/voice/stt.ts) and prints each new transcript beside the
// stored one, so a change to the hint, the language handling or the model can
// be judged on real audio before it ships. Read-only: nothing is written back.
//
// Usage:
//   npm run voice:stt                    recordings in your local dev database (from npm run dev)
//   npm run voice:stt -- --remote        recordings on production
//   npm run voice:stt -- --limit 10      only the newest 10
//   npm run voice:stt -- --no-hint       transcribe without the vocabulary hint, for comparison
//
// Audio comes from R2 (local state, or the remote bucket through wrangler);
// Whisper runs on Workers AI through the app's AI binding and your wrangler
// login, as in `npm run dev`.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STT_MODEL, sttOptions } from '../src/lib/voice/stt.ts';

const DB = 'bugmeister';
const BUCKET = 'bugmeister-media';
const root = fileURLToPath(new URL('..', import.meta.url));

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? undefined : args[i + 1];
};
const remote = flag('remote');
const where = remote ? '--remote' : '--local';
const limit = Number(option('limit') ?? 0) || 1000;

const env = { ...process.env };
const accountId = readFileSync(`${root}/wrangler.jsonc`, 'utf8').match(/"account_id"\s*:\s*"([^"]+)"/)?.[1];
if (!env.CLOUDFLARE_ACCOUNT_ID && accountId) env.CLOUDFLARE_ACCOUNT_ID = accountId;

interface Utterance {
	id: string;
	r2_key: string | null;
	language: string | null;
	transcript: string | null;
	stt_prompt: string | null;
	speech_started_at: string;
}

const utterances = JSON.parse(
	execFileSync(
		'npx',
		[
			'wrangler', 'd1', 'execute', DB, where, '--json', '--command',
			`SELECT id, r2_key, language, transcript, stt_prompt, speech_started_at FROM voice_utterances
			 WHERE r2_key IS NOT NULL ORDER BY speech_started_at DESC LIMIT ${limit}`
		],
		{ cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
	)
)[0].results.reverse() as Utterance[];

if (!utterances.length) {
	console.log(`No recordings with audio in the ${where.slice(2)} database.`);
	process.exit(0);
}

const { getPlatformProxy } = await import('wrangler');
const proxy = await getPlatformProxy<{
	AI: { run(model: string, input: unknown): Promise<{ text?: string }> };
	MEDIA: { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> };
}>({ configPath: `${root}/wrangler.jsonc` });

async function audio(key: string): Promise<Buffer | null> {
	if (!remote) {
		const object = await proxy.env.MEDIA.get(key);
		return object ? Buffer.from(await object.arrayBuffer()) : null;
	}
	try {
		return execFileSync('npx', ['wrangler', 'r2', 'object', 'get', `${BUCKET}/${key}`, '--remote', '--pipe'], {
			cwd: root,
			env,
			maxBuffer: 64 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'ignore']
		});
	} catch {
		return null;
	}
}

console.log(
	`Re-transcribing ${utterances.length} recordings from the ${where.slice(2)} database with ${STT_MODEL}` +
		(flag('no-hint') ? ', without the hint' : ', with the current hint') +
		'\n(* = differs from the stored transcript)\n'
);
let changed = 0;
for (const u of utterances) {
	const wav = await audio(u.r2_key!);
	const time = `${u.speech_started_at.slice(5, 10)} ${u.speech_started_at.slice(11, 19)}`;
	if (!wav) {
		console.log(`  ${time}  audio missing`);
		continue;
	}
	const { initial_prompt, ...rest } = sttOptions(u.language);
	const input = { audio: wav.toString('base64'), ...rest, ...(flag('no-hint') ? {} : { initial_prompt }) };
	let now: string;
	try {
		now = ((await proxy.env.AI.run(STT_MODEL, input)).text ?? '').trim();
	} catch (e) {
		now = `error: ${e instanceof Error ? e.message.slice(0, 80) : String(e)}`;
	}
	const differs = now.replace(/[.,!?]/g, '').toLowerCase() !== (u.transcript ?? '').replace(/[.,!?]/g, '').toLowerCase();
	if (differs) changed++;
	console.log(
		`${differs ? '*' : ' '} ${time}  ${u.language ?? '--'}  ${JSON.stringify(u.transcript ?? '')} → ${JSON.stringify(now)}` +
			(u.stt_prompt ? '  (stored one had a hint)' : '')
	);
}
console.log(`\n${changed} of ${utterances.length} differ from the stored transcripts (ignoring case and punctuation).`);
await proxy.dispose();
