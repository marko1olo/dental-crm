import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	clinics,
	organizations,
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
 * PROSECUTOR 2: ТРЕТЬЯ ВОЛНА АТАКИ — ВАРИАЦИИ ФОРМАТОВ СНИЛС И ТЕЛЕФОНОВ
 * ============================================================================
 *
 * Цель атаки:
 * 1. Проверить инвариантность СНИЛС:
 *    - Стандартный масочный формат: "123-456-789 01"
 *    - Слитный формат из 11 цифр: "12345678901"
 *    - Дефисный формат: "123-456-789-01"
 *    - Размещение СНИЛС в корне запроса против administrativeProfile.snils
 *    - Опечатка в 1 цифру контрольного числа при том же ФИО и дате рождения.
 *
 * 2. Проверить инвариантность форматов телефонных номеров:
 *    - Канонический международный: "+7 (999) 111-22-33"
 *    - Национальный через 8: "89991112233"
 *    - Префикс 7 без плюса: "79991112233"
 *    - Слитный международный: "+79991112233"
 *    - Разделители точками/пробелами: "+7.999.111.22.33"
 *    - Опечатка в 1 цифре телефона при совпадающем ФИО и дате рождения.
 */

const FIXTURE = "prosecutorThirdWave";
const TEST_SECRET = "prosecutor-third-wave-secret----".padEnd(48, "t");
const ORG_ID = fixtureUuid(FIXTURE, 1);
const CLINIC_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const OTHER_CLINIC_ID = fixtureUuid(FIXTURE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);

describe("PROSECUTOR 2: ТРЕТЬЯ ВОЛНА АТАКИ (ФОРМАТЫ СНИЛС И ТЕЛЕФОНОВ)", () => {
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
	let firstPatientId = "";
	let secondPatientId = "";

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
					name: "Клиника аудита форматов СНИЛС и телефонов (Prosecutor 2 Wave 3)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Отделение нормализации",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Стандартов С.А.",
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
					name: "Чужая клиника форматов (Prosecutor 2 Wave 3)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Волна 3",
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
					fullName: "Доктор Стандартов С.А.",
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
					fullName: "Чужой Врач Волна 3",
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
	// СЕКТОР 1: СТРЕСС-АТАКА НА ФОРМАТЫ СНИЛС
	// =========================================================================

	test("ВЕКТОР 3.1: Создание первичного пациента со стандартным СНИЛС ('123-456-789 01')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Кузнецов Артем Валерьевич",
				birthDate: "1983-04-10",
				phone: "+7 916 555-01-01",
				snils: "123-456-789 01",
				administrativeProfile: {
					snils: "123-456-789 01",
				},
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		firstPatientId = body.id;
	});

	test("ВЕКТОР 3.2 [АТАКА]: Слитный СНИЛС ('12345678901') при совпадающем ФИО", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Кузнецов Артем Валерьевич",
				snils: "12345678901",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Слитный СНИЛС обошел дедупликацию (${response.statusCode}) вместо 409: ${response.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 3.2 ОТБИТ]: Слитный СНИЛС заблокирован кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 3.3 [АТАКА]: Дефисный СНИЛС ('123-456-789-01') в administrativeProfile.snils", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Кузнецов Артем Валерьевич",
				administrativeProfile: {
					snils: "123-456-789-01",
				},
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Дефисный СНИЛС обошел дедупликацию (${response.statusCode}) вместо 409: ${response.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 3.3 ОТБИТ]: Дефисный СНИЛС заблокирован кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 3.4 [АТАКА]: СНИЛС с опечаткой в 1 цифру при совпадающем ФИО и ДР", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Кузнецов Артем Валерьевич",
				birthDate: "1983-04-10",
				snils: "123-456-789 02", // опечатка в последней цифре
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Совпадение ФИО и ДР при опечатке в СНИЛС не заблокировано (${response.statusCode})`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 3.4 ОТБИТ]: Опечатка в СНИЛС при совпадении ФИО и ДР заблокирована кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	// =========================================================================
	// СЕКТОР 2: СТРЕСС-АТАКА НА ФОРМАТЫ ТЕЛЕФОНОВ
	// =========================================================================

	test("ВЕКТОР 3.5: Создание первичного пациента с телефоном '+7 (999) 111-22-33'", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				birthDate: "1994-08-25",
				phone: "+7 (999) 111-22-33",
			},
		});

		assert.equal(response.statusCode, 201, response.body);
		const body = z.object({ id: z.string() }).parse(JSON.parse(response.body));
		assert.ok(body.id);
		secondPatientId = body.id;
	});

	test("ВЕКТОР 3.6 [АТАКА]: Телефон через национальную восьмёрку ('89991112233')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				phone: "89991112233",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Формат 8999... создал клон (${response.statusCode}) вместо 409: ${response.body}`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 3.6 ОТБИТ]: Телефон 89991112233 заблокирован кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 3.7 [АТАКА]: Международный номер без плюса ('79991112233')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				phone: "79991112233",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Формат 7999... создал клон (${response.statusCode}) вместо 409`,
		);
		console.log(`[ВЕКТОР 3.7 ОТБИТ]: Телефон 79991112233 заблокирован кодом 409`);
	});

	test("ВЕКТОР 3.8 [АТАКА]: Слитный международный '+79991112233'", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				phone: "+79991112233",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Слитный +7999... создал клон (${response.statusCode}) вместо 409`,
		);
		console.log(`[ВЕКТОР 3.8 ОТБИТ]: Телефон +79991112233 заблокирован кодом 409`);
	});

	test("ВЕКТОР 3.9 [АТАКА]: Разделители точками ('+7.999.111.22.33')", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				phone: "+7.999.111.22.33",
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Телефон с точками создал клон (${response.statusCode}) вместо 409`,
		);
		console.log(`[ВЕКТОР 3.9 ОТБИТ]: Телефон с точками заблокирован кодом 409`);
	});

	test("ВЕКТОР 3.10 [АТАКА]: Опечатка в 1 цифру телефона при совпадающем ФИО и дате рождения", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: orgHeaders(true),
			payload: {
				fullName: "Морозов Денис Олегович",
				birthDate: "1994-08-25",
				phone: "+7 999 111-22-34", // опечатка в последней цифре: 4 вместо 3
			},
		});

		assert.equal(
			response.statusCode,
			409,
			`КРИТИЧЕСКИЙ БРАК: Опечатка в 1 цифру телефона при совпадающем ФИО и ДР создала клон (${response.statusCode}) вместо 409`,
		);
		const body = z
			.object({ error: z.string(), matchConfidencePercent: z.number().optional() })
			.parse(JSON.parse(response.body));
		assert.equal(body.error, "PatientDuplicateError");
		console.log(
			`[ВЕКТОР 3.10 ОТБИТ]: Опечатка в 1 цифру номера при совпадении ФИО и ДР заблокирована кодом 409 (уверенность ${body.matchConfidencePercent}%)`,
		);
	});

	test("ВЕКТОР 3.11 [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		for (const req of [
			{
				method: "POST" as const,
				url: "/api/patients",
				payload: {
					fullName: "Анонимный Пациент Волна 3",
					phone: "+7 916 000-00-03",
					birthDate: "1990-03-03",
				},
			},
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: `/api/patients/${firstPatientId}/duplicates` },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: {
					primaryPatientId: firstPatientId,
					duplicatePatientId: secondPatientId,
				},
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
			url: `/api/patients/${firstPatientId}/duplicates`,
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignByPatient.statusCode, 404, foreignByPatient.body);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				primaryPatientId: firstPatientId,
				duplicatePatientId: secondPatientId,
			},
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);
		assert.match(foreignMerge.body, /не найдена/);

		const foreignCreate = await app.inject({
			method: "POST",
			url: "/api/patients",
			headers: otherHeaders(true, ORG_ID),
			payload: {
				fullName: "Пациент Чужой Клиники Волна 3",
				phone: "+7 916 555-99-03",
				birthDate: "1993-05-05",
			},
		});
		assert.equal(foreignCreate.statusCode, 201, foreignCreate.body);
		const foreignPatient = z
			.object({ id: z.string() })
			.parse(JSON.parse(foreignCreate.body));

		const tables = ["patients", "staff_sessions"];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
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
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					2,
				);
			},
		);
	});
});
