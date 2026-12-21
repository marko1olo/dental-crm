// SPDX-License-Identifier: MIT | Copyright (c) 2026 Vladislav Fisenko, Yuri Ponyk | Source: Oraxis CT 0.4.9 (installed copy, SHA-256 license af71f99982477b3106b55f0e2ef0d7536f31bb0df1a5dbc954278f1ccd3a63a5)

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	cleanDicomText,
	countRussianLetters,
	decodeDicomTextBytes,
	extractDicomMetadata,
	parseDicomHeader,
	readDicomPixelPaddingValue,
	repairMojibakeCyrillicName,
} from "../../dicomParsing.js";

function evenPadBytes(raw: Buffer, padByte = 0x20): Buffer {
	if (raw.length % 2 === 0) return raw;
	return Buffer.concat([raw, Buffer.from([padByte])]);
}

function encodeExplicitElement(
	group: number,
	element: number,
	vr: string,
	rawValue: Buffer,
	bigEndian = false,
): Buffer {
	const value = evenPadBytes(rawValue, vr === "UI" ? 0x00 : 0x20);
	const isLong = new Set([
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
	]).has(vr);
	const header = Buffer.alloc(isLong ? 12 : 8);
	if (bigEndian) {
		header.writeUInt16BE(group, 0);
		header.writeUInt16BE(element, 2);
		header.write(vr, 4, 2, "latin1");
		if (isLong) {
			header.writeUInt16BE(0, 6);
			header.writeUInt32BE(value.length, 8);
		} else {
			header.writeUInt16BE(value.length, 6);
		}
	} else {
		header.writeUInt16LE(group, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "latin1");
		if (isLong) {
			header.writeUInt16LE(0, 6);
			header.writeUInt32LE(value.length, 8);
		} else {
			header.writeUInt16LE(value.length, 6);
		}
	}
	return Buffer.concat([header, value]);
}

function encodeUsElement(
	group: number,
	element: number,
	value: number,
	bigEndian = false,
): Buffer {
	const buf = Buffer.alloc(2);
	if (bigEndian) buf.writeUInt16BE(value, 0);
	else buf.writeUInt16LE(value, 0);
	return encodeExplicitElement(group, element, "US", buf, bigEndian);
}

function encodeSsElement(
	group: number,
	element: number,
	value: number,
	bigEndian = false,
): Buffer {
	const buf = Buffer.alloc(2);
	if (bigEndian) buf.writeInt16BE(value, 0);
	else buf.writeInt16LE(value, 0);
	return encodeExplicitElement(group, element, "SS", buf, bigEndian);
}

function buildPart10Dicom(
	elements: Buffer[],
	transferSyntaxUid = "1.2.840.10008.1.2.1",
): Buffer {
	const preamble = Buffer.alloc(128, 0);
	const magic = Buffer.from("DICM", "latin1");
	const tsElement = encodeExplicitElement(
		0x0002,
		0x0010,
		"UI",
		Buffer.from(transferSyntaxUid, "latin1"),
		false,
	);
	return Buffer.concat([preamble, magic, tsElement, ...elements]);
}

/**
 * Encodes Cyrillic text into ISO-8859-5 (DICOM ISO_IR 144) bytes.
 * Unicode U+0410..U+044F maps linearly to 0xB0..0xEF; U+0401 ('Ё') -> 0xA1, U+0451 ('ё') -> 0xF1.
 */
function encodeIso88595(text: string): Buffer {
	const bytes: number[] = [];
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes.push(code);
		else if (code === 0x0401) bytes.push(0xa1);
		else if (code === 0x0451) bytes.push(0xf1);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xb0);
		else throw new Error(`Unsupported char in ISO-8859-5 fixture: U+${code.toString(16)}`);
	}
	return Buffer.from(bytes);
}

/**
 * Encodes Cyrillic text into windows-1251 bytes.
 * Unicode U+0410..U+044F maps linearly to 0xC0..0xFF; U+0401 ('Ё') -> 0xA8, U+0451 ('ё') -> 0xB8.
 */
function encodeWindows1251(text: string): Buffer {
	const bytes: number[] = [];
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes.push(code);
		else if (code === 0x0401) bytes.push(0xa8);
		else if (code === 0x0451) bytes.push(0xb8);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xc0);
		else throw new Error(`Unsupported char in cp1251 fixture: U+${code.toString(16)}`);
	}
	return Buffer.from(bytes);
}

describe("Oraxis port: DICOM Cyrillic decoding, mojibake repair, PixelPaddingValue & spacing fallback", () => {
	describe("countRussianLetters", () => {
		it("counts only Cyrillic letters and ignores Latin, digits, punctuation, and non-letter Cyrillic symbols", () => {
			assert.equal(countRussianLetters("Иванов Иван"), 10);
			assert.equal(countRussianLetters("Smith^John"), 0);
			assert.equal(countRussianLetters("CBCT КТ 46"), 2);
			assert.equal(countRussianLetters("\u0482\u0483АБ"), 2);
			assert.equal(countRussianLetters(""), 0);
		});
	});

	describe("decodeDicomTextBytes & cleanDicomText", () => {
		it("decodes ISO_IR 144 (ISO-8859-5) bytes for 'Иванов Иван'", () => {
			const raw = encodeIso88595("Иванов Иван");
			assert.equal(decodeDicomTextBytes(raw, "ISO_IR 144"), "Иванов Иван");
			assert.equal(cleanDicomText(raw, "ISO_IR 144"), "Иванов Иван");
		});

		it("decodes multi-valued ISO 2022 IR 144 with escape sequence", () => {
			const raw = Buffer.concat([
				Buffer.from([0x1b, 0x2d, 0x4c]),
				encodeIso88595("Иванов^Иван"),
			]);
			assert.equal(cleanDicomText(raw, "\\ISO 2022 IR 144"), "Иванов Иван");
		});

		it("decodes windows-1251 bytes without SpecificCharacterSet (0008,0005)", () => {
			const raw = encodeWindows1251("Иванов Иван");
			assert.equal(decodeDicomTextBytes(raw, null), "Иванов Иван");
			assert.equal(cleanDicomText(raw), "Иванов Иван");
		});

		it("decodes windows-1251 bytes even when (0008,0005) wrongly declares ISO_IR 100", () => {
			const raw = encodeWindows1251("Иванов Иван");
			assert.equal(cleanDicomText(raw, "ISO_IR 100"), "Иванов Иван");
		});

		it("decodes explicit cp1251 and ISO_IR 192 (UTF-8 Cyrillic and Chinese)", () => {
			assert.equal(
				cleanDicomText(encodeWindows1251("Сидоров^Пётр"), "cp1251"),
				"Сидоров Пётр",
			);
			assert.equal(
				cleanDicomText(Buffer.from("Петрова^Анна", "utf8"), "ISO_IR 192"),
				"Петрова Анна",
			);
			assert.equal(
				cleanDicomText(Buffer.from("张伟^CBCT", "utf8"), "ISO_IR 192"),
				"张伟 CBCT",
			);
		});

		it("preserves pure Latin 'Smith^John' and genuine ISO-8859-1 Western names without corruption", () => {
			const latin = Buffer.from("Smith^John", "latin1");
			assert.equal(decodeDicomTextBytes(latin, null), "Smith^John");
			assert.equal(cleanDicomText(latin, "ISO_IR 100"), "Smith John");

			const german = Buffer.from("Müller^Hans", "latin1");
			assert.equal(cleanDicomText(german, "ISO_IR 100"), "Müller Hans");

			const french = Buffer.from("Café^René", "latin1");
			assert.equal(cleanDicomText(french, "ISO_IR 100"), "Café René");
		});
	});

	describe("repairMojibakeCyrillicName", () => {
		it("repairs latin-1 misread cp1251 ('Иванов' / 'Иванов Иван')", () => {
			const cp1251AsLatin1Single = encodeWindows1251("Иванов").toString("latin1");
			const cp1251AsLatin1Full = encodeWindows1251("Иванов Иван").toString("latin1");
			assert.equal(repairMojibakeCyrillicName(cp1251AsLatin1Single), "Иванов");
			assert.equal(repairMojibakeCyrillicName(cp1251AsLatin1Full), "Иванов Иван");
		});

		it("repairs UTF-8-as-latin1 and UTF-8-as-cp1252 mojibake for 'Иван' / 'Иванов Иван'", () => {
			const utf8AsLatin1 = Buffer.from("Иванов Иван", "utf8").toString("latin1");
			assert.equal(repairMojibakeCyrillicName(utf8AsLatin1), "Иванов Иван");

			const utf8AsCp1252 = new TextDecoder("windows-1252").decode(
				Buffer.from("Иван", "utf8"),
			);
			assert.equal(repairMojibakeCyrillicName(utf8AsCp1252), "Иван");
		});

		it("never distorts clean Latin, valid Cyrillic, European names, or single-letter strings (< 2 Cyrillic)", () => {
			assert.equal(repairMojibakeCyrillicName("Smith^John"), "Smith^John");
			assert.equal(repairMojibakeCyrillicName("Иванов Иван"), "Иванов Иван");
			assert.equal(repairMojibakeCyrillicName("Müller^Hans"), "Müller^Hans");
			assert.equal(
				repairMojibakeCyrillicName(encodeWindows1251("И").toString("latin1")),
				encodeWindows1251("И").toString("latin1"),
			);
		});
	});

	describe("parseDicomHeader end-to-end Cyrillic decoding", () => {
		it("decodes ISO_IR 144 PatientName, StudyDescription, and SeriesDescription from binary DICOM", () => {
			const dcm = buildPart10Dicom([
				encodeExplicitElement(0x0008, 0x0005, "CS", Buffer.from("ISO_IR 144", "latin1")),
				encodeExplicitElement(0x0008, 0x1030, "LO", encodeIso88595("КЛКТ верхней челюсти")),
				encodeExplicitElement(0x0008, 0x103e, "LO", encodeIso88595("Срез аксиальный")),
				encodeExplicitElement(0x0010, 0x0010, "PN", encodeIso88595("Иванов^Иван")),
			]);
			const meta = parseDicomHeader(dcm);
			assert.equal(meta.patientName, "Иванов Иван");
			assert.equal(meta.studyDescription, "КЛКТ верхней челюсти");
			assert.equal(meta.seriesDescription, "Срез аксиальный");
			assert.equal(meta.specificCharacterSet, "ISO_IR 144");
		});

		it("auto-recovers windows-1251 without (0008,0005) and repairs double-encoded mojibake in DICOM tags", () => {
			const cp1251Dcm = buildPart10Dicom([
				encodeExplicitElement(0x0008, 0x1030, "LO", encodeWindows1251("Панорама ОПТГ")),
				encodeExplicitElement(0x0010, 0x0010, "PN", encodeWindows1251("Иванов^Иван")),
			]);
			const cp1251Meta = parseDicomHeader(cp1251Dcm);
			assert.equal(cp1251Meta.patientName, "Иванов Иван");
			assert.equal(cp1251Meta.studyDescription, "Панорама ОПТГ");

			const utf8AsCp1252 = new TextDecoder("windows-1252").decode(
				Buffer.from("Иван", "utf8"),
			);
			const mojibakeDcm = buildPart10Dicom([
				encodeExplicitElement(0x0008, 0x0005, "CS", Buffer.from("ISO_IR 192", "latin1")),
				encodeExplicitElement(0x0010, 0x0010, "PN", Buffer.from(utf8AsCp1252, "utf8")),
			]);
			const mojibakeMeta = parseDicomHeader(mojibakeDcm);
			assert.equal(mojibakeMeta.patientName, "Иван");

			const latinDcm = buildPart10Dicom([
				encodeExplicitElement(0x0010, 0x0010, "PN", Buffer.from("Smith^John", "latin1")),
			]);
			const latinMeta = parseDicomHeader(latinDcm);
			assert.equal(latinMeta.patientName, "Smith John");
		});
	});

	describe("PixelPaddingValue (0028,0120) and PixelSpacing fallback chain", () => {
		it("reads signed (-2048) vs unsigned (63535) PixelPaddingValue for both LE and BE", () => {
			const signedLe = Buffer.alloc(2);
			signedLe.writeInt16LE(-2048, 0);
			assert.equal(readDicomPixelPaddingValue(signedLe, 1, false), -2048);

			const signedBe = Buffer.alloc(2);
			signedBe.writeInt16BE(-2048, 0);
			assert.equal(readDicomPixelPaddingValue(signedBe, 1, true), -2048);

			const unsignedLe = Buffer.alloc(2);
			unsignedLe.writeUInt16LE(63535, 0);
			assert.equal(readDicomPixelPaddingValue(unsignedLe, 0, false), 63535);
			assert.equal(readDicomPixelPaddingValue(unsignedLe, null, false), 63535);

			const unsignedBe = Buffer.alloc(2);
			unsignedBe.writeUInt16BE(63535, 0);
			assert.equal(readDicomPixelPaddingValue(unsignedBe, 0, true), 63535);

			assert.equal(readDicomPixelPaddingValue(Buffer.from([0x01]), 1, false), null);
		});

		it("enforces PixelSpacing > ImagerPixelSpacing > NominalScannedPixelSpacing regardless of tag order", () => {
			const allThreeDcm = buildPart10Dicom([
				encodeExplicitElement(0x0018, 0x1164, "DS", Buffer.from("0.30\\0.30", "latin1")),
				encodeExplicitElement(0x0018, 0x2010, "DS", Buffer.from("0.50\\0.50", "latin1")),
				encodeExplicitElement(0x0028, 0x0030, "DS", Buffer.from("0.15\\0.15", "latin1")),
			]);
			const allThreeMeta = extractDicomMetadata(allThreeDcm, []);
			assert.deepEqual(allThreeMeta?.pixelSpacing, [0.15, 0.15]);
			assert.equal(allThreeMeta?.pixelSpacingSource, "pixel_spacing");
			assert.equal(allThreeMeta?.spacingFallbackUsed, false);

			const allThreeHdr = parseDicomHeader(allThreeDcm);
			assert.deepEqual(allThreeHdr.pixelSpacing, [0.15, 0.15]);
			assert.equal(allThreeHdr.pixelSpacingSource, "pixel_spacing");
			assert.equal(allThreeHdr.spacingFallbackUsed, false);

			const imagerFallbackDcm = buildPart10Dicom([
				encodeExplicitElement(0x0018, 0x1164, "DS", Buffer.from("0.25\\0.25", "latin1")),
				encodeExplicitElement(0x0018, 0x2010, "DS", Buffer.from("0.50\\0.50", "latin1")),
				encodeExplicitElement(0x0028, 0x0030, "DS", Buffer.from("0\\0", "latin1")),
			]);
			const imagerMeta = extractDicomMetadata(imagerFallbackDcm, []);
			assert.deepEqual(imagerMeta?.pixelSpacing, [0.25, 0.25]);
			assert.equal(imagerMeta?.pixelSpacingSource, "imager_pixel_spacing");
			assert.equal(imagerMeta?.spacingFallbackUsed, false);

			const nominalFallbackDcm = buildPart10Dicom([
				encodeExplicitElement(0x0018, 0x2010, "DS", Buffer.from("0.40\\0.40", "latin1")),
			]);
			const nominalMeta = extractDicomMetadata(nominalFallbackDcm, []);
			assert.deepEqual(nominalMeta?.pixelSpacing, [0.4, 0.4]);
			assert.equal(nominalMeta?.pixelSpacingSource, "nominal_scanned_pixel_spacing");
			assert.equal(nominalMeta?.spacingFallbackUsed, false);
		});

		it("sets spacingFallbackUsed=true with 1.0mm default and warning when all spacing tags are missing", () => {
			const noSpacingDcm = buildPart10Dicom([
				encodeUsElement(0x0028, 0x0010, 64),
				encodeUsElement(0x0028, 0x0011, 64),
			]);
			const meta = extractDicomMetadata(noSpacingDcm, []);
			assert.deepEqual(meta?.pixelSpacing, [1.0, 1.0]);
			assert.equal(meta?.pixelSpacingSource, "fallback_default");
			assert.equal(meta?.spacingFallbackUsed, true);
			assert.ok(meta?.warnings.some((w) => w.includes("1.0 мм")));
		});

		it("extracts signed (-2048) and unsigned (63535) PixelPaddingValue from DICOM buffers even if tags are out of order", () => {
			const signedOutOfOrder = buildPart10Dicom([
				encodeSsElement(0x0028, 0x0120, -2048, false),
				encodeUsElement(0x0028, 0x0103, 1, false),
			]);
			const signedMeta = extractDicomMetadata(signedOutOfOrder, []);
			assert.equal(signedMeta?.pixelPaddingValue, -2048);
			assert.equal(parseDicomHeader(signedOutOfOrder).pixelPaddingValue, -2048);

			const unsignedDcm = buildPart10Dicom([
				encodeUsElement(0x0028, 0x0103, 0, false),
				encodeUsElement(0x0028, 0x0120, 63535, false),
			]);
			const unsignedMeta = extractDicomMetadata(unsignedDcm, []);
			assert.equal(unsignedMeta?.pixelPaddingValue, 63535);
			assert.equal(parseDicomHeader(unsignedDcm).pixelPaddingValue, 63535);

			const signedBeDcm = buildPart10Dicom(
				[
					encodeUsElement(0x0028, 0x0103, 1, true),
					encodeSsElement(0x0028, 0x0120, -2048, true),
				],
				"1.2.840.10008.1.2.2",
			);
			const signedBeMeta = extractDicomMetadata(signedBeDcm, []);
			assert.equal(signedBeMeta?.pixelPaddingValue, -2048);
		});
	});
});
