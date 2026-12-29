/**
 * realDicomJpegDecoder.ts — Декодирование JPEG Lossless (1.2.840.10008.1.2.4.70) (Мандат 8b).
 */

import { Decoder } from "jpeg-lossless-decoder-js";
import { clientLogger } from "../../../services/logging/clientLogger";

export interface JpegLosslessDecodeOptions {
	readonly bitsAllocated?: number | undefined;
}

export type JpegLosslessDecodeResult =
	| { readonly ok: true; readonly pixels: Uint16Array }
	| { readonly ok: false; readonly errorRu: string };

type JpegPreflightResult =
	| {
			readonly kind: "sof3";
			readonly precision: number;
			readonly height: number;
			readonly width: number;
			readonly numComp: number;
	  }
	| { readonly kind: "non_lossless_sof"; readonly marker: number }
	| { readonly kind: "restart_marker"; readonly marker: number }
	| { readonly kind: "unknown" };

function isNonLosslessSofMarker(marker: number): boolean {
	return (
		(marker >= 0xc0 && marker <= 0xc2) ||
		(marker >= 0xc5 && marker <= 0xc7) ||
		(marker >= 0xc9 && marker <= 0xcb) ||
		(marker >= 0xcd && marker <= 0xcf)
	);
}

function scanEntropySegmentForRestart(u8: Uint8Array, ecsStart: number, eoi: number): number | null {
	let pos = ecsStart;
	while (pos + 1 < eoi) {
		if (u8[pos] !== 0xff) {
			pos++;
			continue;
		}
		while (pos < eoi && u8[pos] === 0xff) {
			pos++;
		}
		if (pos >= eoi) break;
		const next = u8[pos] ?? 0;
		if (next === 0x00) {
			pos++;
			continue;
		}
		if (next >= 0xd0 && next <= 0xd7) {
			return next;
		}
		if (next === 0xd9) {
			break;
		}
		pos++;
	}
	return null;
}

function inspectJpegLosslessHeader(u8: Uint8Array, soi: number, eoi: number): JpegPreflightResult {
	let pos = soi + 2;
	let sof3: Exclude<JpegPreflightResult, { kind: "non_lossless_sof" } | { kind: "restart_marker" } | { kind: "unknown" }> | null = null;
	while (pos + 1 < eoi) {
		if (u8[pos] !== 0xff) {
			break;
		}
		while (pos < eoi && u8[pos] === 0xff) {
			pos++;
		}
		if (pos >= eoi) {
			break;
		}
		const marker = u8[pos] ?? 0;
		pos++;
		if (marker === 0x00 || marker === 0x01 || marker === 0xd8) {
			continue;
		}
		if (marker >= 0xd0 && marker <= 0xd7) {
			return { kind: "restart_marker", marker };
		}
		if (marker === 0xd9) {
			break;
		}
		if (pos + 2 > eoi) {
			break;
		}
		const segLen = ((u8[pos] ?? 0) << 8) | (u8[pos + 1] ?? 0);
		if (segLen < 2 || pos + segLen > eoi) {
			break;
		}
		if (marker === 0xda) {
			const rst = scanEntropySegmentForRestart(u8, pos + segLen, eoi);
			if (rst !== null) {
				return { kind: "restart_marker", marker: rst };
			}
			break;
		}
		if (marker === 0xc3 && segLen >= 8) {
			const precision = u8[pos + 2] ?? 0;
			const height = ((u8[pos + 3] ?? 0) << 8) | (u8[pos + 4] ?? 0);
			const width = ((u8[pos + 5] ?? 0) << 8) | (u8[pos + 6] ?? 0);
			const numComp = u8[pos + 7] ?? 0;
			sof3 = { kind: "sof3", precision, height, width, numComp };
		} else if (isNonLosslessSofMarker(marker)) {
			return { kind: "non_lossless_sof", marker };
		}
		pos += segLen;
	}
	return sof3 ?? { kind: "unknown" };
}

/**
 * Safely converts decoder output into a Uint16Array honoring `byteOffset`, `byteLength`,
 * odd alignment, and 8-bit vs 16-bit sample width.
 */
export function convertDecodedJpegSamplesToUint16(
	decoded: ArrayBufferView | ArrayBuffer,
	bytesPerComponent: 1 | 2,
): Uint16Array {
	if (bytesPerComponent === 1) {
		const bytes =
			decoded instanceof ArrayBuffer
				? new Uint8Array(decoded)
				: new Uint8Array(decoded.buffer, decoded.byteOffset, decoded.byteLength);
		const pixels = new Uint16Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) {
			pixels[i] = bytes[i] ?? 0;
		}
		return pixels;
	}

	if (decoded instanceof Uint16Array) {
		return decoded;
	}

	const byteOffset = decoded instanceof ArrayBuffer ? 0 : decoded.byteOffset;
	const byteLength = decoded.byteLength;
	const rawBuffer = decoded instanceof ArrayBuffer ? decoded : decoded.buffer;
	// Check for un-normalized byteLength oddness explicitly before constructing view
	if (byteLength % 2 !== 0) {
		throw new RangeError(`Нечётная длина буфера 16-битного кадра JPEG Lossless: ${byteLength}.`);
	}
	if (byteOffset % 2 === 0) {
		return new Uint16Array(rawBuffer, byteOffset, byteLength >> 1);
	}
	const aligned = new Uint8Array(byteLength);
	aligned.set(new Uint8Array(rawBuffer, byteOffset, byteLength));
	return new Uint16Array(aligned.buffer);
}

export function decodeJpegLosslessSliceDetailed(
	buffer: ArrayBuffer,
	startOffset = 0,
	options?: JpegLosslessDecodeOptions | undefined,
): JpegLosslessDecodeResult {
	const u8 = new Uint8Array(buffer);
	if (u8.length < 4 || startOffset < 0 || startOffset >= u8.length - 1) {
		return { ok: false, errorRu: "Срез JPEG Lossless повреждён или пуст." };
	}
	let soi = -1;
	let eoi = -1;
	const maxSearch = Math.min(u8.length - 1, startOffset + 262144);
	for (let i = startOffset; i < maxSearch; i++) {
		if (u8[i] === 0xff && u8[i + 1] === 0xd8) {
			soi = i;
			break;
		}
	}
	if (soi === -1) {
		return { ok: false, errorRu: "В кадре JPEG Lossless не найден маркер начала потока." };
	}
	for (let i = u8.length - 2; i >= soi + 2; i--) {
		if (u8[i] === 0xff && u8[i + 1] === 0xd9) {
			eoi = i + 2;
			break;
		}
	}
	if (eoi === -1 || eoi <= soi) {
		return { ok: false, errorRu: "В кадре JPEG Lossless не найден маркер завершения потока." };
	}
	const header = inspectJpegLosslessHeader(u8, soi, eoi);
	if (header.kind === "restart_marker") {
		return {
			ok: false,
			errorRu: "JPEG с маркерами перезапуска пока не поддерживается — переэкспортируйте исследование без сжатия.",
		};
	}
	if (header.kind === "non_lossless_sof") {
		return {
			ok: false,
			errorRu: "Этот файл использует сжатие с потерями вместо JPEG Lossless.",
		};
	}
	if (header.kind === "sof3" && header.numComp !== 1) {
		return {
			ok: false,
			errorRu: "Цветной кадр JPEG Lossless пока не поддерживается — нужен одноканальный снимок.",
		};
	}
	const bitsAllocated = options?.bitsAllocated;
	const bytesPerComponent: 1 | 2 =
		bitsAllocated !== undefined && Number.isFinite(bitsAllocated) && bitsAllocated > 0
			? bitsAllocated <= 8
				? 1
				: header.kind === "sof3" && header.precision > 0 && header.precision <= 8
					? 1
					: 2
			: header.kind === "sof3" && header.precision > 0 && header.precision <= 8
				? 1
				: 2;
	try {
		const dec = new Decoder();
		const subBuf = u8.subarray(soi, eoi);
		const arrBuf = subBuf.buffer.slice(subBuf.byteOffset, subBuf.byteOffset + subBuf.byteLength);
		const decoded = dec.decode(arrBuf, 0, arrBuf.byteLength, bytesPerComponent);
		const pixels = convertDecodedJpegSamplesToUint16(decoded, bytesPerComponent);
		return { ok: true, pixels };
	} catch (err: unknown) {
		clientLogger.warn("[realDicomJpegDecoder] Failed to decode JPEG Lossless slice", err, {
			module: "realDicomJpegDecoder",
		});
		return { ok: false, errorRu: "Не удалось декодировать сжатый кадр JPEG Lossless." };
	}
}

export function decodeJpegLosslessSliceBuffer(buffer: ArrayBuffer): Uint16Array | null {
	const result = decodeJpegLosslessSliceDetailed(buffer);
	return result.ok ? result.pixels : null;
}
