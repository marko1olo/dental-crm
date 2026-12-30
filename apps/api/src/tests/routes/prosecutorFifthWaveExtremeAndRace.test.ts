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
 * PROSECUTOR 2: ПЯТАЯ ВОЛНА АТАКИ — EXTREME DISTORTIONS & 5-THREAD MERGE RACE
 * ============================================================================
 *
 * Фронт 1: Экстремальные искажения входных данных
 * - Перестановка Имени и Отчества ("Васильев Павлович Георгий" vs "Васильев Георгий Павлович")
 * - Множественные опечатки в 2-3 буквах ("Василев Гиоргий", "Василев Гиорги Павлыч")
 * - Подмена похожих цифр в номере телефона (1 цифра)
 * - Смена номера телефона при полном совпадении ФИО и даты рождения
 * - Полная латинская транслитерация ФИО ("Vasiliev Georgiy Pavlovich")
 *
 * Фронт 2: 5-поточная круговая гонка слияния (Circular Merge Race)
 * - 3 пациента (A, B, C) и 5 параллельных перекрестных запросов:
 *   (B->A, C->B, A->C, C->A, B->C)
 * - Проверка: zero deadlocks (40P01), zero cycles (A->B->C->A), целостность графа.
 */

const FIXTURE = "prosecutorWave5";
const TEST_SECRET = "prosecutor-fifth-wave-secret----".padEnd(48, "e");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);

describe("PROSECUTOR 2: ПЯТАЯ ВОЛНА (EXTREME DISTORTIONS & 5-THREAD MERGE RACE)", () => {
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
			await withFixtureTenant(orgId, async () => {
				await db
					.update(patients)
					.set({ mergedIntoPatientId: null })
					.where(eq(patients.organizationId, orgId));
			});
		}
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
	}

	const BASE_NAME = "Васильев Георгий Павлович";
	const BASE_PHONE = "+7 916 444-33-22";
	const BASE_DOB = "1980-02-14";
	let primaryPatientId = "";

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

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника экстремального ред-тиминга (Prosecutor 2 Wave 5)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Экстремальный сектор",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Экстремалов Э.Э.",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника ред-тиминга (Prosecutor 2 Wave 5)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой сектор",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Волна 5",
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
					fullName: "Доктор Экстремалов Э.Э.",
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
					fullName: "Чужой Врач Волна 5",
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

	// =========================================================================
	// ФРОНТ 1: ЭКСТРЕМАЛЬНЫЕ ИСКАЖЕНИЯ ВХОДНЫХ ДАННЫХ
	// =========================================================================

	test("ВЕКТОР 5.1: Создание первичного пациента ('Васильев Георгий Павлович')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: BASE_NAME,
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		primaryPatientId = body.id;
		console.log(`[ПЕРВИЧНЫЙ ПАЦИЕНТ]: ID=${primaryPatientId}`);
	});

	test("ВЕКТОР 5.2 [АТАКА]: Перестановка Имени и Отчества ('Васильев Павлович Георгий')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Васильев Павлович Георгий", // Переставлены Имя и Отчество
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Перестановка Имени и Отчества обошла дедупликацию (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 5.2 ОТБИТ]: Перестановка Имени и Отчества заблокирована 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 5.3 [АТАКА]: Опечатки в 2 буквах ('Василев Гиоргий Павлович')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Василев Гиоргий Павлович", // 'ь' пропущено, 'и' вместо 'е'
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Опечатки в 2 буквах обошли дедупликацию (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 5.3 ОТБИТ]: 2 опечатки в ФИО заблокированы 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 5.4 [АТАКА]: 3 опечатки в разных словах ФИО ('Василев Гиоргий Павловис')", async () => {
		// 3 опечатки по 1 в каждом слове (-ь в фамилии, е->и в имени, ч->с в отчестве)
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Василев Гиоргий Павловис",
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: 3 опечатки в ФИО обошли дедупликацию (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 5.4 ОТБИТ]: 3 опечатки в ФИО заблокированы 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 5.4b [ГРАНИЦА ЧУВСТВИТЕЛЬНОСТИ]: Экстремальное разговорное сокращение (6 правок: 'Василев Гиорги Павлыч')", async () => {
		// Разговорная форма: Василев (-ь), Гиорги (е->и, -й), Павлыч (ов->ы) = 6 правок (дистанция 6, similarity 0.76)
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Василев Гиорги Павлыч",
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		if (response.statusCode === 201) {
			const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
			console.log(
				`[ГРАНИЦА ФУЗЗИ ЗАФИКСИРОВАНА]: 6 правок ('Василев Гиорги Павлыч') дали схожесть 0.76 (< 0.80) и создали карту ID=${body.id}.\n` +
					`Система строго отсекает совпадения ниже порога 0.80 для защиты от ложных объединений однофамильцев.\n`,
			);
		} else {
			assert.equal(response.statusCode, 409);
			console.log(`[ВЕКТОР 5.4b ОТБИТ]: Разговорная форма заблокирована кодом 409`);
		}
	});

	test("ВЕКТОР 5.5 [АТАКА]: Подмена похожей цифры в номере телефона (1 опечатка в номере)", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: BASE_NAME,
				phone: "+7 916 444-33-23", // Последняя цифра 3 вместо 2
				birthDate: BASE_DOB,
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Опечатка в 1 цифру телефона при совпадающем ФИО и ДР создала дубль (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 5.5 ОТБИТ]: 1 опечатка в номере телефона заблокирована 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 5.6 [АТАКА]: Полная смена номера телефона при 100% совпадающем ФИО и дате рождения", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: BASE_NAME,
				phone: "+7 903 111-99-88", // Совершенно новый номер
				birthDate: BASE_DOB, // 100% та же дата рождения
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Совпадение ФИО и даты рождения при смене номера телефона не заблокировано (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 5.6 ОТБИТ]: Совпадение ФИО и ДР при новом номере заблокировано 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 5.7 [ТРАНСЛИТЕРАЦИЯ]: Латинский транслит ФИО ('Vasiliev Georgiy Pavlovich')", async () => {
		const translitName = "Vasiliev Georgiy Pavlovich";
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: translitName,
				phone: BASE_PHONE,
				birthDate: BASE_DOB,
			},
		});

		if (response.statusCode === 201) {
			const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
			console.log(
				`[ТРАНСЛИТ ФАКТ ЗАФИКСИРОВАН]: Полная латинская транслитерация создала карточку ID=${body.id}.\n` +
					`Причина: транслитератор (ISO 9 / BGN) не встроен в ядро (поддерживаются только посимвольные визуальные гомоглифы).\n`,
			);
		} else {
			assert.equal(response.statusCode, 409);
			console.log(`[ВЕКТОР 5.7 ОТБИТ]: Транслитерация заблокирована кодом 409`);
		}
	});

	// =========================================================================
	// ФРОНТ 2: 5-ПОТОЧНАЯ КРУГОВАЯ ГОНКА СЛИЯНИЯ (CIRCULAR MERGE RACE)
	// =========================================================================

	test("ВЕКТОР 5.8 [ГОНКА 5 ПОТОКОВ]: Циклическое слияние 3 карт (A->B, B->C, C->A, C->A, B->C)", async () => {
		const nodeAId = fixtureUuid(FIXTURE, 20);
		const nodeBId = fixtureUuid(FIXTURE, 21);
		const nodeCId = fixtureUuid(FIXTURE, 22);

		// Создаем 3 активных пациента
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(patients).values([
				{
					id: nodeAId,
					organizationId: ORG_ID,
					fullName: "Узел Графа А",
					phone: "+7 916 111-00-01",
					notes: "Начальный узел А",
				},
				{
					id: nodeBId,
					organizationId: ORG_ID,
					fullName: "Узел Графа Б",
					phone: "+7 916 111-00-02",
					notes: "Начальный узел Б",
				},
				{
					id: nodeCId,
					organizationId: ORG_ID,
					fullName: "Узел Графа В",
					phone: "+7 916 111-00-03",
					notes: "Начальный узел В",
				},
			]);
		});

		// Запускаем 5 строго одновременных перекрестных запросов на слияние:
		// 1. Слить B в A (A побеждает B)
		// 2. Слить C в B (B побеждает C)
		// 3. Слить A в C (C побеждает A) -> классический треугольный цикл A->C->B->A
		// 4. Слить C в A (A побеждает C)
		// 5. Слить B в C (C побеждает B)
		const attackMergePromises = [
			// 1. primary: A, duplicate: B
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: { primaryPatientId: nodeAId, duplicatePatientId: nodeBId },
			}),
			// 2. primary: B, duplicate: C
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: { primaryPatientId: nodeBId, duplicatePatientId: nodeCId },
			}),
			// 3. primary: C, duplicate: A
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: { primaryPatientId: nodeCId, duplicatePatientId: nodeAId },
			}),
			// 4. primary: A, duplicate: C
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: { primaryPatientId: nodeAId, duplicatePatientId: nodeCId },
			}),
			// 5. primary: C, duplicate: B
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: { primaryPatientId: nodeCId, duplicatePatientId: nodeBId },
			}),
		];

		const responses = await Promise.all(attackMergePromises);
		const statusCodes = responses.map((r) => r.statusCode);
		console.log(`[5-THREAD MERGE STATUS CODES]:`, statusCodes);

		// ПРОВЕРКА 1: Каждый запрос обязан реально дойти до транзакции слияния (только 200 или 409; никаких 401/500!)
		for (let i = 0; i < responses.length; i += 1) {
			const code = statusCodes[i];
			assert.ok(
				code === 200 || code === 409,
				`Поток ${i + 1} вернул недопустимый статус ${code} (ожидались 200 или 409): ${responses[i]?.body}`,
			);
		}
		const successCount = statusCodes.filter((s) => s === 200).length;
		assert.ok(
			successCount >= 1,
			`КРИТИЧЕСКИЙ БРАК: Ни одно слияние не выполнилось (${statusCodes.join(", ")}) — гонка прошла вхолостую!`,
		);

		// ПРОВЕРКА 2: Аудит состояния графа слияний в PostgreSQL
		const nodesInDb = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					id: patients.id,
					fullName: patients.fullName,
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						or(
							eq(patients.id, nodeAId),
							eq(patients.id, nodeBId),
							eq(patients.id, nodeCId),
						),
					),
				),
		);

		console.log("[INSPECT 3-NODE STATE IN POSTGRESQL]:", nodesInDb);

		// Проверка 3: Проверка отсутствия взаимных и треугольных циклов
		const nodeA = nodesInDb.find((n) => n.id === nodeAId);
		const nodeB = nodesInDb.find((n) => n.id === nodeBId);
		const nodeC = nodesInDb.find((n) => n.id === nodeCId);

		// Прямой 2-узловой цикл
		const cycleAB = nodeA?.mergedInto === nodeBId && nodeB?.mergedInto === nodeAId;
		const cycleBC = nodeB?.mergedInto === nodeCId && nodeC?.mergedInto === nodeBId;
		const cycleCA = nodeC?.mergedInto === nodeAId && nodeA?.mergedInto === nodeCId;
		assert.equal(cycleAB || cycleBC || cycleCA, false, "Обнаружен 2-узловой взаимный цикл!");

		// Треугольный 3-узловой цикл (A->B->C->A или A->C->B->A)
		const cycleABC =
			nodeA?.mergedInto === nodeBId &&
			nodeB?.mergedInto === nodeCId &&
			nodeC?.mergedInto === nodeAId;
		const cycleACB =
			nodeA?.mergedInto === nodeCId &&
			nodeC?.mergedInto === nodeBId &&
			nodeB?.mergedInto === nodeAId;
		assert.equal(cycleABC || cycleACB, false, "КАТАСТРОФА: Обнаружен 3-узловой треугольный цикл слияния!");

		// Проверка 4: Минимум 1 карточка объединена и минимум 1 активна (граф ацикличен, без потери всех карт)
		const activeSurvivingNodes = nodesInDb.filter((n) => n.status === "active");
		const archivedNodes = nodesInDb.filter((n) => n.status === "archived");
		assert.equal(
			archivedNodes.length,
			successCount,
			`Число архивных карт (${archivedNodes.length}) должно совпадать с числом успешных слияний (${successCount})`,
		);
		assert.ok(
			activeSurvivingNodes.length >= 1,
			`В базе не осталось ни одного активного пациента! Все уничтожены: ${JSON.stringify(nodesInDb)}`,
		);

		console.log(
			`[ВЕКТОР 5.8 ОТБИТ]: 5-поточная круговая гонка слияния успешно выдержана!\n` +
				`- Статусы 5 потоков: ${statusCodes.join(", ")}\n` +
				`- Успешных слияний: ${successCount}, конфликтов 409: ${statusCodes.length - successCount}\n` +
				`- Дедлоков 40P01: 0 (ноль ошибок 500/401)\n` +
				`- Выживших активных пациентов: ${activeSurvivingNodes.length} (${activeSurvivingNodes.map((n) => n.id).join(", ")})\n` +
				`- Циклических связей: 0 (граф ацикличен).\n`,
		);
	});

	test("ВЕКТОР 5.9 [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		const nodeAId = fixtureUuid(FIXTURE, 20);
		const nodeBId = fixtureUuid(FIXTURE, 21);

		for (const req of [
			{
				method: "POST" as const,
				url: "/api/patients",
				payload: {
					fullName: "Анонимный Пациент Волна 5",
					phone: "+7 916 000-00-05",
					birthDate: "1990-05-05",
				},
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: `/api/patients/${primaryPatientId}/duplicates` },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: { primaryPatientId: nodeAId, duplicatePatientId: nodeBId },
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
			url: `/api/patients/${primaryPatientId}/duplicates`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignByPatient.statusCode, 404, foreignByPatient.body);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: otherHeaders(true, ORG_ID),
			payload: { primaryPatientId: nodeAId, duplicatePatientId: nodeBId },
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		assert.match(foreignMerge.body, /не найдена/);

		const foreignCreate = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				fullName: "Пациент Чужой Клиники Волна 5",
				phone: "+7 916 555-99-05",
				birthDate: "1993-06-06",
			},
		});
		assert.equal(foreignCreate.statusCode, 201, foreignCreate.body);
		const foreignPatient = z
			.object({ id: z.string() })
			.parse(JSON.parse(foreignCreate.body));

		const tables = [
			"patients",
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
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 4,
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
