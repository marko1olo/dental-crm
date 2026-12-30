import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { patientDuplicateDecisions } from "../../db/patientsSchema.js";
import {
	clinics,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patients,
	users,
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
 * PROSECUTOR 2: ЧЕТВЕРТАЯ ВОЛНА АТАКИ — MULTI-TENANT & CONCURRENT MERGES
 * ============================================================================
 *
 * 1. Изоляция дублей между организациями (Cross-Tenant Collision):
 *    - Пациент зарегистрирован в Клинике А.
 *    - Создание пациента с ТЕМИ ЖЕ ФИО, телефоном и датой рождения в Клинике Б
 *      ОБЯЗАНО быть разрешено (HTTP 201 Created), так как это независимые тенанты.
 *    - Повторное создание в Клинике Б ОБЯЗАНО блокироваться (HTTP 409 Conflict).
 *    - Межклиническая утечка в GET /api/patients/duplicates запрещена.
 *    - Попытка слияния пациента Клиники А с пациентом Клиники Б обязана отвергаться.
 *
 * 2. Атака на слияние в условиях высокой конкурентности (Concurrent Merge Attack):
 *    - Параллельные одновременные взаимообратные слияния (Deadlock & Cycle Attack):
 *      Запрос 1: Слить Patient B в Patient A.
 *      Запрос 2: Слить Patient A в Patient B.
 *    - Проверка: отсутствие дедлока PostgreSQL (40P01), отсутствие зацикливания
 *      (A.merged_into = B И B.merged_into = A), ровно 1 успешное слияние.
 *    - Защита от транзитивных цепочек и повторных слияний.
 */

const FIXTURE = "prosecutorWave4";
const TEST_SECRET = "prosecutor-fourth-wave-secret---".padEnd(48, "f");

// Клиника А
const ORG_A = fixtureUuid(FIXTURE, 1);
const CLINIC_A = fixtureUuid(FIXTURE, 2);
const DOCTOR_A = fixtureUuid(FIXTURE, 3);

// Клиника Б (независимый тенант)
const ORG_B = fixtureUuid(FIXTURE, 10);
const CLINIC_B = fixtureUuid(FIXTURE, 11);
const DOCTOR_B = fixtureUuid(FIXTURE, 12);

describe("PROSECUTOR 2: ЧЕТВЕРТАЯ ВОЛНА (MULTI-TENANT & CONCURRENT MERGES)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenA = "";
	let clinicTokenB = "";
	let staffTokenB = "";
	const savedEnv = {
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		NODE_ENV: process.env.NODE_ENV,
	};

	function headersA(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffTokenA,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	function headersB(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenB,
			[STAFF_TOKEN_HEADER]: staffTokenB,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	async function resetFixtureData(): Promise<void> {
		for (const orgId of [ORG_A, ORG_B]) {
			await withFixtureTenant(orgId, async () => {
				await db
					.update(patients)
					.set({ mergedIntoPatientId: null })
					.where(eq(patients.organizationId, orgId));
			});
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	}

	const COMMON_PERSON = {
		fullName: "Ковалев Семен Дмитриевич",
		phone: "+7 (926) 333-22-11",
		birthDate: "1989-11-20",
		notes: "Пациент для межклинического теста",
	};

	let patientAId = "";
	let patientBId = "";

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

		// Посев Клиники А (onConflictDoNothing: org сохраняется в БД при наличии append-only audit_events)
		await withFixtureTenant(ORG_A, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника 'Альфа-Дент' (Тенант А)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал Альфа",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Доктор Альфа А.А.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		// Посев Клиники Б
		await withFixtureTenant(ORG_B, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника 'Бета-Дент' (Тенант Б)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Бета",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Доктор Бета Б.Б.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken(
			{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
			secret,
			3600,
		);
		clinicTokenB = signToken(
			{ organizationId: ORG_B, clinicId: CLINIC_B, type: "clinic" },
			secret,
			3600,
		);
		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Доктор Альфа А.А.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: DOCTOR_B,
					fullName: "Доктор Бета Б.Б.",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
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
	// СЕКТОР 1: CROSS-TENANT COLLISION & MULTI-TENANT ISOLATION
	// =========================================================================

	test("ВЕКТОР 4.1: Регистрация пациента в Клинике А ('Ковалев Семен Дмитриевич')", async () => {

		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: headersA(true),
			payload: COMMON_PERSON,
		});

		assert.equal(
			response.statusCode,
			201,
			`Ожидалось 201 в Клинике А, получено ${response.statusCode}: ${response.body}`,
		);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		patientAId = body.id;
		console.log(`[КЛИНИКА А]: Пациент успешно создан с ID: ${patientAId}`);
	});

	test("ВЕКТОР 4.2 [CROSS-TENANT]: Создание пациента с ТЕМИ ЖЕ ФИО и телефоном в Клинике Б (разрешено)", async () => {

		// В независимой Клинике Б тот же гражданин должен иметь возможность зарегистрироваться!
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: headersB(true),
			payload: COMMON_PERSON,
		});

		assert.equal(
			response.statusCode,
			201,
			`КРИТИЧЕСКИЙ БРАК ТЕНАНТ-ИЗОЛЯЦИИ: Клиника Б заблокировала пациента из-за данных Клиники А! Статус: ${response.statusCode}, тело: ${response.body}`,
		);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		assert.notEqual(
			body.id,
			patientAId,
			"Идентификаторы пациентов в разных клиниках обязаны быть уникальными",
		);
		patientBId = body.id;
		console.log(
			`[КЛИНИКА Б]: Пациент успешно создан в независимом тенанте с ID: ${patientBId}`,
		);
	});

	test("ВЕКТОР 4.3 [INTRA-TENANT]: Повторное создание в Клинике Б строго блокируется 409 Conflict", async () => {

		// Повторная регистрация ВНУТРИ Клиники Б обязана вызывать 409 Conflict
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: headersB(true),
			payload: COMMON_PERSON,
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Дубль внутри Клиники Б не заблокирован (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), existingPatientId: z.string() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		assert.equal(
			body.existingPatientId,
			patientBId,
			"В ответе дубля Клиники Б должна быть ссылка на пациента Клиники Б, а не Клиники А",
		);
		console.log(
			`[ВЕКТОР 4.3 ОТБИТ]: Внутри Клиники Б дубль заблокирован кодом 409 со ссылкой на ${body.existingPatientId}`,
		);
	});

	test("ВЕКТОР 4.4 [УТЕЧКА]: GET /api/patients/duplicates не смешивает пациентов разных клиник", async () => {

		const responseA = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: headersA(),
		});
		assert.equal(responseA.statusCode, 200);
		const bodyA = z
			.object({
				candidates: z.array(
					z.object({ leftPatientId: z.string(), rightPatientId: z.string() }),
				),
			})
			.parse(JSON.parse(responseA.body));

		// В Клинике А всего 1 пациент — никаких дублей с Клиникой Б быть не должно!
		const leakedCandidates = bodyA.candidates.filter(
			(c) =>
				c.leftPatientId === patientBId || c.rightPatientId === patientBId,
		);
		assert.equal(
			leakedCandidates.length,
			0,
			`КРИТИЧЕСКАЯ УТЕЧКА МЕЖДУ ТЕНАНТАМИ: В Клинике А обнаружены пациенты Клиники Б: ${JSON.stringify(leakedCandidates)}`,
		);
		console.log(`[ВЕКТОР 4.4 ОТБИТ]: Межклиническая утечка дублей отсутствует.`);
	});

	test("ВЕКТОР 4.5 [МЕЖТЕНАНТНОЕ СЛИЯНИЕ]: Попытка слияния карты Клиники А с картой Клиники Б отвергается", async () => {

		// Злоумышленник из Клиники А пытается слить пациента из Клиники Б в свою карту
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: headersA(true),
			payload: {
				primaryPatientId: patientAId,
				duplicatePatientId: patientBId,
				reason: "Атака: попытка кражи/слияния чужой карточки из другого тенанта",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`Ожидался отказ 409 Conflict при межклиническом слиянии, получено: ${response.statusCode}: ${response.body}`,
		);
		assert.match(response.body, /не найдена/);
		console.log(
			`[ВЕКТОР 4.5 ОТБИТ]: Межклиническое слияние отвергнуто кодом ${response.statusCode}`,
		);
	});

	// =========================================================================
	// СЕКТОР 2: CONCURRENT MERGE ATTACK (DEADLOCK & CYCLE PREVENTION)
	// =========================================================================

	test("ВЕКТОР 4.6 [DEADLOCK & CYCLE]: Одновременное взаимное слияние (A -> B и B -> A)", async () => {

		const patientXId = fixtureUuid(FIXTURE, 20);
		const patientYId = fixtureUuid(FIXTURE, 21);

		// Создаем в Клинике А двух активных пациентов для взаимного слияния
		await withFixtureTenant(ORG_A, async () => {
			await db.insert(patients).values([
				{
					id: patientXId,
					organizationId: ORG_A,
					fullName: "Григорьев Максим Юрьевич",
					phone: "+7 (926) 777-11-22",
					birthDate: "1991-01-10",
					notes: "Пациент X",
				},
				{
					id: patientYId,
					organizationId: ORG_A,
					fullName: "Григорьев Максим",
					phone: "+7 (926) 777-11-22",
					birthDate: "1991-01-10",
					notes: "Пациент Y",
				},
			]);
		});

		// АТАКА: Запускаем СТРОГО ОДНОВРЕМЕННО два взаимно противоположных слияния
		const [resMerge1, resMerge2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: headersA(true),
				payload: {
					primaryPatientId: patientXId,
					duplicatePatientId: patientYId,
					reason: "Слияние Y в X",
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: headersA(true),
				payload: {
					primaryPatientId: patientYId,
					duplicatePatientId: patientXId,
					reason: "Одновременное слияние X в Y",
				},
			}),
		]);

		const status1 = resMerge1.statusCode;
		const status2 = resMerge2.statusCode;
		console.log(`[CONCURRENT MERGE RESPONSES]: Поток 1: ${status1}, Поток 2: ${status2}`);

		// Проверка 1: Сервер не должен падать с 500 (Deadlock exception не должен крашить без обработки)
		assert.notEqual(
			status1,
			500,
			`Поток 1 упал с 500 Internal Server Error: ${resMerge1.body}`,
		);
		assert.notEqual(
			status2,
			500,
			`Поток 2 упал с 500 Internal Server Error: ${resMerge2.body}`,
		);

		// =====================================================================
		// СУДЕБНАЯ ИНСПЕКЦИЯ БАЗЫ ДАННЫХ НА ПРЕДМЕТ ЦИКЛОВ
		// =====================================================================
		const rowsInDb = await withFixtureTenant(ORG_A, async () =>
			db
				.select({
					id: patients.id,
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_A),
						or(eq(patients.id, patientXId), eq(patients.id, patientYId)),
					),
				),
		);
		const cardX = rowsInDb.find((r) => r.id === patientXId);
		const cardY = rowsInDb.find((r) => r.id === patientYId);
		const isCycle =
			cardX?.mergedInto === patientYId && cardY?.mergedInto === patientXId;

		// Проверка 2: Ровно одно слияние должно завершиться успехом
		const successCount = [status1, status2].filter((s) => s === 200).length;
		if (successCount > 1 || isCycle) {
			console.error(
				`\n[!!! КРИТИЧЕСКИЙ БРАК: ВЗАИМНОЕ ЦИКЛИЧЕСКОЕ СЛИЯНИЕ (DEADLOCK/CYCLE) ЗАФИКСИРОВАНО !!!]\n` +
					`Оба параллельных запроса на слияние вернули HTTP 200 OK!\n` +
					`Состояние в базе данных PostgreSQL:\n` +
					`  Карта X (${patientXId}): status='${cardX?.status}', mergedInto='${cardX?.mergedInto}'\n` +
					`  Карта Y (${patientYId}): status='${cardY?.status}', mergedInto='${cardY?.mergedInto}'\n` +
					`Фатальный результат: обе карточки архивированы со взаимными циклическими ссылками друг на друга!\n` +
					`В клинике не осталось ни одной активной карты данного пациента!\n`,
			);
		}

		// Проверка на фатальный цикл слияния:
		assert.equal(
			isCycle,
			false,
			"КАТАСТРОФИЧЕСКИЙ БРАК БАЗЫ: Обнаружен взаимный цикл слияния (Deadlock cycle)! Обе карты ссылаются друг на друга!",
		);
		assert.equal(
			successCount,
			1,
			`Ровно одно взаимное слияние обязано победить! Успехов: ${successCount}`,
		);

		// Ровно одна карта должна быть активной (mergedInto === null)
		// и ровно одна должна быть архивной (mergedInto указывает на активную)
		const activeCards = [cardX, cardY].filter((c) => c?.status === "active");
		const archivedCards = [cardX, cardY].filter((c) => c?.status === "archived");

		assert.equal(
			activeCards.length,
			1,
			`В базе должна остаться ровно 1 активная карта, обнаружено ${activeCards.length}`,
		);
		assert.equal(
			archivedCards.length,
			1,
			`В базе должна быть ровно 1 архивная карта, обнаружено ${archivedCards.length}`,
		);
		assert.equal(
			archivedCards[0]?.mergedInto,
			activeCards[0]?.id,
			"Архивная карта обязана ссылаться на активную карту-победительницу",
		);

		console.log(
			`[ВЕКТОР 4.6 ОТБИТ]: Взаимное параллельное слияние безопасно разрешено!\n` +
				`- Дедлоков нет (статусы: ${status1}, ${status2})\n` +
				`- Активная карта: ${activeCards[0]?.id} (status='active', mergedInto=null)\n` +
				`- Архивная карта: ${archivedCards[0]?.id} (status='archived', mergedInto='${activeCards[0]?.id}')\n` +
				`- Зацикливание полностью исключено.\n`,
		);
	});

	test("ВЕКТОР 4.7 [ТРАНЗИТИВНОСТЬ]: Попытка использовать архивную карту как основную отвергается", async () => {

		// Берем архивного пациента из предыдущего теста и пытаемся слить в него третьего пациента
		const patientZId = fixtureUuid(FIXTURE, 30);
		await withFixtureTenant(ORG_A, async () => {
			await db.insert(patients).values({
				id: patientZId,
				organizationId: ORG_A,
				fullName: "Пациент Z",
				phone: "+7 (926) 999-88-77",
			});
		});

		const [archivedPatient] = await withFixtureTenant(ORG_A, async () =>
			db
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_A),
						eq(patients.status, "archived"),
					),
				),
		);
		assert.ok(archivedPatient, "Архивный пациент должен существовать");

		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: headersA(true),
			payload: {
				primaryPatientId: archivedPatient.id, // Попытка использовать архивную карту как primary
				duplicatePatientId: patientZId,
				reason: "Попытка транзитивного слияния в архивную карту",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`Попытка слияния в архивную карту обязана отвергаться кодом 409, получено ${response.statusCode}`,
		);
		const body = z
			.object({ error: z.string(), message: z.string() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientMergeRejected");
		assert.match(body.message, /Основная карточка сама объединена/);
		console.log(
			`[ВЕКТОР 4.7 ОТБИТ]: Использование архивной карты как целевой заблокировано кодом 409.`,
		);
	});

	test("ВЕКТОР 4.8 [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и двусторонняя изоляция строк", async () => {
		const patientXId = fixtureUuid(FIXTURE, 20);
		const patientYId = fixtureUuid(FIXTURE, 21);

		for (const req of [
			{
				method: "POST" as const,
				url: "/api/patients",
				payload: COMMON_PERSON,
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: `/api/patients/${patientAId}/duplicates` },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: { primaryPatientId: patientXId, duplicatePatientId: patientYId },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_A,
					organizationid: ORG_A,
					...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		// Клиника Б подменяет x-organization-id = ORG_A
		const spoofListB = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: headersB(false, ORG_A),
		});
		assert.equal(spoofListB.statusCode, 200, spoofListB.body);
		const spoofListBBody = z
			.object({
				candidates: z.array(
					z.object({ leftPatientId: z.string(), rightPatientId: z.string() }),
				),
				dismissedPairs: z.number(),
			})
			.parse(JSON.parse(spoofListB.body));
		assert.equal(spoofListBBody.candidates.length, 0);
		assert.equal(spoofListBBody.dismissedPairs, 0);

		const spoofByPatientB = await app.inject({
			method: "GET",
			url: `/api/patients/${patientAId}/duplicates`,
			headers: headersB(false, ORG_A),
		});
		assert.equal(spoofByPatientB.statusCode, 404, spoofByPatientB.body);

		const spoofMergeB = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: headersB(true, ORG_A),
			payload: { primaryPatientId: patientXId, duplicatePatientId: patientYId },
		});
		assert.equal(spoofMergeB.statusCode, 409, spoofMergeB.body);
		assert.match(spoofMergeB.body, /не найдена/);

		const spoofCreateB = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: headersB(true, ORG_A),
			payload: {
				fullName: "Пациент Только Для Беты",
				phone: "+7 (926) 444-55-66",
				birthDate: "1995-05-05",
			},
		});
		assert.equal(spoofCreateB.statusCode, 201, spoofCreateB.body);
		const betaOnlyPatient = z
			.object({ id: z.string() })
			.parse(JSON.parse(spoofCreateB.body));

		const tables = [
			"patients",
			"patient_duplicate_decisions",
			"patient_archive_reasons_and_blacklists",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, betaOnlyPatient.id))).length,
					1,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_B))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, betaOnlyPatient.id))).length,
					0,
				);
				assert.ok(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length >= 4,
				);
				assert.ok(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_A))).length >= 1,
				);
				assert.ok(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_A))).length >= 1,
				);
			},
		);
	});
});
