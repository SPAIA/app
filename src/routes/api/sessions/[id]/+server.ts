import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	syncSessionSnapshot,
	SessionWriteForbiddenError,
	getSessionOwner,
	deleteSession,
	authorizeSessionWrite
} from '$lib/server/db/sessions';
import { SessionSnapshotSchema } from '$lib/session/snapshot';
import { getProfile } from '$lib/server/db/profiles';

/**
 * Idempotent replacement sync for one observation: makes the persisted
 * session match the given SessionSnapshot exactly, whether this is the
 * first sync, a routine 30s heartbeat, the final completion, or a retry of
 * any of those. See syncSessionSnapshot for how repeats stay safe, and for
 * how ownership/write_token authorization works.
 */
export const PUT: RequestHandler = async ({ params, request, platform, locals }) => {
	const db = platform?.env?.DB;
	if (!db) return json({ error: 'Database unavailable' }, { status: 503 });

	const parsed = SessionSnapshotSchema.safeParse(await request.json());
	if (!parsed.success || parsed.data.id !== params.id) {
		return json({ error: 'Invalid snapshot' }, { status: 400 });
	}

	// A brand new session may be created by anyone (anonymous observations are
	// allowed); writing an *existing* one requires being its signed-in owner
	// or holding its write_token — see syncSessionSnapshot. Anonymous sessions
	// can later be claimed by email (see /api/sessions/claim) or, once the
	// observer signs in on any page, automatically (see /api/sessions/claim-local).
	try {
		await syncSessionSnapshot(db, parsed.data, locals.user?.id ?? null);
	} catch (err) {
		if (err instanceof SessionWriteForbiddenError) return json({ error: 'Forbidden' }, { status: 403 });
		throw err;
	}

	return json({ ok: true });
};

/**
 * Delete an observation, with its photos and voice recordings. Whoever may
 * write it may delete it: its signed-in owner, or for an anonymous one the
 * device holding its write token (sent as x-write-token, so an observer can
 * throw away a count they've just made). Admins may delete any.
 */
export const DELETE: RequestHandler = async ({ params, request, platform, locals }) => {
	const db = platform?.env?.DB;
	if (!db) throw error(503, 'Database unavailable');

	const session = await getSessionOwner(db, params.id);
	if (!session) throw error(404, 'Not found');

	const user = locals.user;
	const access = await authorizeSessionWrite(db, params.id, request.headers.get('x-write-token'), user?.id ?? null);
	if (access !== 'ok') {
		if (!user) throw error(401, 'Unauthorized');
		const profile = await getProfile(db, user.id);
		if (profile?.role !== 'admin') throw error(403, 'Forbidden');
	}

	const keys = await deleteSession(db, params.id, session.spot_id);
	const bucket = platform?.env?.MEDIA;
	if (bucket && keys.length) await bucket.delete(keys);

	return json({ ok: true });
};
