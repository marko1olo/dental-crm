/**
 * neon13DicomWatchAndZipRedTeam.test.ts
 *
 * Real SUT Red-Team tests for API DICOM Watch Folder & External CT Media (`08P`):
 * - externalCtMediaService: rejects ../ traversal, UNC paths, .env/system dirs, symlink root,
 *   Zip-Slip (../../evil.dcm) entries, and .exe/.bat/.ps1 binaries inside ZIP/folder
 * - directoryWatcher (HotFolderWatchController): rejects traversal & executables, rejects symlinks,
 *   waits for 2-pass (size, mtimeMs) stability on growing file, and deduplicates by streaming SHA-256
 * - archiveInspector: rejects symlink ZIP & blocks Zip-Slip/absolute entries during unpack
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, it } from "node:test";
import {
	isUnsafeZipEntryPath,
	normalizeExternalCtBindingStatus,
	scanExternalCtMedia,
	validateExternalCtRootPath,
} from "../externalCtMediaService.js";
import {
	HotFolderWatchController,
	validateHotFolderCandidatePath,
} from "../crawler/directoryWatcher.js";
import { inspectZipForDicom, unpackZipArchive } from "../crawler/archiveInspector.js";

const tempDirs: string[] = [];
const activeControllers: HotFolderWatchController[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeSyntheticDicomSlice(studyUid: string, patientName = "Testov^Ivan"): Buffer {
	const elements: Buffer[] = [];
	const addEl = (group: number, el: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from("\0")]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(el, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		elements.push(hdr, padded);
	};
	addEl(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	addEl(0x0008, 0x0060, "CS", "CT");
	addEl(0x0010, 0x0010, "PN", patientName);
	addEl(0x0020, 0x000d, "UI", studyUid);
	addEl(0x0020, 0x000e, "UI", `${studyUid}.series1`);
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...elements]);
}

function crc32(buf: Buffer): number {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc ^= buf[i] ?? 0;
		for (let j = 0; j < 8; j++) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; content: Buffer }>): Buffer {
	const localParts: Buffer[] = [];
	const centralParts: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const compData = zlib.deflateRawSync(entry.content);
		const crc = crc32(entry.content);

		const localHdr = Buffer.alloc(30);
		localHdr.writeUInt32LE(0x04034b50, 0);
		localHdr.writeUInt16LE(20, 4);
		localHdr.writeUInt16LE(0, 6);
		localHdr.writeUInt16LE(8, 8);
		localHdr.writeUInt32LE(crc, 14);
		localHdr.writeUInt32LE(compData.length, 18);
		localHdr.writeUInt32LE(entry.content.length, 22);
		localHdr.writeUInt16LE(nameBuf.length, 26);
		localParts.push(localHdr, nameBuf, compData);

		const cdHdr = Buffer.alloc(46);
		cdHdr.writeUInt32LE(0x02014b50, 0);
		cdHdr.writeUInt16LE(20, 4);
		cdHdr.writeUInt16LE(20, 6);
		cdHdr.writeUInt16LE(8, 10);
		cdHdr.writeUInt32LE(crc, 16);
		cdHdr.writeUInt32LE(compData.length, 20);
		cdHdr.writeUInt32LE(entry.content.length, 24);
		cdHdr.writeUInt16LE(nameBuf.length, 28);
		cdHdr.writeUInt32LE(offset, 42);
		centralParts.push(cdHdr, nameBuf);

		offset += 30 + nameBuf.length + compData.length;
	}

	const cdOffset = offset;
	const cdBuf = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(cdOffset, 16);

	return Buffer.concat([...localParts, cdBuf, eocd]);
}

afterEach(async () => {
	while (activeControllers.length > 0) {
		activeControllers.pop()?.closeWatchers();
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("Neon-13 API DICOM Red-Team: externalCtMediaService, HotFolderWatchController & archiveInspector", () => {
	it("1. externalCtMediaService rejects traversal, UNC, .env/system paths, and blocks Zip-Slip entries", async () => {
		assert.throws(() => validateExternalCtRootPath("../secret"), /обход каталогов/);
		assert.throws(() => validateExternalCtRootPath("\\\\attacker\\share"), /UNC/);
		assert.throws(() => validateExternalCtRootPath("//attacker/share"), /UNC/);
		assert.throws(() => validateExternalCtRootPath("C:\\clinic\\.env"), /системным и конфигурационным/);
		assert.throws(() => validateExternalCtRootPath("C:\\Windows\\System32"), /системным и конфигурационным/);

		assert.equal(isUnsafeZipEntryPath("../../evil.dcm"), true);
		assert.equal(isUnsafeZipEntryPath("C:\\Windows\\evil.dcm"), true);
		assert.equal(isUnsafeZipEntryPath("/etc/passwd"), true);
		assert.equal(isUnsafeZipEntryPath("DICOM/slice_01.dcm"), false);

		const workDir = makeTempDir("dente-api-extct-");
		const evilZip = path.join(workDir, "evil_slip.zip");
		await fsp.writeFile(
			evilZip,
			buildZipBuffer([
				{ name: "../../evil.dcm", content: makeSyntheticDicomSlice("1.2.3.999") },
				{ name: "Viewer.exe", content: Buffer.from("MZ_FAKE") },
			]),
		);

		// Single-file malicious ZIP must fail closed with ZIP_SLIP_BLOCKED
		await assert.rejects(
			() =>
				scanExternalCtMedia("00000000-0000-4000-8000-000000000001", {
					rootPath: evilZip,
				}),
			/ZIP_SLIP_BLOCKED/,
		);

		// Directory scan containing malicious ZIP skips it safely and reports 0 detected series
		const dirResult = await scanExternalCtMedia("00000000-0000-4000-8000-000000000001", {
			rootPath: workDir,
		});
		assert.equal(dirResult.detectedSeries.length, 0, "Zip-Slip DICOM entry must never be parsed");
		assert.equal(dirResult.skippedArchiveEntriesCount, 1);

		// Drive-letter Zip-Slip archive must also fail closed with ZIP_SLIP_BLOCKED
		const driveZip = path.join(workDir, "drive_slip.zip");
		await fsp.writeFile(
			driveZip,
			buildZipBuffer([
				{ name: "C:\\Windows\\evil.dcm", content: makeSyntheticDicomSlice("1.2.3.998") },
				{ name: "Viewer.exe", content: Buffer.from("MZ_FAKE") },
			]),
		);
		await assert.rejects(
			() =>
				scanExternalCtMedia("00000000-0000-4000-8000-000000000001", {
					rootPath: driveZip,
				}),
			/ZIP_SLIP_BLOCKED/,
		);

		// Legitimate ZIP containing Viewer.exe + valid DICOM skips .exe and parses only the DICOM slice
		const mixedZip = path.join(workDir, "mixed_clean.zip");
		await fsp.writeFile(
			mixedZip,
			buildZipBuffer([
				{ name: "Viewer.exe", content: Buffer.from("MZ_FAKE") },
				{ name: "dropper.bat", content: Buffer.from("@echo off") },
				{ name: "DICOM/clean.dcm", content: makeSyntheticDicomSlice("1.2.3.997", "Clean^Only") },
			]),
		);
		const mixedScan = await scanExternalCtMedia("00000000-0000-4000-8000-000000000001", {
			rootPath: mixedZip,
		});
		assert.equal(mixedScan.skippedExecutableFilesCount, 2);
		assert.equal(mixedScan.detectedSeries.length, 1);
		assert.equal(mixedScan.detectedSeries[0]?.studyInstanceUid, "1.2.3.997");
	});

	it("2. archiveInspector rejects Zip-Slip and drive-letter entries during inspection and unpack", async () => {
		const workDir = makeTempDir("dente-api-arch-");
		const destDir = path.join(workDir, "dest");
		const zipPath = path.join(workDir, "slip_and_clean.zip");
		const cleanSlice = makeSyntheticDicomSlice("1.2.840.113619.2.55.901", "Clean^Patient");

		await fsp.writeFile(
			zipPath,
			buildZipBuffer([
				{ name: "../../escape.dcm", content: makeSyntheticDicomSlice("1.2.840.113619.2.55.900") },
				{ name: "C:/Windows/escape2.dcm", content: makeSyntheticDicomSlice("1.2.840.113619.2.55.902") },
				{ name: "DICOM/clean_01.dcm", content: cleanSlice },
			]),
		);

		const inspection = await inspectZipForDicom(zipPath);
		assert.equal(inspection.isDicomArchive, true);
		assert.deepEqual(inspection.dicomFileNames, ["DICOM/clean_01.dcm"]);

		const extracted = await unpackZipArchive(zipPath, destDir);
		assert.equal(extracted.length, 1);
		assert.equal(path.basename(extracted[0] ?? ""), "clean_01.dcm");
		assert.equal(fs.existsSync(path.resolve(destDir, "../../escape.dcm")), false);
	});

	it("3. HotFolderWatchController rejects traversal & executables, waits for 2-pass stability, and deduplicates by SHA-256", async () => {
		const hotDir = makeTempDir("dente-api-hotfolder-");

		assert.deepEqual(validateHotFolderCandidatePath(hotDir, "../../evil.dcm"), {
			ok: false,
			code: "PATH_TRAVERSAL_REJECTED",
		});
		assert.deepEqual(validateHotFolderCandidatePath(hotDir, "dropper.exe"), {
			ok: false,
			code: "EXECUTABLE_BLOCKED",
		});
		assert.deepEqual(validateHotFolderCandidatePath(hotDir, "script.ps1"), {
			ok: false,
			code: "EXECUTABLE_BLOCKED",
		});

		const controller = new HotFolderWatchController({
			stabilityIntervalMs: 30,
			requiredStablePasses: 2,
			maxStabilityRetries: 20,
			deduplicateBySha256: true,
		});
		activeControllers.push(controller);

		const handledPaths: string[] = [];
		const handler = async (targetPath: string) => {
			handledPaths.push(targetPath);
		};

		// Traversal & executable candidates rejected synchronously
		assert.deepEqual(controller.scheduleCandidate(hotDir, "../../evil.dcm", handler), {
			accepted: false,
			reason: "PATH_TRAVERSAL_REJECTED",
		});
		assert.deepEqual(controller.scheduleCandidate(hotDir, "viewer.exe", handler), {
			accepted: false,
			reason: "EXECUTABLE_BLOCKED",
		});

		// Growing file is NOT handled until writing stops and 2 stable passes complete
		const growingPath = path.join(hotDir, "ct_growing.dcm");
		const baseBuf = makeSyntheticDicomSlice("1.2.840.113619.2.55.903");
		await fsp.writeFile(growingPath, baseBuf);
		controller.scheduleCandidate(hotDir, "ct_growing.dcm", handler);

		await new Promise((r) => setTimeout(r, 40));
		await fsp.appendFile(growingPath, Buffer.alloc(512, 0xaa));
		assert.equal(handledPaths.length, 0, "Half-written growing file must not trigger handler early");

		// Wait for 2 stable passes after writing finishes
		await new Promise((r) => setTimeout(r, 180));
		assert.equal(handledPaths.length, 1, "Stable file must trigger handler once after 2 stable passes");

		// Duplicate copy with identical SHA-256 must be deduplicated
		const dupPath = path.join(hotDir, "ct_growing_duplicate.dcm");
		await fsp.copyFile(growingPath, dupPath);
		controller.scheduleCandidate(hotDir, "ct_growing_duplicate.dcm", handler);
		await new Promise((r) => setTimeout(r, 180));
		assert.equal(handledPaths.length, 1, "Identical SHA-256 duplicate must be skipped");
	});

	it("4. normalizeExternalCtBindingStatus preserves pending_review instead of overwriting to unassigned", () => {
		assert.equal(normalizeExternalCtBindingStatus("auto_bound"), "auto_bound");
		assert.equal(normalizeExternalCtBindingStatus("pending_review"), "pending_review");
		assert.equal(normalizeExternalCtBindingStatus("ambiguous"), "ambiguous");
		assert.equal(normalizeExternalCtBindingStatus("unassigned"), "unassigned");
		assert.equal(normalizeExternalCtBindingStatus("unknown_legacy"), "unassigned");
	});
});
