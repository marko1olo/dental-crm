import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fflate from "fflate";
import {
	DICOM_ZIP_LIMITS,
	extractZipArchive,
	inspectDicomZipCentralDirectory,
	unzipDicomEntriesBounded,
} from "../archiveUploader/dicomZipExtractor";

function makeMinimalDicomBytes(): Uint8Array {
	const buf = new Uint8Array(140);
	buf[128] = 0x44; // D
	buf[129] = 0x49; // I
	buf[130] = 0x43; // C
	buf[131] = 0x4d; // M
	return buf;
}

function patchCentralDirectorySizes(
	zipBytes: Uint8Array,
	entryIndex: number,
	patch: {
		compressedSize?: number;
		uncompressedSize?: number;
		localHeaderOffset?: number;
	},
): Uint8Array {
	const copy = new Uint8Array(zipBytes);
	const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
	let eocdOffset = -1;
	for (let i = copy.byteLength - 22; i >= Math.max(0, copy.byteLength - 65_557); i -= 1) {
		if (view.getUint32(i, true) === 0x06054b50) {
			eocdOffset = i;
			break;
		}
	}
	assert.ok(eocdOffset >= 0, "EOCD must exist");
	let cursor = view.getUint32(eocdOffset + 16, true);
	for (let idx = 0; idx <= entryIndex; idx += 1) {
		assert.equal(view.getUint32(cursor, true), 0x02014b50);
		if (idx === entryIndex) {
			if (patch.compressedSize !== undefined) view.setUint32(cursor + 20, patch.compressedSize, true);
			if (patch.uncompressedSize !== undefined) view.setUint32(cursor + 24, patch.uncompressedSize, true);
			if (patch.localHeaderOffset !== undefined) view.setUint32(cursor + 42, patch.localHeaderOffset, true);
			return copy;
		}
		const nameLen = view.getUint16(cursor + 28, true);
		const extraLen = view.getUint16(cursor + 30, true);
		const commentLen = view.getUint16(cursor + 32, true);
		cursor += 46 + nameLen + extraLen + commentLen;
	}
	throw new Error("entryIndex out of range");
}

describe("dicomZipExtractor ZIP-bomb, ZIP64, Zip-Slip & OOM guards", () => {
	it("accepts a valid CBCT slice archive and skips DICOMDIR & non-DICOM files", () => {
		const dicomBytes = makeMinimalDicomBytes();
		const zip = fflate.zipSync({
			"study/slice_001.dcm": dicomBytes,
			"study/DICOMDIR": new Uint8Array([1, 2, 3]),
			"study/readme.txt": new Uint8Array([65, 66, 67]),
		});

		const meta = inspectDicomZipCentralDirectory(zip);
		assert.equal(meta.entryCount, 3);
		const extracted = unzipDicomEntriesBounded(zip);
		assert.deepEqual(Object.keys(extracted), ["study/slice_001.dcm"]);
		assert.equal(extracted["study/slice_001.dcm"]?.byteLength, dicomBytes.byteLength);
	});

	it("rejects Zip-Slip traversal, absolute paths, and null-byte names before unzip", () => {
		for (const badName of ["../evil.dcm", "a/../../evil.dcm", "/etc/passwd.dcm", "C:\\evil.dcm", "a\0b.dcm"]) {
			const zip = fflate.zipSync({ [badName]: makeMinimalDicomBytes() });
			assert.throws(
				() => unzipDicomEntriesBounded(zip),
				/небезопасные пути/,
				`Expected Zip-Slip rejection for ${badName}`,
			);
		}
	});

	it("rejects high compression ratio ZIP-bomb (>200x) before inflation", () => {
		const zeroes = new Uint8Array(2 * 1024 * 1024); // compresses > 500x
		const bomb = fflate.zipSync({ "slice_bomb.dcm": zeroes }, { level: 9 });
		assert.ok(zeroes.byteLength / bomb.byteLength > DICOM_ZIP_LIMITS.MAX_COMPRESSION_RATIO);
		assert.throws(
			() => inspectDicomZipCentralDirectory(bomb),
			/степень сжатия/,
		);
	});

	it("rejects forged Central Directory sizes mid-stream when actual inflated bytes exceed limit", () => {
		const payload = new Uint8Array(50_000);
		payload[128] = 0x44;
		payload[129] = 0x49;
		payload[130] = 0x43;
		payload[131] = 0x4d;
		const zip = fflate.zipSync({ "forged.dcm": payload }, { level: 6 });
		const forged = patchCentralDirectorySizes(zip, 0, { uncompressedSize: 100 });
		assert.throws(
			() =>
				unzipDicomEntriesBounded(forged, {
					maxEntryUncompressedBytes: 10_000,
					maxTotalUncompressedBytes: 20_000,
				}),
			/превышает лимит/,
		);
	});

	it("rejects ZIP64 entry sentinel, oversized file count, total size limit, compressed limit, and corrupt buffer", async () => {
		const validZip = fflate.zipSync({ "a.dcm": makeMinimalDicomBytes(), "b.dcm": makeMinimalDicomBytes() });
		const zip64Entry = patchCentralDirectorySizes(validZip, 0, { uncompressedSize: 0xffffffff });
		assert.throws(() => inspectDicomZipCentralDirectory(zip64Entry), /ZIP64/);

		assert.throws(
			() => inspectDicomZipCentralDirectory(validZip, { maxFiles: 1 }),
			/слишком много файлов/,
		);
		assert.throws(
			() => inspectDicomZipCentralDirectory(validZip, { maxTotalUncompressedBytes: 200 }),
			/лимит/,
		);
		assert.throws(
			() => inspectDicomZipCentralDirectory(new Uint8Array([1, 2, 3])),
			/повреждён/,
		);

		const bigZipFile = new File([validZip], "big.zip", { type: "application/zip" });
		await assert.rejects(
			() =>
				extractZipArchive(
					bigZipFile,
					{ onProgress: () => {}, isMounted: () => true },
					{ maxCompressedBytes: 10 },
				),
			/слишком велик/,
		);
	});
});
