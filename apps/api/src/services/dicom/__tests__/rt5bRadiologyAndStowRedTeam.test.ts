import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import Fastify from "fastify";
import type { FastifyRequest } from "fastify";
import {
	parseDicomBufferForStow,
	resolveTenantOrSampleDicomPath,
} from "../../../routes/dicomwebHelpers.js";
import {
	DicomPayloadTooLargeError,
	streamDicomPayloadToDisk,
	type StowStreamRequestLike,
} from "../../../routes/dicomweb/stowModules/stowStreamWriter.js";
import { registerDicomwebStowRoutes } from "../../../routes/dicomweb/stowModules/stowRegistration.js";
import {
	decodeVatechTagBuffer,
	parseVatechTagFileContent,
} from "../vatechDirectBridgeService.js";
import { isDicomMwlPeerAllowed } from "../cstoreScp/scpServerEngine.js";

function encodeWindows1251(text: string): Buffer {
	const bytes: number[] = [];
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		if (code < 0x80) bytes.push(code);
		else if (code === 0x0401) bytes.push(0xa8); // Ё
		else if (code === 0x0451) bytes.push(0xb8); // ё
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xc0);
		else throw new Error(`Unsupported char in cp1251 fixture: U+${code.toString(16)}`);
	}
	return Buffer.from(bytes);
}

function buildExplicitDicomPart10(
	elements: ReadonlyArray<{ group: number; element: number; vr: string; value: Buffer }>,
): Buffer {
	const chunks: Buffer[] = [Buffer.alloc(128, 0), Buffer.from("DICM", "ascii")];
	for (const el of elements) {
		const val = el.value.length % 2 === 1 ? Buffer.concat([el.value, Buffer.from([el.vr === "UI" ? 0 : 0x20])]) : el.value;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(el.group, 0);
		hdr.writeUInt16LE(el.element, 2);
		hdr.write(el.vr, 4, 2, "ascii");
		hdr.writeUInt16LE(val.length, 6);
		chunks.push(hdr, val);
	}
	return Buffer.concat(chunks);
}

describe("RT-5b Red-Team: STOW-RS, Cyrillic Win-1251/ISO_IR 144, 413 limits, MWL IP allowlist", () => {
	it("parseDicomBufferForStow decodes Cyrillic PatientName/ID in ISO_IR 144, ISO_IR 192, and unlabeled Windows-1251", () => {
		const studyUid = "1.2.840.113619.2.55.1.1001";
		const seriesUid = "1.2.840.113619.2.55.1.1002";
		const sopUid = "1.2.840.113619.2.55.1.1003";

		// 1) Unlabeled Windows-1251
		const cp1251Buf = buildExplicitDicomPart10([
			{ group: 0x0002, element: 0x0010, vr: "UI", value: Buffer.from("1.2.840.10008.1.2.1", "ascii") },
			{ group: 0x0008, element: 0x0018, vr: "UI", value: Buffer.from(sopUid, "ascii") },
			{ group: 0x0010, element: 0x0010, vr: "PN", value: encodeWindows1251("Иванов^Пётр^Сергеевич") },
			{ group: 0x0010, element: 0x0020, vr: "LO", value: encodeWindows1251("КАРТА-77") },
			{ group: 0x0020, element: 0x000d, vr: "UI", value: Buffer.from(studyUid, "ascii") },
			{ group: 0x0020, element: 0x000e, vr: "UI", value: Buffer.from(seriesUid, "ascii") },
		]);
		const cp1251Parsed = parseDicomBufferForStow(cp1251Buf);
		assert.equal(cp1251Parsed.dicomPatientName, "Иванов Пётр Сергеевич");
		assert.equal(cp1251Parsed.dicomPatientId, "КАРТА-77");
		assert.equal(cp1251Parsed.studyUid, studyUid);

		// 2) ISO_IR 144 (ISO-8859-5)
		const iso8859_5Bytes = Buffer.from([0xbf, 0xd5, 0xe2, 0xe0, 0xde, 0xd2, 0xd0, 0x5e, 0xb0, 0xdd, 0xdd, 0xd0]); // Петрова^Анна in ISO-8859-5
		const iso144Buf = buildExplicitDicomPart10([
			{ group: 0x0002, element: 0x0010, vr: "UI", value: Buffer.from("1.2.840.10008.1.2.1", "ascii") },
			{ group: 0x0008, element: 0x0005, vr: "CS", value: Buffer.from("ISO_IR 144", "ascii") },
			{ group: 0x0008, element: 0x0018, vr: "UI", value: Buffer.from(sopUid, "ascii") },
			{ group: 0x0010, element: 0x0010, vr: "PN", value: iso8859_5Bytes },
			{ group: 0x0020, element: 0x000d, vr: "UI", value: Buffer.from(studyUid, "ascii") },
			{ group: 0x0020, element: 0x000e, vr: "UI", value: Buffer.from(seriesUid, "ascii") },
		]);
		const iso144Parsed = parseDicomBufferForStow(iso144Buf);
		assert.equal(iso144Parsed.dicomPatientName, "Петрова Анна");

		// 3) ISO_IR 192 (UTF-8)
		const utf8Buf = buildExplicitDicomPart10([
			{ group: 0x0002, element: 0x0010, vr: "UI", value: Buffer.from("1.2.840.10008.1.2.1", "ascii") },
			{ group: 0x0008, element: 0x0005, vr: "CS", value: Buffer.from("ISO_IR 192", "ascii") },
			{ group: 0x0008, element: 0x0018, vr: "UI", value: Buffer.from(sopUid, "ascii") },
			{ group: 0x0010, element: 0x0010, vr: "PN", value: Buffer.from("Сидорова^Мария", "utf8") },
			{ group: 0x0020, element: 0x000d, vr: "UI", value: Buffer.from(studyUid, "ascii") },
			{ group: 0x0020, element: 0x000e, vr: "UI", value: Buffer.from(seriesUid, "ascii") },
		]);
		const utf8Parsed = parseDicomBufferForStow(utf8Buf);
		assert.equal(utf8Parsed.dicomPatientName, "Сидорова Мария");
	});

	it("streamDicomPayloadToDisk throws DicomPayloadTooLargeError (413) for oversized buffer, base64, raw and multipart streams", async () => {
		const tmpDir = await mkdtemp(path.join(os.tmpdir(), "rt5b_stow_limit_"));
		try {
			const makeFakeReq = (body: unknown, contentType: string): StowStreamRequestLike => ({
				headers: { "content-type": contentType },
				body,
				raw: body instanceof Readable ? body : Readable.from([]),
				log: { debug: () => {} },
			});

			// Raw buffer overflow
			await assert.rejects(
				() =>
					streamDicomPayloadToDisk(
						makeFakeReq(Buffer.alloc(256, 1), "application/dicom"),
						path.join(tmpDir, "buf.dcm"),
						128,
					),
				(err: unknown) => err instanceof DicomPayloadTooLargeError && err.statusCode === 413,
			);

			// Base64 overflow
			const bigB64 = Buffer.alloc(256, 2).toString("base64");
			await assert.rejects(
				() =>
					streamDicomPayloadToDisk(
						makeFakeReq({ fileBase64: bigB64 }, "application/json"),
						path.join(tmpDir, "b64.dcm"),
						128,
					),
				(err: unknown) => err instanceof DicomPayloadTooLargeError && err.statusCode === 413,
			);

			// Raw stream overflow
			await assert.rejects(
				() =>
					streamDicomPayloadToDisk(
						makeFakeReq(Readable.from([Buffer.alloc(100, 3), Buffer.alloc(100, 4)]), "application/dicom"),
						path.join(tmpDir, "stream.dcm"),
						128,
					),
				(err: unknown) => err instanceof DicomPayloadTooLargeError && err.statusCode === 413,
			);

			// Multipart stream overflow
			const mp = Buffer.concat([
				Buffer.from("--b\r\nContent-Type: application/dicom\r\n\r\n"),
				Buffer.alloc(200, 5),
				Buffer.from("\r\n--b--\r\n"),
			]);
			await assert.rejects(
				() =>
					streamDicomPayloadToDisk(
						makeFakeReq(Readable.from([mp]), "multipart/related; boundary=b"),
						path.join(tmpDir, "mp.dcm"),
						128,
					),
				(err: unknown) => err instanceof DicomPayloadTooLargeError && err.statusCode === 413,
			);
		} finally {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	it("decodeVatechTagBuffer decodes Windows-1251, UTF-8, and UTF-8 with BOM cleanly", () => {
		const win1251Raw = encodeWindows1251("PATIENTNAME=Петров^Иван^Олегович\nPATIENTID=CARD-42\n");
		const decodedWin = decodeVatechTagBuffer(win1251Raw);
		const parsedWin = parseVatechTagFileContent(decodedWin);
		assert.equal(parsedWin.patientName, "Петров Иван Олегович");
		assert.equal(parsedWin.patientId, "CARD-42");

		const utf8BomRaw = Buffer.concat([
			Buffer.from([0xef, 0xbb, 0xbf]),
			Buffer.from("PATIENTNAME=Соколова^Анна\n", "utf8"),
		]);
		const parsedBom = parseVatechTagFileContent(decodeVatechTagBuffer(utf8BomRaw));
		assert.equal(parsedBom.patientName, "Соколова Анна");

		const utf8Raw = Buffer.from("PATIENTNAME=Орлов^Максим\n", "utf8");
		const parsedUtf8 = parseVatechTagFileContent(decodeVatechTagBuffer(utf8Raw));
		assert.equal(parsedUtf8.patientName, "Орлов Максим");
	});

	it("isDicomMwlPeerAllowed defaults to loopback-only (blocks RFC1918 LAN & public internet without allowlist) and honors explicit allowlist", () => {
		assert.equal(isDicomMwlPeerAllowed("127.0.0.1"), true);
		assert.equal(isDicomMwlPeerAllowed("::1"), true);
		assert.equal(isDicomMwlPeerAllowed("::ffff:127.0.0.1"), true);

		// RFC1918 LAN & public internet MUST be rejected by default without explicit allowlist (152-FZ)
		assert.equal(isDicomMwlPeerAllowed("::ffff:192.168.1.44"), false);
		assert.equal(isDicomMwlPeerAllowed("10.0.5.12"), false);
		assert.equal(isDicomMwlPeerAllowed("172.16.0.5"), false);
		assert.equal(isDicomMwlPeerAllowed("172.31.255.254"), false);
		assert.equal(isDicomMwlPeerAllowed("8.8.8.8"), false);
		assert.equal(isDicomMwlPeerAllowed("172.15.255.255"), false);
		assert.equal(isDicomMwlPeerAllowed("172.32.0.1"), false);
		assert.equal(isDicomMwlPeerAllowed("203.0.113.10"), false);
		assert.equal(isDicomMwlPeerAllowed(undefined), false);

		// Explicit allowlist overrides default loopback-only policy
		assert.equal(isDicomMwlPeerAllowed("192.168.1.44", ["192.168.1.99"]), false);
		assert.equal(isDicomMwlPeerAllowed("192.168.1.99", ["192.168.1.99"]), true);
		assert.equal(isDicomMwlPeerAllowed("10.20.30.40", ["10.20.*"]), true);
	});

	it("resolveTenantOrSampleDicomPath rejects traversal and invalid org isolation", () => {
		const orgA = "11111111-1111-4111-8111-111111111111";
		assert.equal(resolveTenantOrSampleDicomPath(orgA, "../../etc/passwd"), null);
		assert.equal(resolveTenantOrSampleDicomPath(orgA, "C:\\Windows\\System32\\cmd.exe"), null);
	});

	it("registerDicomwebStowRoutes falls back safely when DICOM_BODY_LIMIT_BYTES is invalid and registers STOW routes", async () => {
		const prev = process.env.DICOM_BODY_LIMIT_BYTES;
		process.env.DICOM_BODY_LIMIT_BYTES = "not-a-number";
		const app = Fastify();
		try {
			registerDicomwebStowRoutes(app);
			const res = await app.inject({
				method: "POST",
				url: "/api/dicomweb/studies",
				headers: { "content-type": "application/dicom" },
				payload: Buffer.alloc(16, 0),
			});
			assert.equal(res.statusCode, 401);
		} finally {
			await app.close();
			if (prev === undefined) delete process.env.DICOM_BODY_LIMIT_BYTES;
			else process.env.DICOM_BODY_LIMIT_BYTES = prev;
		}
	});
});
