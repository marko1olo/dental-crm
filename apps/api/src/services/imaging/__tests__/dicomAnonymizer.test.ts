import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import dicomParser from "dicom-parser";
import {
	anonymizeDicomBuffer,
	anonymizeDicomBufferDetailed,
	anonymizeDicomFileHeaderForStream,
	anonymizeDicomSliceFile,
	BURNED_IN_ANNOTATION_WARNING_RU,
	DicomAnonymizerError,
} from "../dicomAnonymizer.js";

const DEMO_CBCT_SLICE_PATH = path.resolve(
	process.cwd(),
	"apps/api/data/radiology/demo_cbct/I0000001.dcm",
);

function buildExplicitTag(
	group: number,
	element: number,
	vr: string,
	value: Buffer,
	isLongVr = false,
): Buffer {
	const header = Buffer.alloc(isLongVr ? 12 : 8);
	header.writeUInt16LE(group, 0);
	header.writeUInt16LE(element, 2);
	header.write(vr, 4, 2, "latin1");
	if (isLongVr) {
		header.writeUInt16LE(0, 6);
		header.writeUInt32LE(value.length, 8);
	} else {
		header.writeUInt16LE(value.length, 6);
	}
	return Buffer.concat([header, value]);
}

function buildImplicitTag(
	group: number,
	element: number,
	value: Buffer,
	explicitLength?: number,
): Buffer {
	const header = Buffer.alloc(8);
	header.writeUInt16LE(group, 0);
	header.writeUInt16LE(element, 2);
	header.writeUInt32LE(explicitLength ?? value.length, 4);
	return Buffer.concat([header, value]);
}

function buildPart10Preamble(): Buffer {
	const buf = Buffer.alloc(132, 0);
	buf.write("DICM", 128, 4, "latin1");
	return buf;
}

function bufferContainsBytes(haystack: Buffer, needle: Buffer): boolean {
	return haystack.indexOf(needle) !== -1;
}

async function loadDemoCbctSlice(): Promise<Buffer> {
	return readFile(DEMO_CBCT_SLICE_PATH);
}

describe("dicomAnonymizer SSOT (152-FZ binary anon.pyd parity)", () => {
	it("1. Physically overwrites patient personal data in synthetic Explicit VR header preserving length and PixelData", () => {
		const rawDicom = Buffer.concat([
			buildPart10Preamble(),
			buildExplicitTag(
				0x0010,
				0x0010,
				"PN",
				Buffer.from("IVANOV^IVAN^IVAN  ", "latin1"),
			),
			buildExplicitTag(
				0x0010,
				0x0020,
				"LO",
				Buffer.from("PAT-123456", "latin1"),
			),
			buildExplicitTag(
				0x0008,
				0x0080,
				"LO",
				Buffer.from("OLD CLINIC NAME ", "latin1"),
			),
			buildExplicitTag(
				0x7fe0,
				0x0010,
				"OW",
				Buffer.from([0x01, 0x02, 0x03, 0x04]),
				true,
			),
		]);

		const anonymized = anonymizeDicomBuffer(rawDicom, {
			patientName: "ANONYMIZED^PATIENT",
			patientId: "ANON-9999",
			institutionName: "DENTE CLINIC",
		});

		assert.equal(anonymized.length, rawDicom.length);
		assert.equal(
			bufferContainsBytes(anonymized, Buffer.from("PAT-123456", "latin1")),
			false,
		);
		assert.equal(
			bufferContainsBytes(anonymized, Buffer.from("OLD CLINIC NAME", "latin1")),
			false,
		);
		assert.ok(bufferContainsBytes(anonymized, Buffer.from("ANON-9999", "latin1")));
		assert.ok(
			bufferContainsBytes(anonymized, Buffer.from("ANONYMIZED^PATIENT", "latin1")),
		);
		assert.ok(
			bufferContainsBytes(anonymized, Buffer.from("DENTE CLINIC", "latin1")),
		);
		assert.equal(
			Buffer.compare(
				anonymized.subarray(anonymized.length - 4),
				rawDicom.subarray(rawDicom.length - 4),
			),
			0,
		);
	});

	it("2. Anonymizes real CBCT slice demo_cbct/I0000001.dcm with 0 residual PHI and byte-identical PixelData", async () => {
		const rawBuf = await loadDemoCbctSlice();
		const origDs = dicomParser.parseDicom(rawBuf);

		const origPatientNameEl = origDs.elements.x00100010;
		const origPatientId = origDs.string("x00100020");
		const origBirthDate = origDs.string("x00100030");
		const origPixelEl = origDs.elements.x7fe00010;
		assert.ok(origPatientNameEl && origPatientNameEl.length > 0);
		assert.ok(origPatientId && origPatientId.length > 0);
		assert.ok(origBirthDate && origBirthDate.length > 0);
		assert.ok(origPixelEl && origPixelEl.length > 0);

		const origNameBytes = rawBuf.subarray(
			origPatientNameEl.dataOffset,
			origPatientNameEl.dataOffset + origPatientNameEl.length,
		);
		const origPixelBytes = rawBuf.subarray(
			origPixelEl.dataOffset,
			origPixelEl.dataOffset + origPixelEl.length,
		);

		const res = anonymizeDicomBufferDetailed(rawBuf);

		assert.equal(res.buffer.length, rawBuf.length);
		assert.ok(res.strippedTagsCount >= 6);
		const strippedSet = new Set(res.strippedTags);
		assert.ok(strippedSet.has("(0010,0010)"));
		assert.ok(strippedSet.has("(0010,0020)"));
		assert.ok(strippedSet.has("(0010,0030)"));
		assert.ok(strippedSet.has("(0010,0040)"));
		assert.ok(strippedSet.has("(0010,1000)"));
		assert.ok(strippedSet.has("(000D,1000)"));

		assert.equal(bufferContainsBytes(res.buffer, origNameBytes), false);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from("Захаров", "utf8")),
			false,
		);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from("Иван Дмитриевич", "utf8")),
			false,
		);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from(origPatientId, "latin1")),
			false,
		);
		assert.equal(
			bufferContainsBytes(
				res.buffer,
				Buffer.from("ebcf93c3-a9b3-4d30-8d38-628998dc8204", "latin1"),
			),
			false,
		);
		assert.equal(
			bufferContainsBytes(
				res.buffer,
				Buffer.from("8da53e02-5ae3-42ec-9477-27bafac8d4f3", "latin1"),
			),
			false,
		);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from(origBirthDate, "latin1")),
			false,
		);

		// MediaStorageSOPInstanceUID (0002,0003) === SOPInstanceUID (0008,0018) сохраняется
		assert.equal(origDs.string("x00020003"), origDs.string("x00080018"));

		const anonDs = dicomParser.parseDicom(res.buffer);
		assert.equal(anonDs.string("x00020003"), anonDs.string("x00080018"));
		assert.equal((anonDs.string("x00100010") ?? "").trim(), "ANONYMIZED");
		const anonPatientId = (anonDs.string("x00100020") ?? "").trim();
		assert.match(anonPatientId, /^ANON-[0-9A-F]{8}$/);
		assert.equal((anonDs.string("x00100030") ?? "").trim(), "19000101");
		assert.equal((anonDs.string("x00100040") ?? "").trim(), "");
		assert.equal((anonDs.string("x00101000") ?? "").trim(), "");

		const resRepeat = anonymizeDicomBufferDetailed(rawBuf);
		const anonRepeatDs = dicomParser.parseDicom(resRepeat.buffer);
		assert.equal((anonRepeatDs.string("x00100020") ?? "").trim(), anonPatientId);

		assert.equal(anonDs.string("x00080020"), origDs.string("x00080020"));
		assert.equal(anonDs.string("x00080021"), origDs.string("x00080021"));

		assert.deepEqual(res.preservedGeometry.pixelSpacing, [0.25, 0.25]);
		assert.equal(res.preservedGeometry.sliceThickness, 0.25);
		assert.equal(res.preservedGeometry.rows, 600);
		assert.equal(res.preservedGeometry.cols, 600);
		assert.equal(res.preservedGeometry.rescaleSlope, 1);
		assert.equal(res.preservedGeometry.rescaleIntercept, -1000);
		assert.deepEqual(res.preservedGeometry.imagePositionPatient, [-75, -75, 39]);
		assert.equal(res.preservedGeometry.modality, "CT");
		assert.equal(res.preservedGeometry.kvp, 89.8);
		assert.equal(res.preservedGeometry.manufacturer, "INSTRUMENTARIUM DENTAL");
		assert.equal(res.preservedGeometry.transferSyntaxUid, "1.2.840.10008.1.2.1");

		assert.equal(anonDs.uint16("x00280010"), 600);
		assert.equal(anonDs.uint16("x00280011"), 600);
		assert.equal(anonDs.string("x00280030"), "0.25\\0.25");
		assert.equal(anonDs.string("x00180050"), "0.25");
		assert.equal(anonDs.string("x00281053"), "1");
		assert.equal(anonDs.string("x00281052"), "-1000");
		assert.equal(anonDs.string("x00200032"), "-75\\-75\\39");

		const anonPixelEl = anonDs.elements.x7fe00010;
		assert.ok(anonPixelEl);
		assert.equal(anonPixelEl.length, origPixelEl.length);
		const anonPixelBytes = res.buffer.subarray(
			anonPixelEl.dataOffset,
			anonPixelEl.dataOffset + anonPixelEl.length,
		);
		assert.equal(Buffer.compare(origPixelBytes, anonPixelBytes), 0);

		const maskedDatesRes = anonymizeDicomBufferDetailed(rawBuf, { maskDates: true });
		const maskedDatesDs = dicomParser.parseDicom(maskedDatesRes.buffer);
		assert.equal((maskedDatesDs.string("x00080020") ?? "").trim(), "19000101");
		assert.equal((maskedDatesDs.string("x00080021") ?? "").trim(), "19000101");
		assert.equal(
			bufferContainsBytes(maskedDatesRes.buffer, Buffer.from("2025-07-29", "latin1")),
			false,
		);
	});

	it("3. Handles Implicit VR LE (1.2.840.10008.1.2), UTF-8 ISO_IR 192 Cyrillic PatientName, defined-length SQ, and preserves PixelData", () => {
		const tsVal = Buffer.from("1.2.840.10008.1.2\0", "latin1");
		const metaTs = buildExplicitTag(0x0002, 0x0010, "UI", tsVal);

		const charset = buildImplicitTag(0x0008, 0x0005, Buffer.from("ISO_IR 192", "latin1"));
		const modality = buildImplicitTag(0x0008, 0x0060, Buffer.from("CT", "latin1"));
		const accession = buildImplicitTag(0x0008, 0x0050, Buffer.from("ACC-998877", "latin1"));
		const instName = buildImplicitTag(0x0008, 0x0080, Buffer.from("ООО Клиника Альфа ", "utf8"));
		const instAddr = buildImplicitTag(0x0008, 0x0081, Buffer.from("ул. Садовая, 12 ", "utf8"));
		const refDoc = buildImplicitTag(0x0008, 0x0090, Buffer.from("Иванов^Пётр ", "utf8"));
		const dept = buildImplicitTag(0x0008, 0x1040, Buffer.from("Ортопедия ", "utf8"));
		const perfDoc = buildImplicitTag(0x0008, 0x1050, Buffer.from("Сидоров^А ", "utf8"));
		const opName = buildImplicitTag(0x0008, 0x1070, Buffer.from("Оператор 1", "utf8"));

		const nestedPatName = buildImplicitTag(
			0x0010,
			0x0010,
			Buffer.from("Смирнов^Алексей ", "utf8"),
		);
		const nestedItem = buildImplicitTag(0xfffe, 0xe000, nestedPatName);
		const definedSq = buildImplicitTag(0x0008, 0x1115, nestedItem);

		const patNameShort = buildImplicitTag(
			0x0010,
			0x0010,
			Buffer.from("Ю^А^Б^", "utf8"),
		);
		const patId = buildImplicitTag(0x0010, 0x0020, Buffer.from("CHART-55443322  ", "latin1"));
		const patBirthTime = buildImplicitTag(0x0010, 0x0032, Buffer.from("123456", "latin1"));
		const otherNames = buildImplicitTag(0x0010, 0x1001, Buffer.from("Алиас^Пациент ", "utf8"));
		const patAddr = buildImplicitTag(0x0010, 0x1040, Buffer.from("г. Самара, 5 ", "utf8"));
		const patPhone = buildImplicitTag(0x0010, 0x2154, Buffer.from("+79271112233", "latin1"));
		const patComments = buildImplicitTag(0x0010, 0x4000, Buffer.from("VIP-пациент ", "utf8"));

		const pixelPayload = Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0x11, 0x22, 0x33, 0x44]);
		const pixelTag = buildImplicitTag(0x7fe0, 0x0010, pixelPayload);

		const raw = Buffer.concat([
			buildPart10Preamble(),
			metaTs,
			charset,
			modality,
			accession,
			instName,
			instAddr,
			refDoc,
			dept,
			perfDoc,
			opName,
			definedSq,
			patNameShort,
			patId,
			patBirthTime,
			otherNames,
			patAddr,
			patPhone,
			patComments,
			pixelTag,
		]);

		const res = anonymizeDicomBufferDetailed(raw, { patientName: "АНОНИМНЫЙ^ПАЦИЕНТ" });
		assert.equal(res.buffer.length, raw.length);
		assert.equal(res.preservedGeometry.transferSyntaxUid, "1.2.840.10008.1.2");
		assert.equal(res.preservedGeometry.modality, "CT");

		const asUtf8 = res.buffer.toString("utf8");
		for (const secret of [
			"ACC-998877",
			"Клиника Альфа",
			"Садовая",
			"Иванов",
			"Ортопедия",
			"Сидоров",
			"Оператор 1",
			"Смирнов",
			"CHART-55443322",
			"123456",
			"Алиас",
			"Самара",
			"+79271112233",
			"VIP-пациент",
		]) {
			assert.equal(asUtf8.includes(secret), false, `Found leaked PHI: ${secret}`);
		}

		const anonDs2 = dicomParser.parseDicom(res.buffer);
		const anonName2 = anonDs2.string("x00100010") ?? "";
		const anonNameBytes = res.buffer.subarray(
			anonDs2.elements.x00100010?.dataOffset ?? 0,
			(anonDs2.elements.x00100010?.dataOffset ?? 0) +
				(anonDs2.elements.x00100010?.length ?? 0),
		);
		const decodedAnonName2 = anonNameBytes.toString("utf8").trim();
		assert.ok(anonName2.length > 0 && decodedAnonName2.startsWith("АНОН"));
		assert.equal(decodedAnonName2.includes("\uFFFD"), false);

		assert.equal(
			Buffer.compare(res.buffer.subarray(res.buffer.length - 8), pixelPayload),
			0,
		);
	});

	it("4. Handles Explicit VR LE with undefined-length SQ (0xFFFE,E000/E00D/E0DD) + anonymizeDicomSliceFile", async () => {
		const metaTs = buildExplicitTag(
			0x0002,
			0x0010,
			"UI",
			Buffer.from("1.2.840.10008.1.2.1\0", "latin1"),
		);
		const sqHeader = Buffer.from([
			0x08, 0x00, 0x15, 0x11, 0x53, 0x51, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff,
		]);
		const itemStart = Buffer.from([
			0xfe, 0xff, 0x00, 0xe0, 0xff, 0xff, 0xff, 0xff,
		]);
		const nestedName = buildExplicitTag(
			0x0010,
			0x0010,
			"PN",
			Buffer.from("NESTED^SECRET ", "latin1"),
		);
		const itemEnd = Buffer.from([0xfe, 0xff, 0x0d, 0xe0, 0x00, 0x00, 0x00, 0x00]);
		const sqEnd = Buffer.from([0xfe, 0xff, 0xdd, 0xe0, 0x00, 0x00, 0x00, 0x00]);
		const trailingId = buildExplicitTag(
			0x0010,
			0x0020,
			"LO",
			Buffer.from("SECRET-ID-999 ", "latin1"),
		);
		const rowsTag = buildExplicitTag(0x0028, 0x0010, "US", Buffer.from([0x00, 0x01]));
		const pixelPayload = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
		const pixelTag = buildExplicitTag(0x7fe0, 0x0010, "OW", pixelPayload, true);

		const raw = Buffer.concat([
			buildPart10Preamble(),
			metaTs,
			sqHeader,
			itemStart,
			nestedName,
			itemEnd,
			sqEnd,
			trailingId,
			rowsTag,
			pixelTag,
		]);
		const res = anonymizeDicomBufferDetailed(raw);
		assert.equal(res.preservedGeometry.rows, 256);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from("NESTED^SECRET", "latin1")),
			false,
		);
		assert.equal(
			bufferContainsBytes(res.buffer, Buffer.from("SECRET-ID-999", "latin1")),
			false,
		);
		assert.equal(
			Buffer.compare(res.buffer.subarray(res.buffer.length - 4), pixelPayload),
			0,
		);

		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "dente-dicom-anon-"));
		try {
			const outFile = path.join(tmpDir, "anon_I0000001.dcm");
			const fileRes = await anonymizeDicomSliceFile(DEMO_CBCT_SLICE_PATH, outFile);
			const diskBytes = await readFile(outFile);
			assert.equal(Buffer.compare(diskBytes, fileRes.buffer), 0);
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("5. Fail-closed: throws typed DicomAnonymizerError on small, non-Part10, truncated, corrupted VR, or deflated DICOM buffers", () => {
		assert.throws(
			() => anonymizeDicomBuffer(Buffer.from([1, 2, 3])),
			(err: unknown) =>
				err instanceof DicomAnonymizerError &&
				err.code === "INVALID_DICOM_BUFFER" &&
				err.statusCode === 400,
		);

		const notPart10 = Buffer.alloc(160, 0);
		notPart10.write("JUNK", 128, 4, "latin1");
		assert.throws(
			() => anonymizeDicomBuffer(notPart10),
			(err: unknown) =>
				err instanceof DicomAnonymizerError &&
				err.code === "NOT_PART10_DICOM" &&
				err.statusCode === 422,
		);

		const truncatedTag = Buffer.concat([
			buildPart10Preamble(),
			Buffer.from([0x10, 0x00, 0x10, 0x00, 0x50, 0x4e, 0x20, 0x00, 0x41, 0x42]),
		]);
		assert.throws(
			() => anonymizeDicomBuffer(truncatedTag),
			(err: unknown) =>
				err instanceof DicomAnonymizerError &&
				err.code === "TRUNCATED_DICOM" &&
				err.statusCode === 422,
		);

		const badVr = Buffer.concat([
			buildPart10Preamble(),
			Buffer.from([0x10, 0x00, 0x10, 0x00, 0x31, 0x32, 0x02, 0x00, 0x41, 0x42]),
		]);
		assert.throws(
			() => anonymizeDicomBuffer(badVr),
			(err: unknown) =>
				err instanceof DicomAnonymizerError &&
				err.code === "CORRUPTED_DICOM_TAG" &&
				err.statusCode === 422,
		);

		const deflatedHeader = Buffer.concat([
			buildPart10Preamble(),
			buildExplicitTag(
				0x0002,
				0x0010,
				"UI",
				Buffer.from("1.2.840.10008.1.2.1.99\0\0", "latin1"),
			),
		]);
		assert.throws(
			() => anonymizeDicomBuffer(deflatedHeader),
			(err: unknown) =>
				err instanceof DicomAnonymizerError &&
				err.code === "UNSUPPORTED_TRANSFER_SYNTAX" &&
				err.statusCode === 422,
		);
	});

	it("6. Strips (0008,1048) PhysiciansOfRecord, extra PHI & times, non-XML private tags, warns on BurnedInAnnotation=YES, and streams >32 MB header", async () => {
		const raw = Buffer.concat([
			buildPart10Preamble(),
			buildExplicitTag(0x0002, 0x0010, "UI", Buffer.from("1.2.840.10008.1.2.1\0", "latin1")),
			buildExplicitTag(0x0008, 0x0022, "DA", Buffer.from("20261229", "latin1")),
			buildExplicitTag(0x0008, 0x0030, "TM", Buffer.from("143502", "latin1")),
			buildExplicitTag(0x0008, 0x0033, "TM", Buffer.from("143559", "latin1")),
			buildExplicitTag(0x0008, 0x1048, "PN", Buffer.from("DOCTOR^RECORD^NAME", "latin1")),
			buildExplicitTag(0x0009, 0x0010, "LO", Buffer.from("VENDOR_PRIVATE_ID ", "latin1")),
			buildExplicitTag(0x0009, 0x1001, "LO", Buffer.from("PRIVATE_TXT_SECRET", "latin1")),
			buildExplicitTag(0x0009, 0x1002, "UN", Buffer.from("RAW_BIN_PHI_1234", "latin1"), true),
			buildExplicitTag(0x0009, 0x1003, "UI", Buffer.from("1.2.3.4.5.6\0", "latin1")),
			buildExplicitTag(0x0010, 0x0010, "PN", Buffer.from("PETROV^IVAN ", "latin1")),
			buildExplicitTag(0x0010, 0x21b0, "LT", Buffer.from("EXTRA_HISTORY_PHI ", "latin1")),
			buildExplicitTag(0x0010, 0x2297, "PN", Buffer.from("RESP^PERSON ", "latin1")),
			buildExplicitTag(0x0020, 0x0010, "SH", Buffer.from("STUDY-SECRET", "latin1")),
			buildExplicitTag(0x0028, 0x0301, "CS", Buffer.from("YES ", "latin1")),
			buildExplicitTag(0x7fe0, 0x0010, "OW", Buffer.from([0x12, 0x34, 0x56, 0x78]), true),
		]);

		const res = anonymizeDicomBufferDetailed(raw, { maskDates: true });
		assert.equal(res.buffer.length, raw.length);
		const stripped = new Set(res.strippedTags);
		assert.ok(stripped.has("(0008,1048)"));
		assert.ok(stripped.has("(0009,1001)"));
		assert.ok(stripped.has("(0009,1002)"));
		assert.ok(stripped.has("(0009,1003)"));
		assert.ok(stripped.has("(0010,21B0)"));
		assert.ok(stripped.has("(0010,2297)"));
		assert.ok(stripped.has("(0020,0010)"));
		assert.ok(stripped.has("(0008,0030)"));
		assert.ok(stripped.has("(0008,0033)"));

		for (const secret of [
			"DOCTOR^RECORD^NAME",
			"PRIVATE_TXT_SECRET",
			"RAW_BIN_PHI_1234",
			"1.2.3.4.5.6",
			"EXTRA_HISTORY_PHI",
			"RESP^PERSON",
			"STUDY-SECRET",
			"143502",
			"143559",
			"20261229",
		]) {
			assert.equal(
				bufferContainsBytes(res.buffer, Buffer.from(secret, "latin1")),
				false,
				`PHI leaked: ${secret}`,
			);
		}
		// Private Creator reservation (0009,0010) stays intact
		assert.ok(bufferContainsBytes(res.buffer, Buffer.from("VENDOR_PRIVATE_ID", "latin1")));
		// Verify private UI tag (0009,1003) is zero-padded (0x00), NOT space-padded (0x20)
		const uiMarker = res.buffer.indexOf(Buffer.from([0x09, 0x00, 0x03, 0x10, 0x55, 0x49]));
		assert.ok(uiMarker !== -1);
		assert.deepEqual(
			Array.from(res.buffer.subarray(uiMarker + 8, uiMarker + 20)),
			new Array(12).fill(0x00),
		);
		// BurnedInAnnotation stays "YES" honestly and emits explicit Russian warning
		assert.equal(res.hasBurnedInAnnotation, true);
		assert.equal(res.burnedInAnnotationValue, "YES");
		assert.ok(res.warnings.includes(BURNED_IN_ANNOTATION_WARNING_RU));
		const parsedAnon = dicomParser.parseDicom(res.buffer);
		assert.equal((parsedAnon.string("x00280301") ?? "").trim(), "YES");
		assert.equal((parsedAnon.string("x00080030") ?? "").trim(), "000000");

		// Explicit VR SQ recursion wipes nested (0008,1048) PhysiciansOfRecord
		const nestedDoc = Buffer.concat([
			buildPart10Preamble(),
			buildExplicitTag(0x0002, 0x0010, "UI", Buffer.from("1.2.840.10008.1.2.1\0", "latin1")),
			buildExplicitTag(
				0x0008,
				0x1049,
				"SQ",
				buildImplicitTag(
					0xfffe,
					0xe000,
					buildExplicitTag(0x0008, 0x1048, "PN", Buffer.from("SQ^HIDDEN^DOCTOR", "latin1")),
				),
				true,
			),
		]);
		const sqRes = anonymizeDicomBufferDetailed(nestedDoc);
		assert.ok(sqRes.strippedTags.includes("(0008,1048)"));
		assert.equal(bufferContainsBytes(sqRes.buffer, Buffer.from("SQ^HIDDEN^DOCTOR", "latin1")), false);

		// Clean BurnedInAnnotation=NO emits zero warning
		const cleanNo = Buffer.concat([
			buildPart10Preamble(),
			buildExplicitTag(0x0028, 0x0301, "CS", Buffer.from("NO", "latin1")),
		]);
		const cleanRes = anonymizeDicomBufferDetailed(cleanNo);
		assert.equal(cleanRes.hasBurnedInAnnotation, false);
		assert.equal(cleanRes.warnings.length, 0);

		// Streaming header-only anonymizer handles >32 MB file without loading PixelData into RAM
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "dente-anon-stream-"));
		try {
			const headerPart = Buffer.concat([
				buildPart10Preamble(),
				buildExplicitTag(0x0002, 0x0010, "UI", Buffer.from("1.2.840.10008.1.2.1\0", "latin1")),
				buildExplicitTag(0x0008, 0x1048, "PN", Buffer.from("STREAM^DOC^SECRET ", "latin1")),
				buildExplicitTag(0x0010, 0x0010, "PN", Buffer.from("STREAM^PAT^SECRET ", "latin1")),
				buildExplicitTag(0x0028, 0x0301, "CS", Buffer.from("YES ", "latin1")),
			]);
			const pixelLen = 33 * 1024 * 1024;
			const pixelHeader = Buffer.alloc(12);
			pixelHeader.writeUInt16LE(0x7fe0, 0);
			pixelHeader.writeUInt16LE(0x0010, 2);
			pixelHeader.write("OW", 4, 2, "latin1");
			pixelHeader.writeUInt32LE(pixelLen, 8);
			const bigPath = path.join(tmpDir, "big_33mb.dcm");
			await writeFile(bigPath, Buffer.concat([headerPart, pixelHeader]));
			const filler = Buffer.alloc(1024 * 1024, 0x5a);
			for (let mb = 0; mb < 33; mb += 1) {
				await writeFile(bigPath, filler, { flag: "a" });
			}

			const streamHdr = await anonymizeDicomFileHeaderForStream(bigPath);
			assert.equal(streamHdr.headerByteLength, headerPart.length);
			assert.equal(streamHdr.totalFileSize, headerPart.length + 12 + pixelLen);
			assert.equal(streamHdr.buffer.length, headerPart.length);
			assert.equal(streamHdr.hasBurnedInAnnotation, true);
			assert.equal(
				bufferContainsBytes(streamHdr.buffer, Buffer.from("STREAM^PAT^SECRET", "latin1")),
				false,
			);
			assert.equal(
				bufferContainsBytes(streamHdr.buffer, Buffer.from("STREAM^DOC^SECRET", "latin1")),
				false,
			);
			// Verify trailing pixel stream reads cleanly from headerByteLength
			const tailCheck = createReadStream(bigPath, {
				start: streamHdr.totalFileSize - 4,
				end: streamHdr.totalFileSize - 1,
			});
			const tailChunks: Buffer[] = [];
			for await (const chunk of tailCheck) {
				tailChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
			}
			assert.deepEqual(Buffer.concat(tailChunks), Buffer.from([0x5a, 0x5a, 0x5a, 0x5a]));
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});
});
