import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	bonusTransactions,
	cashBoxes,
	cashOperations,
	crmLeads,
	organizations,
	patientBonusBalances,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { registerLoyaltyRoutes } from "../../routes/loyalty.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "marketingLoyaltyFirstPrinciples";

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 3);
const INVOICE_ID = fixtureUuid(NAMESPACE, 4);
const CASH_BOX_ID = fixtureUuid(NAMESPACE, 5);
const OWNER_ID = fixtureUuid(NAMESPACE, 6);

const clinicToken = signToken(
	{ organizationId: ORG_ID, role: "clinic" },
	authTokenSecret(),
	3600,
);
const ORG_HEADERS = {
	"x-dente-clinic-token": clinicToken,
	"x-organization-id": ORG_ID,
};

describe("Marketing, Public Booking & Loyalty First-Principles Integration", () => {
	let app: FastifyInstance;
	let staffHeaders: Record<string, string> = ORG_HEADERS;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		// 1. Seed organization, doctor, cash box, and patient
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология Первых Принципов",
				clinicSchedule: {
					monday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					tuesday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					wednesday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					thursday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					friday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					saturday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
					sunday: { isWorking: true, openMinute: 8 * 60, closeMinute: 22 * 60 },
				},
			});

			await tx.insert(cashBoxes).values({
				id: CASH_BOX_ID,
				organizationId: ORG_ID,
				name: "Основная касса клиники",
				type: "main",
			});

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Айболит Стоматологов",
				role: "doctor",
				email: "doctor.firstprinciples@dental.local",
				isActive: true,
				workingHours: {
					monday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					tuesday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					wednesday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					thursday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					friday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					saturday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
					sunday: { isWorking: true, startMinute: 8 * 60, endMinute: 22 * 60 },
				},
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Первых Принципов",
				role: "owner",
				email: "owner.firstprinciples@dental.local",
				isActive: true,
			});

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Кузнецов Петр Сергеевич",
				phone: "+79998887766",
				status: "active",
			});
		});
		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				role: "owner",
				fullName: "Владелец Первых Принципов",
			},
		});
		staffHeaders = {
			...ORG_HEADERS,
			[STAFF_TOKEN_HEADER]: session.staffToken,
			authorization: `Bearer ${session.staffToken}`,
		};

		app = createTenantTestApp();
		await registerPublicBookingRoutes(app);
		await registerLoyaltyRoutes(app);
		await registerMarketingRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID);
		await purgeFixtureOrganizations([ORG_ID]);
		await app?.close();
	});

	test("1. Онлайн-запись регистрирует лид в crm_leads и прописывает UTM в профиль пациента", async () => {
		const targetDate = new Date(Date.now() + 24 * 3600 * 1000);
		targetDate.setHours(12, 0, 0, 0);
		const startsAt = targetDate.toISOString();
		targetDate.setMinutes(targetDate.getMinutes() + 30);
		const endsAt = targetDate.toISOString();

		const res = await app.inject({
			method: "POST",
			url: `/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ID,
				startsAt,
				endsAt,
				patientName: "Смирнова Ольга Ивановна",
				patientPhone: "+79171112233",
				source: "yandex_maps",
				utm_source: "yandex_maps",
				utm_campaign: "autumn_smile",
				comment: "Профгигиена по акции",
			},
		});

		assert.equal(res.statusCode, 200, `Ожидался статус 200, получено: ${res.body}`);
		const body = res.json();
		assert.equal(body.success, true);
		assert.ok(body.referenceNumber);
		assert.equal(body.appointment, undefined);

		// Проверяем, что в crm_leads физически создана запись со статусом consult_booked
		const { leads, createdPatients } = await withTenantReadCtx(ORG_ID, async (tx) => {
			const leadRows = await tx
				.select()
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, ORG_ID),
						eq(crmLeads.phone, "+79171112233"),
					),
				);
			const patientRows = await tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						eq(patients.phone, "+79171112233"),
					),
				);
			return { leads: leadRows, createdPatients: patientRows };
		});

		assert.equal(leads.length, 1, "Лид должен быть создан в таблице crm_leads");
		const lead = leads[0];
		assert.ok(lead);
		assert.equal(lead.source, "yandex_maps", "Источник лида должен быть yandex_maps");
		assert.equal(lead.status, "consult_booked", "Статус должен быть consult_booked");
		assert.equal(lead.assignedDoctorId, DOCTOR_ID);

		assert.equal(createdPatients.length, 1);
		const createdPatient = createdPatients[0];
		assert.ok(createdPatient);
		const adminProfile =
			typeof createdPatient.administrativeProfile === "object" &&
			createdPatient.administrativeProfile !== null
				? createdPatient.administrativeProfile
				: null;
		assert.equal(adminProfile ? Reflect.get(adminProfile, "utmSource") : undefined, "yandex_maps");
		assert.equal(adminProfile ? Reflect.get(adminProfile, "utmCampaign") : undefined, "autumn_smile");
	});

	test("2. Лояльность: списание баллов создает проводку в payments и закрывает инвойс", async () => {
		// 1. Ручное начисление баллов пациенту
		const accrueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue",
			headers: staffHeaders,
			payload: {
				patientId: PATIENT_ID,
				amountPoints: 2000,
				description: "Приветственные баллы лояльности",
			},
		});

		assert.equal(accrueRes.statusCode, 201, `Ошибка при начислении баллов: ${accrueRes.body}`);
		const accrueBody = accrueRes.json();
		assert.equal(accrueBody.activePoints, 2000);

		// 2. Создаем инвойс на 2 000 руб в базе
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 200_000n,
				status: "issued",
			});
		});

		// 3. Голый clinic_token без staff-сессии обязан получить 401
		const unauthRedeemRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/redeem",
			headers: ORG_HEADERS,
			payload: {
				patientId: PATIENT_ID,
				invoiceId: INVOICE_ID,
				invoiceAmountRub: 2000,
				pointsToRedeem: 2000,
				allowFullCoverage: true,
			},
		});
		assert.equal(unauthRedeemRes.statusCode, 401, unauthRedeemRes.body);

		// Списываем 2 000 баллов в счет 100% покрытия счета с валидной staff-сессией (1 балл = 1 руб)
		const redeemRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/redeem",
			headers: staffHeaders,
			payload: {
				patientId: PATIENT_ID,
				invoiceId: INVOICE_ID,
				invoiceAmountRub: 2000,
				pointsToRedeem: 2000,
				allowFullCoverage: true,
			},
		});

		assert.equal(redeemRes.statusCode, 200, `Ошибка списания баллов: ${redeemRes.body}`);
		const redeemBody = redeemRes.json();
		assert.equal(redeemBody.success, true);
		assert.equal(redeemBody.redeemedPoints, 2000);
		assert.equal(redeemBody.newActivePoints, 0);
		assert.ok(redeemBody.paymentId, "Должен быть создан платеж в кассе");
		assert.equal(redeemBody.invoiceStatusUpdated, true, "Инвойс должен быть закрыт");

		// 4. Проверяем таблицу payments: создан платеж со способом 'other' (бонусы)
		await withFixtureTenant(ORG_ID, async (tx) => {
			const createdPayments = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.documentId, INVOICE_ID),
					),
				);

			assert.equal(createdPayments.length, 1);
			const createdPayment = createdPayments[0];
			assert.ok(createdPayment);
			assert.equal(Number(createdPayment.amountKopecks), 200_000);
			assert.equal(createdPayment.status, "paid");

			// 5. Проверяем таблицу patientInvoices: статус стал 'paid'
			const updatedInvoices = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.id, INVOICE_ID)));

			assert.equal(updatedInvoices.length, 1);
			const updatedInvoice = updatedInvoices[0];
			assert.ok(updatedInvoice);
			assert.equal(updatedInvoice.status, "paid");
			assert.ok(updatedInvoice.paidAt);
		});

		// 6. Начисление кэшбэка через /api/loyalty/accrue-cashback
		// 6a. Helium-192 ограничивает сумму кэшбэка фактической суммой оплат по счёту (INVOICE_ID оплачен на 2 000 ₽ -> 5% = 100 баллов).
		const cappedCashbackRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: staffHeaders,
			payload: {
				patientId: PATIENT_ID,
				paidAmountRub: 5000,
				invoiceId: INVOICE_ID,
				cashbackPercent: 5,
				description: "Кэшбэк 5% с ограничением по оплаченной сумме счёта",
			},
		});

		assert.equal(cappedCashbackRes.statusCode, 201);
		const cappedCashbackBody = cappedCashbackRes.json();
		assert.equal(cappedCashbackBody.accruedPoints, 100); // min(5000, 2000) * 5% = 100 баллов
		assert.equal(cappedCashbackBody.activePoints, 100);

		// 6b. Подтверждённый платёж картой на 5 000 ₽ начисляет ровно 250 баллов (5%).
		const CARD_PAYMENT_ID = fixtureUuid(NAMESPACE, 6);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(payments).values({
				id: CARD_PAYMENT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
			});
		});

		const cashbackRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/accrue-cashback",
			headers: staffHeaders,
			payload: {
				patientId: PATIENT_ID,
				paidAmountRub: 5000,
				paymentId: CARD_PAYMENT_ID,
				cashbackPercent: 5,
				description: "Кэшбэк 5% за профгигиену",
			},
		});

		assert.equal(cashbackRes.statusCode, 201);
		const cashbackBody = cashbackRes.json();
		assert.equal(cashbackBody.accruedPoints, 250); // 5000 * 5% = 250 баллов
		assert.equal(cashbackBody.activePoints, 350); // 100 + 250 баллов
	});

	test("3. Сквозная аналитика маркетинга и ROMI без деления на 0 и с реальными расходами", async () => {
		// Засеваем расход на рекламу 2ГИС в кассовую книгу cashOperations
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(cashOperations).values({
				organizationId: ORG_ID,
				cashBoxId: CASH_BOX_ID,
				operationType: "expense",
				amountKopecks: 1_500_000n,
				balanceBeforeKopecks: 5_000_000n,
				balanceAfterKopecks: 3_500_000n,
				reasonCode: 6,
				metadata: {
					category: "marketing",
					channelKey: "gis_2",
				},
			});

			// Засеваем платеж пациента, привлеченного через 2ГИС
			const [gisPatient] = await tx.insert(patients).values({
				organizationId: ORG_ID,
				fullName: "Семенов Игорь Павлович",
				phone: "+79053334455",
				status: "active",
				administrativeProfile: {
					leadSource: "gis_2",
					utmSource: "gis_2",
				},
			}).returning();

			assert.ok(gisPatient);
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: gisPatient.id,
				amountKopecks: 4_500_000n,
				method: "card",
				status: "paid",
			});
		});

		// Голый clinic_token без staff-сессии обязан получить 401
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/marketing/attribution",
			headers: ORG_HEADERS,
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		// Запрашиваем сквозную аналитику с валидной staff-сессией владельца
		const res = await app.inject({
			method: "GET",
			url: "/api/marketing/attribution",
			headers: staffHeaders,
		});

		assert.equal(res.statusCode, 200, res.body);
		const data = res.json();

		assert.ok(Array.isArray(data.selfBookingChannels));
		const gisChannel = data.selfBookingChannels.find(
			(c: {
				key: string;
				spentKopecks: number;
				revenueKopecks: number;
				romiPercent: number | null;
				cacKopecks: number | null;
			}) => c.key === "gis2" || c.key === "gis_2",
		);
		assert.ok(gisChannel, "Канал 2ГИС должен присутствовать в отчете");

		// Затраты 15 000 руб = 1 500 000 коп
		assert.equal(gisChannel.spentKopecks, 1500000);
		// Выручка 45 000 руб = 4 500 000 коп
		assert.equal(gisChannel.revenueKopecks, 4500000);
		// ROMI = (45 000 - 15 000) / 15 000 * 100 = 200%
		assert.equal(gisChannel.romiPercent, 200);
		// CAC = 15 000 руб = 1 500 000 коп
		assert.equal(gisChannel.cacKopecks, 1500000);

		// Проверяем честный null-контракт (B557): при нулевых расходах/оплатах — null, иначе конечное число
		for (const ch of data.selfBookingChannels as Array<{
			key: string;
			spentKopecks: number;
			paidPatientsCount: number;
			viewsCount: number | null;
			slotSelectedCount: number | null;
			romiPercent: number | null;
			cacKopecks: number | null;
		}>) {
			assert.equal(ch.viewsCount, null, `${ch.key}: viewsCount must be null when unmeasured`);
			assert.equal(ch.slotSelectedCount, null, `${ch.key}: slotSelectedCount must be null when unmeasured`);
			if (ch.spentKopecks > 0) {
				assert.ok(typeof ch.romiPercent === "number" && Number.isFinite(ch.romiPercent), `${ch.key}: romiPercent must be finite`);
			} else {
				assert.equal(ch.romiPercent, null, `${ch.key}: romiPercent must be null when spentKopecks <= 0`);
			}
			if (ch.paidPatientsCount > 0 && ch.spentKopecks >= 0) {
				assert.ok(typeof ch.cacKopecks === "number" && Number.isFinite(ch.cacKopecks), `${ch.key}: cacKopecks must be finite`);
			} else {
				assert.equal(ch.cacKopecks, null, `${ch.key}: cacKopecks must be null when paidPatientsCount === 0`);
			}
		}
	});

	test("4. Воронка онлайн-самозаписи строится строго по когорте онлайн-лидов без 5000% аномалий", async () => {
		// Засеваем несвязанного оффлайн-пациента с завершенным визитом и крупной оплатой
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [offlinePatient] = await tx.insert(patients).values({
				organizationId: ORG_ID,
				fullName: "Оффлайн Пациент Безлидный",
				phone: "+79090001122",
				status: "active",
			}).returning();

			assert.ok(offlinePatient);
			const apptStart = new Date();
			const apptEnd = new Date(apptStart.getTime() + 30 * 60 * 1000);
			await tx.insert(appointments).values({
				organizationId: ORG_ID,
				patientId: offlinePatient.id,
				status: "completed",
				startsAt: apptStart,
				endsAt: apptEnd,
			});
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: offlinePatient.id,
				amountKopecks: 12_000_000n,
				status: "paid",
			});
		});

		// Голый clinic_token без staff-сессии обязан получить 401
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/marketing/online-booking/funnel",
			headers: ORG_HEADERS,
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		// Запрашиваем воронку онлайн-самозаписи с валидной staff-сессией владельца
		const res = await app.inject({
			method: "GET",
			url: "/api/marketing/online-booking/funnel",
			headers: staffHeaders,
		});

		assert.equal(res.statusCode, 200, res.body);
		const funnel = res.json();

		assert.ok(Array.isArray(funnel.steps));
		assert.equal(funnel.steps.length, 5);

		const viewsStep = funnel.steps.find((s: { stage: string; count: number | null; dropoffPercent: number | null }) => s.stage === "views");
		const slotSelectedStep = funnel.steps.find((s: { stage: string; count: number | null; dropoffPercent: number | null }) => s.stage === "slot_selected");
		const bookedStep = funnel.steps.find((s: { stage: string; count: number | null }) => s.stage === "booked");
		const attendedStep = funnel.steps.find((s: { stage: string; count: number | null }) => s.stage === "attended");
		const paidStep = funnel.steps.find((s: { stage: string; count: number | null }) => s.stage === "paid");

		// Неизмеряемые события просмотров виджета и клика по слоту возвращаются честно как null (B557);
		// онлайн-лид из теста 1 ("Смирнова Ольга Ивановна", yandex_maps, consult_booked) отражается в booked
		assert.equal(viewsStep.count, null, "Просмотры виджета не синтезируются из лидов");
		assert.equal(viewsStep.dropoffPercent, null, "Дропофф от неизмеряемых просмотров равен null");
		assert.equal(slotSelectedStep.count, null, "Выбор слота без телеметрии не синтезируется из лидов");
		assert.equal(slotSelectedStep.dropoffPercent, null, "Дропофф от неизмеряемого выбора слота равен null");
		assert.equal(bookedStep.count, 1, "Забронированных записей онлайн ровно 1");

		// Оффлайн-пациент НЕ должен попадать в онлайн-воронку!
		assert.equal(attendedStep.count, 0, "Оффлайн-явка не попадает в онлайн-воронку");
		assert.equal(paidStep.count, 0, "Оффлайн-оплата не попадает в онлайн-воронку");

		// Общая конверсия от неизмеряемых просмотров равна null; явка — строго в [0, 100]
		assert.equal(funnel.overallConversionPercent, null);
		assert.equal(funnel.attendanceRatePercent, 0);

		// Выручка воронки онлайн-записи НЕ должна содержать 120 000 руб оффлайн-пациента
		assert.equal(funnel.totalRevenueKopecks, 0, "Оплаты оффлайн-пациента не должны просачиваться в онлайн-воронку");
	});
});
