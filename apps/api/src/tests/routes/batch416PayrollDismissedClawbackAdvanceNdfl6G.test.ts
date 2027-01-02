/**
 * batch416PayrollDismissedClawbackAdvanceNdfl6G.test.ts
 * Live PostgreSQL 18 + Fastify 6G behavioral & regression tests for Batch416:
 * 1. resolveClinicTimeZone deterministic ORDER BY created_at, id LIMIT 1
 * 2. Offboarded doctors (isActive=false) with activity (pending clawback / carried-over debt)
 *    included in consolidated payroll, batch close, and doctorPayrollReport; idle offboarded excluded;
 *    GET /api/v1/doctors still hides inactive doctors.
 * 3. pending payroll_clawback_adjustments actually deducted (Art. 137 TK RF 20% cap respected);
 *    cancelled ignored; closed->applied, reopen->pending, double reopen is no-op before UPDATE.
 * 4. advancePayoutKopecks on close-settlement-period reduces cash payout; own-doctor -> 403;
 *    doctorId="all" -> 400; negative -> 400.
 * 5. cumulativeYtdGrossKop from finalized current-year statements triggers progressive NDFL 15%+;
 *    prior calendar year excluded.
 * 6. All cash_boxes locked with markPaid=true & payoutKop>0 -> 409 NoUnlockedCashBox and full rollback.
 * 7. financialExecutiveReports: doctorPayrollReport uses resolveDoctorCommissionContext;
 *    financialExecutiveSummary preserves negative net payment buckets.
 * 8. financialTimeseriesBuilder excludes training sandbox expenses while preserving real ones.
 * 9. payrollLabAllocation Map-based allocation matches toothFdi, appointmentId, ortho, and remainder.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	payrollClawbackAdjustments,
	pricelistDoctorPayrolls,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { buildPayrollServicesAndAllocateLabOrders } from "../../routes/payrollModules/payrollLabAllocation.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { fetchDoctorPayrollDatasetBatch } from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	fetchActiveDoctorProfiles,
	resolveClinicTimeZone,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	closeSettlementPeriodInDb,
	NoUnlockedCashBoxError,
	reopenSettlementPeriodInDb,
} from "../../routes/payrollSettlementDbQueries.js";
import {
	doctorPayrollReport,
	financialExecutiveSummary,
} from "../../services/reports/managerReports/financialExecutiveReports.js";
import { buildFinancialTimeseries } from "../../services/reports/managerReports/financialTimeseriesBuilder.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch416Payroll6G-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_EARLY_ID = fixtureUuid(NS, 2);
const CLINIC_LATE_ID = fixtureUuid(NS, 3);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_ACTIVE_ID = fixtureUuid(NS, 11);
const DOC_OFF_CLAW_ID = fixtureUuid(NS, 12);
const DOC_OFF_DEBT_ID = fixtureUuid(NS, 13);
const DOC_OFF_IDLE_ID = fixtureUuid(NS, 14);
const DOC_YTD_ID = fixtureUuid(NS, 15);
const DOC_LOCK_ID = fixtureUuid(NS, 16);
const PATIENT_REAL_ID = fixtureUuid(NS, 20);
const PATIENT_SANDBOX_ID = fixtureUuid(NS, 21);
const SVC_THERAPY_ID = fixtureUuid(NS, 30);
const SVC_ORTHO_ID = fixtureUuid(NS, 31);
const BOX_ID = fixtureUuid(NS, 40);
const SHIFT_ID = fixtureUuid(NS, 41);
const APPT_ACTIVE_ID = fixtureUuid(NS, 50);
const APPT_YTD_ID = fixtureUuid(NS, 51);
const APPT_LOCK_ID = fixtureUuid(NS, 52);
const APPT_OFF_CLAW_ID = fixtureUuid(NS, 53);
const VISIT_ACTIVE_ID = fixtureUuid(NS, 60);
const VISIT_YTD_ID = fixtureUuid(NS, 61);
const VISIT_LOCK_ID = fixtureUuid(NS, 62);
const VISIT_OFF_CLAW_ID = fixtureUuid(NS, 63);
const PAY_ACTIVE_ID = fixtureUuid(NS, 70);
const PAY_YTD_ID = fixtureUuid(NS, 71);
const PAY_LOCK_ID = fixtureUuid(NS, 72);
const PAY_OFF_CLAW_ID = fixtureUuid(NS, 73);
const PAY_NEG_REFUND_ID = fixtureUuid(NS, 74);
const CLAWBACK_PENDING_ID = fixtureUuid(NS, 80);
const CLAWBACK_CANCELLED_ID = fixtureUuid(NS, 81);
const CLAWBACK_OFF_ID = fixtureUuid(NS, 82);

const PERIOD_FROM = "2026-06-01";
const PERIOD_TO = "2026-06-30";

describe("Batch416 P0/P1: offboarded doctors, clawback deduction, advance on close, YTD NDFL, locked cashbox, sandbox timeseries, lab Map", () => {
	let app: FastifyInstance;
	let ownerToken: string;
	let doctorActiveToken: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Batch416",
				clinicMode: "small_clinic",
			});

			// Insert later-created clinic with different TZ first to prove ORDER BY created_at, id LIMIT 1
			await tx.insert(clinics).values([
				{
					id: CLINIC_LATE_ID,
					organizationId: ORG_ID,
					name: "Филиал Владивосток",
					timezone: "Asia/Vladivostok",
					createdAt: new Date("2026-02-01T00:00:00.000Z"),
				},
				{
					id: CLINIC_EARLY_ID,
					organizationId: ORG_ID,
					name: "Филиал Самара",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);

			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Владелец 416", role: "owner", isActive: true },
				{ id: DOC_ACTIVE_ID, organizationId: ORG_ID, fullName: "Врач Активный", role: "doctor", specialties: ["therapy"], isActive: true },
				{ id: DOC_OFF_CLAW_ID, organizationId: ORG_ID, fullName: "Врач Уволенный С Возвратом", role: "doctor", specialties: ["therapy"], isActive: false },
				{ id: DOC_OFF_DEBT_ID, organizationId: ORG_ID, fullName: "Врач Уволенный С Долгом", role: "doctor", specialties: ["therapy"], isActive: false },
				{ id: DOC_OFF_IDLE_ID, organizationId: ORG_ID, fullName: "Врач Уволенный Пустой", role: "doctor", specialties: ["therapy"], isActive: false },
				{ id: DOC_YTD_ID, organizationId: ORG_ID, fullName: "Врач Прогрессивный НДФЛ", role: "doctor", specialties: ["therapy"], isActive: true },
				{ id: DOC_LOCK_ID, organizationId: ORG_ID, fullName: "Врач Касса Лок", role: "doctor", specialties: ["therapy"], isActive: true },
			]);

			await tx.insert(doctorCommissions).values([
				{ organizationId: ORG_ID, userId: DOC_ACTIVE_ID, doctorId: DOC_ACTIVE_ID, serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_ACTIVE_ID, doctorId: DOC_ACTIVE_ID, serviceCategory: "orthopedics", commissionPercent: "40.00", commissionPct: "40.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_OFF_CLAW_ID, doctorId: DOC_OFF_CLAW_ID, serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_OFF_DEBT_ID, doctorId: DOC_OFF_DEBT_ID, serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_OFF_IDLE_ID, doctorId: DOC_OFF_IDLE_ID, serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_YTD_ID, doctorId: DOC_YTD_ID, serviceCategory: null, commissionPercent: "50.00", commissionPct: "50.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_LOCK_ID, doctorId: DOC_LOCK_ID, serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
			]);

			await tx.insert(pricelistDoctorPayrolls).values({
				organizationId: ORG_ID,
				serviceCode: "SVC-416-ORTHO",
				serviceName: "Коронка индивидуальная 416",
				doctorPayrollPercent: "45.00",
			});

			await tx.insert(patients).values([
				{ id: PATIENT_REAL_ID, organizationId: ORG_ID, fullName: "Пациент Реальный 416", isTrainingSandbox: false },
				{ id: PATIENT_SANDBOX_ID, organizationId: ORG_ID, fullName: "Пациент Учебный 416", isTrainingSandbox: true },
			]);

			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_THERAPY_ID,
					organizationId: ORG_ID,
					code: "SVC-416-TH",
					title: "Пломба 416",
					category: "therapy",
					specialty: "therapist",
					priceKopecks: 1_000_000n,
					basePriceKopecks: 1_000_000n,
				},
				{
					id: SVC_ORTHO_ID,
					organizationId: ORG_ID,
					code: "SVC-416-ORTHO",
					title: "Коронка индивидуальная 416",
					category: "prosthetics",
					specialty: "orthopedist",
					priceKopecks: 2_000_000n,
					basePriceKopecks: 2_000_000n,
				},
			]);

			await tx.insert(cashBoxes).values({
				id: BOX_ID,
				organizationId: ORG_ID,
				name: "Основная касса 416",
				type: "main",
				isMain: true,
				isLocked: false,
				balanceKopecks: 50_000_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_ID,
				organizationId: ORG_ID,
				cashBoxId: BOX_ID,
				status: "open",
				openedByUserId: OWNER_ID,
				startBalanceKopecks: 50_000_000n,
				expenseTotalKopecks: 0n,
			});

			// Appointments & visits in 2026-06 (Europe/Samara UTC+4)
			await tx.insert(appointments).values([
				{ id: APPT_ACTIVE_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, doctorUserId: DOC_ACTIVE_ID, startsAt: new Date("2026-06-10T08:00:00Z"), endsAt: new Date("2026-06-10T09:00:00Z"), status: "completed" },
				{ id: APPT_YTD_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, doctorUserId: DOC_YTD_ID, startsAt: new Date("2026-06-11T08:00:00Z"), endsAt: new Date("2026-06-11T09:00:00Z"), status: "completed" },
				{ id: APPT_LOCK_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, doctorUserId: DOC_LOCK_ID, startsAt: new Date("2026-06-12T08:00:00Z"), endsAt: new Date("2026-06-12T09:00:00Z"), status: "completed" },
				{ id: APPT_OFF_CLAW_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, doctorUserId: DOC_OFF_CLAW_ID, startsAt: new Date("2026-06-13T08:00:00Z"), endsAt: new Date("2026-06-13T09:00:00Z"), status: "completed" },
			]);

			await tx.insert(visits).values([
				{ id: VISIT_ACTIVE_ID, organizationId: ORG_ID, appointmentId: APPT_ACTIVE_ID, patientId: PATIENT_REAL_ID, status: "signed", signedAt: new Date("2026-06-10T08:50:00Z") },
				{ id: VISIT_YTD_ID, organizationId: ORG_ID, appointmentId: APPT_YTD_ID, patientId: PATIENT_REAL_ID, status: "signed", signedAt: new Date("2026-06-11T08:50:00Z") },
				{ id: VISIT_LOCK_ID, organizationId: ORG_ID, appointmentId: APPT_LOCK_ID, patientId: PATIENT_REAL_ID, status: "signed", signedAt: new Date("2026-06-12T08:50:00Z") },
				{ id: VISIT_OFF_CLAW_ID, organizationId: ORG_ID, appointmentId: APPT_OFF_CLAW_ID, patientId: PATIENT_REAL_ID, status: "signed", signedAt: new Date("2026-06-13T08:50:00Z") },
			]);

			await tx.insert(treatmentItems).values([
				// Active doc: 1 000 000 therapy (30% = 300 000) + 2 000 000 ortho (pricelist override 45% = 900 000) -> accrued 1 200 000
				{ organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_ACTIVE_ID, serviceId: SVC_THERAPY_ID, title: "Пломба 416", quantity: "1", unitPriceKopecks: 1_000_000n, priceKopecks: 1_000_000n },
				{ organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_ACTIVE_ID, serviceId: SVC_ORTHO_ID, title: "Коронка индивидуальная 416", quantity: "1", unitPriceKopecks: 2_000_000n, priceKopecks: 2_000_000n },
				// YTD doc: 2 000 000 × 45% (pricelist override SVC-416-ORTHO!) = 900 000 accrued; with 260 000 000 YTD (>2.4M RUB) -> 15% progressive NDFL = 135 000
				{ organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_YTD_ID, serviceId: SVC_ORTHO_ID, title: "Терапия YTD", quantity: "1", unitPriceKopecks: 2_000_000n, priceKopecks: 2_000_000n },
				// Lock doc: 1 000 000 × 30% = 300 000 accrued
				{ organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_LOCK_ID, serviceId: SVC_THERAPY_ID, title: "Пломба лок", quantity: "1", unitPriceKopecks: 1_000_000n, priceKopecks: 1_000_000n },
				// Offboarded clawback doc: 1 000 000 × 30% = 300 000 accrued
				{ organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_OFF_CLAW_ID, serviceId: SVC_THERAPY_ID, title: "Пломба хвост", quantity: "1", unitPriceKopecks: 1_000_000n, priceKopecks: 1_000_000n },
			]);

			await tx.insert(payments).values([
				{ id: PAY_ACTIVE_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_ACTIVE_ID, method: "cash", amountKopecks: 3_000_000n, status: "paid", paidAt: new Date("2026-06-10T09:00:00Z") },
				{ id: PAY_YTD_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_YTD_ID, method: "cash", amountKopecks: 2_000_000n, status: "paid", paidAt: new Date("2026-06-11T09:00:00Z") },
				{ id: PAY_LOCK_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_LOCK_ID, method: "cash", amountKopecks: 1_000_000n, status: "paid", paidAt: new Date("2026-06-12T09:00:00Z") },
				{ id: PAY_OFF_CLAW_ID, organizationId: ORG_ID, patientId: PATIENT_REAL_ID, visitId: VISIT_OFF_CLAW_ID, method: "cash", amountKopecks: 1_000_000n, status: "paid", paidAt: new Date("2026-06-13T09:00:00Z") },
				// Standalone negative card refund on 2026-06-14 (proves negative net bucket is not clamped to 0)
				{
					id: PAY_NEG_REFUND_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_REAL_ID,
					method: "card",
					amountKopecks: -250_000n,
					status: "refunded",
					fiscalReceipt: { operationType: "income_return" },
					paidAt: new Date("2026-06-14T09:00:00Z"),
					updatedAt: new Date("2026-06-14T09:00:00Z"),
				},
			]);

			// Pending clawbacks + cancelled clawback (must be ignored)
			await tx.insert(payrollClawbackAdjustments).values([
				{
					id: CLAWBACK_PENDING_ID,
					organizationId: ORG_ID,
					doctorId: DOC_ACTIVE_ID,
					originalPaymentId: PAY_ACTIVE_ID,
					sourcePeriodMonth: "2026-05",
					targetPeriodMonth: "2026-06",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 50_000n,
					status: "pending",
					reason: "Тестовое удержание",
				},
				{
					id: CLAWBACK_CANCELLED_ID,
					organizationId: ORG_ID,
					doctorId: DOC_ACTIVE_ID,
					originalPaymentId: PAY_ACTIVE_ID,
					sourcePeriodMonth: "2026-05",
					targetPeriodMonth: "2026-06",
					refundAmountKopecks: 500_000n,
					clawbackAmountKopecks: 400_000n,
					status: "cancelled",
					reason: "Отменённое удержание",
				},
				{
					id: CLAWBACK_OFF_ID,
					organizationId: ORG_ID,
					doctorId: DOC_OFF_CLAW_ID,
					originalPaymentId: PAY_OFF_CLAW_ID,
					sourcePeriodMonth: "2026-05",
					targetPeriodMonth: "2026-06",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "pending",
					reason: "Хвост уволенного врача",
				},
			]);

			// Closed statements: offboarded debt doctor + YTD doctor (2025-12 MUST be excluded, 2026-01..2026-05 = 2.6M RUB)
			await tx.insert(doctorPayrollStatements).values([
				{
					organizationId: ORG_ID,
					doctorId: DOC_OFF_DEBT_ID,
					period: "2026-05",
					totalAccruedKopecks: 0n,
					netPayoutKopecks: -80_000n,
					negativeCarryOverKopecks: 80_000n,
					isFinalized: true,
				},
				{
					organizationId: ORG_ID,
					doctorId: DOC_YTD_ID,
					period: "2025-12",
					totalAccruedKopecks: 500_000_000n,
					netPayoutKopecks: 400_000_000n,
					isFinalized: true,
				},
				{
					organizationId: ORG_ID,
					doctorId: DOC_YTD_ID,
					period: "2026-05",
					totalAccruedKopecks: 260_000_000n,
					netPayoutKopecks: 226_200_000n,
					isFinalized: true,
				},
			]);

			// Expenses for timeseries sandbox test (1 real + 1 sandbox patient expense)
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_ID,
					cashBoxId: BOX_ID,
					patientId: PATIENT_REAL_ID,
					operationType: "expense",
					amountKopecks: 120_000n,
					balanceBeforeKopecks: 50_000_000n,
					balanceAfterKopecks: 49_880_000n,
					reasonCode: 10,
					reasonText: "Реальный расход 416",
					metadata: { expenseDate: "2026-06-15" },
					createdAt: new Date("2026-06-15T10:00:00Z"),
				},
				{
					organizationId: ORG_ID,
					cashBoxId: BOX_ID,
					patientId: PATIENT_SANDBOX_ID,
					operationType: "expense",
					amountKopecks: 990_000n,
					balanceBeforeKopecks: 49_880_000n,
					balanceAfterKopecks: 48_890_000n,
					reasonCode: 10,
					reasonText: "Песочный расход 416",
					metadata: { expenseDate: "2026-06-15" },
					createdAt: new Date("2026-06-15T11:00:00Z"),
				},
			]);
		});

		app = createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		ownerToken = signToken(
			{ userId: OWNER_ID, organizationId: ORG_ID, role: "owner", kind: "staff" },
			secret,
		);
		doctorActiveToken = signToken(
			{ userId: DOC_ACTIVE_ID, organizationId: ORG_ID, role: "doctor", kind: "staff" },
			secret,
		);
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. resolveClinicTimeZone selects earliest clinic deterministically (ORDER BY created_at, id LIMIT 1)", async () => {
		const tz = await withTenantReadCtx(ORG_ID, (tx) => resolveClinicTimeZone(tx, ORG_ID));
		assert.equal(tz, "Europe/Samara");
	});

	it("2. includeInactiveWithActivity includes offboarded doctors with pending clawback or carry-over debt, excludes idle offboarded, and keeps GET /api/v1/doctors active-only", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(PERIOD_FROM, PERIOD_TO, "Europe/Samara");

		const activeOnlyRes = await app.inject({
			method: "GET",
			url: "/api/v1/doctors",
			headers: { Authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(activeOnlyRes.statusCode, 200, activeOnlyRes.body);
		const activeIds = (activeOnlyRes.json() as { doctors: Array<{ id: string }> }).doctors.map((d) => d.id);
		assert.ok(activeIds.includes(DOC_ACTIVE_ID));
		assert.ok(!activeIds.includes(DOC_OFF_CLAW_ID));
		assert.ok(!activeIds.includes(DOC_OFF_DEBT_ID));
		assert.ok(!activeIds.includes(DOC_OFF_IDLE_ID));

		const profilesWithInactive = await fetchActiveDoctorProfiles(ORG_ID, undefined, {
			includeInactiveWithActivity: true,
			fromDate,
			toDate,
			periodMonth: "2026-06",
		});
		const withInactiveIds = profilesWithInactive.map((d) => d.id);
		assert.ok(withInactiveIds.includes(DOC_OFF_CLAW_ID), "offboarded with pending clawback/payment must be included");
		assert.ok(withInactiveIds.includes(DOC_OFF_DEBT_ID), "offboarded with negativeCarryOver must be included");
		assert.ok(!withInactiveIds.includes(DOC_OFF_IDLE_ID), "idle offboarded doctor must be excluded");

		const calcAllRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=all&from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: { Authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(calcAllRes.statusCode, 200, calcAllRes.body);
		const summaries = (calcAllRes.json() as { doctorSummaries: Record<string, { isActive?: boolean; pendingClawbackKopecks?: number; priorDebtDeductedKopecks?: number; negativeCarryOverKopecks?: number }> }).doctorSummaries;
		assert.ok(summaries[DOC_OFF_CLAW_ID], "DOC_OFF_CLAW_ID must appear in consolidated calculations");
		assert.equal(summaries[DOC_OFF_CLAW_ID]?.isActive, false);
		assert.equal(summaries[DOC_OFF_CLAW_ID]?.pendingClawbackKopecks, 30_000);
		assert.ok(summaries[DOC_OFF_DEBT_ID], "DOC_OFF_DEBT_ID must appear in consolidated calculations");
		assert.equal(summaries[DOC_OFF_DEBT_ID]?.negativeCarryOverKopecks, 80_000);
		assert.equal(summaries[DOC_OFF_IDLE_ID], undefined);
	});

	it("3. pending payroll_clawback_adjustments deducted in single/batch/API/report, cancelled ignored, and cumulativeYtdGrossKop enables 15% NDFL", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(PERIOD_FROM, PERIOD_TO, "Europe/Samara");

		const singleDs = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_ACTIVE_ID,
			fromStr: PERIOD_FROM,
			toStr: PERIOD_TO,
			fromDate,
			toDate,
		});
		assert.equal(singleDs.pendingClawbackKop, 50_000, "pending clawback must be 50 000, cancelled 400 000 ignored");

		const batchRes = await withTenantReadCtx(ORG_ID, (tx) =>
			fetchDoctorPayrollDatasetBatch({
				orgId: ORG_ID,
				doctorIds: [DOC_ACTIVE_ID, DOC_YTD_ID],
				fromStr: PERIOD_FROM,
				toStr: PERIOD_TO,
				fromDate,
				toDate,
				tx,
			}),
		);
		assert.equal(batchRes.byDoctor.get(DOC_ACTIVE_ID)?.pendingClawbackKop, 50_000);
		assert.equal(batchRes.byDoctor.get(DOC_YTD_ID)?.cumulativeYtdGrossKop, 260_000_000, "2025-12 statement must be excluded from 2026 YTD");

		// Active doctor calculation: 1_000_000 * 30% + 2_000_000 * 45% = 1_200_000 accrued
		// NDFL 13% = 156_000 -> netAfterTax = 1_044_000 -> pendingClawback 50_000 (< 20% cap) -> payout = 994_000
		const activeRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_ACTIVE_ID}&from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: { Authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(activeRes.statusCode, 200, activeRes.body);
		const activeSummary = (activeRes.json() as { summary: Record<string, number | boolean> }).summary;
		assert.equal(activeSummary.doctorAccruedKopecks, 1_200_000);
		assert.equal(activeSummary.pendingClawbackKopecks, 50_000);
		assert.equal(activeSummary.priorDebtDeductedKopecks, 50_000);
		assert.equal(activeSummary.payoutKopecks, 994_000);

		// YTD doctor calculation: SVC-416-ORTHO pricelist rate 45% -> 900_000 accrued (not 50%!),
		// with 260M prior YTD (> 2.4M RUB) -> pure 15% NDFL = 135_000 (not 13% = 117_000!), payout = 765_000
		const ytdRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_YTD_ID}&from=${PERIOD_FROM}&to=${PERIOD_TO}`,
			headers: { Authorization: `Bearer ${ownerToken}` },
		});
		assert.equal(ytdRes.statusCode, 200, ytdRes.body);
		const ytdSummary = (ytdRes.json() as { summary: Record<string, number | boolean> }).summary;
		assert.equal(ytdSummary.doctorAccruedKopecks, 900_000);
		assert.equal(ytdSummary.cumulativeYtdGrossKopecks, 260_000_000);
		assert.equal(ytdSummary.isProgressiveTaxApplied, true);
		assert.equal(ytdSummary.ndfl15TaxKopecks, 135_000);
		assert.equal(ytdSummary.ndflTaxKopecks, 135_000);
		assert.equal(ytdSummary.payoutKopecks, 765_000);
	});

	it("4. advancePayoutKopecks reduces settlement close payout, blocks own-doctor (403) and doctorId=all (400), and reopen checks isFinalized before UPDATE", async () => {
		const ownAttempt = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				Authorization: `Bearer ${doctorActiveToken}`,
				"Idempotency-Key": fixtureUuid(NS, 201),
			},
			payload: {
				doctorId: DOC_ACTIVE_ID,
				periodStart: PERIOD_FROM,
				periodEnd: PERIOD_TO,
				advancePayoutKopecks: 100_000,
			},
		});
		assert.equal(ownAttempt.statusCode, 403);

		const allAttempt = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"Idempotency-Key": fixtureUuid(NS, 202),
			},
			payload: {
				doctorId: "all",
				periodStart: PERIOD_FROM,
				periodEnd: PERIOD_TO,
				advancePayoutKopecks: 100_000,
			},
		});
		assert.equal(allAttempt.statusCode, 400);

		const negAttempt = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"Idempotency-Key": fixtureUuid(NS, 203),
			},
			payload: {
				doctorId: DOC_ACTIVE_ID,
				periodStart: PERIOD_FROM,
				periodEnd: PERIOD_TO,
				advancePayoutKopecks: -500,
			},
		});
		assert.equal(negAttempt.statusCode, 400);

		// Close DOC_ACTIVE_ID with 200_000 advance: 1_200_000 - 156_000 (NDFL) - 50_000 (clawback) - 200_000 (advance) = 794_000
		const closeRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				Authorization: `Bearer ${ownerToken}`,
				"Idempotency-Key": fixtureUuid(NS, 204),
			},
			payload: {
				doctorId: DOC_ACTIVE_ID,
				periodStart: PERIOD_FROM,
				periodEnd: PERIOD_TO,
				advancePayoutKopecks: 200_000,
				markPaid: true,
			},
		});
		assert.equal(closeRes.statusCode, 200, closeRes.body);
		const closeBody = closeRes.json() as {
			advancePayoutKopecks: number;
			pendingClawbackKopecks: number;
			statementId: string;
			statement: { netPayoutKopecks: string; penaltiesTotalKopecks: string };
		};
		assert.equal(closeBody.advancePayoutKopecks, 200_000);
		assert.equal(closeBody.pendingClawbackKopecks, 50_000);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [stmt] = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, closeBody.statementId));
			assert.equal(stmt?.netPayoutKopecks, 794_000n);
			assert.equal(stmt?.penaltiesTotalKopecks, 50_000n);
			const [adj] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, CLAWBACK_PENDING_ID));
			assert.equal(adj?.status, "applied");
		});

		// Reopen once -> isFinalized = false, clawback back to pending; second reopen leaves updatedAt untouched
		const reopened1 = await reopenSettlementPeriodInDb(
			ORG_ID,
			DOC_ACTIVE_ID,
			"2026-06",
			undefined,
			fixtureUuid(NS, 205),
		);
		assert.ok(reopened1);
		assert.equal(reopened1.isFinalized, false);

		const updatedAtAfterFirst = reopened1.updatedAt.getTime();
		await new Promise((r) => setTimeout(r, 25));

		const reopened2 = await reopenSettlementPeriodInDb(
			ORG_ID,
			DOC_ACTIVE_ID,
			"2026-06",
			undefined,
			fixtureUuid(NS, 206),
		);
		assert.ok(reopened2);
		assert.equal(reopened2.updatedAt.getTime(), updatedAtAfterFirst, "second reopen must short-circuit before UPDATE");

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [adj] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, CLAWBACK_PENDING_ID));
			assert.equal(adj?.status, "pending");
		});
	});

	it("5. all cash_boxes locked with markPaid=true & payoutKop>0 throws 409 NoUnlockedCashBox and rolls back statement/clawback", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ isLocked: true })
				.where(eq(cashBoxes.organizationId, ORG_ID));
		});

		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					Authorization: `Bearer ${ownerToken}`,
					"Idempotency-Key": fixtureUuid(NS, 207),
				},
				payload: {
					doctorId: DOC_LOCK_ID,
					periodStart: PERIOD_FROM,
					periodEnd: PERIOD_TO,
					markPaid: true,
				},
			});
			assert.equal(res.statusCode, 409, res.body);
			assert.equal((res.json() as { error: string }).error, "NoUnlockedCashBox");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const stmts = await tx
					.select()
					.from(doctorPayrollStatements)
					.where(
						and(
							eq(doctorPayrollStatements.organizationId, ORG_ID),
							eq(doctorPayrollStatements.doctorId, DOC_LOCK_ID),
							eq(doctorPayrollStatements.period, "2026-06"),
						),
					);
				assert.equal(stmts.length, 0, "statement must roll back on NoUnlockedCashBoxError");
			});

			await assert.rejects(
				() =>
					closeSettlementPeriodInDb({
						organizationId: ORG_ID,
						doctorId: DOC_LOCK_ID,
						periodKey: "2026-07",
						fromDate: new Date("2026-07-01T00:00:00Z"),
						toDate: new Date("2026-07-31T23:59:59Z"),
						payoutModel: "percentage",
						categoryPercent: 30,
						netPayoutKopecks: 10_000,
						markPaid: true,
					}),
				NoUnlockedCashBoxError,
			);
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(cashBoxes)
					.set({ isLocked: false })
					.where(eq(cashBoxes.organizationId, ORG_ID));
			});
		}
	});

	it("6. doctorPayrollReport uses resolveDoctorCommissionContext and financialExecutiveSummary keeps negative card bucket", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(PERIOD_FROM, PERIOD_TO, "Europe/Samara");
		const scope = { organizationId: ORG_ID, from: fromDate, to: toDate, timeZone: "Europe/Samara" };

		const summary = await financialExecutiveSummary(scope);
		assert.equal(summary.paymentBreakdown.card.amountKopecks, -250_000, "negative card net bucket must not be clamped to 0");

		const report = await doctorPayrollReport(scope);
		const activeRow = report.rows.find((r) => r.doctorId === DOC_ACTIVE_ID);
		assert.ok(activeRow, "active doctor must be present in report");
		assert.equal(activeRow.payoutKopecks, 994_000, "doctorPayrollReport must apply pricelist/category commissions and pending clawback");

		const offClawRow = report.rows.find((r) => r.doctorId === DOC_OFF_CLAW_ID);
		assert.ok(offClawRow, "offboarded doctor with pending clawback must appear in doctorPayrollReport");
		assert.equal(report.rows.find((r) => r.doctorId === DOC_OFF_IDLE_ID), undefined);
	});

	it("7. financialTimeseriesBuilder excludes sandbox cash_operations expenses", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(PERIOD_FROM, PERIOD_TO, "Europe/Samara");
		const result = await withTenantReadCtx(ORG_ID, (tx) =>
			buildFinancialTimeseries(tx, {
				organizationId: ORG_ID,
				from: fromDate,
				to: toDate,
				timeZone: "Europe/Samara",
				granularity: "day",
			}),
		);
		const day15 = result.timeseries.find((p) => p.bucketKey === "2026-06-15");
		assert.ok(day15, "2026-06-15 bucket must exist");
		assert.equal(day15.expensesKopecks, 120_000, "sandbox patient expense (990_000) must be excluded");
	});

	it("8. payrollLabAllocation Map-based allocation resolves toothFdi match, appointment match, and unallocated balance", () => {
		const res = buildPayrollServicesAndAllocateLabOrders({
			treats: [
				{
					id: "t-tooth",
					visitId: "v-1",
					toothCode: "16",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					discountKopecks: 0n,
					quantity: "1",
					title: "Пломба на 16",
					category: "therapy",
					specialty: "therapist",
					code: "T1",
					order804nCode: null,
				},
				{
					id: "t-ortho",
					visitId: "v-2",
					toothCode: "21",
					priceKopecks: 1_200_000n,
					unitPriceKopecks: 1_200_000n,
					discountKopecks: 0n,
					quantity: "1",
					title: "Коронка на 21",
					category: "orthopedics",
					specialty: "orthopedist",
					code: "O1",
					order804nCode: null,
				},
			],
			appts: [
				{ id: "a-1", patientId: "p-1", status: "completed", startsAt: new Date("2026-06-10T10:00:00Z"), patientName: "Пациент 1", cardNumber: "К-1" },
				{ id: "a-2", patientId: "p-1", status: "completed", startsAt: new Date("2026-06-11T10:00:00Z"), patientName: "Пациент 1", cardNumber: "К-1" },
			],
			visitToAppt: new Map([["v-1", "a-1"], ["v-2", "a-2"]]),
			totalGrossByVisit: new Map([["v-1", 500_000], ["v-2", 1_200_000]]),
			paidKopByVisit: new Map([["v-1", 500_000], ["v-2", 1_200_000]]),
			remainingPaidKopByVisit: new Map([["v-1", 500_000], ["v-2", 1_200_000]]),
			fiscalReceiptByVisit: new Map(),
			trackedLabOrders: [
				{ id: "lo-1", patientId: "p-1", toothFdi: "16, 17", appointmentId: null, treatmentPlanId: null, remainingCostKop: 200_000 },
				{ id: "lo-2", patientId: "p-1", toothFdi: null, appointmentId: "a-2", treatmentPlanId: null, remainingCostKop: 350_000 },
			],
			matCostByTreatmentId: new Map(),
			resolvedDocId: "doc-1",
			fromStr: PERIOD_FROM,
			toStr: PERIOD_TO,
			clinicTimeZone: "Europe/Samara",
		});

		const tTooth = res.orders.find((o) => o.id === "t-tooth");
		const tOrtho = res.orders.find((o) => o.id === "t-ortho");
		assert.equal(tTooth?.labCostKopecks, 200_000);
		assert.equal(tOrtho?.labCostKopecks, 350_000);
		assert.equal(res.unallocatedLabKop, 0);
	});
});
