import type { MicVAD } from '@ricky0123/vad-web';
import { now } from '$lib/time';
import { CAPTURE_CONFIG } from './config';
import { UtteranceSegmenter, type CapturedUtterance, type SegmenterPhase, type TurnResult } from './segmenter';
import { encodeWav } from './wav';

/** Where scripts/copy-vad-assets.mjs puts the voice detector's model, worklet and ONNX runtime. Self-hosted so no third-party CDN sees the request. */
const VAD_ASSET_PATH = '/vad/';

export interface SessionAuth {
	sessionId: string;
	writeToken: string;
}

export interface VoiceCaptureHandle {
	stop(): Promise<void>;
}

/** Asks the server's Smart Turn endpoint whether the speaker has finished. Times out fast: the pause limit takes over anyway. */
async function checkTurn(samples: Float32Array, auth: SessionAuth): Promise<TurnResult> {
	const res = await fetch('/api/voice/turn', {
		method: 'POST',
		headers: { 'Content-Type': 'audio/wav', 'X-Session-Id': auth.sessionId, 'X-Write-Token': auth.writeToken },
		body: encodeWav(samples),
		signal: AbortSignal.timeout(CAPTURE_CONFIG.maxPauseMs)
	});
	if (!res.ok) throw new Error(`turn check ${res.status}`);
	return (await res.json()) as TurnResult;
}

/**
 * Opens the microphone and starts turning speech into utterances. Resolves
 * once the microphone is live; rejects if permission is refused or the voice
 * detector fails to load.
 *
 * Call it straight from the tap handler: the AudioContext is created before
 * the first await, while the browser still counts it as user-initiated —
 * iOS Safari otherwise leaves it suspended and no audio ever arrives.
 */
export async function startVoiceCapture(opts: {
	getAuth: () => SessionAuth | null;
	onUtterance: (utterance: CapturedUtterance) => void;
	onPhase: (phase: SegmenterPhase) => void;
}): Promise<VoiceCaptureHandle> {
	const audioContext = new AudioContext();
	void audioContext.resume();

	const segmenter = new UtteranceSegmenter({
		now,
		newId: () => crypto.randomUUID(),
		checkTurn: (samples) => {
			const auth = opts.getAuth();
			return auth ? checkTurn(samples, auth) : Promise.reject(new Error('no session'));
		},
		onUtterance: opts.onUtterance,
		onPhase: opts.onPhase
	});

	let vad: MicVAD | null = null;
	try {
		// Loaded on demand: the detector pulls in onnxruntime-web, which only voice testers need.
		const { MicVAD } = await import('@ricky0123/vad-web');
		vad = await MicVAD.new({
			model: 'v5',
			audioContext,
			baseAssetPath: VAD_ASSET_PATH,
			onnxWASMBasePath: VAD_ASSET_PATH,
			positiveSpeechThreshold: CAPTURE_CONFIG.positiveSpeechThreshold,
			negativeSpeechThreshold: CAPTURE_CONFIG.negativeSpeechThreshold,
			redemptionMs: CAPTURE_CONFIG.redemptionMs,
			minSpeechMs: CAPTURE_CONFIG.minSpeechMs,
			// The segmenter keeps its own pre-roll; this only affects the detector's own (unused) speech buffer.
			preSpeechPadMs: CAPTURE_CONFIG.prerollMs,
			submitUserSpeechOnPause: false,
			startOnLoad: false,
			getStream: () =>
				navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, ...CAPTURE_CONFIG.browserAudio } }),
			onFrameProcessed: (_probabilities, frame) => segmenter.frame(frame),
			onSpeechStart: () => segmenter.speechStart(),
			onSpeechEnd: () => segmenter.speechEnd(),
			onVADMisfire: () => segmenter.misfire()
		});
		await vad.start();
	} catch (err) {
		segmenter.stop();
		await vad?.destroy().catch(() => {});
		await audioContext.close().catch(() => {});
		throw err;
	}

	const started = vad;
	return {
		async stop() {
			segmenter.stop();
			await started.destroy();
			// Passed in, so the detector leaves closing it to us.
			await audioContext.close().catch(() => {});
		}
	};
}
