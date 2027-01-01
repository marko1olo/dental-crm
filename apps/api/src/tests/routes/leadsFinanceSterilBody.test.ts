/**
 * Gameplay inject: leads + finance_family + sterilization body Zod guards & tenant isolation.
 *
 * AUTH-first: no clinic/staff token or spoofed x-organization-id → 401, not 400 body oracle.
 * Signed OTHER_ORG session + spoofed x-organization-id → 404 / empty scope (no ORG_A leak).
 * Direct PG18 check via withTxLocalRlsTesterRole (NOSUPERUSER NOBYPASSRLS) → 0 foreign rows.
 * Non-object body (null/array) → 400 ValidationError ≠ 500.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	crmLeads,
	familyGroups,
	organizations,
	sterilizationLogs,
	users,
} from "../../db/schema.js";
import { registerFamilyFinanceRoutes } from "../../routes/finance_family.js";
import { registerLeadsRoutes } from "../../routes/leads.js";
import { registerSanpinSterilizationRoutes as registerSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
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

const NS = "leadsFinanceSterilBody";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 2);
const USER_ID = fixtureUuid(NS, 11);
const OTHER_USER_ID = fixtureUuid(NS, 12);
const LEAD_ID = fixtureUuid(NS, 21);
const FAMILY_ID = fixtureUuid(NS, 31);
const STERIL_ID = fixtureUuid(NS, 41);
const TEST_SECRET = "leads-finance-steril-body-rls-secret-".padEnd(48, "k");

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
			"[leadsFinanceSterilBody] Non-JSON response body:",
			err instanceof Error ? err.message : String(err),
		);
		return {};
	}
}

function extractIdSet(value: unknown): Set<string> {
	const ids = new Set<string>();
	if (!Array.isArray(value)) return ids;
	for (const item of value) {
		if (item && typeof item === "object") {
			const id = Reflect.get(item, "id");
			if (typeof id === "string") ids.add(id);
		}
	}
	return ids;
}

describe("leads + finance_family + sterilization — body guards & RLS (AUTH-first; inject)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
	};
	let app: FastifyInstance;
	let databaseAvailable = true;
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	async function inject(
		method: "POST" | "PUT" | "PATCH" | "GET",
		url: string,
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			withClinic?: boolean;
			withStaff?: boolean;
			useOtherOrg?: boolean;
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
		if (opts.useOtherOrg) {
			headers[CLINIC_TOKEN_HEADER] = otherClinicToken;
			headers[STAFF_TOKEN_HEADER] = otherStaffToken;
		} else {
			if (opts.withClinic !== false) {
				headers[CLINIC_TOKEN_HEADER] = clinicToken;
			}
			if (opts.withStaff !== false) {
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
		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await registerLeadsRoutes(app);
		await registerFamilyFinanceRoutes(app);
		await registerSterilizationRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID, name: "Клиника Лиды и Касса А" });
				await tx.insert(users).values({
					id: USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Клиники А",
					role: "admin",
					isActive: true,
				});
				await tx.insert(crmLeads).values({
					id: LEAD_ID,
					organizationId: ORG_ID,
					name: "Лид Клиники А",
					status: "new",
				});
				await tx.insert(familyGroups).values({
					id: FAMILY_ID,
					organizationId: ORG_ID,
					name: "Семья Клиники А",
					groupName: "Семья Клиники А",
				});
				await tx.insert(sterilizationLogs).values({
					id: STERIL_ID,
					organizationId: ORG_ID,
					deviceName: "Автоклав Клиники А",
					cycleNumber: 7,
					itemsDescription: "Лотки Клиники А",
					temperatureCelsius: "134.0",
					pressureBar: "2.15",
					durationMin: 5,
				});
			});

			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: OTHER_ORG_ID, name: "Клиника Лиды и Касса Б" });
				await tx.insert(users).values({
					id: OTHER_USER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Администратор Клиники Б",
					role: "admin",
					isActive: true,
				});
			});

			const orgSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: USER_ID, fullName: "Администратор Клиники А", role: "admin" },
			});
			const otherSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_USER_ID, fullName: "Администратор Клиники Б", role: "admin" },
			});
			staffToken = orgSession.staffToken;
			otherStaffToken = otherSession.staffToken;
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_USER_ID, OTHER_ORG_ID);
		await app?.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	// ── leads ──────────────────────────────────────────────────────────

	test("POST /api/leads without auth → 401 (not 400 body)", async () => {
		const r = await inject("POST", "/api/leads", {
			body: { name: "Тихонов" },
			withClinic: false,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 400);
		assert.notEqual(r.statusCode, 500);
	});

	test("POST /api/leads clinic only (no staff) → 401 StaffAuthRequired", async () => {
		const r = await inject("POST", "/api/leads", {
			body: { name: "Тихонов" },
			withClinic: true,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.ok(
			r.json.error === "StaffAuthRequired" || r.json.error === "AuthRequired",
			r.body,
		);
		assert.notEqual(r.statusCode, 400);
	});

	test("POST /api/leads array body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/leads", { body: [] });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /лид|имя/i);
	});

	test("POST /api/leads JSON null → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/leads", { rawPayload: "null" });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST /api/leads {} → 400 ValidationError (empty name)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/leads", { body: {} });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("PATCH /api/leads/:id/status array → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("PATCH", `/api/leads/${LEAD_ID}/status`, {
			body: [],
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("PATCH /api/leads/:id null body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("PATCH", `/api/leads/${LEAD_ID}`, {
			rawPayload: "null",
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST /api/leads/:id/convert array → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", `/api/leads/${LEAD_ID}/convert`, {
			body: [1, 2],
			extraHeaders: { "idempotency-key": randomUUID() },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /конверт|дат|кресл|врач/i);
	});

	test("POST /api/leads/:id/create-patient without auth → 401 (not 500)", async () => {
		const r = await inject("POST", `/api/leads/${LEAD_ID}/create-patient`, {
			body: {},
			withClinic: false,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 500);
	});

	test("POST /api/leads/:id/create-patient clinic only → 401 StaffAuthRequired", async () => {
		const r = await inject("POST", `/api/leads/${LEAD_ID}/create-patient`, {
			body: {},
			withClinic: true,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.ok(
			r.json.error === "StaffAuthRequired" || r.json.error === "AuthRequired",
			r.body,
		);
		assert.notEqual(r.statusCode, 400);
	});

	test("PATCH /api/leads/:id/status invalid status → 400 ValidationError", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("PATCH", `/api/leads/${LEAD_ID}/status`, {
			body: { status: "unknown_stage" },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
	});

	// ── finance_family ─────────────────────────────────────────────────

	test("POST /api/finance/family without auth → 401 (not 400 body)", async () => {
		const r = await inject("POST", "/api/finance/family", {
			body: { name: "Семья" },
			withClinic: false,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 400);
		assert.notEqual(r.statusCode, 500);
	});

	test("POST /api/finance/family array body → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/finance/family", { body: [] });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /семейн|имя/i);
	});

	test("POST /api/finance/family null → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/finance/family", {
			rawPayload: "null",
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("PUT /api/finance/family/:id array → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("PUT", `/api/finance/family/${FAMILY_ID}`, {
			body: [],
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST /api/finance/family/pay array → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/finance/family/pay", { body: [] });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /оплат|семей|рубл/i);
	});

	test("POST /api/finance/family/pay {} → 400 ValidationError ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/finance/family/pay", { body: {} });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST /api/finance/family/topup array → 400 ValidationError (already safeParse)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/finance/family/topup", { body: [] });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /пополнен|рубл/i);
	});

	// ── sterilization ──────────────────────────────────────────────────

	test("POST /api/sanpin/sterilization without auth → 401 (not 400 body)", async () => {
		const r = await inject("POST", "/api/sanpin/sterilization", {
			body: {
				deviceName: "Автоклав 1",
				cycleNumber: 1,
				itemsDescription: "Лотки",
				temperatureCelsius: 134,
				pressureBar: 2.1,
				durationMin: 5,
			},
			withClinic: false,
			withStaff: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 400);
		assert.notEqual(r.statusCode, 500);
	});

	test("POST /api/sanpin/sterilization/quick-norm array → 400 ≠ 500", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/sanpin/sterilization/quick-norm", { body: [] });
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
	});

	// ── 3 hard tenant-isolation invariants ─────────────────────────────

	test("unauth + spoof x-organization-id/organizationid → 401 across leads, family, sterilization", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};
		for (const req of [
			{ method: "GET" as const, url: "/api/leads" },
			{ method: "POST" as const, url: "/api/leads", body: { name: "Подмена" } },
			{ method: "PATCH" as const, url: `/api/leads/${LEAD_ID}/status`, body: { status: "contacted" } },
			{ method: "GET" as const, url: "/api/finance/family" },
			{ method: "POST" as const, url: "/api/finance/family", body: { name: "Подмена" } },
			{ method: "PUT" as const, url: `/api/finance/family/${FAMILY_ID}`, body: { name: "Подмена" } },
			{ method: "GET" as const, url: "/api/sanpin/sterilization" },
			{ method: "POST" as const, url: "/api/sanpin/sterilization/quick-norm", body: {} },
		]) {
			const r = await inject(req.method, req.url, {
				body: req.body,
				withClinic: false,
				withStaff: false,
				extraHeaders: spoofHeaders,
			});
			assert.equal(r.statusCode, 401, `${req.method} ${req.url}: ${r.body}`);
		}
	});

	test("signed OTHER_ORG + spoof x-organization-id cannot read or mutate ORG_A rows", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const leadsRes = await inject("GET", "/api/leads", {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(leadsRes.statusCode, 200, leadsRes.body);
		assert.equal(extractIdSet(leadsRes.json.leads).has(LEAD_ID), false, leadsRes.body);

		const patchLeadRes = await inject("PATCH", `/api/leads/${LEAD_ID}/status`, {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
			body: { status: "contacted" },
		});
		assert.equal(patchLeadRes.statusCode, 404, patchLeadRes.body);

		const familiesRes = await inject("GET", "/api/finance/family", {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(familiesRes.statusCode, 200, familiesRes.body);
		const familyList = familiesRes.json.families ?? familiesRes.json.groups;
		assert.equal(extractIdSet(familyList).has(FAMILY_ID), false, familiesRes.body);

		const putFamilyRes = await inject("PUT", `/api/finance/family/${FAMILY_ID}`, {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
			body: { name: "Чужая правка" },
		});
		assert.ok(
			putFamilyRes.statusCode === 404 || putFamilyRes.statusCode === 403,
			putFamilyRes.body,
		);

		const sterilRes = await inject("GET", "/api/sanpin/sterilization", {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(sterilRes.statusCode, 200, sterilRes.body);
		const sterilList = sterilRes.json.logs ?? sterilRes.json.cycles;
		assert.equal(extractIdSet(sterilList).has(STERIL_ID), false, sterilRes.body);
	});

	test("FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates crm_leads, family_groups, sterilization_logs", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["crm_leads", "family_groups", "sterilization_logs"],
			},
			async (tx) => {
				const leakedLeads = await tx
					.select({ id: crmLeads.id })
					.from(crmLeads)
					.where(eq(crmLeads.organizationId, ORG_ID));
				assert.equal(leakedLeads.length, 0);

				const leakedFamilies = await tx
					.select({ id: familyGroups.id })
					.from(familyGroups)
					.where(eq(familyGroups.organizationId, ORG_ID));
				assert.equal(leakedFamilies.length, 0);

				const leakedSteril = await tx
					.select({ id: sterilizationLogs.id })
					.from(sterilizationLogs)
					.where(eq(sterilizationLogs.organizationId, ORG_ID));
				assert.equal(leakedSteril.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["crm_leads", "family_groups", "sterilization_logs"],
			},
			async (tx) => {
				const ownLead = await tx
					.select({ id: crmLeads.id })
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_ID));
				assert.equal(ownLead.length, 1);

				const ownFamily = await tx
					.select({ id: familyGroups.id })
					.from(familyGroups)
					.where(eq(familyGroups.id, FAMILY_ID));
				assert.equal(ownFamily.length, 1);

				const ownSteril = await tx
					.select({ id: sterilizationLogs.id })
					.from(sterilizationLogs)
					.where(eq(sterilizationLogs.id, STERIL_ID));
				assert.equal(ownSteril.length, 1);
			},
		);
	});
});
