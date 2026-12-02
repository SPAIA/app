import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireAdmin } from '$lib/server/db/habitatEval';
import { getVoiceUtterance, listRecentVoiceUtterances } from '$lib/server/db/voiceUtterances';
import { resolveAndStore } from '$lib/server/voice/resolveAndStore';
import type { TurnCheck } from '$lib/voice/config';
import { INSECT_GROUPS, replacedSightings, type InsectGroup, type Resolution } from '$lib/voice/resolve';

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/voice');
	const { db } = await requireAdmin(locals, platform);
	const rows = (await listRecentVoiceUtterances(db, 200)).map((row) => ({
		row,
		resolution: row.resolution ? (JSON.parse(row.resolution) as Resolution) : null
	}));

	// A genus finished by the next recording ("Bombus" → "Bombus terrestris") is
	// replaced, so it's shown struck through and left out of the tally.
	const replaced = replacedSightings(rows.map(({ row, resolution }) => ({ id: row.id, resolution })));

	const tally = new Map<InsectGroup, { counted: number; vague: number }>();
	for (const { row, resolution } of rows) {
		resolution?.sightings.forEach((s, i) => {
			if (replaced.get(row.id)?.has(i)) return;
			const t = tally.get(s.group) ?? { counted: 0, vague: 0 };
			if (s.count === null) t.vague++;
			else t.counted += s.count;
			tally.set(s.group, t);
		});
	}

	return {
		tally: (Object.keys(INSECT_GROUPS) as InsectGroup[])
			.filter((g) => tally.has(g))
			.map((group) => ({ group, ...tally.get(group)! })),
		utterances: rows.map(({ row: r, resolution }) => ({
			id: r.id,
			sessionId: r.session_id,
			spotName: r.spot_name,
			speechStartedAt: r.speech_started_at,
			durationMs: r.duration_ms,
			closeReason: r.close_reason,
			turnChecks: JSON.parse(r.turn_checks) as TurnCheck[],
			language: r.language,
			transcript: r.transcript,
			sttError: r.stt_error,
			hasAudio: r.r2_key != null,
			resolverVersion: r.resolver_version,
			resolverModel: r.resolver_model,
			resolutionError: r.resolution_error,
			sightings:
				resolution?.sightings.map((s, i) => ({
					said: s.said,
					count: s.count,
					group: s.group,
					confidence: s.confidence,
					identifiedBy: s.identified_by,
					misheard: s.misheard,
					completesPrevious: s.completes_previous,
					taxonName: s.taxon?.name ?? null,
					rank: s.taxon?.rank.toLowerCase() ?? null,
					unmatched: s.unmatched,
					replacedBy: replaced.get(r.id)?.get(i) ?? null
				})) ?? null,
			ignored: resolution?.ignored ?? []
		}))
	};
};

export const actions: Actions = {
	/** Runs the resolver again on one recording, e.g. after changing it. */
	resolve: async ({ locals, platform, request }) => {
		const { db } = await requireAdmin(locals, platform);
		const id = String((await request.formData()).get('id') ?? '');
		const u = await getVoiceUtterance(db, id);
		if (!u) return fail(404, { message: 'No such recording.' });
		if (!u.transcript) return fail(400, { message: 'Nothing to name: this recording has no transcript.' });
		await resolveAndStore(platform!.env, {
			id: u.id,
			sessionId: u.session_id,
			speechStartedAt: u.speech_started_at,
			transcript: u.transcript
		});
		return { resolved: id };
	}
};
