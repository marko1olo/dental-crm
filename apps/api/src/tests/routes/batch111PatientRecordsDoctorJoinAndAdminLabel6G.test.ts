/**
 * batch111PatientRecordsDoctorJoinAndAdminLabel6G.test.ts
 *
 * Real PG18 + Fastify inject + FORCE RLS verification for GET /api/patients/:patientId/records:
 * - Resolves real `doctorName` on `visits[]` via org-scoped LEFT JOIN appointments -> users.
 * - Resolves real `doctorName` on `diaries[]` via priority (doctorId ?? lockedByUserId ?? authorId ?? draftAuthorId)
 *   with a single org-scoped batched users lookup (zero `draftAuthorId` leak in response DTO).
 * - Trims whitespace and converts empty/whitespace fullName to `null`.
 * - Fails closed (`null`) on cross-tenant user UUIDs (zero cross-org leak, zero misattribution to authorId).
 * - Never injects phantom `"Врач-стоматолог"` strings.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { eq, and, sql } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import {
	appointments,
	organizations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerPatientRecordsRoutes } from "../../routes/patients/patientRecordsRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";

const FIXTURE_NS = "batch111PatientRecordsDoctorJoinAndAdminLabel6G";
const ORG_A = fixtureUuid(FIXTURE_NS, 1);
const ORG_B = fixtureUuid(FIXTURE_NS, 2);

const USER_A_DOC_1 = fixtureUuid(FIXTURE_NS, 11);
const USER_A_DOC_2 = fixtureUuid(FIXTURE_NS, 12);
const USER_A_BLANK = fixtureUuid(FIXTURE_NS, 13);
const USER_B_DOC = fixtureUuid(FIXTURE_NS, 21);

const PATIENT_A = fixtureUuid(FIXTURE_NS, 31);
const PATIENT_B = fixtureUuid(FIXTURE_NS, 32);

const APPT_A_DOC_1 = fixtureUuid(FIXTURE_NS, 41);
const APPT_A_BLANK = fixtureUuid(FIXTURE_NS, 42);
const APPT_A_FOREIGN = fixtureUuid(FIXTURE_NS, 43);

const VISIT_A_WITH_DOC = fixtureUuid(FIXTURE_NS, 51);
const VISIT_A_NO_APPT = fixtureUuid(FIXTURE_NS, 52);
const VISIT_A_BLANK_DOC = fixtureUuid(FIXTURE_NS, 53);
const VISIT_A_FOREIGN_DOC = fixtureUuid(FIXTURE_NS, 54);
const VISIT_B = fixtureUuid(FIXTURE_NS, 55);

const DIARY_DOC_PRIORITY = fixtureUuid(FIXTURE_NS, 61);
const DIARY_LOCKED_FALLBACK = fixtureUuid(FIXTURE_NS, 62);
const DIARY_AUTHOR_FALLBACK = fixtureUuid(FIXTURE_NS, 63);
const DIARY_DRAFT_AUTHOR_FALLBACK = fixtureUuid(FIXTURE_NS, 64);
const DIARY_FOREIGN_NO_MISATTR = fixtureUuid(FIXTURE_NS, 65);
const DIARY_NO_DOC = fixtureUuid(FIXTURE_NS, 66);

const TEST_SECRET = "batch111-patient-records-secret-32".padEnd(48, "z");

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

interface RecordsPayload {
	patientId: string;
	recordsCount: number;
	visits: Array<{ id: string; doctorName: string | null }>;
	diaries: Array<Record<string, unknown> & { id: string; doctorName: string | null }>;
}

describe("Batch111 — GET /api/patients/:patientId/records doctorName join & FORCE RLS (6G)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
	};
	let app: FastifyInstance;
	let headersOrgA: Record<string, string> = {};
	let headersOrgB: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		resetAuthSecretCacheForTests();

		// Clean any leftovers from an interrupted prior run (audit-referenced orgs stay safely intact)
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(visitDiaries).where(eq(visitDiaries.organizationId, ORG_A));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_A));
			await tx.delete(appointments).where(eq(appointments.organizationId, ORG_A));
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(visits).where(eq(visits.organizationId, ORG_B));
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Batch111 Clinic A" })
				.onConflictDoNothing();
			await tx.insert(users).values([
				{
					id: USER_A_DOC_1,
					organizationId: ORG_A,
					fullName: "  Д-р Орлова М.И.  ",
					email: "doc1@b111a.local",
					passwordHash: "synthetic-hash",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: USER_A_DOC_2,
					organizationId: ORG_A,
					fullName: "Д-р Соколов И.В.",
					email: "doc2@b111a.local",
					passwordHash: "synthetic-hash",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: USER_A_BLANK,
					organizationId: ORG_A,
					fullName: "   ",
					email: "blank@b111a.local",
					passwordHash: "synthetic-hash",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент А",
			}).onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Batch111 Clinic B" })
				.onConflictDoNothing();
			await tx.insert(users).values({
				id: USER_B_DOC,
				organizationId: ORG_B,
				fullName: "Чужой Врач Б",
				email: "docb@b111b.local",
				passwordHash: "synthetic-hash",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б",
			}).onConflictDoNothing();

			await tx.insert(visits).values({
				id: VISIT_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				status: "signed",
			}).onConflictDoNothing();
		});

		// Seed Org A appointments & visits with disjoint time slots (including cross-org doctorUserId edge case)
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(appointments).values([
				{
					id: APPT_A_DOC_1,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorUserId: USER_A_DOC_1,
					startsAt: new Date("2026-12-20T09:00:00.000Z"),
					endsAt: new Date("2026-12-20T10:00:00.000Z"),
					status: "completed",
				},
				{
					id: APPT_A_BLANK,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorUserId: USER_A_BLANK,
					startsAt: new Date("2026-12-20T11:00:00.000Z"),
					endsAt: new Date("2026-12-20T12:00:00.000Z"),
					status: "completed",
				},
				{
					id: APPT_A_FOREIGN,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorUserId: USER_B_DOC,
					startsAt: new Date("2026-12-20T13:00:00.000Z"),
					endsAt: new Date("2026-12-20T14:00:00.000Z"),
					status: "completed",
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_A_WITH_DOC,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					appointmentId: APPT_A_DOC_1,
					status: "signed",
				},
				{
					id: VISIT_A_NO_APPT,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					appointmentId: null,
					status: "signed",
				},
				{
					id: VISIT_A_BLANK_DOC,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					appointmentId: APPT_A_BLANK,
					status: "draft",
				},
				{
					id: VISIT_A_FOREIGN_DOC,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					appointmentId: APPT_A_FOREIGN,
					status: "signed",
				},
			]).onConflictDoNothing();

			await tx.insert(visitDiaries).values([
				{
					id: DIARY_DOC_PRIORITY,
					organizationId: ORG_A,
					visitId: VISIT_A_WITH_DOC,
					patientId: PATIENT_A,
					doctorId: USER_A_DOC_2,
					lockedByUserId: USER_A_DOC_1,
					authorId: USER_A_DOC_1,
					content: "Приоритет doctorId",
					isLocked: true,
				},
				{
					id: DIARY_LOCKED_FALLBACK,
					organizationId: ORG_A,
					visitId: VISIT_A_NO_APPT,
					patientId: PATIENT_A,
					doctorId: null,
					lockedByUserId: USER_A_DOC_1,
					authorId: USER_A_DOC_2,
					content: "Фолбэк lockedByUserId",
					isLocked: true,
				},
				{
					id: DIARY_AUTHOR_FALLBACK,
					organizationId: ORG_A,
					visitId: VISIT_A_NO_APPT,
					patientId: PATIENT_A,
					doctorId: null,
					lockedByUserId: null,
					authorId: USER_A_DOC_2,
					draftAuthorId: USER_A_DOC_1,
					content: "Фолбэк authorId",
					isLocked: false,
				},
				{
					id: DIARY_DRAFT_AUTHOR_FALLBACK,
					organizationId: ORG_A,
					visitId: VISIT_A_NO_APPT,
					patientId: PATIENT_A,
					doctorId: null,
					lockedByUserId: null,
					authorId: null,
					draftAuthorId: USER_A_DOC_1,
					content: "Фолбэк draftAuthorId",
					isLocked: false,
				},
				{
					id: DIARY_FOREIGN_NO_MISATTR,
					organizationId: ORG_A,
					visitId: VISIT_A_FOREIGN_DOC,
					patientId: PATIENT_A,
					doctorId: USER_B_DOC,
					authorId: USER_A_DOC_1,
					content: "Чужой doctorId — fail closed",
					isLocked: true,
				},
				{
					id: DIARY_NO_DOC,
					organizationId: ORG_A,
					visitId: VISIT_A_BLANK_DOC,
					patientId: PATIENT_A,
					doctorId: null,
					lockedByUserId: null,
					authorId: null,
					draftAuthorId: null,
					content: "Без врача",
					isLocked: false,
				},
			]).onConflictDoNothing();
		});

		const docASession = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: USER_A_DOC_1,
				fullName: "Д-р Орлова М.И.",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const docBSession = await issueStaffSession({
			organizationId: ORG_B,
			user: {
				id: USER_B_DOC,
				fullName: "Чужой Врач Б",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headersOrgA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: docASession.staffToken,
		};
		headersOrgB = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: docBSession.staffToken,
		};

		app = createTenantTestApp();
		registerPatientRecordsRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(USER_A_DOC_1, ORG_A);
		invalidateStaffSessionCache(USER_B_DOC, ORG_B);
		if (app) {
			await app.close();
		}
		// audit_events is append-only (FSTEC #21 trigger blocks DELETE); purgeFixtureOrganizations
		// removes all mutable fixtures and leaves org/users safely intact when referenced by audit rows.
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("FORCE RLS under tx-local NOSUPERUSER NOBYPASSRLS role blocks cross-tenant users, appointments, visits, and diaries", async () => {
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["users", "appointments", "visits", "visit_diaries", "patients"],
			},
			async (tx) => {
				const roleRes = await tx.execute<{
					role_name: string;
					rolsuper: boolean;
					rolbypassrls: boolean;
				}>(sql`SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user`);
				const roleRow = roleRes.rows[0];
				assert.ok(roleRow);
				assert.equal(roleRow.rolsuper, false);
				assert.equal(roleRow.rolbypassrls, false);

				// Even without explicit WHERE organization_id, FORCE RLS must hide Org B users & patients
				const foreignUserRows = await tx
					.select({ id: users.id, fullName: users.fullName })
					.from(users)
					.where(eq(users.id, USER_B_DOC));
				assert.equal(foreignUserRows.length, 0);

				const joinedVisit = await tx
					.select({ id: visits.id, doctorName: users.fullName })
					.from(visits)
					.leftJoin(appointments, and(eq(appointments.id, visits.appointmentId), eq(appointments.organizationId, ORG_A)))
					.leftJoin(users, and(eq(users.id, appointments.doctorUserId), eq(users.organizationId, ORG_A)))
					.where(eq(visits.id, VISIT_A_FOREIGN_DOC));
				assert.equal(joinedVisit.length, 1);
				assert.equal(joinedVisit[0]?.doctorName ?? null, null);

				const foreignVisitRows = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(eq(visits.id, VISIT_B));
				assert.equal(foreignVisitRows.length, 0);

				const ownUserRows = await tx
					.select({ id: users.id })
					.from(users)
					.where(eq(users.id, USER_A_DOC_1));
				assert.equal(ownUserRows.length, 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["visits", "visit_diaries", "patients"],
			},
			async (tx) => {
				const leakedDiaries = await tx
					.select({ id: visitDiaries.id })
					.from(visitDiaries)
					.where(eq(visitDiaries.id, DIARY_DOC_PRIORITY));
				assert.equal(leakedDiaries.length, 0);

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_A));
				assert.equal(leakedPatients.length, 0);
			},
		);
	});

	test("returns trimmed same-org doctorName on visits & diaries, fails closed on foreign org and blank names", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A}/records`,
			headers: headersOrgA,
		});

		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.body.includes("Врач-стоматолог"), false, "Phantom doctor label must never appear");
		assert.equal(res.body.includes("Чужой Врач Б"), false, "Cross-tenant doctor name leaked");

		const body = res.json<RecordsPayload>();
		assert.equal(body.patientId, PATIENT_A);
		assert.equal(body.visits.length, 4);
		assert.equal(body.diaries.length, 6);
		assert.equal(body.recordsCount, 10);

		const visitById = new Map(body.visits.map((v) => [v.id, v]));
		assert.equal(visitById.get(VISIT_A_WITH_DOC)?.doctorName, "Д-р Орлова М.И.");
		assert.equal(visitById.get(VISIT_A_NO_APPT)?.doctorName, null);
		assert.equal(visitById.get(VISIT_A_BLANK_DOC)?.doctorName, null);
		assert.equal(visitById.get(VISIT_A_FOREIGN_DOC)?.doctorName, null);

		const diaryById = new Map(body.diaries.map((d) => [d.id, d]));
		assert.equal(diaryById.get(DIARY_DOC_PRIORITY)?.doctorName, "Д-р Соколов И.В.");
		assert.equal(diaryById.get(DIARY_LOCKED_FALLBACK)?.doctorName, "Д-р Орлова М.И.");
		assert.equal(diaryById.get(DIARY_AUTHOR_FALLBACK)?.doctorName, "Д-р Соколов И.В.");
		assert.equal(diaryById.get(DIARY_DRAFT_AUTHOR_FALLBACK)?.doctorName, "Д-р Орлова М.И.");
		assert.equal(diaryById.get(DIARY_FOREIGN_NO_MISATTR)?.doctorName, null);
		assert.equal(diaryById.get(DIARY_NO_DOC)?.doctorName, null);

		for (const diary of body.diaries) {
			assert.equal("draftAuthorId" in diary, false, "Internal draftAuthorId must not leak into DTO");
		}
	});

	test("cross-tenant patient records lookup and spoofed x-organization-id return 401/404 under FORCE RLS", async () => {
		const spoofHeaders = {
			"x-organization-id": ORG_A,
			organizationid: ORG_A,
		};

		const unauthRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A}/records`,
			headers: spoofHeaders,
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		const res = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_B}/records`,
			headers: headersOrgA,
		});

		assert.equal(res.statusCode, 404);
		assert.equal(res.body.includes("Чужой Пациент Б"), false);
		assert.equal(res.body.includes("Чужой Врач Б"), false);

		const spoofedForeign = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A}/records`,
			headers: { ...headersOrgB, ...spoofHeaders },
		});
		assert.equal(spoofedForeign.statusCode, 404, spoofedForeign.body);
		assert.equal(spoofedForeign.body.includes("Тестовый Пациент А"), false);
		assert.equal(spoofedForeign.body.includes("Д-р Орлова М.И."), false);
		assert.equal(spoofedForeign.body.includes(DIARY_DOC_PRIORITY), false);
	});
});
