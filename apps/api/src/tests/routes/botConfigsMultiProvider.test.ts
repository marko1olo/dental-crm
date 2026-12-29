import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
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

const NAMESPACE = "batch57BotConfigsMulti";
const ORG_A_ID = fixtureUuid(NAMESPACE, 1);
const ORG_B_ID = fixtureUuid(NAMESPACE, 2);
const ORG_C_ID = fixtureUuid(NAMESPACE, 3);
const ADMIN_A_ID = fixtureUuid(NAMESPACE, 4);
const DOCTOR_A_ID = fixtureUuid(NAMESPACE, 5);
const ADMIN_B_ID = fixtureUuid(NAMESPACE, 6);
const ADMIN_C_ID = fixtureUuid(NAMESPACE, 7);
const SESSION_ID = "batch57-active-session";

interface WaConfigDto {
	id: string;
	provider: string;
	phoneNumberId: string | null;
	greenApiInstanceId: string | null;
	tokenMasked: string | null;
	isActive: boolean;
	isEnabled: boolean;
}

function makeHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		...extra,
	};
}

function parseObject(body: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(body);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, got: ${body}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

function readWaList(val: unknown): WaConfigDto[] {
	assert.ok(Array.isArray(val), "whatsappConfigs must be an array");
	return val.map((item) => {
		assert.equal(typeof item, "object");
		assert.ok(item !== null && !Array.isArray(item));
		const rec = Object.fromEntries(Object.entries(item));
		return {
			id: String(rec.id),
			provider: String(rec.provider),
			phoneNumberId: typeof rec.phoneNumberId === "string" ? rec.phoneNumberId : null,
			greenApiInstanceId: typeof rec.greenApiInstanceId === "string" ? rec.greenApiInstanceId : null,
			tokenMasked: typeof rec.tokenMasked === "string" ? rec.tokenMasked : null,
			isActive: rec.isActive === true,
			isEnabled: rec.isEnabled === true,
		};
	});
}

describe("Batch57 — GET/POST /api/bots/configs multi-provider WhatsApp (PG18 FORCE RLS)", () => {
	let app: FastifyInstance;
	let adminAToken = "";
	let doctorAToken = "";
	let adminBToken = "";
	let adminCToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID, ORG_C_ID]);

		for (const [orgId, userId, role, name] of [
			[ORG_A_ID, ADMIN_A_ID, "admin", "Админ Multi A"],
			[ORG_B_ID, ADMIN_B_ID, "admin", "Админ Multi B"],
			[ORG_C_ID, ADMIN_C_ID, "admin", "Админ Multi C"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: `Клиника ${name}` })
					.onConflictDoNothing();
				await tx.insert(users).values({
					id: userId,
					organizationId: orgId,
					fullName: name,
					role,
					currentSessionId: SESSION_ID,
				});
			});
		}

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx.insert(users).values({
				id: DOCTOR_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Врач Multi A",
				role: "doctor",
				currentSessionId: SESSION_ID,
			});
		});

		const secret = authTokenSecret();
		adminAToken = signToken({ organizationId: ORG_A_ID, userId: ADMIN_A_ID, role: "admin", sessionId: SESSION_ID }, secret);
		doctorAToken = signToken({ organizationId: ORG_A_ID, userId: DOCTOR_A_ID, role: "doctor", sessionId: SESSION_ID }, secret);
		adminBToken = signToken({ organizationId: ORG_B_ID, userId: ADMIN_B_ID, role: "admin", sessionId: SESSION_ID }, secret);
		adminCToken = signToken({ organizationId: ORG_C_ID, userId: ADMIN_C_ID, role: "admin", sessionId: SESSION_ID }, secret);

		app = await createIdempotentTenantTestApp();
		await registerOmnichannelBotRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID, ORG_C_ID]);
	});

	test("keeps both cloud_api and green_api alive, masks secrets, and preserves cloud_api as primary whatsapp", async () => {
		const cloudSecret = "meta_secret_token_alpha_9999";
		const greenSecret = "green_api_secret_beta_8888";

		const saveCloud = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: makeHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: {
				channel: "whatsapp",
				provider: "cloud_api",
				phoneNumberId: "100200300",
				token: cloudSecret,
				isActive: true,
			},
		});
		assert.equal(saveCloud.statusCode, 200, saveCloud.body);

		const saveGreen = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: makeHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: {
				channel: "whatsapp",
				provider: "green_api",
				greenApiInstanceId: "1107776665",
				greenApiToken: greenSecret,
				isActive: true,
			},
		});
		assert.equal(saveGreen.statusCode, 200, saveGreen.body);
		const greenSavedBody = parseObject(saveGreen.body);
		assert.equal(typeof greenSavedBody.tokenMasked, "string", "POST green_api must return masked greenApiToken");
		assert.ok(String(greenSavedBody.tokenMasked).length > 0);
		assert.equal(String(greenSavedBody.tokenMasked).includes(greenSecret), false);

		const getRes = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: makeHeaders(adminAToken),
		});
		assert.equal(getRes.statusCode, 200, getRes.body);
		const body = parseObject(getRes.body);
		assert.equal(getRes.body.includes(cloudSecret), false);
		assert.equal(getRes.body.includes(greenSecret), false);

		// Backward-compatible primary slot stays cloud_api
		const primary = body.whatsapp;
		assert.ok(typeof primary === "object" && primary !== null && !Array.isArray(primary));
		const primaryRec = Object.fromEntries(Object.entries(primary));
		assert.equal(primaryRec.provider, "cloud_api");
		assert.equal(primaryRec.phoneNumberId, "100200300");
		assert.equal(primaryRec.isActive, true);

		// Multi-provider list returns BOTH rows
		const list = readWaList(body.whatsappConfigs);
		assert.equal(list.length, 2);
		assert.equal(list[0]?.provider, "cloud_api");
		assert.equal(list[1]?.provider, "green_api");
		assert.equal(list[1]?.greenApiInstanceId, "1107776665");
		assert.ok(list[0]?.tokenMasked && list[0].tokenMasked.length > 0);
		assert.ok(list[1]?.tokenMasked && list[1].tokenMasked.length > 0);
		assert.equal(list[1]?.isActive, true);
	});

	test("reverse insert order (green_api first, cloud_api second) still sorts deterministically and isolates tenants", async () => {
		const resGreenB = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: makeHeaders(adminBToken, { "idempotency-key": randomUUID() }),
			payload: {
				channel: "whatsapp",
				provider: "green_api",
				greenApiInstanceId: "2201112223",
				greenApiToken: "green_b_secret_1234",
				isActive: false,
			},
		});
		assert.equal(resGreenB.statusCode, 200, resGreenB.body);

		// Single-provider org gets green_api in both whatsapp and whatsappConfigs
		const singleRes = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: makeHeaders(adminBToken),
		});
		assert.equal(singleRes.statusCode, 200);
		const singleBody = parseObject(singleRes.body);
		const singleList = readWaList(singleBody.whatsappConfigs);
		assert.equal(singleList.length, 1);
		assert.equal(singleList[0]?.provider, "green_api");
		assert.equal(singleList[0]?.isActive, false);

		const resCloudB = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: makeHeaders(adminBToken, { "idempotency-key": randomUUID() }),
			payload: {
				channel: "whatsapp",
				provider: "cloud_api",
				phoneNumberId: "900800700",
				token: "cloud_b_secret_5678",
				isActive: true,
			},
		});
		assert.equal(resCloudB.statusCode, 200, resCloudB.body);

		const bothResB = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: makeHeaders(adminBToken),
		});
		assert.equal(bothResB.statusCode, 200);
		const bothBodyB = parseObject(bothResB.body);
		const bothListB = readWaList(bothBodyB.whatsappConfigs);
		assert.equal(bothListB.length, 2);
		assert.equal(bothListB[0]?.provider, "cloud_api");
		assert.equal(bothListB[1]?.provider, "green_api");
		assert.equal(bothListB[1]?.greenApiInstanceId, "2201112223");

		// Org C sees empty configs (FORCE RLS cross-tenant isolation)
		const resC = await app.inject({
			method: "GET",
			url: "/api/bots/configs",
			headers: makeHeaders(adminCToken),
		});
		assert.equal(resC.statusCode, 200);
		const bodyC = parseObject(resC.body);
		assert.equal(bodyC.whatsapp, null);
		assert.deepEqual(bodyC.whatsappConfigs, []);

		// Confirm doctor is forbidden from mutating bot configs
		const docRes = await app.inject({
			method: "POST",
			url: "/api/bots/configs",
			headers: makeHeaders(doctorAToken, { "idempotency-key": randomUUID() }),
			payload: {
				channel: "whatsapp",
				provider: "green_api",
				greenApiInstanceId: "999000",
				isActive: true,
			},
		});
		assert.equal(docRes.statusCode, 403);
	});
});
