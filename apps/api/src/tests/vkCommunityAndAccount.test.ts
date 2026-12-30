import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { organizations } from "../db/schema.js";
import { registerVkRoutes } from "../routes/vk.js";
import { resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("vkCommunityAndAccount", 1);
const TEST_SECRET = "t".repeat(48);

describe("VK Integration: Community Bot, Personal Account & Webhook", () => {
	const originalEnv = { ...process.env };
	const originalFetch = globalThis.fetch;
	const recordedVkRequests: Array<{ url: string; method: string; contentType: string; body: string }> = [];
	let app: FastifyInstance;
	let clinicToken: string;

	before(async () => {
		process.env.APP_SECRET = TEST_SECRET;
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		// Local fetch stub returning official VK API v5.199 envelopes (https://dev.vk.com/method/groups.getById, users.get)
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			const contentType = headers.get("content-type") ?? "";
			const body = typeof init?.body === "string" ? init.body : "";
			recordedVkRequests.push({ url, method, contentType, body });
			const form = new URLSearchParams(body);

			if (url === "https://api.vk.com/method/groups.getById") {
				assert.equal(method, "POST");
				assert.ok(contentType.includes("application/x-www-form-urlencoded"));
				assert.ok(!url.includes("access_token="), "VK token must never appear in URL query string");
				const groupId = Number.parseInt(form.get("group_id") ?? "0", 10);
				return new Response(
					JSON.stringify({
						response: {
							groups: [
								{
									id: groupId,
									name: "Стоматологическая клиника Тест",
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
			if (url === "https://api.vk.com/method/users.get") {
				assert.equal(method, "POST");
				assert.ok(!url.includes("access_token="), "VK token must never appear in URL query string");
				const userId = Number.parseInt(form.get("user_ids") ?? "0", 10);
				return new Response(
					JSON.stringify({
						response: [
							{
								id: userId,
								first_name: "Александр",
								last_name: "Иванов",
								screen_name: "dr_ivanov",
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: { error_code: 3, error_msg: "Unknown method passed" } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		clinicToken = signToken({ organizationId: ORG_ID, role: "admin" }, TEST_SECRET);

		app = Fastify();
		await registerVkRoutes(app);
		await app.ready();

		// Чистим и сеем организацию под правильным тенант-контекстом
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест ВК",
				inn: "7700000000",
			});
		});
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (cleanupErr) {
			app.log.warn({ err: cleanupErr }, "VK test org cleanup failed");
		}
		await app.close();
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
	});

	test("GET /api/vk/bot/settings — возвращает параметры по умолчанию до подключения", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/vk/bot/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.configured, false);
		assert.ok(body.secretKey, "secretKey должен быть сгенерирован автоматически");
		assert.ok(body.confirmationCode, "confirmationCode должен быть сгенерирован автоматически");
		assert.equal(body.webhookUrl, null, "Без доверенного origin webhookUrl не должен подставлять Host");

		const prevOrigin = process.env.DENTE_PUBLIC_ORIGIN;
		try {
			process.env.DENTE_PUBLIC_ORIGIN = "https://clinic.example.ru";
			const trustedRes = await app.inject({
				method: "GET",
				url: "/api/vk/bot/settings",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					host: "evil.example",
				},
			});
			assert.equal(trustedRes.statusCode, 200);
			const trustedBody = JSON.parse(trustedRes.body);
			assert.equal(
				trustedBody.webhookUrl,
				`https://clinic.example.ru/api/public/${ORG_ID}/vk/webhook`,
			);
		} finally {
			if (prevOrigin === undefined) delete process.env.DENTE_PUBLIC_ORIGIN;
			else process.env.DENTE_PUBLIC_ORIGIN = prevOrigin;
		}
	});

	test("POST /api/vk/bot/connect — подключает сообщество ВК через POST VK API 5.199 без mock_vk_* обхода", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: {
				groupId: "220000123",
				groupToken: "vk1.a.synthetic_test_group_token_value",
				secretKey: "test_secret_key_123",
				confirmationCode: "confirm77",
				isEnabled: true,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.equal(body.group.id, 220000123);
		assert.equal(body.secretKey, "test_secret_key_123");
		assert.equal(body.confirmationCode, "confirm77");
		assert.equal(body.isEnabled, true);
		assert.equal(body.isActive, true);
	});

	test("POST /api/vk/bot/connect с isEnabled: false честно возвращает isEnabled=false и isActive=false", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: {
				groupId: "220000123",
				groupToken: "KEEP_EXISTING",
				isEnabled: false,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.equal(body.isEnabled, false);
		assert.equal(body.isActive, false);

		const settingsRes = await app.inject({
			method: "GET",
			url: "/api/vk/bot/settings",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(settingsRes.statusCode, 200);
		const settingsBody = JSON.parse(settingsRes.body);
		assert.equal(settingsBody.isEnabled, false);
		assert.equal(settingsBody.isActive, false);
	});

	test("POST /api/vk/bot/verify — проверяет активное подключение сообщества из БД", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/bot/verify",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: {},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.equal(body.group.id, 220000123);
	});

	test("POST /api/vk/bot/connect с groupToken: KEEP_EXISTING сохраняет существующий расшифрованный токен", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/bot/connect",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: {
				groupId: "220000123",
				groupToken: "KEEP_EXISTING",
				secretKey: "test_secret_key_123",
				confirmationCode: "confirm77",
				isEnabled: true,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.equal(body.group.id, 220000123);
	});

	test("GET /api/vk/account/status — до подключения аккаунта возвращает connected: false", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/vk/account/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.connected, false);
		assert.equal(body.account, null);
	});

	test("POST /api/vk/account/connect — подключает личную страницу врача с профилем", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/account/connect",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: {
				accessToken: "vk1.a.synthetic_test_user_token_value",
				vkUserId: "77889900",
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);
		assert.equal(body.profile.id, 77889900);
		assert.ok(body.profile.first_name, "Профиль содержит имя пользователя");
	});

	test("GET /api/vk/account/status — после подключения возвращает данные профиля", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/vk/account/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.connected, true);
		assert.equal(body.account.vkUserId, "77889900");
		assert.equal(body.account.status, "connected");
		assert.ok(body.account.firstName);
	});

	test("POST /api/vk/account/disconnect — отключает личный аккаунт", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/vk/account/disconnect",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.body);
		assert.equal(body.ok, true);

		// Проверка статуса
		const statusRes = await app.inject({
			method: "GET",
			url: "/api/vk/account/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
		});
		assert.equal(JSON.parse(statusRes.body).connected, false);
	});

	test("POST /api/public/:organizationId/vk/webhook — проверка confirmation с сохранением secretKey", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/public/${ORG_ID}/vk/webhook`,
			headers: {
				"content-type": "application/json",
				"x-vk-secret": "test_secret_key_123",
			},
			payload: {
				type: "confirmation",
				group_id: 220000123,
				secret: "test_secret_key_123",
			},
		});

		assert.equal(res.statusCode, 200);
		assert.equal(res.body, "confirm77", "Должен вернуть confirmationCode из базы");
	});

	test("POST /api/public/:organizationId/vk/webhook — отклоняет запрос с неверным секретом", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/public/${ORG_ID}/vk/webhook`,
			headers: {
				"content-type": "application/json",
			},
			payload: {
				type: "confirmation",
				group_id: 220000123,
				secret: "wrong_secret_attack",
			},
		});

		assert.equal(res.statusCode, 403);
	});
});
