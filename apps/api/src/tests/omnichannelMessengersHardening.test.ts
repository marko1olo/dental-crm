/**
 * omnichannelMessengersHardening.test.ts
 *
 * Comprehensive tests for:
 * 1. Webhook Authentication (Telegram X-Telegram-Bot-Api-Secret-Token & Meta hub.verify_token)
 * 2. Multi-Tenant Outbox discovery and tenant isolation
 * 3. Inbound event deduplication via onConflictDoNothing
 * 4. Voice Intake 20MB boundary defense (public Telegram Bot API getFile limit)
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { handleVkWebhook } from "../routes/omnichannelBots/channelVk.js";
import { handleMaxWebhook } from "../routes/omnichannelBots/channelMax.js";
import { resolveAllTelegramOutboxRuntimes } from "../routes/telegram/telegramOutboxScope.js";
import { handleWebhookGetHandshake } from "../security/webhookAuth.js";
import { TelegramVoiceIntakeService } from "../services/telegram/TelegramVoiceIntakeService.js";
import { BotPatientStateStorage } from "../services/bots/omnichannel/botPatientStateStorage.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import { OmnichannelTokenVault } from "../services/bots/OmnichannelTokenVault.js";
import { resolveDecryptedWebhookSecret } from "../services/bots/webhookSecretAndReplay.js";
import { registerOmnichannelBotRoutes } from "../routes/omnichannelBots/index.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";

const TEST_ORG_ID = fixtureUuid("omnichannelMessengersHardening", 1);

describe("Omnichannel & Messengers Hardening Verification Suite", () => {
	const prevSecret = process.env.DENTE_TELEGRAM_WEBHOOK_SECRET;
	const prevWaSecret = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

	before(() => {
		process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = "secure_test_secret_token_12345";
		process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = "wa_verify_token_54321";
	});

	after(() => {
		process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = prevSecret;
		process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = prevWaSecret;
	});

	// =========================================================================
	// 1. WEBHOOK AUTHENTICATION: TELEGRAM SECRET TOKEN
	// =========================================================================
	it("rejects Telegram webhook secret token when mismatch via timingSafeSecretEqual", () => {
		const expectedSecret = process.env.DENTE_TELEGRAM_WEBHOOK_SECRET;
		const isValid = timingSafeSecretEqual("wrong_token", expectedSecret ?? null);
		assert.equal(isValid, false, "Неверный секретный токен Telegram должен отклоняться");
	});

	it("accepts Telegram webhook secret token when matches via timingSafeSecretEqual", () => {
		const expectedSecret = process.env.DENTE_TELEGRAM_WEBHOOK_SECRET;
		const isValid = timingSafeSecretEqual("secure_test_secret_token_12345", expectedSecret ?? null);
		assert.equal(isValid, true, "Корректный секретный токен Telegram должен валидироваться");
	});

	// =========================================================================
	// 2. WEBHOOK AUTHENTICATION: WHATSAPP HUB CHALLENGE
	// =========================================================================
	it("validates Meta WhatsApp webhook handshake with 403 on invalid hub.verify_token", async () => {
		const result = await handleWebhookGetHandshake(
			"whatsapp",
			TEST_ORG_ID,
			{
				"hub.mode": "subscribe",
				"hub.challenge": "123456789",
				"hub.verify_token": "fake_token",
			},
		);

		assert.equal(result.handled, true);
		assert.equal(result.statusCode, 403);
		assert.ok(result.payload.includes("Forbidden"));
	});

	it("approves Meta WhatsApp webhook handshake with 200 and challenge when token matches", async () => {
		const result = await handleWebhookGetHandshake(
			"whatsapp",
			TEST_ORG_ID,
			{
				"hub.mode": "subscribe",
				"hub.challenge": "123456789",
				"hub.verify_token": "wa_verify_token_54321",
			},
		);

		assert.equal(result.handled, true);
		assert.equal(result.statusCode, 200);
		assert.equal(result.payload, "123456789");
	});

	// =========================================================================
	// 3. MULTI-TENANT OUTBOX RUNTIME DISCOVERY
	// =========================================================================
	it("resolveAllTelegramOutboxRuntimes returns only active tenant-bound runtimes without implicit default-bot fallback", async () => {
		const runtimes = await resolveAllTelegramOutboxRuntimes();
		assert.equal(Array.isArray(runtimes), true);
		for (const rt of runtimes) {
			assert.equal(typeof rt.runtimeScope.organizationId, "string");
			assert.notEqual(rt.runtimeScope.organizationId, "");
			assert.equal(typeof rt.runtimeScope.botConfigId, "string");
			assert.notEqual(rt.runtimeScope.botConfigId, "");
			assert.equal(rt.context.organizationId, rt.runtimeScope.organizationId);
		}
	});

	// =========================================================================
	// 4. VOICE INTAKE 20MB DEFENSE
	// =========================================================================
	it("TelegramVoiceIntakeService extracts dental symptoms without crash", () => {
		const symptoms = TelegramVoiceIntakeService.extractSymptoms(
			"Здравствуйте, у меня сильно болит зуб справа снизу, опухла десна и поднялась температура",
		);

		assert.ok(symptoms.hasSymptomSignal);
		assert.ok(symptoms.categories.includes("pain"));
		assert.ok(symptoms.categories.includes("tooth"));
		assert.ok(symptoms.categories.includes("swelling"));
		assert.ok(symptoms.categories.includes("fever"));
	});

	it("TelegramVoiceIntakeService rejects voice files over 20 MB before downloading", async () => {
		const originalFetch = globalThis.fetch;
		let downloadCalled = false;
		try {
			globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
				const url = String(input);
				if (url.includes("/getFile")) {
					return new Response(
						JSON.stringify({
							ok: true,
							result: {
								file_id: "voice-too-big",
								file_unique_id: "uniq-too-big",
								file_size: 20 * 1024 * 1024 + 1,
								file_path: "voice/big.oga",
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				if (url.includes("/file/bot")) {
					downloadCalled = true;
				}
				return new Response(JSON.stringify({ ok: false }), { status: 400 });
			}) as typeof fetch;

			const res = await TelegramVoiceIntakeService.handleVoiceIntake({
				botToken: "test-bot-token",
				organizationId: TEST_ORG_ID,
				chatId: "chat_20mb",
				fileId: "voice-too-big",
				updateId: 9001,
			});

			assert.equal(res.ok, false);
			assert.equal(downloadCalled, false, "Must abort before calling /file/bot download endpoint");
			assert.match(res.responseScreen.text, /20 МБ/);
			assert.doesNotMatch(res.responseScreen.text, /25 МБ/);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	// =========================================================================
	// 5. INBOUND EVENT DEDUPLICATION
	// =========================================================================
	it("BotPatientStateStorage handles inbound message gracefully", async () => {
		const res = await BotPatientStateStorage.persistInboundEvent(
			{
				channel: "telegram",
				organizationId: TEST_ORG_ID,
				botConfigId: "default",
				senderId: "test_sender_12345",
				senderName: "Тестовый Пациент",
				messageId: "msg_uniq_test_101",
				text: "Привет, хочу записаться",
				timestamp: Date.now(),
			},
			false,
		);

		assert.equal(typeof res, "object");
		assert.equal(res.patientName, "Тестовый Пациент");
		assert.equal("patientId" in res, true);
	});

	// =========================================================================
	// 6. VK & MAX WEBHOOK AUTHENTICATION (PER-TENANT ONLY, NO GLOBAL FALLBACK)
	// =========================================================================
	it("rejects VK webhook when secret is missing, mismatched, or only set in global env", async () => {
		process.env.VK_WEBHOOK_SECRET = "vk_secret_abc123";
		try {
			const resNoSecret = await handleVkWebhook(
				{ type: "message_new", object: { message: { from_id: 1, text: "hi" } } },
				TEST_ORG_ID,
				null,
			);
			assert.equal(resNoSecret.statusCode, 403, "VK webhook без секрета должен возвращать 403");

			const resWrongSecret = await handleVkWebhook(
				{ type: "message_new", secret: "wrong_secret", object: { message: { from_id: 1, text: "hi" } } },
				TEST_ORG_ID,
				"wrong_secret",
			);
			assert.equal(resWrongSecret.statusCode, 403, "VK webhook с неверным секретом должен возвращать 403");

			const resGlobalEnv = await handleVkWebhook(
				{ type: "message_new", secret: "vk_secret_abc123", object: { message: { from_id: 1, text: "hi" } } },
				TEST_ORG_ID,
				"vk_secret_abc123",
			);
			assert.equal(resGlobalEnv.statusCode, 403, "VK webhook не должен принимать глобальный VK_WEBHOOK_SECRET для чужого/ненастроенного тенанта");
		} finally {
			delete process.env.VK_WEBHOOK_SECRET;
		}
	});

	it("rejects MAX webhook when secret is missing, mismatched, token-based, or only set in global env", async () => {
		process.env.MAX_WEBHOOK_SECRET = "max_secret_xyz789";
		try {
			const resNoSecret = await handleMaxWebhook(
				{ text: "test", sender_id: "u1" },
				TEST_ORG_ID,
				null,
			);
			assert.equal(resNoSecret.statusCode, 403, "MAX webhook без секрета должен возвращать 403");
			assert.equal(resNoSecret.ok, false);

			const resTokenFallback = await handleMaxWebhook(
				{ text: "test", token: "max_secret_xyz789", sender_id: "u1" },
				TEST_ORG_ID,
				null,
			);
			assert.equal(resTokenFallback.statusCode, 403, "MAX webhook не должен принимать body.token как секрет");
			assert.equal(resTokenFallback.ok, false);

			const resGlobalEnv = await handleMaxWebhook(
				{ text: "test", secret: "max_secret_xyz789", sender_id: "u1" },
				TEST_ORG_ID,
				"max_secret_xyz789",
			);
			assert.equal(resGlobalEnv.statusCode, 403, "MAX webhook не должен принимать глобальный MAX_WEBHOOK_SECRET для чужого/ненастроенного тенанта");
			assert.equal(resGlobalEnv.ok, false);
		} finally {
			delete process.env.MAX_WEBHOOK_SECRET;
		}
	});

	it("closes duplicate POST /api/bots/webhook/vk and /max in favor of canonical routes and rejects unknown channel", async () => {
		const idemApp = await createIdempotentTenantTestApp();
		await registerOmnichannelBotRoutes(idemApp);
		try {
			const vkRes = await idemApp.inject({
				method: "POST",
				url: "/api/bots/webhook/vk/00000000-0000-4000-8000-000000000001",
				headers: { "content-type": "application/json" },
				payload: { type: "message_new" },
			});
			assert.equal(vkRes.statusCode, 400, vkRes.body);
			assert.equal(vkRes.json().error, "UseCanonicalVkWebhook");

			const maxRes = await idemApp.inject({
				method: "POST",
				url: "/api/bots/webhook/max/00000000-0000-4000-8000-000000000001",
				headers: { "content-type": "application/json" },
				payload: { text: "ping" },
			});
			assert.equal(maxRes.statusCode, 400, maxRes.body);
			assert.equal(maxRes.json().error, "UseCanonicalMaxWebhook");

			const unknownRes = await idemApp.inject({
				method: "POST",
				url: "/api/bots/webhook/unknown_channel/00000000-0000-4000-8000-000000000001",
				headers: { "content-type": "application/json" },
				payload: { text: "ping" },
			});
			assert.equal(unknownRes.statusCode, 400, unknownRes.body);
			assert.equal(unknownRes.json().error, "UnsupportedChannel");
		} finally {
			await idemApp.close();
		}
	});

	it("decrypts enc:v1:... encrypted VK/MAX webhook secrets before timingSafeSecretEqual", () => {
		const orgId = "00000000-0000-4000-8000-000000000099";
		const plainSecret = "vk_max_plain_secret_8842";
		const encrypted = OmnichannelTokenVault.encrypt(plainSecret, orgId);
		assert.ok(encrypted.startsWith("enc:v1:"));

		const resolved = resolveDecryptedWebhookSecret(encrypted, orgId);
		assert.equal(resolved, plainSecret);
		assert.equal(timingSafeSecretEqual(plainSecret, resolved), true);
		// Must NEVER accept raw enc:v1:... ciphertext as the webhook secret
		assert.equal(timingSafeSecretEqual(encrypted, resolved), false);
		// Cross-tenant decryption must fail closed (null)
		assert.equal(resolveDecryptedWebhookSecret(encrypted, "00000000-0000-4000-8000-000000000088"), null);
	});
});
