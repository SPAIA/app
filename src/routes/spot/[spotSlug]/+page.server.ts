import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getMediaForEntity } from '$lib/server/db/media';
import { getSpotBySlug, getSpotSessionSeries, getSpotSummary } from '$lib/server/db/spots';
import type { D1Database } from '$lib/server/db/d1';

export const load: PageServerLoad = async ({ params, platform }) => {
	const db = platform?.env?.DB as D1Database | undefined;
	if (!db) throw error(503, 'Database unavailable');

	const spot = await getSpotBySlug(db, params.spotSlug);
	if (!spot) throw error(404, 'Spot not found');

	const [media, summary, series] = await Promise.all([
		getMediaForEntity(db, 'spot', String(spot.id)),
		getSpotSummary(db, spot.id),
		getSpotSessionSeries(db, spot.id)
	]);
	const cover = media.find((m) => m.media_type === 'header_image') ?? null;

	return {
		spot,
		cover: cover ? { id: cover.id } : null,
		summary,
		series
	};
};
