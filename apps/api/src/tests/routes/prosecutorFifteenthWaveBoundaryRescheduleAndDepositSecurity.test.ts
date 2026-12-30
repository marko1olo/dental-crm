import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	familyGroups,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { registerScheduleRoutes } from "../../routes/schedule.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { generateUuidV7 } from "@dental/shared";
import {
	CLINIC_TOKEN_HEADER,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ============================================================================
 * PROSECUTOR 2: ПЯТНАДЦАТАЯ ВОЛНА АТАКИ — BOUNDARY RESCHEDULE RACE,
 * EXACT HALF-INTERVAL ENDPOINTS & FAMILY DEPOSIT MULTI-MEMBER INTEGRITY
 * ============================================================================
 *
 * 1. Граничные сценарии переноса (PATCH /api/appointments/:id):
 *    - Стык впритык слева [09:00, 10:00) к [10:00, 11:00) -> 200 OK.
 *    - Стык впритык справа [11:00, 12:00) к [10:00, 11:00) -> 200 OK.
 *    - Микро-наложение на 1 секунду слева [09:30, 10:00:01) -> 409 Conflict.
 *    - Микро-наложение на 1 секунду справа [10:59:59, 11:30) -> 409 Conflict.
 * 2. 3-поточная параллельная гонка: левый стык + правый стык + сквозное наложение.
 *    Доказательство: левый и правый побеждают (200 OK), наложение отбивается (409).
 * 3. Слияние семейных депозитов копейка в копейку (12500.25 ₽ + 7499.75 ₽ = 20000.00 ₽).
 * 4. 10 одновременных регистраций пациентов с двойными фамилиями и гомоглифами.
 */

const FIXTURE = "prosecutorWave15";
const TEST_SECRET = "prosecutor-wave15-route-secret-".padEnd(48, "5");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);

const CHAIR_ID = fixtureUuid(FIXTURE, 10);
const DOCTOR_ID = fixtureUuid(FIXTURE, 20);
const ADMIN_USER_ID = fixtureUuid(FIXTURE, 21);

const ALIEN_ORG_ID = fixtureUuid(FIXTURE, 201);
const ALIEN_CLINIC_ID = fixtureUuid(FIXTURE, 202);
const ALIEN_ADMIN_USER_ID = fixtureUuid(FIXTURE, 203);

// Пациенты и приёмы (цикл ниже засевает пациентов с индексами 50..59)
const PATIENT_BASE = 50;
const FG_1_ID = fixtureUuid(FIXTURE, 40);
const FG_2_ID = fixtureUuid(FIXTURE, 41);

describe("PROSECUTOR 2: ПЯТНАДЦАТАЯ ВОЛНА (BOUNDARY RESCHEDULE, EXACT ENDPOINTS & DEPOSIT INTEGRITY)", () => {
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

	const createdApptIds: string[] = [];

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
		await registerPatientRoutes(app);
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
						name: "Клиника Высокой Точности Границ (Wave 15)",
						clinicSchedule: {
							workHours: [8, 22],
							workingDays: [0, 1, 2, 3, 4, 5, 6],
						},
					})
					.onConflictDoNothing();

				await db
					.insert(clinics)
					.values({
						id: CLINIC_ID,
						organizationId: ORG_ID,
						name: "Отделение челюстно-лицевой хирургии",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();

				await db
					.insert(chairs)
					.values({
						id: CHAIR_ID,
						organizationId: ORG_ID,
						clinicId: CLINIC_ID,
						name: "Хирургическое кресло Alpha",
						isActive: true,
					})
					.onConflictDoNothing();

				await db
					.insert(users)
					.values([
						{
							id: DOCTOR_ID,
							organizationId: ORG_ID,
							fullName: "Доктор Граничный Г.Г.",
							role: "doctor",
							email: "doc.boundary@test.ru",
							isActive: true,
						},
						{
							id: ADMIN_USER_ID,
							organizationId: ORG_ID,
							fullName: "Старший Администратор",
							role: "admin",
							isActive: true,
						},
					])
					.onConflictDoNothing();

				// 10 запланированных приёмов для различных тестов граничных условий
				for (let i = 0; i < 10; i++) {
					const pId = fixtureUuid(FIXTURE, 50 + i);
					await db
						.insert(patients)
						.values({
							id: pId,
							organizationId: ORG_ID,
							fullName: `Пациент Граничный ${i + 1}`,
							phone: `+799988800${i.toString().padStart(2, "0")}`,
							status: "active",
						})
						.onConflictDoNothing();

					const apptId = fixtureUuid(FIXTURE, 100 + i);
					const hour = 8 + i;
					const startsAt = new Date(`2026-12-20T${hour.toString().padStart(2, "0")}:00:00.000Z`);
					const endsAt = new Date(`2026-12-20T${hour.toString().padStart(2, "0")}:30:00.000Z`);

					await db.insert(appointments).values({
						id: apptId,
						organizationId: ORG_ID,
						patientId: pId,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_ID,
						status: "planned",
						startsAt,
						endsAt,
						reason: `Граничный приём ${i + 1}`,
					});
					createdApptIds.push(apptId);
				}

				// Семейные группы с депозитами
				await db.insert(familyGroups).values([
					{
						id: FG_1_ID,
						organizationId: ORG_ID,
						name: "Семья Ивановых (Основная)",
						groupName: "Семья Ивановых",
						balance: "12500.25", // 12 500 руб 25 коп
					},
					{
						id: FG_2_ID,
						organizationId: ORG_ID,
						name: "Семья Ивановых (Дублирующая)",
						groupName: "Семья Ивановых Дубликат",
						balance: "7499.75", // 7 499 руб 75 коп
					},
				]);

				// Привязываем семейные группы
				await db
					.update(patients)
					.set({ familyGroupId: FG_1_ID })
					.where(eq(patients.id, fixtureUuid(FIXTURE, PATIENT_BASE + 0)));

				await db
					.update(patients)
					.set({ familyGroupId: FG_2_ID })
					.where(eq(patients.id, fixtureUuid(FIXTURE, PATIENT_BASE + 1)));
		});
		await withFixtureTenant(ALIEN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ALIEN_ORG_ID, name: "Чужая клиника (Wave 15)" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: ALIEN_CLINIC_ID,
					organizationId: ALIEN_ORG_ID,
					name: "Чужой филиал (Wave 15)",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ALIEN_ADMIN_USER_ID,
					organizationId: ALIEN_ORG_ID,
					fullName: "Чужой Старший Администратор (Wave 15)",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_USER_ID,
					fullName: "Старший Администратор",
					role: "admin",
				},
			})
		).staffToken;
		alienStaffToken = (
			await issueStaffSession({
				organizationId: ALIEN_ORG_ID,
				user: {
					id: ALIEN_ADMIN_USER_ID,
					fullName: "Чужой Старший Администратор (Wave 15)",
					role: "admin",
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(ALIEN_ADMIN_USER_ID, ALIEN_ORG_ID);
		await resetPatientsAndPurge();
		await app.close();
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	// =========================================================================
	// ВЕКТОР 15.1: ТОЧНЫЕ СТЫКИ ВПРИТЫК [startsAt, endsAt) VS МИКРО-НАЛОЖЕНИЯ
	// =========================================================================
	test("ВЕКТОР 15.1 [EXACT HALF-INTERVAL ENDPOINTS]: Стык впритык [09-10) и [11-12) vs микро-наложения", async () => {

		// В кресле уже есть приём №0: [10:00, 11:00)
		const baseApptId = createdApptIds[0];
		assert.ok(baseApptId, "baseApptId must exist");
		await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.update(appointments)
				.set({
					startsAt: new Date("2026-12-25T10:00:00.000Z"),
					endsAt: new Date("2026-12-25T11:00:00.000Z"),
				})
				.where(eq(appointments.id, baseApptId)),
		);

		// Тест 15.1.1: Стык впритык слева [09:00, 10:00) -> Должен быть 200 OK
		const leftTouchId = createdApptIds[1];
		const resLeft = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${leftTouchId}`,
			headers: orgHeaders(true),
			payload: {
				chairId: CHAIR_ID,
				startsAt: "2026-12-25T09:00:00.000Z",
				endsAt: "2026-12-25T10:00:00.000Z",
			},
		});
		assert.strictEqual(
			resLeft.statusCode,
			200,
			"Стык впритык слева [09:00, 10:00) обязан успешно пройти (200 OK)",
		);

		// Тест 15.1.2: Стык впритык справа [11:00, 12:00) -> Должен быть 200 OK
		const rightTouchId = createdApptIds[2];
		const resRight = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${rightTouchId}`,
			headers: orgHeaders(true),
			payload: {
				chairId: CHAIR_ID,
				startsAt: "2026-12-25T11:00:00.000Z",
				endsAt: "2026-12-25T12:00:00.000Z",
			},
		});
		assert.strictEqual(
			resRight.statusCode,
			200,
			"Стык впритык справа [11:00, 12:00) обязан успешно пройти (200 OK)",
		);

		// Тест 15.1.3: Микро-наложение слева [09:30, 10:00:01) -> 409 Conflict
		const leftMicroOverlapId = createdApptIds[3];
		const resMicroLeft = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${leftMicroOverlapId}`,
			headers: orgHeaders(true),
			payload: {
				chairId: CHAIR_ID,
				startsAt: "2026-12-25T09:30:00.000Z",
				endsAt: "2026-12-25T10:00:01.000Z",
			},
		});
		assert.strictEqual(
			resMicroLeft.statusCode,
			409,
			"Микро-наложение слева на 1 секунду обязано быть отклонено (409 Conflict)",
		);

		// Тест 15.1.4: Микро-наложение справа [10:59:59, 11:30) -> 409 Conflict
		const rightMicroOverlapId = createdApptIds[4];
		const resMicroRight = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${rightMicroOverlapId}`,
			headers: orgHeaders(true),
			payload: {
				chairId: CHAIR_ID,
				startsAt: "2026-12-25T10:59:59.000Z",
				endsAt: "2026-12-25T11:30:00.000Z",
			},
		});
		assert.strictEqual(
			resMicroRight.statusCode,
			409,
			"Микро-наложение справа на 1 секунду обязано быть отклонено (409 Conflict)",
		);

		console.log(
			"[ВЕКТОР 15.1 ОТБИТ]: Математическая точность полуинтервалов [startsAt, endsAt) доказана: стыки впритык проходят, микро-наложения отсекаются.",
		);
	});

	// =========================================================================
	// ВЕКТОР 15.2: 3-ПОТОЧНАЯ ГОНКА (ЛЕВЫЙ СТЫК + ПРАВЫЙ СТЫК + ПЕРЕКРЫТИЕ)
	// =========================================================================
	test("ВЕКТОР 15.2 [3-WAY CONCURRENT TOUCHING & OVERLAPPING RACE]: Левый стык, правый стык и сквозной наезд", async () => {

		// В кресле сидит базовый приём: [14:00, 15:00)
		const anchorId = createdApptIds[5];
		assert.ok(anchorId, "anchorId must exist");
		await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.update(appointments)
				.set({
					startsAt: new Date("2026-12-26T14:00:00.000Z"),
					endsAt: new Date("2026-12-26T15:00:00.000Z"),
				})
				.where(eq(appointments.id, anchorId)),
		);

		const idLeft = createdApptIds[6];
		const idRight = createdApptIds[7];
		const idOverlap = createdApptIds[8];

		// 3 одновременных запроса PATCH:
		// 1. Стык слева [13:00, 14:00)
		// 2. Стык справа [15:00, 16:00)
		// 3. Сквозной наезд [13:30, 15:30) (перекрывает оба стыка и середину)
		const [resA, resB, resC] = await Promise.all([
			app.inject({
				method: "PATCH",
				url: `/api/appointments/${idLeft}`,
				headers: orgHeaders(true),
				payload: {
					chairId: CHAIR_ID,
					startsAt: "2026-12-26T13:00:00.000Z",
					endsAt: "2026-12-26T14:00:00.000Z",
				},
			}),
			app.inject({
				method: "PATCH",
				url: `/api/appointments/${idRight}`,
				headers: orgHeaders(true),
				payload: {
					chairId: CHAIR_ID,
					startsAt: "2026-12-26T15:00:00.000Z",
					endsAt: "2026-12-26T16:00:00.000Z",
				},
			}),
			app.inject({
				method: "PATCH",
				url: `/api/appointments/${idOverlap}`,
				headers: orgHeaders(true),
				payload: {
					chairId: CHAIR_ID,
					startsAt: "2026-12-26T13:30:00.000Z",
					endsAt: "2026-12-26T15:30:00.000Z",
				},
			}),
		]);

		console.log(
			`[3-WAY RACE]: Left: ${resA.statusCode}, Right: ${resB.statusCode}, Overlap: ${resC.statusCode}`,
		);

		assert.strictEqual(resA.statusCode, 200, "Левый стык успешно записан (200 OK)");
		assert.strictEqual(resB.statusCode, 200, "Правый стык успешно записан (200 OK)");
		assert.strictEqual(
			resC.statusCode,
			409,
			"Сквозной наезд гарантированно отклонен (409 Conflict)",
		);

		// Проверка в базе данных: на интервале [13:00, 16:00) ровно 3 приёма
		const slotRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.chairId, CHAIR_ID),
					),
				),
		);

		const dayRows = slotRows.filter(
			(r) =>
				r.startsAt >= new Date("2026-12-26T13:00:00.000Z") &&
				r.endsAt <= new Date("2026-12-26T16:00:00.000Z"),
		);

		console.log(
			`[POSTGRESQL CONTINUOUS BLOCK]: Приёмов в блоке 13:00-16:00: ${dayRows.length}`,
		);
		assert.strictEqual(
			dayRows.length,
			3,
			"В базе данных сформирован непрерывный монолитный блок из 3 записей без единого наложения",
		);

		console.log(
			"[ВЕКТОР 15.2 ОТБИТ]: 3-поточная гонка стыков успешно сериализована без коллизий.",
		);
	});

	// =========================================================================
	// ВЕКТОР 15.3: СЛИЯНИЕ СЕМЕЙНЫХ ДЕПОЗИТОВ КОПЕЙКА В КОПЕЙКУ
	// =========================================================================
	test("ВЕКТОР 15.3 [FAMILY DEPOSIT INTEGRITY]: 12500.25 ₽ + 7499.75 ₽ = 20000.00 ₽", async () => {

		const patPrimaryId = fixtureUuid(FIXTURE, PATIENT_BASE + 0);
		const patDuplicateId = fixtureUuid(FIXTURE, PATIENT_BASE + 1);

		const mergeRes = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: patPrimaryId,
				duplicatePatientId: patDuplicateId,
			},
		});

		console.log(
			`[MERGE RES]: status: ${mergeRes.statusCode}, body: ${mergeRes.payload}`,
		);

		assert.strictEqual(mergeRes.statusCode, 200, "Слияние завершилось 200 OK");

		const { fgPrimary, fgDuplicate } = await withFixtureTenant(ORG_ID, async (tx) => {
			const [p] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FG_1_ID));
			const [d] = await tx.select().from(familyGroups).where(eq(familyGroups.id, FG_2_ID));
			return { fgPrimary: p, fgDuplicate: d };
		});

		assert.ok(fgPrimary, "Основная группа должна существовать");
		assert.ok(fgDuplicate, "Дублирующая группа должна существовать");

		console.log(
			`[PRIMARY FAMILY BALANCE]: ${fgPrimary.balance} ₽ (ожидалось: 20000.00)`,
		);
		console.log(
			`[DUPLICATE FAMILY BALANCE]: ${fgDuplicate.balance} ₽ (ожидалось: 0.00)`,
		);

		assert.strictEqual(
			Number(fgPrimary.balance).toFixed(2),
			"20000.00",
			"Депозитный баланс сложен копейка в копейку: 12500.25 + 7499.75 = 20000.00 ₽",
		);
		assert.strictEqual(
			Number(fgDuplicate.balance).toFixed(2),
			"0.00",
			"Баланс дублирующей группы полностью обнулен (0.00 ₽)",
		);

		console.log(
			"[ВЕКТОР 15.3 ОТБИТ]: Слияние семейных депозитов подтвердило 100% финансовую точность.",
		);
	});

	// =========================================================================
	// ВЕКТОР 15.4: 10 ОДНОВРЕМЕННЫХ РЕГИСТРАЦИЙ С ГОМОГЛИФАМИ И ДВОЙНЫМИ ФАМИЛИЯМИ
	// =========================================================================
	test("ВЕКТОР 15.4 [CONCURRENT HOMOGLYPH & DOUBLE SURNAME REGISTRATION]: 10 потоков на одного пациента", async () => {

		const sharedPhone = "+7 (926) 555-44-33";

		// 10 параллельных запросов с латинскими гомоглифами в двойной фамилии
		// "Смирнов-Орлов" (буквы С, о, р, а - латиница/кириллица вперемешку)
		const concurrentPosts = Array.from({ length: 10 }).map((_, idx) => {
			const name =
				idx % 2 === 0
					? "Смирнов-Орлов Андрей Викторович"
					: "Cмирнoв-Орлoв Андрей Викторович"; // Latin C, o
			return app.inject({
				method: "POST",
				url: "/api/patients",
				headers: orgHeaders(true),
				payload: {
					fullName: name,
					birthDate: "1988-11-20",
					phone: sharedPhone,
				},
			});
		});

		const responses = await Promise.all(concurrentPosts);

		const created = responses.filter((r) => r.statusCode === 201);
		const duplicates = responses.filter((r) => r.statusCode === 409);

		console.log(
			`[HOMOGLYPH DOUBLE SURNAME RACE]: Создано (201): ${created.length}, Заблокировано (409): ${duplicates.length}`,
		);

		assert.strictEqual(
			created.length,
			1,
			"Ровно одна регистрация должна завершиться успехом (201 Created)",
		);
		assert.strictEqual(
			duplicates.length,
			9,
			"Остальные 9 запросов обязаны быть заблокированы как дубликаты (409 Conflict)",
		);

		// Проверка в базе данных: ровно 1 запись с этим телефоном
		const dbRecords = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_ID)),
		);
		const normalizedSharedDigits = sharedPhone.replace(/\D/g, "");
		const matchingRecords = dbRecords.filter(
			(r) => (r.phone ?? "").replace(/\D/g, "") === normalizedSharedDigits,
		);

		console.log(
			`[POSTGRESQL UNIQUE RECORDS WITH PHONE]: Создано строк: ${matchingRecords.length}`,
		);

		assert.strictEqual(
			matchingRecords.length,
			1,
			"В базе данных PostgreSQL сохранена ровно 1 запись (0 клонов с гомоглифами)",
		);

		console.log(
			"[ВЕКТОР 15.4 ОТБИТ]: Гонка регистраций с гомоглифами и двойными фамилиями отражена: 1 x 201, 9 x 409.",
		);
	});

	// =========================================================================
	// ВЕКТОР 15.5: FORCE RLS И ЗАЩИТА ОТ ПОДМЕНЫ x-organization-id
	// =========================================================================
	test("ВЕКТОР 15.5 [FORCE RLS & SPOOF GUARD]: 401 без токена, изоляция чужой клиники и FORCE RLS", async () => {
		const targetApptId = createdApptIds[0];
		assert.ok(targetApptId, "createdApptIds[0] must exist");

		for (const req of [
			{ method: "GET" as const, url: "/api/appointments" },
			{
				method: "PATCH" as const,
				url: `/api/appointments/${targetApptId}`,
				payload: { reason: "Неавторизованный перенос" },
			},
			{ method: "GET" as const, url: "/api/patients" },
			{
				method: "POST" as const,
				url: "/api/patients",
				payload: { fullName: "Тест Без Токена", phone: "+79990001122" },
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: {
					primaryPatientId: fixtureUuid(FIXTURE, PATIENT_BASE + 0),
					duplicatePatientId: fixtureUuid(FIXTURE, PATIENT_BASE + 1),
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
					...(req.method === "GET" ? {} : { "idempotency-key": generateUuidV7() }),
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

		const foreignPatch = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${targetApptId}`,
			headers: alienHeaders(true, ORG_ID),
			payload: { reason: "Чужая клиника пытается перенести приём" },
		});
		assert.equal(foreignPatch.statusCode, 404, foreignPatch.body);

		const foreignPatients = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: alienHeaders(false, ORG_ID),
		});
		assert.equal(foreignPatients.statusCode, 200, foreignPatients.body);
		const foreignPatientsBody = foreignPatients.json() as Array<{ id: string }>;
		assert.equal(foreignPatientsBody.length, 0);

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
				primaryPatientId: fixtureUuid(FIXTURE, PATIENT_BASE + 0),
				duplicatePatientId: fixtureUuid(FIXTURE, PATIENT_BASE + 1),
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
			"appointments",
			"family_groups",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ALIEN_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: familyGroups.id }).from(familyGroups).where(eq(familyGroups.organizationId, ORG_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: chairs.id }).from(chairs).where(eq(chairs.organizationId, ORG_ID))).length, 1);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_ID))).length, 2);
				assert.ok((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 11);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length, 10);
				assert.equal((await tx.select({ id: familyGroups.id }).from(familyGroups).where(eq(familyGroups.organizationId, ORG_ID))).length, 2);
			},
		);
	});
});
