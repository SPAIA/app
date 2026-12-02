// Speech-to-text settings for voice utterances. Shared by the upload route
// ($lib/server/voice/transcribe) and scripts/voice-stt.ts, which re-runs
// stored recordings with them, so a change here can be tested on real audio
// before it ships.
//
// The hint (Whisper's initial_prompt) was chosen on 2 Dec 2026 from 25 test
// recordings, mostly English and Latin names spoken with the app set to
// German. Against no hint, it fixed 9 of them: "Asmiya Konütze" and "aus mir
// konnüter" became Osmia cornuta, "Osmir Balkonis" Osmia bicornis, "2 Ents"
// two ants, "A B" a bee, "war zu flehen" butterfly, "Nail" snail.
// Alternatives tried and dropped:
//  - letting Whisper detect the language: one short clip came back in Korean;
//  - a German-first hint for the German locale: it translated English speech
//    into German, undid the ants and the bee, and hallucinated
//    "Untertitelung des ZDF, 2020";
//  - beam_size 5: no change.
// Known cost: with this mostly-English hint, a German sentence came back in
// English. Names survive that, but record some German insect names before
// trusting it for German speakers.

export const STT_MODEL = '@cf/openai/whisper-large-v3-turbo';

/** App locales Whisper is told to expect. Anything else is left to its own language detection. */
export const STT_LANGUAGES = ['en', 'de', 'nl'];

/**
 * Names Whisper should expect: common ones in English and German, plus the
 * Latin names people are likely to use. Whisper reads it as text that came
 * before the audio, so a list of plausible phrases works better than bare words.
 */
export const STT_HINT =
	'Insects and other small creatures seen: a bee, two bees, a bumblebee, a hoverfly, a horsefly, a fly, two ants, a beetle, ' +
	'a ladybird, a ladybug, an earwig, a snail, a slug, a spider, a butterfly, a moth, a wasp, a caterpillar, a frog. ' +
	'Osmia cornuta, Osmia bicornis, Bombus, Apis mellifera, Lepidoptera, Coleoptera, Diptera, Hymenoptera, Syrphidae. ' +
	'Biene, Hummel, Schwebfliege, Ameise, Käfer, Marienkäfer, Ohrwurm, Schnecke, Spinne, Schmetterling, Wespe, Fliege.';

/** Whisper's input for one utterance, apart from the audio. */
export function sttOptions(language: string | null): { language?: string; initial_prompt: string } {
	return {
		...(language && STT_LANGUAGES.includes(language) ? { language } : {}),
		initial_prompt: STT_HINT
	};
}

/** Clips shorter than this that come back as a run of the hint's own words are treated as echoes. */
export const HINT_ECHO_MAX_MS = 1000;

const words = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.split(/\s+/)
		.filter(Boolean);

/**
 * Whisper sometimes answers a near-silent scrap of audio by repeating words
 * from the hint: a 0.6 s clip came back as "Schmetterling, Wespe, Fliege.",
 * the hint's last three words. A short clip whose transcript is a run of the
 * hint's words is treated as silence. Real names are safe: none of the test
 * recordings of a spoken name was under 1.5 s.
 */
export function isHintEcho(transcript: string, durationMs: number): boolean {
	if (durationMs >= HINT_ECHO_MAX_MS) return false;
	const said = words(transcript).join(' ');
	return said !== '' && ` ${words(STT_HINT).join(' ')} `.includes(` ${said} `);
}
