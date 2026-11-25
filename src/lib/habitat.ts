/** One visible habitat feature the model picked out, e.g. { emoji: '🌸', text: 'Lots of blossoms' }. */
export interface HabitatFeature {
	emoji: string;
	text: string;
}

/** The image-based habitat read shown on /habitat and /naturlabor. */
export interface HabitatRead {
	score: number;
	features: HabitatFeature[];
}

/**
 * Fixed bands (returned as i18n keys) rather than a model-written verdict, so the same score always
 * reads the same way.
 */
export function habitatSignal(score: number): string {
	if (score >= 70) return 'habitat.signal.strong';
	if (score >= 40) return 'habitat.signal.medium';
	return 'habitat.signal.weak';
}
