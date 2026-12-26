import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	migrationAnalyzeRequestSchema,
	migrationRunRequestSchema,
} from "../../../../packages/shared/src/migration.js";
import { withTenantReadCtx } from "../db/rls.js";
import {
	auditEvents,
	egiszOutbox,
	organizations,
	patients,
	payments,
	sberbankTransactions,
	users,
	visits,
} from "../db/schema.js";
import { getMigrationUploadRoot } from "../migration/uploadStore.js";
import { registerN3HealthRoutes } from "../routes/egisz/n3HealthRoutes.js";
import { registerLicensingRoutes } from "../routes/licensingRoutes.js";
import { registerL4L6MedLegalRoutes } from "../routes/medlegal/l4l6MedLegalRoutes.js";
import { registerMigrationBundleRoutes } from "../routes/migrationRoutes/migrationBundleRoutes.js";
import { registerSberPosWebhookRoutes } from "../routes/payments/sberWebhook/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signOfflineLicenseCertificate } from "../services/licensing/ed25519LicenseCrypto.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "./support/tenantTestApp.js";

const NS = "n3SberLicDssSec6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A_ID = fixtureUuid(NS, 10);
const OWNER_B_ID = fixtureUuid(NS, 11);
const PATIENT_A_ID = fixtureUuid(NS, 20);
const SANDBOX_PATIENT_A_ID = fixtureUuid(NS, 21);
const FOREIGN_PATIENT_B_ID = fixtureUuid(NS, 22);
const VISIT_A_ID = fixtureUuid(NS, 30);
const OUTBOX_SIBLING_ID = fixtureUuid(NS, 40);
const MISSING_BUNDLE_ID = fixtureUuid(NS, 99);
const SYNTHETIC_SECRET = "n3-sber-lic-dss-6g-synthetic-auth-secret-0123456789";

function parseJsonRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, received: ${raw}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

describe("Security 6G: N3 EMK/EventLog/PIX, SberPOS, DSS, Licensing Audit, Migration Strict (PG18)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let licensePrivateKeyPem = "";
	let licensePublicKeys = new Map<string, string>();
	let prevAuthSecret: string | undefined;
	let prevN3Guid: string | undefined;
	let prevN3Lpu: string | undefined;
	let prevClinicOid: string | undefined;
	let prevEventLogToken: string | undefined;
	let prevVipnetActive: string | undefined;
	let prevUploadDir: string | undefined;
	let prevUploadRoot: string | undefined;

	before(async () => {
		prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		prevN3Guid = process.env.EGISZ_N3_AUTH_GUID;
		prevN3Lpu = process.env.EGISZ_N3_ID_LPU;
		prevClinicOid = process.env.EGISZ_CLINIC_OID;
		prevEventLogToken = process.env.EGISZ_N3_EVENTLOG_TOKEN;
		prevVipnetActive = process.env.EGISZ_N3_VIPNET_ACTIVE;
		prevUploadDir = process.env.DENTAL_MIGRATION_UPLOAD_DIR;
		prevUploadRoot = process.env.DENTAL_MIGRATION_UPLOAD_ROOT;

		process.env.AUTH_TOKEN_SECRET = SYNTHETIC_SECRET;
		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "n3-synthetic-eventlog-token-6g"; // gitleaks:allow
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";
		resetAuthSecretCacheForTests();

		const { publicKey, privateKey } = generateKeyPairSync("ed25519");
		licensePrivateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
		licensePublicKeys = new Map([["sec6g-k1", publicKeyPem]]);

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Security 6G Clinic A", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_A_ID,
					organizationId: ORG_A,
					fullName: "Владелец 6G A",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A_ID,
						organizationId: ORG_A,
						fullName: "Пациент Боевой A",
						phone: "+79001112233",
						status: "active",
						isTrainingSandbox: false,
					},
					{
						id: SANDBOX_PATIENT_A_ID,
						organizationId: ORG_A,
						fullName: "Учебный Пациент Песочницы",
						phone: "+79001112234",
						status: "active",
						isTrainingSandbox: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: VISIT_A_ID,
					organizationId: ORG_A,
					patientId: PATIENT_A_ID,
					status: "signed",
				})
				.onConflictDoNothing();
			await tx
				.insert(egiszOutbox)
				.values([
					{
						id: OUTBOX_SIBLING_ID,
						organizationId: ORG_A,
						visitId: VISIT_A_ID,
						patientId: PATIENT_A_ID,
						doctorId: OWNER_A_ID,
						docTypeNsiCode: "108",
						status: "queued",
						payloadXml: "<ClinicalDocument/>",
						payloadHashSha256: "a".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "1234",
						doctorCertSubject: "CN=Doctor A",
						dedupeKey: "DOC-ABC2-v1",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Security 6G Clinic B", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B,
					fullName: "Владелец 6G B",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_B_ID,
					organizationId: ORG_B,
					fullName: "Чужой Пациент B",
					phone: "+79009998877",
					status: "active",
				})
				.onConflictDoNothing();
		});

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret());
		const issued = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: OWNER_A_ID,
				fullName: "Владелец 6G A",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerTokenA = issued.staffToken;

		app = await createIdempotentTenantTestApp();
		await registerN3HealthRoutes(app);
		await registerSberPosWebhookRoutes(app);
		await registerL4L6MedLegalRoutes(app);
		await registerLicensingRoutes(app, {
			publicKeysByKid: licensePublicKeys,
			nowProvider: () => new Date("2026-11-20T12:00:00.000Z"),
		});
		await registerMigrationBundleRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A);
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		const restoreEnv = (key: string, value: string | undefined) => {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		};
		restoreEnv("AUTH_TOKEN_SECRET", prevAuthSecret);
		restoreEnv("EGISZ_N3_AUTH_GUID", prevN3Guid);
		restoreEnv("EGISZ_N3_ID_LPU", prevN3Lpu);
		restoreEnv("EGISZ_CLINIC_OID", prevClinicOid);
		restoreEnv("EGISZ_N3_EVENTLOG_TOKEN", prevEventLogToken);
		restoreEnv("EGISZ_N3_VIPNET_ACTIVE", prevVipnetActive);
		restoreEnv("DENTAL_MIGRATION_UPLOAD_DIR", prevUploadDir);
		restoreEnv("DENTAL_MIGRATION_UPLOAD_ROOT", prevUploadRoot);
		resetAuthSecretCacheForTests();
	});

	test("1. Live N3 status/config remain guarded while removed 2FP raw N3 SOAP/FHIR proxy routes return 404", async () => {
		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
			"content-type": "application/json",
		};

		const statusRes = await app.inject({
			method: "GET",
			url: "/api/egisz/n3health/status",
			headers: authHeaders,
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		assert.equal(parseJsonRecord(statusRes.body).configured, true);

		const removedN3Routes: ReadonlyArray<{ method: "GET" | "POST"; url: string; payload?: Record<string, unknown> }> = [
			{ method: "POST", url: "/api/egisz/n3health/emk/add-document", payload: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/send-document", payload: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/close-case", payload: {} },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/status/DOC-ABC" },
			{ method: "POST", url: "/api/egisz/n3health/eventlog/reexport", payload: { idDocumentMis: "DOC-ABC", queue: "REMD" } },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/codesystem?oid=1.2.643" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/valueset?url=http://example.test" },
			{ method: "POST", url: "/api/egisz/n3health/pix/add-patient", payload: {} },
			{ method: "POST", url: "/api/egisz/n3health/pix/find-patients", payload: {} },
		];
		for (const route of removedN3Routes) {
			const res = await app.inject({
				method: route.method,
				url: route.url,
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				...(route.payload ? { payload: route.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				404,
				`Removed 2FP route ${route.method} ${route.url} must return 404, got ${res.statusCode}`,
			);
		}
	});

	test("3. SberPOS transaction rejects foreign patientId (404) and invalid operation (400)", async () => {
		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
			"content-type": "application/json",
		};
		const foreignOrderId = `POS-BOLA-${generateUuidV7().slice(0, 8)}`;

		const foreignRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				orderId: foreignOrderId,
				patientId: FOREIGN_PATIENT_B_ID,
				amountKopecks: 100_000,
				operation: "sale",
				originalRrn: "123456789012",
				originalAuthCode: "AB1234",
			},
		});
		assert.equal(foreignRes.statusCode, 404, foreignRes.body);
		assert.equal(parseJsonRecord(foreignRes.body).error, "PatientNotFound");

		const txRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(sberbankTransactions)
				.where(
					and(
						eq(sberbankTransactions.organizationId, ORG_A),
						eq(sberbankTransactions.orderId, foreignOrderId),
					),
				),
		);
		const payRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_A),
						eq(payments.clientMutationId, `sberpos:${foreignOrderId}`),
					),
				),
		);
		assert.equal(txRows.length, 0);
		assert.equal(payRows.length, 0);

		for (const invalidOp of ["settlement", "test_ping", "hacked_op"]) {
			const badOpRes = await app.inject({
				method: "POST",
				url: "/api/payments/sberbank/pos/transaction",
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					orderId: `POS-BADOP-${generateUuidV7().slice(0, 8)}`,
					patientId: PATIENT_A_ID,
					amountKopecks: 100_000,
					operation: invalidOp,
					originalRrn: "123456789012",
					originalAuthCode: "AB1234",
				},
			});
			assert.equal(badOpRes.statusCode, 400, `${invalidOp}: ${badOpRes.body}`);
			assert.equal(parseJsonRecord(badOpRes.body).error, "ValidationError");
		}
	});

	test("4. medlegal/egisz/batch-sign-mo (DSS mode) rejects requests without staffToken (401) and removed dss-sign returns 404", async () => {
		const removedRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/dss-sign",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { outboxIds: [OUTBOX_SIBLING_ID] },
		});
		assert.equal(removedRes.statusCode, 404, removedRes.body);

		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { outboxIds: [OUTBOX_SIBLING_ID], signingMode: "cryptopro_dss_cloud" },
		});
		assert.equal(clinicOnlyRes.statusCode, 401, clinicOnlyRes.body);

		const withStaffRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { outboxIds: [OUTBOX_SIBLING_ID], signingMode: "cryptopro_dss_cloud" },
		});
		assert.notEqual(withStaffRes.statusCode, 401, withStaffRes.body);
		assert.equal(withStaffRes.statusCode, 409, withStaffRes.body);
	});

	test("5. licensing/offline-certificate records audit_events row without leaking certificate secret", async () => {
		const licenseId = generateUuidV7();
		const cert = signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId,
				organizationId: ORG_A,
				keyId: "sec6g-k1",
				planTier: "small_clinic",
				maxChairs: 4,
				maxStaff: 16,
				features: ["cloud_sync"],
				issuedAt: "2026-11-01T00:00:00.000Z",
				expiresAt: "2026-12-31T00:00:00.000Z",
				gracePeriodDays: 14,
				issuer: "DENTE Test Control Plane",
			},
			licensePrivateKeyPem,
		);

		const eventsBefore = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A),
						eq(auditEvents.action, "offline_certificate_activated"),
					),
				),
		);

		const res = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"content-type": "application/json",
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: cert },
		});
		assert.equal(res.statusCode, 200, res.body);

		const eventsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A),
						eq(auditEvents.action, "offline_certificate_activated"),
					),
				),
		);
		assert.equal(eventsAfter.length, eventsBefore.length + 1);
		const matching = eventsAfter.filter((e) => e.reason?.includes(licenseId));
		assert.equal(matching.length, 1);
		const ev = matching[0];
		assert.ok(ev);
		assert.equal(ev.entityType, "organization_subscription");
		assert.equal(ev.entityId, ORG_A);
		assert.equal(ev.actorUserId, OWNER_A_ID);
		assert.equal(ev.reason?.includes("small_clinic"), true);
		assert.equal(ev.reason?.includes(cert.signatureBase64Url), false);
		assert.equal(ev.reason?.includes("BEGIN PRIVATE KEY"), false);
	});

	test("6. migration schemas enforce .strict(), bundle missing errors map to 404 via typed error, and upload root helper unifies env vars", async () => {
		const validAnalyze = {
			sourceName: "patients.csv",
			rawText: "ФИО;Телефон\nТест;+79001112233",
		};
		assert.equal(migrationAnalyzeRequestSchema.safeParse(validAnalyze).success, true);
		assert.equal(
			migrationAnalyzeRequestSchema.safeParse({ ...validAnalyze, extraField: 1 }).success,
			false,
		);

		const validRun = {
			...validAnalyze,
			mappingOverrides: [{ sourceColumn: "ФИО", targetField: "patient.fullName" }],
		};
		assert.equal(migrationRunRequestSchema.safeParse(validRun).success, true);
		assert.equal(
			migrationRunRequestSchema.safeParse({ ...validRun, extraRoot: true }).success,
			false,
		);
		assert.equal(
			migrationRunRequestSchema.safeParse({
				...validAnalyze,
				mappingOverrides: [
					{ sourceColumn: "ФИО", targetField: "patient.fullName", injected: "bad" },
				],
			}).success,
			false,
		);

		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
			"content-type": "application/json",
		};
		const removedSourcesRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${MISSING_BUNDLE_ID}/sources`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				sources: [
					{
						sourceKey: "missing.csv",
						sourceKind: "table",
						detectedEntityKind: "patients",
						estimatedRows: 1,
						columns: ["id"],
					},
				],
			},
		});
		assert.equal(removedSourcesRes.statusCode, 404, removedSourcesRes.body);

		for (const url of [
			`/api/migration/bundles/${MISSING_BUNDLE_ID}/execute`,
			`/api/migration/bundles/${MISSING_BUNDLE_ID}/rollback`,
		]) {
			const payload = url.endsWith("/rollback")
				? { confirm: true }
				: { dryRun: true };
			const res = await app.inject({
				method: "POST",
				url,
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload,
			});
			assert.equal(res.statusCode, 404, `${url}: ${res.body}`);
			assert.equal(parseJsonRecord(res.body).error, "MigrationBundleNotFound");
		}

		// Upload root SSOT honors both DENTAL_MIGRATION_UPLOAD_DIR and DENTAL_MIGRATION_UPLOAD_ROOT
		try {
			delete process.env.DENTAL_MIGRATION_UPLOAD_DIR;
			process.env.DENTAL_MIGRATION_UPLOAD_ROOT = "/tmp/dente-root-check";
			assert.equal(getMigrationUploadRoot(), "/tmp/dente-root-check");
			process.env.DENTAL_MIGRATION_UPLOAD_DIR = "/tmp/dente-dir-check";
			assert.equal(getMigrationUploadRoot(), "/tmp/dente-dir-check");
		} finally {
			if (prevUploadDir === undefined) delete process.env.DENTAL_MIGRATION_UPLOAD_DIR;
			else process.env.DENTAL_MIGRATION_UPLOAD_DIR = prevUploadDir;
			if (prevUploadRoot === undefined) delete process.env.DENTAL_MIGRATION_UPLOAD_ROOT;
			else process.env.DENTAL_MIGRATION_UPLOAD_ROOT = prevUploadRoot;
		}
	});
});
