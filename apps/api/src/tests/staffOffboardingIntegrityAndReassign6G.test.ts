/**
 * staffOffboardingIntegrityAndReassign6G.test.ts — Живые PG18 6Г-тесты аудита хвостов при увольнении,
 * единого события аудита STAFF_DEACTIVATED, отзыва сессий/Telegram и пакетной передачи дел (BOLA + мутации).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	auditEvents,
	denteTelegramChatLinks,
	doctorPayrollStatements,
	installmentContracts,
	labOrders,
	organizations,
	orthoTreatmentCourses,
	patients,
	payments,
	payrollClawbackAdjustments,
	staffSessions,
	treatmentPlans,
	users,
} from "../db/schema.js";
import { STAFF_AUDIT_ACTION_DEACTIVATED } from "../db/settings/staffOffboardingSummary.js";
import { registerSettingsRoutes } from "../routes/settings/index.js";
import { registerStaffDomainRoutes } from "../routes/staff/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID();
const ORG_A_ID = fixtureUuid(`staff-offboard-org-a-${RUN_NONCE}`, 1);
const ORG_B_ID = fixtureUuid(`staff-offboard-org-b-${RUN_NONCE}`, 1);
const OWNER_A_ID = fixtureUuid(`staff-offboard-owner-a-${RUN_NONCE}`, 1);
const DEPARTING_DOC_ID = fixtureUuid(`staff-offboard-doc-dep-${RUN_NONCE}`, 1);
const TARGET_DOC_ID = fixtureUuid(`staff-offboard-doc-tgt-${RUN_NONCE}`, 1);
const INACTIVE_DOC_ID = fixtureUuid(`staff-offboard-doc-off-${RUN_NONCE}`, 1);
const ASSISTANT_A_ID = fixtureUuid(`staff-offboard-asst-a-${RUN_NONCE}`, 1);
const DELETE_VIA_SETTINGS_ID = fixtureUuid(`staff-offboard-del-a-${RUN_NONCE}`, 1);
const OWNER_B_ID = fixtureUuid(`staff-offboard-owner-b-${RUN_NONCE}`, 1);
const DOCTOR_B_ID = fixtureUuid(`staff-offboard-doc-b-${RUN_NONCE}`, 1);
const PATIENT_A_ID = fixtureUuid(`staff-offboard-pat-a-${RUN_NONCE}`, 1);
const PATIENT_A2_ID = fixtureUuid(`staff-offboard-pat-a2-${RUN_NONCE}`, 1);
const PLAN_DOCTOR_ID = fixtureUuid(`staff-offboard-plan-d-${RUN_NONCE}`, 1);
const PLAN_CURATOR_ID = fixtureUuid(`staff-offboard-plan-c-${RUN_NONCE}`, 1);
const PLAN_COMPLETED_ID = fixtureUuid(`staff-offboard-plan-done-${RUN_NONCE}`, 1);
const INSTALLMENT_ACTIVE_ID = fixtureUuid(`staff-offboard-inst-act-${RUN_NONCE}`, 1);
const INSTALLMENT_COMPLETED_ID = fixtureUuid(`staff-offboard-inst-done-${RUN_NONCE}`, 1);
const ORTHO_ACTIVE_ID = fixtureUuid(`staff-offboard-ortho-act-${RUN_NONCE}`, 1);
const ORTHO_TERM_ID = fixtureUuid(`staff-offboard-ortho-term-${RUN_NONCE}`, 1);
const LAB_OPEN_ID = fixtureUuid(`staff-offboard-lab-open-${RUN_NONCE}`, 1);
const LAB_DONE_ID = fixtureUuid(`staff-offboard-lab-done-${RUN_NONCE}`, 1);
const PAYMENT_ORIG_ID = fixtureUuid(`staff-offboard-pay-orig-${RUN_NONCE}`, 1);
const CLAWBACK_PENDING_ID = fixtureUuid(`staff-offboard-cb-pend-${RUN_NONCE}`, 1);
const STMT_OLD_ID = fixtureUuid(`staff-offboard-stmt-old-${RUN_NONCE}`, 1);
const STMT_NEW_ID = fixtureUuid(`staff-offboard-stmt-new-${RUN_NONCE}`, 1);
const APPT_FREE_1_ID = fixtureUuid(`staff-offboard-appt-1-${RUN_NONCE}`, 1);
const APPT_CONFLICT_ID = fixtureUuid(`staff-offboard-appt-2-${RUN_NONCE}`, 1);
const APPT_TARGET_BUSY_ID = fixtureUuid(`staff-offboard-appt-busy-${RUN_NONCE}`, 1);
const APPT_AS_ASSISTANT_ID = fixtureUuid(`staff-offboard-appt-asst-${RUN_NONCE}`, 1);

describe("Staff Offboarding Integrity, Audit SSOT & Batch Reassignment (Live PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicAToken = "";
	let ownerAToken = "";
	let departingSessionToken = "";
	let deleteViaSettingsSessionToken = "";

	before(async () => {
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const passHash = await hashCredential("OffboardPass2026!");
		const pinHash = await hashCredential("5678");
		const dayMs = 24 * 60 * 60 * 1000;
		const future1Start = new Date(Date.now() + 2 * dayMs);
		const future1End = new Date(future1Start.getTime() + 45 * 60 * 1000);
		const future2Start = new Date(Date.now() + 3 * dayMs);
		const future2End = new Date(future2Start.getTime() + 60 * 60 * 1000);
		const future3Start = new Date(Date.now() + 4 * dayMs);
		const future3End = new Date(future3Start.getTime() + 30 * 60 * 1000);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника Увольнения А",
				loginId: `org-off-a-${RUN_NONCE.slice(0, 8)}`,
				email: `org.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
				passwordHash: passHash,
				clinicMode: "small_clinic",
			});

			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец А",
					role: "owner",
					email: `owner.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DEPARTING_DOC_ID,
					organizationId: ORG_A_ID,
					fullName: "Доктор Уходящий",
					role: "doctor",
					email: `dep.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: TARGET_DOC_ID,
					organizationId: ORG_A_ID,
					fullName: "Доктор Преемник",
					role: "doctor",
					email: `tgt.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: INACTIVE_DOC_ID,
					organizationId: ORG_A_ID,
					fullName: "Доктор В Архиве",
					role: "doctor",
					email: `off.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: false,
				},
				{
					id: ASSISTANT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Ассистент А",
					role: "assistant",
					email: `asst.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DELETE_VIA_SETTINGS_ID,
					organizationId: ORG_A_ID,
					fullName: "Доктор Через Delete",
					role: "doctor",
					email: `del.off.a.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PATIENT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Первый",
					phone: "+79991110001",
				},
				{
					id: PATIENT_A2_ID,
					organizationId: ORG_A_ID,
					fullName: "Пациент Второй",
					phone: "+79991110002",
				},
			]);

			await tx.insert(appointments).values([
				{
					id: APPT_FREE_1_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DEPARTING_DOC_ID,
					startsAt: future1Start,
					endsAt: future1End,
					status: "planned",
				},
				{
					id: APPT_CONFLICT_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorUserId: DEPARTING_DOC_ID,
					startsAt: future2Start,
					endsAt: future2End,
					status: "confirmed",
				},
				{
					id: APPT_TARGET_BUSY_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A2_ID,
					doctorUserId: TARGET_DOC_ID,
					startsAt: future2Start,
					endsAt: future2End,
					status: "planned",
				},
				{
					id: APPT_AS_ASSISTANT_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A2_ID,
					doctorUserId: TARGET_DOC_ID,
					assistantUserId: DEPARTING_DOC_ID,
					startsAt: future3Start,
					endsAt: future3End,
					status: "planned",
				},
			]);

			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_DOCTOR_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DEPARTING_DOC_ID,
					name: "План имплантации",
					status: "Active",
				},
				{
					id: PLAN_CURATOR_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A2_ID,
					doctorId: TARGET_DOC_ID,
					curatorId: DEPARTING_DOC_ID,
					curatorName: "Доктор Уходящий",
					name: "План протезирования",
					status: "Approved",
				},
				{
					id: PLAN_COMPLETED_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DEPARTING_DOC_ID,
					name: "Закрытый план",
					status: "Completed",
				},
			]);

			await tx.insert(installmentContracts).values([
				{
					id: INSTALLMENT_ACTIVE_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					treatmentPlanId: PLAN_DOCTOR_ID,
					contractNumber: "RS-001",
					totalAmountKopecks: 12000000n,
					paidAmountKopecks: 4500000n,
					remainingAmountKopecks: 7500000n,
					monthsCount: 6,
					status: "active",
				},
				{
					id: INSTALLMENT_COMPLETED_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					treatmentPlanId: PLAN_DOCTOR_ID,
					contractNumber: "RS-002",
					totalAmountKopecks: 5000000n,
					paidAmountKopecks: 5000000n,
					remainingAmountKopecks: 0n,
					monthsCount: 3,
					status: "completed",
				},
			]);

			await tx.insert(orthoTreatmentCourses).values([
				{
					id: ORTHO_ACTIVE_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					treatmentPlanId: PLAN_DOCTOR_ID,
					doctorUserId: DEPARTING_DOC_ID,
					courseType: "aligners",
					paymentModel: "lump_sum_advance",
					totalCoursePriceKopecks: 25000000n,
					orthodontistAdvancePaidKopecks: 8000000n,
					orthodontistEarnedKopecks: 3000000n,
					status: "active",
				},
				{
					id: ORTHO_TERM_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A2_ID,
					doctorUserId: DEPARTING_DOC_ID,
					courseType: "metal_braces",
					paymentModel: "installment_monthly",
					totalCoursePriceKopecks: 15000000n,
					orthodontistAdvancePaidKopecks: 9000000n,
					orthodontistEarnedKopecks: 1000000n,
					status: "terminated_zozpp",
				},
			]);

			await tx.insert(labOrders).values([
				{
					id: LAB_OPEN_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DEPARTING_DOC_ID,
					doctorName: "Доктор Уходящий",
					secureToken: `tok-open-${RUN_NONCE}`,
					status: "in_progress",
					labCostKopecks: 1850000n,
				},
				{
					id: LAB_DONE_ID,
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					doctorId: DEPARTING_DOC_ID,
					doctorName: "Доктор Уходящий",
					secureToken: `tok-done-${RUN_NONCE}`,
					status: "completed",
					labCostKopecks: 990000n,
				},
			]);

			await tx.insert(doctorPayrollStatements).values([
				{
					id: STMT_OLD_ID,
					organizationId: ORG_A_ID,
					doctorId: DEPARTING_DOC_ID,
					period: "2026-10",
					netPayoutKopecks: 4200000n,
					negativeCarryOverKopecks: 1100000n,
					isFinalized: true,
					paidAt: null,
				},
				{
					id: STMT_NEW_ID,
					organizationId: ORG_A_ID,
					doctorId: DEPARTING_DOC_ID,
					period: "2026-11",
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 650000n,
					isFinalized: false,
					paidAt: null,
				},
			]);

			await tx.insert(payments).values({
				id: PAYMENT_ORIG_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ID,
				amountKopecks: 1000000n,
				method: "card",
				status: "paid",
			});

			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAWBACK_PENDING_ID,
				organizationId: ORG_A_ID,
				doctorId: DEPARTING_DOC_ID,
				originalPaymentId: PAYMENT_ORIG_ID,
				sourcePeriodMonth: "2026-10",
				targetPeriodMonth: "2026-12",
				refundAmountKopecks: 500000n,
				clawbackAmountKopecks: 150000n,
				status: "pending",
			});

			await tx.insert(denteTelegramChatLinks).values([
				{
					organizationId: ORG_A_ID,
					botConfigId: "default",
					subjectType: "staff",
					subjectId: DEPARTING_DOC_ID,
					chatFingerprint: `tg-fp-dep-${RUN_NONCE}`,
					chatIdLast4: "1234",
					status: "active",
				},
				{
					organizationId: ORG_A_ID,
					botConfigId: "default",
					subjectType: "staff",
					subjectId: DELETE_VIA_SETTINGS_ID,
					chatFingerprint: `tg-fp-del-${RUN_NONCE}`,
					chatIdLast4: "5678",
					status: "active",
				},
			]);
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Чужая Б",
				loginId: `org-off-b-${RUN_NONCE.slice(0, 8)}`,
				email: `org.off.b.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
				passwordHash: passHash,
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Б",
					role: "owner",
					email: `owner.off.b.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
				{
					id: DOCTOR_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Чужой Врач Б",
					role: "doctor",
					email: `doc.off.b.${RUN_NONCE.slice(0, 8)}@dente-test.local`,
					passwordHash: passHash,
					pinCodeHash: pinHash,
					isActive: true,
				},
			]);
		});

		clinicAToken = signToken(
			{ organizationId: ORG_A_ID, type: "clinic" },
			authTokenSecret(),
		);
		const ownerASess = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец А", role: "owner" },
		});
		ownerAToken = ownerASess.staffToken;

		const depSess = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DEPARTING_DOC_ID, fullName: "Доктор Уходящий", role: "doctor" },
		});
		departingSessionToken = depSess.staffToken;

		const delSess = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DELETE_VIA_SETTINGS_ID, fullName: "Доктор Через Delete", role: "doctor" },
		});
		deleteViaSettingsSessionToken = delSess.staffToken;

		app = await createTenantTestApp();
		await registerSettingsRoutes(app);
		await registerStaffDomainRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		invalidateStaffSessionCache();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	test("1. GET offboarding-summary returns exact clinical & BigInt kopecks totals, BOLA 404 for foreign staff", async () => {
		const foreignRes = await app.inject({
			method: "GET",
			url: `/api/settings/staff/${DOCTOR_B_ID}/offboarding-summary`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
		});
		assert.equal(foreignRes.statusCode, 404);

		const res = await app.inject({
			method: "GET",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding-summary`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const summary = res.json<{
			futureAppointmentsCount: number;
			futureDoctorAppointmentsCount: number;
			futureAssistantAppointmentsCount: number;
			activeTreatmentPlansCount: number;
			activeInstallmentContractsCount: number;
			activeInstallmentRemainingKopecks: string;
			activeOrthoCoursesCount: number;
			orthoUnearnedAdvanceKopecks: string;
			openLabOrdersCount: number;
			openLabOrdersCostKopecks: string;
			unpaidPayrollStatementsCount: number;
			unpaidPayrollPayoutKopecks: string;
			payrollDebtCarryOverKopecks: string;
			pendingPayrollClawbacksCount: number;
			pendingPayrollClawbacksKopecks: string;
		}>();

		assert.equal(summary.futureAppointmentsCount, 3);
		assert.equal(summary.futureDoctorAppointmentsCount, 2);
		assert.equal(summary.futureAssistantAppointmentsCount, 1);
		assert.equal(summary.activeTreatmentPlansCount, 2);
		assert.equal(summary.activeInstallmentContractsCount, 1);
		assert.equal(summary.activeInstallmentRemainingKopecks, "7500000");
		assert.equal(summary.activeOrthoCoursesCount, 1);
		// Only active course: 8_000_000 - 3_000_000 = 5_000_000 (terminated_zozpp excluded)
		assert.equal(summary.orthoUnearnedAdvanceKopecks, "5000000");
		assert.equal(summary.openLabOrdersCount, 1);
		assert.equal(summary.openLabOrdersCostKopecks, "1850000");
		assert.equal(summary.unpaidPayrollStatementsCount, 2);
		assert.equal(summary.unpaidPayrollPayoutKopecks, "4200000");
		// Carry-over comes strictly from latest statement (2026-11), NOT summed with 2026-10
		assert.equal(summary.payrollDebtCarryOverKopecks, "650000");
		assert.equal(summary.pendingPayrollClawbacksCount, 1);
		assert.equal(summary.pendingPayrollClawbacksKopecks, "150000");
	});

	test("2. POST offboarding/reassign blocks cross-tenant BOLA, inactive target, non-doctor role, and self-assign", async () => {
		const foreignTarget = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: DOCTOR_B_ID },
		});
		assert.equal(foreignTarget.statusCode, 404);

		const foreignSource = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DOCTOR_B_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: TARGET_DOC_ID },
		});
		assert.equal(foreignSource.statusCode, 404);

		const inactiveTarget = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: INACTIVE_DOC_ID },
		});
		assert.equal(inactiveTarget.statusCode, 409);

		const assistantTarget = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: ASSISTANT_A_ID },
		});
		assert.equal(assistantTarget.statusCode, 422);

		const selfTarget = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: DEPARTING_DOC_ID },
		});
		assert.equal(selfTarget.statusCode, 400);

		// Verify nothing was mutated by rejected calls
		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const [plan] = await tx
				.select({ doctorId: treatmentPlans.doctorId })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_DOCTOR_ID));
			assert.equal(plan?.doctorId, DEPARTING_DOC_ID);
		});
	});

	test("3. Deactivation via PUT /api/staff/:id/profile revokes sessions & Telegram, emits canonical STAFF_DEACTIVATED once, never blocks", async () => {
		const res = await app.inject({
			method: "PUT",
			url: `/api/staff/${DEPARTING_DOC_ID}/profile`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { active: false },
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			futureAppointmentsCount: number;
			offboardingSummary: {
				futureAppointmentsCount: number;
				sessionsRevokedCount: number;
				telegramUnlinkedCount: number;
				activeInstallmentContractsCount: number;
				activeInstallmentRemainingKopecks: string;
			};
		}>();
		assert.equal(body.futureAppointmentsCount, 3);
		assert.equal(body.offboardingSummary.sessionsRevokedCount, 1);
		assert.equal(body.offboardingSummary.telegramUnlinkedCount, 1);
		assert.equal(body.offboardingSummary.activeInstallmentContractsCount, 1);
		assert.equal(body.offboardingSummary.activeInstallmentRemainingKopecks, "7500000");

		// Repeat deactivation is idempotent and must NOT emit a second STAFF_DEACTIVATED row
		const repeatRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DEPARTING_DOC_ID}/profile`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { active: false },
		});
		assert.equal(repeatRes.statusCode, 200);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const auditRows = await tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityId, DEPARTING_DOC_ID),
						eq(auditEvents.action, STAFF_AUDIT_ACTION_DEACTIVATED),
					),
				);
			assert.equal(auditRows.length, 1);

			const legacyRows = await tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityId, DEPARTING_DOC_ID),
						eq(auditEvents.action, "STAFF_DEACTIVATE"),
					),
				);
			assert.equal(legacyRows.length, 0);

			const tgRows = await tx
				.select({ status: denteTelegramChatLinks.status })
				.from(denteTelegramChatLinks)
				.where(
					and(
						eq(denteTelegramChatLinks.organizationId, ORG_A_ID),
						eq(denteTelegramChatLinks.subjectId, DEPARTING_DOC_ID),
					),
				);
			assert.equal(tgRows[0]?.status, "revoked");

			const sessRows = await tx
				.select({ revokedAt: staffSessions.revokedAt })
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, ORG_A_ID),
						eq(staffSessions.userId, DEPARTING_DOC_ID),
					),
				);
			assert.ok(sessRows.length >= 1 && sessRows.every((s) => s.revokedAt !== null));
		});
		assert.ok(departingSessionToken.length > 10);
	});

	test("4. Batch reassignment transfers non-conflicting future appointments, active plans, ortho courses, and open lab orders while flagging overlaps", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/settings/staff/${DEPARTING_DOC_ID}/offboarding/reassign`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
			payload: { targetDoctorId: TARGET_DOC_ID },
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			ok: boolean;
			reassignedAppointmentsCount: number;
			conflictingAppointmentsCount: number;
			conflictingAppointmentIds: string[];
			reassignedTreatmentPlansCount: number;
			reassignedOrthoCoursesCount: number;
			reassignedLabOrdersCount: number;
			offboardingSummary: {
				futureDoctorAppointmentsCount: number;
				activeTreatmentPlansCount: number;
				activeOrthoCoursesCount: number;
				openLabOrdersCount: number;
			};
		}>();

		assert.equal(body.ok, true);
		assert.equal(body.reassignedAppointmentsCount, 1);
		assert.equal(body.conflictingAppointmentsCount, 1);
		assert.deepEqual(body.conflictingAppointmentIds, [APPT_CONFLICT_ID]);
		assert.equal(body.reassignedTreatmentPlansCount, 2);
		assert.equal(body.reassignedOrthoCoursesCount, 1);
		assert.equal(body.reassignedLabOrdersCount, 1);
		assert.equal(body.offboardingSummary.futureDoctorAppointmentsCount, 1);
		assert.equal(body.offboardingSummary.activeTreatmentPlansCount, 0);
		assert.equal(body.offboardingSummary.activeOrthoCoursesCount, 0);
		assert.equal(body.offboardingSummary.openLabOrdersCount, 0);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const [movedAppt] = await tx
				.select({ doctorUserId: appointments.doctorUserId })
				.from(appointments)
				.where(eq(appointments.id, APPT_FREE_1_ID));
			assert.equal(movedAppt?.doctorUserId, TARGET_DOC_ID);

			const [conflictAppt] = await tx
				.select({ doctorUserId: appointments.doctorUserId })
				.from(appointments)
				.where(eq(appointments.id, APPT_CONFLICT_ID));
			assert.equal(conflictAppt?.doctorUserId, DEPARTING_DOC_ID);

			const [completedPlan] = await tx
				.select({ doctorId: treatmentPlans.doctorId })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_COMPLETED_ID));
			assert.equal(completedPlan?.doctorId, DEPARTING_DOC_ID);

			const [doneLab] = await tx
				.select({ doctorId: labOrders.doctorId })
				.from(labOrders)
				.where(eq(labOrders.id, LAB_DONE_ID));
			assert.equal(doneLab?.doctorId, DEPARTING_DOC_ID);

			const [openLab] = await tx
				.select({ doctorId: labOrders.doctorId, doctorName: labOrders.doctorName })
				.from(labOrders)
				.where(eq(labOrders.id, LAB_OPEN_ID));
			assert.equal(openLab?.doctorId, TARGET_DOC_ID);
			assert.equal(openLab?.doctorName, "Доктор Преемник");
		});
	});

	test("5. DELETE /api/settings/staff/:id also emits STAFF_DEACTIVATED once and returns full offboardingSummary", async () => {
		const res = await app.inject({
			method: "DELETE",
			url: `/api/settings/staff/${DELETE_VIA_SETTINGS_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicAToken,
				[STAFF_TOKEN_HEADER]: ownerAToken,
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			active: boolean;
			offboardingSummary: {
				sessionsRevokedCount: number;
				telegramUnlinkedCount: number;
			};
		}>();
		assert.equal(body.active, false);
		assert.equal(body.offboardingSummary.sessionsRevokedCount, 1);
		assert.equal(body.offboardingSummary.telegramUnlinkedCount, 1);

		await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const rows = await tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityId, DELETE_VIA_SETTINGS_ID),
						eq(auditEvents.action, STAFF_AUDIT_ACTION_DEACTIVATED),
					),
				);
			assert.equal(rows.length, 1);
		});
		assert.ok(deleteViaSettingsSessionToken.length > 10);
	});
});
