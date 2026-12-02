import { describe, expect, it } from 'vitest';
import { STT_HINT, isHintEcho, sttOptions } from './stt';
import { transcribe } from '$lib/server/voice/transcribe';

describe('speech-to-text settings', () => {
	it('names the app language when Whisper knows it, and always gives the hint', () => {
		expect(sttOptions('de')).toEqual({ language: 'de', initial_prompt: STT_HINT });
		expect(sttOptions('fr')).toEqual({ initial_prompt: STT_HINT });
		expect(sttOptions(null)).toEqual({ initial_prompt: STT_HINT });
	});

	it('sends the hint with the audio and returns it for storage', async () => {
		let sent: Record<string, unknown> = {};
		const ai = { run: async (_model: string, input: Record<string, unknown>) => ((sent = input), { text: ' Two ants. ' }) };
		const result = await transcribe(ai, new Uint8Array([1, 2]).buffer, 'en');
		expect(result).toMatchObject({ text: 'Two ants.', prompt: STT_HINT });
		expect(sent).toMatchObject({ language: 'en', initial_prompt: STT_HINT });
		expect(typeof sent.audio).toBe('string');
	});
});

describe('isHintEcho', () => {
	it('treats a near-silent clip that came back as hint words as an echo', () => {
		expect(isHintEcho('Schmetterling, Wespe, Fliege.', 576)).toBe(true);
	});

	it('keeps real speech: longer clips, and words that are not a run of the hint', () => {
		expect(isHintEcho('A bee.', 3552)).toBe(false);
		expect(isHintEcho('Schmetterling, Wespe, Fliege.', 1500)).toBe(false);
		expect(isHintEcho('Ein Rosenkäfer.', 800)).toBe(false);
		expect(isHintEcho('', 500)).toBe(false);
	});
});
