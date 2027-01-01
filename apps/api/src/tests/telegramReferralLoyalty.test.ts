import assert from "node:assert/strict";
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { after, before, describe, it, test } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	appointments,
	bonusTransactions,
	chairs,
	clinics,
	communicationTasks,
	crmLeads,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	denteTelegramWebhookEvents,
	familyGroups,
	organizations,
	patientBonusBalances,
	patientReferralCodes,
	patientReferrals,
	patients,
	portalOtpCodes,
	users,
	visits,
} from "../db/schema.js";
import {
	registerTelegramRoutes,
	registerTelegramWebhookRoutes,
} from "../routes/telegram.js";
import { registerTelegramReferralLoyaltyRoutes } from "../routes/telegramReferralLoyalty.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import { bookingVerificationEngine } from "../routes/publicBooking/smsVerificationAndSpamGate.js";
import { TelegramReferralLoyaltyService } from "../services/telegram/TelegramReferralLoyaltyService.js";
import {
	DEFAULT_REFERRAL_CONFIG,
	type ToothComplaintInput,
	type WebAppBookingInput,
} from "../services/telegram/referralLoyalty/types.js";
import { generateReferralLink } from "../services/telegram/referralLoyalty/webAppValidator.js";
import {
	defaultClinicProfile,
	denteTelegramBotSettings,
	getDefaultClinicProfile,
} from "../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import {
	handleAppointmentCallback,
	handleNpsCallback,
} from "../routes/telegram/webhookModules/specializedPatientCallbacks.js";
import { TelegramPostOpCarePipeline } from "../services/telegram/TelegramPostOpCarePipeline.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

function makeInitDataString(
	params: Record<string, string>,
	botToken: string,
): string {
	const keys = Object.keys(params).sort();
	const dataCheckString = keys.map((k) => `${k}=${params[k]}`).join("\n");
	const secretKey = createHmac("sha256", "WebAppData")
		.update(botToken)
		.digest();
	const hash = createHmac("sha256", secretKey)
		.update(dataCheckString)
		.digest("hex");
	return (
		keys
			.map(
				(k) =>
					`${encodeURIComponent(k)}=${encodeURIComponent(params[k] ?? "")}`,
			)
			.join("&") + `&hash=${hash}`
	);
}

describe("Telegram WebApp Mini-App & Referral Retention Suite", () => {
	const TEST_SECRET = "tg-referral-loyalty-secret------".padEnd(48, "r");
	const TEST_ORG_ID = fixtureUuid("tg-referral-loyalty-test", 1);
	const CLINIC_ID = fixtureUuid("tg-referral-loyalty-test", 2);
	const CHAIR_ID = fixtureUuid("tg-referral-loyalty-test", 3);
	const DOCTOR_ID = fixtureUuid("tg-referral-loyalty-test", 4);
	const REFERRER_PATIENT_ID = fixtureUuid("tg-referral-loyalty-test", 5);
	const CHURN_PATIENT_ID = fixtureUuid("tg-referral-loyalty-test", 6);
	const CHILD_PATIENT_ID = fixtureUuid("tg-referral-loyalty-test", 7);
	const APPT_NPS_ID = fixtureUuid("tg-referral-loyalty-test", 8);
	const APPT_FAMILY_ID = fixtureUuid("tg-referral-loyalty-test", 9);

	const FOREIGN_ORG_ID = fixtureUuid("tg-referral-loyalty-test", 201);
	const FOREIGN_DOCTOR_ID = fixtureUuid("tg-referral-loyalty-test", 202);

	const BOT_TOKEN = "123456789:AAFakeTokenForTelegramWebAppTesting";
	const WEBHOOK_SECRET = "secret-token-loyalty-test";
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
		DENTE_TELEGRAM_BOT_TOKEN: process.env.DENTE_TELEGRAM_BOT_TOKEN,
		DENTE_TELEGRAM_BOT_USERNAME: process.env.DENTE_TELEGRAM_BOT_USERNAME,
		DENTE_TELEGRAM_ORGANIZATION_ID: process.env.DENTE_TELEGRAM_ORGANIZATION_ID,
		DENTE_TELEGRAM_WEBHOOK_SECRET: process.env.DENTE_TELEGRAM_WEBHOOK_SECRET,
		DENTE_TELEGRAM_CLINIC_BOTS_JSON: process.env.DENTE_TELEGRAM_CLINIC_BOTS_JSON,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE:
			process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	const originalFetch = globalThis.fetch;
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let foreignClinicToken = "";
	let foreignStaffToken = "";

	function staffHeaders(
		isForeign = false,
		opts?: { idempotency?: boolean; spoofOrgId?: string },
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: isForeign ? foreignClinicToken : clinicToken,
			[STAFF_TOKEN_HEADER]: isForeign ? foreignStaffToken : staffToken,
			...(opts?.idempotency ? { "idempotency-key": randomUUID() } : {}),
			...(opts?.spoofOrgId
				? { [ORGANIZATION_HEADER]: opts.spoofOrgId, organizationid: opts.spoofOrgId }
				: {}),
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
		process.env.DENTE_TELEGRAM_BOT_TOKEN = BOT_TOKEN;
		process.env.DENTE_TELEGRAM_BOT_USERNAME = "dente_clinic_bot";
		process.env.DENTE_TELEGRAM_ORGANIZATION_ID = TEST_ORG_ID;
		process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = WEBHOOK_SECRET;
		process.env.DENTE_TELEGRAM_CLINIC_BOTS_JSON = JSON.stringify([
			{
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
				botUsername: "dente_clinic_bot",
				botToken: BOT_TOKEN,
				webhookSecret: WEBHOOK_SECRET,
			},
		]);
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		process.env.DENTAL_STATE_PERSISTENCE = "on";

		// Мокаем fetch для ответов Telegram Bot API
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, result: { message_id: 10001 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});

		app = createTenantTestApp();
		await registerTelegramRoutes(app);
		await registerTelegramReferralLoyaltyRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([TEST_ORG_ID, FOREIGN_ORG_ID]);

		// Сеем данные клиники
		await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: TEST_ORG_ID,
					name: "Клиника ДЕНТЕ Лояльность",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: TEST_ORG_ID,
					name: "Клиника ДЕНТЕ Лояльность",
					address: "ул. Стоматологов, 10",
				})
				.onConflictDoNothing();

			await tx
				.insert(chairs)
				.values({
					id: CHAIR_ID,
					organizationId: TEST_ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1 (Терапия)",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Доктор Смирнова Анна Павловна",
					email: "smirnova@dente.local",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});

			const FAMILY_GROUP_ID = fixtureUuid("tg-referral-loyalty-test", 99);

			await tx
				.delete(patientReferrals)
				.where(eq(patientReferrals.organizationId, TEST_ORG_ID));
			await tx
				.delete(bonusTransactions)
				.where(eq(bonusTransactions.organizationId, TEST_ORG_ID));
			await tx
				.delete(patientBonusBalances)
				.where(eq(patientBonusBalances.organizationId, TEST_ORG_ID));
			await tx
				.delete(denteTelegramChatLinks)
				.where(eq(denteTelegramChatLinks.organizationId, TEST_ORG_ID));
			await tx
				.delete(communicationTasks)
				.where(eq(communicationTasks.organizationId, TEST_ORG_ID));
			await tx
				.delete(denteTelegramWebhookEvents)
				.where(eq(denteTelegramWebhookEvents.organizationId, TEST_ORG_ID));
			await tx
				.delete(patients)
				.where(
					and(
						eq(patients.organizationId, TEST_ORG_ID),
						sql`id NOT IN (${REFERRER_PATIENT_ID}, ${CHILD_PATIENT_ID}, ${CHURN_PATIENT_ID})`,
					),
				);

			await tx
				.delete(appointments)
				.where(
					and(
						eq(appointments.organizationId, TEST_ORG_ID),
						sql`starts_at >= '2026-11-20T00:00:00.000Z' AND starts_at <= '2026-11-20T23:59:59.999Z'`,
					),
				);

			await tx
				.insert(familyGroups)
				.values({
					id: FAMILY_GROUP_ID,
					organizationId: TEST_ORG_ID,
					name: "Семья Ивановых",
					groupName: "Семья Ивановых",
					headPatientId: REFERRER_PATIENT_ID,
					primaryPatientId: REFERRER_PATIENT_ID,
					balance: "0.00",
				})
				.onConflictDoNothing();

			// 1. Приглашающий пациент (Referrer)
			await tx
				.insert(patients)
				.values({
					id: REFERRER_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					familyGroupId: FAMILY_GROUP_ID,
					fullName: "Иванов Иван Иванович",
					phone: "+79001234567",
					status: "active",
				})
				.onConflictDoNothing();

			// 2. Ребёнок для семейного профиля
			await tx
				.insert(patients)
				.values({
					id: CHILD_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					familyGroupId: FAMILY_GROUP_ID,
					fullName: "Иванов Миша Иванович",
					phone: "+79001234567",
					birthDate: "2018-05-12",
					status: "active",
				})
				.onConflictDoNothing();

			// Обновляем familyGroupId на случай если пациенты уже существовали
			await tx
				.update(patients)
				.set({ familyGroupId: FAMILY_GROUP_ID })
				.where(
					and(
						eq(patients.organizationId, TEST_ORG_ID),
						sql`${patients.id} IN (${REFERRER_PATIENT_ID}, ${CHILD_PATIENT_ID})`,
					),
				);

			// 3. Оттекающий пациент (последний визит 7 месяцев назад)
			await tx
				.insert(patients)
				.values({
					id: CHURN_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Петров Петр Петрович",
					phone: "+79007654321",
					status: "active",
				})
				.onConflictDoNothing();

			const sevenMonthsAgo = new Date();
			sevenMonthsAgo.setMonth(sevenMonthsAgo.getMonth() - 7);

			await tx
				.insert(appointments)
				.values({
					id: fixtureUuid("tg-referral-loyalty-test", 10),
					organizationId: TEST_ORG_ID,
					chairId: CHAIR_ID,
					patientId: CHURN_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: sevenMonthsAgo,
					endsAt: new Date(sevenMonthsAgo.getTime() + 30 * 60000),
					status: "completed",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: fixtureUuid("tg-referral-loyalty-test", 11),
					organizationId: TEST_ORG_ID,
					patientId: CHURN_PATIENT_ID,
					appointmentId: fixtureUuid("tg-referral-loyalty-test", 10),
					createdAt: sevenMonthsAgo,
					status: "signed",
				})
				.onConflictDoNothing();

			// 4. Запись для оценки NPS
			await tx
				.insert(appointments)
				.values({
					id: APPT_NPS_ID,
					organizationId: TEST_ORG_ID,
					chairId: CHAIR_ID,
					patientId: REFERRER_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: new Date(Date.now() - 3600000),
					endsAt: new Date(),
					status: "completed",
				})
				.onConflictDoNothing();

			// 5. Запись ребёнка для семейного подтверждения
			await tx
				.insert(appointments)
				.values({
					id: APPT_FAMILY_ID,
					organizationId: TEST_ORG_ID,
					chairId: CHAIR_ID,
					patientId: CHILD_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					startsAt: new Date(Date.now() + 86400000),
					endsAt: new Date(Date.now() + 86400000 + 1800000),
					status: "planned",
				})
				.onConflictDoNothing();

			// 6. Конфигурация Telegram-бота с динамическими URL карт филиала
			await tx
				.insert(denteTelegramBotConfigs)
				.values({
					organizationId: TEST_ORG_ID,
					clinicId: CLINIC_ID,
					botConfigId: "default",
					mode: "clinic_owned_bot",
					botUsername: "DenteTestBot",
					clinicMapsUrl: "https://yandex.ru/maps/org/dente_samara_branch",
					clinicReviewUrl: "https://2gis.ru/samara/firm/dente_samara_branch",
				})
				.onConflictDoUpdate({
					target: [
						denteTelegramBotConfigs.organizationId,
						denteTelegramBotConfigs.clinicId,
						denteTelegramBotConfigs.botConfigId,
					],
					set: {
						clinicMapsUrl: "https://yandex.ru/maps/org/dente_samara_branch",
						clinicReviewUrl: "https://2gis.ru/samara/firm/dente_samara_branch",
					},
				});
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: FOREIGN_ORG_ID,
					name: "Чужая клиника изоляции лояльности",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_DOCTOR_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Врач Лояльности",
					email: "foreign.loyalty@dente.local",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: {
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: TEST_ORG_ID, type: "clinic" }, secret, 3600);
		foreignClinicToken = signToken({ organizationId: FOREIGN_ORG_ID, type: "clinic" }, secret, 3600);
		staffToken = (
			await issueStaffSession({
				organizationId: TEST_ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Смирнова Анна Павловна",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		foreignStaffToken = (
			await issueStaffSession({
				organizationId: FOREIGN_ORG_ID,
				user: {
					id: FOREIGN_DOCTOR_ID,
					fullName: "Чужой Врач Лояльности",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		invalidateStaffSessionCache(DOCTOR_ID, TEST_ORG_ID);
		invalidateStaffSessionCache(FOREIGN_DOCTOR_ID, FOREIGN_ORG_ID);
		try {
			await purgeFixtureOrganizations([TEST_ORG_ID, FOREIGN_ORG_ID]);
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	// ========================================================================
	// 1. КРИПТОГРАФИЧЕСКАЯ ВАЛИДАЦИЯ Telegram.WebApp.initData (HMAC-SHA256)
	// ========================================================================
	describe("1. Cryptographic Telegram.WebApp.initData Validation", () => {
		it("validates genuine HMAC-SHA256 signature and parses user data", () => {
			const authDateSeconds = Math.floor(Date.now() / 1000).toString();
			const userJson = JSON.stringify({
				id: 99887766,
				first_name: "Алексей",
				last_name: "Стоматологов",
				username: "alex_dental",
			});

			const rawParams = {
				auth_date: authDateSeconds,
				query_id: "AAHdK2u4AAAAAN0ra7i_1234",
				user: userJson,
			};

			const validInitData = makeInitDataString(rawParams, BOT_TOKEN);

			const result = TelegramReferralLoyaltyService.validateTelegramWebAppData(
				validInitData,
				BOT_TOKEN,
			);

			assert.equal(result.isValid, true);
			assert.ok(result.user);
			assert.equal(result.user?.id, 99887766);
			assert.equal(result.user?.first_name, "Алексей");
			assert.equal(result.user?.username, "alex_dental");
			assert.equal(result.queryId, "AAHdK2u4AAAAAN0ra7i_1234");
			assert.ok(result.authDate instanceof Date);
		});

		it("rejects forged or tampered HMAC-SHA256 signature", () => {
			const authDateSeconds = Math.floor(Date.now() / 1000).toString();
			const userJson = JSON.stringify({ id: 11111, first_name: "Hacker" });

			const rawParams = {
				auth_date: authDateSeconds,
				user: userJson,
			};

			const validInitData = makeInitDataString(rawParams, BOT_TOKEN);
			// Подменяем хэш
			const forgedInitData = validInitData.replace(/hash=[0-9a-f]+/i, "hash=deadbeef00112233445566778899aabbccddeeff");

			const result = TelegramReferralLoyaltyService.validateTelegramWebAppData(
				forgedInitData,
				BOT_TOKEN,
				{ allowDevBypass: false },
			);

			assert.equal(result.isValid, false);
			assert.ok(result.error?.includes("подпись"));
		});

		it("rejects expired Telegram WebApp session", () => {
			// Сессия 3 дня назад
			const expiredAuthDate = Math.floor((Date.now() - 3 * 86400000) / 1000).toString();
			const rawParams = {
				auth_date: expiredAuthDate,
				user: JSON.stringify({ id: 22222, first_name: "LatePatient" }),
			};

			const expiredInitData = makeInitDataString(rawParams, BOT_TOKEN);

			const result = TelegramReferralLoyaltyService.validateTelegramWebAppData(
				expiredInitData,
				BOT_TOKEN,
				{ maxAgeSeconds: 86400, allowDevBypass: false },
			);

			assert.equal(result.isValid, false);
			assert.ok(result.error?.includes("истек"));
		});
	});

	// ========================================================================
	// 2. РЕФЕРАЛЬНАЯ ПРОГРАММА («ПРИВЕДИ ДРУГА» + БОНУСНЫЙ БАЛАНС)
	// ========================================================================
	describe("2. Referral Program & Bonus Cashback Engine", () => {
		it("generates personalized referral link with valid deep-link format without hardcoded brand or fake bot", () => {
			const ref = TelegramReferralLoyaltyService.generateReferralLink(
				"@DenteBot",
				REFERRER_PATIENT_ID,
			);

			assert.ok(ref.deepLink.startsWith("https://t.me/DenteBot?start=ref_"));
			assert.ok(ref.deepLink.includes(REFERRER_PATIENT_ID));
			assert.ok(ref.shareText.includes("1 000 ₽"));
			assert.equal(ref.shareText.includes("DENTE"), false);

			const unconfigured = generateReferralLink("", REFERRER_PATIENT_ID);
			assert.equal(unconfigured.deepLink, "");
			assert.equal(unconfigured.shareText.includes("DenteClinicBot"), false);
			assert.equal(unconfigured.shareText.includes("DENTE"), false);
			assert.equal(unconfigured.shareText.includes("https://t.me/"), false);

			const branded = generateReferralLink("@MyClinicBot", REFERRER_PATIENT_ID, undefined, "Стоматология Улыбка");
			assert.ok(branded.deepLink.startsWith("https://t.me/MyClinicBot?start=ref_"));
			assert.ok(branded.shareText.includes("Стоматология Улыбка"));
			assert.equal(branded.shareText.includes("DENTE"), false);

			assert.equal(DEFAULT_REFERRAL_CONFIG.campaignName.includes("DENTE"), false);
		});

		it("isolates Samara demo profile behind demo mode and keeps defaultClinicProfile empty outside demo", () => {
			const prevDemo = process.env.DENTE_DEMO_MODE;
			const prevShowcase = process.env.DENTE_DEMO_SHOWCASE;
			const prevAllowDemo = process.env.DENTE_ALLOW_DEMO_LOGIN;
			try {
				delete process.env.DENTE_DEMO_MODE;
				delete process.env.DENTE_DEMO_SHOWCASE;
				delete process.env.DENTE_ALLOW_DEMO_LOGIN;
				assert.equal(defaultClinicProfile.legalName, "");
				assert.equal(defaultClinicProfile.signatoryName, "");
				assert.equal(defaultClinicProfile.inn, "");
				assert.equal((getDefaultClinicProfile(false).legalName ?? "").includes("Иванова"), false);
				assert.equal(getDefaultClinicProfile(true).legalName, "ИП Иванова М.С.");
			} finally {
				if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
				else process.env.DENTE_DEMO_MODE = prevDemo;
				if (prevShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
				else process.env.DENTE_DEMO_SHOWCASE = prevShowcase;
				if (prevAllowDemo === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
				else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemo;
			}
		});

		it("uses real organization name or neutral wording in NPS and appointment confirm callbacks", async () => {
			const EMPTY_ORG_ID = fixtureUuid("tg-referral-loyalty-test", 77);
			const EMPTY_CLINIC_ID = fixtureUuid("tg-referral-loyalty-test", 78);
			const EMPTY_CHAIR_ID = fixtureUuid("tg-referral-loyalty-test", 79);
			const EMPTY_PATIENT_ID = fixtureUuid("tg-referral-loyalty-test", 80);
			const EMPTY_APPT_ID = fixtureUuid("tg-referral-loyalty-test", 81);
			const EMPTY_CHAT_HASH = "h195-empty-org-chat-fp";
			await purgeFixtureOrganizations([EMPTY_ORG_ID]);
			await withFixtureTenant(EMPTY_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: EMPTY_ORG_ID, name: "" })
					.onConflictDoUpdate({ target: organizations.id, set: { name: "" } });
				await tx
					.insert(clinics)
					.values({ id: EMPTY_CLINIC_ID, organizationId: EMPTY_ORG_ID, name: "Без имени" })
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values({ id: EMPTY_CHAIR_ID, organizationId: EMPTY_ORG_ID, clinicId: EMPTY_CLINIC_ID, name: "Кресло 1" })
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({ id: EMPTY_PATIENT_ID, organizationId: EMPTY_ORG_ID, fullName: "Тест Пациент" })
					.onConflictDoNothing();
				await tx
					.insert(appointments)
					.values({
						id: EMPTY_APPT_ID,
						organizationId: EMPTY_ORG_ID,
						chairId: EMPTY_CHAIR_ID,
						patientId: EMPTY_PATIENT_ID,
						startsAt: new Date(Date.now() + 86_400_000),
						endsAt: new Date(Date.now() + 88_200_000),
						status: "planned",
					})
					.onConflictDoUpdate({ target: appointments.id, set: { status: "planned" } });
				await tx
					.delete(denteTelegramChatLinks)
					.where(
						and(
							eq(denteTelegramChatLinks.organizationId, EMPTY_ORG_ID),
							eq(denteTelegramChatLinks.chatFingerprint, EMPTY_CHAT_HASH),
						),
					);
				await tx.insert(denteTelegramChatLinks).values({
					organizationId: EMPTY_ORG_ID,
					botConfigId: "default",
					chatFingerprint: EMPTY_CHAT_HASH,
					subjectType: "patient",
					subjectId: EMPTY_PATIENT_ID,
					status: "active",
				});
			});

			const baseRuntime = {
				settings: { ...denteTelegramBotSettings, organizationId: EMPTY_ORG_ID, botUsername: "some_bot", ownBotUsername: null },
				organizationId: EMPTY_ORG_ID,
				clinicId: null,
				botConfigId: "default",
				botUsername: "some_bot",
				botToken: null,
				webhookSecret: null,
				tokenConfigured: false,
				webhookSecretConfigured: false,
				webhookReady: false,
				clinicOwnedBotReady: false,
			};

			const cbApp = Fastify();
			cbApp.post("/cb-check", async (req, reply) => {
				const nps = await handleNpsCallback({
					request: req,
					runtime: baseRuntime,
					settings: baseRuntime.settings,
					callbackData: `nps:${EMPTY_APPT_ID}:5`,
					callbackQueryId: null,
					chatHash: EMPTY_CHAT_HASH,
					chatId: null,
					update: { update_id: 910_000_000 + randomInt(1, 1_000_000) },
					updateKind: "callback_query",
					warnings: [],
				});
				const confirm = await handleAppointmentCallback({
					request: req,
					runtime: baseRuntime,
					settings: baseRuntime.settings,
					callbackData: `appointment:confirm:${EMPTY_APPT_ID}`,
					callbackQueryId: null,
					chatHash: EMPTY_CHAT_HASH,
					chatId: null,
					update: { update_id: 920_000_000 + randomInt(1, 1_000_000) },
					updateKind: "callback_query",
					warnings: [],
				});
				return reply.send({ nps, confirm });
			});
			try {
				const emptyHttp = await cbApp.inject({ method: "POST", url: "/cb-check" });
				assert.equal(emptyHttp.statusCode, 200, emptyHttp.body);
				const emptyBody = emptyHttp.json<{
					nps: { suggestedReply?: string | null } | null;
					confirm: {
						suggestedReply?: string | null;
						action?: string;
						suggestedReplyMarkup?: { inline_keyboard?: Array<Array<{ callback_data?: string }>> };
					} | null;
				}>();
				assert.ok(emptyBody.nps);
				assert.equal((emptyBody.nps.suggestedReply ?? "").includes("DENTE"), false);
				assert.equal((emptyBody.nps.suggestedReply ?? "").includes("some_bot"), false);
				assert.ok((emptyBody.nps.suggestedReply ?? "").includes("нашу клинику"));

				const confirmBody = emptyBody.confirm;
				assert.ok(confirmBody);
				assert.equal(confirmBody.action, "telegram_appointment_confirmed");
				assert.equal((confirmBody.suggestedReply ?? "").includes("DENTE"), false);
				assert.ok((confirmBody.suggestedReply ?? "").includes("Ждём вас в клинике."));
				const confirmMarkup = confirmBody.suggestedReplyMarkup;
				const confirmCallbacks = (confirmMarkup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
				assert.ok(confirmCallbacks.includes("dente:map"), `Ожидалась живая кнопка dente:map, получено: ${JSON.stringify(confirmCallbacks)}`);
				assert.equal(confirmCallbacks.includes("dente:location"), false, "Мёртвый callback dente:location запрещён");

				await withFixtureTenant(EMPTY_ORG_ID, async (tx) => {
					await tx
						.update(organizations)
						.set({ name: "Стоматология Улыбка" })
						.where(eq(organizations.id, EMPTY_ORG_ID));
				});

				const namedHttp = await cbApp.inject({ method: "POST", url: "/cb-check" });
				assert.equal(namedHttp.statusCode, 200, namedHttp.body);
				const namedBody = namedHttp.json<{
					nps: { suggestedReply?: string | null } | null;
					confirm: { suggestedReply?: string | null; action?: string } | null;
				}>();
				assert.ok(namedBody.nps);
				assert.ok((namedBody.nps.suggestedReply ?? "").includes("Стоматология Улыбка"));
				assert.equal((namedBody.nps.suggestedReply ?? "").includes("DENTE"), false);
				assert.ok(namedBody.confirm);
				assert.equal(namedBody.confirm.action, "telegram_appointment_confirmed");
				assert.ok((namedBody.confirm.suggestedReply ?? "").includes("«Стоматология Улыбка»"));
				assert.equal((namedBody.confirm.suggestedReply ?? "").includes("DENTE"), false);
			} finally {
				await cbApp.close();
				await purgeFixtureOrganizations([EMPTY_ORG_ID]);
			}
		});

		it("processes referral /start: credits +1000 ₽ to friend and +500 ₽ to referrer", async () => {
			const refereeChatId = 770_000_000 + randomInt(1, 10_000_000);
			const startPayload = `ref_${REFERRER_PATIENT_ID}`;

			const res = await TelegramReferralLoyaltyService.processReferralStart(
				TEST_ORG_ID,
				refereeChatId,
				startPayload,
				{
					fullName: "Соколов Сергей Васильевич",
					phone: "+79051239988",
					username: "sokolov_friend",
				},
			);

			assert.equal(res.success, true);
			assert.equal(res.isNewReferral, true);
			assert.equal(res.refereeBonusRub, 1000);
			assert.equal(res.referrerBonusRub, 500);
			assert.ok(res.welcomeMessage.replace(/\u00a0/g, " ").includes("1 000 ₽"));
			assert.ok(res.refereePatientId);
			const refereePatientId = res.refereePatientId;

			// Проверяем начисление в базе данных
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				// Баланс друга
				const [refereeBalance] = await tx
					.select()
					.from(patientBonusBalances)
					.where(
						and(
							eq(patientBonusBalances.organizationId, TEST_ORG_ID),
							eq(patientBonusBalances.patientId, refereePatientId),
						),
					);
				assert.ok(refereeBalance);
				assert.equal(Number(refereeBalance.activePoints), 1000);

				// Баланс пригласившего
				const [referrerBalance] = await tx
					.select()
					.from(patientBonusBalances)
					.where(
						and(
							eq(patientBonusBalances.organizationId, TEST_ORG_ID),
							eq(patientBonusBalances.patientId, REFERRER_PATIENT_ID),
						),
					);
				assert.ok(referrerBalance);
				assert.equal(Number(referrerBalance.activePoints), 500);

				// Транзакции в bonusTransactions
				const refereeTxs = await tx
					.select()
					.from(bonusTransactions)
					.where(
						and(
							eq(bonusTransactions.organizationId, TEST_ORG_ID),
							eq(bonusTransactions.patientId, refereePatientId),
						),
					);
				assert.equal(refereeTxs.length, 1);
				const firstTx = refereeTxs[0];
				assert.ok(firstTx);
				assert.equal(Number(firstTx.amountPoints), 1000);
				assert.equal(firstTx.type, "accrual");

				// Связка в patientReferrals
				const [referralRow] = await tx
					.select()
					.from(patientReferrals)
					.where(
						and(
							eq(patientReferrals.organizationId, TEST_ORG_ID),
							eq(patientReferrals.referrerPatientId, REFERRER_PATIENT_ID),
							eq(patientReferrals.refereePatientId, refereePatientId),
						),
					);
				assert.ok(referralRow);
				assert.equal(referralRow.status, "completed");
				assert.equal(referralRow.qualifyingAmountKopecks, null);
			});

			// Повторный переход того же друга не дублирует бонус (идемпотентность)
			const secondCall = await TelegramReferralLoyaltyService.processReferralStart(
				TEST_ORG_ID,
				refereeChatId,
				startPayload,
			);
			assert.equal(secondCall.success, true);
			assert.equal(secondCall.isNewReferral, false);
		});

		it("handles concurrent /start ref_... atomically without duplicate referrals or fake qualifying amount", async () => {
			const concurrentChatId = 780_000_000 + randomInt(1, 10_000_000);
			const startPayload = `ref_${REFERRER_PATIENT_ID}`;
			const profile = {
				fullName: "Гонка Реферал Тест",
				phone: "+79051238877",
				username: "concurrent_ref_friend",
			};

			const [first, second] = await Promise.all([
				TelegramReferralLoyaltyService.processReferralStart(TEST_ORG_ID, concurrentChatId, startPayload, profile),
				TelegramReferralLoyaltyService.processReferralStart(TEST_ORG_ID, concurrentChatId, startPayload, profile),
			]);
			assert.equal(first.success, true);
			assert.equal(second.success, true);
			assert.equal(first.refereePatientId, second.refereePatientId);
			assert.ok(first.refereePatientId);
			const concurrentRefereePatientId = first.refereePatientId;
			const newCount = Number(first.isNewReferral) + Number(second.isNewReferral);
			assert.equal(newCount, 1, "Только один из параллельных /start должен начислить бонусы");

			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const refRows = await tx
					.select()
					.from(patientReferrals)
					.where(
						and(
							eq(patientReferrals.organizationId, TEST_ORG_ID),
							eq(patientReferrals.refereePatientId, concurrentRefereePatientId),
						),
					);
				assert.equal(refRows.length, 1);
				assert.equal(refRows[0]?.qualifyingAmountKopecks, null);

				const refereeTxs = await tx
					.select()
					.from(bonusTransactions)
					.where(
						and(
							eq(bonusTransactions.organizationId, TEST_ORG_ID),
							eq(bonusTransactions.patientId, concurrentRefereePatientId),
						),
					);
				assert.equal(refereeTxs.length, 1);
				assert.equal(refereeTxs[0]?.clientMutationId, `ref-start:${refRows[0]?.id}:referee`);
			});
		});

		it("omits hardcoded clinic.dente.pro URL when unconfigured, uses org patientPortalBaseUrl when set, and escapes HTML in welcomeMessage", async () => {
			const prevPublicUrl = process.env.PUBLIC_APP_URL;
			delete process.env.PUBLIC_APP_URL;
			let savedBaseUrl: string | null = null;
			let savedReferrerName = "";
			const botCfgId = `h188-bot-${randomInt(1000, 9999)}`;
			let insertedCfg = false;
			try {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					const [ref] = await tx
						.select({ fullName: patients.fullName })
						.from(patients)
						.where(and(eq(patients.organizationId, TEST_ORG_ID), eq(patients.id, REFERRER_PATIENT_ID)))
						.limit(1);
					savedReferrerName = ref?.fullName ?? "";
					await tx
						.update(patients)
						.set({ fullName: "<script>alert(1)</script>&Друг" })
						.where(and(eq(patients.organizationId, TEST_ORG_ID), eq(patients.id, REFERRER_PATIENT_ID)));

					const [cfg] = await tx
						.select({ id: denteTelegramBotConfigs.id, patientPortalBaseUrl: denteTelegramBotConfigs.patientPortalBaseUrl })
						.from(denteTelegramBotConfigs)
						.where(and(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID), eq(denteTelegramBotConfigs.isActive, true)))
						.orderBy(desc(denteTelegramBotConfigs.updatedAt))
						.limit(1);
					if (cfg) {
						savedBaseUrl = cfg.patientPortalBaseUrl;
						await tx
							.update(denteTelegramBotConfigs)
							.set({ patientPortalBaseUrl: null })
							.where(eq(denteTelegramBotConfigs.id, cfg.id));
					}
				});

				const unconfiguredRes = await TelegramReferralLoyaltyService.processReferralStart(
					TEST_ORG_ID,
					790_000_000 + randomInt(1, 10_000_000),
					`ref_${REFERRER_PATIENT_ID}`,
					{ fullName: "Тест Без УРЛ" },
				);
				assert.equal(unconfiguredRes.success, true);
				assert.equal(unconfiguredRes.webAppUrl, "", "Must not emit hardcoded clinic.dente.pro when unconfigured");
				assert.equal(unconfiguredRes.welcomeMessage.includes("<script>"), false, "Referrer name must be HTML-escaped");
				assert.ok(unconfiguredRes.welcomeMessage.includes("&lt;script&gt;alert(1)&lt;/script&gt;&amp;Друг"));

				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					const [cfg] = await tx
						.select({ id: denteTelegramBotConfigs.id })
						.from(denteTelegramBotConfigs)
						.where(and(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID), eq(denteTelegramBotConfigs.isActive, true)))
						.orderBy(desc(denteTelegramBotConfigs.updatedAt))
						.limit(1);
					if (cfg) {
						await tx
							.update(denteTelegramBotConfigs)
							.set({ patientPortalBaseUrl: "https://portal.my-clinic.example/" })
							.where(eq(denteTelegramBotConfigs.id, cfg.id));
					} else {
						await tx.insert(denteTelegramBotConfigs).values({
							organizationId: TEST_ORG_ID,
							clinicId: CLINIC_ID,
							botConfigId: botCfgId,
							mode: "clinic_owned_bot",
							patientPortalBaseUrl: "https://portal.my-clinic.example/",
							isActive: true,
						});
						insertedCfg = true;
					}
				});

				const configuredRes = await TelegramReferralLoyaltyService.processReferralStart(
					TEST_ORG_ID,
					795_000_000 + randomInt(1, 10_000_000),
					`ref_${REFERRER_PATIENT_ID}`,
					{ fullName: "Тест С УРЛ" },
				);
				assert.equal(configuredRes.success, true);
				assert.ok(
					configuredRes.webAppUrl.startsWith("https://portal.my-clinic.example/#/portal/tgapp?org="),
					`Expected org portal URL, got ${configuredRes.webAppUrl}`,
				);
			} finally {
				if (prevPublicUrl === undefined) delete process.env.PUBLIC_APP_URL;
				else process.env.PUBLIC_APP_URL = prevPublicUrl;
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					if (savedReferrerName) {
						await tx
							.update(patients)
							.set({ fullName: savedReferrerName })
							.where(and(eq(patients.organizationId, TEST_ORG_ID), eq(patients.id, REFERRER_PATIENT_ID)));
					}
					if (insertedCfg) {
						await tx
							.delete(denteTelegramBotConfigs)
							.where(and(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID), eq(denteTelegramBotConfigs.botConfigId, botCfgId)));
					} else {
						const [cfg] = await tx
							.select({ id: denteTelegramBotConfigs.id })
							.from(denteTelegramBotConfigs)
							.where(and(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID), eq(denteTelegramBotConfigs.isActive, true)))
							.orderBy(desc(denteTelegramBotConfigs.updatedAt))
							.limit(1);
						if (cfg) {
							await tx
								.update(denteTelegramBotConfigs)
								.set({ patientPortalBaseUrl: savedBaseUrl })
								.where(eq(denteTelegramBotConfigs.id, cfg.id));
						}
					}
				});
			}
		});
	});

	// ========================================================================
	// 3. СЕМЕЙНЫЙ ПРОФИЛЬ И ПОДТВЕРЖДЕНИЕ ЗАПИСИ
	// ========================================================================
	describe("3. Family Access & Profile Engine", () => {
		it("retrieves family profile with members and aggregated balance", async () => {
			const familyProfile = await TelegramReferralLoyaltyService.getFamilyProfile(
				TEST_ORG_ID,
				REFERRER_PATIENT_ID,
			);

			assert.ok(familyProfile.familyGroupName.includes("Ивановых"));
			assert.equal(familyProfile.headPatientId, REFERRER_PATIENT_ID);
			assert.ok(familyProfile.members.length >= 2);

			const selfMember = familyProfile.members.find(
				(m) => m.patientId === REFERRER_PATIENT_ID,
			);
			const childMember = familyProfile.members.find(
				(m) => m.patientId === CHILD_PATIENT_ID || m.relation === "child",
			);

			assert.ok(selfMember);
			assert.equal(selfMember.relation, "self");
			assert.ok(childMember);
			assert.equal(childMember.relation, "child");
			assert.equal(childMember.fullName, "Иванов Миша Иванович");
		});

		it("allows parent to confirm booking for child in 1-click", async () => {
			const confirmResult = await TelegramReferralLoyaltyService.confirmFamilyAppointment(
				TEST_ORG_ID,
				REFERRER_PATIENT_ID,
				APPT_FAMILY_ID,
			);

			assert.equal(confirmResult.success, true);
			assert.equal(confirmResult.newStatus, "confirmed");

			// Проверяем в БД статус записи
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const [appt] = await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, TEST_ORG_ID),
							eq(appointments.id, APPT_FAMILY_ID),
						),
					);
				assert.ok(appt);
				assert.equal(appt.status, "confirmed");
			});
		});
	});

	// ========================================================================
	// 4. SMART CHURN RESUSCITATION (RETENTION RADAR)
	// ========================================================================
	describe("4. Smart Churn Resuscitation (Retention Radar)", () => {
		it("detects patients inactive for 6+ months and generates non-intrusive hygiene recall copy", async () => {
			const churnList = await TelegramReferralLoyaltyService.findChurnCandidates(
				TEST_ORG_ID,
				{ minMonths: 6 },
			);

			assert.ok(churnList.length > 0);
			const target = churnList.find((c) => c.patientId === CHURN_PATIENT_ID || c.fullName.includes("Петров"));
			assert.ok(target, "Петров Петр Петрович должен быть найден в списке оттока");
			assert.ok(target.monthsSinceLastVisit >= 6);
			assert.equal(target.personalDiscountPercent, 20);
			assert.ok(
				target.inviteText.includes("профессиональн") &&
				target.inviteText.includes("гигиен"),
			);
			assert.ok(target.inviteText.includes("20%"));
			assert.ok(!target.inviteText.includes("незавершенное лечение"));
		});
	});

	// ========================================================================
	// 5. POST-VISIT NPS FEEDBACK ROUTING (1-5 STARS)
	// ========================================================================
	describe("5. Post-Visit NPS Feedback Engine", () => {
		it("routes 5/5 score to external review platforms (Yandex Maps / 2GIS)", async () => {
			const npsResult = await TelegramReferralLoyaltyService.handleNpsFeedback(
				TEST_ORG_ID,
				{
					appointmentId: APPT_NPS_ID,
					score: 5,
				},
				{
					clinicName: "Клиника ДЕНТЕ",
					yandexMapsUrl: "https://yandex.ru/maps/org/dente_test",
					twoGisUrl: "https://2gis.ru/dente_test",
				},
			);

			assert.equal(npsResult.normalizedScore, 5);
			assert.equal(npsResult.routeDestination, "external_review");
			assert.equal(npsResult.yandexMapsUrl, "https://yandex.ru/maps/org/dente_test");
			assert.equal(npsResult.twoGisUrl, "https://2gis.ru/dente_test");
			assert.equal(npsResult.taskCreatedId, null);
			assert.ok(npsResult.replyMessage.includes("высшую оценку"));
		});

		it("dynamically resolves maps and review URLs from denteTelegramBotConfigs when clinicSettings are not passed", async () => {
			const npsResult = await TelegramReferralLoyaltyService.handleNpsFeedback(
				TEST_ORG_ID,
				{
					appointmentId: APPT_NPS_ID,
					score: 5,
				},
			);

			assert.equal(npsResult.normalizedScore, 5);
			assert.equal(npsResult.routeDestination, "external_review");
			assert.equal(npsResult.yandexMapsUrl, "https://yandex.ru/maps/org/dente_samara_branch");
			assert.equal(npsResult.twoGisUrl, "https://2gis.ru/samara/firm/dente_samara_branch");
		});

		it("routes 1-4 score to internal service recovery task in communicationTasks", async () => {
			const npsResult = await TelegramReferralLoyaltyService.handleNpsFeedback(
				TEST_ORG_ID,
				{
					appointmentId: APPT_NPS_ID,
					score: 2,
					comment: "Долго ждал приёма, ассистент был не очень вежлив",
				},
				{
					clinicName: "Клиника ДЕНТЕ",
				},
			);

			assert.equal(npsResult.normalizedScore, 2);
			assert.equal(npsResult.routeDestination, "service_recovery_alert");
			assert.ok(npsResult.taskCreatedId);
			const taskCreatedId = npsResult.taskCreatedId;
			assert.ok(npsResult.replyMessage.includes("честную обратную связь"));

			// Проверяем задачу в communicationTasks
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const [task] = await tx
					.select()
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, TEST_ORG_ID),
							eq(communicationTasks.id, taskCreatedId),
						),
					);
				assert.ok(task);
				assert.equal(task.workflowCode, "nps_service_recovery");
				assert.equal(task.assignedRole, "head_doctor");
				assert.equal(task.priority, "high");
				assert.ok(task.body.includes("2/5"));
				assert.ok(task.body.includes("не очень вежлив"));
			});
		});
	});

	// ========================================================================
	// 6. ИНТЕРАКТИВНАЯ ЖАЛОБА НА ЗУБ (FDI) И ОНЛАЙН-ЗАПИСЬ ИЗ WEBAPP
	// ========================================================================
	describe("6. Tooth Complaint (FDI) & WebApp Slot Booking", () => {
		it("submits tooth complaint for FDI 16 CITO and creates CRM triage lead", async () => {
			const complaint: ToothComplaintInput = {
				toothNumber: 16,
				symptom: "Острая пульсирующая боль",
				painIntensity: 5,
				urgency: "cito",
				notes: "Острая боль ночью, обезболивающее не помогает",
			};

			const result = await TelegramReferralLoyaltyService.submitToothComplaint(
				TEST_ORG_ID,
				REFERRER_PATIENT_ID,
				complaint,
			);

			assert.equal(result.success, true);
			assert.equal(result.urgency, "cito");
			assert.ok(result.leadId);
			const complaintLeadId = result.leadId;
			assert.ok(result.autoReplyText?.includes("16"));
			assert.ok(result.autoReplyText?.includes("СРОЧНО"));

			// Проверяем задачу для регистратуры в базе
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const [task] = await tx
					.select()
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, TEST_ORG_ID),
							eq(communicationTasks.id, complaintLeadId),
						),
					);
				assert.ok(task);
				assert.equal(task.priority, "urgent");
				assert.ok(task.title?.includes("16"));
			});
		});

		it("books appointment from WebApp and records booking in CRM", async () => {
			const bookingInput: WebAppBookingInput = {
				doctorId: DOCTOR_ID,
				date: "2026-11-20",
				time: "14:30",
				serviceName: "Лечение кариеса",
				complaintNotes: "Запись из Telegram WebApp",
			};

			const bookingResult = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				TEST_ORG_ID,
				REFERRER_PATIENT_ID,
				bookingInput,
			);

			assert.equal(bookingResult.success, true);
			assert.ok(bookingResult.appointmentId);
			const bookedAppointmentId = bookingResult.appointmentId;
			assert.ok(bookingResult.confirmationMessage?.includes("20.11.2026"));
			assert.ok(bookingResult.confirmationMessage?.includes("14:30"));

			// Проверяем запись в БД
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const [appt] = await tx
					.select()
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, TEST_ORG_ID),
							eq(appointments.id, bookedAppointmentId),
						),
					);
				assert.ok(appt);
				assert.equal(appt.patientId, REFERRER_PATIENT_ID);
				assert.equal(appt.doctorUserId, DOCTOR_ID);
				assert.equal(appt.status, "planned");
			});
		});
	});

	// ========================================================================
	// 7. ИНТЕГРАЦИЯ REST ЭНДПОИНТОВ FASTIFY
	// ========================================================================
	describe("7. Fastify REST Endpoints Integration", () => {
		it("POST /api/telegram/webapp/session returns session data", async () => {
			const verificationCode = "654321";
			const otpId = fixtureUuid("tg-referral-loyalty-test", 189);
			const otpHash = await hashCredential(verificationCode);
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				await tx
					.delete(portalOtpCodes)
					.where(eq(portalOtpCodes.id, otpId));
				await tx.insert(portalOtpCodes).values({
					id: otpId,
					organizationId: TEST_ORG_ID,
					patientId: REFERRER_PATIENT_ID,
					phone: "79001234567",
					codeHash: otpHash,
					channel: "sms",
					deliveryStatus: "sent",
					purpose: "portal_login",
					targetEntityType: null,
					targetEntityId: null,
					attemptCount: 0,
					expiresAt: new Date(Date.now() + 5 * 60 * 1000),
				});
			});
			const authDate = Math.floor(Date.now() / 1000).toString();
			const initData = makeInitDataString(
				{
					auth_date: authDate,
					user: JSON.stringify({ id: 999111, first_name: "Иван" }),
				},
				BOT_TOKEN,
			);

			const resp = await app.inject({
				method: "POST",
				url: "/api/telegram/webapp/session",
				payload: {
					organizationId: TEST_ORG_ID,
					patientId: REFERRER_PATIENT_ID,
					initData,
					verificationCode,
				},
			});

			assert.equal(resp.statusCode, 200);
			const body = JSON.parse(resp.body);
			assert.equal(body.authenticated, true);
			assert.ok(body.patient);
			assert.equal(body.patient.id, REFERRER_PATIENT_ID);
			assert.ok(body.clinic, "Session response must include clinic metadata");
			assert.equal(body.clinic.name, "Клиника ДЕНТЕ Лояльность");
			assert.equal(body.clinic.address, "ул. Стоматологов, 10");
			assert.equal(body.clinic.phone, null);
			assert.equal("inn" in body.clinic, false);
			assert.equal("kpp" in body.clinic, false);
			assert.equal("license" in body.clinic, false);
		});

		it("POST /api/telegram/webapp/session returns real clinic phone/address and null doctorName when past visit has no doctor", async () => {
			const VISIT_NO_DOC_ID = fixtureUuid("tg-referral-loyalty-test", 88);
			const REAL_PHONE = "+7 (812) 555-01-42";
			const REAL_ADDRESS = "Санкт-Петербург, Литейный пр., 15";
			const authDate = Math.floor(Date.now() / 1000).toString();
			const initData = makeInitDataString(
				{
					auth_date: authDate,
					user: JSON.stringify({ id: 999111, first_name: "Иван" }),
				},
				BOT_TOKEN,
			);

			let origPhone: string | null = null;
			let origAddress: string | null = null;
			try {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					const [existingClinic] = await tx
						.select({ phone: clinics.phone, address: clinics.address })
						.from(clinics)
						.where(eq(clinics.id, CLINIC_ID))
						.limit(1);
					origPhone = existingClinic?.phone ?? null;
					origAddress = existingClinic?.address ?? null;

					await tx
						.update(clinics)
						.set({ phone: REAL_PHONE, address: REAL_ADDRESS })
						.where(eq(clinics.id, CLINIC_ID));

					await tx
						.insert(visits)
						.values({
							id: VISIT_NO_DOC_ID,
							organizationId: TEST_ORG_ID,
							patientId: REFERRER_PATIENT_ID,
							appointmentId: null,
							status: "signed",
							diagnosis: "Осмотр без назначенного врача",
						})
						.onConflictDoNothing();
				});

				const resp = await app.inject({
					method: "POST",
					url: "/api/telegram/webapp/session",
					payload: {
						organizationId: TEST_ORG_ID,
						patientId: REFERRER_PATIENT_ID,
						initData,
					},
				});

				assert.equal(resp.statusCode, 200);
				const body = JSON.parse(resp.body);
				assert.equal(body.clinic.name, "Клиника ДЕНТЕ Лояльность");
				assert.equal(body.clinic.phone, REAL_PHONE);
				assert.equal(body.clinic.address, REAL_ADDRESS);
				assert.equal(typeof body.clinic.timezone, "string");
				const targetVisit = body.pastVisits.find((v: { id: string }) => v.id === VISIT_NO_DOC_ID);
				assert.ok(targetVisit, "Expected past visit without doctor to be returned");
				assert.equal(targetVisit.doctorName, null);
				assert.notEqual(targetVisit.doctorName, "Лечащий врач");
			} finally {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx.delete(visits).where(eq(visits.id, VISIT_NO_DOC_ID));
					await tx
						.update(clinics)
						.set({ phone: origPhone, address: origAddress })
						.where(eq(clinics.id, CLINIC_ID));
				});
			}
		});

		it("POST /api/telegram/webapp/session & GET /api/telegram/webapp/slots return DB doctorSpecialty (or null) and honest guest names", async () => {
			const authDate = Math.floor(Date.now() / 1000).toString();
			const tgExistingId = 999111;
			const existingInitData = makeInitDataString(
				{ auth_date: authDate, user: JSON.stringify({ id: tgExistingId, first_name: "Иван" }) },
				BOT_TOKEN,
			);
			const tgFullGuestId = 999801;
			const tgHandleGuestId = 999802;
			const tgAnonGuestId = 999803;
			const tempUpcomingApptId = fixtureUuid("tg-referral-loyalty-test", 181);
			const tempPastVisitId = fixtureUuid("tg-referral-loyalty-test", 182);
			const tempPastApptId = fixtureUuid("tg-referral-loyalty-test", 183);
			const createdGuestIds: string[] = [];
			let origSpecialties: unknown = null;

			try {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					const [doc] = await tx
						.select({ specialties: users.specialties })
						.from(users)
						.where(eq(users.id, DOCTOR_ID))
						.limit(1);
					origSpecialties = doc?.specialties ?? null;
					await tx.update(users).set({ specialties: null }).where(eq(users.id, DOCTOR_ID));
					await tx.insert(appointments).values([
						{
							id: tempUpcomingApptId,
							organizationId: TEST_ORG_ID,
							chairId: CHAIR_ID,
							patientId: REFERRER_PATIENT_ID,
							doctorUserId: DOCTOR_ID,
							startsAt: new Date(Date.now() + 2 * 3_600_000),
							endsAt: new Date(Date.now() + 3 * 3_600_000),
							status: "planned",
						},
						{
							id: tempPastApptId,
							organizationId: TEST_ORG_ID,
							chairId: CHAIR_ID,
							patientId: REFERRER_PATIENT_ID,
							doctorUserId: DOCTOR_ID,
							startsAt: new Date(Date.now() - 4 * 3_600_000),
							endsAt: new Date(Date.now() - 3 * 3_600_000),
							status: "completed",
						},
					]);
					await tx.insert(visits).values({
						id: tempPastVisitId,
						organizationId: TEST_ORG_ID,
						patientId: REFERRER_PATIENT_ID,
						appointmentId: tempPastApptId,
						status: "signed",
						diagnosis: "Проверка специализации врача",
					});
				});

				// 1. When doctor specialties are null in DB, session & slots return null (never hardcoded "Врач-стоматолог")
				const sessNull = await app.inject({
					method: "POST",
					url: "/api/telegram/webapp/session",
					payload: { organizationId: TEST_ORG_ID, initData: existingInitData },
				});
				assert.equal(sessNull.statusCode, 200, sessNull.body);
				const sessNullBody = sessNull.json<{
					upcomingAppointments: Array<{ id: string; doctorId: string | null; doctorSpecialty: string | null }>;
					pastVisits: Array<{ id: string; doctorSpecialty: string | null }>;
				}>();
				const nullAppt = sessNullBody.upcomingAppointments.find((a) => a.id === tempUpcomingApptId);
				assert.ok(nullAppt, "Expected upcoming appointment for specialty assertion");
				assert.equal(nullAppt.doctorSpecialty, null);
				const nullVisit = sessNullBody.pastVisits.find((v) => v.id === tempPastVisitId);
				assert.ok(nullVisit, "Expected past visit for specialty assertion");
				assert.equal(nullVisit.doctorSpecialty, null);

				const slotsNull = await app.inject({
					method: "GET",
					url: `/api/telegram/webapp/slots?organizationId=${TEST_ORG_ID}`,
				});
				assert.equal(slotsNull.statusCode, 200, slotsNull.body);
				const slotsNullDoc = slotsNull
					.json<{ schedule: Array<{ doctors: Array<{ doctorId: string; specialty: string | null }> }> }>()
					.schedule[0]?.doctors.find((d) => d.doctorId === DOCTOR_ID);
				assert.ok(slotsNullDoc);
				assert.equal(slotsNullDoc.specialty, null);

				// 2. When doctor has real DB specialties ["therapist", "general"], returns Russian label across session & slots
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx
						.update(users)
						.set({ specialties: ["therapist", "general"] })
						.where(eq(users.id, DOCTOR_ID));
				});
				const sessSpec = await app.inject({
					method: "POST",
					url: "/api/telegram/webapp/session",
					payload: { organizationId: TEST_ORG_ID, initData: existingInitData },
				});
				assert.equal(sessSpec.statusCode, 200, sessSpec.body);
				const sessSpecBody = sessSpec.json<{
					upcomingAppointments: Array<{ id: string; doctorSpecialty: string | null }>;
					pastVisits: Array<{ id: string; doctorSpecialty: string | null }>;
				}>();
				assert.equal(
					sessSpecBody.upcomingAppointments.find((a) => a.id === tempUpcomingApptId)?.doctorSpecialty,
					"Врач-стоматолог-терапевт",
				);
				assert.equal(
					sessSpecBody.pastVisits.find((v) => v.id === tempPastVisitId)?.doctorSpecialty,
					"Врач-стоматолог-терапевт",
				);

				const slotsSpec = await app.inject({
					method: "GET",
					url: `/api/telegram/webapp/slots?organizationId=${TEST_ORG_ID}`,
				});
				assert.equal(slotsSpec.statusCode, 200, slotsSpec.body);
				const slotsSpecDoc = slotsSpec
					.json<{ schedule: Array<{ doctors: Array<{ doctorId: string; specialty: string | null }> }> }>()
					.schedule[0]?.doctors.find((d) => d.doctorId === DOCTOR_ID);
				assert.ok(slotsSpecDoc);
				assert.equal(slotsSpecDoc.specialty, "Врач-стоматолог-терапевт");

				// 3. Guest name resolution: fullName -> @username -> Гость Telegram (<id>), never "Пациент Telegram"
				for (const [userObj, expectedName] of [
					[{ id: tgFullGuestId, first_name: "Мария", last_name: "Орлова", username: "maria_o" }, "Мария Орлова"],
					[{ id: tgHandleGuestId, first_name: "   ", username: "handle_only" }, "@handle_only"],
					[{ id: tgAnonGuestId, first_name: "" }, `Гость Telegram (${tgAnonGuestId})`],
				] as const) {
					const guestInit = makeInitDataString(
						{ auth_date: authDate, user: JSON.stringify(userObj) },
						BOT_TOKEN,
					);
					const res = await app.inject({
						method: "POST",
						url: "/api/telegram/webapp/session",
						payload: { organizationId: TEST_ORG_ID, initData: guestInit },
					});
					assert.equal(res.statusCode, 200, res.body);
					const body = res.json<{ patient: { id: string; fullName: string } }>();
					createdGuestIds.push(body.patient.id);
					assert.equal(body.patient.fullName, expectedName);
					assert.notEqual(body.patient.fullName, "Пациент Telegram");
				}
			} finally {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx.delete(visits).where(eq(visits.id, tempPastVisitId));
					await tx.delete(appointments).where(eq(appointments.id, tempUpcomingApptId));
					await tx.delete(appointments).where(eq(appointments.id, tempPastApptId));
					await tx.update(users).set({ specialties: origSpecialties }).where(eq(users.id, DOCTOR_ID));
					for (const guestId of createdGuestIds) {
						await tx.delete(patients).where(eq(patients.id, guestId));
					}
				});
			}
		});

		it("GET /api/telegram/loyalty/referral-link/:patientId returns link", async () => {
			const resp = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(),
			});

			assert.equal(resp.statusCode, 200, resp.body);
			const body = JSON.parse(resp.body);
			assert.ok(body.deepLink);
			assert.ok(body.shareText);
		});

		it("GET /api/telegram/loyalty/retention-radar returns churn candidates", async () => {
			const resp = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/retention-radar?organizationId=${TEST_ORG_ID}&months=6`,
				headers: staffHeaders(),
			});

			assert.equal(resp.statusCode, 200, resp.body);
			const body = JSON.parse(resp.body);
			assert.equal(body.success, true);
			assert.ok(Array.isArray(body.candidates));
			assert.ok(body.candidates.length > 0);
		});

		it("GET /api/telegram/family/members/:patientId returns family members", async () => {
			const resp = await app.inject({
				method: "GET",
				url: `/api/telegram/family/members/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(),
			});

			assert.equal(resp.statusCode, 200, resp.body);
			const body = JSON.parse(resp.body);
			assert.ok(body.family);
			assert.ok(body.family.members.length >= 2);
		});
	});

	// ========================================================================
	// 8. TELEGRAM BOT WEBHOOK ДИСПЕТЧЕРИЗАЦИЯ
	// ========================================================================
	describe("8. Telegram Bot Webhook Dispatch Integration", () => {
		it("handles /start ref_... deep link in webhook and outputs webapp button", async () => {
			const referralUpdateId = 887_000_000 + randomInt(1, 10_000_000);
			const webhookChatId = 780_000_000 + randomInt(1, 10_000_000);
			const updatePayload = {
				update_id: referralUpdateId,
				message: {
					message_id: 55441,
					chat: { id: webhookChatId, type: "private" },
					from: {
						id: webhookChatId,
						first_name: "Новый",
						last_name: "Друг",
						username: "new_friend_ref",
					},
					text: `/start ref_${REFERRER_PATIENT_ID}`,
				},
			};

			const resp = await app.inject({
				method: "POST",
				url: `/api/telegram/webhook/${TEST_ORG_ID}`,
				headers: {
					"content-type": "application/json",
					"x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
				},
				payload: updatePayload,
			});

			assert.equal(resp.statusCode, 200);
			const body = JSON.parse(resp.body);
			assert.equal(body.ok, true);
			assert.equal(body.action, "telegram_referral_start_handled");
			assert.ok(body.suggestedReply?.replace(/[\u00a0\u202f\s]+/g, " ").includes("1 000 ₽"));
			assert.ok(body.suggestedReplyMarkup);
		});

		it("handles nps: callback query in webhook and responds with appropriate rating flow", async () => {
			const npsUpdateId = 897_000_000 + randomInt(1, 10_000_000);
			const npsChatId = 790_000_000 + randomInt(1, 10_000_000);
			const updatePayload = {
				update_id: npsUpdateId,
				callback_query: {
					id: `cb_nps_${npsUpdateId}`,
					chat: { id: npsChatId, type: "private" },
					from: { id: npsChatId, first_name: "Пациент" },
					data: `nps:${APPT_NPS_ID}:5`,
				},
			};

			const resp = await app.inject({
				method: "POST",
				url: `/api/telegram/webhook/${TEST_ORG_ID}`,
				headers: {
					"content-type": "application/json",
					"x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
				},
				payload: updatePayload,
			});

			assert.equal(resp.statusCode, 200);
			const body = JSON.parse(resp.body);
			assert.equal(body.ok, true);
			assert.equal(body.action, "telegram_nps_external_review_routed");
			assert.ok(body.suggestedReply?.includes("высшую оценку"));
		});
	});

	// ========================================================================
	// 9. ПОСЛЕОПЕРАЦИОННЫЙ ТРИАЖ И АВТО-ОПРОС 24Ч (SURGERY VS THERAPY)
	// ========================================================================
	describe("9. Post-Surgery Tele-Care & 24h Triage Survey Scheduling Engine", () => {
		const SURGERY_VISIT_ID = fixtureUuid("tg-referral-loyalty-test", 20);
		const THERAPY_VISIT_ID = fixtureUuid("tg-referral-loyalty-test", 21);
		const SURGERY_APPT_ID = fixtureUuid("tg-referral-loyalty-test", 22);
		const THERAPY_APPT_ID = fixtureUuid("tg-referral-loyalty-test", 23);

		it("schedules 4-stage post-op care pipeline and enqueues 3h task for complex surgery", async () => {
			const res = await TelegramPostOpCarePipeline.schedulePostVisitSurveyIfNeeded({
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
				visitId: SURGERY_VISIT_ID,
				patientId: REFERRER_PATIENT_ID,
				doctorId: DOCTOR_ID,
				appointmentId: SURGERY_APPT_ID,
				diagnosis: "К01.1 Дистопия зуба 38, хронический периодонтит",
				treatmentPlan: "Сложное удаление зуба мудрости 38 с выкраиванием слизисто-надкостничного лоскута",
			});

			assert.equal(res.isSurgery, true);
			assert.equal(res.scheduled, true);
			assert.ok(res.planId);

			const plan = TelegramPostOpCarePipeline.getPlanByVisitId(SURGERY_VISIT_ID);
			assert.ok(plan);
			assert.equal(plan.stages.length, 4);
			assert.equal(plan.stages[0]?.stage, "3_hours");
			assert.equal(plan.stages[1]?.stage, "day_1");
			assert.equal(plan.stages[2]?.stage, "day_3");
			assert.equal(plan.stages[3]?.stage, "day_7");
		});

		it("schedules 24-hour follow-up survey in communicationTasks for therapeutic visit", async () => {
			const res = await TelegramPostOpCarePipeline.schedulePostVisitSurveyIfNeeded({
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
				visitId: THERAPY_VISIT_ID,
				patientId: REFERRER_PATIENT_ID,
				doctorId: DOCTOR_ID,
				appointmentId: THERAPY_APPT_ID,
				diagnosis: "К02.1 Кариес дентина 2.5",
				treatmentPlan: "Препарирование кариозной полости, пломба световой композит",
			});

			assert.equal(res.isSurgery, false);
			assert.equal(res.scheduled, true);
			assert.ok(res.taskId);
			const scheduledTaskId = res.taskId;

			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				const [task] = await tx
					.select()
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, TEST_ORG_ID),
							eq(communicationTasks.id, scheduledTaskId),
						),
					);
				assert.ok(task);
				assert.equal(task.workflowCode, "POST_VISIT_CHECKUP");
				assert.equal(task.intent, "post_visit_instruction");
				assert.equal(task.channel, "telegram");
				assert.ok(task.title.includes("24 часа"));
			});
		});

		it("guarantees idempotency: duplicate scheduling returns scheduled=false", async () => {
			const dupRes = await TelegramPostOpCarePipeline.schedulePostVisitSurveyIfNeeded({
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
				visitId: THERAPY_VISIT_ID,
				patientId: REFERRER_PATIENT_ID,
				doctorId: DOCTOR_ID,
				appointmentId: THERAPY_APPT_ID,
				diagnosis: "К02.1 Кариес дентина 2.5",
			});

			assert.equal(dupRes.scheduled, false);
		});

		it("handles 24h therapeutic survey callbacks (high_bite adjustment and pain alert)", async () => {
			// 1. Опрос: Всё отлично
			const okRes = await TelegramPostOpCarePipeline.handlePostOpCallback({
				callbackData: "postop:therapy:ok",
				callbackQueryId: "cb_therapy_1",
				chatFingerprint: "fp_test",
				chatId: "123456",
				messageId: 901,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
			});
			assert.equal(okRes.handled, true);
			assert.ok(okRes.screen?.text.includes("Отлично"));

			// 2. Опрос: Завышение пломбы по прикусу -> задача администратору
			const biteRes = await TelegramPostOpCarePipeline.handlePostOpCallback({
				callbackData: "postop:therapy:high_bite",
				callbackQueryId: "cb_therapy_2",
				chatFingerprint: "fp_test",
				chatId: "123456",
				messageId: 902,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
			});
			assert.equal(biteRes.handled, true);
			assert.ok(biteRes.screen?.text.includes("Коррекция"));

			// 3. Опрос: Боль/чувствительность -> алерт начмеду
			const painRes = await TelegramPostOpCarePipeline.handlePostOpCallback({
				callbackData: "postop:therapy:pain",
				callbackQueryId: "cb_therapy_3",
				chatFingerprint: "fp_test",
				chatId: "123456",
				messageId: 903,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
				clinicId: CLINIC_ID,
			});
			assert.equal(painRes.handled, true);
			assert.ok(painRes.screen?.text.includes("чувствительности"));
		});
	});

	describe("10. Security: Staff-Mode BOLA, UUID Validation & FORCE RLS Isolation", () => {
		it("rejects unauthenticated requests with spoofed x-organization-id / ?organizationId with 401", async () => {
			const spoofHeaders = {
				[ORGANIZATION_HEADER]: TEST_ORG_ID,
				organizationid: TEST_ORG_ID,
			};
			for (const req of [
				{ method: "GET" as const, url: `/api/telegram/loyalty/referral-link/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}` },
				{ method: "GET" as const, url: `/api/telegram/loyalty/retention-radar?organizationId=${TEST_ORG_ID}&months=6` },
				{ method: "GET" as const, url: `/api/telegram/family/members/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}` },
				{
					method: "POST" as const,
					url: "/api/telegram/loyalty/process-referral",
					payload: {
						organizationId: TEST_ORG_ID,
						refereeTelegramChatId: 799_000_001,
						startPayload: `ref_${REFERRER_PATIENT_ID}`,
					},
				},
			]) {
				const res = await app.inject({
					method: req.method,
					url: req.url,
					headers: {
						...spoofHeaders,
						...(req.method === "POST" ? { "content-type": "application/json", "idempotency-key": randomUUID() } : {}),
					},
					...(req.payload ? { payload: req.payload } : {}),
				});
				assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
			}
		});

		it("rejects non-UUID patientId on referral-link and family/members with 400 ValidationError", async () => {
			const badRef = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/not-a-uuid?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(),
			});
			assert.equal(badRef.statusCode, 400, badRef.body);
			assert.equal(JSON.parse(badRef.body).error, "ValidationError");

			const badFamily = await app.inject({
				method: "GET",
				url: `/api/telegram/family/members/not-a-uuid?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(),
			});
			assert.equal(badFamily.statusCode, 400, badFamily.body);
			assert.equal(JSON.parse(badFamily.body).error, "ValidationError");
		});

		it("blocks cross-tenant or unknown patientId in staff mode with 404/403 and enforces FORCE RLS", async () => {
			const missingPatientId = "00000000-0000-4000-8000-000000009999";
			const res = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${missingPatientId}?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(),
			});
			assert.equal(res.statusCode, 404, res.body);
			assert.equal(JSON.parse(res.body).error, "PatientNotFound");

			const foreignRef = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(true, { spoofOrgId: TEST_ORG_ID }),
			});
			assert.equal(foreignRef.statusCode, 404, foreignRef.body);
			assert.equal(JSON.parse(foreignRef.body).error, "PatientNotFound");

			const foreignFamily = await app.inject({
				method: "GET",
				url: `/api/telegram/family/members/${REFERRER_PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: staffHeaders(true, { spoofOrgId: TEST_ORG_ID }),
			});
			assert.equal(foreignFamily.statusCode, 404, foreignFamily.body);
			assert.equal(JSON.parse(foreignFamily.body).error, "PatientNotFound");

			const foreignRadar = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/retention-radar?organizationId=${TEST_ORG_ID}&months=6`,
				headers: staffHeaders(true, { spoofOrgId: TEST_ORG_ID }),
			});
			assert.equal(foreignRadar.statusCode, 200, foreignRadar.body);
			assert.equal(JSON.parse(foreignRadar.body).candidates.length, 0);

			const foreignProcess = await app.inject({
				method: "POST",
				url: "/api/telegram/loyalty/process-referral",
				headers: {
					...staffHeaders(true, { idempotency: true, spoofOrgId: TEST_ORG_ID }),
					"content-type": "application/json",
				},
				payload: {
					organizationId: TEST_ORG_ID,
					refereeTelegramChatId: 799_000_002,
					startPayload: `ref_${REFERRER_PATIENT_ID}`,
				},
			});
			assert.equal(foreignProcess.statusCode, 403, foreignProcess.body);

			const tables = [
				"patients",
				"patient_bonus_balances",
				"patient_referrals",
				"communication_tasks",
				"dente_telegram_chat_links",
			];
			await withTxLocalRlsTesterRole(
				{ tenantId: FOREIGN_ORG_ID, selectTables: tables },
				async (tx) => {
					assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, TEST_ORG_ID))).length, 0);
					assert.equal((await tx.select({ id: patientBonusBalances.id }).from(patientBonusBalances).where(eq(patientBonusBalances.organizationId, TEST_ORG_ID))).length, 0);
					assert.equal((await tx.select({ id: patientReferrals.id }).from(patientReferrals).where(eq(patientReferrals.organizationId, TEST_ORG_ID))).length, 0);
					assert.equal((await tx.select({ id: communicationTasks.id }).from(communicationTasks).where(eq(communicationTasks.organizationId, TEST_ORG_ID))).length, 0);
					assert.equal((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, TEST_ORG_ID))).length, 0);
				},
			);
			await withTxLocalRlsTesterRole(
				{ tenantId: TEST_ORG_ID, selectTables: tables },
				async (tx) => {
					assert.ok((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, TEST_ORG_ID))).length >= 3);
					assert.ok((await tx.select({ id: patientBonusBalances.id }).from(patientBonusBalances).where(eq(patientBonusBalances.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: patientReferrals.id }).from(patientReferrals).where(eq(patientReferrals.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: communicationTasks.id }).from(communicationTasks).where(eq(communicationTasks.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, TEST_ORG_ID))).length >= 1);
				},
			);
		});

		it("rejects confirmFamilyAppointment for unrelated/cross-tenant appointment", async () => {
			const foreignApptId = "00000000-0000-4000-8000-000000009998";
			const res = await TelegramReferralLoyaltyService.confirmFamilyAppointment(
				TEST_ORG_ID,
				REFERRER_PATIENT_ID,
				foreignApptId,
			);
			assert.equal(res.success, false);
		});
	});
});
