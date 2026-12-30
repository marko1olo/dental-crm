// Контракт-тест матрицы 8 операций n8n-ноды Dente (S7-P0).
//
// Нода (packages/n8n-nodes-dente) шлёт `Authorization: Bearer dnt_live_...`
// на ВСЕ свои операции. Три BI-операции это легально (definePublicRoute +
// authenticateOpenApiKey). Остальные пять идут на tenant-маршруты, которые
// требуют личный staff-токен — ключ Open API получал 401 до кладки моста.
//
// Матрица фиксирует ожидаемые коды ответа для ключа со скоупами
// [analytics:read, finance:read, finance:write, webhooks:manage, schedule:write]:
// ни одна из 8 операций ноды не должна падать с 401/StaffAuthRequired.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { pool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { registerCalendarSyncRoutes } from "../../routes/integrations/calendarSyncRoutes.js";
import { registerV3B5Routes } from "../../routes/v3b5/index.js";
import { createApiKeyInTx } from "../../services/openPlatform/apiKeysService.js";
import { createWebhookSubscriptionInTx } from "../../services/openPlatform/webhooksService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "n8nNodeContractMatrix";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 11);
const OWNER_ID = fixtureUuid(NS, 21);

describe("Контракт n8n-ноды Dente: матрица 8 операций с ключом dnt_live_ (S7-P0)", () => {
	let app: FastifyInstance;
	let plainTextKey = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = createTenantTestApp();
		await registerV3B5Routes(app);
		await registerAcquiringRoutes(app);
		await registerCalendarSyncRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "n8n Матрица Клиника",
				clinicMode: "solo_doctor",
				currencyCode: "RUB",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				regulatoryProfile: "rf_323fz",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал n8n",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				email: "owner@n8n-matrix.local",
				fullName: "Владелец n8n Матрицы",
				role: "owner",
				isActive: true,
			});
		});

		const created = await withTenantWriteCtx(ORG_ID, async (tx) =>
			createApiKeyInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: OWNER_ID,
				input: {
					name: "n8n Connector Key",
					scopes: [
						"analytics:read",
						"finance:read",
						"finance:write",
						"webhooks:manage",
						"schedule:write",
					],
					rateLimitRpm: 600,
					allowClinicalDiagnoses: false,
				},
			}),
		);
		plainTextKey = created.plainTextKey;

		await withTenantWriteCtx(ORG_ID, async (tx) =>
			createWebhookSubscriptionInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: OWNER_ID,
				input: {
					name: "n8n Webhook Target",
					targetUrl: "https://partner-n8n.example.org/hooks/dente",
					eventTypes: ["appointment.created"],
					allowClinicalDiagnoses: false,
					isActive: true,
				},
			}),
		);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await app.close();
	});

	async function call(
		method: "GET" | "POST",
		path: string,
		body?: Record<string, unknown>,
	): Promise<{ statusCode: number; json: Record<string, unknown> }> {
		const res = await app.inject({
			method,
			url: path,
			headers: {
				authorization: `Bearer ${plainTextKey}`,
				...(method === "POST" ? { "idempotency-key": crypto.randomUUID() } : {}),
			},
			...(body ? { payload: body } : {}),
		});
		let json: Record<string, unknown> = {};
		try {
			json = res.json() as Record<string, unknown>;
		} catch {
			json = { rawBody: res.body };
		}
		return { statusCode: res.statusCode, json };
	}

	test("BI: visits / payments / unit-economics остаются 200 с ключом Open API", async () => {
		for (const path of [
			"/api/open/v2/bi/facts/visits?limit=10",
			"/api/open/v2/bi/facts/payments?limit=10",
			"/api/open/v2/bi/facts/unit-economics?limit=10",
		]) {
			const res = await call("GET", path);
			assert.equal(
				res.statusCode,
				200,
				`${path} должен отвечать 200, получено ${res.statusCode}: ${JSON.stringify(res.json)}`,
			);
		}
	});

	test("Эквайринг: создание платёжной ссылки не 401 (без APP_URL — 500, с returnUrl и без провайдера — 501)", async () => {
		const prevAppUrl = process.env.APP_URL;
		const prevPublicWebUrl = process.env.PUBLIC_WEB_URL;
		const prevFrontendUrl = process.env.FRONTEND_URL;
		delete process.env.APP_URL;
		delete process.env.PUBLIC_WEB_URL;
		delete process.env.FRONTEND_URL;
		try {
			const noReturnUrlRes = await call("POST", "/api/acquiring/payments", {
				provider: "tbank",
				patientId: fixtureUuid(NS, 41),
				amountKopecks: 150_000,
			});
			assert.equal(
				noReturnUrlRes.statusCode,
				500,
				"без APP_URL/PUBLIC_WEB_URL и без returnUrl сервис обязан fail-closed ответить 500 ACQUIRING_NOT_CONFIGURED",
			);
			assert.equal(noReturnUrlRes.json.error, "ACQUIRING_NOT_CONFIGURED");
		} finally {
			if (prevAppUrl === undefined) delete process.env.APP_URL;
			else process.env.APP_URL = prevAppUrl;
			if (prevPublicWebUrl === undefined) delete process.env.PUBLIC_WEB_URL;
			else process.env.PUBLIC_WEB_URL = prevPublicWebUrl;
			if (prevFrontendUrl === undefined) delete process.env.FRONTEND_URL;
			else process.env.FRONTEND_URL = prevFrontendUrl;
		}

		const res = await call("POST", "/api/acquiring/payments", {
			provider: "tbank",
			patientId: fixtureUuid(NS, 41),
			amountKopecks: 150_000,
			returnUrl: "https://clinic.example.org/cabinet",
		});
		assert.equal(
			res.statusCode,
			501,
			"ключ с finance:write проходит авторизацию и проверку returnUrl; без настроенного провайдера сервис отвечает 501 ACQUIRING_NOT_CONFIGURED",
		);
		assert.equal(res.json.error, "ACQUIRING_NOT_CONFIGURED");
	});

	test("Вебхуки: список подписок 200 со скоупом webhooks:manage", async () => {
		const res = await call("GET", "/api/platform/webhooks");
		assert.equal(
			res.statusCode,
			200,
			`должен быть 200, получено ${res.statusCode}: ${JSON.stringify(res.json)}`,
		);
		assert.ok(Array.isArray(res.json.subscriptions));
	});

	test("Вебхуки: тестовая отправка проходит авторизацию (несуществующая подписка — 404, не 401)", async () => {
		const res = await call(
			"POST",
			`/api/platform/webhooks/${fixtureUuid(NS, 51)}/test`,
			{},
		);
		assert.equal(res.statusCode, 404);
		assert.equal(res.json.error, "WebhookNotFoundOrInactive");
	});

	test("Календарь: push проходит авторизацию; без CalDAV-конфигурации — 400 CALDAV_AUTH_FAILED", async () => {
		const res = await call("POST", "/api/integrations/calendar-sync/push", {
			doctorUserId: OWNER_ID,
		});
		assert.equal(
			res.statusCode,
			400,
			`авторизация по ключу должна пройти; получено ${res.statusCode}: ${JSON.stringify(res.json)}`,
		);
		assert.equal(res.json.error, "CALDAV_AUTH_FAILED");
	});

	test("Календарь: pull проходит авторизацию; без CalDAV-конфигурации — 400 CALDAV_AUTH_FAILED", async () => {
		const res = await call("POST", "/api/integrations/calendar-sync/pull", {
			doctorUserId: OWNER_ID,
		});
		assert.equal(
			res.statusCode,
			400,
			`авторизация по ключу должна пройти; получено ${res.statusCode}: ${JSON.stringify(res.json)}`,
		);
		assert.equal(res.json.error, "CALDAV_AUTH_FAILED");
	});

	test("Негатив: ключ без webhooks:manage не проходит на вебхук-маршрут (403 INSUFFICIENT_SCOPE)", async () => {
		const limited = await withTenantWriteCtx(ORG_ID, async (tx) =>
			createApiKeyInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: OWNER_ID,
				input: {
					name: "n8n BI-only Key",
					scopes: ["analytics:read"],
					rateLimitRpm: 600,
					allowClinicalDiagnoses: false,
				},
			}),
		);
		const res = await app.inject({
			method: "GET",
			url: "/api/platform/webhooks",
			headers: { authorization: `Bearer ${limited.plainTextKey}` },
		});
		assert.equal(res.statusCode, 403);
		const json = res.json() as { error?: string };
		assert.equal(json.error, "INSUFFICIENT_SCOPE");
	});

	test("Негатив: управление ключами API (/api/platform/api-keys) остаётся закрыто для dnt_live_", async () => {
		const res = await call("GET", "/api/platform/api-keys");
		assert.equal(res.statusCode, 401);
		assert.ok(
			res.json.error === "AuthRequired" ||
				res.json.error === "StaffAuthRequired",
			`ожидаем честный 401-код отказа, получено: ${JSON.stringify(res.json)}`,
		);
	});

	test("Негатив: ключ с полным набором скоупов не проходит на /api/platform/api-keys (менеджмент ключей — только staff)", async () => {
		const rows = await withTenantWriteCtx(ORG_ID, async (tx) =>
			tx.select().from(users).where(eq(users.id, OWNER_ID)).limit(1),
		);
		assert.equal(rows.length, 1);
		const res = await app.inject({
			method: "POST",
			url: "/api/platform/api-keys",
			headers: {
				authorization: `Bearer ${plainTextKey}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				name: "Попытка эскалации",
				scopes: ["analytics:read"],
				rateLimitRpm: 60,
				allowClinicalDiagnoses: false,
			},
		});
		assert.equal(res.statusCode, 401);
	});
});

// Держим импорт pool явным: тестовый раннер закрывает пул через poolTeardown.
void pool;
