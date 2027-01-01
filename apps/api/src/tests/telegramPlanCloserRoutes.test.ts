import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	communicationOutbox,
	crmLeads,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	organizations,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../db/schema.js";
import { registerTelegramRoutes } from "../routes/telegram.js";
import { updateDenteTelegramBotSettings } from "../routes/telegram/telegramCanonicalStore.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { TelegramTreatmentPlanCloserService } from "../services/telegram/TelegramTreatmentPlanCloserService.js";
import { TelegramTokenVault } from "../services/telegram/TelegramTokenVault.js";
import { signToken } from "../utils/cryptoHelper.js";
import { encryptTelegramChatId } from "../utils/telegramChatRef.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

describe("Telegram Treatment Plan Closer: Routes, Webhooks & Leads Integration", () => {
	const TEST_SECRET = "tg-plan-closer-test-secret------".padEnd(48, "p");
	const TEST_ORG_ID = fixtureUuid("tg-plan-closer-test", 1);
	const DOCTOR_ID = fixtureUuid("tg-plan-closer-test", 2);
	const PATIENT_ID = fixtureUuid("tg-plan-closer-test", 3);
	const PLAN_ID = fixtureUuid("tg-plan-closer-test", 4);
	const FOREIGN_ORG_ID = fixtureUuid("tg-plan-closer-test", 99);
	const FOREIGN_DOCTOR_ID = fixtureUuid("tg-plan-closer-test", 98);

	const BOT_TOKEN = "123456789:AAFakeTokenForPlanCloserTesting";
	const TG_CHAT_ID = "987654321";
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
		DENTE_TELEGRAM_BOT_TOKEN: process.env.DENTE_TELEGRAM_BOT_TOKEN,
		DENTE_TELEGRAM_BOT_USERNAME: process.env.DENTE_TELEGRAM_BOT_USERNAME,
		DENTE_TELEGRAM_ORGANIZATION_ID: process.env.DENTE_TELEGRAM_ORGANIZATION_ID,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE:
			process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
		DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY:
			process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let foreignClinicToken = "";
	let foreignStaffToken = "";
	const originalFetch = globalThis.fetch;

	const signedHeadersFor = (
		orgId: string,
		extra?: { idempotency?: boolean; spoofOrgId?: string },
	): Record<string, string> => ({
		[CLINIC_TOKEN_HEADER]: orgId === FOREIGN_ORG_ID ? foreignClinicToken : clinicToken,
		[STAFF_TOKEN_HEADER]: orgId === FOREIGN_ORG_ID ? foreignStaffToken : staffToken,
		...(extra?.idempotency ? { "idempotency-key": randomUUID() } : {}),
		...(extra?.spoofOrgId
			? { [ORGANIZATION_HEADER]: extra.spoofOrgId, organizationid: extra.spoofOrgId }
			: {}),
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
		process.env.DENTE_TELEGRAM_BOT_TOKEN = BOT_TOKEN;
		process.env.DENTE_TELEGRAM_BOT_USERNAME = "dente_closer_bot";
		process.env.DENTE_TELEGRAM_ORGANIZATION_ID = TEST_ORG_ID;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_TELEGRAM_ALLOW_UNGUARDED_CONTROL_PLANE = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();
		process.env.DENTAL_STATE_PERSISTENCE = "on";
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY =
			"1234567890123456789012345678901234567890123456789012345678901234";
		updateDenteTelegramBotSettings({
			organizationId: TEST_ORG_ID,
			mode: "shared_dente_bot",
			botUsername: "dente_closer_bot",
		});

		// Мокаем fetch для ответов Telegram Bot API
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, result: { message_id: 88801 } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});

		app = createTenantTestApp();
		await registerTelegramRoutes(app);
		await app.ready();

		await purgeFixtureOrganizations([TEST_ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({ id: TEST_ORG_ID, name: "Клиника DENTE Дожим Планов" }).onConflictDoNothing();
			await tx
				.delete(denteTelegramBotConfigs)
				.where(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID));
			await tx
				.insert(denteTelegramBotConfigs)
				.values({
					organizationId: TEST_ORG_ID,
					botConfigId: "default",
					mode: "clinic_owned_bot",
					botUsername: "dente_closer_bot",
					ownBotUsername: "dente_closer_bot",
					tokenSecretRef: TelegramTokenVault.encryptToken(BOT_TOKEN, TEST_ORG_ID),
					isActive: true,
				});
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Смирнова Анна Павловна",
					email: "smirnova.closer@dente.local",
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
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: TEST_ORG_ID,
				fullName: "Иван Иванович Иванов",
				phone: "+7 999 111-22-33",
			}).onConflictDoNothing();

			const encChatRef = encryptTelegramChatId(TG_CHAT_ID) || "test_ref";
			await tx.insert(denteTelegramChatLinks).values({
				id: fixtureUuid("tg-plan-closer-test", 10),
				organizationId: TEST_ORG_ID,
				subjectType: "patient",
				subjectId: PATIENT_ID,
				chatFingerprint: "fp_closer_patient_1",
				chatTransportRef: encChatRef,
				chatIdLast4: "4321",
				status: "active",
			}).onConflictDoNothing();

			// Создаем открытый план лечения 49 часов назад
			const twoDaysAgo = new Date(Date.now() - 49 * 3600 * 1000);
			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: TEST_ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				title: "Комплексная реабилитация (позиции 16, 26, 46)",
				name: "Комплексная реабилитация (позиции 16, 26, 46)",
				status: "Draft",
				totalPrice: "207000.00",
				totalPriceKopecks: 20700000n,
				createdAt: twoDaysAgo,
				updatedAt: twoDaysAgo,
			}).onConflictDoNothing();

			// Добавляем позиции с зубами 16, 26, 46
			await tx.insert(treatmentPlanItemsNew).values([
				{ id: fixtureUuid("tg-plan-closer-test", 21), organizationId: TEST_ORG_ID, planId: PLAN_ID, toothNumber: 16, priceId: "P-16", quantity: 1, price: "69000.00", phase: 1 },
				{ id: fixtureUuid("tg-plan-closer-test", 22), organizationId: TEST_ORG_ID, planId: PLAN_ID, toothNumber: 26, priceId: "P-26", quantity: 1, price: "69000.00", phase: 2 },
				{ id: fixtureUuid("tg-plan-closer-test", 23), organizationId: TEST_ORG_ID, planId: PLAN_ID, toothNumber: 46, priceId: "P-46", quantity: 1, price: "69000.00", phase: 3 },
			]).onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Чужая клиника изоляции" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_DOCTOR_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Соседний Владелец Клиники",
					email: "foreign.closer@dente.local",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "owner", isActive: true },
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
					fullName: "Смирнова Анна Павловна",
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
					fullName: "Соседний Владелец Клиники",
					role: "owner",
				},
			})
		).staffToken;
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		invalidateStaffSessionCache(DOCTOR_ID, TEST_ORG_ID);
		invalidateStaffSessionCache(FOREIGN_DOCTOR_ID, FOREIGN_ORG_ID);
		if (typeof mock.restoreAll === "function") {
			mock.restoreAll();
		} else if (typeof mock.reset === "function") {
			mock.reset();
		}
		try {
			await purgeFixtureOrganizations([TEST_ORG_ID, FOREIGN_ORG_ID]);
		} finally {
			if (app) {
				await app.close();
			}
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
	// 1. ИНТЕГРАЦИЯ С БАЗОЙ И ЛИДАМИ CRM (POSTGRESQL 18)
	// ========================================================================
	describe("1. Database Domain Integration & Lead Creation", () => {
		it("finds pending plans for patient with calculated stages and installments", async () => {
			const plans = await TelegramTreatmentPlanCloserService.getPendingTreatmentPlansForPatient(
				PATIENT_ID,
				TEST_ORG_ID,
			);

			assert.ok(Array.isArray(plans));
			assert.ok(plans.length >= 1, "Should find at least 1 plan in DB");
			const p = plans[0];
			assert.ok(p);
			assert.strictEqual(p.planId, PLAN_ID);
			assert.strictEqual(p.patientName, "Иван Иванович Иванов");
			assert.strictEqual(p.doctorName, "Смирнова Анна Павловна");
			assert.strictEqual(p.totalPriceRub, 207000);
			assert.deepStrictEqual(p.teeth, [16, 26, 46]);
			assert.strictEqual(p.followUpEligible, true, "Plan is 49 hours old, eligible for follow-up");
			assert.strictEqual(p.installments[12].monthlyPaymentRub, 17250);
		});

		it("creates CRM lead on 1-click installment application (status INSTALLMENT_REQUEST)", async () => {
			const res = await TelegramTreatmentPlanCloserService.createInstallmentLead({
				planId: PLAN_ID,
				monthsCount: 12,
				organizationId: TEST_ORG_ID,
				notes: "Тестовая подача через Telegram",
			});

			assert.strictEqual(res.ok, true);
			assert.ok(res.leadId);
			assert.strictEqual(res.plan.planId, PLAN_ID);

			const [lead] = await withFixtureTenant(TEST_ORG_ID, async (tx) =>
				tx
					.select()
					.from(crmLeads)
					.where(sql`${crmLeads.id} = ${res.leadId}`)
					.limit(1),
			);

			assert.ok(lead);
			assert.strictEqual(lead.status, "INSTALLMENT_REQUEST");
			assert.strictEqual(lead.source, "telegram_plan_closer");
			assert.strictEqual(lead.expectedRevenueKopecks, BigInt(20700000));
			assert.ok(lead.notes?.includes("12 месяцев"));
			assert.ok(lead.notes?.includes("17 250 ₽/мес"));
		});

		it("creates curator call request lead (status CURATOR_CALL_REQUEST)", async () => {
			const res = await TelegramTreatmentPlanCloserService.createCuratorCallRequest({
				planId: PLAN_ID,
				organizationId: TEST_ORG_ID,
				notes: "Пациент просит перезвонить по этапам лечения",
			});

			assert.strictEqual(res.ok, true);
			assert.ok(res.leadId);

			const [lead] = await withFixtureTenant(TEST_ORG_ID, async (tx) =>
				tx
					.select()
					.from(crmLeads)
					.where(sql`${crmLeads.id} = ${res.leadId}`)
					.limit(1),
			);

			assert.ok(lead);
			assert.strictEqual(lead.status, "CURATOR_CALL_REQUEST");
			assert.strictEqual(lead.source, "telegram_plan_closer");
			assert.strictEqual(lead.expectedRevenueKopecks, BigInt(20700000));
		});

		it("stores empty string instead of phantom '+7 000 000-00-00' when patient phone is missing", async () => {
			const createdLeadIds: string[] = [];
			try {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx
						.update(patients)
						.set({ phone: null })
						.where(eq(patients.id, PATIENT_ID));
				});

				const instRes = await TelegramTreatmentPlanCloserService.createInstallmentLead({
					planId: PLAN_ID,
					monthsCount: 6,
					organizationId: TEST_ORG_ID,
				});
				createdLeadIds.push(instRes.leadId);

				const callRes = await TelegramTreatmentPlanCloserService.createCuratorCallRequest({
					planId: PLAN_ID,
					organizationId: TEST_ORG_ID,
				});
				createdLeadIds.push(callRes.leadId);

				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					for (const id of createdLeadIds) {
						const [lead] = await tx
							.select({ phone: crmLeads.phone })
							.from(crmLeads)
							.where(eq(crmLeads.id, id))
							.limit(1);
						assert.ok(lead);
						assert.strictEqual(lead.phone, "");
						assert.notStrictEqual(lead.phone, "+7 000 000-00-00");
					}
				});
			} finally {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx
						.update(patients)
						.set({ phone: "+7 999 111-22-33" })
						.where(eq(patients.id, PATIENT_ID));
					for (const id of createdLeadIds) {
						await tx.delete(crmLeads).where(eq(crmLeads.id, id));
					}
				});
			}
		});

		it("finds follow-up candidates that are >= 48 hours old and linked to Telegram", async () => {
			const candidates = await TelegramTreatmentPlanCloserService.findFollowUpCandidates(TEST_ORG_ID, 48);

			assert.ok(Array.isArray(candidates));
			assert.ok(candidates.some((c) => c.planId === PLAN_ID));
		});

		it("sends follow-up message via communicationOutbox + deliveryPolicy", async () => {
			const sendRes = await TelegramTreatmentPlanCloserService.sendPlanFollowUpMessage({
				planId: PLAN_ID,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
				force: true,
				now: new Date("2026-10-05T10:00:00.000Z"),
			});

			assert.strictEqual(sendRes.ok, true);
			assert.strictEqual(sendRes.messageId, 88801);
			assert.ok(sendRes.outboxId);
		});
	});

	// ========================================================================
	// 2. ОБРАБОТЧИК CALLBACK_QUERY (IN-PLACE UI РОУТИНГ)
	// ========================================================================
	describe("2. In-Place UI Callback Query Dispatcher", () => {
		it("handles closer:stages callback and returns stages screen", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:stages:${PLAN_ID}`,
				callbackQueryId: "cq_1",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_stages");
			assert.ok(res.screen?.text.includes("Поэтапный план лечения под ключ"));
		});

		it("handles closer:calc:12 callback and returns 12-month calculator", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:calc:${PLAN_ID}:12`,
				callbackQueryId: "cq_2",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_calc");
			assert.ok(res.screen?.text.includes("17 250 ₽/мес"));
		});

		it("handles closer:calc:24 callback with dynamic recalculation to 8 625 ₽/mo", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:calc:${PLAN_ID}:24`,
				callbackQueryId: "cq_3",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_calc");
			assert.ok(res.screen?.text.includes("8 625 ₽/мес"));
		});

		it("handles closer:apply_installment:12 and submits lead in 1-click", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:apply_installment:${PLAN_ID}:12`,
				callbackQueryId: "cq_4",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_apply_installment");
			assert.ok(res.screen?.text.includes("Заявка на рассрочку принята"));
		});

		it("handles closer:obj_fear and delivers reassuring clinical pain-free protocol", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:obj_fear:${PLAN_ID}`,
				callbackQueryId: "cq_5",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_obj_fear");
			assert.ok(res.screen?.text.includes("Компьютерная анестезия STA"));
		});

		it("handles closer:call_curator and schedules care coordinator call", async () => {
			const res = await TelegramTreatmentPlanCloserService.handleCallbackQuery({
				callbackData: `closer:call_curator:${PLAN_ID}`,
				callbackQueryId: "cq_6",
				chatFingerprint: "fp_test_1",
				chatId: TG_CHAT_ID,
				messageId: 88801,
				botToken: BOT_TOKEN,
				organizationId: TEST_ORG_ID,
			});

			assert.strictEqual(res.handled, true);
			assert.strictEqual(res.action, "closer_call_curator");
			assert.ok(res.screen?.text.includes("Звонок куратора заботы забронирован!"));
		});
	});

	// ========================================================================
	// 3. FASTIFY REST РОУТЫ
	// ========================================================================
	describe("3. Fastify REST Endpoints", () => {
		it("GET /api/telegram/treatment-plans/pending/:patientId returns pending plans", async () => {
			const response = await app.inject({
				method: "GET",
				url: `/api/telegram/treatment-plans/pending/${PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: signedHeadersFor(TEST_ORG_ID),
			});

			assert.strictEqual(response.statusCode, 200);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.ok, true);
			assert.strictEqual(body.patientId, PATIENT_ID);
			assert.ok(Array.isArray(body.plans));
			assert.ok(body.plans.length >= 1);
			assert.strictEqual(body.plans[0].planId, PLAN_ID);
			assert.strictEqual(body.plans[0].totalPriceRub, 207000);
			assert.strictEqual(body.plans[0].installments[12].monthlyPaymentRub, 17250);
		});

		it("POST /api/telegram/treatment-plans/:planId/installment-calc computes installment schedule", async () => {
			const response = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/installment-calc`,
				headers: {
					...signedHeadersFor(TEST_ORG_ID, { idempotency: true }),
					"content-type": "application/json",
				},
				body: JSON.stringify({
					monthsCount: 12,
					downPaymentRub: 0,
					bankProvider: "tinkoff",
				}),
			});

			assert.strictEqual(response.statusCode, 200);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.ok, true);
			assert.strictEqual(body.planId, PLAN_ID);
			assert.strictEqual(body.monthsCount, 12);
			assert.strictEqual(body.monthlyPaymentRub, 17250);
			assert.strictEqual(body.totalOverpaymentRub, 0);
			assert.strictEqual(body.ndflRefundAmountRub, 26910);
			assert.ok(body.monthlyPaymentFormatted.includes("17 250 ₽/мес"));
			assert.strictEqual(body.partsRub.length, 12);
		});

		it("POST /api/telegram/treatment-plans/:planId/send-followup sends message", async () => {
			const response = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/send-followup`,
				headers: {
					...signedHeadersFor(TEST_ORG_ID, { idempotency: true }),
					"content-type": "application/json",
				},
				body: JSON.stringify({
					force: true,
					botToken: BOT_TOKEN,
				}),
			});

			assert.strictEqual(response.statusCode, 200);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.ok, true);
			if (!body.deferred) {
				assert.strictEqual(body.messageId, 88801);
			}
		});

		it("returns 404 PlanNotFound for non-existent treatment plan (Mandate 8z)", async () => {
			const response = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/00000000-0000-0000-0000-ffffffffffff/installment-calc`,
				headers: {
					...signedHeadersFor(TEST_ORG_ID, { idempotency: true }),
					"content-type": "application/json",
				},
				body: JSON.stringify({
					monthsCount: 12,
					downPaymentRub: 0,
					bankProvider: "tinkoff",
				}),
			});

			assert.strictEqual(response.statusCode, 404);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.error, "PlanNotFound");
		});

		it("validates bad requests on invalid parameters", async () => {
			const invalidCalc = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/installment-calc`,
				headers: {
					...signedHeadersFor(TEST_ORG_ID, { idempotency: true }),
					"content-type": "application/json",
				},
				body: JSON.stringify({
					monthsCount: 99, // недопустимый срок
				}),
			});

			assert.strictEqual(invalidCalc.statusCode, 400);
			const errBody = JSON.parse(invalidCalc.body);
			assert.strictEqual(errBody.error, "ValidationError");
		});

		it("rejects unauthenticated requests even when ?organizationId or x-organization-id is supplied", async () => {
			const spoofHeaders = {
				[ORGANIZATION_HEADER]: TEST_ORG_ID,
				organizationid: TEST_ORG_ID,
			};
			const unauthPending = await app.inject({
				method: "GET",
				url: `/api/telegram/treatment-plans/pending/${PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: spoofHeaders,
			});
			assert.strictEqual(unauthPending.statusCode, 401);

			const unauthCalc = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/installment-calc`,
				headers: {
					...spoofHeaders,
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
				},
				body: JSON.stringify({ monthsCount: 12 }),
			});
			assert.strictEqual(unauthCalc.statusCode, 401);

			const unauthFollowup = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/send-followup`,
				headers: {
					...spoofHeaders,
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
				},
				body: JSON.stringify({ force: true }),
			});
			assert.strictEqual(unauthFollowup.statusCode, 401);
		});

		it("enforces tenant isolation, ignores spoofed headers/?organizationId and enforces FORCE RLS", async () => {
			const pendingRes = await app.inject({
				method: "GET",
				url: `/api/telegram/treatment-plans/pending/${PATIENT_ID}?organizationId=${TEST_ORG_ID}`,
				headers: signedHeadersFor(FOREIGN_ORG_ID, { spoofOrgId: TEST_ORG_ID }),
			});
			assert.strictEqual(pendingRes.statusCode, 200);
			const pendingBody = JSON.parse(pendingRes.body);
			assert.strictEqual(pendingBody.plans.length, 0);

			const calcRes = await app.inject({
				method: "POST",
				url: `/api/telegram/treatment-plans/${PLAN_ID}/installment-calc`,
				headers: {
					...signedHeadersFor(FOREIGN_ORG_ID, { idempotency: true, spoofOrgId: TEST_ORG_ID }),
					"content-type": "application/json",
				},
				body: JSON.stringify({ monthsCount: 12 }),
			});
			assert.strictEqual(calcRes.statusCode, 404);
			assert.strictEqual(JSON.parse(calcRes.body).error, "PlanNotFound");

			const tables = [
				"treatment_plans",
				"treatment_plan_items_new",
				"crm_leads",
				"dente_telegram_chat_links",
				"communication_outbox",
			];
			await withTxLocalRlsTesterRole(
				{ tenantId: FOREIGN_ORG_ID, selectTables: tables },
				async (tx) => {
					assert.strictEqual((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, TEST_ORG_ID))).length, 0);
					assert.strictEqual((await tx.select({ id: treatmentPlanItemsNew.id }).from(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, TEST_ORG_ID))).length, 0);
					assert.strictEqual((await tx.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.organizationId, TEST_ORG_ID))).length, 0);
					assert.strictEqual((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, TEST_ORG_ID))).length, 0);
					assert.strictEqual((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, TEST_ORG_ID))).length, 0);
				},
			);
			await withTxLocalRlsTesterRole(
				{ tenantId: TEST_ORG_ID, selectTables: tables },
				async (tx) => {
					assert.ok((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: treatmentPlanItemsNew.id }).from(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, TEST_ORG_ID))).length >= 3);
					assert.ok((await tx.select({ id: crmLeads.id }).from(crmLeads).where(eq(crmLeads.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: denteTelegramChatLinks.id }).from(denteTelegramChatLinks).where(eq(denteTelegramChatLinks.organizationId, TEST_ORG_ID))).length >= 1);
					assert.ok((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, TEST_ORG_ID))).length >= 1);
				},
			);
		});

		it("ignores client-supplied botToken in send-followup and requires server bot configuration", async () => {
			const prevTg = process.env.TELEGRAM_BOT_TOKEN;
			const prevDenteTg = process.env.DENTE_TELEGRAM_BOT_TOKEN;
			Reflect.deleteProperty(process.env, "TELEGRAM_BOT_TOKEN");
			Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_BOT_TOKEN");
			await withFixtureTenant(TEST_ORG_ID, async (tx) => {
				await tx
					.update(denteTelegramBotConfigs)
					.set({ isActive: false, tokenSecretRef: null })
					.where(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID));
			});
			try {
				const res = await app.inject({
					method: "POST",
					url: `/api/telegram/treatment-plans/${PLAN_ID}/send-followup`,
					headers: {
						...signedHeadersFor(TEST_ORG_ID, { idempotency: true }),
						"content-type": "application/json",
					},
					body: JSON.stringify({
						force: true,
						botToken: "999999999:SPOOFED_CLIENT_BOT_TOKEN",
					}),
				});
				assert.strictEqual(res.statusCode, 503);
				assert.strictEqual(JSON.parse(res.body).error, "TelegramBotTokenMissing");
			} finally {
				await withFixtureTenant(TEST_ORG_ID, async (tx) => {
					await tx
						.update(denteTelegramBotConfigs)
						.set({
							isActive: true,
							tokenSecretRef: TelegramTokenVault.encryptToken(BOT_TOKEN, TEST_ORG_ID),
						})
						.where(eq(denteTelegramBotConfigs.organizationId, TEST_ORG_ID));
				});
				if (prevTg !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevTg;
				if (prevDenteTg !== undefined) process.env.DENTE_TELEGRAM_BOT_TOKEN = prevDenteTg;
			}
		});
	});
});
