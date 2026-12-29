/**
 * revenueAutopilotAndCockpit6G.test.ts
 *
 * 6Г PG18 + мутационно-устойчивые тесты полного сквозного контура REV-BUG-01..12:
 *  - REV-BUG-01: pushDispatcher расшифровывает chatTransportRef (никогда chatIdLast4) + честный отказ без токена
 *  - REV-BUG-02: digestBuilders использует clinics.timezone (Asia/Vladivostok vs UTC) и *Kopecks BIGINT
 *  - REV-BUG-03: cockpitService строгий RBAC (owner/chief_doctor/solo_doctor vs administrator/doctor), реальный UUID, 4 кнопки
 *  - REV-BUG-04: abandonedTreatmentHunterDaemon — реляционные запросы, 0 фейковых сумм, 0 утечек 323-ФЗ, PG18 очередь
 *  - REV-BUG-05: daemonScheduler вычисляет расписание по clinics.timezone (Vladivostok 08:00 vs Moscow 01:00)
 *  - REV-BUG-06/07/12: channelRouter Vault-секреты + replyMarkup, dispatcherCore intent + каскад на not_configured + SMS-квота/consent, kill-switch
 *  - REV-BUG-08: onAppointmentSlotFreed гарды + отмена по /api/p/:code + исключение отменившего пациента
 *  - REV-BUG-09: 1–5★ репутационный щит в ReviewCollectionPlugin + delayed NPS на completed
 *  - REV-BUG-10: missedCallService 60s перехват + telephonyWebhookEndedService постановка STT вне TX
 *  - REV-BUG-11: planCloser через communicationOutbox + уважение STOP-согласия
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { endPool } from "../db/client.js";
import {
	appointmentWaitlists,
	appointments,
	clinics,
	communicationOutbox,
	communicationSettings,
	communicationTasks,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	organizations,
	patientCommunicationConsents,
	patients,
	payments,
	portalBudgetTokens,
	proactiveClinicalAlerts,
	systemBackgroundJobs,
	treatmentPlanPriceFreezeTokens,
	treatmentPlans,
	treatmentPlanStages,
	uisSmsChatQuotas,
	users,
} from "../db/schema.js";
import { registerAppointmentsRoutes } from "../routes/appointments.js";
import { registerPublicAppointmentActionRoutes } from "../routes/publicAppointmentActions.js";
import { handleEndedEvent } from "../routes/telephony/telephonyWebhookEndedService.js";
import { authTokenSecret } from "../security/authSecret.js";
import { ReviewCollectionPlugin } from "../services/bots/plugins/ReviewCollectionPlugin.js";
import { issueAppointmentActionLinks } from "../services/communications/appointmentActionLinks.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	resolveChannelCredentials,
	sendThroughChannel,
} from "../services/communications/channelRouter.js";
import {
	dispatchDueMessages,
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../services/communications/dispatcher.js";
import { describeAutomaticSending } from "../services/communications/dispatchWorker.js";
import { MessageTemplateEngine } from "../services/communications/MessageTemplateEngine.js";
import { runWeeklyRetentionScan } from "../services/daemons/abandonedTreatmentHunterDaemon.js";
import { DaemonScheduler } from "../services/daemons/daemonScheduler.js";
import { persistRetentionSummaries } from "../services/daemons/proactiveAlertsRepository.js";
import { runAppointmentSlotFreed } from "../services/revenue/gapFiller/onAppointmentSlotFreed.js";
import { upsertClinicSecret } from "../services/settings/clinicSecretVaultService.js";
import { applySettingsBatchUpdate } from "../services/settings/clinicSettingsEngine.js";
import { TelegramTreatmentPlanCloserService } from "../services/telegram/TelegramTreatmentPlanCloserService.js";
import {
	clearInMemoryStaffTokensForTest,
	TelegramStaffCockpitService,
} from "../services/telegram/TelegramStaffCockpitService.js";
import { MissedCallService } from "../services/telephony/missedCallService.js";
import { encryptTelegramChatId } from "../utils/telegramChatRef.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "revAutopilot6G";
const ORG_VLADIVOSTOK = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const CLINIC_VLAD = fixtureUuid(NS, 10);
const CLINIC_SOLO = fixtureUuid(NS, 11);
const OWNER_ID = fixtureUuid(NS, 20);
const DOCTOR_ID = fixtureUuid(NS, 21);
const ADMIN_ID = fixtureUuid(NS, 22);
const SOLO_DOCTOR_ID = fixtureUuid(NS, 23);
const PATIENT_1 = fixtureUuid(NS, 30);
const PATIENT_2 = fixtureUuid(NS, 31);
const PATIENT_3 = fixtureUuid(NS, 32);
const PLAN_1 = fixtureUuid(NS, 40);
const PLAN_2 = fixtureUuid(NS, 41);
const APPT_FUTURE_CANCEL = fixtureUuid(NS, 50);
const APPT_PUBLIC_CANCEL = fixtureUuid(NS, 51);
const APPT_COMPLETED = fixtureUuid(NS, 52);
const APPT_PAST = fixtureUuid(NS, 53);

describe("Revenue Autopilot & Telegram Cockpit 6G PG18 Suite (REV-BUG-01..12)", () => {
	let dbAvailable = true;
	const originalFetch = globalThis.fetch;
	const prevEncKey = process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY;
	const prevAppSecret = process.env.APP_SECRET;
	const prevKill = process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
	const prevTgTok = process.env.DENTE_TELEGRAM_BOT_TOKEN;
	const prevTgTok2 = process.env.TELEGRAM_BOT_TOKEN;
	const prevNodeEnv = process.env.NODE_ENV;
	const prevDemoMode = process.env.DENTE_DEMO_MODE;
	const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;

	before(async () => {
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY =
			"1234567890123456789012345678901234567890123456789012345678901234";
		process.env.APP_SECRET =
			"test-app-secret-for-keyring-123456789012345678901234567890";
		delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
		delete process.env.DENTE_DEMO_MODE;
		delete process.env.DENTE_DEMO_SHOWCASE;
		clearInMemoryStaffTokensForTest();

		try {
			await purgeFixtureOrganizations([ORG_VLADIVOSTOK, ORG_SOLO]);

			await withFixtureTenant(ORG_VLADIVOSTOK, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_VLADIVOSTOK,
						name: "Клиника Восток-Дент",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();

				await tx
					.insert(clinics)
					.values({
						id: CLINIC_VLAD,
						organizationId: ORG_VLADIVOSTOK,
						name: "Восток-Дент Владивосток",
						timezone: "Asia/Vladivostok",
					})
					.onConflictDoNothing();

				await tx.delete(patientCommunicationConsents).where(eq(patientCommunicationConsents.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(systemBackgroundJobs).where(eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(proactiveClinicalAlerts).where(eq(proactiveClinicalAlerts.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(uisSmsChatQuotas).where(eq(uisSmsChatQuotas.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(payments).where(eq(payments.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(denteTelegramBotConfigs).where(eq(denteTelegramBotConfigs.organizationId, ORG_VLADIVOSTOK));
				await tx.delete(appointments).where(eq(appointments.organizationId, ORG_VLADIVOSTOK));

				await tx.insert(users).values([
					{
						id: OWNER_ID,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Владелец Олег Сергеевич",
						email: "owner6g@vostok.local",
						role: "owner",
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Врач Мария Андреевна",
						email: "doc6g@vostok.local",
						role: "doctor",
					},
					{
						id: ADMIN_ID,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Регистратор Анна",
						email: "admin6g@vostok.local",
						role: "administrator",
					},
				]).onConflictDoNothing();

				const encDocChat = encryptTelegramChatId("777888999") ?? "";
				const encOwnerChat = encryptTelegramChatId("555666777") ?? "";
				const encAdminChat = encryptTelegramChatId("444555666") ?? "";
				const encPat1Chat = encryptTelegramChatId("333444555") ?? "";

				await tx.insert(patients).values([
					{
						id: PATIENT_1,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Иванов Сергей Петрович",
						phone: "+79141112233",
						status: "active",
					},
					{
						id: PATIENT_2,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Козлова Елена Игоревна",
						phone: "+79142223344",
						status: "active",
					},
					{
						id: PATIENT_3,
						organizationId: ORG_VLADIVOSTOK,
						fullName: "Новиков Алексей Львович",
						phone: "+79143334455",
						status: "active",
					},
				]).onConflictDoNothing();

				await tx.insert(denteTelegramChatLinks).values([
					{
						organizationId: ORG_VLADIVOSTOK,
						subjectType: "staff",
						subjectId: DOCTOR_ID,
						chatFingerprint: "fp_6g_doc",
						chatTransportRef: encDocChat,
						chatIdLast4: "8999",
						status: "active",
					},
					{
						organizationId: ORG_VLADIVOSTOK,
						subjectType: "staff",
						subjectId: OWNER_ID,
						chatFingerprint: "fp_6g_owner",
						chatTransportRef: encOwnerChat,
						chatIdLast4: "6777",
						status: "active",
					},
					{
						organizationId: ORG_VLADIVOSTOK,
						subjectType: "staff",
						subjectId: ADMIN_ID,
						chatFingerprint: "fp_6g_admin",
						chatTransportRef: encAdminChat,
						chatIdLast4: "5666",
						status: "active",
					},
					{
						organizationId: ORG_VLADIVOSTOK,
						subjectType: "patient",
						subjectId: PATIENT_1,
						chatFingerprint: "fp_6g_pat1",
						chatTransportRef: encPat1Chat,
						chatIdLast4: "4555",
						status: "active",
					},
				]).onConflictDoNothing();

				// Payment at 2026-10-05T15:30:00Z = 2026-10-06 01:30 Asia/Vladivostok!
				await tx.insert(payments).values({
					organizationId: ORG_VLADIVOSTOK,
					patientId: PATIENT_1,
					amountKopecks: 123456n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-10-05T15:30:00.000Z"),
				}).onConflictDoNothing();

				// Appointments for gap-filler & completed tests
				const futureStart1 = new Date(Date.now() + 2 * 24 * 3600_000);
				const futureEnd1 = new Date(futureStart1.getTime() + 60 * 60_000);
				const futureStart2 = new Date(Date.now() + 3 * 24 * 3600_000);
				const futureEnd2 = new Date(futureStart2.getTime() + 45 * 60_000);
				const pastStart = new Date(Date.now() - 48 * 3600_000);
				const pastEnd = new Date(pastStart.getTime() + 30 * 60_000);
				const compStart = new Date(Date.now() - 3 * 3600_000);
				const compEnd = new Date(compStart.getTime() + 30 * 60_000);

				await tx.insert(appointments).values([
					{
						id: APPT_FUTURE_CANCEL,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_1,
						doctorUserId: DOCTOR_ID,
						startsAt: futureStart1,
						endsAt: futureEnd1,
						status: "cancelled",
					},
					{
						id: APPT_PUBLIC_CANCEL,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_3,
						doctorUserId: DOCTOR_ID,
						startsAt: futureStart2,
						endsAt: futureEnd2,
						status: "planned",
					},
					{
						id: APPT_COMPLETED,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_2,
						doctorUserId: DOCTOR_ID,
						startsAt: compStart,
						endsAt: compEnd,
						status: "in_treatment",
					},
					{
						id: APPT_PAST,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_3,
						doctorUserId: DOCTOR_ID,
						startsAt: pastStart,
						endsAt: pastEnd,
						status: "cancelled",
					},
				]).onConflictDoNothing();

				// Waitlist: PATIENT_1 (the cancelling patient!) and PATIENT_2 (valid candidate)
				await tx.insert(appointmentWaitlists).values([
					{
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_1,
						preferredDoctorId: DOCTOR_ID,
						priorityLevel: "high",
						status: "waiting",
					},
					{
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_2,
						preferredDoctorId: DOCTOR_ID,
						priorityLevel: "high",
						status: "waiting",
					},
				]).onConflictDoNothing();

				// Treatment plans for relational retention hunter (49h old)
				const oldCreated = new Date(Date.now() - 49 * 3600_000);
				await tx.insert(treatmentPlans).values([
					{
						id: PLAN_1,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_1,
						doctorId: DOCTOR_ID,
						title: "Имплантация и постоянная коронка (позиция 36)",
						name: "Имплантация и постоянная коронка (позиция 36)",
						status: "Draft",
						totalPrice: "150000.00",
						totalPriceKopecks: 15000000n,
						planDiscountKopecks: 1000000n,
						createdAt: oldCreated,
						updatedAt: oldCreated,
					},
					{
						id: PLAN_2,
						organizationId: ORG_VLADIVOSTOK,
						patientId: PATIENT_2,
						doctorId: DOCTOR_ID,
						title: "Профгигиена",
						name: "Профгигиена",
						status: "Draft",
						totalPrice: "8000.00",
						totalPriceKopecks: 800000n,
						createdAt: oldCreated,
						updatedAt: oldCreated,
					},
				]).onConflictDoNothing();

				await tx.insert(treatmentPlanStages).values({
					organizationId: ORG_VLADIVOSTOK,
					planId: PLAN_1,
					stageOrder: 1,
					stageName: "Ортопедическая коронка",
					completionPercentage: 0,
				}).onConflictDoNothing();

				await tx.insert(portalBudgetTokens).values({
					token: "tok_6g_plan1_viewed",
					planId: PLAN_1,
					organizationId: ORG_VLADIVOSTOK,
					patientId: PATIENT_1,
					doctorId: DOCTOR_ID,
					clinicName: "Клиника Восток-Дент",
					doctorName: "Врач Мария Андреевна",
					patientFirstName: "Сергей",
					viewedAt: new Date(Date.now() - 12 * 3600_000),
				}).onConflictDoNothing();

				await tx.insert(treatmentPlanPriceFreezeTokens).values({
					organizationId: ORG_VLADIVOSTOK,
					patientId: PATIENT_1,
					planId: PLAN_1,
					token: "fz_6g_1",
					frozenPricesJson: [{ code: "A16.07.054", priceKopecks: 15000000 }],
					validUntil: new Date(Date.now() + 3 * 24 * 3600_000),
					status: "active",
				}).onConflictDoNothing();

				await tx.insert(denteTelegramBotConfigs).values({
					organizationId: ORG_VLADIVOSTOK,
					mode: "shared_dente_bot",
					clinicMapsUrl: "https://yandex.ru/maps/org/vostok-dent/777",
					reviewRequestDelayHours: 2,
					isActive: true,
				}).onConflictDoNothing();
			});

			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_SOLO,
						name: "Кабинет Д-р Соловьёва",
						clinicMode: "solo_doctor",
					})
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({
						id: CLINIC_SOLO,
						organizationId: ORG_SOLO,
						name: "Кабинет Д-р Соловьёва",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();
				await tx.insert(users).values({
					id: SOLO_DOCTOR_ID,
					organizationId: ORG_SOLO,
					fullName: "Д-р Соловьёв А.В.",
					email: "solo6g@dente.local",
					role: "doctor",
				}).onConflictDoNothing();
				await tx.insert(denteTelegramChatLinks).values({
					organizationId: ORG_SOLO,
					subjectType: "staff",
					subjectId: SOLO_DOCTOR_ID,
					chatFingerprint: "fp_6g_solo",
					chatTransportRef: encryptTelegramChatId("111222333") ?? "",
					chatIdLast4: "2333",
					status: "active",
				}).onConflictDoNothing();
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		if (prevEncKey === undefined) delete process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY;
		else process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = prevEncKey;
		if (prevAppSecret === undefined) delete process.env.APP_SECRET;
		else process.env.APP_SECRET = prevAppSecret;
		if (prevKill === undefined) delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
		else process.env.DENTE_AUTOPILOT_GLOBAL_KILL = prevKill;
		if (prevTgTok === undefined) delete process.env.DENTE_TELEGRAM_BOT_TOKEN;
		else process.env.DENTE_TELEGRAM_BOT_TOKEN = prevTgTok;
		if (prevTgTok2 === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
		else process.env.TELEGRAM_BOT_TOKEN = prevTgTok2;
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevDemoMode === undefined) delete process.env.DENTE_DEMO_MODE;
		else process.env.DENTE_DEMO_MODE = prevDemoMode;
		if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE;
		else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;

		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_VLADIVOSTOK, ORG_SOLO]).catch(() => undefined);
		}
		await endPool();
	});

	it("REV-BUG-01: dispatchDoctorPush decrypts chatTransportRef (never chatIdLast4) & fails closed without token", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		delete process.env.DENTE_TELEGRAM_BOT_TOKEN;
		delete process.env.TELEGRAM_BOT_TOKEN;

		// Without token -> honest failure
		const noTokenRes = await TelegramStaffCockpitService.dispatchDoctorPush({
			organizationId: ORG_VLADIVOSTOK,
			doctorUserId: DOCTOR_ID,
			push: {
				eventType: "patient_arrived",
				doctorUserId: DOCTOR_ID,
				patientFullName: "Иванов Сергей Петрович",
				time: "14:00",
			},
		});
		assert.equal(noTokenRes.delivered, false);
		assert.equal(noTokenRes.error, "bot_token_missing");

		// With token -> sends to full decrypted chatId "777888999", NOT "8999"
		let sentChatId: string | undefined;
		globalThis.fetch = (async (_url, init) => {
			const body = JSON.parse(String(init?.body ?? "{}"));
			sentChatId = String(body.chat_id ?? "");
			return {
				ok: true,
				status: 200,
				json: async () => ({ ok: true, result: { message_id: 901 } }),
			} as Response;
		}) as typeof fetch;

		const sentRes = await TelegramStaffCockpitService.dispatchDoctorPush({
			organizationId: ORG_VLADIVOSTOK,
			doctorUserId: DOCTOR_ID,
			botToken: "123456:FakeTestTokenValue1234567890",
			push: {
				eventType: "patient_arrived",
				doctorUserId: DOCTOR_ID,
				patientFullName: "Иванов Сергей Петрович",
				time: "14:00",
			},
		});
		assert.equal(sentRes.delivered, true);
		assert.equal(sentChatId, "777888999");
		assert.notEqual(sentChatId, "8999");
	});

	it("REV-BUG-02 & REV-BUG-03: TZ boundary in Asia/Vladivostok, exact kopecks math, strict RBAC & solo_doctor", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		// Payment at 2026-10-05T15:30:00Z is 2026-10-06 in Asia/Vladivostok!
		const savedNodeEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			const vladOct6 = await TelegramStaffCockpitService.buildExecutiveEveningReport({
				organizationId: ORG_VLADIVOSTOK,
				dateKey: "2026-10-06",
			});
			assert.equal(vladOct6.totalRevenueRub, 1234.56);
			assert.equal(vladOct6.cardRevenueRub, 1234.56);

			const vladOct5 = await TelegramStaffCockpitService.buildExecutiveEveningReport({
				organizationId: ORG_VLADIVOSTOK,
				dateKey: "2026-10-05",
			});
			assert.equal(vladOct5.totalRevenueRub, 0);
		} finally {
			if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = savedNodeEnv;
		}

		// RBAC: administrator & non-solo doctor denied executive_fin; owner allowed
		const adminDenied = await TelegramStaffCockpitService.handleCockpitCallback({
			organizationId: ORG_VLADIVOSTOK,
			chatId: "444555666",
			chatFingerprint: "fp_6g_admin",
			callbackData: "cockpit:executive_fin",
		});
		assert.equal(adminDenied.handled, true);
		assert.equal(adminDenied.ok, false);

		const ownerAllowed = await TelegramStaffCockpitService.handleCockpitCallback({
			organizationId: ORG_VLADIVOSTOK,
			chatId: "555666777",
			chatFingerprint: "fp_6g_owner",
			callbackData: "cockpit:executive_fin",
		});
		assert.equal(ownerAllowed.ok, true);
		assert.match(ownerAllowed.responseText, /ИТОГОВЫЙ ВЕЧЕРНИЙ ОТЧЕТ/);

		// Doctor schedule uses real UUID chatLink.subjectId & 4 real buttons work without 22P02
		const docSched = await TelegramStaffCockpitService.handleCockpitCallback({
			organizationId: ORG_VLADIVOSTOK,
			chatId: "777888999",
			chatFingerprint: "fp_6g_doc",
			callbackData: "cockpit:doctor_schedule",
		});
		assert.equal(docSched.ok, true);
		assert.ok(docSched.responseText.includes("Врач Мария Андреевна"));

		// solo_doctor doctor IS allowed executive_fin
		const soloAllowed = await TelegramStaffCockpitService.handleCockpitCallback({
			organizationId: ORG_SOLO,
			chatId: "111222333",
			chatFingerprint: "fp_6g_solo",
			callbackData: "cockpit:executive_fin",
		});
		assert.equal(soloAllowed.ok, true);
	});

	it("REV-BUG-04: relational abandonedTreatmentHunterDaemon computes real kopecks, avoids 323-FZ leaks & persists PG18 jobs", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		const summaries = await runWeeklyRetentionScan({
			organizationId: ORG_VLADIVOSTOK,
			now: new Date(),
		});
		assert.equal(summaries.length, 1);
		const summary = summaries[0];
		assert.ok(summary, "Expected retention summary for ORG_VLADIVOSTOK");
		assert.ok(summary.totalAbandonedPatientsCount >= 1);
		const plan1Rec = summary.topPriorityPatients.find((p) => p.planId === PLAN_1);
		assert.ok(plan1Rec, "Should detect relational treatment plan PLAN_1");
		// 15,000,000 - 1,000,000 discount = 14,000,000 kopecks = 140,000 RUB (zero hardcoded 55000!)
		assert.equal(plan1Rec.estimatedLostRevenueKopecks, 14000000);
		assert.equal(plan1Rec.estimatedLostRevenueRub, 140000);
		assert.equal(plan1Rec.hasPortalView, true);
		assert.ok(plan1Rec.priceFrozenUntil);

		for (const rec of summary.topPriorityPatients) {
			const leak = MessageTemplateEngine.detectMedicalSecrecyLeaks(rec.draftWhatsAppMessage);
			assert.equal(leak.hasLeak, false);
		}

		await persistRetentionSummaries(summaries);
		const jobs = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK),
						eq(systemBackgroundJobs.taskName, "revenue.plan_followup_candidate"),
					),
				),
		);
		assert.ok(jobs.length >= 1, "Must persist retention jobs in PG18 system_background_jobs");
	});

	it("REV-BUG-05: DaemonScheduler evaluates scheduledTime in clinic timezone (Vladivostok UTC+10)", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		// 2026-09-01T22:00:00Z = 2026-09-02 08:00 Asia/Vladivostok!
		const utcAt0800Vlad = new Date("2026-09-01T22:00:00.000Z");

		const vladScheduler = new DaemonScheduler({
			organizationId: ORG_VLADIVOSTOK,
			enableSomaticRadar: false,
			enableEmrSavior: false,
			enableSanpinAndInventory: false,
			enableWeeklyRetention: false,
			enableMdlpOutbox: false,
			enableRevenueAutopilot: false,
		});
		const vladExecuted = await vladScheduler.checkAndRunJobs(utcAt0800Vlad);
		assert.ok(
			vladExecuted.includes("ztl_lookahead_0800"),
			"08:00 Vladivostok (22:00 UTC) must trigger ztl_lookahead_0800",
		);

		const moscowScheduler = new DaemonScheduler({
			organizationId: ORG_SOLO,
			enableSomaticRadar: false,
			enableEmrSavior: false,
			enableSanpinAndInventory: false,
			enableWeeklyRetention: false,
			enableMdlpOutbox: false,
			enableRevenueAutopilot: false,
		});
		const moscowExecuted = await moscowScheduler.checkAndRunJobs(utcAt0800Vlad);
		assert.equal(
			moscowExecuted.includes("ztl_lookahead_0800"),
			false,
			"01:00 Moscow (22:00 UTC) must NOT trigger ztl_lookahead_0800",
		);
	});

	it("REV-BUG-06, 07, 12: Vault secrets, replyMarkup, not_configured cascade, SMS quota/consent guard & kill-switch", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		// Store per-tenant SMS secrets in ClinicSecretVaultService
		await upsertClinicSecret({
			organizationId: ORG_VLADIVOSTOK,
			scopeType: "org",
			scopeId: ORG_VLADIVOSTOK,
			secretKey: "sms.provider",
			providerGroup: "messengers",
			plaintextValue: "smsru",
		});
		await upsertClinicSecret({
			organizationId: ORG_VLADIVOSTOK,
			scopeType: "org",
			scopeId: ORG_VLADIVOSTOK,
			secretKey: "sms.api_id",
			providerGroup: "messengers",
			plaintextValue: "vault-smsru-key-123",
		});

		const creds = await resolveChannelCredentials(ORG_VLADIVOSTOK);
		assert.equal(creds.sms?.apiId, "vault-smsru-key-123");

		// Verify sendThroughChannel attaches replyMarkup for Telegram & mock sms.ru form-urlencoded
		let sentMarkup: unknown;
		let smsRuRequests = 0;
		let lastSmsApiId: string | null = null;
		globalThis.fetch = (async (url, init) => {
			const urlStr =
				typeof url === "string"
					? url
					: url instanceof URL
						? url.toString()
						: url.url;
			if (urlStr.includes("sms.ru")) {
				smsRuRequests += 1;
				const form = new URLSearchParams(String(init?.body ?? ""));
				lastSmsApiId = form.get("api_id");
				const to = form.get("to") ?? "";
				// Official sms.ru /sms/send JSON response shape (https://sms.ru/api/send)
				return {
					ok: true,
					status: 200,
					json: async () => ({
						status: "OK",
						status_code: 100,
						sms: {
							[to]: { status: "OK", status_code: 100, sms_id: "000000-10000000" },
						},
					}),
				} as Response;
			}
			const parsed = JSON.parse(String(init?.body ?? "{}"));
			sentMarkup = parsed.reply_markup;
			return {
				ok: true,
				status: 200,
				json: async () => ({ ok: true, result: { message_id: 505 } }),
			} as Response;
		}) as typeof fetch;

		try {

		const tgSend = await sendThroughChannel(
			{
				channel: "telegram",
				recipientAddress: "333444555",
				subject: null,
				body: "Тест с кнопками",
				idempotencyKey: "k1",
				intent: "recall",
				replyMarkup: {
					inline_keyboard: [[{ text: "Подробнее", callback_data: "closer:root:1" }]],
				},
			},
			{ ...creds, telegramBotToken: "123456:ValidTokenForTest1234567890" },
		);
		assert.equal(tgSend.ok, true);
		assert.ok(sentMarkup, "Telegram transport must receive reply_markup");

		// Cascade test: Telegram not_configured -> SMS (when SMS consent ok and quota > 0)
		await withFixtureTenant(ORG_VLADIVOSTOK, async (tx) => {
			await tx
				.update(denteTelegramBotConfigs)
				.set({ mode: "disabled", isActive: false })
				.where(eq(denteTelegramBotConfigs.organizationId, ORG_VLADIVOSTOK));
			await tx
				.insert(communicationSettings)
				.values({
					organizationId: ORG_VLADIVOSTOK,
					timezone: "Asia/Vladivostok",
					channelFallbackJson: '["telegram","sms"]',
				})
				.onConflictDoUpdate({
					target: communicationSettings.organizationId,
					set: { channelFallbackJson: '["telegram","sms"]' },
				});
			await tx
				.insert(uisSmsChatQuotas)
				.values({
					organizationId: ORG_VLADIVOSTOK,
					monthYear: "2026-10-06",
					smsSentCount: 0,
					smsQuotaLimit: 100,
				})
				.onConflictDoNothing();
		});

		const enqCascade = await enqueueMessage({
			organizationId: ORG_VLADIVOSTOK,
			patientId: PATIENT_1,
			channel: "telegram",
			intent: "appointment_confirmation",
			scope: "service",
			recipientAddress: "333444555",
			body: "Ждём вас завтра на приём.",
			dedupeKey: "6g:cascade:1",
			scheduledAt: new Date("2026-10-06T03:00:00.000Z"),
		});
		assert.equal(enqCascade.ok, true);

		const dayTimeNow = new Date("2026-10-06T03:00:00.000Z"); // 13:00 Vladivostok
		const rep1 = await dispatchDueMessages({
			organizationId: ORG_VLADIVOSTOK,
			now: dayTimeNow,
		});
		assert.equal(rep1.retried, 1, "not_configured telegram must cascade to sms");

		const [afterCascade] = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select({ channel: communicationOutbox.channel, status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_VLADIVOSTOK),
						eq(communicationOutbox.dedupeKey, "6g:cascade:1"),
					),
				),
		);
		assert.equal(afterCascade?.channel, "sms");
		assert.equal(afterCascade?.status, "queued");

		// Exhaust SMS quota -> SMS fallback must be blocked on new cascade
		await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.update(uisSmsChatQuotas)
				.set({ smsSentCount: 100, smsQuotaLimit: 100 })
				.where(
					and(
						eq(uisSmsChatQuotas.organizationId, ORG_VLADIVOSTOK),
						eq(uisSmsChatQuotas.monthYear, "2026-10-06"),
					),
				),
		);

		const enqBlockedQuota = await enqueueMessage({
			organizationId: ORG_VLADIVOSTOK,
			patientId: PATIENT_1,
			channel: "telegram",
			intent: "appointment_confirmation",
			scope: "service",
			recipientAddress: "333444555",
			body: "Напоминание о приёме.",
			dedupeKey: "6g:cascade:quota-exhausted",
			scheduledAt: dayTimeNow,
		});
		assert.equal(enqBlockedQuota.ok, true);
		await dispatchDueMessages({ organizationId: ORG_VLADIVOSTOK, now: dayTimeNow });

		const [blockedQuotaRow] = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select({ channel: communicationOutbox.channel, status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_VLADIVOSTOK),
						eq(communicationOutbox.dedupeKey, "6g:cascade:quota-exhausted"),
					),
				),
		);
		assert.equal(blockedQuotaRow?.channel, "telegram", "Exhausted SMS quota must block SMS cascade");
		assert.equal(blockedQuotaRow?.status, "suppressed");
		if (smsRuRequests > 0) {
			assert.equal(lastSmsApiId, "vault-smsru-key-123");
		}
		} finally {
			globalThis.fetch = originalFetch;
		}

		// Per-tenant kill-switch autopilot.master_enabled = false
		await applySettingsBatchUpdate({
			organizationId: ORG_VLADIVOSTOK,
			items: [{ scopeType: "org", scopeId: ORG_VLADIVOSTOK, key: "autopilot.master_enabled", value: false }],
			changeSource: "api",
		});
		assert.equal(await isAutopilotMasterEnabled(ORG_VLADIVOSTOK), false);

		// Global env kill-switch
		process.env.DENTE_AUTOPILOT_GLOBAL_KILL = "1";
		const workerDesc = describeAutomaticSending(process.env);
		assert.equal(workerDesc.enabled, false);
		assert.match(workerDesc.detail, /kill-switch/i);
		delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;

		// Re-enable autopilot for subsequent tests
		await applySettingsBatchUpdate({
			organizationId: ORG_VLADIVOSTOK,
			items: [{ scopeType: "org", scopeId: ORG_VLADIVOSTOK, key: "autopilot.master_enabled", value: true }],
			changeSource: "api",
		});
		await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.update(denteTelegramBotConfigs)
				.set({ mode: "shared_dente_bot", isActive: true })
				.where(eq(denteTelegramBotConfigs.organizationId, ORG_VLADIVOSTOK)),
		);
	});

	it("REV-BUG-08, 09, 10: Gap-Filler guards & /api/p/:code cancel, 1-5★ shield, completed NPS, missedCall & STT enqueue", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		// 1. Guards: past slot & non-planned->cancelled rejected
		const pastRes = await runAppointmentSlotFreed({
			organizationId: ORG_VLADIVOSTOK,
			appointmentId: APPT_PAST,
			previousStatus: "planned",
			nextStatus: "cancelled",
			source: "crm_mutation",
		});
		assert.equal(pastRes.triggered, false);
		assert.equal(pastRes.reason, "slot_in_past");

		const invalidTrans = await runAppointmentSlotFreed({
			organizationId: ORG_VLADIVOSTOK,
			appointmentId: APPT_FUTURE_CANCEL,
			previousStatus: "completed",
			nextStatus: "cancelled",
			source: "crm_mutation",
		});
		assert.equal(invalidTrans.triggered, false);
		assert.equal(invalidTrans.reason, "invalid_status_transition");

		// 2. Valid future cancelled slot excludes cancelling PATIENT_1 & picks PATIENT_2
		const freedRes = await runAppointmentSlotFreed({
			organizationId: ORG_VLADIVOSTOK,
			appointmentId: APPT_FUTURE_CANCEL,
			previousStatus: "planned",
			nextStatus: "cancelled",
			source: "crm_mutation",
		});
		assert.equal(freedRes.triggered, true);
		assert.ok(freedRes.alert?.candidates.every((c) => c.patientId !== PATIENT_1));
		assert.ok(freedRes.alert?.candidates.some((c) => c.patientId === PATIENT_2));

		// 3. Public /api/p/:code cancel triggers gap-filler
		const actionLinks = await issueAppointmentActionLinks(
			{
				organizationId: ORG_VLADIVOSTOK,
				appointmentId: APPT_PUBLIC_CANCEL,
				startsAt: new Date(Date.now() + 3 * 24 * 3600_000),
			},
			new Date(),
			{ DENTE_PUBLIC_BASE_URL: "https://dente.test" },
		);
		assert.ok(actionLinks?.cancelLink);
		const cancelCode = actionLinks.cancelLink.split("/api/p/")[1] ?? "";
		assert.ok(cancelCode.length > 0);
		const pubApp = createTenantTestApp();
		await registerPublicAppointmentActionRoutes(pubApp);
		await pubApp.ready();
		const previewResp = await pubApp.inject({
			method: "GET",
			url: `/api/p/${cancelCode}`,
		});
		assert.equal(previewResp.statusCode, 200);
		assert.ok(previewResp.body.includes("method=\"POST\""));

		const cancelResp = await pubApp.inject({
			method: "POST",
			url: `/api/p/${cancelCode}`,
		});
		assert.equal(cancelResp.statusCode, 200);
		await pubApp.close();

		await new Promise((r) => setTimeout(r, 80));
		const pubGapJobs = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK),
						eq(systemBackgroundJobs.idempotencyKey, `gap_filler_wave:${ORG_VLADIVOSTOK}:${APPT_PUBLIC_CANCEL}`),
					),
				),
		);
		assert.equal(pubGapJobs.length, 1, "Public /api/p/:code cancel must trigger gap_filler_wave job");

		// 4. 1–5★ Reputation Shield
		const reviewPlugin = new ReviewCollectionPlugin();
		const runtime = {
			botId: `telegram:${ORG_VLADIVOSTOK}:default`,
			channel: "telegram" as const,
			organizationId: ORG_VLADIVOSTOK,
			botConfigId: "default",
			tokenHash: "h",
			isActive: true,
			enabledPlugins: ["review_collection"],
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
		};
		const lowReply = await reviewPlugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_VLADIVOSTOK,
				botConfigId: "default",
				senderId: "333444555",
				text: "1 звезда",
				payload: "reviews:rate:1",
				timestamp: Date.now(),
			},
			runtime,
		);
		assert.equal(lowReply?.actionExecuted, "review_shield_escalated");
		assert.equal(JSON.stringify(lowReply).includes("yandex.ru"), false);
		const shieldAlerts = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_VLADIVOSTOK),
						eq(proactiveClinicalAlerts.alertDomain, "nps_shield"),
					),
				),
		);
		assert.ok(shieldAlerts.length >= 1);

		const highReply = await reviewPlugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_VLADIVOSTOK,
				botConfigId: "default",
				senderId: "333444555",
				text: "5",
				payload: "reviews:rate:5",
				timestamp: Date.now(),
			},
			runtime,
		);
		assert.equal(highReply?.actionExecuted, "review_links_presented");
		assert.ok(JSON.stringify(highReply).includes("https://yandex.ru/maps/org/vostok-dent/777"));

		// 5. Appointment completed -> delayed NPS prompt enqueued
		const apptApp = createTenantTestApp();
		await apptApp.register(registerAppointmentsRoutes);
		await apptApp.ready();
		const secret = authTokenSecret();
		const compResp = await apptApp.inject({
			method: "PATCH",
			url: `/api/appointments/${APPT_COMPLETED}/status`,
			headers: {
				"x-dente-clinic-token": signToken({ organizationId: ORG_VLADIVOSTOK }, secret, 3600),
				"x-dente-staff-token": signToken(
					{ userId: DOCTOR_ID, organizationId: ORG_VLADIVOSTOK, role: "doctor" },
					secret,
					3600,
				),
				"idempotency-key": generateUuidV7(),
			},
			payload: { status: "completed" },
		});
		await apptApp.close();
		assert.equal(compResp.statusCode, 200, compResp.body);
		await new Promise((r) => setTimeout(r, 80));
		const npsJobs = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK),
						eq(systemBackgroundJobs.idempotencyKey, `nps_prompt:${ORG_VLADIVOSTOK}:${APPT_COMPLETED}`),
					),
				),
		);
		assert.equal(npsJobs.length, 1);

		// 6. Missed Call 60s intercept + Telephony Ended STT enqueue
		await MissedCallService.handleMissedCall({
			organizationId: ORG_VLADIVOSTOK,
			phone: "+79141112233",
			callId: "call-missed-6g-1",
			provider: "uis",
		});
		await new Promise((r) => setTimeout(r, 50));
		const missedJobs = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK),
						eq(systemBackgroundJobs.taskName, "revenue.missed_call_intercept"),
					),
				),
		);
		assert.ok(missedJobs.length >= 1, "Missed call must schedule 60s intercept job");

		await handleEndedEvent({
			request: {
				log: {
					info: () => undefined,
					warn: () => undefined,
					error: () => undefined,
				},
			},
			resolvedOrgId: ORG_VLADIVOSTOK,
			callerPhone: {
				raw: "+79141112233",
				cleanDigits: "79141112233",
				e164: "+79141112233",
				national10: "9141112233",
				isValid: true,
			},
			callId: "call-ended-6g-1",
			recordingUrl: "https://cdn.example.com/rec-1.mp3",
			preVerifiedRecordingUrl: "https://cdn.example.com/rec-1.mp3",
			durationSeconds: 120,
			transcriptionSnippet: null,
			matchedPatient: null,
		});
		await new Promise((r) => setTimeout(r, 50));
		const sttJobs = await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.select()
				.from(systemBackgroundJobs)
				.where(
					and(
						eq(systemBackgroundJobs.organizationId, ORG_VLADIVOSTOK),
						eq(systemBackgroundJobs.idempotencyKey, `telephony_stt:${ORG_VLADIVOSTOK}:call-ended-6g-1`),
					),
				),
		);
		assert.equal(sttJobs.length, 1, "Ended call with recordingUrl must enqueue telephony.transcribe_recording");
	});

	it("REV-BUG-11: planCloser honors STOP consent revocation via communicationOutbox", async () => {
	assert.equal(dbAvailable, true, "PG18 is required for 6G integration tests");

		process.env.DENTE_TELEGRAM_BOT_TOKEN = "123456:ValidTokenForTest1234567890";
		await withFixtureTenant(ORG_VLADIVOSTOK, (tx) =>
			tx
				.insert(patientCommunicationConsents)
				.values({
					organizationId: ORG_VLADIVOSTOK,
					patientId: PATIENT_1,
					channel: "telegram",
					scope: "service",
					state: "revoked",
					source: "patient_stop",
				})
				.onConflictDoUpdate({
					target: [
						patientCommunicationConsents.organizationId,
						patientCommunicationConsents.patientId,
						patientCommunicationConsents.channel,
						patientCommunicationConsents.scope,
					],
					set: { state: "revoked" },
				}),
		);

		const stopRes = await TelegramTreatmentPlanCloserService.sendPlanFollowUpMessage({
			planId: PLAN_1,
			organizationId: ORG_VLADIVOSTOK,
			force: true,
			now: new Date("2026-10-06T03:00:00.000Z"),
		});
		assert.equal(stopRes.ok, false, "STOP consent revocation must suppress plan closer send");
	});
});
