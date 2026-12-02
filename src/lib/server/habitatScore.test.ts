import { describe, expect, it } from 'vitest';
import { HabitatScoreError, scoreHabitatPhoto } from './habitatScore';

const description = {
	view: { kind: 'patch from standing height', quality: 'good' },
	scene: 'A meadow.',
	ground_cover: [],
	plants: [{ kind: 'herb', flowering: 'open', open_flower_count: 40 }],
	dead_material: [],
	stones: [],
	water: [],
	built: [],
	animals: [],
	management: [],
	background: '',
	unclear: []
};
const score = { score: 82, features: [1, 2, 3, 4].map((n) => ({ emoji: '🌸', text: `Feature ${n}` })) };

/** A stand-in for the Workers AI binding that answers with each of `replies` in turn. */
function fakeAi(replies: string[]) {
	const systems: string[] = [];
	return {
		systems,
		run: async (_model: string, input: { messages: { role: string; content: unknown }[] }) => {
			systems.push(String(input.messages[0].content));
			return { choices: [{ finish_reason: 'stop', message: { content: replies.shift() } }] };
		}
	};
}

const photo = { imageBytes: new Uint8Array([1]).buffer, mimeType: 'image/jpeg' };

describe('scoreHabitatPhoto', () => {
	it('describes the photo, then scores the description in the asked language', async () => {
		const ai = fakeAi([JSON.stringify(description), JSON.stringify(score)]);
		const read = await scoreHabitatPhoto({ llm: { AI: ai }, ...photo, lang: 'de' });
		expect(read).toEqual({ score: 82, features: score.features.slice(0, 3) });
		expect(ai.systems[0]).toContain('You describe photos');
		expect(ai.systems[1]).toContain('Write them in German');
	});

	it('asks for the score again after a broken answer', async () => {
		const ai = fakeAi([JSON.stringify(description), '{"score": 50}', '```json\n' + JSON.stringify(score) + '\n```']);
		expect((await scoreHabitatPhoto({ llm: { AI: ai }, ...photo })).score).toBe(82);
	});

	it('fails clearly when the photo cannot be described', async () => {
		const ai = fakeAi(['nope', 'still nope']);
		await expect(scoreHabitatPhoto({ llm: { AI: ai }, ...photo })).rejects.toThrow(HabitatScoreError);
		await expect(scoreHabitatPhoto({ llm: {}, ...photo })).rejects.toThrow(/No language model configured/);
	});
});
