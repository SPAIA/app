import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { enrolUploadedPhoto, findUploadedDuplicate, listUploadSpots, requireAdmin } from '$lib/server/db/habitatEval';
import { describeAndStore } from '$lib/server/describePhoto';
import { getSpotById } from '$lib/server/db/spots';
import { getImageDimensions } from '$lib/media/imageDimensions';
import { VIEWPOINT_VALUES, type Viewpoint } from '$lib/habitatEval';

// Larger than the 10 MB the observe flow allows: camera-rig and full-size
// phone exports run bigger, and these never go through the vision model.
const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// A capture "in the future" is a wrong camera clock or a typo, not a photo.
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;
const EARLIEST = Date.UTC(2020, 0, 1);

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/auth/login?next=/admin/habitat-eval/upload');
	const { db } = await requireAdmin(locals, platform);
	return { spots: await listUploadSpots(db), maxBytes: MAX_BYTES, allowedTypes: ALLOWED_TYPES };
};

export const actions: Actions = {
	// One photo per request, so a large batch shows per-file progress and a
	// failure part-way leaves the earlier photos saved. Re-sending a photo that
	// already went through returns the existing one instead of a copy.
	upload: async ({ locals, platform, request }) => {
		const { db, userId } = await requireAdmin(locals, platform);
		const bucket = platform?.env?.MEDIA;
		if (!bucket) return fail(503, { message: 'Storage unavailable' });

		const form = await request.formData();
		const file = form.get('file');
		if (!(file instanceof File)) return fail(400, { message: 'No file' });
		if (!ALLOWED_TYPES.includes(file.type)) {
			return fail(415, { message: `${file.type || 'This file type'} isn't supported. Use JPEG, PNG or WebP.` });
		}
		if (file.size > MAX_BYTES) return fail(413, { message: 'Larger than 20 MB' });

		const spotId = Number(form.get('spot_id'));
		if (!Number.isInteger(spotId) || !(await getSpotById(db, spotId))) return fail(400, { message: 'Unknown spot' });

		const viewpoint = form.get('viewpoint');
		if (!VIEWPOINT_VALUES.includes(viewpoint as Viewpoint)) return fail(400, { message: 'Pick a viewpoint' });

		const captured = new Date(String(form.get('captured_at') ?? ''));
		const t = captured.getTime();
		if (Number.isNaN(t)) return fail(400, { message: 'Capture time is missing' });
		if (t > Date.now() + FUTURE_SLACK_MS) return fail(400, { message: 'Capture time is in the future' });
		if (t < EARLIEST) return fail(400, { message: 'Capture time is before 2020 — check the camera clock' });
		const capturedAt = captured.toISOString();

		const duplicate = await findUploadedDuplicate(db, spotId, capturedAt, file.size);
		if (duplicate) return { mediaId: duplicate, duplicate: true };

		const bytes = await file.arrayBuffer();
		const dimensions = getImageDimensions(bytes, file.type);
		const mediaId = crypto.randomUUID();
		await bucket.put(mediaId, bytes, { httpMetadata: { contentType: file.type } });
		try {
			await enrolUploadedPhoto(db, {
				mediaId,
				spotId,
				capturedAt,
				viewpoint: viewpoint as Viewpoint,
				mimeType: file.type,
				bytes: file.size,
				width: dimensions?.width ?? null,
				height: dimensions?.height ?? null,
				fileName: file.name ? file.name.slice(0, 200) : null,
				uploadedBy: userId
			});
		} catch (e) {
			// The batch rolled back, so don't leave an object in R2 that no row points at.
			await bucket.delete(mediaId).catch(() => {});
			throw e;
		}
		// A rubric-free description for the habitat record, made after this response.
		if (platform) platform.ctx.waitUntil(describeAndStore(platform.env, { id: mediaId, bytes, mimeType: file.type }));
		return { mediaId, duplicate: false };
	}
};
