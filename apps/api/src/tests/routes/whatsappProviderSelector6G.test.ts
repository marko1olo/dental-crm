import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { denteWhatsappBotConfigs, organizations, patients, users } from "../../db/schema.js";
import { registerConnectionHubRoutes } from "../../routes/whatsappModules/connectionHubRoutes.js";
import { registerMessageSenderRoutes } from "../../routes/whatsappModules/messageSenderRoutes.js";
import { registerTemplateManagerRoutes } from "../../routes/whatsappModules/templateManagerRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { handleWebhookGetHandshake } from "../../security/webhookAuth.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { loadClinicMessengerBridgeContextInTx } from "../../services/communications/bridges/messengerBridgeFactory.js";
import { resolveChannelCredentials } from "../../services/communications/channelRouter.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	WHATSAPP_GREEN_API_PROVIDER,
	hasValidWabaCredentials,
	resolveWabaAccessToken,
	selectWhatsappBotConfigInTx,
	sortWhatsappBotConfigs,
} from "../../services/messaging/whatsappBotConfigSelector.js";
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

const NAMESPACE = "batch65WhatsappSelector";
const ORG_BOTH_ID = fixtureUuid(NAMESPACE, 1);
const ORG_GREEN_ONLY_ID = fixtureUuid(NAMESPACE, 2);
const ORG_DUPES_ID = fixtureUuid(NAMESPACE, 3);
const ORG_EMPTY_ID = fixtureUuid(NAMESPACE, 4);
const ORG_TOKEN_REF_ID = fixtureUuid(NAMESPACE, 5);
const ORG_CLOUD_FIRST_ID = fixtureUuid(NAMESPACE, 6);

const ADMIN_BOTH_ID = fixtureUuid(NAMESPACE, 11);
const ADMIN_GREEN_ONLY_ID = fixtureUuid(NAMESPACE, 12);
const ADMIN_DUPES_ID = fixtureUuid(NAMESPACE, 13);
const ADMIN_EMPTY_ID = fixtureUuid(NAMESPACE, 14);
const ADMIN_TOKEN_REF_ID = fixtureUuid(NAMESPACE, 15);
const PATIENT_BOTH_ID = fixtureUuid(NAMESPACE, 21);
const PATIENT_GREEN_ONLY_ID = fixtureUuid(NAMESPACE, 22);
const PATIENT_EMPTY_ID = fixtureUuid(NAMESPACE, 24);
const PATIENT_TOKEN_REF_ID = fixtureUuid(NAMESPACE, 25);

const SESSION_ID = "batch65-active-session";

function makeStaffHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		...extra,
	};
}

function asObject(body: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(body);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, got: ${body}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

function makeUuidPair(): readonly [string, string] {
	const a = fixtureUuid(NAMESPACE, 100);
	const b = fixtureUuid(NAMESPACE, 101);
	return a.localeCompare(b) <= 0 ? [a, b] : [b, a];
}

describe("Batch65 — WhatsApp multi-provider SSOT selector, WABA/Green-API isolation & duplicate tie-break (PG18 FORCE RLS)", () => {
	let app: FastifyInstance;
	let bothToken = "";
	let greenOnlyToken = "";
	let dupesToken = "";
	let emptyToken = "";
	let tokenRefToken = "";

	const cloudPhoneId = "100999888777";
	const cloudTokenPlain = "meta_cloud_secret_batch65_alpha";
	const cloudVerifyToken = "verify_cloud_batch65_ok";
	const greenInstanceId = "1105554443";
	const greenTokenPlain = "green_api_secret_batch65_beta";
	const greenVerifyToken = "verify_green_batch65_wrong";
	const dupOlderId = fixtureUuid(NAMESPACE, 200);
	const dupNullId = fixtureUuid(NAMESPACE, 201);
	const dupNewestId = fixtureUuid(NAMESPACE, 202);
	const [tieLowId, tieHighId] = makeUuidPair();

	const prevWaVerifyEnv = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
	const prevGreenInstanceEnv = process.env.GREEN_API_INSTANCE_ID;
	const prevGreenTokenEnv = process.env.GREEN_API_TOKEN;

	before(async () => {
		process.env.NODE_ENV = "test";
		delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
		delete process.env.GREEN_API_INSTANCE_ID;
		delete process.env.GREEN_API_TOKEN;

		await purgeFixtureOrganizations([
			ORG_BOTH_ID,
			ORG_GREEN_ONLY_ID,
			ORG_DUPES_ID,
			ORG_EMPTY_ID,
			ORG_TOKEN_REF_ID,
			ORG_CLOUD_FIRST_ID,
		]);

		for (const [orgId, adminId, label] of [
			[ORG_BOTH_ID, ADMIN_BOTH_ID, "Both"],
			[ORG_GREEN_ONLY_ID, ADMIN_GREEN_ONLY_ID, "GreenOnly"],
			[ORG_DUPES_ID, ADMIN_DUPES_ID, "Dupes"],
			[ORG_EMPTY_ID, ADMIN_EMPTY_ID, "Empty"],
			[ORG_TOKEN_REF_ID, ADMIN_TOKEN_REF_ID, "TokenRef"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: `WA Batch65 ${label}` })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: adminId,
						organizationId: orgId,
						fullName: `Админ ${label}`,
						role: "admin",
						currentSessionId: SESSION_ID,
					})
					.onConflictDoNothing();
				await tx
					.delete(denteWhatsappBotConfigs)
					.where(eq(denteWhatsappBotConfigs.organizationId, orgId));
			});
		}

		await withFixtureTenant(ORG_CLOUD_FIRST_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_CLOUD_FIRST_ID, name: "WA Batch65 CloudFirst" })
				.onConflictDoNothing();
			await tx
				.delete(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, ORG_CLOUD_FIRST_ID));
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_CLOUD_FIRST_ID,
				provider: "cloud_api",
				phoneNumberId: "444555666",
				accessToken: OmnichannelTokenVault.encrypt("cloud_first_tok", ORG_CLOUD_FIRST_ID),
				tokenSecretRef: OmnichannelTokenVault.encrypt("cloud_first_tok", ORG_CLOUD_FIRST_ID),
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-20T12:00:00Z"),
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_CLOUD_FIRST_ID,
				provider: "green_api",
				greenApiInstanceId: "777888999",
				greenApiToken: OmnichannelTokenVault.encrypt("green_second_tok", ORG_CLOUD_FIRST_ID),
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-19T12:00:00Z"),
			});
		});

		// Insert green_api FIRST (newer timestamp!) and cloud_api SECOND (older timestamp)
		await withFixtureTenant(ORG_BOTH_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_BOTH_ID,
				organizationId: ORG_BOTH_ID,
				fullName: "Пациент WA Both",
				phone: "+79991112233",
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_BOTH_ID,
				provider: "green_api",
				phoneNumberId: "WRONG_GREEN_PHONE_ID",
				greenApiInstanceId: greenInstanceId,
				greenApiToken: OmnichannelTokenVault.encrypt(greenTokenPlain, ORG_BOTH_ID),
				webhookVerifyToken: greenVerifyToken,
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-29T12:00:00Z"),
			});
			const encCloud = OmnichannelTokenVault.encrypt(cloudTokenPlain, ORG_BOTH_ID);
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_BOTH_ID,
				provider: "cloud_api",
				phoneNumberId: cloudPhoneId,
				accessToken: encCloud,
				tokenSecretRef: encCloud,
				webhookVerifyToken: cloudVerifyToken,
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-28T12:00:00Z"),
			});
		});

		// Green-API ONLY org
		await withFixtureTenant(ORG_GREEN_ONLY_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_GREEN_ONLY_ID,
				organizationId: ORG_GREEN_ONLY_ID,
				fullName: "Пациент WA GreenOnly",
				phone: "+79992223344",
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_GREEN_ONLY_ID,
				provider: "green_api",
				greenApiInstanceId: "3301112224",
				greenApiToken: OmnichannelTokenVault.encrypt("only_green_secret", ORG_GREEN_ONLY_ID),
				webhookVerifyToken: greenVerifyToken,
				isActive: true,
				isEnabled: true,
				updatedAt: new Date("2026-12-29T10:00:00Z"),
			});
		});

		// Duplicate cloud_api rows: NULL updatedAt (inserted first!), older updatedAt, newest updatedAt
		await withFixtureTenant(ORG_DUPES_ID, async (tx) => {
			await tx.insert(denteWhatsappBotConfigs).values([
				{
					id: dupNullId,
					organizationId: ORG_DUPES_ID,
					provider: "cloud_api",
					phoneNumberId: "NULL_TS_PHONE",
					isActive: true,
					isEnabled: true,
					updatedAt: null,
				},
				{
					id: dupOlderId,
					organizationId: ORG_DUPES_ID,
					provider: "cloud_api",
					phoneNumberId: "OLDER_TS_PHONE",
					isActive: true,
					isEnabled: true,
					updatedAt: new Date("2026-12-01T00:00:00Z"),
				},
				{
					id: dupNewestId,
					organizationId: ORG_DUPES_ID,
					provider: "cloud_api",
					phoneNumberId: "NEWEST_TS_PHONE",
					accessToken: OmnichannelTokenVault.encrypt("newest_tok", ORG_DUPES_ID),
					tokenSecretRef: OmnichannelTokenVault.encrypt("newest_tok", ORG_DUPES_ID),
					isActive: true,
					isEnabled: true,
					updatedAt: new Date("2026-12-25T00:00:00Z"),
				},
			]);
		});

		// Empty org (for FORCE RLS isolation)
		await withFixtureTenant(ORG_EMPTY_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_EMPTY_ID,
				organizationId: ORG_EMPTY_ID,
				fullName: "Пациент WA Empty",
				phone: "+79993334455",
			});
		});

		// Legacy tokenSecretRef-only row (accessToken is null) + equal updatedAt tie-break
		await withFixtureTenant(ORG_TOKEN_REF_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_TOKEN_REF_ID,
				organizationId: ORG_TOKEN_REF_ID,
				fullName: "Пациент WA TokenRef",
				phone: "+79994445566",
			});
			const sharedTs = new Date("2026-12-20T08:00:00Z");
			await tx.insert(denteWhatsappBotConfigs).values([
				{
					id: tieHighId,
					organizationId: ORG_TOKEN_REF_ID,
					provider: "cloud_api",
					phoneNumberId: "TIE_HIGH_PHONE",
					accessToken: null,
					tokenSecretRef: OmnichannelTokenVault.encrypt("tie_high_tok", ORG_TOKEN_REF_ID),
					isActive: true,
					isEnabled: true,
					updatedAt: sharedTs,
				},
				{
					id: tieLowId,
					organizationId: ORG_TOKEN_REF_ID,
					provider: "cloud_api",
					phoneNumberId: "TIE_LOW_PHONE",
					accessToken: null,
					tokenSecretRef: OmnichannelTokenVault.encrypt("tie_low_tok", ORG_TOKEN_REF_ID),
					isActive: true,
					isEnabled: true,
					updatedAt: sharedTs,
				},
			]);
		});

		const secret = authTokenSecret();
		bothToken = signToken({ organizationId: ORG_BOTH_ID, userId: ADMIN_BOTH_ID, role: "admin", sessionId: SESSION_ID }, secret);
		greenOnlyToken = signToken({ organizationId: ORG_GREEN_ONLY_ID, userId: ADMIN_GREEN_ONLY_ID, role: "admin", sessionId: SESSION_ID }, secret);
		dupesToken = signToken({ organizationId: ORG_DUPES_ID, userId: ADMIN_DUPES_ID, role: "admin", sessionId: SESSION_ID }, secret);
		emptyToken = signToken({ organizationId: ORG_EMPTY_ID, userId: ADMIN_EMPTY_ID, role: "admin", sessionId: SESSION_ID }, secret);
		tokenRefToken = signToken({ organizationId: ORG_TOKEN_REF_ID, userId: ADMIN_TOKEN_REF_ID, role: "admin", sessionId: SESSION_ID }, secret);

		app = await createIdempotentTenantTestApp();
		await registerConnectionHubRoutes(app);
		await registerMessageSenderRoutes(app);
		await registerTemplateManagerRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (prevWaVerifyEnv === undefined) delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
		else process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = prevWaVerifyEnv;
		if (prevGreenInstanceEnv === undefined) delete process.env.GREEN_API_INSTANCE_ID;
		else process.env.GREEN_API_INSTANCE_ID = prevGreenInstanceEnv;
		if (prevGreenTokenEnv === undefined) delete process.env.GREEN_API_TOKEN;
		else process.env.GREEN_API_TOKEN = prevGreenTokenEnv;

		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([
			ORG_BOTH_ID,
			ORG_GREEN_ONLY_ID,
			ORG_DUPES_ID,
			ORG_EMPTY_ID,
			ORG_TOKEN_REF_ID,
			ORG_CLOUD_FIRST_ID,
		]);
	});

	test("1. Reverse insert order (green_api first, cloud_api second): every WABA route, channelRouter, handshake & Green-API bridge picks its exact provider", async (t) => {
		const requested: Array<{ url: string; auth: string }> = [];
		// Meta Graph API v25.0: https://developers.facebook.com/docs/graph-api/changelog/versions
		t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const headers = init?.headers;
			let auth = "";
			if (headers instanceof Headers) {
				auth = headers.get("authorization") ?? "";
			} else if (headers && typeof headers === "object" && !Array.isArray(headers)) {
				const rec = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
				auth = rec.authorization ?? "";
			}
			requested.push({ url, auth });
			if (url.endsWith("/messages")) {
				return new Response(JSON.stringify({ messages: [{ id: "wamid.batch65.ok" }] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					verified_name: "Денте Тест",
					display_phone_number: "+7 495 000-00-01",
					quality_rating: "GREEN",
					code_verification_status: "VERIFIED",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const wabaTestRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/waba/test",
			headers: makeStaffHeaders(bothToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(wabaTestRes.statusCode, 200, wabaTestRes.body);
		assert.equal(requested.at(-1)?.url.includes(`/${cloudPhoneId}?`), true, requested.at(-1)?.url);
		assert.equal(requested.at(-1)?.auth, `Bearer ${cloudTokenPlain}`);

		const sendRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/send",
			headers: makeStaffHeaders(bothToken, { "idempotency-key": randomUUID() }),
			payload: {
				patientId: PATIENT_BOTH_ID,
				message: "Напоминаем о записи завтра в 10:00.",
			},
		});
		assert.equal(sendRes.statusCode, 200, sendRes.body);
		assert.equal(requested.at(-1)?.url.includes(`/${cloudPhoneId}/messages`), true, requested.at(-1)?.url);
		assert.equal(requested.at(-1)?.auth, `Bearer ${cloudTokenPlain}`);

		const testMsgRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/test-message",
			headers: makeStaffHeaders(bothToken, { "idempotency-key": randomUUID() }),
			payload: {
				phone: "+79991112233",
				message: "Тестовое сообщение WABA.",
			},
		});
		assert.equal(testMsgRes.statusCode, 200, testMsgRes.body);
		assert.equal(requested.at(-1)?.url.includes(`/${cloudPhoneId}/messages`), true, requested.at(-1)?.url);
		assert.equal(requested.at(-1)?.auth, `Bearer ${cloudTokenPlain}`);

		const syncRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: makeStaffHeaders(bothToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(syncRes.statusCode, 200, syncRes.body);
		assert.equal(asObject(syncRes.body).wabaConnected, true);

		const statusRes = await app.inject({
			method: "GET",
			url: "/api/whatsapp/waba/status",
			headers: makeStaffHeaders(bothToken),
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		const statusJson = asObject(statusRes.body);
		assert.equal(statusJson.connected, true);
		assert.equal(statusJson.phoneNumberId, cloudPhoneId);

		// channelRouter resolves cloud_api credentials (not green_api)
		const creds = await resolveChannelCredentials(ORG_BOTH_ID, {});
		assert.equal(creds.whatsapp?.phoneNumberId, cloudPhoneId);
		assert.equal(creds.whatsapp?.accessToken, cloudTokenPlain);

		// webhookAuth accepts cloud_api verify token and rejects green_api verify token
		const okHandshake = await handleWebhookGetHandshake("whatsapp", ORG_BOTH_ID, {
			"hub.mode": "subscribe",
			"hub.verify_token": cloudVerifyToken,
			"hub.challenge": "ch-ok",
		});
		assert.equal(okHandshake.statusCode, 200);
		assert.equal(okHandshake.payload, "ch-ok");

		const badHandshake = await handleWebhookGetHandshake("whatsapp", ORG_BOTH_ID, {
			"hub.mode": "subscribe",
			"hub.verify_token": greenVerifyToken,
			"hub.challenge": "ch-bad",
		});
		assert.equal(badHandshake.statusCode, 403);

		// messengerBridgeFactory resolves green_api even when cloud_api row was inserted FIRST
		const bridgeCtx = await withFixtureTenant(ORG_CLOUD_FIRST_ID, (tx) =>
			loadClinicMessengerBridgeContextInTx(tx, ORG_CLOUD_FIRST_ID, WHATSAPP_GREEN_API_PROVIDER),
		);
		assert.equal(bridgeCtx.providerConfig.providerCode, "green_api");
		if (bridgeCtx.providerConfig.providerCode === "green_api") {
			assert.equal(bridgeCtx.providerConfig.idInstance, "777888999");
			assert.equal(bridgeCtx.providerConfig.apiTokenInstance, "green_second_tok");
		}
	});

	test("2. green_api-only org fails honestly on WABA routes and connectWaba preserves green_api row intact", async (t) => {
		let fetchCalls = 0;
		t.mock.method(globalThis, "fetch", async () => {
			fetchCalls += 1;
			return new Response("should not be called", { status: 500 });
		});

		const wabaTest = await app.inject({
			method: "POST",
			url: "/api/whatsapp/waba/test",
			headers: makeStaffHeaders(greenOnlyToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(wabaTest.statusCode, 400, wabaTest.body);
		assert.equal(asObject(wabaTest.body).error, "WabaNotConfigured");

		const sendRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/send",
			headers: makeStaffHeaders(greenOnlyToken, { "idempotency-key": randomUUID() }),
			payload: { patientId: PATIENT_GREEN_ONLY_ID, message: "Привет." },
		});
		assert.equal(sendRes.statusCode, 400, sendRes.body);
		assert.equal(asObject(sendRes.body).error, "WhatsappInactive");

		const testMsgRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/test-message",
			headers: makeStaffHeaders(greenOnlyToken, { "idempotency-key": randomUUID() }),
			payload: { phone: "+79992223344", message: "Тест." },
		});
		assert.equal(testMsgRes.statusCode, 400, testMsgRes.body);
		assert.equal(asObject(testMsgRes.body).error, "WhatsappNotConfigured");

		const syncRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: makeStaffHeaders(greenOnlyToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(syncRes.statusCode, 200, syncRes.body);
		assert.equal(asObject(syncRes.body).wabaConnected, false);

		const statusRes = await app.inject({
			method: "GET",
			url: "/api/whatsapp/waba/status",
			headers: makeStaffHeaders(greenOnlyToken),
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		assert.equal(asObject(statusRes.body).connected, false);
		assert.equal(asObject(statusRes.body).phoneNumberId, null);

		const greenHandshake = await handleWebhookGetHandshake("whatsapp", ORG_GREEN_ONLY_ID, {
			"hub.mode": "subscribe",
			"hub.verify_token": greenVerifyToken,
			"hub.challenge": "ch-no",
		});
		assert.equal(greenHandshake.statusCode, 403);
		assert.equal(fetchCalls, 0);

		// connectWaba must INSERT a separate cloud_api row, NOT overwrite green_api!
		const connectRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/waba/connect",
			headers: makeStaffHeaders(greenOnlyToken, { "idempotency-key": randomUUID() }),
			payload: {
				phoneNumberId: "555666777888",
				accessToken: "meta_new_waba_token_123456",
			},
		});
		assert.equal(connectRes.statusCode, 200, connectRes.body);

		const rowsAfter = await withFixtureTenant(ORG_GREEN_ONLY_ID, (tx) =>
			tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, ORG_GREEN_ONLY_ID)),
		);
		assert.equal(rowsAfter.length, 2, "connectWaba must keep existing green_api row intact");
		const greenRow = rowsAfter.find((r) => r.provider === "green_api");
		const cloudRow = rowsAfter.find((r) => r.provider === "cloud_api");
		assert.equal(greenRow?.greenApiInstanceId, "3301112224");
		assert.equal(cloudRow?.phoneNumberId, "555666777888");
	});

	test("3. Duplicates sort deterministically (updatedAt DESC NULLS LAST, id ASC), tokenSecretRef fallback works, and FORCE RLS isolates empty org", async (t) => {
		// PG18 DESC puts NULLS FIRST unless NULLS LAST is specified
		const selectedDup = await withFixtureTenant(ORG_DUPES_ID, (tx) =>
			selectWhatsappBotConfigInTx(tx, ORG_DUPES_ID, WHATSAPP_CLOUD_API_PROVIDER),
		);
		assert.equal(selectedDup?.id, dupNewestId);
		assert.equal(selectedDup?.phoneNumberId, "NEWEST_TS_PHONE");

		const allDups = await withFixtureTenant(ORG_DUPES_ID, (tx) =>
			tx
				.select()
				.from(denteWhatsappBotConfigs)
				.where(eq(denteWhatsappBotConfigs.organizationId, ORG_DUPES_ID)),
		);
		const jsSorted = sortWhatsappBotConfigs(allDups);
		assert.deepEqual(
			jsSorted.map((r) => r.id),
			[dupNewestId, dupOlderId, dupNullId],
		);

		// Tie-break when updatedAt is identical picks lower id AND tokenSecretRef-only row works in waba/test + send
		const selectedTie = await withFixtureTenant(ORG_TOKEN_REF_ID, (tx) =>
			selectWhatsappBotConfigInTx(tx, ORG_TOKEN_REF_ID, WHATSAPP_CLOUD_API_PROVIDER),
		);
		assert.equal(selectedTie?.id, tieLowId);
		assert.equal(selectedTie?.phoneNumberId, "TIE_LOW_PHONE");
		assert.equal(hasValidWabaCredentials({ phoneNumberId: "   ", accessToken: "x", tokenSecretRef: null }), false);
		assert.equal(hasValidWabaCredentials({ phoneNumberId: "123", accessToken: null, tokenSecretRef: "ref" }), true);
		assert.equal(resolveWabaAccessToken({ accessToken: "  ", tokenSecretRef: " fallback " }), "fallback");

		const hitUrls: string[] = [];
		t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
			hitUrls.push(String(input));
			return new Response(
				JSON.stringify({ messages: [{ id: "wamid.tie.low" }], verified_name: "Tie Low" }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});
		const tieTestRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/waba/test",
			headers: makeStaffHeaders(tokenRefToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(tieTestRes.statusCode, 200, tieTestRes.body);
		assert.equal(hitUrls.at(-1)?.includes("/TIE_LOW_PHONE?"), true, hitUrls.at(-1));

		const tieSendRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/send",
			headers: makeStaffHeaders(tokenRefToken, { "idempotency-key": randomUUID() }),
			payload: { patientId: PATIENT_TOKEN_REF_ID, message: "Проверка резервного токена." },
		});
		assert.equal(tieSendRes.statusCode, 200, tieSendRes.body);
		assert.equal(hitUrls.at(-1)?.includes("/TIE_LOW_PHONE/messages"), true, hitUrls.at(-1));

		// Positive check: cloud_api row with isActive: true and valid creds returns wabaConnected=true
		const dupSyncRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: makeStaffHeaders(dupesToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(dupSyncRes.statusCode, 200);
		assert.equal(asObject(dupSyncRes.body).wabaConnected, true);

		// Negative check: isActive: true with NO credentials must report wabaConnected=false on templates/sync
		await withFixtureTenant(ORG_DUPES_ID, async (tx) => {
			await tx
				.update(denteWhatsappBotConfigs)
				.set({ accessToken: null, tokenSecretRef: null })
				.where(eq(denteWhatsappBotConfigs.id, dupNewestId));
		});
		const dupNoCredsSyncRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: makeStaffHeaders(dupesToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(dupNoCredsSyncRes.statusCode, 200);
		assert.equal(
			asObject(dupNoCredsSyncRes.body).wabaConnected,
			false,
			"isActive=true without phoneNumberId/token must NOT report wabaConnected=true",
		);

		// Empty org FORCE RLS isolation
		const emptyStatus = await app.inject({
			method: "GET",
			url: "/api/whatsapp/waba/status",
			headers: makeStaffHeaders(emptyToken),
		});
		assert.equal(emptyStatus.statusCode, 200);
		assert.equal(asObject(emptyStatus.body).connected, false);

		const emptyWabaTest = await app.inject({
			method: "POST",
			url: "/api/whatsapp/waba/test",
			headers: makeStaffHeaders(emptyToken, { "idempotency-key": randomUUID() }),
			payload: {},
		});
		assert.equal(emptyWabaTest.statusCode, 400);
		assert.equal(asObject(emptyWabaTest.body).error, "WabaNotConfigured");

		const emptySend = await app.inject({
			method: "POST",
			url: "/api/whatsapp/send",
			headers: makeStaffHeaders(emptyToken, { "idempotency-key": randomUUID() }),
			payload: { patientId: PATIENT_EMPTY_ID, message: "Не должно уйти." },
		});
		assert.equal(emptySend.statusCode, 400);
		assert.equal(asObject(emptySend.body).error, "WhatsappInactive");
	});
});
