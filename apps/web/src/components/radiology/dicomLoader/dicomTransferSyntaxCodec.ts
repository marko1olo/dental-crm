/**
 * dicomTransferSyntaxCodec.ts — SSOT-диспетчер трансфер-синтаксисов DICOM и RLE Lossless декодер.
 *
 * Поддержка:
 * - 1.2.840.10008.1.2 / 1.2.840.10008.1.2.1 (Implicit / Explicit VR Little Endian)
 * - 1.2.840.10008.1.2.2 (Explicit VR Big Endian)
 * - 1.2.840.10008.1.2.5 (RLE Lossless — DICOM PS3.5 Annex G PackBits)
 * - 1.2.840.10008.1.2.4.70 / .57 (JPEG Lossless)
 * - Честная диагностика неподдерживаемых синтаксисов (JPEG 2000, JPEG-LS, JPEG Baseline/Extended, Deflated)
 *   без молчаливого чёрного экрана.
 */

import {
	DICOM_TRANSFER_SYNTAX,
	findDicomMetaEndOffset,
	parseDicomSliceHeader,
} from "../dicomSliceHeaderParser";
import type { WasmCodecId, WasmCodecLoaderOverrides, WasmDecodedFrame } from "./dicomWasmCodecLoader";
import { decodeJpegLosslessSliceDetailed } from "./realDicomJpegDecoder";

const MAX_SLICE_VOXELS = 4096 * 4096; // 16.7M вокселей/срез (защита от OOM на 4 ГБ ПК)
const MAX_ENCAPSULATED_FRAME_BYTES = 64 * 1024 * 1024;
const RLE_HEADER_BYTES = 64;
const MAX_RLE_SEGMENTS = 15;

export interface UnsupportedTransferSyntaxDescriptor {
	readonly labelRu: string;
	readonly hintRu: string;
}

const UNSUPPORTED_SYNTAX_CATALOG: Readonly<Record<string, UnsupportedTransferSyntaxDescriptor>> = {
	[DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY]: {
		labelRu: "JPEG 2000",
		hintRu: "Снимок сжат в формате JPEG 2000 — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	[DICOM_TRANSFER_SYNTAX.JPEG_2000]: {
		labelRu: "JPEG 2000",
		hintRu: "Снимок сжат в формате JPEG 2000 — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	"1.2.840.10008.1.2.4.201": {
		labelRu: "HTJ2K (JPEG 2000)",
		hintRu: "Снимок сжат в формате JPEG 2000 — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	"1.2.840.10008.1.2.4.202": {
		labelRu: "HTJ2K (JPEG 2000)",
		hintRu: "Снимок сжат в формате JPEG 2000 — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	"1.2.840.10008.1.2.4.203": {
		labelRu: "HTJ2K (JPEG 2000)",
		hintRu: "Снимок сжат в формате JPEG 2000 — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	[DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS]: {
		labelRu: "JPEG-LS",
		hintRu: "Снимок сжат в формате JPEG-LS — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	"1.2.840.10008.1.2.4.81": {
		labelRu: "JPEG-LS",
		hintRu: "Снимок сжат в формате JPEG-LS — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	[DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1]: {
		labelRu: "JPEG (базовый)",
		hintRu: "Снимок сжат в формате JPEG — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	[DICOM_TRANSFER_SYNTAX.JPEG_EXTENDED_2_4]: {
		labelRu: "JPEG (расширенный)",
		hintRu: "Снимок сжат в формате JPEG — чтобы открыть его, подключите модуль декодирования или переэкспортируйте исследование без сжатия.",
	},
	[DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN]: {
		labelRu: "Deflated DICOM (сжатый поток)",
		hintRu: "Исследование сохранено в сжатом потоке Deflate — переэкспортируйте исследование без сжатия.",
	},
};

export type DicomSliceDecodeFailureCode =
	| "UNSUPPORTED_TRANSFER_SYNTAX"
	| "CORRUPT_PIXEL_DATA"
	| "WASM_CODEC_UNAVAILABLE";

export type DicomSliceDecodeFailure = {
	readonly ok: false;
	readonly code: DicomSliceDecodeFailureCode;
	readonly transferSyntaxUid: string;
	readonly labelRu: string;
	readonly hintRu: string;
};

export type DicomSliceDecodeSuccess = {
	readonly ok: true;
	readonly pixels: Int16Array | Uint16Array;
	readonly transferSyntaxUid: string;
};

export type DicomSliceDecodeResult = DicomSliceDecodeSuccess | DicomSliceDecodeFailure;

export class DicomTransferSyntaxError extends Error {
	public readonly code: DicomSliceDecodeFailureCode;
	public readonly transferSyntaxUid: string;
	public readonly labelRu: string;
	public readonly hintRu: string;

	constructor(failure: DicomSliceDecodeFailure) {
		super(failure.hintRu);
		this.name = "DicomTransferSyntaxError";
		this.code = failure.code;
		this.transferSyntaxUid = failure.transferSyntaxUid;
		this.labelRu = failure.labelRu;
		this.hintRu = failure.hintRu;
	}
}

export interface DecodeDicomSlicePixelDataParams {
	readonly buffer: ArrayBuffer;
	readonly rows: number;
	readonly cols: number;
	readonly bitsAllocated?: number | undefined;
	readonly pixelRepresentation?: number | undefined;
	readonly pixelDataByteOffset: number;
	readonly pixelDataByteLength?: number | undefined;
	readonly transferSyntaxUid?: string | undefined;
}

function makeFailure(
	code: DicomSliceDecodeFailureCode,
	transferSyntaxUid: string,
	labelRu: string,
	hintRu: string,
): DicomSliceDecodeFailure {
	return { ok: false, code, transferSyntaxUid, labelRu, hintRu };
}

function getUnsupportedSyntaxDescriptor(uid: string): UnsupportedTransferSyntaxDescriptor {
	return (
		UNSUPPORTED_SYNTAX_CATALOG[uid] ?? {
			labelRu: "Неподдерживаемое сжатие DICOM",
			hintRu: "Снимок использует неподдерживаемый формат сжатия — переэкспортируйте исследование без сжатия.",
		}
	);
}

/**
 * Извлекает байты первого кадра из инкапсулированного PixelData (DICOM PS3.5 Section A.4).
 * Поддерживает Basic Offset Table (FFFE,E000) + один/несколько фрагментов до (FFFE,E0DD).
 * Если поток не обёрнут в Item-теги (напрямую передан кадр с pixelDataByteOffset), возвращает его срез.
 */
export function extractEncapsulatedFirstFrame(
	buffer: ArrayBuffer,
	pixelDataByteOffset: number,
	pixelDataByteLength?: number,
): Uint8Array | null {
	const byteLength = buffer.byteLength;
	if (pixelDataByteOffset < 0 || pixelDataByteOffset >= byteLength) {
		return null;
	}
	const streamEnd =
		typeof pixelDataByteLength === "number" &&
		pixelDataByteLength > 0 &&
		pixelDataByteLength !== 0xffffffff &&
		pixelDataByteOffset + pixelDataByteLength <= byteLength
			? pixelDataByteOffset + pixelDataByteLength
			: byteLength;

	const remaining = streamEnd - pixelDataByteOffset;
	if (remaining < 8) {
		return null;
	}

	const view = new DataView(buffer);
	const firstGroup = view.getUint16(pixelDataByteOffset, true);
	const firstElem = view.getUint16(pixelDataByteOffset + 2, true);

	if (firstGroup !== 0xfffe || firstElem !== 0xe000) {
		// Не обёрнуто в Item (FFFE,E000) — возвращаем сырой поток PixelData в пределах лимита
		if (remaining > MAX_ENCAPSULATED_FRAME_BYTES) return null;
		return new Uint8Array(buffer, pixelDataByteOffset, remaining);
	}

	// Item 0: Basic Offset Table (BOT)
	const botLen = view.getUint32(pixelDataByteOffset + 4, true);
	let cursor = pixelDataByteOffset + 8;
	if (botLen > streamEnd - cursor) {
		return null;
	}

	let secondFrameRelOffset = Number.POSITIVE_INFINITY;
	if (botLen >= 8) {
		const candidate = view.getUint32(cursor + 4, true);
		if (candidate > 0) {
			secondFrameRelOffset = candidate;
		}
	}
	cursor += botLen;
	const firstFragmentBase = cursor;

	const fragments: Uint8Array[] = [];
	let totalBytes = 0;

	while (cursor + 8 <= streamEnd) {
		if (cursor - firstFragmentBase >= secondFrameRelOffset) {
			break;
		}
		const itemGroup = view.getUint16(cursor, true);
		const itemElem = view.getUint16(cursor + 2, true);
		const itemLen = view.getUint32(cursor + 4, true);
		cursor += 8;

		if (itemGroup === 0xfffe && itemElem === 0xe0dd) {
			// Sequence Delimitation Item
			break;
		}
		if (itemGroup !== 0xfffe || itemElem !== 0xe000) {
			return null;
		}
		if (itemLen > streamEnd - cursor) {
			return null;
		}
		if (totalBytes + itemLen > MAX_ENCAPSULATED_FRAME_BYTES) {
			return null;
		}
		if (itemLen > 0) {
			fragments.push(new Uint8Array(buffer, cursor, itemLen));
			totalBytes += itemLen;
		}
		cursor += itemLen;
	}

	if (fragments.length === 0) return null;
	if (fragments.length === 1) return fragments[0] ?? null;

	const merged = new Uint8Array(totalBytes);
	let outOff = 0;
	for (const frag of fragments) {
		merged.set(frag, outOff);
		outOff += frag.byteLength;
	}
	return merged;
}

/**
 * Декодирует один кадр DICOM RLE Lossless (1.2.840.10008.1.2.5) по стандарту DICOM PS3.5 Annex G.
 * Для 16-bit монохромных кадров: Сегмент 0 = старший байт (MSB), Сегмент 1 = младший байт (LSB).
 */
export function decodeRleLosslessFrame(
	frameBytes: Uint8Array,
	rows: number,
	cols: number,
	bitsAllocated = 16,
	pixelRepresentation = 0,
): DicomSliceDecodeResult {
	const transferSyntaxUid = DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS;
	if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows <= 0 || cols <= 0) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			transferSyntaxUid,
			"RLE Lossless",
			"Некорректные размеры матрицы кадра КЛКТ.",
		);
	}
	const pixelCount = rows * cols;
	if (pixelCount > MAX_SLICE_VOXELS) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			transferSyntaxUid,
			"RLE Lossless",
			"Размер среза превышает допустимый предел памяти рабочей станции.",
		);
	}

	if (frameBytes.byteLength < RLE_HEADER_BYTES) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			transferSyntaxUid,
			"RLE Lossless",
			"Повреждён или обрезан заголовок RLE-среза КЛКТ.",
		);
	}

	const headerView = new DataView(frameBytes.buffer, frameBytes.byteOffset, RLE_HEADER_BYTES);
	const numSegments = headerView.getUint32(0, true);
	const expectedSegments = bitsAllocated <= 8 ? 1 : 2;

	if (numSegments < 1 || numSegments > MAX_RLE_SEGMENTS || numSegments !== expectedSegments) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			transferSyntaxUid,
			"RLE Lossless",
			`Некорректное число RLE-сегментов (${numSegments}) для формата ${bitsAllocated} бит.`,
		);
	}

	const offsets: number[] = new Array<number>(numSegments);
	for (let s = 0; s < numSegments; s++) {
		const offset = headerView.getUint32((s + 1) * 4, true);
		if (offset < RLE_HEADER_BYTES || offset >= frameBytes.byteLength) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				transferSyntaxUid,
				"RLE Lossless",
				"Смещение RLE-сегмента выходит за границы кадра DICOM.",
			);
		}
		if (s > 0 && offset < (offsets[s - 1] ?? 0)) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				transferSyntaxUid,
				"RLE Lossless",
				"Нарушен порядок смещений RLE-сегментов в кадре DICOM.",
			);
		}
		offsets[s] = offset;
	}

	const outBuffer = new ArrayBuffer(pixelCount * 2);
	const outU16 = new Uint16Array(outBuffer);

	for (let s = 0; s < numSegments; s++) {
		const segStart = offsets[s] ?? frameBytes.byteLength;
		const segEnd = s + 1 < numSegments ? (offsets[s + 1] ?? frameBytes.byteLength) : frameBytes.byteLength;
		const isMsbSegment = expectedSegments === 2 && s === 0;
		const shift = isMsbSegment ? 8 : 0;

		let inPos = segStart;
		let outPos = 0;

		while (inPos < segEnd && outPos < pixelCount) {
			const rawByte = frameBytes[inPos++] ?? 0;
			const n = rawByte < 128 ? rawByte : rawByte - 256;

			if (n >= 0) {
				// Literal run: n + 1 байт
				const count = n + 1;
				if (inPos + count > segEnd || outPos + count > pixelCount) {
					return makeFailure(
						"CORRUPT_PIXEL_DATA",
						transferSyntaxUid,
						"RLE Lossless",
						"Поток RLE-данных повреждён или обрезан при чтении литералов.",
					);
				}
				for (let i = 0; i < count; i++) {
					const byteVal = frameBytes[inPos++] ?? 0;
					const outIdx = outPos++;
					outU16[outIdx] = (outU16[outIdx] ?? 0) | (byteVal << shift);
				}
			} else if (n >= -127) {
				// Replicate run: 1 - n копий следующего байта
				const count = 1 - n;
				if (inPos >= segEnd || outPos + count > pixelCount) {
					return makeFailure(
						"CORRUPT_PIXEL_DATA",
						transferSyntaxUid,
						"RLE Lossless",
						"Поток RLE-данных повреждён или обрезан при чтении повторов.",
					);
				}
				const repByte = frameBytes[inPos++] ?? 0;
				const shifted = repByte << shift;
				for (let i = 0; i < count; i++) {
					const outIdx = outPos++;
					outU16[outIdx] = (outU16[outIdx] ?? 0) | shifted;
				}
			}
			// n === -128 (0x80) — DICOM RLE No-Op (padding)
		}

		if (outPos !== pixelCount) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				transferSyntaxUid,
				"RLE Lossless",
				`Недостаточно декодированных пикселей в RLE-сегменте (${outPos} из ${pixelCount}).`,
			);
		}
	}

	const pixels = pixelRepresentation === 1 ? new Int16Array(outBuffer) : outU16;
	return {
		ok: true,
		pixels,
		transferSyntaxUid,
	};
}

function decodeUncompressedSlice(
	buffer: ArrayBuffer,
	pixelCount: number,
	bitsAllocated: number,
	isSigned: boolean,
	offset: number,
	bigEndian: boolean,
	transferSyntaxUid: string,
): DicomSliceDecodeResult {
	const bytesPerPixel = bitsAllocated <= 8 ? 1 : 2;
	const neededBytes = pixelCount * bytesPerPixel;
	if (offset < 0 || offset + neededBytes > buffer.byteLength) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			transferSyntaxUid,
			"Несжатый DICOM",
			"Размер файла меньше ожидаемого объёма пиксельных данных среза.",
		);
	}

	if (bytesPerPixel === 1) {
		const src = isSigned ? new Int8Array(buffer, offset, pixelCount) : new Uint8Array(buffer, offset, pixelCount);
		const out = isSigned ? new Int16Array(pixelCount) : new Uint16Array(pixelCount);
		for (let i = 0; i < pixelCount; i++) {
			out[i] = src[i] ?? 0;
		}
		return { ok: true, pixels: out, transferSyntaxUid };
	}

	if (bigEndian) {
		const view = new DataView(buffer, offset, neededBytes);
		const out = isSigned ? new Int16Array(pixelCount) : new Uint16Array(pixelCount);
		for (let i = 0; i < pixelCount; i++) {
			out[i] = isSigned ? view.getInt16(i * 2, false) : view.getUint16(i * 2, false);
		}
		return { ok: true, pixels: out, transferSyntaxUid };
	}

	if (offset % 2 === 0) {
		return {
			ok: true,
			pixels: isSigned ? new Int16Array(buffer, offset, pixelCount) : new Uint16Array(buffer, offset, pixelCount),
			transferSyntaxUid,
		};
	}

	const alignedCopy = buffer.slice(offset, offset + neededBytes);
	return {
		ok: true,
		pixels: isSigned ? new Int16Array(alignedCopy) : new Uint16Array(alignedCopy),
		transferSyntaxUid,
	};
}

function mapWasmFrameToVoxelArray(
	frame: WasmDecodedFrame,
	expectedPixelCount: number,
	isSigned: boolean,
): Int16Array | Uint16Array | null {
	const framePixels = frame.width * frame.height;
	if (framePixels !== expectedPixelCount) {
		return null;
	}

	const { bytes, bitsPerSample, componentCount } = frame;
	const effectiveSigned = isSigned || frame.isSigned === true;

	if (componentCount >= 3 && bitsPerSample <= 8) {
		const out = new Uint16Array(expectedPixelCount);
		const stride = componentCount;
		for (let i = 0; i < expectedPixelCount; i++) {
			const base = i * stride;
			const r = bytes[base] ?? 0;
			const g = bytes[base + 1] ?? 0;
			const b = bytes[base + 2] ?? 0;
			out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
		}
		return out;
	}

	if (bitsPerSample <= 8) {
		if (bytes.byteLength < expectedPixelCount) return null;
		if (effectiveSigned) {
			const src = new Int8Array(bytes.buffer, bytes.byteOffset, expectedPixelCount);
			const out = new Int16Array(expectedPixelCount);
			for (let i = 0; i < expectedPixelCount; i++) {
				out[i] = src[i] ?? 0;
			}
			return out;
		}
		const out = new Uint16Array(expectedPixelCount);
		for (let i = 0; i < expectedPixelCount; i++) {
			out[i] = bytes[i] ?? 0;
		}
		return out;
	}

	if (bytes.byteLength < expectedPixelCount * 2) return null;
	const aligned = new Uint8Array(expectedPixelCount * 2);
	aligned.set(bytes.subarray(0, expectedPixelCount * 2));
	return effectiveSigned ? new Int16Array(aligned.buffer) : new Uint16Array(aligned.buffer);
}

function getWasmCodecForTransferSyntax(uid: string): { codec: WasmCodecId; labelRu: string } | null {
	switch (uid) {
		case DICOM_TRANSFER_SYNTAX.JPEG_2000_LOSSLESS_ONLY:
		case DICOM_TRANSFER_SYNTAX.JPEG_2000:
			return { codec: "openjpeg", labelRu: "JPEG 2000" };
		case DICOM_TRANSFER_SYNTAX.JPEG_LS_LOSSLESS:
		case DICOM_TRANSFER_SYNTAX.JPEG_LS_NEAR_LOSSLESS:
			return { codec: "charls", labelRu: "JPEG-LS" };
		case DICOM_TRANSFER_SYNTAX.HTJ2K_LOSSLESS:
		case DICOM_TRANSFER_SYNTAX.HTJ2K_LOSSLESS_RPCL:
		case DICOM_TRANSFER_SYNTAX.HTJ2K:
			return { codec: "openjph", labelRu: "HTJ2K (JPEG 2000)" };
		case DICOM_TRANSFER_SYNTAX.JPEG_BASELINE_1:
		case DICOM_TRANSFER_SYNTAX.JPEG_EXTENDED_2_4:
			return { codec: "libjpeg_turbo_8bit", labelRu: "JPEG" };
		default:
			return null;
	}
}

export interface DecodeDicomSliceAsyncOptions {
	readonly maxInflateBytes?: number | undefined;
	readonly wasmOverrides?: WasmCodecLoaderOverrides | undefined;
}

/**
 * Распаковывает целый Part 10 DICOM с TransferSyntaxUID 1.2.840.10008.1.2.1.99 (Deflated Explicit VR LE)
 * в стандартный Explicit VR Little Endian ArrayBuffer (со строгим лимитом размера против zip-bomb).
 */
export async function maybeInflateDeflatedDicomPart10(
	buffer: ArrayBuffer,
	options?: DecodeDicomSliceAsyncOptions,
): Promise<{ readonly inflated: boolean; readonly buffer: ArrayBuffer; readonly failure?: DicomSliceDecodeFailure | undefined }> {
	const header = parseDicomSliceHeader(buffer);
	if (header.transferSyntaxUid !== DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN) {
		return { inflated: false, buffer };
	}

	const metaEndOffset = findDicomMetaEndOffset(buffer);
	if (metaEndOffset === null || metaEndOffset >= buffer.byteLength) {
		return {
			inflated: false,
			buffer,
			failure: makeFailure(
				"CORRUPT_PIXEL_DATA",
				DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN,
				"Deflated DICOM",
				"Не удалось определить границу мета-заголовка Deflated DICOM файла.",
			),
		};
	}

	const { DEFAULT_MAX_INFLATE_BYTES, inflateRawWithLimit } = await import("./dicomWasmCodecLoader");
	const maxBytes = options?.maxInflateBytes ?? DEFAULT_MAX_INFLATE_BYTES;
	const compressedDataset = new Uint8Array(buffer, metaEndOffset);
	const inflatedRes = await inflateRawWithLimit(compressedDataset, maxBytes, options?.wasmOverrides);
	if (!inflatedRes.ok) {
		const code: DicomSliceDecodeFailureCode =
			inflatedRes.reason === "CODEC_UNAVAILABLE" ? "WASM_CODEC_UNAVAILABLE" : "CORRUPT_PIXEL_DATA";
		return {
			inflated: false,
			buffer,
			failure: makeFailure(
				code,
				DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN,
				"Deflated DICOM",
				inflatedRes.detailRu,
			),
		};
	}

	// Собираем чистый Part 10 buffer с обновлённым TransferSyntaxUID = 1.2.840.10008.1.2.1 (Explicit VR LE)
	const explicitUidBytes = new TextEncoder().encode(`${DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN}\0`);
	const tsTag = new Uint8Array(8 + explicitUidBytes.byteLength);
	const tsView = new DataView(tsTag.buffer);
	tsView.setUint16(0, 0x0002, true);
	tsView.setUint16(2, 0x0010, true);
	tsTag[4] = "U".charCodeAt(0);
	tsTag[5] = "I".charCodeAt(0);
	tsView.setUint16(6, explicitUidBytes.byteLength, true);
	tsTag.set(explicitUidBytes, 8);

	const out = new Uint8Array(132 + tsTag.byteLength + inflatedRes.data.byteLength);
	out.set(new Uint8Array(buffer, 0, 132), 0);
	out.set(tsTag, 132);
	out.set(inflatedRes.data, 132 + tsTag.byteLength);
	return { inflated: true, buffer: out.buffer };
}

/**
 * Асинхронный диспетчер декодирования пикселей DICOM-среза для всех 17 трансфер-синтаксисов.
 * Несжатые, Big Endian, RLE Lossless и JPEG Lossless декодируются без загрузки WASM.
 * JPEG 2000 (.90/.91), JPEG-LS (.80/.81), HTJ2K (.201-.203), JPEG (.50/.51) и Deflated (.2.1.99)
 * лениво подгружают соответствующий декодер только при реальной необходимости.
 */
export async function decodeDicomSlicePixelDataAsync(
	params: DecodeDicomSlicePixelDataParams,
	options?: DecodeDicomSliceAsyncOptions,
): Promise<DicomSliceDecodeResult> {
	const effectiveUid = (params.transferSyntaxUid ?? "").trim() || DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN;

	if (!Number.isInteger(params.rows) || !Number.isInteger(params.cols) || params.rows <= 0 || params.cols <= 0) {
		return makeFailure("CORRUPT_PIXEL_DATA", effectiveUid, "DICOM", "Некорректные размеры матрицы среза КЛКТ.");
	}
	const pixelCount = params.rows * params.cols;
	if (pixelCount > MAX_SLICE_VOXELS) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			effectiveUid,
			"DICOM",
			"Размер среза превышает допустимый предел памяти рабочей станции.",
		);
	}

	// Fast-path без WASM: Uncompressed LE/BE, RLE Lossless, JPEG Lossless
	const wasmSpec = getWasmCodecForTransferSyntax(effectiveUid);
	if (!wasmSpec && effectiveUid !== DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN) {
		return decodeDicomSlicePixelData(params);
	}

	const isSigned = (params.pixelRepresentation ?? 0) === 1;
	const bitsAllocated = params.bitsAllocated ?? 16;

	// Deflated Explicit VR Little Endian (1.2.840.10008.1.2.1.99)
	if (effectiveUid === DICOM_TRANSFER_SYNTAX.DEFLATED_EXPLICIT_VR_LITTLE_ENDIAN) {
		const metaEnd = findDicomMetaEndOffset(params.buffer);
		if (metaEnd !== null) {
			const inflatedPart10 = await maybeInflateDeflatedDicomPart10(params.buffer, options);
			if (inflatedPart10.failure) return inflatedPart10.failure;
			const parsed = parseDicomSliceHeader(inflatedPart10.buffer);
			return decodeDicomSlicePixelData({
				buffer: inflatedPart10.buffer,
				rows: parsed.rows,
				cols: parsed.cols,
				bitsAllocated: parsed.bitsAllocated,
				pixelRepresentation: parsed.pixelRepresentation,
				pixelDataByteOffset: parsed.pixelDataByteOffset,
				pixelDataByteLength: parsed.pixelDataByteLength,
				transferSyntaxUid: DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN,
			});
		}

		// Сырой deflate-поток пикселей с pixelDataByteOffset
		const start = Math.max(0, params.pixelDataByteOffset);
		if (start >= params.buffer.byteLength) {
			return makeFailure("CORRUPT_PIXEL_DATA", effectiveUid, "Deflated DICOM", "Отсутствуют сжатые данные Deflate.");
		}
		const { DEFAULT_MAX_INFLATE_BYTES, inflateRawWithLimit } = await import("./dicomWasmCodecLoader");
		const maxBytes = options?.maxInflateBytes ?? DEFAULT_MAX_INFLATE_BYTES;
		const compressedSlice = new Uint8Array(params.buffer, start);
		const inflatedRes = await inflateRawWithLimit(compressedSlice, maxBytes, options?.wasmOverrides);
		if (!inflatedRes.ok) {
			const code: DicomSliceDecodeFailureCode =
				inflatedRes.reason === "CODEC_UNAVAILABLE" ? "WASM_CODEC_UNAVAILABLE" : "CORRUPT_PIXEL_DATA";
			return makeFailure(code, effectiveUid, "Deflated DICOM", inflatedRes.detailRu);
		}
		const plainBuf = new Uint8Array(inflatedRes.data.byteLength);
		plainBuf.set(inflatedRes.data);
		return decodeUncompressedSlice(
			plainBuf.buffer,
			pixelCount,
			bitsAllocated,
			isSigned,
			0,
			false,
			effectiveUid,
		);
	}

	if (!wasmSpec) {
		const unsupported = getUnsupportedSyntaxDescriptor(effectiveUid);
		return makeFailure("UNSUPPORTED_TRANSFER_SYNTAX", effectiveUid, unsupported.labelRu, unsupported.hintRu);
	}

	if (wasmSpec.codec === "libjpeg_turbo_8bit" && bitsAllocated > 8) {
		return makeFailure(
			"UNSUPPORTED_TRANSFER_SYNTAX",
			effectiveUid,
			"JPEG (12/16 бит)",
			"Расширенный 12/16-битный JPEG без потерь не поддерживается встроенным 8-битным модулем; используйте JPEG Lossless или несжатый DICOM.",
		);
	}

	const frameBytes = extractEncapsulatedFirstFrame(
		params.buffer,
		params.pixelDataByteOffset,
		params.pixelDataByteLength,
	);
	if (!frameBytes) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			effectiveUid,
			wasmSpec.labelRu,
			`Не удалось извлечь сжатый кадр ${wasmSpec.labelRu} из файла DICOM.`,
		);
	}

	const { decodeFrameWithWasmCodec } = await import("./dicomWasmCodecLoader");
	const wasmRes = await decodeFrameWithWasmCodec(wasmSpec.codec, frameBytes, options?.wasmOverrides);
	if (!wasmRes.ok) {
		return makeFailure(
			wasmRes.reason === "WASM_CODEC_UNAVAILABLE" ? "WASM_CODEC_UNAVAILABLE" : "CORRUPT_PIXEL_DATA",
			effectiveUid,
			wasmSpec.labelRu,
			wasmRes.detailRu,
		);
	}

	const mapped = mapWasmFrameToVoxelArray(wasmRes.frame, pixelCount, isSigned);
	if (!mapped) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			effectiveUid,
			wasmSpec.labelRu,
			`Размер декодированного кадра ${wasmSpec.labelRu} (${wasmRes.frame.width}×${wasmRes.frame.height}) не совпадает с матрицей ${params.cols}×${params.rows}.`,
		);
	}

	return {
		ok: true,
		pixels: mapped,
		transferSyntaxUid: effectiveUid,
	};
}

/**
 * Единый диспетчер декодирования пикселей DICOM-среза по TransferSyntaxUID.
 */
export function decodeDicomSlicePixelData(params: DecodeDicomSlicePixelDataParams): DicomSliceDecodeResult {
	const {
		buffer,
		rows,
		cols,
		bitsAllocated = 16,
		pixelRepresentation = 0,
		pixelDataByteOffset,
		pixelDataByteLength,
		transferSyntaxUid,
	} = params;

	const effectiveUid = (transferSyntaxUid ?? "").trim() || DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN;

	if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows <= 0 || cols <= 0) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			effectiveUid,
			"DICOM",
			"Некорректные размеры матрицы среза КЛКТ.",
		);
	}
	const pixelCount = rows * cols;
	if (pixelCount > MAX_SLICE_VOXELS) {
		return makeFailure(
			"CORRUPT_PIXEL_DATA",
			effectiveUid,
			"DICOM",
			"Размер среза превышает допустимый предел памяти рабочей станции.",
		);
	}

	const isSigned = pixelRepresentation === 1;

	// 1. Несжатый Little Endian (Implicit / Explicit VR)
	if (
		effectiveUid === DICOM_TRANSFER_SYNTAX.IMPLICIT_VR_LITTLE_ENDIAN ||
		effectiveUid === DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_LITTLE_ENDIAN
	) {
		return decodeUncompressedSlice(
			buffer,
			pixelCount,
			bitsAllocated,
			isSigned,
			pixelDataByteOffset,
			false,
			effectiveUid,
		);
	}

	// 2. Несжатый Big Endian
	if (effectiveUid === DICOM_TRANSFER_SYNTAX.EXPLICIT_VR_BIG_ENDIAN) {
		return decodeUncompressedSlice(
			buffer,
			pixelCount,
			bitsAllocated,
			isSigned,
			pixelDataByteOffset,
			true,
			effectiveUid,
		);
	}

	// 3. RLE Lossless (1.2.840.10008.1.2.5)
	if (effectiveUid === DICOM_TRANSFER_SYNTAX.RLE_LOSSLESS) {
		const frameBytes = extractEncapsulatedFirstFrame(buffer, pixelDataByteOffset, pixelDataByteLength);
		if (!frameBytes) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				effectiveUid,
				"RLE Lossless",
				"Не удалось извлечь сжатый кадр RLE Lossless из файла DICOM.",
			);
		}
		return decodeRleLosslessFrame(frameBytes, rows, cols, bitsAllocated, pixelRepresentation);
	}

	// 4. JPEG Lossless (.4.70 / .4.57)
	if (
		effectiveUid === DICOM_TRANSFER_SYNTAX.JPEG_LOSSLESS_14_FIRST_ORDER ||
		effectiveUid === DICOM_TRANSFER_SYNTAX.JPEG_LOSSLESS_14
	) {
		const frameBytes = extractEncapsulatedFirstFrame(buffer, pixelDataByteOffset, pixelDataByteLength);
		let targetBuf: ArrayBuffer;
		if (frameBytes) {
			const copied = new Uint8Array(frameBytes.byteLength);
			copied.set(frameBytes);
			targetBuf = copied.buffer;
		} else {
			targetBuf = buffer;
		}
		const startSearch = frameBytes ? 0 : Math.max(0, pixelDataByteOffset);
		const jpegRes = decodeJpegLosslessSliceDetailed(targetBuf, startSearch, { bitsAllocated });
		if (!jpegRes.ok) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				effectiveUid,
				"JPEG Lossless",
				jpegRes.errorRu,
			);
		}
		if (jpegRes.pixels.length !== pixelCount) {
			return makeFailure(
				"CORRUPT_PIXEL_DATA",
				effectiveUid,
				"JPEG Lossless",
				`Размер декодированного кадра JPEG Lossless (${jpegRes.pixels.length}) не совпадает с матрицей ${cols}×${rows}.`,
			);
		}
		const pixels = isSigned
			? new Int16Array(jpegRes.pixels.buffer, jpegRes.pixels.byteOffset, jpegRes.pixels.length)
			: jpegRes.pixels;
		return { ok: true, pixels, transferSyntaxUid: effectiveUid };
	}

	// 5. Неподдерживаемые трансфер-синтаксисы (JPEG 2000, JPEG-LS, Baseline/Extended JPEG, Deflated)
	const unsupported = getUnsupportedSyntaxDescriptor(effectiveUid);
	return makeFailure(
		"UNSUPPORTED_TRANSFER_SYNTAX",
		effectiveUid,
		unsupported.labelRu,
		unsupported.hintRu,
	);
}
