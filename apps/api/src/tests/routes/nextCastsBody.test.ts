/**
 * СТОРОЖ ТЕЛА (следующая пачка bare cast) + изоляция арендаторов:
 *   clinical recent-patients, diary upsert/lock/revise,
 *   templates create, communication receipts fieldFrom, outbox dispatch.
 *
 * AUTH-first: без токена / с подменённым x-organization-id — 401, не 400 body oracle.
 * Подписанная сессия OTHER_ORG + spoof x-organization-id — без утечки данных ORG_A.
 * Прямая проверка FORCE RLS через withTxLocalRlsTesterRole (NOSUPERUSER NOBYPASSRLS).
 * Non-object body → 400 ≠ 500 (или accepted:0 для webhook receipts).
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	protocolTemplates,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerClinicalRoutes } from "../../routes/clinical.js";
import registerCommunicationReceiptRoutes from "../../routes/communicationReceipts.js";
import registerCommunicationOutboxRoutes from "../../routes/communicationsOutbox.js";
import registerDiaryRoutes from "../../routes/diary.js";
import registerTemplateRoutes from "../../routes/templates.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "nextCastsBody";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 2);
const ADMIN_USER_ID = fixtureUuid(NS, 10);
const DOCTOR_USER_ID = fixtureUuid(NS, 11);
const OTHER_ADMIN_USER_ID = fixtureUuid(NS, 12);
const OTHER_DOCTOR_USER_ID = fixtureUuid(NS, 13);
const PATIENT_ID = fixtureUuid(NS, 20);
const VISIT_ID = fixtureUuid(NS, 21);
const DIARY_ID = fixtureUuid(NS, 22);
const TEMPLATE_ID = fixtureUuid(NS, 23);
const ENTRY_ID = fixtureUuid(NS, 30);
const TEST_SECRET = "jj4-next-casts-body-rls-secret-".padEnd(48, "z");

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

function parseJsonRecord(raw: string): Record<string, unknown> {
	const trimmed = raw.trim();
	if (!trimmed.startsWith("{")) return {};
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const out: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(parsed)) {
				out[k] = v;
			}
			return out;
		}
		return {};
	} catch (err) {
		console.warn(
			"[nextCastsBody] Non-JSON response body:",
			err instanceof Error ? err.message : String(err),
		);
		return {};
	}
}

function extractIds(value: unknown): Set<string> {
	const ids = new Set<string>();
	if (!Array.isArray(value)) return ids;
	for (const row of value) {
		if (row && typeof row === "object") {
			const id = Reflect.get(row, "id");
			if (typeof id === "string") ids.add(id);
		}
	}
	return ids;
}

describe("next bare casts — Zod body & RLS (AUTH-first; empty → 400 ≠ 500)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		DENTE_COMMUNICATION_RECEIPT_SECRET:
			process.env.DENTE_COMMUNICATION_RECEIPT_SECRET,
	};
	let app: FastifyInstance;
	let databaseAvailable = true;
	let clinicToken = "";
	let staffToken = "";
	let doctorToken = "";
	let otherClinicToken = "";
	let otherAdminToken = "";
	let otherDoctorToken = "";

	async function inject(
		method: "POST" | "GET" | "PUT",
		url: string,
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			withClinic?: boolean;
			withStaff?: boolean;
			withDoctor?: boolean;
			useOtherAdmin?: boolean;
			useOtherDoctor?: boolean;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			...(opts.extraHeaders ?? {}),
		};
		const hasBody =
			(opts.rawPayload !== undefined && opts.rawPayload !== null) ||
			opts.body !== undefined;
		if (hasBody && !headers["content-type"]) {
			headers["content-type"] = "application/json";
		}
		if (opts.useOtherAdmin) {
			headers[CLINIC_TOKEN_HEADER] = otherClinicToken;
			headers[STAFF_TOKEN_HEADER] = otherAdminToken;
		} else if (opts.useOtherDoctor) {
			headers[CLINIC_TOKEN_HEADER] = otherClinicToken;
			headers[STAFF_TOKEN_HEADER] = otherDoctorToken;
		} else {
			if (opts.withClinic !== false) {
				headers[CLINIC_TOKEN_HEADER] = clinicToken;
			}
			if (opts.withDoctor) {
				headers[STAFF_TOKEN_HEADER] = doctorToken;
			} else if (opts.withStaff) {
				headers[STAFF_TOKEN_HEADER] = staffToken;
			}
		}
		const baseOpts = { method, url, headers };
		const response =
			opts.rawPayload !== undefined && opts.rawPayload !== null
				? await app.inject({ ...baseOpts, payload: opts.rawPayload })
				: opts.body !== undefined
					? await app.inject({ ...baseOpts, payload: JSON.stringify(opts.body) })
					: await app.inject(baseOpts);
		const body = String(response.body || "");
		return {
			statusCode: response.statusCode,
			json: parseJsonRecord(body),
			body,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		// Receipts: secret must be set or 503; mismatch → 401. Use known secret.
		process.env.DENTE_COMMUNICATION_RECEIPT_SECRET = "receipt-test-secret-zz";
		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await registerClinicalRoutes(app);
		await registerDiaryRoutes(app);
		await registerTemplateRoutes(app);
		await registerCommunicationReceiptRoutes(app);
		await registerCommunicationOutboxRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID, name: "NextCastsBody Fixture Clinic A" });
				await tx.insert(users).values([
					{
						id: ADMIN_USER_ID,
						organizationId: ORG_ID,
						fullName: "Администратор NextCasts А",
						role: "admin",
						isActive: true,
					},
					{
						id: DOCTOR_USER_ID,
						organizationId: ORG_ID,
						fullName: "Врач NextCasts А",
						role: "doctor",
						isActive: true,
					},
				]);
				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Игорь Андреевич",
				});
				await tx.insert(visits).values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
				});
				await tx.insert(visitDiaries).values({
					id: DIARY_ID,
					organizationId: ORG_ID,
					visitId: VISIT_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_USER_ID,
					content: "Запись клиники А",
				});
				await tx.insert(protocolTemplates).values({
					id: TEMPLATE_ID,
					organizationId: ORG_ID,
					title: "Приватный протокол клиники А",
					specialty: "therapist",
				});
			});

			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: OTHER_ORG_ID, name: "NextCastsBody Fixture Clinic Б" });
				await tx.insert(users).values([
					{
						id: OTHER_ADMIN_USER_ID,
						organizationId: OTHER_ORG_ID,
						fullName: "Администратор NextCasts Б",
						role: "admin",
						isActive: true,
					},
					{
						id: OTHER_DOCTOR_USER_ID,
						organizationId: OTHER_ORG_ID,
						fullName: "Врач NextCasts Б",
						role: "doctor",
						isActive: true,
					},
				]);
			});

			const adminSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ADMIN_USER_ID, fullName: "Администратор NextCasts А", role: "admin" },
			});
			const doctorSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_USER_ID, fullName: "Врач NextCasts А", role: "doctor" },
			});
			const otherAdminSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_ADMIN_USER_ID, fullName: "Администратор NextCasts Б", role: "admin" },
			});
			const otherDoctorSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_DOCTOR_USER_ID, fullName: "Врач NextCasts Б", role: "doctor" },
			});
			staffToken = adminSession.staffToken;
			doctorToken = doctorSession.staffToken;
			otherAdminToken = otherAdminSession.staffToken;
			otherDoctorToken = otherDoctorSession.staffToken;
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_USER_ID, OTHER_ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_USER_ID, OTHER_ORG_ID);
		await app?.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	// ── clinical recent-patients ───────────────────────────────────────

	test("POST /api/hr/recent-patients без staff → 401/403 (не 400 body)", async () => {
		const r = await inject("POST", "/api/hr/recent-patients", {
			body: { patientId: ORG_ID },
			withClinic: true,
			withStaff: false,
		});
		assert.ok(r.statusCode === 401 || r.statusCode === 403, r.body);
		assert.notEqual(r.statusCode, 400);
	});

	test("POST /api/hr/recent-patients без Idempotency-Key → 400 IdempotencyKeyRequired", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/hr/recent-patients", {
			body: {},
			withStaff: true,
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "IdempotencyKeyRequired");
	});

	test("POST /api/hr/recent-patients {} → 400 PatientIdRequired ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/hr/recent-patients", {
			body: {},
			withStaff: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "PatientIdRequired");
	});

	test("POST /api/hr/recent-patients array → 400 ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/hr/recent-patients", {
			body: [1, 2],
			withStaff: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "PatientIdRequired");
	});

	// ── diary upsert POST /api/diaries ──────────────────────────────────

	test("POST /api/diaries without auth → 401 (не 400 body oracle)", async () => {
		const r = await inject("POST", "/api/diaries", {
			body: { visitId: ENTRY_ID, patientId: ENTRY_ID },
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.json.error, "ValidationError");
	});

	test("POST /api/diaries array body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/diaries", {
			body: [],
			withClinic: true,
			withDoctor: true,
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /дневник|visitId|patientId/i);
	});

	test("POST /api/diaries JSON null → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/diaries", {
			rawPayload: "null",
			withClinic: true,
			withDoctor: true,
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST /api/diaries {} → 400 ValidationError (missing UUIDs) ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/diaries", {
			body: {},
			withClinic: true,
			withDoctor: true,
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /дневник|visitId|patientId/i);
	});

	test("POST /api/diaries bad uuid → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/diaries", {
			body: { visitId: "not-a-uuid", patientId: "also-bad" },
			withClinic: true,
			withDoctor: true,
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	// ── diary lock / revise ────────────────────────────────────────────

	test("POST diary lock без auth → 401 (не 400 body)", async () => {
		const r = await inject("POST", `/api/diaries/${ENTRY_ID}/lock`, {
			body: {},
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
	});

	test("POST diary lock array body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", `/api/diaries/${ENTRY_ID}/lock`, {
			body: [],
			withClinic: true,
			withDoctor: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST diary revise array body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", `/api/diaries/${ENTRY_ID}/revise`, {
			body: [],
			withClinic: true,
			withDoctor: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	// ── templates create ───────────────────────────────────────────────

	test("POST /api/templates без auth → 401", async () => {
		const r = await inject("POST", "/api/templates", {
			body: { title: "x" },
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
	});

	test("POST /api/templates от роли admin → 403 PermissionDenied", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/templates", {
			body: { title: "Попытка администратора" },
			withClinic: true,
			withStaff: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 403, r.body);
		assert.equal(r.json.error, "PermissionDenied");
	});

	test("POST /api/templates {} → 400 Title required ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/templates", {
			body: {},
			withClinic: true,
			withDoctor: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "Title required");
		assert.match(String(r.json.message), /назван/i);
	});

	test("POST /api/templates null-like empty title → 400 ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/templates", {
			body: { title: "   " },
			withClinic: true,
			withDoctor: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "Title required");
	});

	test("POST /api/templates array body → 400 ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/templates", {
			body: [],
			withClinic: true,
			withDoctor: true,
			extraHeaders: { "idempotency-key": generateUuidV7() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
	});

	// ── communication receipts (webhook: non-object → accepted 0) ────

	test("POST receipts/smsru non-object body + secret → 200 accepted 0 ≠ 500", async () => {
		const r = await inject("POST", "/api/communications/receipts/smsru", {
			body: [],
			withClinic: false,
			extraHeaders: { "x-dente-receipt-secret": "receipt-test-secret-zz" },
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.accepted, 0);
	});

	test("POST receipts/smsru без секрета → 401/503 ≠ 500", async () => {
		const r = await inject("POST", "/api/communications/receipts/smsru", {
			body: { data: "1=100" },
			withClinic: false,
		});
		assert.ok(r.statusCode === 401 || r.statusCode === 503, r.body);
		assert.notEqual(r.statusCode, 500);
	});

	// ── outbox dispatch batchSize ──────────────────────────────────────

	test("POST outbox/dispatch без auth → 401 ≠ 500", async () => {
		const r = await inject("POST", "/api/communications/outbox/dispatch", {
			body: { batchSize: 10 },
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
	});

	test("POST outbox/dispatch array body → 200 (default batch, no 500)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/communications/outbox/dispatch", {
			body: [],
			withClinic: true,
			withStaff: true,
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.ok(r.json.report, r.body);
	});

	// ── 3 hard tenant-isolation invariants ─────────────────────────────

	test("unauth + spoof x-organization-id/organizationid → 401 across all protected routes", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};
		for (const req of [
			{ method: "GET" as const, url: "/api/hr/recent-patients" },
			{ method: "POST" as const, url: "/api/hr/recent-patients", body: { patientId: PATIENT_ID } },
			{ method: "POST" as const, url: "/api/diaries", body: { visitId: VISIT_ID, patientId: PATIENT_ID } },
			{ method: "GET" as const, url: `/api/diaries/${DIARY_ID}/revisions` },
			{ method: "GET" as const, url: "/api/templates" },
			{ method: "POST" as const, url: "/api/templates", body: { title: "Подмена" } },
			{ method: "POST" as const, url: "/api/communications/outbox/dispatch", body: { batchSize: 5 } },
		]) {
			const r = await inject(req.method, req.url, {
				body: req.body,
				withClinic: false,
				extraHeaders: spoofHeaders,
			});
			assert.equal(r.statusCode, 401, `${req.method} ${req.url}: ${r.body}`);
		}
	});

	test("signed OTHER_ORG + spoof x-organization-id cannot access ORG_A templates, diary, or visit", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const tplRes = await inject("GET", "/api/templates", {
			useOtherDoctor: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(tplRes.statusCode, 200, tplRes.body);
		assert.equal(extractIds(tplRes.json.templates).has(TEMPLATE_ID), false, tplRes.body);

		const revRes = await inject("GET", `/api/diaries/${DIARY_ID}/revisions`, {
			useOtherDoctor: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(revRes.statusCode, 404, revRes.body);

		const upsertRes = await inject("POST", "/api/diaries", {
			useOtherDoctor: true,
			extraHeaders: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			body: { visitId: VISIT_ID, patientId: PATIENT_ID },
		});
		assert.equal(upsertRes.statusCode, 403, upsertRes.body);
		assert.equal(upsertRes.json.error, "VisitNotInClinic");

		const recentRes = await inject("GET", "/api/hr/recent-patients", {
			useOtherAdmin: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(recentRes.statusCode, 200, recentRes.body);
		assert.equal(extractIds(recentRes.json.patients ?? recentRes.json.recentPatients).has(PATIENT_ID), false, recentRes.body);
	});

	test("FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates patients, visits, visit_diaries, protocol_templates", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["patients", "visits", "visit_diaries", "protocol_templates"],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: visitDiaries.id }).from(visitDiaries).where(eq(visitDiaries.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: protocolTemplates.id }).from(protocolTemplates).where(eq(protocolTemplates.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["patients", "visits", "visit_diaries", "protocol_templates"],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.id, VISIT_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: visitDiaries.id }).from(visitDiaries).where(eq(visitDiaries.id, DIARY_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: protocolTemplates.id }).from(protocolTemplates).where(eq(protocolTemplates.id, TEMPLATE_ID))).length,
					1,
				);
			},
		);
	});
});
