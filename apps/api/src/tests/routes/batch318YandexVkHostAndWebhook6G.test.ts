/**
 * batch318YandexVkHostAndWebhook6G.test.ts
 *
 * Batch318 6G PG18 + FORCE RLS tests:
 * 1. yandexCalendar.ts (`GET /api/schedule/ical/doctor/:doctorId/feed-url`,
 *    `POST /api/schedule/ical/doctor/:doctorId/rotate`, `POST /api/schedule/ical/rotate`):
 *    - Spoofed `Host: evil.example`, `X-Forwarded-Proto: javascript`, and untrusted
 *      `X-Forwarded-Host` yield `webcalUrl: null` across `test`/`production`/`staging`/unset
 *      while keeping relative `feedUrl`.
 *    - `TRUST_PROXY=0` ignores allowlisted `X-Forwarded-Host`.
 *    - `TRUST_PROXY=1` + `DENTE_ALLOWED_PUBLIC_ORIGINS` accepts matching HTTPS origin.
 *    - `DENTE_PUBLIC_ORIGIN` overrides spoofed `Host` on all 3 endpoints.
 * 2. vk/botRoutes.ts (`GET /api/vk/bot/settings`, `POST /api/vk/bot/connect`):
 *    - Spoofed `Host: evil.example` never appears in response or `dente_vk_bot_configs.webhook_url`
 *      and never emits `crm.dente.app` fallback.
 *    - Trusted `DENTE_PUBLIC_ORIGIN` persists `https://official.clinic.example/api/public/.../vk/webhook`.
 *    - Subsequent `POST /connect` with spoofed `Host: evil.example` preserves the saved valid `webhookUrl`.
 *    - External HTTP boundary stub returns official VK API v5.199 `groups.getById` envelope
 *      (https://dev.vk.com/method/groups.getById).
 * 3. webhookAuth.ts (`getVkConfirmationCode`, `handleWebhookGetHandshake`) & channelVk.ts (`handleVkWebhook`):
 *    - Empty `VK_CONFIRMATION_TOKEN` / missing DB `confirmationCode` fails closed (`null` / `503`),
 *      never returning `"ok"`.
 *    - Non-UUID `organizationId` returns `null` / `503` even when `VK_CONFIRMATION_TOKEN` is set.
 *    - DB `confirmationCode` wins over `VK_CONFIRMATION_TOKEN`.
 * 4. FORCE RLS isolates `dente_vk_bot_configs` across tenants (`withTxLocalRlsTesterRole`).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { denteVkBotConfigs, organizations, users } from "../../db/schema.js";
import { handleVkWebhook } from "../../routes/omnichannelBots/channelVk.js";
import { registerVkBotRoutes } from "../../routes/vk/botRoutes.js";
import { registerYandexCalendarRoutes } from "../../routes/yandexCalendar.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	getVkConfirmationCode,
	handleWebhookGetHandshake,
} from "../../security/webhookAuth.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch318YandexVkHostAndWebhook6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_CONFIRM = fixtureUuid(NS, 3);
const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const OWNER_B = fixtureUuid(NS, 13);

const EVIL_HOST = "evil.example";
const TRUSTED_ORIGIN = "https://cal.clinic.example";
const OFFICIAL_ORIGIN = "https://official.clinic.example";
const TEST_AUTH_SECRET = "batch318-auth-secret-32chars-min!!".padEnd(48, "x");
const VK_WEBHOOK_SECRET = "batch318-vk-callback-secret-key";

const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"APP_SECRET",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"TRUST_PROXY",
	"DENTE_TRUST_PROXY",
	"VK_CONFIRMATION_TOKEN",
	"DENTE_STATE_PERSISTENCE",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) out[k] = process.env[k];
	return out;
}

function clearMutableEnv(): void {
	for (const k of ENV_KEYS) {
		if (k !== "DENTE_STATE_PERSISTENCE" && k !== "AUTH_TOKEN_SECRET" && k !== "APP_SECRET") {
			delete process.env[k];
		}
	}
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

function authHeaders(
	clinicToken: string,
	staffToken: string,
	extra?: Record<string, string>,
	withIdem = false,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
		...(extra ?? {}),
	};
}

describe("Batch318: Yandex/VK SafeOrigin & VK Confirmation Fail-Closed (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	const allOrgs = [ORG_A, ORG_B, ORG_CONFIRM];
	const originalFetch = globalThis.fetch;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let doctorTokenA = "";
	let clinicTokenB = "";
	let ownerTokenB = "";

	before(async () => {
		savedEnv = snapshotEnv();
		process.env.DENTE_STATE_PERSISTENCE = "database";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.APP_SECRET = TEST_AUTH_SECRET;
		resetAuthSecretCacheForTests();

		// Stub strictly external VK HTTP boundary per https://dev.vk.com/method/groups.getById
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			if (url === "https://api.vk.com/method/groups.getById") {
				const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
				const groupId = Number.parseInt(form.get("group_id") ?? "0", 10);
				return new Response(
					JSON.stringify({
						response: {
							groups: [
								{
									id: groupId,
									name: "Клиника Тест B318",
									screen_name: `club${groupId}`,
									is_closed: 0,
									type: "group",
								},
							],
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected outbound fetch in Batch318 test: ${url}`);
		}) as typeof fetch;

		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника A B318", clinicMode: "small_clinic" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Клиника A B318", clinicMode: "small_clinic" },
				});
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец A B318",
						role: "owner",
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач A B318",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника B B318", clinicMode: "solo_doctor" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Клиника B B318", clinicMode: "solo_doctor" },
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец B B318",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_CONFIRM, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_CONFIRM, name: "Клиника Confirm B318", clinicMode: "solo_doctor" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Клиника Confirm B318", clinicMode: "solo_doctor" },
				});
			await tx.insert(denteVkBotConfigs).values({
				organizationId: ORG_CONFIRM,
				botConfigId: "default",
				secretKey: OmnichannelTokenVault.encrypt(VK_WEBHOOK_SECRET, ORG_CONFIRM),
				confirmationCode: "   ",
				isEnabled: true,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец A B318", role: "owner" },
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач A B318", role: "doctor" },
			})
		).staffToken;

		clinicTokenB = signToken({ organizationId: ORG_B }, secret, 3600);
		ownerTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: { id: OWNER_B, fullName: "Владелец B B318", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerYandexCalendarRoutes(app);
		registerVkBotRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(OWNER_B, ORG_B);
		await app?.close();
		await purgeFixtureOrganizations(allOrgs);
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("1. yandexCalendar feed-url & both rotate endpoints fail closed on spoofed Host/proto across modes", async () => {
		for (const mode of ["test", "production", "staging", undefined] as const) {
			clearMutableEnv();
			if (mode !== undefined) process.env.NODE_ENV = mode;

			const spoof = {
				host: EVIL_HOST,
				"x-forwarded-proto": "javascript",
				"x-forwarded-host": EVIL_HOST,
			};

			const feedRes = await app.inject({
				method: "GET",
				url: `/api/schedule/ical/doctor/${DOCTOR_A}/feed-url`,
				headers: authHeaders(clinicTokenA, doctorTokenA, spoof),
			});
			assert.equal(feedRes.statusCode, 200, feedRes.body);
			const feedJson = feedRes.json() as { feedUrl: string; webcalUrl: string | null };
			assert.ok(feedJson.feedUrl.startsWith("/api/schedule/ical/doctor/"));
			assert.equal(feedJson.webcalUrl, null, `mode=${String(mode)} leaked ${String(feedJson.webcalUrl)}`);
			assert.equal(feedRes.body.includes(EVIL_HOST), false);
			assert.equal(feedRes.body.includes("javascript:"), false);

			const rotateDocRes = await app.inject({
				method: "POST",
				url: `/api/schedule/ical/doctor/${DOCTOR_A}/rotate`,
				headers: authHeaders(clinicTokenA, ownerTokenA, spoof, true),
				payload: {},
			});
			assert.equal(rotateDocRes.statusCode, 200, rotateDocRes.body);
			const rotateDocJson = rotateDocRes.json() as { feedUrl: string; webcalUrl: string | null };
			assert.ok(rotateDocJson.feedUrl.startsWith("/api/schedule/ical/doctor/"));
			assert.equal(rotateDocJson.webcalUrl, null);
			assert.equal(rotateDocRes.body.includes(EVIL_HOST), false);

			const rotateSelfRes = await app.inject({
				method: "POST",
				url: "/api/schedule/ical/rotate",
				headers: authHeaders(clinicTokenA, doctorTokenA, spoof, true),
				payload: {},
			});
			assert.equal(rotateSelfRes.statusCode, 200, rotateSelfRes.body);
			const rotateSelfJson = rotateSelfRes.json() as { feedUrl: string; webcalUrl: string | null };
			assert.ok(rotateSelfJson.feedUrl.startsWith("/api/schedule/ical/doctor/"));
			assert.equal(rotateSelfJson.webcalUrl, null);
			assert.equal(rotateSelfRes.body.includes(EVIL_HOST), false);
		}
	});

	test("2. yandexCalendar honors TRUST_PROXY + allowlist and DENTE_PUBLIC_ORIGIN override", async () => {
		clearMutableEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = TRUSTED_ORIGIN;

		// TRUST_PROXY off -> forwarded host ignored
		const noProxy = await app.inject({
			method: "GET",
			url: `/api/schedule/ical/doctor/${DOCTOR_A}/feed-url`,
			headers: authHeaders(clinicTokenA, doctorTokenA, {
				host: EVIL_HOST,
				"x-forwarded-host": "cal.clinic.example",
				"x-forwarded-proto": "https",
			}),
		});
		assert.equal(noProxy.statusCode, 200, noProxy.body);
		assert.equal(noProxy.json().webcalUrl, null);

		// TRUST_PROXY on + exact HTTPS allowlisted host -> valid webcal URL
		process.env.TRUST_PROXY = "1";
		const allowed = await app.inject({
			method: "GET",
			url: `/api/schedule/ical/doctor/${DOCTOR_A}/feed-url`,
			headers: authHeaders(clinicTokenA, doctorTokenA, {
				host: "internal:4100",
				"x-forwarded-host": "cal.clinic.example",
				"x-forwarded-proto": "https",
			}),
		});
		assert.equal(allowed.statusCode, 200, allowed.body);
		const allowedJson = allowed.json() as { feedUrl: string; webcalUrl: string | null };
		assert.equal(allowedJson.webcalUrl, `webcal://cal.clinic.example${allowedJson.feedUrl}`);

		// DENTE_PUBLIC_ORIGIN overrides spoofed Host on rotate
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const rotated = await app.inject({
			method: "POST",
			url: `/api/schedule/ical/doctor/${DOCTOR_A}/rotate`,
			headers: authHeaders(clinicTokenA, ownerTokenA, { host: EVIL_HOST }, true),
			payload: {},
		});
		assert.equal(rotated.statusCode, 200, rotated.body);
		const rotatedJson = rotated.json() as { feedUrl: string; webcalUrl: string | null };
		assert.equal(rotatedJson.webcalUrl, `webcal://official.clinic.example${rotatedJson.feedUrl}`);
		assert.equal(rotated.body.includes(EVIL_HOST), false);
	});

	test("3. vk/botRoutes rejects spoofed Host & crm.dente.app fallback and preserves valid saved webhookUrl", async () => {
		clearMutableEnv();
		process.env.NODE_ENV = "production";

		// A. GET /settings before connect with spoofed Host -> webhookUrl is null
		const settingsBefore = await app.inject({
			method: "GET",
			url: "/api/vk/bot/settings",
			headers: authHeaders(clinicTokenA, ownerTokenA, {
				host: EVIL_HOST,
				"x-forwarded-host": EVIL_HOST,
				"x-forwarded-proto": "https",
			}),
		});
		assert.equal(settingsBefore.statusCode, 200, settingsBefore.body);
		assert.equal(settingsBefore.json().webhookUrl, null);
		assert.equal(settingsBefore.body.includes(EVIL_HOST), false);
		assert.equal(settingsBefore.body.includes("crm.dente.app"), false);

		// B. POST /connect (INSERT) with spoofed Host -> webhookUrl stored as null in PG18
		const connectSpoofInsert = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: authHeaders(clinicTokenA, ownerTokenA, {
				"content-type": "application/json",
				host: EVIL_HOST,
				"x-forwarded-host": EVIL_HOST,
			}, true),
			payload: {
				groupId: "3180001",
				groupToken: "vk1.a.synthetic_b318_token",
				secretKey: "b318_secret_key",
				confirmationCode: "b318code",
				isEnabled: true,
			},
		});
		assert.equal(connectSpoofInsert.statusCode, 200, connectSpoofInsert.body);
		assert.equal(connectSpoofInsert.json().webhookUrl, null);
		assert.equal(connectSpoofInsert.body.includes(EVIL_HOST), false);
		assert.equal(connectSpoofInsert.body.includes("crm.dente.app"), false);

		const [rowAfterSpoofInsert] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ webhookUrl: denteVkBotConfigs.webhookUrl })
				.from(denteVkBotConfigs)
				.where(eq(denteVkBotConfigs.organizationId, ORG_A))
				.limit(1),
		);
		assert.equal(rowAfterSpoofInsert?.webhookUrl, null);

		// C. POST /connect with trusted DENTE_PUBLIC_ORIGIN -> persists official webhookUrl
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const connectTrusted = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: authHeaders(clinicTokenA, ownerTokenA, {
				"content-type": "application/json",
				host: EVIL_HOST,
			}, true),
			payload: {
				groupId: "3180001",
				groupToken: "KEEP_EXISTING",
				isEnabled: true,
			},
		});
		assert.equal(connectTrusted.statusCode, 200, connectTrusted.body);
		const expectedWebhookUrl = `${OFFICIAL_ORIGIN}/api/public/${ORG_A}/vk/webhook`;
		assert.equal(connectTrusted.json().webhookUrl, expectedWebhookUrl);

		// D. Subsequent POST /connect with NO env & spoofed Host -> preserves saved valid webhookUrl
		clearMutableEnv();
		process.env.NODE_ENV = "production";
		const connectSpoofUpdate = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: authHeaders(clinicTokenA, ownerTokenA, {
				"content-type": "application/json",
				host: EVIL_HOST,
			}, true),
			payload: {
				groupId: "3180001",
				groupToken: "KEEP_EXISTING",
				isEnabled: false,
			},
		});
		assert.equal(connectSpoofUpdate.statusCode, 200, connectSpoofUpdate.body);
		assert.equal(connectSpoofUpdate.json().webhookUrl, expectedWebhookUrl);

		const [rowAfterSpoofUpdate] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ webhookUrl: denteVkBotConfigs.webhookUrl, isEnabled: denteVkBotConfigs.isEnabled })
				.from(denteVkBotConfigs)
				.where(eq(denteVkBotConfigs.organizationId, ORG_A))
				.limit(1),
		);
		assert.equal(rowAfterSpoofUpdate?.webhookUrl, expectedWebhookUrl);
		assert.equal(rowAfterSpoofUpdate?.isEnabled, false);

		// E. GET /settings on org B with no config returns null, and FORCE RLS isolates org A config
		const settingsB = await app.inject({
			method: "GET",
			url: "/api/vk/bot/settings",
			headers: authHeaders(clinicTokenB, ownerTokenB, { host: EVIL_HOST }),
		});
		assert.equal(settingsB.statusCode, 200, settingsB.body);
		assert.equal(settingsB.json().webhookUrl, null);

		const leaked = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["dente_vk_bot_configs"] },
			(tx) =>
				tx
					.select({ id: denteVkBotConfigs.id })
					.from(denteVkBotConfigs)
					.where(eq(denteVkBotConfigs.organizationId, ORG_A)),
		);
		assert.equal(leaked.length, 0);
	});

	test("4. webhookAuth getVkConfirmationCode, handleWebhookGetHandshake & channelVk fail closed without returning 'ok'", async () => {
		clearMutableEnv();
		process.env.NODE_ENV = "production";

		// Missing env & whitespace DB code -> null / 503 (never "ok")
		assert.equal(await getVkConfirmationCode(ORG_CONFIRM), null);
		assert.equal(await getVkConfirmationCode("not-a-uuid"), null);

		const getHandshakeMissing = await handleWebhookGetHandshake("vk", ORG_CONFIRM, {
			type: "confirmation",
		});
		assert.equal(getHandshakeMissing.handled, true);
		assert.equal(getHandshakeMissing.statusCode, 503);
		assert.notEqual(getHandshakeMissing.payload, "ok");

		const postWebhookMissing = await handleVkWebhook(
			{ type: "confirmation", secret: VK_WEBHOOK_SECRET },
			ORG_CONFIRM,
			VK_WEBHOOK_SECRET,
		);
		assert.equal(postWebhookMissing.statusCode, 503);
		assert.notEqual(postWebhookMissing.payload, "ok");

		// Env token must NOT leak on non-UUID orgId
		process.env.VK_CONFIRMATION_TOKEN = "env-confirm-token";
		assert.equal(await getVkConfirmationCode("not-a-uuid"), null);
		const invalidOrgHandshake = await handleWebhookGetHandshake("vk", "not-a-uuid", {
			type: "confirmation",
		});
		assert.equal(invalidOrgHandshake.statusCode, 503);

		// DB confirmationCode wins over VK_CONFIRMATION_TOKEN
		assert.equal(await getVkConfirmationCode(ORG_A), "b318code");
		const dbHandshake = await handleWebhookGetHandshake("vk", ORG_A, {
			type: "confirmation",
		});
		assert.equal(dbHandshake.handled, true);
		assert.equal(dbHandshake.statusCode, 200);
		assert.equal(dbHandshake.payload, "b318code");
	});
});
