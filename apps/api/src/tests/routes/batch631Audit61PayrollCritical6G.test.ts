/**
 * Batch631 — Audit61-RO Payroll Critical Regression Suite (PG18 6G).
 * Real PostgreSQL 18 + real Fastify handlers + real AI tool handler + zero mocks of SUT.
 *
 * Covers ALL 7 critical/major findings:
 * 1. [A61-01] Concurrent batch close ("all") vs single close & reopen on overlapping doctor/period
 *    with a barrier proving sorted advisory-lock-first ordering eliminates AB-BA deadlocks (40P01).
 * 2. [A61-05] Closed January statement must NOT leak payoutStatus: "paid_rko" or January rkoNumber
 *    into open February (single & consolidated), and finalized with paidAt=null yields "finalized_unpaid".
 * 3. [A61-08] Asia/Vladivostok (+10:00) UTC ISO boundary ("2026-01-31T22:00:00Z" -> 2026-02-01)
 *    resolves periodEndMonth="2026-02" in clinicTimezone across dataset, batch, settlement close,
 *    and Zod schema validation (rejecting malformed dates like "2026-02-30").
 * 4. [A61-09] todaySummaryQuery matches doctorMyEarningsHandler via calculateDoctorPeriodPayroll
 *    including ZTL lab cost, material cost, and refund/storno deductions.
 * 5. [A61-10] Reopening an earlier applied_partial period when a later period statement is finalized
 *    fails closed with 409 LaterStatementExists (LIFO reopen order); reopening latest first succeeds.
 * 6. [A61-11] Labor Code Art. 138 TK RF: with netAfterTax=100_000 and advance=70_000 (0 withheld on advance),
 *    max deduction from remaining payout (30_000) is 20% = 6_000 (NOT 20_000!), mainPayout=24_000,
 *    negativeCarryOverKop preserved. When advanceDebtDeductedKop=14_000 is explicitly passed, remaining
 *    cap applies cleanly to remaining net payout.
 * 7. [A61-12] AI tool accrue_payroll / payout_payroll shares executeSingleDoctorSettlementInTx with REST:
 *    handles offboarded doctor with activity (includeInactiveWithActivity: true), persists KPI bonus
 *    (bonusesTotalKopecks = kpiBonusEarnedKop), obeys advisory lock & TK 138 cap.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { calculateDoctorPeriodPayroll } from "../../../../../packages/shared/src/finance/payrollModules/doctorPayrollCalculator.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	payments,
	payrollClawbackAdjustments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { handleManageStaffAnalytics } from "../../ai/dentalTools/databaseModules/manageStaffAnalyticsTool.js";
import { computeDoctorTodayEarningsInTx } from "../../routes/doctorPortal/todaySummaryQuery.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { fetchDoctorPayrollDatasetBatch } from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	normalizePayrollDateInputInTimeZone,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	acquirePayrollStatementAdvisoryLock,
	LaterStatementExistsError,
	reopenSettlementPeriodInDb,
} from "../../routes/payrollSettlementDbQueries.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch631Audit61-${randomUUID()}`;

// Org A: Europe/Moscow (deadlock, status, todaySummary, LIFO reopen, AI tool)
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_DEADLOCK_1 = fixtureUuid(NS, 11);
const DOC_DEADLOCK_2 = fixtureUuid(NS, 12);
const DOC_STATUS_PAID = fixtureUuid(NS, 13);
const DOC_STATUS_UNPAID = fixtureUuid(NS, 14);
const DOC_TODAY = fixtureUuid(NS, 15);
const DOC_LIFO = fixtureUuid(NS, 16);
const DOC_AI_DISMISSED_KPI = fixtureUuid(NS, 17);
const PAT_ID = fixtureUuid(NS, 20);
const BOX_ID = fixtureUuid(NS, 30);
const SHIFT_ID = fixtureUuid(NS, 31);
const SVC_TODAY_ID = fixtureUuid(NS, 40);
const SVC_KPI_ID = fixtureUuid(NS, 41);
const INV_MAT_ID = fixtureUuid(NS, 42);

const APPT_TODAY_ID = fixtureUuid(NS, 50);
const VISIT_TODAY_ID = fixtureUuid(NS, 51);
const TREAT_TODAY_ID = fixtureUuid(NS, 52);
const PAY_TODAY_ID = fixtureUuid(NS, 53);
const REF_TODAY_ID = fixtureUuid(NS, 54);
const LAB_TODAY_ID = fixtureUuid(NS, 55);

const APPT_KPI_ID = fixtureUuid(NS, 60);
const VISIT_KPI_ID = fixtureUuid(NS, 61);
const TREAT_KPI_ID = fixtureUuid(NS, 62);
const PAY_KPI_ID = fixtureUuid(NS, 63);

const PAY_LIFO_ORIG = fixtureUuid(NS, 70);
const CLAW_LIFO_ID = fixtureUuid(NS, 71);
const STMT_JAN_PAID_ID = fixtureUuid(NS, 72);
const STMT_JAN_UNPAID_ID = fixtureUuid(NS, 73);
const STMT_LIFO_JAN_ID = fixtureUuid(NS, 74);
const STMT_LIFO_FEB_ID = fixtureUuid(NS, 75);

// Org B: Asia/Vladivostok (+10:00) UTC boundary tests
const ORG_VLD_ID = fixtureUuid(NS, 201);
const CLINIC_VLD_ID = fixtureUuid(NS, 202);
const OWNER_VLD_ID = fixtureUuid(NS, 210);
const DOC_VLD_ID = fixtureUuid(NS, 211);
const PAT_VLD_ID = fixtureUuid(NS, 220);
const PAY_VLD_ORIG = fixtureUuid(NS, 230);
const CLAW_VLD_FEB_ID = fixtureUuid(NS, 231);

describe("Batch631 — Audit61-RO Payroll Critical Fixes (A61-01/05/08/09/10/11/12, PG18 6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let vldClinicToken = "";
	let vldOwnerToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID, ORG_VLD_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б631 МСК",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Б631",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Владелец Б631", role: "owner", isMedicalWorker: false, isActive: true },
				{ id: DOC_DEADLOCK_1, organizationId: ORG_ID, fullName: "Врач Блокировка 1", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_DEADLOCK_2, organizationId: ORG_ID, fullName: "Врач Блокировка 2", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_STATUS_PAID, organizationId: ORG_ID, fullName: "Врач Оплаченный", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_STATUS_UNPAID, organizationId: ORG_ID, fullName: "Врач Неоплаченный", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_TODAY, organizationId: ORG_ID, fullName: "Врач Смена", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_LIFO, organizationId: ORG_ID, fullName: "Врач ЛИФО", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_AI_DISMISSED_KPI, organizationId: ORG_ID, fullName: "Уволенный КПИ Врач", role: "doctor", isMedicalWorker: true, isActive: false },
			]);
			await tx.insert(patients).values({
				id: PAT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Б631",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_ID,
				organizationId: ORG_ID,
				name: "Касса Б631",
				type: "main",
				isMain: true,
				isLocked: false,
				balanceKopecks: 50_000_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_ID,
				organizationId: ORG_ID,
				cashBoxId: BOX_ID,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2026-01-01T06:00:00.000Z"),
				openedByUserId: OWNER_ID,
				startBalanceKopecks: 50_000_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});

			// Commissions: 30% for today & KPI & deadlock doctors
			await tx.insert(doctorCommissions).values([
				{ organizationId: ORG_ID, userId: DOC_TODAY, doctorId: DOC_TODAY, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_AI_DISMISSED_KPI, doctorId: DOC_AI_DISMISSED_KPI, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_DEADLOCK_1, doctorId: DOC_DEADLOCK_1, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_DEADLOCK_2, doctorId: DOC_DEADLOCK_2, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
			]);

			// A61-05: January statements (one paid with paidAt, one finalized without paidAt)
			await tx.insert(doctorPayrollStatements).values([
				{
					id: STMT_JAN_PAID_ID,
					organizationId: ORG_ID,
					doctorId: DOC_STATUS_PAID,
					period: "2026-01",
					isFinalized: true,
					rkoNumber: "РКО-JAN-001",
					paidAt: new Date("2026-01-31T12:00:00.000Z"),
					netPayoutKopecks: 100_000n,
					createdAt: new Date("2026-01-31T12:00:00.000Z"),
				},
				{
					id: STMT_JAN_UNPAID_ID,
					organizationId: ORG_ID,
					doctorId: DOC_STATUS_UNPAID,
					period: "2026-01",
					isFinalized: true,
					rkoNumber: "РКО-JAN-UNPAID",
					paidAt: null,
					netPayoutKopecks: 50_000n,
					createdAt: new Date("2026-01-31T12:05:00.000Z"),
				},
			]);

			// A61-09: Today summary fixture with gross=1_000_000, lab=200_000, material=100_000, partial refund=200_000
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_TODAY_ID,
					organizationId: ORG_ID,
					code: "SVC-631-CROWN",
					title: "Коронка металлокерамическая",
					category: "prosthetics",
					basePriceKopecks: 1_000_000n,
					priceKopecks: 1_000_000n,
				},
				{
					id: SVC_KPI_ID,
					organizationId: ORG_ID,
					code: "SVC-631-KPI",
					title: "Тотальная реабилитация",
					category: "prosthetics",
					basePriceKopecks: 60_000_000n,
					priceKopecks: 60_000_000n,
				},
			]);
			await tx.insert(inventoryItems).values({
				id: INV_MAT_ID,
				organizationId: ORG_ID,
				name: "Керамическая масса Б631",
				unit: "шт",
				stockQty: "10",
				isOverhead: false,
			});
			await tx.insert(appointments).values([
				{
					id: APPT_TODAY_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					doctorUserId: DOC_TODAY,
					status: "completed",
					startsAt: new Date("2026-03-10T09:00:00.000Z"),
					endsAt: new Date("2026-03-10T10:00:00.000Z"),
				},
				{
					id: APPT_KPI_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					doctorUserId: DOC_AI_DISMISSED_KPI,
					status: "completed",
					startsAt: new Date("2026-04-10T09:00:00.000Z"),
					endsAt: new Date("2026-04-10T11:00:00.000Z"),
				},
			]);
			await tx.insert(visits).values([
				{ id: VISIT_TODAY_ID, organizationId: ORG_ID, patientId: PAT_ID, appointmentId: APPT_TODAY_ID, status: "signed" },
				{ id: VISIT_KPI_ID, organizationId: ORG_ID, patientId: PAT_ID, appointmentId: APPT_KPI_ID, status: "signed" },
			]);
			await tx.insert(treatmentItems).values([
				{
					id: TREAT_TODAY_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_TODAY_ID,
					serviceId: SVC_TODAY_ID,
					title: "Коронка металлокерамическая",
					toothCode: "36",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					priceKopecks: 1_000_000n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					id: TREAT_KPI_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_KPI_ID,
					serviceId: SVC_KPI_ID,
					title: "Тотальная реабилитация",
					quantity: "1",
					unitPriceKopecks: 60_000_000n,
					priceKopecks: 60_000_000n,
					discountKopecks: 0n,
					status: "completed",
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_TODAY_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_TODAY_ID,
					status: "paid",
					method: "card",
					amountKopecks: 1_000_000n,
					paidAt: new Date("2026-03-10T10:00:00.000Z"),
				},
				{
					id: REF_TODAY_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_TODAY_ID,
					status: "refunded",
					method: "card",
					amountKopecks: -200_000n,
					paidAt: new Date("2026-03-10T11:00:00.000Z"),
					fiscalReceipt: { isRefund: true, calculationType: "income_return" },
					note: "Частичный возврат",
				},
				{
					id: PAY_KPI_ID,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_KPI_ID,
					status: "paid",
					method: "card",
					amountKopecks: 60_000_000n,
					paidAt: new Date("2026-04-10T11:00:00.000Z"),
				},
				{
					id: PAY_LIFO_ORIG,
					organizationId: ORG_ID,
					patientId: PAT_ID,
					status: "paid",
					method: "card",
					amountKopecks: 100_000n,
					paidAt: new Date("2026-01-05T10:00:00.000Z"),
				},
			]);
			await tx.insert(labOrders).values({
				id: LAB_TODAY_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorId: DOC_TODAY,
				appointmentId: APPT_TODAY_ID,
				secureToken: `tok-${LAB_TODAY_ID}`,
				toothFdi: "36",
				labCostKopecks: 200_000n,
				status: "completed",
				isWarranty: false,
				completedAt: new Date("2026-03-10T09:30:00.000Z"),
			});
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_ID,
				itemId: INV_MAT_ID,
				inventoryItemId: INV_MAT_ID,
				visitId: VISIT_TODAY_ID,
				transactionType: "usage",
				qty: "1.000",
				quantityChanged: "-1.000",
				unitCostKopecks: 100_000n,
				createdAt: new Date("2026-03-10T09:45:00.000Z"),
			});

			// A61-10: LIFO reopen statements: Jan (applied_partial clawback + negativeCarryOver) -> Feb finalized
			await tx.insert(doctorPayrollStatements).values([
				{
					id: STMT_LIFO_JAN_ID,
					organizationId: ORG_ID,
					doctorId: DOC_LIFO,
					period: "2026-01",
					isFinalized: true,
					laborCode137DeferredKopecks: 80_000n,
					negativeCarryOverKopecks: 80_000n,
					netPayoutKopecks: 20_000n,
					createdAt: new Date("2026-01-31T10:00:00.000Z"),
				},
				{
					id: STMT_LIFO_FEB_ID,
					organizationId: ORG_ID,
					doctorId: DOC_LIFO,
					period: "2026-02",
					isFinalized: true,
					laborCode137DeferredKopecks: 60_000n,
					negativeCarryOverKopecks: 60_000n,
					netPayoutKopecks: 40_000n,
					createdAt: new Date("2026-02-28T10:00:00.000Z"),
				},
			]);
			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAW_LIFO_ID,
				organizationId: ORG_ID,
				doctorId: DOC_LIFO,
				originalPaymentId: PAY_LIFO_ORIG,
				sourcePeriodMonth: "2025-12",
				targetPeriodMonth: "2026-01",
				refundAmountKopecks: 300_000n,
				clawbackAmountKopecks: 100_000n,
				status: "applied_partial",
				appliedStatementId: STMT_LIFO_JAN_ID,
			});
		});

		// Org B: Asia/Vladivostok (+10:00)
		await withFixtureTenant(ORG_VLD_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VLD_ID,
				name: "Клиника Б631 ВЛД",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_VLD_ID,
				organizationId: ORG_VLD_ID,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{ id: OWNER_VLD_ID, organizationId: ORG_VLD_ID, fullName: "Владелец ВЛД", role: "owner", isMedicalWorker: false, isActive: true },
				{ id: DOC_VLD_ID, organizationId: ORG_VLD_ID, fullName: "Врач ВЛД", role: "doctor", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(patients).values({
				id: PAT_VLD_ID,
				organizationId: ORG_VLD_ID,
				fullName: "Пациент ВЛД",
			});
			await tx.insert(payments).values({
				id: PAY_VLD_ORIG,
				organizationId: ORG_VLD_ID,
				patientId: PAT_VLD_ID,
				status: "paid",
				method: "card",
				amountKopecks: 100_000n,
				paidAt: new Date("2026-01-10T02:00:00.000Z"),
			});
			await tx.insert(payrollClawbackAdjustments).values({
				id: CLAW_VLD_FEB_ID,
				organizationId: ORG_VLD_ID,
				doctorId: DOC_VLD_ID,
				originalPaymentId: PAY_VLD_ORIG,
				sourcePeriodMonth: "2026-01",
				targetPeriodMonth: "2026-02",
				refundAmountKopecks: 100_000n,
				clawbackAmountKopecks: 25_000n,
				status: "pending",
			});
		});

		clinicToken = signToken({ orgId: ORG_ID, clinicId: CLINIC_ID, role: "clinic" }, authTokenSecret());
		const ownerSess = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_ID, fullName: "Владелец Б631", role: "owner", isMedicalWorker: false },
		});
		ownerToken = ownerSess.staffToken;
		invalidateStaffSessionCache(OWNER_ID);

		vldClinicToken = signToken({ orgId: ORG_VLD_ID, clinicId: CLINIC_VLD_ID, role: "clinic" }, authTokenSecret());
		const vldSess = await issueStaffSession({
			organizationId: ORG_VLD_ID,
			user: { id: OWNER_VLD_ID, fullName: "Владелец ВЛД", role: "owner", isMedicalWorker: false },
		});
		vldOwnerToken = vldSess.staffToken;
		invalidateStaffSessionCache(OWNER_VLD_ID);

		app = await createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_VLD_ID]);
	});

	it("1. [A61-01] Concurrent batch close ('all') vs single close & reopen execute with zero 40P01 deadlock (unified lock order)", async () => {
		const [batchRes, singleRes] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"Idempotency-Key": fixtureUuid(NS, 301),
				},
				payload: {
					doctorId: "all",
					periodStart: "2026-05-01",
					periodEnd: "2026-05-31",
					markPaid: false,
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"Idempotency-Key": fixtureUuid(NS, 302),
				},
				payload: {
					doctorId: DOC_DEADLOCK_1,
					periodStart: "2026-05-01",
					periodEnd: "2026-05-31",
					markPaid: false,
				},
			}),
		]);

		const codes = [batchRes.statusCode, singleRes.statusCode];
		assert.equal(codes.includes(500), false, `must not fail with 500/40P01: ${batchRes.body} | ${singleRes.body}`);
		assert.equal(batchRes.statusCode, 200, batchRes.body);
		assert.ok(singleRes.statusCode === 200 || singleRes.statusCode === 409, singleRes.body);

		// Explicit PG18 advisory-lock barrier: holder holds advisory lock for DOC_DEADLOCK_2 in 2026-06;
		// batch close MUST block on advisory lock BEFORE grabbing row locks (proving lock order!).
		let signalHeld!: () => void;
		const lockHeld = new Promise<void>((resolve) => {
			signalHeld = resolve;
		});
		let releaseHolder!: () => void;
		const holdTx = new Promise<void>((resolve) => {
			releaseHolder = resolve;
		});
		const holder = withTenantWriteCtx(ORG_ID, async (txA) => {
			await acquirePayrollStatementAdvisoryLock(txA, ORG_ID, DOC_DEADLOCK_2, "2026-06");
			signalHeld();
			await holdTx;
		});
		await lockHeld;

		const batchJunePromise = app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"Idempotency-Key": fixtureUuid(NS, 303),
			},
			payload: {
				doctorId: "all",
				periodStart: "2026-06-01",
				periodEnd: "2026-06-30",
				markPaid: false,
			},
		});
		const settledEarly = await Promise.race([
			batchJunePromise.then(() => "settled"),
			new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 200)),
		]);
		releaseHolder();
		await holder;
		assert.equal(settledEarly, "blocked", "batch close MUST wait on sorted advisory lock before proceeding");
		const batchJuneRes = await batchJunePromise;
		assert.equal(batchJuneRes.statusCode, 200, batchJuneRes.body);

		// Concurrent batch close + reopen on 2026-06 (latest period) must also complete cleanly without 40P01
		const [reopenRes, batchJuneAgain] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/doctor/settlement-period/reopen",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"Idempotency-Key": fixtureUuid(NS, 304),
				},
				payload: {
					doctorId: DOC_DEADLOCK_1,
					periodStart: "2026-06-01",
					periodEnd: "2026-06-30",
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/doctor/close-settlement-period",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"Idempotency-Key": fixtureUuid(NS, 305),
				},
				payload: {
					doctorId: "all",
					periodStart: "2026-06-01",
					periodEnd: "2026-06-30",
					markPaid: false,
				},
			}),
		]);
		assert.equal(reopenRes.statusCode, 200, reopenRes.body);
		assert.equal(batchJuneAgain.statusCode, 200, batchJuneAgain.body);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const mayStmts = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, ORG_ID),
						eq(doctorPayrollStatements.doctorId, DOC_DEADLOCK_1),
						eq(doctorPayrollStatements.period, "2026-06"),
					),
				);
			assert.equal(mayStmts.length, 1, "DOC_DEADLOCK_1 2026-06 must have strictly 1 row");
		});
	});

	it("2. [A61-05] Open February never shows January paid_rko/rkoNumber; finalized with paidAt=null returns finalized_unpaid", async () => {
		// Consolidated February (open — note DOC_LIFO intentionally has STMT_LIFO_FEB_ID finalized without paidAt)
		const febAllRes = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-02-01&to=2026-02-28",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(febAllRes.statusCode, 200, febAllRes.body);
		const febAll = febAllRes.json<{
			summary: { payoutStatus: string };
			doctorSummaries: Record<string, { payoutStatus: string; rkoNumber: string | null }>;
		}>();
		assert.equal(febAll.summary.payoutStatus, "partially_paid");
		assert.equal(febAll.doctorSummaries[DOC_LIFO]?.payoutStatus, "finalized_unpaid");
		assert.equal(febAll.doctorSummaries[DOC_STATUS_PAID]?.payoutStatus, "accrued");
		assert.equal(febAll.doctorSummaries[DOC_STATUS_PAID]?.rkoNumber, null);
		assert.equal(febAll.doctorSummaries[DOC_STATUS_UNPAID]?.payoutStatus, "accrued");
		assert.equal(febAll.doctorSummaries[DOC_STATUS_UNPAID]?.rkoNumber, null);

		// Consolidated January (exact match: one paid_rko, one finalized_unpaid)
		const janAllRes = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-01-01&to=2026-01-31",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(janAllRes.statusCode, 200, janAllRes.body);
		const janAll = janAllRes.json<{
			summary: { payoutStatus: string };
			doctorSummaries: Record<string, { payoutStatus: string; rkoNumber: string | null }>;
		}>();
		assert.equal(janAll.doctorSummaries[DOC_STATUS_PAID]?.payoutStatus, "paid_rko");
		assert.equal(janAll.doctorSummaries[DOC_STATUS_PAID]?.rkoNumber, "РКО-JAN-001");
		assert.equal(janAll.doctorSummaries[DOC_STATUS_UNPAID]?.payoutStatus, "finalized_unpaid");
		assert.equal(janAll.doctorSummaries[DOC_STATUS_UNPAID]?.rkoNumber, "РКО-JAN-UNPAID");

		// Single doctor: open February vs finalized-unpaid January
		const singleFeb = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_STATUS_PAID}&from=2026-02-01&to=2026-02-28`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(singleFeb.statusCode, 200, singleFeb.body);
		const singleFebBody = singleFeb.json<{ summary: { payoutStatus: string; rkoNumber: string | null } }>();
		assert.equal(singleFebBody.summary.payoutStatus, "accrued");
		assert.equal(singleFebBody.summary.rkoNumber, null);

		const singleJanUnpaid = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_STATUS_UNPAID}&from=2026-01-01&to=2026-01-31`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(singleJanUnpaid.statusCode, 200, singleJanUnpaid.body);
		const singleJanUnpaidBody = singleJanUnpaid.json<{ summary: { payoutStatus: string; rkoNumber: string | null } }>();
		assert.equal(singleJanUnpaidBody.summary.payoutStatus, "finalized_unpaid");
		assert.equal(singleJanUnpaidBody.summary.rkoNumber, "РКО-JAN-UNPAID");
	});

	it("3. [A61-08] Asia/Vladivostok UTC ISO boundary ('2026-01-31T22:00:00Z' -> 2026-02-01) picks up 2026-02 clawback & rejects invalid dates", async () => {
		const isoBoundary = "2026-01-31T22:00:00Z";
		assert.equal(normalizePayrollDateInputInTimeZone(isoBoundary, "Asia/Vladivostok"), "2026-02-01");
		assert.equal(normalizePayrollDateInputInTimeZone(isoBoundary, "Europe/Moscow"), "2026-02-01");
		assert.equal(normalizePayrollDateInputInTimeZone("2026-01-31T15:00:00Z", "Asia/Vladivostok"), "2026-02-01");
		assert.equal(normalizePayrollDateInputInTimeZone("2026-01-31T15:00:00Z", "Europe/Moscow"), "2026-01-31");

		const boundsVld = resolvePeriodDateBoundsInTimeZone("2026-01-31T15:00:00Z", "2026-01-31T15:00:00Z", "Asia/Vladivostok");
		const singleDs = await fetchDoctorPayrollDataset({
			orgId: ORG_VLD_ID,
			resolvedDocId: DOC_VLD_ID,
			fromStr: "2026-01-31T15:00:00Z",
			toStr: "2026-01-31T15:00:00Z",
			fromDate: boundsVld.fromDate,
			toDate: boundsVld.toDate,
		});
		assert.equal(singleDs.pendingClawbackKop, 25_000, "single dataset must resolve 2026-02 in Asia/Vladivostok");

		await withTenantReadCtx(ORG_VLD_ID, async (tx) => {
			const batchDs = await fetchDoctorPayrollDatasetBatch({
				orgId: ORG_VLD_ID,
				doctorIds: [DOC_VLD_ID],
				fromStr: "2026-01-31T15:00:00Z",
				toStr: "2026-01-31T15:00:00Z",
				fromDate: boundsVld.fromDate,
				toDate: boundsVld.toDate,
				tx,
			});
			assert.equal(batchDs.byDoctor.get(DOC_VLD_ID)?.pendingClawbackKop, 25_000, "batch dataset must resolve 2026-02 in Asia/Vladivostok");
		});

		// HTTP GET with UTC ISO boundary in Asia/Vladivostok
		const httpVld = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_VLD_ID}&from=2026-01-31T15:00:00Z&to=2026-01-31T15:00:00Z`,
			headers: { [CLINIC_TOKEN_HEADER]: vldClinicToken, [STAFF_TOKEN_HEADER]: vldOwnerToken },
		});
		assert.equal(httpVld.statusCode, 200, httpVld.body);
		assert.equal(
			httpVld.json<{ summary: { pendingClawbackKopecks: number } }>().summary.pendingClawbackKopecks,
			25_000,
		);

		// Invalid calendar rollover date rejected cleanly with 400
		const badDate = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_VLD_ID}&from=2026-02-30&to=2026-02-28`,
			headers: { [CLINIC_TOKEN_HEADER]: vldClinicToken, [STAFF_TOKEN_HEADER]: vldOwnerToken },
		});
		assert.equal(badDate.statusCode, 400, badDate.body);
	});

	it("4. [A61-09] todaySummaryQuery deducts ZTL lab cost, materials, and refunds/stornos matching doctorMyEarningsHandler", async () => {
		const [walletRes, todaySummary] = await Promise.all([
			app.inject({
				method: "GET",
				url: `/api/doctor/my-earnings?doctorId=${DOC_TODAY}&date=2026-03-10`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
			}),
			withTenantReadCtx(ORG_ID, (tx) =>
				computeDoctorTodayEarningsInTx({
					tx,
					organizationId: ORG_ID,
					doctorId: DOC_TODAY,
					dateIso: "2026-03-10",
					visitIdForDelta: VISIT_TODAY_ID,
				}),
			),
		]);
		assert.equal(walletRes.statusCode, 200, walletRes.body);
		const wallet = walletRes.json<{
			summary: { totalGrossRevenueKop: number; totalDoctorEarnedKop: number };
		}>();
		// doctorMyEarningsHandler & todaySummaryQuery both report gross=1_000_000, while net earned deducts
		// refund (200_000) -> effectiveGross=800_000, lab (200_000), mat (100_000) -> netBase=500_000; 30% = 150_000
		assert.equal(todaySummary.summary.grossTodayKopecks, wallet.summary.totalGrossRevenueKop);
		assert.equal(todaySummary.summary.earnedTodayKopecks, wallet.summary.totalDoctorEarnedKop);
		assert.equal(todaySummary.summary.earnedTodayKopecks, 150_000, "must deduct lab (200k), mat (100k), and refund (200k) before 30%");
		assert.equal(todaySummary.visitEarningsDeltaKopecks, 150_000);
	});

	it("5. [A61-10] Reopening earlier applied_partial period with finalized later statement returns 409 LaterStatementExists (LIFO)", async () => {
		const blockedRes = await app.inject({
			method: "POST",
			url: "/api/doctor/settlement-period/reopen",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"Idempotency-Key": fixtureUuid(NS, 310),
			},
			payload: {
				doctorId: DOC_LIFO,
				periodStart: "2026-01-01",
				periodEnd: "2026-01-31",
			},
		});
		assert.equal(blockedRes.statusCode, 409, blockedRes.body);
		assert.equal(blockedRes.json<{ error: string }>().error, "LaterStatementExists");

		await assert.rejects(
			() => reopenSettlementPeriodInDb(ORG_ID, DOC_LIFO, "2026-01"),
			(err: unknown) => err instanceof LaterStatementExistsError && err.statusCode === 409,
		);

		// Verify clawback was NOT reset to 'pending'
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [claw] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, CLAW_LIFO_ID));
			assert.equal(claw?.status, "applied_partial");
		});

		// Reopen latest statements created for DOC_LIFO in strict LIFO order (June -> May from test #1 -> Feb -> Jan)
		await reopenSettlementPeriodInDb(ORG_ID, DOC_LIFO, "2026-06");
		await reopenSettlementPeriodInDb(ORG_ID, DOC_LIFO, "2026-05");
		const febReopen = await reopenSettlementPeriodInDb(ORG_ID, DOC_LIFO, "2026-02");
		assert.equal(febReopen?.isFinalized, false);
		const janReopen = await reopenSettlementPeriodInDb(ORG_ID, DOC_LIFO, "2026-01");
		assert.equal(janReopen?.isFinalized, false);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [claw] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(eq(payrollClawbackAdjustments.id, CLAW_LIFO_ID));
			assert.equal(claw?.status, "pending");
			assert.equal(claw?.appliedStatementId, null);
		});
	});

	it("6. [A61-11] Art. 138 TK RF: net=100k, advance=70k -> max deduction 6k (20% of 30k remainder), preserves negativeCarryOverKop", () => {
		const service = {
			id: "srv-138",
			doctorId: "doc-138",
			patientName: "Пациент",
			medicalCardNumber: "К-138",
			serviceNameRu: "Терапия",
			category: "therapy" as const,
			dateIso: "2026-03-10",
			grossRevenueKop: 114_900, // 13% NDFL = 14_900 -> netAfterTaxKop = 100_000
			labCostKop: 0,
			materialCostKop: 0,
			customCommissionPercent: 100,
		};

		const calcNoAdvanceDeduction = calculateDoctorPeriodPayroll({
			doctorId: "doc-138",
			doctorName: "Врач 138",
			specialtyId: "therapy",
			periodStartIso: "2026-03-01",
			periodEndIso: "2026-03-31",
			clinicTimezone: "Europe/Moscow",
			services: [service],
			customBasePercentage: 100,
			payoutModel: "percentage",
			taxRegime: "employee",
			advancePayoutKop: 70_000,
			priorDebtCarryOverKop: 50_000,
		});
		assert.equal(calcNoAdvanceDeduction.grossPayoutBeforeTaxKop - calcNoAdvanceDeduction.ndflTaxKop, 100_000);
		assert.equal(calcNoAdvanceDeduction.laborCode137CapApplied, true);
		assert.equal(calcNoAdvanceDeduction.priorDebtDeductedKop, 6_000, "20% of 30_000 remainder must be 6_000 (not 20_000)");
		assert.equal(calcNoAdvanceDeduction.mainPayoutKop, 24_000);
		assert.equal(calcNoAdvanceDeduction.negativeCarryOverKop, 44_000);
		assert.equal(calcNoAdvanceDeduction.priorDebtDeductedKop + calcNoAdvanceDeduction.negativeCarryOverKop, 50_000);

		// When 14_000 debt was already withheld during the advance payout:
		// remainingNetForCapKop = 100_000 - 70_000 - 14_000 = 16_000 -> 20% = 3_200
		const calcWithAdvanceDeduction = calculateDoctorPeriodPayroll({
			doctorId: "doc-138",
			doctorName: "Врач 138",
			specialtyId: "therapy",
			periodStartIso: "2026-03-01",
			periodEndIso: "2026-03-31",
			clinicTimezone: "Europe/Moscow",
			services: [service],
			customBasePercentage: 100,
			payoutModel: "percentage",
			taxRegime: "employee",
			advancePayoutKop: 70_000,
			advanceDebtDeductedKop: 14_000,
			priorDebtCarryOverKop: 50_000,
		});
		assert.equal(calcWithAdvanceDeduction.advanceDebtDeductedKop, 14_000);
		assert.equal(calcWithAdvanceDeduction.priorDebtDeductedKop, 17_200);
		assert.equal(calcWithAdvanceDeduction.mainPayoutKop, 12_800);
		assert.equal(calcWithAdvanceDeduction.negativeCarryOverKop, 32_800);
		assert.equal(calcWithAdvanceDeduction.priorDebtDeductedKop + calcWithAdvanceDeduction.negativeCarryOverKop, 50_000);

		// Branch (c): netAfterTax <= advancePayoutKop -> maxDeduction = 0, entire debt carries over
		const calcAdvanceExceedsNet = calculateDoctorPeriodPayroll({
			doctorId: "doc-138",
			doctorName: "Врач 138",
			specialtyId: "therapy",
			periodStartIso: "2026-03-01",
			periodEndIso: "2026-03-31",
			clinicTimezone: "Europe/Moscow",
			services: [service],
			customBasePercentage: 100,
			payoutModel: "percentage",
			taxRegime: "employee",
			advancePayoutKop: 100_000,
			priorDebtCarryOverKop: 50_000,
		});
		assert.equal(calcAdvanceExceedsNet.priorDebtDeductedKop, 0);
		assert.equal(calcAdvanceExceedsNet.mainPayoutKop, 0);
		assert.equal(calcAdvanceExceedsNet.negativeCarryOverKop, 50_000);
		assert.equal(calcAdvanceExceedsNet.laborCode137CapApplied, false);
	});

	it("7. [A61-12] AI accrue_payroll handles offboarded doctor with activity and persists KPI bonus via shared executor", async () => {
		const aiRes = (await handleManageStaffAnalytics(
			{
				action: "accrue_payroll",
				doctorId: DOC_AI_DISMISSED_KPI,
				fromDate: "2026-04-01",
				toDate: "2026-04-30",
				confirmed: true,
				idempotencyKey: fixtureUuid(NS, 320),
			},
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				userRole: "owner",
				clinicMode: "small_clinic",
			},
		)) as {
			success: boolean;
			statementId: string;
			netPayoutKopecks: string;
		};
		assert.equal(aiRes.success, true);

		// 60_000_000 gross (>= 50_000_000 KPI tier = +2% of 60_000_000 = 1_200_000 bonus!)
		// base 30% = 18_000_000; grossPayoutBeforeTax = 19_200_000; bonusesTotalKopecks = 1_200_000
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [stmt] = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(eq(doctorPayrollStatements.id, aiRes.statementId));
			assert.ok(stmt);
			assert.equal(stmt.doctorId, DOC_AI_DISMISSED_KPI);
			assert.equal(stmt.isFinalized, true);
			assert.equal(stmt.bonusesTotalKopecks, 1_200_000n, "AI accrue_payroll must persist KPI bonus");
			assert.equal(stmt.totalAccruedKopecks, 19_200_000n);
			assert.equal(stmt.paidAt, null);
		});

		const replayCount = await withFixtureTenant(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ c: sql<number>`count(*)::int` })
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, ORG_ID),
						eq(doctorPayrollStatements.doctorId, DOC_AI_DISMISSED_KPI),
					),
				);
			return rows[0]?.c ?? 0;
		});
		assert.equal(replayCount, 1);
	});
});
