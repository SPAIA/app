import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/db/habitatEval';
import { PREVIEW_ENTRIES } from '$lib/speciesPreview';
import { buildSpeciesCard } from '$lib/server/speciesMedia';

/** One species card for the admin preview: ?entry=<PreviewEntry id>&lat=&lng= */
export const GET: RequestHandler = async ({ url, locals, platform }) => {
	await requireAdmin(locals, platform);

	const entry = PREVIEW_ENTRIES.find((e) => e.id === url.searchParams.get('entry'));
	if (!entry) throw error(404, 'Unknown preview entry');

	const lat = Number(url.searchParams.get('lat'));
	const lng = Number(url.searchParams.get('lng'));
	if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
		throw error(400, 'lat and lng are required');
	}

	try {
		const card = await buildSpeciesCard(entry, lat, lng);
		return json(card, { headers: { 'cache-control': 'private, no-store' } });
	} catch (e) {
		throw error(502, e instanceof Error ? e.message : 'Lookup failed');
	}
};
