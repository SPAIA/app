import { CAPTURE_CONFIG, VOICE_SAMPLE_RATE, type CloseReason, type TurnCheck } from './config';

/**
 * Turns the voice detector's raw events into whole utterances — one per
 * thing the observer says.
 *
 * The voice detector (Silero VAD) only knows speech from silence, so a
 * description with pauses in it ("a small... flying thing... bit like a
 * hoverfly") arrives as several speech segments. Each time a segment ends,
 * the utterance's audio so far goes to Smart Turn, which judges from
 * intonation whether the person has finished. The utterance closes when
 *   - Smart Turn says they're finished and they haven't started again, or
 *   - the pause runs past maxPauseMs regardless (Smart Turn unsure, slow,
 *     or unreachable — capture never depends on it), or
 *   - it reaches maxUtteranceMs, or capture is stopped.
 *
 * Audio is kept continuously from just before the first segment to the
 * close, pauses included — the recording is the original, not stitched
 * speech segments.
 *
 * Browser-free (no MicVAD, no fetch) so it can be driven from tests; see
 * $lib/voice/capture for the wiring.
 */

export type SegmenterPhase = 'idle' | 'speaking' | 'pending';

export interface TurnResult {
	isComplete: boolean;
	probability: number;
}

export interface CapturedUtterance {
	id: string;
	samples: Float32Array;
	sampleRate: number;
	audioStartedAt: string;
	speechStartedAt: string;
	speechEndedAt: string;
	closedAt: string;
	closeReason: CloseReason;
	turnChecks: TurnCheck[];
}

export interface SegmenterDeps {
	/** Server-aligned epoch ms — see $lib/time.now. */
	now(): number;
	newId(): string;
	checkTurn(samples: Float32Array): Promise<TurnResult>;
	onUtterance(utterance: CapturedUtterance): void;
	onPhase?(phase: SegmenterPhase): void;
}

type SegmenterConfig = Record<
	'redemptionMs' | 'prerollMs' | 'maxPauseMs' | 'maxUtteranceMs' | 'turnWindowMs',
	number
>;

const msToSamples = (ms: number) => Math.round((ms * VOICE_SAMPLE_RATE) / 1000);
const samplesToMs = (n: number) => Math.round((n * 1000) / VOICE_SAMPLE_RATE);

function concat(frames: Float32Array[], length: number): Float32Array {
	const out = new Float32Array(length);
	let offset = 0;
	for (const f of frames) {
		out.set(f, offset);
		offset += f.length;
	}
	return out;
}

export class UtteranceSegmenter {
	private phase: SegmenterPhase = 'idle';
	private stopped = false;

	private preroll: Float32Array[] = [];
	private prerollLength = 0;

	private id = '';
	private frames: Float32Array[] = [];
	private length = 0;
	private audioStartMs = 0;
	private speechStartMs = 0;
	private speechEndMs = 0;
	/** At least one speech segment has ended (not just started) — distinguishes a real utterance from a noise blip. */
	private hadSegment = false;
	private checks: TurnCheck[] = [];
	private pauseTimer: ReturnType<typeof setTimeout> | null = null;

	/** Whether the voice detector is mid-segment right now. */
	private vadSpeaking = false;
	/** Bumped per utterance and per speech (re)start, so a Smart Turn answer can tell whether it's still about the current pause. */
	private utteranceSeq = 0;
	private speechSeq = 0;

	constructor(
		private readonly deps: SegmenterDeps,
		private readonly config: SegmenterConfig = CAPTURE_CONFIG
	) {}

	get currentPhase(): SegmenterPhase {
		return this.phase;
	}

	/** Every audio frame, speech or not, in order. */
	frame(frame: Float32Array): void {
		if (this.stopped) return;
		const copy = frame.slice(); // the detector may reuse its buffers

		if (this.phase === 'idle') {
			this.preroll.push(copy);
			this.prerollLength += copy.length;
			const max = msToSamples(this.config.prerollMs);
			while (this.preroll.length > 1 && this.prerollLength - this.preroll[0].length >= max) {
				this.prerollLength -= this.preroll.shift()!.length;
			}
			return;
		}

		this.frames.push(copy);
		this.length += copy.length;
		if (this.length >= msToSamples(this.config.maxUtteranceMs)) {
			this.close('max_length');
			// Still talking — carry straight on into a new utterance rather than drop the rest.
			if (this.vadSpeaking) this.begin();
		}
	}

	speechStart(): void {
		if (this.stopped) return;
		this.vadSpeaking = true;
		this.speechSeq++;
		if (this.phase === 'idle') {
			this.begin();
			return;
		}
		// Speaking again within the pause — same utterance.
		this.clearPauseTimer();
		this.setPhase('speaking');
	}

	speechEnd(): void {
		if (this.stopped) return;
		this.vadSpeaking = false;
		if (this.phase === 'idle') return;
		this.hadSegment = true;
		// The detector only reports the end after redemptionMs of silence.
		this.speechEndMs = this.deps.now() - this.config.redemptionMs;
		this.awaitTurnEnd();
	}

	/** The detector heard a start but it was too short to be speech. */
	misfire(): void {
		if (this.stopped) return;
		this.vadSpeaking = false;
		if (this.phase === 'idle') return;
		if (!this.hadSegment) {
			// Noise on its own — nothing worth keeping.
			this.reset();
			return;
		}
		// A blip of noise inside a pause: back to waiting for the turn to end.
		this.awaitTurnEnd();
	}

	/** Ends capture, keeping whatever was being said. */
	stop(): void {
		if (this.stopped) return;
		if (this.phase !== 'idle' && (this.hadSegment || this.vadSpeaking)) this.close('stopped');
		else this.reset();
		this.stopped = true;
	}

	private begin(): void {
		const t = this.deps.now();
		this.id = this.deps.newId();
		this.utteranceSeq++;
		this.frames = this.preroll;
		this.length = this.prerollLength;
		this.preroll = [];
		this.prerollLength = 0;
		this.audioStartMs = t - samplesToMs(this.length);
		this.speechStartMs = t;
		this.speechEndMs = t;
		this.hadSegment = false;
		this.checks = [];
		this.setPhase('speaking');
	}

	private awaitTurnEnd(): void {
		this.setPhase('pending');
		this.armPauseTimer();
		void this.runTurnCheck();
	}

	private async runTurnCheck(): Promise<void> {
		const utterance = this.utteranceSeq;
		const speech = this.speechSeq;
		const audio = concat(this.frames, this.length);
		const window = audio.subarray(Math.max(0, audio.length - msToSamples(this.config.turnWindowMs)));
		const atMs = samplesToMs(audio.length);
		const sentAt = this.deps.now();

		let check: TurnCheck;
		try {
			const result = await this.deps.checkTurn(window);
			check = {
				atMs,
				latencyMs: Math.max(0, this.deps.now() - sentAt),
				probability: result.probability,
				isComplete: result.isComplete
			};
		} catch (err) {
			check = {
				atMs,
				latencyMs: Math.max(0, this.deps.now() - sentAt),
				error: (err instanceof Error ? err.message : String(err)).slice(0, 500)
			};
		}

		// The utterance closed (pause limit, stop) before the answer arrived.
		if (utterance !== this.utteranceSeq || this.phase === 'idle') return;

		const current = speech === this.speechSeq && this.phase === 'pending';
		if (!current) check.superseded = true;
		this.checks.push(check);
		if (current && check.isComplete) this.close('smart_turn');
	}

	private armPauseTimer(): void {
		this.clearPauseTimer();
		const utterance = this.utteranceSeq;
		// The detector has already waited redemptionMs before reporting the end.
		const wait = Math.max(0, this.config.maxPauseMs - this.config.redemptionMs);
		this.pauseTimer = setTimeout(() => {
			this.pauseTimer = null;
			if (utterance === this.utteranceSeq && this.phase === 'pending') this.close('silence_timeout');
		}, wait);
	}

	private clearPauseTimer(): void {
		if (this.pauseTimer) clearTimeout(this.pauseTimer);
		this.pauseTimer = null;
	}

	private close(reason: CloseReason): void {
		const t = this.deps.now();
		const utterance: CapturedUtterance = {
			id: this.id,
			samples: concat(this.frames, this.length),
			sampleRate: VOICE_SAMPLE_RATE,
			audioStartedAt: new Date(this.audioStartMs).toISOString(),
			speechStartedAt: new Date(this.speechStartMs).toISOString(),
			// Closed mid-speech (length cap, stop): speech ran right up to now.
			speechEndedAt: new Date(this.phase === 'speaking' ? t : this.speechEndMs).toISOString(),
			closedAt: new Date(t).toISOString(),
			closeReason: reason,
			turnChecks: this.checks
		};
		this.reset();
		this.deps.onUtterance(utterance);
	}

	private reset(): void {
		this.clearPauseTimer();
		this.frames = [];
		this.length = 0;
		this.hadSegment = false;
		this.checks = [];
		this.setPhase('idle');
	}

	private setPhase(phase: SegmenterPhase): void {
		if (phase === this.phase) return;
		this.phase = phase;
		this.deps.onPhase?.(phase);
	}
}
