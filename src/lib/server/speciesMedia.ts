// Looks up what a species card shows: the nearest museum specimen to a spot,
// the best specimen photo, a season curve, and a hand-picked 3D model.
// Sources are GBIF (specimens, photos, seasons) and Sketchfab (models).
//
// Uses the GBIF Backbone (v1 species/match) rather than COL XR, because
// occurrence search filters on Backbone taxon keys. The voice resolver keeps
// COL XR. The Backbone key is only used here to query occurrences.

import {
	SEASON_RADIUS_KM,
	type ModelMatch,
	type PreviewEntry,
	type SpeciesCard
} from '$lib/speciesPreview';

const GBIF = 'https://api.gbif.org/v1';
const SKETCHFAB = 'https://api.sketchfab.com/v3';
/** Naturalis publishes CC0 habitus photos but leaves institutionCode empty, so filter on the publisher. */
const NATURALIS_ORG = '396d5f30-dea9-11db-8ab4-b8a03c50a862';
/**
 * DNA sequence archives also publish PRESERVED_SPECIMEN records. They point
 * at a tissue sample, not a museum specimen, so skip them for "nearest".
 */
const SEQUENCE_ARCHIVE_ORGS = new Set([
	'ada9d123-ddb4-467d-8891-806ea8d94230', // European Nucleotide Archive (EMBL-EBI)
	'ab733144-7043-4e88-bd4f-fca7bf858880' // MGnify
]);
const NEAREST_RADII_KM = [25, 100, 400];
const CACHE_SECONDS = 60 * 60 * 24;

// ---------------------------------------------------------------- fetching

const memo = new Map<string, { at: number; value: unknown }>();

function edgeCache(): Cache | undefined {
	const storage = (globalThis as { caches?: CacheStorage & { default?: Cache } }).caches;
	return storage?.default;
}

/**
 * GET JSON with a day of caching (in memory, plus the Workers cache when
 * deployed). GBIF answers bursts with 429, so those are retried with backoff.
 */
async function getJson<T>(url: string): Promise<T> {
	const hit = memo.get(url);
	if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.value as T;

	const cache = edgeCache();
	const cached = cache ? await cache.match(url) : undefined;
	if (cached) {
		const value = (await cached.json()) as T;
		memo.set(url, { at: Date.now(), value });
		return value;
	}

	let res: Response | undefined;
	for (let attempt = 0; attempt < 4; attempt++) {
		res = await fetch(url, { headers: { accept: 'application/json' } });
		if (res.status !== 429 && res.status < 500) break;
		const retryAfter = Number(res.headers.get('retry-after'));
		await new Promise((r) => setTimeout(r, retryAfter > 0 ? retryAfter * 1000 : 700 * 2 ** attempt));
	}
	if (!res?.ok) throw new Error(`${res?.status ?? 'no response'} from ${new URL(url).host}`);

	// Sketchfab descriptions can contain raw control characters, which JSON.parse rejects.
	const value = JSON.parse((await res.text()).replace(/[\u0000-\u001f]/g, ' ')) as T;
	memo.set(url, { at: Date.now(), value });
	if (cache) {
		await cache.put(
			url,
			new Response(JSON.stringify(value), {
				headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` }
			})
		);
	}
	return value;
}

function query(params: Record<string, string | number | (string | number)[]>): string {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		for (const v of Array.isArray(value) ? value : [value]) search.append(key, String(v));
	}
	return search.toString();
}

// ---------------------------------------------------------------- GBIF shapes

interface GbifMatch {
	usageKey?: number;
	canonicalName?: string;
	scientificName?: string;
	rank?: string;
	genus?: string;
	family?: string;
	order?: string;
	class?: string;
	speciesKey?: number;
	genusKey?: number;
	familyKey?: number;
	orderKey?: number;
	classKey?: number;
}

interface GbifMedia {
	type?: string;
	format?: string;
	identifier?: string;
	license?: string;
}

interface GbifOccurrence {
	key: number;
	species?: string;
	decimalLatitude?: number;
	decimalLongitude?: number;
	eventDate?: string;
	year?: number;
	locality?: string;
	verbatimLocality?: string;
	stateProvince?: string;
	country?: string;
	recordedBy?: string;
	catalogNumber?: string;
	publishingOrgKey?: string;
	license?: string;
	lifeStage?: string;
	media?: GbifMedia[];
}

interface GbifSearch {
	count: number;
	results: GbifOccurrence[];
	facets?: { field: string; counts: { name: string; count: number }[] }[];
}

// ---------------------------------------------------------------- helpers

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
	const rad = Math.PI / 180;
	const dLat = (lat2 - lat1) * rad;
	const dLng = (lng2 - lng1) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function licenseLabel(license: string | undefined): string {
	const l = (license ?? '').toLowerCase();
	if (l.includes('zero') || l.includes('cc0')) return 'CC0';
	if (/by[-_ ]nc|noncommercial/.test(l)) return 'CC BY-NC';
	if (/by[-_ ]nd|noderiv/.test(l)) return 'CC BY-ND';
	if (/by[-_ ]sa|sharealike/.test(l)) return 'CC BY-SA';
	if (/\bby\b|attribution/.test(l)) return 'CC BY';
	return license ?? 'unknown';
}

/**
 * A record's license can be CC BY while one of its images is CC BY-NC, so the
 * GBIF license filter isn't enough: check each image.
 */
function isOpenLicense(label: string): boolean {
	return label === 'CC0' || label === 'CC BY';
}

/** "[Not Stated]", "unknown" and similar mean nobody recorded it. */
function cleanText(value: string | undefined): string | null {
	const v = value?.trim().replace(/[\s,;:.]+$/, '');
	if (!v || /^\[.*\]$/.test(v) || /^(unknown|not stated|anonymous)$/i.test(v)) return null;
	return v;
}

async function publisherName(orgKey: string | undefined): Promise<string | null> {
	if (!orgKey) return null;
	try {
		const org = await getJson<{ title?: string }>(`${GBIF}/organization/${orgKey}`);
		return org.title ?? null;
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------- lookups

async function matchTaxon(name: string): Promise<GbifMatch> {
	const match = await getJson<GbifMatch>(`${GBIF}/species/match?${query({ name, kingdom: 'Animalia' })}`);
	if (!match.usageKey) throw new Error(`GBIF has no match for "${name}"`);
	return match;
}

/**
 * The preserved specimen collected closest to the spot. GBIF search can't sort
 * by distance and returns at most 300 rows, so widen the radius until there
 * are any results, then take the closest of those.
 */
async function nearestSpecimen(taxonKey: number, lat: number, lng: number) {
	for (const km of NEAREST_RADII_KM) {
		const result = await getJson<GbifSearch>(
			`${GBIF}/occurrence/search?${query({
				taxonKey,
				basisOfRecord: 'PRESERVED_SPECIMEN',
				hasCoordinate: 'true',
				hasGeospatialIssue: 'false',
				geoDistance: `${lat},${lng},${km}km`,
				limit: 300
			})}`
		);
		const located = result.results.filter(
			(r) =>
				r.decimalLatitude != null &&
				r.decimalLongitude != null &&
				!SEQUENCE_ARCHIVE_ORGS.has(r.publishingOrgKey ?? '')
		);
		if (!located.length) continue;

		let best = located[0];
		let bestKm = Infinity;
		for (const r of located) {
			const d = distanceKm(lat, lng, r.decimalLatitude!, r.decimalLongitude!);
			if (d < bestKm) [best, bestKm] = [r, d];
		}
		return { record: best, km: bestKm, count: result.count, searchKm: km };
	}
	return { record: null, km: null, count: 0, searchKm: NEAREST_RADII_KM.at(-1)! };
}

/**
 * Scores a specimen image by its URL, the only hint GBIF gives about what it
 * shows. Only named whole-animal views pass (Naturalis "LateralHabitus",
 * Symbiota "dorsal", AntWeb "_p_1" profile / "_d_1" dorsal): unnamed images
 * are mostly labels, drawers, jars of alcohol or microscope slides.
 */
function imageScore(media: GbifMedia): number {
	const id = media.identifier ?? '';
	if (/label/i.test(id)) return -1;
	if (/habitus/i.test(id)) return 4;
	if (/lateral|dorsal|_[pd]_\d+_/i.test(id)) return 3;
	return 0;
}
const MIN_IMAGE_SCORE = 3;

function isUsableImage(media: GbifMedia, record: GbifOccurrence): boolean {
	if (!media.identifier?.startsWith('http')) return false;
	if (media.type && media.type !== 'StillImage') return false;
	return isOpenLicense(licenseLabel(media.license ?? record.license));
}

/** A photo chosen by hand: one image of a specific GBIF occurrence. */
async function pickedPhoto(photo: NonNullable<PreviewEntry['photo']>) {
	const record = await getJson<GbifOccurrence>(`${GBIF}/occurrence/${photo.occurrence}`);
	const media = (record.media ?? []).find(
		(m) => isUsableImage(m, record) && (!photo.media || m.identifier!.includes(photo.media))
	);
	return media ? { record, media } : null;
}

/**
 * The best CC0 / CC BY specimen photo of this taxon, from anywhere. Naturalis
 * first, because its focus-stacked habitus shots are the most consistent.
 */
async function bestSpecimenPhoto(taxonKey: number) {
	const base = {
		taxonKey,
		basisOfRecord: 'PRESERVED_SPECIMEN',
		mediaType: 'StillImage',
		license: ['CC0_1_0', 'CC_BY_4_0'],
		limit: 50
	};
	const naturalis = await getJson<GbifSearch>(`${GBIF}/occurrence/search?${query({ ...base, publishingOrg: NATURALIS_ORG })}`);
	const anywhere = await getJson<GbifSearch>(`${GBIF}/occurrence/search?${query(base)}`);

	let best: { record: GbifOccurrence; media: GbifMedia; score: number } | null = null;
	for (const [records, bonus] of [
		[naturalis.results, 2],
		[anywhere.results, 0]
	] as const) {
		for (const record of records) {
			for (const media of record.media ?? []) {
				if (!isUsableImage(media, record)) continue;
				const score = imageScore(media);
				if (score < MIN_IMAGE_SCORE) continue;
				if (!best || score + bonus > best.score) best = { record, media, score: score + bonus };
			}
		}
	}
	return { best, count: anywhere.count };
}

async function seasonality(taxonKey: number, lat: number, lng: number): Promise<number[]> {
	const result = await getJson<GbifSearch>(
		`${GBIF}/occurrence/search?${query({
			taxonKey,
			geoDistance: `${lat},${lng},${SEASON_RADIUS_KM}km`,
			facet: 'month',
			facetLimit: 12,
			limit: 0
		})}`
	);
	const months = new Array<number>(12).fill(0);
	for (const c of result.facets?.[0]?.counts ?? []) {
		const m = Number(c.name);
		if (m >= 1 && m <= 12) months[m - 1] = c.count;
	}
	return months;
}

interface SketchfabModel {
	uid: string;
	name: string;
	viewerUrl: string;
	user: { displayName: string; profileUrl?: string };
	license?: { label?: string; slug?: string };
	thumbnails?: { images: { url: string; width: number }[] };
}

function compareTaxa(seen: GbifMatch, model: GbifMatch): { match: ModelMatch; taxon: string | null } {
	if (seen.speciesKey && seen.speciesKey === model.speciesKey) return { match: 'species', taxon: seen.canonicalName ?? null };
	if (seen.genusKey && seen.genusKey === model.genusKey) return { match: 'genus', taxon: seen.genus ?? null };
	if (seen.familyKey && seen.familyKey === model.familyKey) return { match: 'family', taxon: seen.family ?? null };
	if (seen.orderKey && seen.orderKey === model.orderKey) return { match: 'order', taxon: seen.order ?? null };
	if (seen.classKey && seen.classKey === model.classKey) return { match: 'class', taxon: seen.class ?? null };
	return { match: 'distant', taxon: null };
}

async function modelFor(entry: PreviewEntry, seen: GbifMatch): Promise<SpeciesCard['model']> {
	if (!entry.model) return null;
	const { uid, taxon } = entry.model;
	const [model, modelTaxon] = await Promise.all([
		getJson<SketchfabModel>(`${SKETCHFAB}/models/${uid}`),
		matchTaxon(taxon)
	]);
	const thumbs = [...(model.thumbnails?.images ?? [])].sort(
		(a, b) => Math.abs(a.width - 720) - Math.abs(b.width - 720)
	);
	const { match, taxon: matchTaxonName } = compareTaxa(seen, modelTaxon);
	const slug = model.license?.slug ?? '';
	// Sketchfab labels are long ("CC Attribution-NonCommercial"); its slugs map to the usual short names.
	const license = slug === 'cc0' ? 'CC0' : slug.startsWith('by') ? `CC ${slug.toUpperCase()}` : (model.license?.label ?? 'unknown');
	return {
		uid,
		taxon,
		name: model.name,
		author: model.user.displayName,
		authorUrl: model.user.profileUrl ?? null,
		license,
		commercialUse: !slug.includes('nc'),
		thumbnail: thumbs[0]?.url ?? null,
		embedUrl: `https://sketchfab.com/models/${uid}/embed?${query({
			autostart: 1,
			preload: 1,
			transparent: 1,
			ui_theme: 'dark',
			ui_hint: 0,
			dnt: 1
		})}`,
		viewerUrl: model.viewerUrl,
		match,
		matchTaxon: matchTaxonName
	};
}

// ---------------------------------------------------------------- card

export async function buildSpeciesCard(entry: PreviewEntry, lat: number, lng: number): Promise<SpeciesCard> {
	// Round the spot so cache keys are shared between nearby spots (~100 m).
	lat = Math.round(lat * 1000) / 1000;
	lng = Math.round(lng * 1000) / 1000;

	const seen = await matchTaxon(entry.name);
	const taxonKey = seen.usageKey!;

	// Sequential GBIF calls: firing them all at once gets 429s.
	const nearest = await nearestSpecimen(taxonKey, lat, lng);
	const photos = await bestSpecimenPhoto(taxonKey);
	const picked = entry.photo ? await pickedPhoto(entry.photo) : null;
	const chosen = picked ?? photos.best;
	const months = await seasonality(taxonKey, lat, lng);
	const [model, nearestPublisher, photoPublisher] = await Promise.all([
		modelFor(entry, seen),
		publisherName(nearest.record?.publishingOrgKey),
		publisherName(chosen?.record.publishingOrgKey)
	]);

	const n = nearest.record;
	const photoTaxon = chosen?.record.species ?? null;
	return {
		taxon: {
			key: taxonKey,
			name: seen.canonicalName ?? entry.name,
			rank: (seen.rank ?? 'unranked').toLowerCase(),
			genus: seen.genus ?? null,
			family: seen.family ?? null,
			order: seen.order ?? null
		},
		photo: chosen
			? {
					url: chosen.media.identifier!,
					taxon: photoTaxon && photoTaxon !== seen.canonicalName ? photoTaxon : null,
					publisher: photoPublisher,
					license: licenseLabel(chosen.media.license ?? chosen.record.license),
					catalogNumber: chosen.record.catalogNumber ?? null,
					occurrenceUrl: `https://www.gbif.org/occurrence/${chosen.record.key}`,
					picked: picked != null,
					focus: (picked && entry.photo?.focus) || null
				}
			: null,
		photoCount: photos.count,
		nearest: n
			? {
					distanceKm: Math.round(nearest.km! * 10) / 10,
					locality: cleanText(n.locality) ?? cleanText(n.verbatimLocality) ?? cleanText(n.stateProvince) ?? null,
					date: n.eventDate && /^\d{4}-\d{2}-\d{2}/.test(n.eventDate) ? n.eventDate.slice(0, 10) : null,
					year: n.year ?? null,
					recordedBy: cleanText(n.recordedBy),
					publisher: nearestPublisher,
					catalogNumber: n.catalogNumber ?? null,
					lifeStage: cleanText(n.lifeStage),
					occurrenceUrl: `https://www.gbif.org/occurrence/${n.key}`
				}
			: null,
		nearbySpecimenCount: nearest.count,
		nearestSearchKm: nearest.searchKm,
		months,
		model
	};
}
