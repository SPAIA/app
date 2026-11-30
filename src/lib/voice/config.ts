import { z } from 'zod';

export const VOICE_SAMPLE_RATE = 16000;

/**
 * Every knob in the capture pipeline, in one place. A copy is stored with
 * each utterance (voice_utterances.capture_config) so recordings made under
 * different settings can be told apart when evaluating.
 */
export const CAPTURE_CONFIG = {
	vadModel: 'silero-v5',
	/** Silero speech probability needed to count a frame as speech. Higher than vad-web's 0.3 default: outdoors, wind and traffic trip it too easily. */
	positiveSpeechThreshold: 0.5,
	negativeSpeechThreshold: 0.35,
	/** Silence before the voice detector reports "speech ended" — the pause that triggers a Smart Turn check. */
	redemptionMs: 250,
	/** Shorter than this and a burst of "speech" is treated as noise. A bare "bee" is ~300 ms. */
	minSpeechMs: 200,
	/** Audio kept from just before speech was detected, so the first syllable isn't clipped. */
	prerollMs: 500,
	/** Longest pause before an utterance is closed even if Smart Turn says the person isn't finished. */
	maxPauseMs: 2500,
	/** Hard cap on one utterance, so a running commentary still gets uploaded in pieces. */
	maxUtteranceMs: 20000,
	/** How much of the end of the utterance Smart Turn is shown. */
	turnWindowMs: 8000,
	turnModel: '@cf/pipecat-ai/smart-turn-v2',
	browserAudio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
} as const;

export const CLOSE_REASONS = ['smart_turn', 'silence_timeout', 'max_length', 'stopped'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

export const TurnCheckSchema = z.object({
	/** Length of utterance audio (ms from the start of the recording) the check was made on. */
	atMs: z.number().int().nonnegative(),
	latencyMs: z.number().int().nonnegative(),
	probability: z.number().min(0).max(1).optional(),
	isComplete: z.boolean().optional(),
	error: z.string().max(500).optional(),
	/** Speech resumed before the answer came back, so it was recorded but not acted on. A "complete" here is a split Smart Turn would have made. */
	superseded: z.boolean().optional()
});
export type TurnCheck = z.infer<typeof TurnCheckSchema>;

/** Metadata sent alongside each utterance's WAV to POST /api/voice/utterances. */
export const UtteranceUploadSchema = z.object({
	id: z.uuid(),
	sessionId: z.string().min(1),
	writeToken: z.string().min(16),
	audioStartedAt: z.iso.datetime(),
	speechStartedAt: z.iso.datetime(),
	speechEndedAt: z.iso.datetime(),
	closedAt: z.iso.datetime(),
	closeReason: z.enum(CLOSE_REASONS),
	turnChecks: z.array(TurnCheckSchema).max(100),
	captureConfig: z.record(z.string(), z.unknown()),
	language: z.string().max(10).nullable(),
	consentedAt: z.iso.datetime()
});
export type UtteranceUpload = z.infer<typeof UtteranceUploadSchema>;
