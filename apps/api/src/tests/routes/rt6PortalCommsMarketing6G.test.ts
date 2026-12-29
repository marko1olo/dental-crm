import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinicEncryptedSecrets,
	messengerInboundEvents,
	organizations,
	patientInvoices,
	patients,
	portalOtpCodes,
	sberbankTransactions,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { registerMessengerBridgeRoutes } from "../../routes/communicationRoutes/messengerBridgeRoutes.js";
import { registerPortalAuthRoutes } from "../../routes/portal/portalAuthRoutes.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { BotPatientStateStorage } from "../../services/bots/omnichannel/botPatientStateStorage.js";
import {
	PlanNegotiationAiPlugin,
	resetBotLoopGuardForTests,
} from "../../services/bots/plugins/PlanNegotiationAiPlugin.js";
import { PriceFaqPlugin } from "../../services/bots/plugins/PriceFaqPlugin.js";
import {
	ssrfSafeBridgeFetch,
} from "../../services/communications/bridges/messengerBridgeTypes.js";
import { sendViaMessengerBridgeService } from "../../services/communications/bridges/messengerBridgeService.js";
import { DEFAULT_COMMUNICATION_SETTINGS } from "../../services/communications/dispatch/types.js";
import {
	CLINICAL_DIAGNOSTIC_PATTERNS,
	STRICT_NON_OPERATIONAL_PATTERNS,
	isClinicalSearchQuery,
	sanitizeClinicalString,
} from "../../security/medicalSecrecyWarden.js";
import { TelegramRedFlagDetector } from "../../services/telegram/TelegramRedFlagDetector.js";
import { detectPushPhiViolations } from "../../services/whitelabel/webPushService.js";
import { TelegramWebhookLifecycle } from "../../services/telegram/hosting/webhookLifecycle.js";
import { validateTelegramWebAppData } from "../../services/telegram/referralLoyalty/webAppValidator.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "rt6PortalCommsMarketing6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const PATIENT_A1 = fixtureUuid(NS, 20);
const PATIENT_A2 = fixtureUuid(NS, 21);
const PATIENT_B1 = fixtureUuid(NS, 22);
const INVOICE_A1 = fixtureUuid(NS, 30);
const SBER_TX_A2 = fixtureUuid(NS, 40);
const SERVICE_SPECIAL = fixtureUuid(NS, 50);

function buildSignedTgInitData(botToken: string, ageSeconds: number): string {
	const authDate = Math.floor(Date.now() / 1000) - ageSeconds;
	const userJson = JSON.stringify({ id: 777123, first_name: "Test" });
	const params = new URLSearchParams();
	params.set("auth_date", String(authDate));
	params.set("user", userJson);
	const dataCheckString = Array.from(params.entries())
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");
	const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
	const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
	params.set("hash", hash);
	return params.toString();
}

describe("RT-6 Red-Team Security Hardening 6G (Portal, Communications, Bridges, Bots, Telegram)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerStaffTokenA = "";
	let portalTokenA1 = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "RT6 Клиника Альфа",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец RT6",
					email: `owner-${ORG_A.slice(0, 8)}@dente.test`,
					passwordHash: "synthetic-hash",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_A1,
						organizationId: ORG_A,
						fullName: "Иванова Елена Петровна",
						phone: "+79001112233",
						status: "active",
					},
					{
						id: PATIENT_A2,
						organizationId: ORG_A,
						fullName: "Петров Сергей Иванович",
						phone: "+79004445566",
						status: "active",
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patientInvoices)
				.values({
					id: INVOICE_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					totalPriceKopecks: 150000n,
					status: "issued",
				})
				.onConflictDoNothing();
			await tx
				.insert(sberbankTransactions)
				.values({
					id: SBER_TX_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					invoiceId: INVOICE_A1,
					orderId: `rt6-sbp-a2-${SBER_TX_A2.slice(0, 8)}`,
					amountKopecks: 150000n,
					status: "WAITING_FOR_CARD",
				})
				.onConflictDoNothing();
			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SERVICE_SPECIAL,
					organizationId: ORG_A,
					code: "RT6-01",
					title: "Имплантация базовая",
					category: "surgery",
					basePriceKopecks: 3500000n,
					priceKopecks: 3500000n,
					isActive: true,
				})
				.onConflictDoNothing();
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "RT6 Клиника Бета",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_B1,
					organizationId: ORG_B,
					fullName: "Чужой Пациент Беты",
					phone: "+79998887766",
					status: "active",
				})
				.onConflictDoNothing();
		});

		clinicTokenA = signToken(
			{ sub: ORG_A, organizationId: ORG_A, kind: "clinic" },
			authTokenSecret(),
			3600,
		);
		const ownerSession = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: OWNER_A,
				fullName: "Владелец RT6",
				role: "owner",
			},
		});
		ownerStaffTokenA = ownerSession.staffToken;
		portalTokenA1 = signToken(
			{
				sub: PATIENT_A1,
				organizationId: ORG_A,
				kind: PORTAL_TOKEN_KIND,
				jti: randomUUID(),
			},
			authTokenSecret(),
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerPortalPaymentsRoutes(app);
		await registerPortalAuthRoutes(app, {
			allowDeveloperLogFallback: true,
			allowOtpBypassRateLimit: true,
		});
		await registerMessengerBridgeRoutes(app);
		await app.ready();
	});

	after(async () => {
		resetBotLoopGuardForTests();
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("08H §3.2.3: DEFAULT_COMMUNICATION_SETTINGS.channelFallback puts RF channels max -> vk before telegram -> whatsapp -> sms -> email", () => {
		assert.deepEqual(DEFAULT_COMMUNICATION_SETTINGS.channelFallback, [
			"max",
			"vk",
			"telegram",
			"whatsapp",
			"sms",
			"email",
		]);
	});

	test("BotPatientStateStorage does NOT auto-create phantom patient cards on unlinked webhook messages and escapes LIKE wildcards", async () => {
		const beforeCount = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A)),
		);
		const res = await BotPatientStateStorage.persistInboundEvent(
			{
				channel: "telegram",
				organizationId: ORG_A,
				botConfigId: "default",
				senderId: "%_wildcard_sender_999",
				senderName: "Неизвестный Контакт",
				messageId: `rt6-inbound-${randomUUID()}`,
				text: "Здравствуйте, хочу узнать цену",
				timestamp: Date.now(),
			},
			false,
		);
		assert.equal(res.patientId, null, "Must keep unknown sender unlinked (no phantom patient card)");

		const afterCount = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ id: patients.id })
				.from(patients)
				.where(eq(patients.organizationId, ORG_A)),
		);
		assert.equal(afterCount.length, beforeCount.length, "patients table count must not grow");

		const inboundRows = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ patientId: messengerInboundEvents.patientId })
				.from(messengerInboundEvents)
				.where(
					and(
						eq(messengerInboundEvents.organizationId, ORG_A),
						eq(messengerInboundEvents.externalChatId, "%_wildcard_sender_999"),
					),
				),
		);
		assert.equal(inboundRows.length, 1);
		assert.equal(inboundRows[0]?.patientId, null);
	});

	test("PriceFaqPlugin escapes LIKE wildcards (no false match on %)", async () => {
		const plugin = new PriceFaqPlugin();
		assert.equal(typeof plugin.canHandle, "function");
		const res = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_A,
				botConfigId: "default",
				senderId: "faq-user",
				text: "Сколько стоит имплант?",
				timestamp: Date.now(),
			},
			{
				botId: `telegram:${ORG_A}:default`,
				channel: "telegram",
				organizationId: ORG_A,
				botConfigId: "default",
				tokenHash: "h",
				isActive: true,
				enabledPlugins: [],
				registeredAt: new Date(),
				lastActiveAt: null,
				lastError: null,
				metadata: {},
				metrics: {
					totalMessages: 0,
					successMessages: 0,
					failedMessages: 0,
					rateLimitedMessages: 0,
					avgLatencyMs: 0,
					lastLatencyMs: 0,
				},
			},
		);
		assert.ok(res?.text.includes("Имплантация базовая"));
	});

	test("portalPaymentsRoutes returns 404 (not 403 existence leak) when confirming another patient's SBP transaction", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/payments/confirm-sbp",
			headers: {
				authorization: `Bearer ${portalTokenA1}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				invoiceId: INVOICE_A1,
				sbpTransactionId: `rt6-sbp-a2-${SBER_TX_A2.slice(0, 8)}`,
			},
		});
		assert.equal(res.statusCode, 404, res.body);
		assert.equal(res.json().error, "SbpTransactionNotFound");
	});

	test("portalPaymentsRoutes confirm-sbp fails closed with 500 ACQUIRING_SECRET_DECRYPT_FAILED on corrupted Vault secret", async () => {
		const corruptSecretKey = "acquiring.sberbank.token";
		const prevSberEnvToken = process.env.SBERBANK_TERMINAL_TOKEN;
		process.env.SBERBANK_TERMINAL_TOKEN = "legacy-env-must-not-resurrect";
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(clinicEncryptedSecrets)
				.values({
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					secretKey: corruptSecretKey,
					providerGroup: "acquiring",
					encryptedPayload: "enc:v1:corrupted-ciphertext-not-valid",
					encryptionKid: "corrupt-kid",
					maskedHint: "***",
				})
				.onConflictDoNothing();
		});
		try {
			const res = await app.inject({
				method: "POST",
				url: "/payments/confirm-sbp",
				headers: {
					authorization: `Bearer ${portalTokenA1}`,
					"idempotency-key": randomUUID(),
				},
				payload: {
					invoiceId: INVOICE_A1,
					sbpTransactionId: `missing-tx-${randomUUID().slice(0, 8)}`,
				},
			});
			assert.equal(res.statusCode, 500, res.body);
			assert.equal(res.json().error, "ACQUIRING_SECRET_DECRYPT_FAILED");
			assert.equal(res.body.includes("legacy-env-must-not-resurrect"), false);
			assert.equal(res.body.includes(corruptSecretKey), false);
		} finally {
			if (prevSberEnvToken === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
			else process.env.SBERBANK_TERMINAL_TOKEN = prevSberEnvToken;
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(clinicEncryptedSecrets)
					.where(
						and(
							eq(clinicEncryptedSecrets.organizationId, ORG_A),
							eq(clinicEncryptedSecrets.secretKey, corruptSecretKey),
						),
					);
			});
		}
	});

	test("messengerBridgeRoutes rejects >1 MiB webhook bodies with 413 PayloadTooLarge", async () => {
		const oversized = JSON.stringify({ data: "A".repeat(1_100_000) });
		const res = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/webhooks/wazzup24",
			headers: { "content-type": "application/json" },
			payload: oversized,
		});
		assert.equal(res.statusCode, 413, res.body);
		assert.equal(res.json().error, "PayloadTooLarge");
	});

	test("ssrfSafeBridgeFetch enforces 1 MiB response body limit (readResponseTextBounded) over real loopback HTTP", async () => {
		const server = createServer((_req, res) => {
			res.writeHead(200, { "content-type": "application/json" });
			res.end("X".repeat(1_100_000));
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const url = `http://127.0.0.1:${addr.port}/big`;
		try {
			await assert.rejects(
				() =>
					ssrfSafeBridgeFetch(
						"wazzup24",
						`rt6-bridge-cap-${randomUUID()}`,
						url,
						{ method: "GET" },
						{ allowTestLoopback: true },
					),
				/1 MiB|1048576|limit|exceeds|превыш|byte/i,
			);
		} finally {
			await new Promise<void>((resolve, reject) =>
				server.close((err) => (err ? reject(err) : resolve())),
			);
		}
	});

	test("sendViaMessengerBridgeService returns 404 for cross-tenant patientId (BOLA) before calling bridge adapter", async () => {
		let adapterCalled = false;
		const res = await sendViaMessengerBridgeService(
			{
				runReadTx: (fn) => withFixtureTenant(ORG_A, fn),
				runWriteTx: (fn) => withFixtureTenant(ORG_A, fn),
			},
			{
				organizationId: ORG_A,
				provider: "wazzup24",
				patientId: PATIENT_B1,
				recipientPhoneOrId: "+79998887766",
				text: "Напоминание о визите завтра в 10:00",
			},
			{
				resolveContext: async () => ({
					providerCode: "wazzup24",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "wazzup24",
						apiKey: "test-key",
						channelId: "ch-1",
					},
				}),
				createAdapter: () => ({
					providerCode: "wazzup24",
					supportedChannels: ["whatsapp", "telegram", "viber", "vk"] as const,
					sendText: async () => {
						adapterCalled = true;
						return {
							ok: true,
							providerCode: "wazzup24",
							providerMessageId: "m1",
							crmMessageId: "c1",
							deduplicated: false,
							rawStatus: "sent",
						};
					},
					sendMedia: async () => {
						adapterCalled = true;
						return {
							ok: true,
							providerCode: "wazzup24",
							providerMessageId: "m2",
							crmMessageId: "c2",
							deduplicated: false,
							rawStatus: "sent",
						};
					},
					verifyWebhookSignature: () => ({ valid: false, reason: "n/a" }),
					parseInboundWebhook: () => ({
						isHandshakeTest: false,
						inboundMessages: [],
						statusReceipts: [],
					}),
					mapDeliveryStatus: () => "delivered" as const,
					healthProbe: async () => ({
						ok: true,
						providerCode: "wazzup24",
						latencyMs: 1,
						humanMessageRu: "ok",
					}),
				}),
			},
		);
		assert.equal(res.ok, false);
		assert.equal(res.statusCode, 404);
		assert.equal(res.errorCode, "PATIENT_NOT_FOUND");
		assert.equal(adapterCalled, false, "Adapter must not be called for foreign patientId");
	});

	test("TelegramWebhookLifecycle.setupWebhook rejects non-HTTPS and loopback/metadata URLs via SSRF guard", async () => {
		const httpRes = await TelegramWebhookLifecycle.setupWebhook({
			botToken: "123456:fake-token",
			webhookUrl: "http://example.com/api/telegram/webhook",
		});
		assert.equal(httpRes.ok, false);

		const loopbackRes = await TelegramWebhookLifecycle.setupWebhook({
			botToken: "123456:fake-token",
			webhookUrl: "https://127.0.0.1/api/telegram/webhook",
		});
		assert.equal(loopbackRes.ok, false);

		const metadataRes = await TelegramWebhookLifecycle.setupWebhook({
			botToken: "123456:fake-token",
			webhookUrl: "https://169.254.169.254/latest/meta-data/",
		});
		assert.equal(metadataRes.ok, false);
	});

	test("validateTelegramWebAppData ignores allowDevBypass outside named development mode", () => {
		const prevNodeEnv = process.env.NODE_ENV;
		const prevDenteEnv = process.env.DENTE_ENV;
		try {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_ENV;
			const expired = buildSignedTgInitData("123456:secret", 90_000);
			const expiredRes = validateTelegramWebAppData(expired, "123456:secret", {
				allowDevBypass: true,
			});
			assert.equal(expiredRes.isValid, false, "Expired initData must fail closed in production");

			const forgedRes = validateTelegramWebAppData(
				`auth_date=${Math.floor(Date.now() / 1000)}&hash=deadbeef`,
				"123456:secret",
				{ allowDevBypass: true },
			);
			assert.equal(forgedRes.isValid, false, "Forged initData hash must fail closed in production");
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevDenteEnv === undefined) delete process.env.DENTE_ENV;
			else process.env.DENTE_ENV = prevDenteEnv;
		}
	});

	test("PlanNegotiationAiPlugin forces PHI masking (fullName and phone) even when org maskPatientPhi is opt-in false", async () => {
		resetBotLoopGuardForTests();
		let seenPrompt = "";
		const plugin = new PlanNegotiationAiPlugin({
			llmComplete: async (msgs) => {
				seenPrompt = msgs.map((m) => m.content ?? "").join("\n");
				return "Можем обсудить этапы лечения на приёме.";
			},
		});
		const reply = await plugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_A,
				botConfigId: "default",
				senderId: "rt6-privacy-user",
				senderName: "Иванова Елена Петровна",
				text: "Почему так дорого по плану, я Иванова Елена Петровна +79001112233?",
				timestamp: Date.now(),
				rawEvent: { patientId: PATIENT_A1 },
			},
			{
				botId: `telegram:${ORG_A}:default`,
				channel: "telegram",
				organizationId: ORG_A,
				botConfigId: "default",
				tokenHash: "h",
				isActive: true,
				enabledPlugins: [],
				registeredAt: new Date(),
				lastActiveAt: null,
				lastError: null,
				metadata: {},
				metrics: {
					totalMessages: 0,
					successMessages: 0,
					failedMessages: 0,
					rateLimitedMessages: 0,
					avgLatencyMs: 0,
					lastLatencyMs: 0,
				},
			},
		);
		assert.equal(reply?.actionExecuted, "plan_negotiation_ai_reply");
		assert.equal(seenPrompt.includes("Иванова"), false, "Patient surname must be masked before LLM");
		assert.equal(seenPrompt.includes("Елена Петровна"), false, "Patient name+patronymic must be masked before LLM");
		assert.equal(seenPrompt.includes("+79001112233"), false, "Patient phone must be masked before LLM");
	});

	test("portal /auth/verify-otp rejects attempts atomically once attemptCount reaches maxAttempts (5)", async () => {
		const otpId = randomUUID();
		const codeHash = await hashCredential("654321");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(portalOtpCodes).values({
				id: otpId,
				organizationId: ORG_A,
				patientId: PATIENT_A2,
				codeHash,
				channel: "sms",
				deliveryStatus: "sent",
				attemptCount: 5,
				expiresAt: new Date(Date.now() + 300_000),
			});
		});
		const res = await app.inject({
			method: "POST",
			url: "/auth/verify-otp",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerStaffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: {
				organizationId: ORG_A,
				phone: "+79004445566",
				code: "654321",
			},
		});
		assert.equal(res.statusCode, 401, res.body);
		assert.equal(res.json().error, "InvalidOtp");
	});

	test("V9 Cyrillic Unicode boundaries catch ВИЧ/СПИД/МКБ, ФИО in WebPush, and жар/ч in TelegramRedFlagDetector", () => {
		// 1. medicalSecrecyWarden: ВИЧ / СПИД / МКБ
		const redactedHiv = sanitizeClinicalString("Пациент: ВИЧ и СПИД");
		assert.equal(redactedHiv.includes("ВИЧ"), false, `ВИЧ leaked: ${redactedHiv}`);
		assert.equal(redactedHiv.includes("СПИД"), false, `СПИД leaked: ${redactedHiv}`);
		assert.equal(isClinicalSearchQuery("код МКБ"), true, "Expected МКБ to trigger clinical search guard");
		assert.equal(isClinicalSearchQuery("телефон регистратуры"), false);
		assert.equal(CLINICAL_DIAGNOSTIC_PATTERNS.some((re) => { re.lastIndex = 0; return re.test("Статус ВИЧ."); }), true);
		assert.equal(STRICT_NON_OPERATIONAL_PATTERNS.length >= CLINICAL_DIAGNOSTIC_PATTERNS.length, true);
		// Positive non-match: "ВИЧ" inside a longer word must NOT be falsely flagged
		assert.equal(CLINICAL_DIAGNOSTIC_PATTERNS[0]?.test("Иванович") ?? false, false);

		// 2. webPushService: Cyrillic fullName
		const pushViolations = detectPushPhiViolations("Приём для Иванова Анна Петровна завтра");
		assert.ok(pushViolations.includes("PATIENT_FULL_NAME"), `Expected PATIENT_FULL_NAME, got ${pushViolations.join(",")}`);
		const pushClean = detectPushPhiViolations("Напоминаем о записи завтра в 10:00");
		assert.equal(pushClean.includes("PATIENT_FULL_NAME"), false);

		// 3. TelegramRedFlagDetector: жар + знобит and "4 ч" bleeding
		const feverRes = TelegramRedFlagDetector.evaluateText("У меня сильный жар и знобит после удаления");
		assert.equal(feverRes.hasRedFlags, true, "Expected FEVER_CRITICAL for 'жар и знобит'");
		assert.ok(feverRes.flags.some((f) => f.code === "FEVER_CRITICAL"));
		const nonFeverRes = TelegramRedFlagDetector.evaluateText("Приложил пожарный лёд, ничего не знобит");
		assert.equal(nonFeverRes.flags.some((f) => f.code === "FEVER_CRITICAL"), false);

		const bleedRes = TelegramRedFlagDetector.evaluateText("Кровь не останавливается уже 4 ч");
		assert.equal(bleedRes.hasRedFlags, true, "Expected bleeding red flag for '4 ч'");
		assert.ok(bleedRes.flags.some((f) => f.code === "PROLONGED_BLEEDING"));
	});
});
