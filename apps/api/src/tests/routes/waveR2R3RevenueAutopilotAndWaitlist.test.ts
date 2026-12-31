import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	appointments,
	autopilotSequences,
	chairs,
	clinicServicePriceOverrides,
	clinics,
	clinicSettingsV2,
	communicationOutbox,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	labOrders,
	messengerInboundEvents,
	organizations,
	patientCommunicationConsents,
	patients,
	proactiveClinicalAlerts,
	serviceCatalogItems,
	systemBackgroundJobs,
	treatmentPlans,
	users,
	waitlistSlotOfferClaims,
	waitlistSlotOffers,
} from "../../db/schema.js";
import { createAppointmentInDb } from "../../db/appointmentsQueryModules/appointmentsCreateQuery.js";
import { registerPublicGapOfferRoutes } from "../../routes/publicGapOfferRoutes.js";
import { registerRevenueAutopilotRoutes } from "../../routes/revenueAutopilotRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { enqueueViaRevenueDispatchGate } from "../../services/revenue/dispatch/revenueDispatchGate.js";
import { createOrGetWaitlistOfferInTx } from "../../services/revenue/gapFiller/gapFillerWaveService.js";
import { rankWaitlistCandidatesForOffer } from "../../services/revenue/gapFiller/waitlistCandidateRanker.js";
import { enrollOrAdvancePlanHunterSequences, tickDueAutopilotSequences } from "../../services/revenue/planHunter/planHunterEngine.js";
import { handlePostOpPatientSymptomReport, schedulePostOpCareForCompletedAppointment } from "../../services/revenue/reputation/postOpCareLoopService.js";
import { processPatientNpsRating } from "../../services/revenue/reputation/reputationShieldEngine.js";
import { resolveFaqZeroTokenAnswer } from "../../services/bots/plugins/FaqZeroTokenResolver.js";
import {
	PlanNegotiationAiPlugin,
	resetBotLoopGuardForTests,
} from "../../services/bots/plugins/PlanNegotiationAiPlugin.js";
import { processInboundEvents } from "../../services/messengerIngestion.js";
import { buildScheduledDaemonJobs } from "../../services/daemons/daemonJobRegistry.js";
import { encryptTelegramChatId } from "../../utils/telegramChatRef.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "waveR2R3RevenueAutopilotAndWaitlist";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const OWNER_A = fixtureUuid(NS, 5);
const ADMIN_A = fixtureUuid(NS, 6);
const DOCTOR_A = fixtureUuid(NS, 7);
const CHAIR_A = fixtureUuid(NS, 8);
const PATIENT_NO_TG = fixtureUuid(NS, 9);
const PATIENT_CANCELLED = fixtureUuid(NS, 10);
const PATIENT_LAB_BLOCKED = fixtureUuid(NS, 11);
const PATIENT_MOVE_OK = fixtureUuid(NS, 12);
const SERVICE_CLEANING = fixtureUuid(NS, 13);
const PLAN_A = fixtureUuid(NS, 14);

const RACE_PATIENTS = Array.from({ length: 10 }, (_, idx) =>
	fixtureUuid(NS, 20 + idx),
);

describe("Wave R2+R3 Revenue Autopilot, Gap-Filler, Reputation Shield & FORCE RLS (PG18)", () => {
	let app: FastifyInstance;
	let clinicTokenA: string;
	let staffTokenA: string;
	const createdOrgIds = [ORG_A, ORG_B];

	before(async () => {
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY =
			process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY ||
			"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
		process.env.DENTE_TELEGRAM_BOT_TOKEN =
			process.env.DENTE_TELEGRAM_BOT_TOKEN ||
			"123456:test-bot-token-for-rbac-digest-filter";
		await purgeFixtureOrganizations(createdOrgIds);
		resetBotLoopGuardForTests();

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника Волна R2R3 A",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Стоматология Улыбка А",
					address: "ул. Ленина, д. 15",
					phone: "+74951112233",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец Клиники",
						role: "owner",
						isActive: true,
					},
					{
						id: ADMIN_A,
						organizationId: ORG_A,
						fullName: "Администратор Регистратуры",
						role: "admin",
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Др. Смирнов Алексей Игоревич",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					name: "Кабинет 1",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_NO_TG,
						organizationId: ORG_A,
						fullName: "Иванова Мария Сергеевна",
						phone: "+79161001010",
						status: "active",
					},
					{
						id: PATIENT_CANCELLED,
						organizationId: ORG_A,
						fullName: "Петров Олег Викторович",
						phone: "+79161001011",
						status: "active",
					},
					{
						id: PATIENT_LAB_BLOCKED,
						organizationId: ORG_A,
						fullName: "Сидоров Николай Павлович",
						phone: "+79161001012",
						status: "active",
					},
					{
						id: PATIENT_MOVE_OK,
						organizationId: ORG_A,
						fullName: "Кузнецова Анна Игоревна",
						phone: "+79161001013",
						status: "active",
					},
					...RACE_PATIENTS.map((pid, idx) => ({
						id: pid,
						organizationId: ORG_A,
						fullName: `Участник Гонки ${idx + 1}`,
						phone: `+791620000${String(idx).padStart(2, "0")}`,
						status: "active" as const,
					})),
				])
				.onConflictDoNothing();

			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SERVICE_CLEANING,
					organizationId: ORG_A,
					code: "HYG-01",
					title: "Профессиональная гигиена полости рта",
					priceKopecks: 450_000n,
					basePriceKopecks: 450_000n,
					durationMinutes: 45,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(clinicServicePriceOverrides)
				.values({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					serviceId: SERVICE_CLEANING,
					priceKopecks: 520_000n,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(clinicSettingsV2)
				.values([
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "autopilot.general.master_enabled",
						valueJson: true,
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "autopilot.plan_hunter.installment_enabled",
						valueJson: false,
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "autopilot.nps.max_public_links_per_platform_per_day",
						valueJson: 1,
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "integrations.reviews.yandex_maps_url",
						valueJson: "https://yandex.ru/maps/org/ulybka/12345/reviews/",
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "integrations.reviews.twogis_url",
						valueJson: "https://2gis.ru/moscow/firm/70000001001/tab/reviews",
					},
					{
						organizationId: ORG_A,
						scopeType: "org",
						scopeId: ORG_A,
						settingKey: "integrations.reviews.parking_info_text",
						valueJson: "Бесплатная гостевая парковка во дворе, шлагбаум открываем по звонку.",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника Волна R2R3 B",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Стоматология B",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		staffTokenA = signToken(
			{ organizationId: ORG_A, userId: OWNER_A, role: "owner", clinicalRole: "owner" },
			secret,
			3600,
		);

		app = Fastify({ logger: false });
		await app.register(registerPublicGapOfferRoutes);
		await app.register(registerRevenueAutopilotRoutes);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations(createdOrgIds);
	});

	it("1. RevenueDispatchGate: auto fallback without TG, PG18 reply_markup_json persistence, 38-FZ consent, RF holiday, 323-FZ, and СТОП cascade", async () => {
		const weekdayNoonMsk = new Date("2026-10-14T11:00:00+03:00");

		// 1a. Marketing WITHOUT explicit granted consent is blocked
		const blockedMarketing = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_NO_TG,
			requestedChannel: "auto",
			intent: "recall",
			scope: "marketing",
			priorityTier: "P2",
			body: "Приглашаем Вас на профилактический осмотр.",
			dedupeKey: `test_mkt_block_${randomUUID()}`,
			allowUnconfiguredChannelFallback: true,
			now: weekdayNoonMsk,
		});
		assert.equal(blockedMarketing.ok, false);

		// 1b. Service message for patient WITHOUT TG chat cascades cleanly to WhatsApp, then SMS when WA unavailable (+ fallbackSmsBody <= 134 chars)
		const serviceRes = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_NO_TG,
			requestedChannel: "auto",
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: "P1",
			body: "Здравствуйте! Напоминаем о Вашем завтрашнем визите в стоматологию Улыбка в 14:00. Будем рады видеть Вас вовремя!",
			dedupeKey: `test_svc_fallback_${randomUUID()}`,
			allowUnconfiguredChannelFallback: true,
			now: weekdayNoonMsk,
		});
		assert.equal(serviceRes.ok, true);
		assert.equal(serviceRes.channel, "whatsapp");

		await withFixtureTenant(ORG_A, (tx) =>
			tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: PATIENT_NO_TG,
				channel: "whatsapp",
				scope: "service",
				state: "revoked",
				source: "portal",
				decidedAt: weekdayNoonMsk,
			}).onConflictDoNothing(),
		);
		const smsFallbackRes = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_NO_TG,
			requestedChannel: "auto",
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: "P1",
			body: "Здравствуйте! Напоминаем о Вашем завтрашнем визите в стоматологию Улыбка в 14:00. Будем рады видеть Вас вовремя!",
			dedupeKey: `test_sms_fallback_${randomUUID()}`,
			allowUnconfiguredChannelFallback: true,
			now: weekdayNoonMsk,
		});
		assert.equal(smsFallbackRes.ok, true);
		assert.equal(smsFallbackRes.channel, "sms");

		const [outboxRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, smsFallbackRes.outboxId))
				.limit(1),
		);
		assert.ok(outboxRow);
		assert.ok((outboxRow.fallbackSmsBody?.length ?? 0) <= 134);
		assert.equal(outboxRow.priorityTier, "P1");

		// 1c. 323-FZ secrecy leak (MKB-10 / diagnosis) is blocked
		const phiBlocked = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			patientId: PATIENT_NO_TG,
			requestedChannel: "auto",
			intent: "general",
			scope: "service",
			priorityTier: "P1",
			body: "Напоминаем про диагноз хронический пульпит K04.0 зуба 36.",
			dedupeKey: `test_phi_${randomUUID()}`,
			allowUnconfiguredChannelFallback: true,
			now: weekdayNoonMsk,
		});
		assert.equal(phiBlocked.ok, false);

		// 1d. Telegram patient persists reply_markup_json right into PG18 communication_outbox
		const encCancelChat = encryptTelegramChatId("987654321");
		assert.ok(encCancelChat);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(denteTelegramChatLinks).values({
				organizationId: ORG_A,
				subjectType: "patient",
				subjectId: PATIENT_CANCELLED,
				chatFingerprint: `fp_${PATIENT_CANCELLED}`,
				chatTransportRef: encCancelChat,
				status: "active",
			}).onConflictDoNothing();
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: PATIENT_CANCELLED,
				channel: "telegram",
				scope: "marketing",
				state: "granted",
				source: "portal",
				decidedAt: weekdayNoonMsk,
			}).onConflictDoNothing();
		});

		const tgDedupe = `test_tg_markup_${randomUUID()}`;
		const tgRes = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			patientId: PATIENT_CANCELLED,
			requestedChannel: "auto",
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: "P0",
			body: "Для Вас открылось удобное окно на завтра в 10:00.",
			replyMarkup: {
				inline_keyboard: [[{ text: "Занять это время", callback_data: "gap_claim:test123" }]],
			},
			dedupeKey: tgDedupe,
			allowUnconfiguredChannelFallback: true,
			now: weekdayNoonMsk,
		});
		assert.equal(tgRes.ok, true);
		assert.equal(tgRes.channel, "telegram");
		const [tgOutbox] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, tgRes.outboxId))
				.limit(1),
		);
		assert.ok(tgOutbox?.replyMarkupJson);
		assert.deepEqual(tgOutbox.replyMarkupJson, {
			inline_keyboard: [[{ text: "Занять это время", callback_data: "gap_claim:test123" }]],
		});

		// 1e. RF Holiday deferral for marketing on Jan 2 (deferred >= Jan 9 in Moscow TZ)
		const jan2Holiday = new Date("2027-01-02T12:00:00+03:00");
		const mktHoliday = await enqueueViaRevenueDispatchGate({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_CANCELLED,
			requestedChannel: "telegram",
			intent: "recall",
			scope: "marketing",
			priorityTier: "P2",
			body: "Напоминаем о плановой гигиене в январе.",
			dedupeKey: `test_holiday_${randomUUID()}`,
			allowUnconfiguredChannelFallback: true,
			now: jan2Holiday,
		});
		assert.equal(mktHoliday.ok, true);
		assert.equal(mktHoliday.deferredByHolidayOrQuietHours, true);
		assert.ok(mktHoliday.scheduledAt.getTime() > new Date("2027-01-08T00:00:00+03:00").getTime());

		// 1f. Inbound "СТОП" suppresses queued marketing outbox & stops active autopilot_sequences
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(autopilotSequences).values({
				organizationId: ORG_A,
				patientId: PATIENT_CANCELLED,
				sequenceKind: "hygiene_recall",
				entityType: "patient",
				entityId: PATIENT_CANCELLED,
				status: "active",
				nextStepAt: jan2Holiday,
			});
			await tx.insert(messengerInboundEvents).values({
				organizationId: ORG_A,
				channel: "telegram",
				externalId: `stop_evt_${randomUUID()}`,
				externalChatId: "987654321",
				patientId: PATIENT_CANCELLED,
				messageText: "СТОП",
				eventKind: "message",
			});
		});

		const ingestReport = await processInboundEvents();
		assert.ok(ingestReport.optOuts >= 1);

		const [postStopOutbox, postStopSeq] = await withFixtureTenant(ORG_A, async (tx) => {
			const [ob] = await tx
				.select({ status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, mktHoliday.outboxId))
				.limit(1);
			const [sq] = await tx
				.select({ status: autopilotSequences.status, stopReason: autopilotSequences.stopReason })
				.from(autopilotSequences)
				.where(
					and(
						eq(autopilotSequences.organizationId, ORG_A),
						eq(autopilotSequences.patientId, PATIENT_CANCELLED),
						eq(autopilotSequences.sequenceKind, "hygiene_recall"),
					),
				)
				.limit(1);
			return [ob, sq] as const;
		});
		assert.equal(postStopOutbox?.status, "suppressed");
		assert.equal(postStopSeq?.status, "stopped_opt_out");
	});

	it("2. Gap-Filler Auction: GET /api/g/:shortCode read-only + 10x concurrent POST claim (1 winner / 9 lost_race) + filled_externally + Lab Guard", async () => {
		const slotStart = new Date(Date.now() + 36 * 3_600_000);
		const slotEnd = new Date(slotStart.getTime() + 45 * 60_000);
		const sourceApptId = fixtureUuid(NS, 40);

		// Setup cancelled slot, offer, 10 candidate claims & Lab Guard test data
		const shortCodes: string[] = [];
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(appointments).values({
				id: sourceApptId,
				organizationId: ORG_A,
				patientId: PATIENT_CANCELLED,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				status: "cancelled",
				startsAt: slotStart,
				endsAt: slotEnd,
			});

			const offer = await createOrGetWaitlistOfferInTx(tx, {
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				sourceAppointmentId: sourceApptId,
				cancelledPatientId: PATIENT_CANCELLED,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				slotStartsAt: slotStart,
				slotEndsAt: slotEnd,
				sourceTrigger: "crm_mutation",
			});

			await tx
				.update(waitlistSlotOffers)
				.set({ status: "open", currentWave: 1 })
				.where(eq(waitlistSlotOffers.id, offer.id));

			for (let i = 0; i < RACE_PATIENTS.length; i += 1) {
				const code = `GAPRACE${i}${randomUUID().slice(0, 4).toUpperCase()}`;
				shortCodes.push(code);
				await tx.insert(waitlistSlotOfferClaims).values({
					organizationId: ORG_A,
					offerId: offer.id,
					patientId: RACE_PATIENTS[i] as string,
					candidatePool: "waitlist",
					priorityScore: 100 - i,
					waveNumber: 1,
					shortCode: code,
					channel: "telegram",
					status: "sent",
				});
			}

			// Setup Lab Guard scenario: 2 future move_earlier candidates, one has active lab order
			const futureMoveTime1 = new Date(slotEnd.getTime() + 48 * 3_600_000);
			const futureMoveTime2 = new Date(slotEnd.getTime() + 50 * 3_600_000);
			await tx.insert(appointments).values([
				{
					id: fixtureUuid(NS, 41),
					organizationId: ORG_A,
					patientId: PATIENT_LAB_BLOCKED,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: futureMoveTime1,
					endsAt: new Date(futureMoveTime1.getTime() + 30 * 60_000),
				},
				{
					id: fixtureUuid(NS, 42),
					organizationId: ORG_A,
					patientId: PATIENT_MOVE_OK,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: futureMoveTime2,
					endsAt: new Date(futureMoveTime2.getTime() + 30 * 60_000),
				},
			]);

			await tx.insert(labOrders).values({
				organizationId: ORG_A,
				patientId: PATIENT_LAB_BLOCKED,
				doctorId: DOCTOR_A,
				secureToken: `lab_tok_${randomUUID()}`,
				orderNumber: `LAB-${randomUUID().slice(0, 6)}`,
				laboratoryName: "Тест ЗТЛ",
				status: "in_progress",
			});
		});

		// 2a. DB trigger populated public_route_index WITHOUT withSuperuserBypass
		const pri = await resolvePublicRouteIndex("gap_offer_claim", shortCodes[0] as string);
		assert.equal(pri.status, "found");
		assert.equal(pri.organizationId, ORG_A);

		// 2b. GET /api/g/:shortCode is strictly read-only & < 5KB HTML with nonce
		const getRes = await app.inject({
			method: "GET",
			url: `/api/g/${shortCodes[0]}`,
		});
		assert.equal(getRes.statusCode, 200);
		assert.ok(Buffer.byteLength(getRes.body, "utf8") < 5120);
		assert.ok(getRes.body.includes('name="nonce"'));
		const [offerBeforeRace] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ status: waitlistSlotOffers.status, bookedAppointmentId: waitlistSlotOffers.bookedAppointmentId })
				.from(waitlistSlotOffers)
				.where(eq(waitlistSlotOffers.sourceAppointmentId, sourceApptId))
				.limit(1),
		);
		assert.equal(offerBeforeRace?.status, "open");
		assert.equal(offerBeforeRace?.bookedAppointmentId, null);

		// 2c. Promise.all: 10 concurrent claims with real CSRF nonces race for the 1 freed slot
		const claimNonces = await Promise.all(
			shortCodes.map(async (code) => {
				const previewRes = await app.inject({
					method: "GET",
					url: `/api/g/${code}`,
				});
				assert.equal(previewRes.statusCode, 200);
				const nonceMatch = previewRes.body.match(/name="nonce"\s+value="([^"]+)"/);
				assert.ok(nonceMatch?.[1], `Expected CSRF nonce for ${code}`);
				return { code, nonce: nonceMatch[1] };
			}),
		);
		const responses = await Promise.all(
			claimNonces.map(({ code, nonce }) =>
				app.inject({
					method: "POST",
					url: `/api/g/${code}/claim`,
					headers: { accept: "application/json", "content-type": "application/json" },
					payload: { action: "claim", nonce },
				}),
			),
		);

		const wins = responses.filter((r) => r.statusCode === 200);
		const losses = responses.filter((r) => r.statusCode === 409);
		assert.equal(wins.length, 1, `Expected 1 winner, got ${wins.length}`);
		assert.equal(losses.length, 9, `Expected 9 losers, got ${losses.length}`);

		const winBody = JSON.parse(wins[0]?.body ?? "{}") as { outcome?: string; appointmentId?: string };
		assert.equal(winBody.outcome, "won");
		assert.ok(winBody.appointmentId);

		const lossBody = JSON.parse(losses[0]?.body ?? "{}") as { outcome?: string; alternativeSlots?: unknown[] };
		assert.equal(lossBody.outcome, "lost_race");
		assert.ok(Array.isArray(lossBody.alternativeSlots));
		assert.ok(lossBody.alternativeSlots.length > 0);

		// Verify DB invariants: 1 won claim, 9 lost_race claims, offer claimed
		const [finalOffer, allClaims] = await withFixtureTenant(ORG_A, async (tx) => {
			const [o] = await tx
				.select()
				.from(waitlistSlotOffers)
				.where(eq(waitlistSlotOffers.sourceAppointmentId, sourceApptId))
				.limit(1);
			const c = o
				? await tx
						.select({ status: waitlistSlotOfferClaims.status })
						.from(waitlistSlotOfferClaims)
						.where(eq(waitlistSlotOfferClaims.offerId, o.id))
				: [];
			return [o, c] as const;
		});
		assert.equal(finalOffer?.status, "claimed");
		assert.equal(allClaims.filter((c) => c.status === "won").length, 1);
		assert.equal(allClaims.filter((c) => c.status === "lost_race").length, 9);

		// 2d. Lab-Dependency Guard excludes PATIENT_LAB_BLOCKED while keeping PATIENT_MOVE_OK
		const ranked = await withFixtureTenant(ORG_A, (tx) =>
			rankWaitlistCandidatesForOffer(tx, {
				organizationId: ORG_A,
				slotStartsAt: slotStart,
				slotEndsAt: slotEnd,
				doctorUserId: DOCTOR_A,
				cancelledPatientId: PATIENT_CANCELLED,
				allowRecallPool: false,
			}),
		);
		assert.equal(ranked.some((r) => r.patientId === PATIENT_LAB_BLOCKED), false);
		assert.equal(ranked.some((r) => r.patientId === PATIENT_MOVE_OK && r.candidatePool === "move_earlier"), true);

		// 2e. filled_externally: CRM booking an overlapping slot closes the open offer & cleans PRI
		const slotStart2 = new Date(Date.now() + 96 * 3_600_000);
		const slotEnd2 = new Date(slotStart2.getTime() + 30 * 60_000);
		const sourceAppt2 = fixtureUuid(NS, 43);
		const code2 = `EXTFILL${randomUUID().slice(0, 5).toUpperCase()}`;

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(appointments).values({
				id: sourceAppt2,
				organizationId: ORG_A,
				patientId: PATIENT_CANCELLED,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				status: "cancelled",
				startsAt: slotStart2,
				endsAt: slotEnd2,
			});
			const offer2 = await createOrGetWaitlistOfferInTx(tx, {
				organizationId: ORG_A,
				sourceAppointmentId: sourceAppt2,
				cancelledPatientId: PATIENT_CANCELLED,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				slotStartsAt: slotStart2,
				slotEndsAt: slotEnd2,
				sourceTrigger: "crm_mutation",
			});
			await tx.update(waitlistSlotOffers).set({ status: "open" }).where(eq(waitlistSlotOffers.id, offer2.id));
			await tx.insert(waitlistSlotOfferClaims).values({
				organizationId: ORG_A,
				offerId: offer2.id,
				patientId: PATIENT_NO_TG,
				candidatePool: "waitlist",
				priorityScore: 90,
				waveNumber: 1,
				shortCode: code2,
				channel: "sms",
				status: "sent",
			});
		});

		await createAppointmentInDb(ORG_A, {
			patientId: PATIENT_NO_TG,
			doctorUserId: DOCTOR_A,
			chairId: CHAIR_A,
			status: "planned",
			startsAt: slotStart2.toISOString(),
			endsAt: slotEnd2.toISOString(),
		});

		const [offer2After, priAfterFill] = await Promise.all([
			withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ status: waitlistSlotOffers.status })
					.from(waitlistSlotOffers)
					.where(eq(waitlistSlotOffers.sourceAppointmentId, sourceAppt2))
					.limit(1),
			),
			resolvePublicRouteIndex("gap_offer_claim", code2),
		]);
		assert.equal(offer2After[0]?.status, "filled_externally");
		assert.equal(priAfterFill.status, "not_found");
	});

	it("3. FORCE RLS isolation under tx-local unprivileged role on all 4 new tables", async () => {
		const rlsTables = [
			"autopilot_sequences",
			"waitlist_slot_offers",
			"waitlist_slot_offer_claims",
			"nps_feedback_responses",
		] as const;

		// Without app.current_tenant -> 0 rows visible
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: rlsTables },
			async (tx) => {
				for (const tbl of rlsTables) {
					const res = await tx.execute<{ cnt: number }>(
						sql`SELECT count(*)::int AS cnt FROM ${sql.identifier(tbl)}`,
					);
					assert.equal(res.rows[0]?.cnt, 0, `${tbl} must return 0 rows without tenant context`);
				}
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["waitlist_slot_offers"],
				insertTables: ["autopilot_sequences"],
			},
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.waitlist_slot_offers', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.autopilot_sequences', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				const offersInA = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt FROM waitlist_slot_offers`,
				);
				assert.ok((offersInA.rows[0]?.cnt ?? 0) >= 1, "ORG_A must see its own offers under FORCE RLS probe");
			},
		);

		// Under ORG_B -> 0 ORG_A rows visible
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["waitlist_slot_offers"] },
			async (tx) => {
				const offersInB = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt FROM waitlist_slot_offers`,
				);
				assert.equal(offersInB.rows[0]?.cnt, 0, "ORG_B must not see ORG_A offers");
			},
		);

		// Cross-tenant INSERT into ORG_A while active tenant = ORG_B must fail RLS WITH CHECK (42501)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["autopilot_sequences"],
						insertTables: ["autopilot_sequences"],
					},
					async (tx) => {
						await tx.execute(
							sql`INSERT INTO autopilot_sequences (organization_id, patient_id, sequence_kind, entity_type, entity_id) VALUES (${ORG_A}::uuid, ${PATIENT_NO_TG}::uuid, 'plan_proposal', 'patient', ${PATIENT_NO_TG}::uuid)`,
						);
					},
				),
			(err: unknown) => {
				const pgErr = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
				const codeOk = pgErr?.code === "42501" || pgErr?.cause?.code === "42501";
				const msg = `${pgErr?.message ?? ""} ${pgErr?.cause?.message ?? ""}`;
				return codeOk && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);
	});

	it("4. PlanHunter 2.0 (no fake installment), FaqZeroTokenResolver (0 LLM), PlanNegotiationAiPlugin guards & 8n owner_evening_digest RBAC", async () => {
		// 4a. PlanHunter 2.0 enrolls stale plan WITHOUT installment mention when installment_enabled = false
		const encMoveChat = encryptTelegramChatId("555666777");
		assert.ok(encMoveChat);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(denteTelegramChatLinks).values({
				organizationId: ORG_A,
				subjectType: "patient",
				subjectId: PATIENT_MOVE_OK,
				chatFingerprint: `fp_${PATIENT_MOVE_OK}`,
				chatTransportRef: encMoveChat,
				status: "active",
			}).onConflictDoNothing();
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_A,
				patientId: PATIENT_MOVE_OK,
				channel: "telegram",
				scope: "marketing",
				state: "granted",
				source: "portal",
				decidedAt: new Date(),
			}).onConflictDoNothing();
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PATIENT_MOVE_OK,
				doctorId: DOCTOR_A,
				name: "Восстановление зубного ряда",
				status: "Approved",
				totalPriceKopecks: 1_500_000n,
				updatedAt: new Date(Date.now() - 5 * 24 * 3_600_000),
			}).onConflictDoNothing();
		});

		const enrolled = await enrollOrAdvancePlanHunterSequences(ORG_A);
		assert.ok(enrolled.enrolled >= 1);

		const tick = await tickDueAutopilotSequences(ORG_A);
		assert.ok(tick.advanced >= 1);

		const seqOutbox = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_A),
						eq(communicationOutbox.attributionEntityId, PLAN_A),
					),
				)
				.limit(1),
		);
		assert.ok(seqOutbox[0]?.body);
		assert.equal(seqOutbox[0].body.toLowerCase().includes("рассрочк"), false);

		// 4b. FaqZeroTokenResolver answers parking & live catalog price with 0 LLM tokens
		const faqParking = await resolveFaqZeroTokenAnswer({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			text: "Подскажите, есть ли у вас парковка?",
		});
		assert.ok(faqParking?.text.includes("гостевая парковка"));
		assert.equal(faqParking?.metadata?.zeroTokens, true);

		const faqPrice = await resolveFaqZeroTokenAnswer({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			text: "Сколько стоит профессиональная гигиена?",
		});
		const normalizedPriceText = faqPrice?.text.replace(/\u00a0/g, " ") ?? "";
		assert.ok(normalizedPriceText.includes("5 200") || normalizedPriceText.includes("5200"));

		// 4b-neg. Empty working_hours_text must NOT promise "ежедневно", and non-RU countryCode must NOT promise RU 13% deduction
		const faqHoursEmpty = await resolveFaqZeroTokenAnswer({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			text: "Подскажите ваш график работы?",
		});
		assert.ok(faqHoursEmpty?.text);
		assert.equal(faqHoursEmpty.text.toLowerCase().includes("ежедневно"), false);
		assert.equal(faqHoursEmpty.text.toLowerCase().includes("администратор"), true);

		for (const nonRuCountry of ["KZ", "ES"] as const) {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(clinicSettingsV2)
					.values({
						organizationId: ORG_A,
						scopeType: "branch",
						scopeId: CLINIC_A,
						settingKey: "clinic.localization.country_code",
						valueJson: nonRuCountry,
					})
					.onConflictDoUpdate({
						target: [
							clinicSettingsV2.organizationId,
							clinicSettingsV2.scopeType,
							clinicSettingsV2.scopeId,
							clinicSettingsV2.settingKey,
						],
						set: { valueJson: nonRuCountry },
					});
			});
			try {
				const faqTaxNonRu = await resolveFaqZeroTokenAnswer({
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					text: "Оформляете налоговый вычет?",
				});
				assert.ok(faqTaxNonRu?.text);
				assert.equal(faqTaxNonRu.text.includes("13%"), false, `${nonRuCountry} must not promise RU 13% tax deduction`);
				assert.equal(faqTaxNonRu.text.toLowerCase().includes("администратор"), true);
			} finally {
				await withFixtureTenant(ORG_A, async (tx) => {
					await tx
						.delete(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, ORG_A),
								eq(clinicSettingsV2.scopeType, "branch"),
								eq(clinicSettingsV2.scopeId, CLINIC_A),
								eq(clinicSettingsV2.settingKey, "clinic.localization.country_code"),
							),
						);
				});
			}
		}

		// Also verify empty/undefined country_code does NOT promise RU 13% tax deduction
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: ORG_A,
					scopeType: "branch",
					scopeId: CLINIC_A,
					settingKey: "clinic.localization.country_code",
					valueJson: "",
				})
				.onConflictDoUpdate({
					target: [
						clinicSettingsV2.organizationId,
						clinicSettingsV2.scopeType,
						clinicSettingsV2.scopeId,
						clinicSettingsV2.settingKey,
					],
					set: { valueJson: "" },
				});
		});
		try {
			const faqTaxEmpty = await resolveFaqZeroTokenAnswer({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				text: "Оформляете налоговый вычет?",
			});
			assert.ok(faqTaxEmpty?.text);
			assert.equal(faqTaxEmpty.text.includes("13%"), false, "Empty/unset country_code must not promise RU 13% tax deduction");
		} finally {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.delete(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, ORG_A),
							eq(clinicSettingsV2.scopeType, "branch"),
							eq(clinicSettingsV2.scopeId, CLINIC_A),
							eq(clinicSettingsV2.settingKey, "clinic.localization.country_code"),
						),
					);
			});
		}

		// 4c. PlanNegotiationAiPlugin: AiPrivacySession masking + PriceHallucinationGuard + BotLoopGuard (3 replies -> paused_bot_loop)
		let capturedSanitizedPrompt = "";
		let mockReplyText = "По плану лечения ориентировочная сумма составляет 15 000 ₽.";
		const aiPlugin = new PlanNegotiationAiPlugin({
			llmComplete: async (msgs) => {
				capturedSanitizedPrompt = msgs.map((m) => m.content ?? "").join("\n");
				return mockReplyText;
			},
		});

		// PriceHallucinationGuard blocks unverified 9999 ₽
		mockReplyText = "Специально для Вас коронка стоит 9 999 ₽.";
		const blockedPriceReply = await aiPlugin.handle(
			{
				channel: "telegram",
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				botConfigId: "default",
				senderId: "loop_user_1",
				senderName: "Иванова Мария",
				text: "Почему так дорого по плану, телефон +79161001010?",
				timestamp: Date.now(),
				rawEvent: { patientId: PATIENT_CANCELLED },
			},
			{
				botId: `telegram:${ORG_A}:default`,
				channel: "telegram",
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				botConfigId: "default",
				tokenHash: "h",
				isActive: true,
				enabledPlugins: [],
				registeredAt: new Date(),
				lastActiveAt: null,
				lastError: null,
				metadata: {},
				metrics: { totalMessages: 0, successMessages: 0, failedMessages: 0, rateLimitedMessages: 0, avgLatencyMs: 0, lastLatencyMs: 0 },
			},
		);
		assert.equal(blockedPriceReply?.actionExecuted, "price_hallucination_blocked");
		assert.equal(capturedSanitizedPrompt.includes("+79161001010"), false, "Phone PII must be masked before LLM");
		assert.ok(capturedSanitizedPrompt.includes("<untrusted_patient_message>"));

		// BotLoopGuard: 2 more valid replies (reaching limit 3), then 4th triggers paused_bot_loop, 5th returns null
		mockReplyText = "Оплата по плану лечения проходит поэтапно по официальному прайсу.";
		const botRuntime = {
			botId: `telegram:${ORG_A}:default`,
			channel: "telegram" as const,
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			botConfigId: "default",
			tokenHash: "h",
			isActive: true,
			enabledPlugins: [],
			registeredAt: new Date(),
			lastActiveAt: null,
			lastError: null,
			metadata: {},
			metrics: { totalMessages: 0, successMessages: 0, failedMessages: 0, rateLimitedMessages: 0, avgLatencyMs: 0, lastLatencyMs: 0 },
		};
		const r2 = await aiPlugin.handle(
			{ channel: "telegram", organizationId: ORG_A, clinicId: CLINIC_A, botConfigId: "default", senderId: "loop_user_1", text: "Расскажите про этапы плана", timestamp: Date.now(), rawEvent: { patientId: PATIENT_CANCELLED } },
			botRuntime,
		);
		assert.equal(r2?.actionExecuted, "plan_negotiation_ai_reply");
		const r3 = await aiPlugin.handle(
			{ channel: "telegram", organizationId: ORG_A, clinicId: CLINIC_A, botConfigId: "default", senderId: "loop_user_1", text: "А можно поэтапно лечиться?", timestamp: Date.now(), rawEvent: { patientId: PATIENT_CANCELLED } },
			botRuntime,
		);
		assert.equal(r3?.actionExecuted, "plan_negotiation_ai_reply");

		const r4 = await aiPlugin.handle(
			{ channel: "telegram", organizationId: ORG_A, clinicId: CLINIC_A, botConfigId: "default", senderId: "loop_user_1", text: "Повторяю про план", timestamp: Date.now(), rawEvent: { patientId: PATIENT_CANCELLED } },
			botRuntime,
		);
		assert.equal(r4?.actionExecuted, "paused_bot_loop");

		const r5 = await aiPlugin.handle(
			{ channel: "telegram", organizationId: ORG_A, clinicId: CLINIC_A, botConfigId: "default", senderId: "loop_user_1", text: "Ещё сообщение", timestamp: Date.now(), rawEvent: { patientId: PATIENT_CANCELLED } },
			botRuntime,
		);
		assert.equal(r5, null);

		// 4d. 8n RBAC: owner_evening_digest excludes admin staff links!
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				mode: "shared_dente_bot",
				isActive: true,
			}).onConflictDoNothing();
			await tx.insert(denteTelegramChatLinks).values([
				{
					organizationId: ORG_A,
					subjectType: "staff",
					subjectId: ADMIN_A,
					chatFingerprint: `staff_${ADMIN_A}`,
					chatTransportRef: encryptTelegramChatId("111000111") ?? "111000111",
					status: "active",
				},
			]).onConflictDoNothing();
		});
		const jobs = buildScheduledDaemonJobs({
			setZtlAlerts: () => undefined,
			setEmrAlerts: () => undefined,
			setRetentionSummaries: () => undefined,
			setSanpinDigests: () => undefined,
		});
		const digestJob = jobs.find((j) => j.name === "owner_evening_digest");
		assert.ok(digestJob);
		const digestResult = (await digestJob.runner({ organizationId: ORG_A })) as { sentCount?: number } | null;
		assert.equal(digestResult?.sentCount, 0, "Admin must NOT receive owner_evening_digest");
	});

	it("5. Post-Op Care Loop (severe pain -> P0 doctor task + suppress NPS), Reputation Shield 1-5★ Balancer & API Routes", async () => {
		const completedSurgeryAppt = fixtureUuid(NS, 44);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(appointments).values({
				id: completedSurgeryAppt,
				organizationId: ORG_A,
				patientId: PATIENT_MOVE_OK,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_A,
				status: "completed",
				reason: "Удаление ретинированного зуба, наложение швов",
				startsAt: new Date(Date.now() - 2 * 3_600_000),
				endsAt: new Date(Date.now() - 3_600_000),
			});
			await tx.insert(systemBackgroundJobs).values({
				organizationId: ORG_A,
				queueName: "revenue_autopilot",
				taskName: "revenue.nps_prompt_dispatch",
				payload: { organizationId: ORG_A, appointmentId: completedSurgeryAppt, patientId: PATIENT_MOVE_OK },
				status: "pending",
				scheduledFor: new Date(Date.now() + 24 * 3_600_000),
				idempotencyKey: `test_nps_suppress:${completedSurgeryAppt}`,
			});
		});

		await schedulePostOpCareForCompletedAppointment({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			appointmentId: completedSurgeryAppt,
			patientId: PATIENT_MOVE_OK,
			isSurgery: true,
			hasSutures: true,
		});

		// Patient taps "Сильная боль / отёк"
		const postOpRes = await handlePostOpPatientSymptomReport({
			organizationId: ORG_A,
			patientId: PATIENT_MOVE_OK,
			appointmentId: completedSurgeryAppt,
			channel: "telegram",
			severity: "severe_pain_or_swelling",
			symptomText: "Сильная пульсирующая боль и нарастающий отёк",
		});
		assert.equal(postOpRes.taskCreated, true);
		assert.ok(postOpRes.npsSuppressedCount >= 1);

		const [suppressedJob, postOpAlert] = await withFixtureTenant(ORG_A, async (tx) => {
			const [j] = await tx
				.select({ status: systemBackgroundJobs.status })
				.from(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.idempotencyKey, `test_nps_suppress:${completedSurgeryAppt}`))
				.limit(1);
			const [a] = await tx
				.select({ alertDomain: proactiveClinicalAlerts.alertDomain })
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_A),
						eq(proactiveClinicalAlerts.alertDomain, "post_op_care"),
						eq(proactiveClinicalAlerts.patientId, PATIENT_MOVE_OK),
					),
				)
				.limit(1);
			return [j, a] as const;
		});
		assert.equal(suppressedJob?.status, "cancelled");
		assert.equal(postOpAlert?.alertDomain, "post_op_care");

		// Reputation Shield 1★ vs 5★ SmartPlatformBalancer + repeat 5★ referral
		const neg = await processPatientNpsRating({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_NO_TG,
			channel: "telegram",
			rating: 1,
			comment: "Долго ждал в очереди",
		});
		assert.equal(neg.shieldOutcome, "escalated_private");
		assert.equal(neg.routedPlatform, null);
		assert.ok(neg.escalationTaskId);

		const pos1 = await processPatientNpsRating({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_MOVE_OK,
			channel: "telegram",
			rating: 5,
		});
		assert.equal(pos1.shieldOutcome, "routed_public");
		assert.equal(pos1.routedPlatform, "yandex_maps");

		// Second 5★ from different patient hits daily cap 1 on yandex -> balances to 2gis
		const pos2 = await processPatientNpsRating({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_LAB_BLOCKED,
			channel: "telegram",
			rating: 5,
		});
		assert.equal(pos2.shieldOutcome, "routed_public");
		assert.equal(pos2.routedPlatform, "2gis");

		// Repeat 5★ from PATIENT_MOVE_OK routes to referral
		const posRepeat = await processPatientNpsRating({
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			patientId: PATIENT_MOVE_OK,
			channel: "telegram",
			rating: 5,
		});
		assert.equal(posRepeat.shieldOutcome, "routed_referral");
		assert.equal(posRepeat.routedPlatform, "referral");

		// Revenue Autopilot HTTP endpoints: auth (401), Zod .strict() (400), overview (200), resolve NPS (200)
		const unauthOverview = await app.inject({
			method: "GET",
			url: "/api/revenue/autopilot/overview",
		});
		assert.equal(unauthOverview.statusCode, 401);

		const overviewRes = await app.inject({
			method: "GET",
			url: "/api/revenue/autopilot/overview",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA },
		});
		assert.equal(overviewRes.statusCode, 200);

		const badResolve = await app.inject({
			method: "POST",
			url: `/api/revenue/reputation/nps/${neg.responseId}/resolve`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA },
			payload: { resolutionNote: "Созвонились", unexpectedField: true },
		});
		assert.equal(badResolve.statusCode, 400);

		const okResolve = await app.inject({
			method: "POST",
			url: `/api/revenue/reputation/nps/${neg.responseId}/resolve`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { resolutionNote: "Созвонились, подарили профгигиену" },
		});
		assert.equal(okResolve.statusCode, 200);
	});
});
