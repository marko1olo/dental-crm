/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EGISZ & N3.HEALTH FIXER SURGEON COMPREHENSIVE TEST SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 * Mandates: 8v (Тихий бэк-офис), 8bo (ACID & Idempotency), 8bk (Методология Разминирования),
 * 8bf (Единый SSOT и истребление сирот), BOLA/IDOR protection.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, InjectOptions } from "fastify";
import { n3ConfigHeadersSchema } from "../routes/egisz/n3HealthRoutes.js";
import { outboxHeadersSchema } from "../routes/egisz/outbox/outboxActionHandlers.js";
import registerEgiszRoutes from "../routes/egisz.js";
import { registerStatusRoutes } from "../routes/odontogram/statusRoutes.js";
import registerPayrollRoutes from "../routes/payroll.js";
import { registerClinicWorkflowsRoutes } from "../routes/clinicWorkflows.js";
import { resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	clinicWorkflows,
	egiszOutbox,
	organizations,
	patients,
	users,
	visits,
} from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const FIXTURE_NS = "egiszFixerSurgeon";
const ORG_ID_MINE = fixtureUuid(FIXTURE_NS, 1);
const ORG_ID_ALIEN = fixtureUuid(FIXTURE_NS, 2);
const TEST_SECRET = "k".repeat(48);

describe("egiszFixerSurgeon — EGISZ & N3.Health Fixes & Invariants", () => {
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
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
		EGISZ_N3_EVENTLOG_TOKEN: process.env.EGISZ_N3_EVENTLOG_TOKEN,
		EGISZ_N3_VIPNET_ACTIVE: process.env.EGISZ_N3_VIPNET_ACTIVE,
	};
	let app: FastifyInstance;
	let clinicTokenMine: string;
	let clinicTokenAlien: string;
	let staffTokenDoctorMine: string;
	let staffTokenAdminMine: string;
	let staffTokenOwnerMine: string;
	let staffTokenOwnerAlien: string;

	const testPatientId = fixtureUuid(FIXTURE_NS, 10);
	const testDoctorId = fixtureUuid(FIXTURE_NS, 11);
	const testAdminId = fixtureUuid(FIXTURE_NS, 12);
	const testVisitId = fixtureUuid(FIXTURE_NS, 13);
	const testDocId = fixtureUuid(FIXTURE_NS, 14);
	const testOwnerId = fixtureUuid(FIXTURE_NS, 15);
	const alienOwnerId = fixtureUuid(FIXTURE_NS, 16);

	async function inject(
		method: "POST" | "GET",
		url: string,
		opts: {
			body?: InjectOptions["payload"];
			token?: string;
			staffToken?: string | null;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: opts.token ?? clinicTokenMine,
			...(opts.staffToken ? { [STAFF_TOKEN_HEADER]: opts.staffToken } : {}),
			...(opts.extraHeaders ?? {}),
		};
		const response = await app.inject({
			method,
			url,
			headers,
			...(opts.body !== undefined ? { payload: opts.body } : {}),
		});

		const contentTypeHeader = response.headers["content-type"];
		const contentType = Array.isArray(contentTypeHeader)
			? (contentTypeHeader[0] ?? "")
			: (contentTypeHeader ?? "");
		let json: Record<string, unknown> | null = null;
		if (response.body.trim().length > 0 && contentType.includes("json")) {
			const parsed: unknown = JSON.parse(response.body);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				json = parsed as Record<string, unknown>;
			}
		}
		return {
			status: response.statusCode,
			json,
			body: response.body,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;

		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "N3 fixture-test-token-47276d92"; // gitleaks:allow
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";

		resetAuthSecretCacheForTests();

		clinicTokenMine = signToken({ organizationId: ORG_ID_MINE }, TEST_SECRET, 3600);
		clinicTokenAlien = signToken({ organizationId: ORG_ID_ALIEN }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await registerEgiszRoutes(app);
		await registerStatusRoutes(app);
		await registerPayrollRoutes(app);
		await registerClinicWorkflowsRoutes(app);
		await app.ready();

		// Seed minimal test records into real PG18 under FORCE RLS tenant context
		await purgeFixtureOrganizations([ORG_ID_MINE, ORG_ID_ALIEN]);

		await withFixtureTenant(ORG_ID_MINE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID_MINE,
				name: "Fixer Clinic Mine",
			});

			await tx.insert(users).values([
				{
					id: testDoctorId,
					organizationId: ORG_ID_MINE,
					fullName: "Тестовый Врач ЕГИСЗ",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					email: "doctor.egisz-fixer-11@clinic.local",
				},
				{
					id: testAdminId,
					organizationId: ORG_ID_MINE,
					fullName: "Администратор ЗП Тест",
					role: "admin",
					isActive: true,
					email: "admin.egisz-fixer-12@clinic.local",
				},
				{
					id: testOwnerId,
					organizationId: ORG_ID_MINE,
					fullName: "Владелец Тест ЕГИСЗ",
					role: "owner",
					isActive: true,
					email: "owner.egisz-fixer-15@clinic.local",
				},
			]);

			await tx.insert(patients).values({
				id: testPatientId,
				organizationId: ORG_ID_MINE,
				fullName: "Тестовый Пациент ЕГИСЗ",
				phone: "+79000000011",
			});

			await tx.insert(visits).values({
				id: testVisitId,
				organizationId: ORG_ID_MINE,
				patientId: testPatientId,
				status: "signed",
			});

			await tx.insert(egiszOutbox).values({
				id: testDocId,
				organizationId: ORG_ID_MINE,
				visitId: testVisitId,
				patientId: testPatientId,
				doctorId: testDoctorId,
				docTypeNsiCode: "108",
				status: "ready_for_dispatch",
				payloadXml: "<ClinicalDocument>Payload</ClinicalDocument>",
				payloadHashSha256: "hash123",
				doctorSignaturePkcs7: "pkcs7-signature-data",
				doctorCertSerial: "123456",
				doctorCertSubject: "CN=TestDoctor",
				dedupeKey: "DOC-MINE-001-v1",
				remdDocumentId: "DOC-MINE-001",
			});
		});

		await withFixtureTenant(ORG_ID_ALIEN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID_ALIEN,
				name: "Fixer Clinic Alien",
			});
			await tx.insert(users).values({
				id: alienOwnerId,
				organizationId: ORG_ID_ALIEN,
				fullName: "Владелец Чужой Клиники",
				role: "owner",
				isActive: true,
				email: "owner.egisz-fixer-16@clinic.local",
			});
		});

		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID_MINE,
			user: {
				id: testDoctorId,
				fullName: "Тестовый Врач ЕГИСЗ",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const adminSession = await issueStaffSession({
			organizationId: ORG_ID_MINE,
			user: {
				id: testAdminId,
				fullName: "Администратор ЗП Тест",
				role: "admin",
			},
		});
		const ownerSessionMine = await issueStaffSession({
			organizationId: ORG_ID_MINE,
			user: {
				id: testOwnerId,
				fullName: "Владелец Тест ЕГИСЗ",
				role: "owner",
			},
		});
		const ownerSessionAlien = await issueStaffSession({
			organizationId: ORG_ID_ALIEN,
			user: {
				id: alienOwnerId,
				fullName: "Владелец Чужой Клиники",
				role: "owner",
			},
		});

		staffTokenDoctorMine = doctorSession.staffToken;
		staffTokenAdminMine = adminSession.staffToken;
		staffTokenOwnerMine = ownerSessionMine.staffToken;
		staffTokenOwnerAlien = ownerSessionAlien.staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(testDoctorId, ORG_ID_MINE);
		invalidateStaffSessionCache(testAdminId, ORG_ID_MINE);
		invalidateStaffSessionCache(testOwnerId, ORG_ID_MINE);
		invalidateStaffSessionCache(alienOwnerId, ORG_ID_ALIEN);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID_MINE, ORG_ID_ALIEN]);
		for (const [k, v] of Object.entries(prevEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	describe("1. Removed 2FP N3 Raw Proxy Routes Return 404 (Unified Outbox Door)", () => {
		test("all 10 removed raw SOAP/FHIR N3 proxy routes return 404 while status/outbox remain active", async () => {
			const statusRes = await inject("GET", "/api/egisz/n3health/status", {
				token: clinicTokenMine,
				staffToken: staffTokenOwnerMine,
			});
			assert.equal(statusRes.status, 200);

			const removed: Array<{ method: "GET" | "POST"; url: string; body?: Record<string, unknown> }> = [
				{ method: "POST", url: "/api/egisz/n3health/emk/add-document", body: {} },
				{ method: "POST", url: "/api/egisz/n3health/emk/send-document", body: {} },
				{ method: "POST", url: "/api/egisz/n3health/emk/close-case", body: {} },
				{ method: "GET", url: "/api/egisz/n3health/eventlog/status/DOC-MINE-001" },
				{ method: "POST", url: "/api/egisz/n3health/eventlog/reexport", body: { idDocumentMis: "DOC-MINE-001", queue: "REMD" } },
				{ method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
				{ method: "GET", url: "/api/egisz/n3health/nsi/codesystem?oid=1.2.643" },
				{ method: "GET", url: "/api/egisz/n3health/nsi/valueset?url=http://example.test" },
				{ method: "POST", url: "/api/egisz/n3health/pix/add-patient", body: {} },
				{ method: "POST", url: "/api/egisz/n3health/pix/find-patients", body: {} },
			];
			for (const route of removed) {
				const res = await inject(route.method, route.url, {
					token: clinicTokenMine,
					staffToken: staffTokenOwnerMine,
					...(route.body ? { body: route.body } : {}),
				});
				assert.equal(res.status, 404, `Expected 404 for removed ${route.method} ${route.url}, got ${res.status}`);
			}

			// Outbox receipt enforces cross-tenant isolation via unified door
			const alienReceipt = await inject("GET", `/api/egisz/outbox/${testDocId}/receipt`, {
				token: clinicTokenAlien,
				staffToken: staffTokenOwnerAlien,
			});
			assert.equal(alienReceipt.status, 404);
		});
	});

	describe("2. Idempotency-Key & Header Schema Validation", () => {
		test("n3ConfigHeadersSchema validates optional idempotency-key UUID and ignores legacy organizationid", () => {
			const validHeaders = {
				"idempotency-key": "a0000000-0000-0000-0000-000000000001",
			};
			assert.equal(n3ConfigHeadersSchema.safeParse(validHeaders).success, true);

			const emptyHeaders = {};
			assert.equal(n3ConfigHeadersSchema.safeParse(emptyHeaders).success, true);

			const ignoredLegacyOrg = {
				organizationid: "not-a-uuid-ignored",
			};
			assert.equal(n3ConfigHeadersSchema.safeParse(ignoredLegacyOrg).success, true);

			const invalidHeaders = {
				"idempotency-key": "not-a-valid-uuid",
			};
			assert.equal(n3ConfigHeadersSchema.safeParse(invalidHeaders).success, false);
		});

		test("outboxHeadersSchema validates optional UUID format", () => {
			const validHeaders = {
				"idempotency-key": "a0000000-0000-0000-0000-000000000001",
			};
			assert.equal(outboxHeadersSchema.safeParse(validHeaders).success, true);

			const invalidHeaders = {
				"idempotency-key": "invalid-uuid-format",
			};
			assert.equal(outboxHeadersSchema.safeParse(invalidHeaders).success, false);
		});

		test("POST /api/egisz/n3health/config rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/egisz/n3health/config", {
				staffToken: staffTokenOwnerMine,
				body: { timeoutMs: 15000 },
				extraHeaders: {
					"idempotency-key": "not-a-uuid",
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
		});

		test("POST /api/egisz/outbox/dispatch rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/egisz/outbox/dispatch", {
				staffToken: staffTokenOwnerMine,
				extraHeaders: {
					"idempotency-key": "malformed-uuid",
				},
			});
			assert.equal(res.status, 400);
			assert.ok(res.json?.error === "ValidationError" || res.json?.error === "Bad Request");
		});
	});

	describe("4. Fixer Surgeon Idempotency & Tenant Isolation Gate (Mandates 8bo, 8ar, 8e)", () => {
		test("POST /api/patients/:patientId/tooth-states/batch rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", `/api/patients/${testPatientId}/tooth-states/batch`, {
				token: clinicTokenMine,
				staffToken: staffTokenDoctorMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					toothNumbers: [16],
					state: "Caries",
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
		});

		test("POST /api/odontogram/status rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/odontogram/status", {
				token: clinicTokenMine,
				staffToken: staffTokenDoctorMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					patientId: testPatientId,
					toothNumber: 26,
					state: "Healthy",
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
		});

		test("POST /api/doctor/settlement-period/reopen rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/doctor/settlement-period/reopen", {
				token: clinicTokenMine,
				staffToken: staffTokenAdminMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					doctorId: testDoctorId,
					periodStart: "2026-11-01T00:00:00Z",
					periodEnd: "2026-11-30T23:59:59Z",
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
		});

		test("POST /api/egisz/send rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/egisz/send", {
				token: clinicTokenMine,
				staffToken: staffTokenDoctorMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					patientId: testPatientId,
					visitId: testVisitId,
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "ValidationError");
		});

		test("POST /api/clinic/workflows rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/clinic/workflows", {
				token: clinicTokenMine,
				staffToken: staffTokenAdminMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					name: "SMS Recall Workflow",
					definition: { action: "send_sms" },
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "InvalidIdempotencyKey");
		});

		test("POST /api/clinic/workflows/:id/toggle rejects invalid idempotency-key with 400", async () => {
			const res = await inject("POST", "/api/clinic/workflows/wf-test-id/toggle", {
				token: clinicTokenMine,
				staffToken: staffTokenAdminMine,
				extraHeaders: {
					"idempotency-key": "not-a-valid-uuid",
				},
				body: {
					active: true,
				},
			});
			assert.equal(res.status, 400);
			assert.equal(res.json?.error, "ValidationError");
		});
	});

	describe("5. FORCE RLS & Spoofed x-organization-id Header Isolation", () => {
		test("spoofed x-organization-id/organizationid cannot bypass auth or leak/write Mine tenant data", async () => {
			const unauthRes = await app.inject({
				method: "GET",
				url: `/api/egisz/outbox/${testDocId}/receipt`,
				headers: {
					"x-organization-id": ORG_ID_MINE,
					organizationid: ORG_ID_MINE,
				},
			});
			assert.equal(unauthRes.statusCode, 401, unauthRes.body);

			const unauthMut = await app.inject({
				method: "POST",
				url: "/api/clinic/workflows",
				headers: {
					"content-type": "application/json",
					"x-organization-id": ORG_ID_MINE,
					organizationid: ORG_ID_MINE,
				},
				payload: { name: "Unauth Spoof", definition: { action: "noop" } },
			});
			assert.equal(unauthMut.statusCode, 401, unauthMut.body);

			const spoofHeaders = {
				"x-organization-id": ORG_ID_MINE,
				organizationid: ORG_ID_MINE,
			};

			const receiptRes = await inject("GET", `/api/egisz/outbox/${testDocId}/receipt`, {
				token: clinicTokenAlien,
				staffToken: staffTokenOwnerAlien,
				extraHeaders: spoofHeaders,
			});
			assert.equal(receiptRes.status, 404, receiptRes.body);

			const listRes = await inject("GET", "/api/egisz/outbox?limit=50", {
				token: clinicTokenAlien,
				staffToken: staffTokenOwnerAlien,
				extraHeaders: spoofHeaders,
			});
			assert.equal(listRes.status, 200, listRes.body);
			assert.equal(listRes.body.includes(testDocId), false);
			assert.equal(listRes.body.includes("DOC-MINE-001"), false);
			assert.equal(listRes.body.includes(ORG_ID_MINE), false);

			const spoofName = "B209 Spoofed Workflow";
			const createRes = await inject("POST", "/api/clinic/workflows", {
				token: clinicTokenAlien,
				staffToken: staffTokenOwnerAlien,
				extraHeaders: spoofHeaders,
				body: { name: spoofName, definition: { action: "send_sms" } },
			});
			assert.equal(createRes.status, 201, createRes.body);

			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_ID_MINE, selectTables: ["clinic_workflows", "egisz_outbox"] },
				async (tx) => {
					const mineWorkflows = await tx
						.select({ id: clinicWorkflows.id })
						.from(clinicWorkflows)
						.where(and(eq(clinicWorkflows.organizationId, ORG_ID_MINE), eq(clinicWorkflows.name, spoofName)));
					assert.equal(mineWorkflows.length, 0);

					const mineDocs = await tx
						.select({ id: egiszOutbox.id })
						.from(egiszOutbox)
						.where(eq(egiszOutbox.id, testDocId));
					assert.equal(mineDocs.length, 1);
				},
			);

			await withTxLocalRlsTesterRole(
				{ tenantId: ORG_ID_ALIEN, selectTables: ["clinic_workflows", "egisz_outbox"] },
				async (tx) => {
					const alienWorkflows = await tx
						.select({ organizationId: clinicWorkflows.organizationId })
						.from(clinicWorkflows)
						.where(eq(clinicWorkflows.name, spoofName));
					assert.equal(alienWorkflows.length, 1);
					assert.equal(alienWorkflows[0]?.organizationId, ORG_ID_ALIEN);

					const leakedDocs = await tx
						.select({ id: egiszOutbox.id })
						.from(egiszOutbox)
						.where(eq(egiszOutbox.id, testDocId));
					assert.equal(leakedDocs.length, 0);
				},
			);
		});
	});
});
