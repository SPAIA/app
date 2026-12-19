import { writable } from 'svelte/store';
import type { SpotVisionResult, WeatherObservation } from '$lib/types';

export type WeatherOption = 'sunny' | 'partly' | 'overcast' | 'rainy';
/** Paired with the automatic DWD wind_speed_kmh reading — neither overwrites the other. */
export type WindOption = 'still' | 'light_breeze' | 'leaves_moving' | 'branches_moving';
export type SessionStep = 'moodBefore' | 'setup' | 'observe' | 'thankyou' | 'cards' | 'summary';
/** DeepSeek Vision runs in the background right after the spot photo is taken — see SetupStep. */
export type VisionStatus = 'none' | 'pending' | 'done' | 'error';

/** A taxon as the count keeps it: a Catalogue of Life XR usage (see $lib/voice/resolve). */
export interface TapTaxon {
	key: string;
	name: string;
	rank: string;
	/** Names of the taxa it belongs to, to tell kinds apart (see $lib/session/kinds). */
	lineage?: string[];
}

/** One animal counted: a button press, or one animal from something said aloud ($lib/voice/count). */
export interface Tap {
	/** Stable client-generated id (crypto.randomUUID()) — identity for reconciliation, not array position. */
	id: string;
	/** The count group (insect type name), e.g. 'Bees'. */
	name: string;
	tappedAt: string; // ISO timestamp of the actual press, or of when it was said
	/** Set on sightings from voice; a tap without it is a button press. */
	voice?: {
		utteranceId: string;
		/** Which of the recording's suggestions this came from; one suggestion can be several taps. */
		sighting: number;
		/** The words it was named from, e.g. "two hoverflies". */
		said?: string;
		/** The taxon the resolver named, or the group's own after a correction; null when it named none. */
		taxon: TapTaxon | null;
		/** Stands for an uncounted amount ("a lot of ants"). */
		vague: boolean;
		confidence: 'high' | 'medium' | 'low' | null;
		/** The observer has kept or corrected it. Local only: the server compares sightings with the recording's resolution. */
		checked?: boolean;
	};
	/** The Kind it was sorted into after the count; unset until then (see $lib/session/kinds). */
	kind?: string;
}

/** One kind of animal within a group: a hoverfly and a fruit fly are two kinds of fly. See $lib/session/kinds. */
export interface Kind {
	id: string;
	/** The count group, e.g. 'Flies'. */
	group: string;
	/** Its name: the observer's once checked, otherwise the narrowest one said aloud; null when unnamed. */
	taxon: TapTaxon | null;
	/** The observer confirmed or chose the name (or said they don't know it). */
	checked: boolean;
	/** What the observer typed to name it, e.g. "small black fly, red eyes". */
	description: string | null;
}

export interface SessionState {
	/** Minted client-side the moment the observer starts a spot (see SetupStep.startProvisionalSession) — not tied to any particular sync having landed. */
	sessionId: string | null;
	/** Per-session write credential, minted alongside sessionId — see $lib/session/snapshot. Proves the right to sync this session id, since the id itself is exposed publicly via /share/[sessionId]. */
	writeToken: string | null;
	/** Bumped on every local persist — lets the server reject a stale/out-of-order sync. See $lib/session/sync.persistLocal. */
	revision: number;
	spaceId: number | null;
	spotId: number | null;
	spotName: string | null;
	/** The spot's space locality, for display only — not synced; the server reads it from spaces via space_id. */
	locality: string | null;
	weather: WeatherOption | null;
	/** The real weather reading `weather` was derived from — set in the background once geolocation resolves, see SetupStep. */
	weatherObservationId: number | null;
	/** The full reading, kept only for display (temperature, source, station) — the server already has it via weatherObservationId. */
	weatherObservation: WeatherObservation | null;
	/** True when the linked weather observation reads as windy — a derived fact, not something the observer sets. */
	windy: boolean;
	/** Free-text habitat condition, taken only when the observer skipped the observation photo. */
	condition: string | null;
	/** Anything else worth remembering that isn't a tappable insect — mice, snails, tracks. */
	notes: string;
	/** Manual 4-step wind read, paired with the automatic windy flag above — neither overwrites the other. */
	windObserved: WindOption | null;
	/** Incidental wildlife spotted that isn't a tappable insect type — mice, snails, and so on. */
	otherCreatures: { creature: string; label: string | null }[];
	/** Short scene description — from the spot's DeepSeek Vision read, or typed by hand if AI is unavailable. */
	focalArea: string;
	/** Set once the spot photo upload resolves, so the vision result can be shown after the count. */
	photoUrl: string | null;
	mediaId: string | null;
	vision: SpotVisionResult | null;
	visionStatus: VisionStatus;
	/** Whether this spot had never been photographed before this session — drives the name-confirm UI. */
	isNewSpot: boolean;
	lat: number | null;
	lng: number | null;
	/** Countdown length of the current timer leg (the "add time" flow starts a new leg with just the extra minutes). */
	durationMin: number;
	/** Sum of every leg's duration — what gets recorded as the session's real length. */
	totalDurationMin: number;
	startedAt: string | null;
	/** Offset (server − device, ms) applied to startedAt/taps; records how far the device clock was corrected. */
	clockOffsetMs: number;
	/** Per-type running totals, used only for live UI badges. */
	counts: Record<string, number>;
	/** Authoritative record: one entry per button press, with its own timestamp. */
	taps: Tap[];
	/** The kinds the count's animals were sorted into after the count; see $lib/session/kinds. */
	kinds: Kind[];
	totalCount: number;
	step: SessionStep;
	/** Whether the latest local state has reached the server. Drives sync-status UI in ObserveStep/SummaryStep. */
	syncStatus: 'idle' | 'pending' | 'synced' | 'error';
	/** The canonical lifecycle state carried in SessionSnapshot — see $lib/session/snapshot. */
	status: 'in_progress' | 'complete';
	/** Optional 1–5 mood check before the count and after it; null when skipped. */
	moodBefore: number | null;
	moodBeforeNote: string;
	moodAfter: number | null;
	moodAfterNote: string;
	/** Consent to share the mood data anonymously — mood fields only reach the snapshot/server when true. */
	moodShareConsent: boolean;
}

const initialState: SessionState = {
	sessionId: null,
	writeToken: null,
	revision: 0,
	spaceId: null,
	spotId: null,
	spotName: null,
	locality: null,
	weather: null,
	weatherObservationId: null,
	weatherObservation: null,
	windy: false,
	condition: null,
	notes: '',
	windObserved: null,
	otherCreatures: [],
	focalArea: '',
	photoUrl: null,
	mediaId: null,
	vision: null,
	visionStatus: 'none',
	isNewSpot: false,
	lat: null,
	lng: null,
	durationMin: 10,
	totalDurationMin: 10,
	startedAt: null,
	clockOffsetMs: 0,
	counts: {},
	taps: [],
	kinds: [],
	totalCount: 0,
	step: 'setup',
	syncStatus: 'idle',
	status: 'in_progress',
	moodBefore: null,
	moodBeforeNote: '',
	moodAfter: null,
	moodAfterNote: '',
	moodShareConsent: false
};

export const sessionStore = writable<SessionState>({ ...initialState });

export function resetSession() {
	sessionStore.set({ ...initialState });
}
