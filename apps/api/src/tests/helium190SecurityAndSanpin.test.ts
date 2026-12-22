/**
 * helium190SecurityAndSanpin.test.ts — Real PG18 negative, boundary & regression tests
 * covering every P0/P1 fix from Helium-190 (Helium-187 dossier):
 * 1. LIKE wildcard IDOR (`%`, `_`) in n3EmkRoutes / n3EventLogAndNsiRoutes
 * 2. documents/query.ts `isReceptionistAllowedPrimaryDoc` denies roleless token
 * 3. signUkep invalid date -> 400 & concurrent replay -> 409
 * 4. documents/signature.ts server IP/UA priority & masked phone in audit_events.reason
 * 5. shiftCloseAutoclaveSaver chemicalIndicator5Verified=false -> failed (not passed)
 * 6. shiftClosePsoSaver positiveBloodSamplesCount=1 -> isBatchApproved=false
 * 7. createSterilizationLogHandler packagesCount="abc" -> 400 (no NaN)
 * 8. temperatureLogHandlers relativeHumidityPercent=0 preserved as 0 (not null)
 * 9. shiftCloseBatchHandler double call on same date deduplicated (no double lamp hours)
 * 10. sanpinSummaryCollector respects clinicTimezone midnight boundary
 * 11. consents/shareLink QR failure -> qrSvg=null, qrAvailable=false (no fake SVG text)
 * 12. outboxRowFormatter removes fake regNumber, birthDate, clinicOid & uses clinicTimezone
 * 13. getSterilizerEquipmentsHandler returns honest [] instead of fake Melag
 * 14. cleaningAutopilotHandler marks past slots as scheduled (not completed)
 * 15. shiftCloseBactericidalSaver rejects negative durationMinutes
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createDemonstrationGostCmsSignature } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import * as schema from "../db/schema.js";
import { generateConsentShareLink } from "../routes/consents/shareLink.js";
import { isReceptionistAllowedPrimaryDoc } from "../routes/documents/query.js";
import { register as registerDocumentsSignature } from "../routes/documents/signature.js";
import { register as registerDocumentsSignUkep } from "../routes/documents/signUkep.js";
import { registerN3EmkRoutes } from "../routes/egisz/n3/n3EmkRoutes.js";
import { registerN3EventLogAndNsiRoutes } from "../routes/egisz/n3/n3EventLogAndNsiRoutes.js";
import { formatOutboxRowForJournal } from "../routes/egisz/outbox/outboxRowFormatter.js";
import { saveShiftAutoclaveRecords } from "../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { saveShiftBactericidalRecords } from "../routes/sanpin/regulatoryExportModules/shiftCloseBactericidalSaver.js";
import { handlePostSanpinShiftClose } from "../routes/sanpin/regulatoryExportModules/shiftCloseBatchHandler.js";
import { saveShiftPsoRecords } from "../routes/sanpin/regulatoryExportModules/shiftClosePsoSaver.js";
import { handlePostCleaningAutopilotMonth } from "../routes/sanpin/cleaningModules/cleaningAutopilotHandler.js";
import { registerSanpinSterilizationRoutes } from "../routes/sanpin/sterilizationRoutes.js";
import { handleGetSterilizerEquipments } from "../routes/sanpin/sterilizationModules/sterilizerEquipmentModules/getSterilizerEquipmentsHandler.js";
import { collectSanpinSummary } from "../routes/sanpin/summaryModules/sanpinSummaryCollector.js";
import { handleGetTemperatureLogs, handlePostTemperatureLog } from "../routes/sanpin/temperatureModules/temperatureLogHandlers.js";
import { resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = `h190-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);
const DOC_UKEP_1 = fixtureUuid(NS, 4);
const DOC_UKEP_2 = fixtureUuid(NS, 5);
const DOC_SIG_ID = fixtureUuid(NS, 6);
const TEMP_EQUIP_ID = fixtureUuid(NS, 7);
const BACT_EQUIP_ID = fixtureUuid(NS, 8);
const OUTBOX_ID = fixtureUuid(NS, 9);
const CLINIC_ID = fixtureUuid(NS, 10);
const VISIT_ID = fixtureUuid(NS, 11);
const TEST_SECRET = "h190-test-secret-key-with-sufficient-entropy-48ch";

describe("Helium-190 Security & SanPiN Fixes (Live PG18)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorStaffToken = "";

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "N3-fixture-test-token-47276d92"; // gitleaks:allow
		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		doctorStaffToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor", type: "staff" },
			TEST_SECRET,
			3600,
		);

		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_ID,
				name: "Helium-190 Test Clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Helium-190 Branch",
				timezone: "Europe/Samara",
			});
			await tx.insert(schema.users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Хелиум",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестовый Пациент Стодевяносто",
				phone: "+79991234567",
				birthDate: "1992-04-15",
				status: "active",
			});
			const sha = "a".repeat(64);
			await tx.insert(schema.generatedDocuments).values([
				{
					id: DOC_UKEP_1,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ 1",
					issuedAt: new Date(),
					issuedSnapshotSha256: sha,
					issuedSnapshotCreatedAt: new Date(),
					issuedByUserId: DOCTOR_ID,
				},
				{
					id: DOC_UKEP_2,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ 2",
					issuedAt: new Date(),
					issuedSnapshotSha256: sha,
					issuedSnapshotCreatedAt: new Date(),
					issuedByUserId: DOCTOR_ID,
				},
				{
					id: DOC_SIG_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС Подпись",
					issuedAt: new Date(),
					issuedSnapshotSha256: "b".repeat(64),
					issuedSnapshotCreatedAt: new Date(),
					issuedByUserId: DOCTOR_ID,
				},
			]);
			await tx.insert(schema.visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
			});
			await tx.insert(schema.egiszOutbox).values({
				id: OUTBOX_ID,
				organizationId: ORG_ID,
				visitId: VISIT_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				docTypeNsiCode: "105",
				status: "queued",
				payloadXml: "<ClinicalDocument/>",
				payloadHashSha256: "c".repeat(64),
				doctorSignaturePkcs7: "sig-test",
				doctorCertSerial: "0123456789ABCDEF",
				doctorCertSubject: "CN=Doctor Helium",
				dedupeKey: "secret-doc-key-001",
			});
			await tx.insert(schema.temperatureHumidityEquipments).values({
				id: TEMP_EQUIP_ID,
				organizationId: ORG_ID,
				name: "Гигрометр Кабинет 1",
				equipmentType: "room_ambient",
				location: "Кабинет 1",
				meterDeviceName: "ВИТ-2",
				targetTempMinCelsius: "18.00",
				targetTempMaxCelsius: "25.00",
				targetHumidityMinPercent: "30.00",
				targetHumidityMaxPercent: "60.00",
			});
			await tx.insert(schema.bactericidalEquipments).values({
				id: BACT_EQUIP_ID,
				organizationId: ORG_ID,
				roomName: "Кабинет 1",
				roomVolumeM3: "60.00",
				deviceBrand: "Дезар-7",
				serialNumber: "DZ-190-01",
				maxLampHours: 8000,
				totalOperatingHours: "10.00",
				lampStatus: "normal",
				isCommissioned: true,
			});
		});

		app = Fastify({ logger: false });
		registerN3EmkRoutes(app);
		registerN3EventLogAndNsiRoutes(app);
		await registerDocumentsSignUkep(app);
		await registerDocumentsSignature(app);
		registerSanpinSterilizationRoutes(app);
		app.post("/api/registers/temperature-humidity/logs", async (req, reply) => {
			return withTenantWriteCtx(ORG_ID, (tx) =>
				handlePostTemperatureLog({
					tx,
					principal: { userId: DOCTOR_ID, role: "doctor", organizationId: ORG_ID } as never,
					organizationId: ORG_ID,
					request: req,
					reply,
				}),
			);
		});
		app.post("/api/registers/sanpin/shift-close", async (req, reply) => {
			return withTenantWriteCtx(ORG_ID, (tx) =>
				handlePostSanpinShiftClose({
					tx,
					principal: { userId: DOCTOR_ID, role: "doctor", organizationId: ORG_ID } as never,
					organizationId: ORG_ID,
					request: req,
					reply,
				}),
			);
		});
		app.post("/api/registers/cleaning/autopilot-month", async (req, reply) => {
			return withTenantWriteCtx(ORG_ID, (tx) =>
				handlePostCleaningAutopilotMonth({
					tx,
					principal: { userId: DOCTOR_ID, role: "doctor", organizationId: ORG_ID } as never,
					organizationId: ORG_ID,
					request: req,
					reply,
				}),
			);
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
	});

	it("1. LIKE wildcard IDOR ('%' and '_') returns 404 on N3 eventlog/status, reexport & emk/send-document", async () => {
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorStaffToken,
			"content-type": "application/json",
		};
		for (const wildcard of ["%", "_", "secret-doc-key-00_"]) {
			const statusRes = await app.inject({
				method: "GET",
				url: `/api/egisz/n3health/eventlog/status/${encodeURIComponent(wildcard)}`,
				headers,
			});
			assert.equal(statusRes.statusCode, 404, `wildcard ${wildcard} must not match dedupeKey via LIKE`);

			const reexportRes = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/eventlog/reexport",
				headers,
				payload: { idDocumentMis: wildcard, queue: "REMD" },
			});
			assert.equal(reexportRes.statusCode, 404, `reexport wildcard ${wildcard} must return 404`);

			const sendRes = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/emk/send-document",
				headers,
				payload: { idDocumentMis: wildcard, targetSystem: "REMD", dryRun: false },
			});
			assert.equal(sendRes.statusCode, 404, `send-document wildcard ${wildcard} must return 404, got ${sendRes.statusCode}: ${sendRes.body}`);
		}
	});

	it("2. isReceptionistAllowedPrimaryDoc denies missing/empty role (fail-closed RBAC)", () => {
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", null), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", undefined), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", ""), false);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "receptionist"), true);
		assert.equal(isReceptionistAllowedPrimaryDoc("informed_consent", "marketer"), false);
	});

	it("3. signUkep rejects invalid signedAt (400) and concurrent replay of identical PKCS#7 across 2 docs (200 + 409)", async () => {
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorStaffToken,
			"content-type": "application/json",
		};
		const sig = createDemonstrationGostCmsSignature({
			documentId: "h190-replay-test",
			documentKind: "medical_intervention_refusal",
			documentHashHex: "a".repeat(64),
			doctorFullName: "Доктор Хелиум",
		}).signatureBase64;

		const badDateRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_UKEP_1}/sign-ukep`,
			headers,
			payload: { pkcs7Signature: sig, signedAt: "not-a-valid-date" },
		});
		assert.equal(badDateRes.statusCode, 400);

		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/documents/${DOC_UKEP_1}/sign-ukep`,
				headers,
				payload: { pkcs7Signature: sig },
			}),
			app.inject({
				method: "POST",
				url: `/api/documents/${DOC_UKEP_2}/sign-ukep`,
				headers,
				payload: { pkcs7Signature: sig },
			}),
		]);
		const statuses = [res1.statusCode, res2.statusCode].sort();
		assert.deepEqual(statuses, [200, 409], `Concurrent replay must yield [200, 409], got ${statuses}`);

		const [sigRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ channel: schema.documentSignatures.signingChannelOrigin })
				.from(schema.documentSignatures)
				.where(eq(schema.documentSignatures.organizationId, ORG_ID)),
		);
		assert.equal(sigRow?.channel, "doctor_desktop");
	});

	it("4. documents/signature prioritizes server request.ip/user-agent and masks phone in audit_events.reason", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_SIG_ID}/signature`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorStaffToken,
				"content-type": "application/json",
				"user-agent": "Real-Server-UA/1.0",
			},
			payload: {
				mode: "tablet_canvas",
				signatureSvg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0,0 L5,5"/></svg>',
				phoneNumber: "+79995554433",
				auditContext: {
					ipAddress: "1.2.3.4",
					userAgent: "Spoofed-Client-UA",
					sessionId: "spoofed-session",
				},
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		const audits = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ action: schema.auditEvents.action, reason: schema.auditEvents.reason })
				.from(schema.auditEvents)
				.where(eq(schema.auditEvents.entityId, DOC_SIG_ID)),
		);
		const audit = audits.find((a) => a.action === "document_signed_pep_63fz");
		assert.ok(audit?.reason, `Expected document_signed_pep_63fz audit row, got ${JSON.stringify(audits)}`);
		const parsed = JSON.parse(audit.reason) as Record<string, unknown>;
		assert.notEqual(parsed.clientIp, "1.2.3.4");
		assert.equal(parsed.userAgent, "Real-Server-UA/1.0");
		assert.ok(!String(parsed.phone).includes("999555"), `Phone must be masked, got ${String(parsed.phone)}`);
		assert.ok(String(parsed.phone).endsWith("4433"));
	});

	it("5. shiftCloseAutoclaveSaver sets status='failed' when chemicalIndicator5Verified=false & shiftClosePsoSaver rejects positive blood sample", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await saveShiftAutoclaveRecords(
				tx,
				ORG_ID,
				{
					autoclaveCycles: [
						{
							cycleNumber: 1,
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: false,
						},
					],
				},
				DOCTOR_ID,
				"2026-12-10",
			);
			const [steril] = await tx
				.select({ status: schema.sterilizationLogs.status, passedIndicator: schema.sterilizationLogs.passedIndicator })
				.from(schema.sterilizationLogs)
				.where(eq(schema.sterilizationLogs.organizationId, ORG_ID));
			assert.equal(steril?.passedIndicator, false);
			assert.equal(steril?.status, "failed");

			await saveShiftPsoRecords(
				tx,
				ORG_ID,
				{
					psoRecords: [
						{
							totalItemsTested: 100,
							testedSampleCount: 3,
							positiveBloodSamplesCount: 1,
						},
					],
				},
				DOCTOR_ID,
				"Доктор Хелиум",
			);
			const [pso] = await tx
				.select({ isBatchApproved: schema.preSterilizationCleaningLogs.isBatchApproved })
				.from(schema.preSterilizationCleaningLogs)
				.where(eq(schema.preSterilizationCleaningLogs.organizationId, ORG_ID));
			assert.equal(pso?.isBatchApproved, false);
		});
	});

	it("6. createSterilizationLogHandler rejects packagesCount='abc' with 400 (no NaN stock)", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorStaffToken,
				"content-type": "application/json",
			},
			payload: {
				deviceName: "Autoclave Test",
				cycleNumber: 77,
				itemsDescription: "Инструменты",
				packagingType: "kraft_heat_sealed",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				indicatorType: "class5_integrating",
				passedIndicator: true,
				packagesCount: "abc",
			},
		});
		assert.equal(res.statusCode, 400, res.body);
	});

	it("7. temperatureLogHandlers preserves relativeHumidityPercent=0 instead of coercing to null", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/registers/temperature-humidity/logs",
			headers: { "content-type": "application/json" },
			payload: {
				equipmentId: TEMP_EQUIP_ID,
				measurementDate: "2026-12-10",
				measurementPeriod: "morning",
				temperatureCelsius: 21.0,
				relativeHumidityPercent: 0,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const logs = await withTenantReadCtx(ORG_ID, (tx) =>
			handleGetTemperatureLogs({ tx, organizationId: ORG_ID }),
		);
		const zeroHumidity = logs.find((l) => l.measurementDate === "2026-12-10");
		assert.equal(zeroHumidity?.relativeHumidityPercent, 0);
		assert.equal(zeroHumidity?.isWithinNorm, false);
	});

	it("8. Double shift-close on same date deduplicates lamp hours and rejects negative durationMinutes", async () => {
		const first = await app.inject({
			method: "POST",
			url: "/api/registers/sanpin/shift-close",
			headers: { "content-type": "application/json" },
			payload: { shiftDate: "2026-12-11" },
		});
		assert.equal(first.statusCode, 200, first.body);
		const second = await app.inject({
			method: "POST",
			url: "/api/registers/sanpin/shift-close",
			headers: { "content-type": "application/json" },
			payload: { shiftDate: "2026-12-11" },
		});
		assert.equal(second.statusCode, 200, second.body);

		const [bact] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ hours: schema.bactericidalEquipments.totalOperatingHours })
				.from(schema.bactericidalEquipments)
				.where(eq(schema.bactericidalEquipments.id, BACT_EQUIP_ID)),
		);
		assert.equal(Number(bact?.hours), 16);

		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					saveShiftBactericidalRecords(
						tx,
						ORG_ID,
						{ bactericidalRecords: [{ equipmentId: BACT_EQUIP_ID, durationMinutes: -100 }] },
						DOCTOR_ID,
						"2026-12-12",
						"Доктор Хелиум",
						"Europe/Samara",
					),
				),
			RangeError,
		);
	});

	it("9. sanpinSummaryCollector respects clinicTimezone midnight (00:30 Samara = prev day UTC)", async () => {
		// 2026-12-15 00:30 Europe/Samara (UTC+4) === 2026-12-14T20:30:00Z
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(schema.sterilizationLogs).values({
				organizationId: ORG_ID,
				deviceName: "TZ Test Autoclave",
				autoclaveId: "TZ-01",
				cycleNumber: 901,
				itemsDescription: "Midnight boundary test",
				packagingType: "kraft_heat_sealed",
				temperatureCelsius: "134.0",
				pressureBar: "2.15",
				durationMin: 5,
				indicatorType: "class5_integrating",
				passedIndicator: true,
				status: "passed",
				barcode: "TZ-BOUNDARY-901",
				timestamp: new Date("2026-12-14T20:30:00.000Z"),
			});
		});
		const summarySamara = await withTenantReadCtx(ORG_ID, (tx) =>
			collectSanpinSummary(ORG_ID, "2026-12-15", tx, "Europe/Samara"),
		);
		assert.equal(summarySamara.sterilization.totalCyclesToday, 1);

		const summaryUtc = await withTenantReadCtx(ORG_ID, (tx) =>
			collectSanpinSummary(ORG_ID, "2026-12-15", tx, "UTC"),
		);
		assert.equal(summaryUtc.sterilization.totalCyclesToday, 0);
	});

	it("10. consents/shareLink returns qrSvg=null & qrAvailable=false on QR error (no fake SVG)", () => {
		const res = generateConsentShareLink(
			"https://clinic.example",
			ORG_ID,
			PATIENT_ID,
			{ kind: "informed_consent", title: "Тест", channel: "sms" },
			undefined,
			{
				qrRenderer: () => {
					throw new Error("QR encoder failure");
				},
			},
		);
		assert.equal(res.qrSvg, null);
		assert.equal(res.qrAvailable, false);
	});

	it("11. outboxRowFormatter omits fake regNumber/birthDate/clinicOid and formats encounterDate in clinicTimezone", () => {
		const prevOid = process.env.EGISZ_CLINIC_OID;
		delete process.env.EGISZ_CLINIC_OID;
		try {
			const formatted = formatOutboxRowForJournal(
			{
				id: OUTBOX_ID,
				visitId: null,
				documentId: null,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				docTypeNsiCode: "105",
				status: "registered_in_remd",
				attempts: 1,
				maxAttempts: 5,
				scheduledAt: new Date("2026-12-14T20:30:00.000Z"),
				nextAttemptAt: new Date("2026-12-14T20:30:00.000Z"),
				remdDocumentId: null,
				remdTransactionId: "tx-abc-123",
				lastErrorClass: null,
				lastErrorMessage: null,
				doctorSignaturePkcs7: null,
				doctorCertSerial: null,
				doctorCertSubject: null,
				doctorSignedAt: null,
				moSignaturePkcs7: null,
				moCertSerial: null,
				moCertSubject: null,
				moSignedAt: null,
				payloadHashSha256: null,
				dedupeKey: "k-1",
				createdAt: new Date("2026-12-14T20:30:00.000Z"),
				updatedAt: new Date("2026-12-14T20:30:00.000Z"),
				patientFullName: "Пациент",
				patientBirthDate: null,
				patientAdministrativeProfile: null,
				doctorFullName: "Врач",
				doctorRole: "doctor",
				doctorSnils: null,
				organizationName: "Клиника",
				organizationInn: null,
				organizationOgrn: null,
			},
			"Europe/Samara",
		);
		assert.equal(formatted.encounterDate, "2026-12-15");
		assert.equal(formatted.patient.birthDate, "");
		assert.equal(formatted.clinic.oid, "");
		assert.equal(formatted.registrationInfo?.regNumber, "tx-abc-123");
		assert.equal(formatted.registrationInfo?.registryOid, "");
		} finally {
			if (prevOid !== undefined) process.env.EGISZ_CLINIC_OID = prevOid;
		}
	});

	it("12. getSterilizerEquipmentsHandler returns honest [] when empty & cleaningAutopilot never marks past days completed", async () => {
		const equipments = await withTenantReadCtx(ORG_ID, (tx) =>
			handleGetSterilizerEquipments({ tx, organizationId: ORG_ID }),
		);
		assert.deepEqual(equipments, []);

		const cleanRes = await app.inject({
			method: "POST",
			url: "/api/registers/cleaning/autopilot-month",
		});
		assert.equal(cleanRes.statusCode, 201, cleanRes.body);
		const cleaningRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ status: schema.generalCleaningLogs.status })
				.from(schema.generalCleaningLogs)
				.where(eq(schema.generalCleaningLogs.organizationId, ORG_ID)),
		);
		assert.ok(cleaningRows.length > 0);
		assert.ok(cleaningRows.every((r) => r.status === "scheduled"));

		const checkTable = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.execute(sql`SELECT 1 AS ok`),
		);
		assert.equal(checkTable.rows.length, 1);
	});
});
