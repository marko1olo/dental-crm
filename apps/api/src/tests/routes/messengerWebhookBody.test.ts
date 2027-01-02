/**
 * СТОРОЖ ТЕЛА ВЕБХУКОВ MAX / WhatsApp (cast-after-200).
 *
 * Раньше после reply.code(200).send(...) шёл bare cast:
 *   const body = request.body as Record<string, unknown>
 *   body.payload / body.entry  → TypeError если body null/не-object
 * Клиент уже получил 200, но uncaught rejection портил воркер и логи.
 *
 * Shape-guard после ACK: null / "string" / [] → 200 и тихий return, без throw.
 * NODE_ENV=test: секреты вебхука не заданы → dev-path (пропуск verify).
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { denteMaxBotConfigs, organizations } from "../../db/schema.js";
import { registerMaxRoutes } from "../../routes/max.js";
import { registerWhatsappRoutes } from "../../routes/whatsapp.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const MAX_ORG_ID = fixtureUuid("messengerWebhookBodyMax", 1);
const TEST_MAX_BOT_ID = "test-max-bot-cast-guard";
const TEST_MAX_SECRET = "test-max-webhook-secret-synthetic-0123456789";

describe("Messenger webhooks — cast-after-200 body guard", () => {
	let app: FastifyInstance;
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		savedEnv.NODE_ENV = process.env.NODE_ENV;
		savedEnv.MAX_WEBHOOK_SECRET = process.env.MAX_WEBHOOK_SECRET;
		savedEnv.DENTE_WEBHOOK_SECRET = process.env.DENTE_WEBHOOK_SECRET;
		savedEnv.WHATSAPP_APP_SECRET = process.env.WHATSAPP_APP_SECRET;
		savedEnv.META_APP_SECRET = process.env.META_APP_SECRET;

		process.env.NODE_ENV = "test";
		process.env.MAX_WEBHOOK_SECRET = TEST_MAX_SECRET;
		delete process.env.DENTE_WEBHOOK_SECRET;
		delete process.env.WHATSAPP_APP_SECRET;
		delete process.env.META_APP_SECRET;

		await purgeFixtureOrganizations([MAX_ORG_ID]);
		await withFixtureTenant(MAX_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: MAX_ORG_ID,
				name: "Клиника MAX Вебхук Тест",
			});
			const encryptedMaxSecret = OmnichannelTokenVault.encrypt(TEST_MAX_SECRET, MAX_ORG_ID);
			await tx.insert(denteMaxBotConfigs).values({
				organizationId: MAX_ORG_ID,
				botId: TEST_MAX_BOT_ID,
				tokenSecretRef: encryptedMaxSecret,
				maxBotToken: encryptedMaxSecret,
				isActive: true,
				isEnabled: true,
			});
		});

		app = Fastify({ logger: false });
		await registerMaxRoutes(app);
		await registerWhatsappRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([MAX_ORG_ID]);
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	async function postWebhook(
		url: string,
		opts: {
			body?: unknown;
			rawPayload?: string | Buffer | null;
			headers?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			...(opts.headers ?? {}),
		};
		const injectOpts: {
			method: "POST";
			url: string;
			headers: Record<string, string>;
			// biome-ignore lint/suspicious/noExplicitAny: automated suppression
			payload?: any;
		} = { method: "POST", url, headers };

		if (opts.rawPayload !== undefined) {
			if (opts.rawPayload !== null) injectOpts.payload = opts.rawPayload;
		} else if (opts.body !== undefined) {
			injectOpts.payload = opts.body;
		}

		const response = await app.inject(injectOpts);
		let json: Record<string, unknown> = {};
		try {
			json = JSON.parse(response.body) as Record<string, unknown>;
		} catch {
			json = {};
		}
		return {
			statusCode: response.statusCode,
			json,
			body: String(response.body || ""),
		};
	}

	const maxAuthHeaders = {
		"x-max-bot-id": TEST_MAX_BOT_ID,
		"x-dente-webhook-secret": TEST_MAX_SECRET,
	};

	test("MAX webhook: missing bot/secret headers → 401 UnauthorizedWebhook", async () => {
		const res = await postWebhook("/api/max/webhook", { body: {} });
		assert.equal(res.statusCode, 401, res.body);
		assert.equal(res.json.error, "UnauthorizedWebhook");
	});

	test("MAX webhook: JSON null body → 200 ok, no throw", async () => {
		const res = await postWebhook("/api/max/webhook", {
			rawPayload: "null",
			headers: maxAuthHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.ok, true);
	});

	test("MAX webhook: JSON string body → 200 ok, no throw", async () => {
		const res = await postWebhook("/api/max/webhook", {
			rawPayload: '"not-an-object"',
			headers: maxAuthHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.ok, true);
	});

	test("MAX webhook: empty object → 200 ok (no payload, silent return)", async () => {
		const res = await postWebhook("/api/max/webhook", {
			body: {},
			headers: maxAuthHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.ok, true);
	});

	test("MAX webhook: batch array of events → 200 ok, no throw", async () => {
		const res = await postWebhook("/api/max/webhook", {
			body: [
				{
					eventType: "newMessage",
					payload: { chat: { chatId: "chat-1" }, text: "Первое сообщение" },
				},
				{
					eventType: "newMessage",
					payload: { chat: { chatId: "chat-2" }, text: "Второе сообщение" },
				},
			],
			headers: maxAuthHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.ok, true);
	});

	test("WhatsApp webhook: JSON null body → 200 received, no throw", async () => {
		const res = await postWebhook("/api/whatsapp/webhook", {
			rawPayload: "null",
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.received, true);
	});

	test("WhatsApp webhook: empty object → 200 received", async () => {
		const res = await postWebhook("/api/whatsapp/webhook", { body: {} });
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json.received, true);
	});

	test("WhatsApp webhook: valid HMAC-SHA256 signature → 200 received", async () => {
		const secret = "test_whatsapp_secret_998877";
		process.env.WHATSAPP_APP_SECRET = secret;
		try {
			const payload = JSON.stringify({ entry: [] });
			const signature = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;

			const res = await postWebhook("/api/whatsapp/webhook", {
				rawPayload: payload,
				headers: { "x-hub-signature-256": signature },
			});
			assert.equal(res.statusCode, 200, res.body);
			assert.equal(res.json.received, true);
		} finally {
			delete process.env.WHATSAPP_APP_SECRET;
		}
	});

	test("WhatsApp webhook: invalid/forged HMAC signature → 401 Unauthorized", async () => {
		const secret = "test_whatsapp_secret_998877";
		process.env.WHATSAPP_APP_SECRET = secret;
		try {
			const payload = JSON.stringify({ entry: [] });
			const forgedSignature = "sha256=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

			const res = await postWebhook("/api/whatsapp/webhook", {
				rawPayload: payload,
				headers: { "x-hub-signature-256": forgedSignature },
			});
			assert.equal(res.statusCode, 401, res.body);
			assert.equal(res.json.error, "WhatsappSignatureMismatch");
		} finally {
			delete process.env.WHATSAPP_APP_SECRET;
		}
	});
});
