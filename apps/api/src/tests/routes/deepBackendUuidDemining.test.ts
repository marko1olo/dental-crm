/**
 * deepBackendUuidDemining.test.ts — Тесты разминирования скрытых крашей PostgreSQL (22P02: invalid input syntax for type uuid)
 * в глубоких уголках бэкенда:
 * 1. PATCH /api/integrations/egisz-blank-permissions/:id валидирует ID на UUID (400 Bad Request при невалидном).
 * 2. POST /treatment-plans/:planId/select-tier и /treatment-plans/:planId/approve валидируют planId на UUID (400 Bad Request).
 * 3. budgetLinkHandler и pepSigner валидируют planId на UUID (400 ValidationError).
 * 4. createSinglePlanDropoutRecall валидирует planId на UUID (возвращает { success: false, message: "Некорректный идентификатор плана лечения" }).
 * 5. GET /api/warranty/certificates/:patientId и GET /api/warranty/patient/:patientId валидируют patientId на UUID (400 Bad Request).
 * 6. PATCH /appointments/:id/cancel валидирует appointmentId на UUID (400 Bad Request) и POST /appointments валидирует doctorId.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { organizations, users } from "../../db/schema.js";
import { createSinglePlanDropoutRecall } from "../../services/patients/treatmentPlanDropoutService.js";
import { handleCreateBudgetLink } from "../../routes/treatmentPlan/budgetLinkHandler.js";
import { handleSignTreatmentPlanPep } from "../../routes/treatmentPlan/pep/pepSigner.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { registerPortalDocumentsRoutes } from "../../routes/portal/portalDocumentsRoutes.js";
import { registerPortalAppointmentsRoutes } from "../../routes/portal/portalAppointmentsRoutes.js";
import { registerReadCertificateRoutes } from "../../routes/warranty/readCertificateRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	issueStaffSession,
	revokeAllStaffSessionsForUser,
} from "../../security/staffSessionService.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";

const FIXTURE_NS = "deepBackendUuidDemining";
const TEST_SECRET = "demining-test-secret-synthetic-key-0123456789abcdef";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE_NS, 3);
const MARKETER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 5);
const OWNER_ID = fixtureUuid(FIXTURE_NS, 6);

describe("Deep Backend UUID Demining & 22P02 Crash Prevention", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;
	let portalToken: string;
	let clinicToken: string;
	let staffToken: string;
	let ownerToken: string;
	let marketerToken: string;
	let revokedStaffToken: string;

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.NODE_ENV = "test";
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "UUID Demining Test Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Тестовый",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Тестовый",
						role: "marketer",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: REVOKED_DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Отозванный",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тестовый",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		portalToken = signToken(
			{
				kind: PORTAL_TOKEN_KIND,
				sub: PATIENT_ID,
				organizationId: ORG_ID,
			},
			TEST_SECRET,
		);
		clinicToken = signToken(
			{
				organizationId: ORG_ID,
			},
			TEST_SECRET,
			3600,
		);
		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Врач Тестовый",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		staffToken = doctorSession.staffToken;

		const ownerSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Владелец Тестовый",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerToken = ownerSession.staffToken;

		const marketerSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: MARKETER_ID,
				fullName: "Маркетолог Тестовый",
				role: "marketer",
				isMedicalWorker: false,
				canSignMedicalRecords: false,
			},
		});
		marketerToken = marketerSession.staffToken;

		const revokedSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: REVOKED_DOCTOR_ID,
				fullName: "Врач Отозванный",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedStaffToken = revokedSession.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_DOCTOR_ID,
			reason: "demining_auth_test_revocation",
		});

		app = createTenantTestApp();
		app.post("/__test/budget-link/:id", async (request, reply) =>
			handleCreateBudgetLink(request, reply, ORG_ID),
		);
		app.post("/__test/pep-sign/:id", async (request, reply) =>
			handleSignTreatmentPlanPep(request, reply, ORG_ID),
		);
		await app.register(registerEgiszModularRoutes);
		await app.register(registerPortalDocumentsRoutes);
		await app.register(registerPortalAppointmentsRoutes);
		await app.register(registerReadCertificateRoutes);
		await app.ready();
	});

	after(async () => {
		if (app) {
			await app.close();
		}
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
	});

	// --- 1. createSinglePlanDropoutRecall ---
	it("1. createSinglePlanDropoutRecall rejects invalid planId with graceful error instead of 22P02 DB crash", async () => {
		const result = await createSinglePlanDropoutRecall(ORG_ID, "invalid-plan-uuid");
		assert.equal(result.success, false);
		assert.equal(result.message, "Некорректный идентификатор плана лечения");
	});

	it("2. createSinglePlanDropoutRecall rejects invalid organizationId with graceful error", async () => {
		const result = await createSinglePlanDropoutRecall("invalid-org-uuid", "00000000-0000-0000-0000-000000000002");
		assert.equal(result.success, false);
		assert.equal(result.message, "Некорректный идентификатор организации");
	});

	// --- 2. budgetLinkHandler & pepSigner ---
	it("3. handleCreateBudgetLink returns 400 Bad Request when planId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/__test/budget-link/not-a-valid-uuid",
		});

		assert.equal(res.statusCode, 400);
		assert.deepEqual(JSON.parse(res.body), {
			error: "ValidationError",
			message: "Идентификатор плана лечения должен быть валидным UUID.",
		});
	});

	it("4. handleSignTreatmentPlanPep returns 400 Bad Request when planId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/__test/pep-sign/malformed-uuid-123",
			headers: { "content-type": "application/json" },
			payload: { action: "confirm", method: "sms" },
		});

		assert.equal(res.statusCode, 400);
		assert.deepEqual(JSON.parse(res.body), {
			error: "ValidationError",
			message: "Идентификатор плана лечения должен быть валидным UUID.",
		});
	});

	// --- 3. egiszRoutes: PATCH /api/integrations/egisz-blank-permissions/:id ---
	it("5. PATCH /api/integrations/egisz-blank-permissions/:id returns 400 for owner on invalid UUID and 403 for non-solo doctor", async () => {
		const doctorRes = await app.inject({
			method: "PATCH",
			url: "/api/integrations/egisz-blank-permissions/not-a-uuid-at-all",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: {
				isExportAllowed: true,
			},
		});
		assert.equal(doctorRes.statusCode, 403);

		const res = await app.inject({
			method: "PATCH",
			url: "/api/integrations/egisz-blank-permissions/not-a-uuid-at-all",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
			payload: {
				isExportAllowed: true,
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор правила выгрузки бланка должен быть валидным UUID.");
	});

	it("5b. PATCH /api/integrations/egisz-blank-permissions/:id enforces auth perimeter (401 unauth/revoked, 403 non-clinical)", async () => {
		const unauthRes = await app.inject({
			method: "PATCH",
			url: "/api/integrations/egisz-blank-permissions/not-a-uuid-at-all",
			headers: { "content-type": "application/json" },
			payload: { isExportAllowed: true },
		});
		assert.equal(unauthRes.statusCode, 401);

		const revokedRes = await app.inject({
			method: "PATCH",
			url: "/api/integrations/egisz-blank-permissions/not-a-uuid-at-all",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: revokedStaffToken,
			},
			payload: { isExportAllowed: true },
		});
		assert.equal(revokedRes.statusCode, 401);
		assert.equal(JSON.parse(revokedRes.body).error, "invalid_session");

		const forbiddenRes = await app.inject({
			method: "PATCH",
			url: "/api/integrations/egisz-blank-permissions/not-a-uuid-at-all",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: marketerToken,
			},
			payload: { isExportAllowed: true },
		});
		assert.equal(forbiddenRes.statusCode, 403);
	});

	// --- 4. portalDocumentsRoutes: /treatment-plans/:planId/select-tier & approve ---
	it("6. POST /treatment-plans/:planId/select-tier returns 400 when planId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/treatment-plans/invalid-tier-plan-id/select-tier",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${portalToken}`,
			},
			payload: {
				tierId: "standard",
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор плана лечения должен быть валидным UUID.");
	});

	it("7. POST /treatment-plans/:planId/approve returns 400 when planId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/treatment-plans/corrupted-plan-uuid/approve",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${portalToken}`,
			},
			payload: {},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор плана лечения должен быть валидным UUID.");
	});

	// --- 5. warranty: GET /api/warranty/certificates/:patientId & /api/warranty/patient/:patientId ---
	it("8. GET /api/warranty/certificates/:patientId returns 400 when patientId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/warranty/certificates/corrupted-patient-id",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор пациента должен быть валидным UUID");
	});

	it("9. GET /api/warranty/patient/:patientId alias returns 400 when patientId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/warranty/patient/corrupted-patient-id",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор пациента должен быть валидным UUID");
	});

	it("9b. GET /api/warranty/certificates/:patientId & /patient/:patientId enforce auth perimeter (401 unauth/revoked, 403 non-clinical)", async () => {
		for (const url of [
			"/api/warranty/certificates/corrupted-patient-id",
			"/api/warranty/patient/corrupted-patient-id",
		]) {
			const unauthRes = await app.inject({ method: "GET", url });
			assert.equal(unauthRes.statusCode, 401);

			const revokedRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
				},
			});
			assert.equal(revokedRes.statusCode, 401);
			assert.equal(JSON.parse(revokedRes.body).error, "invalid_session");

			const forbiddenRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: marketerToken,
				},
			});
			assert.equal(forbiddenRes.statusCode, 403);
		}
	});

	// --- 6. portalAppointmentsRoutes: PATCH /appointments/:id/cancel & POST /appointments ---
	it("10. PATCH /appointments/:id/cancel returns 400 when appointmentId is not a valid UUID", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: "/appointments/bad-appointment-id/cancel",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${portalToken}`,
			},
			payload: {
				reason: "Передумал",
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор записи на приём должен быть валидным UUID.");
	});

	it("11. POST /appointments returns 400 when doctorId is not a valid UUID", async () => {
		const futureStart = new Date(Date.now() + 86400000).toISOString();
		const futureEnd = new Date(Date.now() + 86400000 + 3600000).toISOString();

		const res = await app.inject({
			method: "POST",
			url: "/appointments",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${portalToken}`,
			},
			payload: {
				doctorId: "not-a-valid-doctor-uuid",
				startsAt: futureStart,
				endsAt: futureEnd,
			},
		});

		assert.equal(res.statusCode, 400);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ValidationError");
		assert.equal(body.message, "Идентификатор врача должен быть валидным UUID.");
	});
});
