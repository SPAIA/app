import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { createFeature, listFeatures, requireAdmin, updateFeature } from '$lib/server/db/habitatEval';
import { parseConditionList } from '$lib/habitatEval';

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/habitat-eval/features');
	const { db } = await requireAdmin(locals, platform);
	return { features: await listFeatures(db) };
};

function readFields(form: FormData) {
	const str = (k: string) => String(form.get(k) ?? '').trim();
	const conditions = parseConditionList(str('conditions'));
	return {
		id: str('id'),
		label: str('label'),
		group_name: str('group_name') || 'other',
		definition: str('definition'),
		sort_order: Number(str('sort_order')) || 0,
		active: form.get('active') === 'on' ? 1 : 0,
		conditions: typeof conditions === 'string' ? [] : conditions,
		conditionsError: typeof conditions === 'string' ? conditions : null
	};
}

export const actions: Actions = {
	create: async ({ locals, platform, request }) => {
		const { db } = await requireAdmin(locals, platform);
		const f = readFields(await request.formData());
		if (!/^[a-z][a-z0-9_]*$/.test(f.id)) {
			return fail(400, { error: 'ID must be lower_snake_case, starting with a letter.', id: f.id });
		}
		if (!f.label || !f.definition) return fail(400, { error: 'Label and definition are required.', id: f.id });
		if (f.conditionsError) return fail(400, { error: f.conditionsError, id: f.id });
		const existing = await listFeatures(db);
		if (existing.some((e) => e.id === f.id)) return fail(400, { error: `“${f.id}” already exists.`, id: f.id });
		await createFeature(db, f);
		return { saved: f.id };
	},

	update: async ({ locals, platform, request }) => {
		const { db } = await requireAdmin(locals, platform);
		const f = readFields(await request.formData());
		if (!f.label || !f.definition) return fail(400, { error: 'Label and definition are required.', id: f.id });
		if (f.conditionsError) return fail(400, { error: `${f.id}: ${f.conditionsError}`, id: f.id });
		await updateFeature(db, f);
		return { saved: f.id };
	}
};
