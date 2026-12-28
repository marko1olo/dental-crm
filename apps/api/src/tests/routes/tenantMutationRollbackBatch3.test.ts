import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	accountingPeriods,
	clinicalTasks,
	clinics,
	countryFiscalCodes,
	dentalLabPartners,
	documentSignatures,
	familyGroups,
	generatedDocuments,
	gnathoTmjAssessments,
	idempotencyKeys,
	labOrderRevisions,
	labOrders,
	labPartnerAccessTokens,
	labSettlementActs,
	migrationBundles,
	migrationSourceMerges,
	organizations,
	orthoTimelapseExports,
	orthoTreatmentCourses,
	patientCtPlannings,
	patientReclamations,
	patientRelationships,
	patients,
	patientTaskTickets,
	periodontogramSites,
	periodontogramSnapshots,
	periodontogramTeeth,
	serviceCatalogItems,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAestheticOrthoPerioRoutes } from "../../routes/aestheticOrthoPerioRoutes.js";
import { registerClinicalProtocolRoutes } from "../../routes/clinicalRoutes/clinicalProtocolHandlers.js";
import { registerClinicalTreatmentRoutes } from "../../routes/clinicalRoutes/clinicalTreatmentHandlers.js";
import { register as registerStatutoryFormsRoutes } from "../../routes/documents/statutoryForms.js";
import { registerImagingPlanningRoutes } from "../../routes/imaging_planning.js";
import { registerLabExchangeClinicRoutes } from "../../routes/labExchange/labExchangeClinicRoutes.js";
import { registerMigrationM7Routes } from "../../routes/migration/m7Routes.js";
import { registerPatientCrudRoutes } from "../../routes/patients/crudRoutes.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerPatientTicketRoutes } from "../../routes/patients/ticketRoutes.js";
import { registerPatientPeriodontogramRoutes } from "../../routes/periodontogram/routesPatient.js";
import { registerSnapshotPeriodontogramRoutes } from "../../routes/periodontogram/routesSnapshots.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `tenantMutationRollbackBatch3-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 10);
const OWNER_ID = fixtureUuid(NS, 20);
const DOCTOR_ID = fixtureUuid(NS, 21);
const SESSION_OWNER_ID = fixtureUuid(NS, 30);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 31);
const PATIENT_ID = fixtureUuid(NS, 40);
const PATIENT_LATE_ID = fixtureUuid(NS, 41);
const PATIENT_PERIO_ID = fixtureUuid(NS, 42);
const PATIENT_RECL_ID = fixtureUuid(NS, 43);
const MISSING_ID = fixtureUuid(NS, 50);
const MISSING_FAMILY_ID = fixtureUuid(NS, 51);
const MISSING_SERVICE_ID = fixtureUuid(NS, 52);
const FAMILY_A_ID = fixtureUuid(NS, 60);
const FAMILY_B_ID = fixtureUuid(NS, 61);
const SERVICE_ID = fixtureUuid(NS, 62);
const PARTNER_ACTIVE_ID = fixtureUuid(NS, 70);
const PARTNER_INACTIVE_ID = fixtureUuid(NS, 71);
const LAB_ORDER_ID = fixtureUuid(NS, 72);
const CLOSED_PERIOD_ID = fixtureUuid(NS, 73);
const BUNDLE_PRIMARY_ID = fixtureUuid(NS, 80);
const BUNDLE_SECONDARY_ID = fixtureUuid(NS, 81);
const COURSE_ID = fixtureUuid(NS, 90);
const DOC_CONSENT_ID = fixtureUuid(NS, 91);
const SIG_ACTIVE_ID = fixtureUuid(NS, 92);
const SIG_REVOKED_ID = fixtureUuid(NS, 93);

function headers(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function currentPeriodYm(): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Europe/Moscow",
		year: "numeric",
		month: "2-digit",
	})
		.format(new Date())
		.slice(0, 7);
}

async function countIdempotencyKeyRows(key: string): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, ORG_ID),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("Batch 3 — Clinical & Lab defineTenantMutation spec.onHandlerError rollback & idempotency hygiene (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);

		app = await createIdempotentTenantTestApp();
		await registerLabExchangeClinicRoutes(app);
		await registerAestheticOrthoPerioRoutes(app);
		registerPatientCrudRoutes(app);
		registerPatientTicketRoutes(app);
		registerPatientReclamationRoutes(app);
		await registerPatientPeriodontogramRoutes(app);
		await registerSnapshotPeriodontogramRoutes(app);
		await registerMigrationM7Routes(app);
		await registerClinicalProtocolRoutes(app);
		await registerClinicalTreatmentRoutes(app);
		await registerStatutoryFormsRoutes(app);
		await registerImagingPlanningRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Тестовая клиника Rollback Batch 3",
				inn: "7701234568",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной",
				legalInn: "7701234568",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: `owner-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец Тестовый Б3",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Доктор Тестовый Б3",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(familyGroups).values([
				{
					id: FAMILY_A_ID,
					organizationId: ORG_ID,
					name: "Семья А",
					balance: "0.00",
					balanceKopecks: 0n,
				},
				{
					id: FAMILY_B_ID,
					organizationId: ORG_ID,
					name: "Семья Б",
					balance: "0.00",
					balanceKopecks: 0n,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Основной Б3",
					phone: "+79005550201",
					familyGroupId: FAMILY_A_ID,
				},
				{
					id: PATIENT_PERIO_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Пародонт Б3",
					phone: "+79005550202",
				},
				{
					id: PATIENT_RECL_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Рекламация Б3",
					phone: "+79005550203",
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "A16.07.002",
				title: "Тестовая услуга Б3",
				basePriceKopecks: 500_000n,
				priceKopecks: 500_000n,
				isActive: true,
			});
			await tx.insert(dentalLabPartners).values([
				{
					id: PARTNER_ACTIVE_ID,
					organizationId: ORG_ID,
					name: "Лаборатория Активная Б3",
					status: "active",
				},
				{
					id: PARTNER_INACTIVE_ID,
					organizationId: ORG_ID,
					name: "Лаборатория Пауза Б3",
					status: "paused",
				},
			]);
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				labPartnerId: PARTNER_ACTIVE_ID,
				laboratoryName: "Лаборатория Активная Б3",
				orderNumber: "B3-001",
				secureToken: crypto.randomBytes(16).toString("hex"),
				material: "Цирконий",
				status: "in_progress",
				priceKopecks: 1_500_000n,
				labCostKopecks: 700_000n,
			});
			await tx.insert(accountingPeriods).values({
				id: CLOSED_PERIOD_ID,
				organizationId: ORG_ID,
				periodMonth: "2024-02",
				startDate: "2024-02-01",
				endDate: "2024-02-29",
				status: "closed",
			});
			await tx.insert(migrationBundles).values({
				id: BUNDLE_PRIMARY_ID,
				organizationId: ORG_ID,
				title: "Основной пакет Б3",
				connectorKind: "file_bundle",
				status: "draft",
			});
			await tx.insert(orthoTreatmentCourses).values({
				id: COURSE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				courseType: "aligners",
				paymentModel: "milestone_based",
				totalCoursePriceKopecks: 10_000_000n,
				plannedStepsCount: 16,
				completedStepsCount: 1,
				status: "active",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_CONSENT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				kind: "photo_video_consent",
				status: "issued",
				title: "Согласие на публикацию Б3",
			});
			await tx.insert(documentSignatures).values([
				{
					id: SIG_ACTIVE_ID,
					organizationId: ORG_ID,
					documentId: DOC_CONSENT_ID,
					patientId: PATIENT_ID,
					signerRole: "patient",
					signerName: "Пациент Основной Б3",
					documentSha256: "batch3-active",
					revokedAt: null,
				},
				{
					id: SIG_REVOKED_ID,
					organizationId: ORG_ID,
					documentId: DOC_CONSENT_ID,
					patientId: PATIENT_ID,
					signerRole: "patient",
					signerName: "Пациент Основной Б3",
					documentSha256: "batch3-revoked",
					revokedAt: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);
		});

		ownerToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_ID,
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Тестовый Б3", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Тестовый Б3",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. labExchangeClinicRoutes routes 409/422 errors via onHandlerError with 0 idempotency_keys and clean replay", async () => {
		const closedKey = crypto.randomUUID();
		const closedRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: headers(ownerToken, closedKey),
			payload: { labPartnerId: PARTNER_ACTIVE_ID, periodYm: "2024-02" },
		});
		assert.equal(closedRes.statusCode, 409, closedRes.body);
		assert.equal(closedRes.json().periodMonth, "2024-02");
		assert.equal(await countIdempotencyKeyRows(closedKey), 0);

		const emptyActKey = crypto.randomUUID();
		const emptyActRes = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: headers(ownerToken, emptyActKey),
			payload: { labPartnerId: PARTNER_ACTIVE_ID, periodYm: "2025-05" },
		});
		assert.equal(emptyActRes.statusCode, 409, emptyActRes.body);
		assert.equal(emptyActRes.json().error, "SettlementPeriodConflict");
		assert.equal(await countIdempotencyKeyRows(emptyActKey), 0);

		const inactiveTokKey = crypto.randomUUID();
		const inactiveTokRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/partners/${PARTNER_INACTIVE_ID}/tokens`,
			headers: headers(ownerToken, inactiveTokKey),
			payload: { label: "Ключ Б3", scopes: ["orders:read"], expiresInDays: 30 },
		});
		assert.equal(inactiveTokRes.statusCode, 409, inactiveTokRes.body);
		assert.equal(inactiveTokRes.json().error, "PartnerInactive");
		assert.equal(await countIdempotencyKeyRows(inactiveTokKey), 0);

		const revZodKey = crypto.randomUUID();
		const revZodRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/orders/${LAB_ORDER_ID}/revisions`,
			headers: headers(doctorToken, revZodKey),
			payload: {
				stage: "remake_warranty",
				faultParty: "lab",
				deltaCostKopecks: 5000,
			},
		});
		assert.equal(revZodRes.statusCode, 400, revZodRes.body);
		assert.equal(await countIdempotencyKeyRows(revZodKey), 0);

		const revMissingKey = crypto.randomUUID();
		const revMissingRes = await app.inject({
			method: "POST",
			url: `/api/lab-exchange/orders/${MISSING_ID}/revisions`,
			headers: headers(doctorToken, revMissingKey),
			payload: {
				stage: "remake_warranty",
				faultParty: "lab",
				deltaCostKopecks: 0,
			},
		});
		assert.equal(revMissingRes.statusCode, 404, revMissingRes.body);
		assert.equal(revMissingRes.json().error, "LabOrderNotFound");
		assert.equal(await countIdempotencyKeyRows(revMissingKey), 0);

		const [actsBefore, tokensBefore, revsBefore] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx.select({ id: labSettlementActs.id }).from(labSettlementActs).where(eq(labSettlementActs.organizationId, ORG_ID)),
			await tx.select({ id: labPartnerAccessTokens.id }).from(labPartnerAccessTokens).where(eq(labPartnerAccessTokens.organizationId, ORG_ID)),
			await tx.select({ id: labOrderRevisions.id }).from(labOrderRevisions).where(eq(labOrderRevisions.organizationId, ORG_ID)),
		]);
		assert.equal(actsBefore.length, 0);
		assert.equal(tokensBefore.length, 0);
		assert.equal(revsBefore.length, 0);

		const replayActKey = crypto.randomUUID();
		const periodYm = currentPeriodYm();
		const failReplay = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: headers(ownerToken, replayActKey),
			payload: { labPartnerId: PARTNER_INACTIVE_ID, periodYm },
		});
		assert.equal(failReplay.statusCode, 409, failReplay.body);
		assert.equal(await countIdempotencyKeyRows(replayActKey), 0);

		const okReplay = await app.inject({
			method: "POST",
			url: "/api/lab-exchange/acts/generate",
			headers: headers(ownerToken, replayActKey),
			payload: { labPartnerId: PARTNER_ACTIVE_ID, periodYm },
		});
		assert.equal(okReplay.statusCode, 201, okReplay.body);
	});

	it("2. aestheticOrthoPerioRoutes rolls back on 422/404 with 0 partial rows, 0 idempotency_keys, and clean replay", async () => {
		const timelapseKey = crypto.randomUUID();
		const deniedRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/timelapse/export`,
			headers: headers(doctorToken, timelapseKey),
			payload: {
				courseId: COURSE_ID,
				audienceScope: "clinic_portfolio_public",
				consentSignatureId: SIG_REVOKED_ID,
				frameIds: ["frame-1", "frame-2"],
			},
		});
		assert.equal(deniedRes.statusCode, 422, deniedRes.body);
		assert.equal(deniedRes.json().error, "CONSENT_152_1_GK_RF_REVOKED_OR_INVALID");
		assert.equal(await countIdempotencyKeyRows(timelapseKey), 0);

		const okRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PATIENT_ID}/timelapse/export`,
			headers: headers(doctorToken, timelapseKey),
			payload: {
				courseId: COURSE_ID,
				audienceScope: "clinic_portfolio_public",
				consentSignatureId: SIG_ACTIVE_ID,
				frameIds: ["frame-1", "frame-2"],
			},
		});
		assert.equal(okRes.statusCode, 201, okRes.body);

		const dsdKey = crypto.randomUUID();
		const dsdFail = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PATIENT_ID}/export-lab-plan`,
			headers: headers(doctorToken, dsdKey),
			payload: {
				designId: MISSING_ID,
				laboratoryName: "Тест Лаб",
				material: "Керамика",
				teethRange: "11-12",
				unitCount: 2,
				unitPriceKopecks: 1500000,
			},
		});
		assert.equal(dsdFail.statusCode, 404, dsdFail.body);
		assert.equal(dsdFail.json().error, "DsdDesignNotFound");
		assert.equal(await countIdempotencyKeyRows(dsdKey), 0);

		const gnathoKey = crypto.randomUUID();
		const gnathoFail = await app.inject({
			method: "POST",
			url: `/api/gnathology/patients/${PATIENT_ID}/assessments`,
			headers: headers(doctorToken, gnathoKey),
			payload: {
				vasPainScore: 4,
				attachToProstheticPlanId: MISSING_ID,
				createSplintLabOrder: true,
				splintType: "michigan",
				splintFeeKopecks: 800000,
			},
		});
		assert.equal(gnathoFail.statusCode, 404, gnathoFail.body);
		assert.equal(gnathoFail.json().error, "TreatmentPlanNotFound");
		assert.equal(await countIdempotencyKeyRows(gnathoKey), 0);

		const [timelapses, plans, gnathos] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx.select({ id: orthoTimelapseExports.id }).from(orthoTimelapseExports).where(eq(orthoTimelapseExports.organizationId, ORG_ID)),
			await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID)),
			await tx.select({ id: gnathoTmjAssessments.id }).from(gnathoTmjAssessments).where(eq(gnathoTmjAssessments.organizationId, ORG_ID)),
		]);
		assert.equal(timelapses.length, 1);
		assert.equal(plans.length, 0);
		assert.equal(gnathos.length, 0);
	});

	it("3. patients crud/ticket/reclamation roll back cleanly on 400/500 with 0 partial rows and clean replay", async () => {
		const famKey = crypto.randomUUID();
		const famSwitchFail = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_ID}`,
			headers: headers(ownerToken, famKey),
			payload: { familyGroupId: FAMILY_B_ID },
		});
		assert.equal(famSwitchFail.statusCode, 400, famSwitchFail.body);
		assert.equal(famSwitchFail.json().error, "PatientValidationError");
		assert.equal(await countIdempotencyKeyRows(famKey), 0);

		const missingFamKey = crypto.randomUUID();
		const missingFamFail = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PATIENT_PERIO_ID}`,
			headers: headers(ownerToken, missingFamKey),
			payload: { familyGroupId: MISSING_FAMILY_ID },
		});
		assert.equal(missingFamFail.statusCode, 400, missingFamFail.body);
		assert.equal(await countIdempotencyKeyRows(missingFamKey), 0);

		const ticketKey = crypto.randomUUID();
		const ticketFail = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/tickets`,
			headers: headers(ownerToken, ticketKey),
			payload: { title: "Позвонить пациенту", assignedToId: MISSING_ID },
		});
		assert.equal(ticketFail.statusCode, 400, ticketFail.body);
		assert.equal(ticketFail.json().error, "ValidationError");
		assert.equal(await countIdempotencyKeyRows(ticketKey), 0);

		const ticketOk = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/tickets`,
			headers: headers(ownerToken, ticketKey),
			payload: { title: "Позвонить пациенту", assignedToId: DOCTOR_ID },
		});
		assert.equal(ticketOk.statusCode, 201, ticketOk.body);

		const reclKey = crypto.randomUUID();
		const reclMissingPatientKey = crypto.randomUUID();
		const reclMissingPatient = await app.inject({
			method: "POST",
			url: `/api/patients/${MISSING_ID}/reclamations`,
			headers: headers(ownerToken, reclMissingPatientKey),
			payload: {
				complicationDetails: "Проверка несуществующего пациента",
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(reclMissingPatient.statusCode, 404, reclMissingPatient.body);
		assert.equal(reclMissingPatient.json().error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(reclMissingPatientKey), 0);

		const reclFail = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_RECL_ID}/reclamations`,
			headers: headers(ownerToken, reclKey),
			payload: {
				complicationDetails: "Проверка отката рекламации",
				doctorId: MISSING_ID,
			},
		});
		assert.equal(reclFail.statusCode, 404, reclFail.body);
		assert.equal(reclFail.json().error, "DoctorNotFound");
		assert.match(String(reclFail.json().message ?? ""), /врач/i);
		assert.equal(await countIdempotencyKeyRows(reclKey), 0);

		const reclOk = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_RECL_ID}/reclamations`,
			headers: headers(ownerToken, reclKey),
			payload: {
				complicationDetails: "Проверка отката рекламации",
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(reclOk.statusCode, 201, reclOk.body);

		const [rels, tickets, reclamations] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx.select({ id: patientRelationships.id }).from(patientRelationships).where(eq(patientRelationships.organizationId, ORG_ID)),
			await tx.select({ id: patientTaskTickets.id }).from(patientTaskTickets).where(eq(patientTaskTickets.organizationId, ORG_ID)),
			await tx.select({ id: patientReclamations.id }).from(patientReclamations).where(eq(patientReclamations.organizationId, ORG_ID)),
		]);
		assert.equal(rels.length, 0);
		assert.equal(tickets.length, 1);
		assert.equal(reclamations.length, 1);
	});

	it("4. periodontogram routesPatient & routesSnapshots roll back cleanly and handle concurrent draft creation without 25P02", async () => {
		const perioFailKey = crypto.randomUUID();
		const perioFail = await app.inject({
			method: "POST",
			url: `/api/periodontogram/${PATIENT_PERIO_ID}`,
			headers: headers(doctorToken, perioFailKey),
			payload: {
				visitId: MISSING_ID,
				teeth: [{ toothNumber: 16, mobility: 1 }],
				sites: [{ toothNumber: 16, siteCode: "MV", probingDepthMm: 4 }],
			},
		});
		assert.equal(perioFail.statusCode, 404, perioFail.body);
		assert.equal(perioFail.json().error, "VisitNotFound");
		assert.equal(await countIdempotencyKeyRows(perioFailKey), 0);

		const [snapsAfterFail, teethAfterFail, sitesAfterFail] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, ORG_ID),
						eq(periodontogramSnapshots.patientId, PATIENT_PERIO_ID),
					),
				),
			await tx
				.select({ id: periodontogramTeeth.id })
				.from(periodontogramTeeth)
				.innerJoin(
					periodontogramSnapshots,
					eq(periodontogramTeeth.snapshotId, periodontogramSnapshots.id),
				)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, ORG_ID),
						eq(periodontogramSnapshots.patientId, PATIENT_PERIO_ID),
					),
				),
			await tx
				.select({ id: periodontogramSites.id })
				.from(periodontogramSites)
				.innerJoin(
					periodontogramSnapshots,
					eq(periodontogramSites.snapshotId, periodontogramSnapshots.id),
				)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, ORG_ID),
						eq(periodontogramSnapshots.patientId, PATIENT_PERIO_ID),
					),
				),
		]);
		assert.equal(snapsAfterFail.length, 0);
		assert.equal(teethAfterFail.length, 0);
		assert.equal(sitesAfterFail.length, 0);

		const perioOk = await app.inject({
			method: "POST",
			url: `/api/periodontogram/${PATIENT_PERIO_ID}`,
			headers: headers(doctorToken, perioFailKey),
			payload: {
				teeth: [{ toothNumber: 16, mobility: 1 }],
				sites: [{ toothNumber: 16, siteCode: "MV", probingDepthMm: 4 }],
			},
		});
		assert.equal(perioOk.statusCode, 200, perioOk.body);

		const missingDraftKey = crypto.randomUUID();
		const missingDraft = await app.inject({
			method: "POST",
			url: `/api/periodontogram/patients/${MISSING_ID}/draft`,
			headers: headers(doctorToken, missingDraftKey),
			payload: {},
		});
		assert.equal(missingDraft.statusCode, 404, missingDraft.body);
		assert.equal(await countIdempotencyKeyRows(missingDraftKey), 0);

		const raceResults = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/periodontogram/patients/${PATIENT_ID}/draft`,
				headers: headers(doctorToken, crypto.randomUUID()),
				payload: {},
			}),
			app.inject({
				method: "POST",
				url: `/api/periodontogram/patients/${PATIENT_ID}/draft`,
				headers: headers(doctorToken, crypto.randomUUID()),
				payload: {},
			}),
		]);
		for (const r of raceResults) {
			assert.ok(
				r.statusCode === 200 || r.statusCode === 201 || r.statusCode === 409,
				`Unexpected status under concurrent draft race: ${r.statusCode} ${r.body}`,
			);
			assert.ok(!r.body.includes("25P02"), `Aborted TX leaked: ${r.body}`);
		}
		const patientDrafts = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(
					and(
						eq(periodontogramSnapshots.organizationId, ORG_ID),
						eq(periodontogramSnapshots.patientId, PATIENT_ID),
						eq(periodontogramSnapshots.status, "draft"),
					),
				),
		);
		assert.equal(patientDrafts.length, 1);
	});

	it("5. statutoryForms does not swallow PG 23503 FK error as 422 FiscalCodeValidationError and keeps idempotency_keys=0", async () => {
		const badIkpuKey = crypto.randomUUID();
		const badIkpuRes = await app.inject({
			method: "PUT",
			url: "/api/documents/cis-fiscal-codes",
			headers: headers(ownerToken, badIkpuKey),
			payload: {
				serviceCatalogItemId: SERVICE_ID,
				countryCode: "UZ",
				fiscalCode: "08601",
			},
		});
		assert.equal(badIkpuRes.statusCode, 422, badIkpuRes.body);
		assert.equal(badIkpuRes.json().error, "FiscalCodeValidationError");
		assert.equal(await countIdempotencyKeyRows(badIkpuKey), 0);

		const fkKey = crypto.randomUUID();
		const fkRes = await app.inject({
			method: "PUT",
			url: "/api/documents/cis-fiscal-codes",
			headers: headers(ownerToken, fkKey),
			payload: {
				serviceCatalogItemId: MISSING_SERVICE_ID,
				countryCode: "RU",
				fiscalCode: "A16.07.002",
				taxDeductionCode: "1",
			},
		});
		assert.equal(fkRes.statusCode, 500, `PG 23503 must NOT be masked as 422, got ${fkRes.statusCode}: ${fkRes.body}`);
		assert.notEqual(fkRes.json().error, "FiscalCodeValidationError");
		assert.equal(await countIdempotencyKeyRows(fkKey), 0);

		const okIkpuRes = await app.inject({
			method: "PUT",
			url: "/api/documents/cis-fiscal-codes",
			headers: headers(ownerToken, badIkpuKey),
			payload: {
				serviceCatalogItemId: SERVICE_ID,
				countryCode: "UZ",
				fiscalCode: "08601001001000000",
			},
		});
		assert.equal(okIkpuRes.statusCode, 200, okIkpuRes.body);

		const codes = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: countryFiscalCodes.id })
				.from(countryFiscalCodes)
				.where(eq(countryFiscalCodes.organizationId, ORG_ID)),
		);
		assert.equal(codes.length, 1);
	});

	it("6. m7Routes, clinicalProtocol/TreatmentHandlers, and imaging_planning keep 0 partial rows & 0 idempotency_keys on errors with clean replay", async () => {
		const m7Key = crypto.randomUUID();
		const m7Fail = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY_ID}/merge-secondary`,
			headers: headers(ownerToken, m7Key),
			payload: {
				secondaryBundleId: BUNDLE_SECONDARY_ID,
				secondarySourceType: "secondary_crm",
				autoLinkFamilyThresholdBirthYearDiff: 18,
			},
		});
		assert.equal(m7Fail.statusCode, 404, m7Fail.body);
		assert.equal(m7Fail.json().error, "MIGRATION_BUNDLE_NOT_FOUND");
		assert.equal(await countIdempotencyKeyRows(m7Key), 0);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(migrationBundles).values({
				id: BUNDLE_SECONDARY_ID,
				organizationId: ORG_ID,
				title: "Вторичный пакет Б3",
				connectorKind: "file_bundle",
				status: "draft",
			});
		});
		const m7Ok = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${BUNDLE_PRIMARY_ID}/merge-secondary`,
			headers: headers(ownerToken, m7Key),
			payload: {
				secondaryBundleId: BUNDLE_SECONDARY_ID,
				secondarySourceType: "secondary_crm",
				autoLinkFamilyThresholdBirthYearDiff: 18,
			},
		});
		assert.equal(m7Ok.statusCode, 200, m7Ok.body);

		const ruleKey = crypto.randomUUID();
		const ruleFail = await app.inject({
			method: "PATCH",
			url: `/api/clinical/rules/${MISSING_ID}`,
			headers: headers(doctorToken, ruleKey),
			payload: { title: "Несуществующее правило" },
		});
		assert.equal(ruleFail.statusCode, 404, ruleFail.body);
		assert.equal(ruleFail.json().error, "ClinicalRuleNotFound");
		assert.equal(await countIdempotencyKeyRows(ruleKey), 0);

		const phaseKey = crypto.randomUUID();
		const phaseFail = await app.inject({
			method: "POST",
			url: "/api/clinical/phase-completions",
			headers: headers(doctorToken, phaseKey),
			payload: {
				patientId: PATIENT_ID,
				completedPhaseCode: "PHASE_1_THERAPY",
				treatmentPlanId: MISSING_ID,
			},
		});
		assert.equal(phaseFail.statusCode, 404, phaseFail.body);
		assert.equal(phaseFail.json().error, "ClinicalTaskReferenceNotFound");
		assert.equal(await countIdempotencyKeyRows(phaseKey), 0);

		const phaseOk = await app.inject({
			method: "POST",
			url: "/api/clinical/phase-completions",
			headers: headers(doctorToken, phaseKey),
			payload: {
				patientId: PATIENT_ID,
				completedPhaseCode: "PHASE_1_THERAPY",
			},
		});
		assert.equal(phaseOk.statusCode, 201, phaseOk.body);

		const ctKey = crypto.randomUUID();
		const ctFail = await app.inject({
			method: "POST",
			url: "/api/imaging/planning/save",
			headers: headers(doctorToken, ctKey),
			payload: {
				patientId: PATIENT_LATE_ID,
				studyInstanceUid: "1.2.840.9999.batch3.1",
				splinePointsJson: "[]",
			},
		});
		assert.equal(ctFail.statusCode, 404, ctFail.body);
		assert.equal(ctFail.json().error, "PatientNotFound");
		assert.equal(await countIdempotencyKeyRows(ctKey), 0);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: PATIENT_LATE_ID,
				organizationId: ORG_ID,
				fullName: "Пациент КЛКТ Поздний Б3",
				phone: "+79005550204",
			});
		});
		const ctOk = await app.inject({
			method: "POST",
			url: "/api/imaging/planning/save",
			headers: headers(doctorToken, ctKey),
			payload: {
				patientId: PATIENT_LATE_ID,
				studyInstanceUid: "1.2.840.9999.batch3.1",
				splinePointsJson: "[]",
			},
		});
		assert.equal(ctOk.statusCode, 200, ctOk.body);

		const [merges, tasks, plannings] = await withTenantReadCtx(ORG_ID, async (tx) => [
			await tx.select({ id: migrationSourceMerges.id }).from(migrationSourceMerges).where(eq(migrationSourceMerges.organizationId, ORG_ID)),
			await tx.select({ id: clinicalTasks.id }).from(clinicalTasks).where(eq(clinicalTasks.organizationId, ORG_ID)),
			await tx.select({ id: patientCtPlannings.id }).from(patientCtPlannings).where(eq(patientCtPlannings.organizationId, ORG_ID)),
		]);
		assert.equal(merges.length, 1);
		assert.equal(tasks.length, 1);
		assert.equal(plannings.length, 1);
	});
});
