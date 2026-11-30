import { VOICE_SAMPLE_RATE } from './config';

/** 16-bit PCM mono WAV — the format the server expects (see $lib/server/voice/wav). */
export function encodeWav(samples: Float32Array, sampleRate = VOICE_SAMPLE_RATE): Blob {
	const buffer = new ArrayBuffer(44 + samples.length * 2);
	const view = new DataView(buffer);
	const writeTag = (offset: number, tag: string) => {
		for (let i = 0; i < 4; i++) view.setUint8(offset + i, tag.charCodeAt(i));
	};

	writeTag(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	writeTag(8, 'WAVE');
	writeTag(12, 'fmt ');
	view.setUint32(16, 16, true); // fmt chunk size
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true); // byte rate
	view.setUint16(32, 2, true); // block align
	view.setUint16(34, 16, true); // bits per sample
	writeTag(36, 'data');
	view.setUint32(40, samples.length * 2, true);

	for (let i = 0; i < samples.length; i++) {
		const s = Math.max(-1, Math.min(1, samples[i]));
		view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
	}
	return new Blob([buffer], { type: 'audio/wav' });
}
