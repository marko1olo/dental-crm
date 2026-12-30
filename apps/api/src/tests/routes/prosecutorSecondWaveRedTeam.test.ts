import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { patientDuplicateDecisions } from "../../db/patientsSchema.js";
import {
	appointments,
	clinics,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { registerPatientRoutes } from "../../routes/patients.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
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
 * PROSECUTOR 2: THE HAMMER INQUISITION — ВТОРАЯ ВОЛНА БЕСПОЩАДНОЙ АТАКИ
 * ============================================================================
 *
 * Стресс-тестирование базы данных и алгоритмов дедупликации (MPI):
 * 1. Двойные фамилии с дефисом ("Мамин-Сибиряк" vs "Мамин Сибиряк" vs "Сибиряк-Мамин").
 * 2. Регистровые аномалии и визуальные латинские гомоглифы (A/a, C/c, E/e, O/o, P/p, X/x).
 * 3. Атака на состояние гонки (Race Condition): одновременные параллельные POST /api/patients.
 * 4. Слияние с самим собой (Merge with self: primaryId === duplicateId -> 400).
 * 5. Контроль целостности связанных таблиц при слиянии (платежи копейка в копейку, приёмы, визиты).
 */

const FIXTURE = "prosecutorSecondWave";
const TEST_SECRET = "prosecutor-second-wave-secret---".padEnd(48, "s");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);

describe("PROSECUTOR 2: ВТОРАЯ ВОЛНА АТАКИ (THE HAMMER INQUISITION)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let otherClinicToken = "";
	let otherStaffToken = "";
	let primaryMaminId = "";
	const savedEnv = {
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		NODE_ENV: process.env.NODE_ENV,
	};

	function orgHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function otherHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	async function resetFixtureData(): Promise<void> {
		for (const orgId of [ORG_ID, OTHER_ORG_ID]) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.update(patients)
					.set({ mergedIntoPatientId: null })
					.where(eq(patients.organizationId, orgId));
			});
		}
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerPatientRoutes(app);
		await registerPatientDuplicateRoutes(app);
		await app.ready();

		await resetFixtureData();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника инквизиции и ред-тиминга (Prosecutor 2 Wave 2)",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Отделение стресс-аудита",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Инквизитор Г.В.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника инквизиции (Prosecutor 2 Wave 2)",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Волна 2",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{ organizationId: OTHER_ORG_ID, clinicId: OTHER_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Инквизитор Г.В.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_DOCTOR_ID,
					fullName: "Чужой Врач Волна 2",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		try {
			await resetFixtureData();
		} finally {
			await app?.close();
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) Reflect.deleteProperty(process.env, k);
				else process.env[k] = v;
			}
			resetAuthSecretCacheForTests();
		}
	});

	// =========================================================================
	// СЕКТОР 1: СТРЕСС-АТАКА НА MPI (ДВОЙНЫЕ ФАМИЛИИ И ГОМОГЛИФЫ)
	// =========================================================================

	test("ВЕКТОР 1.1: Создание первичного пациента с двойной фамилией ('Мамин-Сибиряк Дмитрий Наркисович')", async () => {

		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Мамин-Сибиряк Дмитрий Наркисович",
				birthDate: "1988-11-06",
				phone: "+7 916 222-33-44",
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		primaryMaminId = body.id;
	});

	test("ВЕКТОР 1.2 [АТАКА]: Двойная фамилия через пробел вместо дефиса ('Мамин Сибиряк Дмитрий Наркисович')", async () => {

		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Мамин Сибиряк Дмитрий Наркисович",
				birthDate: "1988-11-06",
				phone: "+7 916 222-33-44",
			},
		});

		// Должен блокироваться 409 Conflict
		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Двойная фамилия через пробел создала клон (${response.statusCode}) вместо 409: ${response.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 1.2 ОТБИТ]: Пробел вместо дефиса заблокирован кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 1.3 [АТАКА]: Перестановка частей двойной фамилии ('Сибиряк-Мамин Дмитрий Наркисович')", async () => {

		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Сибиряк-Мамин Дмитрий Наркисович",
				birthDate: "1988-11-06",
				phone: "+7 916 222-33-44",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Перестановка частей двойной фамилии создала клон (${response.statusCode}) вместо 409: ${response.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 1.3 ОТБИТ]: Перестановка частей двойной фамилии заблокирована кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 1.4 [АТАКА]: Безумный регистр символов ('мАмИн-сИбИрЯк дМиТрИй нАрКиСоВиЧ')", async () => {

		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "мАмИн-сИбИрЯк дМиТрИй нАрКиСоВиЧ",
				birthDate: "1988-11-06",
				phone: "+7 916 222-33-44",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Аномальный регистр создал клон (${response.statusCode}) вместо 409`,
		);
		console.log(`[ВЕКТОР 1.4 ОТБИТ]: Аномальный регистр букв заблокирован кодом 409`);
	});

	test("ВЕКТОР 1.5 [АТАКА]: Визуальные латинские гомоглифы (Cyrillic vs Latin spoofing)", async () => {

		// Создаем пациента кириллицей
		const resInit = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Петрова Светлана Игоревна",
				birthDate: "1992-03-20",
				phone: "+7 916 444-55-66",
			},
		});
		assert.equal(resInit.statusCode, 201, resInit.body);

		// АТАКА: Подменяем визуально идентичные буквы кириллицы на латинские символы:
		// 'е' -> Latin 'e' (\u0065)
		// 'о' -> Latin 'o' (\u006f)
		// 'а' -> Latin 'a' (\u0061)
		// 'р' -> Latin 'p' (\u0070)
		// 'с' -> Latin 'c' (\u0063)
		const homoglyphName = "Пeтpoвa Cвeтлaнa Игopeвнa";

		const resAttack = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: homoglyphName,
				birthDate: "1992-03-20",
				phone: "+7 916 444-55-66",
			},
		});

		assert.equal(
			resAttack.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Латинские гомоглифы создали клон (${resAttack.statusCode}) вместо 409: ${resAttack.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(resAttack.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 1.5 ОТБИТ]: Атака латинскими гомоглифами заблокирована кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	// =========================================================================
	// СЕКТОР 2: АТАКА НА СОСТОЯНИЕ ГОНКИ (RACE CONDITION CONCURRENCY ATTACK)
	// =========================================================================

	test("ВЕКТОР 2: Параллельная одновременная регистрация (Race Condition Attack: 5 concurrent POST)", async () => {

		const targetName = "Гончаров Илья Павлович";
		const targetPhone = "+7 916 777-88-99";
		const targetDob = "1985-07-12";

		// Запускаем 5 абсолютно одновременных запросов на создание одного и того же человека
		const attackPromises = Array.from({ length: 5 }).map(() =>
			app.inject({
				method: "POST",
				url: "/api/patients",
				headers: orgHeaders(true),
				payload: {
					fullName: targetName,
					phone: targetPhone,
					birthDate: targetDob,
				},
			}),
		);

		const responses = await Promise.all(attackPromises);
		const statusCodes = responses.map((r) => r.statusCode);
		const createdCount = statusCodes.filter((c) => c === 201).length;
		const conflictCount = statusCodes.filter((c) => c === 409).length;

		console.log(
			`[RACE CONDITION RESULTS]: 201 Created: ${createdCount}, 409 Conflict: ${conflictCount}`,
		);

		// Проверяем физическое состояние в PostgreSQL
		const rowsInDb = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: patients.id, fullName: patients.fullName })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						eq(patients.fullName, targetName),
					),
				),
		);

		assert.equal(
			rowsInDb.length,
			1,
			`КРИТИЧЕСКИЙ БРАК: В БД физически создано ${rowsInDb.length} карт на одного человека из-за Race Condition! ID: ${rowsInDb.map((r) => r.id).join(", ")}`,
		);
		assert.equal(createdCount, 1, "Ровно 1 запрос должен вернуть 201 Created");
		assert.equal(
			conflictCount,
			4,
			`Остальные 4 параллельных запроса обязаны получить 409 Conflict, получено: 201=${createdCount}, 409=${conflictCount}`,
		);
		console.log(
			`[ВЕКТОР 2 ОТБИТ]: Гонка заблокирована! В БД ровно 1 запись, 4 запроса получили 409 Conflict.`,
		);
	});

	// =========================================================================
	// СЕКТОР 3: СЛИЯНИЕ С САМИМ СОБОЙ (SELF-MERGE ATTACK)
	// =========================================================================

	test("ВЕКТОР 3: Слияние пациента самого с собой (Merge with self: primaryId === duplicateId)", async () => {

		// Создаем пациента для проверки
		const resInit = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Одиноков Аркадий Борисович",
				birthDate: "1975-12-12",
				phone: "+7 916 999-00-11",
			},
		});
		assert.equal(resInit.statusCode, 201);
		const selfPatientId = z
			.object({ id: z.string() })
			.parse(JSON.parse(resInit.body)).id;

		const resSelfMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: selfPatientId,
				duplicatePatientId: selfPatientId,
				reason: "Попытка самоуничтожения/самослияния",
			},
		});

		assert.equal(
			resSelfMerge.statusCode,
			400,
			`Самослияние ОБЯЗАНО отвергаться с кодом 400 Bad Request, получен код ${resSelfMerge.statusCode}`,
		);
		const errBody = z
			.object({ error: z.string(), message: z.string() })
			.parse(JSON.parse(resSelfMerge.body));
		assert.equal(errBody.error, "PatientDuplicateValidationError");
		console.log(
			`[ВЕКТОР 3 ОТБИТ]: Слияние с самим собой заблокировано кодом 400 (${errBody.message})`,
		);
	});

	// =========================================================================
	// СЕКТОР 4: ЦЕЛОСТНОСТЬ СВЯЗАННЫХ ТАБЛИЦ ПРИ СЛИЯНИИ (ДЕНЬГИ, ПРИЁМЫ, ВИЗИТЫ)
	// =========================================================================

	test("ВЕКТОР 4: Целостность связанных таблиц при слиянии (нулевая потеря оплат и визитов)", async () => {

		const primaryId = fixtureUuid(FIXTURE, 20);
		const duplicateId = fixtureUuid(FIXTURE, 21);
		const appt1Id = fixtureUuid(FIXTURE, 31);
		const appt2Id = fixtureUuid(FIXTURE, 32);
		const visit1Id = fixtureUuid(FIXTURE, 41);
		const visit2Id = fixtureUuid(FIXTURE, 42);
		const pay1Id = fixtureUuid(FIXTURE, 51);
		const pay2Id = fixtureUuid(FIXTURE, 52);
		const pay3Id = fixtureUuid(FIXTURE, 53);

		await withFixtureTenant(ORG_ID, async (tx) => {
			// Создаем две карточки в БД
			await tx.insert(patients).values([
				{
					id: primaryId,
					organizationId: ORG_ID,
					fullName: "Соколов Виктор Андреевич",
					birthDate: "1982-05-20",
					phone: "+7 916 333-44-55",
					notes: "Основная карта пациента",
				},
				{
					id: duplicateId,
					organizationId: ORG_ID,
					fullName: "Соколов Виктор",
					birthDate: "1982-05-20",
					phone: "+7 916 333-44-55",
					notes: "Дубликат с оплатами и визитами",
				},
			]);

			// Засеваем на дубликат: 2 приёма
			await tx.insert(appointments).values([
				{
					id: appt1Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					doctorUserId: DOCTOR_ID,
					status: "completed",
					startsAt: new Date("2026-06-01T10:00:00Z"),
					endsAt: new Date("2026-06-01T11:00:00Z"),
				},
				{
					id: appt2Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					doctorUserId: DOCTOR_ID,
					status: "completed",
					startsAt: new Date("2026-06-05T14:00:00Z"),
					endsAt: new Date("2026-06-05T15:00:00Z"),
				},
			]);

			// Засеваем на дубликат: 2 визита
			await tx.insert(visits).values([
				{
					id: visit1Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					appointmentId: appt1Id,
					status: "signed",
					diagnosis: "К02.1 Кариес дентина",
				},
				{
					id: visit2Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					appointmentId: appt2Id,
					status: "signed",
					diagnosis: "К05.0 Гингивит острый",
				},
			]);

			// Засеваем на дубликат: 3 платежа на сумму 5000 + 3200 + 1800 = 10000 руб
			await tx.insert(payments).values([
				{
					id: pay1Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					visitId: visit1Id,
					amountKopecks: 500_000n,
					status: "paid",
				},
				{
					id: pay2Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					visitId: visit2Id,
					amountKopecks: 320_000n,
					status: "paid",
				},
				{
					id: pay3Id,
					organizationId: ORG_ID,
					patientId: duplicateId,
					visitId: visit2Id,
					amountKopecks: 180_000n,
					status: "paid",
				},
			]);
		});

		// Выполняем слияние через API
		const resMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: primaryId,
				duplicatePatientId: duplicateId,
				reason: "Слияние в рамках Вектора 4: проверка финансовой целостности",
			},
		});

		assert.equal(resMerge.statusCode, 200, resMerge.body);
		const mergeBody = z
			.object({ ok: z.boolean() })
			.parse(JSON.parse(resMerge.body));
		assert.equal(mergeBody.ok, true);

		// =====================================================================
		// СУДЕБНЫЙ АУДИТ БАЗЫ ДАННЫХ POSTGRESQL НА ПОТЕРЮ ДАННЫХ
		// =====================================================================

		// 1. Проверка финансовой целостности: сумма платежей перенесена до копейки
		const primaryPayments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(payments).where(eq(payments.patientId, primaryId)),
		);
		assert.equal(
			primaryPayments.length,
			3,
			`Ожидалось ровно 3 платежа у основной карты, обнаружено: ${primaryPayments.length}`,
		);
		const totalKopecks = primaryPayments.reduce((sum, p) => sum + (p.amountKopecks ?? 0n), 0n);
		assert.equal(
			totalKopecks,
			1_000_000n,
			`КРИТИЧЕСКИЙ ФИНАНСОВЫЙ БРАК: Потеря денег при слиянии! Ожидалось 1 000 000 коп (10 000 руб), получено: ${totalKopecks}`,
		);

		// 2. Проверка визитов
		const primaryVisits = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(visits).where(eq(visits.patientId, primaryId)),
		);
		assert.equal(
			primaryVisits.length,
			2,
			`Ожидалось ровно 2 визита у основной карты, получено: ${primaryVisits.length}`,
		);

		// 3. Проверка приёмов
		const primaryAppts = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(appointments).where(eq(appointments.patientId, primaryId)),
		);
		assert.equal(
			primaryAppts.length,
			2,
			`Ожидалось ровно 2 приёма у основной карты, получено: ${primaryAppts.length}`,
		);

		// 4. Проверка остатка у вторичной карты (должно быть строго 0)
		const dupPayments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(payments).where(eq(payments.patientId, duplicateId)),
		);
		assert.equal(dupPayments.length, 0, "У вторичной карты остались висеть платежи!");

		const dupVisits = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(visits).where(eq(visits.patientId, duplicateId)),
		);
		assert.equal(dupVisits.length, 0, "У вторичной карты остались висеть визиты!");

		// 5. Вторичная карта НЕ удалена физически, а переведена в архив
		const [dupCard] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(patients).where(eq(patients.id, duplicateId)),
		);
		assert.ok(dupCard, "Вторичная карта удалена физически! Нарушение целостности!");
		assert.equal(dupCard.status, "archived");
		assert.equal(dupCard.mergedIntoPatientId, primaryId);

		console.log(
			`[ВЕКТОР 4 ОТБИТ]: Финансовая и клиническая целостность подтверждена!\n` +
				`- Перенесено платежей: 3 на сумму ровно 10 000 руб (потерь 0 руб)\n` +
				`- Перенесено визитов: 2\n` +
				`- Перенесено приёмов: 2\n` +
				`- Вторичная карта сохранена в архиве с ссылкой на основную.\n`,
		);
	});

	test("ВЕКТОР 5 [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		const dupId = fixtureUuid(FIXTURE, 21);
		const primaryId = fixtureUuid(FIXTURE, 20);
		for (const req of [
			{
				method: "POST" as const,
				url: "/api/patients",
				payload: {
					fullName: "Анонимный Пациент Волна 2",
					phone: "+7 916 000-00-02",
					birthDate: "1990-02-02",
				},
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: `/api/patients/${primaryMaminId}/duplicates` },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: { primaryPatientId: primaryId, duplicatePatientId: dupId },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const foreignList = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		const foreignListBody = z
			.object({ candidates: z.array(z.unknown()), dismissedPairs: z.number() })
			.parse(JSON.parse(foreignList.body));
		assert.equal(foreignListBody.candidates.length, 0);
		assert.equal(foreignListBody.dismissedPairs, 0);

		const foreignByPatient = await app.inject({
			method: "GET",
			url: `/api/patients/${primaryMaminId}/duplicates`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignByPatient.statusCode, 404, foreignByPatient.body);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: otherHeaders(true, ORG_ID),
			payload: { primaryPatientId: primaryId, duplicatePatientId: dupId },
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		assert.match(foreignMerge.body, /не найдена/);

		const foreignCreate = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				fullName: "Пациент Чужой Клиники Волна 2",
				phone: "+7 916 555-99-02",
				birthDate: "1993-04-04",
			},
		});
		assert.equal(foreignCreate.statusCode, 201, foreignCreate.body);
		const foreignPatient = z
			.object({ id: z.string() })
			.parse(JSON.parse(foreignCreate.body));

		const tables = [
			"patients",
			"appointments",
			"visits",
			"payments",
			"patient_duplicate_decisions",
			"patient_archive_reasons_and_blacklists",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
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
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, foreignPatient.id))).length,
					1,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, foreignPatient.id))).length,
					0,
				);
				assert.ok(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 5,
				);
				assert.equal(
					(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length,
					2,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					2,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					3,
				);
				assert.ok(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID))).length >= 1,
				);
				assert.ok(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length >= 1,
				);
			},
		);
	});
});
