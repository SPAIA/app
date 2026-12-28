// Downloads the five photos (public/photos/, data/photos.json with their
// credits) and looks up every item's taxon in the Catalogue of Life
// (data/taxa.json), the same way the app does.
//
//   node scripts/build-items.ts       needs cwebp (brew install webp)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchName, type Taxon } from '../../../src/lib/voice/resolve.ts';

const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));

/** iNaturalist observations, first photo of each. All CC0 or CC BY. */
const OBSERVATIONS: Record<string, number> = JSON.parse(readFileSync(at('data/observations.json'), 'utf8'));

const tmp = mkdtempSync(join(tmpdir(), 'photos-'));
const photos: Record<string, { source: string; credit: string }> = {};
for (const [id, obs] of Object.entries(OBSERVATIONS)) {
	const o = (await (await fetch(`https://api.inaturalist.org/v1/observations/${obs}`)).json()).results[0];
	const p = o.photos[0];
	if (!['cc0', 'cc-by'].includes(p.license_code)) throw new Error(`${id}: licence is ${p.license_code}`);
	const jpg = join(tmp, `${id}.jpg`);
	writeFileSync(jpg, new Uint8Array(await (await fetch(p.url.replace('square', 'large'))).arrayBuffer()));
	execFileSync('cwebp', ['-quiet', '-q', '80', '-metadata', 'none', jpg, '-o', at(`public/photos/${id}.webp`)]);
	photos[id] = { source: o.uri, credit: p.attribution };
}
writeFileSync(at('data/photos.json'), JSON.stringify(photos, null, '\t') + '\n');

const names = [...readFileSync(at('data/items.ts'), 'utf8').matchAll(/photo\('p\d', '([^']+)'|taxon: '([^']+)'/g)].map((m) => m[1] ?? m[2]);
const taxa: Record<string, Taxon> = {};
for (const name of names) {
	const t = await matchName(fetch, name);
	if (t?.matchType !== 'EXACT') throw new Error(`${name}: ${t ? `${t.matchType} ${t.name}` : 'no match'}`);
	taxa[name] = t;
}
writeFileSync(at('data/taxa.json'), JSON.stringify(taxa, null, '\t') + '\n');
console.log(photos, Object.values(taxa).map((t) => `${t.name} ${t.key}`));
