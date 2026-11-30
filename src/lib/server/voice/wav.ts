/**
 * Reads the WAV files the voice capture uploads: 16-bit PCM, mono, 16 kHz
 * (see $lib/voice/wav). Anything else is rejected rather than guessed at,
 * since both Smart Turn and the stored recordings assume that format.
 */
export const VOICE_SAMPLE_RATE = 16000;

export interface ParsedWav {
	sampleRate: number;
	samples: Float32Array;
	durationMs: number;
}

export class InvalidWavError extends Error {}

export function parseWav(buffer: ArrayBuffer): ParsedWav {
	const bytes = new Uint8Array(buffer);
	const view = new DataView(buffer);
	const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

	if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new InvalidWavError('Not a WAV file');

	let format: { audioFormat: number; channels: number; sampleRate: number; bitsPerSample: number } | null = null;
	let offset = 12;
	while (offset + 8 <= bytes.length) {
		const id = tag(offset);
		const size = view.getUint32(offset + 4, true);
		const body = offset + 8;
		if (id === 'fmt ') {
			format = {
				audioFormat: view.getUint16(body, true),
				channels: view.getUint16(body + 2, true),
				sampleRate: view.getUint32(body + 4, true),
				bitsPerSample: view.getUint16(body + 14, true)
			};
		} else if (id === 'data') {
			if (!format) throw new InvalidWavError('data chunk before fmt chunk');
			if (format.audioFormat !== 1 || format.bitsPerSample !== 16 || format.channels !== 1) {
				throw new InvalidWavError('Expected 16-bit PCM mono');
			}
			if (format.sampleRate !== VOICE_SAMPLE_RATE) throw new InvalidWavError(`Expected ${VOICE_SAMPLE_RATE} Hz`);
			const length = Math.min(size, bytes.length - body);
			const count = Math.floor(length / 2);
			const samples = new Float32Array(count);
			for (let i = 0; i < count; i++) samples[i] = view.getInt16(body + i * 2, true) / 32768;
			return { sampleRate: format.sampleRate, samples, durationMs: Math.round((count / format.sampleRate) * 1000) };
		}
		offset = body + size + (size % 2);
	}
	throw new InvalidWavError('No data chunk');
}
