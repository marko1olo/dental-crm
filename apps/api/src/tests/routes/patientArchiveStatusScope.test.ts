import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inMemoryBlacklist } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	clinics,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patients,
	users,
} from "../../db/schema.js";
import {
	patientArchiveRowsBlockBooking,
	registerPatientRoutes,
	selectPatientArchiveRows,
} from "../../routes/patients.js";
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
 * ЧТО ПРОВЕРЯЕТСЯ.
 *
 * 1. Отбор строк архива и черного списка по пациенту (unit + реальный PG18):
 *    GET /api/patients/:patientId/archive-status отдаёт строки только открытого
 *    пациента, а не всей клиники.
 *
 * 2. Аутентификация, защита от подмены заголовка x-organization-id и FORCE RLS
 *    изоляция между организациями в реальном PostgreSQL 18.
 */

const NAMESPACE = "patientArchiveStatusScope";
const ORG_TOKEN = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 3);
const ORG_FOREIGN = fixtureUuid(NAMESPACE, 101);
const FOREIGN_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const FOREIGN_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const PATIENT_MINE = fixtureUuid(NAMESPACE, 11);
const PATIENT_OTHER = fixtureUuid(NAMESPACE, 12);
const BLACKLIST_ROW_ID = fixtureUuid(NAMESPACE, 21);
const TEST_SECRET = "x6-patients-archive-scope-secret-".padEnd(48, "z");

type Row = {
	isBookingBlocked: boolean;
	patientId: string | null;
	patientName: string | null;
	tag: string;
};

function row(
	tag: string,
	patientId: string | null,
	patientName: string | null,
	blocked = true,
): Row {
	return { tag, patientId, patientName, isBookingBlocked: blocked };
}

describe("archive-status отдаёт запрет записи только по открытому пациенту", () => {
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
	let foreignClinicToken = "";
	let foreignStaffToken = "";

	function authHeaders(extra?: Record<string, string>): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		inMemoryBlacklist.delete(`${ORG_TOKEN}:${PATIENT_MINE}`);
		inMemoryBlacklist.delete(`${ORG_TOKEN}:${PATIENT_OTHER}`);

		await purgeFixtureOrganizations([ORG_TOKEN, ORG_FOREIGN]);

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_TOKEN, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		foreignClinicToken = signToken(
			{ organizationId: ORG_FOREIGN, clinicId: FOREIGN_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);

		await withFixtureTenant(ORG_TOKEN, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_TOKEN, name: "Клиника архив-статуса" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_TOKEN, name: "Кабинет" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_USER_ID,
					organizationId: ORG_TOKEN,
					fullName: "Врач Архив Тест",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values([
				{
					id: PATIENT_MINE,
					organizationId: ORG_TOKEN,
					fullName: "Иванов Иван Иванович",
					birthDate: "1990-05-10",
					phone: "+79991000011",
				},
				{
					id: PATIENT_OTHER,
					organizationId: ORG_TOKEN,
					fullName: "Петров Пётр Петрович",
					birthDate: "1988-03-12",
					phone: "+79991000012",
				},
			]);
			await tx.insert(patientArchiveReasonsAndBlacklists).values({
				id: BLACKLIST_ROW_ID,
				organizationId: ORG_TOKEN,
				patientId: PATIENT_OTHER,
				patientName: "Петров Пётр Петрович",
				archiveReason: "Тестовая блокировка записи",
				isBlacklisted: true,
				isBookingBlocked: true,
				warningBadge: "Запрет записи",
			});
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_FOREIGN, name: "Чужая клиника архив-статуса" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: FOREIGN_CLINIC_ID,
					organizationId: ORG_FOREIGN,
					name: "Чужой кабинет",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_DOCTOR_ID,
					organizationId: ORG_FOREIGN,
					fullName: "Чужой Врач Архив Тест",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_TOKEN,
				user: {
					id: DOCTOR_USER_ID,
					fullName: "Врач Архив Тест",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		foreignStaffToken = (
			await issueStaffSession({
				organizationId: ORG_FOREIGN,
				user: {
					id: FOREIGN_DOCTOR_ID,
					fullName: "Чужой Врач Архив Тест",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPatientRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_USER_ID, ORG_TOKEN);
		invalidateStaffSessionCache(FOREIGN_DOCTOR_ID, ORG_FOREIGN);
		inMemoryBlacklist.delete(`${ORG_TOKEN}:${PATIENT_MINE}`);
		inMemoryBlacklist.delete(`${ORG_TOKEN}:${PATIENT_OTHER}`);
		await app?.close();
		await purgeFixtureOrganizations([ORG_TOKEN, ORG_FOREIGN]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("строки чужих пациентов в ответ не попадают", () => {
		const clinicRows: Row[] = [
			row("чужой-по-id", PATIENT_OTHER, "Петров Пётр Петрович"),
			row("мой-по-id", PATIENT_MINE, "Иванов Иван Иванович"),
			row("чужой-без-id", null, "Петров Пётр Петрович"),
		];

		const selected = selectPatientArchiveRows(
			clinicRows,
			PATIENT_MINE,
			"Иванов Иван Иванович",
		);

		assert.deepEqual(
			selected.map((r) => r.tag),
			["мой-по-id"],
		);
	});

	test("одна блокировка в клинике не блокирует всех остальных", () => {
		const clinicRows: Row[] = [
			row("единственная-блокировка", PATIENT_OTHER, "Петров Пётр Петрович"),
		];

		const selected = selectPatientArchiveRows(
			clinicRows,
			PATIENT_MINE,
			"Иванов Иван Иванович",
		);

		assert.deepEqual(selected, []);
		assert.equal(patientArchiveRowsBlockBooking(selected), false);
		assert.equal(
			patientArchiveRowsBlockBooking(
				selectPatientArchiveRows(
					clinicRows,
					PATIENT_OTHER,
					"Петров Пётр Петрович",
				),
			),
			true,
		);
	});

	test("строка без patient_id (до миграции 0136) находится по ФИО, регистр и пробелы не мешают", () => {
		const clinicRows: Row[] = [
			row("старая-строка", null, "  иванов   иван Иванович "),
		];

		assert.equal(
			patientArchiveRowsBlockBooking(
				selectPatientArchiveRows(
					clinicRows,
					PATIENT_MINE,
					"Иванов Иван Иванович",
				),
			),
			true,
		);
	});

	test("тезка не забирает строку, у которой указан чужой patient_id", () => {
		const clinicRows: Row[] = [
			row("чужая-строка-тот-же-ФИО", PATIENT_OTHER, "Иванов Иван Иванович"),
		];

		assert.deepEqual(
			selectPatientArchiveRows(
				clinicRows,
				PATIENT_MINE,
				"Иванов Иван Иванович",
			),
			[],
		);
	});

	test("снятый флаг is_booking_blocked запретом не считается", () => {
		const clinicRows: Row[] = [
			row("архив-без-запрета", PATIENT_MINE, "Иванов Иван Иванович", false),
		];

		const selected = selectPatientArchiveRows(
			clinicRows,
			PATIENT_MINE,
			"Иванов Иван Иванович",
		);

		assert.equal(selected.length, 1);
		assert.equal(patientArchiveRowsBlockBooking(selected), false);
	});

	test("пациент без ФИО не подбирает строки с пустым ФИО", () => {
		const clinicRows: Row[] = [
			row("строка-без-ФИО", null, null),
			row("строка-с-пустым-ФИО", null, "   "),
		];

		assert.deepEqual(
			selectPatientArchiveRows(clinicRows, PATIENT_MINE, null),
			[],
		);
		assert.deepEqual(
			selectPatientArchiveRows(clinicRows, PATIENT_MINE, "   "),
			[],
		);
	});

	test("без удостоверения все семь обработчиков отвечают 401 AuthRequired", async () => {
		const routes: Array<{ method: "GET" | "POST" | "PUT"; url: string }> = [
			{ method: "GET", url: "/api/patients" },
			{ method: "POST", url: "/api/patients" },
			{ method: "PUT", url: `/api/patients/${PATIENT_MINE}` },
			{
				method: "PUT",
				url: `/api/patients/${PATIENT_MINE}/administrative-profile`,
			},
			{
				method: "GET",
				url: `/api/patients/${PATIENT_MINE}/communication-timelines`,
			},
			{ method: "GET", url: `/api/patients/${PATIENT_MINE}/archive-status` },
			{ method: "POST", url: `/api/patients/${PATIENT_MINE}/archive-status` },
		];

		const observed: string[] = [];
		for (const route of routes) {
			const response = await app.inject({
				method: route.method,
				url: route.url,
				payload: {},
			});
			observed.push(
				`${route.method} ${route.url} -> ${response.statusCode} ${response.json().error}`,
			);
			assert.equal(
				response.statusCode,
				401,
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.equal(response.json().error, "AuthRequired");
		}
		assert.equal(observed.length, 7);
	});

	test("заголовок организации не заменяет токен при DENTE_DEV_ALLOW_HEADER_ORG=0", async () => {
		const routes: Array<{ method: "GET" | "POST" | "PUT"; url: string }> = [
			{ method: "GET", url: "/api/patients" },
			{ method: "POST", url: "/api/patients" },
			{ method: "PUT", url: `/api/patients/${PATIENT_MINE}` },
			{
				method: "PUT",
				url: `/api/patients/${PATIENT_MINE}/administrative-profile`,
			},
			{
				method: "GET",
				url: `/api/patients/${PATIENT_MINE}/communication-timelines`,
			},
			{ method: "GET", url: `/api/patients/${PATIENT_MINE}/archive-status` },
			{ method: "POST", url: `/api/patients/${PATIENT_MINE}/archive-status` },
		];
		for (const route of routes) {
			const response = await app.inject({
				method: route.method,
				url: route.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_TOKEN,
					organizationid: ORG_TOKEN,
					...(route.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(route.method !== "GET" ? { payload: {} } : {}),
			});
			assert.equal(
				response.statusCode,
				401,
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.equal(response.json().error, "AuthRequired");
		}
	});

	test("подделанная подпись токена отклонена как AuthExpired", async () => {
		const response = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: { [CLINIC_TOKEN_HEADER]: `${clinicToken}X` },
		});

		assert.equal(response.statusCode, 401);
		assert.equal(response.json().error, "AuthExpired");
	});

	test("токен, подписанный другим секретом, отклонён", async () => {
		const foreignToken = signToken(
			{ organizationId: ORG_FOREIGN },
			`${TEST_SECRET}-other`,
			3600,
		);

		const response = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: { [CLINIC_TOKEN_HEADER]: foreignToken },
		});

		assert.equal(response.statusCode, 401);
		assert.equal(response.json().error, "AuthExpired");
	});

	test("истёкший токен кабинета отклонён", async () => {
		const expired = signToken({ organizationId: ORG_TOKEN }, TEST_SECRET, -60);

		const response = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: { [CLINIC_TOKEN_HEADER]: expired },
		});

		assert.equal(response.statusCode, 401);
		assert.equal(response.json().error, "AuthExpired");
	});

	test("токен без organizationId отклонён", async () => {
		const noOrg = signToken({ userId: DOCTOR_USER_ID }, TEST_SECRET, 3600);

		const response = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: { [CLINIC_TOKEN_HEADER]: noOrg },
		});

		assert.equal(response.statusCode, 401);
		assert.equal(response.json().error, "AuthExpired");
	});

	test("POST archive-status без поля отвечает по-русски, а не именем поля запроса", async () => {
		const response = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_MINE}/archive-status`,
			headers: authHeaders({ "idempotency-key": randomUUID() }),
			payload: {},
		});

		assert.equal(response.statusCode, 400, response.body);
		const body = response.json() as { error?: string; message?: string };
		assert.equal(body.error, "ValidationError");
		assert.equal(
			body.message,
			"Не указано действие: запретить пациенту запись на приём или снять запрет.",
		);
		assert.ok(
			!/isBlacklisted/.test(response.body),
			`имя поля утекло в ответ: ${response.body}`,
		);
	});

	test("POST archive-status с нестроковым значением тоже отклонён до записи", async () => {
		for (const payload of [
			{ isBlacklisted: "true" },
			{ isBlacklisted: 1 },
			{ isBlacklisted: null },
		]) {
			const response = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_MINE}/archive-status`,
				headers: authHeaders({ "idempotency-key": randomUUID() }),
				payload,
			});
			assert.equal(
				response.statusCode,
				400,
				`${JSON.stringify(payload)}: ${response.body}`,
			);
			assert.equal(response.json().error, "ValidationError");
		}
	});

	test("удалённый 2FP-алиас PUT archive-status возвращает 404 (канон — POST)", async () => {
		const response = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_MINE}/archive-status`,
			headers: authHeaders({ "idempotency-key": randomUUID() }),
			payload: { isBlacklisted: true },
		});
		assert.equal(response.statusCode, 404, response.body);
	});

	test("PG18 и FORCE RLS: изоляция archive-status и карточек пациентов при подмене x-organization-id", async () => {
		const cleanRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_MINE}/archive-status`,
			headers: authHeaders(),
		});
		assert.equal(cleanRes.statusCode, 200, cleanRes.body);
		assert.deepEqual(cleanRes.json(), []);

		const blockedRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_OTHER}/archive-status`,
			headers: authHeaders(),
		});
		assert.equal(blockedRes.statusCode, 200, blockedRes.body);
		const blockedRows = blockedRes.json() as Array<{ patientId: string; isBookingBlocked: boolean }>;
		assert.equal(blockedRows.length, 1);
		assert.equal(blockedRows[0]?.patientId, PATIENT_OTHER);
		assert.equal(blockedRows[0]?.isBookingBlocked, true);

		const spoofHeaders: Record<string, string> = {
			[CLINIC_TOKEN_HEADER]: foreignClinicToken,
			[STAFF_TOKEN_HEADER]: foreignStaffToken,
			[ORGANIZATION_HEADER]: ORG_TOKEN,
			organizationid: ORG_TOKEN,
		};

		const foreignList = await app.inject({
			method: "GET",
			url: "/api/patients",
			headers: spoofHeaders,
		});
		assert.equal(foreignList.statusCode, 200, foreignList.body);
		const foreignItems = foreignList.json() as Array<{ id: string }>;
		assert.equal(
			foreignItems.some((p) => p.id === PATIENT_MINE || p.id === PATIENT_OTHER),
			false,
		);

		const foreignGetArchive = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_OTHER}/archive-status`,
			headers: spoofHeaders,
		});
		assert.equal(foreignGetArchive.statusCode, 404, foreignGetArchive.body);

		const foreignPostArchive = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_MINE}/archive-status`,
			headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
			payload: { isBlacklisted: true },
		});
		assert.equal(foreignPostArchive.statusCode, 404, foreignPostArchive.body);

		const foreignPutPatient = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_MINE}`,
			headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
			payload: { fullName: "Попытка подмены" },
		});
		assert.equal(foreignPutPatient.statusCode, 404, foreignPutPatient.body);

		const foreignPutAdmin = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_MINE}/administrative-profile`,
			headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
			payload: {},
		});
		assert.equal(foreignPutAdmin.statusCode, 404, foreignPutAdmin.body);

		const foreignTimelines = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_MINE}/communication-timelines`,
			headers: spoofHeaders,
		});
		assert.equal(foreignTimelines.statusCode, 404, foreignTimelines.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_FOREIGN,
				selectTables: ["patients", "patient_archive_reasons_and_blacklists"],
			},
			async (tx) => {
				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, ORG_TOKEN));
				assert.equal(leakedPatients.length, 0);

				const leakedArchive = await tx
					.select({ id: patientArchiveReasonsAndBlacklists.id })
					.from(patientArchiveReasonsAndBlacklists)
					.where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_TOKEN));
				assert.equal(leakedArchive.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_TOKEN,
				selectTables: ["patients", "patient_archive_reasons_and_blacklists"],
			},
			async (tx) => {
				const ownPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, ORG_TOKEN));
				assert.equal(ownPatients.length, 2);

				const ownArchive = await tx
					.select({ id: patientArchiveReasonsAndBlacklists.id })
					.from(patientArchiveReasonsAndBlacklists)
					.where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_TOKEN));
				assert.equal(ownArchive.length, 1);
			},
		);
	});
});
