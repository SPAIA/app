import type { PageServerLoad } from './$types';
import { getRecentSessions } from '$lib/server/db/sightings';
import { getProfile } from '$lib/server/db/profiles';
import type { D1Database } from '$lib/server/db/d1';

export const load: PageServerLoad = async ({ platform, locals }) => {
	const db = platform?.env?.DB as D1Database | undefined;
	if (!db) return { sessions: [] };

	const user = locals.user;
	const isAdmin = user ? (await getProfile(db, user.id))?.role === 'admin' : false;

	// user_id stays server-side (it can be an anon owner token); the client only learns whether it may delete.
	const sessions = (await getRecentSessions(db)).map(({ user_id, ...session }) => ({
		...session,
		can_delete: isAdmin || (user !== null && user_id === user.id)
	}));
	return { sessions };
};
