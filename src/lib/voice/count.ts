// Turns what the voice resolver named in a recording into counted taps, and
// applies the observer's corrections to them. One tap per animal, the same as
// the buttons: "two ants" is two taps, a vague amount ("lots of ants") is one.
// Pure functions over SessionState; the caller stores the result and calls
// persistLocal, so voice sightings sync with the rest of the count.

import type { SessionState, Tap } from '$lib/stores/session';
import type { InsectType } from '$lib/types';
import { supersededBy, type Resolution } from './resolve';

/** More than this many of one animal in one breath is a mishearing, not a count. */
export const MAX_VOICE_COUNT = 100;

type Voice = NonNullable<Tap['voice']>;

/** One of a recording's suggestions as the count holds it now, corrections included. */
export interface VoiceSuggestion {
	utteranceId: string;
	/** Its index in the recording's resolution. */
	sighting: number;
	/** The count group, e.g. 'Bees'. */
	group: string;
	taxon: Voice['taxon'];
	/** How many taps it stands for. */
	count: number;
	vague: boolean;
	confidence: Voice['confidence'];
	/** The observer has looked at it and kept or corrected it. */
	checked: boolean;
}

interface Target {
	utteranceId: string;
	sighting: number;
}

const isTarget = (t: Tap, target: Target) =>
	t.voice?.utteranceId === target.utteranceId && t.voice.sighting === target.sighting;

const newId = () => crypto.randomUUID();

/** The state with these taps, its per-group counts and total recomputed from them. */
export function withTaps(state: SessionState, taps: Tap[]): SessionState {
	const counts: Record<string, number> = {};
	for (const t of taps) counts[t.name] = (counts[t.name] ?? 0) + 1;
	return { ...state, taps, counts, totalCount: taps.length };
}

/** A recording's suggestions still in the count, in the order they were said. */
export function suggestionsFor(taps: Tap[], utteranceId: string): VoiceSuggestion[] {
	const out = new Map<number, VoiceSuggestion>();
	for (const t of taps) {
		if (t.voice?.utteranceId !== utteranceId) continue;
		const s = out.get(t.voice.sighting);
		if (s) s.count++;
		else {
			out.set(t.voice.sighting, {
				utteranceId,
				sighting: t.voice.sighting,
				group: t.name,
				taxon: t.voice.taxon,
				count: 1,
				vague: t.voice.vague,
				confidence: t.voice.confidence,
				checked: t.voice.checked ?? false
			});
		}
	}
	return [...out.values()].sort((a, b) => a.sighting - b.sighting);
}

/**
 * Adds a recording's sightings to the count, timed at when it was said. A
 * sighting that finishes a name begun in the previous recording ("Bombus" …
 * "terrestris") replaces that one rather than counting the animal twice.
 * A recording already in the count is left as it is.
 */
export function addVoiceSightings(
	state: SessionState,
	rec: { utteranceId: string; saidAt: string; resolution: Resolution },
	makeId: () => string = newId
): SessionState {
	if (state.taps.some((t) => t.voice?.utteranceId === rec.utteranceId)) return state;

	let taps = state.taps;
	const previousId = rec.resolution.previous_utterance_id;
	if (previousId) {
		const previous = suggestionsFor(taps, previousId);
		const replaced = new Set(supersededBy({ sightings: previous }, rec.resolution).map((i) => previous[i].sighting));
		if (replaced.size) taps = taps.filter((t) => !(t.voice?.utteranceId === previousId && replaced.has(t.voice.sighting)));
	}

	const added = rec.resolution.sightings.flatMap((s, i): Tap[] =>
		Array.from({ length: Math.min(s.count ?? 1, MAX_VOICE_COUNT) }, () => ({
			id: makeId(),
			name: s.group,
			tappedAt: rec.saidAt,
			voice: {
				utteranceId: rec.utteranceId,
				sighting: i,
				said: s.said,
				taxon: s.taxon && {
					key: s.taxon.key,
					name: s.taxon.name,
					rank: s.taxon.rank.toLowerCase(),
					lineage: s.taxon.classification.map((c) => c.name)
				},
				vague: s.count === null,
				confidence: s.confidence
			}
		}))
	);
	return withTaps(state, [...taps, ...added]);
}

/** A count group's own taxon, the one its button records. */
export function groupTaxon(type: InsectType): Voice['taxon'] {
	return type.taxon_key && type.taxon_name && type.taxon_rank
		? { key: type.taxon_key, name: type.taxon_name, rank: type.taxon_rank }
		: null;
}

/**
 * Corrects one suggestion. A new group replaces whatever the resolver named
 * with that group's own taxon; a new count adds or removes taps and makes a
 * vague amount exact. Either way it counts as checked.
 */
export function editVoiceSighting(
	state: SessionState,
	target: Target,
	change: { group?: InsectType; count?: number },
	makeId: () => string = newId
): SessionState {
	const current = state.taps.filter((t) => isTarget(t, target));
	if (!current.length) return state;

	let taps = state.taps.map((t) => {
		if (!isTarget(t, target)) return t;
		const voice: Voice = { ...t.voice!, checked: true };
		if (change.group && change.group.name !== t.name) {
			return { ...t, name: change.group.name, voice: { ...voice, taxon: groupTaxon(change.group), confidence: null } };
		}
		return { ...t, voice };
	});

	if (change.count !== undefined) {
		const n = Math.max(1, Math.min(MAX_VOICE_COUNT, Math.round(change.count)));
		taps = taps.map((t) => (isTarget(t, target) ? { ...t, voice: { ...t.voice!, vague: false } } : t));
		const mine = taps.filter((t) => isTarget(t, target));
		if (n < mine.length) {
			const drop = new Set(mine.slice(n).map((t) => t.id));
			taps = taps.filter((t) => !drop.has(t.id));
		} else if (n > mine.length) {
			const like = mine[0];
			taps = [...taps, ...Array.from({ length: n - mine.length }, () => ({ ...like, id: makeId() }))];
		}
	}
	return withTaps(state, taps);
}

/** Takes one suggestion out of the count. */
export function removeVoiceSighting(state: SessionState, target: Target): SessionState {
	const taps = state.taps.filter((t) => !isTarget(t, target));
	return taps.length === state.taps.length ? state : withTaps(state, taps);
}

/**
 * The taxon worth showing instead of the group's name: one narrower than the
 * group's own ("Bombus" rather than "Bees"), or null.
 */
export function narrowerTaxon(s: Pick<VoiceSuggestion, 'group' | 'taxon'>, types: InsectType[]): Voice['taxon'] {
	if (!s.taxon) return null;
	return s.taxon.key === types.find((t) => t.name === s.group)?.taxon_key ? null : s.taxon;
}

/** Genus names and below are written in italics. */
export const isItalicRank = (rank: string) => ['genus', 'subgenus', 'species', 'subspecies', 'variety', 'form'].includes(rank);
