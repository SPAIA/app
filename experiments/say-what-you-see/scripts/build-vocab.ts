// Builds data/berlin.json: the insects most often recorded around central
// Berlin on iNaturalist, with common names in the experiment's languages, and
// the short hint made from them for Whisper.
//
//   node scripts/build-vocab.ts
//
// Records follow what people like to photograph (15 of the top 50 insects here
// are butterflies and moths, 2 are flies), so the list takes the same number
// from each group instead of the overall top 200.
//
// Run it before the experiment opens, not during: the list is one of the
// things being tested, so it has to stay the same for everyone.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PLACE = { name: 'Berlin', lat: 52.52, lng: 13.4, radiusKm: 25 };
const LANGS = ['en', 'de', 'nl'] as const;
type Lang = (typeof LANGS)[number];
const PER_GROUP = 20;
/** Whisper reads at most 223 tokens of hint and drops the start of a longer one. */
const HINT_TOKENS = 215;

/** iNaturalist taxon ids. `without` keeps the groups from overlapping. */
const GROUPS: { group: string; id: number; without?: number[] }[] = [
	{ group: 'Bees', id: 630955 },
	{ group: 'Flies', id: 47822 },
	{ group: 'Beetles', id: 47208 },
	{ group: 'Butterflies', id: 47157 },
	{ group: 'Bugs', id: 47744 },
	{ group: 'Ants', id: 47336 },
	{ group: 'Wasps', id: 47201, without: [630955, 47336] },
	{ group: 'Dragonflies', id: 47792 },
	{ group: 'Grasshoppers', id: 47651 },
	{ group: 'Other', id: 47158, without: [47201, 47822, 47208, 47157, 47744, 47792, 47651] }
];

/** Words anyone might use, whatever lives nearby. */
const GENERAL: Record<Lang, string> = {
	en: 'Insects seen: a bee, a bumblebee, a hoverfly, a fly, two ants, a beetle, a ladybird, a butterfly, a moth, a wasp, a bug, a grasshopper, a dragonfly.',
	de: 'Gesehene Insekten: eine Biene, eine Hummel, eine Schwebfliege, eine Fliege, zwei Ameisen, ein Käfer, ein Marienkäfer, ein Schmetterling, eine Wespe, eine Wanze, eine Heuschrecke, eine Libelle.',
	nl: 'Insecten gezien: een bij, een hommel, een zweefvlieg, een vlieg, twee mieren, een kever, een lieveheersbeestje, een vlinder, een wesp, een wants, een sprinkhaan, een libel.'
};

interface Species {
	name: string;
	group: string;
	records: number;
	common: Partial<Record<Lang, string>>;
}

async function getJson(url: string): Promise<any> {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
	return res.json();
}

const species: Species[] = [];
for (const g of GROUPS) {
	const found = new Map<string, Species>();
	for (const lang of LANGS) {
		const params = new URLSearchParams({
			lat: String(PLACE.lat),
			lng: String(PLACE.lng),
			radius: String(PLACE.radiusKm),
			taxon_id: String(g.id),
			quality_grade: 'research',
			hrank: 'species',
			per_page: String(PER_GROUP),
			locale: lang,
			...(g.without ? { without_taxon_id: g.without.join(',') } : {})
		});
		const body = await getJson(`https://api.inaturalist.org/v1/observations/species_counts?${params}`);
		for (const r of body.results) {
			const name: string = r.taxon.name;
			const s = found.get(name) ?? { name, group: g.group, records: r.count, common: {} };
			if (r.taxon.preferred_common_name) s.common[lang] = r.taxon.preferred_common_name;
			found.set(name, s);
		}
		await new Promise((r) => setTimeout(r, 1100)); // iNaturalist asks for about one request a second
	}
	species.push(...found.values());
}

// ---- Whisper's own tokenizer, to know what fits

const tokenizer = (await getJson('https://huggingface.co/openai/whisper-large-v3-turbo/resolve/main/tokenizer.json')).model;
const ranks = new Map<string, number>(
	tokenizer.merges.map((m: string | string[], i: number) => [Array.isArray(m) ? m.join(' ') : m, i])
);
const byteChar = new Map<number, string>();
for (let b = 0, extra = 0; b < 256; b++) {
	const printable = (b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174;
	byteChar.set(b, String.fromCharCode(printable ? b : 256 + extra++));
}
function tokensInWord(word: string): number {
	const parts = [...new TextEncoder().encode(word)].map((b) => byteChar.get(b)!);
	for (;;) {
		let best = -1;
		let bestRank = Infinity;
		for (let i = 0; i < parts.length - 1; i++) {
			const rank = ranks.get(`${parts[i]} ${parts[i + 1]}`) ?? Infinity;
			if (rank < bestRank) [best, bestRank] = [i, rank];
		}
		if (best === -1) return parts.length;
		parts.splice(best, 2, parts[best] + parts[best + 1]);
	}
}
const countTokens = (text: string) =>
	(text.match(/ ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+/gu) ?? []).reduce((n, w) => n + tokensInWord(w), 0);

// ---- the hint: general words, then the top species of each group in turn

function buildHint(lang: Lang) {
	const byGroup = GROUPS.map((g) => species.filter((s) => s.group === g.group));
	const picked: string[] = [];
	const phrases: string[] = [];
	const text = (p: string[]) => `${GENERAL[lang]} ${p.join(', ')}.`;
	outer: for (let rank = 0; rank < PER_GROUP; rank++) {
		for (const group of byGroup) {
			const s = group[rank];
			if (!s) continue;
			const phrase = s.common[lang] ? `${s.common[lang]}, ${s.name}` : s.name;
			if (countTokens(text([...phrases, phrase])) > HINT_TOKENS) break outer;
			phrases.push(phrase);
			picked.push(s.name);
		}
	}
	return { text: text(phrases), species: picked, tokens: countTokens(text(phrases)) };
}

const hints = Object.fromEntries(LANGS.map((l) => [l, buildHint(l)]));
const out = fileURLToPath(new URL('../data/berlin.json', import.meta.url));
writeFileSync(
	out,
	JSON.stringify({ place: PLACE, built: new Date().toISOString().slice(0, 10), source: 'iNaturalist research-grade observations', hints, species }, null, '\t') + '\n'
);
console.log(`${species.length} species`);
for (const l of LANGS) console.log(l, hints[l].tokens, 'tokens:', hints[l].text, '\n');
