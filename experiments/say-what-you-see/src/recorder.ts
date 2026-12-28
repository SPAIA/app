// Records one answer at a time and hands it over as the 16 kHz mono WAV the
// Worker expects. The microphone uses the same settings as the SPAIA app's
// voice counts, so recordings are comparable.

const RATE = 16000;

export class Recorder {
	private media: MediaRecorder | null = null;
	private meter: Uint8Array<ArrayBuffer>;

	private constructor(
		private stream: MediaStream,
		private ctx: AudioContext,
		private analyser: AnalyserNode
	) {
		this.meter = new Uint8Array(analyser.fftSize);
	}

	/** Asks for the microphone. Call from a tap: iOS only starts audio then. */
	static async open(): Promise<Recorder> {
		const ctx = new AudioContext();
		void ctx.resume();
		const stream = await navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
		});
		const analyser = ctx.createAnalyser();
		analyser.fftSize = 1024;
		ctx.createMediaStreamSource(stream).connect(analyser);
		return new Recorder(stream, ctx, analyser);
	}

	/** Loudness right now, 0 to 1. */
	level(): number {
		this.analyser.getByteTimeDomainData(this.meter);
		let sum = 0;
		for (const v of this.meter) sum += ((v - 128) / 128) ** 2;
		return Math.min(1, Math.sqrt(sum / this.meter.length) * 5);
	}

	/** Resolves once sound is really being recorded. */
	start(): Promise<void> {
		void this.ctx.resume();
		const media = new MediaRecorder(this.stream);
		this.media = media;
		return new Promise((resolve, reject) => {
			media.onstart = () => resolve();
			// Chrome reports the start with the first sound; don't leave the button stuck if that's slow.
			setTimeout(resolve, 1000);
			media.onerror = () => reject(new Error('Recording failed'));
			media.start();
		});
	}

	async stop(): Promise<{ wav: Blob; peak: number }> {
		const media = this.media!;
		// People tap stop on the last syllable.
		await new Promise((r) => setTimeout(r, 250));
		const blob = await new Promise<Blob>((resolve) => {
			const chunks: Blob[] = [];
			media.ondataavailable = (e) => chunks.push(e.data);
			media.onstop = () => resolve(new Blob(chunks, { type: media.mimeType }));
			media.stop();
		});
		const decoded = await this.ctx.decodeAudioData(await blob.arrayBuffer());
		const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * RATE)), RATE);
		const source = offline.createBufferSource();
		source.buffer = decoded;
		source.connect(offline.destination);
		source.start();
		const samples = (await offline.startRendering()).getChannelData(0);
		let peak = 0;
		for (const s of samples) peak = Math.max(peak, Math.abs(s));
		return { wav: encodeWav(samples), peak };
	}

	close() {
		this.stream.getTracks().forEach((t) => t.stop());
		void this.ctx.close();
	}
}

/** Same format as the app's src/lib/voice/wav.ts, which would bring its zod schemas along. */
function encodeWav(samples: Float32Array): Blob {
	const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
	const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
	tag(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	tag(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, RATE, true);
	view.setUint32(28, RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	tag(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
	return new Blob([view.buffer as ArrayBuffer], { type: 'audio/wav' });
}
