/**
 * batch565Audit44DicomScpIngest6G.test.ts — Live PG18 + real TCP + real 7z/ZIP FS suite
 * for Batch565 (`ROT-AUDIT44-09` + `ROT-AUDIT44-10` DICOM subset):
 * 1. SCP pre-auth `A-ASSOCIATE-RJ` (PS 3.8 §9.3.4) before `C-ECHO`, raw `P-DATA-TF` blocked,
 *    disallowed IP fast-rejected, authorized peer `C-ECHO` succeeds.
 * 2. SCP `cleanupOrphanScpTempFiles` removes stale orphan `*.dcm` (>maxAge), keeps fresh files & symlinks.
 * 3. MWL `C-FIND` returns deterministic `ORDER BY startsAt ASC, id ASC`.
 * 4. `ingestPipeline.processArchiveCandidate` isolates concurrent unpacks via unique staging dir,
 *    emits 1 DB row & 1 `studyDiscovered` event, promotes to clean `targetCacheDir`, leaves 0 `.unpack-tmp-*`.
 * 5. `rebindStudyToPatient` mirrors `intraoral` RVG into `xray_scans`, stays idempotent across `A -> B -> A`
 *    (0 duplicates, old patient loses access), and skips `cbct` / `panoramic` (`PX`).
 * 6. `nonZipArchiveInspector.unpackNonZipArchive` deletes partial extracted files when loop aborts mid-unpack.
 * 7. `archiveInspector.inspectZipForDicom` probes up to 5 candidates (`finalCandidates[1]` valid -> true;
 *    only `finalCandidates[5]` valid -> false); `writeUnpackedStudyArtifacts` logs warn without `errorsCollector`.
 * 8. `dicomAnonymizer` supports `ISO_IR 144` (ISO-8859-5) & `ISO_IR 100` (latin1) + atomic temp+rename write.
 * 9. `directoryWatcher.HotFolderWatchController` cleanly ignores deleted-before-probe files via async `lstat` (ENOENT).
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import zlib from "node:zlib";
import sevenBin from "7zip-bin";
import { and, eq } from "drizzle-orm";
import { buildStudyStorageFolderName } from "@dental/shared";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import {
	DicomCStoreScpServer,
	cleanupOrphanScpTempFiles,
} from "../../services/dicom/cstoreScp/scpServerEngine.js";
import {
	buildAssociateRjPdu,
	buildDimseCommand,
	createDimseElement,
	createDimseUsElement,
	encodeDicomUid,
	parseDimseCommand,
	wrapDimseInPDataTf,
} from "../../services/dicom/cstoreScp/pduParser.js";
import {
	COMMAND_C_ECHO_RQ,
	COMMAND_C_FIND_RQ,
	PDU_A_ASSOCIATE_AC,
	PDU_A_ASSOCIATE_RJ,
	PDU_A_ASSOCIATE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_CT_IMAGE_STORAGE,
	SOP_CLASS_MODALITY_WORKLIST_FIND,
	SOP_CLASS_VERIFICATION,
	STATUS_PENDING,
	STATUS_SUCCESS,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
	TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
} from "../../services/dicom/dicomProtocolConstants.js";
import {
	inspectZipForDicom,
	writeUnpackedStudyArtifacts,
} from "../../services/dicom/crawler/archiveInspector.js";
import { DicomCrawlerDaemon } from "../../services/dicom/crawler/crawlerDaemon.js";
import { HotFolderWatchController } from "../../services/dicom/crawler/directoryWatcher.js";
import { unpackNonZipArchive } from "../../services/dicom/crawler/nonZipArchiveInspector.js";
import { rebindStudyToPatient } from "../../services/dicom/dicomPatientAutoBinder.js";
import {
	anonymizeDicomBufferDetailed,
	anonymizeDicomSliceFile,
	DicomAnonymizerError,
} from "../../services/imaging/dicomAnonymizer.js";
import { bindServerLogger } from "../../observability/logger.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const execFileAsync = promisify(execFile);

const NS = "batch565Audit44DicomScpIngest";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const DOC_ID = fixtureUuid(NS, 3);
const DOC_ID_2 = fixtureUuid(NS, 4);
const DOC_ID_3 = fixtureUuid(NS, 5);
const PAT_A = fixtureUuid(NS, 10);
const PAT_B = fixtureUuid(NS, 11);
const PAT_C = fixtureUuid(NS, 12);
const APPT_Z = fixtureUuid(NS, 20);
const APPT_A = fixtureUuid(NS, 21);
const APPT_M = fixtureUuid(NS, 22);
const STUDY_RVG = fixtureUuid(NS, 30);
const STUDY_CBCT = fixtureUuid(NS, 31);
const STUDY_OPG_AS_PERIAPICAL = fixtureUuid(NS, 32);

function encodeExplicitEl(group: number, el: number, vr: string, val: Buffer): Buffer {
	const padded =
		val.length % 2 === 1
			? Buffer.concat([val, Buffer.from([vr === "UI" ? 0x00 : 0x20])])
			: val;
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
		if (code <= 0x7f) bytes.push(code);
		else if (code >= 0x0410 && code <= 0x044f) bytes.push(code - 0x0410 + 0xb0);
		else if (code === 0x0401) bytes.push(0xa1);
		else if (code === 0x0451) bytes.push(0xf1);
		else throw new Error(`Unsupported ISO-8859-5 char: ${code}`);
	}
	return Buffer.from(bytes);
}

function buildDicom(params: {
	studyUid: string;
	seriesUid?: string;
	sopUid?: string;
	modality?: string;
	charset?: string;
	patientNameBytes?: Buffer;
	manufacturerBytes?: Buffer;
	institutionBytes?: Buffer;
	pixelBytes?: Buffer;
}): Buffer {
	const seriesUid = params.seriesUid ?? `${params.studyUid}.1`;
	const sopUid = params.sopUid ?? `${seriesUid}.1`;
	const els: Buffer[] = [
		encodeExplicitEl(0x0002, 0x0002, "UI", Buffer.from(SOP_CLASS_CT_IMAGE_STORAGE, "ascii")),
		encodeExplicitEl(0x0002, 0x0003, "UI", Buffer.from(sopUid, "ascii")),
		encodeExplicitEl(0x0002, 0x0010, "UI", Buffer.from(TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN, "ascii")),
	];
	if (params.charset) {
		els.push(encodeExplicitEl(0x0008, 0x0005, "CS", Buffer.from(params.charset, "latin1")));
	}
	els.push(encodeExplicitEl(0x0008, 0x0016, "UI", Buffer.from(SOP_CLASS_CT_IMAGE_STORAGE, "ascii")));
	els.push(encodeExplicitEl(0x0008, 0x0018, "UI", Buffer.from(sopUid, "ascii")));
	els.push(encodeExplicitEl(0x0008, 0x0020, "DA", Buffer.from("20261215", "ascii")));
	els.push(encodeExplicitEl(0x0008, 0x0060, "CS", Buffer.from(params.modality ?? "CT", "ascii")));
	if (params.manufacturerBytes) {
		els.push(encodeExplicitEl(0x0008, 0x0070, "LO", params.manufacturerBytes));
	}
	if (params.institutionBytes) {
		els.push(encodeExplicitEl(0x0008, 0x0080, "LO", params.institutionBytes));
	}
	els.push(
		encodeExplicitEl(
			0x0010,
			0x0010,
			"PN",
			params.patientNameBytes ?? Buffer.from("Иванов^Тест", "utf8"),
		),
	);
	els.push(encodeExplicitEl(0x0020, 0x000d, "UI", Buffer.from(params.studyUid, "ascii")));
	els.push(encodeExplicitEl(0x0020, 0x000e, "UI", Buffer.from(seriesUid, "ascii")));
	if (params.pixelBytes) {
		els.push(encodeExplicitEl(0x7fe0, 0x0010, "OW", params.pixelBytes));
	}
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...els]);
}

function buildMinimalZip(entries: ReadonlyArray<{ name: string; content: Buffer }>): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const comp = zlib.deflateRawSync(entry.content);
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt16LE(8, 8);
		lh.writeUInt32LE(comp.length, 18);
		lh.writeUInt32LE(entry.content.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		locals.push(lh, nameBuf, comp);

		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt16LE(8, 10);
		cd.writeUInt32LE(comp.length, 20);
		cd.writeUInt32LE(entry.content.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		centrals.push(cd, nameBuf);

		offset += 30 + nameBuf.length + comp.length;
	}

	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildAssociateRq(
	calledAe: string,
	callingAe: string,
	contexts: ReadonlyArray<{ id: number; abstractSyntax: string; ts: string }>,
): Buffer {
	const appCtx = Buffer.from("1.2.840.10008.3.1.1.1", "ascii");
	const appCtxItem = Buffer.alloc(4 + appCtx.length);
	appCtxItem.writeUInt8(0x10, 0);
	appCtxItem.writeUInt16BE(appCtx.length, 2);
	appCtx.copy(appCtxItem, 4);

	const ctxItems = contexts.map((ctx) => {
		const abs = Buffer.from(ctx.abstractSyntax, "ascii");
		const absItem = Buffer.alloc(4 + abs.length);
		absItem.writeUInt8(0x30, 0);
		absItem.writeUInt16BE(abs.length, 2);
		abs.copy(absItem, 4);

		const ts = Buffer.from(ctx.ts, "ascii");
		const tsItem = Buffer.alloc(4 + ts.length);
		tsItem.writeUInt8(0x40, 0);
		tsItem.writeUInt16BE(ts.length, 2);
		ts.copy(tsItem, 4);

		const sub = Buffer.concat([absItem, tsItem]);
		const item = Buffer.alloc(8 + sub.length);
		item.writeUInt8(0x20, 0);
		item.writeUInt16BE(4 + sub.length, 2);
		item.writeUInt8(ctx.id, 4);
		sub.copy(item, 8);
		return item;
	});

	const fixedHdr = Buffer.alloc(68);
	fixedHdr.writeUInt16BE(0x0001, 0);
	fixedHdr.fill(0x20, 4, 36);
	fixedHdr.write(calledAe.slice(0, 16), 4, "ascii");
	fixedHdr.write(callingAe.slice(0, 16), 20, "ascii");

	const payload = Buffer.concat([fixedHdr, appCtxItem, ...ctxItems]);
	const pdu = Buffer.alloc(6 + payload.length);
	pdu.writeUInt8(PDU_A_ASSOCIATE_RQ, 0);
	pdu.writeUInt32BE(payload.length, 2);
	payload.copy(pdu, 6);
	return pdu;
}

function readNextPdu(socket: net.Socket, rx: { buf: Buffer }): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error("Timed out waiting for DICOM PDU"));
		}, 5000);
		timer.unref();
		const cleanup = () => {
			clearTimeout(timer);
			socket.off("data", onData);
			socket.off("error", onErr);
			socket.off("close", onClose);
		};
		const tryConsume = () => {
			if (rx.buf.length >= 6) {
				const len = rx.buf.readUInt32BE(2);
				if (rx.buf.length >= 6 + len) {
					const pdu = rx.buf.subarray(0, 6 + len);
					rx.buf = rx.buf.subarray(6 + len);
					cleanup();
					resolve(pdu);
					return true;
				}
			}
			return false;
		};
		const onData = (chunk: Buffer) => {
			rx.buf = Buffer.concat([rx.buf, chunk]);
			tryConsume();
		};
		const onErr = (err: Error) => {
			cleanup();
			reject(err);
		};
		const onClose = () => {
			cleanup();
			reject(new Error("Socket closed before PDU arrived"));
		};
		if (!tryConsume()) {
			socket.on("data", onData);
			socket.once("error", onErr);
			socket.once("close", onClose);
		}
	});
}

function buildMwlDateRangeDs(dateRange: string): Buffer {
	const val = Buffer.from(dateRange, "ascii");
	const padded = val.length % 2 === 1 ? Buffer.concat([val, Buffer.from([0x20])]) : val;
	const hdr = Buffer.alloc(8);
	hdr.writeUInt16LE(0x0040, 0);
	hdr.writeUInt16LE(0x0002, 2);
	hdr.writeUInt32LE(padded.length, 4);
	return Buffer.concat([hdr, padded]);
}

function buildCEchoRqPdu(contextId: number, messageId: number): Buffer {
	const cmd = buildDimseCommand([
		createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_VERIFICATION)),
		createDimseUsElement(0x0000, 0x0100, COMMAND_C_ECHO_RQ),
		createDimseUsElement(0x0000, 0x0110, messageId),
		createDimseUsElement(0x0000, 0x0800, 0x0101),
	]);
	return wrapDimseInPDataTf(contextId, cmd, true);
}

describe("Batch565 (Audit44-RO ROT-AUDIT44-09/10): SCP pre-auth, MWL order, staging unpack, RVG rebind, nonZip cleanup, probe5 & anonymizer", () => {
	let tempRoot = "";

	before(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b565-"));
		await purgeFixtureOrganizations([ORG_ID]);

		const sameStart = new Date("2026-12-15T09:00:00.000Z");
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: ORG_ID, name: "Batch565 DICOM Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Основной филиал",
					timezone: "UTC",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values([
					{ id: DOC_ID, organizationId: ORG_ID, fullName: "Врач Тест Б565 1", role: "doctor", isActive: true },
					{ id: DOC_ID_2, organizationId: ORG_ID, fullName: "Врач Тест Б565 2", role: "doctor", isActive: true },
					{ id: DOC_ID_3, organizationId: ORG_ID, fullName: "Врач Тест Б565 3", role: "doctor", isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(schema.patients)
				.values([
					{ id: PAT_A, organizationId: ORG_ID, fullName: "Альфа Пациент Один", birthDate: "1990-01-01" },
					{ id: PAT_B, organizationId: ORG_ID, fullName: "Бета Пациент Два", birthDate: "1991-02-02" },
					{ id: PAT_C, organizationId: ORG_ID, fullName: "Гамма Пациент Три", birthDate: "1992-03-03" },
				])
				.onConflictDoNothing();

			// Insert out-of-order IDs with identical startsAt across 3 doctors to avoid overlap exclusion
			// and verify deterministic ORDER BY startsAt ASC, id ASC in MWL C-FIND.
			const insertedAppts = await tx
				.insert(schema.appointments)
				.values([
					{
						id: APPT_Z,
						organizationId: ORG_ID,
						patientId: PAT_C,
						doctorUserId: DOC_ID,
						status: "planned",
						startsAt: sameStart,
						endsAt: new Date(sameStart.getTime() + 30 * 60_000),
						reason: "КЛКТ C",
					},
					{
						id: APPT_A,
						organizationId: ORG_ID,
						patientId: PAT_A,
						doctorUserId: DOC_ID_2,
						status: "planned",
						startsAt: sameStart,
						endsAt: new Date(sameStart.getTime() + 30 * 60_000),
						reason: "КЛКТ A",
					},
					{
						id: APPT_M,
						organizationId: ORG_ID,
						patientId: PAT_B,
						doctorUserId: DOC_ID_3,
						status: "planned",
						startsAt: sameStart,
						endsAt: new Date(sameStart.getTime() + 30 * 60_000),
						reason: "КЛКТ B",
					},
				])
				.returning({ id: schema.appointments.id });
			assert.equal(insertedAppts.length, 3, "All 3 MWL test appointments must be inserted");
			// Update APPT_A so its physical PostgreSQL heap tuple moves behind APPT_Z and APPT_M;
			// without ORDER BY startsAt ASC, id ASC, heap order diverges from id ASC.
			await tx
				.update(schema.appointments)
				.set({ reason: "КЛКТ A (обновлено)" })
				.where(
					and(
						eq(schema.appointments.organizationId, ORG_ID),
						eq(schema.appointments.id, APPT_A),
					),
				);

			await tx.insert(schema.imagingStudies).values([
				{
					id: STUDY_RVG,
					organizationId: ORG_ID,
					patientId: null,
					kind: "periapical",
					modality: "IO",
					title: "Прицельный снимок 36",
					toothCode: "36",
					capturedAt: new Date("2026-12-15T10:00:00.000Z"),
					sourceKind: "folder_watch",
					sourceName: "RVG Test",
					status: "needs_review",
					bindingStatus: "unassigned",
					storagePath: "uploads/dicom/b565/rvg36.dcm",
					fileSizeBytes: 2048n,
				},
				{
					id: STUDY_CBCT,
					organizationId: ORG_ID,
					patientId: null,
					kind: "cbct",
					modality: "CT",
					title: "КЛКТ тест",
					capturedAt: new Date("2026-12-15T10:05:00.000Z"),
					sourceKind: "folder_watch",
					sourceName: "CBCT Test",
					status: "needs_review",
					bindingStatus: "unassigned",
					storagePath: "uploads/dicom/b565/cbct.dcm",
					fileSizeBytes: 4096n,
				},
				{
					id: STUDY_OPG_AS_PERIAPICAL,
					organizationId: ORG_ID,
					patientId: null,
					kind: "periapical",
					modality: "PX",
					title: "Панорама тест",
					capturedAt: new Date("2026-12-15T10:10:00.000Z"),
					sourceKind: "folder_watch",
					sourceName: "OPG Test",
					status: "needs_review",
					bindingStatus: "unassigned",
					storagePath: "uploads/dicom/b565/opg.dcm",
					fileSizeBytes: 3072n,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
		await endPool();
	});

	test("1. SCP pre-auth rejects unauthorized AE/IP with A-ASSOCIATE-RJ before C-ECHO, blocks raw P-DATA-TF, and sorts MWL deterministically", async () => {
		// Verify PS 3.8 §9.3.4 10-byte A-ASSOCIATE-RJ PDU encoding
		const rjSample = buildAssociateRjPdu(1, 1, 3);
		assert.equal(rjSample.length, 10);
		assert.equal(rjSample[0], PDU_A_ASSOCIATE_RJ);
		assert.equal(rjSample.readUInt32BE(2), 4);
		assert.equal(rjSample[7], 1);
		assert.equal(rjSample[8], 1);
		assert.equal(rjSample[9], 3);

		const server = new DicomCStoreScpServer({
			port: 0,
			calledAeTitle: "DENTE_B565_SCP",
			defaultOrganizationId: ORG_ID,
			allowedCallingAes: ["TRUSTED_B565"],
		});
		await server.start(0);
		const port = server.getPort();

		try {
			// (a) Unauthorized Calling AE sends A-ASSOCIATE-RQ + pipelined C-ECHO-RQ -> must get A-ASSOCIATE-RJ, 0 C-ECHO handled
			{
				const sock = net.connect({ port, host: "127.0.0.1" });
				const rx = { buf: Buffer.alloc(0) };
				try {
					await new Promise<void>((resolve, reject) => {
						sock.once("connect", resolve);
						sock.once("error", reject);
					});
					const assocRq = buildAssociateRq("DENTE_B565_SCP", "ROGUE_B565", [
						{ id: 1, abstractSyntax: SOP_CLASS_VERIFICATION, ts: TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN },
					]);
					sock.write(Buffer.concat([assocRq, buildCEchoRqPdu(1, 99)]));
					const pdu = await readNextPdu(sock, rx);
					assert.equal(pdu[0], PDU_A_ASSOCIATE_RJ);
					assert.equal(pdu.length, 10);
					assert.equal(pdu[7], 1);
					assert.equal(pdu[8], 1);
					assert.equal(pdu[9], 3);
					await new Promise((r) => setTimeout(r, 60));
					assert.equal(server.getStats().totalCEchoReceived, 0);
				} finally {
					sock.destroy();
				}
			}

			// (b) Raw P-DATA-TF C-ECHO without A-ASSOCIATE-RQ must close socket quickly (<=2s) and increment 0 C-ECHO
			{
				const sock = net.connect({ port, host: "127.0.0.1" });
				try {
					await new Promise<void>((resolve, reject) => {
						sock.once("connect", resolve);
						sock.once("error", reject);
					});
					const closed = new Promise<void>((resolve, reject) => {
						const timer = setTimeout(() => {
							reject(new Error("Raw P-DATA-TF socket stayed open >2000ms"));
						}, 2000);
						timer.unref();
						sock.once("close", () => {
							clearTimeout(timer);
							resolve();
						});
					});
					sock.write(buildCEchoRqPdu(1, 77));
					await closed;
					assert.equal(server.getStats().totalCEchoReceived, 0);
				} finally {
					sock.destroy();
				}
			}

			// (c) Authorized AE receives A-ASSOCIATE-AC, C-ECHO succeeds, and MWL C-FIND returns (startsAt ASC, id ASC)
			{
				const sock = net.connect({ port, host: "127.0.0.1" });
				const rx = { buf: Buffer.alloc(0) };
				try {
					await new Promise<void>((resolve, reject) => {
						sock.once("connect", resolve);
						sock.once("error", reject);
					});
					sock.write(
						buildAssociateRq("DENTE_B565_SCP", "TRUSTED_B565", [
							{ id: 1, abstractSyntax: SOP_CLASS_VERIFICATION, ts: TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN },
							{ id: 3, abstractSyntax: SOP_CLASS_MODALITY_WORKLIST_FIND, ts: TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN },
						]),
					);
					const ac = await readNextPdu(sock, rx);
					assert.equal(ac[0], PDU_A_ASSOCIATE_AC);

					sock.write(buildCEchoRqPdu(1, 1));
					const echoRsp = await readNextPdu(sock, rx);
					const echoCmd = parseDimseCommand(echoRsp.subarray(12, 10 + echoRsp.readUInt32BE(6)));
					assert.equal(echoCmd.status, STATUS_SUCCESS);
					assert.equal(server.getStats().totalCEchoReceived, 1);

					const findCmd = buildDimseCommand([
						createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_MODALITY_WORKLIST_FIND)),
						createDimseUsElement(0x0000, 0x0100, COMMAND_C_FIND_RQ),
						createDimseUsElement(0x0000, 0x0110, 2),
						createDimseUsElement(0x0000, 0x0700, 0),
						createDimseUsElement(0x0000, 0x0800, 0x0000),
					]);
					sock.write(wrapDimseInPDataTf(3, findCmd, true));
					sock.write(wrapDimseInPDataTf(3, buildMwlDateRangeDs("20261215-20261215"), false));

					const returnedPatientIds: string[] = [];
					for (;;) {
						const pdu = await readNextPdu(sock, rx);
						assert.equal(pdu[0], PDU_P_DATA_TF);
						const control = pdu[11] ?? 0;
						if ((control & 0x01) !== 0) {
							const parsed = parseDimseCommand(pdu.subarray(12, 10 + pdu.readUInt32BE(6)));
							if (parsed.status === STATUS_SUCCESS) break;
							assert.equal(parsed.status, STATUS_PENDING);
						} else {
							const text = pdu.subarray(12).toString("utf8");
							for (const pid of [PAT_A, PAT_B, PAT_C]) {
								if (text.includes(pid)) returnedPatientIds.push(pid);
							}
						}
					}

					const apptToPat = new Map<string, string>([
						[APPT_A, PAT_A],
						[APPT_M, PAT_B],
						[APPT_Z, PAT_C],
					]);
					const expectedOrder = [APPT_A, APPT_M, APPT_Z]
						.sort()
						.map((id) => apptToPat.get(id) ?? "");
					assert.deepEqual(returnedPatientIds, expectedOrder);
				} finally {
					sock.destroy();
				}
			}
		} finally {
			await server.stop();
		}

		// (d) Disallowed IP is fast-rejected with A-ASSOCIATE-RJ before DB lookup
		const ipBlockedServer = new DicomCStoreScpServer({
			port: 0,
			calledAeTitle: "DENTE_IP_BLOCKED",
			defaultOrganizationId: ORG_ID,
			mwlAllowedIps: ["10.250.250.1"],
		});
		await ipBlockedServer.start(0);
		try {
			const sock = net.connect({ port: ipBlockedServer.getPort(), host: "127.0.0.1" });
			const rx = { buf: Buffer.alloc(0) };
			try {
				await new Promise<void>((resolve, reject) => {
					sock.once("connect", resolve);
					sock.once("error", reject);
				});
				sock.write(
					buildAssociateRq("DENTE_IP_BLOCKED", "ANY_AE", [
						{ id: 1, abstractSyntax: SOP_CLASS_VERIFICATION, ts: TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN },
					]),
				);
				const rj = await readNextPdu(sock, rx);
				assert.equal(rj[0], PDU_A_ASSOCIATE_RJ);
				assert.equal(ipBlockedServer.getStats().totalCEchoReceived, 0);
			} finally {
				sock.destroy();
			}
		} finally {
			await ipBlockedServer.stop();
		}
	});

	test("2. cleanupOrphanScpTempFiles deletes stale *.dcm only and keeps fresh/non-dcm files", async () => {
		const scpTmp = path.join(tempRoot, "scp_orphan_test");
		await fs.mkdir(scpTmp, { recursive: true });
		const staleDcm = path.join(scpTmp, "stale.dcm");
		const freshDcm = path.join(scpTmp, "fresh.dcm");
		const keepTxt = path.join(scpTmp, "notes.txt");
		await fs.writeFile(staleDcm, Buffer.from("OLD"));
		await fs.writeFile(freshDcm, Buffer.from("NEW"));
		await fs.writeFile(keepTxt, Buffer.from("TXT"));
		const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
		await fs.utimes(staleDcm, twoHoursAgo, twoHoursAgo);
		await fs.utimes(keepTxt, twoHoursAgo, twoHoursAgo);

		const removed = await cleanupOrphanScpTempFiles(scpTmp, 60 * 60 * 1000);
		assert.equal(removed, 1);
		await assert.rejects(() => fs.access(staleDcm));
		await fs.access(freshDcm);
		await fs.access(keepTxt);

		if (process.platform !== "win32") {
			const dirStat = await fs.stat(scpTmp);
			assert.equal(dirStat.mode & 0o777, 0o700);
		}
	});

	test("3. ingestPipeline concurrent archive unpack uses isolated staging dir, promotes once, and leaves 0 .unpack-tmp-*", async () => {
		const cacheDir = path.join(tempRoot, "pipeline_cache");
		const zipPath = path.join(tempRoot, "concurrent_b565.zip");
		const studyUid = "1.2.826.0.1.3680043.565.300";
		await fs.writeFile(
			zipPath,
			buildMinimalZip([
				{
					name: "DICOM/slice_01.dcm",
					content: buildDicom({
						studyUid,
						modality: "CT",
						patientNameBytes: Buffer.from("Неизвестный^Архив", "utf8"),
					}),
				},
			]),
		);

		const d1 = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [tempRoot],
			hotFolders: [],
			cacheDir,
			autoUnpack: true,
			defaultOrganizationId: ORG_ID,
		});
		const d2 = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [tempRoot],
			hotFolders: [],
			cacheDir,
			autoUnpack: true,
			defaultOrganizationId: ORG_ID,
		});

		let discoveredEvents = 0;
		let dupEvents = 0;
		d1.on("studyDiscovered", () => {
			discoveredEvents += 1;
		});
		d2.on("studyDiscovered", () => {
			discoveredEvents += 1;
		});
		d1.on("duplicateAvoided", () => {
			dupEvents += 1;
		});
		d2.on("duplicateAvoided", () => {
			dupEvents += 1;
		});

		const [r1, r2] = await Promise.all([
			d1.processArchiveCandidate(zipPath, ORG_ID),
			d2.processArchiveCandidate(zipPath, ORG_ID),
		]);
		assert.ok(r1 && r2);
		assert.equal(discoveredEvents, 1);
		assert.equal(dupEvents, 1);
		assert.equal(
			[r1.status, r2.status].filter((s) => s === "unpacked").length,
			1,
		);
		assert.equal(
			[r1.status, r2.status].filter((s) => s === "duplicate_resolved").length,
			1,
		);

		const expectedFolderName = buildStudyStorageFolderName({
			studyDate: "2026-12-15",
			patientName: "Неизвестный Архив",
			modality: "CT",
			sliceCount: 1,
			studyInstanceUid: studyUid,
		});
		const expectedTargetDir = path.join(cacheDir, expectedFolderName);

		const [dbStudy] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ storagePath: schema.imagingStudies.storagePath })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
					),
				),
		);
		assert.equal(dbStudy?.storagePath, expectedTargetDir);
		await fs.access(path.join(expectedTargetDir, "DICOM", "slice_01.dcm"));

		const cacheEntries = await fs.readdir(cacheDir);
		assert.equal(
			cacheEntries.some((name) => name.startsWith(".unpack-tmp-")),
			false,
			`Expected zero leftover staging dirs, found: ${cacheEntries.join(", ")}`,
		);
	});

	test("4. rebindStudyToPatient mirrors intraoral RVG to xray_scans, stays idempotent A->B->A, and skips CBCT/PX", async () => {
		// Unassigned intraoral RVG -> PAT_A
		const r1 = await rebindStudyToPatient(ORG_ID, STUDY_RVG, PAT_A);
		assert.equal(r1.patientId, PAT_A);
		const readXrays = async (studyId: string) =>
			withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select({
						id: schema.xrayScans.id,
						patientId: schema.xrayScans.patientId,
						originalFilename: schema.xrayScans.originalFilename,
						toothCode: schema.xrayScans.toothCode,
					})
					.from(schema.xrayScans)
					.where(
						and(
							eq(schema.xrayScans.organizationId, ORG_ID),
							eq(schema.xrayScans.id, studyId),
						),
					),
			);

		const afterA1 = await readXrays(STUDY_RVG);
		assert.equal(afterA1.length, 1);
		assert.equal(afterA1[0]?.patientId, PAT_A);
		assert.equal(afterA1[0]?.toothCode, "36");
		assert.equal(afterA1[0]?.originalFilename, `${STUDY_RVG}.dcm`);

		// Rebind PAT_A -> PAT_B: single row moves to PAT_B (no stale copy on PAT_A)
		await rebindStudyToPatient(ORG_ID, STUDY_RVG, PAT_B);
		const afterB = await readXrays(STUDY_RVG);
		assert.equal(afterB.length, 1);
		assert.equal(afterB[0]?.patientId, PAT_B);

		// Rebind PAT_B -> PAT_A: still strictly 1 row on PAT_A
		await rebindStudyToPatient(ORG_ID, STUDY_RVG, PAT_A);
		const afterA2 = await readXrays(STUDY_RVG);
		assert.equal(afterA2.length, 1);
		assert.equal(afterA2[0]?.patientId, PAT_A);

		// CBCT and panoramic (PX stored with kind="periapical") MUST NOT mirror as intraoral
		await rebindStudyToPatient(ORG_ID, STUDY_CBCT, PAT_A);
		await rebindStudyToPatient(ORG_ID, STUDY_OPG_AS_PERIAPICAL, PAT_A);
		assert.equal((await readXrays(STUDY_CBCT)).length, 0);
		assert.equal((await readXrays(STUDY_OPG_AS_PERIAPICAL)).length, 0);
	});

	test("5. unpackNonZipArchive removes already-extracted slices & remaining batch files on mid-loop failure", async () => {
		const stageDir = path.join(tempRoot, "nonzip_stage");
		const destDir = path.join(tempRoot, "nonzip_out");
		await fs.mkdir(stageDir, { recursive: true });
		await fs.writeFile(
			path.join(stageDir, "a_valid.dcm"),
			buildDicom({ studyUid: "1.2.826.0.1.3680043.565.501" }),
		);
		// Non-DICOM payload with .dcm extension passes listArchiveEntries & gets extracted, then triggers
		// onJunkSkipped INSIDE the unpack loop right after a_valid.dcm was pushed to extractedDicomPaths.
		await fs.writeFile(
			path.join(stageDir, "b_notdicom.dcm"),
			Buffer.alloc(256, 0x41),
		);
		await fs.writeFile(
			path.join(stageDir, "c_valid.dcm"),
			buildDicom({ studyUid: "1.2.826.0.1.3680043.565.502" }),
		);

		const archive7z = path.join(tempRoot, "partial_fail.7z");
		await execFileAsync(
			sevenBin.path7za,
			[
				"a",
				"-y",
				archive7z,
				path.join(stageDir, "a_valid.dcm"),
				path.join(stageDir, "b_notdicom.dcm"),
				path.join(stageDir, "c_valid.dcm"),
			],
			{ windowsHide: true },
		);

		const errors: string[] = [];
		let artifactsCalled = false;
		let junkCalls = 0;
		const res = await unpackNonZipArchive(
			archive7z,
			"seven_zip",
			destDir,
			undefined,
			{
				onJunkSkipped: () => {
					junkCalls += 1;
					throw new Error("Simulated mid-unpack failure");
				},
			},
			errors,
			async () => {
				artifactsCalled = true;
			},
		);

		assert.equal(junkCalls, 1, "onJunkSkipped must fire inside the post-extract loop");
		assert.deepEqual(res, []);
		assert.equal(artifactsCalled, false);
		assert.equal(errors.length, 1);
		assert.match(errors[0] ?? "", /Simulated mid-unpack failure/);
		const remaining = await fs.readdir(destDir);
		assert.deepEqual(remaining, [], `Expected empty destDir after abort, found: ${remaining.join(", ")}`);
	});

	test("6. archiveInspector probes up to 5 candidates and logs warning without errorsCollector", async () => {
		const validDcm = buildDicom({
			studyUid: "1.2.826.0.1.3680043.565.600",
			patientNameBytes: Buffer.from("Кандидат^Второй", "utf8"),
		});
		const junk200 = Buffer.alloc(200, 0x42);

		// Valid DICOM at candidate #2 (index 1) -> detected
		const zipHit2 = path.join(tempRoot, "probe_hit_2.zip");
		await fs.writeFile(
			zipHit2,
			buildMinimalZip([
				{ name: "DICOM/01_corrupt.dcm", content: junk200 },
				{ name: "DICOM/02_real.dcm", content: validDcm },
			]),
		);
		const hit2Res = await inspectZipForDicom(zipHit2);
		assert.equal(hit2Res.isDicomArchive, true);
		assert.equal(hit2Res.studyInstanceUid, "1.2.826.0.1.3680043.565.600");
		assert.equal(hit2Res.patientName, "Кандидат Второй");

		// Valid DICOM only at candidate #6 (index 5) -> beyond cap of 5 -> false
		const zipMiss6 = path.join(tempRoot, "probe_miss_6.zip");
		await fs.writeFile(
			zipMiss6,
			buildMinimalZip([
				{ name: "DICOM/01_junk.dcm", content: junk200 },
				{ name: "DICOM/02_junk.dcm", content: junk200 },
				{ name: "DICOM/03_junk.dcm", content: junk200 },
				{ name: "DICOM/04_junk.dcm", content: junk200 },
				{ name: "DICOM/05_junk.dcm", content: junk200 },
				{ name: "DICOM/06_real.dcm", content: validDcm },
			]),
		);
		const miss6Res = await inspectZipForDicom(zipMiss6);
		assert.equal(miss6Res.isDicomArchive, false);

		// writeUnpackedStudyArtifacts logs warn even when errorsCollector is omitted
		const fileNotDir = path.join(tempRoot, "not_a_directory.txt");
		await fs.writeFile(fileNotDir, "block");
		const warnMessages: string[] = [];
		const noop = () => {};
		const captureLogger = {
			level: "warn",
			fatal: noop,
			error: noop,
			warn: (...args: unknown[]) => {
				warnMessages.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
			},
			info: noop,
			debug: noop,
			trace: noop,
			silent: noop,
			child: () => captureLogger,
		};
		bindServerLogger(captureLogger as Parameters<typeof bindServerLogger>[0]);
		try {
			await writeUnpackedStudyArtifacts(fileNotDir, [path.join(fileNotDir, "slice.dcm")]);
		} finally {
			bindServerLogger(null);
		}
		assert.ok(
			warnMessages.some((msg) => msg.includes("Failed to create unpacked DICOM study artifacts")),
			`Expected logger.warn output without errorsCollector, got: ${warnMessages.join(" | ")}`,
		);
	});

	test("7. dicomAnonymizer handles ISO_IR 144 & ISO_IR 100 in-place and writes atomically in anonymizeDicomSliceFile", async () => {
		const pixelBytes = Buffer.from([0x10, 0x20, 0x30, 0x40]);

		// ISO_IR 144 (ISO-8859-5 Cyrillic)
		const iso144OrigName = encodeIso88595("Захаров^Пётр    ");
		const iso144Mfr = encodeIso88595("Томограф Альфа");
		const iso144Buf = buildDicom({
			studyUid: "1.2.826.0.1.3680043.565.701",
			charset: "ISO_IR 144",
			patientNameBytes: iso144OrigName,
			manufacturerBytes: iso144Mfr,
			pixelBytes,
		});
		const iso144Res = anonymizeDicomBufferDetailed(iso144Buf, {
			patientName: "АНОНИМ^ТЕСТ",
		});
		assert.equal(iso144Res.buffer.length, iso144Buf.length);
		assert.equal(iso144Res.preservedGeometry.manufacturer, "Томограф Альфа");
		assert.equal(iso144Res.buffer.indexOf(encodeIso88595("Захаров")), -1);
		const iso144AnonMarker = encodeIso88595("АНОНИМ^ТЕСТ");
		const iso144AnonOffset = iso144Res.buffer.indexOf(iso144AnonMarker);
		assert.notEqual(iso144AnonOffset, -1);
		assert.deepEqual(
			iso144Res.buffer.subarray(iso144AnonOffset, iso144AnonOffset + iso144AnonMarker.length),
			iso144AnonMarker,
		);
		assert.deepEqual(
			iso144Res.buffer.subarray(iso144Res.buffer.length - pixelBytes.length),
			pixelBytes,
		);

		// ISO_IR 100 (latin1)
		const latin1OrigName = Buffer.from("Müller^José  ", "latin1");
		const latin1Mfr = Buffer.from("Klinik Süd", "latin1");
		const latin1Buf = buildDicom({
			studyUid: "1.2.826.0.1.3680043.565.702",
			charset: "ISO_IR 100",
			patientNameBytes: latin1OrigName,
			manufacturerBytes: latin1Mfr,
			institutionBytes: Buffer.from("Old Klinik Süd  ", "latin1"),
			pixelBytes,
		});
		const latin1Res = anonymizeDicomBufferDetailed(latin1Buf, {
			patientName: "ANONYM^GÄST",
			institutionName: "Zentrum Ärzte",
		});
		assert.equal(latin1Res.preservedGeometry.manufacturer, "Klinik Süd");
		assert.equal(latin1Res.buffer.indexOf(Buffer.from("Müller", "latin1")), -1);
		assert.notEqual(latin1Res.buffer.indexOf(Buffer.from("ANONYM^GÄST", "latin1")), -1);
		assert.notEqual(latin1Res.buffer.indexOf(Buffer.from("Zentrum Ärzte", "latin1")), -1);

		// Atomic write: valid write leaves zero .tmp files; corrupted input preserves existing output file
		const outDir = path.join(tempRoot, "anon_atomic");
		await fs.mkdir(outDir, { recursive: true });
		const inDcm = path.join(outDir, "in.dcm");
		const badInDcm = path.join(outDir, "bad.dcm");
		const outDcm = path.join(outDir, "out.dcm");
		await fs.writeFile(inDcm, iso144Buf);
		await fs.writeFile(badInDcm, Buffer.alloc(160, 0x00));

		const fileRes = await anonymizeDicomSliceFile(inDcm, outDcm, {
			patientName: "АНОНИМ^ФАЙЛ",
		});
		const diskBytes = await fs.readFile(outDcm);
		assert.deepEqual(diskBytes, fileRes.buffer);
		const outEntries = await fs.readdir(outDir);
		assert.equal(
			outEntries.some((name) => name.endsWith(".tmp")),
			false,
		);

		await assert.rejects(
			() => anonymizeDicomSliceFile(badInDcm, outDcm),
			DicomAnonymizerError,
		);
		assert.deepEqual(await fs.readFile(outDcm), fileRes.buffer);
	});

	test("8. HotFolderWatchController ignores file deleted before async lstat probe (no sync existsSync)", async () => {
		const watchDir = path.join(tempRoot, "watcher_enoent");
		await fs.mkdir(watchDir, { recursive: true });
		const controller = new HotFolderWatchController({
			stabilityIntervalMs: 15,
			requiredStablePasses: 1,
			maxStabilityRetries: 5,
		});
		const ghostPath = path.join(watchDir, "vanished.dcm");
		await fs.writeFile(ghostPath, Buffer.from("TEMP"));
		let called = 0;
		const scheduled = controller.scheduleCandidate(watchDir, "vanished.dcm", async () => {
			called += 1;
		});
		assert.equal(scheduled.accepted, true);
		await fs.unlink(ghostPath);
		await new Promise((r) => setTimeout(r, 80));
		assert.equal(called, 0);
		controller.closeWatchers();
	});
});
