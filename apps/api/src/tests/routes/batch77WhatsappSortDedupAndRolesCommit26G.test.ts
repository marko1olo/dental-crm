/**
 * batch77WhatsappSortDedupAndRolesCommit26G.test.ts
 *
 * Real PG18 FORCE RLS + Fastify 6G integration suite covering Batch77:
 * 1. WhatsApp multi-provider duplicate tie-break (`updatedAt DESC NULLS LAST, id ASC`)
 *    and provider isolation across:
 *    - `GET /api/messengers/overview` (`channelOverview.ts`)
 *    - `POST /api/settings/v2/test-connection/messenger_wa_{waba,phone}` (`connectionTestersRoutes.ts`)
 *    - `GET/POST /api/bots/configs` (`botConfigs.ts` using SSOT `sortWhatsappBotConfigs` + `selectWhatsappBotConfigInTx`)
 *    - `pickWhatsappProviderConfigs` unit contract (bogus cross-provider fields never shadow real provider row)
 * 2. `ROLE_LABELS` SSOT parity (`permissionChecks.ts` derived from `@dental/shared` `ROLE_REGISTRY.sentenceLowerRu`),
 *    specifically proving `admin` -> `"администратор клиники"` and `registrar` -> `"регистратор"`.
 * 3. `OWNER_ADMIN_ROLES` vs `CLINIC_ADMIN_ROLES` least-privilege 403/200 matrix on real routes:
 *    - `POST /api/finance/accounting-periods/{close,reopen}` (`OWNER_ADMIN_ROLES`: owner/admin 200; senior_admin/administrator/doctor 403)
 *    - `POST /api/auth/clinic/set-password` (`OWNER_ADMIN_ROLES`: owner/admin 200; senior_admin/administrator/doctor 403)
 *    - `POST /api/migration/{discover,dicom/inspect}` (`OWNER_ADMIN_ROLES` + `settings.write`: owner/admin pass RBAC; senior_admin/administrator/doctor 403)
 *    - `POST /api/communications/chats/:chatId/unlock` (`force: true`, `CLINIC_ADMIN_ROLES`: owner/senior_admin/administrator 200; doctor/registrar 403)
 *    - `POST /api/schedule/leases/release` (`CLINIC_ADMIN_ROLES` + `manager`: senior_admin/SENIOR_ADMIN/administrator/manager 200; doctor/registrar 403)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { EXTENDED_ROLE_VALUES, generateUuidV7, ROLE_REGISTRY } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { denteWhatsappBotConfigs, organizations, users } from "../../db/schema.js";
import { registerAccountingPeriodsRoutes } from "../../routes/accountingPeriodsRoutes.js";
import { registerPasswordRoutes } from "../../routes/auth/passwordRoutes.js";
import { registerChatUnlockHandlers } from "../../routes/communicationRoutes/messagingRoutes/chatUnlockHandlers.js";
import { registerMigrationValidationRoutes } from "../../routes/migrationRunRoutes/migrationValidationHandlers.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { registerSlotLeaseRoutes } from "../../routes/schedule/slotLeaseRoutes.js";
import { createConnectionTestersRoutes } from "../../routes/settingsV2/connectionTestersRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_ADMIN_ROLES,
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	OWNER_ADMIN_ROLES,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	PERMISSIONS,
	type Permission,
	permissionRefusalMessage,
	ROLES_IN_MATRIX,
	roleHasPermission,
	roleLabelsWithPermission,
} from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { ChatLockService } from "../../services/communications/ChatLockService.js";
import { pickWhatsappProviderConfigs } from "../../services/messaging/whatsappBotConfigSelector.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `batch77-${crypto.randomUUID()}`;
const TEST_SECRET = "batch77-wa-dedup-and-roles-commit2-secret-key-64chars-long".padEnd(64, "x");

const ORG_WA_DUPES = fixtureUuid(NS, 1);
const ORG_WA_GREEN_ONLY = fixtureUuid(NS, 2);
const ORG_WA_EMPTY = fixtureUuid(NS, 3);
const ORG_ROLES = fixtureUuid(NS, 4);
const ORG_PW = fixtureUuid(NS, 5);
const ALL_ORGS = [ORG_WA_DUPES, ORG_WA_GREEN_ONLY, ORG_WA_EMPTY, ORG_ROLES, ORG_PW] as const;

const WA_ADMIN_ID = fixtureUuid(NS, 10);
const WA_GREEN_ADMIN_ID = fixtureUuid(NS, 11);
const WA_EMPTY_ADMIN_ID = fixtureUuid(NS, 12);

const ROLE_NAMES = [
	"owner",
	"admin",
	"senior_admin",
	"administrator",
	"manager",
	"doctor",
	"registrar",
] as const;
type TestedRole = (typeof ROLE_NAMES)[number];

const ROLE_USERS: Record<TestedRole, string> = {
	owner: fixtureUuid(NS, 20),
	admin: fixtureUuid(NS, 21),
	senior_admin: fixtureUuid(NS, 22),
	administrator: fixtureUuid(NS, 23),
	manager: fixtureUuid(NS, 24),
	doctor: fixtureUuid(NS, 25),
	registrar: fixtureUuid(NS, 26),
};

const PW_USERS: Record<"owner" | "admin" | "senior_admin" | "administrator" | "doctor", string> = {
	owner: fixtureUuid(NS, 30),
	admin: fixtureUuid(NS, 31),
	senior_admin: fixtureUuid(NS, 32),
	administrator: fixtureUuid(NS, 33),
	doctor: fixtureUuid(NS, 34),
};

const UPPER_SENIOR_ADMIN_ID = fixtureUuid(NS, 35);

function orderedUuidPair(seedA: number, seedB: number): readonly [string, string] {
	const a = fixtureUuid(NS, seedA);
	const b = fixtureUuid(NS, seedB);
	return a.localeCompare(b) <= 0 ? [a, b] : [b, a];
}

function parseJsonObject(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, received: ${raw}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

function capitalizeFirstRu(text: string): string {
	return text.length === 0 ? text : (text[0] ?? "").toUpperCase() + text.slice(1);
}

function findMissingPermission(role: string): Permission | undefined {
	return PERMISSIONS.find((perm) => !roleHasPermission(role, perm));
}

describe("Batch77: WhatsApp sort dedup, ROLE_LABELS SSOT & OWNER/CLINIC ADMIN_ROLES split (PG18 FORCE RLS)", () => {
	let app: FastifyInstance;
	let waDupesClinicToken = "";
	let waDupesAdminToken = "";
	let waGreenClinicToken = "";
	let waGreenAdminToken = "";
	let waEmptyClinicToken = "";
	let rolesClinicToken = "";
	let pwClinicToken = "";
	const roleTokens = new Map<TestedRole, string>();
	let upperSeniorAdminToken = "";
	const pwTokens = new Map<keyof typeof PW_USERS, string>();

	const probedRequests: Array<{ url: string; auth: string }> = [];

	const cloudNullId = fixtureUuid(NS, 100);
	const cloudOlderId = fixtureUuid(NS, 101);
	const cloudNewestId = fixtureUuid(NS, 102);
	const [greenLowId, greenHighId] = orderedUuidPair(103, 104);

	const newestCloudPhone = "77000000999";
	const newestCloudToken = "meta_batch77_newest_tok_999";
	const lowGreenInstance = "1100000777";
	const lowGreenToken = "green_batch77_low_tok_777";
	const highGreenToken = "green_batch77_high_tok_888";

	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	function staffHeaders(clinicToken: string, staffToken: string, idempotent = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(idempotent ? { "idempotency-key": generateUuidV7() } : {}),
		};
	}

	function roleHeaders(role: TestedRole, idempotent = false): Record<string, string> {
		const token = roleTokens.get(role);
		assert.ok(token, `Missing token for ${role}`);
		return staffHeaders(rolesClinicToken, token, idempotent);
	}

	function pwHeaders(role: keyof typeof PW_USERS): Record<string, string> {
		const token = pwTokens.get(role);
		assert.ok(token, `Missing pw token for ${role}`);
		return staffHeaders(pwClinicToken, token, true);
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations([...ALL_ORGS]);

		// 1. Seed WA duplicate org: NULL ts inserted first, equal-ts Green-API tie-break
		await withFixtureTenant(ORG_WA_DUPES, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WA_DUPES, name: "Batch77 WA Dupes" });
			await tx.insert(users).values({
				id: WA_ADMIN_ID,
				organizationId: ORG_WA_DUPES,
				fullName: "Админ WA Dupes",
				role: "admin",
				isActive: true,
			});
			const sharedGreenTs = new Date("2026-12-22T10:00:00Z");
			await tx.insert(denteWhatsappBotConfigs).values([
				{
					id: cloudNullId,
					organizationId: ORG_WA_DUPES,
					provider: "cloud_api",
					phoneNumberId: "NULL_CLOUD_PHONE",
					accessToken: OmnichannelTokenVault.encrypt("meta_batch77_null_tok", ORG_WA_DUPES),
					isActive: true,
					isEnabled: true,
					updatedAt: null,
				},
				{
					id: cloudOlderId,
					organizationId: ORG_WA_DUPES,
					provider: "cloud_api",
					phoneNumberId: "OLDER_CLOUD_PHONE",
					accessToken: OmnichannelTokenVault.encrypt("meta_batch77_older_tok", ORG_WA_DUPES),
					isActive: true,
					isEnabled: true,
					updatedAt: new Date("2026-12-01T10:00:00Z"),
				},
				{
					id: cloudNewestId,
					organizationId: ORG_WA_DUPES,
					provider: "cloud_api",
					phoneNumberId: newestCloudPhone,
					accessToken: OmnichannelTokenVault.encrypt(newestCloudToken, ORG_WA_DUPES),
					tokenSecretRef: OmnichannelTokenVault.encrypt(newestCloudToken, ORG_WA_DUPES),
					isActive: true,
					isEnabled: true,
					updatedAt: new Date("2026-12-28T10:00:00Z"),
				},
				// Insert higher UUID FIRST so naive `.find()` would return wrong row
				{
					id: greenHighId,
					organizationId: ORG_WA_DUPES,
					provider: "green_api",
					greenApiInstanceId: "9900000888",
					greenApiToken: OmnichannelTokenVault.encrypt(highGreenToken, ORG_WA_DUPES),
					isActive: true,
					isEnabled: true,
					updatedAt: sharedGreenTs,
				},
				{
					id: greenLowId,
					organizationId: ORG_WA_DUPES,
					provider: "green_api",
					greenApiInstanceId: lowGreenInstance,
					greenApiToken: OmnichannelTokenVault.encrypt(lowGreenToken, ORG_WA_DUPES),
					isActive: true,
					isEnabled: true,
					updatedAt: sharedGreenTs,
				},
			]);
		});

		// 2. Seed Green-API only org (with stray phoneNumberId + tokenSecretRef) to verify no WABA bleed
		await withFixtureTenant(ORG_WA_GREEN_ONLY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WA_GREEN_ONLY, name: "Batch77 WA Green Only" });
			await tx.insert(users).values({
				id: WA_GREEN_ADMIN_ID,
				organizationId: ORG_WA_GREEN_ONLY,
				fullName: "Админ WA Green",
				role: "admin",
				isActive: true,
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_WA_GREEN_ONLY,
				provider: "green_api",
				phoneNumberId: "STRAY_GREEN_PHONE_ID",
				greenApiInstanceId: "2200000111",
				greenApiToken: OmnichannelTokenVault.encrypt("green_only_tok_111", ORG_WA_GREEN_ONLY),
				tokenSecretRef: OmnichannelTokenVault.encrypt("green_only_tok_111", ORG_WA_GREEN_ONLY),
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-25T10:00:00Z"),
			});
		});

		// 3. Seed empty org for FORCE RLS isolation
		await withFixtureTenant(ORG_WA_EMPTY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_WA_EMPTY, name: "Batch77 WA Empty" });
			await tx.insert(users).values({
				id: WA_EMPTY_ADMIN_ID,
				organizationId: ORG_WA_EMPTY,
				fullName: "Админ WA Empty",
				role: "admin",
				isActive: true,
			});
		});

		// 4. Seed roles matrix org
		await withFixtureTenant(ORG_ROLES, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ROLES, name: "Batch77 Roles" });
			await tx.insert(users).values([
				...ROLE_NAMES.map((role) => ({
					id: ROLE_USERS[role],
					organizationId: ORG_ROLES,
					fullName: `Сотрудник ${role}`,
					role,
					isActive: true,
				})),
				{
					id: UPPER_SENIOR_ADMIN_ID,
					organizationId: ORG_ROLES,
					fullName: "Сотрудник SENIOR_ADMIN",
					role: "SENIOR_ADMIN",
					isActive: true,
				},
			]);
		});

		// 5. Seed dedicated password-reset org (since clinic/set-password revokes all org sessions)
		await withFixtureTenant(ORG_PW, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_PW, name: "Batch77 Password Org" });
			await tx.insert(users).values(
				(Object.entries(PW_USERS) as Array<[keyof typeof PW_USERS, string]>).map(
					([role, id]) => ({
						id,
						organizationId: ORG_PW,
						fullName: `Сотрудник PW ${role}`,
						role,
						isActive: true,
					}),
				),
			);
		});

		const secret = authTokenSecret();
		waDupesClinicToken = signToken({ organizationId: ORG_WA_DUPES }, secret, 3600);
		waGreenClinicToken = signToken({ organizationId: ORG_WA_GREEN_ONLY }, secret, 3600);
		waEmptyClinicToken = signToken({ organizationId: ORG_WA_EMPTY }, secret, 3600);
		rolesClinicToken = signToken({ organizationId: ORG_ROLES }, secret, 3600);
		pwClinicToken = signToken({ organizationId: ORG_PW }, secret, 3600);

		waDupesAdminToken = (
			await issueStaffSession({
				organizationId: ORG_WA_DUPES,
				user: { id: WA_ADMIN_ID, fullName: "Админ WA Dupes", role: "admin" },
			})
		).staffToken;
		waGreenAdminToken = (
			await issueStaffSession({
				organizationId: ORG_WA_GREEN_ONLY,
				user: { id: WA_GREEN_ADMIN_ID, fullName: "Админ WA Green", role: "admin" },
			})
		).staffToken;

		for (const role of ROLE_NAMES) {
			roleTokens.set(
				role,
				(
					await issueStaffSession({
						organizationId: ORG_ROLES,
						user: { id: ROLE_USERS[role], fullName: `Сотрудник ${role}`, role },
					})
				).staffToken,
			);
		}
		upperSeniorAdminToken = (
			await issueStaffSession({
				organizationId: ORG_ROLES,
				user: { id: UPPER_SENIOR_ADMIN_ID, fullName: "Сотрудник SENIOR_ADMIN", role: "SENIOR_ADMIN" },
			})
		).staffToken;

		for (const [role, id] of Object.entries(PW_USERS) as Array<[keyof typeof PW_USERS, string]>) {
			pwTokens.set(
				role,
				(
					await issueStaffSession({
						organizationId: ORG_PW,
						user: { id, fullName: `Сотрудник PW ${role}`, role },
					})
				).staffToken,
			);
		}

		// DI fetch mock referencing official specs:
		// - Meta Graph API v25.0: https://developers.facebook.com/docs/graph-api/changelog/versions
		// - Green-API getStateInstance: https://green-api.com/docs/api/account/GetStateInstance/
		const diFetch: typeof fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			let auth = "";
			const headers = init?.headers;
			if (headers instanceof Headers) {
				auth = headers.get("authorization") ?? "";
			} else if (headers && typeof headers === "object" && !Array.isArray(headers)) {
				const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
				auth = map.get("authorization") ?? "";
			}
			probedRequests.push({ url, auth });
			if (url.includes("graph.facebook.com")) {
				return new Response(
					JSON.stringify({ id: newestCloudPhone, verified_name: "Клиника Тест", display_phone_number: "+7 495 000-77-00" }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("getStateInstance")) {
				return new Response(
					JSON.stringify({ stateInstance: "authorized" }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: "unexpected" }), { status: 404 });
		};

		app = await createIdempotentTenantTestApp();
		await registerOmnichannelBotRoutes(app);
		createConnectionTestersRoutes({ fetchFn: diFetch })(app);
		await registerAccountingPeriodsRoutes(app);
		registerPasswordRoutes(app);
		registerMigrationValidationRoutes(app);
		registerChatUnlockHandlers(app);
		await registerSlotLeaseRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const id of Object.values(ROLE_USERS)) invalidateStaffSessionCache(id, ORG_ROLES);
		invalidateStaffSessionCache(UPPER_SENIOR_ADMIN_ID, ORG_ROLES);
		for (const id of Object.values(PW_USERS)) invalidateStaffSessionCache(id, ORG_PW);
		invalidateStaffSessionCache(WA_ADMIN_ID, ORG_WA_DUPES);
		invalidateStaffSessionCache(WA_GREEN_ADMIN_ID, ORG_WA_GREEN_ONLY);
		invalidateStaffSessionCache(WA_EMPTY_ADMIN_ID, ORG_WA_EMPTY);
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		for (const [key, val] of Object.entries(prevEnv)) {
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("1. channelOverview, connectionTesters & botConfigs pick canonical WhatsApp duplicates deterministically without cross-provider bleed", async () => {
		// 1a. GET /api/messengers/overview picks newest cloud_api (not NULL ts) and lowest UUID green_api (equal ts)
		const overviewRes = await app.inject({
			method: "GET",
			url: "/api/messengers/overview",
			headers: staffHeaders(waDupesClinicToken, waDupesAdminToken),
		});
		assert.equal(overviewRes.statusCode, 200, overviewRes.body);
		const overviewJson = parseJsonObject(overviewRes.body);
		const channels = overviewJson.channels;
		assert.ok(Array.isArray(channels));

		const waWaba = channels.find((c) => typeof c === "object" && c !== null && Reflect.get(c, "id") === "wa_waba");
		const waPhone = channels.find((c) => typeof c === "object" && c !== null && Reflect.get(c, "id") === "wa_phone");
		assert.ok(waWaba && typeof waWaba === "object");
		assert.ok(waPhone && typeof waPhone === "object");
		assert.equal(Reflect.get(waWaba, "status"), "connected");
		assert.equal(Reflect.get(waWaba, "details"), `Phone ID: ${newestCloudPhone}`);
		assert.equal(Reflect.get(waPhone, "status"), "connected");
		assert.equal(Reflect.get(waPhone, "details"), `Инстанс ${lowGreenInstance}`);

		// 1b. connectionTesters routes pick the exact same canonical duplicate rows (strict staffToken auth)
		probedRequests.length = 0;
		const testWabaRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_wa_waba",
			headers: staffHeaders(waDupesClinicToken, waDupesAdminToken),
		});
		assert.equal(testWabaRes.statusCode, 200, testWabaRes.body);
		assert.equal(parseJsonObject(testWabaRes.body).ok, true);
		assert.equal(probedRequests.at(-1)?.url.includes(`/${newestCloudPhone}`), true, probedRequests.at(-1)?.url);
		assert.equal(probedRequests.at(-1)?.auth, `Bearer ${newestCloudToken}`);

		const testPhoneRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_wa_phone",
			headers: staffHeaders(waDupesClinicToken, waDupesAdminToken),
		});
		assert.equal(testPhoneRes.statusCode, 200, testPhoneRes.body);
		assert.equal(parseJsonObject(testPhoneRes.body).ok, true);
		assert.equal(
			probedRequests.at(-1)?.url.includes(`/waInstance${lowGreenInstance}/getStateInstance/${lowGreenToken}`),
			true,
			probedRequests.at(-1)?.url,
		);

		// 1c. Green-API-only org with stray phoneNumberId must NOT bleed into wa_waba
		const greenOverviewRes = await app.inject({
			method: "GET",
			url: "/api/messengers/overview",
			headers: staffHeaders(waGreenClinicToken, waGreenAdminToken),
		});
		assert.equal(greenOverviewRes.statusCode, 200, greenOverviewRes.body);
		const greenChannels = parseJsonObject(greenOverviewRes.body).channels;
		assert.ok(Array.isArray(greenChannels));
		const greenOnlyWaba = greenChannels.find((c) => typeof c === "object" && c !== null && Reflect.get(c, "id") === "wa_waba");
		const greenOnlyPhone = greenChannels.find((c) => typeof c === "object" && c !== null && Reflect.get(c, "id") === "wa_phone");
		assert.equal(Reflect.get(Object(greenOnlyPhone), "status"), "connected");
		assert.equal(Reflect.get(Object(greenOnlyWaba), "status"), "unconfigured");

		probedRequests.length = 0;
		const greenWabaProbe = await app.inject({
			method: "POST",
			url: "/api/settings/v2/test-connection/messenger_wa_waba",
			headers: staffHeaders(waGreenClinicToken, waGreenAdminToken),
		});
		assert.equal(greenWabaProbe.statusCode, 200, greenWabaProbe.body);
		assert.equal(parseJsonObject(greenWabaProbe.body).status, "not_configured");
		assert.equal(probedRequests.length, 0);

		// 1d. POST /api/bots/configs updates the canonical newest cloud_api row (not NULL-ts row inserted first)
		const saveRes = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: staffHeaders(waDupesClinicToken, waDupesAdminToken, true),
			payload: {
				channel: "whatsapp",
				provider: "cloud_api",
				phoneNumberId: "77000001234",
				isActive: true,
			},
		});
		assert.equal(saveRes.statusCode, 200, saveRes.body);

		const rowsAfter = await withFixtureTenant(ORG_WA_DUPES, (tx) =>
			tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, ORG_WA_DUPES)),
		);
		const updatedNewest = rowsAfter.find((r) => r.id === cloudNewestId);
		const untouchedNull = rowsAfter.find((r) => r.id === cloudNullId);
		assert.equal(updatedNewest?.phoneNumberId, "77000001234");
		assert.equal(untouchedNull?.phoneNumberId, "NULL_CLOUD_PHONE");

		const botsGetRes = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: staffHeaders(waDupesClinicToken, waDupesAdminToken),
		});
		assert.equal(botsGetRes.statusCode, 200, botsGetRes.body);
		const primaryWa = parseJsonObject(botsGetRes.body).whatsapp;
		assert.equal(Reflect.get(Object(primaryWa), "id"), cloudNewestId);
		assert.equal(Reflect.get(Object(primaryWa), "phoneNumberId"), "77000001234");

		// 1e. pickWhatsappProviderConfigs: real green_api row beats a cloud_api row carrying a stray greenApiInstanceId
		const now = new Date("2026-12-29T00:00:00Z");
		const base = {
			organizationId: ORG_WA_DUPES,
			wabaAccountId: null,
			accessToken: null,
			tokenSecretRef: null,
			webhookVerifyToken: null,
			greenApiToken: null,
			isEnabled: true,
			isActive: true,
			enabledFeaturesJson: null,
			staffRoutingJson: null,
			createdAt: now,
			updatedAt: now,
		};
		const crossPicked = pickWhatsappProviderConfigs([
			{
				...base,
				id: fixtureUuid(NS, 201),
				provider: "cloud_api",
				phoneNumberId: "REAL_CLOUD",
				greenApiInstanceId: "STRAY_ON_CLOUD",
			},
			{
				...base,
				id: fixtureUuid(NS, 202),
				provider: "green_api",
				phoneNumberId: "STRAY_ON_GREEN",
				greenApiInstanceId: "REAL_GREEN",
			},
		]);
		assert.equal(crossPicked.waWaba?.phoneNumberId, "REAL_CLOUD");
		assert.equal(crossPicked.waPhone?.greenApiInstanceId, "REAL_GREEN");

		// 1e-2. green_api row with null greenApiInstanceId and stray phoneNumberId must never masquerade as waWaba
		const greenNoInstancePicked = pickWhatsappProviderConfigs([
			{
				...base,
				id: fixtureUuid(NS, 203),
				provider: "green_api",
				phoneNumberId: "STRAY_NO_INSTANCE",
				greenApiInstanceId: null,
			},
		]);
		assert.equal(greenNoInstancePicked.waWaba, undefined);
		assert.equal(greenNoInstancePicked.waPhone?.id, fixtureUuid(NS, 203));

		// 1f. Empty org isolation (FORCE RLS)
		const emptyStaffToken = (
			await issueStaffSession({
				organizationId: ORG_WA_EMPTY,
				user: { id: WA_EMPTY_ADMIN_ID, fullName: "Админ WA Empty", role: "admin" },
			})
		).staffToken;
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/messengers/overview",
			headers: staffHeaders(waEmptyClinicToken, emptyStaffToken),
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		const emptyChannels = parseJsonObject(emptyRes.body).channels;
		assert.ok(Array.isArray(emptyChannels));
		for (const ch of emptyChannels) {
			assert.equal(Reflect.get(Object(ch), "status"), "unconfigured");
		}
	});

	test("2. permissionChecks ROLE_LABELS derives strictly from @dental/shared ROLE_REGISTRY.sentenceLowerRu", () => {
		for (const role of EXTENDED_ROLE_VALUES) {
			const missingPerm = findMissingPermission(role);
			if (!missingPerm) continue; // owner has all permissions
			const msg = permissionRefusalMessage(role, missingPerm);
			const expectedPrefix = `${capitalizeFirstRu(ROLE_REGISTRY[role].sentenceLowerRu)} не может `;
			assert.equal(
				msg.startsWith(expectedPrefix),
				true,
				`Role ${role}: expected "${expectedPrefix}...", got "${msg}"`,
			);
		}

		// Explicit check for the 2 previously drifted labels
		const adminMsg = permissionRefusalMessage("admin", "analytics.pnl");
		assert.equal(adminMsg.startsWith("Администратор клиники не может "), true, adminMsg);
		assert.equal(adminMsg.includes("с полным доступом"), false, adminMsg);

		const regMsg = permissionRefusalMessage("registrar", "analytics.pnl");
		assert.equal(regMsg.startsWith("Регистратор не может "), true, regMsg);
		assert.equal(regMsg.includes("регистратор ресепшена"), false, regMsg);

		// Verify roleLabelsWithPermission returns registry labels with zero duplicates
		const validLowerSet = new Set(
			ROLES_IN_MATRIX.map((r) => ROLE_REGISTRY[r as keyof typeof ROLE_REGISTRY].sentenceLowerRu),
		);
		for (const perm of PERMISSIONS) {
			const labels = roleLabelsWithPermission(perm);
			assert.equal(new Set(labels).size, labels.length, `Duplicate labels for ${perm}`);
			for (const label of labels) {
				assert.equal(validLowerSet.has(label), true, `Non-registry label "${label}" for ${perm}`);
			}
		}
	});

	test("3. OWNER_ADMIN_ROLES vs CLINIC_ADMIN_ROLES least-privilege 403/200 matrix across all split routes", async () => {
		assert.deepEqual([...OWNER_ADMIN_ROLES], ["owner", "admin"]);
		assert.deepEqual([...CLINIC_ADMIN_ROLES], ["owner", "admin", "senior_admin", "administrator"]);

		// 3a. Accounting periods close & reopen: owner/admin 200; senior_admin/administrator/doctor 403
		for (const deniedRole of ["senior_admin", "administrator", "doctor"] as const) {
			const closeDenied = await app.inject({
				method: "POST",
				url: "/api/finance/accounting-periods/close",
				headers: roleHeaders(deniedRole, true),
				payload: { periodMonth: "2026-10" },
			});
			assert.equal(closeDenied.statusCode, 403, `${deniedRole} close: ${closeDenied.body}`);
		}
		for (const allowedRole of ["owner", "admin"] as const) {
			const closeOk = await app.inject({
				method: "POST",
				url: "/api/finance/accounting-periods/close",
				headers: roleHeaders(allowedRole, true),
				payload: { periodMonth: allowedRole === "owner" ? "2026-08" : "2026-09" },
			});
			assert.equal(closeOk.statusCode, 200, `${allowedRole} close: ${closeOk.body}`);
			const reopenOk = await app.inject({
				method: "POST",
				url: "/api/finance/accounting-periods/reopen",
				headers: roleHeaders(allowedRole, true),
				payload: { periodMonth: allowedRole === "owner" ? "2026-08" : "2026-09" },
			});
			assert.equal(reopenOk.statusCode, 200, `${allowedRole} reopen: ${reopenOk.body}`);
		}
		const reopenDenied = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/reopen",
			headers: roleHeaders("administrator", true),
			payload: { periodMonth: "2026-08" },
		});
		assert.equal(reopenDenied.statusCode, 403, reopenDenied.body);

		// 3b. Migration discover & dicom inspect: senior_admin/administrator/doctor 403; owner/admin pass RBAC
		// Even with settings.write granted via roleMatrixOverrides, OWNER_ADMIN_ROLE_LIST must still block senior_admin!
		await withFixtureTenant(ORG_ROLES, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							senior_admin: { "settings.write": true },
						},
					},
				})
				.where(eq(organizations.id, ORG_ROLES));
		});
		const { invalidateRoleMatrixCache } = await import("../../security/permissions.js");
		invalidateRoleMatrixCache(ORG_ROLES);
		try {
			for (const url of ["/api/migration/discover", "/api/migration/dicom/inspect"] as const) {
				for (const deniedRole of ["senior_admin", "administrator", "doctor"] as const) {
					const res = await app.inject({
						method: "POST",
						url,
						headers: roleHeaders(deniedRole, true),
						payload: {},
					});
					assert.equal(res.statusCode, 403, `${deniedRole} ${url}: ${res.body}`);
					if (deniedRole === "senior_admin") {
						const errBody = parseJsonObject(res.body);
						const errObj =
							typeof errBody.error === "object" && errBody.error !== null && !Array.isArray(errBody.error)
								? Object.fromEntries(Object.entries(errBody.error))
								: {};
						assert.equal(
							String(errObj.message ?? "").includes("владельцу или администратору"),
							true,
							`Expected OWNER_ADMIN_ROLE_LIST refusal for senior_admin even with settings.write override: ${res.body}`,
						);
					}
				}
				for (const allowedRole of ["owner", "admin"] as const) {
					const res = await app.inject({
						method: "POST",
						url,
						headers: roleHeaders(allowedRole, true),
						payload: {},
					});
					assert.notEqual(res.statusCode, 403, `${allowedRole} ${url}: ${res.body}`);
				}
			}
		} finally {
			await withFixtureTenant(ORG_ROLES, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_ROLES));
			});
			invalidateRoleMatrixCache(ORG_ROLES);
		}

		// 3c. Chat force-unlock: owner/admin/senior_admin/administrator 200; doctor/registrar 403
		const chatId = generateUuidV7();
		for (const allowedRole of ["owner", "admin", "senior_admin", "administrator"] as const) {
			await ChatLockService.acquireLock({
				organizationId: ORG_ROLES,
				chatId,
				agentName: "Держатель Владелец",
				durationMinutes: 5,
			});
			const unlockOk = await app.inject({
				method: "POST",
				url: `/api/communications/chats/${chatId}/unlock`,
				headers: roleHeaders(allowedRole, true),
				payload: { force: true },
			});
			assert.equal(unlockOk.statusCode, 200, `${allowedRole} force unlock: ${unlockOk.body}`);
		}
		await ChatLockService.acquireLock({
			organizationId: ORG_ROLES,
			chatId,
			agentName: "Держатель Владелец",
			durationMinutes: 5,
		});
		for (const deniedRole of ["doctor", "registrar"] as const) {
			const unlockDenied = await app.inject({
				method: "POST",
				url: `/api/communications/chats/${chatId}/unlock`,
				headers: roleHeaders(deniedRole, true),
				payload: { force: true },
			});
			assert.equal(unlockDenied.statusCode, 403, `${deniedRole} force unlock: ${unlockDenied.body}`);
		}

		// 3d. Schedule slot lease release: senior_admin/SENIOR_ADMIN/administrator/manager 200; doctor/registrar 403
		const baseStart = new Date("2027-03-10T09:00:00Z");
		const baseEnd = new Date("2027-03-10T09:30:00Z");
		async function acquireOwnerLease(): Promise<string> {
			const acq = await app.inject({
				method: "POST",
				url: "/api/schedule/leases/acquire",
				headers: roleHeaders("owner", true),
				payload: {
					doctorUserId: ROLE_USERS.owner,
					startsAt: baseStart.toISOString(),
					endsAt: baseEnd.toISOString(),
					holderSessionId: "owner-session-b77",
				},
			});
			assert.equal(acq.statusCode, 201, acq.body);
			return String(parseJsonObject(acq.body).leaseToken);
		}

		let leaseToken = await acquireOwnerLease();
		for (const deniedRole of ["doctor", "registrar"] as const) {
			const relDenied = await app.inject({
				method: "POST",
				url: "/api/schedule/leases/release",
				headers: roleHeaders(deniedRole, true),
				payload: { leaseToken, holderSessionId: "other-session" },
			});
			assert.equal(relDenied.statusCode, 403, `${deniedRole} lease release: ${relDenied.body}`);
		}

		for (const [label, hdrs] of [
			["senior_admin", roleHeaders("senior_admin", true)],
			["SENIOR_ADMIN", staffHeaders(rolesClinicToken, upperSeniorAdminToken, true)],
			["administrator", roleHeaders("administrator", true)],
			["manager", roleHeaders("manager", true)],
		] as const) {
			const relOk = await app.inject({
				method: "POST",
				url: "/api/schedule/leases/release",
				headers: hdrs,
				payload: { leaseToken, holderSessionId: "supervisor-session" },
			});
			assert.equal(relOk.statusCode, 200, `${label} lease release: ${relOk.body}`);
			if (label !== "manager") {
				leaseToken = await acquireOwnerLease();
			}
		}

		// 3e. Clinic master password reset: senior_admin/administrator/doctor 403; admin/owner 200
		for (const deniedRole of ["senior_admin", "administrator", "doctor"] as const) {
			const pwDenied = await app.inject({
				method: "POST",
				url: "/api/auth/clinic/set-password",
				headers: pwHeaders(deniedRole),
				payload: { newPassword: "NewClinicStrongPassword123!" },
			});
			assert.equal(pwDenied.statusCode, 403, `${deniedRole} set-password: ${pwDenied.body}`);
		}
		const adminPwOk = await app.inject({
			method: "POST",
			url: "/api/auth/clinic/set-password",
			headers: pwHeaders("admin"),
			payload: { newPassword: "AdminClinicStrongPassword123!" },
		});
		assert.equal(adminPwOk.statusCode, 200, adminPwOk.body);

		// set-password revokes all org sessions -> re-issue owner session and confirm owner 200
		const reissuedOwner = await issueStaffSession({
			organizationId: ORG_PW,
			user: { id: PW_USERS.owner, fullName: "Сотрудник PW owner", role: "owner" },
		});
		const ownerPwOk = await app.inject({
			method: "POST",
			url: "/api/auth/clinic/set-password",
			headers: staffHeaders(pwClinicToken, reissuedOwner.staffToken, true),
			payload: { newPassword: "OwnerClinicStrongPassword123!" },
		});
		assert.equal(ownerPwOk.statusCode, 200, ownerPwOk.body);
	});
});
