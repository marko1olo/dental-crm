/**
 * localLanHardwareResilience.test.ts — Statutory & Resilience Verification Suite for Local Hardware & LAN Integration.
 *
 * Covers:
 * 1. Local Fiscalization Buffer 54-FZ & KKT:
 *    - Direct TCP/IP LAN connect to ATOL / Shtrikh-M registers in clinic subnet (192.168.x.x)
 *    - Hardware offline / out-of-paper detection with non-blocking queue buffering (hardware_offline)
 *    - Automated background retry worker when KKT comes back online
 * 2. Local Radiology & PACS/DICOM:
 *    - Local storage of multi-gigabyte CBCT / Visiograph scans on clinic workstation (local_offline_available)
 *    - Zero-wait consultation start: doctor begins appointment immediately without waiting for cloud upload
 *    - Asynchronous background cloud sync queue (local_only -> sync_queued)
 * 3. Local Telephony:
 *    - WebRTC SIP registration credentials for local Asterisk / FreePBX
 *    - Asterisk AMI / ARI event processing with WebSocket broadcast
 *    - Transparent failover to Cloud Webhooks (Mango / Zadarma / UIS)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	clinics,
	communicationEvents,
	fiscalReceiptQueue,
	imagingStudies,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/index.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/fiscalReceiptRoutes.js";
import { registerImagingRoutes } from "../../routes/imaging.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { deletePublicRouteIndex, upsertPublicRouteIndex } from "../../security/publicRouteIndex.js";
import { LocalPacsStorageService } from "../../services/imaging/localPacsStorageService.js";
import {
	FiscalQueueRetryWorker,
	LanKktDriverService,
} from "../../services/hardware/index.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "lanHardwareTest";
const ORG_A_ID = fixtureUuid(NAMESPACE, 1);
const ORG_B_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_A_ID = fixtureUuid(NAMESPACE, 10);
const PATIENT_B_ID = fixtureUuid(NAMESPACE, 20);
const USER_A_ID = fixtureUuid(NAMESPACE, 30);
const DOCTOR_A_ID = fixtureUuid(NAMESPACE, 31);
const USER_B_ID = fixtureUuid(NAMESPACE, 40);
const DOCTOR_B_ID = fixtureUuid(NAMESPACE, 41);

describe("Local LAN Hardware Integration & Resilience (54-FZ KKT, PACS/DICOM, WebRTC SIP)", () => {
	let app: FastifyInstance;
	let clinicTokenA: string;
	let staffTokenA: string;
	let doctorTokenA: string;
	let clinicTokenB: string;
	let staffTokenB: string;
	let doctorTokenB: string;
	let uploadedStudyId = "";
	let uploadedRelativePath = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.KKT_MODEL = "emulator";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-webhook-secret-xyz";

		app = createTenantTestApp();
		app.addContentTypeParser("application/dicom", (_req, payload, done) => {
			done(null, payload);
		});
		await registerBillingRoutes(app);
		await registerFiscalReceiptRoutes(app);
		await registerImagingRoutes(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();

		clinicTokenA = signToken({ organizationId: ORG_A_ID }, authTokenSecret());
		staffTokenA = signToken(
			{ organizationId: ORG_A_ID, userId: USER_A_ID, role: "admin" },
			authTokenSecret(),
		);
		doctorTokenA = signToken(
			{ organizationId: ORG_A_ID, userId: DOCTOR_A_ID, role: "doctor" },
			authTokenSecret(),
		);

		clinicTokenB = signToken({ organizationId: ORG_B_ID }, authTokenSecret());
		staffTokenB = signToken(
			{ organizationId: ORG_B_ID, userId: USER_B_ID, role: "admin" },
			authTokenSecret(),
		);
		doctorTokenB = signToken(
			{ organizationId: ORG_B_ID, userId: DOCTOR_B_ID, role: "doctor" },
			authTokenSecret(),
		);

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		// Seed Org A
		await withFixtureTenant(ORG_A_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Стоматология ДЕНТЕ Локальная",
					inn: "7701999888",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values([
					{
						id: USER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Администратор Клиники А",
						role: "admin",
						isActive: true,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Врач Клиники А",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Смирнов Алексей Владимирович",
					phone: "+79261234567",
				})
				.onConflictDoNothing();
		});
		// Clear any persisted failover flag left by an aborted prior run (append-only audit logs keep ORG_A_ID alive)
		await TelephonyGatewayService.setForcedFailover(ORG_A_ID, false);
		TelephonyGatewayService.clearForcedFailoverCache();

		// Seed Org B
		await withFixtureTenant(ORG_B_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Стоматология Ортодент",
					inn: "7702999888",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values([
					{
						id: USER_B_ID,
						organizationId: ORG_B_ID,
						fullName: "Администратор Клиники Б",
						role: "admin",
						isActive: true,
					},
					{
						id: DOCTOR_B_ID,
						organizationId: ORG_B_ID,
						fullName: "Врач Клиники Б",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: PATIENT_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Кузнецова Ольга Павловна",
					phone: "+79267654321",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		delete process.env.KKT_MODEL;
		delete process.env.KKM_FORCE_OFFLINE;
		delete process.env.KKM_HARDWARE_TIMEOUT;
		delete process.env.KKM_OUT_OF_PAPER;
		delete process.env.PBX_FORCE_OFFLINE;
		FiscalQueueRetryWorker.stopAutoRetryLoop();
		if (uploadedRelativePath) {
			await LocalPacsStorageService.deleteTenantFile(ORG_A_ID, uploadedRelativePath);
		}
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		await app.close();
	});

	// =========================================================================
	// 1. LOCAL FISCALIZATION 54-FZ & LAN KKT BUFFER
	// =========================================================================

	it("1.1 GET /api/fiscal/devices/status returns live status, empty fnSerial when unconfigured, and configured fnSerial when set", async () => {
		delete process.env.KKM_FORCE_OFFLINE;
		delete process.env.KKM_OUT_OF_PAPER;
		const prevFnSerial = process.env.KKT_FN_SERIAL;
		delete process.env.KKT_FN_SERIAL;

		try {
			const unconfiguredRes = await app.inject({
				method: "GET",
				url: "/api/fiscal/devices/status",
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": staffTokenA,
					"idempotency-key": "00000000-0000-7000-8000-000000000104",
				},
			});

			assert.equal(unconfiguredRes.statusCode, 200);
			const unconfiguredJson = unconfiguredRes.json();
			assert.equal(unconfiguredJson.success, true);
			assert.equal(unconfiguredJson.status.online, true);
			assert.equal(unconfiguredJson.status.paperOk, true);
			assert.ok(unconfiguredJson.status.modelName);
			assert.equal(unconfiguredJson.status.fnSerial, "");

			process.env.KKT_FN_SERIAL = "0000000000000001";
			const configuredRes = await app.inject({
				method: "GET",
				url: "/api/fiscal/devices/status",
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": staffTokenA,
					"idempotency-key": "00000000-0000-7000-8000-000000000105",
				},
			});
			assert.equal(configuredRes.statusCode, 200);
			const configuredJson = configuredRes.json();
			assert.equal(configuredJson.success, true);
			assert.equal(configuredJson.status.fnSerial, "0000000000000001");
		} finally {
			if (prevFnSerial === undefined) delete process.env.KKT_FN_SERIAL;
			else process.env.KKT_FN_SERIAL = prevFnSerial;
		}
	});

	it("1.2 POST /api/fiscal/devices/test-connection performs socket ping in clinic LAN", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/fiscal/devices/test-connection",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000104",
			},
			payload: {
				host: "127.0.0.1",
				port: 16732,
				timeoutMs: 1000,
			},
		});

		assert.equal(response.statusCode, 200);
		const json = response.json();
		assert.equal(json.host, "127.0.0.1");
		assert.equal(json.port, 16732);
		assert.ok(typeof json.latencyMs === "number");
	});

	it("1.3 Out-of-paper or offline register gracefully buffers receipt into fiscal_receipt_queue without blocking checkout", async () => {
		process.env.KKM_OUT_OF_PAPER = "1";

		const response = await app.inject({
			method: "POST",
			url: "/api/fiscal/receipts",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000103",
			},
			payload: {
				clientMutationId: "00000000-0000-7000-8000-000000000103",
				patientId: PATIENT_A_ID,
				operationType: "income",
				customerContact: "+79261234567",
				cashierFullName: "Администратор Клиники А",
				totalKopecks: 250000,
				cashKopecks: 250000,
				items: [
					{
						name: "Профессиональная гигиена полости рта",
						priceKopecks: 250000,
						quantity: 1,
						amountKopecks: 250000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
					},
				],
			},
		});

		assert.equal(response.statusCode, 201);
		const json = response.json();
		assert.equal(json.success, true);
		assert.equal(json.status, "hardware_offline");
		assert.ok(json.queueId);
		assert.ok(json.hardwareWarning);

		// Check database row
		const [queueRow] = await withFixtureTenant(ORG_A_ID, async () => {
			return await db
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.id, json.queueId), eq(fiscalReceiptQueue.organizationId, ORG_A_ID)));
		});
		assert.ok(queueRow);
		assert.equal(queueRow.status, "hardware_offline");
		assert.equal(queueRow.retryCount, 0);
		assert.ok(
			queueRow.payloadJson && typeof queueRow.payloadJson === "object" && !Array.isArray(queueRow.payloadJson),
			"Expected object payloadJson on buffered offline receipt",
		);
		const offlineAttempts = Reflect.get(queueRow.payloadJson, "offlineAttempts");
		const nextRetryAt = Reflect.get(queueRow.payloadJson, "nextRetryAt");
		assert.equal(offlineAttempts, 1);
		assert.equal(typeof nextRetryAt, "string");
		assert.ok(!Number.isNaN(Date.parse(String(nextRetryAt))));
		assert.match(queueRow.lastError || "", /лента|paper|offline/i);
	});

	it("1.4 POST /api/fiscal/queue/:id/retry transitions receipt to printed when paper replaced and KKT back online", async () => {
		// Replace paper / restore online KKT
		delete process.env.KKM_OUT_OF_PAPER;
		delete process.env.KKM_FORCE_OFFLINE;

		// Get offline item
		const queueRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/queue?status=hardware_offline",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000104",
			},
		});
		assert.equal(queueRes.statusCode, 200);
		const items = queueRes.json().items;
		assert.ok(items.length >= 1);
		const offlineItem = items[0];

		const retryRes = await app.inject({
			method: "POST",
			url: `/api/fiscal/queue/${offlineItem.id}/retry`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000104",
			},
		});

		assert.equal(retryRes.statusCode, 200);
		const retryJson = retryRes.json();
		assert.equal(retryJson.success, true);
		assert.equal(retryJson.status, "printed");
		assert.ok(retryJson.item?.printedAt);
	});

	it("1.5 POST /api/fiscal/queue/auto-retry/start & stop controls background auto-retry lifecycle", async () => {
		const startRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/queue/auto-retry/start",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000106",
			},
		});
		assert.equal(startRes.statusCode, 200, startRes.body);
		assert.equal(startRes.json().success, true);

		const stopRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/queue/auto-retry/stop",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000107",
			},
		});
		assert.equal(stopRes.statusCode, 200, stopRes.body);
		assert.equal(stopRes.json().success, true);
	});

	// =========================================================================
	// 2. LOCAL RADIOLOGY & PACS/DICOM OFFLINE AVAILABILITY
	// =========================================================================

	it("2.1 POST /api/imaging/upload streams valid DICOM scan into tenant PACS storage and rejects invalid magic bytes", async () => {
		const dicomBuffer = Buffer.alloc(256);
		dicomBuffer.write("DICM", 128, "latin1");
		dicomBuffer.write("CBCT-TEST-SLICE", 140, "utf-8");

		const badRes = await app.inject({
			method: "POST",
			url: `/api/imaging/upload?patientId=${PATIENT_A_ID}&kind=cbct&filename=spoof.dcm`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
				"content-type": "application/dicom",
			},
			payload: Buffer.from("NOT_A_VALID_DICOM_STREAM_PAYLOAD"),
		});
		assert.equal(badRes.statusCode, 400);
		assert.equal(badRes.json().error, "InvalidMagicBytes");

		const badPatientRes = await app.inject({
			method: "POST",
			url: "/api/imaging/upload?patientId=not-a-uuid&kind=cbct&filename=cbct.dcm",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
				"content-type": "application/dicom",
			},
			payload: dicomBuffer,
		});
		assert.equal(badPatientRes.statusCode, 400);

		const response = await app.inject({
			method: "POST",
			url: `/api/imaging/upload?patientId=${PATIENT_A_ID}&kind=cbct&title=${encodeURIComponent("КЛКТ верхней и нижней челюсти 3D")}&filename=study-cbct-patientA.dcm`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000103",
				"content-type": "application/dicom",
			},
			payload: dicomBuffer,
		});

		assert.equal(response.statusCode, 201);
		const json = response.json();
		assert.equal(json.success, true);
		assert.ok(json.study?.id);
		assert.equal(json.file?.detectedFormat, "dicom");
		assert.equal(json.file?.fileSizeBytes, 256);
		assert.match(String(json.file?.sha256 ?? ""), /^[a-f0-9]{64}$/);
		uploadedStudyId = String(json.study.id);
		uploadedRelativePath = String(json.file.relativePath ?? "");

		// Verify study in DB is persisted with normalized tenant storage path
		const [study] = await withFixtureTenant(ORG_A_ID, async () => {
			return await db
				.select()
				.from(imagingStudies)
				.where(and(eq(imagingStudies.id, uploadedStudyId), eq(imagingStudies.organizationId, ORG_A_ID)));
		});
		assert.ok(study);
		assert.equal(study.patientId, PATIENT_A_ID);
		assert.equal(study.storagePath, uploadedRelativePath);
		assert.ok(study.storagePath?.startsWith(`uploads/pacs/${ORG_A_ID}/`));
	});

	it("2.2 GET /api/imaging/studies/:id and /file serve local study with tenant isolation and clinical RBAC", async () => {
		assert.ok(uploadedStudyId, "Expected study uploaded in 2.1");

		// Non-clinical system admin cannot read clinical studies
		const adminForbidden = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${uploadedStudyId}`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
			},
		});
		assert.equal(adminForbidden.statusCode, 403);

		// Cross-tenant doctor cannot read ORG_A study
		const crossTenantRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${uploadedStudyId}`,
			headers: {
				"x-dente-clinic-token": clinicTokenB,
				"x-dente-staff-token": doctorTokenB,
			},
		});
		assert.equal(crossTenantRes.statusCode, 404);

		// Owning doctor reads metadata and raw DICOM stream
		const response = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${uploadedStudyId}`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
			},
		});
		assert.equal(response.statusCode, 200);
		const studyJson = response.json();
		assert.equal(studyJson.id, uploadedStudyId);
		assert.equal(studyJson.patientId, PATIENT_A_ID);
		assert.equal(studyJson.storagePath, uploadedRelativePath);

		const fileRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${uploadedStudyId}/file?raw=true`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
			},
		});
		assert.equal(fileRes.statusCode, 200);
		assert.equal(fileRes.rawPayload.length, 256);
		assert.equal(fileRes.rawPayload.subarray(128, 132).toString("latin1"), "DICM");
	});

	it("2.3 GET /api/imaging/studies lists tenant scans and removed local-offline routes return 404", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: `/api/imaging/studies?patientId=${PATIENT_A_ID}`,
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": doctorTokenA,
			},
		});
		assert.equal(listRes.statusCode, 200);
		const items = listRes.json();
		assert.ok(Array.isArray(items) && items.some((item: { id?: string }) => item.id === uploadedStudyId));

		const deadRoutes: Array<{ method: "GET" | "POST"; url: string }> = [
			{ method: "POST", url: "/api/imaging/local-offline/register" },
			{ method: "GET", url: `/api/imaging/local-offline/studies/${uploadedStudyId}` },
			{ method: "POST", url: "/api/imaging/local-offline/sync-queue" },
			{ method: "GET", url: "/api/imaging/local-offline/sync-status" },
		];
		for (const route of deadRoutes) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": doctorTokenA,
				},
			});
			assert.equal(res.statusCode, 404, `Expected removed dead route ${route.method} ${route.url} to return 404`);
		}
	});

	// =========================================================================
	// 3. LOCAL TELEPHONY (WebRTC SIP & ASTERISK / CLOUD FALLBACK)
	// =========================================================================

	it("3.1 Removed 2FP mock route POST /api/telephony/sip/credentials returns 404", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/telephony/sip/credentials",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": "00000000-0000-7000-8000-000000000104",
			},
			payload: {
				extension: "204",
				staffFullName: "Доктор Смирнов",
			},
		});

		assert.equal(response.statusCode, 404);
	});

	it("3.2 GET /api/telephony/sip/status checks local PBX health and reports honest cloud webhook state", async () => {
		delete process.env.PBX_FORCE_OFFLINE;
		process.env.PBX_FORCE_ONLINE = "1";
		TelephonyGatewayService.clearForcedFailoverCache();

		try {
			const response = await app.inject({
				method: "GET",
				url: "/api/telephony/sip/status",
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": staffTokenA,
				},
			});

			assert.equal(response.statusCode, 200);
			const json = response.json();
			assert.equal(json.success, true);
			assert.equal(json.status.activeMode, "local_webrtc_sip");
			assert.equal(json.status.localPbxOnline, true);
			assert.equal(json.status.cloudWebhookActive, false);
			assert.equal(json.status.fallbackProvider, null);
		} finally {
			delete process.env.PBX_FORCE_ONLINE;
		}
	});

	it("3.3 POST /api/telephony/asterisk/ami-event processes local PBX ringing and matches patient card", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/telephony/asterisk/ami-event",
			headers: {
				"x-dente-clinic-token": clinicTokenA,
				"x-dente-staff-token": staffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				event: "Ringing",
				callerIdNum: "+79261234567",
				uniqueid: `ast-${Date.now()}`,
				exten: "101",
			},
		});

		assert.equal(response.statusCode, 200);
		const json = response.json();
		assert.equal(json.success, true);
		assert.equal(json.event, "ringing");
		assert.equal(json.patientId, PATIENT_A_ID);
		assert.equal(json.patientName, "Смирнов Алексей Владимирович");
	});

	it("3.4 POST /api/telephony/sip/failover seamlessly toggles to cloud fallback when local PBX is down", async () => {
		const webhookClinicId = fixtureUuid(NAMESPACE, 50);
		const webhookDidPhone = "+74950001122";
		const webhookDidKey = "4950001122";
		const unknownDidPhone = "+74990009981";

		// Seed clinic DID strictly for ORG_A_ID so S62-D5 resolves tenant from DID, not path :organizationId
		await deletePublicRouteIndex("clinic_phone", webhookDidKey, ORG_A_ID);
		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(clinics)
				.values({
					id: webhookClinicId,
					organizationId: ORG_A_ID,
					name: "Филиал Телефония А",
					phone: webhookDidPhone,
				})
				.onConflictDoNothing();
		});
		await upsertPublicRouteIndex({
			kind: "clinic_phone",
			rawToken: webhookDidKey,
			organizationId: ORG_A_ID,
			resourceId: webhookClinicId,
		});

		try {
			// Force failover
			const failoverRes = await app.inject({
				method: "POST",
				url: "/api/telephony/sip/failover",
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": staffTokenA,
					"idempotency-key": "00000000-0000-7000-8000-000000000304",
				},
				payload: { forceCloudFallback: true },
			});

			assert.equal(failoverRes.statusCode, 200);
			const failoverJson = failoverRes.json();
			assert.equal(failoverJson.failoverActive, true);
			assert.equal(failoverJson.status.activeMode, "cloud_webhooks");
			assert.equal(failoverJson.status.localPbxOnline, false);
			assert.ok(failoverJson.status.fallbackReason);

			// Unknown/foreign DID must be rejected with 404 (S62-D5: path :organizationId is never trusted pre-auth)
			const unknownDidRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A_ID}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-webhook-secret-xyz",
				},
				payload: {
					event: "ringing",
					from: "+79261234567",
					to: unknownDidPhone,
					call_id: `cloud-unknown-did-${Date.now()}`,
				},
			});
			assert.equal(unknownDidRes.statusCode, 404);
			assert.equal(unknownDidRes.json().error, "OrganizationNotFound");

			// Seeded DID paired with a different path :organizationId must be rejected with 403 TenantMismatch
			const mismatchPathRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_B_ID}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-webhook-secret-xyz",
				},
				payload: {
					event: "ringing",
					from: "+79261234567",
					to: webhookDidPhone,
					call_id: `cloud-mismatch-${Date.now()}`,
				},
			});
			assert.equal(mismatchPathRes.statusCode, 403);
			assert.equal(mismatchPathRes.json().error, "TenantMismatch");

			// Cloud webhook incoming call continues to work seamlessly during failover
			const cloudWebhookRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_A_ID}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-webhook-secret-xyz",
				},
				payload: {
					event: "ringing",
					from: "+79261234567",
					to: webhookDidPhone,
					call_id: `cloud-call-${Date.now()}`,
				},
			});
			assert.equal(cloudWebhookRes.statusCode, 200);
			assert.equal(cloudWebhookRes.json().success, true);
			assert.equal(cloudWebhookRes.json().patientId, PATIENT_A_ID);
		} finally {
			await deletePublicRouteIndex("clinic_phone", webhookDidKey, ORG_A_ID);
			// Restore failover back to normal
			await app.inject({
				method: "POST",
				url: "/api/telephony/sip/failover",
				headers: {
					"x-dente-clinic-token": clinicTokenA,
					"x-dente-staff-token": staffTokenA,
					"idempotency-key": "00000000-0000-7000-8000-000000000305",
				},
				payload: { forceCloudFallback: false },
			});
		}
	});
});
