import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	appointments,
	chairs,
	clinics,
	communicationTasks,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	configuredBotToken,
	configuredClinicOwnedBotToken,
	configuredSharedBotToken,
	isExplicitlyPinnedTelegramEnvOrg,
	resolveSingleOrgTelegramEnvBotToken,
} from "../../routes/telegram/telegramBotConfigResolver.js";
import {
	denteTelegramBotSettings,
	resolveDenteTelegramOutboxRuntimeScope,
} from "../../routes/telegram/canonicalStore/telegramRuntimeDefaults.js";
import { resolveTelegramRuntimeContextWithDb } from "../../routes/telegram/telegramRuntimeResolver.js";
import { registerPortalTelegramAuthRoutes } from "../../routes/portal/portalTelegramAuthRoutes.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import { registerShiftRoutes } from "../../routes/shifts/index.js";
import { registerTelegramReferralActionRoutes } from "../../routes/telegramBotLoyalty/telegramReferralActionHandlers.js";
import { registerTelegramWebAppSessionRoutes } from "../../routes/telegramBotLoyalty/telegramWebAppSessionHandlers.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { TelegramIntercomStaffNotifier } from "../../services/telegram/hosting/intercomStaffNotifier.js";
import { TelegramPostOpCarePipeline } from "../../services/telegram/postOpCare/postOpPipelineCore.js";
import {
	TelegramTokenVault,
	TelegramTokenVaultAuthenticationError,
} from "../../services/telegram/TelegramTokenVault.js";
import { reconcileOrganizationLedgerIntegrityInTx } from "../../services/finance/ledgerIntegrityReconciler.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { hashTelegramChatFingerprint } from "../../utils/telegramChatHash.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const withFixtureTenant = withTenantWriteCtx;

const NAMESPACE = "batch550-tg-env-tz";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const CLINIC_A = fixtureUuid(NAMESPACE, 3);
const CHAIR_A = fixtureUuid(NAMESPACE, 4);
const DOCTOR_A = fixtureUuid(NAMESPACE, 5);
const PATIENT_A = fixtureUuid(NAMESPACE, 6);
const VISIT_A = fixtureUuid(NAMESPACE, 7);
const PATIENT_B = fixtureUuid(NAMESPACE, 8);

const GLOBAL_ENV_TOKEN = "999888777:AAHGlobalEnvBotTokenMustNotLeak123456";
const CLINIC_A_TOKEN = "111222333:AAHClinicAOwnVaultTokenOnly65432100";
const CLINIC_A_OWN_ENV_JSON_TOKEN = "444555666:AAHPerOrgEnvJsonTokenOnly78901234";
const TEST_SECRET = "batch550-synthetic-auth-secret-minimum-32-characters";
const TEST_VAULT_KEY = "batch550-synthetic-tg-vault-master-key-32bytes";

const errorSchema = z.object({ error: z.string() }).passthrough();
const bookingResponseSchema = z
	.object({
		success: z.boolean(),
		status: z.string(),
		requiresConfirmation: z.boolean(),
	})
	.passthrough();
const shiftSummarySchema = z
	.object({
		success: z.boolean(),
		delivered: z.boolean(),
		configured: z.boolean(),
	})
	.passthrough();

function buildSignedTelegramInitData(botToken: string, userId: number): string {
	const authDate = Math.floor(Date.now() / 1000);
	const userJson = JSON.stringify({
		id: userId,
		first_name: "Пациент",
		username: "tg_batch550",
	});
	const params = new URLSearchParams({
		auth_date: String(authDate),
		user: userJson,
	});
	const dataCheckString = Array.from(params.entries())
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([k, v]) => `${k}=${v}`)
		.join("\n");
	const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
	const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
	params.set("hash", hash);
	return params.toString();
}

describe("Batch550: Telegram env fallback isolation (multi-org) & TZ SSOT", () => {
	const savedEnv: Record<string, string | undefined> = {};
	const managedKeys = [
		"NODE_ENV",
		"AUTH_TOKEN_SECRET",
		"TELEGRAM_TOKEN_VAULT_MASTER_KEY",
		"DENTE_TELEGRAM_BOT_TOKEN",
		"TELEGRAM_BOT_TOKEN",
		"DENTE_TELEGRAM_OWN_BOT_TOKEN",
		"DENTE_TELEGRAM_CLINIC_BOT_TOKEN",
		"DENTE_TELEGRAM_ORGANIZATION_ID",
		"DENTE_TELEGRAM_CLINIC_BOTS_JSON",
		"TELEGRAM_MANAGEMENT_CHAT_ID",
		"TELEGRAM_CLINIC_CHAT_ID",
		"DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE",
		"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
		"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
		"DENTE_DEV_ALLOW_HEADER_ORG",
	] as const;

	const originalFetch = globalThis.fetch;
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenA = "";

	before(async () => {
		for (const key of managedKeys) {
			savedEnv[key] = process.env[key];
		}

		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.TELEGRAM_TOKEN_VAULT_MASTER_KEY = TEST_VAULT_KEY;
		process.env.DENTE_TELEGRAM_BOT_TOKEN = GLOBAL_ENV_TOKEN;
		process.env.TELEGRAM_BOT_TOKEN = GLOBAL_ENV_TOKEN;
		process.env.DENTE_TELEGRAM_OWN_BOT_TOKEN = GLOBAL_ENV_TOKEN;
		process.env.DENTE_TELEGRAM_CLINIC_BOT_TOKEN = GLOBAL_ENV_TOKEN;
		process.env.TELEGRAM_MANAGEMENT_CHAT_ID = "777000111";
		process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_ORGANIZATION_ID");
		Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_CLINIC_BOTS_JSON");
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А (Batch550)",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workingDays: [0, 1, 2, 3, 4, 5, 6],
					workdayStart: "08:00",
					workdayEnd: "21:00",
					appointmentBufferMinutes: 0,
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кабинет 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Тестовый Врач",
				email: "doc.b550@dente.local",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
				workingHours: {
					workingDays: [0, 1, 2, 3, 4, 5, 6],
					startTime: "08:00",
					endTime: "21:00",
				},
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент А",
				phone: "+79995501122",
				status: "active",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б (Batch550)",
				clinicMode: "small_clinic",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б",
				phone: "+79995503344",
				status: "active",
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A, type: "clinic" }, TEST_SECRET, 3600);
		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Тестовый Врач",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await app.register(
			async (portalApp) => {
				await registerPortalTelegramAuthRoutes(portalApp);
			},
			{ prefix: "/api/portal" },
		);
		await app.register(registerPublicBookingRoutes, { prefix: "/api/public/booking" });
		await registerTelegramWebAppSessionRoutes(app);
		await registerTelegramReferralActionRoutes(app);
		await registerShiftRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const key of managedKeys) {
			const prev = savedEnv[key];
			if (prev === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = prev;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. Bot config resolver & runtime scope fail-closed without explicit single-org grant", async () => {
		assert.equal(await resolveSingleOrgTelegramEnvBotToken(ORG_A), null);
		assert.equal(configuredSharedBotToken(), null);
		assert.equal(configuredSharedBotToken({ allowGlobalEnvFallback: true }), GLOBAL_ENV_TOKEN);
		assert.equal(
			configuredBotToken({ ...denteTelegramBotSettings, organizationId: ORG_A, mode: "shared_dente_bot" }),
			null,
		);
		assert.equal(
			configuredClinicOwnedBotToken({ ...denteTelegramBotSettings, organizationId: ORG_A, mode: "clinic_owned_bot" }),
			null,
		);
		assert.equal(isExplicitlyPinnedTelegramEnvOrg(ORG_A), false);

		process.env.DENTE_TELEGRAM_CLINIC_BOTS_JSON = JSON.stringify([
			{
				organizationId: ORG_A,
				botUsername: "clinica_b550_bot",
				botToken: CLINIC_A_OWN_ENV_JSON_TOKEN,
				webhookSecret: "wh-secret-a",
			},
		]);
		try {
			assert.equal(
				configuredClinicOwnedBotToken({ ...denteTelegramBotSettings, organizationId: ORG_A, mode: "clinic_owned_bot" }),
				CLINIC_A_OWN_ENV_JSON_TOKEN,
			);
			assert.equal(
				configuredClinicOwnedBotToken({ ...denteTelegramBotSettings, organizationId: ORG_B, mode: "clinic_owned_bot" }),
				null,
			);
		} finally {
			Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_CLINIC_BOTS_JSON");
		}

		const outboxScope = resolveDenteTelegramOutboxRuntimeScope({
			settings: { ...denteTelegramBotSettings, organizationId: ORG_A },
		});
		assert.equal(outboxScope.botTokenConfigured, false);
		const outboxScopeExplicit = resolveDenteTelegramOutboxRuntimeScope({
			settings: { ...denteTelegramBotSettings, organizationId: ORG_A },
			allowGlobalEnvFallback: true,
		});
		assert.equal(outboxScopeExplicit.botTokenConfigured, true);

		const runtimeNoDb = await resolveTelegramRuntimeContextWithDb(ORG_A);
		if (runtimeNoDb.ok) {
			assert.equal(runtimeNoDb.context.botToken, null);
			assert.equal(runtimeNoDb.context.tokenConfigured, false);
		} else {
			assert.equal(runtimeNoDb.statusCode, 404);
		}
	});

	test("2. resolveTelegramRuntimeContextWithDb propagates vault decrypt error instead of falling back to global env", async () => {
		const encryptedForB = TelegramTokenVault.encryptToken(CLINIC_A_TOKEN, ORG_B);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				botConfigId: `clinic_owned_bot:${ORG_A}:corrupt_bot`,
				mode: "clinic_owned_bot",
				ownBotUsername: "corrupt_b550_bot",
				tokenSecretRef: encryptedForB,
				isActive: true,
			});
		});
		try {
			await assert.rejects(
				() => resolveTelegramRuntimeContextWithDb(ORG_A),
				(err: unknown) => err instanceof TelegramTokenVaultAuthenticationError,
			);
		} finally {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
			});
		}
	});

	test("3. Portal auth, WebApp session, and referral-link refuse global env tokens and env orgId in multi-org", async () => {
		const initData = buildSignedTelegramInitData(GLOBAL_ENV_TOKEN, 550001);

		const portalRes = await app.inject({
			method: "POST",
			url: "/api/portal/auth/telegram-webapp",
			payload: { organizationId: ORG_A, initData },
		});
		assert.equal(portalRes.statusCode, 503, portalRes.body);
		assert.equal(errorSchema.parse(portalRes.json()).error, "ConfigurationError");

		const webAppRes = await app.inject({
			method: "POST",
			url: "/api/telegram/webapp/session",
			payload: { organizationId: ORG_A, initData },
		});
		assert.equal(webAppRes.statusCode, 503, webAppRes.body);
		assert.equal(errorSchema.parse(webAppRes.json()).error, "TELEGRAM_INTEGRATION_NOT_CONFIGURED");

		process.env.DENTE_TELEGRAM_ORGANIZATION_ID = ORG_A;
		try {
			const missingOrgRes = await app.inject({
				method: "GET",
				url: `/api/telegram/loyalty/referral-link/${PATIENT_A}?initData=${encodeURIComponent(initData)}`,
			});
			assert.equal(missingOrgRes.statusCode, 400, missingOrgRes.body);
			assert.equal(errorSchema.parse(missingOrgRes.json()).error, "MissingOrgId");
		} finally {
			Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_ORGANIZATION_ID");
		}

		const referralRes = await app.inject({
			method: "GET",
			url: `/api/telegram/loyalty/referral-link/${PATIENT_A}?organizationId=${ORG_A}&initData=${encodeURIComponent(initData)}`,
		});
		assert.equal(referralRes.statusCode, 503, referralRes.body);
		assert.equal(errorSchema.parse(referralRes.json()).error, "TELEGRAM_INTEGRATION_NOT_CONFIGURED");
	});

	test("4. Intercom staff notifier ignores global env token and uses tenant DB vault token only", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			requestedUrls.push(String(input));
			return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.delete(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, ORG_A));
			await tx.insert(denteTelegramChatLinks).values({
				organizationId: ORG_A,
				subjectType: "staff",
				subjectId: DOCTOR_A,
				chatFingerprint: hashTelegramChatFingerprint("550999"),
				chatTransportRef: "550999",
				status: "active",
			});
		});

		try {
			// No bot config in DB -> must NOT use GLOBAL_ENV_TOKEN
			const noConfigRes = await TelegramIntercomStaffNotifier.dispatchIntercomPingToTelegramStaff({
				organizationId: ORG_A,
				messageId: randomUUID(),
				senderName: "Врач",
				content: "Нужна помощь",
				urgency: "normal",
			});
			assert.equal(noConfigRes.notifiedCount, 0);
			assert.equal(requestedUrls.length, 0);

			// With tenant DB bot config -> must use CLINIC_A_TOKEN, NEVER GLOBAL_ENV_TOKEN
			const encClinicToken = TelegramTokenVault.encryptToken(CLINIC_A_TOKEN, ORG_A);
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(denteTelegramBotConfigs).values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					botConfigId: `clinic_owned_bot:${ORG_A}:intercom_bot`,
					mode: "clinic_owned_bot",
					ownBotUsername: "intercom_b550_bot",
					tokenSecretRef: encClinicToken,
					isActive: true,
				});
			});

			const withConfigRes = await TelegramIntercomStaffNotifier.dispatchIntercomPingToTelegramStaff({
				organizationId: ORG_A,
				messageId: randomUUID(),
				senderName: "Врач",
				content: "Нужна помощь",
				urgency: "normal",
			});
			assert.equal(withConfigRes.notifiedCount, 1);
			assert.equal(requestedUrls.length, 1);
			assert.ok(requestedUrls[0]?.includes(encodeURIComponent(CLINIC_A_TOKEN)));
			assert.equal(requestedUrls[0]?.includes(encodeURIComponent(GLOBAL_ENV_TOKEN)), false);
		} finally {
			globalThis.fetch = originalFetch;
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
				await tx.delete(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, ORG_A));
			});
		}
	});

	test("5. PostOpCare, publicBooking, and shift summary do not leak global env Telegram token or chat id", async () => {
		const requestedUrls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			requestedUrls.push(String(input));
			return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		try {
			// PostOpCare: without DB bot config, patient with phone must NOT route to telegram via global env
			const surveyRes = await TelegramPostOpCarePipeline.schedulePostVisitSurveyIfNeeded({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				visitId: VISIT_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				treatmentPlan: "Лечение кариеса 16",
			});
			assert.equal(surveyRes.scheduled, true);
			assert.ok(surveyRes.taskId);
			await withFixtureTenant(ORG_A, async (tx) => {
				const [task] = await tx
					.select({ channel: communicationTasks.channel })
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, ORG_A),
							eq(communicationTasks.id, surveyRes.taskId ?? ""),
						),
					)
					.limit(1);
				assert.equal(task?.channel, "whatsapp");
			});

			// PublicBooking: initData signed with GLOBAL_ENV_TOKEN must NOT confirm booking or throw nested-TX error
			const initData = buildSignedTelegramInitData(GLOBAL_ENV_TOKEN, 550777);
			// Pick next Monday (always a working day even if today+2 lands on Sunday)
			const bookingDate = new Date(Date.now() + 2 * 24 * 3600_000);
			while (bookingDate.getUTCDay() === 0) {
				bookingDate.setUTCDate(bookingDate.getUTCDate() + 1);
			}
			bookingDate.setUTCHours(4, 0, 0, 0); // 14:00 Asia/Vladivostok
			const tomorrowStart = bookingDate;
			const tomorrowEnd = new Date(tomorrowStart.getTime() + 30 * 60_000);
			const bookRes = await app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_A}/book`,
				headers: {
					"x-telegram-init-data": initData,
					"idempotency-key": randomUUID(),
				},
				payload: {
					doctorId: DOCTOR_A,
					startsAt: tomorrowStart.toISOString(),
					endsAt: tomorrowEnd.toISOString(),
					patientName: "Тест Брони",
					patientPhone: "+79995508899",
					hasAgreedToPrivacy: true,
				},
			});
			assert.equal(bookRes.statusCode, 200, bookRes.body);
			const parsedBooking = bookingResponseSchema.parse(bookRes.json());
			assert.equal(parsedBooking.status, "preliminary");
			assert.equal(parsedBooking.requiresConfirmation, true);

			// Shifts summary: even WITH a tenant DB bot config, must NOT use global TELEGRAM_MANAGEMENT_CHAT_ID in multi-org
			const encShiftToken = TelegramTokenVault.encryptToken(CLINIC_A_TOKEN, ORG_A);
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
				await tx.insert(denteTelegramBotConfigs).values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					botConfigId: `clinic_owned_bot:${ORG_A}:shift_bot`,
					mode: "clinic_owned_bot",
					ownBotUsername: "shift_b550_bot",
					tokenSecretRef: encShiftToken,
					isActive: true,
				});
			});
			try {
				const shiftRes = await app.inject({
					method: "POST",
					url: "/api/shifts/send-shift-summary",
					headers: {
						"x-dente-clinic-token": clinicTokenA,
						"x-dente-staff-token": staffTokenA,
					},
					payload: {
						doctorFullName: "Тестовый Врач",
						channel: "telegram",
					},
				});
				assert.equal(shiftRes.statusCode, 200, shiftRes.body);
				const parsedShift = shiftSummarySchema.parse(shiftRes.json());
				assert.equal(parsedShift.delivered, false);
				assert.equal(parsedShift.configured, false);
				assert.equal(requestedUrls.length, 0);
			} finally {
				await withFixtureTenant(ORG_A, async (tx) => {
					await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
				});
			}
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	test("6. ledgerIntegrityReconciler runs cleanly for non-MSK clinic timezone (Asia/Vladivostok)", async () => {
		const report = await withFixtureTenant(ORG_A, async (tx) =>
			reconcileOrganizationLedgerIntegrityInTx(tx, ORG_A),
		);
		assert.equal(report.ok, true);
		assert.equal(report.organizationId, ORG_A);
		assert.equal(report.discrepancies.length, 0);
	});
});
