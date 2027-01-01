import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import yauzl from "yauzl";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	autoclaveDailyTests,
	autoclaveImportBatches,
	clinics,
	dicomAeRoutes,
	fiscalMarkingChecks,
	fiscalReceiptQueue,
	imagingStudies,
	organizations,
	patients,
	paymentExecutionSagas,
	payments,
	sterilizationLogs,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { registerAllRoutes } from "../../serverModules/routeRegistrar.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { DicomCStoreScpServer, dicomCStoreScpServer, wrapInDicomPart10 } from "../../services/dicom/index.js";
import {
	COMMAND_C_FIND_RQ,
	COMMAND_C_STORE_RQ,
	PDU_A_ASSOCIATE_RQ,
	PDU_A_RELEASE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_CT_IMAGE_STORAGE,
	SOP_CLASS_MODALITY_WORKLIST_FIND,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
} from "../../services/dicom/dicomProtocolConstants.js";
import {
	buildDimseCommand,
	createDimseElement,
	createDimseUsElement,
	encodeDicomUid,
	wrapDimseInPDataTf,
} from "../../services/dicom/cstoreScp/pduParser.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../services/kkt/cloudFiscalProviders.js";
import { evaluateFnOfdWatchdog } from "../../services/kkt/fnOfdWatchdogService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	confirmPaymentSagaTerminal,
	initiatePaymentSaga,
	reconcilePaymentSaga,
} from "../../services/payments/paymentSagaEngine.js";
import { createSbpBankAdapter } from "../../services/sbp/sbpBankAdapters.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "waveH2DeltaH6HardwareBridges";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const CLINIC_A = fixtureUuid(NAMESPACE, 11);
const USER_ADMIN_A = fixtureUuid(NAMESPACE, 21);
const USER_SUPERADMIN_A = fixtureUuid(NAMESPACE, 22);
const PATIENT_A1 = fixtureUuid(NAMESPACE, 31);
const WORKSTATION_A1 = fixtureUuid(NAMESPACE, 41);

const SESSION_A = randomUUID();
const SESSION_SUPER_A = randomUUID();
const TEST_SECRET = "h2delta-h6-hil-pg18-secret-key-0123456789".padEnd(52, "x");

function readJsonRecord(raw: unknown): Record<string, unknown> {
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(raw)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

function readZipEntries(zipBuf: Buffer): Promise<Record<string, string>> {
	return new Promise((resolve, reject) => {
		yauzl.fromBuffer(zipBuf, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err ?? new Error("Invalid zip"));
				return;
			}
			const result: Record<string, string> = {};
			zipfile.on("error", reject);
			zipfile.on("end", () => resolve(result));
			zipfile.on("entry", (entry: yauzl.Entry) => {
				zipfile.openReadStream(entry, (sErr, stream) => {
					if (sErr || !stream) {
						reject(sErr ?? new Error("Zip stream error"));
						return;
					}
					const chunks: Buffer[] = [];
					stream.on("data", (c: Buffer) => chunks.push(c));
					stream.on("end", () => {
						result[entry.fileName] = Buffer.concat(chunks).toString("utf8");
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});
}

function buildAssociateRq(callingAe: string, calledAe: string, sopClassUid: string): Buffer {
	const fixed = Buffer.alloc(68);
	fixed.writeUInt16BE(1, 0);
	fixed.fill(0x20, 4, 36);
	fixed.write(calledAe.slice(0, 16), 4, "ascii");
	fixed.write(callingAe.slice(0, 16), 20, "ascii");

	const appCtx = "1.2.840.10008.3.1.1.1";
	const appBuf = Buffer.alloc(4 + appCtx.length);
	appBuf.writeUInt8(0x10, 0);
	appBuf.writeUInt16BE(appCtx.length, 2);
	appBuf.write(appCtx, 4, "ascii");

	const absBuf = Buffer.alloc(4 + sopClassUid.length);
	absBuf.writeUInt8(0x30, 0);
	absBuf.writeUInt16BE(sopClassUid.length, 2);
	absBuf.write(sopClassUid, 4, "ascii");

	const ts = TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN;
	const tsBuf = Buffer.alloc(4 + ts.length);
	tsBuf.writeUInt8(0x40, 0);
	tsBuf.writeUInt16BE(ts.length, 2);
	tsBuf.write(ts, 4, "ascii");

	const pcInner = Buffer.concat([Buffer.from([1, 0, 0, 0]), absBuf, tsBuf]);
	const pcHdr = Buffer.alloc(4);
	pcHdr.writeUInt8(0x20, 0);
	pcHdr.writeUInt16BE(pcInner.length, 2);

	const body = Buffer.concat([fixed, appBuf, pcHdr, pcInner]);
	const pduHdr = Buffer.alloc(6);
	pduHdr.writeUInt8(PDU_A_ASSOCIATE_RQ, 0);
	pduHdr.writeUInt32BE(body.length, 2);
	return Buffer.concat([pduHdr, body]);
}

function encodeExplicitStrTag(group: number, elem: number, vr: string, text: string): Buffer {
	const raw = Buffer.from(text, "utf8");
	const val = raw.length % 2 !== 0 ? Buffer.concat([raw, Buffer.from([0x20])]) : raw;
	const hdr = Buffer.alloc(8);
	hdr.writeUInt16LE(group, 0);
	hdr.writeUInt16LE(elem, 2);
	hdr.write(vr, 4, 2, "ascii");
	hdr.writeUInt16LE(val.length, 6);
	return Buffer.concat([hdr, val]);
}

function buildMinimalSyntheticDicomPart10(params: {
	readonly studyUid: string;
	readonly seriesUid: string;
	readonly sopUid: string;
	readonly patientName: string;
	readonly patientId: string;
	readonly birthDate: string;
}): Buffer {
	const dataset = Buffer.concat([
		encodeExplicitStrTag(0x0008, 0x0005, "CS", "ISO_IR 192"),
		encodeExplicitStrTag(0x0008, 0x0016, "UI", SOP_CLASS_CT_IMAGE_STORAGE),
		encodeExplicitStrTag(0x0008, 0x0018, "UI", params.sopUid),
		encodeExplicitStrTag(0x0008, 0x0020, "DA", "20261206"),
		encodeExplicitStrTag(0x0008, 0x0060, "CS", "CT"),
		encodeExplicitStrTag(0x0010, 0x0010, "PN", params.patientName),
		encodeExplicitStrTag(0x0010, 0x0020, "LO", params.patientId),
		encodeExplicitStrTag(0x0010, 0x0030, "DA", params.birthDate),
		encodeExplicitStrTag(0x0020, 0x000d, "UI", params.studyUid),
		encodeExplicitStrTag(0x0020, 0x000e, "UI", params.seriesUid),
		encodeExplicitStrTag(0x0028, 0x0030, "DS", "0.20\\0.20"),
		encodeExplicitStrTag(0x0018, 0x0050, "DS", "0.20"),
	]);
	return wrapInDicomPart10(
		dataset,
		SOP_CLASS_CT_IMAGE_STORAGE,
		params.sopUid,
		TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
	);
}

describe(
	"Horizon H2-Delta..H6 Hardware Bridges, Photo QR, Payment Saga & PG18 RLS (HIL-1..9)",
	{ concurrency: 1 },
	() => {
		let app: FastifyInstance;
		let clinicTokenA = "";
		let adminTokenA = "";
		let superadminTokenA = "";
		let needsRlsRoleSwitch = false;
		const originalEnv = { ...process.env };

		before(async () => {
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DENTE_LAN_PROBE_ORIGIN = "https://192.168.10.50:4443";
			process.env.DENTE_CLOUD_RELAY_PUBLIC_ORIGIN = "https://relay.dentecrm.ru";
			resetAuthSecretCacheForTests();
			clearInMemoryIdempotencyCache();

			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_A, name: "Клиника HIL-А", clinicMode: "small_clinic" })
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({ id: CLINIC_A, organizationId: ORG_A, name: "Филиал HIL", timezone: "Europe/Moscow" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values([
						{
							id: USER_ADMIN_A,
							organizationId: ORG_A,
							fullName: "Админ Хилов",
							role: "admin",
							passwordHash: "synthetic-hash-admin",
							currentSessionId: SESSION_A,
							isActive: true,
						},
						{
							id: USER_SUPERADMIN_A,
							organizationId: ORG_A,
							fullName: "Сисадмин Денте",
							role: "superadmin",
							passwordHash: "synthetic-hash-super",
							currentSessionId: SESSION_SUPER_A,
							isActive: true,
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_A1,
						organizationId: ORG_A,
						fullName: "Иванов Сергей Петрович",
						birthDate: "1988-05-14",
						phone: "+79991112233",
					})
					.onConflictDoNothing();
				await tx
					.insert(workstationProfiles)
					.values({
						id: WORKSTATION_A1,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						deviceFingerprint: "fp-hil-ws-a1",
						displayName: "Кабинет 1 КЛКТ",
						platform: "electron_win",
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "Клиника HIL-B", clinicMode: "small_clinic" })
					.onConflictDoNothing();
			});

			clinicTokenA = signToken(
				{ organizationId: ORG_A, clinicName: "Клиника HIL-А", type: "clinic_session" },
				TEST_SECRET,
			);
			adminTokenA = signToken(
				{
					userId: USER_ADMIN_A,
					organizationId: ORG_A,
					role: "admin",
					sessionId: SESSION_A,
					type: "staff_session",
				},
				TEST_SECRET,
			);
			superadminTokenA = signToken(
				{
					userId: USER_SUPERADMIN_A,
					organizationId: ORG_A,
					role: "superadmin",
					sessionId: SESSION_SUPER_A,
					type: "staff_session",
				},
				TEST_SECRET,
			);

			app = await createIdempotentTenantTestApp();
			await registerAllRoutes(app);
			await app.ready();
		});

		after(async () => {
			if (dicomCStoreScpServer.isRunning()) {
				await dicomCStoreScpServer.stop();
			}
			await app.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
			for (const k of Object.keys(process.env)) {
				if (!(k in originalEnv)) delete process.env[k];
			}
			Object.assign(process.env, originalEnv);
			resetAuthSecretCacheForTests();
		});

		function authHeaders(idempotencyKey?: string): Record<string, string> {
			return {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: adminTokenA,
				...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
			};
		}

		it("0. PG18 DDL 0329 FORCE RLS isolates all 4 surviving tables under tx-local unprivileged role", async () => {
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx.insert(dicomAeRoutes).values({
					organizationId: ORG_A,
					calledAeTitle: "DENTE_RLS_AE",
					displayLabel: "RLS Check",
					charsetProfile: "utf8",
					autoBindPolicy: "patient_id_then_name_dob",
				});
				await tx.insert(fiscalMarkingChecks).values({
					organizationId: ORG_A,
					kizSha256: "a".repeat(64),
					reqId: randomUUID(),
					reqTimestamp: BigInt(Date.now()),
					checkMode: "online_cdn",
					isAllowed: true,
					tag1260Json: { fois: "030", number: "1944" },
				});
			});

			const h2Tables = [
				"dicom_ae_routes",
				"fiscal_marking_checks",
				"payment_execution_sagas",
				"autoclave_import_batches",
			] as const;

			const ownCounts = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: h2Tables },
				async (tx) => {
					const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
					const r1 = await tx.select().from(dicomAeRoutes);
					const r2 = await tx.select().from(fiscalMarkingChecks);
					return r1.length + r2.length;
				},
			);
			assert.ok(ownCounts >= 2, "ORG_A must see its own dicom_ae_routes and fiscal_marking_checks rows under FORCE RLS");

			const unscopedCounts = await withTxLocalRlsTesterRole(
				{ tenantId: "", selectTables: h2Tables },
				async (tx) => {
					const r1 = await tx.select().from(dicomAeRoutes);
					const r2 = await tx.select().from(fiscalMarkingChecks);
					return r1.length + r2.length;
				},
			);
			assert.equal(unscopedCounts, 0, "Empty tenant context must see 0 rows across surviving 0329 tables");

			const counts = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_B, selectTables: h2Tables },
				async (tx) => {
					const r1 = await tx.select().from(dicomAeRoutes);
					const r2 = await tx.select().from(fiscalMarkingChecks);
					const r3 = await tx.select().from(paymentExecutionSagas);
					const r4 = await tx.select().from(autoclaveImportBatches);
					return r1.length + r2.length + r3.length + r4.length;
				},
			);
			assert.equal(counts, 0, "ORG_B under tx-local RLS role must see 0 rows of ORG_A across all surviving 0329 tables");
		});

		it("HIL-1 & HIL-9b: VirtualAtolDto10Server prevents duplicate fiscal receipts via deterministic external_request_id + detects critical 30d FN/OFD lock", async () => {
			let postCount = 0;
			let shouldDropFirstResponse = true;
			const printedStore = new Map<string, Record<string, unknown>>();
			const staleFirstUnsent = new Date(Date.now() - 22 * 24 * 60 * 60 * 1000).toISOString();

			const atolServer = http.createServer((req, res) => {
				const url = req.url || "/";
				if (req.method === "GET" && url.startsWith("/api/v2/requests/")) {
					const uuid = decodeURIComponent(url.replace("/api/v2/requests/", ""));
					const saved = printedStore.get(uuid);
					if (!saved) {
						res.writeHead(404);
						res.end();
						return;
					}
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify(saved));
					return;
				}
				if (req.method === "POST" && url === "/api/v2/requests") {
					const chunks: Buffer[] = [];
					req.on("data", (c: Buffer) => chunks.push(c));
					req.on("end", () => {
						const raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
						const body = readJsonRecord(raw);
						// ATOL DTO 10 Web Server API v2 (`POST /api/v2/requests`) requires `request` to be an array: https://integration.atol.ru/
						assert.equal(Array.isArray(body.request), true, "ATOL POST /api/v2/requests must send request as an array");
						const reqObj = readJsonRecord(Array.isArray(body.request) ? body.request[0] : body.request);
						const reqType = String(reqObj.type || "");
						if (reqType === "getDeviceStatus") {
							res.writeHead(200, { "Content-Type": "application/json" });
							res.end(JSON.stringify({ results: [{ status: "ready", errorCode: 0, deviceInfo: { paperPresent: true, coverClosed: true, modelName: "АТОЛ 30Ф" }, fnInfo: { fnPresent: true, fiscalized: true, fnNumber: "9960440302145896" } }] }));
							return;
						}
						if (reqType === "ofdExchangeStatus") {
							res.writeHead(200, { "Content-Type": "application/json" });
							res.end(JSON.stringify({ results: [{ status: "ready", statusObj: {}, notSentCount: 14, notSentFirstDocDateTime: staleFirstUnsent }] }));
							return;
						}
						if (reqType === "getShiftStatus") {
							res.writeHead(200, { "Content-Type": "application/json" });
							res.end(JSON.stringify({ results: [{ status: "ready", shiftOpenedAt: new Date().toISOString() }] }));
							return;
						}
						postCount += 1;
						const reqUuid = String(body.uuid || "");
						const resultObj = {
							results: [
								{
									status: "ready",
									errorCode: 0,
									fiscalParams: {
										fiscalDocumentNumber: 1000 + postCount,
										fiscalDocumentSign: 880000 + postCount,
										fnNumber: "9960440302145896",
									},
								},
							],
						};
						printedStore.set(reqUuid, resultObj);
						if (shouldDropFirstResponse) {
							shouldDropFirstResponse = false;
							res.writeHead(502);
							res.end("Transient drop after FN write");
							return;
						}
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify(resultObj));
					});
					return;
				}
				res.writeHead(404);
				res.end();
			});

			await new Promise<void>((r) => atolServer.listen(0, "127.0.0.1", r));
			try {
				const addr = atolServer.address();
				const port = typeof addr === "object" && addr ? addr.port : 0;
				const cfg = { host: "127.0.0.1", port, model: "atol_web_server" as const, timeoutMs: 3000 };

				// Verify HIL-9b 30-day FN/OFD monitor
				const devStatus = await LanKktDriverService.checkDeviceStatus(cfg);
				assert.equal(devStatus.online, true);
				assert.equal(devStatus.ofdNotSentCount, 14);
				assert.equal(devStatus.ofdAlertTier, "critical_fn_lock_imminent");

				const wd = evaluateFnOfdWatchdog({
					ofdNotSentCount: 14,
					ofdFirstUnsentAt: staleFirstUnsent,
				});
				assert.equal(wd.ofdAlertTier, "critical_fn_lock_imminent");
				assert.ok((wd.daysUntilFnOfdBlock ?? 99) <= 9);

				// Create fiscalQueue item, fail 1st try after FN fiscalized, retry -> GET finds receipt, postCount stays 1!
				const payload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: PATIENT_A1,
					payerType: "individual",
					operationType: "income",
					taxationSystem: "usn_income",
					cashierFullName: "Админ Хилов",
					cashKopecks: 150000,
					electronicCardKopecks: 0,
					sbpKopecks: 0,
					prepaidKopecks: 0,
					creditKopecks: 0,
					totalKopecks: 150000,
					taxDeductionSummaryCode: "code_1_standard",
					isCorrection: false,
					addendumConfirmed: false,
					items: [
						{
							name: "Профгигиена",
							priceKopecks: 150000,
							quantity: 1,
							amountKopecks: 150000,
							method: "full_payment",
							subject: "service",
							vatRate: "vat_none",
							measure: "piece",
							taxDeductionCode: "code_1_standard",
							medicalServiceCode804n: "A16.07.051",
							isUpsell: false,
							requiresAddendum: false,
							addendumConfirmed: false,
						},
					],
				});
				const qItem = await withTenantWriteCtx(ORG_A, async (tx) => {
					const [row] = await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId: ORG_A,
							receiptType: "sell",
							status: "pending_print",
							payloadJson: payload,
						})
						.returning();
					return row;
				});
				assert.ok(qItem);

				const firstTry = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_A, qItem.id, cfg);
				assert.equal(firstTry.success, false);
				const secondTry = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_A, qItem.id, cfg);
				assert.equal(secondTry.success, true);
				assert.equal(secondTry.status, "printed");
				assert.equal(postCount, 1, "ATOL POST must execute exactly once despite retry after network drop");
			} finally {
				await new Promise<void>((r) => atolServer.close(() => r()));
			}
		});

		it("HIL-2: VirtualShtrikhTcpServer verifies ENQ/NAK/ACK, LRC checksum, FFD 1.2 TLV 0xFF4D/0xFF46/0xFF45 & 0xFF39 OFD status", async () => {
			const seenSubCmds: number[] = [];
			const shtrikhServer = net.createServer((socket) => {
				let rx = Buffer.alloc(0);
				socket.on("data", (chunk: Buffer) => {
					rx = Buffer.concat([rx, chunk]);
					while (rx.length > 0) {
						if (rx[0] === 0x05) {
							rx = rx.subarray(1);
							socket.write(Buffer.from([0x15])); // NAK ready to receive
							continue;
						}
						if (rx[0] === 0x06) {
							rx = rx.subarray(1);
							continue;
						}
						if (rx[0] === 0x02) {
							if (rx.length < 3) break;
							const len = rx[1] ?? 0;
							if (rx.length < len + 3) break;
							const frame = rx.subarray(0, len + 3);
							rx = rx.subarray(len + 3);
							let lrc = 0;
							for (let i = 1; i < frame.length - 1; i += 1) lrc ^= frame[i] ?? 0;
							assert.equal(lrc, frame[frame.length - 1], "Invalid Shtrikh LRC checksum");

							const cmd = frame[2] ?? 0;
							const subCmd = cmd === 0xff ? (frame[7] ?? 0) : cmd;
							seenSubCmds.push(subCmd);

							const respBody = Buffer.alloc(14, 0);
							respBody[0] = cmd;
							respBody[1] = 0x00; // errorCode 0 OK
							if (cmd === 0x85 || subCmd === 0x45) {
								respBody.writeUInt32LE(4455, 3);
								respBody.writeUInt32LE(998877, 7);
							} else if (subCmd === 0x39) {
								respBody.writeUInt16LE(3, 2); // 3 unsent docs
							}
							const respHdr = Buffer.concat([Buffer.from([0x02, respBody.length]), respBody]);
							let outLrc = 0;
							for (let i = 1; i < respHdr.length; i += 1) outLrc ^= respHdr[i] ?? 0;
							socket.write(Buffer.concat([Buffer.from([0x06]), respHdr, Buffer.from([outLrc])]));
							continue;
						}
						rx = rx.subarray(1);
					}
				});
			});

			await new Promise<void>((r) => shtrikhServer.listen(0, "127.0.0.1", r));
			const prevFnEnv = process.env.KKT_FN_SERIAL;
			process.env.KKT_FN_SERIAL = "9960440302145896";
			try {
				const addr = shtrikhServer.address();
				const port = typeof addr === "object" && addr ? addr.port : 0;
				const cfg = {
					host: "127.0.0.1",
					port,
					model: "shtrikh_m_tcp" as const,
					timeoutMs: 3000,
					useShtrikhFfd12Tlv: true,
				};
				const st = await LanKktDriverService.checkDeviceStatus(cfg);
				assert.equal(st.online, true);
				assert.equal(st.ofdNotSentCount, 3);

				const receipt = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: PATIENT_A1,
					payerType: "individual",
					operationType: "income",
					taxationSystem: "usn_income",
					cashierFullName: "Админ",
					cashKopecks: 0,
					electronicCardKopecks: 200000,
					sbpKopecks: 0,
					prepaidKopecks: 0,
					creditKopecks: 0,
					totalKopecks: 200000,
					taxDeductionSummaryCode: "code_1_standard",
					isCorrection: false,
					addendumConfirmed: false,
					items: [
						{
							name: "Капа отбеливающая",
							priceKopecks: 200000,
							quantity: 1,
							amountKopecks: 200000,
							method: "full_payment",
							subject: "goods_with_marking",
							vatRate: "vat_none",
							measure: "piece",
							taxDeductionCode: "code_1_standard",
							medicalServiceCode804n: "A16.07.001",
							markingCode: "010460123456789021SER123\x1d91EE06\x1d92TAIL9999",
							isUpsell: false,
							requiresAddendum: false,
							addendumConfirmed: false,
						},
					],
				});
				const printRes = await LanKktDriverService.printFiscalReceipt(receipt, cfg);
				assert.equal(printRes.success, true);
				assert.ok(seenSubCmds.includes(0x4d), "Expected Shtrikh FFD 1.2 0xFF 0x4D command");
				assert.ok(seenSubCmds.includes(0x45), "Expected Shtrikh FFD 1.2 0xFF 0x45 close command");
				assert.ok(seenSubCmds.includes(0x39), "Expected Shtrikh 0xFF 0x39 OFD poll");
			} finally {
				if (prevFnEnv === undefined) {
					delete process.env.KKT_FN_SERIAL;
				} else {
					process.env.KKT_FN_SERIAL = prevFnEnv;
				}
				await new Promise<void>((r) => shtrikhServer.close(() => r()));
			}
		});

		it("HIL-3: Cloud KKT (ATOL Online v5 + KkmServer) & CRPT /api/fiscal/marking/validate CDN -> Local Module fallback + Tag 1260", async () => {
			let cdnHits = 0;
			let localHits = 0;
			const crptAndCloudServer = http.createServer((req, res) => {
				const url = req.url || "/";
				const chunks: Buffer[] = [];
				req.on("data", (c: Buffer) => chunks.push(c));
				req.on("end", () => {
					if (url === "/cdn/codes/check") {
						cdnHits += 1;
						// 1st call succeeds, 2nd call stalls > timeout to force local module fallback
						if (cdnHits === 2) {
							setTimeout(() => {
								if (!res.writableEnded) {
									res.writeHead(504);
									res.end();
								}
							}, 800);
							return;
						}
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(
							JSON.stringify({
								reqId: "crpt-req-1",
								reqTimestamp: 1733520000000,
								inst: "cdn01",
								ver: "1",
								// Official CRPT True API /codes/check fields (PP RF 1944): realizable & utilised required
								codes: [{ cis: "VALID_CODE", valid: true, verified: true, found: true, realizable: true, utilised: true, isBlocked: false, sold: false }],
							}),
						);
						return;
					}
					if (url === "/local/cis/check") {
						localHits += 1;
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(
							JSON.stringify({
								reqId: "local-req-2",
								reqTimestamp: 1733520001000,
								codes: [{ cis: "BLOCKED_CODE", valid: true, verified: true, found: true, realizable: true, utilised: true, isBlocked: true, sold: true, errorMessage: "Уже продан" }],
							}),
						);
						return;
					}
					if (url.startsWith("/possystem/v5/grp1/report/")) {
						res.writeHead(404);
						res.end();
						return;
					}
					if (url === "/possystem/v5/grp1/sell") {
						const atolBody = readJsonRecord(JSON.parse(Buffer.concat(chunks).toString("utf8")));
						const atolReceipt = readJsonRecord(atolBody.receipt);
						const atolCompany = readJsonRecord(atolReceipt.company);
						assert.equal(atolCompany.email, "kkt@hil-clinic.ru");
						assert.equal(atolCompany.payment_address, "https://hil-clinic.ru");
						assert.equal(atolCompany.sno, "usn_income");
						assert.equal(JSON.stringify(atolBody).includes("clinic.local"), false);
						assert.equal(JSON.stringify(atolBody).includes("local.ru"), false);
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(
							JSON.stringify({
								status: "done",
								payload: {
									fiscal_document_number: 505,
									fiscal_document_attribute: 606060,
									fn_number: "9999000011112222",
								},
							}),
						);
						return;
					}
					if (url === "/Execute") {
						// kkmserver.ru RegisterCheck Tax uses percentages (-1 = no VAT, NOT FFD tag 1199 code 6)
						const parsedKkm = readJsonRecord(JSON.parse(Buffer.concat(chunks).toString("utf8")));
						const strs = Array.isArray(parsedKkm.CheckStrings) ? parsedKkm.CheckStrings : [];
						const firstReg = readJsonRecord(readJsonRecord(strs[0]).Register);
						assert.equal(firstReg.Tax, -1, "kkmserver Tax must be -1 for no VAT per https://kkmserver.ru/");
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ Status: 0, CheckNumber: 881, FiscalSign: "334455", FNNumber: "9960000011223344" }));
						return;
					}
					res.writeHead(404);
					res.end();
				});
			});

			await new Promise<void>((r) => crptAndCloudServer.listen(0, "127.0.0.1", r));
			try {
				const addr = crptAndCloudServer.address();
				const port = typeof addr === "object" && addr ? addr.port : 0;
				process.env.DENTE_CRPT_CDN_URL = `http://127.0.0.1:${port}/cdn/codes/check`;
				process.env.DENTE_CRPT_LOCAL_MODULE_URL = `http://127.0.0.1:${port}/local/cis/check`;

				// 1. Valid CDN check -> allowed + tag 1260 + DB row
				const okRes = await app.inject({
					method: "POST",
					url: "/api/fiscal/marking/validate",
					headers: authHeaders(randomUUID()),
					payload: { codes: ["VALID_CODE"], timeoutMs: 300 },
				});
				assert.equal(okRes.statusCode, 200);
				const okBody = readJsonRecord(JSON.parse(okRes.payload));
				assert.equal(okBody.allAllowed, true);

				// 2. CDN timeout -> fallback to local_module -> blocked code rejected
				const fallbackRes = await app.inject({
					method: "POST",
					url: "/api/fiscal/marking/validate",
					headers: authHeaders(randomUUID()),
					payload: { codes: ["BLOCKED_CODE"], timeoutMs: 250 },
				});
				assert.equal(fallbackRes.statusCode, 200);
				const fbBody = readJsonRecord(JSON.parse(fallbackRes.payload));
				assert.equal(fbBody.allAllowed, false);
				assert.equal(localHits, 1, "CRPT timeout must trigger local module fallback");

				// 3. ATOL Online v5 + KkmServer dispatch
				const receipt = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: PATIENT_A1,
					payerType: "individual",
					customerContact: "patient@hil-clinic.ru",
					operationType: "income",
					taxationSystem: "usn_income",
					cashierFullName: "Админ",
					cashKopecks: 100000,
					electronicCardKopecks: 0,
					sbpKopecks: 0,
					prepaidKopecks: 0,
					creditKopecks: 0,
					totalKopecks: 100000,
					taxDeductionSummaryCode: "code_1_standard",
					isCorrection: false,
					addendumConfirmed: false,
					items: [
						{
							name: "Пломба",
							priceKopecks: 100000,
							quantity: 1,
							amountKopecks: 100000,
							method: "full_payment",
							subject: "service",
							vatRate: "vat_none",
							measure: "piece",
							taxDeductionCode: "code_1_standard",
							medicalServiceCode804n: "A16.07.002",
							isUpsell: false,
							requiresAddendum: false,
							addendumConfirmed: false,
						},
					],
				});
				const atolCloud = await dispatchCloudOrMiddlewareReceipt(receipt, {
					provider: "atol_online_v5",
					baseUrl: `http://127.0.0.1:${port}`,
					groupCode: "grp1",
					companyInn: "7707083893",
					companyEmail: "kkt@hil-clinic.ru",
					paymentAddress: "https://hil-clinic.ru",
					externalRequestId: randomUUID(),
					allowTestLoopback: true,
				});
				assert.equal(atolCloud.success, true);
				assert.equal(atolCloud.fiscalDocumentNumber, "505");

				const missingEmail = await dispatchCloudOrMiddlewareReceipt(receipt, {
					provider: "atol_online_v5",
					baseUrl: `http://127.0.0.1:${port}`,
					groupCode: "grp1",
					companyInn: "7707083893",
					paymentAddress: "https://hil-clinic.ru",
					externalRequestId: randomUUID(),
					allowTestLoopback: true,
				});
				assert.equal(missingEmail.success, false);
				assert.equal(missingEmail.errorCode, "ATOL_ONLINE_MISSING_COMPANY_EMAIL");

				const kkmRes = await dispatchCloudOrMiddlewareReceipt(receipt, {
					provider: "kkm_server",
					baseUrl: `http://127.0.0.1:${port}`,
					companyInn: "7707083893",
					externalRequestId: randomUUID(),
					allowTestLoopback: true,
				});
				assert.equal(kkmRes.success, true);
				assert.equal(kkmRes.fiscalDocumentNumber, "881");
			} finally {
				await new Promise<void>((r) => crptAndCloudServer.close(() => r()));
			}
		});

		it("HIL-4 & HIL-5: VirtualSbpBankServer (T-Bank SHA-256 + C2B refund) & Crash-Safe Payment Saga recovery", async () => {
			let sbpPolls = 0;
			const sbpServer = http.createServer((req, res) => {
				const url = req.url || "/";
				const chunks: Buffer[] = [];
				req.on("data", (c: Buffer) => chunks.push(c));
				req.on("end", () => {
					const raw = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
					const body = readJsonRecord(raw);
					if (url === "/v2/Init") {
						assert.equal(typeof body.Token, "string");
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ Success: true, PaymentId: "TB-PAY-900" }));
						return;
					}
					if (url === "/v2/GetQr") {
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ Success: true, Data: "https://qr.nspk.ru/AS1000", RequestKey: "QRC-900" }));
						return;
					}
					if (url === "/v2/GetState") {
						sbpPolls += 1;
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(
							JSON.stringify({
								Success: true,
								Status: sbpPolls >= 2 ? "CONFIRMED" : "NEW",
								Amount: 350000,
								PaymentId: "TB-PAY-900",
							}),
						);
						return;
					}
					if (url === "/v2/Cancel") {
						res.writeHead(200, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ Success: true, PaymentId: "TB-REF-900" }));
						return;
					}
					res.writeHead(404);
					res.end();
				});
			});

			await new Promise<void>((r) => sbpServer.listen(0, "127.0.0.1", r));
			try {
				const addr = sbpServer.address();
				const port = typeof addr === "object" && addr ? addr.port : 0;
				const tbank = createSbpBankAdapter({
					provider: "tbank",
					baseUrl: `http://127.0.0.1:${port}`,
					terminalKey: "TERM_TEST",
					secretPassword: "SEC_PASSWORD",
				});
				const issued = await tbank.createDynamicQr({
					organizationId: ORG_A,
					orderId: "ORD-900",
					amountKopecks: 350000,
					purpose: "Лечение кариеса",
					idempotencyKey: randomUUID(),
				});
				assert.equal(issued.qrPayload, "https://qr.nspk.ru/AS1000");

				const p1 = await tbank.pollStatus({
					organizationId: ORG_A,
					qrcId: issued.qrcId,
					providerOrderId: issued.providerOrderId,
				});
				assert.equal(p1.status, "pending");
				const p2 = await tbank.pollStatus({
					organizationId: ORG_A,
					qrcId: issued.qrcId,
					providerOrderId: issued.providerOrderId,
				});
				assert.equal(p2.status, "paid");
				const ref = await tbank.createRefund({
					organizationId: ORG_A,
					qrcId: issued.qrcId,
					providerOrderId: issued.providerOrderId,
					originalTrxId: p2.providerTrxId ?? "TB-PAY-900",
					refundAmountKopecks: 350000,
					idempotencyKey: randomUUID(),
				});
				assert.equal(ref.status, "completed");

				// Payment Saga crash recovery test across API routes + engine
				const clientMutId = `saga-${randomUUID()}`;
				const initRes = await app.inject({
					method: "POST",
					url: "/api/payments/sagas/initiate",
					headers: authHeaders(randomUUID()),
					payload: {
						patientId: PATIENT_A1,
						workstationId: WORKSTATION_A1,
						clientMutationId: clientMutId,
						operationKind: "sale",
						paymentChannel: "pos_sb_pilot",
						amountKopecks: 350000,
					},
				});
				assert.equal(initRes.statusCode, 200);
				const initJson = readJsonRecord(JSON.parse(initRes.payload));
				const sagaObj = readJsonRecord(initJson.saga);
				const sagaId = String(sagaObj.id);
				assert.equal(sagaObj.state, "TERMINAL_PENDING");

				// Simulate power crash while TERMINAL_PENDING -> reconcile discovers approved terminal slip -> offline KKT -> FISCAL_DEFERRED
				const rec1 = await reconcilePaymentSaga(ORG_A, sagaId, {
					kktConfig: { host: "127.0.0.1", port: 1, model: "atol_web_server", timeoutMs: 200 },
					terminalProbeFn: async () => ({
						status: "approved",
						rrn: "554433221100",
						authCode: "A12345",
						cardMask: "4276****8899",
					}),
				});
				assert.equal(rec1.state, "FISCAL_DEFERRED");
				assert.ok(rec1.paymentId);
				assert.ok(rec1.fiscalQueueId);

				// Second reconcile when KKT returns (emulator) -> COMPLETED with ZERO duplicate payments/receipts
				const rec2 = await reconcilePaymentSaga(ORG_A, sagaId, {
					kktConfig: { host: "127.0.0.1", port: 0, model: "emulator" },
				});
				assert.equal(rec2.state, "COMPLETED");

				const payRows = await withFixtureTenant(ORG_A, async (tx) =>
					tx
						.select()
						.from(payments)
						.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, clientMutId))),
				);
				assert.equal(payRows.length, 1, "Saga recovery must create exactly 1 payment row");
			} finally {
				await new Promise<void>((r) => sbpServer.close(() => r()));
			}
		});

		it("HIL-6: VirtualDicomScuClient routes dicom_ae_routes (ISO_IR 144 & C-STORE) and builds off-TX WebP previews", async () => {
			// 1. Register AE route via API
			const putAe = await app.inject({
				method: "PUT",
				url: "/api/radiology/dicom/ae-routes",
				headers: authHeaders(randomUUID()),
				payload: {
					routes: [
						{
							clinicId: CLINIC_A,
							defaultWorkstationId: WORKSTATION_A1,
							calledAeTitle: "CBCT_CAB2",
							callingAeTitle: "VATECH_SCU",
							displayLabel: "Кабинет 2 Vatech",
							charsetProfile: "cyrillic_iso",
							autoBindPolicy: "patient_id_then_name_dob",
							isActive: true,
						},
					],
				},
			});
			assert.equal(putAe.statusCode, 200);

			const localScp = new DicomCStoreScpServer({
				port: 0,
				calledAeTitle: "DENTE_PACS",
				defaultOrganizationId: ORG_A,
			});
			await localScp.start(0);
			const scpPort = localScp.getPort();

			const studyUid = `1.2.826.0.1.3680043.${Date.now()}.100`;
			const seriesUid = `${studyUid}.1`;
			const sopUid = `${seriesUid}.1`;
			const dcmBuf = buildMinimalSyntheticDicomPart10({
				studyUid,
				seriesUid,
				sopUid,
				patientName: "Иванов^Сергей^Петрович",
				patientId: PATIENT_A1,
				birthDate: "19880514",
			});

			// Send C-STORE over TCP using CBCT_CAB2 as Called AE
			await new Promise<void>((resolve, reject) => {
				const sock = net.connect(scpPort, "127.0.0.1", () => {
					sock.write(buildAssociateRq("VATECH_SCU", "CBCT_CAB2", SOP_CLASS_CT_IMAGE_STORAGE));
				});
				let phase = 0;
				let rx = Buffer.alloc(0);
				sock.on("data", (chunk: Buffer) => {
					rx = Buffer.concat([rx, chunk]);
					if (phase === 0 && rx.length >= 6 && rx[0] === 0x02) {
						const len = 6 + rx.readUInt32BE(2);
						if (rx.length >= len) {
							rx = rx.subarray(len);
							phase = 1;
							const cmd = buildDimseCommand([
								createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_CT_IMAGE_STORAGE)),
								createDimseUsElement(0x0000, 0x0100, COMMAND_C_STORE_RQ),
								createDimseUsElement(0x0000, 0x0110, 1),
								createDimseUsElement(0x0000, 0x0700, 0),
								createDimseUsElement(0x0000, 0x0800, 0x0000),
								createDimseElement(0x0000, 0x1000, encodeDicomUid(sopUid)),
							]);
							sock.write(wrapDimseInPDataTf(1, cmd, true));
							sock.write(wrapDimseInPDataTf(1, dcmBuf, false));
						}
					} else if (phase === 1 && rx.length >= 6 && rx[0] === PDU_P_DATA_TF) {
						const rel = Buffer.alloc(6);
						rel.writeUInt8(PDU_A_RELEASE_RQ, 0);
						sock.write(rel);
						sock.end();
						resolve();
					}
				});
				sock.on("error", reject);
			});

			// Wait briefly for queued off-TX WebP preview job to finish writing thumb.webp / view.webp
			let storedStudy: typeof imagingStudies.$inferSelect | null = null;
			for (let attempt = 0; attempt < 25; attempt += 1) {
				const rows = await withFixtureTenant(ORG_A, async (tx) =>
					tx
						.select()
						.from(imagingStudies)
						.where(and(eq(imagingStudies.organizationId, ORG_A), eq(imagingStudies.studyInstanceUid, studyUid))),
				);
				if (rows[0]?.previewThumbPath) {
					storedStudy = rows[0];
					break;
				}
				await new Promise((r) => setTimeout(r, 40));
			}
			assert.ok(storedStudy?.previewThumbPath, "Study WebP previewThumbPath must be generated off-TX");
			assert.ok(storedStudy?.previewViewPath, "Study WebP previewViewPath must be generated off-TX");
			await localScp.stop();
		});

		it("HIL-7: Autoclave Melag/W&H idempotent import & anonymized /api/system/support-bundle", async () => {
			const melagLog = [
				"Vendor: Melag Vacuklav 41B+",
				"Serial No: MV41-998877",
				"Cycle: 42",
				"Program: Universal-B 134",
				"Temperature: 134.5",
				"Pressure: 2.15",
				"Hold: 5",
				"Date: 06.12.2026 10:15",
				"Result: OK",
				"Cycle: 43",
				"Program: Bowie-Dick Test",
				"Temperature: 134.0",
				"Pressure: 2.10",
				"Hold: 3.5",
				"Date: 06.12.2026 11:00",
				"Result: OK",
			].join("\r\n");

			const reqBody = {
				vendor: "melag",
				sourceFileName: "MELAview_42_43.pro",
				contentBase64: Buffer.from(melagLog, "utf8").toString("base64"),
			};
			const r1 = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization/autoclave-import",
				headers: authHeaders(randomUUID()),
				payload: reqBody,
			});
			assert.equal(r1.statusCode, 200, r1.payload);
			const j1 = readJsonRecord(JSON.parse(r1.payload));
			assert.equal(j1.deduplicated, false);
			assert.equal(j1.importedCyclesCount, 1);
			assert.equal(j1.importedTestsCount, 1);

			// Repeat upload -> deduplicated = true, 0 duplicate rows!
			const r2 = await app.inject({
				method: "POST",
				url: "/api/sanpin/sterilization/autoclave-import",
				headers: authHeaders(randomUUID()),
				payload: reqBody,
			});
			assert.equal(r2.statusCode, 200);
			const j2 = readJsonRecord(JSON.parse(r2.payload));
			assert.equal(j2.deduplicated, true);

			const logsCount = await withFixtureTenant(ORG_A, async (tx) =>
				(await tx.select().from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_A))).length,
			);
			const testsCount = await withFixtureTenant(ORG_A, async (tx) =>
				(await tx.select().from(autoclaveDailyTests).where(eq(autoclaveDailyTests.organizationId, ORG_A))).length,
			);
			assert.equal(logsCount, 1);
			assert.equal(testsCount, 1);

			// Non-IT admin must get 403 on support-bundle; superadmin gets anonymized ZIP
			const forbiddenBundle = await app.inject({
				method: "POST",
				url: "/api/system/support-bundle",
				headers: authHeaders(randomUUID()),
			});
			assert.equal(forbiddenBundle.statusCode, 403);

			const bundleRes = await app.inject({
				method: "POST",
				url: "/api/system/support-bundle",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: superadminTokenA,
					"idempotency-key": randomUUID(),
				},
			});
			assert.equal(bundleRes.statusCode, 200, bundleRes.payload);
			const zipEntries = await readZipEntries(bundleRes.rawPayload);
			assert.ok("manifest.json" in zipEntries);
			const allText = Object.values(zipEntries).join("\n");
			assert.equal(allText.includes(TEST_SECRET), false);
			assert.equal(allText.includes("+79991112233"), false);
			assert.equal(allText.includes("Иванов"), false);

			// Also verify POST /api/hardware/self-heal updates workstation_profiles.last_self_heal_at
			const healRes = await app.inject({
				method: "POST",
				url: "/api/hardware/self-heal",
				headers: authHeaders(randomUUID()),
				payload: {
					actions: ["rebind_usb_com", "repair_lan_firewall", "restart_dicom_scp"],
					workstationId: WORKSTATION_A1,
				},
			});
			assert.equal(healRes.statusCode, 200, healRes.payload);
			const healJson = readJsonRecord(JSON.parse(healRes.payload));
			assert.ok(Array.isArray(healJson.outcomes) && healJson.outcomes.length === 3);
		});

		it("HIL-8: ExternalCtFlashSecurityHarness skips .exe/autorun.inf (0 exec), warns on wrong patient, imports valid DICOMDIR/DICM", async () => {
			const flashDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-flash-hil8-"));
			try {
				await fs.writeFile(path.join(flashDir, "RomexisViewer.exe"), "MZ_BAD");
				await fs.writeFile(path.join(flashDir, "autorun.inf"), "[autorun]\nopen=RomexisViewer.exe");
				await fs.writeFile(
					path.join(flashDir, "DICOMDIR"),
					Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii")]),
				);

				const extStudyUid = `1.2.826.0.1.3680043.${Date.now()}.200`;
				const extSeriesUid = `${extStudyUid}.1`;
				const sliceBuf = buildMinimalSyntheticDicomPart10({
					studyUid: extStudyUid,
					seriesUid: extSeriesUid,
					sopUid: `${extSeriesUid}.1`,
					patientName: "Чужой^Пациент^Олегович",
					patientId: "EXT-999",
					birthDate: "19950101",
				});
				await fs.writeFile(path.join(flashDir, "ct_001.dcm"), sliceBuf);

				const scanRes = await app.inject({
					method: "POST",
					url: "/api/radiology/external-media/scan",
					headers: authHeaders(randomUUID()),
					payload: { rootPath: flashDir, patientId: PATIENT_A1 },
				});
				assert.equal(scanRes.statusCode, 200, scanRes.payload);
				const scanJson = readJsonRecord(JSON.parse(scanRes.payload));
				assert.equal(scanJson.hasDicomDir, true);
				assert.equal(scanJson.skippedExecutableFilesCount, 2);
				assert.ok(typeof scanJson.patientMismatchWarning === "string");

				// Without confirmMismatch -> 409 warning!
				const blockedImport = await app.inject({
					method: "POST",
					url: "/api/radiology/external-media/import",
					headers: authHeaders(randomUUID()),
					payload: { rootPath: flashDir, patientId: PATIENT_A1 },
				});
				assert.equal(blockedImport.statusCode, 409);

				// With confirmMismatch: true -> imports cleanly with WebP preview
				const okImport = await app.inject({
					method: "POST",
					url: "/api/radiology/external-media/import",
					headers: authHeaders(randomUUID()),
					payload: { rootPath: flashDir, patientId: PATIENT_A1, confirmMismatch: true },
				});
				assert.equal(okImport.statusCode, 200);
				const impJson = readJsonRecord(JSON.parse(okImport.payload));
				assert.equal(impJson.importedInstancesCount, 1);
				assert.ok(impJson.previewThumbPath);
			} finally {
				await fs.rm(flashDir, { recursive: true, force: true });
			}
		});

		it("HIL-9a: Dual-Mode Photo Bridge (signed LAN QR, transport-info, presign-put, EXIF strip & 0x1D DataMatrix)", async () => {
			const sessRes = await app.inject({
				method: "POST",
				url: "/api/photo-bridge/session",
				headers: authHeaders(randomUUID()),
				payload: { patientId: PATIENT_A1, presetId: "ortho_12" },
			});
			assert.equal(sessRes.statusCode, 201);
			const sessJson = readJsonRecord(JSON.parse(sessRes.payload));
			const token = String(sessJson.token);
			assert.equal(sessJson.lanProbeOrigin, "https://192.168.10.50:4443");
			assert.match(String(sessJson.qrPayloadUrl), /sig=[0-9a-f]{64}/);
			assert.equal(String(sessJson.qrPayloadUrl).includes("127.0.0.1"), false);

			const qrUrl = new URL(String(sessJson.qrPayloadUrl).replace("/#photo-bridge?", "/info?"));
			const lanParam = qrUrl.searchParams.get("lan") || "";
			const sigParam = qrUrl.searchParams.get("sig") || "";

			const infoRes = await app.inject({
				method: "GET",
				url: `/api/photo-bridge/transport-info?token=${encodeURIComponent(token)}&lan=${encodeURIComponent(lanParam)}&sig=${encodeURIComponent(sigParam)}`,
			});
			assert.equal(infoRes.statusCode, 200, infoRes.payload);
			const infoJson = readJsonRecord(JSON.parse(infoRes.payload));
			assert.equal(infoJson.lanHttpsAvailable, true);
			assert.equal(infoJson.raceCheckTimeoutMs, 600);

			// Presign PUT contract
			const presignRes = await app.inject({
				method: "POST",
				url: "/api/photo-bridge/presign-put",
				headers: { "idempotency-key": randomUUID() },
				payload: {
					sessionToken: token,
					contentType: "image/jpeg",
					sizeBytes: 12000,
					sha256Hex: "b".repeat(64),
					fileName: "smile.jpg",
				},
			});
			assert.equal(presignRes.statusCode, 200, presignRes.payload);
			const presignJson = readJsonRecord(JSON.parse(presignRes.payload));
			assert.equal(presignJson.requiredSha256Hex, "b".repeat(64));

			// DataMatrix barcode with GS 0x1D preserved verbatim
			const dmCode = "010460123456789021XYZ99\x1d91EE06\x1d92CRYPTO";
			const dmRes = await app.inject({
				method: "POST",
				url: `/api/photo-bridge/barcode/${encodeURIComponent(token)}`,
				headers: { "idempotency-key": randomUUID() },
				payload: { rawCode: dmCode, slotId: "implant_lot" },
			});
			assert.equal(dmRes.statusCode, 200, dmRes.payload);
			const dmJson = readJsonRecord(JSON.parse(dmRes.payload));
			assert.equal(dmJson.hasGsSeparator, true);
			assert.equal(dmJson.rawCode, dmCode);

			// Upload JPEG with EXIF metadata -> stripped cleanly via sharp
			const jpegWithExif = await sharp({
				create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 180, b: 170 } },
			})
				.withMetadata({ exif: { IFD0: { Make: "Apple-Secret-ClinicCam", Model: "iPhone16" } } })
				.jpeg()
				.toBuffer();
			assert.ok(jpegWithExif.includes(Buffer.from("Apple-Secret-ClinicCam")), "Fixture must carry EXIF before upload");

			const uploadRes = await app.inject({
				method: "POST",
				url: `/api/photo-bridge/upload/${encodeURIComponent(token)}?slotId=front`,
				headers: {
					"content-type": "image/jpeg",
					"idempotency-key": randomUUID(),
				},
				payload: jpegWithExif,
			});
			assert.equal(uploadRes.statusCode, 201, uploadRes.payload);
			const upJson = readJsonRecord(JSON.parse(uploadRes.payload));
			const photoObj = readJsonRecord(upJson.photo);
			assert.ok(photoObj.sizeBytes);
			assert.ok(Number(photoObj.sizeBytes) < jpegWithExif.length, "EXIF stripping must remove embedded Make/Model metadata");
		});
	},
);
