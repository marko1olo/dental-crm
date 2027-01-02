/**
 * Batch609 — Audit58-RO P0/Critical/Major Payroll Regression Suite (PG18 6G).
 * Real PostgreSQL 18 + real Fastify handlers + zero mocks of SUT.
 *
 * Covers:
 * 1. [F-01] Concurrent closeSettlementPeriodInDb / HTTP close on same (org, doctor, period)
 *    with empty doctor_payroll_statements serializes via pg_advisory_xact_lock -> exactly 1 row,
 *    1 cash_operations expense, 2nd call fails closed with 409 PayrollStatementAlreadyFinalized
 *    (or replays with identical idempotencyKey). Also verifies reopen handles legacy duplicate rows.
 * 2. [F-03] Racing payroll_clawback_adjustments inserted after dataset read (not in includedClawbackIds)
 *    stays 'pending' instead of being silently swallowed as 'applied'.
 * 3. [F-04] doctor_commissions future rate (next month) never retro-recalculates past open period;
 *    same effectiveFrom tie breaks deterministically by (createdAt DESC, id DESC) across all 3 paths.
 * 4. [F-12] Split-month 2026-03-15..2026-04-15: offboarded doctor with pending clawback on 2026-04
 *    and zero visits in period appears in GET /calculations?doctorId=all, POST /close-settlement-period ("all"),
 *    and doctorPayrollReport; statementPeriodFilter matches exact split-month periodKey.
 * 5. [F-13] close shift -> reopen payroll -> Z-report reconciliation: cash_boxes.balance_kopecks and
 *    currentOpenShift.incomeTotalKopecks match shiftReconciliationEngine with zero discrepancy.
 * 6. [F-16] doctorId="all" with manual body.rkoNumber -> 400 ValidationError;
 *    GET /calculations?carryOverDebtKopecks=0 exposes carryOverOverridden: true + real priorDebtCarryOverKopecks.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	organizations,
	patients,
	payments,
	payrollClawbackAdjustments,
	users,
} from "../../db/schema.js";
import { kopecksToRubles } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { reconcileSingleShift } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationEngine.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { fetchDoctorPayrollDatasetBatch } from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	fetchActiveDoctorProfiles,
	resolveDoctorCommissionContext,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	acquirePayrollStatementAdvisoryLock,
	closeSettlementPeriodInDb,
	PayrollStatementConflictError,
	reopenSettlementPeriodInDb,
} from "../../routes/payrollSettlementDbQueries.js";
import { computeDoctorTodayEarningsInTx } from "../../routes/doctorPortal/todaySummaryQuery.js";
import { doctorPayrollReport } from "../../services/reports/managerReports/financialExecutiveReports.js";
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

const TZ = "Europe/Moscow";
const NS = `batch609Audit58-${randomUUID()}`;

const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_RACE_ID = fixtureUuid(NS, 11);
const DOC_CLAW_RACE_ID = fixtureUuid(NS, 12);
const DOC_COMM_ID = fixtureUuid(NS, 13);
const DOC_SPLIT_OFF_ID = fixtureUuid(NS, 14);
const DOC_SPLIT_FUTURE_ID = fixtureUuid(NS, 19);
const DOC_SPLIT_STMT_ID = fixtureUuid(NS, 15);
const DOC_REOPEN_ID = fixtureUuid(NS, 16);
const DOC_DUP_LEGACY_ID = fixtureUuid(NS, 17);
const DOC_DEBT_ID = fixtureUuid(NS, 18);
const PAT_ID = fixtureUuid(NS, 20);
const BOX_ID = fixtureUuid(NS, 30);
const SHIFT_CLOSED_ID = fixtureUuid(NS, 31);
const SHIFT_OPEN_ID = fixtureUuid(NS, 32);

const PAY_ORIG_CLAW_1 = fixtureUuid(NS, 40);
const PAY_ORIG_CLAW_2 = fixtureUuid(NS, 41);
const PAY_ORIG_SPLIT = fixtureUuid(NS, 42);
const PAY_ORIG_SPLIT_FUTURE = fixtureUuid(NS, 43);
const CLAW_INCLUDED_ID = fixtureUuid(NS, 50);
const CLAW_RACING_ID = fixtureUuid(NS, 51);
const CLAW_SPLIT_ID = fixtureUuid(NS, 52);
const CLAW_SPLIT_FUTURE_ID = fixtureUuid(NS, 53);

const COMM_OLDER_SAME_DATE = fixtureUuid(NS, 60);
const COMM_NEWER_SAME_DATE = fixtureUuid(NS, 61);
const COMM_FUTURE_ID = fixtureUuid(NS, 62);
const COMM_PAST_TIE_A = fixtureUuid(NS, 63);
const COMM_PAST_TIE_B = fixtureUuid(NS, 64);

const LEGACY_DUP_STMT_1 = fixtureUuid(NS, 70);
const LEGACY_DUP_STMT_2 = fixtureUuid(NS, 71);
const SPLIT_STMT_ID = fixtureUuid(NS, 72);
const DEBT_STMT_ID = fixtureUuid(NS, 73);

describe("Batch609 — Audit58-RO Payroll Races, Commission Effective Date, Split-Month & Z-Report (PG18 6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б609",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Б609",
				timezone: TZ,
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Владелец Б609", role: "owner", isMedicalWorker: false, isActive: true },
				{ id: DOC_RACE_ID, organizationId: ORG_ID, fullName: "Врач Гонка Б609", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_CLAW_RACE_ID, organizationId: ORG_ID, fullName: "Врач Клоубек Б609", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_COMM_ID, organizationId: ORG_ID, fullName: "Врач Комиссия Б609", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_SPLIT_OFF_ID, organizationId: ORG_ID, fullName: "Уволенный Сплит Б609", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_SPLIT_FUTURE_ID, organizationId: ORG_ID, fullName: "Уволенный Будущий Сплит Б609", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_SPLIT_STMT_ID, organizationId: ORG_ID, fullName: "Уволенный Ведомость Сплит Б609", role: "doctor", isMedicalWorker: true, isActive: false },
				{ id: DOC_REOPEN_ID, organizationId: ORG_ID, fullName: "Врач Переоткрытие Б609", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_DUP_LEGACY_ID, organizationId: ORG_ID, fullName: "Врач Легаси Дубль Б609", role: "doctor", isMedicalWorker: true, isActive: true },
				{ id: DOC_DEBT_ID, organizationId: ORG_ID, fullName: "Врач Долг Б609", role: "doctor", isMedicalWorker: true, isActive: true },
			]);
			await tx.insert(patients).values({
				id: PAT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Б609",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_ID,
				organizationId: ORG_ID,
				name: "Основная касса Б609",
				type: "main",
				isMain: true,
				isLocked: false,
				balanceKopecks: 1_000_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_CLOSED_ID,
				organizationId: ORG_ID,
				cashBoxId: BOX_ID,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2026-05-01T06:00:00.000Z"),
				openedByUserId: OWNER_ID,
				startBalanceKopecks: 1_000_000n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
			await tx.insert(payments).values([
				{ id: PAY_ORIG_CLAW_1, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-03-10T10:00:00.000Z") },
				{ id: PAY_ORIG_CLAW_2, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-03-11T10:00:00.000Z") },
				{ id: PAY_ORIG_SPLIT, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-03-01T10:00:00.000Z") },
				{ id: PAY_ORIG_SPLIT_FUTURE, organizationId: ORG_ID, patientId: PAT_ID, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-03-02T10:00:00.000Z") },
			]);
			await tx.insert(payrollClawbackAdjustments).values([
				{
					id: CLAW_INCLUDED_ID,
					organizationId: ORG_ID,
					doctorId: DOC_CLAW_RACE_ID,
					originalPaymentId: PAY_ORIG_CLAW_1,
					sourcePeriodMonth: "2026-03",
					targetPeriodMonth: "2026-04",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 30_000n,
					status: "pending",
				},
				{
					id: CLAW_RACING_ID,
					organizationId: ORG_ID,
					doctorId: DOC_CLAW_RACE_ID,
					originalPaymentId: PAY_ORIG_CLAW_2,
					sourcePeriodMonth: "2026-03",
					targetPeriodMonth: "2026-04",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 20_000n,
					status: "pending",
				},
				{
					id: CLAW_SPLIT_ID,
					organizationId: ORG_ID,
					doctorId: DOC_SPLIT_OFF_ID,
					originalPaymentId: PAY_ORIG_SPLIT,
					sourcePeriodMonth: "2026-03",
					targetPeriodMonth: "2026-04",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 25_000n,
					status: "pending",
				},
				{
					id: CLAW_SPLIT_FUTURE_ID,
					organizationId: ORG_ID,
					doctorId: DOC_SPLIT_FUTURE_ID,
					originalPaymentId: PAY_ORIG_SPLIT_FUTURE,
					sourcePeriodMonth: "2026-03",
					targetPeriodMonth: "2026-05",
					refundAmountKopecks: 100_000n,
					clawbackAmountKopecks: 15_000n,
					status: "pending",
				},
			]);

			// F-04 commissions: two on same effectiveFrom with different createdAt, two on exact same effectiveFrom+createdAt (id tie-break), and one future rate
			await tx.insert(doctorCommissions).values([
				{
					id: COMM_OLDER_SAME_DATE,
					organizationId: ORG_ID,
					userId: DOC_COMM_ID,
					doctorId: DOC_COMM_ID,
					commissionPercent: "22.00",
					commissionPct: "22.00",
					isActive: true,
					effectiveFrom: new Date("2026-03-01T00:00:00.000Z"),
					createdAt: new Date("2026-03-01T09:00:00.000Z"),
				},
				{
					id: COMM_NEWER_SAME_DATE,
					organizationId: ORG_ID,
					userId: DOC_COMM_ID,
					doctorId: DOC_COMM_ID,
					commissionPercent: "34.00",
					commissionPct: "34.00",
					isActive: true,
					effectiveFrom: new Date("2026-03-01T00:00:00.000Z"),
					createdAt: new Date("2026-03-01T10:00:00.000Z"),
				},
				{
					id: COMM_FUTURE_ID,
					organizationId: ORG_ID,
					userId: DOC_COMM_ID,
					doctorId: DOC_COMM_ID,
					commissionPercent: "48.00",
					commissionPct: "48.00",
					isActive: true,
					effectiveFrom: new Date("2026-04-01T00:00:00.000Z"),
					createdAt: new Date("2026-03-25T10:00:00.000Z"),
				},
				{
					id: COMM_PAST_TIE_A,
					organizationId: ORG_ID,
					userId: DOC_COMM_ID,
					doctorId: DOC_COMM_ID,
					serviceCategory: "surgery",
					commissionPercent: "28.00",
					commissionPct: "28.00",
					isActive: true,
					effectiveFrom: new Date("2026-02-01T00:00:00.000Z"),
					createdAt: new Date("2026-02-01T08:00:00.000Z"),
				},
				{
					id: COMM_PAST_TIE_B,
					organizationId: ORG_ID,
					userId: DOC_COMM_ID,
					doctorId: DOC_COMM_ID,
					serviceCategory: "surgery",
					commissionPercent: "39.00",
					commissionPct: "39.00",
					isActive: true,
					effectiveFrom: new Date("2026-02-01T00:00:00.000Z"),
					createdAt: new Date("2026-02-01T08:00:00.000Z"),
				},
			]);

			// F-12 split-month exact statement row for an offboarded doctor
			await tx.insert(doctorPayrollStatements).values([
				{
					id: SPLIT_STMT_ID,
					organizationId: ORG_ID,
					doctorId: DOC_SPLIT_STMT_ID,
					period: "2026-03-15..2026-04-15",
					isFinalized: true,
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 0n,
				},
				// F-16 prior debt carry-over statement
				{
					id: DEBT_STMT_ID,
					organizationId: ORG_ID,
					doctorId: DOC_DEBT_ID,
					period: "2026-02",
					isFinalized: true,
					netPayoutKopecks: 0n,
					negativeCarryOverKopecks: 45_000n,
				},
				// F-01 legacy duplicate finalized statements to confirm reopen reverses ALL of them
				{
					id: LEGACY_DUP_STMT_1,
					organizationId: ORG_ID,
					doctorId: DOC_DUP_LEGACY_ID,
					period: "2026-07",
					isFinalized: true,
					netPayoutKopecks: 50_000n,
					paidAt: new Date("2026-07-31T10:00:00.000Z"),
				},
				{
					id: LEGACY_DUP_STMT_2,
					organizationId: ORG_ID,
					doctorId: DOC_DUP_LEGACY_ID,
					period: "2026-07",
					isFinalized: true,
					netPayoutKopecks: 30_000n,
					paidAt: new Date("2026-07-31T10:01:00.000Z"),
				},
			]);
			await tx.insert(cashOperations).values([
				{
					organizationId: ORG_ID,
					cashBoxId: BOX_ID,
					shiftId: SHIFT_CLOSED_ID,
					operationType: "expense",
					amountKopecks: 50_000n,
					balanceBeforeKopecks: 1_000_000n,
					balanceAfterKopecks: 950_000n,
					reasonCode: 1,
					reasonText: "Легаси дубль 1",
					operatorId: OWNER_ID,
					operatorName: "Владелец Б609",
					metadata: { category: "payroll", statementId: LEGACY_DUP_STMT_1, doctorId: DOC_DUP_LEGACY_ID, period: "2026-07" },
				},
				{
					organizationId: ORG_ID,
					cashBoxId: BOX_ID,
					shiftId: SHIFT_CLOSED_ID,
					operationType: "expense",
					amountKopecks: 30_000n,
					balanceBeforeKopecks: 950_000n,
					balanceAfterKopecks: 920_000n,
					reasonCode: 1,
					reasonText: "Легаси дубль 2",
					operatorId: OWNER_ID,
					operatorName: "Владелец Б609",
					metadata: { category: "payroll", statementId: LEGACY_DUP_STMT_2, doctorId: DOC_DUP_LEGACY_ID, period: "2026-07" },
				},
			]);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 920_000n })
				.where(eq(cashBoxes.id, BOX_ID));
			await tx
				.update(cashBoxShifts)
				.set({ expenseTotalKopecks: 80_000n })
				.where(eq(cashBoxShifts.id, SHIFT_CLOSED_ID));
		});

		clinicToken = signToken(
			{ orgId: ORG_ID, clinicId: CLINIC_ID, role: "clinic" },
			authTokenSecret(),
		);
		const ownerSess = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Владелец Б609",
				role: "owner",
				isMedicalWorker: false,
			},
		});
		ownerToken = ownerSess.staffToken;
		invalidateStaffSessionCache(OWNER_ID);

		app = await createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. [F-01] Concurrent closeSettlementPeriodInDb on empty table serializes via advisory lock -> 1 row, 1 cash outflow, 2nd rejects 409", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-08-01", "2026-08-31", TZ);
		const keyA = fixtureUuid(NS, 101);
		const keyB = fixtureUuid(NS, 102);

		const results = await Promise.allSettled([
			closeSettlementPeriodInDb({
				organizationId: ORG_ID,
				doctorId: DOC_RACE_ID,
				periodKey: "2026-08",
				fromDate,
				toDate,
				payoutModel: "percentage",
				categoryPercent: 30,
				netPayoutKopecks: 120_000,
				markPaid: true,
				idempotencyKey: keyA,
				actorUserId: OWNER_ID,
			}),
			closeSettlementPeriodInDb({
				organizationId: ORG_ID,
				doctorId: DOC_RACE_ID,
				periodKey: "2026-08",
				fromDate,
				toDate,
				payoutModel: "percentage",
				categoryPercent: 30,
				netPayoutKopecks: 120_000,
				markPaid: true,
				idempotencyKey: keyB,
				actorUserId: OWNER_ID,
			}),
		]);

		const fulfilled = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof closeSettlementPeriodInDb>>> => r.status === "fulfilled");
		const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
		assert.equal(fulfilled.length, 1, "exactly one concurrent close must succeed");
		assert.equal(rejected.length, 1, "second concurrent close must reject");
		assert.ok(rejected[0]?.reason instanceof PayrollStatementConflictError);
		assert.equal(rejected[0]?.reason.statusCode, 409);

		// Same idempotencyKey replays cleanly
		const winningKey = fulfilled[0]?.value.statement.rkoNumber ? (
			await withFixtureTenant(ORG_ID, async (tx) => {
				const [op] = await tx
					.select()
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.organizationId, ORG_ID),
							sql`${cashOperations.metadata}->>'statementId' = ${fulfilled[0]!.value.statementId}`,
						),
					);
				const meta = op?.metadata;
				return meta && typeof meta === "object" ? String(Reflect.get(meta, "idempotencyKey")) : "";
			})
		) : "";
		assert.ok(winningKey === keyA || winningKey === keyB);

		const replay = await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_RACE_ID,
			periodKey: "2026-08",
			fromDate,
			toDate,
			payoutModel: "percentage",
			categoryPercent: 30,
			netPayoutKopecks: 120_000,
			markPaid: true,
			idempotencyKey: winningKey,
			actorUserId: OWNER_ID,
		});
		assert.equal(replay.replayed, true);
		assert.equal(replay.statementId, fulfilled[0]?.value.statementId);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const stmts = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, ORG_ID),
						eq(doctorPayrollStatements.doctorId, DOC_RACE_ID),
						eq(doctorPayrollStatements.period, "2026-08"),
					),
				);
			assert.equal(stmts.length, 1, "must persist strictly 1 statement");

			const ops = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'statementId' = ${stmts[0]!.id}`,
					),
				);
			assert.equal(ops.length, 1, "must persist strictly 1 cash expense operation");
			assert.equal(ops[0]?.amountKopecks, 120_000n);
		});

		// Legacy duplicate reopen reverses BOTH rows (50_000 + 30_000 = 80_000)
		const dupReopened = await reopenSettlementPeriodInDb(
			ORG_ID,
			DOC_DUP_LEGACY_ID,
			"2026-07",
			undefined,
			fixtureUuid(NS, 103),
			{ userId: OWNER_ID },
		);
		assert.ok(dupReopened);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const dupStmts = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, ORG_ID),
						eq(doctorPayrollStatements.doctorId, DOC_DUP_LEGACY_ID),
						eq(doctorPayrollStatements.period, "2026-07"),
					),
				);
			assert.equal(dupStmts.every((s) => s.isFinalized === false), true);
			const stornos = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'doctorId' = ${DOC_DUP_LEGACY_ID}`,
						eq(cashOperations.operationType, "introduction"),
					),
				);
			assert.equal(stornos.length, 2, "must storno every duplicate legacy statement");
			assert.equal(stornos.reduce((sum, op) => sum + (op.amountKopecks ?? 0n), 0n), 80_000n);
		});

		// Deterministic advisory-lock barrier with markPaid: false (no cash_boxes lock can mask a dropped advisory lock!)
		const barrierBounds = resolvePeriodDateBoundsInTimeZone("2026-09-01", "2026-09-30", TZ);
		let signalLockHeld!: () => void;
		const lockHeld = new Promise<void>((resolve) => {
			signalLockHeld = resolve;
		});
		let releaseHolder!: () => void;
		const holdTxOpen = new Promise<void>((resolve) => {
			releaseHolder = resolve;
		});
		const holderPromise = withTenantWriteCtx(ORG_ID, async (txA) => {
			await acquirePayrollStatementAdvisoryLock(txA, ORG_ID, DOC_RACE_ID, "2026-09");
			signalLockHeld();
			await holdTxOpen;
			await txA.insert(doctorPayrollStatements).values({
				organizationId: ORG_ID,
				doctorId: DOC_RACE_ID,
				period: "2026-09",
				isFinalized: true,
				netPayoutKopecks: 50_000n,
			});
		});
		await lockHeld;

		const waiterPromise = closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_RACE_ID,
			periodKey: "2026-09",
			fromDate: barrierBounds.fromDate,
			toDate: barrierBounds.toDate,
			payoutModel: "percentage",
			categoryPercent: 30,
			netPayoutKopecks: 50_000,
			markPaid: false,
			idempotencyKey: fixtureUuid(NS, 104),
			actorUserId: OWNER_ID,
		});
		const waiterSettledEarly = await Promise.race([
			waiterPromise.then(() => "resolved", () => "rejected"),
			new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 200)),
		]);
		releaseHolder();
		await holderPromise;
		assert.equal(waiterSettledEarly, "blocked", "concurrent closeSettlementPeriodInDb MUST block on pg_advisory_xact_lock even when markPaid=false");
		await assert.rejects(
			() => waiterPromise,
			(err: unknown) => err instanceof PayrollStatementConflictError && err.statusCode === 409,
		);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const sepStmts = await tx
				.select()
				.from(doctorPayrollStatements)
				.where(
					and(
						eq(doctorPayrollStatements.organizationId, ORG_ID),
						eq(doctorPayrollStatements.doctorId, DOC_RACE_ID),
						eq(doctorPayrollStatements.period, "2026-09"),
					),
				);
			assert.equal(sepStmts.length, 1, "advisory lock barrier must leave strictly 1 statement for 2026-09");
		});
	});

	it("2. [F-03] Only includedClawbackIds transition to applied; racing clawback inserted post-read stays pending", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-04-01", "2026-04-30", TZ);
		const dataset = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_CLAW_RACE_ID,
			fromStr: "2026-04-01",
			toStr: "2026-04-30",
			fromDate,
			toDate,
		});
		assert.ok(dataset.pendingClawbackIds?.includes(CLAW_INCLUDED_ID));
		assert.ok(dataset.pendingClawbackIds?.includes(CLAW_RACING_ID));

		// Simulate that only CLAW_INCLUDED_ID was known during calculation; CLAW_RACING_ID arrived concurrently after read.
		await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_CLAW_RACE_ID,
			periodKey: "2026-04",
			fromDate,
			toDate,
			payoutModel: "percentage",
			categoryPercent: 30,
			totalAccruedKopecks: 100_000,
			ndfl13Kopecks: 13_000,
			netPayoutKopecks: 57_000,
			penaltiesTotalKopecks: 30_000,
			includedClawbackIds: [CLAW_INCLUDED_ID],
			markPaid: false,
			idempotencyKey: fixtureUuid(NS, 110),
			actorUserId: OWNER_ID,
		});

		await withFixtureTenant(ORG_ID, async (tx) => {
			const rows = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(
					and(
						eq(payrollClawbackAdjustments.organizationId, ORG_ID),
						eq(payrollClawbackAdjustments.doctorId, DOC_CLAW_RACE_ID),
					),
				);
			const includedRow = rows.find((r) => r.id === CLAW_INCLUDED_ID);
			const racingRow = rows.find((r) => r.id === CLAW_RACING_ID);
			assert.equal(includedRow?.status, "applied");
			assert.equal(racingRow?.status, "pending", "racing clawback NOT in includedClawbackIds must stay pending");
			assert.equal(racingRow?.appliedStatementId, null);
		});
	});

	it("3. [F-04] doctor_commissions filters effectiveFrom <= toDate and breaks ties deterministically by (createdAt DESC, id DESC)", async () => {
		const marchBounds = resolvePeriodDateBoundsInTimeZone("2026-03-01", "2026-03-31", TZ);
		const aprilBounds = resolvePeriodDateBoundsInTimeZone("2026-04-01", "2026-04-30", TZ);
		const expectedTieWinnerPct = COMM_PAST_TIE_B > COMM_PAST_TIE_A ? 39 : 28;

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const marchCtx = await resolveDoctorCommissionContext(tx, ORG_ID, DOC_COMM_ID, undefined, {
				effectiveAsOfDate: marchBounds.toDate,
			});
			assert.equal(marchCtx.basePercent, 34, "future April 48% rate must NOT apply to March; newer createdAt (34%) must beat 22%");
			assert.equal(marchCtx.categoryRatesMap.surgery, expectedTieWinnerPct, "same effectiveFrom+createdAt must break tie by id DESC");

			const aprilCtx = await resolveDoctorCommissionContext(tx, ORG_ID, DOC_COMM_ID, undefined, {
				effectiveAsOfDate: aprilBounds.toDate,
			});
			assert.equal(aprilCtx.basePercent, 48, "April rate applies once toDate >= 2026-04-01");

			const marchProfiles = await fetchActiveDoctorProfiles(ORG_ID, tx, {
				fromDate: marchBounds.fromDate,
				toDate: marchBounds.toDate,
			});
			const marchDoc = marchProfiles.find((d) => d.id === DOC_COMM_ID);
			assert.equal(marchDoc?.commissionPercent, 34);
			assert.equal(marchDoc?.categoryRates?.surgery, expectedTieWinnerPct);

			const marchBatch = await fetchDoctorPayrollDatasetBatch({
				orgId: ORG_ID,
				doctorIds: [DOC_COMM_ID],
				fromStr: "2026-03-01",
				toStr: "2026-03-31",
				fromDate: marchBounds.fromDate,
				toDate: marchBounds.toDate,
				tx,
			});
			const batchBase = marchBatch.commissionRows.find(
				(r) => (r.userId === DOC_COMM_ID || r.doctorId === DOC_COMM_ID) && !r.serviceCategory,
			);
			assert.equal(Number(batchBase?.commissionPercent), 34, "batch query must exclude future 48% rate and pick 34%");

			const todayMarch = await computeDoctorTodayEarningsInTx({
				tx,
				organizationId: ORG_ID,
				doctorId: DOC_COMM_ID,
				dateIso: "2026-03-15",
			});
			assert.equal(todayMarch.summary.commissionPercent, 34, "todaySummaryQuery must ignore future 48% rate");
		});
	});

	it("4. [F-12] Split-month 2026-03-15..2026-04-15 includes offboarded doctor with 2026-04 pending clawback and exact periodKey statement", async () => {
		const splitRes = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-03-15&to=2026-04-15",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(splitRes.statusCode, 200, splitRes.body);
		const calcBody = splitRes.json<{
			doctorSummaries: Record<string, { pendingClawbackKopecks?: number; isActive?: boolean }>;
		}>();
		assert.ok(calcBody.doctorSummaries[DOC_SPLIT_OFF_ID], "offboarded doctor with 2026-04 clawback must appear in split-month calculations");
		assert.equal(calcBody.doctorSummaries[DOC_SPLIT_OFF_ID]?.pendingClawbackKopecks, 25_000);
		assert.equal(calcBody.doctorSummaries[DOC_SPLIT_FUTURE_ID], undefined, "offboarded doctor with future 2026-05 clawback must stay excluded from 2026-03-15..2026-04-15");
		assert.ok(calcBody.doctorSummaries[DOC_SPLIT_STMT_ID], "offboarded doctor with exact split-month statementKey must appear");

		// Manager report parity
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-03-15", "2026-04-15", TZ);
		const report = await doctorPayrollReport({
			organizationId: ORG_ID,
			from: fromDate,
			to: toDate,
		});
		assert.ok(report.rows.some((r) => r.doctorId === DOC_SPLIT_OFF_ID), "doctorPayrollReport must include split-month clawback doctor");

		// Batch close ("all") rejects manual shared rkoNumber [F-16]
		const badBatchRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"Idempotency-Key": fixtureUuid(NS, 120),
			},
			payload: {
				doctorId: "all",
				periodStart: "2026-03-15",
				periodEnd: "2026-04-15",
				rkoNumber: "РКО-SHARED-BAD",
				markPaid: false,
			},
		});
		assert.equal(badBatchRes.statusCode, 400, badBatchRes.body);

		// Batch close ("all") without manual rkoNumber includes DOC_SPLIT_OFF_ID and assigns distinct RKO numbers
		const batchCloseRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
				"Idempotency-Key": fixtureUuid(NS, 121),
			},
			payload: {
				doctorId: "all",
				periodStart: "2026-03-15",
				periodEnd: "2026-04-15",
				markPaid: false,
			},
		});
		assert.equal(batchCloseRes.statusCode, 200, batchCloseRes.body);
		const closeBody = batchCloseRes.json<{
			statements: Array<{ doctorId: string; period: string; rkoNumber: string | null }>;
		}>();
		assert.ok(
			closeBody.statements.some((s) => s.doctorId === DOC_SPLIT_OFF_ID && s.period === "2026-03-15..2026-04-15"),
			"batch close must close split-month period for offboarded doctor with 2026-04 clawback",
		);
		assert.equal(
			closeBody.statements.some((s) => s.doctorId === DOC_SPLIT_STMT_ID),
			false,
			"batch close must skip already-finalized DOC_SPLIT_STMT_ID instead of duplicating or throwing 409",
		);
		const rkoSet = new Set(closeBody.statements.map((s) => s.rkoNumber).filter(Boolean));
		assert.equal(rkoSet.size, closeBody.statements.length, "each doctor in batch close must get a distinct rkoNumber");
	});

	it("5. [F-13] close shift -> reopen payroll -> Z-report keeps cash_boxes.balance_kopecks and incomeTotalKopecks aligned", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone("2026-05-01", "2026-05-31", TZ);
		await closeSettlementPeriodInDb({
			organizationId: ORG_ID,
			doctorId: DOC_REOPEN_ID,
			periodKey: "2026-05",
			fromDate,
			toDate,
			payoutModel: "percentage",
			categoryPercent: 30,
			netPayoutKopecks: 150_000,
			markPaid: true,
			idempotencyKey: fixtureUuid(NS, 130),
			actorUserId: OWNER_ID,
		});

		// Close SHIFT_CLOSED_ID (before SHIFT_OPEN_ID opens) and open a brand-new SHIFT_OPEN_ID starting right now
		const shiftOpenAt = new Date();
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [box] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_ID));
			assert.ok(box);
			await tx
				.update(cashBoxShifts)
				.set({
					status: "closed",
					closedAt: new Date(shiftOpenAt.getTime() - 1000),
					closingBalanceKopecks: box.balanceKopecks,
				})
				.where(eq(cashBoxShifts.id, SHIFT_CLOSED_ID));
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_OPEN_ID,
				organizationId: ORG_ID,
				cashBoxId: BOX_ID,
				shiftNumber: 2,
				status: "open",
				openedAt: shiftOpenAt,
				openedByUserId: OWNER_ID,
				startBalanceKopecks: box.balanceKopecks,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
		});

		const reopened = await reopenSettlementPeriodInDb(
			ORG_ID,
			DOC_REOPEN_ID,
			"2026-05",
			undefined,
			fixtureUuid(NS, 131),
			{ userId: OWNER_ID },
		);
		assert.ok(reopened);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const [shiftAfter] = await tx
				.select()
				.from(cashBoxShifts)
				.where(eq(cashBoxShifts.id, SHIFT_OPEN_ID));
			const [boxAfter] = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.id, BOX_ID));
			assert.ok(shiftAfter && boxAfter);
			assert.equal(shiftAfter.incomeTotalKopecks, 150_000n, "storno introduction in new shift must increment incomeTotalKopecks");
			assert.equal(shiftAfter.expenseTotalKopecks, 0n, "expenseTotalKopecks must stay 0n in new shift");
			assert.equal(boxAfter.balanceKopecks, shiftAfter.startBalanceKopecks + 150_000n);

			const zRecon = await reconcileSingleShift(
				tx,
				ORG_ID,
				shiftAfter,
				boxAfter,
				{
					countedCashRub: kopecksToRubles(boxAfter.balanceKopecks),
					isKktConnected: false,
				},
				OWNER_ID,
				new Date(Date.now() + 1000),
			);
			assert.equal(zRecon.isBalanced, true, "Z-report physical cash must balance with drawer");
			assert.equal(zRecon.totals.totalIntroductionsRub, 1500);
			const discrepancy = zRecon.zReportData.reconciliation
				? Reflect.get(zRecon.zReportData.reconciliation, "shiftTotalsDiscrepancy")
				: undefined;
			assert.equal(discrepancy, undefined, "shiftTotalsDiscrepancy must be absent when incomeTotalKopecks matches introduction");
		});
	});

	it("6. [F-16] GET /calculations marks carryOverOverridden: true and preserves priorDebtCarryOverKopecks when carryOverDebtKopecks=0 is passed", async () => {
		const resDefault = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_DEBT_ID}&from=2026-03-01&to=2026-03-31`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(resDefault.statusCode, 200, resDefault.body);
		const bodyDefault = resDefault.json<{
			summary: { carryOverOverridden?: boolean; priorDebtCarryOverKopecks?: number };
		}>();
		assert.equal(bodyDefault.summary.carryOverOverridden, false);
		assert.equal(bodyDefault.summary.priorDebtCarryOverKopecks, 45_000);

		const resOverride = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_DEBT_ID}&from=2026-03-01&to=2026-03-31&carryOverDebtKopecks=0`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(resOverride.statusCode, 200, resOverride.body);
		const bodyOverride = resOverride.json<{
			summary: { carryOverOverridden?: boolean; priorDebtCarryOverKopecks?: number };
		}>();
		assert.equal(bodyOverride.summary.carryOverOverridden, true, "explicit carryOverDebtKopecks=0 must set carryOverOverridden: true");
		assert.equal(bodyOverride.summary.priorDebtCarryOverKopecks, 45_000, "real priorDebtCarryOverKopecks must remain visible");

		const resAllOverride = await app.inject({
			method: "GET",
			url: "/api/v1/payroll/calculations?doctorId=all&from=2026-03-01&to=2026-03-31&carryOverDebtKopecks=0",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(resAllOverride.statusCode, 200, resAllOverride.body);
		const bodyAll = resAllOverride.json<{
			summary: { carryOverOverridden?: boolean };
			doctorSummaries: Record<string, { carryOverOverridden?: boolean; priorDebtCarryOverKopecks?: number }>;
		}>();
		assert.equal(bodyAll.summary.carryOverOverridden, true);
		assert.equal(bodyAll.doctorSummaries[DOC_DEBT_ID]?.carryOverOverridden, true);
		assert.equal(bodyAll.doctorSummaries[DOC_DEBT_ID]?.priorDebtCarryOverKopecks, 45_000);

		// Negative/zero chairRental edges
		const negRentalKop = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_DEBT_ID}&from=2026-03-01&to=2026-03-31&payoutModel=chair_rental&chairRentalKop=-1`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(negRentalKop.statusCode, 400, negRentalKop.body);

		const negRentalRub = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_DEBT_ID}&from=2026-03-01&to=2026-03-31&payoutModel=chair_rental&chairRentalRub=-5`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(negRentalRub.statusCode, 400, negRentalRub.body);

		const zeroRentalKop = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOC_DEBT_ID}&from=2026-03-01&to=2026-03-31&payoutModel=chair_rental&chairRentalKop=0`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerToken },
		});
		assert.equal(zeroRentalKop.statusCode, 200, zeroRentalKop.body);
		assert.equal(
			zeroRentalKop.json<{ summary: { chairRentalKopecks: number } }>().summary.chairRentalKopecks,
			0,
		);
	});
});
