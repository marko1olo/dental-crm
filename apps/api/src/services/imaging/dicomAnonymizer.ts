/**
 * dicomAnonymizer.ts — Канонический SSOT бинарного обезличивания DICOM Part 10 по 152-ФЗ (паритет `anon.pyd`).
 *
 * Особенности:
 * - Корректно разбирает Implicit VR LE (`1.2.840.10008.1.2`), Explicit VR LE (`1.2.840.10008.1.2.1`)
 *   и Explicit VR BE (`1.2.840.10008.1.2.2`), а также Group `0002` File Meta Info и вложенные `SQ`.
 * - Обезличивает строго in-place (с сохранением точных смещений, длин Sequence, `TransferSyntaxUID`,
 *   `MediaStorageSOPInstanceUID === SOPInstanceUID` и вокселей `PixelData (7FE0,0010)` побайтово 1:1).
 * - Очищает приватные XML-атрибуты КЛКТ (например, `(000D,1000)` `CBCT_patient_name`,
 *   `CBCT_patient_id`, `CBCT_exam_id` от Instrumentarium/PaloDEx) с сохранением калибровки.
 * - Поддерживает `ISO_IR 192` (UTF-8) без разрыва многобайтовых символов при усечении.
 * - При повреждённом/не-Part10/сжатом заголовке бросает {@link DicomAnonymizerError} (fail-closed).
 */

import { createHash, randomUUID } from "node:crypto";
import { open, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { decodeDicomTextBytes } from "../../routes/imaging/dicomParsingModules/dicomTagCoreReader.js";
import { encodeIso88595Buffer } from "../dicom/dicomAeRoutesService.js";

const logger = createApiLogger("dicomAnonymizer");

type DicomTextEncoding = "ascii" | "latin1" | "iso-8859-5" | "utf8";

const DICOM_PREAMBLE_BYTES = 128;
const DICOM_MAGIC = "DICM";
const DICOM_MIN_PART10_BYTES = DICOM_PREAMBLE_BYTES + 4;
const MAX_SINGLE_SLICE_BYTES = 64 * 1024 * 1024;
const MAX_TAG_ITERATIONS = 50_000;

const LONG_EXPLICIT_VRS = new Set([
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

export type DicomAnonymizerErrorCode =
	| "INVALID_DICOM_BUFFER"
	| "NOT_PART10_DICOM"
	| "TRUNCATED_DICOM"
	| "UNSUPPORTED_TRANSFER_SYNTAX"
	| "CORRUPTED_DICOM_TAG"
	| "SLICE_TOO_LARGE";

export class DicomAnonymizerError extends Error {
	readonly code: DicomAnonymizerErrorCode;
	readonly statusCode: 400 | 413 | 422;

	constructor(
		code: DicomAnonymizerErrorCode,
		message: string,
		statusCode: 400 | 413 | 422 = 422,
	) {
		super(message);
		this.name = "DicomAnonymizerError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export interface DicomAnonymizationOptions {
	readonly patientId?: string | null | undefined;
	readonly patientName?: string | null | undefined;
	readonly institutionName?: string | null | undefined;
	readonly maskDates?: boolean | undefined;
	readonly salt?: string | undefined;
}

export interface DicomPreservedGeometry {
	readonly pixelSpacing: [number, number] | null;
	readonly sliceThickness: number | null;
	readonly imagePositionPatient: [number, number, number] | null;
	readonly imageOrientationPatient: readonly number[] | null;
	readonly rescaleSlope: number | null;
	readonly rescaleIntercept: number | null;
	readonly rows: number | null;
	readonly cols: number | null;
	readonly modality: string | null;
	readonly kvp: number | null;
	readonly manufacturer: string | null;
	readonly transferSyntaxUid: string | null;
}

export interface DicomAnonymizationResult {
	readonly buffer: Buffer;
	readonly strippedTagsCount: number;
	readonly strippedTags: readonly string[];
	readonly hasBurnedInAnnotation: boolean;
	readonly burnedInAnnotationValue: string | null;
	readonly warnings: readonly string[];
	readonly preservedGeometry: DicomPreservedGeometry;
}

export const BURNED_IN_ANNOTATION_WARNING_RU =
	"На самом изображении может быть впечатано имя пациента — проверьте кадр перед отправкой.";

const MAX_HEADER_PREFIX_BYTES = 16 * 1024 * 1024;
const HEADER_PREFIX_INITIAL_BYTES = 64 * 1024;

const TEXT_VRS = new Set([
	"AE",
	"AS",
	"CS",
	"DA",
	"DS",
	"DT",
	"IS",
	"LO",
	"LT",
	"PN",
	"SH",
	"ST",
	"TM",
	"UC",
	"UR",
	"UT",
]);

const BLANK_PHI_TAGS = new Set([
	"00080050", // AccessionNumber
	"00080080", // InstitutionName
	"00080081", // InstitutionAddress
	"00080090", // ReferringPhysicianName
	"00081040", // InstitutionalDepartmentName
	"00081048", // PhysiciansOfRecord
	"00081050", // PerformingPhysicianName
	"00081060", // NameOfPhysiciansReadingStudy
	"00081070", // OperatorsName
	"00100021", // IssuerOfPatientID
	"00100032", // PatientBirthTime
	"00100040", // PatientSex
	"00101000", // OtherPatientIDs
	"00101001", // OtherPatientNames
	"00101010", // PatientAge
	"00101020", // PatientSize
	"00101030", // PatientWeight
	"00101040", // PatientAddress
	"00102154", // PatientTelephoneNumbers
	"00102160", // EthnicGroup
	"001021b0", // AdditionalPatientHistory
	"00102297", // ResponsiblePerson
	"00104000", // PatientComments
	"00200010", // StudyID
	"00321032", // RequestingPhysician
	"00400006", // ScheduledPerformingPhysicianName
]);

const PRIVATE_XML_PHI_ATTRS = [
	"CBCT_patient_name",
	"CBCT_patient_id",
	"CBCT_exam_id",
	"patient_name",
	"patient_id",
	"patient_birth_date",
	"patient_phone",
	"patient_address",
];

const PRIVATE_XML_DATE_ATTRS = ["date_of_image", "date_of_exposure"];

function formatTagLabel(group: number, element: number): string {
	return `(${group.toString(16).toUpperCase().padStart(4, "0")},${element
		.toString(16)
		.toUpperCase()
		.padStart(4, "0")})`;
}

function isAsciiUppercaseLetter(byte: number): boolean {
	return byte >= 0x41 && byte <= 0x5a;
}

function detectDicomTextEncoding(rawCharset: string): DicomTextEncoding {
	const tokens = rawCharset
		.split("\\")
		.map((part) =>
			part
				.replace(/\0/g, "")
				.trim()
				.toUpperCase()
				.replace("ISO 2022 IR", "ISO_IR")
				.replace(/\s+/g, " "),
		)
		.filter(Boolean);
	for (const token of tokens) {
		if (token === "ISO_IR 192" || token === "UTF-8" || token === "UTF8") {
			return "utf8";
		}
		if (token === "ISO_IR 144" || token === "ISO-8859-5") {
			return "iso-8859-5";
		}
		if (token === "ISO_IR 100" || token === "LATIN1" || token === "LATIN-1") {
			return "latin1";
		}
	}
	return "latin1";
}

function cleanTextValue(rawBuf: Buffer, encoding: DicomTextEncoding): string | null {
	const decoded =
		encoding === "utf8"
			? rawBuf.toString("utf8")
			: encoding === "iso-8859-5"
				? decodeDicomTextBytes(rawBuf, "ISO_IR 144")
				: rawBuf.toString("latin1");
	const text = decoded.replace(/\0/g, "").trim();
	return text.length > 0 ? text : null;
}

function parseNumberList(rawBuf: Buffer): number[] | null {
	const text = cleanTextValue(rawBuf, "latin1");
	if (!text) return null;
	const parts = text
		.split("\\")
		.map((part) => Number.parseFloat(part.trim()));
	if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) {
		return null;
	}
	return parts;
}

function parseSingleNumber(rawBuf: Buffer): number | null {
	const text = cleanTextValue(rawBuf, "latin1");
	if (!text) return null;
	const first = text.split("\\")[0]?.trim();
	if (!first) return null;
	const parsed = Number.parseFloat(first);
	return Number.isFinite(parsed) ? parsed : null;
}

function readUInt16(buf: Buffer, offset: number, bigEndian: boolean): number {
	return bigEndian ? buf.readUInt16BE(offset) : buf.readUInt16LE(offset);
}

function readUInt32(buf: Buffer, offset: number, bigEndian: boolean): number {
	return bigEndian ? buf.readUInt32BE(offset) : buf.readUInt32LE(offset);
}

/**
 * Записывает строку строго в `[offset, offset + length)` с заполнением остатка пробелами `0x20`.
 * Поддерживает `ISO_IR 192` (`UTF-8` без разрыва многобайтовых символов), `ISO_IR 144` (кириллица)
 * и `ISO_IR 100` (`latin1`).
 */
function writeInPlaceFixedWidth(
	targetBuf: Buffer,
	offset: number,
	length: number,
	text: string,
	encoding: DicomTextEncoding,
): void {
	if (length <= 0) return;

	let encoded: Buffer;
	if (encoding === "utf8") {
		const rawUtf8 = Buffer.from(text, "utf8");
		if (rawUtf8.length <= length) {
			encoded = rawUtf8;
		} else {
			let cut = length;
			while (cut > 0 && ((rawUtf8[cut] ?? 0) & 0xc0) === 0x80) {
				cut -= 1;
			}
			encoded = rawUtf8.subarray(0, cut);
		}
	} else if (encoding === "iso-8859-5") {
		const rawIso5 = encodeIso88595Buffer(text);
		encoded = rawIso5.subarray(0, Math.min(rawIso5.length, length));
	} else {
		const rawLatin = Buffer.from(text, "latin1");
		encoded = rawLatin.subarray(0, Math.min(rawLatin.length, length));
	}

	encoded.copy(targetBuf, offset, 0, encoded.length);
	if (encoded.length < length) {
		targetBuf.fill(0x20, offset + encoded.length, offset + length);
	}
}

function deriveDeterministicPseudoId(
	originalId: string,
	salt: string | undefined,
): string {
	const digest = createHash("sha256")
		.update(originalId)
		.update("\0")
		.update(salt ?? "")
		.digest("hex")
		.slice(0, 8)
		.toUpperCase();
	return `ANON-${digest}`;
}

function scrubPrivateXmlAttributesInPlace(
	targetBuf: Buffer,
	offset: number,
	length: number,
	maskDates: boolean,
): { readonly isXmlContainer: boolean; readonly scrubbed: boolean } {
	if (length <= 0) return { isXmlContainer: false, scrubbed: false };
	// latin1 является 1:1 биекцией «1 символ == 1 байт», а XML-теги <Attribute ...>...</Attribute> — чистый ASCII.
	const rawLatin1 = targetBuf.subarray(offset, offset + length).toString("latin1");
	if (!rawLatin1.includes("<Attribute")) {
		return { isXmlContainer: false, scrubbed: false };
	}

	const attrs = maskDates
		? [...PRIVATE_XML_PHI_ATTRS, ...PRIVATE_XML_DATE_ATTRS]
		: PRIVATE_XML_PHI_ATTRS;

	let scrubbed = false;
	for (const attrName of attrs) {
		const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const attrRe = new RegExp(
			`(<Attribute\\b[^>]*\\bname=["']${escapedAttr}["'][^>]*>)([^<]*)(</Attribute>)`,
			"gi",
		);
		let match: RegExpExecArray | null;
		while ((match = attrRe.exec(rawLatin1)) !== null) {
			const openTag = match[1] ?? "";
			const inner = match[2] ?? "";
			if (inner.trim().length === 0) continue;
			const startByte = offset + match.index + openTag.length;
			const endByte = startByte + inner.length;
			targetBuf.fill(0x20, startByte, endByte);
			scrubbed = true;
		}
	}

	return { isXmlContainer: true, scrubbed };
}

function wipePrivateNonXmlValueInPlace(
	targetBuf: Buffer,
	offset: number,
	length: number,
	vr: string | null,
): boolean {
	if (length <= 0) return false;
	const fillByte = vr !== null && TEXT_VRS.has(vr) ? 0x20 : 0x00;
	let changed = false;
	for (let i = offset; i < offset + length; i += 1) {
		if (targetBuf[i] !== fillByte) {
			targetBuf[i] = fillByte;
			changed = true;
		}
	}
	return changed;
}

/**
 * Находит байтовое смещение начала верхнеуровневого `PixelData (7FE0,0010)` в буфере префикса DICOM Part 10.
 * Возвращает `{ kind: "found", offset }` при нахождении, `{ kind: "eof" }` если заголовок целиком без PixelData,
 * либо `{ kind: "need_more" }` если префикс обрывается раньше `PixelData`.
 */
function findPixelDataOffsetInPrefix(
	buffer: Buffer,
	isCompleteFile: boolean,
): { readonly kind: "found"; readonly offset: number } | { readonly kind: "eof" } | { readonly kind: "need_more" } {
	if (buffer.length < DICOM_MIN_PART10_BYTES) {
		return isCompleteFile
			? { kind: "eof" }
			: { kind: "need_more" };
	}
	const magic = buffer.subarray(DICOM_PREAMBLE_BYTES, DICOM_MIN_PART10_BYTES).toString("latin1");
	if (magic !== DICOM_MAGIC) {
		throw new DicomAnonymizerError(
			"NOT_PART10_DICOM",
			"Файл не является корректным DICOM Part 10 (отсутствует преамбула DICM).",
			422,
		);
	}

	const totalBytes = buffer.length;
	let cursor = DICOM_MIN_PART10_BYTES;
	let explicitVr = true;
	let bigEndian = false;
	const containerEndOffsets: number[] = [];

	for (let iter = 0; iter < MAX_TAG_ITERATIONS && cursor < totalBytes; iter += 1) {
		while (
			containerEndOffsets.length > 0 &&
			cursor >= (containerEndOffsets[containerEndOffsets.length - 1] ?? Number.POSITIVE_INFINITY)
		) {
			containerEndOffsets.pop();
		}

		if (cursor + 8 > totalBytes) {
			return isCompleteFile ? { kind: "eof" } : { kind: "need_more" };
		}

		const isMetaHeader = readUInt16(buffer, cursor, false) === 0x0002;
		const tagBigEndian = isMetaHeader ? false : bigEndian;
		const group = readUInt16(buffer, cursor, tagBigEndian);
		const element = readUInt16(buffer, cursor + 2, tagBigEndian);
		const tagHex = `${group.toString(16).padStart(4, "0")}${element
			.toString(16)
			.padStart(4, "0")}`.toLowerCase();

		if (containerEndOffsets.length === 0 && tagHex === "7fe00010") {
			return { kind: "found", offset: cursor };
		}

		let valueLength = 0;
		let valueOffset = 0;
		let stepIntoNested = false;

		if (group === 0xfffe) {
			valueLength = readUInt32(buffer, cursor + 4, tagBigEndian);
			valueOffset = cursor + 8;
			if (element === 0xe000) {
				if (valueLength !== 0xffffffff && valueOffset + valueLength > totalBytes) {
					return isCompleteFile ? { kind: "eof" } : { kind: "need_more" };
				}
				containerEndOffsets.push(valueLength === 0xffffffff ? Number.POSITIVE_INFINITY : valueOffset + valueLength);
				cursor = valueOffset;
				continue;
			}
			if (element === 0xe00d || element === 0xe0dd) {
				containerEndOffsets.pop();
				cursor = valueOffset;
				continue;
			}
			throw new DicomAnonymizerError(
				"CORRUPTED_DICOM_TAG",
				`Некорректный разделитель элемента ${formatTagLabel(group, element)}.`,
				422,
			);
		} else if (isMetaHeader || explicitVr) {
			const vr0 = buffer[cursor + 4] ?? 0;
			const vr1 = buffer[cursor + 5] ?? 0;
			if (!isAsciiUppercaseLetter(vr0) || !isAsciiUppercaseLetter(vr1)) {
				throw new DicomAnonymizerError(
					"CORRUPTED_DICOM_TAG",
					`Некорректный VR в DICOM-теге ${formatTagLabel(group, element)}.`,
					422,
				);
			}
			const vr = buffer.subarray(cursor + 4, cursor + 6).toString("latin1");
			if (LONG_EXPLICIT_VRS.has(vr)) {
				if (cursor + 12 > totalBytes) {
					return isCompleteFile ? { kind: "eof" } : { kind: "need_more" };
				}
				valueLength = readUInt32(buffer, cursor + 8, tagBigEndian);
				valueOffset = cursor + 12;
				stepIntoNested = vr === "SQ";
			} else {
				valueLength = readUInt16(buffer, cursor + 6, tagBigEndian);
				valueOffset = cursor + 8;
			}
		} else {
			valueLength = readUInt32(buffer, cursor + 4, tagBigEndian);
			valueOffset = cursor + 8;
			if (
				valueLength !== 0xffffffff &&
				valueLength >= 8 &&
				valueOffset + 4 <= totalBytes &&
				readUInt16(buffer, valueOffset, tagBigEndian) === 0xfffe &&
				readUInt16(buffer, valueOffset + 2, tagBigEndian) === 0xe000
			) {
				stepIntoNested = true;
			}
		}

		if (valueLength === 0xffffffff) {
			containerEndOffsets.push(Number.POSITIVE_INFINITY);
			cursor = valueOffset;
			continue;
		}
		if (valueOffset + valueLength > totalBytes) {
			return isCompleteFile ? { kind: "eof" } : { kind: "need_more" };
		}
		if (stepIntoNested) {
			if (valueLength > 0) {
				containerEndOffsets.push(valueOffset + valueLength);
			}
			cursor = valueOffset;
			continue;
		}

		if (containerEndOffsets.length === 0 && tagHex === "00020010") {
			const tsUid = cleanTextValue(buffer.subarray(valueOffset, valueOffset + valueLength), "latin1");
			if (tsUid === "1.2.840.10008.1.2") {
				explicitVr = false;
				bigEndian = false;
			} else if (tsUid === "1.2.840.10008.1.2.2") {
				explicitVr = true;
				bigEndian = true;
			} else if (tsUid === "1.2.840.10008.1.2.1.99") {
				throw new DicomAnonymizerError(
					"UNSUPPORTED_TRANSFER_SYNTAX",
					"Сжатый DICOM-заголовок (Deflated Explicit VR Little Endian) не поддерживается.",
					422,
				);
			} else {
				explicitVr = true;
				bigEndian = false;
			}
		}

		cursor = valueOffset + valueLength;
	}

	return isCompleteFile ? { kind: "eof" } : { kind: "need_more" };
}

/**
 * Обезличивает отдельный DICOM Part 10 буфер по 152-ФЗ in-place (на копии буфера)
 * и возвращает подробный отчёт с геометрией и списком зачищенных тегов.
 * Никогда не возвращает необезличенный оригинал при битом заголовке.
 */
export function anonymizeDicomBufferDetailed(
	buffer: Buffer,
	options: DicomAnonymizationOptions = {},
): DicomAnonymizationResult {
	if (!Buffer.isBuffer(buffer) || buffer.length < DICOM_MIN_PART10_BYTES) {
		throw new DicomAnonymizerError(
			"INVALID_DICOM_BUFFER",
			"Переданный буфер слишком мал для формата DICOM Part 10 (минимум 132 байта).",
			400,
		);
	}

	const magic = buffer.subarray(DICOM_PREAMBLE_BYTES, DICOM_MIN_PART10_BYTES).toString("latin1");
	if (magic !== DICOM_MAGIC) {
		throw new DicomAnonymizerError(
			"NOT_PART10_DICOM",
			"Файл не является корректным DICOM Part 10 (отсутствует преамбула DICM).",
			422,
		);
	}

	const result = Buffer.from(buffer);
	const totalBytes = result.length;
	const maskDates = options.maskDates === true;
	const replacementName =
		options.patientName && options.patientName.trim().length > 0
			? options.patientName.trim()
			: "ANONYMIZED";

	let cursor = DICOM_MIN_PART10_BYTES;
	let explicitVr = true;
	let bigEndian = false;
	let transferSyntaxUid: string | null = null;
	let textEncoding: DicomTextEncoding = "latin1";
	const containerEndOffsets: number[] = [];

	const strippedTags: string[] = [];
	const warnings: string[] = [];

	let pixelSpacing: [number, number] | null = null;
	let sliceThickness: number | null = null;
	let imagePositionPatient: [number, number, number] | null = null;
	let imageOrientationPatient: readonly number[] | null = null;
	let rescaleSlope: number | null = null;
	let rescaleIntercept: number | null = null;
	let rows: number | null = null;
	let cols: number | null = null;
	let modality: string | null = null;
	let kvp: number | null = null;
	let manufacturer: string | null = null;
	let burnedInAnnotationValue: string | null = null;

	for (let iter = 0; iter < MAX_TAG_ITERATIONS && cursor < totalBytes; iter += 1) {
		while (
			containerEndOffsets.length > 0 &&
			cursor >= (containerEndOffsets[containerEndOffsets.length - 1] ?? Number.POSITIVE_INFINITY)
		) {
			containerEndOffsets.pop();
		}

		if (cursor + 8 > totalBytes) {
			throw new DicomAnonymizerError(
				"TRUNCATED_DICOM",
				"DICOM-файл обрезан или повреждён в заголовке элемента.",
				422,
			);
		}

		const isMetaHeader = readUInt16(result, cursor, false) === 0x0002;
		const tagBigEndian = isMetaHeader ? false : bigEndian;
		const group = readUInt16(result, cursor, tagBigEndian);
		const element = readUInt16(result, cursor + 2, tagBigEndian);
		const tagHex = `${group.toString(16).padStart(4, "0")}${element
			.toString(16)
			.padStart(4, "0")}`.toLowerCase();

		// PixelData (7FE0,0010) на верхнем уровне: далее только воксельные/кадровые данные.
		if (containerEndOffsets.length === 0 && tagHex === "7fe00010") {
			break;
		}

		let valueLength = 0;
		let valueOffset = 0;
		let stepIntoNested = false;
		let currentVr: string | null = null;

		if (group === 0xfffe) {
			valueLength = readUInt32(result, cursor + 4, tagBigEndian);
			valueOffset = cursor + 8;

			if (element === 0xe000) {
				if (valueLength !== 0xffffffff && valueOffset + valueLength > totalBytes) {
					throw new DicomAnonymizerError(
						"TRUNCATED_DICOM",
						"DICOM-файл повреждён: длина элемента Sequence Item превышает размер буфера.",
						422,
					);
				}
				if (valueLength === 0xffffffff) {
					containerEndOffsets.push(Number.POSITIVE_INFINITY);
					cursor = valueOffset;
				} else if (valueLength === 0) {
					cursor = valueOffset;
				} else {
					containerEndOffsets.push(valueOffset + valueLength);
					cursor = valueOffset;
				}
				continue;
			}

			if (element === 0xe00d || element === 0xe0dd) {
				containerEndOffsets.pop();
				cursor = valueOffset;
				continue;
			}

			throw new DicomAnonymizerError(
				"CORRUPTED_DICOM_TAG",
				`Некорректный разделитель элемента ${formatTagLabel(group, element)}.`,
				422,
			);
		} else if (isMetaHeader || explicitVr) {
			const vr0 = result[cursor + 4] ?? 0;
			const vr1 = result[cursor + 5] ?? 0;
			if (!isAsciiUppercaseLetter(vr0) || !isAsciiUppercaseLetter(vr1)) {
				throw new DicomAnonymizerError(
					"CORRUPTED_DICOM_TAG",
					`Некорректный VR в DICOM-теге ${formatTagLabel(group, element)}.`,
					422,
				);
			}
			const vr = result.subarray(cursor + 4, cursor + 6).toString("latin1");
			currentVr = vr;
			if (LONG_EXPLICIT_VRS.has(vr)) {
				if (cursor + 12 > totalBytes) {
					throw new DicomAnonymizerError(
						"TRUNCATED_DICOM",
						`DICOM-файл обрезан при чтении длинного тега ${formatTagLabel(group, element)}.`,
						422,
					);
				}
				valueLength = readUInt32(result, cursor + 8, tagBigEndian);
				valueOffset = cursor + 12;
				stepIntoNested = vr === "SQ";
			} else {
				valueLength = readUInt16(result, cursor + 6, tagBigEndian);
				valueOffset = cursor + 8;
			}
		} else {
			valueLength = readUInt32(result, cursor + 4, tagBigEndian);
			valueOffset = cursor + 8;
			if (
				valueLength !== 0xffffffff &&
				valueLength >= 8 &&
				valueOffset + 4 <= totalBytes &&
				readUInt16(result, valueOffset, tagBigEndian) === 0xfffe &&
				readUInt16(result, valueOffset + 2, tagBigEndian) === 0xe000
			) {
				stepIntoNested = true;
			}
		}

		if (valueLength === 0xffffffff) {
			containerEndOffsets.push(Number.POSITIVE_INFINITY);
			cursor = valueOffset;
			continue;
		}

		if (valueOffset + valueLength > totalBytes) {
			throw new DicomAnonymizerError(
				"TRUNCATED_DICOM",
				`DICOM-файл повреждён: длина тега ${formatTagLabel(group, element)} превышает размер буфера.`,
				422,
			);
		}

		if (stepIntoNested) {
			if (valueLength > 0) {
				containerEndOffsets.push(valueOffset + valueLength);
			}
			cursor = valueOffset;
			continue;
		}

		const valBuf = result.subarray(valueOffset, valueOffset + valueLength);

		// Чтение системных тегов и геометрии верхнего уровня
		if (containerEndOffsets.length === 0) {
			if (tagHex === "00020010") {
				transferSyntaxUid = cleanTextValue(valBuf, "latin1");
				if (transferSyntaxUid === "1.2.840.10008.1.2") {
					explicitVr = false;
					bigEndian = false;
				} else if (transferSyntaxUid === "1.2.840.10008.1.2.2") {
					explicitVr = true;
					bigEndian = true;
				} else if (transferSyntaxUid === "1.2.840.10008.1.2.1.99") {
					throw new DicomAnonymizerError(
						"UNSUPPORTED_TRANSFER_SYNTAX",
						"Сжатый DICOM-заголовок (Deflated Explicit VR Little Endian) не поддерживается.",
						422,
					);
				} else {
					explicitVr = true;
					bigEndian = false;
				}
			} else if (tagHex === "00080005") {
				const charset = cleanTextValue(valBuf, "latin1") ?? "";
				textEncoding = detectDicomTextEncoding(charset);
			} else if (tagHex === "00080060") {
				modality = cleanTextValue(valBuf, textEncoding);
			} else if (tagHex === "00080070") {
				manufacturer = cleanTextValue(valBuf, textEncoding);
			} else if (tagHex === "00180050") {
				sliceThickness = parseSingleNumber(valBuf);
			} else if (tagHex === "00180060") {
				kvp = parseSingleNumber(valBuf);
			} else if (tagHex === "00200032") {
				const nums = parseNumberList(valBuf);
				if (
					nums &&
					nums.length >= 3 &&
					nums[0] !== undefined &&
					nums[1] !== undefined &&
					nums[2] !== undefined
				) {
					imagePositionPatient = [nums[0], nums[1], nums[2]];
				}
			} else if (tagHex === "00200037") {
				imageOrientationPatient = parseNumberList(valBuf);
			} else if (tagHex === "00280010" && valueLength >= 2) {
				rows = readUInt16(valBuf, 0, tagBigEndian);
			} else if (tagHex === "00280011" && valueLength >= 2) {
				cols = readUInt16(valBuf, 0, tagBigEndian);
			} else if (tagHex === "00280030") {
				const nums = parseNumberList(valBuf);
				if (nums && nums.length >= 2 && nums[0] !== undefined && nums[1] !== undefined) {
					pixelSpacing = [nums[0], nums[1]];
				}
			} else if (tagHex === "00280301") {
				burnedInAnnotationValue = cleanTextValue(valBuf, "latin1")?.toUpperCase() ?? null;
			} else if (tagHex === "00281052") {
				rescaleIntercept = parseSingleNumber(valBuf);
			} else if (tagHex === "00281053") {
				rescaleSlope = parseSingleNumber(valBuf);
			}
		}

		// Обезличивание ПДн строго in-place
		if (valueLength > 0) {
			if (tagHex === "00100010") {
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					replacementName,
					textEncoding,
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (tagHex === "00100020") {
				const originalPatId = cleanTextValue(valBuf, textEncoding) ?? "";
				const nextPatientId =
					options.patientId && options.patientId.trim().length > 0
						? options.patientId.trim()
						: deriveDeterministicPseudoId(originalPatId, options.salt);
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					nextPatientId,
					textEncoding,
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (tagHex === "00100030") {
				const replacementBirth =
					valueLength >= 8 ? "19000101" : " ".repeat(valueLength);
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					replacementBirth,
					"ascii",
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (
				maskDates &&
				(tagHex === "00080020" ||
					tagHex === "00080021" ||
					tagHex === "00080022" ||
					tagHex === "00080023")
			) {
				const replacementDate =
					valueLength >= 8 ? "19000101" : " ".repeat(valueLength);
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					replacementDate,
					"ascii",
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (
				maskDates &&
				(tagHex === "00080030" ||
					tagHex === "00080031" ||
					tagHex === "00080032" ||
					tagHex === "00080033")
			) {
				const replacementTime =
					valueLength >= 6 ? "000000" : " ".repeat(valueLength);
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					replacementTime,
					"ascii",
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (tagHex === "00080080" && options.institutionName?.trim()) {
				writeInPlaceFixedWidth(
					result,
					valueOffset,
					valueLength,
					options.institutionName.trim(),
					textEncoding,
				);
				strippedTags.push(formatTagLabel(group, element));
			} else if (BLANK_PHI_TAGS.has(tagHex)) {
				result.fill(0x20, valueOffset, valueOffset + valueLength);
				strippedTags.push(formatTagLabel(group, element));
			} else if (group % 2 === 1 && element >= 0x0100) {
				const xmlResult = scrubPrivateXmlAttributesInPlace(
					result,
					valueOffset,
					valueLength,
					maskDates,
				);
				if (xmlResult.isXmlContainer) {
					if (xmlResult.scrubbed) {
						strippedTags.push(formatTagLabel(group, element));
					}
				} else if (
					wipePrivateNonXmlValueInPlace(
						result,
						valueOffset,
						valueLength,
						currentVr,
					)
				) {
					strippedTags.push(formatTagLabel(group, element));
				}
			}
		}

		cursor = valueOffset + valueLength;
	}

	const hasBurnedInAnnotation = burnedInAnnotationValue === "YES";
	if (hasBurnedInAnnotation) {
		warnings.push(BURNED_IN_ANNOTATION_WARNING_RU);
	}

	return {
		buffer: result,
		strippedTagsCount: strippedTags.length,
		strippedTags,
		hasBurnedInAnnotation,
		burnedInAnnotationValue,
		warnings,
		preservedGeometry: {
			pixelSpacing,
			sliceThickness,
			imagePositionPatient,
			imageOrientationPatient,
			rescaleSlope,
			rescaleIntercept,
			rows,
			cols,
			modality,
			kvp,
			manufacturer,
			transferSyntaxUid,
		},
	};
}

/**
 * Обезличивает бинарный DICOM-буфер и возвращает готовый Buffer (бросает {@link DicomAnonymizerError} при ошибке).
 */
export function anonymizeDicomBuffer(
	buffer: Buffer,
	options: DicomAnonymizationOptions = {},
): Buffer {
	return anonymizeDicomBufferDetailed(buffer, options).buffer;
}

/**
 * Обезличивает одиночный `.dcm` файл с диска (лимит 64 МБ на один срез — защита 4 ГБ ОЗУ),
 * не держа в памяти весь 215 МБ архив КЛКТ.
 */
export async function anonymizeDicomSliceFile(
	inputPath: string,
	outputPath: string,
	options: DicomAnonymizationOptions = {},
): Promise<DicomAnonymizationResult> {
	const resolvedInput = path.resolve(inputPath);
	const resolvedOutput = path.resolve(outputPath);
	const info = await stat(resolvedInput);
	if (info.size > MAX_SINGLE_SLICE_BYTES) {
		throw new DicomAnonymizerError(
			"SLICE_TOO_LARGE",
			`Размер DICOM-среза (${info.size} байт) превышает лимит 64 МБ для безопасного обезличивания.`,
			413,
		);
	}

	const handle = await open(resolvedInput, "r");
	let rawBuffer: Buffer;
	try {
		rawBuffer = Buffer.allocUnsafe(info.size);
		let totalRead = 0;
		while (totalRead < info.size) {
			const { bytesRead } = await handle.read(
				rawBuffer,
				totalRead,
				info.size - totalRead,
				totalRead,
			);
			if (bytesRead === 0) break;
			totalRead += bytesRead;
		}
		if (totalRead !== info.size) {
			rawBuffer = rawBuffer.subarray(0, totalRead);
		}
	} finally {
		await handle.close();
	}

	const anonymized = anonymizeDicomBufferDetailed(rawBuffer, options);
	const tmpOutput = path.join(
		path.dirname(resolvedOutput),
		`.${path.basename(resolvedOutput)}.${process.pid}.${randomUUID()}.tmp`,
	);
	try {
		await writeFile(tmpOutput, anonymized.buffer, { flag: "wx" });
		await rename(tmpOutput, resolvedOutput);
	} catch (writeErr: unknown) {
		await unlink(tmpOutput).catch((unlinkErr: unknown) => {
			const code =
				typeof unlinkErr === "object" && unlinkErr !== null && "code" in unlinkErr
					? unlinkErr.code
					: undefined;
			if (code !== "ENOENT") {
				logger.warn(
					{ err: safeLogError(unlinkErr), tmpOutput },
					"Failed to remove temporary anonymized DICOM file",
				);
			}
		});
		throw writeErr;
	}
	return anonymized;
}

export interface DicomStreamingAnonymizedHeaderResult extends DicomAnonymizationResult {
	/** Exact byte offset where unmodified `PixelData (7FE0,0010)` (or EOF) starts on disk. */
	readonly headerByteLength: number;
	/** Total file size on disk; equals `anonymizedHeader.length + remainingPixelBytes`. */
	readonly totalFileSize: number;
}

/**
 * Читает и обезличивает строго заголовок DICOM-файла до `PixelData (7FE0,0010)` (4 ГБ ОЗУ safe),
 * не загружая в V8 Heap десятки или сотни мегабайт воксельных/кадровых данных.
 * Оставшаяся часть `[headerByteLength, totalFileSize)` отдаётся потоково через `createReadStream`.
 */
export async function anonymizeDicomFileHeaderForStream(
	inputPath: string,
	options: DicomAnonymizationOptions & {
		readonly maxHeaderBytes?: number | undefined;
		readonly knownFileSize?: number | undefined;
	} = {},
): Promise<DicomStreamingAnonymizedHeaderResult> {
	const resolvedInput = path.resolve(inputPath);
	const totalFileSize =
		options.knownFileSize !== undefined && options.knownFileSize >= 0
			? options.knownFileSize
			: (await stat(resolvedInput)).size;
	const maxHeaderBytes =
		options.maxHeaderBytes !== undefined && options.maxHeaderBytes > DICOM_MIN_PART10_BYTES
			? Math.min(options.maxHeaderBytes, MAX_HEADER_PREFIX_BYTES)
			: MAX_HEADER_PREFIX_BYTES;

	if (totalFileSize < DICOM_MIN_PART10_BYTES) {
		throw new DicomAnonymizerError(
			"INVALID_DICOM_BUFFER",
			"Переданный буфер слишком мал для формата DICOM Part 10 (минимум 132 байта).",
			400,
		);
	}

	const handle = await open(resolvedInput, "r");
	try {
		const chunks: Buffer[] = [];
		let readSoFar = 0;
		let nextChunkBytes = HEADER_PREFIX_INITIAL_BYTES;
		let headerEndOffset = -1;

		while (readSoFar < totalFileSize) {
			const remainingInFile = totalFileSize - readSoFar;
			const remainingBudget = maxHeaderBytes - readSoFar;
			if (remainingBudget <= 0) {
				throw new DicomAnonymizerError(
					"SLICE_TOO_LARGE",
					"Заголовок DICOM превышает лимит безопасного потокового обезличивания (16 МБ).",
					413,
				);
			}
			const toRead = Math.min(nextChunkBytes, remainingInFile, remainingBudget);
			const chunk = Buffer.allocUnsafe(toRead);
			const { bytesRead } = await handle.read(chunk, 0, toRead, readSoFar);
			if (bytesRead === 0) break;
			chunks.push(bytesRead === toRead ? chunk : chunk.subarray(0, bytesRead));
			readSoFar += bytesRead;

			const combined = chunks.length === 1 ? (chunks[0] ?? Buffer.alloc(0)) : Buffer.concat(chunks);
			const isCompleteFile = readSoFar >= totalFileSize;
			const located = findPixelDataOffsetInPrefix(combined, isCompleteFile);
			if (located.kind === "found") {
				headerEndOffset = located.offset;
				const headerSlice = combined.subarray(0, headerEndOffset);
				const anon = anonymizeDicomBufferDetailed(headerSlice, options);
				return {
					...anon,
					headerByteLength: headerEndOffset,
					totalFileSize,
				};
			}
			if (located.kind === "eof") {
				headerEndOffset = combined.length;
				const anon = anonymizeDicomBufferDetailed(combined, options);
				return {
					...anon,
					headerByteLength: headerEndOffset,
					totalFileSize,
				};
			}
			nextChunkBytes = Math.min(nextChunkBytes * 4, 4 * 1024 * 1024);
		}

		throw new DicomAnonymizerError(
			"SLICE_TOO_LARGE",
			"Не удалось найти начало пиксельных данных в пределах заголовка DICOM (16 МБ).",
			413,
		);
	} finally {
		await handle.close();
	}
}
