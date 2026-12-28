// The different kinds of animal within each count group: a hoverfly and a
// fruit fly are two kinds of fly, whether or not anyone knows their names.
// After the count, every animal is sorted into a kind of its group: animals
// named aloud by what they were called ("Bombus" and "Bombus terrestris" could
// be the same bee, so they share one), everything unnamed into one more. The
// observer then moves animals between kinds, and confirms or changes each
// kind's name (KindsEditor). Pure functions over SessionState, like
// $lib/voice/count: the caller stores the result and calls persistLocal.

import type { Kind, SessionState, Tap, TapTaxon } from '$lib/stores/session';
import type { InsectType } from '$lib/types';
import { withTaps } from '$lib/voice/count';

const newId = () => crypto.randomUUID();

/** Whether `outer` contains `inner`: a genus its species, a family its genera. */
const contains = (outer: TapTaxon, inner: TapTaxon) =>
	outer.key !== inner.key && (!!inner.lineage?.includes(outer.name) || inner.name.startsWith(`${outer.name} `));

/** Could be the same animal: the same taxon, or one inside the other. */
const related = (a: TapTaxon, b: TapTaxon) => a.key === b.key || contains(a, b) || contains(b, a);

/** What a tap's animal was called, when that's narrower than its group ("Syrphidae" for a fly, not "Diptera"). */
export function namedTaxon(tap: Tap, types: InsectType[]): TapTaxon | null {
	const taxon = tap.voice?.taxon;
	if (!taxon) return null;
	return taxon.key === types.find((t) => t.name === tap.name)?.taxon_key ? null : taxon;
}

/** The narrowest of the names said for a kind's animals; the most-said one when they're unrelated. */
function narrowest(taps: Tap[], types: InsectType[]): TapTaxon | null {
	const said = new Map<string, { taxon: TapTaxon; times: number }>();
	for (const t of taps) {
		const taxon = namedTaxon(t, types);
		if (!taxon) continue;
		const seen = said.get(taxon.key);
		if (seen) seen.times++;
		else said.set(taxon.key, { taxon, times: 1 });
	}
	const all = [...said.values()];
	const leaves = all.filter((a) => !all.some((b) => contains(a.taxon, b.taxon)));
	return leaves.reduce<(typeof all)[number] | null>((best, x) => (!best || x.times > best.times ? x : best), null)?.taxon ?? null;
}

/**
 * Sorts every animal not yet in a kind of its group into one, and drops kinds
 * left empty. A named animal joins a kind it could be the same as, or starts
 * its own; unnamed ones share the group's unnamed kind. Kinds the observer
 * hasn't checked take the narrowest name said for their animals. New kinds get
 * ids made from what they hold, so sorting the same state twice gives the
 * same ids, and a screen can show this before anything is stored.
 */
export function sortIntoKinds(state: SessionState, types: InsectType[]): SessionState {
	const kinds = state.kinds.map((k) => ({ ...k }));
	const byId = new Map(kinds.map((k) => [k.id, k]));
	const taxonOf = (k: Kind, members: Tap[]) => (k.checked ? k.taxon : narrowest(members, types));

	let tapsChanged = false;
	const taps = state.taps.map((t) => {
		if (t.kind && byId.get(t.kind)?.group === t.name) return t;
		tapsChanged = true;
		const named = namedTaxon(t, types);
		const inGroup = kinds.filter((k) => k.group === t.name);
		let kind = named ? inGroup.find((k) => k.taxon && related(k.taxon, named)) : inGroup.find((k) => !k.taxon);
		if (!kind) {
			const base = `${t.name}:${named?.key ?? '-'}`;
			let id = base;
			for (let n = 2; byId.has(id); n++) id = `${base}#${n}`;
			kind = { id, group: t.name, taxon: named, checked: false, description: null };
			kinds.push(kind);
			byId.set(id, kind);
		} else if (named && !kind.checked && kind.taxon && contains(kind.taxon, named)) {
			kind.taxon = named;
		}
		return { ...t, kind: kind.id };
	});

	const members = new Map<string, Tap[]>();
	for (const t of taps) members.set(t.kind!, [...(members.get(t.kind!) ?? []), t]);
	const kept = kinds
		.filter((k) => members.has(k.id))
		.map((k) => ({ ...k, taxon: taxonOf(k, members.get(k.id)!) }));

	const same =
		!tapsChanged &&
		kept.length === state.kinds.length &&
		kept.every((k, i) => {
			const was = state.kinds[i];
			return was.id === k.id && was.taxon?.key === k.taxon?.key;
		});
	return same ? state : { ...state, taps, kinds: kept };
}

/** A group's kinds, in the order their first animal was seen. */
export function kindsIn(state: SessionState, group: string): Kind[] {
	return state.kinds.filter((k) => k.group === group);
}

/** The animals sorted into a kind. */
export function tapsOf(state: SessionState, kindId: string): Tap[] {
	return state.taps.filter((t) => t.kind === kindId);
}

/**
 * Moves animals to another kind of their group, or to a new one ('new'),
 * which takes the name said for them, if any. Kinds left empty go.
 */
export function moveToKind(
	state: SessionState,
	types: InsectType[],
	tapIds: string[],
	to: string | 'new',
	makeId: () => string = newId
): SessionState {
	const s = sortIntoKinds(state, types);
	const moving = s.taps.filter((t) => tapIds.includes(t.id));
	if (!moving.length) return s;
	const group = moving[0].name;

	let kinds = s.kinds;
	let target = to;
	if (to === 'new') {
		target = makeId();
		kinds = [...kinds, { id: target, group, taxon: narrowest(moving, types), checked: false, description: null }];
	} else if (!kinds.some((k) => k.id === to && k.group === group)) {
		return s;
	}
	const taps = s.taps.map((t) => (tapIds.includes(t.id) && t.name === group ? { ...t, kind: target } : t));
	return sortIntoKinds({ ...s, taps, kinds }, types);
}

/**
 * Settles a kind's name: the one it has (confirming it), a different one, or
 * none (taxon null: the observer doesn't know). A name from another group
 * moves the kind and its animals to that group.
 */
export function nameKind(
	state: SessionState,
	types: InsectType[],
	kindId: string,
	name: { taxon?: TapTaxon | null; group?: string; description?: string | null } = {}
): SessionState {
	const s = sortIntoKinds(state, types);
	const kind = s.kinds.find((k) => k.id === kindId);
	if (!kind) return s;
	const group = name.group && types.some((t) => t.name === name.group) ? name.group : kind.group;
	const description = name.description === undefined ? kind.description : name.description?.trim() || null;
	const kinds = s.kinds.map((k) =>
		k.id === kindId
			? { ...k, group, taxon: name.taxon === undefined ? k.taxon : name.taxon, checked: true, description }
			: k
	);
	if (group === kind.group) return { ...s, kinds };
	const taps = s.taps.map((t) => (t.kind === kindId ? { ...t, name: group } : t));
	return withTaps({ ...s, kinds }, taps);
}

/** A kind whose name came from voice with low confidence and hasn't been checked. */
export function needsCheck(state: SessionState, kind: Kind): boolean {
	return (
		!kind.checked &&
		!!kind.taxon &&
		tapsOf(state, kind.id).some((t) => t.voice?.taxon?.key === kind.taxon!.key && t.voice.confidence === 'low' && !t.voice.checked)
	);
}
