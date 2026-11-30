import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UtteranceSegmenter, type CapturedUtterance, type TurnResult } from './segmenter';

const FRAME = 512; // Silero v5 frame: 32 ms at 16 kHz
const FRAME_MS = 32;
const config = { redemptionMs: 250, prerollMs: 500, maxPauseMs: 2500, maxUtteranceMs: 20000, turnWindowMs: 8000 };

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function setup() {
	const utterances: CapturedUtterance[] = [];
	const turnCalls: { samples: Float32Array; answer: ReturnType<typeof deferred<TurnResult>> }[] = [];
	let n = 0;
	const seg = new UtteranceSegmenter(
		{
			now: () => Date.now(),
			newId: () => `u${++n}`,
			checkTurn: (samples) => {
				const answer = deferred<TurnResult>();
				turnCalls.push({ samples, answer });
				return answer.promise;
			},
			onUtterance: (u) => utterances.push(u)
		},
		config
	);
	/** Feeds `count` frames, advancing the clock in step with real time. */
	const feed = (count: number, value = 0.1) => {
		for (let i = 0; i < count; i++) {
			seg.frame(new Float32Array(FRAME).fill(value));
			vi.advanceTimersByTime(FRAME_MS);
		}
	};
	return { seg, utterances, turnCalls, feed };
}

/** Lets resolved Smart Turn promises run their continuation. */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2026-06-01T10:00:00.000Z'));
});
afterEach(() => vi.useRealTimers());

describe('UtteranceSegmenter', () => {
	it('closes when Smart Turn says the speaker has finished, keeping the pre-roll', async () => {
		const { seg, utterances, turnCalls, feed } = setup();
		feed(30); // 960 ms of background before speaking — only ~500 ms of it should be kept
		seg.speechStart();
		feed(20); // ~640 ms "bumblebee"
		seg.speechEnd();

		expect(seg.currentPhase).toBe('pending');
		expect(turnCalls).toHaveLength(1);
		turnCalls[0].answer.resolve({ isComplete: true, probability: 0.93 });
		await flush();

		expect(utterances).toHaveLength(1);
		const u = utterances[0];
		expect(u.closeReason).toBe('smart_turn');
		expect(u.turnChecks).toEqual([{ atMs: expect.any(Number), latencyMs: 0, probability: 0.93, isComplete: true }]);
		// 16 pre-roll frames (≥ 500 ms) + 20 speech frames
		expect(u.samples.length).toBe(36 * FRAME);
		expect(Date.parse(u.speechStartedAt) - Date.parse(u.audioStartedAt)).toBe(512);
		expect(seg.currentPhase).toBe('idle');
	});

	it('falls back to the pause limit when Smart Turn thinks the speaker is mid-thought', async () => {
		const { seg, utterances, turnCalls, feed } = setup();
		seg.speechStart();
		feed(20);
		seg.speechEnd();
		turnCalls[0].answer.resolve({ isComplete: false, probability: 0.1 });
		await flush();
		expect(utterances).toHaveLength(0);

		feed(Math.ceil((2500 - 250) / FRAME_MS)); // silence until the pause limit
		expect(utterances).toHaveLength(1);
		expect(utterances[0].closeReason).toBe('silence_timeout');
		expect(utterances[0].turnChecks[0]).toMatchObject({ isComplete: false, probability: 0.1 });
	});

	it('keeps a description with a pause in it as one utterance, and records the split Smart Turn would have made', async () => {
		const { seg, utterances, turnCalls, feed } = setup();
		seg.speechStart();
		feed(30); // "a small flying insect..."
		seg.speechEnd();
		feed(10); // thinking...
		seg.speechStart(); // "...bit like a hoverfly"
		// Smart Turn's answer to the first pause arrives after they started again.
		turnCalls[0].answer.resolve({ isComplete: true, probability: 0.8 });
		await flush();
		expect(utterances).toHaveLength(0);

		feed(25);
		seg.speechEnd();
		turnCalls[1].answer.resolve({ isComplete: true, probability: 0.97 });
		await flush();

		expect(utterances).toHaveLength(1);
		expect(utterances[0].closeReason).toBe('smart_turn');
		expect(utterances[0].turnChecks).toHaveLength(2);
		expect(utterances[0].turnChecks[0]).toMatchObject({ isComplete: true, superseded: true });
		expect(utterances[0].turnChecks[1].superseded).toBeUndefined();
		// The pause is in the recording too: 30 + 10 + 25 frames
		expect(utterances[0].samples.length).toBe(65 * FRAME);
	});

	it('ignores a burst of noise on its own', () => {
		const { seg, utterances, turnCalls, feed } = setup();
		seg.speechStart();
		feed(3);
		seg.misfire();
		feed(100);
		expect(utterances).toHaveLength(0);
		expect(turnCalls).toHaveLength(0);
		expect(seg.currentPhase).toBe('idle');
	});

	it('still closes on the pause limit when Smart Turn fails, noting the error', async () => {
		const { seg, utterances, turnCalls, feed } = setup();
		seg.speechStart();
		feed(20);
		seg.speechEnd();
		turnCalls[0].answer.reject(new Error('turn check 503'));
		await flush();
		feed(Math.ceil((2500 - 250) / FRAME_MS));

		expect(utterances).toHaveLength(1);
		expect(utterances[0].closeReason).toBe('silence_timeout');
		expect(utterances[0].turnChecks[0]).toMatchObject({ error: 'turn check 503' });
	});

	it('splits a long monologue at the length cap without losing the rest', () => {
		const { seg, utterances, feed } = setup();
		seg.speechStart();
		feed(Math.ceil(20000 / FRAME_MS) + 10);
		expect(utterances).toHaveLength(1);
		expect(utterances[0].closeReason).toBe('max_length');
		expect(seg.currentPhase).toBe('speaking');

		seg.stop();
		expect(utterances).toHaveLength(2);
		expect(utterances[1].closeReason).toBe('stopped');
		expect(utterances[1].samples.length).toBeGreaterThan(0);
	});

	it('keeps what was being said when capture stops mid-sentence, then ignores further events', () => {
		const { seg, utterances, feed } = setup();
		seg.speechStart();
		feed(15);
		seg.stop();
		expect(utterances).toHaveLength(1);
		expect(utterances[0].closeReason).toBe('stopped');
		expect(utterances[0].speechEndedAt).toBe(utterances[0].closedAt);

		seg.speechStart();
		feed(20);
		seg.speechEnd();
		expect(utterances).toHaveLength(1);
	});

	it('ignores a late Smart Turn answer for an utterance that already closed', async () => {
		const { seg, utterances, turnCalls, feed } = setup();
		seg.speechStart();
		feed(20);
		seg.speechEnd();
		feed(Math.ceil((2500 - 250) / FRAME_MS)); // pause limit hits first
		expect(utterances).toHaveLength(1);

		seg.speechStart();
		feed(10);
		turnCalls[0].answer.resolve({ isComplete: true, probability: 0.99 }); // about the first utterance
		await flush();
		expect(utterances).toHaveLength(1);
		expect(seg.currentPhase).toBe('speaking');
	});
});
