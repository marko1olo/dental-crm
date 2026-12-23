import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { denteTelegramOutboxResponseSchema } from "@dental/shared";
import { registerTelegramRoutes } from "../../routes/telegram/index.js";
import { signTokenWithKeyRing } from "../../security/keyRing.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FRESH_ORG_ID = "f4040000-0000-4000-8000-000000000001";
const OTHER_ORG_ID = "f4040000-0000-4000-8000-000000000002";
const ADMIN_SECRET = "fixture-telegram-outbox-auth-tenant-secret";

const errorPayloadSchema = z.object({ error: z.string().optional() }).passthrough();

describe("VC-04: GET /api/telegram/outbox для аутентифицированной клиники без настроенного бота", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let clinicToken: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		process.env.AUTH_TOKEN_SECRET = "fixture-auth-signing-secret-at-least-32-chars-long-001";
		process.env.DENTE_TELEGRAM_ADMIN_SECRET = ADMIN_SECRET;
		delete process.env.DENTE_TELEGRAM_CLINIC_BOTS_JSON;
		delete process.env.DENTE_TELEGRAM_ORGANIZATION_ID;

		clinicToken = signTokenWithKeyRing({
			type: "clinic",
			organizationId: FRESH_ORG_ID,
		}).token;

		app = createTenantTestApp();
		await registerTelegramRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, originalEnv);
	});

	test("возвращает 200 OK (а не 404) и валидную очередь для авторизованной клиники без сохранённого бота", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/telegram/outbox?limit=20",
			headers: {
				authorization: `Bearer ${clinicToken}`,
			},
		});

		assert.equal(
			res.statusCode,
			200,
			`ожидали 200 OK на GET /api/telegram/outbox?limit=20, получили ${res.statusCode}: ${res.body}`,
		);
		const parsed = denteTelegramOutboxResponseSchema.safeParse(res.json());
		assert.equal(parsed.success, true, `Ответ не соответствует схеме: ${res.body}`);
		if (parsed.success) {
			assert.equal(parsed.data.transportReady, false);
			assert.equal(parsed.data.limit, 20);
			assert.ok(Array.isArray(parsed.data.items));
		}
	});

	test("отклоняет запрос с чужим organizationId кодом 403 TelegramCrossTenantDenied", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/telegram/outbox?limit=20&organizationId=${OTHER_ORG_ID}`,
			headers: {
				authorization: `Bearer ${clinicToken}`,
			},
		});

		assert.equal(res.statusCode, 403);
		const body = errorPayloadSchema.parse(res.json());
		assert.equal(body.error, "TelegramCrossTenantDenied");
	});

	test("сохраняет 404 TelegramTenantNotFound для admin-secret запроса к неизвестной организации без JWT", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/telegram/outbox?limit=20&organizationId=${OTHER_ORG_ID}`,
			headers: {
				"x-dente-admin-secret": ADMIN_SECRET,
			},
		});

		assert.equal(res.statusCode, 404);
		const body = errorPayloadSchema.parse(res.json());
		assert.equal(body.error, "TelegramTenantNotFound");
	});

	test("сохраняет 404 TelegramTenantNotFound при явном указании несуществующего botConfigId", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/telegram/outbox?limit=20&botConfigId=non-existent-bot-id",
			headers: {
				authorization: `Bearer ${clinicToken}`,
			},
		});

		assert.equal(res.statusCode, 404);
		const body = errorPayloadSchema.parse(res.json());
		assert.equal(body.error, "TelegramTenantNotFound");
	});
});
