/**
 * ═══════════════════════════════════════════════════════════════════════════
 * N3.HEALTH VIPNET EGISZ ROUTES COMPREHENSIVE TEST SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import registerEgiszRoutes from "../../routes/egisz.js";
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

const NS = "n3HealthRoutes";
const ORG_ID = fixtureUuid(NS, 1);
const OTHER_ORG_ID = fixtureUuid(NS, 2);
const ADMIN_USER_ID = fixtureUuid(NS, 11);
const OTHER_ADMIN_USER_ID = fixtureUuid(NS, 12);
const TEST_SECRET = "n3-health-egisz-routes-rls-secret-".padEnd(48, "n");
const ORG_DB_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.11111";
const ORG_DB_ID_LPU = "aaaa1111-2222-3333-4444-555555555555";
const ORG_DB_AUTH_GUID = "bbbb1111-2222-3333-4444-555555555555";
const ORG_DB_TOKEN = "N3 org-a-db-token-47276d92"; // gitleaks:allow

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
			"[n3HealthRoutes] Non-JSON response body:",
			err instanceof Error ? err.message : String(err),
		);
		return {};
	}
}

describe("N3.Health ViPNet EGISZ Fastify Routes", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		EGISZ_N3_AUTH_GUID: process.env.EGISZ_N3_AUTH_GUID,
		EGISZ_N3_ID_LPU: process.env.EGISZ_N3_ID_LPU,
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
		EGISZ_N3_EVENTLOG_TOKEN: process.env.EGISZ_N3_EVENTLOG_TOKEN,
		EGISZ_N3_VIPNET_ACTIVE: process.env.EGISZ_N3_VIPNET_ACTIVE,
	};
	let app: FastifyInstance;
	let databaseAvailable = true;
	let orgHeaders: Record<string, string> = {};
	let otherOrgHeaders: Record<string, string> = {};

	async function inject(
		method: "POST" | "GET",
		url: string,
		opts: {
			body?: unknown;
			withClinic?: boolean;
			useOtherOrg?: boolean;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
			...(opts.useOtherOrg
				? otherOrgHeaders
				: opts.withClinic !== false
					? orgHeaders
					: {}),
			...(opts.extraHeaders ?? {}),
		};
		const baseOpts = { method, url, headers };
		const response =
			opts.body !== undefined
				? await app.inject({ ...baseOpts, payload: JSON.stringify(opts.body) })
				: await app.inject(baseOpts);

		return {
			status: response.statusCode,
			json: parseJsonRecord(response.body),
			body: response.body,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;

		// Set test env variables for N3.Health ViPNet (fixtures)
		process.env.EGISZ_N3_AUTH_GUID = "11111111-2222-3333-4444-555555555555";
		process.env.EGISZ_N3_ID_LPU = "22222222-3333-4444-5555-666666666666";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.99999";
		process.env.EGISZ_N3_EVENTLOG_TOKEN = "N3 fixture-test-token-47276d92"; // gitleaks:allow
		process.env.EGISZ_N3_VIPNET_ACTIVE = "1";

		resetAuthSecretCacheForTests();

		const clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		const otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await registerEgiszRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID, name: "Клиника ЕГИСЗ А" });
				await tx.insert(users).values({
					id: ADMIN_USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор ЕГИСЗ А",
					role: "admin",
					isActive: true,
				});
			});

			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: OTHER_ORG_ID, name: "Клиника ЕГИСЗ Б" });
				await tx.insert(users).values({
					id: OTHER_ADMIN_USER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Администратор ЕГИСЗ Б",
					role: "admin",
					isActive: true,
				});
			});

			const orgSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ADMIN_USER_ID, fullName: "Администратор ЕГИСЗ А", role: "admin" },
			});
			const otherSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_ADMIN_USER_ID, fullName: "Администратор ЕГИСЗ Б", role: "admin" },
			});
			orgHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: orgSession.staffToken,
			};
			otherOrgHeaders = {
				[CLINIC_TOKEN_HEADER]: otherClinicToken,
				[STAFF_TOKEN_HEADER]: otherSession.staffToken,
			};
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_USER_ID, OTHER_ORG_ID);
		await app?.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("GET /api/egisz/n3health/status requires authentication", async () => {
		const res = await inject("GET", "/api/egisz/n3health/status", { withClinic: false });
		assert.equal(res.status, 401, res.body);
	});

	test("GET /api/egisz/n3health/status returns configured status with masked tokens", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const res = await inject("GET", "/api/egisz/n3health/status");
		assert.equal(res.status, 200, res.body);
		assert.equal(res.json.ok, true);
		assert.equal(res.json.configured, true);
		assert.equal(res.json.clinicOid, "1.2.643.5.1.13.13.12.2.77.99999");
		assert.equal(res.json.idLpu, "22222222-3333-4444-5555-666666666666");
		// Secret tokens are masked
		assert.ok(String(res.json.authGuidMasked).includes("..."));
		assert.ok(!String(res.json.authGuidMasked).includes("11111111-2222-3333-4444-555555555555"));
	});

	test("POST /api/egisz/n3health/config validates payload and rejects malformed input with 400", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const res = await inject("POST", "/api/egisz/n3health/config", {
			body: { timeoutMs: "not-a-number" },
		});
		assert.equal(res.status, 400, res.body);
		assert.equal(res.json.ok, false);
		assert.equal(res.json.error, "ValidationError");
	});

	test("Removed 2FP raw N3 SOAP/FHIR proxy routes return 404 (traffic routes through egisz_outbox)", async () => {
		const removedRoutes: Array<{ method: "GET" | "POST"; url: string; body?: unknown }> = [
			{ method: "POST", url: "/api/egisz/n3health/emk/add-document", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/send-document", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/emk/close-case", body: {} },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/status/DOC-DENT-001" },
			{ method: "POST", url: "/api/egisz/n3health/eventlog/reexport", body: {} },
			{ method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/codesystem?oid=1.2.643" },
			{ method: "GET", url: "/api/egisz/n3health/nsi/valueset?url=http://example.test" },
			{ method: "POST", url: "/api/egisz/n3health/pix/add-patient", body: {} },
			{ method: "POST", url: "/api/egisz/n3health/pix/find-patients", body: {} },
		];
		for (const route of removedRoutes) {
			const res = await inject(route.method, route.url, route.body ? { body: route.body } : {});
			assert.equal(
				res.status,
				404,
				`Expected removed 2FP route ${route.method} ${route.url} to return 404, got ${res.status}`,
			);
		}
	});

	test("unauth + spoof x-organization-id/organizationid → 401 and OTHER_ORG spoof cannot read/overwrite ORG_A config under FORCE RLS", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const unauthGet = await inject("GET", "/api/egisz/n3health/status", {
			withClinic: false,
			extraHeaders: spoofHeaders,
		});
		assert.equal(unauthGet.status, 401, unauthGet.body);

		const unauthPost = await inject("POST", "/api/egisz/n3health/config", {
			withClinic: false,
			extraHeaders: spoofHeaders,
			body: { clinicOid: ORG_DB_CLINIC_OID },
		});
		assert.equal(unauthPost.status, 401, unauthPost.body);

		const saveRes = await inject("POST", "/api/egisz/n3health/config", {
			body: {
				authGuid: ORG_DB_AUTH_GUID,
				idLpu: ORG_DB_ID_LPU,
				clinicOid: ORG_DB_CLINIC_OID,
				eventLogToken: ORG_DB_TOKEN,
				isVipnetChannelActive: true,
			},
		});
		assert.equal(saveRes.status, 200, saveRes.body);
		assert.equal(saveRes.json.clinicOid, ORG_DB_CLINIC_OID);

		const otherStatus = await inject("GET", "/api/egisz/n3health/status", {
			useOtherOrg: true,
			extraHeaders: spoofHeaders,
		});
		assert.equal(otherStatus.status, 200, otherStatus.body);
		assert.equal(otherStatus.json.source, "environment");
		assert.notEqual(otherStatus.json.clinicOid, ORG_DB_CLINIC_OID);
		assert.notEqual(otherStatus.json.idLpu, ORG_DB_ID_LPU);

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["organizations"] },
			async (tx) => {
				const leakedOrgs = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, ORG_ID));
				assert.equal(leakedOrgs.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: ["organizations"] },
			async (tx) => {
				const ownOrgs = await tx
					.select({
						id: organizations.id,
						flags: organizations.workspaceFeatureFlags,
					})
					.from(organizations)
					.where(eq(organizations.id, ORG_ID));
				assert.equal(ownOrgs.length, 1);
				const leakedOther = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, OTHER_ORG_ID));
				assert.equal(leakedOther.length, 0);
				const savedCfg =
					ownOrgs[0]?.flags && typeof ownOrgs[0].flags === "object"
						? Reflect.get(ownOrgs[0].flags, "n3HealthVipnetConfig")
						: null;
				assert.equal(
					savedCfg && typeof savedCfg === "object"
						? Reflect.get(savedCfg, "clinicOid")
						: null,
					ORG_DB_CLINIC_OID,
				);
			},
		);
	});
});
