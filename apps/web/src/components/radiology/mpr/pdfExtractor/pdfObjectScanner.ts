/**
 * pdfExtractor/pdfObjectScanner.ts — Layer 1 zero-copy byte scanner and dictionary metadata
 * parser for PDF objects and streams. Never decodes the full PDF binary buffer as UTF-8.
 */

import {
	PDF_HEADER_SCAN_LIMIT,
	PDF_MAX_DICT_SCAN_BYTES,
	PDF_MAX_UNCLOSED_DICT_SCAN_BYTES,
	type FlateDecodeParms,
} from "./pdfExtractorTypes";

export interface PdfScanCursorState {
	cursor: number;
	currentObjectNumber: number;
	lastDictText: string | null;
	unclosedDictBytesScanned: number;
}

export type PdfNextStreamEvent =
	| { readonly kind: "eof" }
	| { readonly kind: "encrypted" }
	| {
			readonly kind: "stream";
			readonly objectNumber: number;
			readonly dictText: string | null;
			readonly streamDataStart: number;
			readonly dataEnd: number;
			readonly nextScanPos: number;
	  }
	| {
			readonly kind: "truncated_image";
			readonly objectNumber: number;
			readonly dictText: string;
	  };

export function createPdfScanCursorState(startOffset: number): PdfScanCursorState {
	return {
		cursor: startOffset,
		currentObjectNumber: 0,
		lastDictText: null,
		unclosedDictBytesScanned: 0,
	};
}

export function isWhitespaceByte(b: number): boolean {
	return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

export function isDelimiterByte(b: number): boolean {
	return (
		b === 0x28 || // (
		b === 0x29 || // )
		b === 0x3c || // <
		b === 0x3e || // >
		b === 0x5b || // [
		b === 0x5d || // ]
		b === 0x7b || // {
		b === 0x7d || // }
		b === 0x2f || // /
		b === 0x25 // %
	);
}

export function isTokenBoundaryByte(b: number | undefined): boolean {
	if (b === undefined) return true;
	return isWhitespaceByte(b) || isDelimiterByte(b);
}

export function matchesAsciiAt(bytes: Uint8Array, offset: number, ascii: string): boolean {
	if (offset < 0 || offset + ascii.length > bytes.length) return false;
	for (let i = 0; i < ascii.length; i++) {
		if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
	}
	return true;
}

export function indexOfAscii(
	bytes: Uint8Array,
	ascii: string,
	from: number,
	limit: number,
): number {
	const end = Math.min(bytes.length, limit) - ascii.length;
	if (end < from) return -1;
	const first = ascii.charCodeAt(0);
	for (let i = from; i <= end; i++) {
		if (bytes[i] === first && matchesAsciiAt(bytes, i, ascii)) {
			return i;
		}
	}
	return -1;
}

export function readAsciiSlice(bytes: Uint8Array, start: number, end: number): string {
	const safeStart = Math.max(0, start);
	const safeEnd = Math.min(bytes.length, end);
	let out = "";
	for (let i = safeStart; i < safeEnd; i++) {
		out += String.fromCharCode(bytes[i] ?? 0);
	}
	return out;
}

export function detectPdfHeader(
	bytes: Uint8Array,
): { readonly index: number; readonly version: string } | null {
	const scanLimit = Math.min(bytes.length, PDF_HEADER_SCAN_LIMIT);
	const idx = indexOfAscii(bytes, "%PDF-", 0, scanLimit);
	if (idx === -1) return null;
	const versionSlice = readAsciiSlice(bytes, idx + 5, Math.min(bytes.length, idx + 10));
	const match = /^(\d\.\d)/.exec(versionSlice);
	return {
		index: idx,
		version: match?.[1] ?? "unknown",
	};
}

function skipPdfLiteralString(bytes: Uint8Array, startAfterOpenParen: number, limit: number): number {
	let parenDepth = 1;
	let i = startAfterOpenParen;
	while (i < limit && parenDepth > 0) {
		const sb = bytes[i] ?? 0;
		if (sb === 0x5c) {
			i += 2;
			continue;
		}
		if (sb === 0x28) parenDepth++;
		else if (sb === 0x29) parenDepth--;
		i++;
	}
	return i;
}

/**
 * Finds the matching `>>` for a `<<` dictionary starting at `openPos`, respecting nested dicts,
 * PDF literal strings `(...)`, and `%` comments. Bounded by `PDF_MAX_DICT_SCAN_BYTES`.
 */
export function findMatchingDictEnd(bytes: Uint8Array, openPos: number): number {
	if (!matchesAsciiAt(bytes, openPos, "<<")) return -1;
	const limit = Math.min(bytes.length, openPos + PDF_MAX_DICT_SCAN_BYTES);
	let depth = 0;
	let i = openPos;

	while (i < limit) {
		const b = bytes[i] ?? 0;
		if (b === 0x25) {
			while (i < limit && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i++;
			continue;
		}
		if (b === 0x28) {
			i = skipPdfLiteralString(bytes, i + 1, limit);
			continue;
		}
		if (b === 0x3c && bytes[i + 1] === 0x3c) {
			depth++;
			i += 2;
			continue;
		}
		if (b === 0x3e && bytes[i + 1] === 0x3e) {
			depth--;
			i += 2;
			if (depth === 0) return i;
			continue;
		}
		i++;
	}

	return -1;
}

export function containsEncryptToken(bytes: Uint8Array, start: number, end: number): boolean {
	const limit = Math.min(bytes.length, end);
	let i = start;
	while (i < limit) {
		const b = bytes[i] ?? 0;
		if (b === 0x25) {
			while (i < limit && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i++;
			continue;
		}
		if (b === 0x28) {
			i = skipPdfLiteralString(bytes, i + 1, limit);
			continue;
		}
		if (b === 0x2f && matchesAsciiAt(bytes, i, "/Encrypt") && isTokenBoundaryByte(bytes[i + 8])) {
			return true;
		}
		i++;
	}
	return false;
}

function readDigitsBackward(bytes: Uint8Array, initialEnd: number): {
	readonly start: number;
	readonly end: number;
} | null {
	let end = initialEnd;
	while (end > 0 && isWhitespaceByte(bytes[end - 1] ?? 0)) end--;
	let start = end;
	while (start > 0) {
		const b = bytes[start - 1] ?? 0;
		if (b < 0x30 || b > 0x39) break;
		start--;
	}
	return start === end ? null : { start, end };
}

export function parseIndirectObjectHeader(bytes: Uint8Array, objKeywordPos: number): number | null {
	const gen = readDigitsBackward(bytes, objKeywordPos);
	if (gen === null) return null;
	const num = readDigitsBackward(bytes, gen.start);
	if (num === null) return null;
	if (!isTokenBoundaryByte(num.start > 0 ? bytes[num.start - 1] : undefined)) return null;

	const parsed = Number.parseInt(readAsciiSlice(bytes, num.start, num.end), 10);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function parseDirectIntegerField(dictText: string, fieldName: string): number | null {
	const pattern = new RegExp(`/${fieldName}(?![A-Za-z0-9_])\\s+(\\d+)(?!\\s+\\d+\\s+R)`);
	const match = pattern.exec(dictText);
	if (!match?.[1]) return null;
	const value = Number.parseInt(match[1], 10);
	return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function parseFilterList(dictText: string): readonly string[] {
	const arrayMatch = /\/Filter(?![A-Za-z0-9_])\s*\[([^\]]*)\]/.exec(dictText);
	if (arrayMatch?.[1] !== undefined) {
		const names: string[] = [];
		const tokenRe = /\/([A-Za-z0-9_]+)/g;
		let m: RegExpExecArray | null = tokenRe.exec(arrayMatch[1]);
		while (m !== null) {
			if (m[1]) names.push(m[1]);
			m = tokenRe.exec(arrayMatch[1]);
		}
		return names;
	}
	const singleMatch = /\/Filter(?![A-Za-z0-9_])\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (singleMatch?.[1]) return [singleMatch[1]];
	return [];
}

export function parseColorSpaceName(dictText: string): string | null {
	const arrayMatch = /\/ColorSpace(?![A-Za-z0-9_])\s*\[\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (arrayMatch?.[1]) return arrayMatch[1];
	const singleMatch = /\/ColorSpace(?![A-Za-z0-9_])\s*\/([A-Za-z0-9_]+)/.exec(dictText);
	if (singleMatch?.[1]) return singleMatch[1];
	return null;
}

export function parseDecodeParms(dictText: string): FlateDecodeParms {
	const match = /\/DecodeParms(?![A-Za-z0-9_])\s*(?:\[\s*)?<<([\s\S]*?)>>/.exec(dictText);
	const body = match?.[1] ?? "";
	if (!body) {
		return { predictor: 1, colors: null, bitsPerComponent: null, columns: null };
	}
	return {
		predictor: parseDirectIntegerField(body, "Predictor") ?? 1,
		colors: parseDirectIntegerField(body, "Colors"),
		bitsPerComponent: parseDirectIntegerField(body, "BitsPerComponent"),
		columns: parseDirectIntegerField(body, "Columns"),
	};
}

export function parseDecodeArray(dictText: string): readonly number[] | null {
	const match = /\/Decode(?![A-Za-z0-9_])\s*\[([^\]]*)\]/.exec(dictText);
	if (!match?.[1]) return null;
	const tokens = match[1].trim().split(/\s+/);
	const nums: number[] = [];
	for (const tok of tokens) {
		if (!tok) continue;
		const parsed = Number.parseFloat(tok);
		if (!Number.isFinite(parsed)) return null;
		nums.push(parsed);
	}
	return nums.length > 0 ? nums : null;
}

export function isImageDictionary(dictText: string): boolean {
	return /\/Subtype(?![A-Za-z0-9_])\s*\/Image(?![A-Za-z0-9_])/.test(dictText);
}

export function advancePastStreamEol(bytes: Uint8Array, streamKeywordEnd: number): number {
	if (bytes[streamKeywordEnd] === 0x0d && bytes[streamKeywordEnd + 1] === 0x0a) {
		return streamKeywordEnd + 2;
	}
	if (bytes[streamKeywordEnd] === 0x0a || bytes[streamKeywordEnd] === 0x0d) {
		return streamKeywordEnd + 1;
	}
	return streamKeywordEnd;
}

export function trimSingleTrailingEol(bytes: Uint8Array, start: number, end: number): number {
	if (end - start >= 2 && bytes[end - 2] === 0x0d && bytes[end - 1] === 0x0a) {
		return end - 2;
	}
	if (end - start >= 1 && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) {
		return end - 1;
	}
	return end;
}

export function locateStreamBounds(
	bytes: Uint8Array,
	streamDataStart: number,
	declaredLength: number | null,
): { readonly dataEnd: number; readonly nextScanPos: number } | null {
	if (declaredLength !== null && declaredLength >= 0 && streamDataStart + declaredLength <= bytes.length) {
		const candidateEnd = streamDataStart + declaredLength;
		let checkPos = candidateEnd;
		if (bytes[checkPos] === 0x0d && bytes[checkPos + 1] === 0x0a) checkPos += 2;
		else if (bytes[checkPos] === 0x0a || bytes[checkPos] === 0x0d) checkPos += 1;
		else if (bytes[checkPos] === 0x20) checkPos += 1;

		if (matchesAsciiAt(bytes, checkPos, "endstream")) {
			return {
				dataEnd: candidateEnd,
				nextScanPos: checkPos + 9,
			};
		}
	}

	const endstreamPos = indexOfAscii(bytes, "endstream", streamDataStart, bytes.length);
	if (endstreamPos === -1) return null;
	return {
		dataEnd: trimSingleTrailingEol(bytes, streamDataStart, endstreamPos),
		nextScanPos: endstreamPos + 9,
	};
}

function isKeywordAt(bytes: Uint8Array, pos: number, keyword: string): boolean {
	return (
		matchesAsciiAt(bytes, pos, keyword) &&
		isTokenBoundaryByte(pos > 0 ? bytes[pos - 1] : undefined) &&
		isTokenBoundaryByte(bytes[pos + keyword.length])
	);
}

function consumeDictToken(
	bytes: Uint8Array,
	state: PdfScanCursorState,
): "encrypted" | "continue" {
	if (state.unclosedDictBytesScanned < PDF_MAX_UNCLOSED_DICT_SCAN_BYTES) {
		const dictEnd = findMatchingDictEnd(bytes, state.cursor);
		if (dictEnd === -1) {
			state.unclosedDictBytesScanned += Math.min(
				PDF_MAX_DICT_SCAN_BYTES,
				bytes.length - state.cursor,
			);
			state.cursor += 2;
			return "continue";
		}
		if (containsEncryptToken(bytes, state.cursor, dictEnd)) {
			return "encrypted";
		}
		state.lastDictText = readAsciiSlice(bytes, state.cursor, dictEnd);
		state.cursor = dictEnd;
		return "continue";
	}
	state.cursor += 2;
	return "continue";
}

function consumeStreamToken(
	bytes: Uint8Array,
	state: PdfScanCursorState,
): PdfNextStreamEvent {
	const streamDataStart = advancePastStreamEol(bytes, state.cursor + 6);
	const dictText = state.lastDictText;
	const declaredLength = dictText !== null ? parseDirectIntegerField(dictText, "Length") : null;
	const bounds = locateStreamBounds(bytes, streamDataStart, declaredLength);
	state.lastDictText = null;

	if (bounds === null) {
		state.cursor = bytes.length;
		if (dictText !== null && isImageDictionary(dictText)) {
			return {
				kind: "truncated_image",
				objectNumber: state.currentObjectNumber,
				dictText,
			};
		}
		return { kind: "eof" };
	}

	state.cursor = bounds.nextScanPos;
	return {
		kind: "stream",
		objectNumber: state.currentObjectNumber,
		dictText,
		streamDataStart,
		dataEnd: bounds.dataEnd,
		nextScanPos: bounds.nextScanPos,
	};
}

/**
 * Single linear pass scanner over non-stream PDF bytes, skipping binary stream payloads so
 * `/Encrypt` or `obj` sequences inside JPEG/Flate streams never cause false positives.
 * Guards against quadratic unclosed-`<<` DoS via `PDF_MAX_UNCLOSED_DICT_SCAN_BYTES`.
 */
export function scanNextPdfStreamEvent(
	bytes: Uint8Array,
	state: PdfScanCursorState,
): PdfNextStreamEvent {
	while (state.cursor < bytes.length) {
		const b = bytes[state.cursor] ?? 0;

		if (b === 0x25) {
			while (state.cursor < bytes.length && bytes[state.cursor] !== 0x0a && bytes[state.cursor] !== 0x0d) {
				state.cursor++;
			}
			continue;
		}

		if (b === 0x2f && matchesAsciiAt(bytes, state.cursor, "/Encrypt") && isTokenBoundaryByte(bytes[state.cursor + 8])) {
			return { kind: "encrypted" };
		}

		if (b === 0x6f && isKeywordAt(bytes, state.cursor, "obj")) {
			const objNum = parseIndirectObjectHeader(bytes, state.cursor);
			if (objNum !== null) {
				state.currentObjectNumber = objNum;
				state.lastDictText = null;
			}
			state.cursor += 3;
			continue;
		}

		if (b === 0x3c && bytes[state.cursor + 1] === 0x3c) {
			if (consumeDictToken(bytes, state) === "encrypted") {
				return { kind: "encrypted" };
			}
			continue;
		}

		if (b === 0x73 && isKeywordAt(bytes, state.cursor, "stream")) {
			return consumeStreamToken(bytes, state);
		}

		state.cursor++;
	}

	return { kind: "eof" };
}
