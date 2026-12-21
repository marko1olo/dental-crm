/**
 * realDicomJpegDecoder.ts — Декодирование JPEG Lossless (1.2.840.10008.1.2.4.70) (Мандат 8b).
 */

import { Decoder } from "jpeg-lossless-decoder-js";
import { clientLogger } from "../../../services/logging/clientLogger";

export type JpegLosslessDecodeResult =
	| { readonly ok: true; readonly pixels: Uint16Array }
	| { readonly ok: false; readonly errorRu: string };

export function decodeJpegLosslessSliceDetailed(
	buffer: ArrayBuffer,
	startOffset = 0,
): JpegLosslessDecodeResult {
	const u8 = new Uint8Array(buffer);
	if (u8.length < 4 || startOffset < 0 || startOffset >= u8.length - 1) {
		return { ok: false, errorRu: "Срез JPEG Lossless повреждён или пуст." };
	}
	let soi = -1;
	let eoi = -1;
	const maxSearch = Math.min(u8.length - 1, startOffset + 65536);
	for (let i = startOffset; i < maxSearch; i++) {
		if (u8[i] === 0xff && u8[i + 1] === 0xd8) {
			soi = i;
			break;
		}
	}
	if (soi === -1) {
		return { ok: false, errorRu: "В кадре JPEG Lossless не найден маркер начала потока." };
	}
	const minEoiSearch = Math.max(soi + 2, u8.length - 8192);
	for (let i = u8.length - 2; i >= minEoiSearch; i--) {
		if (u8[i] === 0xff && u8[i + 1] === 0xd9) {
			eoi = i + 2;
			break;
		}
	}
	if (eoi === -1 || eoi <= soi) {
		return { ok: false, errorRu: "В кадре JPEG Lossless не найден маркер завершения потока." };
	}
	try {
		const dec = new Decoder();
		const subBuf = u8.subarray(soi, eoi);
		const arrBuf = subBuf.buffer.slice(subBuf.byteOffset, subBuf.byteOffset + subBuf.byteLength);
		const decoded = dec.decode(arrBuf, 0, arrBuf.byteLength, 2);
		const pixels = decoded instanceof Uint16Array ? decoded : new Uint16Array(decoded.buffer);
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
