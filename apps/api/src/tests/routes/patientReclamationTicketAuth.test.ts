import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	organizations,
	patientReclamations,
	patients,
	patientTaskTickets,
	users,
} from "../../db/schema.js";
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
 * ЧТО ЗАКРЕПЛЕНО ЗДЕСЬ.
 *
 * 1. Восемь маршрутов рекламаций и задач различают «входа нет» (AuthRequired)
 *    и «вход не принят» (AuthExpired) с понятным сообщением для пользователя.
 * 2. Заголовок x-organization-id не заменяет подписанный токен.
 * 3. Реальная изоляция PG18 между двумя организациями и FORCE RLS.
 */

const NAMESPACE = "patientReclamationTicketAuth";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const ADMIN_USER_ID = fixtureUuid(NAMESPACE, 3);
const ORG_FOREIGN = fixtureUuid(NAMESPACE, 101);
const FOREIGN_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const FOREIGN_ADMIN_ID = fixtureUuid(NAMESPACE, 103);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const RECORD_ID = fixtureUuid(NAMESPACE, 11);
const TEST_SECRET = "jj3-reclamation-ticket-auth-secret-".padEnd(48, "z");

type Probe = { method: "GET" | "POST" | "PUT" | "DELETE"; url: string };

const reclamationAndTicketRoutes: readonly Probe[] = [
	{ method: "GET", url: `/api/patients/${PATIENT_ID}/reclamations` },
	{ method: "POST", url: `/api/patients/${PATIENT_ID}/reclamations` },
	{
		method: "PUT",
		url: `/api/patients/${PATIENT_ID}/reclamations/${RECORD_ID}`,
	},
	{
		method: "DELETE",
		url: `/api/patients/${PATIENT_ID}/reclamations/${RECORD_ID}`,
	},
	{ method: "GET", url: `/api/patients/${PATIENT_ID}/tickets` },
	{ method: "POST", url: `/api/patients/${PATIENT_ID}/tickets` },
	{ method: "PUT", url: `/api/patients/${PATIENT_ID}/tickets/${RECORD_ID}` },
	{ method: "DELETE", url: `/api/patients/${PATIENT_ID}/tickets/${RECORD_ID}` },
];

describe("рекламации и задачи различают «входа нет» и «вход не принят» + FORCE RLS", () => {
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

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, ORG_FOREIGN]);

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		foreignClinicToken = signToken(
			{ organizationId: ORG_FOREIGN, clinicId: FOREIGN_CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника рекламаций" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Филиал" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Рекламаций",
					role: "administrator",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Рекламаций Тест",
				birthDate: "1986-04-05",
				phone: "+79993000010",
			});
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_FOREIGN, name: "Чужая клиника рекламаций" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: FOREIGN_CLINIC_ID,
					organizationId: ORG_FOREIGN,
					name: "Чужой филиал",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_ADMIN_ID,
					organizationId: ORG_FOREIGN,
					fullName: "Чужой Администратор",
					role: "administrator",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_USER_ID,
					fullName: "Администратор Рекламаций",
					role: "administrator",
					canSignMedicalRecords: false,
					isMedicalWorker: false,
				},
			})
		).staffToken;

		foreignStaffToken = (
			await issueStaffSession({
				organizationId: ORG_FOREIGN,
				user: {
					id: FOREIGN_ADMIN_ID,
					fullName: "Чужой Администратор",
					role: "administrator",
					canSignMedicalRecords: false,
					isMedicalWorker: false,
				},
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPatientRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(FOREIGN_ADMIN_ID, ORG_FOREIGN);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_FOREIGN]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("без удостоверения все восемь маршрутов отвечают 401 AuthRequired с текстом", async () => {
		const observed: string[] = [];
		for (const route of reclamationAndTicketRoutes) {
			const response = await app.inject({
				method: route.method,
				url: route.url,
				payload: {},
			});
			const body = response.json() as { error?: string; message?: string };
			observed.push(
				`${route.method} ${route.url} -> ${response.statusCode} ${body.error}`,
			);
			assert.equal(
				response.statusCode,
				401,
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.equal(body.error, "AuthRequired");
			assert.match(String(body.message), /Войдите в кабинет клиники/);
		}
		assert.equal(observed.length, 8);
	});

	test("негодный токен отвечает AuthExpired и советует войти заново, а не идти к администратору", async () => {
		for (const route of reclamationAndTicketRoutes) {
			const response = await app.inject({
				method: route.method,
				url: route.url,
				payload: {},
				headers: { [CLINIC_TOKEN_HEADER]: `${clinicToken}X` },
			});
			const body = response.json() as { error?: string; message?: string };
			assert.equal(
				response.statusCode,
				401,
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.equal(
				body.error,
				"AuthExpired",
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.match(String(body.message), /Войдите в кабинет клиники заново/);
		}
	});

	test("истёкший токен кабинета не принимается", async () => {
		const expired = signToken({ organizationId: ORG_ID }, TEST_SECRET, -60);
		const response = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/tickets`,
			headers: { [CLINIC_TOKEN_HEADER]: expired },
		});

		assert.equal(response.statusCode, 401);
		assert.equal((response.json() as { error?: string }).error, "AuthExpired");
	});

	test("заголовок организации не заменяет токен при DENTE_DEV_ALLOW_HEADER_ORG=0", async () => {
		for (const route of reclamationAndTicketRoutes) {
			const response = await app.inject({
				method: route.method,
				url: route.url,
				payload: {},
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					...(route.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
				},
			});

			assert.equal(
				response.statusCode,
				401,
				`${route.method} ${route.url}: ${response.body}`,
			);
			assert.equal(
				(response.json() as { error?: string }).error,
				"AuthRequired",
			);
		}
	});

	test("PG18 и FORCE RLS: чужая организация с подменённым x-organization-id получает 404 на всех 8 маршрутах", async () => {
		const ownHeaders: Record<string, string> = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			"content-type": "application/json",
		};

		const createRec = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: { ...ownHeaders, "idempotency-key": randomUUID() },
			payload: {
				complicationDetails: "Обращение по гарантии",
				doctorId: ADMIN_USER_ID,
			},
		});
		assert.equal(createRec.statusCode, 201, createRec.body);
		const recId = String((createRec.json() as { id: string }).id);

		const createTicket = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/tickets`,
			headers: { ...ownHeaders, "idempotency-key": randomUUID() },
			payload: {
				title: "Перезвонить пациенту",
				assignedToId: ADMIN_USER_ID,
			},
		});
		assert.equal(createTicket.statusCode, 201, createTicket.body);
		const ticketId = String((createTicket.json() as { id: string }).id);

		const ownRecs = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: ownHeaders,
		});
		assert.equal(ownRecs.statusCode, 200, ownRecs.body);
		assert.equal((ownRecs.json() as unknown[]).length, 1);

		const ownTickets = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/tickets`,
			headers: ownHeaders,
		});
		assert.equal(ownTickets.statusCode, 200, ownTickets.body);
		assert.equal((ownTickets.json() as unknown[]).length, 1);

		const foreignHeaders: Record<string, string> = {
			[CLINIC_TOKEN_HEADER]: foreignClinicToken,
			[STAFF_TOKEN_HEADER]: foreignStaffToken,
			[ORGANIZATION_HEADER]: ORG_ID,
			organizationid: ORG_ID,
		};

		const crossProbes: Array<{
			method: "GET" | "POST" | "PUT" | "DELETE";
			url: string;
			payload?: Record<string, unknown>;
		}> = [
			{ method: "GET", url: `/api/patients/${PATIENT_ID}/reclamations` },
			{
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/reclamations`,
				payload: { complicationDetails: "Подмена", doctorId: FOREIGN_ADMIN_ID },
			},
			{
				method: "PUT",
				url: `/api/patients/${PATIENT_ID}/reclamations/${recId}`,
				payload: { status: "resolved" },
			},
			{
				method: "DELETE",
				url: `/api/patients/${PATIENT_ID}/reclamations/${recId}`,
			},
			{ method: "GET", url: `/api/patients/${PATIENT_ID}/tickets` },
			{
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/tickets`,
				payload: { title: "Подмена", assignedToId: FOREIGN_ADMIN_ID },
			},
			{
				method: "PUT",
				url: `/api/patients/${PATIENT_ID}/tickets/${ticketId}`,
				payload: { status: "completed" },
			},
			{
				method: "DELETE",
				url: `/api/patients/${PATIENT_ID}/tickets/${ticketId}`,
			},
		];

		for (const probe of crossProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...foreignHeaders,
					...(probe.payload ? { "content-type": "application/json" } : {}),
					...(probe.method !== "GET" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				404,
				`${probe.method} ${probe.url}: ${res.body}`,
			);
		}

		const tables = ["patients", "patient_reclamations", "patient_task_tickets"];

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_FOREIGN, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientTaskTickets.id }).from(patientTaskTickets).where(eq(patientTaskTickets.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: patientTaskTickets.id }).from(patientTaskTickets).where(eq(patientTaskTickets.organizationId, ORG_ID))).length,
					1,
				);
			},
		);
	});
});
