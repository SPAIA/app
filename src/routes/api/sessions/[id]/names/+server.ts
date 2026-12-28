import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { authorizeSessionWrite } from '$lib/server/db/sessions';
import { chatJson } from '$lib/server/llm';
import { nameOptions, type Llm } from '$lib/voice/resolve';

const Body = z.object({ text: z.string().trim().min(1).max(200) });

/**
 * The names an animal could have, from what the observer typed after the
 * count to name one of its kinds ("hoverfly", "small black beetle with red
 * spots"). Read like speech by the voice resolver, so it goes to the same AI
 * services. Only for someone who may write to the session, so it can't be
 * used as an open door to the model.
 */
export const POST: RequestHandler = async ({ request, params, platform, locals }) => {
	const db = platform?.env?.DB;
	if (!db) return json({ error: 'Database unavailable' }, { status: 503 });

	const auth = await authorizeSessionWrite(db, params.id, request.headers.get('x-write-token'), locals.user?.id ?? null);
	if (auth === 'missing') return json({ error: 'Session not synced yet' }, { status: 409 });
	if (auth === 'forbidden') return json({ error: 'Forbidden' }, { status: 403 });

	const parsed = Body.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return json({ error: 'text is required' }, { status: 400 });

	const llm: Llm = async (system, user) => (await chatJson(platform!.env, { system, text: user, temperature: 0 })).text;
	try {
		const options = await nameOptions({ text: parsed.data.text, llm, fetch });
		return json({
			options: options.map((o) => ({
				group: o.group,
				taxon: {
					key: o.taxon.key,
					name: o.taxon.name,
					rank: o.taxon.rank.toLowerCase(),
					lineage: o.taxon.classification.map((c) => c.name)
				}
			}))
		});
	} catch (e) {
		console.error('Looking up a typed name failed', e);
		return json({ error: 'Lookup failed' }, { status: 502 });
	}
};
