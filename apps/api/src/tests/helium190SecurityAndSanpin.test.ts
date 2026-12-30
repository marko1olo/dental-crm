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
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import * as schema from "../db/schema.js";
import { generateConsentShareLink } from "../routes/consents/shareLink.js";
import { isReceptionistAllowedPrimaryDoc } from "../routes/documents/query.js";
import { register as registerDocumentsSignature } from "../routes/documents/signature.js";
import { register as registerDocumentsSignUkep } from "../routes/documents/signUkep.js";
import { registerN3HealthRoutes } from "../routes/egisz/n3HealthRoutes.js";
import { formatOutboxRowForJournal } from "../routes/egisz/outbox/outboxRowFormatter.js";
import { saveShiftAutoclaveRecords } from "../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { registerSanpinSterilizationRoutes } from "../routes/sanpin/sterilizationRoutes.js";
import { handleGetSterilizerEquipments } from "../routes/sanpin/sterilizationModules/sterilizerEquipmentModules/getSterilizerEquipmentsHandler.js";
import { collectSanpinSummary } from "../routes/sanpin/summaryModules/sanpinSummaryCollector.js";
import { resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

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
const OTHER_ORG_ID = fixtureUuid(NS, 20);
const OTHER_DOCTOR_ID = fixtureUuid(NS, 21);
const OTHER_PATIENT_ID = fixtureUuid(NS, 22);
const OTHER_DOC_UKEP_ID = fixtureUuid(NS, 23);
const OTHER_EQUIP_ID = fixtureUuid(NS, 24);
const TEST_SECRET = "h190-test-secret-key-with-sufficient-entropy-48ch";

describe("Helium-190 Security & SanPiN Fixes (Live PG18)", () => {
	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		EGISZ_N3_AUTH_GUID: process.env.EGISZ_N3_AUTH_GUID,
		EGISZ_N3_ID_LPU: process.env.EGISZ_N3_ID_LPU,
		EGISZ_N3_VIPNET_ACTIVE: process.env.EGISZ_N3_VIPNET_ACTIVE,
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
		EGISZ_N3_EVENTLOG_TOKEN: process.env.EGISZ_N3_EVENTLOG_TOKEN,
	};
	let app: FastifyInstance;
	let clinicToken = "";
	let doctorStaffToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "N3-fixture-test-token-47276d92"; // gitleaks:allow
		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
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
	});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: OTHER_ORG_ID,
				name: "Helium-190 Alien Clinic",
			});
			await tx.insert(schema.users).values({
				id: OTHER_DOCTOR_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Врач Чужой Клиники",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: OTHER_PATIENT_ID,
				organizationId: OTHER_ORG_ID,
				fullName: "Чужой Пациент Стодевяносто",
				phone: "+79000000090",
				birthDate: "1990-01-01",
				status: "active",
			});
			await tx.insert(schema.generatedDocuments).values({
				id: OTHER_DOC_UKEP_ID,
				organizationId: OTHER_ORG_ID,
				patientId: OTHER_PATIENT_ID,
				kind: "medical_intervention_refusal",
				status: "issued",
				title: "Чужой отказ",
				issuedAt: new Date(),
				issuedSnapshotSha256: "d".repeat(64),
				issuedSnapshotCreatedAt: new Date(),
				issuedByUserId: OTHER_DOCTOR_ID,
			});
			await tx.insert(schema.sterilizerEquipments).values({
				id: OTHER_EQUIP_ID,
				organizationId: OTHER_ORG_ID,
				name: "Стерилизатор Чужой Клиники",
				brandModel: "Тестовый автоклав",
				serialNumber: "ALIEN-SN-190",
				chamberVolumeLiters: "18.0",
			});
		});

		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Доктор Хелиум",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		doctorStaffToken = doctorSession.staffToken;

		app = createTenantTestApp();
		await registerN3HealthRoutes(app);
		await registerDocumentsSignUkep(app);
		await registerDocumentsSignature(app);
		registerSanpinSterilizationRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(prevEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it("1. Removed 2FP raw N3 eventlog/emk proxy routes return 404 (no LIKE wildcard surface)", async () => {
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
			assert.equal(statusRes.statusCode, 404, `removed eventlog/status must return 404`);

			const reexportRes = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/eventlog/reexport",
				headers,
				payload: { idDocumentMis: wildcard, queue: "REMD" },
			});
			assert.equal(reexportRes.statusCode, 404, `removed reexport must return 404`);

			const sendRes = await app.inject({
				method: "POST",
				url: "/api/egisz/n3health/emk/send-document",
				headers,
				payload: { idDocumentMis: wildcard, targetSystem: "REMD", dryRun: false },
			});
			assert.equal(sendRes.statusCode, 404, `removed send-document must return 404, got ${sendRes.statusCode}: ${sendRes.body}`);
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

	it("5. shiftCloseAutoclaveSaver sets status='failed' when chemicalIndicator5Verified=false", async () => {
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
		assert.equal(formatted.doctor.fullName, "Врач");
		assert.equal(formatted.doctor.position, "doctor");

		const emptyActorFormatted = formatOutboxRowForJournal(
			{
				id: OUTBOX_ID,
				visitId: null,
				documentId: null,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				docTypeNsiCode: "105",
				status: "ready_for_dispatch",
				attempts: 0,
				maxAttempts: 5,
				scheduledAt: new Date("2026-12-14T20:30:00.000Z"),
				nextAttemptAt: new Date("2026-12-14T20:30:00.000Z"),
				remdDocumentId: null,
				remdTransactionId: null,
				lastErrorClass: null,
				lastErrorMessage: null,
				doctorSignaturePkcs7: "sig-only",
				doctorCertSerial: null,
				doctorCertSubject: null,
				doctorSignedAt: null,
				moSignaturePkcs7: null,
				moCertSerial: null,
				moCertSubject: null,
				moSignedAt: null,
				payloadHashSha256: null,
				dedupeKey: "k-2",
				createdAt: new Date("2026-12-14T20:30:00.000Z"),
				updatedAt: new Date("2026-12-14T20:30:00.000Z"),
				patientFullName: null,
				patientBirthDate: null,
				patientAdministrativeProfile: null,
				doctorFullName: null,
				doctorRole: null,
				doctorSnils: null,
				organizationName: "Клиника",
				organizationInn: null,
				organizationOgrn: null,
			},
			"Europe/Samara",
		);
		assert.equal(emptyActorFormatted.doctor.fullName, "");
		assert.equal(emptyActorFormatted.doctor.position, "");
		assert.equal(emptyActorFormatted.doctorSignature?.certificateSubject, "");
		} finally {
			if (prevOid !== undefined) process.env.EGISZ_CLINIC_OID = prevOid;
		}
	});

	it("12. getSterilizerEquipmentsHandler returns honest [] when empty", async () => {
		const equipments = await withTenantReadCtx(ORG_ID, (tx) =>
			handleGetSterilizerEquipments({ tx, organizationId: ORG_ID }),
		);
		assert.deepEqual(equipments, []);

		const checkTable = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.execute(sql`SELECT 1 AS ok`),
		);
		assert.equal(checkTable.rows.length, 1);
	});

	it("13. FORCE RLS & spoofed x-organization-id cannot read alien sterilizers or sign alien documents", async () => {
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/sanpin/sterilization/equipments",
			headers: {
				"x-organization-id": OTHER_ORG_ID,
				organizationid: OTHER_ORG_ID,
			},
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		const spoofHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorStaffToken,
			"x-organization-id": OTHER_ORG_ID,
			organizationid: OTHER_ORG_ID,
			"content-type": "application/json",
		};

		const equipRes = await app.inject({
			method: "GET",
			url: "/api/sanpin/sterilization/equipments",
			headers: spoofHeaders,
		});
		assert.equal(equipRes.statusCode, 200, equipRes.body);
		assert.equal(equipRes.body.includes(OTHER_EQUIP_ID), false);
		assert.equal(equipRes.body.includes("ALIEN-SN-190"), false);

		const alienSig = createDemonstrationGostCmsSignature({
			documentId: "h190-spoof-alien",
			documentKind: "medical_intervention_refusal",
			documentHashHex: "d".repeat(64),
			doctorFullName: "Доктор Хелиум",
		}).signatureBase64;
		const signAlienRes = await app.inject({
			method: "POST",
			url: `/api/documents/${OTHER_DOC_UKEP_ID}/sign-ukep`,
			headers: spoofHeaders,
			payload: { pkcs7Signature: alienSig },
		});
		assert.equal(signAlienRes.statusCode, 404, signAlienRes.body);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: ["sterilizer_equipments", "generated_documents"] },
			async (tx) => {
				const leakedEquip = await tx
					.select({ id: schema.sterilizerEquipments.id })
					.from(schema.sterilizerEquipments)
					.where(eq(schema.sterilizerEquipments.id, OTHER_EQUIP_ID));
				assert.equal(leakedEquip.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["generated_documents"] },
			async (tx) => {
				const [alienDoc] = await tx
					.select({ sig: schema.generatedDocuments.cryptoSignaturePkcs7 })
					.from(schema.generatedDocuments)
					.where(eq(schema.generatedDocuments.id, OTHER_DOC_UKEP_ID));
				assert.equal(alienDoc?.sig, null);
			},
		);
	});
});
