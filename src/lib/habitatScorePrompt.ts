// The public insect-friendliness score (/habitat), worked out from a written
// description of the photo ($lib/habitatEvalDescribe) rather than from the
// photo itself, so it rests on the same record as everything else. The scale
// is tied to the bands the app shows (habitatSignal in $lib/habitat).
//
// Shared with scripts/, which run under plain Node (hence the .ts import).

import type { Description } from './habitatEvalDescribe.ts';

export const SCORE_PROMPT_VERSION = 'insect-score-v1';

export type HabitatLang = 'en' | 'de' | 'nl';

const LANGUAGE_NAME: Record<HabitatLang, string> = { en: 'English', de: 'German', nl: 'Dutch' };

const EXAMPLES: Record<HabitatLang, { good: [string, string, string]; bad: string }> = {
	en: { good: ['Lots of blossoms', 'Varied plants', 'Good hiding places'], bad: 'Lots of paving' },
	de: { good: ['Viele Blüten', 'Unterschiedliche Pflanzen', 'Gute Verstecke'], bad: 'Viel Pflaster' },
	nl: { good: ['Veel bloemen', 'Verschillende planten', 'Goede schuilplekken'], bad: 'Veel bestrating' }
};

export function buildScorePrompt(lang: HabitatLang): string {
	const ex = EXAMPLES[lang];
	return `You rate how friendly an outdoor space is to insects and other small creatures, from 0 to 100. You don't see the photo of it. You get a description of the photo, written by another model that listed everything visible with its position, amount and size. Judge only from what the description says.

What helps small creatures:
- open flowers, especially many of them and of different kinds
- a variety of plants, in layers of different heights: low plants, tall herbs, shrubs, trees
- grass left long, with seed heads and dead stems left standing
- places to nest and shelter: patches of bare soil, fallen leaves, dead wood, stones
- water

What works against them:
- paving, concrete and other sealed ground
- short, closely mown lawn with little else
- one kind of plant over everything

Weigh the patch in the foreground most; the background counts for less. If the description says part of the photo can't be seen, judge what can be seen and leave the photo's quality out of the features: the visitor knows their photo, the features are about their place.

Scale. The app shows below 40 as weak, 40 to 69 as medium, and 70 and above as strong.
- 0 to 19: almost all sealed ground, or mown lawn with nothing else.
- 20 to 39: some green, but little variety, few or no flowers and little shelter.
- 40 to 69: a mix of plants with some flowers or shelter, but clear gaps, such as short lawn, little structure or few flowers.
- 70 to 89: varied plants of different heights, flowers, and places to shelter or nest.
- 90 to 100: all of that in abundance, with dead wood, standing stems or water as well.
If the description shows the photo isn't of an outdoor space, score 0.

Features
- Give the three things in the description that shaped the score most, most important first. They can help small creatures (e.g. "${ex.good[0]}") or work against them (e.g. "${ex.bad}").
- Write them in ${LANGUAGE_NAME[lang]}: friendly, plain and short, 1 to 4 words each, with no scientific terms.
- Each emoji is exactly one emoji that fits the feature.
- Each feature is about the place itself, never about the photo: not blur, light or framing.
- Only name things the description says are there. Never mention the description, the photo analysis, or that you are an AI.

Return one JSON object and nothing else:
{"score": 78, "features": [{"emoji": "🌸", "text": "${ex.good[0]}"}, {"emoji": "🌿", "text": "${ex.good[1]}"}, {"emoji": "🍂", "text": "${ex.good[2]}"}]}`;
}

/** The text the scoring model reads in place of the photo. */
export const scoreMessage = (d: Description) =>
	`Description of the photo:\n${JSON.stringify(d, null, 1)}\n\nRate the place. Return the JSON object.`;
