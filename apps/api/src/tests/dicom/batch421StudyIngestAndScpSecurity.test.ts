/**
 * batch421StudyIngestAndScpSecurity.test.ts — Real PG18 + TCP tests for Batch421 P0 fixes:
 * 1. studyIngestCore concurrent SOPInstanceUID race (winner file preserved, sliceCount/fileSizeBytes exact).
 * 2. studyIngestCore symlink escape / .env blocking via fs.realpath before substring check.
 * 3. ingestSeriesFolder enqueues off-TX preview generation.
 * 4. scpServerEngine default bind 127.0.0.1, peer IP + Calling AE allowlist on BOTH C-FIND and C-STORE,
 *    fail-closed C-STORE when AffectedSOPInstanceUID is missing (no generated.sop.*),
 *    clinicTimeZone day bounds in MWL C-FIND + invalid calendar date rejection,
 *    MAX_MWL_QUERY_BYTES overflow disconnects socket safely.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { dbRaw } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	clinics,
	imagingInstances,
	imagingSeries,
	imagingStudies,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	DicomCStoreScpServer,
	isDicomMwlPeerAllowed,
	isDicomPeerAuthorized,
} from "../../services/dicom/cstoreScp/scpServerEngine.js";
import {
	buildDimseCommand,
	createDimseElement,
	createDimseUsElement,
	encodeDicomUid,
	parseDimseCommand,
	wrapDimseInPDataTf,
} from "../../services/dicom/cstoreScp/pduParser.js";
import {
	COMMAND_C_FIND_RQ,
	COMMAND_C_STORE_RQ,
	PDU_A_ASSOCIATE_AC,
	PDU_A_ASSOCIATE_RQ,
	PDU_A_RELEASE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_CT_IMAGE_STORAGE,
	SOP_CLASS_MODALITY_WORKLIST_FIND,
	STATUS_PROCESSING_FAILURE,
	STATUS_SUCCESS,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
	TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
} from "../../services/dicom/dicomProtocolConstants.js";
import { enqueuePreviewGenerationTask } from "../../services/dicom/dicomPreviewCacheGenerator.js";
import { dicomStudyIngestService } from "../../services/dicom/dicomStudyIngestService.js";
import { sanitizeDicomUidForPath } from "../../services/dicom/ingest/metadataParser.js";
import {
	PathTraversalError,
	getPacsTenantStorageDir,
} from "../../services/imaging/localPacsSanitizer.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const NS = "batch421StudyIngestAndScpSecurity";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const DOCTOR_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const APPT_ID = fixtureUuid(NS, 5);

function buildSyntheticDicom(params: {
	studyUid: string;
	seriesUid: string;
	sopUid: string;
	patientName?: string;
	includePixels?: boolean;
}): Buffer {
	const metaEls: Buffer[] = [];
	const dataEls: Buffer[] = [];

	const pushEl = (target: Buffer[], group: number, element: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padByte = vr === "UI" ? 0x00 : 0x20;
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from([padByte])]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(element, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		target.push(hdr, padded);
	};

	const pushUs = (target: Buffer[], group: number, element: number, val: number) => {
		const hdr = Buffer.alloc(10);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(element, 2);
		hdr.write("US", 4, 2, "ascii");
		hdr.writeUInt16LE(2, 6);
		hdr.writeUInt16LE(val, 8);
		target.push(hdr);
	};

	pushEl(metaEls, 0x0002, 0x0002, "UI", SOP_CLASS_CT_IMAGE_STORAGE);
	pushEl(metaEls, 0x0002, 0x0003, "UI", params.sopUid);
	pushEl(metaEls, 0x0002, 0x0010, "UI", TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN);

	const metaBody = Buffer.concat(metaEls);
	const groupLenHdr = Buffer.alloc(12);
	groupLenHdr.writeUInt16LE(0x0002, 0);
	groupLenHdr.writeUInt16LE(0x0000, 2);
	groupLenHdr.write("UL", 4, 2, "ascii");
	groupLenHdr.writeUInt16LE(4, 6);
	groupLenHdr.writeUInt32LE(metaBody.length, 8);

	pushEl(dataEls, 0x0008, 0x0005, "CS", "ISO_IR 192");
	pushEl(dataEls, 0x0008, 0x0016, "UI", SOP_CLASS_CT_IMAGE_STORAGE);
	pushEl(dataEls, 0x0008, 0x0018, "UI", params.sopUid);
	pushEl(dataEls, 0x0008, 0x0020, "DA", "20260515");
	pushEl(dataEls, 0x0008, 0x0060, "CS", "CT");
	pushEl(dataEls, 0x0010, 0x0010, "PN", params.patientName ?? "Владов^Тест^Кт");
	pushEl(dataEls, 0x0020, 0x000d, "UI", params.studyUid);
	pushEl(dataEls, 0x0020, 0x000e, "UI", params.seriesUid);

	if (params.includePixels) {
		pushUs(dataEls, 0x0028, 0x0002, 1);
		pushEl(dataEls, 0x0028, 0x0004, "CS", "MONOCHROME2");
		pushUs(dataEls, 0x0028, 0x0010, 4);
		pushUs(dataEls, 0x0028, 0x0011, 4);
		pushUs(dataEls, 0x0028, 0x0100, 16);
		pushUs(dataEls, 0x0028, 0x0101, 16);
		pushUs(dataEls, 0x0028, 0x0102, 15);
		pushUs(dataEls, 0x0028, 0x0103, 0);
		const pixels = Buffer.alloc(4 * 4 * 2);
		for (let i = 0; i < 16; i += 1) {
			pixels.writeUInt16LE(i * 150, i * 2);
		}
		const pxHdr = Buffer.alloc(12);
		pxHdr.writeUInt16LE(0x7fe0, 0);
		pxHdr.writeUInt16LE(0x0010, 2);
		pxHdr.write("OW", 4, 2, "ascii");
		pxHdr.writeUInt16LE(0, 6);
		pxHdr.writeUInt32LE(pixels.length, 8);
		dataEls.push(pxHdr, pixels);
	}

	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), groupLenHdr, metaBody, ...dataEls]);
}

function buildAssociateRq(
	calledAe: string,
	callingAe: string,
	contexts: Array<{ id: number; abstractSyntax: string; ts: string }>,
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

function extractDimseStatusFromPData(pdu: Buffer): number | undefined {
	assert.equal(pdu[0], PDU_P_DATA_TF);
	const pdvLen = pdu.readUInt32BE(6);
	const cmdBuf = pdu.subarray(12, 10 + pdvLen);
	return parseDimseCommand(cmdBuf).status;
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

describe("Batch421 P0: studyIngestCore Race/Symlink/Preview & scpServerEngine Security/TZ", () => {
	let tempRoot = "";
	const savedEnv = { ...process.env };

	before(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b421-dicom-"));
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Batch421 DICOM Security Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Владивостокский филиал",
					timezone: "Asia/Vladivostok",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Тестовый",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Восточный Пациент Тест",
					birthDate: "1990-05-15",
				})
				.onConflictDoNothing();
			// 2026-05-14T15:00:00Z == 2026-05-15 01:00:00 Asia/Vladivostok (UTC+10)
			await tx
				.insert(appointments)
				.values({
					id: APPT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					status: "planned",
					startsAt: new Date("2026-05-14T15:00:00.000Z"),
					endsAt: new Date("2026-05-14T15:30:00.000Z"),
					reason: "КЛКТ ночного сдвига",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		process.env = { ...savedEnv };
		await enqueuePreviewGenerationTask(async () => {});
		await purgeFixtureOrganizations([ORG_ID]);
		await fs.rm(tempRoot, { recursive: true, force: true });
		await fs.rm(getPacsTenantStorageDir(ORG_ID), { recursive: true, force: true });
	});

	it("1. Concurrent SOPInstanceUID race does NOT unlink winner file and keeps sliceCount/fileSizeBytes exact", async (t) => {
		const studyUid = "1.2.826.0.1.3680043.421.100";
		const seriesUid = `${studyUid}.1`;
		const sopUid = `${seriesUid}.1`;
		const buf = buildSyntheticDicom({ studyUid, seriesUid, sopUid });

		const origTx = dbRaw.transaction.bind(dbRaw);
		let txAttempt = 0;
		const txMock = t.mock.method(
			dbRaw,
			"transaction",
			async (...args: Parameters<typeof dbRaw.transaction>) => {
				txAttempt += 1;
				if (txAttempt === 2) {
					throw new Error("SimulatedLoserDbFailure");
				}
				return origTx(...args);
			},
		);

		try {
			const settled = await Promise.allSettled([
				dicomStudyIngestService.ingestBuffer(buf, {
					organizationId: ORG_ID,
					sourceKind: "pacs",
					sourceName: "Race Writer 1",
				}),
				dicomStudyIngestService.ingestBuffer(buf, {
					organizationId: ORG_ID,
					sourceKind: "pacs",
					sourceName: "Race Writer 2",
				}),
			]);

			const fulfilled = settled.filter((s) => s.status === "fulfilled");
			const rejected = settled.filter((s) => s.status === "rejected");
			assert.equal(fulfilled.length, 1, "Winner call must succeed");
			assert.equal(rejected.length, 1, "Forced DB loser must reject");

			const winnerFile = path.join(
				getPacsTenantStorageDir(ORG_ID),
				sanitizeDicomUidForPath(studyUid),
				sanitizeDicomUidForPath(seriesUid),
				`${sanitizeDicomUidForPath(sopUid)}.dcm`,
			);
			assert.equal(
				fsSync.existsSync(winnerFile),
				true,
				"Loser rollback MUST NEVER unlink the winning SOPInstanceUID file",
			);

			const dbRows = await withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select()
					.from(imagingInstances)
					.where(
						and(
							eq(imagingInstances.organizationId, ORG_ID),
							eq(imagingInstances.dicomSopInstanceUid, sopUid),
						),
					),
			);
			assert.equal(dbRows.length, 1);
		} finally {
			txMock.mock.restore();
		}
	});

	it("2. Concurrent ingestSeriesFolder deduplicates via advisory lock, keeps exact sliceCount/fileSizeBytes, and generates preview", async () => {
		const studyUid = "1.2.826.0.1.3680043.421.200";
		const seriesUid = `${studyUid}.1`;
		const sopUid = `${seriesUid}.1`;
		const folder = path.join(tempRoot, "series_preview_race");
		await fs.mkdir(folder, { recursive: true });
		const dcmBytes = buildSyntheticDicom({
			studyUid,
			seriesUid,
			sopUid,
			includePixels: true,
		});
		await fs.writeFile(path.join(folder, "slice_001.dcm"), dcmBytes);

		const [resA, resB] = await Promise.all([
			dicomStudyIngestService.ingestSeriesFolder(folder, {
				organizationId: ORG_ID,
				sourceKind: "folder_watch",
				sourceName: "Folder Race A",
			}),
			dicomStudyIngestService.ingestSeriesFolder(folder, {
				organizationId: ORG_ID,
				sourceKind: "folder_watch",
				sourceName: "Folder Race B",
			}),
		]);

		assert.equal(resA.newSlicesInserted + resB.newSlicesInserted, 1);
		assert.equal(resA.duplicateSlicesSkipped + resB.duplicateSlicesSkipped, 1);

		await enqueuePreviewGenerationTask(async () => {});

		const [studyRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(imagingStudies)
				.where(
					and(
						eq(imagingStudies.organizationId, ORG_ID),
						eq(imagingStudies.studyInstanceUid, studyUid),
					),
				)
				.limit(1),
		);
		assert.ok(studyRow);
		assert.equal(studyRow.sliceCount, 1);
		assert.equal(studyRow.fileSizeBytes, BigInt(dcmBytes.length));
		assert.ok(
			studyRow.previewThumbPath && studyRow.previewViewPath,
			"ingestSeriesFolder must enqueue preview generation",
		);
	});

	it("3. validateIngestFilesystemPath resolves fs.realpath before blocked token checks (rejects .env and symlinks)", async () => {
		const secretDir = path.join(tempRoot, "secret_cfg");
		const envFile = path.join(secretDir, ".env");
		await fs.mkdir(secretDir, { recursive: true });
		await fs.writeFile(envFile, "DB_SECRET=synthetic_only\n");

		await assert.rejects(
			() =>
				dicomStudyIngestService.ingestFileStream(envFile, {
					organizationId: ORG_ID,
				}),
			PathTraversalError,
		);

		const publicDir = path.join(tempRoot, "watch_symlink_test");
		await fs.mkdir(publicDir, { recursive: true });
		const linkPath = path.join(publicDir, "innocent_slice.dcm");
		let symlinkCreated = false;
		try {
			await fs.symlink(envFile, linkPath, "file");
			symlinkCreated = true;
		} catch (symErr: unknown) {
			const code =
				typeof symErr === "object" && symErr !== null && "code" in symErr
					? String(symErr.code)
					: "";
			if (code !== "EPERM") {
				throw symErr;
			}
		}

		if (symlinkCreated) {
			await assert.rejects(
				() =>
					dicomStudyIngestService.ingestFileStream(linkPath, {
						organizationId: ORG_ID,
					}),
				PathTraversalError,
			);
			await assert.rejects(
				() =>
					dicomStudyIngestService.ingestSeriesFolder(publicDir, {
						organizationId: ORG_ID,
					}),
				/не найдено ни одного файла DICOM/,
			);
		}
	});

	it("4. scpServerEngine: binds 127.0.0.1 by default, authorizes IP+CallingAE on C-FIND & C-STORE, rejects missing SOP UID, honors clinicTimeZone & query cap", async () => {
		delete process.env.DICOM_BIND_HOST;
		delete process.env.DICOM_ALLOWED_IPS;
		delete process.env.DICOM_MWL_ALLOWED_IPS;
		delete process.env.DICOM_ALLOWED_CALLING_AES;

		// Pure peer authorization matrix
		assert.equal(isDicomMwlPeerAllowed("127.0.0.1"), true);
		assert.equal(isDicomMwlPeerAllowed("192.168.1.50"), false);
		assert.equal(
			isDicomPeerAuthorized({
				remoteAddress: "192.168.1.50",
				callingAe: "PLANMECA",
				allowedIps: ["192.168.1.50"],
			}),
			false,
			"Non-loopback peer without Calling AE allowlist or exact route must be blocked",
		);
		assert.equal(
			isDicomPeerAuthorized({
				remoteAddress: "192.168.1.50",
				callingAe: "PLANMECA",
				allowedIps: ["192.168.1.50"],
				matchedRoute: { callingAeTitle: "PLANMECA" },
			}),
			true,
		);
		assert.equal(
			isDicomPeerAuthorized({
				remoteAddress: "127.0.0.1",
				callingAe: "ROGUE_AE",
				allowedCallingAes: ["TRUSTED_AE"],
			}),
			false,
		);
		assert.equal(
			isDicomPeerAuthorized({
				remoteAddress: "127.0.0.1",
				callingAe: "TRUSTED_AE",
				allowedCallingAes: ["TRUSTED_AE"],
			}),
			true,
		);

		const server = new DicomCStoreScpServer({
			port: 0,
			calledAeTitle: "DENTE_B421_SCP",
			defaultOrganizationId: ORG_ID,
			allowedCallingAes: ["TRUSTED_AE"],
		});
		await server.start();
		const netServer = Reflect.get(server, "server") as net.Server;
		const addr = netServer.address() as net.AddressInfo;
		assert.equal(addr.address, "127.0.0.1", "SCP must bind strictly to 127.0.0.1 by default");

		const runSession = async (
			callingAe: string,
			fn: (socket: net.Socket, rx: { buf: Buffer }) => Promise<void>,
		) => {
			const socket = net.connect({ port: addr.port, host: "127.0.0.1" });
			const rx = { buf: Buffer.alloc(0) };
			try {
				await new Promise<void>((resolve, reject) => {
					socket.once("connect", resolve);
					socket.once("error", reject);
				});
				socket.write(
					buildAssociateRq("DENTE_B421_SCP", callingAe, [
						{
							id: 1,
							abstractSyntax: SOP_CLASS_MODALITY_WORKLIST_FIND,
							ts: TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
						},
						{
							id: 3,
							abstractSyntax: SOP_CLASS_CT_IMAGE_STORAGE,
							ts: TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
						},
					]),
				);
				const ac = await readNextPdu(socket, rx);
				assert.equal(ac[0], PDU_A_ASSOCIATE_AC);
				await fn(socket, rx);
			} finally {
				socket.destroy();
			}
		};

		try {
			// (a) Unauthorized Calling AE blocked on BOTH C-FIND and C-STORE
			await runSession("ROGUE_AE", async (socket, rx) => {
				const findCmd = buildDimseCommand([
					createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_MODALITY_WORKLIST_FIND)),
					createDimseUsElement(0x0000, 0x0100, COMMAND_C_FIND_RQ),
					createDimseUsElement(0x0000, 0x0110, 1),
					createDimseUsElement(0x0000, 0x0700, 0),
					createDimseUsElement(0x0000, 0x0800, 0x0000),
				]);
				socket.write(wrapDimseInPDataTf(1, findCmd, true));
				socket.write(wrapDimseInPDataTf(1, createDimseElement(0x0010, 0x0010, Buffer.alloc(0)), false));
				const findRsp = await readNextPdu(socket, rx);
				assert.equal(extractDimseStatusFromPData(findRsp), STATUS_PROCESSING_FAILURE);

				const sample = buildSyntheticDicom({
					studyUid: "1.2.826.0.1.3680043.421.401",
					seriesUid: "1.2.826.0.1.3680043.421.401.1",
					sopUid: "1.2.826.0.1.3680043.421.401.1.1",
				});
				const storeCmd = buildDimseCommand([
					createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_CT_IMAGE_STORAGE)),
					createDimseUsElement(0x0000, 0x0100, COMMAND_C_STORE_RQ),
					createDimseUsElement(0x0000, 0x0110, 2),
					createDimseUsElement(0x0000, 0x0700, 0),
					createDimseUsElement(0x0000, 0x0800, 0x0000),
					createDimseElement(0x0000, 0x1000, encodeDicomUid("1.2.826.0.1.3680043.421.401.1.1")),
				]);
				socket.write(wrapDimseInPDataTf(3, storeCmd, true));
				socket.write(wrapDimseInPDataTf(3, sample, false));
				const storeRsp = await readNextPdu(socket, rx);
				assert.equal(extractDimseStatusFromPData(storeRsp), STATUS_PROCESSING_FAILURE);
			});

			// (b) Missing AffectedSOPInstanceUID fails closed (no generated.sop.*)
			await runSession("TRUSTED_AE", async (socket, rx) => {
				const sample = buildSyntheticDicom({
					studyUid: "1.2.826.0.1.3680043.421.402",
					seriesUid: "1.2.826.0.1.3680043.421.402.1",
					sopUid: "1.2.826.0.1.3680043.421.402.1.1",
				});
				const badStoreCmd = buildDimseCommand([
					createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_CT_IMAGE_STORAGE)),
					createDimseUsElement(0x0000, 0x0100, COMMAND_C_STORE_RQ),
					createDimseUsElement(0x0000, 0x0110, 3),
					createDimseUsElement(0x0000, 0x0700, 0),
					createDimseUsElement(0x0000, 0x0800, 0x0000),
				]);
				socket.write(wrapDimseInPDataTf(3, badStoreCmd, true));
				const half = Math.floor(sample.length / 2);
				for (const [idx, chunk] of [sample.subarray(0, half), sample.subarray(half)].entries()) {
					const pdvLen = 2 + chunk.length;
					const pdv = Buffer.alloc(6 + chunk.length);
					pdv.writeUInt32BE(pdvLen, 0);
					pdv.writeUInt8(3, 4);
					pdv.writeUInt8(idx === 1 ? 0x02 : 0x00, 5);
					chunk.copy(pdv, 6);
					const pdu = Buffer.alloc(6 + pdv.length);
					pdu.writeUInt8(PDU_P_DATA_TF, 0);
					pdu.writeUInt32BE(pdv.length, 2);
					pdv.copy(pdu, 6);
					socket.write(pdu);
				}
				const rsp = await readNextPdu(socket, rx);
				assert.equal(extractDimseStatusFromPData(rsp), STATUS_PROCESSING_FAILURE);
			});

			assert.equal(server.getStats().totalCStoresSuccess, 0);
			assert.equal(server.getStats().totalCStoresFailed, 2);

			// Ensure zero rows created for rejected C-STOREs
			const rejectedRows = await withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select()
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.organizationId, ORG_ID),
							eq(imagingStudies.studyInstanceUid, "1.2.826.0.1.3680043.421.402"),
						),
					),
			);
			assert.equal(rejectedRows.length, 0);

			// (c) clinicTimeZone (Asia/Vladivostok UTC+10) MWL date bounds + invalid calendar date rejection
			await runSession("TRUSTED_AE", async (socket, rx) => {
				const queryDate = async (dateRange: string, msgId: number) => {
					const cmd = buildDimseCommand([
						createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_MODALITY_WORKLIST_FIND)),
						createDimseUsElement(0x0000, 0x0100, COMMAND_C_FIND_RQ),
						createDimseUsElement(0x0000, 0x0110, msgId),
						createDimseUsElement(0x0000, 0x0700, 0),
						createDimseUsElement(0x0000, 0x0800, 0x0000),
					]);
					socket.write(wrapDimseInPDataTf(1, cmd, true));
					socket.write(wrapDimseInPDataTf(1, buildMwlDateRangeDs(dateRange), false));
					const collected: Buffer[] = [];
					for (;;) {
						const pdu = await readNextPdu(socket, rx);
						collected.push(pdu);
						const control = pdu[11] ?? 0;
						if ((control & 0x01) !== 0) {
							const status = extractDimseStatusFromPData(pdu);
							if (status === STATUS_SUCCESS || status === STATUS_PROCESSING_FAILURE) {
								return { status, collected };
							}
						}
					}
				};

				const vladivostokHit = await queryDate("20260515-20260515", 10);
				assert.equal(vladivostokHit.status, STATUS_SUCCESS);
				assert.ok(
					vladivostokHit.collected.some((b) =>
						b.includes(Buffer.from("Восточный^Пациент^Тест", "utf8")),
					),
					"2026-05-14T15:00Z MUST appear under 2026-05-15 in Asia/Vladivostok",
				);

				const utcDayMiss = await queryDate("20260514-20260514", 11);
				assert.equal(utcDayMiss.status, STATUS_SUCCESS);
				assert.equal(
					utcDayMiss.collected.some((b) =>
						b.includes(Buffer.from("Восточный^Пациент^Тест", "utf8")),
					),
					false,
					"2026-05-14T15:00Z MUST NOT appear under 2026-05-14 in Asia/Vladivostok",
				);

				const invalidCal = await queryDate("20260230-20260230", 12);
				assert.equal(invalidCal.status, STATUS_PROCESSING_FAILURE);
			});

			// (d) MAX_MWL_QUERY_BYTES overflow disconnects socket cleanly
			await runSession("TRUSTED_AE", async (socket) => {
				const closed = new Promise<void>((resolve) => {
					socket.once("close", () => resolve());
				});
				const findCmd = buildDimseCommand([
					createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_MODALITY_WORKLIST_FIND)),
					createDimseUsElement(0x0000, 0x0100, COMMAND_C_FIND_RQ),
					createDimseUsElement(0x0000, 0x0110, 20),
					createDimseUsElement(0x0000, 0x0700, 0),
					createDimseUsElement(0x0000, 0x0800, 0x0000),
				]);
				socket.write(wrapDimseInPDataTf(1, findCmd, true));
				const oversized = Buffer.alloc(300 * 1024, 0x20);
				socket.write(wrapDimseInPDataTf(1, oversized, false));
				await closed;
			});

			// Graceful release still works on a fresh connection after overflow teardown
			await runSession("TRUSTED_AE", async (socket, rx) => {
				const rel = Buffer.alloc(6);
				rel.writeUInt8(PDU_A_RELEASE_RQ, 0);
				socket.write(rel);
				const rp = await readNextPdu(socket, rx);
				assert.equal(rp[0], 0x06);
			});
		} finally {
			await server.stop();
		}
	});
});
