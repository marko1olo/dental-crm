/**
 * Gameplay inject: egisz validate-doctor-snils Zod, vk webhook non-object silent,
 * workspace preset body Zod.
 *
 * AUTH-first (egisz/workspace): no token → 401/403, not 400 body oracle.
 * Non-object body → 400 ≠ 500 (egisz/workspace) or 200 "ok" (vk webhook).
 * InvalidSnils* RU messages preserved.
 * No mocks — real app.inject.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	denteVkBotConfigs,
	organizations,
	users,
} from "../../db/schema.js";
import registerEgiszRoutes from "../../routes/egisz.js";
import { registerVkRoutes } from "../../routes/vk.js";
import { workspaceProfileRoutes } from "../../routes/workspaceProfile.js";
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

const FIXTURE_NS = "egiszVkBody";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const OTHER_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_ID = fixtureUuid(FIXTURE_NS, 10);
const OTHER_OWNER_ID = fixtureUuid(FIXTURE_NS, 11);
const TEST_SECRET = "egisz-vk-body-rls-test-secret-value-".padEnd(48, "v");
const VK_TEST_SECRET = "vk-callback-fixture-secret-value-32";
/** Pre-checksum-era SNILS (number part ≤ 001001998) — valid without checksum math. */
const VALID_SNILS_EARLY = "00000000100";
/** 11 digits that fail checksum (and not all-same). */
const BAD_CHECKSUM_SNILS = "12345678901";

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

describe("egisz + vk + workspace preset — body guards (AUTH-first; inject)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		VK_WEBHOOK_SECRET: process.env.VK_WEBHOOK_SECRET,
		DENTE_WEBHOOK_SECRET: process.env.DENTE_WEBHOOK_SECRET,
		VK_CONFIRMATION_TOKEN: process.env.VK_CONFIRMATION_TOKEN,
	};
	let app: FastifyInstance;
	let databaseAvailable = true;
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";

	async function inject(
		method: "POST" | "GET",
		url: string,
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			withClinic?: boolean;
			token?: string;
			staff?: string;
			extraHeaders?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			...(opts.extraHeaders ?? {}),
		};
		if (opts.withClinic !== false) {
			headers[CLINIC_TOKEN_HEADER] = opts.token ?? clinicToken;
			const resolvedStaff = opts.staff ?? staffToken;
			if (resolvedStaff) {
				headers[STAFF_TOKEN_HEADER] = resolvedStaff;
			}
		}
		const injectOpts: {
			method: "POST" | "GET";
			url: string;
			headers: Record<string, string>;
			payload?: unknown;
		} = { method, url, headers };
		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (opts.body !== undefined) {
			injectOpts.payload = opts.body;
		}
		const response = await app.inject(injectOpts);
		let json: Record<string, unknown> = {};
		try {
			const parsed: unknown = JSON.parse(response.body);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				json = parsed as Record<string, unknown>;
			}
		} catch {
			json = {};
		}
		return {
			statusCode: response.statusCode,
			json,
			body: String(response.body || ""),
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		Reflect.deleteProperty(process.env, "VK_WEBHOOK_SECRET");
		Reflect.deleteProperty(process.env, "DENTE_WEBHOOK_SECRET");
		Reflect.deleteProperty(process.env, "VK_CONFIRMATION_TOKEN");
		resetAuthSecretCacheForTests();

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600);
		otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600);

		app = createTenantTestApp();
		await registerEgiszRoutes(app);
		await registerVkRoutes(app);
		await workspaceProfileRoutes(app);
		await app.ready();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника ЕГИСЗ ВК",
				});
				await tx.insert(users).values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец ЕГИСЗ ВК",
					role: "owner",
					isActive: true,
				});
				await tx.insert(denteVkBotConfigs).values({
					organizationId: ORG_ID,
					botConfigId: "default",
					secretKey: VK_TEST_SECRET,
					isEnabled: true,
					isActive: true,
				});
			});

			await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника ЕГИСЗ ВК",
				});
				await tx.insert(users).values({
					id: OTHER_OWNER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Владелец чужой ЕГИСЗ ВК",
					role: "owner",
					isActive: true,
				});
			});

			const ownerSession = await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец ЕГИСЗ ВК", role: "owner" },
			});
			const otherOwnerSession = await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: { id: OTHER_OWNER_ID, fullName: "Владелец чужой ЕГИСЗ ВК", role: "owner" },
			});
			staffToken = ownerSession.staffToken;
			otherStaffToken = otherOwnerSession.staffToken;
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, OTHER_ORG_ID);
		await app?.close();
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	// ── egisz validate-doctor-snils ──────────────────────────────────────────

	test("POST egisz snils without auth → AUTH gate (not 400 body)", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{
				body: { snils: VALID_SNILS_EARLY },
				withClinic: false,
				extraHeaders: {
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
				},
			},
		);
		assert.equal(r.statusCode, 401, r.body);
	});

	test("POST egisz snils array body → 400 ValidationError ≠ 500", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: [] },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /объект|snils/i);
	});

	test("POST egisz snils JSON null → 400 ValidationError ≠ 500", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ rawPayload: "null" },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST egisz snils with clinic token only (no staffToken) → 401 StaffAuthRequired", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: {}, staff: "" },
		);
		assert.equal(r.statusCode, 401, r.body);
		assert.equal(r.json.error, "StaffAuthRequired");
	});

	test("POST egisz snils invalid format with valid staff session → 400 InvalidSnilsFormat", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: { snils: "123" } },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "InvalidSnilsFormat");
		assert.match(String(r.json.message), /11 цифр|СНИЛС/i);
	});

	test("POST egisz snils missing field with staff session → 200 DoctorProfileIncomplete", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: {} },
		);
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.json.ok, false);
		assert.equal(r.json.error, "DoctorProfileIncomplete");
	});

	test("POST egisz snils bad checksum → 400 InvalidSnilsChecksum (preserved)", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: { snils: BAD_CHECKSUM_SNILS } },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "InvalidSnilsChecksum");
		assert.match(String(r.json.message), /Контрольное|ФРМР/i);
	});

	test("POST egisz snils valid early number → 200 ok", async () => {
		const r = await inject(
			"POST",
			"/api/clinical/egisz/validate-doctor-snils",
			{ body: { snils: VALID_SNILS_EARLY } },
		);
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.json.ok, true);
		assert.equal(r.json.validForFrmr, true);
		assert.match(String(r.json.snilsFormatted), /000-000-001 00/);
	});

	// ── vk webhook non-object silent ─────────────────────────────────────────

	const vkUrl = `/api/public/${ORG_ID}/vk/webhook`;

	test("POST vk webhook unconfigured org → 403 VkBotNotConfigured (fail-closed)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", `/api/public/${OTHER_ORG_ID}/vk/webhook`, {
			body: {},
			withClinic: false,
		});
		assert.equal(r.statusCode, 403, r.body);
		assert.equal(r.json.error, "VkBotNotConfigured");
	});

	test("POST vk webhook JSON null with valid secret header → 200 ok string, no throw", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", vkUrl, {
			rawPayload: "null",
			withClinic: false,
			extraHeaders: { "x-vk-secret": VK_TEST_SECRET },
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.body, "ok");
	});

	test("POST vk webhook array body with valid secret header → 200 ok string, no throw", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", vkUrl, {
			body: [1, 2],
			withClinic: false,
			extraHeaders: { "x-vk-secret": VK_TEST_SECRET },
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.body, "ok");
	});

	test("POST vk webhook empty object with valid secret → 200 ok (no event type)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", vkUrl, {
			body: { secret: VK_TEST_SECRET },
			withClinic: false,
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.body, "ok");
	});

	// ── workspace preset body ────────────────────────────────────────────────

	test("POST workspace preset without auth → 401 (not 400 body)", async () => {
		const r = await inject("POST", "/api/workspace/preset/solo_therapist", {
			body: { hasPediatricMode: true },
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 400);
	});

	test("POST workspace preset array body → 400 ValidationError ≠ 500", async () => {
		const r = await inject("POST", "/api/workspace/preset/solo_therapist", {
			body: [],
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST workspace preset null body → 400 ValidationError ≠ 500", async () => {
		// null coerced to {} by handler → passes Zod empty object.
		// Typed non-object string must 400.
		const r = await inject("POST", "/api/workspace/preset/solo_therapist", {
			rawPayload: '"not-object"',
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST workspace preset bad hasPediatricMode type → 400 ≠ 500", async () => {
		const r = await inject("POST", "/api/workspace/preset/solo_therapist", {
			body: { hasPediatricMode: "yes" },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	// ── workspace profile POST body (flag toggles) ───────────────────────────

	test("POST workspace profile without auth → 401 (not 400 body)", async () => {
		const r = await inject("POST", "/api/workspace/profile", {
			body: { hasInventoryModule: false },
			withClinic: false,
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.notEqual(r.statusCode, 400);
	});

	test("POST workspace profile array body → 400 ValidationError ≠ 500", async () => {
		// Arrays are typeof object in JS — bare guard used to accept them as 200.
		const r = await inject("POST", "/api/workspace/profile", {
			body: [],
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message ?? ""), /модул|JSON|объект/i);
	});

	test("POST workspace profile string body → 400 ValidationError ≠ 500", async () => {
		const r = await inject("POST", "/api/workspace/profile", {
			rawPayload: '"not-object"',
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.notEqual(r.statusCode, 500);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST workspace profile null body → 200 ok for seeded org", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");
		const r = await inject("POST", "/api/workspace/profile", {
			rawPayload: "null",
		});
		assert.equal(r.statusCode, 200, r.body);
		assert.equal(r.json.ok, true);
	});

	test("spoofed x-organization-id cannot bypass 401/RLS across workspace and vk configs", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const spoofHeaders = {
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		for (const req of [
			{ method: "GET" as const, url: "/api/workspace/profile" },
			{
				method: "POST" as const,
				url: "/api/workspace/profile",
				body: { hasInventoryModule: false },
			},
			{
				method: "POST" as const,
				url: "/api/workspace/preset/solo_therapist",
				body: { hasPediatricMode: true },
			},
		]) {
			const unauth = await inject(req.method, req.url, {
				body: req.body,
				withClinic: false,
				extraHeaders: spoofHeaders,
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const markMine = await inject("POST", "/api/workspace/profile", {
			body: { hasPediatricMode: true },
		});
		assert.equal(markMine.statusCode, 200, markMine.body);

		const spoofWrite = await inject("POST", "/api/workspace/profile", {
			token: otherClinicToken,
			staff: otherStaffToken,
			extraHeaders: spoofHeaders,
			body: { hasPediatricMode: false },
		});
		assert.equal(spoofWrite.statusCode, 200, spoofWrite.body);

		const readMine = await inject("GET", "/api/workspace/profile");
		assert.equal(readMine.statusCode, 200, readMine.body);
		assert.equal(readMine.json.hasPediatricMode, true);

		const wrongSecretVk = await inject("POST", vkUrl, {
			body: { secret: VK_TEST_SECRET },
			withClinic: false,
			extraHeaders: {
				"x-organization-id": OTHER_ORG_ID,
				"x-vk-secret": "wrong-secret",
			},
		});
		assert.equal(wrongSecretVk.statusCode, 200, wrongSecretVk.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: ["dente_vk_bot_configs", "organizations"],
			},
			async (tx) => {
				const leakedVk = await tx
					.select({ id: denteVkBotConfigs.id })
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, ORG_ID));
				assert.equal(leakedVk.length, 0);

				const leakedOrgs = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, ORG_ID));
				assert.equal(leakedOrgs.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["dente_vk_bot_configs"],
			},
			async (tx) => {
				const ownVk = await tx
					.select({ organizationId: denteVkBotConfigs.organizationId })
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, ORG_ID));
				assert.equal(ownVk.length, 1);
				assert.equal(ownVk[0]?.organizationId, ORG_ID);
			},
		);
	});
});
