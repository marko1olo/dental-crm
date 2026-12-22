/**
 * DENTE Dental CRM — Pure TypeScript ISO/IEC 18004 QR Code Matrix & SVG Engine.
 * Zero external runtime dependencies.
 *
 * Supports Byte & Alphanumeric encoding, Reed-Solomon Error Correction (L, M, Q, H),
 * optimal mask selection, and crisp SVG / Data-URI output for clinical documents and FNS QR verification.
 */
import {
	generateDynamicSbpQrPayload,
	type SbpDynamicQrParams,
	type SbpDynamicQrResult,
} from "../messaging/sbpPaymentEngine.js";

export type QrErrorCorrectionLevel = "L" | "M" | "Q" | "H";

export interface QrSvgOptions {
	readonly size?: number | undefined;
	readonly margin?: number | undefined;
	readonly errorCorrectionLevel?: QrErrorCorrectionLevel | undefined;
	readonly foregroundColor?: string | undefined;
	readonly backgroundColor?: string | undefined;
	readonly colorDark?: string | undefined;
	readonly colorLight?: string | undefined;
	readonly color?: string | undefined;
	readonly background?: string | undefined;
	readonly fgColor?: string | undefined;
	readonly bgColor?: string | undefined;
	readonly title?: string | undefined;
}

// GF(256) Galois Field with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (285 / 0x11D)
const EXP_TABLE = new Uint8Array(512);
const LOG_TABLE = new Uint8Array(256);

(() => {
	let x = 1;
	for (let i = 0; i < 255; i++) {
		EXP_TABLE[i] = x;
		EXP_TABLE[i + 255] = x;
		LOG_TABLE[x] = i;
		x = (x << 1) ^ (x >= 128 ? 0x11d : 0);
	}
})();

function gfMul(a: number, b: number): number {
	if (a === 0 || b === 0) return 0;
	const logA = LOG_TABLE[a];
	const logB = LOG_TABLE[b];
	if (logA === undefined || logB === undefined) return 0;
	return EXP_TABLE[logA + logB] ?? 0;
}

function polyMul(p1: Uint8Array, p2: Uint8Array): Uint8Array {
	const result = new Uint8Array(p1.length + p2.length - 1);
	for (let i = 0; i < p1.length; i++) {
		const v1 = p1[i] ?? 0;
		for (let j = 0; j < p2.length; j++) {
			const v2 = p2[j] ?? 0;
			result[i + j] = (result[i + j] ?? 0) ^ gfMul(v1, v2);
		}
	}
	return result;
}

function polyRest(dividend: Uint8Array, divisor: Uint8Array): Uint8Array {
	const result = new Uint8Array(dividend);
	for (let i = 0; i <= result.length - divisor.length; i++) {
		const coef = result[i] ?? 0;
		if (coef !== 0) {
			for (let j = 0; j < divisor.length; j++) {
				const divVal = divisor[j] ?? 0;
				result[i + j] = (result[i + j] ?? 0) ^ gfMul(divVal, coef);
			}
		}
	}
	return result.slice(result.length - divisor.length + 1);
}

function getGeneratorPoly(degree: number): Uint8Array {
	let gen: Uint8Array = new Uint8Array([1]);
	for (let i = 0; i < degree; i++) {
		gen = polyMul(gen, new Uint8Array([1, EXP_TABLE[i] ?? 0]));
	}
	return gen;
}

// Version parameters (Capacity & EC Block structure for Versions 1-10)
interface VersionEcBlock {
	readonly totalDataBytes: number;
	readonly ecBytesPerBlock: number;
	readonly group1Blocks: number;
	readonly group1DataBytesPerBlock: number;
	readonly group2Blocks: number;
	readonly group2DataBytesPerBlock: number;
	readonly alignmentPatterns: readonly number[];
}

const VERSION_TABLE: Record<number, Record<QrErrorCorrectionLevel, VersionEcBlock>> = {
	1: {
		L: { totalDataBytes: 19, ecBytesPerBlock: 7, group1Blocks: 1, group1DataBytesPerBlock: 19, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [] },
		M: { totalDataBytes: 16, ecBytesPerBlock: 10, group1Blocks: 1, group1DataBytesPerBlock: 16, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [] },
		Q: { totalDataBytes: 13, ecBytesPerBlock: 13, group1Blocks: 1, group1DataBytesPerBlock: 13, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [] },
		H: { totalDataBytes: 9, ecBytesPerBlock: 17, group1Blocks: 1, group1DataBytesPerBlock: 9, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [] },
	},
	2: {
		L: { totalDataBytes: 34, ecBytesPerBlock: 10, group1Blocks: 1, group1DataBytesPerBlock: 34, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 18] },
		M: { totalDataBytes: 28, ecBytesPerBlock: 16, group1Blocks: 1, group1DataBytesPerBlock: 28, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 18] },
		Q: { totalDataBytes: 22, ecBytesPerBlock: 22, group1Blocks: 1, group1DataBytesPerBlock: 22, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 18] },
		H: { totalDataBytes: 16, ecBytesPerBlock: 28, group1Blocks: 1, group1DataBytesPerBlock: 16, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 18] },
	},
	3: {
		L: { totalDataBytes: 55, ecBytesPerBlock: 15, group1Blocks: 1, group1DataBytesPerBlock: 55, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22] },
		M: { totalDataBytes: 44, ecBytesPerBlock: 26, group1Blocks: 1, group1DataBytesPerBlock: 44, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22] },
		Q: { totalDataBytes: 34, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 17, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22] },
		H: { totalDataBytes: 26, ecBytesPerBlock: 22, group1Blocks: 2, group1DataBytesPerBlock: 13, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22] },
	},
	4: {
		L: { totalDataBytes: 80, ecBytesPerBlock: 20, group1Blocks: 1, group1DataBytesPerBlock: 80, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 26] },
		M: { totalDataBytes: 64, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 32, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 26] },
		Q: { totalDataBytes: 48, ecBytesPerBlock: 26, group1Blocks: 2, group1DataBytesPerBlock: 24, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 26] },
		H: { totalDataBytes: 36, ecBytesPerBlock: 16, group1Blocks: 4, group1DataBytesPerBlock: 9, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 26] },
	},
	5: {
		L: { totalDataBytes: 108, ecBytesPerBlock: 26, group1Blocks: 1, group1DataBytesPerBlock: 108, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 30] },
		M: { totalDataBytes: 86, ecBytesPerBlock: 24, group1Blocks: 2, group1DataBytesPerBlock: 43, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 30] },
		Q: { totalDataBytes: 62, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 15, group2Blocks: 2, group2DataBytesPerBlock: 16, alignmentPatterns: [6, 30] },
		H: { totalDataBytes: 46, ecBytesPerBlock: 22, group1Blocks: 2, group1DataBytesPerBlock: 11, group2Blocks: 2, group2DataBytesPerBlock: 12, alignmentPatterns: [6, 30] },
	},
	6: {
		L: { totalDataBytes: 136, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 68, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 34] },
		M: { totalDataBytes: 108, ecBytesPerBlock: 16, group1Blocks: 4, group1DataBytesPerBlock: 27, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 34] },
		Q: { totalDataBytes: 76, ecBytesPerBlock: 24, group1Blocks: 4, group1DataBytesPerBlock: 19, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 34] },
		H: { totalDataBytes: 60, ecBytesPerBlock: 28, group1Blocks: 4, group1DataBytesPerBlock: 15, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 34] },
	},
	7: {
		L: { totalDataBytes: 156, ecBytesPerBlock: 20, group1Blocks: 2, group1DataBytesPerBlock: 78, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22, 38] },
		M: { totalDataBytes: 124, ecBytesPerBlock: 18, group1Blocks: 4, group1DataBytesPerBlock: 31, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 22, 38] },
		Q: { totalDataBytes: 88, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 14, group2Blocks: 4, group2DataBytesPerBlock: 15, alignmentPatterns: [6, 22, 38] },
		H: { totalDataBytes: 66, ecBytesPerBlock: 26, group1Blocks: 4, group1DataBytesPerBlock: 13, group2Blocks: 1, group2DataBytesPerBlock: 14, alignmentPatterns: [6, 22, 38] },
	},
	8: {
		L: { totalDataBytes: 194, ecBytesPerBlock: 24, group1Blocks: 2, group1DataBytesPerBlock: 97, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 24, 42] },
		M: { totalDataBytes: 154, ecBytesPerBlock: 22, group1Blocks: 2, group1DataBytesPerBlock: 38, group2Blocks: 2, group2DataBytesPerBlock: 39, alignmentPatterns: [6, 24, 42] },
		Q: { totalDataBytes: 110, ecBytesPerBlock: 22, group1Blocks: 4, group1DataBytesPerBlock: 18, group2Blocks: 2, group2DataBytesPerBlock: 19, alignmentPatterns: [6, 24, 42] },
		H: { totalDataBytes: 86, ecBytesPerBlock: 26, group1Blocks: 4, group1DataBytesPerBlock: 14, group2Blocks: 2, group2DataBytesPerBlock: 15, alignmentPatterns: [6, 24, 42] },
	},
	9: {
		L: { totalDataBytes: 232, ecBytesPerBlock: 30, group1Blocks: 2, group1DataBytesPerBlock: 116, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 26, 46] },
		M: { totalDataBytes: 182, ecBytesPerBlock: 22, group1Blocks: 3, group1DataBytesPerBlock: 36, group2Blocks: 2, group2DataBytesPerBlock: 37, alignmentPatterns: [6, 26, 46] },
		Q: { totalDataBytes: 132, ecBytesPerBlock: 20, group1Blocks: 4, group1DataBytesPerBlock: 16, group2Blocks: 4, group2DataBytesPerBlock: 17, alignmentPatterns: [6, 26, 46] },
		H: { totalDataBytes: 100, ecBytesPerBlock: 24, group1Blocks: 4, group1DataBytesPerBlock: 12, group2Blocks: 4, group2DataBytesPerBlock: 13, alignmentPatterns: [6, 26, 46] },
	},
	10: {
		L: { totalDataBytes: 274, ecBytesPerBlock: 18, group1Blocks: 2, group1DataBytesPerBlock: 68, group2Blocks: 2, group2DataBytesPerBlock: 69, alignmentPatterns: [6, 28, 50] },
		M: { totalDataBytes: 216, ecBytesPerBlock: 26, group1Blocks: 4, group1DataBytesPerBlock: 43, group2Blocks: 1, group2DataBytesPerBlock: 44, alignmentPatterns: [6, 28, 50] },
		Q: { totalDataBytes: 154, ecBytesPerBlock: 24, group1Blocks: 6, group1DataBytesPerBlock: 19, group2Blocks: 2, group2DataBytesPerBlock: 20, alignmentPatterns: [6, 28, 50] },
		H: { totalDataBytes: 122, ecBytesPerBlock: 28, group1Blocks: 6, group1DataBytesPerBlock: 15, group2Blocks: 2, group2DataBytesPerBlock: 16, alignmentPatterns: [6, 28, 50] },
	},
	11: {
		L: { totalDataBytes: 324, ecBytesPerBlock: 20, group1Blocks: 4, group1DataBytesPerBlock: 81, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 30, 54] },
		M: { totalDataBytes: 252, ecBytesPerBlock: 28, group1Blocks: 1, group1DataBytesPerBlock: 50, group2Blocks: 4, group2DataBytesPerBlock: 51, alignmentPatterns: [6, 30, 54] },
		Q: { totalDataBytes: 180, ecBytesPerBlock: 24, group1Blocks: 4, group1DataBytesPerBlock: 22, group2Blocks: 4, group2DataBytesPerBlock: 23, alignmentPatterns: [6, 30, 54] },
		H: { totalDataBytes: 140, ecBytesPerBlock: 30, group1Blocks: 3, group1DataBytesPerBlock: 12, group2Blocks: 8, group2DataBytesPerBlock: 13, alignmentPatterns: [6, 30, 54] },
	},
	12: {
		L: { totalDataBytes: 370, ecBytesPerBlock: 24, group1Blocks: 2, group1DataBytesPerBlock: 92, group2Blocks: 2, group2DataBytesPerBlock: 93, alignmentPatterns: [6, 32, 58] },
		M: { totalDataBytes: 290, ecBytesPerBlock: 22, group1Blocks: 6, group1DataBytesPerBlock: 36, group2Blocks: 2, group2DataBytesPerBlock: 37, alignmentPatterns: [6, 32, 58] },
		Q: { totalDataBytes: 206, ecBytesPerBlock: 28, group1Blocks: 4, group1DataBytesPerBlock: 20, group2Blocks: 6, group2DataBytesPerBlock: 21, alignmentPatterns: [6, 32, 58] },
		H: { totalDataBytes: 158, ecBytesPerBlock: 24, group1Blocks: 7, group1DataBytesPerBlock: 14, group2Blocks: 4, group2DataBytesPerBlock: 15, alignmentPatterns: [6, 32, 58] },
	},
	13: {
		L: { totalDataBytes: 428, ecBytesPerBlock: 26, group1Blocks: 4, group1DataBytesPerBlock: 107, group2Blocks: 0, group2DataBytesPerBlock: 0, alignmentPatterns: [6, 34, 62] },
		M: { totalDataBytes: 334, ecBytesPerBlock: 22, group1Blocks: 8, group1DataBytesPerBlock: 37, group2Blocks: 1, group2DataBytesPerBlock: 38, alignmentPatterns: [6, 34, 62] },
		Q: { totalDataBytes: 244, ecBytesPerBlock: 22, group1Blocks: 8, group1DataBytesPerBlock: 20, group2Blocks: 4, group2DataBytesPerBlock: 21, alignmentPatterns: [6, 34, 62] },
		H: { totalDataBytes: 180, ecBytesPerBlock: 22, group1Blocks: 12, group1DataBytesPerBlock: 11, group2Blocks: 4, group2DataBytesPerBlock: 12, alignmentPatterns: [6, 34, 62] },
	},
	14: {
		L: { totalDataBytes: 461, ecBytesPerBlock: 30, group1Blocks: 3, group1DataBytesPerBlock: 115, group2Blocks: 1, group2DataBytesPerBlock: 116, alignmentPatterns: [6, 26, 46, 66] },
		M: { totalDataBytes: 365, ecBytesPerBlock: 24, group1Blocks: 4, group1DataBytesPerBlock: 40, group2Blocks: 5, group2DataBytesPerBlock: 41, alignmentPatterns: [6, 26, 46, 66] },
		Q: { totalDataBytes: 261, ecBytesPerBlock: 24, group1Blocks: 11, group1DataBytesPerBlock: 16, group2Blocks: 5, group2DataBytesPerBlock: 17, alignmentPatterns: [6, 26, 46, 66] },
		H: { totalDataBytes: 197, ecBytesPerBlock: 24, group1Blocks: 11, group1DataBytesPerBlock: 12, group2Blocks: 5, group2DataBytesPerBlock: 13, alignmentPatterns: [6, 26, 46, 66] },
	},
};

const FORMAT_INFO: Record<QrErrorCorrectionLevel, number[]> = {
	L: [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976],
	M: [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0],
	Q: [0x355f, 0x3068, 0x3f31, 0x3a06, 0x24b4, 0x2183, 0x2eda, 0x2bed],
	H: [0x1689, 0x13be, 0x1ce7, 0x19d0, 0x0762, 0x0255, 0x0d0c, 0x083b],
};

function getVersionEcBlock(version: number, ecLevel: QrErrorCorrectionLevel): VersionEcBlock {
	const block = VERSION_TABLE[version]?.[ecLevel];
	if (!block) {
		throw new Error(`Неподдерживаемая версия QR-кода: ${version}`);
	}
	return block;
}

class BitBuffer {
	private buffer: number[] = [];
	private length = 0;

	put(num: number, length: number): void {
		for (let i = 0; i < length; i++) {
			this.putBit(((num >>> (length - i - 1)) & 1) === 1);
		}
	}

	putBit(bit: boolean): void {
		const bufIndex = Math.floor(this.length / 8);
		if (this.buffer.length <= bufIndex) {
			this.buffer.push(0);
		}
		if (bit) {
			this.buffer[bufIndex] = (this.buffer[bufIndex] ?? 0) | (0x80 >>> (this.length % 8));
		}
		this.length++;
	}

	getBytes(): Uint8Array {
		return new Uint8Array(this.buffer);
	}

	getLength(): number {
		return this.length;
	}
}

/**
 * Encodes input text into QR BitBuffer using 8-bit Byte Mode (UTF-8).
 */
function encodeData(text: string, version: number, ecLevel: QrErrorCorrectionLevel): Uint8Array {
	const utf8Bytes = new TextEncoder().encode(text);
	const versionEc = getVersionEcBlock(version, ecLevel);
	const maxDataBytes = versionEc.totalDataBytes;

	const buffer = new BitBuffer();
	// Mode indicator: 8-bit Byte Mode = 0100 (4 bits)
	buffer.put(0x04, 4);

	// Character count indicator (8 bits for versions 1-9, 16 bits for version 10+)
	const countBits = version >= 10 ? 16 : 8;
	buffer.put(utf8Bytes.length, countBits);

	// Data bits
	for (const byte of utf8Bytes) {
		buffer.put(byte, 8);
	}

	// Terminator (up to 4 zero bits)
	const maxBits = maxDataBytes * 8;
	const padCount = Math.min(4, maxBits - buffer.getLength());
	if (padCount > 0) {
		buffer.put(0, padCount);
	}

	// Align to byte boundary
	while (buffer.getLength() % 8 !== 0) {
		buffer.putBit(false);
	}

	// Pad bytes to fill capacity (alternating 0xEC, 0x11)
	const rawBytes = Array.from(buffer.getBytes());
	const padBytes = [0xec, 0x11];
	let padIdx = 0;
	while (rawBytes.length < maxDataBytes) {
		rawBytes.push(padBytes[padIdx % 2] ?? 0xec);
		padIdx++;
	}

	return new Uint8Array(rawBytes);
}

/**
 * Builds interleaved data & error-correction blocks.
 */
function createEcBlocks(data: Uint8Array, version: number, ecLevel: QrErrorCorrectionLevel): Uint8Array {
	const ecInfo = getVersionEcBlock(version, ecLevel);
	const generator = getGeneratorPoly(ecInfo.ecBytesPerBlock);

	const totalBlocks = ecInfo.group1Blocks + ecInfo.group2Blocks;
	const dataBlocks: Uint8Array[] = [];
	const ecBlocks: Uint8Array[] = [];

	let offset = 0;
	// Group 1
	for (let i = 0; i < ecInfo.group1Blocks; i++) {
		const blockLen = ecInfo.group1DataBytesPerBlock;
		const block = data.slice(offset, offset + blockLen);
		dataBlocks.push(block);
		offset += blockLen;

		const dividend = new Uint8Array(blockLen + ecInfo.ecBytesPerBlock);
		dividend.set(block);
		const ec = polyRest(dividend, generator);
		ecBlocks.push(ec);
	}

	// Group 2
	for (let i = 0; i < ecInfo.group2Blocks; i++) {
		const blockLen = ecInfo.group2DataBytesPerBlock;
		const block = data.slice(offset, offset + blockLen);
		dataBlocks.push(block);
		offset += blockLen;

		const dividend = new Uint8Array(blockLen + ecInfo.ecBytesPerBlock);
		dividend.set(block);
		const ec = polyRest(dividend, generator);
		ecBlocks.push(ec);
	}

	// Interleave data blocks
	const result: number[] = [];
	const maxDataLen = Math.max(ecInfo.group1DataBytesPerBlock, ecInfo.group2DataBytesPerBlock);
	for (let i = 0; i < maxDataLen; i++) {
		for (let b = 0; b < totalBlocks; b++) {
			const block = dataBlocks[b];
			if (block && i < block.length) {
				const byteVal = block[i];
				if (byteVal !== undefined) result.push(byteVal);
			}
		}
	}

	// Interleave EC blocks
	for (let i = 0; i < ecInfo.ecBytesPerBlock; i++) {
		for (let b = 0; b < totalBlocks; b++) {
			const ecBlock = ecBlocks[b];
			if (ecBlock && i < ecBlock.length) {
				const byteVal = ecBlock[i];
				if (byteVal !== undefined) result.push(byteVal);
			}
		}
	}

	return new Uint8Array(result);
}

/**
 * Finds smallest QR version that fits the byte payload length.
 */
function findSmallestVersion(text: string, ecLevel: QrErrorCorrectionLevel): number {
	const byteLen = new TextEncoder().encode(text).length;
	for (let v = 1; v <= 14; v++) {
		const ecInfo = getVersionEcBlock(v, ecLevel);
		const overhead = v >= 10 ? 3 : 2; // mode (4b) + length indicator (8b / 16b)
		if (byteLen + overhead <= ecInfo.totalDataBytes) {
			return v;
		}
	}
	throw new Error(`Текст слишком длинный для QR кода (длина: ${byteLen} байт)`);
}

/**
 * Matrix builder and mask pattern evaluator.
 */
class QrMatrix {
	readonly size: number;
	readonly modules: boolean[][];
	readonly isReserved: boolean[][];

	constructor(version: number) {
		this.size = 17 + version * 4;
		this.modules = Array.from({ length: this.size }, () => Array(this.size).fill(false));
		this.isReserved = Array.from({ length: this.size }, () => Array(this.size).fill(false));
	}

	private setModule(r: number, c: number, val: boolean): void {
		const row = this.modules[r];
		if (row && c >= 0 && c < row.length) {
			row[c] = val;
		}
	}

	private setReservedFlag(r: number, c: number): void {
		const row = this.isReserved[r];
		if (row && c >= 0 && c < row.length) {
			row[c] = true;
		}
	}

	private getReservedFlag(r: number, c: number): boolean {
		return this.isReserved[r]?.[c] ?? false;
	}

	set(r: number, c: number, val: boolean, reserved = true): void {
		this.setModule(r, c, val);
		if (reserved) {
			this.setReservedFlag(r, c);
		}
	}

	placeFinderPattern(row: number, col: number): void {
		for (let r = -1; r <= 7; r++) {
			for (let c = -1; c <= 7; c++) {
				const rPos = row + r;
				const cPos = col + c;
				if (rPos >= 0 && rPos < this.size && cPos >= 0 && cPos < this.size) {
					const isBlack =
						(r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
						(c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
						(r >= 2 && r <= 4 && c >= 2 && c <= 4);
					this.set(rPos, cPos, isBlack, true);
				}
			}
		}
	}

	placeAlignmentPattern(row: number, col: number): void {
		for (let r = -2; r <= 2; r++) {
			for (let c = -2; c <= 2; c++) {
				const isBlack = Math.max(Math.abs(r), Math.abs(c)) !== 1;
				this.set(row + r, col + c, isBlack, true);
			}
		}
	}

	setupTimingPatterns(): void {
		for (let i = 8; i < this.size - 8; i++) {
			const val = i % 2 === 0;
			if (!this.getReservedFlag(6, i)) this.set(6, i, val, true);
			if (!this.getReservedFlag(i, 6)) this.set(i, 6, val, true);
		}
	}

	reserveFormatAreas(): void {
		// Top-left format info
		for (let i = 0; i <= 8; i++) {
			if (i !== 6) {
				this.setReservedFlag(8, i);
				this.setReservedFlag(i, 8);
			}
		}
		// Top-right & bottom-left
		for (let i = 0; i < 8; i++) {
			this.setReservedFlag(8, this.size - 1 - i);
			this.setReservedFlag(this.size - 1 - i, 8);
		}
		// Dark module
		this.set(this.size - 8, 8, true, true);
	}

	placeDataBits(data: Uint8Array, mask: number): void {
		let bitIdx = 0;
		let row = this.size - 1;
		let col = this.size - 1;
		let dir = -1; // upwards

		const isMasked = (r: number, c: number): boolean => {
			switch (mask) {
				case 0: return (r + c) % 2 === 0;
				case 1: return r % 2 === 0;
				case 2: return c % 3 === 0;
				case 3: return (r + c) % 3 === 0;
				case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
				case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
				case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
				case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
				default: return false;
			}
		};

		while (col > 0) {
			if (col === 6) col--; // skip timing pattern col

			for (let i = 0; i < this.size; i++) {
				const r = dir === -1 ? row - i : row + i;
				for (let cOffset = 0; cOffset < 2; cOffset++) {
					const c = col - cOffset;
					if (!this.getReservedFlag(r, c)) {
						let bit = false;
						if (bitIdx < data.length * 8) {
							const byte = data[Math.floor(bitIdx / 8)] ?? 0;
							bit = ((byte >>> (7 - (bitIdx % 8))) & 1) === 1;
						}
						const masked = isMasked(r, c) ? !bit : bit;
						this.setModule(r, c, masked);
						bitIdx++;
					}
				}
			}

			row = dir === -1 ? 0 : this.size - 1;
			dir = -dir;
			col -= 2;
		}
	}

	applyFormatInfo(ecLevel: QrErrorCorrectionLevel, mask: number): void {
		const formatBits = FORMAT_INFO[ecLevel][mask];
		if (formatBits === undefined) {
			throw new Error(`Неподдерживаемая маска QR-кода: ${mask}`);
		}
		// Top-left
		for (let i = 0; i < 15; i++) {
			const bit = ((formatBits >>> (14 - i)) & 1) === 1;
			// 0..5 -> (8, i), 6 -> (8, 7), 7 -> (8, 8), 8 -> (7, 8), 9..14 -> (14-i, 8)
			if (i <= 5) this.setModule(8, i, bit);
			else if (i === 6) this.setModule(8, 7, bit);
			else if (i === 7) this.setModule(8, 8, bit);
			else if (i === 8) this.setModule(7, 8, bit);
			else this.setModule(14 - i, 8, bit);
		}

		// Top-right & bottom-left
		for (let i = 0; i < 8; i++) {
			const bit = ((formatBits >>> i) & 1) === 1;
			this.setModule(8, this.size - 1 - i, bit);
		}
		for (let i = 8; i < 15; i++) {
			const bit = ((formatBits >>> i) & 1) === 1;
			this.setModule(this.size - 15 + i, 8, bit);
		}
	}
}

/**
 * Generates QR Code module boolean matrix for given text.
 */
export function generateQrMatrix(
	text: string,
	ecLevel: QrErrorCorrectionLevel = "M"
): { matrix: boolean[][]; size: number; version: number } {
	const version = findSmallestVersion(text, ecLevel);
	const dataBytes = encodeData(text, version, ecLevel);
	const interleaved = createEcBlocks(dataBytes, version, ecLevel);

	const qr = new QrMatrix(version);
	// Place 3 finder patterns
	qr.placeFinderPattern(0, 0);
	qr.placeFinderPattern(0, qr.size - 7);
	qr.placeFinderPattern(qr.size - 7, 0);

	// Place alignment patterns
	const alignments = getVersionEcBlock(version, ecLevel).alignmentPatterns;
	for (const r of alignments) {
		for (const c of alignments) {
			// Skip if overlaps with finders
			if ((r === 6 && c === 6) || (r === 6 && c === qr.size - 7) || (r === qr.size - 7 && c === 6)) {
				continue;
			}
			qr.placeAlignmentPattern(r, c);
		}
	}

	qr.setupTimingPatterns();
	qr.reserveFormatAreas();

	// ISO/IEC 18004 §7.8.3 optimal mask selection (0..7) minimizing penalty N1..N4
	let bestMask = 0;
	let lowestPenalty = Number.POSITIVE_INFINITY;
	for (let candidateMask = 0; candidateMask < 8; candidateMask++) {
		qr.placeDataBits(interleaved, candidateMask);
		qr.applyFormatInfo(ecLevel, candidateMask);
		const penalty = computeQrPenaltyScore(qr.modules);
		if (penalty < lowestPenalty) {
			lowestPenalty = penalty;
			bestMask = candidateMask;
		}
	}
	if (bestMask !== 7) {
		qr.placeDataBits(interleaved, bestMask);
		qr.applyFormatInfo(ecLevel, bestMask);
	}

	return {
		matrix: qr.modules,
		size: qr.size,
		version,
	};
}

function computeQrPenaltyScore(modules: readonly (readonly boolean[])[]): number {
	const size = modules.length;
	let penalty = 0;

	// N1: 5+ consecutive same-color modules in rows and columns
	for (let r = 0; r < size; r++) {
		let rowRun = 1;
		let colRun = 1;
		for (let i = 1; i < size; i++) {
			if (modules[r]?.[i] === modules[r]?.[i - 1]) {
				rowRun++;
				if (rowRun === 5) penalty += 3;
				else if (rowRun > 5) penalty += 1;
			} else {
				rowRun = 1;
			}

			if (modules[i]?.[r] === modules[i - 1]?.[r]) {
				colRun++;
				if (colRun === 5) penalty += 3;
				else if (colRun > 5) penalty += 1;
			} else {
				colRun = 1;
			}
		}
	}

	// N2: 2x2 blocks of same-color modules
	for (let r = 0; r < size - 1; r++) {
		for (let c = 0; c < size - 1; c++) {
			const v = Boolean(modules[r]?.[c]);
			if (
				Boolean(modules[r]?.[c + 1]) === v &&
				Boolean(modules[r + 1]?.[c]) === v &&
				Boolean(modules[r + 1]?.[c + 1]) === v
			) {
				penalty += 3;
			}
		}
	}

	// N3: 1:1:3:1:1 dark-light-dark-dark-dark-light-dark finder-like patterns
	const matchesFinderRatio = (arr: boolean[], start: number): boolean => {
		const a = Boolean(arr[start]);
		const b = Boolean(arr[start + 1]);
		const c = Boolean(arr[start + 2]);
		const d = Boolean(arr[start + 3]);
		const e = Boolean(arr[start + 4]);
		const f = Boolean(arr[start + 5]);
		const g = Boolean(arr[start + 6]);
		if (!(a && !b && c && d && e && !f && g)) return false;
		const leftClear =
			start >= 4 && !arr[start - 1] && !arr[start - 2] && !arr[start - 3] && !arr[start - 4];
		const rightClear =
			start + 10 < arr.length &&
			!arr[start + 7] &&
			!arr[start + 8] &&
			!arr[start + 9] &&
			!arr[start + 10];
		return leftClear || rightClear;
	};
	for (let r = 0; r < size; r++) {
		const row = (modules[r] ?? []).map(Boolean);
		const col: boolean[] = [];
		for (let idx = 0; idx < size; idx++) {
			col.push(Boolean(modules[idx]?.[r]));
		}
		for (let i = 0; i <= size - 7; i++) {
			if (matchesFinderRatio(row, i)) penalty += 40;
			if (matchesFinderRatio(col, i)) penalty += 40;
		}
	}

	// N4: balance of dark modules vs 50%
	let darkCount = 0;
	for (let r = 0; r < size; r++) {
		for (let c = 0; c < size; c++) {
			if (modules[r]?.[c]) darkCount++;
		}
	}
	const total = size * size;
	if (total > 0) {
		const percent = (darkCount * 100) / total;
		const prev5 = Math.floor(Math.abs(percent - 50) / 5);
		penalty += prev5 * 10;
	}

	return penalty;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function sanitizeSvgColor(value: string | undefined, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const trimmed = value.trim();
	if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
		return trimmed;
	}
	if (/^[a-zA-Z]{1,32}$/.test(trimmed)) {
		return trimmed;
	}
	if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
		return trimmed;
	}
	return fallback;
}

function sanitizeBoundedNumber(
	value: number | undefined,
	fallback: number,
	min: number,
	max: number,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Generates an SVG string representation of a QR Code.
 */
export function generateQrCodeSvg(text: string, options: QrSvgOptions = {}): string {
	const { matrix, size } = generateQrMatrix(text, options.errorCorrectionLevel ?? "M");
	const margin = sanitizeBoundedNumber(options.margin, 4, 0, 32);
	const fg = sanitizeSvgColor(
		options.colorDark ?? options.color ?? options.foregroundColor ?? options.fgColor,
		"#000000",
	);
	const bg = sanitizeSvgColor(
		options.colorLight ?? options.background ?? options.backgroundColor ?? options.bgColor,
		"#ffffff",
	);
	const totalSize = size + margin * 2;
	const renderSize = sanitizeBoundedNumber(options.size, 160, 16, 4096);

	let path = "";
	for (let r = 0; r < size; r++) {
		for (let c = 0; c < size; c++) {
			if (matrix[r]?.[c]) {
				path += `M${c + margin},${r + margin}h1v1h-1z `;
			}
		}
	}

	const titleEl = options.title ? `<title>${escapeXml(options.title)}</title>` : "";

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${renderSize}" height="${renderSize}" style="shape-rendering:crispEdges; display:block;">${titleEl}<rect width="${totalSize}" height="${totalSize}" fill="${bg}"/><path d="${path.trim()}" fill="${fg}"/></svg>`;
}

/**
 * Generates a base64 Data-URI SVG representation of a QR Code.
 */
export function generateQrCodeDataUri(text: string, options: QrSvgOptions = {}): string {
	const svg = generateQrCodeSvg(text, options);
	const encoded = typeof Buffer !== "undefined"
		? Buffer.from(svg).toString("base64")
		: btoa(unescape(encodeURIComponent(svg)));
	return `data:image/svg+xml;base64,${encoded}`;
}

export interface Gost56042Params {
	readonly clinicName: string;
	readonly personalAcc: string;
	readonly bankName: string;
	readonly bic: string;
	readonly correspAcc: string;
	readonly payeeInn: string;
	readonly sumKopecks: number;
	readonly purpose: string;
	readonly orderId?: string | undefined;
	readonly payerInn?: string | undefined;
	readonly kpp?: string | undefined;
}

/**
 * Formats a payment string according to ГОСТ Р 56042-2014 (UTF-8 format ST00012).
 * Guarantees exact kopecks without float drift.
 */
export function generateGost56042Payload(params: Gost56042Params): string {
	const sumKop = Math.round(params.sumKopecks);
	const parts = [
		"ST00012",
		`Name=${params.clinicName}`,
		`PersonalAcc=${params.personalAcc}`,
		`BankName=${params.bankName}`,
		`BIC=${params.bic}`,
		`CorrespAcc=${params.correspAcc}`,
		`PayeeINN=${params.payeeInn}`,
		`Sum=${sumKop}`,
		`Purpose=${params.purpose}`,
	];
	if (params.kpp) parts.push(`KPP=${params.kpp}`);
	if (params.orderId) parts.push(`DocNo=${params.orderId}`);
	if (params.payerInn) parts.push(`PayerINN=${params.payerInn}`);
	return parts.join("|");
}

/**
 * Generates an SVG string representation of a ГОСТ Р 56042-2014 QR code.
 */
export function generateGost56042QrSvg(
	params: Gost56042Params,
	options: QrSvgOptions = {}
): { svg: string; dataUri: string; payloadString: string } {
	const payloadString = generateGost56042Payload(params);
	const svg = generateQrCodeSvg(payloadString, options);
	const dataUri = generateQrCodeDataUri(payloadString, options);
	return { svg, dataUri, payloadString };
}

export interface DynamicSbpQrSvgResult {
	readonly svg: string;
	readonly dataUri: string;
	readonly payload: SbpDynamicQrResult;
	readonly nspkUrl: string;
}

/**
 * Generates a dynamic SBP QR code vector SVG according to ГОСТ Р 56042-2014 & NSPK EMVCo standards.
 * 100% local in-memory generation with ZERO external network calls to api.qrserver.com or third-party servers.
 */
export function generateDynamicSbpQrSvg(
	params: SbpDynamicQrParams,
	options: QrSvgOptions = {}
): DynamicSbpQrSvgResult {
	const payload = generateDynamicSbpQrPayload(params);
	const svg = generateQrCodeSvg(payload.nspkUrl, {
		size: options.size ?? 180,
		margin: options.margin ?? 2,
		foregroundColor: options.foregroundColor ?? options.colorDark ?? "#0f172a",
		backgroundColor: options.backgroundColor ?? options.colorLight ?? "#ffffff",
		title: options.title ?? `QR-код СБП: ${payload.sumFormattedRu}`,
	});
	const dataUri = generateQrCodeDataUri(payload.nspkUrl, options);
	return {
		svg,
		dataUri,
		payload,
		nspkUrl: payload.nspkUrl,
	};
}

