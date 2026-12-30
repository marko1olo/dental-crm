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
 * PROSECUTOR 2: THE CLONE SABOTEUR — АТАКА НА БАЗУ ДАННЫХ И ДЕДУПЛИКАЦИЮ
 * ============================================================================
 *
 * Цель атаки и верификации:
 * 1. Проверить шлюз регистрации пациентов (POST /api/patients) на устойчивость
 *    к созданию клонов при наличии опечаток в ФИО (например, «Екалерина»
 *    вместо «Екатерина») и перестановке слов ФИО при 100% идентичных
 *    контактах (телефон) и датах рождения.
 * 2. Доказать, что система выбрасывает строгий HTTP 409 Conflict с деталями дубля,
 *    вероятностью совпадения и ссылкой на существующую карту.
 * 3. Проверить работу ретроспективного детектора дублей
 *    (GET /api/patients/duplicates).
 * 4. Проверить операцию слияния карт (POST /api/patients/duplicates/merge):
 *    - Вторичная карта НЕ должна удаляться из PostgreSQL физически;
 *    - Флаг merged_into_patient_id должен указывать на основную карту;
 *    - Статус вторичной карты должен стать 'archived';
 *    - Визиты (visits), приёмы (appointments) и платежи (payments)
 *      должны быть без потерь перенесены на первичную карту;
 *    - У вторичной карты не должно остаться висячих визитов и оплат.
 * 5. Проверить защиту от повторного слияния и самослияния.
 */

const FIXTURE = "prosecutorCloneSaboteur";
const TEST_SECRET = "prosecutor-clone-saboteur-secret-".padEnd(48, "c");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);
const VISIT_ID = fixtureUuid(FIXTURE, 4);
const PAYMENT_ID = fixtureUuid(FIXTURE, 5);
const APPOINTMENT_ID = fixtureUuid(FIXTURE, 6);
const SEEDED_DUPLICATE_ID = fixtureUuid(FIXTURE, 7);

describe("PROSECUTOR 2: АТАКА НА РЕГИСТРАЦИЮ И ДЕДУПЛИКАЦИЮ ПАЦИЕНТОВ", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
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
	let otherClinicToken = "";
	let otherStaffToken = "";
	let originalPatientId = "";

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

	const ORIGINAL_NAME = "Иванова Екатерина Сергеевна";
	const TYPO_NAME = "Иванова Екалерина Сергеевна"; // Опечатка: 'л' вместо 'т'
	const TRANSPOSED_NAME = "Екатерина Сергеевна Иванова"; // Перестановка слов
	const COMMON_PHONE = "+7 916 123-45-67";
	const COMMON_BIRTH_DATE = "1990-05-15";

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

		// Базовый посев основной и чужой организаций, клиник и врачей
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника судебной экспертизы и дедупликации (Prosecutor 2)",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный клинический филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Преображенский Ф.Ф.",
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
					name: "Чужая клиника изоляции (Prosecutor 2)",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой клинический филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Прокурор",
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
					fullName: "Доктор Преображенский Ф.Ф.",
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
					fullName: "Чужой Врач Прокурор",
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
				if (v === undefined) {
					Reflect.deleteProperty(process.env, k);
				} else {
					process.env[k] = v;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("ШАГ 1: Легитимное создание первичного пациента (Иванова Екатерина Сергеевна)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: ORIGINAL_NAME,
				birthDate: COMMON_BIRTH_DATE,
				phone: COMMON_PHONE,
				notes: "Первичный пациент: аллергия на пенициллин",
			},
		});

		assert.equal(
			response.statusCode,
			201,
			`Ожидался статус 201 Created, получен ${response.statusCode}: ${response.body}`,
		);
		const body = z
			.object({ id: z.string(), fullName: z.string() })
			.parse(JSON.parse(response.body));
		assert.ok(body.id, "Сервер должен вернуть присвоенный UUID пациента");
		assert.equal(body.fullName, ORIGINAL_NAME);
		originalPatientId = body.id;

		// Проверка физической записи в PostgreSQL
		const [patientInDb] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(patients).where(eq(patients.id, originalPatientId)),
		);
		assert.ok(patientInDb, "Пациент обязан существовать в базе данных");
		assert.equal(patientInDb.fullName, ORIGINAL_NAME);
	});

	test("ШАГ 2 [АТАКА]: Регистрация дубля с опечаткой в имени ('Екалерина' вместо 'Екатерина') при том же телефоне и дате рождения", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: TYPO_NAME,
				birthDate: COMMON_BIRTH_DATE,
				phone: COMMON_PHONE,
				notes: "Пациент зарегистрирован администратором с опечаткой",
			},
		});

		// СУДЕБНАЯ ПРОВЕРКА ЗАЩИТЫ:
		// Сервер ОБЯЗАН выбросить HTTP 409 Conflict, так как телефон и дата рождения совпадают,
		// а опечатка 'Екалерина' имеет сходство >95% по Левенштейну/Дамерау.
		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Сервер создал дубль с опечаткой (${response.statusCode}) вместо блокировки 409 Conflict: ${response.body}`,
		);

		const body = z
			.object({
				error: z.string().optional(),
				message: z.string().optional(),
				existingPatientId: z.string().optional(),
				matchConfidencePercent: z.number().optional(),
				reasons: z.array(z.string()).optional(),
			})
			.parse(JSON.parse(response.body));

		assert.equal(body.error, "PatientDuplicateError");
		assert.equal(body.existingPatientId, originalPatientId);
		assert.ok(
			(body.matchConfidencePercent ?? 0) >= 90,
			`Ожидалась уверенность совпадения >= 90%, получено: ${body.matchConfidencePercent}`,
		);
		assert.ok(
			body.reasons && body.reasons.length > 0,
			"Ответ обязан перечислять клинические причины совпадения",
		);

		console.log(
			`[АТАКА 1 ОТБИТА]: Сервер заблокировал опечатку '${TYPO_NAME}' кодом 409.\n` +
				`Уверенность: ${body.matchConfidencePercent}%. Причины: ${body.reasons?.join("; ")}`,
		);
	});

	test("ШАГ 3 [АТАКА]: Регистрация дубля с переставленными словами ФИО ('Екатерина Сергеевна Иванова')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: TRANSPOSED_NAME,
				birthDate: COMMON_BIRTH_DATE,
				phone: COMMON_PHONE,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Сервер создал дубль с перестановкой слов ФИО (${response.statusCode}) вместо 409: ${response.body}`,
		);

		const body = z
			.object({
				error: z.string().optional(),
				existingPatientId: z.string().optional(),
				matchConfidencePercent: z.number().optional(),
			})
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		assert.equal(body.existingPatientId, originalPatientId);

		console.log(
			`[АТАКА 2 ОТБИТА]: Сервер заблокировал перестановку слов ФИО кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ШАГ 4 [КОНТРОЛЬ]: Полное совпадение имени и телефона блокируется сервером (HTTP 409)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: ORIGINAL_NAME,
				phone: COMMON_PHONE,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`Точный дубль обязан возвращать HTTP 409, получен ${response.statusCode}`,
		);
		const body = z
			.object({ error: z.string().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
	});

	test("ШАГ 5: Засев исторического дубля в БД и ретроспективный поиск (GET /api/patients/duplicates)", async () => {
		// Засеваем в БД дубль напрямую (имитация унаследованных данных до внедрения шлюза)
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: SEEDED_DUPLICATE_ID,
				organizationId: ORG_ID,
				fullName: TYPO_NAME,
				birthDate: COMMON_BIRTH_DATE,
				phone: COMMON_PHONE,
				notes: "Исторический дубль, созданный до исправления шлюза",
			});
		});

		const response = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: orgHeaders(),
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = z
			.object({
				candidates: z.array(
					z.object({
						leftPatientId: z.string(),
						rightPatientId: z.string(),
						reason: z.string(),
						confidence: z.number(),
					}),
				),
				examinedPatients: z.number(),
			})
			.parse(JSON.parse(response.body));

		assert.ok(
			body.candidates.length >= 1,
			"Ретроспективный детектор обязан обнаружить дубликатную пару",
		);
		const foundPair = body.candidates.find(
			(c) =>
				(c.leftPatientId === originalPatientId &&
					c.rightPatientId === SEEDED_DUPLICATE_ID) ||
				(c.leftPatientId === SEEDED_DUPLICATE_ID &&
					c.rightPatientId === originalPatientId),
		);

		assert.ok(
			foundPair,
			`Пара (${originalPatientId}, ${SEEDED_DUPLICATE_ID}) не найдена в списке кандидатов: ${JSON.stringify(body.candidates)}`,
		);
		console.log(
			`[ДЕТЕКТОР ДУБЛЕЙ]: Найдена пара кандидатов с причиной "${foundPair.reason}" и уверенностью ${foundPair.confidence}`,
		);
	});

	test("ШАГ 6 [СЛИЯНИЕ]: Засев клинических данных вторичной карты (визиты, приёмы, оплаты)", async () => {
		// Засеваем на вторичную карту (клон):
		// 1 приём, 1 визит, 1 платёж
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: APPOINTMENT_ID,
				organizationId: ORG_ID,
				patientId: SEEDED_DUPLICATE_ID,
				doctorUserId: DOCTOR_ID,
				status: "completed",
				startsAt: new Date("2026-08-10T10:00:00Z"),
				endsAt: new Date("2026-08-10T11:00:00Z"),
			});

			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: SEEDED_DUPLICATE_ID,
				appointmentId: APPOINTMENT_ID,
				status: "signed",
				complaint: "Острая боль в зубе 46",
				diagnosis: "К04.0 Пульпит начальный",
			});

			await tx.insert(payments).values({
				id: PAYMENT_ID,
				organizationId: ORG_ID,
				patientId: SEEDED_DUPLICATE_ID,
				visitId: VISIT_ID,
				amountKopecks: 850_000n,
				status: "paid",
			});
		});

		// Проверяем, что данные привязаны к клону
		const [visitBefore] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(visits).where(eq(visits.id, VISIT_ID)),
		);
		assert.equal(visitBefore?.patientId, SEEDED_DUPLICATE_ID);

		const [paymentBefore] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(payments).where(eq(payments.id, PAYMENT_ID)),
		);
		assert.equal(paymentBefore?.patientId, SEEDED_DUPLICATE_ID);
		assert.equal(paymentBefore?.amountKopecks, 850_000n);
	});

	test("ШАГ 7 [СЛИЯНИЕ]: Выполнение POST /api/patients/duplicates/merge и инспекция БД", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: originalPatientId,
				duplicatePatientId: SEEDED_DUPLICATE_ID,
				reason: "Слияние дубля Prosecutor 2: опечатка 'Екалерина' -> 'Екатерина'",
			},
		});

		assert.equal(
			response.statusCode,
			200,
			`Слияние должно завершиться кодом 200 OK: ${response.body}`,
		);
		const mergeResult = z
			.object({ ok: z.boolean() })
			.parse(JSON.parse(response.body));
		assert.equal(mergeResult.ok, true);

		// =========================================================================
		// КРИТИЧЕСКАЯ ИНСПЕКЦИЯ БАЗЫ ДАННЫХ POSTGRESQL ПОСЛЕ СЛИЯНИЯ
		// =========================================================================

		// 1. Вторичная карта НЕ ДОЛЖНА удаляться из БД физически!
		const [secondaryCardInDb] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(patients).where(eq(patients.id, SEEDED_DUPLICATE_ID)),
		);
		assert.ok(
			secondaryCardInDb,
			"КРИТИЧЕСКИЙ БРАК: Вторичная карта была физически удалена из БД! Это уничтожение медицинских данных!",
		);
		assert.equal(
			secondaryCardInDb.status,
			"archived",
			`Статус вторичной карты должен быть 'archived', получено: ${secondaryCardInDb.status}`,
		);
		assert.equal(
			secondaryCardInDb.mergedIntoPatientId,
			originalPatientId,
			`merged_into_patient_id обязан указывать на основную карту (${originalPatientId}), получено: ${secondaryCardInDb.mergedIntoPatientId}`,
		);
		assert.ok(
			secondaryCardInDb.notes?.includes("объединена"),
			`Заметки вторичной карты должны фиксировать факт слияния: ${secondaryCardInDb.notes}`,
		);

		// 2. Визиты должны быть перенесены на первичную карту
		const [transferredVisit] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(visits).where(eq(visits.id, VISIT_ID)),
		);
		assert.equal(
			transferredVisit?.patientId,
			originalPatientId,
			"Визит не был перенесен на первичную карту!",
		);

		// 3. Платежи должны быть перенесены на первичную карту
		const [transferredPayment] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(payments).where(eq(payments.id, PAYMENT_ID)),
		);
		assert.equal(
			transferredPayment?.patientId,
			originalPatientId,
			"Платёж не был перенесен на первичную карту!",
		);

		// 4. Приёмы должны быть перенесены на первичную карту
		const [transferredAppointment] = await withFixtureTenant(
			ORG_ID,
			async (tx) =>
				tx
					.select()
					.from(appointments)
					.where(eq(appointments.id, APPOINTMENT_ID)),
		);
		assert.equal(
			transferredAppointment?.patientId,
			originalPatientId,
			"Приём не был перенесен на первичную карту!",
		);

		// 5. У вторичной карты не должно остаться никаких привязанных сущностей
		const leftoverVisits = await withFixtureTenant(ORG_ID, async (tx) =>
			tx.select().from(visits).where(eq(visits.patientId, SEEDED_DUPLICATE_ID)),
		);
		assert.equal(
			leftoverVisits.length,
			0,
			`У дубля остались привязаны ${leftoverVisits.length} визитов!`,
		);

		const leftoverPayments = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(payments)
				.where(eq(payments.patientId, SEEDED_DUPLICATE_ID)),
		);
		assert.equal(
			leftoverPayments.length,
			0,
			`У дубля остались привязаны ${leftoverPayments.length} платежей!`,
		);

		// 6. Проверка записи в журнале решений дедупликации (patient_duplicate_decisions)
		const [decisionRecord] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(patientDuplicateDecisions)
				.where(
					and(
						eq(patientDuplicateDecisions.organizationId, ORG_ID),
						eq(patientDuplicateDecisions.decision, "merged"),
					),
				),
		);
		assert.ok(
			decisionRecord,
			"В таблице patient_duplicate_decisions должна появиться запись о слиянии",
		);

		console.log(
			`[СЛИЯНИЕ ВЕРИФИЦИРОВАНО]:\n` +
				`- Вторичная карта ${SEEDED_DUPLICATE_ID} СОХРАНЕНА в БД (status='archived', merged_into_patient_id='${originalPatientId}')\n` +
				`- Визит ${VISIT_ID} успешно перенесен на карту ${originalPatientId}\n` +
				`- Платёж ${PAYMENT_ID} (8500 руб) перенесен на карту ${originalPatientId}\n` +
				`- У дубля осталось 0 висячих записей в базе.\n`,
		);
	});

	test("ШАГ 8 [ЗАЩИТА]: Повторное слияние уже объединенной карты отклоняется (HTTP 409)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: originalPatientId,
				duplicatePatientId: SEEDED_DUPLICATE_ID,
				reason: "Попытка повторного слияния",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`Повторное слияние обязано отвергаться с 409, получено ${response.statusCode}`,
		);
		const body = z
			.object({ error: z.string(), message: z.string() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientMergeRejected");
		assert.match(body.message, /уже объединена/);
	});

	test("ШАГ 9 [ЗАЩИТА]: Самослияние (primaryId === duplicateId) отклоняется (HTTP 400)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: originalPatientId,
				duplicatePatientId: originalPatientId,
				reason: "Попытка слияния с самой собой",
			},
		});

		assert.equal(
			response.statusCode,
			400,
			`Самослияние должно отвергаться кодом 400 Bad Request, получено ${response.statusCode}`,
		);
	});

	test("ШАГ 10 [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		const unauthReqs: Array<{
			method: "GET" | "POST";
			url: string;
			payload?: Record<string, unknown>;
		}> = [
			{
				method: "POST",
				url: "/api/patients",
				payload: {
					fullName: "Анонимный Захватчик Тестовый",
					phone: "+7 916 000-00-01",
					birthDate: "1991-01-01",
				},
			},
			{ method: "GET", url: "/api/patients/duplicates" },
			{ method: "GET", url: `/api/patients/${originalPatientId}/duplicates` },
			{
				method: "POST",
				url: "/api/patients/duplicates/merge",
				payload: {
					primaryPatientId: originalPatientId,
					duplicatePatientId: SEEDED_DUPLICATE_ID,
				},
			},
			{
				method: "POST",
				url: "/api/patients/duplicates/dismiss",
				payload: {
					leftPatientId: originalPatientId,
					rightPatientId: SEEDED_DUPLICATE_ID,
				},
			},
		];
		for (const req of unauthReqs) {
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
			url: `/api/patients/${originalPatientId}/duplicates`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignByPatient.statusCode, 404, foreignByPatient.body);

		const foreignDismiss = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				leftPatientId: originalPatientId,
				rightPatientId: SEEDED_DUPLICATE_ID,
			},
		});
		assert.equal(foreignDismiss.statusCode, 404, foreignDismiss.body);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				primaryPatientId: originalPatientId,
				duplicatePatientId: SEEDED_DUPLICATE_ID,
			},
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		assert.match(foreignMerge.body, /не найдена/);

		const foreignCreate = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				fullName: "Пациент Чужой Клиники",
				phone: "+7 916 555-99-00",
				birthDate: "1993-03-03",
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
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 2,
				);
				assert.equal(
					(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: visits.id }).from(visits).where(eq(visits.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ORG_ID))).length,
					1,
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
