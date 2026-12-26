/**
 * rt5ImagingAndDicomRedTeam.test.ts — Red-Team RT-5 negative & edge-case tests
 * for routes/imaging + services/dicom + localPacsStorageService/Sanitizer.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { imagingStudies, organizations, patients, visits, xrayScans } from "../../../db/schema.js";
import {
	LocalPacsStorageService,
	PathTraversalError,
	TenantIsolationError,
	assertPacsPathNoSymlinkEscapeInAllowedRoots,
	validateAndResolvePacsLocalFilePath,
} from "../../../services/imaging/localPacsStorageService.js";
import { parseDicomIngestBuffer } from "../dicomIngestMetadataParser.js";
import { parseDicomFile } from "../../../routes/imaging/dicomParsingModules/dicomSeriesScanner.js";
import { expandDicomArchiveManifestLines } from "../../../routes/imaging/dicomZipReader.js";
import {
	inspectZipForDicom,
	unpackZipArchive,
} from "../crawler/archiveInspector.js";
import { validateHotFolderCandidatePath } from "../crawler/directoryWatcher.js";
import { scanExternalCtMedia } from "../externalCtMediaService.js";
import { parseMwlQueryFilter } from "../cstoreScp/pduParser.js";
import { resolveCStoreIngestBindingOptions } from "../cstoreScp/scpServerEngine.js";
import { evaluatePatientMatchCandidates } from "../../../routes/imaging/fioBinding/bindingOrchestrator.js";
import {
	fileStreamHandler,
	previewSvgHandler,
} from "../../../routes/imaging/modules/studiesFileStreamHandler.js";
import { registerChunkedUploadRoutes } from "../../../routes/imaging/chunkedUploadRoutes.js";
import { registerDicomRoutes } from "../../../routes/imaging/dicomRoutes.js";
import { registerPacsRoutes } from "../../../routes/imaging/pacsRoutes.js";
import { dicomCrawlerDaemon } from "../DicomCrawlerDaemon.js";
import type { StudiesReadContext } from "../../../routes/imaging/imagingHelpers.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../../../tests/support/fixtureOrganizations.js";

const ORG_A = fixtureUuid(import.meta.url, 1);
const ORG_B = fixtureUuid(import.meta.url, 2);
const PATIENT_A = fixtureUuid(import.meta.url, 3);
const PATIENT_B = fixtureUuid(import.meta.url, 4);
const VISIT_B = fixtureUuid(import.meta.url, 5);
const STUDY_XSS = fixtureUuid(import.meta.url, 6);
const STUDY_CRLF = fixtureUuid(import.meta.url, 7);

const tempDirs: string[] = [];
const tempFiles: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function encodeExplicitEl(group: number, el: number, vr: string, val: Buffer): Buffer {
	const padded = val.length % 2 === 1 ? Buffer.concat([val, Buffer.from([vr === "UI" ? 0x00 : 0x20])]) : val;
	const isLong = ["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "UC", "UR", "UT", "UN"].includes(vr);
	const hdr = Buffer.alloc(isLong ? 12 : 8);
	hdr.writeUInt16LE(group, 0);
	hdr.writeUInt16LE(el, 2);
	hdr.write(vr, 4, 2, "ascii");
	if (isLong) {
		hdr.writeUInt16LE(0, 6);
		hdr.writeUInt32LE(padded.length, 8);
	} else {
		hdr.writeUInt16LE(padded.length, 6);
	}
	return Buffer.concat([hdr, padded]);
}

function encodeIso88595(text: string): Buffer {
	const bytes: number[] = [];
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes.push(code);
		else if (code === 0x0401) bytes.push(0xa1);
		else if (code === 0x0451) bytes.push(0xf1);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xb0);
		else throw new Error(`Unsupported ISO-8859-5 char: ${code}`);
	}
	return Buffer.from(bytes);
}

function encodeWindows1251(text: string): Buffer {
	const bytes: number[] = [];
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code < 0x80) bytes.push(code);
		else if (code === 0x0401) bytes.push(0xa8);
		else if (code === 0x0451) bytes.push(0xb8);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xc0);
		else throw new Error(`Unsupported cp1251 char: ${code}`);
	}
	return Buffer.from(bytes);
}

function buildDicomBuffer(params: {
	patientNameBytes: Buffer;
	charset?: string;
	birthDate?: string;
	studyUid?: string;
}): Buffer {
	const els: Buffer[] = [
		encodeExplicitEl(0x0002, 0x0010, "UI", Buffer.from("1.2.840.10008.1.2.1", "ascii")),
	];
	if (params.charset) {
		els.push(encodeExplicitEl(0x0008, 0x0005, "CS", Buffer.from(params.charset, "latin1")));
	}
	els.push(encodeExplicitEl(0x0008, 0x0018, "UI", Buffer.from(`${params.studyUid ?? "1.2.3.4"}.1`, "ascii")));
	els.push(encodeExplicitEl(0x0008, 0x0060, "CS", Buffer.from("CT", "ascii")));
	els.push(encodeExplicitEl(0x0010, 0x0010, "PN", params.patientNameBytes));
	if (params.birthDate) {
		els.push(encodeExplicitEl(0x0010, 0x0030, "DA", Buffer.from(params.birthDate, "ascii")));
	}
	els.push(encodeExplicitEl(0x0020, 0x000d, "UI", Buffer.from(params.studyUid ?? "1.2.3.4", "ascii")));
	els.push(encodeExplicitEl(0x0020, 0x000e, "UI", Buffer.from(`${params.studyUid ?? "1.2.3.4"}.s1`, "ascii")));
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...els]);
}

function crc32(buf: Buffer): number {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		crc ^= buf[i] ?? 0;
		for (let j = 0; j < 8; j += 1) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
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
	const cdBuf = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...localParts, cdBuf, eocd]);
}

const VALID_PNG_BYTES = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
	0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
	0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
	0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe,
	0xd4, 0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
	0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

let crlfFilePath = "";

describe("RT-5 Red-Team: Imaging & DICOM security, encodings, zip-bombs, CRLF & isolation", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		const orgADir = LocalPacsStorageService.getTenantStorageDir(ORG_A);
		await fsp.mkdir(orgADir, { recursive: true });
		crlfFilePath = path.join(orgADir, "scan_ok;evil=1.dcm");
		await fsp.writeFile(crlfFilePath, Buffer.from("DICM-RT5-SAFE-PAYLOAD"));
		tempFiles.push(crlfFilePath);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "RT5 Org A", slug: `rt5-a-${Date.now()}` })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Иванов Иван Петрович",
						birthDate: "1985-04-12",
						phone: "+79000000511",
					},
					{
						id: PATIENT_B,
						organizationId: ORG_A,
						fullName: "Петров Пётр Сергеевич",
						birthDate: "1990-01-01",
						phone: "+79000000512",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_B,
					organizationId: ORG_A,
					patientId: PATIENT_B,
					status: "draft",
				})
				.onConflictDoNothing();
			await tx
				.insert(imagingStudies)
				.values([
					{
						id: STUDY_XSS,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						kind: "periapical",
						title: "XSS Legacy Study",
						storagePath: null,
						capturedAt: new Date(),
						sourceKind: "dicom_file",
						sourceName: "legacy_xss.html",
					},
					{
						id: STUDY_CRLF,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						kind: "cbct",
						modality: "CBCT",
						title: "Header <script>alert(1)</script>",
						storagePath: crlfFilePath,
						capturedAt: new Date(),
						sourceKind: "dicom_file",
						sourceName: "crlf.dcm",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(xrayScans)
				.values({
					id: STUDY_XSS,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					storagePath: null,
					mimeType: "text/html",
					imageDataUri: `data:text/html;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`,
					originalFilename: "xss.html",
					kind: "periapical",
					status: "done",
				})
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "RT5 Org B", slug: `rt5-b-${Date.now()}` })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		dicomCrawlerDaemon.updateConfig({ defaultOrganizationId: null, watchPaths: [], enabled: false });
		for (const f of tempFiles) {
			await fsp.rm(f, { force: true });
		}
		for (const d of tempDirs) {
			await fsp.rm(d, { recursive: true, force: true });
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. blocks uploads/dicom/<otherOrg>/<myOrg> substring tenant bypass & normalizes dangerous extensions", async () => {
		assert.throws(
			() => validateAndResolvePacsLocalFilePath(ORG_A, `uploads/dicom/${ORG_B}/${ORG_A}/secret.dcm`),
			(err: unknown) => err instanceof TenantIsolationError || err instanceof PathTraversalError,
		);
		assert.throws(
			() => validateAndResolvePacsLocalFilePath(ORG_A, `.data/dicom_cache/${ORG_B}/${ORG_A}/secret.dcm`),
			(err: unknown) => err instanceof TenantIsolationError || err instanceof PathTraversalError,
		);
		const validPath = validateAndResolvePacsLocalFilePath(ORG_A, `uploads/dicom/${ORG_A}/ok.dcm`);
		assert.ok(validPath.endsWith(path.join("uploads", "dicom", ORG_A, "ok.dcm")));

		// PNG magic disguised as .html / .exe  must be normalized to .png
		const storedStream = await LocalPacsStorageService.storeTenantFileStream(
			ORG_A,
			"evil.html",
			Readable.from(VALID_PNG_BYTES),
		);
		tempFiles.push(storedStream.storagePath);
		assert.equal(path.extname(storedStream.storagePath), ".png");
		assert.equal(storedStream.detectedFormat, "png");

		const storedXray = await LocalPacsStorageService.storeXrayScanFile(
			ORG_A,
			"payload.svg",
			VALID_PNG_BYTES,
			"image/svg+xml",
		);
		tempFiles.push(storedXray.storagePath);
		assert.equal(path.extname(storedXray.storagePath), ".png");

		// Symlink check rejects non-existent/escaped root cleanly
		await assert.rejects(
			() => assertPacsPathNoSymlinkEscapeInAllowedRoots(ORG_A, path.resolve(process.cwd(), "package.json")),
			PathTraversalError,
		);
	});

	it("2. decodes ISO_IR 144, ISO_IR 192 & headerless CP1251 Cyrillic PatientName and enforces MatchConfidenceEngine guardrails", async () => {
		const iso144Dcm = buildDicomBuffer({
			charset: "ISO_IR 144",
			patientNameBytes: encodeIso88595("Иванов^Иван^Петрович"),
			birthDate: "19850412",
		});
		const cp1251Dcm = buildDicomBuffer({
			patientNameBytes: encodeWindows1251("Иванов^Иван^Петрович"),
			birthDate: "19850412",
		});
		const utf8Dcm = buildDicomBuffer({
			charset: "ISO_IR 192",
			patientNameBytes: Buffer.from("Иванов^Иван^Петрович", "utf8"),
			birthDate: "19850412",
		});

		for (const buf of [iso144Dcm, cp1251Dcm, utf8Dcm]) {
			const meta = parseDicomIngestBuffer(buf);
			assert.equal(meta.patientFullName, "Иванов Иван Петрович");
		}

		// dicomSeriesScanner.parseDicomFile must decode ISO_IR 144 too
		const tmpDir = makeTempDir("rt5-iso144-");
		const dcmPath = path.join(tmpDir, "iso144.dcm");
		await fsp.writeFile(dcmPath, iso144Dcm);
		const scanned = parseDicomFile(dcmPath);
		assert.equal(scanned.patientName, "Иванов Иван Петрович");

		// OpenDental/Eaglesoft bridge: Latin translit without DOB -> pending_review (not silent dup/auto-bind)
		const dbPatients = [
			{ id: PATIENT_A, fullName: "Иванов Иван Петрович", birthDate: "1985-04-12", mergedIntoPatientId: null },
		];
		const translitNoDob = evaluatePatientMatchCandidates(
			{ dicomPatientName: "IVANOV^IVAN", dicomBirthDate: null },
			dbPatients,
			"IVANOV IVAN",
		);
		assert.equal(translitNoDob.status, "pending_review");
		assert.ok(translitNoDob.confidence < 92);

		// Translit WITH matching birth date -> auto_bound >= 92
		const translitWithDob = evaluatePatientMatchCandidates(
			{ dicomPatientName: "IVANOV^IVAN", dicomBirthDate: "19850412" },
			dbPatients,
			"IVANOV IVAN",
		);
		assert.equal(translitWithDob.status, "auto_bound");
		assert.ok(translitWithDob.confidence >= 92);

		// Conflicting birth year (-45 penalty, capped <= 50) -> unassigned
		const birthConflict = evaluatePatientMatchCandidates(
			{ dicomPatientName: "Иванов Иван Петрович", dicomBirthDate: "19600412" },
			dbPatients,
			"Иванов Иван Петрович",
		);
		assert.equal(birthConflict.status, "unassigned");
		assert.ok(birthConflict.confidence <= 50);

		// Background C-STORE SCP binding MUST keep autoCreateDraftIfNotFound = false
		assert.equal(resolveCStoreIngestBindingOptions(null).autoCreateDraftIfNotFound, false);
	});

	it("3. blocks NTFS trailing-dot/space executable bypass, Zip-Slip manifests, zip-bombs & deep SQ stack overflow", async () => {
		const tmpDir = makeTempDir("rt5-zip-");
		// NTFS bypass in HotFolderWatchController
		assert.deepEqual(validateHotFolderCandidatePath(tmpDir, "dropper.exe "), {
			ok: false,
			code: "EXECUTABLE_BLOCKED",
		});
		assert.deepEqual(validateHotFolderCandidatePath(tmpDir, "script.bat."), {
			ok: false,
			code: "EXECUTABLE_BLOCKED",
		});

		// archiveInspector must skip "viewer.exe " & "run.bat."
		const trickyZip = path.join(tmpDir, "tricky.zip");
		const validDcm = buildDicomBuffer({
			charset: "ISO_IR 192",
			patientNameBytes: Buffer.from("Иванов^Иван", "utf8"),
			studyUid: "1.2.3.555",
		});
		await fsp.writeFile(
			trickyZip,
			buildZip([
				{ name: "viewer.exe ", content: Buffer.from("MZ_BAD") },
				{ name: "run.bat.", content: Buffer.from("@echo bad") },
				{ name: "../../evil.dcm", content: validDcm },
				{ name: "DICOM/ok.dcm", content: validDcm },
			]),
		);
		const inspected = await inspectZipForDicom(trickyZip);
		assert.deepEqual(inspected.dicomFileNames, ["DICOM/ok.dcm"]);

		const dest = path.join(tmpDir, "out");
		const extracted = await unpackZipArchive(trickyZip, dest);
		assert.equal(extracted.length, 1);
		assert.equal(path.basename(extracted[0] ?? ""), "ok.dcm");

		// externalCtMediaService must block zip-bomb (>100x compression ratio) and still decode ISO_IR 144 via headerOnly
		const bombBuf = Buffer.alloc(2 * 1024 * 1024, 0x00);
		const bombZip = path.join(tmpDir, "bomb.zip");
		await fsp.writeFile(
			bombZip,
			buildZip([
				{ name: "viewer.exe ", content: Buffer.from("MZ_BAD") },
				{ name: "DICOM/bomb.dcm", content: bombBuf },
				{ name: "DICOM/real.dcm", content: validDcm },
			]),
		);
		const extScan = await scanExternalCtMedia(ORG_A, { rootPath: bombZip });
		assert.equal(extScan.skippedExecutableFilesCount, 1);
		assert.ok(extScan.skippedArchiveEntriesCount >= 1);
		assert.equal(extScan.detectedSeries.length, 1);
		assert.equal(extScan.detectedSeries[0]?.dicomPatientName, "Иванов Иван");

		// dicomZipReader expandDicomArchiveManifestLines blocks Zip-Slip entries inside tenant ZIP
		const orgZip = path.join(LocalPacsStorageService.getTenantStorageDir(ORG_A), "rt5_manifest.zip");
		await fsp.writeFile(
			orgZip,
			buildZip([
				{ name: "../../escape.dcm", content: validDcm },
				{ name: "C:/Windows/escape.dcm", content: validDcm },
				{ name: "DICOM/safe.dcm", content: validDcm },
			]),
		);
		tempFiles.push(orgZip);
		const expanded = await expandDicomArchiveManifestLines([orgZip], ORG_A);
		assert.equal(expanded.lines.length, 1);
		assert.ok(expanded.lines[0]?.endsWith("::DICOM/safe.dcm"));

		// Deeply nested SQ tags (200 levels) in C-FIND MWL query MUST NOT throw stack overflow
		let nested = Buffer.alloc(0);
		for (let i = 0; i < 200; i += 1) {
			const hdr = Buffer.alloc(12);
			hdr.writeUInt16LE(0x0040, 0);
			hdr.writeUInt16LE(0x0100, 2);
			hdr.write("SQ", 4, 2, "ascii");
			hdr.writeUInt16LE(0, 6);
			hdr.writeUInt32LE(nested.length, 8);
			nested = Buffer.concat([hdr, nested]);
		}
		assert.doesNotThrow(() => parseMwlQueryFilter(nested));
	});

	it("4. neutralizes legacyDataUri XSS, sanitizes Content-Disposition/SVG headers, and enforces chunked upload & ping guards", async () => {
		const app = Fastify();
		app.get("/api/imaging/studies/:id/file", async (request, reply) => {
			const ctx: StudiesReadContext = {
				organizationId: ORG_A,
				principal: null,
				request,
				reply,
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			};
			return fileStreamHandler(ctx);
		});
		app.get("/api/imaging/studies/:id/preview.svg", async (request, reply) => {
			const ctx: StudiesReadContext = {
				organizationId: ORG_A,
				principal: null,
				request,
				reply,
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			};
			return previewSvgHandler(ctx);
		});
		await registerChunkedUploadRoutes(app);
		await registerDicomRoutes(app);
		await registerPacsRoutes(app);

		try {
			// Legacy data URI with text/html must be forced to octet-stream + attachment + nosniff
			const xssRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_XSS}/file`,
			});
			assert.equal(xssRes.statusCode, 200);
			assert.equal(xssRes.headers["x-content-type-options"], "nosniff");
			assert.ok(String(xssRes.headers["content-type"]).startsWith("application/octet-stream"));
			assert.ok(String(xssRes.headers["content-disposition"]).includes("attachment"));

			// Content-Disposition sanitizes ';' and sets nosniff; SVG preview sets CSP + escapes XML
			const dlRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_CRLF}/file?download=true`,
			});
			assert.equal(dlRes.statusCode, 200);
			assert.equal(dlRes.headers["x-content-type-options"], "nosniff");
			const cd = String(dlRes.headers["content-disposition"]);
			assert.equal(cd.includes("\r") || cd.includes("\n"), false);
			assert.ok(!cd.includes("ok;evil"), `Semicolon must be sanitized in Content-Disposition: ${cd}`);

			const svgRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_CRLF}/preview.svg`,
			});
			assert.equal(svgRes.statusCode, 200);
			assert.equal(svgRes.headers["x-content-type-options"], "nosniff");
			assert.ok(String(svgRes.headers["content-security-policy"]).includes("default-src 'none'"));
			assert.equal(svgRes.body.includes("<script>"), false);
			assert.ok(svgRes.body.includes("&lt;script&gt;"));

			// dicom-server/ping rejects unauthenticated request
			const pingUnauth = await app.inject({
				method: "POST",
				url: "/api/integrations/dicom-server/ping",
				payload: { host: "127.0.0.1", port: 8042 },
			});
			assert.equal(pingUnauth.statusCode, 401);

			// Chunked upload rejects inflated totalChunks and cross-patient visitId
			const orgAToken = signToken(
				{ organizationId: ORG_A, role: "admin" },
				authTokenSecret(),
			);
			const bloatedChunks = await app.inject({
				method: "POST",
				url: "/api/imaging/chunks/init",
				headers: { authorization: `Bearer ${orgAToken}` },
				payload: {
					patientId: PATIENT_A,
					fileName: "scan.dcm",
					fileSizeBytes: 1024,
					totalChunks: 100,
					chunkSizeBytes: 64 * 1024 * 1024,
					fileSha256: crypto.createHash("sha256").update("x").digest("hex"),
				},
			});
			assert.equal(bloatedChunks.statusCode, 400);

			const foreignVisit = await app.inject({
				method: "POST",
				url: "/api/imaging/chunks/init",
				headers: { authorization: `Bearer ${orgAToken}` },
				payload: {
					patientId: PATIENT_A,
					visitId: VISIT_B,
					fileName: "scan.dcm",
					fileSizeBytes: 1024,
					totalChunks: 1,
					chunkSizeBytes: 1024,
					fileSha256: crypto.createHash("sha256").update("x").digest("hex"),
				},
			});
			assert.equal(foreignVisit.statusCode, 409);

			// Abrupt close before writableEnded destroys active ReadStream (0 FD leak on 4 GB HDD)
			const { EventEmitter } = await import("node:events");
			const rawRes = Object.assign(new EventEmitter(), {
				writableEnded: false,
				statusCode: 200,
				setHeader: () => {},
				getHeader: () => undefined,
			});
			let returnedStream: (NodeJS.ReadableStream & { destroyed?: boolean; destroy: () => void }) | null = null;
			const fakeReply = {
				raw: rawRes,
				code: () => fakeReply,
				header: () => fakeReply,
				type: () => fakeReply,
				send: (payload: NodeJS.ReadableStream & { destroyed?: boolean; destroy: () => void }) => {
					returnedStream = payload;
					return fakeReply;
				},
			};
			const fakeReq = {
				params: { id: STUDY_CRLF },
				query: {},
				headers: {},
				log: { debug: () => {}, warn: () => {}, error: () => {}, info: () => {} },
			};
			const handlerCtx: {
				organizationId: string;
				principal: null;
				request: object;
				reply: object;
				runReadTx: StudiesReadContext["runReadTx"];
			} = {
				organizationId: ORG_A,
				principal: null,
				request: fakeReq,
				reply: fakeReply,
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			};
			await fileStreamHandler(handlerCtx as StudiesReadContext);
			assert.ok(returnedStream !== null, "Expected ReadStream from fileStreamHandler");
			rawRes.emit("close");
			assert.equal(returnedStream.destroyed, true, "ReadStream must be destroyed on premature client close");

			// Daemon config binds defaultOrganizationId immediately, blocking Org B scan-now hijack
			dicomCrawlerDaemon.updateConfig({ defaultOrganizationId: null, watchPaths: [], enabled: false });
			const cfgRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: { authorization: `Bearer ${orgAToken}` },
				payload: { watchPaths: [LocalPacsStorageService.getTenantStorageDir(ORG_A)] },
			});
			assert.equal(cfgRes.statusCode, 200);
			const orgBToken = signToken(
				{ organizationId: ORG_B, role: "admin" },
				authTokenSecret(),
			);
			const hijackRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/scan-now",
				headers: { authorization: `Bearer ${orgBToken}` },
				payload: {},
			});
			assert.equal(hijackRes.statusCode, 409);
		} finally {
			await app.close();
		}
	});
});
