import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { TenantCtxModeEscalationError, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinicalAuditLogs,
	clinics,
	organizations,
	patients,
	radiologyAiReports,
	users,
} from "../../db/schema.js";
import { registerDiagnocatRoutes } from "../../routes/integrations/diagnocat.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/prodoctorovRouteHandlers.js";
import { registerPatientRecordsRoutes } from "../../routes/patients/patientRecordsRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "medical-audit-readonly-escalation-test";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_USER_ID = fixtureUuid(NAMESPACE, 3);
const OWNER_USER_ID = fixtureUuid(NAMESPACE, 4);
const PATIENT_ID = fixtureUuid(NAMESPACE, 10);
const REPORT_ID = fixtureUuid(NAMESPACE, 20);

async function countAuditRows(action: string): Promise<{ events: number; clinical: number }> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const [eventRes] = await tx
			.select({ total: sql<number>`count(*)::int` })
			.from(auditEvents)
			.where(and(eq(auditEvents.organizationId, ORG_ID), eq(auditEvents.action, action)));
		const [clinicalRes] = await tx
			.select({ total: sql<number>`count(*)::int` })
			.from(clinicalAuditLogs)
			.where(
				and(
					eq(clinicalAuditLogs.organizationId, ORG_ID),
					eq(clinicalAuditLogs.action, action),
				),
			);
		return {
			events: eventRes?.total ?? 0,
			clinical: clinicalRes?.total ?? 0,
		};
	});
}

test("medicalAuditTrail writes audit events outside READ ONLY transactions without TENANT_CTX_MODE_ESCALATION", async (suite) => {
	let app: FastifyInstance;
	let doctorToken: string;
	let ownerToken: string;
	let clinicToken: string;
	let databaseReady = false;

	before(async () => {
		app = createTenantTestApp();
		await registerDiagnocatRoutes(app);
		registerPatientRecordsRoutes(app);
		await registerProdoctorovRouteEndpoints(app);
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
		);
		doctorToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_USER_ID,
				role: "doctor",
				clinicalRole: "dentist",
				canSignMedicalRecords: true,
			},
			secret,
		);
		ownerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_USER_ID,
				role: "owner",
				clinicalRole: "dentist",
				canSignMedicalRecords: true,
			},
			secret,
		);

		try {
			await purgeFixtureOrganizations([ORG_ID]);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_ID,
						name: "Клиника Тест Аудита READ ONLY",
						inn: "7701000011",
						kpp: "770101001",
						ogrn: "1237700000011",
					})
					.onConflictDoNothing();

				await tx
					.insert(clinics)
					.values({
						id: CLINIC_ID,
						organizationId: ORG_ID,
						name: "Отделение Тест Аудита",
						address: "г. Москва, ул. Тестовая, д. 1",
						phone: "+74950000011",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values([
						{
							id: DOCTOR_USER_ID,
							organizationId: ORG_ID,
							role: "doctor",
							canSignMedicalRecords: true,
							fullName: "Врач Тестовый",
						},
						{
							id: OWNER_USER_ID,
							organizationId: ORG_ID,
							role: "owner",
							canSignMedicalRecords: true,
							fullName: "Владелец Тестовый",
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Пациент Тестов Аудитович",
						birthDate: "1990-05-15",
						phone: "+79990001122",
						status: "active",
					})
					.onConflictDoNothing();

				await tx
					.insert(radiologyAiReports)
					.values({
						id: REPORT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						reportUrl: "https://example.test/reports/audit-test",
						odontogramData: { tooth_46: { caries: true } },
					})
					.onConflictDoNothing();
			});
			databaseReady = true;
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
		}
	});

	after(async () => {
		try {
			await app.close();
		} finally {
			if (databaseReady) {
				await purgeFixtureOrganizations([ORG_ID]);
			}
		}
	});

	await suite.test("withTenantReadCtx still rejects direct write escalation", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна");
		await assert.rejects(
			async () => {
				await withTenantReadCtx(ORG_ID, async () => {
					await withTenantWriteCtx(ORG_ID, async () => undefined);
				});
			},
			(err: unknown) =>
				err instanceof TenantCtxModeEscalationError &&
				err.code === "TENANT_CTX_MODE_ESCALATION",
		);
	});

	await suite.test("GET diagnocat/clinical-ai reports persists VIEW_DIAGNOSIS in PG18", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна");

		const before = await countAuditRows("VIEW_DIAGNOSIS");

		const resLegacy = await app.inject({
			method: "GET",
			url: `/api/integrations/diagnocat/reports/${PATIENT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(resLegacy.statusCode, 200);

		const resCanonical = await app.inject({
			method: "GET",
			url: `/api/clinical-ai/reports/${PATIENT_ID}`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(resCanonical.statusCode, 200);

		const after = await countAuditRows("VIEW_DIAGNOSIS");
		assert.equal(
			after.events - before.events,
			2,
			"audit_events must record VIEW_DIAGNOSIS for both GET Diagnocat routes",
		);
		assert.equal(
			after.clinical - before.clinical,
			2,
			"clinical_audit_logs must record VIEW_DIAGNOSIS for both GET Diagnocat routes",
		);
	});

	await suite.test("GET patient records persists VIEW_PATIENT_MEDICAL_RECORDS and removed /emk alias returns 404", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна");

		const before = await countAuditRows("VIEW_PATIENT_MEDICAL_RECORDS");

		const resRecords = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/records`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(resRecords.statusCode, 200);

		const resEmk = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_ID}/emk`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(resEmk.statusCode, 404);

		const after = await countAuditRows("VIEW_PATIENT_MEDICAL_RECORDS");
		assert.equal(after.events - before.events, 1);
		assert.equal(after.clinical - before.clinical, 1);
	});

	await suite.test("GET medflex webhook-logs persists VIEW_MEDFLEX_WEBHOOK_LOGS in PG18", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 должна быть доступна");

		const before = await countAuditRows("VIEW_MEDFLEX_WEBHOOK_LOGS");

		const res = await app.inject({
			method: "GET",
			url: "/api/integrations/medflex/webhook-logs?limit=10",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
			},
		});
		assert.equal(res.statusCode, 200);

		const after = await countAuditRows("VIEW_MEDFLEX_WEBHOOK_LOGS");
		assert.equal(after.events - before.events, 1);
		assert.equal(after.clinical - before.clinical, 1);
	});
});
