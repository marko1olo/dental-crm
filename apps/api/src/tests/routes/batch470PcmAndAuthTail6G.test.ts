/**
 * batch470PcmAndAuthTail6G.test.ts
 *
 * Real PG18 FORCE RLS + Fastify integration tests for Batch470:
 * 1. networkShield loopback/NO_PROXY bypass & http.Agent vs https.Agent matching for ws:// vs wss://
 *    (root cause of batch436 #2c: ERR_INVALID_PROTOCOL Protocol "http:" not supported).
 * 2. GET/POST /api/settings/v2/test-connection reject bare clinicToken with 401 StaffAuthRequired;
 *    valid staffToken succeeds (200).
 * 3. PUT /api/settings/preferences rejects bare clinicToken with 401 StaffAuthRequired at routeFactory layer;
 *    GET /api/settings/preferences remains accessible for pre-PIN clinic display prefs.
 * 4. GET /api/settings/clinic rejects bare clinicToken with 401 StaffAuthRequired;
 *    valid staffToken succeeds (200).
 * 5. GET /api/auth/staff-directory is accessible with bare clinicToken AND low-privilege staffToken,
 *    returns ONLY { id, fullName, role, active } (zero INN/chairs/branches/emails/phones/hashes/PII),
 *    excludes inactive users & foreign tenant users (FORCE RLS isolation), and rejects unauthenticated (401).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import {
	createNetworkShieldWsAgent,
	getNetworkShieldWsAgent,
	shouldBypassProxyForTarget,
} from "../../ai/network/networkShield.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerSessionRoutes } from "../../routes/auth/sessionRoutes.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { registerUiPreferencesRoutes } from "../../routes/settings/uiPreferencesRoutes.js";
import { createConnectionTestersRoutes } from "../../routes/settingsV2/connectionTestersRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch470-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 10);
const ASSISTANT_A = fixtureUuid(NS, 11);
const INACTIVE_A = fixtureUuid(NS, 12);
const OWNER_B = fixtureUuid(NS, 20);
const TEST_SECRET = "batch470-pcm-and-auth-tail-secret-key-".padEnd(48, "z");

function readErrorCode(rawBody: string): string | null {
	try {
		const parsed: unknown = JSON.parse(rawBody);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const code: unknown = Reflect.get(parsed, "error");
			return typeof code === "string" ? code : null;
		}
	} catch {
		return null;
	}
	return null;
}

describe("Batch470: networkShield WS proxy protocol + final clinicToken cleanup (PG18 FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		USE_PROXY: process.env.USE_PROXY,
		GLOBAL_LLM_PROXY_URL: process.env.GLOBAL_LLM_PROXY_URL,
		NO_PROXY: process.env.NO_PROXY ?? process.env.no_proxy,
	};

	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let assistantTokenA = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch470 Clinic A",
				inn: "7701234470",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Секретный филиал B470",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					email: "owner-b470-secret@dente.local",
					phone: "+79994700001",
					fullName: "Владелец B470",
					role: "owner",
					isActive: true,
				},
				{
					id: ASSISTANT_A,
					organizationId: ORG_A,
					email: "assistant-b470-secret@dente.local",
					phone: "+79994700002",
					fullName: "Ассистент B470",
					role: "assistant",
					isActive: true,
				},
				{
					id: INACTIVE_A,
					organizationId: ORG_A,
					email: "inactive-b470@dente.local",
					fullName: "Уволенный B470",
					role: "doctor",
					isActive: false,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch470 Foreign Clinic B",
				inn: "7701234471",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				email: "foreign-owner-b470@dente.local",
				fullName: "Чужой Врач B470",
				role: "owner",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B470", role: "owner" },
			})
		).staffToken;
		assistantTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: ASSISTANT_A, fullName: "Ассистент B470", role: "assistant" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		registerSessionRoutes(app);
		registerClinicProfileRoutes(app);
		registerUiPreferencesRoutes(app);
		createConnectionTestersRoutes({
			fetchFn: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
		})(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(ASSISTANT_A, ORG_A);
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. networkShield bypasses ambient proxy on loopback/NO_PROXY and matches http.Agent vs https.Agent to ws:/wss:", () => {
		process.env.USE_PROXY = "true";
		process.env.GLOBAL_LLM_PROXY_URL = "socks5://192.0.2.10:1080";
		delete process.env.no_proxy;
		process.env.NO_PROXY = "internal.clinic.local,.lan.test";

		assert.equal(shouldBypassProxyForTarget("ws://127.0.0.1:4100/ws/gemini-live"), true);
		assert.equal(shouldBypassProxyForTarget("ws://localhost:4100/ws/gemini-live"), true);
		assert.equal(shouldBypassProxyForTarget("ws://[::1]:4100/ws/gemini-live"), true);
		assert.equal(shouldBypassProxyForTarget("wss://sub.lan.test/ws"), true);
		assert.equal(shouldBypassProxyForTarget("wss://internal.clinic.local:8443/ws"), true);
		assert.equal(shouldBypassProxyForTarget("wss://generativelanguage.googleapis.com/ws"), false);

		assert.equal(getNetworkShieldWsAgent(undefined, "ws://127.0.0.1:4100/ws/gemini-live"), null);
		assert.equal(getNetworkShieldWsAgent(undefined, "ws://localhost:4100/ws"), null);
		assert.equal(getNetworkShieldWsAgent(undefined, "wss://internal.clinic.local/ws"), null);

		const plainRemoteAgent = createNetworkShieldWsAgent({
			targetUrl: "ws://relay.remote.example/ws/gemini-live",
		});
		assert.ok(plainRemoteAgent instanceof http.Agent);
		assert.equal(plainRemoteAgent.protocol, "http:");

		const tlsRemoteAgent = createNetworkShieldWsAgent({
			targetUrl: "wss://generativelanguage.googleapis.com/ws",
		});
		assert.ok(tlsRemoteAgent instanceof https.Agent);
		assert.equal(tlsRemoteAgent.protocol, "https:");

		const explicitProxyPlainAgent = createNetworkShieldWsAgent({
			proxyUrl: "http://192.0.2.11:8080",
			targetUrl: "ws://127.0.0.1:4100/ws/gemini-live",
		});
		assert.ok(explicitProxyPlainAgent instanceof http.Agent);
		assert.equal(explicitProxyPlainAgent.protocol, "http:");
	});

	test("2. connectionTesters, uiPreferences PUT, and GET /api/settings/clinic/profile reject bare clinicToken with 401 StaffAuthRequired; removed GET /api/settings/clinic returns 404", async () => {
		const bareProbes = [
			{ method: "GET" as const, url: "/api/settings/v2/test-connection" },
			{ method: "POST" as const, url: "/api/settings/v2/test-connection/kkt", payload: {} },
			{
				method: "PUT" as const,
				url: "/api/settings/preferences",
				payload: { selectedWorkspaceRole: "owner", scheduleDateFilter: "2026-12-31" },
			},
			{ method: "GET" as const, url: "/api/settings/clinic/profile" },
		];

		for (const variant of ["header", "bearer"] as const) {
			for (const probe of bareProbes) {
				const headers: Record<string, string> =
					variant === "bearer"
						? { authorization: `Bearer ${clinicTokenA}` }
						: { [CLINIC_TOKEN_HEADER]: clinicTokenA };
				if (probe.payload) {
					headers["idempotency-key"] = randomUUID();
				}
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers,
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					401,
					`[${variant}] ${probe.method} ${probe.url} expected 401, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(readErrorCode(res.body), "StaffAuthRequired", res.body);
			}
		}

		// GET /api/settings/preferences remains readable pre-PIN for display settings
		const prePinPrefs = await app.inject({
			method: "GET",
			url: "/api/settings/preferences",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(prePinPrefs.statusCode, 200, prePinPrefs.body);

		// Oversized PUT /api/settings/preferences payload (>32 KB) is rejected with 413
		const oversizedRes = await app.inject({
			method: "PUT",
			url: "/api/settings/preferences",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: JSON.stringify({
				selectedWorkspaceRole: "owner",
				scheduleDateFilter: "2026-12-31",
				padding: "x".repeat(40_000),
			}),
		});
		assert.equal(oversizedRes.statusCode, 413, oversizedRes.body);

		// Valid owner staffToken succeeds on all hardened routes
		const testersOk = await app.inject({
			method: "GET",
			url: "/api/settings/v2/test-connection",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
		});
		assert.equal(testersOk.statusCode, 200, testersOk.body);

		const removedClinicGet = await app.inject({
			method: "GET",
			url: "/api/settings/clinic",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
		});
		assert.equal(removedClinicGet.statusCode, 404, removedClinicGet.body);

		const clinicOk = await app.inject({
			method: "GET",
			url: "/api/settings/clinic/profile",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
		});
		assert.equal(clinicOk.statusCode, 200, clinicOk.body);
	});

	test("3. GET /api/auth/staff-directory exposes ONLY minimal { id, fullName, role, active } under strict RLS", async () => {
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/auth/staff-directory",
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		for (const [label, headers] of [
			["clinicToken", { [CLINIC_TOKEN_HEADER]: clinicTokenA }],
			[
				"assistantStaffToken",
				{
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: assistantTokenA,
				},
			],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/auth/staff-directory",
				headers,
			});
			assert.equal(res.statusCode, 200, `${label}: ${res.body}`);
			const parsed = res.json() as { staff: Array<Record<string, unknown>> };
			assert.equal(Array.isArray(parsed.staff), true);
			assert.equal(parsed.staff.length, 2, `${label} must return only 2 active ORG_A members`);

			const ids = parsed.staff.map((m) => String(m.id));
			assert.equal(ids.includes(OWNER_A), true);
			assert.equal(ids.includes(ASSISTANT_A), true);
			assert.equal(ids.includes(INACTIVE_A), false, "Inactive user must be excluded");
			assert.equal(ids.includes(OWNER_B), false, "Foreign tenant user must be excluded");

			for (const member of parsed.staff) {
				assert.deepEqual(
					Object.keys(member).sort(),
					["active", "fullName", "id", "role"],
					"Staff directory must NEVER expose extra fields",
				);
			}

			const raw = res.body;
			assert.equal(raw.includes("7701234470"), false, "Must not leak INN");
			assert.equal(raw.includes("Секретный филиал"), false, "Must not leak branches");
			assert.equal(raw.includes("owner-b470-secret@dente.local"), false, "Must not leak emails");
			assert.equal(raw.includes("+79994700001"), false, "Must not leak phones");
		}
	});
});
