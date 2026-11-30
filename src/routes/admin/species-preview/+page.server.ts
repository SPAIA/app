import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/db/habitatEval';

/** Used when there are no spots with coordinates yet. */
const FALLBACK_LOCATION = { id: null, name: 'Naturalis, Leiden', lat: 52.1653, lng: 4.4732 };

interface SpotRow {
	id: number;
	name: string;
	lat: number;
	lng: number;
	sightings: number;
}

interface GroupRow {
	name: string;
	total: number;
	sessions: number;
	first_this_year: string | null;
}

export const load: PageServerLoad = async ({ locals, platform, url }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/species-preview');
	const { db } = await requireAdmin(locals, platform);

	const { results: spots } = await db
		.prepare(`
			SELECT sp.id, sp.name, sp.lat, sp.lng, COUNT(si.id) AS sightings
			FROM spots sp
			LEFT JOIN sessions se ON se.spot_id = sp.id
			LEFT JOIN sightings si ON si.session_id = se.id
			WHERE sp.lat IS NOT NULL AND sp.lng IS NOT NULL
			GROUP BY sp.id
			ORDER BY sightings DESC, sp.name
			LIMIT 200
		`)
		.all<SpotRow>();

	const requested = Number(url.searchParams.get('spot'));
	const spot = spots.find((s) => s.id === requested) ?? spots[0] ?? null;

	// Sightings record the group, not the species, so spot stats are per group.
	let groups: Record<string, { total: number; sessions: number; firstThisYear: string | null }> = {};
	let sessionCount = 0;
	if (spot) {
		const yearStart = `${new Date().getUTCFullYear()}-01-01`;
		const [groupRows, sessionRow] = await Promise.all([
			db
				.prepare(`
					SELECT si.insect_name AS name,
					       SUM(COALESCE(si.count, 1)) AS total,
					       COUNT(DISTINCT se.id) AS sessions,
					       MIN(CASE WHEN si.tapped_at >= ? THEN si.tapped_at END) AS first_this_year
					FROM sightings si
					JOIN sessions se ON se.id = si.session_id
					WHERE se.spot_id = ?
					GROUP BY si.insect_name
				`)
				.bind(yearStart, spot.id)
				.all<GroupRow>(),
			db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE spot_id = ?').bind(spot.id).first<{ n: number }>()
		]);
		groups = Object.fromEntries(
			groupRows.results.map((g) => [g.name, { total: g.total, sessions: g.sessions, firstThisYear: g.first_this_year }])
		);
		sessionCount = sessionRow?.n ?? 0;
	}

	return {
		spots: spots.map((s) => ({ id: s.id, name: s.name, sightings: s.sightings })),
		location: spot ? { id: spot.id, name: spot.name, lat: spot.lat, lng: spot.lng } : FALLBACK_LOCATION,
		groups,
		sessionCount
	};
};
