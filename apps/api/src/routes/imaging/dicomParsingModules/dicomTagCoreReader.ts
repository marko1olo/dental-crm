// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)

import { normalizeDate } from "@dental/shared";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { repairMojibakeText } from "../../../text/repairMojibake.js";

const logger = createApiLogger("dicomTagCoreReader");

const DICOM_CHARSETS: Readonly<Record<string, string>> = {
	"ISO_IR 6": "ascii",
	"ISO_IR 100": "latin1",
	"ISO_IR 101": "iso-8859-2",
	"ISO_IR 109": "iso-8859-3",
	"ISO_IR 110": "iso-8859-4",
	"ISO_IR 144": "iso-8859-5",
	"ISO_IR 127": "iso-8859-6",
	"ISO_IR 126": "iso-8859-7",
	"ISO_IR 138": "iso-8859-8",
	"ISO_IR 148": "iso-8859-9",
	"ISO_IR 166": "windows-874",
	"ISO_IR 13": "shift_jis",
	"ISO_IR 192": "utf-8",
	GB18030: "gb18030",
	GBK: "gbk",
	CP1251: "windows-1251",
	"WINDOWS-1251": "windows-1251",
	"ISO-8859-5": "iso-8859-5",
	"UTF-8": "utf-8",
	UTF8: "utf-8",
	"LATIN-1": "latin1",
	LATIN1: "latin1",
};

const ISO_2022_ESCAPE_RE = /\x1b[\x20-\x2f]+[\x40-\x7e]/g;
const UNICODE_LETTER_RE = /\p{L}/u;

const textDecoderCache = new BoundedTtlMap<string, TextDecoder | null>({
	maxEntries: 64,
	ttlMs: 30 * 60 * 1000,
});

function getCachedTextDecoder(
	encoding: string,
	fatal: boolean,
): TextDecoder | null {
	const cacheKey = `${encoding}|${fatal ? "fatal" : "replace"}`;
	const cached = textDecoderCache.get(cacheKey);
	if (cached !== undefined) return cached;
	try {
		const decoder = new TextDecoder(encoding, { fatal });
		textDecoderCache.set(cacheKey, decoder);
		return decoder;
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), encoding, fatal },
			"TextDecoder encoding is unavailable for DICOM text decoding",
		);
		textDecoderCache.set(cacheKey, null);
		return null;
	}
}

function isCyrillicLetterCode(code: number): boolean {
	return code >= 0x0400 && code <= 0x04ff && (code < 0x0482 || code > 0x0489);
}

/**
 * Counts Cyrillic letters (U+0400..U+04FF, excluding combining marks/symbols).
 */
export function countRussianLetters(text: string): number {
	let count = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (isCyrillicLetterCode(code)) {
			count += 1;
		}
	}
	return count;
}

function isPlausibleRussianText(text: string): boolean {
	if (text.includes("\uFFFD")) return false;
	let cyrillic = 0;
	let alpha = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (isCyrillicLetterCode(code)) {
			cyrillic += 1;
			alpha += 1;
		} else if (
			(code >= 0x41 && code <= 0x5a) ||
			(code >= 0x61 && code <= 0x7a)
		) {
			alpha += 1;
		} else if (code > 0x7f) {
			const ch = text[i];
			if (ch !== undefined && UNICODE_LETTER_RE.test(ch)) {
				alpha += 1;
			}
		}
	}
	return cyrillic >= 2 && cyrillic * 2 >= alpha;
}

function isAllAscii(bytes: Uint8Array): boolean {
	for (let i = 0; i < bytes.length; i += 1) {
		const byte = bytes[i];
		if (byte !== undefined && byte >= 0x80) return false;
	}
	return true;
}

function containsByte(bytes: Uint8Array, target: number): boolean {
	for (let i = 0; i < bytes.length; i += 1) {
		if (bytes[i] === target) return true;
	}
	return false;
}

function stripIso2022Escapes(bytes: Buffer): Buffer {
	if (!containsByte(bytes, 0x1b)) return bytes;
	const stripped = bytes.toString("latin1").replace(ISO_2022_ESCAPE_RE, "");
	return Buffer.from(stripped, "latin1");
}

function normalizeDicomCharset(specificCharacterSet?: string | null): string {
	if (!specificCharacterSet) return "ascii";
	const parts = specificCharacterSet.split("\\");
	let fallback: string | null = null;
	for (const rawPart of parts) {
		const normalized = rawPart
			.replace(/\0/g, "")
			.trim()
			.toUpperCase()
			.replace("ISO 2022 IR", "ISO_IR")
			.replace(/\s+/g, " ");
		if (!normalized) continue;
		const mapped = DICOM_CHARSETS[normalized];
		if (!mapped) continue;
		if (mapped !== "ascii") return mapped;
		fallback = mapped;
	}
	return fallback ?? "ascii";
}

/**
 * Strict RFC 3629 UTF-8 byte validator (zero-exception hot path for DICOM tags).
 */
function isValidUtf8Bytes(bytes: Uint8Array): boolean {
	let i = 0;
	const len = bytes.length;
	while (i < len) {
		const b0 = bytes[i];
		if (b0 === undefined) break;
		if (b0 < 0x80) {
			i += 1;
			continue;
		}
		if (b0 >= 0xc2 && b0 <= 0xdf) {
			if (i + 1 >= len) return false;
			const b1 = bytes[i + 1];
			if (b1 === undefined || (b1 & 0xc0) !== 0x80) return false;
			i += 2;
			continue;
		}
		if (b0 >= 0xe0 && b0 <= 0xef) {
			if (i + 2 >= len) return false;
			const b1 = bytes[i + 1];
			const b2 = bytes[i + 2];
			if (
				b1 === undefined ||
				b2 === undefined ||
				(b1 & 0xc0) !== 0x80 ||
				(b2 & 0xc0) !== 0x80
			) {
				return false;
			}
			const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
			if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) return false;
			i += 3;
			continue;
		}
		if (b0 >= 0xf0 && b0 <= 0xf4) {
			if (i + 3 >= len) return false;
			const b1 = bytes[i + 1];
			const b2 = bytes[i + 2];
			const b3 = bytes[i + 3];
			if (
				b1 === undefined ||
				b2 === undefined ||
				b3 === undefined ||
				(b1 & 0xc0) !== 0x80 ||
				(b2 & 0xc0) !== 0x80 ||
				(b3 & 0xc0) !== 0x80
			) {
				return false;
			}
			const cp =
				((b0 & 0x07) << 18) |
				((b1 & 0x3f) << 12) |
				((b2 & 0x3f) << 6) |
				(b3 & 0x3f);
			if (cp < 0x10000 || cp > 0x10ffff) return false;
			i += 4;
			continue;
		}
		return false;
	}
	return true;
}

function decodeStrictUtf8(bytes: Uint8Array): string | null {
	if (!isValidUtf8Bytes(bytes)) return null;
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
		"utf8",
	);
}

function decodeWithEncoding(bytes: Uint8Array, encoding: string): string | null {
	if (encoding === "latin1") {
		return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
			"latin1",
		);
	}
	const decoder = getCachedTextDecoder(encoding, false);
	if (!decoder) return null;
	return decoder.decode(bytes);
}

/**
 * Decodes raw DICOM text bytes respecting SpecificCharacterSet (0008,0005),
 * ISO-2022 escape stripping, and UTF-8 / windows-1251 Cyrillic fallback.
 */
export function decodeDicomTextBytes(
	rawBytes: Buffer,
	specificCharacterSet?: string | null,
): string {
	if (rawBytes.length === 0) return "";
	if (isAllAscii(rawBytes)) {
		return rawBytes.toString("ascii");
	}

	const cleanedBytes = stripIso2022Escapes(rawBytes);
	if (cleanedBytes.length === 0) return "";
	if (isAllAscii(cleanedBytes)) {
		return cleanedBytes.toString("ascii");
	}

	const enc = normalizeDicomCharset(specificCharacterSet);
	if (enc === "ascii" || enc === "latin1") {
		const utf8Candidate = decodeStrictUtf8(cleanedBytes);
		if (utf8Candidate !== null) {
			return utf8Candidate;
		}
		const cp1251Candidate = decodeWithEncoding(cleanedBytes, "windows-1251");
		if (cp1251Candidate !== null && isPlausibleRussianText(cp1251Candidate)) {
			return cp1251Candidate;
		}
		return cleanedBytes.toString("latin1");
	}

	const decoded = decodeWithEncoding(cleanedBytes, enc);
	if (decoded !== null) return decoded;
	return cleanedBytes.toString("latin1");
}

/**
 * Repairs double-encoded Cyrillic DICOM strings (latin-1/cp1251 and UTF-8-as-latin1/cp1252).
 * Accepts a repaired candidate strictly when it contains at least 2 Cyrillic letters
 * and more Cyrillic letters than the original string.
 */
export function repairMojibakeCyrillicName(value: string): string {
	if (!value) return value;

	let hasHighByte = false;
	let hasNonLatin1 = false;
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code >= 0x80) hasHighByte = true;
		if (code > 0xff) {
			hasNonLatin1 = true;
			break;
		}
	}
	if (!hasHighByte) return value;

	const originalCyr = countRussianLetters(value);

	if (!hasNonLatin1) {
		const raw = Buffer.from(value, "latin1");
		const utf8Candidate = decodeStrictUtf8(raw);
		if (utf8Candidate !== null && !utf8Candidate.includes("\uFFFD")) {
			const utf8Cyr = countRussianLetters(utf8Candidate);
			if (utf8Cyr >= 2 && utf8Cyr > originalCyr) {
				return utf8Candidate;
			}
		}

		const cp1251Candidate = decodeWithEncoding(raw, "windows-1251");
		if (cp1251Candidate !== null && !cp1251Candidate.includes("\uFFFD")) {
			const cp1251Cyr = countRussianLetters(cp1251Candidate);
			if (
				cp1251Cyr >= 2 &&
				cp1251Cyr > originalCyr &&
				isPlausibleRussianText(cp1251Candidate)
			) {
				return cp1251Candidate;
			}
		}
		return value;
	}

	// Handle UTF-8-as-cp1252 mojibake where 0x98 is mapped to U+02DC (small tilde).
	const cp1252Repaired = repairMojibakeText(value);
	if (cp1252Repaired !== value && !cp1252Repaired.includes("\uFFFD")) {
		const repairedCyr = countRussianLetters(cp1252Repaired);
		if (repairedCyr >= 2 && repairedCyr > originalCyr) {
			return cp1252Repaired;
		}
	}

	return value;
}

const LONG_DICOM_VRS = new Set([
	"OB",
	"OD",
	"OF",
	"OL",
	"OV",
	"OW",
	"SQ",
	"UC",
	"UR",
	"UT",
	"UN",
]);

export const uncompressedLittleEndianTransferSyntaxes = new Set([
	"1.2.840.10008.1.2",
	"1.2.840.10008.1.2.1",
]);

export const uncompressedBigEndianTransferSyntaxes = new Set([
	"1.2.840.10008.1.2.2",
]);

export function cleanDicomText(
	value: Buffer,
	specificCharacterSet?: string | null,
): string | null {
	const decoded = repairMojibakeCyrillicName(
		decodeDicomTextBytes(value, specificCharacterSet),
	);
	const text = decoded
		.replace(/\0/g, "")
		.replace(/\^/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return text || null;
}

export function normalizeDicomDate(value: string | null): string | null {
	if (!value) return null;
	const compact = value.match(/^(\d{4})(\d{2})(\d{2})$/);
	if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
	return normalizeDate(value);
}

export function formatDicomDateToIso(
	rawDate: string | null | undefined,
): string | null {
	if (!rawDate) return null;
	const digits = rawDate.replace(/\D/g, "");
	if (digits.length === 8) {
		const y = digits.slice(0, 4);
		const m = digits.slice(4, 6);
		const d = digits.slice(6, 8);
		const yearNum = Number.parseInt(y, 10);
		const monthNum = Number.parseInt(m, 10);
		const dayNum = Number.parseInt(d, 10);
		if (
			yearNum >= 1900 &&
			yearNum <= 2099 &&
			monthNum >= 1 &&
			monthNum <= 12 &&
			dayNum >= 1 &&
			dayNum <= 31
		) {
			return `${y}-${m}-${d}`;
		}
	}
	return null;
}

export function parseDicomUnsignedInt(valueBuffer: Buffer): number | null {
	if (isAllAscii(valueBuffer)) {
		const text = cleanDicomText(valueBuffer);
		if (text) {
			const parsedText = Number.parseInt(text, 10);
			if (Number.isInteger(parsedText) && parsedText > 0) return parsedText;
		}
	}
	if (valueBuffer.length >= 2) {
		const parsedBinary = valueBuffer.readUInt16LE(0);
		if (parsedBinary > 0) return parsedBinary;
	}
	return null;
}

export function parseDicomInt(
	buf: Buffer,
	isBigEndian: boolean,
): number | null {
	const text = buf.toString("latin1").replace(/\0+$/g, "").trim();
	if (text) {
		const parsed = Number.parseInt(text, 10);
		if (Number.isInteger(parsed)) return parsed;
	}
	if (buf.length >= 2) {
		return isBigEndian ? buf.readUInt16BE(0) : buf.readUInt16LE(0);
	}
	return null;
}

export function readDicomUs(buffer: Buffer, bigEndian: boolean): number | null {
	if (buffer.length < 2) return null;
	return bigEndian ? buffer.readUInt16BE(0) : buffer.readUInt16LE(0);
}

export function readDicomDsNumber(buffer: Buffer): number | null {
	const text = cleanDicomText(buffer);
	if (!text) return null;
	const first = text.split("\\")[0]?.trim();
	if (!first) return null;
	const value = Number(first);
	return Number.isFinite(value) ? value : null;
}

export function readDicomDsFloatTrimmed(buf: Buffer): number | null {
	const text = buf.toString("latin1").replace(/\0+$/g, "").trim();
	if (!text) return null;
	const num = Number.parseFloat(text);
	return Number.isFinite(num) ? num : null;
}

export function parseDicomPixelSpacing(
	valueBuffer: Buffer,
): [number, number] | null {
	const text = cleanDicomText(valueBuffer);
	if (!text) return null;
	const parts = text.split(/[\\/]/).map((p) => Number.parseFloat(p.trim()));
	const p0 = parts[0];
	const p1 = parts[1];
	if (
		parts.length >= 2 &&
		p0 !== undefined &&
		p1 !== undefined &&
		Number.isFinite(p0) &&
		Number.isFinite(p1) &&
		p0 > 0 &&
		p1 > 0
	) {
		return [p0, p1];
	}
	return null;
}

export function dicomTransferSyntaxIsSupported(
	transferSyntaxUid: string | null,
): boolean {
	if (!transferSyntaxUid) return true;
	return (
		uncompressedLittleEndianTransferSyntaxes.has(transferSyntaxUid) ||
		uncompressedBigEndianTransferSyntaxes.has(transferSyntaxUid)
	);
}

export interface DicomTagEntry {
	readonly tagKey: string;
	readonly valueOffset: number;
	readonly valueLength: number;
	readonly value: Buffer;
	readonly bigEndian: boolean;
	readonly explicitVr: boolean;
	readonly transferSyntaxUid: string | null;
}

export interface WalkDicomTagsOptions {
	readonly maxIterations: number;
	readonly onIndefiniteLength: "break_with_warning" | "skip_sequence";
	readonly onPixelData?: (event: {
		valueOffset: number;
		valueLength: number;
		indefinite: boolean;
		explicitVr: boolean;
		bigEndian: boolean;
		transferSyntaxUid: string | null;
	}) => void;
	readonly onTransferSyntax?: (event: {
		transferSyntaxUid: string | null;
		bigEndian: boolean;
		explicitVr: boolean;
	}) => void;
	readonly onIndefiniteWarning?: (tagKey: string) => void;
}

/**
 * Единый проходчик DICOM data elements (Explicit/Implicit VR, Little/Big Endian).
 */
export function walkDicomTags(
	buffer: Buffer,
	options: WalkDicomTagsOptions,
	onTag: (entry: DicomTagEntry) => void,
): { explicitVr: boolean; bigEndian: boolean; transferSyntaxUid: string | null } {
	let cursor =
		buffer.length >= 132 &&
		buffer.subarray(128, 132).toString("latin1") === "DICM"
			? 132
			: 0;
	// DICOM PS3.10 §7.1: Group 0002 File Meta Information is ALWAYS Explicit VR Little Endian.
	// Defer switching to dataset Transfer Syntax (e.g. Implicit VR LE or Explicit VR BE) until
	// the first non-0002 tag so trailing meta tags like (0002,0012) are not decoded with the wrong endianness/VR.
	let inMetaGroup = cursor === 132;
	let explicitVr = true;
	let bigEndian = false;
	let datasetExplicitVr = true;
	let datasetBigEndian = false;
	let transferSyntaxUid: string | null = null;

	for (
		let guard = 0;
		guard < options.maxIterations && cursor + 8 <= buffer.length;
		guard += 1
	) {
		if (inMetaGroup) {
			const metaGroup = buffer.readUInt16LE(cursor);
			if (metaGroup !== 0x0002) {
				inMetaGroup = false;
				explicitVr = datasetExplicitVr;
				bigEndian = datasetBigEndian;
			}
		}
		const group = bigEndian
			? buffer.readUInt16BE(cursor)
			: buffer.readUInt16LE(cursor);
		const element = bigEndian
			? buffer.readUInt16BE(cursor + 2)
			: buffer.readUInt16LE(cursor + 2);
		const tagKey = `${group.toString(16).padStart(4, "0")}${element.toString(16).padStart(4, "0")}`;

		let valueLength = 0;
		let valueOffset = 0;

		if (group === 0x0002 || explicitVr) {
			const vr = buffer.subarray(cursor + 4, cursor + 6).toString("latin1");
			if (LONG_DICOM_VRS.has(vr)) {
				if (cursor + 12 > buffer.length) break;
				valueLength = bigEndian
					? buffer.readUInt32BE(cursor + 8)
					: buffer.readUInt32LE(cursor + 8);
				valueOffset = cursor + 12;
			} else {
				valueLength = bigEndian
					? buffer.readUInt16BE(cursor + 6)
					: buffer.readUInt16LE(cursor + 6);
				valueOffset = cursor + 8;
			}
		} else {
			valueLength = bigEndian
				? buffer.readUInt32BE(cursor + 4)
				: buffer.readUInt32LE(cursor + 4);
			valueOffset = cursor + 8;
		}

		if (tagKey === "7fe00010") {
			options.onPixelData?.({
				valueOffset,
				valueLength,
				indefinite: valueLength === 0xffffffff,
				explicitVr,
				bigEndian,
				transferSyntaxUid,
			});
			break;
		}

		if (valueLength === 0xffffffff) {
			if (options.onIndefiniteLength === "skip_sequence") {
				cursor = valueOffset;
				continue;
			}
			options.onIndefiniteWarning?.(tagKey);
			break;
		}

		if (valueLength < 0 || valueOffset + valueLength > buffer.length) break;

		const value = buffer.subarray(valueOffset, valueOffset + valueLength);
		if (tagKey === "00020010") {
			transferSyntaxUid = cleanDicomText(value);
			if (transferSyntaxUid === "1.2.840.10008.1.2") {
				datasetExplicitVr = false;
				datasetBigEndian = false;
			} else if (transferSyntaxUid === "1.2.840.10008.1.2.2") {
				datasetBigEndian = true;
				datasetExplicitVr = true;
			} else {
				datasetBigEndian = false;
				datasetExplicitVr = true;
			}
			if (!inMetaGroup) {
				explicitVr = datasetExplicitVr;
				bigEndian = datasetBigEndian;
			}
			options.onTransferSyntax?.({
				transferSyntaxUid,
				bigEndian: datasetBigEndian,
				explicitVr: datasetExplicitVr,
			});
		}

		onTag({
			tagKey,
			valueOffset,
			valueLength,
			value,
			bigEndian,
			explicitVr,
			transferSyntaxUid,
		});

		cursor = valueOffset + valueLength + (valueLength % 2);
		if (cursor >= buffer.length) break;
	}

	return {
		explicitVr: datasetExplicitVr,
		bigEndian: datasetBigEndian,
		transferSyntaxUid,
	};
}
