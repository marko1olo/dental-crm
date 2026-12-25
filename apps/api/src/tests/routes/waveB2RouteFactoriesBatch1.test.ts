/**
 * waveB2RouteFactoriesBatch1.test.ts — Интеграционные 6Г-тесты изоляции PG18 (`FORCE RLS`),
 * типизированных фабрик `routeFactories.ts` и периметра авторизации для Wave B2 Phase 2 (Batch 1).
 *
 * Покрывает все 16 маршрутных файлов Batch 1:
 *  - auth/loginRoutes & auth/registrationRoutes (`definePublicRoute`)
 *  - staff/staffMutationRoutes (`defineTenantMutation` + мгновенная инвалидация кэша сессий)
 *  - staffChat/{intercomRoutes,messageRoutes} (`defineTenantQuery` / `defineTenantMutation`)
 *  - telephony/{telephonyCallLifecycleHandler,telephonyRecordingStreamHandler} (`defineTenantMutation` / `defineStreamRoute`)
 *  - communicationReceipts (`defineWebhookRoute`)
 *  - telegramBotLoyalty/telegramReferralActionHandlers (`definePublicRoute` + `verifyActiveStaffSession`)
 *  - telegram/webhookIngress (`defineWebhookRoute`)
 *  - vk/webhookRoute (`defineWebhookRoute`)
 *  - whatsappModules/{mediaHandlerRoutes,messageSenderRoutes,templateManagerRoutes} & whatsappWebhookRoutes
 *  - cryptoProNativeRoutes (`defineStreamRoute`)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	communicationEvents,
	denteTelegramBotConfigs,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	ensureDefaultStaffChannels,
	getStaffChannelBySlug,
} from "../../db/staffChatQuery.js";
import { registerCommunicationReceiptRoutes } from "../../routes/communicationReceipts.js";
import { registerCryptoProNativeRoutes } from "../../routes/cryptoProNativeRoutes.js";
import { registerLoginRoutes } from "../../routes/auth/loginRoutes.js";
import { registerRegistrationRoutes } from "../../routes/auth/registrationRoutes.js";
import { registerStaffMutationRoutes } from "../../routes/staff/staffMutationRoutes.js";
import { registerStaffChatIntercomRoutes } from "../../routes/staffChat/intercomRoutes.js";
import { registerStaffChatMessageRoutes } from "../../routes/staffChat/messageRoutes.js";
import { registerTelegramWebhookRoutes } from "../../routes/telegram/webhookIngress.js";
import { registerTelegramReferralActionRoutes } from "../../routes/telegramBotLoyalty/telegramReferralActionHandlers.js";
import { telephonyCallLifecycleRoutes } from "../../routes/telephony/telephonyCallLifecycleHandler.js";
import { telephonyRecordingStreamRoutes } from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { registerVkWebhookRoute } from "../../routes/vk/webhookRoute.js";
import { registerMediaHandlerRoutes } from "../../routes/whatsappModules/mediaHandlerRoutes.js";
import { registerMessageSenderRoutes } from "../../routes/whatsappModules/messageSenderRoutes.js";
import { registerTemplateManagerRoutes } from "../../routes/whatsappModules/templateManagerRoutes.js";
import { registerWhatsappWebhookRoutes } from "../../routes/whatsappWebhookRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `wave-b2-batch1-${randomUUID()}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const OWNER_A_ID = fixtureUuid(NS, 11);
const DOCTOR_A_ID = fixtureUuid(NS, 12);
const ACCOUNTANT_A_ID = fixtureUuid(NS, 13);
const OWNER_B_ID = fixtureUuid(NS, 21);
const PATIENT_A_ID = fixtureUuid(NS, 31);
const RECORDING_EVENT_A_ID = fixtureUuid(NS, 41);
const SESSION_DOCTOR_A = fixtureUuid(NS, 51);
const SESSION_OWNER_A = fixtureUuid(NS, 52);
const SESSION_ACCOUNTANT_A = fixtureUuid(NS, 53);
const SESSION_OWNER_B = fixtureUuid(NS, 54);

const errorBodySchema = z.object({ error: z.string() });
const roleUpdateBodySchema = z.object({
	id: z.string().uuid(),
	role: z.string(),
	active: z.boolean().optional(),
});
const staffMessagesResponseSchema = z.object({
	messages: z.array(z.unknown()),
});
const staffMessagePostResponseSchema = z.object({
	message: z.object({
		id: z.string().uuid(),
		content: z.string(),
	}),
});
const templateSyncResponseSchema = z.object({
	ok: z.boolean(),
	count: z.number(),
});
const referralLinkResponseSchema = z.object({
	deepLink: z.string().min(1),
	referralCode: z.string().min(1),
	shareText: z.string().min(1),
});
const unconfiguredReferralLinkResponseSchema = z.object({
	deepLink: z.literal(""),
	referralCode: z.string().min(1),
	shareText: z.string().min(1),
});

function buildClinicHeader(organizationId: string): Record<string, string> {
	const token = signToken({ organizationId, type: "clinic" }, authTokenSecret(), 3600);
	return { [CLINIC_TOKEN_HEADER]: token };
}

function buildStaffHeaders(params: {
	organizationId: string;
	userId: string;
	role: string;
	sessionId: string;
}): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken(
		{ organizationId: params.organizationId, type: "clinic" },
		secret,
		3600,
	);
	const staffToken = signToken(
		{
			organizationId: params.organizationId,
			userId: params.userId,
			role: params.role,
			sessionId: params.sessionId,
		},
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
	};
}

describe("Wave B2 Phase 2 (Batch 1) — Typed Route Factories & PG18 RLS Security Perimeter", () => {
	let app: FastifyInstance;
	let idempotentApp: FastifyInstance;
	let generalChannelId = "";

	before(async () => {
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(ACCOUNTANT_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_B_ID, ORG_B_ID);

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withFixtureTenant(ORG_A_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника А (Wave B2 Batch 1)",
			});
			await db.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец Клиники А",
					role: "owner",
					isActive: true,
					currentSessionId: SESSION_OWNER_A,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Врач Терапевт А",
					role: "doctor",
					isActive: true,
					currentSessionId: SESSION_DOCTOR_A,
				},
				{
					id: ACCOUNTANT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Бухгалтер Клиники А",
					role: "accountant",
					isActive: true,
					currentSessionId: SESSION_ACCOUNTANT_A,
				},
			]);
			await db.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A_ID,
				fullName: "Пациент А.Б.",
				phone: "+79991112233",
			});
			await db.insert(communicationEvents).values({
				id: RECORDING_EVENT_A_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				channel: "phone",
				direction: "inbound",
				status: "delivered",
				message: "Запись звонка для проверки BOLA",
				recordingUrl: "/nonexistent/test-recording.mp3",
			});
			await ensureDefaultStaffChannels(ORG_A_ID);
			const generalChannel = await getStaffChannelBySlug(ORG_A_ID, "general");
			generalChannelId = generalChannel?.id ?? "";
		});

		await withFixtureTenant(ORG_B_ID, async () => {
			await db.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Б (Wave B2 Batch 1)",
			});
			await db.insert(users).values({
				id: OWNER_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Владелец Клиники Б",
				role: "owner",
				isActive: true,
				currentSessionId: SESSION_OWNER_B,
			});
		});

		app = Fastify({ logger: false });
		await registerLoginRoutes(app);
		await registerRegistrationRoutes(app);
		await registerStaffMutationRoutes(app);
		await registerStaffChatIntercomRoutes(app);
		await registerStaffChatMessageRoutes(app);
		await app.register(telephonyCallLifecycleRoutes, { prefix: "/api/telephony" });
		await app.register(telephonyRecordingStreamRoutes, { prefix: "/api/telephony" });
		await registerCommunicationReceiptRoutes(app);
		await registerTelegramReferralActionRoutes(app);
		await registerTelegramWebhookRoutes(app);
		registerVkWebhookRoute(app);
		await registerMediaHandlerRoutes(app);
		await registerMessageSenderRoutes(app);
		await registerTemplateManagerRoutes(app);
		await registerWhatsappWebhookRoutes(app);
		await registerCryptoProNativeRoutes(app);
		await app.ready();

		idempotentApp = await createIdempotentTenantTestApp();
		await registerTemplateManagerRoutes(idempotentApp);
		await registerStaffChatMessageRoutes(idempotentApp);
		await idempotentApp.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(ACCOUNTANT_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_B_ID, ORG_B_ID);
		await app?.close();
		await idempotentApp?.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. Отклоняет неавторизованные (401) и недостаточно привилегированные (403) вызовы по всем тенантным доменам Batch 1", async () => {
		const unauthTargets: Array<{
			method: "GET" | "POST" | "PUT" | "DELETE";
			url: string;
			payload?: Record<string, unknown>;
		}> = [
			{ method: "PUT", url: `/api/staff/${DOCTOR_A_ID}/profile`, payload: { fullName: "Hack" } },
			{ method: "GET", url: "/api/staff-chat/messages?channelId=general" },
			{ method: "POST", url: "/api/staff-chat/messages", payload: { channelSlug: "general", text: "Hi" } },
			{ method: "POST", url: "/api/staff-chat/intercom-ping", payload: { targetRoom: "Кабинет 1", urgency: "normal" } },
			{ method: "POST", url: "/api/telephony/calls/answer", payload: { callId: "c-1", phone: "+79991112233" } },
			{ method: "GET", url: `/api/telephony/recordings/${RECORDING_EVENT_A_ID}/stream` },
			{ method: "POST", url: "/api/whatsapp/templates/sync", payload: {} },
			{ method: "POST", url: "/api/whatsapp/media/upload", payload: {} },
			{ method: "POST", url: "/api/whatsapp/send", payload: {} },
			{ method: "GET", url: "/api/cryptopro/native/status" },
			{ method: "POST", url: "/api/cryptopro/native/sign", payload: { data: "abc", thumbprint: "0".repeat(40) } },
		];

		for (const target of unauthTargets) {
			const res = await app.inject({
				method: target.method,
				url: target.url,
				...(target.payload ? { payload: target.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`Expected 401 for unauth ${target.method} ${target.url}, got ${res.statusCode}: ${res.body}`,
			);
		}

		// Ролевая изоляция (403): doctor не имеет staff.write и communications.write; accountant не имеет schedule.write
		const doctorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "doctor",
			sessionId: SESSION_DOCTOR_A,
		});
		const accountantHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: ACCOUNTANT_A_ID,
			role: "accountant",
			sessionId: SESSION_ACCOUNTANT_A,
		});

		const doctorEditOtherStaff = await app.inject({
			method: "PUT",
			url: `/api/staff/${OWNER_A_ID}/profile`,
			headers: doctorHeaders,
			payload: { role: "assistant" },
		});
		assert.equal(doctorEditOtherStaff.statusCode, 403);

		const doctorWhatsappSend = await app.inject({
			method: "POST",
			url: "/api/whatsapp/send",
			headers: doctorHeaders,
			payload: { patientId: PATIENT_A_ID, message: "Test" },
		});
		assert.equal(doctorWhatsappSend.statusCode, 403);

		const accountantCallAnswer = await app.inject({
			method: "POST",
			url: "/api/telephony/calls/answer",
			headers: accountantHeaders,
			payload: { callId: "acc-denied", phone: "+79991112233" },
		});
		assert.equal(accountantCallAnswer.statusCode, 403);
	});

	test("2. Cross-tenant BOLA пресекается RLS и роутами (Org B не видит и не меняет ресурсы Org A)", async () => {
		const ownerBHeaders = buildStaffHeaders({
			organizationId: ORG_B_ID,
			userId: OWNER_B_ID,
			role: "owner",
			sessionId: SESSION_OWNER_B,
		});

		const crossOrgStaffEdit = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}/profile`,
			headers: ownerBHeaders,
			payload: { active: false },
		});
		assert.equal(crossOrgStaffEdit.statusCode, 404);

		const crossOrgStream = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${RECORDING_EVENT_A_ID}/stream`,
			headers: ownerBHeaders,
		});
		assert.equal(crossOrgStream.statusCode, 404);

		const crossOrgRecording = await app.inject({
			method: "GET",
			url: `/api/telephony/recordings/${RECORDING_EVENT_A_ID}`,
			headers: ownerBHeaders,
		});
		assert.equal(crossOrgRecording.statusCode, 404);

		const crossOrgReferral = await app.inject({
			method: "POST",
			url: "/api/telegram/loyalty/process-referral",
			headers: ownerBHeaders,
			payload: {
				organizationId: ORG_A_ID,
				refereeTelegramChatId: "123456789",
				startPayload: `ref_${PATIENT_A_ID}`,
			},
		});
		assert.equal(crossOrgReferral.statusCode, 403);
	});

	test("3. Мгновенная инвалидация кэша сессии при смене роли и деактивации сотрудника (PUT /api/staff/:staffId/profile)", async () => {
		const ownerAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});
		const doctorAHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "doctor",
			sessionId: SESSION_DOCTOR_A,
		});

		// Шаг 1: прогреваем кэш активной сессии и проверяем успешный доступ врача к /api/cryptopro/native/status
		const initialStatus = await app.inject({
			method: "GET",
			url: "/api/cryptopro/native/status",
			headers: doctorAHeaders,
		});
		assert.equal(initialStatus.statusCode, 200);

		// Удалённый 2FP-алиас PUT /api/staff/:staffId обязан возвращать 404
		const removedStaffAliasRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}`,
			headers: ownerAHeaders,
			payload: { role: "accountant" },
		});
		assert.equal(removedStaffAliasRes.statusCode, 404);

		// Шаг 2: владелец меняет роль врача на accountant -> транзакция коммитит и инвалидирует кэш сессии
		const roleChangeRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}/profile`,
			headers: ownerAHeaders,
			payload: { role: "accountant" },
		});
		assert.equal(roleChangeRes.statusCode, 200, `Role change failed: ${roleChangeRes.body}`);
		const roleParsed = roleUpdateBodySchema.safeParse(roleChangeRes.json());
		assert.equal(roleParsed.success, true);
		assert.equal(roleParsed.data?.role, "accountant");

		// Токен со старой ролью doctor должен мгновенно отзываться (401 SessionRevoked),
		// т.к. смена роли сбрасывает currentSessionId и инвалидирует кэш сессии
		const downgradedAccess = await app.inject({
			method: "POST",
			url: "/api/telephony/calls/answer",
			headers: doctorAHeaders,
			payload: { callId: "after-downgrade", phone: "+79991112233" },
		});
		assert.equal(
			downgradedAccess.statusCode,
			401,
			`Downgraded doctor session must be revoked with 401 immediately, got ${downgradedAccess.statusCode}: ${downgradedAccess.body}`,
		);

		// Шаг 3: владелец деактивирует сотрудника -> currentSessionId сбрасывается и кэш сессии инвалидируется
		const deactivateRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_A_ID}/profile`,
			headers: ownerAHeaders,
			payload: { active: false },
		});
		assert.equal(deactivateRes.statusCode, 200);

		const deactivatedAccess = await app.inject({
			method: "GET",
			url: "/api/cryptopro/native/status",
			headers: doctorAHeaders,
		});
		assert.equal(
			deactivatedAccess.statusCode,
			401,
			`Deactivated staff token must be rejected with 401 immediately, got ${deactivatedAccess.statusCode}: ${deactivatedAccess.body}`,
		);
	});

	test("4. StaffChat и WhatsApp Templates через idempotencyPlugin не зависают и сохраняют 200/201 + replay", async () => {
		const ownerHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: OWNER_A_ID,
			role: "owner",
			sessionId: SESSION_OWNER_A,
		});

		const syncKey = randomUUID();
		const syncRes1 = await idempotentApp.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: { ...ownerHeaders, "idempotency-key": syncKey },
			payload: {},
		});
		assert.equal(syncRes1.statusCode, 200, `Expected 200 on templates sync, got ${syncRes1.statusCode}: ${syncRes1.body}`);
		const syncParsed = templateSyncResponseSchema.safeParse(syncRes1.json());
		assert.equal(syncParsed.success, true);
		assert.equal(syncParsed.data?.ok, true);

		const syncRes2 = await idempotentApp.inject({
			method: "POST",
			url: "/api/whatsapp/templates/sync",
			headers: { ...ownerHeaders, "idempotency-key": syncKey },
			payload: {},
		});
		assert.equal(syncRes2.statusCode, 200);
		assert.equal(syncRes2.headers["idempotency-replayed"], "true");

		const msgKey = randomUUID();
		const msgRes = await idempotentApp.inject({
			method: "POST",
			url: "/api/staff-chat/messages",
			headers: { ...ownerHeaders, "idempotency-key": msgKey },
			payload: { channelSlug: "general", content: "Сообщение для теста B2" },
		});
		assert.equal(msgRes.statusCode, 201, `Expected 201 on staff-chat message, got ${msgRes.statusCode}: ${msgRes.body}`);
		const msgParsed = staffMessagePostResponseSchema.safeParse(msgRes.json());
		assert.equal(msgParsed.success, true);

		assert.ok(generalChannelId.length > 0, "Default 'general' channel must exist");
		const listRes = await app.inject({
			method: "GET",
			url: `/api/staff-chat/messages?channelId=${generalChannelId}`,
			headers: ownerHeaders,
		});
		assert.equal(listRes.statusCode, 200);
		const listParsed = staffMessagesResponseSchema.safeParse(listRes.json());
		assert.equal(listParsed.success, true);
		assert.ok((listParsed.data?.messages.length ?? 0) >= 1);
	});

	test("5. Вебхуки (defineWebhookRoute) и публичные auth-роуты (definePublicRoute) валидируют секреты и контракты", async () => {
		// VK webhook без секрета отклонён (401/403/503), но не падает с 500
		const vkUnauth = await app.inject({
			method: "POST",
			url: `/api/public/${ORG_A_ID}/vk/webhook`,
			payload: { type: "confirmation", group_id: 1 },
		});
		assert.ok(
			vkUnauth.statusCode === 401 || vkUnauth.statusCode === 403 || vkUnauth.statusCode === 503,
			`Unexpected VK status without secret: ${vkUnauth.statusCode}`,
		);

		// Telegram webhook проверяет лимит 256 KB
		const tgTooLarge = await app.inject({
			method: "POST",
			url: "/api/telegram/webhook",
			payload: { update_id: 1, message: { text: "x".repeat(270 * 1024) } },
		});
		assert.equal(tgTooLarge.statusCode, 413);

		// WhatsApp webhook с заданным секретом и неверной подписью отклонён (401)
		const prevWaSecret = process.env.WHATSAPP_APP_SECRET;
		process.env.WHATSAPP_APP_SECRET = "test-wa-secret";
		try {
			const waUnauth = await app.inject({
				method: "POST",
				url: "/api/whatsapp/webhook",
				headers: { "x-hub-signature-256": "sha256=deadbeef" },
				payload: { object: "whatsapp_business_account", entry: [] },
			});
			assert.equal(waUnauth.statusCode, 401);
		} finally {
			if (prevWaSecret === undefined) {
				delete process.env.WHATSAPP_APP_SECRET;
			} else {
				process.env.WHATSAPP_APP_SECRET = prevWaSecret;
			}
		}

		// Communication receipts без валидного секрета отклонён (401 при заданном секрете, 503 без секрета)
		const prevReceiptSecret = process.env.DENTE_COMMUNICATION_RECEIPT_SECRET;
		process.env.DENTE_COMMUNICATION_RECEIPT_SECRET = "test-receipt-secret";
		try {
			const receiptUnauth = await app.inject({
				method: "POST",
				url: "/api/communications/receipts/smsru",
				payload: { data: ["sms_status\n123\n103"] },
			});
			assert.equal(receiptUnauth.statusCode, 401);
		} finally {
			if (prevReceiptSecret === undefined) {
				delete process.env.DENTE_COMMUNICATION_RECEIPT_SECRET;
			} else {
				process.env.DENTE_COMMUNICATION_RECEIPT_SECRET = prevReceiptSecret;
			}
		}

		// Публичный auth login с невалидными кредами возвращает 401, register с пустым телом -> 400 ValidationError
		const badLogin = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { identifier: "nobody@dente.local", password: "wrong-password" },
		});
		assert.equal(badLogin.statusCode, 401);

		const badRegister = await app.inject({
			method: "POST",
			url: "/api/auth/register",
			payload: {},
		});
		assert.equal(badRegister.statusCode, 400);
		const regErr = errorBodySchema.safeParse(badRegister.json());
		assert.equal(regErr.success, true);

		// Проверка telegramReferralActionHandlers с отозванным staff-токеном -> 401
		const inactiveDoctorHeaders = buildStaffHeaders({
			organizationId: ORG_A_ID,
			userId: DOCTOR_A_ID,
			role: "accountant",
			sessionId: SESSION_DOCTOR_A,
		});
		const tgLoyaltyRevoked = await app.inject({
			method: "GET",
			url: `/api/telegram/loyalty/referral-link/${PATIENT_A_ID}`,
			headers: inactiveDoctorHeaders,
		});
		assert.equal(tgLoyaltyRevoked.statusCode, 401);

		// Без настроенного Telegram-бота referral-link честно возвращает пустой deepLink без хардкода DenteClinicBot
		const prevDenteBot = process.env.DENTE_TELEGRAM_BOT_USERNAME;
		const prevTgBot = process.env.TELEGRAM_BOT_USERNAME;
		delete process.env.DENTE_TELEGRAM_BOT_USERNAME;
		delete process.env.TELEGRAM_BOT_USERNAME;
		try {
			const tgLoyaltyUnconfigured = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${PATIENT_A_ID}`,
				headers: buildClinicHeader(ORG_A_ID),
			});
			assert.equal(tgLoyaltyUnconfigured.statusCode, 200);
			const unconfiguredParsed = unconfiguredReferralLinkResponseSchema.safeParse(
				tgLoyaltyUnconfigured.json(),
			);
			assert.equal(unconfiguredParsed.success, true);
			assert.equal(unconfiguredParsed.data?.referralCode, `ref_${PATIENT_A_ID}`);
			assert.equal(unconfiguredParsed.data?.shareText.includes("DenteClinicBot"), false);
			assert.equal(unconfiguredParsed.data?.shareText.includes("https://t.me/"), false);

			// При настроенном боте клиники в PG18 возвращается реальный deepLink
			await withFixtureTenant(ORG_A_ID, async () => {
				await db.insert(denteTelegramBotConfigs).values({
					organizationId: ORG_A_ID,
					botConfigId: "wave-b2-test",
					mode: "clinic_owned_bot",
					ownBotUsername: "WaveB2TestClinicBot",
					isActive: true,
				});
			});
			const tgLoyaltyValid = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${PATIENT_A_ID}`,
				headers: buildClinicHeader(ORG_A_ID),
			});
			assert.equal(tgLoyaltyValid.statusCode, 200);
			const referralParsed = referralLinkResponseSchema.safeParse(tgLoyaltyValid.json());
			assert.equal(referralParsed.success, true);
			assert.equal(
				referralParsed.data?.deepLink,
				`https://t.me/WaveB2TestClinicBot?start=ref_${PATIENT_A_ID}`,
			);
			assert.equal(referralParsed.data?.referralCode, `ref_${PATIENT_A_ID}`);
		} finally {
			if (prevDenteBot === undefined) delete process.env.DENTE_TELEGRAM_BOT_USERNAME;
			else process.env.DENTE_TELEGRAM_BOT_USERNAME = prevDenteBot;
			if (prevTgBot === undefined) delete process.env.TELEGRAM_BOT_USERNAME;
			else process.env.TELEGRAM_BOT_USERNAME = prevTgBot;
		}
	});
});
