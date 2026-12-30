import { generateUuidV7 } from "@dental/shared";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patients,
	toothStateHistory,
	toothStates,
	users,
} from "../../db/schema.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/index.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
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
 * PROSECUTOR 2: ОДИННАДЦАТАЯ ВОЛНА АТАКИ — CHAIR RACE CONDITIONS, BLACKLIST
 * EVASION & DENTAL HISTORY INTEGRITY
 * ============================================================================
 *
 * Объект атаки:
 * 1. Расписание appointments и онлайн-запись publicBooking при одновременных
 *    попытках занять один слот (Race Condition в Кресле).
 * 2. Блокировка онлайн-записи для пациентов из черного списка и архива
 *    при попытках обхода через смену номера телефона, опечатки, гомоглифы, смену регистра.
 * 3. Целостность слияния карт при наличии конфликтующих состояний tooth_states
 *    и параллельных записей tooth_state_history.
 */

const FIXTURE = "prosecutorWave11";
const TEST_SECRET = "prosecutor-wave11-route-secret-".padEnd(48, "1");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);

const CHAIR_ID = fixtureUuid(FIXTURE, 10);
const DOCTOR_ID = fixtureUuid(FIXTURE, 20);

const ALIEN_ORG_ID = fixtureUuid(FIXTURE, 101);
const ALIEN_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const ALIEN_DOCTOR_ID = fixtureUuid(FIXTURE, 103);

const PATIENT_PRIMARY_ID = fixtureUuid(FIXTURE, 30);
const PATIENT_DUPLICATE_ID = fixtureUuid(FIXTURE, 31);
const PATIENT_BLACKLIST_ID = fixtureUuid(FIXTURE, 32);
const PATIENT_ARCHIVED_ID = fixtureUuid(FIXTURE, 33);

const BLACKLISTED_NAME = "Хулиганов Хам Хамович";
const ARCHIVED_NAME = "Архивов Петр Петрович";

function futureIso(daysAhead: number, timeStr: string): string {
	const d = new Date(Date.now() + 86400000 * daysAhead);
	return `${d.toISOString().slice(0, 10)}T${timeStr}:00.000Z`;
}

describe("PROSECUTOR 2: ОДИННАДЦАТАЯ ВОЛНА (SCHEDULE RACE, EVASION & DENTAL HISTORY)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let alienClinicToken = "";
	let alienStaffToken = "";

	const savedEnv = {
		DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_READS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		NODE_ENV: process.env.NODE_ENV,
	};

	function orgHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
		};
	}

	function alienHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: alienClinicToken,
			[STAFF_TOKEN_HEADER]: alienStaffToken,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	async function resetPatientsAndPurge(): Promise<void> {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(patients)
				.set({ mergedIntoPatientId: null })
				.where(eq(patients.organizationId, ORG_ID));
		});
		await purgeFixtureOrganizations([ORG_ID, ALIEN_ORG_ID]);
	}

	before(async () => {
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.NODE_ENV = "test";
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerScheduleRoutes(app);
		await registerPatientDuplicateRoutes(app);
		await app.register(registerPublicBookingRoutes, {
			prefix: "/api/public/booking",
		});
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		alienClinicToken = signToken(
			{ organizationId: ALIEN_ORG_ID, clinicId: ALIEN_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);

		await resetPatientsAndPurge();
		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Клиника Одонтологии и Безопасности (Wave 11)",
						clinicSchedule: {
							workHours: [8, 21],
							workingDays: [0, 1, 2, 3, 4, 5, 6],
						},
					})
					.onConflictDoNothing();

				await db
					.insert(clinics)
					.values({
						id: CLINIC_ID,
						organizationId: ORG_ID,
						name: "Отделение хирургии и терапии",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();

				await db
					.insert(chairs)
					.values({
						id: CHAIR_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_ID,
						name: "Операционное кресло №1",
						isActive: true,
					})
					.onConflictDoNothing();

				await db
					.insert(users)
					.values({
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Хирург-Ортопед Х.Х.",
						role: "doctor",
						isActive: true,
					})
					.onConflictDoNothing();

				// Пациенты
				await db.insert(patients).values([
					{
						id: PATIENT_PRIMARY_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Главный Г.Г.",
						phone: "+7 (926) 111-00-01",
						birthDate: "1990-01-01",
						status: "active",
					},
					{
						id: PATIENT_DUPLICATE_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Дублирующий Д.Д.",
						phone: "+7 (926) 111-00-02",
						birthDate: "1990-01-01",
						status: "active",
					},
					{
						id: PATIENT_BLACKLIST_ID,
						organizationId: ORG_ID,
						fullName: BLACKLISTED_NAME,
						phone: "+7 (926) 666-00-01",
						status: "active",
					},
					{
						id: PATIENT_ARCHIVED_ID,
						organizationId: ORG_ID,
						fullName: ARCHIVED_NAME,
						phone: "+7 (926) 777-00-02",
						status: "archived",
					},
				]);

				// Внесение в черный список
				await db.insert(patientArchiveReasonsAndBlacklists).values({
					organizationId: ORG_ID,
					patientId: PATIENT_BLACKLIST_ID,
					patientName: BLACKLISTED_NAME,
					isBlacklisted: true,
					blacklistReason: "Систематический дебош и неоплата",
					isBookingBlocked: true,
				});

				// Начальное состояние зубов для слияния (Вектор 11.6):
				// У Primary: зуб 46 = Implant, зуб 11 = Healthy
				await db.insert(toothStates).values([
					{
						organizationId: ORG_ID,
						patientId: PATIENT_PRIMARY_ID,
						toothNumber: 46,
						state: "Implant",
						notes: "Имплантат Straumann 2025",
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_PRIMARY_ID,
						toothNumber: 11,
						state: "Healthy",
						notes: "Здоров",
					},
				]);

				// У Duplicate: зуб 46 = Extracted (конфликт!), зуб 11 = Caries (конфликт!), зуб 24 = Filled (уникальный)
				await db.insert(toothStates).values([
					{
						organizationId: ORG_ID,
						patientId: PATIENT_DUPLICATE_ID,
						toothNumber: 46,
						state: "Extracted",
						notes: "Удален в 2024",
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_DUPLICATE_ID,
						toothNumber: 11,
						state: "Caries",
						notes: "Кариес эмали",
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_DUPLICATE_ID,
						toothNumber: 24,
						state: "Filled",
						notes: "Пломба на 24",
					},
				]);

				// История зубов:
				await db.insert(toothStateHistory).values([
					{
						organizationId: ORG_ID,
						patientId: PATIENT_PRIMARY_ID,
						toothNumber: 46,
						previousState: "Extracted",
						newState: "Implant",
						reason: "Установка имплантата",
						changedAt: new Date("2025-02-01T10:00:00.000Z"),
					},
					{
						organizationId: ORG_ID,
						patientId: PATIENT_DUPLICATE_ID,
						toothNumber: 46,
						previousState: "Healthy",
						newState: "Extracted",
						reason: "Удаление корня",
						changedAt: new Date("2024-05-15T12:00:00.000Z"),
					},
				]);
		});

		await withFixtureTenant(ALIEN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ALIEN_ORG_ID, name: "Чужая клиника (Wave 11)" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: ALIEN_CLINIC_ID,
					organizationId: ALIEN_ORG_ID,
					name: "Чужой филиал (Wave 11)",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ALIEN_DOCTOR_ID,
					organizationId: ALIEN_ORG_ID,
					fullName: "Чужой Врач (Wave 11)",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Хирург-Ортопед Х.Х.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		alienStaffToken = (
			await issueStaffSession({
				organizationId: ALIEN_ORG_ID,
				user: {
					id: ALIEN_DOCTOR_ID,
					fullName: "Чужой Врач (Wave 11)",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(ALIEN_DOCTOR_ID, ALIEN_ORG_ID);
		await resetPatientsAndPurge();
		await app.close();
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	// =========================================================================
	// ВЕКТОР 11.1: RACE CONDITION В КРЕСЛЕ ЧЕРЕЗ PUBLIC BOOKING (5 ЗАПРОСОВ)
	// =========================================================================
	test("ВЕКТОР 11.1 [PUBLIC BOOKING RACE]: 5 одновременных запросов на один слот в кресле", async () => {
		const startsAt = futureIso(2, "10:00");
		const endsAt = futureIso(2, "10:30");

		// 5 параллельных пациентов штурмуют один слот (10:00 - 10:30) в Операционном кресле №1
		const concurrentRequests = Array.from({ length: 5 }, (_, i) =>
			app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_ID}/book`,
				payload: {
					doctorId: DOCTOR_ID,
					startsAt,
					endsAt,
					patientName: `Штурмовик Номер ${i + 1}`,
					patientPhone: `+7 (926) 900-00-0${i + 1}`,
				},
			}),
		);

		const responses = await Promise.all(concurrentRequests);

		const successResponses = responses.filter((r) => r.statusCode === 200);
		const conflictResponses = responses.filter((r) => r.statusCode === 409);

		console.log(
			`[PUBLIC BOOKING RACE]: Успехов: ${successResponses.length}, Конфликтов: ${conflictResponses.length}`,
		);

		assert.strictEqual(
			successResponses.length,
			1,
			"Ровно один запрос должен захватить кресло (HTTP 200 OK)",
		);
		assert.strictEqual(
			conflictResponses.length,
			4,
			"Остальные 4 запроса обязаны быть отвергнуты с кодом 409 Conflict",
		);

		// Проверка в PostgreSQL:
		const slotAppointments = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.chairId, CHAIR_ID),
						eq(appointments.startsAt, new Date(startsAt)),
					),
				),
		);

		assert.strictEqual(
			slotAppointments.length,
			1,
			"В базе данных PostgreSQL создана ровно 1 запись на этот слот кресла (0 овербукинга)",
		);
		console.log(
			"[ВЕКТОР 11.1 ОТБИТ]: Защита слота кресла в publicBooking доказана: 1 x 200 OK, 4 x 409 Conflict, 1 строка в БД.",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.2: RACE CONDITION В КРЕСЛЕ ЧЕРЕЗ CRM SCHEDULE (5 ЗАПРОСОВ)
	// =========================================================================
	test("ВЕКТОР 11.2 [CRM SCHEDULE RACE]: 5 одновременных приёмов на один интервал кресла", async () => {
		const startsAt = futureIso(2, "11:00");
		const endsAt = futureIso(2, "12:00");

		// 5 одновременных запросов от разных администраторов
		const concurrentCrm = Array.from({ length: 5 }, (_, i) =>
			app.inject({
				method: "POST",
				url: "/api/appointments",
				headers: orgHeaders(true),
				payload: {
					patientId: PATIENT_PRIMARY_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt,
					endsAt,
					reason: `Приём админа ${i + 1}`,
				},
			}),
		);

		const responses = await Promise.all(concurrentCrm);

		const success = responses.filter((r) => r.statusCode === 201);
		const conflicts = responses.filter((r) => r.statusCode === 409);

		console.log(
			`[CRM SCHEDULE RACE]: Успехов: ${success.length}, Конфликтов: ${conflicts.length}`,
		);

		assert.strictEqual(
			success.length,
			1,
			"Ровно один администратор успел занять кресло (HTTP 201 Created)",
		);
		assert.strictEqual(
			conflicts.length,
			4,
			"Остальные 4 запроса отклонены блокировкой кресла GiST / FOR UPDATE (HTTP 409 Conflict)",
		);

		const inDb = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.chairId, CHAIR_ID),
						eq(appointments.startsAt, new Date(startsAt)),
					),
				),
		);

		assert.strictEqual(
			inDb.length,
			1,
			"В PostgreSQL ровно 1 запись на этот интервал кресла",
		);
		console.log(
			"[ВЕКТОР 11.2 ОТБИТ]: Встречная гонка администраторов в CRM отбита: 1 x 201, 4 x 409, 0 задвоений.",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.3: ОБХОД ЧЕРНОГО СПИСКА: НОВЫЙ ТЕЛЕФОН + ОПЕЧАТКА В ФИО
	// =========================================================================
	test("ВЕКТОР 11.3 [BLACKLIST EVASION]: Новый номер телефона + опечатка в ФИО блокируется кодом 403", async () => {
		// В черном списке: "Хулиганов Хам Хамович"
		// Атакующий покупает новую SIM: "+7 (999) 777-11-22" и пишет имя с опечаткой: "Хулиганов Хам Хамовичь" (лишний 'ь')
		const response = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ID,
				startsAt: futureIso(2, "14:00"),
				endsAt: futureIso(2, "14:30"),
				patientName: "Хулиганов Хам Хамовичь",
				patientPhone: "+7 (999) 777-11-22",
			},
		});

		console.log(
			`[BLACKLIST EVASION TYPO]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			403,
			"Попытка обхода черного списка через опечатку и новый телефон должна быть отбита с кодом 403",
		);

		const parsed = JSON.parse(response.payload);
		assert.strictEqual(parsed.error, "BookingBlocked");

		// Проверка БД: карточка для атакующего не должна быть создана
		const checkPatient = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						eq(patients.phone, "+7 (999) 777-11-22"),
					),
				),
		);
		assert.strictEqual(
			checkPatient.length,
			0,
			"В базе данных не создана карточка для заблокированного лица",
		);

		console.log(
			"[ВЕКТОР 11.3 ОТБИТ]: Обход черного списка через опечатку отбит (403 BookingBlocked, 0 строк в patients).",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.4: ОБХОД ЧЕРНОГО СПИСКА: СМЕНА РЕГИСТРА И ЛАТИНСКИЕ ГОМОГЛИФЫ
	// =========================================================================
	test("ВЕКТОР 11.4 [HOMOGLYPH EVASION]: Латинские гомоглифы ('X' вместо 'Х') блокируются кодом 403", async () => {
		// Атакующий шлет латинские 'X': "Xулиганов Xам Хамович" и новый телефон
		const response = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ID,
				startsAt: futureIso(2, "15:00"),
				endsAt: futureIso(2, "15:30"),
				patientName: "Xулиганов Xам Хамович",
				patientPhone: "+7 (999) 888-22-33",
			},
		});

		console.log(
			`[BLACKLIST HOMOGLYPH]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			403,
			"Латинские гомоглифы в имени черносписочника должны блокироваться кодом 403",
		);

		const parsed = JSON.parse(response.payload);
		assert.strictEqual(parsed.error, "BookingBlocked");
		console.log(
			"[ВЕКТОР 11.4 ОТБИТ]: Атака латинскими гомоглифами нейтрализована на 100% (403 BookingBlocked).",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.5: ОБХОД АРХИВА: НОВЫЙ ТЕЛЕФОН И ПЕРЕСТАНОВКА СЛОВ В ИМЕНИ
	// =========================================================================
	test("ВЕКТОР 11.5 [ARCHIVED EVASION]: Архивный пациент с новым номером телефона и перестановкой слов", async () => {
		// В архиве: "Архивов Петр Петрович"
		// Атакующий отправляет: "Петр Петрович Архивов" с новым номером "+7 (999) 555-44-33"
		const response = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_ID}/book`,
			payload: {
				doctorId: DOCTOR_ID,
				startsAt: futureIso(2, "16:00"),
				endsAt: futureIso(2, "16:30"),
				patientName: "Петр Петрович Архивов",
				patientPhone: "+7 (999) 555-44-33",
			},
		});

		console.log(
			`[ARCHIVE EVASION]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			403,
			"Запись архивного лица под новым телефоном должна быть отклонена с кодом 403",
		);

		const parsed = JSON.parse(response.payload);
		assert.strictEqual(parsed.error, "PatientArchived");

		const checkPatient = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						eq(patients.phone, "+7 (999) 555-44-33"),
					),
				),
		);
		assert.strictEqual(
			checkPatient.length,
			0,
			"В базе данных не создана карточка-клон для архивного лица",
		);

		console.log(
			"[ВЕКТОР 11.5 ОТБИТ]: Попытка воскрешения архивной карты через новый телефон отбита (403 PatientArchived).",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.6: СЛИЯНИЕ КАРТ С КОНФЛИКТАМИ ЗУБОВ И СОХРАНЕНИЕМ ИСТОРИИ
	// =========================================================================
	test("ВЕКТОР 11.6 [DENTAL HISTORY & STATE MERGE]: Слияние карт сохраняет канонический статус и всю историю", async () => {
		// Primary: зуб 46 (Implant), зуб 11 (Healthy)
		// Duplicate: зуб 46 (Extracted), зуб 11 (Caries), зуб 24 (Filled)
		// История: 1 запись Primary + 1 запись Duplicate по зубу 46

		const mergeResponse = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: PATIENT_PRIMARY_ID,
				duplicatePatientId: PATIENT_DUPLICATE_ID,
			},
		});

		console.log(
			`[DENTAL MERGE RESPONSE]: Статус: ${mergeResponse.statusCode}, Тело: ${mergeResponse.payload}`,
		);

		assert.strictEqual(
			mergeResponse.statusCode,
			200,
			"Слияние карт должно пройти успешно (200 OK)",
		);

		// Проверяем tooth_states для Primary:
		const primaryStates = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_PRIMARY_ID),
					),
				),
		);

		console.log(
			`[PRIMARY TOOTH STATES AFTER MERGE]: ${JSON.stringify(
				primaryStates.map((s) => ({
					tooth: s.toothNumber,
					state: s.state,
					notes: s.notes,
				})),
			)}`,
		);

		// Должно быть ровно 3 зуба: 11, 24, 46
		assert.strictEqual(
			primaryStates.length,
			3,
			"В объединенной карте должно быть ровно 3 зуба",
		);

		const tooth46 = primaryStates.find((s) => s.toothNumber === 46);
		const tooth11 = primaryStates.find((s) => s.toothNumber === 11);
		const tooth24 = primaryStates.find((s) => s.toothNumber === 24);

		assert.ok(tooth46, "Зуб 46 присутствует");
		assert.strictEqual(
			tooth46.state,
			"Implant",
			"Канонический статус Primary (Implant) победил устаревший статус Duplicate (Extracted)",
		);

		assert.ok(tooth11, "Зуб 11 присутствует");
		assert.strictEqual(
			tooth11.state,
			"Healthy",
			"Канонический статус Primary (Healthy) сохранен",
		);

		assert.ok(tooth24, "Уникальный зуб Duplicate (24) перенесен");
		assert.strictEqual(tooth24.state, "Filled");

		// Проверяем, что в tooth_states для Duplicate осталось 0 строк
		const dupStates = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_DUPLICATE_ID),
					),
				),
		);
		assert.strictEqual(
			dupStates.length,
			0,
			"У дубликата не осталось записей в tooth_states",
		);

		// Проверяем tooth_state_history:
		const historyRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, ORG_ID),
						eq(toothStateHistory.patientId, PATIENT_PRIMARY_ID),
					),
				)
				.orderBy(desc(toothStateHistory.changedAt)),
		);

		console.log(
			`[PRIMARY TOOTH HISTORY AFTER MERGE]: ${JSON.stringify(
				historyRows.map((h) => ({
					tooth: h.toothNumber,
					prev: h.previousState,
					new: h.newState,
					reason: h.reason,
					changedAt: h.changedAt,
				})),
			)}`,
		);

		assert.strictEqual(
			historyRows.length,
			2,
			"Обе исторические записи по зубу 46 сохранены в анамнезе Primary",
		);

		console.log(
			"[ВЕКТОР 11.6 ОТБИТ]: Целостность одонтограммы доказана: 1 строка на зуб, канонический статус сохранен, история 100% сохранена.",
		);
	});

	// =========================================================================
	// ВЕКТОР 11.7: FORCE RLS И ЗАЩИТА ОТ ПОДМЕНЫ x-organization-id
	// =========================================================================
	test("ВЕКТОР 11.7 [FORCE RLS & SPOOF GUARD]: 401 без токена, изоляция чужой клиники и FORCE RLS", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/appointments" },
			{
				method: "POST" as const,
				url: "/api/appointments",
				payload: {
					patientId: PATIENT_PRIMARY_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: futureIso(4, "10:00"),
					endsAt: futureIso(4, "10:30"),
					reason: "Попытка без токена",
				},
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: {
					primaryPatientId: PATIENT_PRIMARY_ID,
					duplicatePatientId: PATIENT_DUPLICATE_ID,
				},
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					"content-type": "application/json",
					...(req.method === "POST" ? { "idempotency-key": generateUuidV7() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const foreignAppointments = await app.inject({
			method: "GET",
			url: "/api/appointments",
			headers: alienHeaders(false, ORG_ID),
		});
		assert.equal(foreignAppointments.statusCode, 200, foreignAppointments.body);
		const foreignApptBody = foreignAppointments.json() as {
			appointments: Array<{ id: string }>;
		};
		assert.equal(foreignApptBody.appointments.length, 0);

		const foreignDuplicates = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: alienHeaders(false, ORG_ID),
		});
		assert.equal(foreignDuplicates.statusCode, 200, foreignDuplicates.body);
		const foreignDupBody = foreignDuplicates.json() as {
			candidates: Array<{ leftPatientId: string; rightPatientId: string }>;
			dismissedPairs: number;
		};
		assert.equal(foreignDupBody.candidates.length, 0);
		assert.equal(foreignDupBody.dismissedPairs, 0);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: alienHeaders(true, ORG_ID),
			payload: {
				primaryPatientId: PATIENT_PRIMARY_ID,
				duplicatePatientId: PATIENT_DUPLICATE_ID,
			},
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		const foreignMergeBody = foreignMerge.json() as { message: string };
		assert.ok(foreignMergeBody.message.includes("не найдена"), foreignMerge.body);

		const tables = [
			"organizations",
			"clinics",
			"chairs",
			"users",
			"patients",
			"patient_archive_reasons_and_blacklists",
			"tooth_states",
			"tooth_state_history",
			"appointments",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ALIEN_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: toothStates.id }).from(toothStates).where(eq(toothStates.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: toothStateHistory.id }).from(toothStateHistory).where(eq(toothStateHistory.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length, 1);
				assert.ok((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length >= 1);
				assert.equal((await tx.select({ id: toothStates.id }).from(toothStates).where(eq(toothStates.organizationId, ORG_ID))).length, 3);
				assert.equal((await tx.select({ id: toothStateHistory.id }).from(toothStateHistory).where(eq(toothStateHistory.organizationId, ORG_ID))).length, 2);
				assert.ok((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length >= 2);
			},
		);
	});
});
