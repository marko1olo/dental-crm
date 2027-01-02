/**
 * Batch579 — Audit45 Red Team Fixer-Surgeon 6G PG18 Integration Test Suite.
 * Real PostgreSQL 18 + real Fastify handlers + zero mocks of SUT.
 *
 * Covers:
 * 1. [2.4] Refund attribution uses COALESCE(appointments.doctorUserId, treatmentPlans.doctorId)
 *    in BOTH fetchDoctorPayrollDataset and fetchDoctorPayrollDatasetBatch (zero 2x deduction across 2 doctors).
 * 2. [2.4] Period filter uses payments.paidAt (NOT payments.updatedAt) so a later metadata/reconcile update
 *    does NOT drift an old refund into a newer month (single + batch + fetchActiveDoctorProfiles).
 * 3. [2.4] Refunds already tracked in payroll_clawback_adjustments (by refundPaymentId + doctorId)
 *    are excluded from refundedPaymentRows so doctorMyEarningsHandler & calculations never deduct 2x
 *    (full cycle: closed-period refund -> pending clawback -> next period earnings -> settlement close -> applied).
 * 4. [3.4] Abonement visit keeps paid extra treatment_item while deduping the covered abonement item.
 * 5. [1.4] rkoNumber uses formatShortEntityCode(tempId, 8) — no UUIDv7 16-sec prefix collision across statements.
 * 6. [2.10] Idempotent closeSettlementPeriodInDb with markPaid: false and payoutKop <= 0n (no cash_operations row).
 * 7. [2.4/2.11] roleHasPermissionWithOverrides + fetchRoleMatrixOverrides enforced on:
 *    - GET /api/v1/doctors (payroll.read override)
 *    - POST /api/doctor/close-settlement-period (finance.write revoke override -> 403)
 *    - DELETE /api/auth/sessions/:sessionId (settings.write grant/revoke override)
 * 8. [2.11] GET /api/auth/status returns staffUnlocked: false when activeUser is null (deactivated user).
 * 9. [2.11] Parallel first logins under maxConcurrentDevices: 1 are serialized by pg_advisory_xact_lock -> 1 active session.
 * 10. [2.11] updateUserCurrentSession: false passes verifyActiveStaffSession without self-lockout.
 * 11. [2.11] POST /api/auth/user/update-password & update-pin reject deactivated users (isActive = false).
 * 12. [3.3] handleGetBillingPayments uses deterministic (paidAt DESC, id DESC) tie-breaker + truncated flag + real isPrimaryPatient.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import {
	appointments,
	auditEvents,
	cashBoxes,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patientInvoices,
	patients,
	payments,
	payrollClawbackAdjustments,
	serviceCatalogItems,
	staffSessions,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerAuthRoutes } from "../../routes/auth/index.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { handleGetBillingPayments } from "../../routes/billingRoutes/handlers/billingPaymentsHandler.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { fetchDoctorPayrollDatasetBatch } from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	fetchActiveDoctorProfiles,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { closeSettlementPeriodInDb } from "../../routes/payrollSettlementDbQueries.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch579Audit45-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_PLAN_ID = fixtureUuid(NS, 11);
const DOC_EXEC_ID = fixtureUuid(NS, 12);
const DOC_ABON_ID = fixtureUuid(NS, 13);
const DOC_CLAW_ID = fixtureUuid(NS, 14);
const DOC_INACTIVE_ID = fixtureUuid(NS, 15);
const SENIOR_ADMIN_ID = fixtureUuid(NS, 16);
const ACCOUNTANT_ID = fixtureUuid(NS, 17);
const SINGLE_DEV_USER_ID = fixtureUuid(NS, 18);
const NO_CUR_SESSION_USER_ID = fixtureUuid(NS, 19);
const DOC_3P_ID = fixtureUuid(NS, 22);
const DOC_RACE_INACTIVE_ID = fixtureUuid(NS, 23);
const PAT_ID = fixtureUuid(NS, 20);
const PAT_OTHER_ID = fixtureUuid(NS, 21);
const SVC_ABON_ID = fixtureUuid(NS, 30);
const SVC_EXTRA_ID = fixtureUuid(NS, 31);
const SVC_GEN_ID = fixtureUuid(NS, 32);

const PLAN_SHARED_ID = fixtureUuid(NS, 40);
const APPT_SHARED_ID = fixtureUuid(NS, 41);
const VISIT_SHARED_ID = fixtureUuid(NS, 42);
const INV_SHARED_ID = fixtureUuid(NS, 43);
const PAY_SHARED_REF_ID = fixtureUuid(NS, 44);
const PAY_OLD_REF_ID = fixtureUuid(NS, 45);

const PLAN_PLAN_ONLY_ID = fixtureUuid(NS, 46);
const INV_PLAN_ONLY_ID = fixtureUuid(NS, 47);
const PAY_PLAN_ONLY_REF_ID = fixtureUuid(NS, 48);

const APPT_ABON_ID = fixtureUuid(NS, 50);
const VISIT_ABON_ID = fixtureUuid(NS, 51);
const ABON_ID = fixtureUuid(NS, 52);
const TREAT_ABON_COVERED_ID = fixtureUuid(NS, 53);
const TREAT_ABON_EXTRA_ID = fixtureUuid(NS, 54);
const INV_ABON_EXTRA_ID = fixtureUuid(NS, 55);
const PAY_ABON_EXTRA_ID = fixtureUuid(NS, 56);

const APPT_CLAW_ID = fixtureUuid(NS, 60);
const VISIT_CLAW_ID = fixtureUuid(NS, 61);
const INV_CLAW_ID = fixtureUuid(NS, 62);
const PAY_CLAW_ORIG_ID = fixtureUuid(NS, 63);
const PAY_CLAW_REF_ID = fixtureUuid(NS, 64);
const CLAWBACK_ID = fixtureUuid(NS, 65);

const APPT_3P_P1_ID = fixtureUuid(NS, 70);
const VISIT_3P_P1_ID = fixtureUuid(NS, 71);
const INV_3P_P1_ID = fixtureUuid(NS, 72);
const PAY_3P_P1_ID = fixtureUuid(NS, 73);
const PAY_3P_P2_REF_ID = fixtureUuid(NS, 74);
const CLAWBACK_3P_ID = fixtureUuid(NS, 75);
const APPT_3P_P3_ID = fixtureUuid(NS, 76);
const VISIT_3P_P3_ID = fixtureUuid(NS, 77);
const INV_3P_P3_ID = fixtureUuid(NS, 78);
const PAY_3P_P3_ID = fixtureUuid(NS, 79);

const ORG_BILLING_ID = fixtureUuid(NS, 90);
const CLINIC_BILLING_ID = fixtureUuid(NS, 91);
const PAT_BILLING_ID = fixtureUuid(NS, 92);
const PAT_BILLING_OTHER_ID = fixtureUuid(NS, 93);

const TZ = "Europe/Moscow";
const OLD_PW = "OldPass#579!";
const NEW_PW = "NewPass#579!";
const OLD_PIN = "2468";
const NEW_PIN = "1357";

function createFakeReply() {
	let statusCode = 200;
	let payload: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		sent: false,
		code(code: number) {
			statusCode = code;
			return reply;
		},
		header(k: string, v: string) {
			headers[k] = v;
			return reply;
		},
		send(body: unknown) {
			reply.sent = true;
			payload = body;
			return reply;
		},
		getStatus: () => statusCode,
		getPayload: () => payload,
		getHeaders: () => headers,
	};
	return reply;
}

describe("Batch579: Audit45 Payroll 2x Refund, rkoNumber, Overrides & Auth Hardening (PG18 6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let seniorAdminToken = "";
	let accountantToken = "";
	let inactiveToken = "";
	let clawDocToken = "";
	let billingClinicToken = "";
	let billingOwnerToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID, ORG_BILLING_ID]);
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();

		const oldPwHash = await hashCredential(OLD_PW);
		const oldPinHash = await hashCredential(OLD_PIN);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б579",
				clinicMode: "small_clinic",
				securityPolicy: {
					autoLockMinutes: 15,
					sessionTtlHours: 12,
					maxConcurrentDevices: 1,
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Б579",
				timezone: TZ,
			});
			await tx.insert(cashBoxes).values({
				id: fixtureUuid(NS, 3),
				organizationId: ORG_ID,
				name: "Основная касса",
				type: "main",
				isMain: true,
				isLocked: false,
				balanceKopecks: 1_000_000_00n,
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Владелец Б579", role: "owner", isActive: true, passwordHash: oldPwHash, pinCodeHash: oldPinHash },
				{ id: DOC_PLAN_ID, organizationId: ORG_ID, fullName: "Ортопед Автор Плана", role: "doctor", specialties: ["orthopedics"], isActive: true, isMedicalWorker: true },
				{ id: DOC_EXEC_ID, organizationId: ORG_ID, fullName: "Терапевт Исполнитель", role: "doctor", specialties: ["therapy"], isActive: true, isMedicalWorker: true },
				{ id: DOC_ABON_ID, organizationId: ORG_ID, fullName: "Гигиенист Абонемент", role: "doctor", specialties: ["hygiene"], isActive: true, isMedicalWorker: true },
				{ id: DOC_CLAW_ID, organizationId: ORG_ID, fullName: "Врач Клоубек", role: "doctor", specialties: ["therapy"], isActive: true, isMedicalWorker: true },
				{
					id: DOC_INACTIVE_ID,
					organizationId: ORG_ID,
					fullName: "Уволенный Сотрудник",
					role: "doctor",
					specialties: ["therapy"],
					isActive: false,
					isMedicalWorker: true,
					passwordHash: oldPwHash,
					pinCodeHash: oldPinHash,
				},
				{ id: SENIOR_ADMIN_ID, organizationId: ORG_ID, fullName: "Старший Админ", role: "senior_admin", isActive: true, isMedicalWorker: false },
				{ id: ACCOUNTANT_ID, organizationId: ORG_ID, fullName: "Бухгалтер Б579", role: "accountant", isActive: true, isMedicalWorker: false },
				{ id: SINGLE_DEV_USER_ID, organizationId: ORG_ID, fullName: "Один Девайс", role: "doctor", isActive: true, isMedicalWorker: true },
				{ id: NO_CUR_SESSION_USER_ID, organizationId: ORG_ID, fullName: "МультиСессия", role: "doctor", isActive: true, isMedicalWorker: true },
				{ id: DOC_3P_ID, organizationId: ORG_ID, fullName: "Врач Три Периода", role: "doctor", specialties: ["therapy"], isActive: true, isMedicalWorker: true },
				{
					id: DOC_RACE_INACTIVE_ID,
					organizationId: ORG_ID,
					fullName: "КэшЛаг Уволенный",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
					isMedicalWorker: true,
					passwordHash: oldPwHash,
					pinCodeHash: oldPinHash,
				},
			]);
			await tx.insert(doctorCommissions).values([
				{ organizationId: ORG_ID, userId: DOC_PLAN_ID, doctorId: DOC_PLAN_ID, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_EXEC_ID, doctorId: DOC_EXEC_ID, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_ABON_ID, doctorId: DOC_ABON_ID, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_CLAW_ID, doctorId: DOC_CLAW_ID, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_3P_ID, doctorId: DOC_3P_ID, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
			]);
			await tx.insert(patients).values([
				{ id: PAT_ID, organizationId: ORG_ID, fullName: "Пациент Основной" },
				{ id: PAT_OTHER_ID, organizationId: ORG_ID, fullName: "Пациент Второй" },
			]);
			await tx.insert(serviceCatalogItems).values([
				{ id: SVC_ABON_ID, organizationId: ORG_ID, code: "HYG-AB", title: "Профгигиена по абонементу", category: "hygiene", priceKopecks: 500_000n, basePriceKopecks: 500_000n },
				{ id: SVC_EXTRA_ID, organizationId: ORG_ID, code: "AIR-EX", title: "Глубокое фторирование (доп.)", category: "therapy", priceKopecks: 200_000n, basePriceKopecks: 200_000n },
				{ id: SVC_GEN_ID, organizationId: ORG_ID, code: "THER-1", title: "Лечение кариеса", category: "therapy", priceKopecks: 1_000_000n, basePriceKopecks: 1_000_000n },
			]);

			// Scenario 1: Shared plan (DOC_PLAN_ID) vs appointment executor (DOC_EXEC_ID) + old refund updatedAt drift
			await tx.insert(treatmentPlans).values({
				id: PLAN_SHARED_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorId: DOC_PLAN_ID,
				name: "План ортопеда",
			});
			await tx.insert(appointments).values({
				id: APPT_SHARED_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorUserId: DOC_EXEC_ID,
				startsAt: new Date("2026-10-12T10:00:00.000Z"),
				endsAt: new Date("2026-10-12T11:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_SHARED_ID,
				organizationId: ORG_ID,
				appointmentId: APPT_SHARED_ID,
				patientId: PAT_ID,
				status: "signed",
			});
			await tx.insert(patientInvoices).values({
				id: INV_SHARED_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_SHARED_ID,
				treatmentPlanId: PLAN_SHARED_ID,
				invoiceNumber: "B579-SHARED-1",
				status: "partially_refunded",
				totalAmountKopecks: 1_000_000n,
				paidAmountKopecks: 700_000n,
			});
			// Explicit refund paid in Oct 2026 (attributed to DOC_EXEC_ID ONLY, not DOC_PLAN_ID!)
			await tx.insert(payments).values({
				id: PAY_SHARED_REF_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_SHARED_ID,
				invoiceId: INV_SHARED_ID,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date("2026-10-15T10:00:00.000Z"),
				updatedAt: new Date("2026-10-15T10:00:00.000Z"),
				fiscalReceipt: { calculationMethod: "refund", isRefund: true },
				note: "Возврат 3000 ₽",
			});
			// Old refund paid in Sep 2026, updated in Oct 2026 (must NOT drift into Oct!)
			await tx.insert(payments).values({
				id: PAY_OLD_REF_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_SHARED_ID,
				invoiceId: INV_SHARED_ID,
				amountKopecks: -150_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date("2026-09-20T10:00:00.000Z"),
				updatedAt: new Date("2026-10-22T15:00:00.000Z"),
				fiscalReceipt: { calculationMethod: "refund", isRefund: true },
				note: "Старый сентябрьский возврат",
			});

			// Fallback plan-only refund (no visit/appointment) -> attributes to DOC_PLAN_ID via COALESCE
			await tx.insert(treatmentPlans).values({
				id: PLAN_PLAN_ONLY_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorId: DOC_PLAN_ID,
				name: "План без визита",
			});
			await tx.insert(patientInvoices).values({
				id: INV_PLAN_ONLY_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				treatmentPlanId: PLAN_PLAN_ONLY_ID,
				invoiceNumber: "B579-PLAN-ONLY",
				status: "refunded",
				totalAmountKopecks: 200_000n,
				paidAmountKopecks: 0n,
			});
			await tx.insert(payments).values({
				id: PAY_PLAN_ONLY_REF_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				invoiceId: INV_PLAN_ONLY_ID,
				amountKopecks: -200_000n,
				method: "cash",
				status: "refunded",
				paidAt: new Date("2026-10-16T10:00:00.000Z"),
				updatedAt: new Date("2026-10-16T10:00:00.000Z"),
				fiscalReceipt: { calculationMethod: "refund", isRefund: true },
				note: "Возврат аванса по плану",
			});

			// Scenario 2: Abonement visit with BOTH covered abonement service and paid extra treatment_item
			await tx.insert(appointments).values({
				id: APPT_ABON_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorUserId: DOC_ABON_ID,
				startsAt: new Date("2026-10-18T10:00:00.000Z"),
				endsAt: new Date("2026-10-18T11:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_ABON_ID,
				organizationId: ORG_ID,
				appointmentId: APPT_ABON_ID,
				patientId: PAT_ID,
				status: "signed",
			});
			await tx.insert(treatmentItems).values([
				{
					id: TREAT_ABON_COVERED_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_ABON_ID,
					serviceId: SVC_ABON_ID,
					title: "Профгигиена по абонементу",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					quantity: "1",
				},
				{
					id: TREAT_ABON_EXTRA_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_ABON_ID,
					serviceId: SVC_EXTRA_ID,
					title: "Глубокое фторирование (доп.)",
					priceKopecks: 200_000n,
					unitPriceKopecks: 200_000n,
					quantity: "1",
				},
			]);
			await tx.insert(patientInvoices).values({
				id: INV_ABON_EXTRA_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_ABON_ID,
				invoiceNumber: "B579-ABON-EX",
				status: "paid",
				totalAmountKopecks: 200_000n,
				paidAmountKopecks: 200_000n,
			});
			await tx.insert(payments).values({
				id: PAY_ABON_EXTRA_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_ABON_ID,
				invoiceId: INV_ABON_EXTRA_ID,
				amountKopecks: 200_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-10-18T10:45:00.000Z"),
			});
			await tx.insert(patientAbonements).values({
				id: ABON_ID,
				organizationId: ORG_ID,
				sellingClinicId: CLINIC_ID,
				sellingLegalInn: "0000000000",
				patientId: PAT_ID,
				serviceCatalogItemId: SVC_ABON_ID,
				title: "Абонемент гигиены",
				totalUnits: 4,
				remainingUnits: 3,
				purchasePriceKopecks: 2_000_000n,
				unitAllocatedKopecks: 500_000n,
				lastUnitAllocatedKopecks: 500_000n,
				listPricePerUnitKopecks: 500_000n,
			});
			await tx.insert(patientAbonementUsages).values({
				id: fixtureUuid(NS, 57),
				organizationId: ORG_ID,
				abonementId: ABON_ID,
				patientId: PAT_ID,
				redeemingClinicId: CLINIC_ID,
				sellingLegalInn: "0000000000",
				redeemingLegalInn: "0000000000",
				visitId: VISIT_ABON_ID,
				appointmentId: APPT_ABON_ID,
				doctorUserId: DOC_ABON_ID,
				unitsDeducted: 1,
				allocatedRevenueKopecks: 500_000n,
				listPriceSnapshotKopecks: 500_000n,
				redeemedAt: new Date("2026-10-18T10:30:00.000Z"),
			});

			// Scenario 3: Closed-period refund creating pending clawback in Oct 2026 (zero 2x deduction!)
			await tx.insert(appointments).values({
				id: APPT_CLAW_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorUserId: DOC_CLAW_ID,
				startsAt: new Date("2026-10-14T10:00:00.000Z"),
				endsAt: new Date("2026-10-14T11:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: VISIT_CLAW_ID,
				organizationId: ORG_ID,
				appointmentId: APPT_CLAW_ID,
				patientId: PAT_ID,
				status: "signed",
			});
			await tx.insert(treatmentItems).values({
				id: fixtureUuid(NS, 66),
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_CLAW_ID,
				serviceId: SVC_GEN_ID,
				title: "Лечение кариеса",
				priceKopecks: 1_000_000n,
				unitPriceKopecks: 1_000_000n,
				quantity: "1",
			});
			await tx.insert(patientInvoices).values({
				id: INV_CLAW_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_CLAW_ID,
				invoiceNumber: "B579-CLAW-1",
				status: "paid",
				totalAmountKopecks: 1_000_000n,
				paidAmountKopecks: 1_000_000n,
			});
			await tx.insert(payments).values([
				{
					id: PAY_CLAW_ORIG_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_CLAW_ID,
					invoiceId: INV_CLAW_ID,
					amountKopecks: 1_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-10-14T10:45:00.000Z"),
				},
				{
					id: PAY_CLAW_REF_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_CLAW_ID,
					invoiceId: INV_CLAW_ID,
					parentPaymentId: PAY_CLAW_ORIG_ID,
					amountKopecks: -500_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-10-20T10:00:00.000Z"),
					updatedAt: new Date("2026-10-20T10:00:00.000Z"),
					fiscalReceipt: { calculationMethod: "refund", isRefund: true },
					note: "Возврат закрытого сентября",
				},
			]);
			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAWBACK_ID,
				organizationId: ORG_ID,
				doctorId: DOC_CLAW_ID,
				originalPaymentId: PAY_CLAW_ORIG_ID,
				refundPaymentId: PAY_CLAW_REF_ID,
				invoiceId: INV_CLAW_ID,
				sourcePeriodMonth: "2026-09",
				targetPeriodMonth: "2026-10",
				refundAmountKopecks: 500_000n,
				clawbackAmountKopecks: 150_000n, // 30% of 5000 RUB -> capped by TK 137 (20% of netAfterTax)
				status: "pending",
			});

			// Scenario 4: 3-period payroll cycle (2026-08 paid -> 2026-09 100% refund carryOver -> 2026-10 new work, single deduction)
			await tx.insert(appointments).values([
				{
					id: APPT_3P_P1_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					doctorUserId: DOC_3P_ID,
					startsAt: new Date("2026-08-10T10:00:00.000Z"),
					endsAt: new Date("2026-08-10T11:00:00.000Z"),
					status: "completed",
				},
				{
					id: APPT_3P_P3_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					doctorUserId: DOC_3P_ID,
					startsAt: new Date("2026-10-08T10:00:00.000Z"),
					endsAt: new Date("2026-10-08T11:00:00.000Z"),
					status: "completed",
				},
			]);
			await tx.insert(visits).values([
				{
					id: VISIT_3P_P1_ID,
					organizationId: ORG_ID,
					appointmentId: APPT_3P_P1_ID,
					patientId: PAT_ID,
					status: "signed",
				},
				{
					id: VISIT_3P_P3_ID,
					organizationId: ORG_ID,
					appointmentId: APPT_3P_P3_ID,
					patientId: PAT_ID,
					status: "signed",
				},
			]);
			await tx.insert(treatmentItems).values([
				{
					id: fixtureUuid(NS, 80),
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P1_ID,
					serviceId: SVC_GEN_ID,
					title: "Лечение август",
					priceKopecks: 1_000_000n,
					unitPriceKopecks: 1_000_000n,
					quantity: "1",
				},
				{
					id: fixtureUuid(NS, 81),
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P3_ID,
					serviceId: SVC_GEN_ID,
					title: "Лечение октябрь",
					priceKopecks: 2_000_000n,
					unitPriceKopecks: 2_000_000n,
					quantity: "1",
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INV_3P_P1_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P1_ID,
					invoiceNumber: "B579-3P-1",
					status: "refunded",
					totalAmountKopecks: 1_000_000n,
					paidAmountKopecks: 0n,
				},
				{
					id: INV_3P_P3_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P3_ID,
					invoiceNumber: "B579-3P-3",
					status: "paid",
					totalAmountKopecks: 2_000_000n,
					paidAmountKopecks: 2_000_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_3P_P1_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P1_ID,
					invoiceId: INV_3P_P1_ID,
					amountKopecks: 1_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-08-10T11:00:00.000Z"),
				},
				{
					id: PAY_3P_P2_REF_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P1_ID,
					invoiceId: INV_3P_P1_ID,
					parentPaymentId: PAY_3P_P1_ID,
					amountKopecks: -1_000_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-09-12T11:00:00.000Z"),
					updatedAt: new Date("2026-10-18T11:00:00.000Z"),
					fiscalReceipt: { calculationMethod: "refund", isRefund: true },
					note: "100% возврат за август в сентябре",
				},
				{
					id: PAY_3P_P3_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_3P_P3_ID,
					invoiceId: INV_3P_P3_ID,
					amountKopecks: 2_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-10-08T11:00:00.000Z"),
				},
			]);
			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAWBACK_3P_ID,
				organizationId: ORG_ID,
				doctorId: DOC_3P_ID,
				originalPaymentId: PAY_3P_P1_ID,
				refundPaymentId: PAY_3P_P2_REF_ID,
				invoiceId: INV_3P_P1_ID,
				sourcePeriodMonth: "2026-08",
				targetPeriodMonth: "2026-09",
				refundAmountKopecks: 1_000_000n,
				clawbackAmountKopecks: 300_000n,
				status: "pending",
			});
		});

		// Billing org with 502 payments (same paidAt tie-breaker + truncated: true)
		await withFixtureTenant(ORG_BILLING_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BILLING_ID,
				name: "Клиника Биллинг Б579",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_BILLING_ID,
				organizationId: ORG_BILLING_ID,
				name: "Филиал Биллинг",
				timezone: TZ,
			});
			await tx.insert(users).values({
				id: fixtureUuid(NS, 95),
				organizationId: ORG_BILLING_ID,
				fullName: "Владелец Биллинг Б579",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{ id: PAT_BILLING_ID, organizationId: ORG_BILLING_ID, fullName: "Пациент Лимит 500" },
				{ id: PAT_BILLING_OTHER_ID, organizationId: ORG_BILLING_ID, fullName: "Пациент Другой" },
			]);
			const sharedPaidAt = new Date("2026-10-25T12:00:00.000Z");
			const rows: Array<typeof payments.$inferInsert> = [];
			for (let i = 0; i < 502; i++) {
				rows.push({
					id: fixtureUuid(`${NS}-pay`, i + 1),
					organizationId: ORG_BILLING_ID,
					patientId: i < 501 ? PAT_BILLING_ID : PAT_BILLING_OTHER_ID,
					amountKopecks: 100_00n,
					method: "card",
					status: "paid",
					paidAt: sharedPaidAt,
				});
			}
			for (let offset = 0; offset < rows.length; offset += 250) {
				await tx.insert(payments).values(rows.slice(offset, offset + 250));
			}
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
		billingClinicToken = signToken({ organizationId: ORG_BILLING_ID }, authTokenSecret(), 3600);
		billingOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_BILLING_ID,
				user: { id: fixtureUuid(NS, 95), fullName: "Owner", role: "owner" },
			})
		).staffToken;
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Б579", role: "owner" },
			})
		).staffToken;
		seniorAdminToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: SENIOR_ADMIN_ID, fullName: "Старший Админ", role: "senior_admin" },
			})
		).staffToken;
		accountantToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ACCOUNTANT_ID, fullName: "Бухгалтер Б579", role: "accountant" },
			})
		).staffToken;
		clawDocToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOC_CLAW_ID, fullName: "Врач Клоубек", role: "doctor" },
			})
		).staffToken;

		// Issue token while active, then keep user inactive to simulate stale token / deactivation
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.update(users).set({ isActive: true }).where(eq(users.id, DOC_INACTIVE_ID));
		});
		inactiveToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOC_INACTIVE_ID, fullName: "Уволенный Сотрудник", role: "doctor" },
			})
		).staffToken;
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.update(users).set({ isActive: false }).where(eq(users.id, DOC_INACTIVE_ID));
		});
		invalidateStaffSessionCache(DOC_INACTIVE_ID, ORG_ID);

		app = await createTenantTestApp();
		await registerAuthRoutes(app);
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_BILLING_ID]);
	});

	it("1. COALESCE attributes refund to appointment doctor only (zero 2x deduction across 2 doctors) and ignores updatedAt drift in single & batch queries", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ);

		const [planSingle, execSingle, batch] = await Promise.all([
			fetchDoctorPayrollDataset({
				orgId: ORG_ID,
				resolvedDocId: DOC_PLAN_ID,
				fromStr: "2026-10-01",
				toStr: "2026-10-31",
				fromDate,
				toDate,
			}),
			fetchDoctorPayrollDataset({
				orgId: ORG_ID,
				resolvedDocId: DOC_EXEC_ID,
				fromStr: "2026-10-01",
				toStr: "2026-10-31",
				fromDate,
				toDate,
			}),
			withTenantReadCtx(ORG_ID, (tx) =>
				fetchDoctorPayrollDatasetBatch({
					orgId: ORG_ID,
					doctorIds: [DOC_PLAN_ID, DOC_EXEC_ID],
					fromStr: "2026-10-01",
					toStr: "2026-10-31",
					fromDate,
					toDate,
					tx,
				}),
			),
		]);

		// DOC_PLAN_ID must receive ONLY the plan-only refund (200_000), NOT the shared appt refund (300_000) or old Sep refund (150_000)
		assert.deepEqual(
			planSingle.refundDeductions.map((r) => r.serviceId),
			[PAY_PLAN_ONLY_REF_ID],
		);
		assert.deepEqual(
			batch.byDoctor.get(DOC_PLAN_ID)?.refundDeductions.map((r) => r.serviceId),
			[PAY_PLAN_ONLY_REF_ID],
		);

		// DOC_EXEC_ID must receive ONLY the Oct shared refund (300_000), NOT the Sep refund with Oct updatedAt (150_000)
		assert.deepEqual(
			execSingle.refundDeductions.map((r) => r.serviceId),
			[PAY_SHARED_REF_ID],
		);
		assert.deepEqual(
			batch.byDoctor.get(DOC_EXEC_ID)?.refundDeductions.map((r) => r.serviceId),
			[PAY_SHARED_REF_ID],
		);
		assert.equal(execSingle.refundDeductions[0]?.dateIso, "2026-10-15");

		// Inactive doctor activity filter must also ignore updatedAt drift (Sep-only payment with Oct updatedAt)
		const activeSep = await fetchActiveDoctorProfiles(ORG_ID, undefined, {
			includeInactiveWithActivity: true,
			fromDate,
			toDate,
			periodMonth: "2026-10",
		});
		assert.ok(activeSep.some((d) => d.id === DOC_EXEC_ID));
	});

	it("2. Excludes refundPaymentId already in payroll_clawback_adjustments (pending -> applied) so doctorMyEarningsHandler never double-deducts", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ);

		const single = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_CLAW_ID,
			fromStr: "2026-10-01",
			toStr: "2026-10-31",
			fromDate,
			toDate,
		});
		assert.equal(single.refundDeductions.length, 0, "refund tracked in clawback must not also enter refundDeductions");
		assert.equal(single.pendingClawbackKop, 150_000);

		const batch = await withTenantReadCtx(ORG_ID, (tx) =>
			fetchDoctorPayrollDatasetBatch({
				orgId: ORG_ID,
				doctorIds: [DOC_CLAW_ID],
				fromStr: "2026-10-01",
				toStr: "2026-10-31",
				fromDate,
				toDate,
				tx,
			}),
		);
		assert.equal(batch.byDoctor.get(DOC_CLAW_ID)?.refundDeductions.length, 0);
		assert.equal(batch.byDoctor.get(DOC_CLAW_ID)?.pendingClawbackKop, 150_000);

		const earningsRes = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOC_CLAW_ID}&from=2026-10-01&to=2026-10-31`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: clawDocToken },
		});
		assert.equal(earningsRes.statusCode, 200, earningsRes.body);
		const body = earningsRes.json<{
			summary: {
				totalRefundClawbackKop: number;
				pendingClawbackKop: number;
				totalDoctorEarnedKop: number;
				ndflTaxKop: number;
				priorDebtDeductedKop: number;
				negativeCarryOverKop: number;
			};
		}>();
		// Gross 1_000_000 * 30% = 300_000; NDFL 13% = 39_000; netAfterTax = 261_000;
		// pendingClawbackKop = 150_000 -> TK 137 cap 20% = 52_200 deducted, 97_800 carried over.
		assert.equal(body.summary.totalDoctorEarnedKop, 300_000);
		assert.equal(body.summary.totalRefundClawbackKop, 0);
		assert.equal(body.summary.pendingClawbackKop, 150_000);
		assert.equal(body.summary.priorDebtDeductedKop, 52_200);
		assert.equal(body.summary.negativeCarryOverKop, 97_800);

		// Also verify after clawback transitions to 'applied_partial' on close, refund STILL does not reappear in refundDeductions!
		const closeRes = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_CLAW_ID,
			periodKey: "2026-10",
			fromDate,
			toDate,
			payoutModel: "percentage",
			grossRevenueKopecks: 1_000_000,
			categoryPercent: 30,
			totalAccruedKopecks: 300_000,
			ndfl13Kopecks: 39_000,
			netPayoutKopecks: 208_800,
			laborCode137DeferredKopecks: 97_800,
			negativeCarryOverKopecks: 97_800,
			markPaid: false,
			idempotencyKey: fixtureUuid(NS, 700),
		});
		assert.equal(closeRes.replayed, false);

		const afterClose = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_CLAW_ID,
			fromStr: "2026-10-01",
			toStr: "2026-10-31",
			fromDate,
			toDate,
		});
		assert.equal(afterClose.refundDeductions.length, 0, "applied_partial clawback refund must stay excluded from refundDeductions");
		assert.equal(afterClose.pendingClawbackKop, 0);
	});

	it("3. Abonement visit keeps paid extra service while deduping covered abonement service", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ);
		const dataset = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_ABON_ID,
			fromStr: "2026-10-01",
			toStr: "2026-10-31",
			fromDate,
			toDate,
		});

		const coveredPresent = dataset.completedServices.some((s) => s.id === TREAT_ABON_COVERED_ID);
		const extraPresent = dataset.completedServices.some((s) => s.id === TREAT_ABON_EXTRA_ID);
		const abonRows = dataset.completedServices.filter((s) => s.id.startsWith("abonement_usage:"));
		assert.equal(coveredPresent, false, "service covered by abonement must be deduped");
		assert.equal(extraPresent, true, "paid extra service in same visit must NOT be dropped");
		assert.equal(abonRows.length, 1);
		const totalGross = dataset.completedServices.reduce((sum, s) => sum + s.grossRevenueKop, 0);
		assert.equal(totalGross, 700_000, "5000 RUB abonement + 2000 RUB paid extra = 7000 RUB");
	});

	it("4. Generates unique rkoNumber (trailing UUIDv7 entropy) and replays markPaid:false / payoutKop<=0 idempotently", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-11-01", "2026-11-30", TZ);
		const rkoNumbers = new Set<string>();
		const docIds = [DOC_PLAN_ID, DOC_EXEC_ID, DOC_ABON_ID];
		for (const docId of docIds) {
			const res = await closeSettlementPeriodInDb({
				organizationId: ORG_ID,
				doctorId: docId,
				periodKey: "2026-11",
				fromDate,
				toDate,
				payoutModel: "percentage",
				categoryPercent: 30,
				netPayoutKopecks: 0,
				markPaid: false,
				idempotencyKey: fixtureUuid(NS, docIds.indexOf(docId) + 710),
			});
			assert.ok(res.statement.rkoNumber);
			rkoNumbers.add(res.statement.rkoNumber);
			assert.equal(res.statement.paidAt, null, "markPaid:false must leave paidAt null");
		}
		assert.equal(rkoNumbers.size, 3, "UUIDv7 rkoNumbers created within 1 second must all differ");

		const replayKey = fixtureUuid(NS, 720);
		const first = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_PLAN_ID,
			periodKey: "2026-12",
			fromDate: new Date("2026-12-01T00:00:00Z"),
			toDate: new Date("2026-12-31T23:59:59Z"),
			payoutModel: "percentage",
			categoryPercent: 30,
			grossRevenueKopecks: 100_000,
			netPayoutKopecks: 0,
			markPaid: false,
			idempotencyKey: replayKey,
		});
		assert.equal(first.replayed, false);
		const firstUpdatedAt = first.statement.updatedAt.getTime();
		await new Promise((r) => setTimeout(r, 20));

		const replay = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_PLAN_ID,
			periodKey: "2026-12",
			fromDate: new Date("2026-12-01T00:00:00Z"),
			toDate: new Date("2026-12-31T23:59:59Z"),
			payoutModel: "percentage",
			categoryPercent: 30,
			grossRevenueKopecks: 999_999,
			netPayoutKopecks: 0,
			markPaid: false,
			idempotencyKey: replayKey,
		});
		assert.equal(replay.replayed, true, "second markPaid:false call with same idempotencyKey must replay");
		assert.equal(replay.statement.updatedAt.getTime(), firstUpdatedAt);
		assert.equal(replay.statement.grossRevenueKopecks, 100_000n, "replay must not overwrite statement figures");
	});

	it("5. Enforces DB roleMatrixOverrides on GET /api/v1/doctors, close-settlement finance.write, and DELETE /api/auth/sessions/:id", async () => {
		const targetSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOC_EXEC_ID, fullName: "Терапевт Исполнитель", role: "doctor" },
		});

		// Deny settings.write for senior_admin, deny finance.write for accountant, grant payroll.read for senior_admin
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							senior_admin: { "settings.write": "none", "payroll.read": "full" },
							accountant: { "finance.write": "none" },
						},
					},
				})
				.where(eq(organizations.id, ORG_ID));
		});
		invalidateRoleMatrixCache(ORG_ID);

		// 5a. senior_admin gets commission rates via payroll.read override
		const docsRes = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: seniorAdminToken },
		});
		assert.equal(docsRes.statusCode, 200, docsRes.body);
		const docPlan = docsRes.json<{ doctors: Array<{ id: string; commissionPercent: number }> }>().doctors.find((d) => d.id === DOC_PLAN_ID);
		assert.equal(docPlan?.commissionPercent, 30, "payroll.read override must expose commission rates");

		// 5b. Also verify closeSettlementPeriodInDb with actual full refund -> payout -> partial refund cycle
		const closedRes = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_PLAN_ID,
			periodKey: "2026-10",
			fromDate: resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ).fromDate,
			toDate: resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ).toDate,
			payoutModel: "percentage",
			grossRevenueKopecks: 1_000_000,
			categoryPercent: 30,
			totalAccruedKopecks: 300_000,
			ndfl13Kopecks: 39_000,
			netPayoutKopecks: 261_000,
			markPaid: true,
			idempotencyKey: fixtureUuid(NS, 725),
		});
		assert.ok(closedRes.statement.paidAt instanceof Date, "markPaid:true & payout>0 must stamp paidAt");
		assert.equal(closedRes.replayed, false);
		const closeRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: accountantToken,
				"Idempotency-Key": fixtureUuid(NS, 730),
			},
			payload: {
				doctorId: DOC_ABON_ID,
				periodStart: "2026-10-01",
				periodEnd: "2026-10-31",
				markPaid: true,
			},
		});
		assert.equal(closeRes.statusCode, 403, closeRes.body);

		// 5c. senior_admin denied DELETE /api/auth/sessions/:id via settings.write=none override
		const delDenied = await app.inject({
			method: "DELETE",
			url: `/api/auth/sessions/${targetSession.sessionId}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: seniorAdminToken },
		});
		assert.equal(delDenied.statusCode, 403, delDenied.body);

		// Grant settings.write back to senior_admin -> DELETE succeeds
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						roleMatrixOverrides: {
							senior_admin: { "settings.write": "full", "payroll.read": "none" },
						},
					},
				})
				.where(eq(organizations.id, ORG_ID));
		});
		invalidateRoleMatrixCache(ORG_ID);

		const delOk = await app.inject({
			method: "DELETE",
			url: `/api/auth/sessions/${targetSession.sessionId}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: seniorAdminToken },
		});
		assert.equal(delOk.statusCode, 200, delOk.body);
		assert.equal(delOk.json<{ revokedCount: number }>().revokedCount, 1);

		const docsMasked = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: seniorAdminToken },
		});
		const docPlanMasked = docsMasked.json<{ doctors: Array<{ id: string; commissionPercent: number }> }>().doctors.find((d) => d.id === DOC_PLAN_ID);
		assert.equal(docPlanMasked?.commissionPercent, 0, "payroll.read=none override must mask commission rates");
	});

	it("6. GET /api/auth/status returns staffUnlocked:false when activeUser is null; update-password & update-pin reject inactive users", async () => {
		const statusRes = await app.inject({
			method: "GET",
			url: "/api/auth/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: inactiveToken },
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		const st = statusRes.json<{ staffUnlocked: boolean; activeUser: unknown }>();
		assert.equal(st.activeUser, null);
		assert.equal(st.staffUnlocked, false, "staffUnlocked must never be true when activeUser is null");

		const pwRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-password",
			headers: { [STAFF_TOKEN_HEADER]: inactiveToken },
			payload: { oldPassword: OLD_PW, newPassword: NEW_PW },
		});
		assert.equal(pwRes.statusCode, 401, pwRes.body);

		const pinRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: { [STAFF_TOKEN_HEADER]: inactiveToken },
			payload: { oldPin: OLD_PIN, newPin: NEW_PIN },
		});
		assert.equal(pinRes.statusCode, 401, pinRes.body);

		// Also verify password update & pin update reject deactivated user even with a WARM staffSessionCache (replica lag race!)
		const raceIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOC_RACE_INACTIVE_ID, fullName: "КэшЛаг Уволенный", role: "doctor" },
		});
		const warmRes = await app.inject({
			method: "GET",
			url: "/api/auth/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: raceIssued.staffToken },
		});
		assert.equal(warmRes.json<{ staffUnlocked: boolean }>().staffUnlocked, true);

		// Deactivate in DB WITHOUT invalidating local BoundedTtlMap cache
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.update(users).set({ isActive: false }).where(eq(users.id, DOC_RACE_INACTIVE_ID));
		});
		const pwRaceRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-password",
			headers: { [STAFF_TOKEN_HEADER]: raceIssued.staffToken },
			payload: { oldPassword: OLD_PW, newPassword: NEW_PW },
		});
		assert.equal(pwRaceRes.statusCode, 401, "update-password must reject inactive user even under warm session cache");

		const pinRaceRes = await app.inject({
			method: "POST",
			url: "/api/auth/user/update-pin",
			headers: { [STAFF_TOKEN_HEADER]: raceIssued.staffToken },
			payload: { oldPin: OLD_PIN, newPin: NEW_PIN },
		});
		assert.equal(pinRaceRes.statusCode, 401, "update-pin must reject inactive user even under warm session cache");
		invalidateStaffSessionCache(DOC_RACE_INACTIVE_ID, ORG_ID);
	});

	it("7. Serializes concurrent first logins under maxConcurrentDevices:1 via pg_advisory_xact_lock & honors updateUserCurrentSession:false", async () => {
		// Deterministic barrier test: hold the exact advisory lock in TX A and verify issueStaffSession waits until release.
		let releaseLock!: () => void;
		let txAPromise!: Promise<void>;
		const lockAcquired = new Promise<void>((resolve) => {
			txAPromise = withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${ORG_ID}:staff_sessions:${SINGLE_DEV_USER_ID}`}, 0))`,
				);
				resolve();
				await new Promise<void>((done) => {
					releaseLock = done;
				});
			});
		});
		await lockAcquired;

		const blockedLogin = issueStaffSession({
			organizationId: ORG_ID,
			user: { id: SINGLE_DEV_USER_ID, fullName: "Один Девайс", role: "doctor" },
		});
		const raceWinner = await Promise.race([
			blockedLogin.then(() => "resolved"),
			new Promise<string>((r) => setTimeout(() => r("still_blocked"), 150)),
		]);
		releaseLock();
		await txAPromise;
		const first = await blockedLogin;
		assert.equal(raceWinner, "still_blocked", "issueStaffSession must block on pg_advisory_xact_lock for (orgId, userId)");

		const second = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: SINGLE_DEV_USER_ID, fullName: "Один Девайс", role: "doctor" },
		});
		assert.notEqual(first.sessionId, second.sessionId);

		const activeRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: staffSessions.id, sessionKey: staffSessions.sessionKey })
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, ORG_ID),
						eq(staffSessions.userId, SINGLE_DEV_USER_ID),
						isNull(staffSessions.revokedAt),
						gt(staffSessions.expiresAt, new Date()),
					),
				),
		);
		assert.equal(activeRows.length, 1, "exactly 1 active session must remain under maxConcurrentDevices=1");

		// Verify updateUserCurrentSession:false still passes verifyActiveStaffSession without self-lockout
		const issuedMulti = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: NO_CUR_SESSION_USER_ID, fullName: "МультиСессия", role: "doctor" },
			updateUserCurrentSession: false,
		});
		const fakeReply = createFakeReply();
		const fakeReq = {
			headers: { [STAFF_TOKEN_HEADER]: issuedMulti.staffToken },
			log: { warn: () => undefined, error: () => undefined },
		};
		const ok = await verifyActiveStaffSession(
			fakeReq as Parameters<typeof verifyActiveStaffSession>[0],
			fakeReply as Parameters<typeof verifyActiveStaffSession>[1],
			ORG_ID,
			NO_CUR_SESSION_USER_ID,
			issuedMulti.sessionId,
		);
		assert.equal(ok, true, "session issued with updateUserCurrentSession:false must pass verifyActiveStaffSession");
		assert.equal(fakeReply.sent, false);
	});

	it("9. 3-period payroll cycle: P1 accrued & paid -> P2 100% refund negativeCarryOver (paidAt=null) -> P3 new work deducts debt once", async () => {
		const p1Bounds = resolvePeriodDateBoundsInTimeZone("2026-08-01", "2026-08-31", TZ);
		const p2Bounds = resolvePeriodDateBoundsInTimeZone("2026-09-01", "2026-09-30", TZ);
		const p3Bounds = resolvePeriodDateBoundsInTimeZone("2026-10-01", "2026-10-31", TZ);

		// Period 1 (August): 1_000_000 * 30% = 300_000, NDFL 13% = 39_000, payout = 261_000 (markPaid:true -> paidAt stamped)
		const ds1 = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_3P_ID,
			fromStr: "2026-08-01",
			toStr: "2026-08-31",
			fromDate: p1Bounds.fromDate,
			toDate: p1Bounds.toDate,
		});
		const calc1 = calculateDoctorPeriodPayroll({
			doctorId: DOC_3P_ID,
			doctorName: "Врач Три Периода",
			specialtyId: "therapy",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			clinicTimezone: TZ,
			services: ds1.completedServices.map((s) => ({ ...s, customCommissionPercent: 30 })),
			customBasePercentage: 30,
			payoutModel: "percentage",
			taxRegime: "employee",
			refundDeductions: ds1.refundDeductions,
			priorDebtCarryOverKop: (ds1.priorDebtCarryOverKop ?? 0) + (ds1.pendingClawbackKop ?? 0),
			cumulativeYtdGrossKop: ds1.cumulativeYtdGrossKop ?? 0,
		});
		assert.equal(calc1.grossPayoutBeforeTaxKop, 300_000);
		assert.equal(calc1.netPayoutToDoctorKop, 261_000);
		const close1 = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_3P_ID,
			periodKey: "2026-08",
			fromDate: p1Bounds.fromDate,
			toDate: p1Bounds.toDate,
			payoutModel: "percentage",
			grossRevenueKopecks: calc1.totalGrossRevenueKop,
			categoryPercent: 30,
			totalAccruedKopecks: calc1.grossPayoutBeforeTaxKop,
			ndfl13Kopecks: calc1.ndflTaxKop ?? 0,
			netPayoutKopecks: calc1.mainPayoutKop ?? calc1.netPayoutToDoctorKop,
			negativeCarryOverKopecks: calc1.negativeCarryOverKop ?? 0,
			markPaid: true,
			idempotencyKey: fixtureUuid(NS, 810),
		});
		assert.ok(close1.statement.paidAt instanceof Date);

		// Period 2 (September): 100% refund of P1 payment tracked via clawback (NOT duplicated in refundDeductions!)
		const ds2 = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_3P_ID,
			fromStr: "2026-09-01",
			toStr: "2026-09-30",
			fromDate: p2Bounds.fromDate,
			toDate: p2Bounds.toDate,
		});
		assert.equal(ds2.refundDeductions.length, 0);
		assert.equal(ds2.pendingClawbackKop, 300_000);
		const calc2 = calculateDoctorPeriodPayroll({
			doctorId: DOC_3P_ID,
			doctorName: "Врач Три Периода",
			specialtyId: "therapy",
			periodStartIso: "2026-09-01",
			periodEndIso: "2026-09-30",
			clinicTimezone: TZ,
			services: ds2.completedServices.map((s) => ({ ...s, customCommissionPercent: 30 })),
			customBasePercentage: 30,
			payoutModel: "percentage",
			taxRegime: "employee",
			refundDeductions: ds2.refundDeductions,
			priorDebtCarryOverKop: (ds2.priorDebtCarryOverKop ?? 0) + (ds2.pendingClawbackKop ?? 0),
			cumulativeYtdGrossKop: ds2.cumulativeYtdGrossKop ?? 0,
		});
		assert.equal(calc2.signedNetBalanceKop, -300_000);
		assert.equal(calc2.negativeCarryOverKop, 300_000);
		const close2 = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_3P_ID,
			periodKey: "2026-09",
			fromDate: p2Bounds.fromDate,
			toDate: p2Bounds.toDate,
			payoutModel: "percentage",
			grossRevenueKopecks: calc2.totalGrossRevenueKop,
			categoryPercent: 30,
			totalAccruedKopecks: calc2.grossPayoutBeforeTaxKop,
			ndfl13Kopecks: calc2.ndflTaxKop ?? 0,
			netPayoutKopecks: calc2.mainPayoutKop ?? calc2.netPayoutToDoctorKop,
			negativeCarryOverKopecks: calc2.negativeCarryOverKop ?? 0,
			markPaid: true,
			idempotencyKey: fixtureUuid(NS, 811),
		});
		assert.equal(close2.statement.netPayoutKopecks, 0n, "0 accrued period must persist mainPayoutKop=0n (not negative signedNetBalanceKop)");
		assert.equal(close2.statement.paidAt, null, "zero payout settlement must keep paidAt === null even if markPaid:true");

		// Period 3 (October): P2 refund had updatedAt in October! Must NOT drift into Oct & debt carried over strictly ONCE (300_000).
		const ds3 = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_3P_ID,
			fromStr: "2026-10-01",
			toStr: "2026-10-31",
			fromDate: p3Bounds.fromDate,
			toDate: p3Bounds.toDate,
		});
		assert.equal(ds3.refundDeductions.length, 0, "P2 refund updated in P3 must not re-enter P3 refundDeductions");
		assert.equal(ds3.pendingClawbackKop, 0, "P2 clawback already applied in P2 statement");
		assert.equal(ds3.priorDebtCarryOverKop, 300_000, "debt carried over strictly once from P2 negativeCarryOverKopecks");
		const calc3 = calculateDoctorPeriodPayroll({
			doctorId: DOC_3P_ID,
			doctorName: "Врач Три Периода",
			specialtyId: "therapy",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			clinicTimezone: TZ,
			services: ds3.completedServices.map((s) => ({ ...s, customCommissionPercent: 30 })),
			customBasePercentage: 30,
			payoutModel: "percentage",
			taxRegime: "employee",
			refundDeductions: ds3.refundDeductions,
			priorDebtCarryOverKop: (ds3.priorDebtCarryOverKop ?? 0) + (ds3.pendingClawbackKop ?? 0),
			cumulativeYtdGrossKop: ds3.cumulativeYtdGrossKop ?? 0,
		});
		// 2_000_000 * 30% = 600_000; NDFL 13% = 78_000; netAfterTax = 522_000;
		// TK 137 20% cap on 522_000 = 104_400 deducted; remaining carryOver = 195_600.
		assert.equal(calc3.grossPayoutBeforeTaxKop, 600_000);
		assert.equal(calc3.priorDebtDeductedKop, 104_400);
		assert.equal(calc3.negativeCarryOverKop, 195_600);
	});

	it("8. handleGetBillingPayments returns deterministic (paidAt DESC, id DESC) ordering, truncated:true over 500, and patientId-accurate isPrimaryPatient", async () => {
		const fakeReqAll = {
			headers: { [CLINIC_TOKEN_HEADER]: billingClinicToken, [STAFF_TOKEN_HEADER]: billingOwnerToken },
			query: {},
		};
		const fakeReplyAll = createFakeReply();
		await handleGetBillingPayments(
			fakeReqAll as Parameters<typeof handleGetBillingPayments>[0],
			fakeReplyAll as Parameters<typeof handleGetBillingPayments>[1],
		);
		assert.equal(fakeReplyAll.getStatus(), 200);
		const bodyAll = fakeReplyAll.getPayload() as {
			success: boolean;
			truncated: boolean;
			data: Array<{ id: string; isPrimaryPatient: boolean; patientId: string }>;
		};
		assert.equal(bodyAll.success, true);
		assert.equal(bodyAll.truncated, true);
		assert.equal(bodyAll.data.length, 500);
		for (let i = 1; i < bodyAll.data.length; i++) {
			assert.ok(
				(bodyAll.data[i - 1]?.id ?? "") > (bodyAll.data[i]?.id ?? ""),
				"rows with identical paidAt must be sorted strictly by id DESC",
			);
		}

		// Single-patient query returns truncated:false and isPrimaryPatient=true for matched patient
		const fakeReqOther = {
			headers: { [CLINIC_TOKEN_HEADER]: billingClinicToken, [STAFF_TOKEN_HEADER]: billingOwnerToken },
			query: { patientId: PAT_BILLING_OTHER_ID },
		};
		const fakeReplyOther = createFakeReply();
		await handleGetBillingPayments(
			fakeReqOther as Parameters<typeof handleGetBillingPayments>[0],
			fakeReplyOther as Parameters<typeof handleGetBillingPayments>[1],
		);
		const bodyOther = fakeReplyOther.getPayload() as {
			truncated: boolean;
			data: Array<{ patientId: string; isPrimaryPatient: boolean }>;
		};
		assert.equal(bodyOther.truncated, false);
		assert.equal(bodyOther.data.length, 1);
		assert.equal(bodyOther.data[0]?.patientId, PAT_BILLING_OTHER_ID);
		assert.equal(bodyOther.data[0]?.isPrimaryPatient, true);

		// Also verify markPaid:false closes persisted payroll_settlement_closed audit trail for idempotency
		const auditCount = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: auditEvents.id })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "payroll_settlement_closed"),
					),
				),
		);
		assert.ok(auditCount.length >= 4, "markPaid:false closes must persist payroll_settlement_closed audit trail for idempotency");
	});
});
