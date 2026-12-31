import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import { patientDuplicateDecisions } from "../../db/patientsSchema.js";
import { withSuperuserBypass } from "../../db/rls.js";
import {
	appointments,
	clinics,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientCommunicationConsents,
	patients,
	payments,
	users,
	visits,
} from "../../db/schema.js";
import { registerPatientDuplicateRoutes } from "../../routes/patientDuplicates.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { nameKey } from "../../services/patients/duplicateDetection.js";
import { patientReferenceColumns } from "../../services/patients/patientMerge.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * Разбор дублей пациентов по живому PostgreSQL 18.
 *
 * ГЛАВНОЕ, ЧТО ПРОВЕРЯЕТСЯ:
 *   1. Совпадение телефона само по себе дублем не считается — родственники
 *      записаны на один номер.
 *   2. Одинаковое имя при РАЗНЫХ датах рождения — это разные люди.
 *   3. После слияния ни одна запись не потеряна и не осталась у дубля.
 *   4. Карточка не удаляется, а становится архивной ссылкой.
 *   5. Заполненные поля основной карточки не перетираются.
 *   6. Подписанные токены, запрет подмены x-organization-id и FORCE RLS.
 */

const NAMESPACE = "patientDuplicates";
const TEST_SECRET = "patient-duplicates-route-secret-".padEnd(48, "d");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 3);
const ALIEN_ORG_ID = fixtureUuid(NAMESPACE, 101);
const ALIEN_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const ALIEN_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);

// Пара настоящих дублей: то же имя, та же дата рождения.
const DUP_PRIMARY = fixtureUuid(NAMESPACE, 11);
const DUP_SECOND = fixtureUuid(NAMESPACE, 12);
// Родственники: один телефон, разные имена и даты рождения.
const KIN_MOTHER = fixtureUuid(NAMESPACE, 21);
const KIN_CHILD = fixtureUuid(NAMESPACE, 22);
// Полные тёзки с разными датами рождения — разные люди.
const TWIN_A = fixtureUuid(NAMESPACE, 31);
const TWIN_B = fixtureUuid(NAMESPACE, 32);

const VISIT_ID = fixtureUuid(NAMESPACE, 41);
const APPOINTMENT_ID = fixtureUuid(NAMESPACE, 51);
const PAYMENT_ID = fixtureUuid(NAMESPACE, 61);
const PAT_X = fixtureUuid(NAMESPACE, 71);
const PAT_Y = fixtureUuid(NAMESPACE, 72);

describe("нормализация имени", () => {
	test("регистр, «ё» и лишние пробелы не мешают сравнению", () => {
		assert.equal(
			nameKey("Иванов  Пётр   Сергеевич"),
			nameKey("иванов петр сергеевич"),
		);
		assert.equal(nameKey("СЕМЁНОВА Анна"), nameKey("Семенова Анна"));
		assert.equal(nameKey("Петрова-Водкина, Анна"), "анна водкина петрова");
		assert.equal(
			nameKey("Петрова-Водкина, Анна"),
			nameKey("Водкина-Петрова Анна"),
		);
	});
});

describe("связи карточки пациента в базе", () => {
	test("список ссылок берётся из каталога и не пуст", async () => {
		const columns = await withSuperuserBypass((tx) => patientReferenceColumns(tx));

		assert.ok(
			columns.length >= 30,
			`найдено всего ${columns.length} ссылок — каталог прочитан не полностью`,
		);
		const names = new Set(
			columns.map((column) => `${column.tableName}.${column.columnName}`),
		);
		for (const required of [
			"appointments.patient_id",
			"visits.patient_id",
			"payments.patient_id",
			"treatment_items.patient_id",
			"imaging_studies.patient_id",
			"communication_outbox.patient_id",
		]) {
			assert.ok(names.has(required), `в списке ссылок нет ${required}`);
		}
	});
});

describe("поиск и слияние дублей", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let alienClinicToken = "";
	let alienStaffToken = "";

	function orgHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function alienHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: alienClinicToken,
			[STAFF_TOKEN_HEADER]: alienStaffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	async function resetPatientsAndPurge(): Promise<void> {
		await withFixtureTenant(ORG_ID, async () => {
			// Ссылка карточки на карточку снимается до каталожной уборки.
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
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerPatientDuplicateRoutes(app);
		await app.ready();

		await resetPatientsAndPurge();

		await withFixtureTenant(ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника дублей" })
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главная",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Тестовый",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();

			await db
				.insert(patients)
				.values([
					{
						id: DUP_PRIMARY,
						organizationId: ORG_ID,
						fullName: "Орлова Марина Петровна",
						birthDate: "1985-04-12",
						phone: null,
						notes: "Аллергия на лидокаин",
					},
					{
						id: DUP_SECOND,
						organizationId: ORG_ID,
						fullName: "орлова  марина петровна",
						birthDate: "1985-04-12",
						phone: "+7 916 500-10-20",
						email: "orlova@example.ru",
					},
					{
						id: KIN_MOTHER,
						organizationId: ORG_ID,
						fullName: "Ковалёва Ольга Ивановна",
						birthDate: "1978-02-03",
						phone: "+7 916 700-30-40",
					},
					{
						id: KIN_CHILD,
						organizationId: ORG_ID,
						fullName: "Ковалёв Артём Сергеевич",
						birthDate: "2012-09-15",
						phone: "89167003040",
					},
					{
						id: TWIN_A,
						organizationId: ORG_ID,
						fullName: "Смирнов Иван Иванович",
						birthDate: "1990-01-01",
					},
					{
						id: TWIN_B,
						organizationId: ORG_ID,
						fullName: "Смирнов Иван Иванович",
						birthDate: "1975-06-20",
					},
				])
				.onConflictDoNothing();

			await db
				.insert(appointments)
				.values({
					id: APPOINTMENT_ID,
					organizationId: ORG_ID,
					patientId: DUP_SECOND,
					doctorUserId: DOCTOR_ID,
					status: "completed",
					startsAt: new Date("2026-07-10T09:00:00Z"),
					endsAt: new Date("2026-07-10T10:00:00Z"),
				})
				.onConflictDoNothing();
			await db
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: DUP_SECOND,
					status: "signed",
				})
				.onConflictDoNothing();
			await db
				.insert(payments)
				.values({
					id: PAYMENT_ID,
					organizationId: ORG_ID,
					patientId: DUP_SECOND,
					visitId: VISIT_ID,
					amountKopecks: 540_000n,
					status: "paid",
				})
				.onConflictDoNothing();
			await db
				.insert(patientCommunicationConsents)
				.values([
					{
						organizationId: ORG_ID,
						patientId: DUP_PRIMARY,
						channel: "sms",
						scope: "service",
						state: "granted",
						source: "contract",
					},
					{
						organizationId: ORG_ID,
						patientId: DUP_SECOND,
						channel: "sms",
						scope: "service",
						state: "revoked",
						source: "staff",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ALIEN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ALIEN_ORG_ID, name: "Чужая клиника дублей" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: ALIEN_CLINIC_ID,
					organizationId: ALIEN_ORG_ID,
					name: "Чужой филиал",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ALIEN_DOCTOR_ID,
					organizationId: ALIEN_ORG_ID,
					fullName: "Чужой Врач Тестовый",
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
		alienClinicToken = signToken(
			{ organizationId: ALIEN_ORG_ID, clinicId: ALIEN_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Тестовый",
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
					fullName: "Чужой Врач Тестовый",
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
		await app?.close();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("настоящий дубль находится с высокой уверенностью", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: orgHeaders(),
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		const pair = body.candidates.find(
			(candidate: { leftPatientId: string; rightPatientId: string }) =>
				[candidate.leftPatientId, candidate.rightPatientId].includes(
					DUP_PRIMARY,
				) &&
				[candidate.leftPatientId, candidate.rightPatientId].includes(
					DUP_SECOND,
				),
		);
		assert.ok(pair, `дубль не найден: ${JSON.stringify(body.candidates)}`);
		assert.equal(pair.reason, "same_name_and_birth_date");
		assert.ok(pair.confidence >= 0.9);
		assert.equal(pair.caution, null);
	});

	test("родственники на одном номере — не дубль, и это сказано словами", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: orgHeaders(),
		});
		const body = JSON.parse(response.body);

		const pair = body.candidates.find(
			(candidate: { leftPatientId: string; rightPatientId: string }) =>
				[candidate.leftPatientId, candidate.rightPatientId].includes(
					KIN_MOTHER,
				) &&
				[candidate.leftPatientId, candidate.rightPatientId].includes(KIN_CHILD),
		);
		assert.equal(
			pair,
			undefined,
			`родственники предложены как дубль: ${JSON.stringify(pair)}`,
		);
		assert.ok(body.note.includes("родственники"), body.note);
	});

	test("полные тёзки с разными датами рождения не предлагаются", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: orgHeaders(),
		});
		const body = JSON.parse(response.body);
		const pair = body.candidates.find(
			(candidate: { leftPatientId: string; rightPatientId: string }) =>
				[candidate.leftPatientId, candidate.rightPatientId].includes(TWIN_A) &&
				[candidate.leftPatientId, candidate.rightPatientId].includes(TWIN_B),
		);
		assert.equal(pair, undefined, "разные люди предложены как дубль");
	});

	test("«это разные люди» запоминается и пара исчезает из списка", async () => {
		const dismissed = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: orgHeaders(true),
			payload: {
				leftPatientId: TWIN_A,
				rightPatientId: TWIN_B,
				reason: "разные люди, проверено по паспорту",
			},
		});
		assert.equal(dismissed.statusCode, 200, dismissed.body);

		const response = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: orgHeaders(),
		});
		assert.ok(JSON.parse(response.body).dismissedPairs >= 1);
	});

	test("слияние переносит все записи и ничего не теряет", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: DUP_PRIMARY,
				duplicatePatientId: DUP_SECOND,
				reason: "одна и та же пациентка",
			},
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.ok, true);

		const movedAppointments = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, ORG_ID),
						eq(appointments.patientId, DUP_PRIMARY),
					),
				),
		);
		assert.equal(movedAppointments.length, 1);

		const movedPayments = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ amountKopecks: payments.amountKopecks })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.patientId, DUP_PRIMARY),
					),
				),
		);
		assert.equal(movedPayments.length, 1);
		assert.equal(movedPayments[0]?.amountKopecks, 540_000n);

		const movedVisits = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: visits.id })
				.from(visits)
				.where(
					and(
						eq(visits.organizationId, ORG_ID),
						eq(visits.patientId, DUP_PRIMARY),
					),
				),
		);
		assert.equal(movedVisits.length, 1);

		const leftoverAppointments = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: appointments.id })
				.from(appointments)
				.where(eq(appointments.patientId, DUP_SECOND)),
		);
		assert.equal(leftoverAppointments.length, 0);
		const leftoverPayments = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ id: payments.id })
				.from(payments)
				.where(eq(payments.patientId, DUP_SECOND)),
		);
		assert.equal(leftoverPayments.length, 0);

		assert.ok(
			body.movedRows["appointments.patient_id"] >= 1,
			JSON.stringify(body.movedRows),
		);
		assert.ok(body.summary.includes("Перенесено записей"), body.summary);
	});

	test("конфликт согласий разобран в пользу отзыва (revoked > granted, 152-ФЗ / ФЗ-38)", async () => {
		const consents = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({ state: patientCommunicationConsents.state })
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, ORG_ID),
						eq(patientCommunicationConsents.patientId, DUP_PRIMARY),
						eq(patientCommunicationConsents.channel, "sms"),
					),
				),
		);
		assert.equal(consents.length, 1, JSON.stringify(consents));
		assert.equal(consents[0]?.state, "revoked");
	});

	test("карточка не удалена, а стала архивной ссылкой", async () => {
		const [merged] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					status: patients.status,
					mergedInto: patients.mergedIntoPatientId,
					notes: patients.notes,
				})
				.from(patients)
				.where(eq(patients.id, DUP_SECOND)),
		);

		assert.ok(merged, "карточка дубля удалена — этого делать нельзя");
		assert.equal(merged?.status, "archived");
		assert.equal(merged?.mergedInto, DUP_PRIMARY);
		assert.ok(merged?.notes?.includes("объединена"), merged?.notes ?? "");
	});

	test("пустые поля основной карточки дозаполнены, заполненные не тронуты", async () => {
		const [primary] = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					phone: patients.phone,
					email: patients.email,
					notes: patients.notes,
				})
				.from(patients)
				.where(eq(patients.id, DUP_PRIMARY)),
		);

		assert.equal(primary?.phone, "+7 916 500-10-20");
		assert.equal(primary?.email, "orlova@example.ru");
		assert.ok(
			primary?.notes?.includes("Аллергия на лидокаин"),
			primary?.notes ?? "",
		);
	});

	test("повторное слияние той же карточки отклоняется", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: DUP_PRIMARY,
				duplicatePatientId: DUP_SECOND,
			},
		});
		assert.equal(response.statusCode, 409, response.body);
		assert.ok(JSON.parse(response.body).message.includes("уже объединена"));
	});

	test("слияние карточки с самой собой отклоняется", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: { primaryPatientId: KIN_MOTHER, duplicatePatientId: KIN_MOTHER },
		});
		assert.equal(response.statusCode, 400, response.body);
	});

	test("карточка чужой организации не сливается", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: alienHeaders(true, ORG_ID),
			payload: { primaryPatientId: KIN_MOTHER, duplicatePatientId: KIN_CHILD },
		});
		assert.equal(response.statusCode, 409, response.body);
		assert.ok(JSON.parse(response.body).message.includes("не найдена"));
	});

	test("дубли конкретной карточки доступны отдельно", async () => {
		const response = await app.inject({
			method: "GET",
			url: `/api/patients/${KIN_MOTHER}/duplicates`,
			headers: orgHeaders(),
		});
		assert.equal(response.statusCode, 200, response.body);
		assert.equal(JSON.parse(response.body).patientId, KIN_MOTHER);
	});

	test("обратное слияние в уже объединённую карточку (B -> A) отклоняется", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: orgHeaders(true),
			payload: {
				primaryPatientId: DUP_SECOND,
				duplicatePatientId: DUP_PRIMARY,
			},
		});
		assert.equal(response.statusCode, 409, response.body);
		const err = JSON.parse(response.body);
		assert.ok(
			err.message.includes("уже объединена") ||
				err.message.includes("Основная карточка сама объединена"),
			err.message,
		);
	});

	test("параллельные встречные слияния (A -> B и B -> A) не вызывают deadlock и не создают цикл", async () => {
		await withFixtureTenant(ORG_ID, async () => {
			await db.insert(patients).values([
				{
					id: PAT_X,
					organizationId: ORG_ID,
					fullName: "Параллельный Пациент X",
					birthDate: "1990-01-01",
					phone: "+7 999 111-22-33",
				},
				{
					id: PAT_Y,
					organizationId: ORG_ID,
					fullName: "Параллельный Пациент Y",
					birthDate: "1990-01-01",
					phone: "+7 999 111-22-33",
				},
			]);
		});

		const [res1, res2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: {
					primaryPatientId: PAT_Y,
					duplicatePatientId: PAT_X,
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/patients/duplicates/merge",
				headers: orgHeaders(true),
				payload: {
					primaryPatientId: PAT_X,
					duplicatePatientId: PAT_Y,
				},
			}),
		]);

		const statuses = [res1.statusCode, res2.statusCode].sort();
		assert.deepEqual(
			statuses,
			[200, 409],
			`Ожидались статусы [200, 409], получены: [${res1.statusCode}, ${res2.statusCode}]`,
		);

		const dbRows = await withFixtureTenant(ORG_ID, async () =>
			db
				.select({
					id: patients.id,
					mergedInto: patients.mergedIntoPatientId,
					status: patients.status,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_ID),
						inArray(patients.id, [PAT_X, PAT_Y]),
					),
				),
		);

		const dbX = dbRows.find((r) => r.id === PAT_X);
		const dbY = dbRows.find((r) => r.id === PAT_Y);
		assert.ok(dbX && dbY, "Обе карточки должны остаться в базе данных");
		const mergedCount = [dbX.mergedInto, dbY.mergedInto].filter(Boolean).length;
		assert.equal(mergedCount, 1, "Ровно одна карточка должна быть объединена");
		assert.ok(
			!(dbX.mergedInto === PAT_Y && dbY.mergedInto === PAT_X),
			"КРИТИЧЕСКИЙ БРАК: Обнаружен взаимный цикл слияния X <-> Y!",
		);
	});

	test("FORCE RLS и защита от подмены x-organization-id для всех 4 маршрутов дублей", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/patients/duplicates" },
			{ method: "GET" as const, url: `/api/patients/${KIN_MOTHER}/duplicates` },
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/merge",
				payload: { primaryPatientId: KIN_MOTHER, duplicatePatientId: KIN_CHILD },
			},
			{
				method: "POST" as const,
				url: "/api/patients/duplicates/dismiss",
				payload: { leftPatientId: KIN_MOTHER, rightPatientId: KIN_CHILD },
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const foreignList = await app.inject({
			method: "GET",
			url: "/api/patients/duplicates",
			headers: alienHeaders(false, ORG_ID),
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		const foreignBody = foreignList.json() as {
			candidates: Array<{ leftPatientId: string; rightPatientId: string }>;
			dismissedPairs: number;
		};
		assert.equal(foreignBody.candidates.length, 0);
		assert.equal(foreignBody.dismissedPairs, 0);

		const foreignByPatient = await app.inject({
			method: "GET",
			url: `/api/patients/${KIN_MOTHER}/duplicates`,
			headers: alienHeaders(false, ORG_ID),
		});
		assert.equal(foreignByPatient.statusCode, 404, foreignByPatient.body);

		const foreignDismiss = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/dismiss",
			headers: alienHeaders(true, ORG_ID),
			payload: { leftPatientId: KIN_MOTHER, rightPatientId: KIN_CHILD },
		});
		assert.equal(foreignDismiss.statusCode, 404, foreignDismiss.body);

		const foreignMerge = await app.inject({
			method: "POST",
			url: "/api/patients/duplicates/merge",
			headers: alienHeaders(true, ORG_ID),
			payload: { primaryPatientId: KIN_MOTHER, duplicatePatientId: KIN_CHILD },
		});
		assert.equal(foreignMerge.statusCode, 409, foreignMerge.body);

		const tables = [
			"patients",
			"patient_duplicate_decisions",
			"patient_archive_reasons_and_blacklists",
			"appointments",
			"visits",
			"payments",
			"patient_communication_consents",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ALIEN_ORG_ID, selectTables: tables },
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
					(await tx.select({ id: patientCommunicationConsents.id }).from(patientCommunicationConsents).where(eq(patientCommunicationConsents.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.ok(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 6,
				);
				assert.ok(
					(await tx.select({ id: patientDuplicateDecisions.id }).from(patientDuplicateDecisions).where(eq(patientDuplicateDecisions.organizationId, ORG_ID))).length >= 2,
				);
				assert.ok(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length >= 1,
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
				assert.equal(
					(await tx.select({ id: patientCommunicationConsents.id }).from(patientCommunicationConsents).where(eq(patientCommunicationConsents.organizationId, ORG_ID))).length,
					1,
				);
			},
		);
	});
});
