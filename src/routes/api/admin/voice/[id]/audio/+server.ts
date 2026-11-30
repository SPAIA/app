import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/db/habitatEval';
import { getVoiceUtterance } from '$lib/server/db/voiceUtterances';

/** Plays back one stored voice recording — admins only, never cached. */
export const GET: RequestHandler = async ({ params, locals, platform }) => {
	const { db } = await requireAdmin(locals, platform);
	const bucket = platform?.env?.MEDIA;
	if (!bucket) throw error(503, 'Storage unavailable');

	const utterance = await getVoiceUtterance(db, params.id);
	if (!utterance?.r2_key) throw error(404, 'Not found');

	const object = await bucket.get(utterance.r2_key);
	if (!object) throw error(404, 'Not found');

	return new Response(object.body as ReadableStream, {
		headers: {
			'Content-Type': utterance.mime_type,
			'Cache-Control': 'private, no-store'
		}
	});
};
