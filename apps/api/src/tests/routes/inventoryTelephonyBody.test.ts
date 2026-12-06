/**
 * СТОРОЖ ТЕЛА СКЛАДА + ВЕБХУКОВ АТС.
 *
 * Раньше маршруты читали тело через bare destructure:
 *   const { adjustment } = request.body
 *   const { event, from } = request.body
 *   const { from, message } = request.body
 * При null/undefined body (POST/PATCH без JSON) TypeError → 500.
 * Zod safeParse после auth/webhook-secret → 400 с прежними текстами.
 *
 * Проверки: inventory stock auth-first 401; null/{} body → 400≠500;
 * telephony call/sms null body → 400≠500 (NODE_ENV=test, secret not required).
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "inventoryTelephonyBody";
const ORGANIZATION_ID = fixtureUuid(NAMESPACE, 1);
const STAFF_ID = fixtureUuid(NAMESPACE, 2);
const ITEM_ID = fixtureUuid(NAMESPACE, 3);

describe("склад + АТС — Zod body (null → 400, не 500)", () => {
	let app: FastifyInstance;
	let staffToken = "";
	let databaseReady = true;

	async function patchStock(
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			withAuth?: boolean;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
		};
		if (opts.withAuth !== false) {
			headers["x-dente-staff-token"] = staffToken;
		}
		const injectOpts: {
			method: "PATCH";
			url: string;
			headers: Record<string, string>;
			payload?: string | Buffer | Record<string, unknown>;
		} = {
			method: "PATCH",
			url: `/api/inventory/${ORGANIZATION_ID}/${ITEM_ID}/stock`,
			headers,
		};
		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (typeof opts.body === "string" || Buffer.isBuffer(opts.body)) {
			injectOpts.payload = opts.body;
		} else if (typeof opts.body === "object" && opts.body !== null && !Array.isArray(opts.body)) {
			injectOpts.payload = Object.fromEntries(Object.entries(opts.body));
		}
		const response = await app.inject(injectOpts);
		let json: Record<string, unknown> = {};
		try {
			const parsed: unknown = JSON.parse(response.body);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				json = Object.fromEntries(Object.entries(parsed));
			}
		} catch {
			json = {};
		}
		return { statusCode: response.statusCode, json, body: response.body };
	}

	async function postTelephony(
		path: "webhook" | "sms/webhook",
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
		};
		const injectOpts: {
			method: "POST";
			url: string;
			headers: Record<string, string>;
			payload?: string | Buffer | Record<string, unknown>;
		} = {
			method: "POST",
			url: `/api/telephony/${ORGANIZATION_ID}/${path}`,
			headers,
		};
		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (typeof opts.body === "string" || Buffer.isBuffer(opts.body)) {
			injectOpts.payload = opts.body;
		} else if (typeof opts.body === "object" && opts.body !== null && !Array.isArray(opts.body)) {
			injectOpts.payload = Object.fromEntries(Object.entries(opts.body));
		}
		const response = await app.inject(injectOpts);
		let json: Record<string, unknown> = {};
		try {
			const parsed: unknown = JSON.parse(response.body);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				json = Object.fromEntries(Object.entries(parsed));
			}
		} catch {
			json = {};
		}
		return { statusCode: response.statusCode, json, body: response.body };
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		// Без секрета verifyWebhookSecret в non-production пропускает (warn).
		delete process.env.TELEPHONY_WEBHOOK_SECRET;
		delete process.env.DENTE_WEBHOOK_SECRET;

		try {
			await purgeFixtureOrganizations([ORGANIZATION_ID]);
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseReady = false;
		}

		if (databaseReady) {
			/*
			 * Сев под тенант-контекстом: WITH CHECK у `users` требует
			 * `organization_id = current_tenant` и дизъюнкта обхода не содержит,
			 * поэтому вставка без контекста отвергается кодом 42501.
			 */
			await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORGANIZATION_ID,
						name: "Клиника сторожа тела склада/АТС",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: STAFF_ID,
						organizationId: ORGANIZATION_ID,
						fullName: "Кладовщик сторожа тела",
						role: "admin",
					})
					.onConflictDoNothing();
			});
		}

		staffToken = signToken(
			{
				organizationId: ORGANIZATION_ID,
				userId: STAFF_ID,
				role: "admin",
			},
			authTokenSecret(),
		);

		// Оба хука изоляции боевого server.ts: без обёртки `withTenantReadCtx`/`withTenantWriteCtx` маршрут
		// склада не видит ни одной строки своей же клиники.
		app = createTenantTestApp();
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();
	});

	after(async () => {
		await app?.close();
		if (!databaseReady) return;
		await purgeFixtureOrganizations([ORGANIZATION_ID]);
	});

	test("склад stock без токена → 401 (auth-first)", async (t) => {
		if (!databaseReady) return t.skip("база недоступна");
		const refused = await patchStock({
			body: { adjustment: 1 },
			withAuth: false,
		});
		assert.ok(
			refused.statusCode === 401 || refused.statusCode === 403,
			`ожидали 401/403 без токена, получили ${refused.statusCode}: ${refused.body}`,
		);
	});

	test("склад stock пустое {} → 400 AdjustmentInvalid, не 500", async (t) => {
		if (!databaseReady) return t.skip("база недоступна");
		const refused = await patchStock({ body: {} });
		assert.equal(
			refused.statusCode,
			400,
			`пустой body stock дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "AdjustmentInvalid");
	});

	test("склад stock JSON null → 400, не 500", async (t) => {
		if (!databaseReady) return t.skip("база недоступна");
		const refused = await patchStock({ rawPayload: "null" });
		assert.equal(
			refused.statusCode,
			400,
			`null body stock дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "AdjustmentInvalid");
	});

	test("АТС webhook null body → 400, не 500", async (t) => {
		if (!databaseReady) return t.skip("база недоступна");
		const refused = await postTelephony("webhook", { rawPayload: "null" });
		assert.equal(
			refused.statusCode,
			400,
			`null body telephony webhook дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "Missing 'from' phone number");
	});

	test("АТС SMS webhook {} → 400, не 500", async (t) => {
		if (!databaseReady) return t.skip("база недоступна");
		const refused = await postTelephony("sms/webhook", { body: {} });
		assert.equal(
			refused.statusCode,
			400,
			`empty body sms webhook дал HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.notEqual(refused.statusCode, 500);
		assert.equal(refused.json.error, "Missing 'from' or 'message'");
	});
});
