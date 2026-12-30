/**
 * СТОРОЖ ТЕЛА: рекламации / задачи / чёрный список.
 *
 * Раньше тела читались bare cast'ом `request.body as { … } | null | undefined`.
 * Zod safeParse после AUTH → 400 с прежними RU текстами.
 * Без токена (включая подменённый x-organization-id) — 401 AuthRequired.
 * Для межтенантной изоляции проверяются чужая организация и FORCE RLS.
 */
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
	patientReclamations,
	patients,
	patientTaskTickets,
	users,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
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

const NAMESPACE = "patientCardBody";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const HEAD_DOCTOR_ID = fixtureUuid(NAMESPACE, 3);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_HEAD_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const RECORD_ID = fixtureUuid(NAMESPACE, 11);
const TEST_SECRET = "jj4-patient-card-body-secret-".padEnd(48, "z");

describe("пациент карта — Zod body (AUTH-first 401; empty → 400 ≠ 500; FORCE RLS)", () => {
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
	let otherClinicToken = "";
	let otherStaffToken = "";

	async function inject(
		method: "POST" | "PUT",
		url: string,
		opts: {
			body?: Record<string, unknown>;
			rawPayload?: string | Buffer | null;
			withAuth?: boolean;
			headers?: Record<string, string>;
		} = {},
	) {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			...opts.headers,
		};
		if (opts.withAuth !== false) {
			headers[CLINIC_TOKEN_HEADER] = clinicToken;
			headers[STAFF_TOKEN_HEADER] = staffToken;
		}
		const payload =
			opts.rawPayload !== undefined
				? (opts.rawPayload ?? undefined)
				: opts.body;
		const response = await app.inject(
			payload === undefined
				? { method, url, headers }
				: { method, url, headers, payload },
		);
		let json: Record<string, unknown> = {};
		const rawBody = response.body.trim();
		const contentTypeHeader = response.headers["content-type"];
		const isJsonContentType =
			typeof contentTypeHeader === "string" &&
			contentTypeHeader.toLowerCase().includes("application/json");
		if (rawBody.length > 0 && (isJsonContentType || rawBody.startsWith("{"))) {
			const parsed: unknown = JSON.parse(rawBody);
			if (isPlainRecord(parsed)) {
				json = parsed;
			}
		}
		return { statusCode: response.statusCode, json, body: response.body };
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		inMemoryBlacklist.delete(`${ORG_ID}:${PATIENT_ID}`);
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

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

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника валидации карты" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Кабинет" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: HEAD_DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Главный Врач Валидации",
					role: "head_doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестов Карты Пациент",
				birthDate: "1991-02-03",
				phone: "+79992000010",
			});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника валидации" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: OTHER_CLINIC_ID, organizationId: OTHER_ORG_ID, name: "Чужой кабинет" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_HEAD_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Главный Врач",
					role: "head_doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: HEAD_DOCTOR_ID,
					fullName: "Главный Врач Валидации",
					role: "head_doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		otherStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_HEAD_DOCTOR_ID,
					fullName: "Чужой Главный Врач",
					role: "head_doctor",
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
		invalidateStaffSessionCache(HEAD_DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_HEAD_DOCTOR_ID, OTHER_ORG_ID);
		inMemoryBlacklist.delete(`${ORG_ID}:${PATIENT_ID}`);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("POST reclamations без токена (и с подменённым x-organization-id) → 401 AuthRequired", async () => {
		const r = await inject("POST", `/api/patients/${PATIENT_ID}/reclamations`, {
			body: {},
			withAuth: false,
			headers: { [ORGANIZATION_HEADER]: ORG_ID, organizationid: ORG_ID },
		});
		assert.equal(r.statusCode, 401, r.body);
		assert.equal(r.json.error, "AuthRequired");
	});

	test("POST reclamations {} → 400 ValidationError (суть жалобы)", async () => {
		const r = await inject("POST", `/api/patients/${PATIENT_ID}/reclamations`, {
			body: {},
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /суть жалобы|осложнения/i);
	});

	test("POST reclamations doctorId contract: явный null сохраняется как null, опущенный подставляет principal.userId, без staff-токена → 400", async () => {
		const explicitNullRes = await inject("POST", `/api/patients/${PATIENT_ID}/reclamations`, {
			body: { complicationDetails: "отёк после удаления (без врача)", doctorId: null },
		});
		assert.equal(explicitNullRes.statusCode, 201, explicitNullRes.body);
		assert.equal(explicitNullRes.json.doctorId, null);
		const explicitNullId = String(explicitNullRes.json.id);

		const omittedDoctorRes = await inject("POST", `/api/patients/${PATIENT_ID}/reclamations`, {
			body: { complicationDetails: "отёк после удаления (автор из сессии)" },
		});
		assert.equal(omittedDoctorRes.statusCode, 201, omittedDoctorRes.body);
		assert.equal(omittedDoctorRes.json.doctorId, HEAD_DOCTOR_ID);
		const omittedDoctorId = String(omittedDoctorRes.json.id);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: ["patient_reclamations"] },
			async (tx) => {
				const [nullRow] = await tx
					.select({ doctorId: patientReclamations.doctorId })
					.from(patientReclamations)
					.where(eq(patientReclamations.id, explicitNullId));
				assert.ok(nullRow);
				assert.equal(nullRow.doctorId, null);

				const [omittedRow] = await tx
					.select({ doctorId: patientReclamations.doctorId })
					.from(patientReclamations)
					.where(eq(patientReclamations.id, omittedDoctorId));
				assert.ok(omittedRow);
				assert.equal(omittedRow.doctorId, HEAD_DOCTOR_ID);
			},
		);

		const clinicOnlyRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
				[CLINIC_TOKEN_HEADER]: clinicToken,
			},
			payload: { complicationDetails: "отёк после удаления" },
		});
		assert.equal(clinicOnlyRes.statusCode, 400, clinicOnlyRes.body);
		const clinicOnlyBody: unknown = clinicOnlyRes.json();
		assert.ok(isPlainRecord(clinicOnlyBody));
		assert.equal(clinicOnlyBody.error, "ValidationError");
		assert.match(String(clinicOnlyBody.message), /врач/i);
	});

	test("PUT reclamation status {} → 400 (состояние инцидента)", async () => {
		const r = await inject(
			"PUT",
			`/api/patients/${PATIENT_ID}/reclamations/${RECORD_ID}`,
			{ body: {} },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /состояни/i);
	});

	test("POST tickets {} → 400 (название задачи)", async () => {
		const r = await inject("POST", `/api/patients/${PATIENT_ID}/tickets`, {
			body: {},
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /назван|сделать/i);
	});

	test("POST tickets title без ответственного → 400", async () => {
		const r = await inject("POST", `/api/patients/${PATIENT_ID}/tickets`, {
			body: { title: "перезвонить" },
		});
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /ответственн/i);
	});

	test("PUT ticket status {} → 400 (состояние задачи)", async () => {
		const r = await inject(
			"PUT",
			`/api/patients/${PATIENT_ID}/tickets/${RECORD_ID}`,
			{ body: {} },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /состояни/i);
	});

	test("POST archive-status {} → 400 (запретить/снять)", async () => {
		const r = await inject(
			"POST",
			`/api/patients/${PATIENT_ID}/archive-status`,
			{ body: {} },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
		assert.match(String(r.json.message), /запретить|запрет/i);
	});

	test("POST archive-status isBlacklisted string → 400", async () => {
		const r = await inject(
			"POST",
			`/api/patients/${PATIENT_ID}/archive-status`,
			{ body: { isBlacklisted: "true" } },
		);
		assert.equal(r.statusCode, 400, r.body);
		assert.equal(r.json.error, "ValidationError");
	});

	test("POST archive-status без токена → 401 (не 400)", async () => {
		const r = await inject(
			"POST",
			`/api/patients/${PATIENT_ID}/archive-status`,
			{
				body: { isBlacklisted: true },
				withAuth: false,
				headers: { [ORGANIZATION_HEADER]: ORG_ID, organizationid: ORG_ID },
			},
		);
		assert.equal(r.statusCode, 401, r.body);
		assert.equal(r.json.error, "AuthRequired");
	});

	test("FORCE RLS и защита от подмены x-organization-id для всех 5 мутаций карточки", async () => {
		const createdRec = await inject("POST", `/api/patients/${PATIENT_ID}/reclamations`, {
			body: { complicationDetails: "Инцидент для RLS", doctorId: HEAD_DOCTOR_ID },
		});
		assert.equal(createdRec.statusCode, 201, createdRec.body);
		const recId = String(createdRec.json.id);

		const createdTicket = await inject("POST", `/api/patients/${PATIENT_ID}/tickets`, {
			body: { title: "Задача для RLS", assignedToId: HEAD_DOCTOR_ID },
		});
		assert.equal(createdTicket.statusCode, 201, createdTicket.body);
		const ticketId = String(createdTicket.json.id);

		const createdBlock = await inject("POST", `/api/patients/${PATIENT_ID}/archive-status`, {
			body: { isBlacklisted: true },
		});
		assert.equal(createdBlock.statusCode, 200, createdBlock.body);

		for (const probe of [
			{ method: "POST" as const, url: `/api/patients/${PATIENT_ID}/reclamations`, body: { complicationDetails: "x" } },
			{ method: "PUT" as const, url: `/api/patients/${PATIENT_ID}/reclamations/${recId}`, body: { status: "resolved" } },
			{ method: "POST" as const, url: `/api/patients/${PATIENT_ID}/tickets`, body: { title: "x", assignedToId: HEAD_DOCTOR_ID } },
			{ method: "PUT" as const, url: `/api/patients/${PATIENT_ID}/tickets/${ticketId}`, body: { status: "completed" } },
			{ method: "POST" as const, url: `/api/patients/${PATIENT_ID}/archive-status`, body: { isBlacklisted: false } },
		]) {
			const unauth = await inject(probe.method, probe.url, {
				body: probe.body,
				withAuth: false,
				headers: { [ORGANIZATION_HEADER]: ORG_ID, organizationid: ORG_ID },
			});
			assert.equal(unauth.statusCode, 401, `${probe.method} ${probe.url}: ${unauth.body}`);
		}

		const otherHeaders: Record<string, string> = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			[ORGANIZATION_HEADER]: ORG_ID,
			organizationid: ORG_ID,
		};

		for (const probe of [
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_ID}/reclamations`,
				body: { complicationDetails: "Чужая претензия", doctorId: OTHER_HEAD_DOCTOR_ID },
			},
			{
				method: "PUT" as const,
				url: `/api/patients/${PATIENT_ID}/reclamations/${recId}`,
				body: { status: "resolved" },
			},
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_ID}/tickets`,
				body: { title: "Чужая задача", assignedToId: OTHER_HEAD_DOCTOR_ID },
			},
			{
				method: "PUT" as const,
				url: `/api/patients/${PATIENT_ID}/tickets/${ticketId}`,
				body: { status: "completed" },
			},
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_ID}/archive-status`,
				body: { isBlacklisted: false },
			},
		]) {
			const crossRes = await inject(probe.method, probe.url, {
				body: probe.body,
				withAuth: false,
				headers: otherHeaders,
			});
			assert.equal(crossRes.statusCode, 404, `${probe.method} ${probe.url}: ${crossRes.body}`);
		}

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"patients",
					"patient_reclamations",
					"patient_task_tickets",
					"patient_archive_reasons_and_blacklists",
				],
			},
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
				assert.equal(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length,
					0,
				);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: [
					"patients",
					"patient_reclamations",
					"patient_task_tickets",
					"patient_archive_reasons_and_blacklists",
				],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length,
					1,
				);
				assert.ok(
					(await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID))).length >= 1,
				);
				assert.equal(
					(await tx.select({ id: patientTaskTickets.id }).from(patientTaskTickets).where(eq(patientTaskTickets.organizationId, ORG_ID))).length,
					1,
				);
				assert.equal(
					(await tx.select({ id: patientArchiveReasonsAndBlacklists.id }).from(patientArchiveReasonsAndBlacklists).where(eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_ID))).length,
					1,
				);
			},
		);
	});
});
