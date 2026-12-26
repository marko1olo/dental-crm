/**
 * pcmWavEncoder.ts — Pure TypeScript L16 PCM -> RIFF/WAVE encoder for clinical TTS.
 * Engineering ports from 05_DVACHBOT_CYBERCHAD_TTS.md:
 *   1. Odd-byte guard (`byteLength % 2 === 1` drops trailing stray byte so Int16 framing never breaks).
 *   2. Sample rate clamping into `[8000, 96000]` Hz (default `24000` Hz for Gemini TTS).
 *   3. `15 ms` linear tail fade-out + `60 ms` silence pad so audio hardware / Bluetooth headsets
 *      never clip the last syllable or emit an end-of-stream pop.
 */

export const MIN_TTS_SAMPLE_RATE = 8000;
export const MAX_TTS_SAMPLE_RATE = 96000;
export const DEFAULT_TTS_SAMPLE_RATE = 24000;
export const DEFAULT_TTS_FADEOUT_MS = 15;
export const DEFAULT_TTS_SILENCE_PAD_MS = 60;
export const WAV_HEADER_BYTES = 44;

export interface PcmWavEncodeOptions {
	readonly sampleRate?: number | undefined;
	readonly fadeOutMs?: number | undefined;
	readonly silencePadMs?: number | undefined;
}

export function clampTtsSampleRate(sampleRate?: number | undefined): number {
	if (typeof sampleRate !== "number" || !Number.isFinite(sampleRate)) {
		return DEFAULT_TTS_SAMPLE_RATE;
	}
	const rounded = Math.round(sampleRate);
	if (rounded < MIN_TTS_SAMPLE_RATE || rounded > MAX_TTS_SAMPLE_RATE) {
		return DEFAULT_TTS_SAMPLE_RATE;
	}
	return rounded;
}

export function parsePcmSampleRateFromMime(mimeType?: string | undefined): number {
	if (!mimeType) return DEFAULT_TTS_SAMPLE_RATE;
	const match = /rate\s*=\s*(\d+)/i.exec(mimeType);
	if (!match?.[1]) return DEFAULT_TTS_SAMPLE_RATE;
	const parsed = Number.parseInt(match[1], 10);
	return clampTtsSampleRate(parsed);
}

export function isValidRiffWavBuffer(data: Buffer | Uint8Array): boolean {
	if (!data || data.byteLength < WAV_HEADER_BYTES) return false;
	const buf = Buffer.isBuffer(data)
		? data
		: Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	return (
		buf.subarray(0, 4).toString("ascii") === "RIFF" &&
		buf.subarray(8, 12).toString("ascii") === "WAVE"
	);
}

/**
 * Encodes raw signed 16-bit little-endian mono PCM (`audio/L16`) into a complete
 * RIFF/WAVE Buffer with odd-byte protection, smooth linear fade-out, and trailing silence pad.
 */
export function encodeL16PcmToWav(
	pcmInput: Buffer | Uint8Array,
	optionsOrSampleRate?: number | PcmWavEncodeOptions | undefined,
): Buffer {
	const options: PcmWavEncodeOptions =
		typeof optionsOrSampleRate === "number"
			? { sampleRate: optionsOrSampleRate }
			: (optionsOrSampleRate ?? {});

	const sampleRate = clampTtsSampleRate(options.sampleRate);
	const fadeOutMs =
		typeof options.fadeOutMs === "number" && Number.isFinite(options.fadeOutMs)
			? Math.max(0, Math.min(200, options.fadeOutMs))
			: DEFAULT_TTS_FADEOUT_MS;
	const silencePadMs =
		typeof options.silencePadMs === "number" && Number.isFinite(options.silencePadMs)
			? Math.max(0, Math.min(500, options.silencePadMs))
			: DEFAULT_TTS_SILENCE_PAD_MS;

	const rawBuf = Buffer.isBuffer(pcmInput)
		? pcmInput
		: Buffer.from(pcmInput.buffer, pcmInput.byteOffset, pcmInput.byteLength);

	// Odd-byte guard: drop trailing incomplete byte if byteLength is odd
	const evenByteLength = rawBuf.byteLength - (rawBuf.byteLength % 2);
	if (evenByteLength < 2) {
		throw new RangeError("PCM buffer must contain at least one 16-bit sample.");
	}

	const inputSampleCount = evenByteLength / 2;
	const fadeSampleCount = Math.min(
		inputSampleCount,
		Math.round((sampleRate * fadeOutMs) / 1000),
	);
	const padSampleCount = Math.round((sampleRate * silencePadMs) / 1000);
	const totalSamples = inputSampleCount + padSampleCount;
	const dataByteLength = totalSamples * 2;
	const wavBuffer = Buffer.alloc(WAV_HEADER_BYTES + dataByteLength);

	// RIFF chunk descriptor
	wavBuffer.write("RIFF", 0, "ascii");
	wavBuffer.writeUInt32LE(36 + dataByteLength, 4);
	wavBuffer.write("WAVE", 8, "ascii");

	// fmt sub-chunk (PCM mono 16-bit)
	wavBuffer.write("fmt ", 12, "ascii");
	wavBuffer.writeUInt32LE(16, 16); // Subchunk1Size = 16 for PCM
	wavBuffer.writeUInt16LE(1, 20); // AudioFormat = 1 (Linear PCM)
	wavBuffer.writeUInt16LE(1, 22); // NumChannels = 1 (Mono)
	wavBuffer.writeUInt32LE(sampleRate, 24);
	wavBuffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate = SampleRate * 1 * 2
	wavBuffer.writeUInt16LE(2, 32); // BlockAlign = 1 * 2
	wavBuffer.writeUInt16LE(16, 34); // BitsPerSample = 16

	// data sub-chunk
	wavBuffer.write("data", 36, "ascii");
	wavBuffer.writeUInt32LE(dataByteLength, 40);

	// Copy PCM samples (Buffer.alloc already zero-fills trailing silence pad)
	rawBuf.copy(wavBuffer, WAV_HEADER_BYTES, 0, evenByteLength);

	// Apply smooth linear fade-out on the last fadeSampleCount samples (1.0 -> 0.0)
	if (fadeSampleCount > 1) {
		const fadeStartIndex = inputSampleCount - fadeSampleCount;
		const denom = fadeSampleCount - 1;
		for (let i = 0; i < fadeSampleCount; i += 1) {
			const sampleIndex = fadeStartIndex + i;
			const byteOffset = WAV_HEADER_BYTES + sampleIndex * 2;
			const sample = wavBuffer.readInt16LE(byteOffset);
			const gain = (denom - i) / denom;
			const faded = Math.max(-32768, Math.min(32767, Math.round(sample * gain)));
			wavBuffer.writeInt16LE(faded, byteOffset);
		}
	} else if (fadeSampleCount === 1) {
		const byteOffset = WAV_HEADER_BYTES + (inputSampleCount - 1) * 2;
		wavBuffer.writeInt16LE(0, byteOffset);
	}

	return wavBuffer;
}
