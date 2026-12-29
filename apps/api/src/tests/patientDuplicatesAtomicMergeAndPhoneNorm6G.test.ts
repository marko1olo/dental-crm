import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	advanceDepositTaggings,
	appointments,
	auditEvents,
	clinics,
	familyGroups,
	imagingStudies,
	labOrders,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientBonusBalances,
	patientConsents,
	patientInvoices,
	patientRelationships,
	patients,
	payments,
	periodontogramSnapshots,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { patientDuplicateDecisions } from "../db/patientsSchema.js";
import { registerPatientDuplicateRoutes } from "../routes/patientDuplicates.js";
import { registerPatientRoutes } from "../routes/patients.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import { extractPhoneSearchNeedle } from "../services/patients/duplicateFuzzyMetrics.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "z4PatientDuplicatesAtomic6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const ADMIN_USER_ID = fixtureUuid(NS, 3);
const ALIEN_ORG_ID = fixtureUuid(NS, 4);
const ALIEN_USER_ID = fixtureUuid(NS, 5);

// Пациенты для нормализации телефонов (РФ, КЗ, УЗ, хвост 4 цифры) и ё/е
const PAT_PHONE_8 = fixtureUuid(NS, 10);
const PAT_PHONE_PLUS7 = fixtureUuid(NS, 11);
const PAT_PHONE_10 = fixtureUuid(NS, 12);
const PAT_YO_A = fixtureUuid(NS, 13);
const PAT_YO_B = fixtureUuid(NS, 14);
const PAT_KZ_A = fixtureUuid(NS, 15);
const PAT_KZ_B = fixtureUuid(NS, 16);
const PAT_UZ_A = fixtureUuid(NS, 17);
const PAT_UZ_B = fixtureUuid(NS, 18);

// Пациенты и семейные группы для атомарного merge под RESTRICT + UNIQUE 23505
const MERGE_PRIMARY = fixtureUuid(NS, 20);
const MERGE_DUP = fixtureUuid(NS, 21);
const MERGE_REL_OTHER = fixtureUuid(NS, 22);
const FAM_PRIMARY = fixtureUuid(NS, 23);
const FAM_DUP = fixtureUuid(NS, 24);

// Пациенты для встречной гонки merge(A,B) vs merge(B,A)
const RACE_A = fixtureUuid(NS, 30);
const RACE_B = fixtureUuid(NS, 31);

// Пациенты для dismiss
const DISMISS_A = fixtureUuid(NS, 40);
const DISMISS_B = fixtureUuid(NS, 41);

// Пациенты для защиты архивации (409 при записи/долге/депозите)
const ARCHIVE_DEBT_APPT = fixtureUuid(NS, 50);
const ARCHIVE_DEPOSIT = fixtureUuid(NS, 51);

describe("08X Зона #4 — Дубликаты, атомарный Merge (RESTRICT + 23505), нормализация телефонов и защита архивации (PG18 6G)", () => {
	let app: FastifyInstance;
	let staffHeaders: Record<string, string>;
	let clinicOnlyHeaders: Record<string, string>;
	let alienStaffHeaders: Record<string, string>;

	async function cleanupTenantData(): Promise<void> {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID));
			await tx.delete(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID));
			await tx.delete(patientRelationships).where(eq(patientRelationships.organizationId, ORG_ID));
			await tx.delete(patientBonusBalances).where(eq(patientBonusBalances.organizationId, ORG_ID));
			await tx.delete(toothStates).where(eq(toothStates.organizationId, ORG_ID));
			await tx.delete(periodontogramSnapshots).where(eq(periodontogramSnapshots.organizationId, ORG_ID));
			await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, ORG_ID));
			await tx.delete(labOrders).where(eq(labOrders.organizationId, ORG_ID));
			await tx.delete(patientConsents).where(eq(patientConsents.organizationId, ORG_ID));
			await tx.delete(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_ID));
			await tx.delete(payments).where(eq(payments.organizationId, ORG_ID));
			await tx.delete(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID));
			await tx.delete(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID));
			await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
			await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
			await tx
				.update(patients)
				.set({ mergedIntoPatientId: null, familyGroupId: null })
				.where(eq(patients.organizationId, ORG_ID));
			await tx.delete(familyGroups).where(eq(familyGroups.organizationId, ORG_ID));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
		});
	}

	before(async () => {
		app = createTenantTestApp();
		await registerPatientRoutes(app);
		await registerPatientDuplicateRoutes(app);
		await app.ready();

		await cleanupTenantData();
		await purgeFixtureOrganizations([ALIEN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Зоны 4 (6G)" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Зоны 4",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();

			await tx.insert(familyGroups).values([
				{
					id: FAM_PRIMARY,
					organizationId: ORG_ID,
					name: "Семья Морозовых (основная)",
					groupName: "Семья Морозовых",
					balance: "1250.50",
					balanceKopecks: 125_050n,
				},
				{
					id: FAM_DUP,
					organizationId: ORG_ID,
					name: "Семья Морозовых (дубль)",
					groupName: "Семья Морозовых дубль",
					balance: "749.50",
					balanceKopecks: 74_950n,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PAT_PHONE_8,
					organizationId: ORG_ID,
					fullName: "Волков Дмитрий Сергеевич",
					phone: "8 (999) 123-45-67",
					birthDate: "1986-05-10",
					status: "active",
				},
				{
					id: PAT_PHONE_PLUS7,
					organizationId: ORG_ID,
					fullName: "Волков Дмитрий",
					phone: "+79991234567",
					birthDate: "1986-05-10",
					status: "active",
				},
				{
					id: PAT_PHONE_10,
					organizationId: ORG_ID,
					fullName: "Волкова Елена",
					phone: "9991234567",
					birthDate: null,
					status: "active",
				},
				{
					id: PAT_KZ_A,
					organizationId: ORG_ID,
					fullName: "Ахметов Тимур",
					phone: "+7 (701) 555-44-33",
					birthDate: "1990-02-11",
					status: "active",
				},
				{
					id: PAT_KZ_B,
					organizationId: ORG_ID,
					fullName: "Ахметов Тимур Маратович",
					phone: "87015554433",
					birthDate: "1990-02-11",
					status: "active",
				},
				{
					id: PAT_UZ_A,
					organizationId: ORG_ID,
					fullName: "Каримов Азиз",
					phone: "+998 (90) 888-77-66",
					birthDate: "1992-07-04",
					status: "active",
				},
				{
					id: PAT_UZ_B,
					organizationId: ORG_ID,
					fullName: "Каримов Азиз Бахромович",
					phone: "00998 90 888 77 66",
					birthDate: "1992-07-04",
					status: "active",
				},
				{
					id: PAT_YO_A,
					organizationId: ORG_ID,
					fullName: "Семёнов Пётр Алексеевич",
					phone: "+7 915 700-11-22",
					birthDate: "1988-03-15",
					status: "active",
				},
				{
					id: PAT_YO_B,
					organizationId: ORG_ID,
					fullName: "Семинов Петр Алексеевич",
					phone: "+7 915 700-99-88",
					birthDate: "1988-03-15",
					status: "active",
				},
				{
					id: MERGE_PRIMARY,
					organizationId: ORG_ID,
					fullName: "Морозова Ольга Викторовна",
					phone: null,
					birthDate: "1984-09-20",
					familyGroupId: FAM_PRIMARY,
					notes: "Основная заметка",
					status: "active",
				},
				{
					id: MERGE_DUP,
					organizationId: ORG_ID,
					fullName: "Морозова Ольга",
					phone: "+7 (903) 555-66-77",
					email: "morozova@example.ru",
					birthDate: "1984-09-20",
					familyGroupId: FAM_DUP,
					notes: "Заметка из дубля",
					status: "active",
				},
				{
					id: MERGE_REL_OTHER,
					organizationId: ORG_ID,
					fullName: "Морозов Виктор",
					phone: "+7 (903) 555-66-00",
					status: "active",
				},
				{
					id: RACE_A,
					organizationId: ORG_ID,
					fullName: "Гонка Пациент Альфа",
					phone: "+7 911 222-33-44",
					status: "active",
				},
				{
					id: RACE_B,
					organizationId: ORG_ID,
					fullName: "Гонка Пациент Бета",
					phone: "+7 911 222-33-44",
					status: "active",
				},
				{
					id: DISMISS_A,
					organizationId: ORG_ID,
					fullName: "Разные Люди Иван",
					phone: "+7 922 444-55-66",
					status: "active",
				},
				{
					id: DISMISS_B,
					organizationId: ORG_ID,
					fullName: "Разные Люди Мария",
					phone: "+7 922 444-55-66",
					status: "active",
				},
				{
					id: ARCHIVE_DEBT_APPT,
					organizationId: ORG_ID,
					fullName: "Архив Должник С Записью",
					phone: "+7 933 100-20-30",
					status: "active",
				},
				{
					id: ARCHIVE_DEPOSIT,
					organizationId: ORG_ID,
					fullName: "Архив С Переплатой",
					phone: "+7 933 100-20-31",
					status: "active",
				},
			]);

			// На дубле MERGE_DUP создаём записи, визиты, счета, платежи, планы, снимки, бонусы, зубы, черновик перио и родство
			const dupApptId = fixtureUuid(NS, 101);
			const dupVisitId = fixtureUuid(NS, 102);
			const dupInvoiceId = fixtureUuid(NS, 103);
			const dupPaymentId = fixtureUuid(NS, 104);
			const dupPlanId = fixtureUuid(NS, 105);
			const dupImagingId = fixtureUuid(NS, 106);

			await tx.insert(appointments).values({
				id: dupApptId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				doctorUserId: ADMIN_USER_ID,
				status: "completed",
				startsAt: new Date("2026-06-10T09:00:00Z"),
				endsAt: new Date("2026-06-10T10:00:00Z"),
			});
			await tx.insert(visits).values({
				id: dupVisitId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				status: "signed",
			});
			await tx.insert(patientInvoices).values({
				id: dupInvoiceId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				visitId: dupVisitId,
				totalPriceKopecks: 750_000n,
				status: "paid",
			});
			await tx.insert(payments).values({
				id: dupPaymentId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				visitId: dupVisitId,
				amountKopecks: 750_000n,
				status: "paid",
			});
			await tx.insert(treatmentPlans).values({
				id: dupPlanId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				name: "План санации из дубля",
				title: "План санации из дубля",
				status: "Approved",
			});
			await tx.insert(imagingStudies).values({
				id: dupImagingId,
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				kind: "opg",
				title: "ОПТГ из дубля",
				capturedAt: new Date("2026-06-10T09:15:00Z"),
				sourceKind: "manual_upload",
				sourceName: "Vatech",
				status: "available",
			});
			await tx.insert(labOrders).values({
				id: fixtureUuid(NS, 107),
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				doctorId: ADMIN_USER_ID,
				secureToken: `lab-tok-${NS}`,
				toothFdi: "36",
				material: "Диоксид циркония",
				status: "sent",
				priceKopecks: 2_500_000n,
				labCostKopecks: 900_000n,
			});
			await tx.insert(patientConsents).values({
				id: fixtureUuid(NS, 108),
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				kind: "personal_data",
				grantedAt: new Date("2026-06-10T09:05:00Z"),
			});
			await tx.insert(advanceDepositTaggings).values({
				id: fixtureUuid(NS, 109),
				organizationId: ORG_ID,
				patientId: MERGE_DUP,
				patientName: "Морозова Ольга",
				depositAmountKopecks: 300_000n,
				taggedTargetType: "service",
				taggedTargetName: "Протезирование 36",
				allocationStatus: "pinned",
			});

			// Бонусные балансы у ОБОИХ (UNIQUE (organization_id, patient_id))
			await tx.insert(patientBonusBalances).values([
				{
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					activePoints: "300.00",
					pendingPoints: "50.00",
					lifetimeEarnedPoints: "400.00",
					lifetimeSpentPoints: "50.00",
					lifetimeExpiredPoints: "10.00",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					activePoints: "150.00",
					pendingPoints: "25.00",
					lifetimeEarnedPoints: "200.00",
					lifetimeSpentPoints: "25.00",
					lifetimeExpiredPoints: "5.00",
				},
			]);

			// tooth_states:
			// #16: primary=healthy (интакт), dup=Caries → клиника Caries должна сохраниться на primary!
			// #36: primary=Crown, dup=Caries → должна победить основная Crown!
			// #24: только у dup=Filled → перенести на primary!
			await tx.insert(toothStates).values([
				{
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					toothNumber: 16,
					state: "healthy",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					toothNumber: 36,
					state: "Crown",
					notes: "Циркониевая коронка",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					toothNumber: 16,
					state: "Caries",
					surfaces: ["O"],
					notes: "Средний кариес из дубля",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					toothNumber: 36,
					state: "Caries",
					notes: "Устаревшая запись дубля",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					toothNumber: 24,
					state: "Filled",
					notes: "Композитная пломба",
				},
			]);

			// Два draft-черновика пародонтограммы (partial unique index uq_perio_snap_one_draft_per_patient!)
			await tx.insert(periodontogramSnapshots).values([
				{
					id: fixtureUuid(NS, 110),
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					recordedByUserId: ADMIN_USER_ID,
					status: "draft",
					recordedAt: new Date("2026-06-11T10:00:00Z"),
					notes: "Черновик основной",
				},
				{
					id: fixtureUuid(NS, 111),
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					recordedByUserId: ADMIN_USER_ID,
					status: "draft",
					recordedAt: new Date("2026-06-09T10:00:00Z"),
					notes: "Черновик дубля",
				},
			]);

			// Перекрёстная связь между primary и dup + общая связь с третьим родственником
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					relatedPatientId: MERGE_DUP,
					relationshipType: "relative",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_PRIMARY,
					relatedPatientId: MERGE_REL_OTHER,
					relationshipType: "spouse",
				},
				{
					organizationId: ORG_ID,
					patientId: MERGE_DUP,
					relatedPatientId: MERGE_REL_OTHER,
					relationshipType: "spouse",
				},
			]);

			// Данные для проверки защиты архивации: будущая запись + долг 10 000 ₽
			const tomorrowStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
			const tomorrowEnd = new Date(tomorrowStart.getTime() + 60 * 60 * 1000);
			await tx.insert(appointments).values({
				id: fixtureUuid(NS, 120),
				organizationId: ORG_ID,
				patientId: ARCHIVE_DEBT_APPT,
				doctorUserId: ADMIN_USER_ID,
				status: "planned",
				startsAt: tomorrowStart,
				endsAt: tomorrowEnd,
			});
			await tx.insert(treatmentItems).values({
				id: fixtureUuid(NS, 121),
				organizationId: ORG_ID,
				patientId: ARCHIVE_DEBT_APPT,
				title: "Лечение кариеса",
				unitPriceKopecks: 1_000_000n,
				quantity: "1",
				discountKopecks: 0n,
				status: "completed",
			});

			// Переплата (депозит 5 000 ₽) на ARCHIVE_DEPOSIT
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 122),
				organizationId: ORG_ID,
				patientId: ARCHIVE_DEPOSIT,
				amountKopecks: 500_000n,
				status: "paid",
			});
		});

		await withFixtureTenant(ALIEN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ALIEN_ORG_ID, name: "Чужая клиника Зоны 4" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ALIEN_USER_ID,
					organizationId: ALIEN_ORG_ID,
					fullName: "Чужой Админ",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const clinicToken = signToken({ organizationId: ORG_ID, clinicId: CLINIC_ID }, authTokenSecret());
		const adminSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ADMIN_USER_ID,
				fullName: "Администратор Зоны 4",
				role: "admin",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		staffHeaders = {
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": adminSession.staffToken,
			"content-type": "application/json",
		};
		clinicOnlyHeaders = {
			"x-dente-clinic-token": clinicToken,
			"content-type": "application/json",
		};

		const alienClinicToken = signToken({ organizationId: ALIEN_ORG_ID }, authTokenSecret());
		const alienSession = await issueStaffSession({
			organizationId: ALIEN_ORG_ID,
			user: {
				id: ALIEN_USER_ID,
				fullName: "Чужой Админ",
				role: "admin",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		alienStaffHeaders = {
			"x-dente-clinic-token": alienClinicToken,
			"x-dente-staff-token": alienSession.staffToken,
			"content-type": "application/json",
		};
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(ALIEN_USER_ID, ALIEN_ORG_ID);
		await cleanupTenantData();
		await purgeFixtureOrganizations([ALIEN_ORG_ID]);
		await app.close();
	});

	test("1. Нормализация телефонов (8 / +7 / 10 цифр / частичный ввод) и ё/е в поиске и детекции дублей", async () => {
		assert.equal(extractPhoneSearchNeedle("8 (999) 123-45-67"), "9991234567");
		assert.equal(extractPhoneSearchNeedle("+79991234567"), "9991234567");
		assert.equal(extractPhoneSearchNeedle("9991234567"), "9991234567");
		assert.equal(extractPhoneSearchNeedle("8 (999) 123"), "999123");
		assert.equal(extractPhoneSearchNeedle("+7 999 123"), "999123");
		assert.equal(extractPhoneSearchNeedle("+7 (701) 555-44-33"), "7015554433");
		assert.equal(extractPhoneSearchNeedle("8701555"), "701555");
		assert.equal(extractPhoneSearchNeedle("+998 (90) 888-77-66"), "998908887766");
		assert.equal(extractPhoneSearchNeedle("4567"), "4567");

		// Поиск по последним 4 цифрам находит карты РФ, КЗ и УЗ
		const searchLast4 = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("4567")}`,
			headers: staffHeaders,
		});
		assert.equal(searchLast4.statusCode, 200, searchLast4.body);
		const idsLast4 = new Set((JSON.parse(searchLast4.body) as Array<{ id: string }>).map((p) => p.id));
		assert.ok(idsLast4.has(PAT_PHONE_8), "Поиск по хвосту 4567 обязан найти карту 8 (999) 123-45-67");
		assert.ok(idsLast4.has(PAT_PHONE_PLUS7), "Поиск по хвосту 4567 обязан найти карту +79991234567");

		const searchKz = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("8701555")}`,
			headers: staffHeaders,
		});
		assert.equal(searchKz.statusCode, 200, searchKz.body);
		const idsKz = new Set((JSON.parse(searchKz.body) as Array<{ id: string }>).map((p) => p.id));
		assert.ok(idsKz.has(PAT_KZ_A), "Слитный КЗ-поиск '8701555' обязан найти '+7 (701) 555-44-33'");

		const searchUz = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("998 90 888")}`,
			headers: staffHeaders,
		});
		assert.equal(searchUz.statusCode, 200, searchUz.body);
		const idsUz = new Set((JSON.parse(searchUz.body) as Array<{ id: string }>).map((p) => p.id));
		assert.ok(idsUz.has(PAT_UZ_A), "УЗ-поиск '998 90 888' обязан найти '+998 (90) 888-77-66'");

		// Поиск по частичному номеру с префиксом `8` находит карту с `+79991234567` и `9991234567`
		const searchBy8 = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("8 (999) 123")}`,
			headers: staffHeaders,
		});
		assert.equal(searchBy8.statusCode, 200, searchBy8.body);
		const foundBy8 = JSON.parse(searchBy8.body) as Array<{ id: string }>;
		const idsBy8 = new Set(foundBy8.map((p) => p.id));
		assert.ok(idsBy8.has(PAT_PHONE_8), "Поиск '8 (999) 123' обязан найти карту 8 (999) 123-45-67");
		assert.ok(idsBy8.has(PAT_PHONE_PLUS7), "Поиск '8 (999) 123' обязан найти карту +79991234567");
		assert.ok(idsBy8.has(PAT_PHONE_10), "Поиск '8 (999) 123' обязан найти карту 9991234567");

		// Поиск по `+7 999 123` находит карту с `8 (999) 123-45-67`
		const searchByPlus7 = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("+7 999 123")}`,
			headers: staffHeaders,
		});
		assert.equal(searchByPlus7.statusCode, 200, searchByPlus7.body);
		const idsByPlus7 = new Set((JSON.parse(searchByPlus7.body) as Array<{ id: string }>).map((p) => p.id));
		assert.ok(idsByPlus7.has(PAT_PHONE_8), "Поиск '+7 999 123' обязан найти карту 8 (999) 123-45-67");

		// Поиск без ё находит «Семёнов Пётр»
		const searchYo = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Семенов Петр")}`,
			headers: staffHeaders,
		});
		assert.equal(searchYo.statusCode, 200, searchYo.body);
		const idsYo = new Set((JSON.parse(searchYo.body) as Array<{ id: string }>).map((p) => p.id));
		assert.ok(idsYo.has(PAT_YO_A), "Поиск 'Семенов Петр' обязан найти 'Семёнов Пётр Алексеевич'");

		// Детектор дублей находит пару по разным форматам телефона И пару по опечатке + одинаковой ДР
		const dupRes = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: staffHeaders,
		});
		assert.equal(dupRes.statusCode, 200, dupRes.body);
		const report = JSON.parse(dupRes.body) as {
			candidates: Array<{
				leftPatientId: string;
				rightPatientId: string;
				reason: string;
				left: { visitsCount?: number; balanceKopecks?: number; bonusPoints?: number };
				right: { visitsCount?: number; balanceKopecks?: number; bonusPoints?: number };
			}>;
		};
		const hasPhonePair = report.candidates.some(
			(c) =>
				[c.leftPatientId, c.rightPatientId].includes(PAT_PHONE_8) &&
				[c.leftPatientId, c.rightPatientId].includes(PAT_PHONE_PLUS7),
		);
		const hasKzPair = report.candidates.some(
			(c) =>
				[c.leftPatientId, c.rightPatientId].includes(PAT_KZ_A) &&
				[c.leftPatientId, c.rightPatientId].includes(PAT_KZ_B),
		);
		const hasUzPair = report.candidates.some(
			(c) =>
				[c.leftPatientId, c.rightPatientId].includes(PAT_UZ_A) &&
				[c.leftPatientId, c.rightPatientId].includes(PAT_UZ_B),
		);
		const hasTypoYoPair = report.candidates.some(
			(c) =>
				[c.leftPatientId, c.rightPatientId].includes(PAT_YO_A) &&
				[c.leftPatientId, c.rightPatientId].includes(PAT_YO_B),
		);
		const mergePair = report.candidates.find(
			(c) =>
				[c.leftPatientId, c.rightPatientId].includes(MERGE_PRIMARY) &&
				[c.leftPatientId, c.rightPatientId].includes(MERGE_DUP),
		);
		assert.ok(hasPhonePair, "Детектор обязан найти пару 8 (999) 123-45-67 vs +79991234567");
		assert.ok(hasKzPair, "Детектор обязан найти КЗ-пару +7 (701) 555-44-33 vs 87015554433");
		assert.ok(hasUzPair, "Детектор обязан найти УЗ-пару +998 (90) 888-77-66 vs 00998 90 888 77 66");
		assert.ok(hasTypoYoPair, "Детектор обязан найти пару Семёнов/Семинов при одинаковой ДР");
		assert.ok(mergePair, "Пара MERGE_PRIMARY/MERGE_DUP должна присутствовать с обогащёнными метриками");
		const dupSide = mergePair.leftPatientId === MERGE_DUP ? mergePair.left : mergePair.right;
		assert.equal(dupSide.visitsCount, 1);
		// Fully paid standalone invoice (750_000n charged vs 750_000n paid) => net balance is 0 (previous 750_000 came from ignored totalAmountKopecks typo defaulting totalPriceKopecks to 0n).
		assert.equal(dupSide.balanceKopecks, 0);
		assert.equal(dupSide.bonusPoints, 150);
	});

	test("2. Атомарный POST /api/patients/duplicates/merge переносит все таблицы без RESTRICT/23505 и сохраняет клинику", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: {
				primaryPatientId: MERGE_PRIMARY,
				duplicatePatientId: MERGE_DUP,
				reason: "Полное слияние дубля в 6G",
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body) as {
			ok: boolean;
			movedRows: Record<string, number>;
			summary: string;
		};
		assert.equal(body.ok, true);
		assert.ok((body.movedRows["appointments.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["visits.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["patient_invoices.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["payments.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["treatment_plans.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["imaging_studies.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["lab_orders.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["patient_consents.patient_id"] ?? 0) >= 1);
		assert.ok((body.movedRows["advance_deposit_taggings.patient_id"] ?? 0) >= 1);
		assert.ok(body.summary.includes("1 визит"), body.summary);
		assert.ok(body.summary.includes("1 счёт"), body.summary);
		assert.ok(body.summary.includes("1 снимок"), body.summary);
		assert.ok(body.summary.includes("1 наряд в лабораторию"), body.summary);

		await withFixtureTenant(ORG_ID, async (tx) => {
			// Проверяем дубль: archived + mergedIntoPatientId
			const [dupRow] = await tx
				.select({ status: patients.status, mergedInto: patients.mergedIntoPatientId })
				.from(patients)
				.where(and(eq(patients.organizationId, ORG_ID), eq(patients.id, MERGE_DUP)));
			assert.equal(dupRow?.status, "archived");
			assert.equal(dupRow?.mergedInto, MERGE_PRIMARY);

			// Бонусы суммированы (включая lifetime_expired_points!), у дубля 0 строк
			const bonuses = await tx
				.select()
				.from(patientBonusBalances)
				.where(eq(patientBonusBalances.organizationId, ORG_ID));
			const primBonus = bonuses.find((b) => b.patientId === MERGE_PRIMARY);
			const dupBonus = bonuses.find((b) => b.patientId === MERGE_DUP);
			assert.ok(primBonus);
			assert.equal(dupBonus, undefined);
			assert.equal(Number(primBonus.activePoints), 450);
			assert.equal(Number(primBonus.pendingPoints), 75);
			assert.equal(Number(primBonus.lifetimeExpiredPoints), 15);

			// tooth_states: #16 получил Caries (не затёрт интактом!), #36 остался Crown, #24 перенесён
			const teeth = await tx
				.select()
				.from(toothStates)
				.where(and(eq(toothStates.organizationId, ORG_ID), eq(toothStates.patientId, MERGE_PRIMARY)));
			assert.equal(teeth.length, 3);
			assert.equal(teeth.find((t) => t.toothNumber === 16)?.state, "Caries");
			assert.equal(teeth.find((t) => t.toothNumber === 36)?.state, "Crown");
			assert.equal(teeth.find((t) => t.toothNumber === 24)?.state, "Filled");

			// periodontogram_snapshots: оба снимка сохранены на primary (1 draft + 1 closed), 0 потерь
			const perioRows = await tx
				.select({ status: periodontogramSnapshots.status })
				.from(periodontogramSnapshots)
				.where(and(eq(periodontogramSnapshots.organizationId, ORG_ID), eq(periodontogramSnapshots.patientId, MERGE_PRIMARY)));
			assert.equal(perioRows.length, 2);
			assert.deepEqual(perioRows.map((r) => r.status).sort(), ["closed", "draft"]);

			// patient_relationships: 0 самоссылок (primary -> primary), 1 связь с MERGE_REL_OTHER
			const rels = await tx
				.select()
				.from(patientRelationships)
				.where(eq(patientRelationships.organizationId, ORG_ID));
			assert.equal(
				rels.some((r) => r.patientId === MERGE_PRIMARY && r.relatedPatientId === MERGE_PRIMARY),
				false,
				"Самоссылка в patient_relationships запрещена",
			);
			assert.equal(rels.length, 1);

			// Семейные кошельки: 125_050n + 74_950n = 200_000n (2000 ₽) строго в BIGINT, на поглощённой 0n
			const fams = await tx
				.select()
				.from(familyGroups)
				.where(eq(familyGroups.organizationId, ORG_ID));
			const fPrim = fams.find((f) => f.id === FAM_PRIMARY);
			const fDup = fams.find((f) => f.id === FAM_DUP);
			assert.equal(fPrim?.balanceKopecks, 200_000n);
			assert.equal(Number(fPrim?.balance), 2000);
			assert.equal(fDup?.balanceKopecks, 0n);
			assert.equal(Number(fDup?.balance), 0);

			// На архивном дубле MERGE_DUP НЕ осталось ни одной висячей клинической/финансовой строки
			const leftVisits = await tx.select({ id: visits.id }).from(visits).where(and(eq(visits.organizationId, ORG_ID), eq(visits.patientId, MERGE_DUP)));
			const leftInvoices = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.patientId, MERGE_DUP)));
			const leftPayments = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.organizationId, ORG_ID), eq(payments.patientId, MERGE_DUP)));
			const leftPlans = await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(and(eq(treatmentPlans.organizationId, ORG_ID), eq(treatmentPlans.patientId, MERGE_DUP)));
			const leftImgs = await tx.select({ id: imagingStudies.id }).from(imagingStudies).where(and(eq(imagingStudies.organizationId, ORG_ID), eq(imagingStudies.patientId, MERGE_DUP)));
			const leftLabs = await tx.select({ id: labOrders.id }).from(labOrders).where(and(eq(labOrders.organizationId, ORG_ID), eq(labOrders.patientId, MERGE_DUP)));
			const leftConsents = await tx.select({ id: patientConsents.id }).from(patientConsents).where(and(eq(patientConsents.organizationId, ORG_ID), eq(patientConsents.patientId, MERGE_DUP)));
			const leftAdv = await tx.select({ id: advanceDepositTaggings.id }).from(advanceDepositTaggings).where(and(eq(advanceDepositTaggings.organizationId, ORG_ID), eq(advanceDepositTaggings.patientId, MERGE_DUP)));
			assert.equal(
				leftVisits.length + leftInvoices.length + leftPayments.length + leftPlans.length +
				leftImgs.length + leftLabs.length + leftConsents.length + leftAdv.length,
				0,
				"На архивном дубле не должно остаться ни одной неперенесённой строки",
			);

			// audit_events зафиксировал реального actorUserId
			const audits = await tx
				.select({ actorUserId: auditEvents.actorUserId, action: auditEvents.action })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), eq(auditEvents.entityId, MERGE_PRIMARY)));
			assert.ok(
				audits.some((a) => a.action === "patient_merged" && a.actorUserId === ADMIN_USER_ID),
				"audit_events обязан фиксировать actorUserId сотрудника",
			);
		});
	});

	test("3. Встречный параллельный merge(A,B) vs merge(B,A) — 0 deadlock 40P01, ровно 1 успех и 1 отказ 409", async () => {
		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
				payload: { primaryPatientId: RACE_A, duplicatePatientId: RACE_B },
			}),
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
				payload: { primaryPatientId: RACE_B, duplicatePatientId: RACE_A },
			}),
		]);
		assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409], `${r1.body} | ${r2.body}`);

		// Повторный merge уже слитой пары → 409
		const repeat = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: { primaryPatientId: MERGE_PRIMARY, duplicatePatientId: MERGE_DUP },
		});
		assert.equal(repeat.statusCode, 409, repeat.body);
	});

	test("4. Отказ без staffToken (401) и cross-tenant BOLA (409/404) на merge и dismiss", async () => {
		const noStaffMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: clinicOnlyHeaders,
			payload: { primaryPatientId: DISMISS_A, duplicatePatientId: DISMISS_B },
		});
		assert.equal(noStaffMerge.statusCode, 401, noStaffMerge.body);
		assert.equal(JSON.parse(noStaffMerge.body).error, "StaffAuthRequired");

		const noStaffDismiss = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: clinicOnlyHeaders,
			payload: { leftPatientId: DISMISS_A, rightPatientId: DISMISS_B },
		});
		assert.equal(noStaffDismiss.statusCode, 401, noStaffDismiss.body);

		// Самослияние sourceId === targetId → 400
		const selfMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: { primaryPatientId: DISMISS_A, duplicatePatientId: DISMISS_A },
		});
		assert.equal(selfMerge.statusCode, 400, selfMerge.body);

		// Cross-tenant BOLA: чужая клиника пытается слить или скрыть наших пациентов
		const alienMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: alienStaffHeaders,
			payload: { primaryPatientId: DISMISS_A, duplicatePatientId: DISMISS_B },
		});
		assert.equal(alienMerge.statusCode, 409, alienMerge.body);

		const alienDismiss = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: alienStaffHeaders,
			payload: { leftPatientId: DISMISS_A, rightPatientId: DISMISS_B },
		});
		assert.equal(alienDismiss.statusCode, 404, alienDismiss.body);
	});

	test("5. POST /api/patients/duplicates/dismiss скрывает пару из GET /api/patients/duplicates", async () => {
		const beforeList = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: staffHeaders,
		});
		assert.equal(beforeList.statusCode, 200);
		const beforeCandidates = (JSON.parse(beforeList.body) as {
			candidates: Array<{ leftPatientId: string; rightPatientId: string }>;
		}).candidates;
		assert.ok(
			beforeCandidates.some(
				(c) =>
					[c.leftPatientId, c.rightPatientId].includes(DISMISS_A) &&
					[c.leftPatientId, c.rightPatientId].includes(DISMISS_B),
			),
			"Пара DISMISS_A/DISMISS_B должна присутствовать до dismiss",
		);

		const dismissRes = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: {
				leftPatientId: DISMISS_A,
				rightPatientId: DISMISS_B,
				reason: "Супруги на одном номере",
			},
		});
		assert.equal(dismissRes.statusCode, 200, dismissRes.body);

		const afterList = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: staffHeaders,
		});
		const afterCandidates = (JSON.parse(afterList.body) as {
			candidates: Array<{ leftPatientId: string; rightPatientId: string }>;
		}).candidates;
		assert.equal(
			afterCandidates.some(
				(c) =>
					[c.leftPatientId, c.rightPatientId].includes(DISMISS_A) &&
					[c.leftPatientId, c.rightPatientId].includes(DISMISS_B),
			),
			false,
			"После dismiss пара больше не должна предлагаться",
		);
	});

	test("6. Защита архивации: 409 при будущей записи / долге / депозите и успешная архивация с forceArchive: true", async () => {
		// Пациент с активной будущей записью и долгом 10 000 ₽ → 409
		const blockedDebt = await app.inject({
			method: "POST",
			url: `/api/patients/${ARCHIVE_DEBT_APPT}/archive`,
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: { archiveReason: "Переезд пациента" },
		});
		assert.equal(blockedDebt.statusCode, 409, blockedDebt.body);
		const debtBody = JSON.parse(blockedDebt.body) as {
			error: string;
			canForceArchive: boolean;
			blockers: {
				activeUpcomingAppointmentsCount: number;
				unpaidDebtKopecks: number;
				hasBlockers: boolean;
			};
		};
		assert.equal(debtBody.error, "PatientArchivePreconditionBlocked");
		assert.equal(debtBody.canForceArchive, true);
		assert.equal(debtBody.blockers.activeUpcomingAppointmentsCount, 1);
		assert.equal(debtBody.blockers.unpaidDebtKopecks, 1_000_000);

		// Пациент с переплатой 5 000 ₽ → 409
		const blockedDeposit = await app.inject({
			method: "POST",
			url: `/api/patients/${ARCHIVE_DEPOSIT}/archive`,
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: { archiveReason: "Отказ от лечения" },
		});
		assert.equal(blockedDeposit.statusCode, 409, blockedDeposit.body);
		const depBody = JSON.parse(blockedDeposit.body) as {
			blockers: { depositKopecks: number };
		};
		assert.equal(depBody.blockers.depositKopecks, 500_000);

		// С явным forceArchive: true → 200 OK и статус archived в БД
		const forced = await app.inject({
			method: "POST",
			url: `/api/patients/${ARCHIVE_DEBT_APPT}/archive`,
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: { archiveReason: "Переезд пациента", forceArchive: true },
		});
		assert.equal(forced.statusCode, 200, forced.body);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [archivedRow] = await tx
				.select({ status: patients.status })
				.from(patients)
				.where(and(eq(patients.organizationId, ORG_ID), eq(patients.id, ARCHIVE_DEBT_APPT)));
			assert.equal(archivedRow?.status, "archived");
		});

		// Архивированная карта НЕ выпадает в быстром поиске по умолчанию, но видна при includeArchived=true
		const quickSearchArchived = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Архив Должник")}`,
			headers: staffHeaders,
		});
		assert.equal(quickSearchArchived.statusCode, 200, quickSearchArchived.body);
		const quickIds = new Set((JSON.parse(quickSearchArchived.body) as Array<{ id: string }>).map((p) => p.id));
		assert.equal(quickIds.has(ARCHIVE_DEBT_APPT), false, "Архивная карта не должна попадать в быстрый поиск по умолчанию");

		const searchWithArchived = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Архив Должник")}&includeArchived=true`,
			headers: staffHeaders,
		});
		assert.equal(searchWithArchived.statusCode, 200, searchWithArchived.body);
		const withArchIds = new Set((JSON.parse(searchWithArchived.body) as Array<{ id: string }>).map((p) => p.id));
		assert.equal(withArchIds.has(ARCHIVE_DEBT_APPT), true, "С includeArchived=true архивная карта должна находиться");

		// Восстановление из архива возвращает статус active без потерь данных
		const unarchRes = await app.inject({
			method: "POST",
			url: `/api/patients/${ARCHIVE_DEBT_APPT}/unarchive`,
			headers: { ...staffHeaders, "Idempotency-Key": generateUuidV7() },
			payload: {},
		});
		assert.equal(unarchRes.statusCode, 200, unarchRes.body);
		const afterRestoreSearch = await app.inject({
			method: "GET",
			url: `/api/patients?search=${encodeURIComponent("Архив Должник")}`,
			headers: staffHeaders,
		});
		assert.equal(afterRestoreSearch.statusCode, 200);
		const restoredIds = new Set((JSON.parse(afterRestoreSearch.body) as Array<{ id: string }>).map((p) => p.id));
		assert.equal(restoredIds.has(ARCHIVE_DEBT_APPT), true, "После восстановления карта снова видна в поиске");
	});
});
