// Apply pending D1 migrations from migrations/.
//
// Usage:
//   npm run db:migrate            local dev database (.wrangler/state)
//   npm run db:migrate:remote     production: exports a backup to backups/ first
//   npm run db:migrate:status     list what's pending, locally and remotely
//
// The D1 commands don't pick up account_id from wrangler.jsonc when you're
// logged in to more than one Cloudflare account, so it's read here and passed
// as CLOUDFLARE_ACCOUNT_ID.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';

const DB = 'bugmeister';
const root = new URL('..', import.meta.url);

const config = readFileSync(new URL('wrangler.jsonc', root), 'utf8');
const accountId = config.match(/"account_id"\s*:\s*"([^"]+)"/)?.[1];
const env = { ...process.env };
if (!env.CLOUDFLARE_ACCOUNT_ID && accountId) env.CLOUDFLARE_ACCOUNT_ID = accountId;

const args = process.argv.slice(2);
const remote = args.includes('--remote');
const statusOnly = args.includes('--status');
const where = remote ? '--remote' : '--local';

function wrangler(cmd, { capture = false, location = where } = {}) {
	const argv = ['wrangler', 'd1', ...cmd, DB, location];
	if (capture) return execFileSync('npx', argv, { cwd: root, env, encoding: 'utf8' });
	const r = spawnSync('npx', argv, { cwd: root, env, stdio: 'inherit' });
	if (r.status !== 0) process.exit(r.status ?? 1);
}

function pending(location) {
	const out = wrangler(['migrations', 'list'], { capture: true, location });
	return [...out.matchAll(/│\s*(\d{4}_\S+\.sql)\s*│/g)].map((m) => m[1]);
}

if (statusOnly) {
	for (const location of ['--local', '--remote']) {
		const list = pending(location);
		console.log(`${location.slice(2)}: ${list.length ? list.join(', ') : 'up to date'}`);
	}
	process.exit(0);
}

const todo = pending(where);
if (!todo.length) {
	console.log(`${where.slice(2)}: no migrations to apply.`);
	process.exit(0);
}
console.log(`${where.slice(2)}: applying ${todo.join(', ')}`);

if (remote) {
	// Same naming as the earlier manual exports in backups/ (gitignored).
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
	mkdirSync(new URL('backups', root), { recursive: true });
	const output = `backups/${DB}_${stamp}.sql`;
	console.log(`Backing up remote database to ${output}`);
	const r = spawnSync('npx', ['wrangler', 'd1', 'export', DB, '--remote', `--output=${output}`], {
		cwd: root,
		env,
		stdio: 'inherit'
	});
	if (r.status !== 0) {
		console.error('Backup failed; not applying migrations.');
		process.exit(r.status ?? 1);
	}
}

wrangler(['migrations', 'apply']);
