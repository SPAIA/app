/** The "Which place matters to you?" choices on /ort. Ids are stored in spots/email_signups.place_type; labels are i18n keys `ort.type.<id>`. */
export const PLACE_TYPES = [
	{ id: 'garten', emoji: '🌻' },
	{ id: 'balkon', emoji: '🪴' },
	{ id: 'schulhof', emoji: '🏫' },
	{ id: 'innenhof', emoji: '🏘️' },
	{ id: 'anderer', emoji: '📍' }
] as const;

export type PlaceType = (typeof PLACE_TYPES)[number]['id'];

export function isPlaceType(value: unknown): value is PlaceType {
	return PLACE_TYPES.some((p) => p.id === value);
}
