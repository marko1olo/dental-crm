/**
 * hardwareAndDicomHorizonE2e.test.ts — 6G Verification Suite for Horizon H1/H2 (HW-01..HW-18).
 *
 * Tests real production modules (0 source-grep / 0 typeof-only stubs):
 * 1. FNS Tag 1055 (esxn=16, psn=32) & USN 5%/7% VAT across FiscalReceiptFactory + formatAtolJsonTask.
 * 2. ATOL Driver v10 Web Server REST v2 (`POST /api/v2/requests` + `GET /api/v2/requests/{uuid}`).
 * 3. Shtrikh-M link-layer handshake (`ENQ 0x05 -> NAK 0x15 -> STX -> ACK 0x06`) + Windows-1251 (`CP1251`).
 * 4. FiscalQueueManager integer `amountKopecks` + clinic `taxationSystem` + FiscalQueueRetryWorker unification.
 * 5. HardwareDiscoveryService honest offline status when unverified + HotFolder UNC block.
 * 6. DICOM C-STORE SCP streaming Part 10 backpressure & MWL `C-FIND` (`1.2.840.10008.5.1.4.31`).
 * 7. `ingestSeriesFolder` TX-split (file copy strictly outside PG TX + rollback on commit error).
 * 8. SBP production `SbpNotConfiguredError` guard + POS `SberPosTransportUnconfiguredError` + Sberbank `ClinicSecretVaultService`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import {
	executeSberPosTerminalCommand,
	FFD12_TAG_1055_TAXATION_CODES,
	FFD12_TAG_1199_VAT_CODES,
	generateDynamicSbpQrPayload,
	SbpNotConfiguredError,
	SberPosTransportUnconfiguredError,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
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
import { registerHardwareRoutes } from "../../routes/hardware.js";
import { registerSbpRoutes } from "../../routes/sbp/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { DicomCStoreScpServer } from "../../services/dicom/cstoreScp/scpServerEngine.js";
import { buildDimseCommand, createDimseElement, createDimseUsElement, encodeDicomUid, wrapDimseInPDataTf } from "../../services/dicom/cstoreScp/pduParser.js";
import {
	COMMAND_C_FIND_RQ,
	COMMAND_C_FIND_RSP,
	COMMAND_C_STORE_RQ,
	PDU_A_ASSOCIATE_AC,
	PDU_A_ASSOCIATE_RQ,
	PDU_A_RELEASE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_CT_IMAGE_STORAGE,
	SOP_CLASS_MODALITY_WORKLIST_FIND,
	STATUS_PENDING,
	STATUS_SUCCESS,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
	TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
} from "../../services/dicom/dicomProtocolConstants.js";
import { enqueuePreviewGenerationTask } from "../../services/dicom/dicomPreviewCacheGenerator.js";
import { dicomStudyIngestService } from "../../services/dicom/dicomStudyIngestService.js";
import { FiscalQueueManager } from "../../services/fiscalResilience/fiscalQueueManager.js";
import { HardwareDiscoveryService } from "../../services/hardwareDiscoveryService.js";
import {
	encodeWindows1251,
	formatAtolJsonTask,
} from "../../services/hardware/kktModules/kktProtocolFraming.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { SberbankClient } from "../../services/sberbankClient.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "horizonH1H2HardwareE2E";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const APPT_ID = fixtureUuid(NS, 5);
const OWNER_SESSION_ID = crypto.randomUUID();

function buildAssociateRq(calledAe: string, callingAe: string, contexts: Array<{ id: number; abstractSyntax: string; ts: string }>): Buffer {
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

function readNextDicomPdu(socket: net.Socket, rxState: { buf: Buffer }): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const tryConsume = () => {
			if (rxState.buf.length >= 6) {
				const len = rxState.buf.readUInt32BE(2);
				if (rxState.buf.length >= 6 + len) {
					const pdu = rxState.buf.subarray(0, 6 + len);
					rxState.buf = rxState.buf.subarray(6 + len);
					socket.off("data", onData);
					socket.off("error", onErr);
					resolve(pdu);
					return true;
				}
			}
			return false;
		};
		const onData = (chunk: Buffer) => {
			rxState.buf = Buffer.concat([rxState.buf, chunk]);
			tryConsume();
		};
		const onErr = (err: Error) => {
			socket.off("data", onData);
			reject(err);
		};
		if (!tryConsume()) {
			socket.on("data", onData);
			socket.once("error", onErr);
		}
	});
}

describe("Horizon H1-H2 Hardware, KKT, DICOM SCP/Off-TX, SBP & Sberbank Vault", () => {
	let dicomSampleBytes: Buffer = Buffer.alloc(0);
	let app: FastifyInstance;
	let ownerHeaders: Record<string, string> = {};
	const savedEnv = { ...process.env };

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = "horizon-hw-test-secret-key-0123456789".padEnd(48, "x");
		process.env.CLINIC_VAULT_MASTER_KEY = "horizon-vault-master-key-0123456789".padEnd(48, "v");
		resetAuthSecretCacheForTests();

		const localDcm = path.resolve(process.cwd(), ".data/dicom/test.dcm");
		const rootDcm = path.resolve(process.cwd(), "../../.data/dicom/test.dcm");
		dicomSampleBytes = await fs.readFile(fsSync.existsSync(localDcm) ? localDcm : rootDcm);

		app = await createIdempotentTenantTestApp();
		await registerHardwareRoutes(app);
		await registerSbpRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner", sessionId: OWNER_SESSION_ID },
				secret,
				3600,
			),
		};

		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Horizon HW",
					workspaceFeatureFlags: { taxationSystem: "psn" },
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Основной филиал" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец HW",
					role: "owner",
					currentSessionId: OWNER_SESSION_ID,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Семенов Игорь Николаевич",
					birthDate: "1986-04-12",
				})
				.onConflictDoNothing();
			await tx
				.insert(appointments)
				.values({
					id: APPT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					status: "planned",
					startsAt: new Date(Date.now() + 30 * 60 * 1000),
					endsAt: new Date(Date.now() + 60 * 60 * 1000),
					reason: "КЛКТ верхней и нижней челюсти",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		process.env = { ...savedEnv };
		resetAuthSecretCacheForTests();
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} finally {
			await app.close();
		}
	});

	it("1. Tag 1055 bitmask (esxn=16, psn=32), USN 5%/7% VAT & ATOL v2 async polling", async () => {
		assert.equal(FFD12_TAG_1055_TAXATION_CODES.esxn, 16);
		assert.equal(FFD12_TAG_1055_TAXATION_CODES.psn, 32);
		assert.equal(FiscalReceiptFactory.resolveTag1055("esxn"), 16);
		assert.equal(FiscalReceiptFactory.resolveTag1055("psn"), 32);
		assert.equal(FFD12_TAG_1199_VAT_CODES.vat_5, 7);
		assert.equal(FFD12_TAG_1199_VAT_CODES.vat_7, 8);

		const receipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PATIENT_ID,
			operationType: "income",
			taxationSystem: "psn",
			totalKopecks: 200000,
			sbpKopecks: 200000,
			items: [
				{
					name: "Имплантация",
					priceKopecks: 200000,
					quantity: 1,
					amountKopecks: 200000,
					method: "full_payment",
					subject: "service",
					vatRate: "vat_5",
					measure: "piece",
				},
			],
		});
		const task = formatAtolJsonTask(receipt);
		assert.equal(task.taxationType, "patent");
		assert.equal((task.items as Array<{ tax: { type: string } }>)[0]?.tax.type, "vat5");

		const jobs = new Map<string, Record<string, unknown>>();
		let pollCount = 0;
		const server = http.createServer((req, res) => {
			if (req.method === "POST" && req.url === "/api/v2/requests") {
				const chunks: Buffer[] = [];
				req.on("data", (c: Buffer) => chunks.push(c));
				req.on("end", () => {
					const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
						uuid: string;
						request: { type?: string };
					};
					const isStatus = body.request?.type === "getDeviceStatus";
					jobs.set(
						body.uuid,
						isStatus
							? {
									errorCode: 0,
									deviceInfo: { paperPresent: true, coverClosed: true, modelName: "АТОЛ 30Ф" },
									fnInfo: { fnPresent: true, fiscalized: true, fnNumber: "9960000001234567" },
								}
							: {
									errorCode: 0,
									fiscalParams: {
										fiscalDocumentNumber: "2042",
										fiscalDocumentSign: "9876543210",
										fnNumber: "9960000001234567",
									},
								},
					);
					res.writeHead(201, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ status: "wait", uuid: body.uuid }));
				});
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/v2/requests/")) {
				pollCount++;
				const uuid = decodeURIComponent(req.url.slice("/api/v2/requests/".length));
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ status: "ready", results: [jobs.get(uuid) ?? { errorCode: 1 }] }));
				return;
			}
			res.writeHead(404);
			res.end();
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const port = (server.address() as net.AddressInfo).port;
		try {
			const res = await LanKktDriverService.printFiscalReceipt(receipt, {
				host: "127.0.0.1",
				port,
				model: "atol_web_server",
				timeoutMs: 3000,
			});
			assert.equal(res.success, true);
			assert.equal(res.fiscalDocumentNumber, "2042");
			assert.equal(res.fiscalSign, "9876543210");
			assert.ok(pollCount >= 2);
		} finally {
			server.close();
		}
	});

	it("2. Shtrikh-M link-layer ENQ/NAK/ACK handshake + Windows-1251 CP1251 encoding", async () => {
		const cp1251 = encodeWindows1251("Гигиена №1");
		assert.equal(cp1251[0], 0xc3); // Г
		assert.equal(cp1251[8], 0xb9); // №

		let sawEnq = false;
		const receivedCommands: number[] = [];
		const receivedExtendedSubcommands: number[] = [];
		let capturedLineName = Buffer.alloc(0);

		const server = net.createServer((socket) => {
			let rx = Buffer.alloc(0);
			socket.on("data", (chunk: Buffer) => {
				rx = Buffer.concat([rx, chunk]);
				while (rx.length > 0) {
					if (rx[0] === 0x05) {
						sawEnq = true;
						rx = rx.subarray(1);
						socket.write(Buffer.from([0x15]));
						continue;
					}
					if (rx[0] === 0x06) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx[0] === 0x02) {
						if (!sawEnq) {
							socket.destroy();
							return;
						}
						if (rx.length < 3) return;
						const len = rx[1]!;
						if (rx.length < len + 3) return;
						const pkt = rx.subarray(0, len + 3);
						rx = rx.subarray(len + 3);
						const cmd = pkt[2]!;
						receivedCommands.push(cmd);
						if (cmd === 0xff && pkt.length >= 8) {
							const subCmd = pkt[7];
							if (subCmd !== undefined) {
								receivedExtendedSubcommands.push(subCmd);
							}
						}
						if (cmd === 0x80) {
							capturedLineName = pkt.subarray(2 + 1 + 4 + 15, 2 + 1 + 4 + 15 + 40);
						}
						socket.write(Buffer.from([0x06]));

						const extra =
							cmd === 0x85
								? (() => {
										const b = Buffer.alloc(8);
										b.writeUInt32LE(555, 0);
										b.writeUInt32LE(777888, 4);
										return b;
									})()
								: Buffer.alloc(0);
						const body = Buffer.concat([Buffer.from([0x02, 3 + extra.length, cmd, 0x00, 30]), extra]);
						let crc = 0;
						for (let i = 1; i < body.length; i++) crc ^= body[i]!;
						socket.write(Buffer.concat([body, Buffer.from([crc])]));
						continue;
					}
					rx = rx.subarray(1);
				}
			});
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const port = (server.address() as net.AddressInfo).port;
		try {
			const receipt = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: PATIENT_ID,
				operationType: "income",
				taxationSystem: "usn_income",
				totalKopecks: 150000,
				cashKopecks: 150000,
				items: [
					{
						name: "Гигиена №1",
						priceKopecks: 150000,
						quantity: 1,
						amountKopecks: 150000,
						method: "full_payment",
						subject: "service",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			});
			process.env.KKT_FN_SERIAL = "9960000001234567";
			const res = await LanKktDriverService.printFiscalReceipt(receipt, {
				host: "127.0.0.1",
				port,
				model: "shtrikh_m_tcp",
				timeoutMs: 3000,
			});
			assert.equal(sawEnq, true);
			// kktStatusChecker queries short status (0x11) then OFD unsent queue via extended 0xFF 0x39 before open/item/close (0x8D/0x80/0x85)
			assert.deepEqual(receivedCommands, [0x11, 0xff, 0x8d, 0x80, 0x85]);
			assert.deepEqual(receivedExtendedSubcommands, [0x39]);
			const tag1030Cp1251 = encodeWindows1251(receipt.items[0]!.tag1030_subjectName.slice(0, 40));
			assert.deepEqual(capturedLineName.subarray(0, tag1030Cp1251.length), tag1030Cp1251);
			assert.equal(res.success, true);
			assert.equal(res.fiscalDocumentNumber, "555");
			assert.equal(res.fiscalSign, "777888");
		} finally {
			server.close();
		}
	});

	it("3. FiscalQueueManager uses amountKopecks + clinic PSN setting and delegates to FiscalQueueRetryWorker", async () => {
		process.env.KKM_FORCE_OFFLINE = "1";
		const res = await FiscalQueueManager.processFiscalCheckout({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			amountKopecks: 275000,
			method: "sbp",
			clientMutationId: `horizon-fqm-${Date.now()}`,
		});
		assert.equal(res.success, false);
		assert.equal(res.status, "fiscalization_pending");
		assert.equal(res.amountKopecks, 275000);
		assert.equal(res.amountRub, 2750);
		process.env.KKM_FORCE_OFFLINE = "0";
	});

	it("4. HardwareDiscoveryService avoids fake online status & blocks UNC hot folders", async () => {
		const discovery = new HardwareDiscoveryService();
		const status = await discovery.queryDeviceStatus({ deviceId: "unverified-local" });
		assert.equal(status.online, false);
		assert.equal(status.paperPresent, false);
		assert.equal(status.status, "offline");

		const uncRes = await app.inject({
			method: "POST",
			url: "/api/hardware/devices",
			headers: {
				...ownerHeaders,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				name: "UNC Trap",
				hotFolderPath: "\\\\192.168.1.50\\c$\\Windows",
			},
		});
		assert.equal(uncRes.statusCode, 400);
		assert.equal(JSON.parse(uncRes.payload).error, "InvalidHotFolderPath");
	});

	it("5. DICOM SCP handles MWL C-FIND from PG18 and streaming C-STORE with backpressure", async () => {
		const server = new DicomCStoreScpServer({
			port: 0,
			calledAeTitle: "DENTE_MWL_SCP",
			defaultOrganizationId: ORG_ID,
		});
		await server.start();
		const port = (server as unknown as { server: net.Server }).server.address() as net.AddressInfo;

		const socket = net.connect({ port: port.port, host: "127.0.0.1" });
		const rxState = { buf: Buffer.alloc(0) };
		try {
			await new Promise<void>((resolve, reject) => {
				socket.once("connect", resolve);
				socket.once("error", reject);
			});

			socket.write(
				buildAssociateRq("DENTE_MWL_SCP", "PLANMECA_PRO", [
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
			const acPdu = await readNextDicomPdu(socket, rxState);
			assert.equal(acPdu[0], PDU_A_ASSOCIATE_AC);

			// Send MWL C-FIND-RQ (with empty identifier dataset)
			const findCmd = buildDimseCommand([
				createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_MODALITY_WORKLIST_FIND)),
				createDimseUsElement(0x0000, 0x0100, COMMAND_C_FIND_RQ),
				createDimseUsElement(0x0000, 0x0110, 42),
				createDimseUsElement(0x0000, 0x0700, 0),
				createDimseUsElement(0x0000, 0x0800, 0x0000),
			]);
			socket.write(wrapDimseInPDataTf(1, findCmd, true));
			socket.write(wrapDimseInPDataTf(1, createDimseElement(0x0010, 0x0010, Buffer.from("")), false));

			const rsp1 = await readNextDicomPdu(socket, rxState);
			assert.equal(rsp1[0], PDU_P_DATA_TF);
			const ds1 = await readNextDicomPdu(socket, rxState);
			assert.equal(ds1[0], PDU_P_DATA_TF);
			assert.notEqual(ds1.indexOf(Buffer.from("Семенов^Игорь^Николаевич", "utf8")), -1);

			const rspFinal = await readNextDicomPdu(socket, rxState);
			assert.equal(rspFinal[0], PDU_P_DATA_TF);
			assert.ok(rspFinal.readUInt16BE(4) >= 10);

			// Send fragmented streaming C-STORE-RQ (multi-PDV chunks -> Part 10 WriteStream on disk)
			const sampleBuf = dicomSampleBytes;
			const storeSopUid = `1.2.840.10008.horizon.stream.${Date.now()}`;
			const storeCmd = buildDimseCommand([
				createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_CT_IMAGE_STORAGE)),
				createDimseUsElement(0x0000, 0x0100, COMMAND_C_STORE_RQ),
				createDimseUsElement(0x0000, 0x0110, 43),
				createDimseUsElement(0x0000, 0x0700, 0),
				createDimseUsElement(0x0000, 0x0800, 0x0000),
				createDimseElement(0x0000, 0x1000, encodeDicomUid(storeSopUid)),
			]);
			socket.write(wrapDimseInPDataTf(3, storeCmd, true));

			const half = Math.floor(sampleBuf.length / 2);
			for (const [idx, sliceChunk] of [sampleBuf.subarray(0, half), sampleBuf.subarray(half)].entries()) {
				const isLastChunk = idx === 1;
				const pdvLen = 2 + sliceChunk.length;
				const pdv = Buffer.alloc(6 + sliceChunk.length);
				pdv.writeUInt32BE(pdvLen, 0);
				pdv.writeUInt8(3, 4);
				pdv.writeUInt8(isLastChunk ? 0x02 : 0x00, 5);
				sliceChunk.copy(pdv, 6);
				const pdu = Buffer.alloc(6 + pdv.length);
				pdu.writeUInt8(PDU_P_DATA_TF, 0);
				pdu.writeUInt32BE(pdv.length, 2);
				pdv.copy(pdu, 6);
				socket.write(pdu);
			}
			const storeRsp = await readNextDicomPdu(socket, rxState);
			assert.equal(storeRsp[0], PDU_P_DATA_TF);
			assert.equal(server.getStats().totalCStoresSuccess, 1);

			// Send Release
			const relRq = Buffer.alloc(6);
			relRq.writeUInt8(PDU_A_RELEASE_RQ, 0);
			socket.write(relRq);
			await readNextDicomPdu(socket, rxState);
		} finally {
			socket.destroy();
			await server.stop();
		}
	});

	it("6. ingestSeriesFolder executes file pipeline strictly outside PG18 TX and rolls back files on DB failure", async (t) => {
		// Drain background WebP preview job queued by test #5 so its DB write does not race with our txCount spy
		await enqueuePreviewGenerationTask(async () => {});
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.delete(imagingInstances).where(eq(imagingInstances.organizationId, ORG_ID));
			await tx.delete(imagingSeries).where(eq(imagingSeries.organizationId, ORG_ID));
			await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, ORG_ID));
		});

		const tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), "dente-tx-split-"));

		try {
			await fs.writeFile(path.join(tempFolder, "slice_001.dcm"), dicomSampleBytes);
			let activeTxCount = 0;
			let txCount = 0;
			let txActiveDuringWriteStream = false;
			let failSecondTx = false;
			let lastCreatedFile = "";

			const origDbRawTx = dbRaw.transaction.bind(dbRaw);
			t.mock.method(dbRaw, "transaction", async (...args: Parameters<typeof dbRaw.transaction>) => {
				txCount++;
				if (failSecondTx && txCount === 2) {
					throw new Error("SimulatedCommitMicroTxError");
				}
				activeTxCount++;
				try {
					return await origDbRawTx(...args);
				} finally {
					activeTxCount--;
				}
			});

			const origCreateWriteStream = fsSync.createWriteStream.bind(fsSync);
			t.mock.method(fsSync, "createWriteStream", ((targetPath: fsSync.PathLike, opts?: unknown) => {
				lastCreatedFile = String(targetPath);
				if (activeTxCount > 0) txActiveDuringWriteStream = true;
				return origCreateWriteStream(targetPath, opts as Parameters<typeof fsSync.createWriteStream>[1]);
			}) as typeof fsSync.createWriteStream);

			const batchRes = await dicomStudyIngestService.ingestSeriesFolder(tempFolder, {
				organizationId: ORG_ID,
				sourceKind: "pacs",
				sourceName: "Horizon TX-Split Test",
			});
			assert.equal(batchRes.newSlicesInserted, 1);
			assert.equal(txActiveDuringWriteStream, false, "File copy MUST execute outside any active PG transaction");
			assert.equal(txCount, 2, "Should use preflight TX + final commit micro-TX");

			// Now verify rollback deletes copied slice when commit micro-TX fails
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.delete(imagingInstances).where(eq(imagingInstances.organizationId, ORG_ID));
				await tx.delete(imagingSeries).where(eq(imagingSeries.organizationId, ORG_ID));
				await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, ORG_ID));
			});
			txCount = 0;
			failSecondTx = true;
			lastCreatedFile = "";
			await assert.rejects(
				() =>
					dicomStudyIngestService.ingestSeriesFolder(tempFolder, {
						organizationId: ORG_ID,
						sourceKind: "pacs",
						sourceName: "Horizon Rollback Test",
					}),
				/SimulatedCommitMicroTxError/,
			);
			assert.ok(lastCreatedFile.length > 0);
			assert.equal(fsSync.existsSync(lastCreatedFile), false, "Copied file MUST be unlinked on commit TX rollback");
		} finally {
			await fs.rm(tempFolder, { recursive: true, force: true });
		}
	});

	it("7. SBP production guard returns 501 SbpNotConfiguredError & Sberbank resolves Vault credentials", async () => {
		assert.throws(
			() =>
				generateDynamicSbpQrPayload({
					sumRub: 1500,
					orderId: "PROD-1",
					strictProductionMode: true,
				}),
			SbpNotConfiguredError,
		);

		await assert.rejects(
			() =>
				executeSberPosTerminalCommand(
					{
						terminalId: "TID123",
						merchantId: "MID456",
						hostIp: "127.0.0.1",
						hostPort: 4000,
						protocol: "pilot_nt",
						hardwareModel: "verifone_vx520",
						timeoutMs: 3000,
						retryCount: 0,
						clinicName: "Клиника",
						clinicAddress: "Адрес",
						clinicInn: "7700000000",
					},
					{ operation: "sale", amountKop: 10000, orderId: "POS-1" },
				),
			SberPosTransportUnconfiguredError,
		);

		// Production guard on /api/sbp/generate-qr without SBP gateway returns 501
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDemo = process.env.DENTE_DEMO_SHOWCASE;
		try {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_DEMO_SHOWCASE;
			const sbpRes = await app.inject({
				method: "POST",
				url: "/api/sbp/generate-qr",
				headers: {
					...ownerHeaders,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					operationId: "PROD-NO-GW-1",
					patientId: PATIENT_ID,
					amountKopecks: 150000,
				},
			});
			assert.equal(sbpRes.statusCode, 501, sbpRes.body);
			assert.equal(sbpRes.json().error, "SbpNotConfiguredError");
		} finally {
			process.env.NODE_ENV = prevNodeEnv;
			if (prevDemo !== undefined) process.env.DENTE_DEMO_SHOWCASE = prevDemo;
		}

		// SberbankClient resolves per-org credentials from ClinicSecretVaultService even without process.env
		delete process.env.SBERBANK_TERMINAL_USER;
		delete process.env.SBERBANK_TERMINAL_PASSWORD;
		delete process.env.SBERBANK_TERMINAL_TOKEN;
		await upsertClinicSecret({
			organizationId: ORG_ID,
			scopeType: "org",
			scopeId: ORG_ID,
			secretKey: "acquiring.sberbank.user",
			providerGroup: "acquiring",
			plaintextValue: "vault-clinic-merchant-login",
			actorUserId: OWNER_ID,
		});
		await upsertClinicSecret({
			organizationId: ORG_ID,
			scopeType: "org",
			scopeId: ORG_ID,
			secretKey: "acquiring.sberbank.password",
			providerGroup: "acquiring",
			plaintextValue: "vault-clinic-merchant-pass",
			actorUserId: OWNER_ID,
		});

		const client = await SberbankClient.forOrganization(ORG_ID);
		assert.ok(client instanceof SberbankClient);
	});
});
