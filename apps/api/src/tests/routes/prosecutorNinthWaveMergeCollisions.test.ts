import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import { patientDuplicateDecisions } from "../../db/patientsSchema.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentItems,
	users,
} from "../../db/schema.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ============================================================================
 * PROSECUTOR 2: ДЕВЯТАЯ ВОЛНА АТАКИ — MERGE COLLISION & FINANCIAL INTEGRITY
 * ============================================================================
 *
 * 1. Коллизии в расписании при слиянии карточек (Schedule Collision Attack):
 *    - Пациент А и Пациент Б имеют пересекающиеся активные приемы на одно время
 *      к разным врачам в разных креслах.
 *    - Попытка слияния карточек ОБЯЗАНА блокироваться с кодом 409 Conflict
 *      из-за нарушения 4D GiST exclusion constraint (один человек не может
 *      одновременно быть у двух врачей).
 *    - Транзакция обязана откатиться целиком: ни одна карточка не изменяется.
 *
 * 2. Слияние с отмененным пересекающимся приёмом:
 *    - Если пересекающийся приём отменен (cancelled), слияние разрешено.
 *
 * 3. Финансовая целостность и балансы (Financial Exactness & No Duplicates):
 *    - Суммирование сальдо, долгов и авансов с точностью до копейки.
 *    - Отсутствие дублирования транзакций платежей и строк лечения.
 *    - Проверка сохранения количества исходных проводок.
 *
 * 4. Конкурентная безопасность (Deadlock & Race Condition Prevention):
 *    - Встречные параллельные слияния не вызывают дедлоков PostgreSQL (40P01).
 */

const FIXTURE = "prosecutorWave9";
const TEST_SECRET = "prosecutor-wave9-route-secret-".padEnd(48, "9");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const ALIEN_ORG_ID = fixtureUuid(FIXTURE, 101);
const ALIEN_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const ALIEN_DOCTOR_ID = fixtureUuid(FIXTURE, 103);

const CHAIR_1_ID = fixtureUuid(FIXTURE, 10);
const CHAIR_2_ID = fixtureUuid(FIXTURE, 11);

const DOCTOR_1_ID = fixtureUuid(FIXTURE, 20);
const DOCTOR_2_ID = fixtureUuid(FIXTURE, 21);

// Пациенты для тестов расписания (Векторы 9.1 и 9.2)
const PATIENT_A_ID = fixtureUuid(FIXTURE, 30);
const PATIENT_B_ID = fixtureUuid(FIXTURE, 31);
const APPT_A_ID = fixtureUuid(FIXTURE, 32);
const APPT_B_ID = fixtureUuid(FIXTURE, 33);

// Пациенты для проверки финансов (Вектор 9.3)
const PATIENT_C_ID = fixtureUuid(FIXTURE, 40);
const PATIENT_D_ID = fixtureUuid(FIXTURE, 41);

// Пациенты для проверки счетов (Вектор 9.4)
const PATIENT_E_ID = fixtureUuid(FIXTURE, 50);
const PATIENT_F_ID = fixtureUuid(FIXTURE, 51);

// Пациенты для конкурентной гонки (Вектор 9.5)
const PATIENT_G_ID = fixtureUuid(FIXTURE, 60);
const PATIENT_H_ID = fixtureUuid(FIXTURE, 61);

describe("PROSECUTOR 2: ДЕВЯТАЯ ВОЛНА (MERGE COLLISION & FINANCIAL INTEGRITY)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_READS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicHeaders: Record<string, string> = {};
	let alienHeaders: Record<string, string> = {};

	const mutationHeaders = (): Record<string, string> => ({
		...clinicHeaders,
		"idempotency-key": generateUuidV7(),
	});

	const alienRequestHeaders = (
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> => ({
		...alienHeaders,
		...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
		...(spoofOrgId
			? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
			: {}),
	});

	async function resetPatientsAndPurge(): Promise<void> {
		await withFixtureTenant(ORG_ID, async () => {
			await db
				.update(patients)
				.set({ mergedIntoPatientId: null })
				.where(eq(patients.organizationId, ORG_ID));
		});
		await purgeFixtureOrganizations([ORG_ID, ALIEN_ORG_ID]);
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerScheduleRoutes(app);
		await registerPatientDuplicateRoutes(app);
		await app.ready();

		await resetPatientsAndPurge();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника судебной экспертизы (Wave 9)",
					clinicSchedule: {
						workHours: [8, 21],
						workingDays: [1, 2, 3, 4, 5, 6, 7],
					},
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный клинический корпус",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx.insert(chairs).values([
				{
					id: CHAIR_1_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло Хирургии",
					isActive: true,
				},
				{
					id: CHAIR_2_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло Терапии",
					isActive: true,
				},
			]);
			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_1_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Хирург Х.Х.",
						role: "doctor",
						isActive: true,
						workingHours: {
							monday: { start: "08:00", end: "20:00" },
							tuesday: { start: "08:00", end: "20:00" },
							wednesday: { start: "08:00", end: "20:00" },
							thursday: { start: "08:00", end: "20:00" },
							friday: { start: "08:00", end: "20:00" },
							saturday: { start: "08:00", end: "20:00" },
							sunday: { start: "08:00", end: "20:00" },
						},
					},
					{
						id: DOCTOR_2_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Терапевт Т.Т.",
						role: "doctor",
						isActive: true,
						workingHours: {
							monday: { start: "08:00", end: "20:00" },
							tuesday: { start: "08:00", end: "20:00" },
							wednesday: { start: "08:00", end: "20:00" },
							thursday: { start: "08:00", end: "20:00" },
							friday: { start: "08:00", end: "20:00" },
							saturday: { start: "08:00", end: "20:00" },
							sunday: { start: "08:00", end: "20:00" },
						},
					},
				])
				.onConflictDoNothing();

			// Пациенты А и Б (для теста расписания)
			await tx.insert(patients).values([
				{
					id: PATIENT_A_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Альфа А.А.",
					phone: "+7 (926) 111-00-01",
					status: "active",
				},
				{
					id: PATIENT_B_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Бета Б.Б.",
					phone: "+7 (926) 111-00-02",
					status: "active",
				},
			]);

			// Пациенты C и D (для теста финансовых балансов)
			await tx.insert(patients).values([
				{
					id: PATIENT_C_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Смирнов С.С. (Должник)",
					phone: "+7 (926) 222-00-01",
					status: "active",
				},
				{
					id: PATIENT_D_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Дмитриев Д.Д. (Аванс)",
					phone: "+7 (926) 222-00-02",
					status: "active",
				},
			]);

			// Пациенты E и F (для теста счетов)
			await tx.insert(patients).values([
				{
					id: PATIENT_E_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Егоров Е.Е.",
					phone: "+7 (926) 333-00-01",
					status: "active",
				},
				{
					id: PATIENT_F_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Федоров Ф.Ф.",
					phone: "+7 (926) 333-00-02",
					status: "active",
				},
			]);

			// Пациенты G и H (для теста конкурентной гонки)
			await tx.insert(patients).values([
				{
					id: PATIENT_G_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Григорьев Г.Г.",
					phone: "+7 (926) 444-00-01",
					status: "active",
				},
				{
					id: PATIENT_H_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Харитонов Х.Х.",
					phone: "+7 (926) 444-00-02",
					status: "active",
				},
			]);
		});

		await withFixtureTenant(ALIEN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ALIEN_ORG_ID,
					name: "Чужая клиника экспертизы (Wave 9)",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: ALIEN_CLINIC_ID,
					organizationId: ALIEN_ORG_ID,
					name: "Чужой корпус",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ALIEN_DOCTOR_ID,
					organizationId: ALIEN_ORG_ID,
					fullName: "Чужой Доктор Х.Х.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		const clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		const alienClinicToken = signToken(
			{ organizationId: ALIEN_ORG_ID, clinicId: ALIEN_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		const staffSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_1_ID,
				fullName: "Доктор Хирург Х.Х.",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const alienStaffSession = await issueStaffSession({
			organizationId: ALIEN_ORG_ID,
			user: {
				id: ALIEN_DOCTOR_ID,
				fullName: "Чужой Доктор Х.Х.",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});

		clinicHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
			"content-type": "application/json",
		};
		alienHeaders = {
			[CLINIC_TOKEN_HEADER]: alienClinicToken,
			[STAFF_TOKEN_HEADER]: alienStaffSession.staffToken,
			"content-type": "application/json",
		};
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_1_ID, ORG_ID);
		invalidateStaffSessionCache(ALIEN_DOCTOR_ID, ALIEN_ORG_ID);
		await resetPatientsAndPurge();
		await app?.close();
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = val;
			}
		}
		resetAuthSecretCacheForTests();
	});

	// =========================================================================
	// СЕКТОР 1: КОЛЛИЗИИ В РАСПИСАНИИ ПРИ СЛИЯНИИ
	// =========================================================================

	test("ВЕКТОР 9.1 [SCHEDULE COLLISION]: Слияние карточек с активными пересекающимися приёмами блокируется 409", async () => {
		// Создаем два активных пересекающихся приёма:
		// Пациент А: 10:00 - 11:00 (Доктор 1, Кресло 1)
		// Пациент Б: 10:30 - 11:30 (Доктор 2, Кресло 2) - нахлест 30 минут!
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: APPT_A_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				doctorUserId: DOCTOR_1_ID,
				chairId: CHAIR_1_ID,
				startsAt: new Date("2026-12-01T10:00:00.000Z"),
				endsAt: new Date("2026-12-01T11:00:00.000Z"),
				status: "planned" as const,
				reason: "Приём Пациента А",
			});
			await tx.insert(appointments).values({
				id: APPT_B_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_B_ID,
				doctorUserId: DOCTOR_2_ID,
				chairId: CHAIR_2_ID,
				startsAt: new Date("2026-12-01T10:30:00.000Z"),
				endsAt: new Date("2026-12-01T11:30:00.000Z"),
				status: "planned" as const,
				reason: "Приём Пациента Б",
			});
		});

		// Попытка слияния Пациента А в Пациента Б
		const mergeResponse = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: mutationHeaders(),
			payload: {
				primaryPatientId: PATIENT_B_ID,
				duplicatePatientId: PATIENT_A_ID,
				reason: "Попытка объединить карточки с пересекающимся расписанием",
			},
		});

		assert.equal(
			mergeResponse.statusCode,
			409,
			`Ожидался код 409 Conflict из-за конфликта расписания, получено ${mergeResponse.statusCode}: ${mergeResponse.body}`,
		);
		const body = JSON.parse(mergeResponse.body);
		assert.equal(body.error, "PatientMergeRejected");
		assert.match(body.message, /exclusion constraint|appointments|отменено/i);

		// ПРОВЕРКА ЦЕЛОСТНОСТИ И АТОМАРНОГО ОТКАТА (ROLLBACK VERIFICATION):
		const [patientA, patientB] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					id: patients.id,
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(or(eq(patients.id, PATIENT_A_ID), eq(patients.id, PATIENT_B_ID))),
		);

		const rowA = patientA?.id === PATIENT_A_ID ? patientA : patientB;
		const rowB = patientB?.id === PATIENT_B_ID ? patientB : patientA;

		assert.equal(rowA?.status, "active", "Пациент А обязан остаться active");
		assert.equal(rowA?.mergedInto, null, "Пациент А не должен иметь mergedInto");
		assert.equal(rowB?.status, "active", "Пациент Б обязан остаться active");
		assert.equal(rowB?.mergedInto, null, "Пациент Б не должен иметь mergedInto");

		// Приёмы не должны быть перенесены
		const [apptA, apptB] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: appointments.id, patientId: appointments.patientId })
				.from(appointments)
				.where(or(eq(appointments.id, APPT_A_ID), eq(appointments.id, APPT_B_ID))),
		);
		const recA = apptA?.id === APPT_A_ID ? apptA : apptB;
		const recB = apptB?.id === APPT_B_ID ? apptB : apptA;

		assert.equal(
			recA?.patientId,
			PATIENT_A_ID,
			"Приём А обязан остаться у Пациента А",
		);
		assert.equal(
			recB?.patientId,
			PATIENT_B_ID,
			"Приём Б обязан остаться у Пациента Б",
		);

		console.log(
			`[ВЕКТОР 9.1 ОТБИТ]: Попытка слияния при пересечении приёмов успешно отклонена кодом 409, транзакция полностью откатана без повреждения данных.`,
		);
	});

	test("ВЕКТОР 9.2 [CANCELLED OVERLAP]: Пересечение с отмененным приёмом НЕ блокирует слияние", async () => {
		// Отменяем приём Пациента А
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(appointments)
				.set({ status: "cancelled" })
				.where(eq(appointments.id, APPT_A_ID));
		});

		// Повторная попытка слияния Пациента А в Пациента Б
		const mergeResponse = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: mutationHeaders(),
			payload: {
				primaryPatientId: PATIENT_B_ID,
				duplicatePatientId: PATIENT_A_ID,
				reason: "Слияние после отмены конфликтного приёма",
			},
		});

		assert.equal(
			mergeResponse.statusCode,
			200,
			`Ожидался код 200 OK после отмены конфликта, получено ${mergeResponse.statusCode}: ${mergeResponse.body}`,
		);

		// Проверка: Пациент А архивирован, оба приёма теперь принадлежат Пациенту Б
		const [patientA] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(eq(patients.id, PATIENT_A_ID)),
		);

		assert.equal(patientA?.status, "archived");
		assert.equal(patientA?.mergedInto, PATIENT_B_ID);

		const bAppointments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: appointments.id, status: appointments.status })
				.from(appointments)
				.where(eq(appointments.patientId, PATIENT_B_ID)),
		);

		assert.equal(
			bAppointments.length,
			2,
			"У Пациента Б теперь должно быть оба приёма (1 активный, 1 отмененный)",
		);

		console.log(
			`[ВЕКТОР 9.2]: Слияние с отмененным приёмом успешно выполнено (200 OK), оба приёма аккуратно перенесены.`,
		);
	});

	// =========================================================================
	// СЕКТОР 2: ФИНАНСОВАЯ ЦЕЛОСТНОСТЬ (САЛЬДО, ДОЛГИ И АВАНСЫ)
	// =========================================================================

	test("ВЕКТОР 9.3 [ФИНАНСОВАЯ ТОЧНОСТЬ]: Сальдо, долг и аванс суммируются до копейки без дублирования транзакций", async () => {
		// Пациент C (Должник):
		// - Лечение 1: 1500.50 ₽
		// - Лечение 2: 2250.25 ₽ (Итого лечение: 3750.75 ₽)
		// - Оплата 1: 2000.00 ₽ (Долг: 1750.75 ₽)
		//
		// Пациент D (Аванс):
		// - Лечение 1: 4500.00 ₽
		// - Оплата 1: 3000.00 ₽
		// - Оплата 2: 2500.00 ₽ (Итого оплаты: 5500.00 ₽, Аванс: 1000.00 ₽)

		const itemC1Id = fixtureUuid(FIXTURE, 42);
		const itemC2Id = fixtureUuid(FIXTURE, 43);
		const payC1Id = fixtureUuid(FIXTURE, 44);

		const itemD1Id = fixtureUuid(FIXTURE, 45);
		const payD1Id = fixtureUuid(FIXTURE, 46);
		const payD2Id = fixtureUuid(FIXTURE, 47);

		await withFixtureTenant(ORG_ID, async (tx) => {
			// Лечение C
			await tx.insert(treatmentItems).values([
				{
					id: itemC1Id,
					organizationId: ORG_ID,
					patientId: PATIENT_C_ID,
					title: "Удаление зуба сложное",
					priceKopecks: 150_050n,
					unitPriceKopecks: 150_050n,
					quantity: "1",
					discountKopecks: 0n,
					status: "completed",
				},
				{
					id: itemC2Id,
					organizationId: ORG_ID,
					patientId: PATIENT_C_ID,
					title: "Анестезия инфильтрационная",
					priceKopecks: 225_025n,
					unitPriceKopecks: 225_025n,
					quantity: "1",
					discountKopecks: 0n,
					status: "completed",
				},
			]);
			// Оплата C
			await tx.insert(payments).values({
				id: payC1Id,
				organizationId: ORG_ID,
				patientId: PATIENT_C_ID,
				amountKopecks: 200_000n,
				method: "card",
				status: "paid",
			});

			// Лечение D
			await tx.insert(treatmentItems).values({
				id: itemD1Id,
				organizationId: ORG_ID,
				patientId: PATIENT_D_ID,
				title: "Керамическая коронка E-max",
				priceKopecks: 450_000n,
				unitPriceKopecks: 450_000n,
				quantity: "1",
				discountKopecks: 0n,
				status: "completed",
			});
			// Оплаты D
			await tx.insert(payments).values([
				{
					id: payD1Id,
					organizationId: ORG_ID,
					patientId: PATIENT_D_ID,
					amountKopecks: 300_000n,
					method: "cash",
					status: "paid",
				},
				{
					id: payD2Id,
					organizationId: ORG_ID,
					patientId: PATIENT_D_ID,
					amountKopecks: 250_000n,
					method: "card",
					status: "paid",
				},
			]);
		});

		// Слияние Пациента C (Должника) в Пациента D (с авансом)
		const mergeRes = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: mutationHeaders(),
			payload: {
				primaryPatientId: PATIENT_D_ID,
				duplicatePatientId: PATIENT_C_ID,
				reason: "Слияние с объединением финансовых балансов",
			},
		});

		assert.equal(
			mergeRes.statusCode,
			200,
			`Слияние карточек C и D завершилось с ошибкой: ${mergeRes.body}`,
		);

		// ПРОВЕРКА ФИНАНСОВОЙ ЦЕЛОСТНОСТИ В БАЗЕ ДАННЫХ:
		const dItems = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					id: treatmentItems.id,
					priceKopecks: treatmentItems.priceKopecks,
					discountKopecks: treatmentItems.discountKopecks,
				})
				.from(treatmentItems)
				.where(eq(treatmentItems.patientId, PATIENT_D_ID)),
		);

		const dPayments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					id: payments.id,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(eq(payments.patientId, PATIENT_D_ID)),
		);

		// 1. Проверка отсутствия дублирования проводок:
		assert.equal(
			dItems.length,
			3,
			`Ожидалось ровно 3 позиции лечения у Пациента D (2 от C + 1 от D), получено: ${dItems.length}`,
		);
		assert.equal(
			dPayments.length,
			3,
			`Ожидалось ровно 3 платежа у Пациента D (1 от C + 2 от D), получено: ${dPayments.length}`,
		);

		// 2. Точный подсчёт сумм в копейках:
		const totalBilledKopecks = dItems.reduce(
			(sum, item) => sum + Number(item.priceKopecks) - Number(item.discountKopecks),
			0,
		);
		const totalPaidKopecks = dPayments.reduce(
			(sum, pay) => sum + Number(pay.amountKopecks),
			0,
		);

		// Ожидаемое лечение: 1500.50 + 2250.25 + 4500.00 = 8250.75 ₽
		assert.equal(
			totalBilledKopecks,
			825075,
			`Сумма лечения расходится: ожидалось 825075 коп., получено ${totalBilledKopecks}`,
		);

		// Ожидаемые оплаты: 2000.00 + 3000.00 + 2500.00 = 7500.00 ₽
		assert.equal(
			totalPaidKopecks,
			750000,
			`Сумма оплат расходится: ожидалось 750000 коп., получено ${totalPaidKopecks}`,
		);

		// Сальдо (Назначено - Оплачено) = 8250.75 - 7500.00 = 750.75 ₽ долга
		const netBalanceKopecks = totalBilledKopecks - totalPaidKopecks;
		assert.equal(
			netBalanceKopecks,
			75075,
			`Итоговое сальдо пациента D расходится: ожидался долг 750.75 ₽, получено ${netBalanceKopecks / 100} ₽`,
		);

		// У Пациента C не осталось записей
		const cItems = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: treatmentItems.id })
				.from(treatmentItems)
				.where(eq(treatmentItems.patientId, PATIENT_C_ID)),
		);
		const cPayments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: payments.id })
				.from(payments)
				.where(eq(payments.patientId, PATIENT_C_ID)),
		);

		assert.equal(cItems.length, 0, "У Пациента C не должно остаться позиций лечения");
		assert.equal(cPayments.length, 0, "У Пациента C не должно остаться платежей");

		console.log(
			`[ВЕКТОР 9.3 ОТБИТ]: Финансовая целостность подтверждена: 3 платежа, 3 услуги лечения, итоговое сальдо 750.75 ₽ (точность до копейки, ноль дубликатов).`,
		);
	});

	// =========================================================================
	// СЕКТОР 3: ЦЕЛОСТНОСТЬ СЧЕТОВ (PATIENT INVOICES)
	// =========================================================================

	test("ВЕКТОР 9.4 [СЧЕТА И ЛИЦЕВЫЕ СЧЕТА]: Счета переносятся без потерь и дублей", async () => {
		const invEId = fixtureUuid(FIXTURE, 52);
		const invFId = fixtureUuid(FIXTURE, 53);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patientInvoices).values([
				{
					id: invEId,
					organizationId: ORG_ID,
					patientId: PATIENT_E_ID,
					totalPriceKopecks: 111_111n,
					status: "issued",
				},
				{
					id: invFId,
					organizationId: ORG_ID,
					patientId: PATIENT_F_ID,
					totalPriceKopecks: 222_222n,
					status: "issued",
				},
			]);
		});

		// Слияние Пациента E в Пациента F
		const res = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: mutationHeaders(),
			payload: {
				primaryPatientId: PATIENT_F_ID,
				duplicatePatientId: PATIENT_E_ID,
				reason: "Слияние счетов",
			},
		});

		assert.equal(res.statusCode, 200, `Слияние E и F отклонено: ${res.body}`);

		// Проверка счетов в БД
		const fInvoices = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					id: patientInvoices.id,
					totalPriceKopecks: patientInvoices.totalPriceKopecks,
				})
				.from(patientInvoices)
				.where(eq(patientInvoices.patientId, PATIENT_F_ID)),
		);

		assert.equal(
			fInvoices.length,
			2,
			`Ожидалось ровно 2 счета у Пациента F, получено ${fInvoices.length}`,
		);

		const sumInvoicesKopecks = fInvoices.reduce(
			(sum, inv) => sum + Number(inv.totalPriceKopecks),
			0,
		);
		assert.equal(
			sumInvoicesKopecks,
			333333,
			`Сумма счетов расходится: ожидалось 333333 коп., получено ${sumInvoicesKopecks}`,
		);

		console.log(
			`[ВЕКТОР 9.4 ОТБИТ]: Счета перенесены на единый лицевой счет: ровно 2 счета, сумма 3333.33 ₽.`,
		);
	});

	// =========================================================================
	// СЕКТОР 4: ПАРАЛЛЕЛЬНЫЕ ВСТРЕЧНЫЕ СЛИЯНИЯ (DEADLOCK & RACE SAFETY)
	// =========================================================================

	test("ВЕКТОР 9.5 [CONCURRENT RACE]: Встречные слияния G->H и H->G не вызывают взаимных блокировок (40P01)", async () => {
		// Два одновременных запроса слияния в противоположных направлениях
		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: mutationHeaders(),
				payload: {
					primaryPatientId: PATIENT_G_ID,
					duplicatePatientId: PATIENT_H_ID,
					reason: "Гонка 1: слияние H в G",
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: mutationHeaders(),
				payload: {
					primaryPatientId: PATIENT_H_ID,
					duplicatePatientId: PATIENT_G_ID,
					reason: "Гонка 2: слияние G в H",
				},
			}),
		]);

		const statusCodes = [res1.statusCode, res2.statusCode].sort();
		console.log(`[CONCURRENT MERGE RESPONSES]: [${statusCodes.join(", ")}]`);

		// Должно быть ровно 1 x 200 OK и 1 x 409 Conflict
		assert.deepEqual(
			statusCodes,
			[200, 409],
			`Ожидалось ровно 1 успешное слияние (200) и 1 отказ (409), получено: ${JSON.stringify(statusCodes)}`,
		);

		// Проверка на дедлок: в ответах не должно быть ошибки PostgreSQL 40P01 (deadlock detected)
		assert.doesNotMatch(res1.body, /40P01|deadlock/i);
		assert.doesNotMatch(res2.body, /40P01|deadlock/i);

		// Проверка базы данных: одна карточка активна, вторая архивна со ссылкой на первую
		const [patientG, patientH] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					id: patients.id,
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(or(eq(patients.id, PATIENT_G_ID), eq(patients.id, PATIENT_H_ID))),
		);

		const g = patientG?.id === PATIENT_G_ID ? patientG : patientH;
		const h = patientH?.id === PATIENT_H_ID ? patientH : patientG;

		if (res1.statusCode === 200) {
			// Победил G
			assert.equal(g?.status, "active");
			assert.equal(g?.mergedInto, null);
			assert.equal(h?.status, "archived");
			assert.equal(h?.mergedInto, PATIENT_G_ID);
		} else {
			// Победил H
			assert.equal(h?.status, "active");
			assert.equal(h?.mergedInto, null);
			assert.equal(g?.status, "archived");
			assert.equal(g?.mergedInto, PATIENT_H_ID);
		}

		console.log(
			`[ВЕКТОР 9.5 ОТБИТ]: Конкурентные слияния обработаны без дедлока PostgreSQL: детерминированная сортировка UUID гарантирует строгий ACID.`,
		);
	});

	// =========================================================================
	// СЕКТОР 5: FORCE RLS И ЗАПРЕТ ПОДМЕНЫ x-organization-id
	// =========================================================================

	test("ВЕКТОР 9.6 [FORCE RLS & AUTH]: unauth 401, чужой тенант изолирован, NOSUPERUSER NOBYPASSRLS", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: "/api/appointments" },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: {
					primaryPatientId: PATIENT_G_ID,
					duplicatePatientId: PATIENT_H_ID,
				},
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					...(req.method === "POST"
						? { "idempotency-key": generateUuidV7(), "content-type": "application/json" }
						: {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(
				unauth.statusCode,
				401,
				`${req.method} ${req.url} без токена должен вернуть 401, получено ${unauth.statusCode}: ${unauth.body}`,
			);
		}

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: alienRequestHeaders(true, ORG_ID),
			payload: {
				primaryPatientId: PATIENT_G_ID,
				duplicatePatientId: PATIENT_H_ID,
			},
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		assert.ok(JSON.parse(foreignMerge.body).message.includes("не найдена"));

		const foreignDuplicates = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: alienRequestHeaders(false, ORG_ID),
		});
		assert.equal(foreignDuplicates.statusCode, 200, foreignDuplicates.body);
		const foreignDuplicatesBody = JSON.parse(foreignDuplicates.body);
		assert.equal(foreignDuplicatesBody.candidates.length, 0);
		assert.equal(foreignDuplicatesBody.dismissedPairs, 0);

		const foreignAppointments = await app.inject({
			method: "GET",
			url: "/api/appointments",
			headers: alienRequestHeaders(false, ORG_ID),
		});
		assert.equal(foreignAppointments.statusCode, 200, foreignAppointments.body);
		const foreignApptBody = JSON.parse(foreignAppointments.body);
		assert.ok(Array.isArray(foreignApptBody.appointments), foreignAppointments.body);
		assert.equal(foreignApptBody.appointments.length, 0);

		const tables = [
			"patients",
			"appointments",
			"treatment_items",
			"payments",
			"patient_invoices",
			"patient_duplicate_decisions",
		];
		await withTxLocalRlsTesterRole(
			{ tenantId: ALIEN_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: treatmentItems.id }).from(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.ok(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 8,
				);
				assert.equal(
					(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length,
					2,
				);
				assert.equal(
					(await tx.select({ id: treatmentItems.id }).from(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID))).length,
					3,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					3,
				);
				assert.equal(
					(await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID))).length,
					2,
				);
				assert.ok(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID))).length >= 1,
				);
			},
		);
	});
});
