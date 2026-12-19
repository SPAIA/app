// Turns what an observer said during a count into sightings with taxa.
//
//   1. A language model reads the transcript and proposes sightings: the
//      words, a count, how the animal was named, and candidate scientific
//      names. It never supplies database keys.
//   2. GBIF decides: each candidate is matched against Catalogue of Life XR in
//      order, and the first match is the taxon.
//   3. The app's count group (Bees, Flies, ...) comes from GBIF's
//      classification, in code.
//   4. Confidence comes from how the observer named the animal (a Latin name,
//      a common name or a description), lowered when GBIF only matched
//      approximately. The model doesn't rate its own confidence.
//
// Shared by the app and scripts/voice-resolve.ts (plain Node, hence no $lib
// imports). The model and fetch are passed in, so either can be swapped.

// v2 (2 Dec 2026), after the first run on 27 test recordings: formal ranks
// only ("Anthophila" matched a moth genus, so a bee was counted as a
// butterfly); a bare name counts as one; garbled Latin-sounding words are a
// sighting, not chatter, but flagged as misheard, which lowers confidence;
// the previous utterance is context only; a Latin name split by a comma stays
// one sighting; GBIF fallbacks as broad as a class count as no match.
// v3 (2 Dec 2026), after 22 more recordings: every candidate list ends with a
// broad name such as the order ("Anisoptera" alone failed to match, so both
// dragonflies went unnamed); "some kind of X" is one X, not a vague amount.
export const RESOLVER_VERSION = 'resolve-v3';

/** Catalogue of Life XR on GBIF: the checklist every taxon key belongs to. */
export const COL_XR_CHECKLIST = '7ddf754f-d193-4cc9-b351-99906754a03b';

/** The app's count groups (the insect_types table), by name. */
export const INSECT_GROUPS = {
	Bees: 1,
	Butterflies: 2,
	Flies: 3,
	Beetles: 4,
	Ants: 5,
	Wasps: 6,
	Spiders: 7,
	Other: 8,
	Bugs: 9,
	Grasshoppers: 10,
	Dragonflies: 11,
	Caterpillars: 12
} as const;
export type InsectGroup = keyof typeof INSECT_GROUPS;

// ------------------------------------------------------------------ step 1: proposals

export interface Proposal {
	/** The words that report this animal. */
	said: string;
	/** How many, when a number (or a/an/one) was said; null for a vague amount. */
	count: number | null;
	amount: 'exact' | 'vague';
	identified_by: 'latin' | 'common' | 'description';
	/** True when the name was rebuilt from words that don't spell it, e.g. a misheard Latin name. */
	misheard: boolean;
	/** Candidate scientific names, most likely first. */
	names: string[];
	stage: 'adult' | 'larva';
	/** True when this only finishes a name begun in the previous utterance. */
	completes_previous: boolean;
}

export interface Proposals {
	sightings: Proposal[];
	/** Words that weren't a sighting: questions, comments, chatter. */
	ignored: string[];
}

export function buildProposalPrompt(): string {
	return `You turn what an observer said during an insect count into sightings. The observer watches a patch of urban green space and says what they see, in English, German or Dutch, sometimes with Latin names. The words come from speech recognition, so names can be misheard: "Bombus lapidarios" is Bombus lapidarius, "Ents" are ants.

For each animal reported, give:
- said: the words that report it.
- count: how many, as a number: "two ants" is 2, "drei Ameisen" 3, "a bee" 1, and a name on its own ("Bombus terrestris.") is 1. "Some kind of bumblebee" is 1: it says what kind is uncertain, not how many. Use null only when the amount is vague.
- amount: "exact" for a number, a/an/one or a name on its own; "vague" for an uncounted amount: "a lot of", "some ants", "a few", "viele", "ein paar".
- identified_by: "latin" for a scientific name; "common" for a common name of a species or group ("seven-spot ladybird", "hoverfly", "Feuerwanze"); "description" when they described it instead of naming it ("a small black beetle with red spots").
- misheard: true when you rebuilt the name from words that don't spell it, such as a garbled Latin name; otherwise false.
- names: up to three scientific names it could be, most likely first, as specific as their words allow and no more specific. Use names of formal ranks only (species, genus, family, superfamily, order, class), never informal groups. End the list with a broad name you're sure of, usually the order, in case the others can't be found. Examples: "seven-spot ladybird" is ["Coccinella septempunctata", "Coleoptera"]; "a hoverfly" ["Syrphidae", "Diptera"]; "a bee" ["Apoidea", "Hymenoptera"]; "a beetle" ["Coleoptera"]; "a small black beetle with red spots" ["Coccinellidae", "Coleoptera"]; "a slug" ["Arionidae", "Limacidae", "Gastropoda"]. Never give database keys or ids.
- stage: "larva" for caterpillars, grubs and maggots ("Raupe"), otherwise "adult".
- completes_previous: true only when this utterance just finishes a name begun in the previous one, for example previous "Bombus", now "terrestris". Then give the whole name.

Rules
- A correction replaces what was taken back: "a wasp, no, a hoverfly" is one hoverfly.
- Several animals in one utterance are separate sightings: "a bumblebee and a hoverfly" is two.
- Words that sound like a Latin name are a sighting even when garbled: give the real name they most likely are and set misheard. Don't put them in ignored.
- A Latin name split by a comma or pause is still one name: genus and species together make one sighting.
- Don't make a name out of words that don't sound like one. Report only what they said.
- Anything else that isn't a sighting, such as a question, comment or chatter, goes in ignored, word for word.
- The previous utterance is context only: never report or ignore its words again.

Return one JSON object and nothing else:
{"sightings": [{"said": "two ants", "count": 2, "amount": "exact", "identified_by": "common", "misheard": false, "names": ["Formicidae"], "stage": "adult", "completes_previous": false}], "ignored": []}`;
}

export function proposalMessage(transcript: string, previous?: { transcript: string; secondsBefore: number } | null): string {
	const before = previous
		? `Previous utterance, ${Math.round(previous.secondsBefore)} seconds earlier: ${JSON.stringify(previous.transcript)}\n`
		: '';
	return `${before}This utterance: ${JSON.stringify(transcript)}\n\nReturn the JSON object.`;
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
	allowed.includes(v as T) ? (v as T) : fallback;

/** Checks and normalises the model's answer; an error string when it can't be used. */
export function parseProposals(raw: unknown): Proposals | string {
	if (typeof raw !== 'object' || raw === null) return 'Answer is not an object.';
	const { sightings, ignored } = raw as { sightings?: unknown; ignored?: unknown };
	if (!Array.isArray(sightings)) return 'Answer has no sightings list.';
	const out: Proposal[] = [];
	for (const s of sightings) {
		if (typeof s !== 'object' || s === null) return 'A sighting is not an object.';
		const p = s as Record<string, unknown>;
		const names = Array.isArray(p.names) ? p.names.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : [];
		if (!names.length) return `No candidate names for "${String(p.said ?? '')}".`;
		const count = typeof p.count === 'number' && Number.isFinite(p.count) && p.count > 0 ? Math.round(p.count) : null;
		out.push({
			said: String(p.said ?? ''),
			count,
			amount: count === null ? 'vague' : pick(p.amount, ['exact', 'vague'] as const, 'exact'),
			identified_by: pick(p.identified_by, ['latin', 'common', 'description'] as const, 'description'),
			misheard: p.misheard === true,
			names: names.slice(0, 3).map((n) => n.trim()),
			stage: pick(p.stage, ['adult', 'larva'] as const, 'adult'),
			completes_previous: p.completes_previous === true
		});
	}
	return { sightings: out, ignored: Array.isArray(ignored) ? ignored.map(String) : [] };
}

// ------------------------------------------------------------------ step 2: GBIF

export interface Taxon {
	/** Catalogue of Life XR key, e.g. "MFWK"; always paired with COL_XR_CHECKLIST. */
	key: string;
	checklistKey: string;
	name: string;
	rank: string;
	/** How GBIF matched the candidate: EXACT, VARIANT, FUZZY or HIGHERRANK. */
	matchType: string;
	classification: { rank: string; name: string }[];
}

interface GbifUsage {
	key?: string;
	name?: string;
	canonicalName?: string;
	rank?: string;
}
interface GbifMatch {
	usage?: GbifUsage;
	acceptedUsage?: GbifUsage;
	classification?: { rank?: string; name?: string }[];
	diagnostics?: { matchType?: string };
}

const TOO_BROAD = ['DOMAIN', 'KINGDOM', 'PHYLUM', 'SUBPHYLUM', 'CLASS'];

/** Matches one scientific name in Catalogue of Life XR; null when GBIF finds nothing useful. */
export async function matchName(fetchFn: typeof fetch, name: string): Promise<Taxon | null> {
	const url = `https://api.gbif.org/v2/species/match?${new URLSearchParams({ scientificName: name, checklistKey: COL_XR_CHECKLIST, kingdom: 'Animalia' })}`;
	const res = await fetchFn(url);
	if (!res.ok) throw new Error(`GBIF match failed: HTTP ${res.status}`);
	const m = (await res.json()) as GbifMatch;
	const matchType = m.diagnostics?.matchType ?? 'NONE';
	const usage = m.acceptedUsage ?? m.usage;
	if (matchType === 'NONE' || !usage?.key) return null;
	// GBIF falls back to the nearest higher taxon it knows; "Animalia" or
	// "Insecta" identifies nothing, so treat that as no match.
	if (matchType === 'HIGHERRANK' && TOO_BROAD.includes(usage.rank ?? '')) return null;
	return {
		key: usage.key,
		checklistKey: COL_XR_CHECKLIST,
		name: usage.canonicalName ?? usage.name ?? name,
		rank: usage.rank ?? 'UNRANKED',
		matchType,
		classification: (m.classification ?? []).flatMap((c) => (c.rank && c.name ? [{ rank: c.rank, name: c.name }] : []))
	};
}

// ------------------------------------------------------------------ step 3: count group

const BEE_FAMILIES = ['Apidae', 'Megachilidae', 'Andrenidae', 'Halictidae', 'Colletidae', 'Melittidae', 'Stenotritidae'];

const ORDER_GROUPS: Record<string, InsectGroup> = {
	Lepidoptera: 'Butterflies',
	Diptera: 'Flies',
	Coleoptera: 'Beetles',
	Hemiptera: 'Bugs',
	Orthoptera: 'Grasshoppers',
	Odonata: 'Dragonflies',
	Araneae: 'Spiders'
};

/** The app's count group for a taxon, from its classification. */
export function groupFor(taxon: Pick<Taxon, 'name' | 'rank' | 'classification'>, stage: Proposal['stage']): InsectGroup {
	const ranks = new Map(taxon.classification.map((c) => [c.rank, c.name]));
	ranks.set(taxon.rank, taxon.name);
	const order = ranks.get('ORDER');
	if (order === 'Lepidoptera' && stage === 'larva') return 'Caterpillars';
	if (order === 'Hymenoptera') {
		const family = ranks.get('FAMILY');
		if (family === 'Formicidae') return 'Ants';
		if (family ? BEE_FAMILIES.includes(family) : ranks.get('SUPERFAMILY') === 'Apoidea') return 'Bees';
		return family || ranks.get('SUPERFAMILY') ? 'Wasps' : 'Other';
	}
	return (order && ORDER_GROUPS[order]) || 'Other';
}

// ------------------------------------------------------------------ step 4: confidence

export type Confidence = 'high' | 'medium' | 'low';

/**
 * How alike two spellings are, from 0 to 1: the Dice coefficient of their
 * letter pairs, ignoring case, spaces and punctuation. "Terrestrius" against
 * "Bombus terrestris" scores 0.72; "Episcifers Valtitas" against it, 0.13.
 */
export function spellingSimilarity(a: string, b: string): number {
	const pairs = (s: string) => {
		const letters = s.toLowerCase().replace(/[^\p{L}]/gu, '');
		return Array.from({ length: Math.max(0, letters.length - 1) }, (_, i) => letters.slice(i, i + 2));
	};
	const pa = pairs(a);
	const pb = pairs(b);
	if (!pa.length || !pb.length) return 0;
	const pool = new Map<string, number>();
	for (const p of pb) pool.set(p, (pool.get(p) ?? 0) + 1);
	let shared = 0;
	for (const p of pa) {
		const n = pool.get(p) ?? 0;
		if (n > 0) {
			shared++;
			pool.set(p, n - 1);
		}
	}
	return (2 * shared) / (pa.length + pb.length);
}

/** A rebuilt name less alike than this to the words heard is treated as a guess. */
export const MISHEARD_MIN_SIMILARITY = 0.5;

/**
 * From how the animal was named. A name rebuilt from misheard words is one
 * step lower; a rebuilt Latin name spelled unlike what was heard is low, as a
 * guess. One step lower again when GBIF matched only
 * approximately. The language model never rates itself.
 */
export function confidenceFor(
	identifiedBy: Proposal['identified_by'],
	matchType: string,
	misheard?: { said: string; name: string } | null
): Confidence {
	const levels: Confidence[] = ['low', 'medium', 'high'];
	let i = identifiedBy === 'latin' ? 2 : identifiedBy === 'common' ? 1 : 0;
	// Only a Latin name can be compared with the taxon's spelling; a misheard
	// common name ("Feuerwanse") just drops a step.
	if (misheard)
		i = identifiedBy !== 'latin' || spellingSimilarity(misheard.said, misheard.name) >= MISHEARD_MIN_SIMILARITY ? i - 1 : 0;
	if (matchType === 'FUZZY' || matchType === 'HIGHERRANK') i -= 1;
	return levels[Math.max(0, i)];
}

// ------------------------------------------------------------------ the whole step

export interface ResolvedSighting extends Proposal {
	taxon: Taxon | null;
	group: InsectGroup;
	confidence: Confidence | null;
	/** Candidates GBIF couldn't match, in the order tried. */
	unmatched: string[];
}

export interface Resolution {
	version: string;
	sightings: ResolvedSighting[];
	ignored: string[];
	/** The utterance given as context, when there was one (see PREVIOUS_WITHIN_S). */
	previous_utterance_id?: string | null;
}

/** An utterance this soon after the last one in the same session may finish what that one began. */
export const PREVIOUS_WITHIN_S = 10;

/**
 * Which of the previous utterance's sightings a later one replaces. A
 * sighting that completes the previous utterance replaces the previous
 * sighting whose name its own starts with ("Bombus" for "Bombus terrestris"),
 * or failing that, one GBIF couldn't match. Applied when sightings are read,
 * not when they're saved, so uploads that overlap can't race.
 */
export function supersededBy(
	previous: { sightings: { taxon: { name: string } | null }[] },
	current: { sightings: { completes_previous: boolean; taxon: { name: string } | null }[] }
): number[] {
	const replaced = new Set<number>();
	for (const c of current.sightings) {
		if (!c.completes_previous || !c.taxon) continue;
		const full = c.taxon.name.toLowerCase();
		let i = previous.sightings.findIndex(
			(p, k) => !replaced.has(k) && !!p.taxon && full.startsWith(`${p.taxon.name.toLowerCase()} `)
		);
		if (i === -1) i = previous.sightings.findIndex((p, k) => !replaced.has(k) && !p.taxon);
		if (i !== -1) replaced.add(i);
	}
	return [...replaced].sort((a, b) => a - b);
}

/** Calls the model with a system prompt and a user message; returns its text answer. */
export type Llm = (system: string, user: string) => Promise<string | null>;

const ATTEMPTS = 2;

/** Step 1 on its own: what the words report, as proposals. Throws when the model's answer can't be read. */
async function propose(
	transcript: string,
	previous: { transcript: string; secondsBefore: number } | null | undefined,
	llm: Llm
): Promise<Proposals> {
	let proposals: Proposals | string = 'No answer.';
	for (let attempt = 1; attempt <= ATTEMPTS && typeof proposals === 'string'; attempt++) {
		const text = await llm(buildProposalPrompt(), proposalMessage(transcript, previous));
		if (!text) continue;
		try {
			proposals = parseProposals(JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')));
		} catch {
			proposals = 'Answer is not valid JSON.';
		}
	}
	if (typeof proposals === 'string') throw new Error(`Couldn't read the sightings: ${proposals}`);
	return proposals;
}

export async function resolveUtterance(params: {
	transcript: string;
	previous?: { transcript: string; secondsBefore: number } | null;
	llm: Llm;
	fetch: typeof fetch;
}): Promise<Resolution> {
	const proposals = await propose(params.transcript, params.previous, params.llm);

	const sightings: ResolvedSighting[] = [];
	for (const p of proposals.sightings) {
		const unmatched: string[] = [];
		let taxon: Taxon | null = null;
		for (const name of p.names) {
			taxon = await matchName(params.fetch, name);
			if (taxon) break;
			unmatched.push(name);
		}
		sightings.push({
			...p,
			taxon,
			unmatched,
			group: taxon ? groupFor(taxon, p.stage) : 'Other',
			confidence: taxon
				? confidenceFor(p.identified_by, taxon.matchType, p.misheard ? { said: p.said, name: taxon.name } : null)
				: null
		});
	}
	return { version: RESOLVER_VERSION, sightings, ignored: proposals.ignored };
}

/**
 * Across a list of resolved utterances, which sightings a later utterance
 * replaced (see supersededBy): utterance id → sighting index → id of the
 * utterance that replaced it. Utterances missing from the list replace
 * nothing.
 */
export function replacedSightings(
	utterances: { id: string; resolution: Pick<Resolution, 'sightings' | 'previous_utterance_id'> | null }[]
): Map<string, Map<number, string>> {
	const byId = new Map(utterances.map((u) => [u.id, u]));
	const out = new Map<string, Map<number, string>>();
	for (const u of utterances) {
		const prev = u.resolution?.previous_utterance_id ? byId.get(u.resolution.previous_utterance_id) : undefined;
		if (!u.resolution || !prev?.resolution) continue;
		for (const i of supersededBy(prev.resolution, u.resolution)) {
			if (!out.has(prev.id)) out.set(prev.id, new Map());
			out.get(prev.id)!.set(i, u.id);
		}
	}
	return out;
}

/** One name an observer can pick for an animal they typed a name or description of. */
export interface NameOption {
	taxon: Taxon;
	group: InsectGroup;
}

/** The most names offered for one typed name or description. */
export const MAX_NAME_OPTIONS = 4;

/**
 * The names a typed name or description could be ("hoverfly" → Syrphidae,
 * Diptera), most specific first, each with the count group it belongs to.
 * Read the same way as speech, so common names in any of the app's
 * languages, misspellings and descriptions all work. Empty when nothing matched.
 */
export async function nameOptions(params: { text: string; llm: Llm; fetch: typeof fetch }): Promise<NameOption[]> {
	const proposals = await propose(params.text, null, params.llm);
	const tried = proposals.sightings.flatMap((p) => p.names.map((name) => ({ name, stage: p.stage })));
	const matched = await Promise.all(tried.map((t) => matchName(params.fetch, t.name).catch(() => null)));
	const out: NameOption[] = [];
	matched.forEach((taxon, i) => {
		if (taxon && !out.some((o) => o.taxon.key === taxon.key)) out.push({ taxon, group: groupFor(taxon, tried[i].stage) });
	});
	return out.slice(0, MAX_NAME_OPTIONS);
}
