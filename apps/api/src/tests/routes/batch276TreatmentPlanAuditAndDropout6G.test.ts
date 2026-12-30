/**
 * Batch276 (PG18 + FORCE RLS):
 * 1. Real `audit_events.actor_user_id === DOCTOR_ID` across all 6 treatmentPlan mutation files (7 inserts):
 *    - handleCreateTreatmentPlan (`TREATMENT_PLAN_CREATED`)
 *    - handleUpdateTreatmentPlan (`TREATMENT_PLAN_UPDATED`)
 *    - handleApproveTreatmentPlan (`TREATMENT_PLAN_APPROVED`)
 *    - handleUpdateTreatmentPlanStatus (`TREATMENT_PLAN_STATUS_CHANGED`)
 *    - handleStageTransition (`TREATMENT_PLAN_STAGE_TRANSITION`)
 *    - handleCreateBudgetLink (`BUDGET_LINK_GENERATED`)
 *    - handleSignTreatmentPlanPep (`TREATMENT_PLAN_SIGNED_PEP`)
 *    Plus clinic-token-only requests and public patient budget signing record `actorUserId === null`.
 *    Plus `resolveTreatmentPlanActorUserId` ignores cross-tenant/non-existent/invalid user IDs (no 22P02/23503).
 * 2. `POST /api/v1/treatment-plans/:id/create-dropout-recall`:
 *    - invalid UUID -> 400 ValidationError
 *    - missing/foreign plan -> 404 TreatmentPlanNotFound
 *    - unauthenticated spoofed `x-organization-id` -> 401
 *    - ROT-058: thrown 404 rolls back tx and does NOT poison `idempotency_keys`; reusing the same key after creating the plan succeeds with 200.
 * 3. `checkAndGenerateDropoutRecalls`:
 *    - explicit `eq(patients.organizationId, organizationId)` on `innerJoin(patients, ...)` isolates cross-tenant patient rows even under an executor that returns foreign rows or bypasses RLS reads.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	clinics,
	communicationOutbox,
	idempotencyKeys,
	organizations,
	patientRecalls,
	patients,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { resolveTreatmentPlanActorUserId } from "../../routes/treatmentPlan/resolveTreatmentPlanActorUserId.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	checkAndGenerateDropoutRecalls,
	createSinglePlanDropoutRecall,
} from "../../services/patients/treatmentPlanDropoutService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "batch276TreatmentAuditDropout";
const TEST_SECRET = "batch276-treatment-audit-secret-".padEnd(48, "t");
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 3);
const PATIENT_ID = fixtureUuid(NAMESPACE, 4);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 103);
const OTHER_PATIENT_ID = fixtureUuid(NAMESPACE, 104);
const DROPOUT_PLAN_ID = fixtureUuid(NAMESPACE, 201);
const DELAYED_PLAN_ID = fixtureUuid(NAMESPACE, 202);
const CROSS_TENANT_REF_PLAN_ID = fixtureUuid(NAMESPACE, 203);

const TINY_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const idResponseSchema = z.object({
	success: z.boolean(),
	treatmentPlan: z.object({ id: z.string() }),
});

const budgetLinkResponseSchema = z.object({
	success: z.boolean(),
	token: z.string().min(10),
});

const dropoutErrorSchema = z.object({
	success: z.boolean(),
	error: z.string(),
	message: z.string(),
});

const dropoutOkSchema = z.object({
	success: z.boolean(),
	recallId: z.string().uuid(),
	message: z.string(),
});

async function fetchAuditRowsForPlan(
	organizationId: string,
	planId: string,
): Promise<Array<{ action: string; actorUserId: string | null }>> {
	return withTenantReadCtx(organizationId, (tx) =>
		tx
			.select({
				action: auditEvents.action,
				actorUserId: auditEvents.actorUserId,
			})
			.from(auditEvents)
			.where(
				and(
					eq(auditEvents.organizationId, organizationId),
					eq(auditEvents.entityType, "treatment_plan"),
					eq(auditEvents.entityId, planId),
				),
			)
			.orderBy(desc(auditEvents.createdAt)),
	);
}

describe("Batch276: TreatmentPlan audit actorUserId, create-dropout-recall 404, patient JOIN orgId", { concurrency: 1 }, () => {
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

	function staffHeaders(withIdempotency = true): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function clinicOnlyHeaders(withIdempotency = true): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			...(withIdempotency ? { "idempotency-key": randomUUID() } : {}),
		};
	}

	function otherHeaders(
		spoofOrgId?: string,
		idempotencyKey?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherStaffToken,
			"idempotency-key": idempotencyKey ?? randomUUID(),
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

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Батч 276" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Батч 276",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Аудита",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Батч 276",
					phone: "+79990002761",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника Батч 276" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой филиал Батч 276",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Врач Батч 276",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: OTHER_PATIENT_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Пациент Батч 276",
					phone: "+79990002762",
				})
				.onConflictDoNothing();
		});

		app = createTenantTestApp();
		await app.register(publicBudgetRoutes);
		await app.register(treatmentPlanRoutes);
		await app.ready();

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{
				organizationId: OTHER_ORG_ID,
				clinicId: OTHER_CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Врач Аудита",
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
					fullName: "Чужой Врач Батч 276",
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

	test("1. all 6 treatmentPlan mutation files (7 audit inserts) record real actorUserId === DOCTOR_ID", async () => {
		// 1) createTreatmentPlanHandler
		const createRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: staffHeaders(),
			payload: {
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "План для аудита актёра",
				stages: [
					{
						stageOrder: 1,
						stageName: "Санация",
						completionPercentage: 0,
						items: [
							{
								priceId: "A16.07.002",
								name: "Реставрация зуба 16",
								toothNumber: 16,
								quantity: 1,
								price: 7000,
								discount: 0,
							},
						],
					},
				],
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const planId = idResponseSchema.parse(createRes.json()).treatmentPlan.id;

		// 2) updateTreatmentPlanHandler
		const updateRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${planId}`,
			headers: staffHeaders(),
			payload: {
				name: "План для аудита актёра (обновлён)",
				curatorNotes: "Проверка actorUserId при обновлении",
			},
		});
		assert.equal(updateRes.statusCode, 200, updateRes.body);

		// 3a) statusTreatmentPlanHandler -> handleUpdateTreatmentPlanStatus
		const statusRes = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${planId}/status`,
			headers: staffHeaders(),
			payload: { status: "Active" },
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);

		// 3b) statusTreatmentPlanHandler -> handleApproveTreatmentPlan
		const approveRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/approve`,
			headers: staffHeaders(),
			payload: { selectedTier: "optimum" },
		});
		assert.equal(approveRes.statusCode, 200, approveRes.body);

		// 4) stageTransitionHandler
		const stageRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${planId}/transition-stage`,
			headers: staffHeaders(),
			payload: { targetStage: "in_progress_abandoned", reason: "Пауза" },
		});
		assert.equal(stageRes.statusCode, 200, stageRes.body);

		// 5) budgetLinkHandler
		const linkRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/create-budget-link`,
			headers: staffHeaders(),
		});
		assert.equal(linkRes.statusCode, 200, linkRes.body);
		const budgetToken = budgetLinkResponseSchema.parse(linkRes.json()).token;

		// 6) pepSigner (staff-authenticated SMS PEP confirmation)
		const otpReqRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeaders(),
			payload: {
				action: "request_code",
				method: "sms",
				phone: "+79990002761",
			},
		});
		assert.equal(otpReqRes.statusCode, 200, otpReqRes.body);
		const [smsRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.patientId, PATIENT_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		const otpCode = smsRow?.body.match(/DENTE:\s*(\d{6})/)?.[1];
		assert.ok(otpCode, "OTP code must exist in communication_outbox");

		const signPepRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeaders(),
			payload: {
				action: "confirm",
				method: "sms",
				code: otpCode,
				signerName: "Пациент Батч 276",
			},
		});
		assert.equal(signPepRes.statusCode, 200, signPepRes.body);

		const rows = await fetchAuditRowsForPlan(ORG_ID, planId);
		const expectedActions = [
			"TREATMENT_PLAN_CREATED",
			"TREATMENT_PLAN_UPDATED",
			"TREATMENT_PLAN_STATUS_CHANGED",
			"TREATMENT_PLAN_APPROVED",
			"TREATMENT_PLAN_STAGE_TRANSITION",
			"BUDGET_LINK_GENERATED",
			"TREATMENT_PLAN_SIGNED_PEP",
		];
		for (const action of expectedActions) {
			const match = rows.find((r) => r.action === action);
			assert.ok(match, `Missing audit_events row for ${action}`);
			assert.equal(
				match.actorUserId,
				DOCTOR_ID,
				`${action} must record authenticated DOCTOR_ID, got ${String(match.actorUserId)}`,
			);
		}

		// Public patient signing via portal budget link MUST keep actorUserId === null
		const verifyRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/verify`,
			payload: { phone_last4: "2761" },
		});
		assert.equal(verifyRes.statusCode, 200, verifyRes.body);
		const verifySessionToken = z
			.object({ sessionToken: z.string() })
			.parse(verifyRes.json()).sessionToken;

		const publicSignRes = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${budgetToken}/sign`,
			headers: {
				authorization: `Bearer ${verifySessionToken}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				signaturePng: TINY_PNG_DATA_URL,
				signerName: "Пациент Батч 276",
			},
		});
		assert.equal(publicSignRes.statusCode, 200, publicSignRes.body);

		const afterPublicRows = await fetchAuditRowsForPlan(ORG_ID, planId);
		const remoteSignRow = afterPublicRows.find(
			(r) => r.action === "BUDGET_SIGNED_REMOTE",
		);
		assert.ok(remoteSignRow, "Expected BUDGET_SIGNED_REMOTE audit row");
		assert.equal(remoteSignRow.actorUserId, null);

		// Clinic-token-only mutation (no staff user) also records actorUserId === null cleanly
		const clinicCreateRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: clinicOnlyHeaders(),
			payload: {
				patientId: PATIENT_ID,
				name: "План без staffToken",
			},
		});
		assert.equal(clinicCreateRes.statusCode, 201, clinicCreateRes.body);
		const clinicPlanId = idResponseSchema.parse(clinicCreateRes.json())
			.treatmentPlan.id;
		const clinicRows = await fetchAuditRowsForPlan(ORG_ID, clinicPlanId);
		assert.equal(clinicRows[0]?.action, "TREATMENT_PLAN_CREATED");
		assert.equal(clinicRows[0]?.actorUserId, null);
	});

	test("2. resolveTreatmentPlanActorUserId rejects invalid, missing, and cross-tenant user IDs", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			assert.equal(
				await resolveTreatmentPlanActorUserId(tx, undefined, ORG_ID, DOCTOR_ID),
				DOCTOR_ID,
			);
			assert.equal(
				await resolveTreatmentPlanActorUserId(
					tx,
					undefined,
					ORG_ID,
					OTHER_DOCTOR_ID,
				),
				null,
			);
			assert.equal(
				await resolveTreatmentPlanActorUserId(
					tx,
					undefined,
					ORG_ID,
					"not-a-uuid",
				),
				null,
			);
			assert.equal(
				await resolveTreatmentPlanActorUserId(tx, undefined, ORG_ID, null),
				null,
			);
		});
	});

	test("3. create-dropout-recall returns 400 invalid UUID, 401 unauth spoof, 404 not-found/foreign, and does not cache 404 in idempotency_keys", async () => {
		// Unauthenticated spoofed org header -> 401
		const unauthRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${fixtureUuid(NAMESPACE, 998)}/create-dropout-recall`,
			headers: {
				[ORGANIZATION_HEADER]: ORG_ID,
				organizationid: ORG_ID,
				"x-dente-organization-id": ORG_ID,
				"idempotency-key": randomUUID(),
			},
			payload: { notes: "Spoof" },
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		// Invalid UUID -> 400
		const badUuidRes = await app.inject({
			method: "POST",
			url: "/api/v1/treatment-plans/not-a-valid-uuid/create-dropout-recall",
			headers: staffHeaders(),
			payload: { notes: "Bad ID" },
		});
		assert.equal(badUuidRes.statusCode, 400, badUuidRes.body);
		assert.equal(
			dropoutErrorSchema.parse(badUuidRes.json()).error,
			"ValidationError",
		);

		// Missing plan with idempotency key -> 404 and NOT cached in idempotency_keys
		const reuseKey = randomUUID();
		const missingRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${DELAYED_PLAN_ID}/create-dropout-recall`,
			headers: {
				...staffHeaders(false),
				"idempotency-key": reuseKey,
			},
			payload: { notes: "Проверка не-кэширования 404" },
		});
		assert.equal(missingRes.statusCode, 404, missingRes.body);
		const missingBody = dropoutErrorSchema.parse(missingRes.json());
		assert.equal(missingBody.success, false);
		assert.equal(missingBody.error, "TreatmentPlanNotFound");

		const cachedRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: idempotencyKeys.id, responseCode: idempotencyKeys.responseCode })
				.from(idempotencyKeys)
				.where(
					and(
						eq(idempotencyKeys.clinicId, ORG_ID),
						eq(idempotencyKeys.key, reuseKey),
					),
				),
		);
		assert.equal(
			cachedRows.length,
			0,
			`ROT-058: 404 must roll back and leave 0 rows in idempotency_keys, found ${JSON.stringify(cachedRows)}`,
		);

		// After the plan exists, reusing the same idempotency key MUST execute and succeed with 200
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: DELAYED_PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "Отложенный план",
				title: "Отложенный план",
				status: "Approved",
				totalPrice: "10000.00",
				totalPriceKopecks: 1_000_000n,
				planDiscountKopecks: 0n,
			});
		});

		const retryRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${DELAYED_PLAN_ID}/create-dropout-recall`,
			headers: {
				...staffHeaders(false),
				"idempotency-key": reuseKey,
			},
			payload: { notes: "Проверка не-кэширования 404" },
		});
		assert.equal(retryRes.statusCode, 200, retryRes.body);
		assert.equal(dropoutOkSchema.parse(retryRes.json()).success, true);

		// Foreign tenant with spoofed ORG_ID header -> 404
		const foreignRes = await app.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${DELAYED_PLAN_ID}/create-dropout-recall`,
			headers: otherHeaders(ORG_ID),
			payload: { notes: "Чужой план" },
		});
		assert.equal(foreignRes.statusCode, 404, foreignRes.body);
		assert.equal(
			dropoutErrorSchema.parse(foreignRes.json()).error,
			"TreatmentPlanNotFound",
		);

		// Direct service contract returns errorCode: "TreatmentPlanNotFound"
		const directMissing = await createSinglePlanDropoutRecall(
			ORG_ID,
			fixtureUuid(NAMESPACE, 997),
		);
		assert.equal(directMissing.success, false);
		assert.equal(directMissing.errorCode, "TreatmentPlanNotFound");
	});

	test("4. checkAndGenerateDropoutRecalls enforces explicit eq(patients.organizationId, organizationId) in innerJoin under FORCE RLS", async () => {
		const pastDate = new Date(Date.now() - 25 * 24 * 60 * 60 * 1000);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: DROPOUT_PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План для теста JOIN",
				title: "План для теста JOIN",
				status: "Approved",
				approvedAt: pastDate,
				updatedAt: pastDate,
				createdAt: pastDate,
				totalPrice: "30000.00",
				totalPriceKopecks: 3_000_000n,
				planDiscountKopecks: 0n,
			});
		});

		// Cross-tenant run under real NOSUPERUSER NOBYPASSRLS sees 0 rows of ORG_ID
		const foreignResult = await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"treatment_plans",
					"patients",
					"appointments",
					"patient_recalls",
				],
			},
			(tx) => checkAndGenerateDropoutRecalls(OTHER_ORG_ID, 14, tx),
		);
		assert.equal(foreignResult.evaluatedPlans, 0);
		assert.equal(foreignResult.tasksCreated, 0);

		// Defense-in-depth on REAL PostgreSQL 18:
		// Seed a malformed plan in ORG_ID referencing OTHER_PATIENT_ID (single-column FK),
		// then run under app.superuser_bypass='on' (where RLS USING alone would return OTHER_PATIENT_ID).
		// Explicit `eq(patients.organizationId, organizationId)` on innerJoin MUST drop it.
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: CROSS_TENANT_REF_PLAN_ID,
				organizationId: ORG_ID,
				patientId: OTHER_PATIENT_ID,
				name: "Повреждённая кросс-тенантная ссылка",
				title: "Повреждённая кросс-тенантная ссылка",
				status: "Approved",
				approvedAt: pastDate,
				updatedAt: pastDate,
				createdAt: pastDate,
				totalPrice: "15000.00",
				totalPriceKopecks: 1_500_000n,
				planDiscountKopecks: 0n,
			});

			await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'on', true)`);
			try {
				const bypassResult = await checkAndGenerateDropoutRecalls(ORG_ID, 14, tx);
				const leakedCard = bypassResult.recalls.find(
					(r) => r.planId === CROSS_TENANT_REF_PLAN_ID,
				);
				assert.equal(
					leakedCard,
					undefined,
					"innerJoin(patients, ...) must filter patients.organizationId explicitly even under RLS read bypass",
				);
				const ownCard = bypassResult.recalls.find(
					(r) => r.planId === DROPOUT_PLAN_ID,
				);
				assert.ok(ownCard, "Legitimate own-org dropout plan must still be evaluated");
			} finally {
				await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'off', true)`);
			}
		});

		// Ensure real tenant run created recall only for own patient (never OTHER_PATIENT_ID)
		const ownRecalls = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientRecalls.id, patientId: patientRecalls.patientId })
				.from(patientRecalls)
				.where(eq(patientRecalls.organizationId, ORG_ID)),
		);
		assert.ok(ownRecalls.length >= 1);
		assert.equal(
			ownRecalls.some((r) => r.patientId === OTHER_PATIENT_ID),
			false,
		);
	});
});
