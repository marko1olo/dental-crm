/**
 * DENTE CRM — Treatment Pipeline Coordinator & Reactive Recall Test Suite
 *
 * Mandate 8b / 8zi Sweet-Spot Module.
 * Verifies:
 * 4. GET /api/v1/treatment-plans/pipeline — 5-column coordinator pipeline aggregator.
 * 5. Reactive Visit <-> Recall Synchronization.
 * 6. POST /api/v1/treatment-plans/:id/transition-stage — immediate DB status update and notification dispatch.
 * 7. POST /api/v1/treatment-plans/dropout-prevention/run — batch generation of curator recall tasks.
 * 8. POST /api/v1/treatment-plans/:id/create-dropout-recall — 1-click single recall task with deduplication.
 * 9. Pipeline analytics and drop-out risk flags calculation.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db/client.js";
import {
	appointments,
	auditEvents,
	clinics,
	organizations,
	patientRecalls,
	patients,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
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
	syncRecallOnAppointmentCompleted,
	syncRecallOnAppointmentCreated,
} from "../../services/patients/recallSyncService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "pipelineCoordinatorTest";
const TEST_SECRET = "pipeline-coordinator-rls-secret-".padEnd(48, "p");
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 12);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 10);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const OTHER_PATIENT_ID = fixtureUuid(NAMESPACE, 104);
const PATIENT_ID = fixtureUuid(NAMESPACE, 2);
const PLAN_1_ID = fixtureUuid(NAMESPACE, 3);
const PLAN_2_ID = fixtureUuid(NAMESPACE, 4);
const PLAN_3_ID = fixtureUuid(NAMESPACE, 5);
const PLAN_4_ID = fixtureUuid(NAMESPACE, 6);
const PATIENT_2_ID = fixtureUuid(NAMESPACE, 7);
const PATIENT_3_ID = fixtureUuid(NAMESPACE, 8);

describe("Treatment Pipeline Coordinator & Reactive Recall Synchronization", () => {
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
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
			...(spoofOrgId
				? {
						[ORGANIZATION_HEADER]: spoofOrgId,
						organizationid: spoofOrgId,
						"x-dente-organization-id": spoofOrgId,
					}
				: {}),
		};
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
		await app.register(publicBudgetRoutes);
		await app.register(treatmentPlanRoutes);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника ДЕНТЕ Тест",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Основной филиал воронки",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Координатор",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Соколов Дмитрий Сергеевич",
					phone: "+7 (999) 456-78-90",
				})
				.onConflictDoNothing();

			await tx.insert(treatmentPlans).values({
				id: PLAN_1_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План терапевтического лечения",
				title: "План терапевтического лечения",
				status: "Approved",
				totalPrice: "13500.00",
				totalPriceKopecks: 1_350_000n,
				planDiscountKopecks: 150_000n,
			});

			await tx.insert(treatmentPlans).values({
				id: PLAN_2_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План ортопедического лечения",
				title: "План ортопедического лечения",
				status: "Approved",
				totalPrice: "45000.00",
				totalPriceKopecks: 4_500_000n,
				planDiscountKopecks: 0n,
			});
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника воронки",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал воронки",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Воронки",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Пациент Воронки",
					phone: "+7 (999) 000-01-01",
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
					fullName: "Д-р Координатор",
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
					fullName: "Чужой Врач Воронки",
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
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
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

	test("4. GET /api/v1/treatment-plans/pipeline — 5-column coordinator pipeline aggregator", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: orgHeaders(),
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);

		assert.ok(body.pipeline);
		assert.ok(body.pipeline.requires_budget);
		assert.ok(body.pipeline.awaiting_decision);
		assert.ok(body.pipeline.no_appointment);
		assert.ok(body.pipeline.in_progress_abandoned);
		assert.ok(body.pipeline.completed);

		// Both Plan 1 (approved) and Plan 2 (approved) have no appointments booked yet
		// So they should be categorized in 'no_appointment'
		assert.ok(body.pipeline.no_appointment.length >= 2);
		for (const card of body.pipeline.no_appointment) {
			assert.equal(card.doctorName, "", "Unassigned treatment plan must emit empty doctorName, never phantom placeholder");
		}
		assert.ok(body.summary.counts.total >= 2);
		assert.equal(body.summary.totalsKopecks.no_appointment, 5_850_000);
		assert.equal(body.summary.totalsKopecks.total, 5_850_000);
		assert.equal(body.summary.totalsRub.total, 58_500);
	});

	test("5. Reactive Visit <-> Recall Synchronization", async () => {
		const apptId = fixtureUuid(NAMESPACE, 11);
		const now = new Date();

		// 1. Create a pending recall in DB
		const [initialRecall] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.insert(patientRecalls)
				.values({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					reason: "Плановый профилактический осмотр и гигиена",
					cohortType: "hygiene_therapy",
					status: "pending",
					dueDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000), // +7 days
				})
				.returning({ id: patientRecalls.id }),
		);

		assert.ok(initialRecall?.id);

		// 2. Create appointment in DB (just as createAppointmentInDb does in real flow)
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				startsAt: now,
				endsAt: new Date(now.getTime() + 30 * 60 * 1000),
				status: "planned",
			});
		});

		// Simulate appointment creation hook -> pending recall moves to 'scheduled'
		await syncRecallOnAppointmentCreated(ORG_ID, {
			id: apptId,
			patientId: PATIENT_ID,
			reason: "Профгигиена и осмотр",
		});

		const [scheduledRecall] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: patientRecalls.status, scheduledAppointmentId: patientRecalls.scheduledAppointmentId })
				.from(patientRecalls)
				.where(eq(patientRecalls.id, initialRecall.id)),
		);

		assert.equal(scheduledRecall?.status, "scheduled");
		assert.equal(scheduledRecall?.scheduledAppointmentId, apptId);

		// 3. Update appointment in DB to completed
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(appointments)
				.set({ status: "completed" })
				.where(eq(appointments.id, apptId));
		});

		// 4. Simulate appointment completed -> recall moves to 'completed' & new recall scheduled (+180 days)
		await syncRecallOnAppointmentCompleted(ORG_ID, apptId);

		const [completedRecall] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: patientRecalls.status, completedAt: patientRecalls.completedAt })
				.from(patientRecalls)
				.where(eq(patientRecalls.id, initialRecall.id)),
		);

		assert.equal(completedRecall?.status, "completed");
		assert.ok(completedRecall?.completedAt);

		// Verify new pending recall was created with dueDate approximately +180 days
		const allRecalls = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: patientRecalls.id, status: patientRecalls.status, dueDate: patientRecalls.dueDate })
				.from(patientRecalls)
				.where(eq(patientRecalls.patientId, PATIENT_ID)),
		);

		const newPending = allRecalls.find((r) => r.status === "pending" && r.id !== initialRecall.id);
		assert.ok(newPending, "New pending recall must be automatically scheduled in +180 days");
		assert.ok(new Date(newPending.dueDate).getTime() > now.getTime() + 170 * 24 * 60 * 60 * 1000);
	});

	test("6. POST /api/v1/treatment-plans/:id/transition-stage — immediate DB status update and audit log", async () => {
		// Transition PLAN_2_ID to 'Active'
		const res1 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_2_ID}/transition-stage`,
			headers: orgHeaders(true),
			payload: {
				status: "Active",
				reason: "Пациент начал комплексное лечение",
			},
		});

		assert.equal(res1.statusCode, 200);
		const b1 = JSON.parse(res1.payload);
		assert.equal(b1.success, true);
		assert.equal(b1.status, "Active");

		// Verify in DB
		const [planInDb1] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: treatmentPlans.status })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_2_ID)),
		);
		assert.equal(planInDb1?.status, "Active");

		// Transition via targetStage: 'completed'
		const res2 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_2_ID}/transition-stage`,
			headers: orgHeaders(true),
			payload: {
				targetStage: "completed",
			},
		});

		assert.equal(res2.statusCode, 200);
		const b2 = JSON.parse(res2.payload);
		assert.equal(b2.success, true);
		assert.equal(b2.status, "Completed");

		const [planInDb2] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: treatmentPlans.status, curatorFunnelStage: treatmentPlans.curatorFunnelStage })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_2_ID)),
		);
		assert.equal(planInDb2?.status, "Completed");
		assert.equal(planInDb2?.curatorFunnelStage, "completed");

		// Transition to in_progress_abandoned (проверка ликвидации отката карточки куратора)
		const res3 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_2_ID}/transition-stage`,
			headers: orgHeaders(true),
			payload: {
				targetStage: "in_progress_abandoned",
				reason: "Пациент перестал выходить на связь",
			},
		});
		assert.equal(res3.statusCode, 200);
		const b3 = JSON.parse(res3.payload);
		assert.equal(b3.newStage, "in_progress_abandoned");

		const [planInDb3] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ status: treatmentPlans.status, curatorFunnelStage: treatmentPlans.curatorFunnelStage })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_2_ID)),
		);
		assert.equal(planInDb3?.curatorFunnelStage, "in_progress_abandoned");

		// Проверка, что воронка pipeline кладет план строго в in_progress_abandoned (без самовольного отката)
		const pipelineRes = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: orgHeaders(),
		});
		assert.equal(pipelineRes.statusCode, 200);
		const pipelineBody = JSON.parse(pipelineRes.payload);
		const abandonedCards = pipelineBody.pipeline.in_progress_abandoned;
		const foundPlan = abandonedCards.find((c: { id: string }) => c.id === PLAN_2_ID);
		assert.ok(foundPlan, "Карточка должна оставаться в колонке in_progress_abandoned без отката назад");
		assert.equal(foundPlan.stage, "in_progress_abandoned");
	});

	test("7. POST /api/v1/treatment-plans/dropout-prevention/run — batch generation of curator recall tasks", async () => {
		const pastDate = new Date(Date.now() - 21 * 24 * 60 * 60 * 1000); // 21 days ago

		// Seed Patient 3 and Plan 3 without appointments: Approved 21 days ago
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: PATIENT_3_ID,
					organizationId: ORG_ID,
					fullName: "Николаев Роман Игоревич",
					phone: "+7 (999) 777-88-99",
				})
				.onConflictDoNothing();

			await tx.insert(treatmentPlans).values({
				id: PLAN_3_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_3_ID,
				name: "Имплантация и протезирование",
				title: "Имплантация и протезирование",
				status: "Approved",
				approvedAt: pastDate,
				updatedAt: pastDate,
				createdAt: pastDate,
				totalPrice: "85000.00",
				totalPriceKopecks: 8_500_000n,
				planDiscountKopecks: 0n,
			});
		});

		// Trigger batch dropout check (threshold = 14 days)
		const res = await app.inject({
			method: "POST",
			url: "/api/v1/treatment-plans/dropout-prevention/run",
			headers: orgHeaders(true),
			payload: { minDays: 14 },
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);
		assert.equal(body.success, true);
		assert.ok(body.data.evaluatedPlans >= 1);
		assert.ok(body.data.dropoutRiskCount >= 1);
		assert.ok(body.data.tasksCreated >= 1);

		// Verify task in patientRecalls
		const recallsInDb = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_ID),
						eq(patientRecalls.patientId, PATIENT_3_ID),
						eq(patientRecalls.cohortType, "treatment_plan_followup"),
					),
				),
		);
		assert.ok(recallsInDb.length >= 1, "At least one recall task must be created for dropout plan");
		assert.equal(recallsInDb[0]?.status, "pending");
	});

	test("8. POST /api/v1/treatment-plans/:id/create-dropout-recall — 1-click single recall task with deduplication", async () => {
		// Seed Patient 2 and Plan 4
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: PATIENT_2_ID,
					organizationId: ORG_ID,
					fullName: "Васильева Елена Павловна",
					phone: "+7 (999) 111-22-33",
				})
				.onConflictDoNothing();

			await tx.insert(treatmentPlans).values({
				id: PLAN_4_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_2_ID,
				name: "Ортодонтическое лечение",
				title: "Ортодонтическое лечение",
				status: "Approved",
				totalPrice: "115000.00",
				totalPriceKopecks: 11_500_000n,
				planDiscountKopecks: 500_000n,
			});
		});

		// First creation: success 200
		const res1 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_4_ID}/create-dropout-recall`,
			headers: orgHeaders(true),
			payload: { notes: "Пациент взял паузу на раздумья, связаться" },
		});

		assert.equal(res1.statusCode, 200);
		const b1 = JSON.parse(res1.payload);
		assert.equal(b1.success, true);
		assert.ok(b1.recallId);

		// Duplicate creation: idempotent 200 with existing recallId and message
		const res2 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_4_ID}/create-dropout-recall`,
			headers: orgHeaders(true),
			payload: { notes: "Повторная попытка" },
		});

		assert.equal(res2.statusCode, 200);
		const b2 = JSON.parse(res2.payload);
		assert.equal(b2.success, true);
		assert.equal(b2.recallId, b1.recallId);
		assert.ok(b2.message.includes("уже находится в очереди"));

		// Non-existent plan returns 404
		const nonExistentPlanId = fixtureUuid(NAMESPACE, 999);
		const res3 = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${nonExistentPlanId}/create-dropout-recall`,
			headers: orgHeaders(true),
		});
		assert.equal(res3.statusCode, 404);
		const b3 = JSON.parse(res3.payload);
		assert.equal(b3.success, false);
		assert.equal(b3.error, "TreatmentPlanNotFound");
		assert.ok(b3.message.includes("не найден"));
	});

	test("9. Pipeline analytics and drop-out risk flags calculation", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: orgHeaders(),
		});

		assert.equal(res.statusCode, 200);
		const body = JSON.parse(res.payload);

		// Analytics block checks
		assert.ok(body.summary);
		assert.ok(body.summary.analytics);

		const { analytics } = body.summary;
		assert.equal(typeof analytics.acceptanceRatePercent, "number");
		assert.equal(Number.isNaN(analytics.acceptanceRatePercent), false);
		assert.ok(analytics.acceptanceRatePercent >= 0 && analytics.acceptanceRatePercent <= 100);

		assert.equal(typeof analytics.averagePlanRub, "number");
		assert.equal(Number.isNaN(analytics.averagePlanRub), false);
		assert.equal(analytics.averagePlanKopecks, Math.round(25_850_000 / 4));
		assert.ok(analytics.averagePlanRub > 0);

		assert.equal(typeof analytics.totalPipelineRub, "number");
		assert.equal(Number.isNaN(analytics.totalPipelineRub), false);
		assert.equal(analytics.totalPipelineKopecks, 25_850_000);
		assert.equal(analytics.totalPipelineRub, 258_500);

		assert.equal(typeof analytics.dropoutRiskCount, "number");
		assert.equal(typeof analytics.totalPlansCount, "number");
		assert.equal(analytics.totalPlansCount, 4);

		// Verify cards have boolean isDropoutRisk and sanitized numbers + exact *Kopecks
		const allCards = [
			...body.pipeline.requires_budget,
			...body.pipeline.awaiting_decision,
			...body.pipeline.no_appointment,
			...body.pipeline.in_progress_abandoned,
			...body.pipeline.completed,
		];

		assert.equal(allCards.length, 4);
		for (const card of allCards) {
			assert.equal(typeof card.isDropoutRisk, "boolean");
			assert.equal(Number.isNaN(card.totalPriceRub), false);
			assert.equal(Number.isNaN(card.daysSinceLastActivity), false);
			assert.equal(Number.isInteger(card.totalPriceKopecks), true);
			assert.equal(Number.isInteger(card.discountKopecks), true);
			assert.equal(Number.isInteger(card.netTotalKopecks), true);
			assert.equal(card.netTotalKopecks, card.totalPriceKopecks - card.discountKopecks);
		}
	});

	test("10. [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/v1/treatment-plans/pipeline" },
			{
				method: "POST" as const,
				url: `/api/v1/treatment-plans/${PLAN_1_ID}/transition-stage`,
				payload: { targetStage: "completed" },
			},
			{
				method: "POST" as const,
				url: "/api/v1/treatment-plans/dropout-prevention/run",
				payload: { minDays: 14 },
			},
			{
				method: "POST" as const,
				url: `/api/v1/treatment-plans/${PLAN_1_ID}/create-dropout-recall`,
				payload: { notes: "Неавторизованная попытка" },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					"x-dente-organization-id": ORG_ID,
					...(req.method === "POST" ? { "idempotency-key": randomUUID() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const foreignPipeline = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: otherHeaders(false, ORG_ID),
		});
		assert.equal(foreignPipeline.statusCode, 200, foreignPipeline.body);
		const foreignPipelineBody = z
			.object({
				summary: z.object({ counts: z.object({ total: z.number() }) }),
				pipeline: z.object({
					requires_budget: z.array(z.unknown()),
					awaiting_decision: z.array(z.unknown()),
					no_appointment: z.array(z.unknown()),
					in_progress_abandoned: z.array(z.unknown()),
					completed: z.array(z.unknown()),
				}),
			})
			.parse(JSON.parse(foreignPipeline.payload));
		assert.equal(foreignPipelineBody.summary.counts.total, 0);
		assert.equal(foreignPipelineBody.pipeline.no_appointment.length, 0);

		const foreignTransition = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_1_ID}/transition-stage`,
			headers: otherHeaders(true, ORG_ID),
			payload: { targetStage: "completed" },
		});
		assert.equal(foreignTransition.statusCode, 404, foreignTransition.body);

		const foreignDropoutRun = await app.inject({
			method: "POST",
			url: "/api/v1/treatment-plans/dropout-prevention/run",
			headers: otherHeaders(true, ORG_ID),
			payload: { minDays: 1 },
		});
		assert.equal(foreignDropoutRun.statusCode, 200, foreignDropoutRun.body);
		const foreignRunBody = z
			.object({
				success: z.boolean(),
				data: z.object({ evaluatedPlans: z.number(), tasksCreated: z.number() }),
			})
			.parse(JSON.parse(foreignDropoutRun.payload));
		assert.equal(foreignRunBody.data.evaluatedPlans, 0);
		assert.equal(foreignRunBody.data.tasksCreated, 0);

		const foreignRecall = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_1_ID}/create-dropout-recall`,
			headers: otherHeaders(true, ORG_ID),
			payload: { notes: "Чужая попытка" },
		});
		assert.equal(foreignRecall.statusCode, 404, foreignRecall.body);
		const foreignRecallBody = z
			.object({
				success: z.boolean(),
				error: z.string(),
				message: z.string(),
			})
			.parse(JSON.parse(foreignRecall.body));
		assert.equal(foreignRecallBody.success, false);
		assert.equal(foreignRecallBody.error, "TreatmentPlanNotFound");
		assert.match(foreignRecallBody.message, /не найден/);

		const tables = [
			"patients",
			"treatment_plans",
			"appointments",
			"patient_recalls",
			"audit_events",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_ID, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, OTHER_PATIENT_ID))).length, 0);
				assert.ok((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID))).length >= 4);
				assert.ok((await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ORG_ID))).length >= 1);
				assert.ok((await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_ID))).length >= 3);
				assert.ok((await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.organizationId, ORG_ID))).length >= 1);
			},
		);
	});
});
