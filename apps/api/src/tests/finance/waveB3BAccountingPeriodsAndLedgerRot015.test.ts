/**
 * waveB3BAccountingPeriodsAndLedgerRot015.test.ts — Honest PG18 Integration Tests for Wave B3-B & DDL 0309.
 *
 * Verifies:
 * 1. Accounting periods (`accounting_periods` FORCE RLS): close -> backdated payment/expense/payroll returns 409 AccountingPeriodClosed; reopen -> succeeds.
 * 2. Cross-period refund: refunding a payment from a closed past period runs on current open date and creates `payroll_clawback_adjustments` in current open period.
 * 3. PG18 `cash_operations` append-only triggers: rejects `UPDATE`, `DELETE` (without fixture purge GUC), and `TRUNCATE` with SQLSTATE `42501`;
 *    `DELETE /api/expenses/:id` and `POST /api/v1/payroll/reopen-settlement` write storno `INSERT`s cleanly.
 * 4. DDL 0309 FK columns (`payments.{parentPaymentId, invoiceId, installmentContractId}`, `installmentContracts.invoiceId`, `fiscalReceiptQueue.clientMutationId` UNIQUE)
 *    & removal of global `BigInt.prototype.toJSON` with safe Fastify JSON serialization.
 * 5. F9-B timeseries[] (`*Kopecks` + `previousPeriodKopecks`) in `/api/v1/manager/reports/financial`, `/api/reports/pnl`, and `/api/doctor/my-earnings?range=30d`,
 *    plus `reconcileOrganizationLedgerIntegrity` clean pass (`discrepancies: []`).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import {
	formatInClinicTz,
	generateUuidV7,
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared";
import { safeJsonStringify } from "../../core/safeJson.js";
import { endPool } from "../../db/client.js";
import {
	accountingPeriods,
	appointments,
	cashBoxes,
	cashOperations,
	clinics,
	doctorCommissions,
	fiscalReceiptQueue,
	installmentContracts,
	organizations,
	patientInvoices,
	patients,
	payments,
	payrollClawbackAdjustments,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerAccountingPeriodsRoutes } from "../../routes/accountingPeriodsRoutes.js";
import { registerCashboxPaymentRoutes } from "../../routes/cashbox/cashboxPaymentRoutes.js";
import { registerCashboxRefundRoutes } from "../../routes/cashbox/cashboxRefundRoutes.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerManagerReportsRoutes } from "../../routes/managerReportsRoutes.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { registerLifecycleHooks } from "../../serverModules/lifecycleHooks.js";
import { reconcileOrganizationLedgerIntegrity } from "../../services/finance/ledgerIntegrityReconciler.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const TEST_NS = "waveB3BAccountingPeriodsAndLedgerRot015";
const CLINIC_TZ = resolveClinicTimeZone("Europe/Moscow");
const TEST_SECRET = "wave-b3-b-accounting-periods-secret-key-64chars-long".padEnd(64, "x");

const ORG_PERIODS_ID = fixtureUuid(TEST_NS, 1);
const ORG_APPEND_ONLY_ID = fixtureUuid(TEST_NS, 2);
const ORG_FK_SERIES_ID = fixtureUuid(TEST_NS, 3);
const ALL_ORGS = [ORG_PERIODS_ID, ORG_APPEND_ONLY_ID, ORG_FK_SERIES_ID] as const;

function makeHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken({ organizationId: orgId, userId, role }, TEST_SECRET, 3600),
	};
}

function getPgSqlState(err: unknown): string | undefined {
	if (!err || typeof err !== "object") return undefined;
	const direct = (err as { code?: unknown }).code;
	if (typeof direct === "string") return direct;
	const cause = (err as { cause?: { code?: unknown } }).cause?.code;
	return typeof cause === "string" ? cause : undefined;
}

async function seedClinicCore(params: {
	orgId: string;
	name: string;
	ownerSlot: number;
	doctorSlot: number;
	patientSlot: number;
}) {
	const ownerId = fixtureUuid(TEST_NS, params.ownerSlot);
	const doctorId = fixtureUuid(TEST_NS, params.doctorSlot);
	const patientId = fixtureUuid(TEST_NS, params.patientSlot);
	const clinicId = fixtureUuid(TEST_NS, params.ownerSlot + 100);

	await withFixtureTenant(params.orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: params.orgId,
				name: params.name,
				workspaceFeatureFlags: { taxationSystem: "usn_income", timeZone: "Europe/Moscow" },
			})
			.onConflictDoNothing();

		await tx
			.insert(clinics)
			.values({
				id: clinicId,
				organizationId: params.orgId,
				name: params.name,
				timezone: "Europe/Moscow",
			})
			.onConflictDoNothing();

		await tx
			.insert(users)
			.values([
				{
					id: ownerId,
					organizationId: params.orgId,
					fullName: "Владелец B3B",
					email: `owner-${params.ownerSlot}@dente.test`,
					role: "owner",
					isActive: true,
				},
				{
					id: doctorId,
					organizationId: params.orgId,
					fullName: "Врач B3B",
					email: `doc-${params.doctorSlot}@dente.test`,
					role: "doctor",
					isActive: true,
				},
			])
			.onConflictDoNothing();

		await tx
			.insert(doctorCommissions)
			.values({
				organizationId: params.orgId,
				userId: doctorId,
				doctorId,
				commissionPercent: "30",
				commissionPct: "30",
				isActive: true,
			})
			.onConflictDoNothing();

		await tx
			.insert(patients)
			.values({
				id: patientId,
				organizationId: params.orgId,
				fullName: "Пациент B3B Тест",
				phone: "+79990001122",
			})
			.onConflictDoNothing();

		await ensureOrganizationCashBoxes(tx, params.orgId);
	});

	return { ownerId, doctorId, patientId, clinicId };
}

describe("Wave B3-B: Accounting Periods, Append-Only CashOps, DDL 0309 FKs & F9-B Timeseries", () => {
	let app: FastifyInstance;
	const prevSecret = process.env.AUTH_TOKEN_SECRET;
	const prevPersist = process.env.DENTAL_STATE_PERSISTENCE;

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTAL_STATE_PERSISTENCE = "db";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations([...ALL_ORGS]);

		app = createTenantTestApp();
		registerLifecycleHooks(app);
		await app.register(idempotencyPlugin);
		await app.register(registerAccountingPeriodsRoutes);
		await app.register(registerCashboxPaymentRoutes);
		await app.register(registerCashboxRefundRoutes);
		await app.register(registerExpensesRoutes);
		await app.register(registerPayrollRoutes);
		await app.register(registerFinancialPnlRoutes);
		await app.register(registerManagerReportsRoutes);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		if (prevSecret !== undefined) process.env.AUTH_TOKEN_SECRET = prevSecret;
		else delete process.env.AUTH_TOKEN_SECRET;
		if (prevPersist !== undefined) process.env.DENTAL_STATE_PERSISTENCE = prevPersist;
		else delete process.env.DENTAL_STATE_PERSISTENCE;
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("1. BigInt.prototype.toJSON is absent globally while safeJsonStringify & Fastify handle bigint", () => {
		const protoDesc = Object.getOwnPropertyDescriptor(BigInt.prototype, "toJSON");
		assert.equal(protoDesc, undefined, "BigInt.prototype.toJSON must NOT be monkey-patched globally");
		assert.throws(() => JSON.stringify({ amount: 12345n }), TypeError);
		assert.equal(safeJsonStringify({ amount: 12345n }), '{"amount":12345}');
	});

	test("2. Accounting periods close -> 409 AccountingPeriodClosed on backdated payment/expense/payroll & cross-period refund clawback", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_PERIODS_ID,
			name: "Periods & Clawback Clinic",
			ownerSlot: 10,
			doctorSlot: 11,
			patientSlot: 12,
		});

		const invId = fixtureUuid(TEST_NS, 20);
		const oldPaymentId = fixtureUuid(TEST_NS, 21);
		const svcId = fixtureUuid(TEST_NS, 22);
		const apptId = fixtureUuid(TEST_NS, 23);
		const visitId = fixtureUuid(TEST_NS, 24);

		const mainBox = await withFixtureTenant(ORG_PERIODS_ID, async (tx) => {
			const [box] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_PERIODS_ID), eq(cashBoxes.type, "main")))
				.limit(1);
			assert.ok(box);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 500_000n })
				.where(eq(cashBoxes.id, box.id));

			await tx.insert(serviceCatalogItems).values({
				id: svcId,
				organizationId: ORG_PERIODS_ID,
				title: "Пломба композитная",
				code: "A16.07.002",
				category: "therapy",
				basePriceKopecks: 500_000n,
				priceKopecks: 500_000n,
			});
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_PERIODS_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-08-15T09:00:00.000Z"),
				endsAt: new Date("2026-08-15T10:00:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_PERIODS_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date("2026-08-15T10:00:00.000Z"),
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_PERIODS_ID,
				patientId,
				visitId,
				totalPriceKopecks: 500_000n,
				status: "paid",
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_PERIODS_ID,
				patientId,
				visitId,
				invoiceId: invId,
				serviceId: svcId,
				title: "Пломба композитная",
				quantity: "1",
				priceKopecks: 500_000n,
				unitPriceKopecks: 500_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				id: oldPaymentId,
				organizationId: ORG_PERIODS_ID,
				patientId,
				visitId,
				documentId: invId,
				invoiceId: invId,
				amountKopecks: 500_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-08-15T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(cashOperations).values({
				organizationId: ORG_PERIODS_ID,
				cashBoxId: box.id,
				operationType: "income",
				amountKopecks: 500_000n,
				balanceBeforeKopecks: 0n,
				balanceAfterKopecks: 500_000n,
				patientId,
				invoiceId: invId,
				metadata: { paymentId: oldPaymentId },
			});
			return box;
		});

		// Close 2026-08 and 2026-09 via HTTP endpoint
		for (const periodMonth of ["2026-08", "2026-09"]) {
			const closeRes = await app.inject({
				method: "POST",
				url: "/api/finance/accounting-periods/close",
				headers: {
					...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				payload: { periodMonth, notes: `Закрытие ${periodMonth}` },
			});
			assert.equal(closeRes.statusCode, 200, closeRes.body);
			assert.equal(closeRes.json().data.status, "closed");
		}

		// Backdated payment in closed 2026-09 -> 409 AccountingPeriodClosed
		const backdatedPay = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				patientId,
				amountRub: 1000,
				method: "cash",
				paidAt: "2026-09-15T10:00:00.000Z",
			},
		});
		assert.equal(backdatedPay.statusCode, 409, backdatedPay.body);
		assert.equal(backdatedPay.json().error, "AccountingPeriodClosed");

		// Backdated expense in closed 2026-09 -> 409 AccountingPeriodClosed
		const backdatedExpense = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				category: "supplies",
				amountKopecks: 50_000,
				expenseDate: "2026-09-15",
				description: "Задним числом в закрытый месяц",
			},
		});
		assert.equal(backdatedExpense.statusCode, 409, backdatedExpense.body);
		assert.equal(backdatedExpense.json().error, "AccountingPeriodClosed");

		// Backdated payroll settlement in closed 2026-09 -> 409 AccountingPeriodClosed
		const backdatedPayroll = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: "2026-09-01",
				periodEnd: "2026-09-30",
			},
		});
		assert.equal(backdatedPayroll.statusCode, 409, backdatedPayroll.body);
		assert.equal(backdatedPayroll.json().error, "AccountingPeriodClosed");

		// Cross-period refund today for closed 2026-08 payment -> succeeds in current open month & creates payroll_clawback_adjustment
		const crossRefundRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/refund",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				cashBoxId: mainBox.id,
				paymentId: oldPaymentId,
				invoiceId: invId,
				amountRub: 5000,
				method: "cash",
				reasonText: "Возврат по чеку закрытого периода",
			},
		});
		assert.equal(crossRefundRes.statusCode, 200, crossRefundRes.body);

		const nowParts = getClinicWallClockParts(new Date(), CLINIC_TZ);
		const currentPeriodMonth = `${String(nowParts.year).padStart(4, "0")}-${String(nowParts.month).padStart(2, "0")}`;
		await withFixtureTenant(ORG_PERIODS_ID, async (tx) => {
			const [refundRow] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_PERIODS_ID),
						eq(payments.parentPaymentId, oldPaymentId),
						eq(payments.status, "refunded"),
					),
				)
				.limit(1);
			assert.ok(refundRow, "Refund payment must link parentPaymentId to original payment");
			assert.equal(refundRow.invoiceId, invId);

			const [clawback] = await tx
				.select()
				.from(payrollClawbackAdjustments)
				.where(
					and(
						eq(payrollClawbackAdjustments.organizationId, ORG_PERIODS_ID),
						eq(payrollClawbackAdjustments.originalPaymentId, oldPaymentId),
					),
				)
				.limit(1);
			assert.ok(clawback, "Cross-period refund must create payroll_clawback_adjustments");
			assert.equal(clawback.sourcePeriodMonth, "2026-08");
			assert.equal(clawback.targetPeriodMonth, currentPeriodMonth);
			assert.equal(clawback.status, "pending");
			assert.equal(clawback.refundAmountKopecks, 500_000n);
			assert.equal(clawback.clawbackAmountKopecks, 150_000n); // 30% of 500 000 kop
		});

		// Reopen 2026-09 -> backdated expense now succeeds
		const reopenRes = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/reopen",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: { periodMonth: "2026-09", notes: "Переоткрытие для сверки" },
		});
		assert.equal(reopenRes.statusCode, 200, reopenRes.body);
		assert.equal(reopenRes.json().data.status, "open");

		const reopenedExpenseRes = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: {
				...makeHeaders(ORG_PERIODS_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				category: "supplies",
				amountKopecks: 50_000,
				expenseDate: "2026-09-15",
				description: "Проведено после переоткрытия периода",
			},
		});
		assert.equal(reopenedExpenseRes.statusCode, 201, reopenedExpenseRes.body);
	});

	test("3. cash_operations append-only trigger blocks UPDATE/DELETE/TRUNCATE (42501); DELETE expense & payroll reopen use storno INSERTs", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_APPEND_ONLY_ID,
			name: "Append-Only Storno Clinic",
			ownerSlot: 30,
			doctorSlot: 31,
			patientSlot: 32,
		});

		// Fund physical main cash box before creating a cash_register expense (LG-1 non-negative drawer invariant)
		await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
			const [mainBox] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, ORG_APPEND_ONLY_ID), eq(cashBoxes.type, "main")))
				.limit(1);
			assert.ok(mainBox);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 500_000n })
				.where(eq(cashBoxes.id, mainBox.id));
		});

		const createExpRes = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: {
				...makeHeaders(ORG_APPEND_ONLY_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				category: "supplies",
				amountKopecks: 120_000,
				expenseDate: formatInClinicTz(new Date(), CLINIC_TZ, "YYYY-MM-DD"),
				description: "Перчатки смотровые",
				paymentMethod: "cash_register",
			},
		});
		assert.equal(createExpRes.statusCode, 201, createExpRes.body);
		const expenseId = createExpRes.json().data.id as string;

		// Direct UPDATE, DELETE (with fixture purge GUC explicitly disabled), and TRUNCATE must fail with 42501
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
					await tx
						.update(cashOperations)
						.set({ amountKopecks: 999n })
						.where(eq(cashOperations.id, expenseId));
				});
			},
			(err) => getPgSqlState(err) === "42501",
		);

		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
					await tx.execute(sql`SELECT set_config('app.allow_fixture_cash_ops_purge', 'off', true)`);
					await tx.delete(cashOperations).where(eq(cashOperations.id, expenseId));
				});
			},
			(err) => getPgSqlState(err) === "42501",
		);

		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
					await tx.execute(sql`TRUNCATE TABLE cash_operations CASCADE`);
				});
			},
			(err) => getPgSqlState(err) === "42501",
		);

		// DELETE /api/expenses/:id inserts a reversing storno row instead of mutating/deleting
		const delExpRes = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: {
				...makeHeaders(ORG_APPEND_ONLY_ID, ownerId, "owner"),
				"Idempotency-Key": generateUuidV7(),
			},
		});
		assert.equal(delExpRes.statusCode, 200, delExpRes.body);

		const listExpRes = await app.inject({
			method: "GET",
			url: "/api/expenses",
			headers: makeHeaders(ORG_APPEND_ONLY_ID, ownerId, "owner"),
		});
		assert.equal(listExpRes.statusCode, 200, listExpRes.body);
		assert.equal(listExpRes.json().data.length, 0, "Stornoed expense must be excluded from active expenses");

		await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
			const ops = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_APPEND_ONLY_ID));
			const stornoRow = ops.find((op) => {
				const meta = (op.metadata ?? {}) as Record<string, unknown>;
				return meta.isStorno === true && meta.originalCashOperationId === expenseId;
			});
			assert.ok(stornoRow, "DELETE expense must append compensating storno cash_operation");
			assert.equal(stornoRow.operationType, "introduction");
			assert.equal(Number(stornoRow.amountKopecks), 120_000);
		});

		// Seed completed visit & payment in current month -> close payroll -> reopen payroll -> assert storno row
		const todayIso = formatInClinicTz(new Date(), CLINIC_TZ, "YYYY-MM-DD");
		const currentMonth = todayIso.slice(0, 7);
		const svcId = fixtureUuid(TEST_NS, 40);
		const apptId = fixtureUuid(TEST_NS, 41);
		const visitId = fixtureUuid(TEST_NS, 42);

		await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
			const allBoxes = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_APPEND_ONLY_ID));
			const mainBox = allBoxes.find((b) => b.type === "main");
			assert.ok(mainBox);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 1_000_000n })
				.where(eq(cashBoxes.id, mainBox.id));

			await tx.insert(serviceCatalogItems).values({
				id: svcId,
				organizationId: ORG_APPEND_ONLY_ID,
				title: "Консультация",
				code: "B01.065.001",
				category: "therapy",
				basePriceKopecks: 300_000n,
				priceKopecks: 300_000n,
			});
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_APPEND_ONLY_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date(`${todayIso}T09:00:00.000Z`),
				endsAt: new Date(`${todayIso}T10:00:00.000Z`),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_APPEND_ONLY_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date(`${todayIso}T10:00:00.000Z`),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_APPEND_ONLY_ID,
				patientId,
				visitId,
				serviceId: svcId,
				title: "Консультация",
				quantity: "1",
				priceKopecks: 300_000n,
				unitPriceKopecks: 300_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				organizationId: ORG_APPEND_ONLY_ID,
				patientId,
				visitId,
				amountKopecks: 300_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date(`${todayIso}T10:30:00.000Z`),
				clientMutationId: generateUuidV7(),
			});
		});

		const [yearStr, monthStr] = currentMonth.split("-");
		const currentMonthEndIso = new Date(Date.UTC(Number(yearStr), Number(monthStr), 0))
			.toISOString()
			.slice(0, 10);
		const currentMonthStartIso = `${currentMonth}-01`;

		const closePayrollRes = await app.inject({
			method: "POST",
			url: "/api/doctor/close-settlement-period",
			headers: {
				...makeHeaders(ORG_APPEND_ONLY_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: currentMonthStartIso,
				periodEnd: currentMonthEndIso,
				categoryPercent: 30,
				markPaid: true,
			},
		});
		assert.equal(closePayrollRes.statusCode, 200, closePayrollRes.body);
		const closePayrollBody = closePayrollRes.json();
		const statementId = closePayrollBody.statementId as string;
		assert.ok(statementId);
		const closedNetPayoutKop = Number(closePayrollBody.statement?.netPayoutKopecks ?? 0);
		assert.ok(closedNetPayoutKop > 0, closePayrollRes.body);

		const reopenPayrollRes = await app.inject({
			method: "POST",
			url: "/api/doctor/settlement-period/reopen",
			headers: {
				...makeHeaders(ORG_APPEND_ONLY_ID, ownerId, "owner"),
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				doctorId,
				periodStart: currentMonthStartIso,
				periodEnd: currentMonthEndIso,
			},
		});
		assert.equal(reopenPayrollRes.statusCode, 200, reopenPayrollRes.body);

		await withFixtureTenant(ORG_APPEND_ONLY_ID, async (tx) => {
			const ops = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_APPEND_ONLY_ID))
				.orderBy(desc(cashOperations.createdAt));
			const payrollStorno = ops.find((op) => {
				const meta = (op.metadata ?? {}) as Record<string, unknown>;
				return (
					meta.isStorno === true &&
					meta.category === "payroll_storno" &&
					meta.annulledReason === "reopen_settlement_period"
				);
			});
			assert.ok(payrollStorno, "Payroll reopen must insert compensating storno cash_operation");
			assert.equal(payrollStorno.operationType, "introduction");
			assert.equal(Number(payrollStorno.amountKopecks), closedNetPayoutKop);
		});
	});

	test("4. DDL 0309 FK constraints + fiscal_receipt_queue UNIQUE + F9-B timeseries[] & LedgerIntegrityReconciler", async () => {
		const { ownerId, doctorId, patientId } = await seedClinicCore({
			orgId: ORG_FK_SERIES_ID,
			name: "FK & Timeseries Clinic",
			ownerSlot: 50,
			doctorSlot: 51,
			patientSlot: 52,
		});

		const invId = fixtureUuid(TEST_NS, 60);
		const contractId = fixtureUuid(TEST_NS, 61);
		const basePayId = fixtureUuid(TEST_NS, 62);
		const svcId = fixtureUuid(TEST_NS, 63);
		const apptId = fixtureUuid(TEST_NS, 64);
		const visitId = fixtureUuid(TEST_NS, 65);
		const todayIso = formatInClinicTz(new Date(), CLINIC_TZ, "YYYY-MM-DD");

		await withFixtureTenant(ORG_FK_SERIES_ID, async (tx) => {
			const allBoxes = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_FK_SERIES_ID));
			const mainBox = allBoxes.find((b) => b.type === "main");
			assert.ok(mainBox);

			await tx.insert(serviceCatalogItems).values({
				id: svcId,
				organizationId: ORG_FK_SERIES_ID,
				title: "Терапия B3-B",
				code: "A16.07.002.1",
				category: "therapy",
				basePriceKopecks: 200_000n,
				priceKopecks: 200_000n,
			});
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date(`${todayIso}T09:00:00.000Z`),
				endsAt: new Date(`${todayIso}T10:00:00.000Z`),
				status: "completed",
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date(`${todayIso}T10:00:00.000Z`),
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				visitId,
				serviceId: svcId,
				title: "Терапия B3-B",
				quantity: "1",
				priceKopecks: 200_000n,
				unitPriceKopecks: 200_000n,
				status: "completed",
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				visitId,
				totalPriceKopecks: 200_000n,
				status: "paid",
			});
			await tx.insert(installmentContracts).values({
				id: contractId,
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				invoiceId: invId,
				contractNumber: "РАССР-B3B-001",
				totalAmountKopecks: 200_000n,
				remainingAmountKopecks: 0n,
				monthsCount: 2,
				status: "completed",
			});
			await tx.insert(payments).values({
				id: basePayId,
				organizationId: ORG_FK_SERIES_ID,
				patientId,
				visitId,
				documentId: invId,
				invoiceId: invId,
				installmentContractId: contractId,
				amountKopecks: 200_000n,
				method: "cash",
				status: "paid",
				fiscalReceiptNumber: "ФД-B3B-1",
				paidAt: new Date(`${todayIso}T10:15:00.000Z`),
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(cashOperations).values({
				organizationId: ORG_FK_SERIES_ID,
				cashBoxId: mainBox.id,
				operationType: "income",
				amountKopecks: 200_000n,
				balanceBeforeKopecks: 0n,
				balanceAfterKopecks: 200_000n,
				patientId,
				invoiceId: invId,
				metadata: { paymentId: basePayId },
			});
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 200_000n })
				.where(eq(cashBoxes.id, mainBox.id));
		});

		// FK check: bogus parent_payment_id rejected with 23503
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_FK_SERIES_ID, async (tx) => {
					await tx.insert(payments).values({
						organizationId: ORG_FK_SERIES_ID,
						patientId,
						parentPaymentId: fixtureUuid(TEST_NS, 999),
						amountKopecks: 1000n,
						method: "cash",
						status: "paid",
						clientMutationId: generateUuidV7(),
					});
				});
			},
			(err) => getPgSqlState(err) === "23503",
		);

		// UNIQUE(organization_id, client_mutation_id) on fiscal_receipt_queue rejected with 23505
		const dupMutId = generateUuidV7();
		await withFixtureTenant(ORG_FK_SERIES_ID, async (tx) => {
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_FK_SERIES_ID,
				paymentId: basePayId,
				clientMutationId: dupMutId,
				receiptType: "income",
				status: "printed",
				payloadJson: { totalKopecks: 200_000 },
			});
		});
		await assert.rejects(
			async () => {
				await withFixtureTenant(ORG_FK_SERIES_ID, async (tx) => {
					await tx.insert(fiscalReceiptQueue).values({
						organizationId: ORG_FK_SERIES_ID,
						paymentId: basePayId,
						clientMutationId: dupMutId,
						receiptType: "income",
						status: "pending_print",
						payloadJson: { totalKopecks: 200_000 },
					});
				});
			},
			(err) => getPgSqlState(err) === "23505",
		);

		// Verify LedgerIntegrityReconciler (including Checks 6 & 7) returns clean
		const integrity = await reconcileOrganizationLedgerIntegrity(ORG_FK_SERIES_ID);
		assert.equal(integrity.ok, true, JSON.stringify(integrity.discrepancies));
		assert.deepEqual(integrity.discrepancies, []);

		// F9-B: /api/v1/manager/reports/financial timeseries[]
		const mgrRes = await app.inject({
			method: "GET",
			url: `/api/v1/manager/reports/financial?period=custom&from=${todayIso}&to=${todayIso}&granularity=day`,
			headers: makeHeaders(ORG_FK_SERIES_ID, ownerId, "owner"),
		});
		assert.equal(mgrRes.statusCode, 200, mgrRes.body);
		const mgrData = mgrRes.json().data;
		assert.ok(Array.isArray(mgrData.timeseries) && mgrData.timeseries.length === 1);
		assert.equal(mgrData.timeseries[0].revenueKopecks, 200_000);
		assert.equal(typeof mgrData.timeseries[0].previousPeriodKopecks, "number");

		// F9-B: /api/reports/pnl timeseries[]
		const pnlRes = await app.inject({
			method: "GET",
			url: `/api/reports/pnl?from=${todayIso}&to=${todayIso}&granularity=day`,
			headers: makeHeaders(ORG_FK_SERIES_ID, ownerId, "owner"),
		});
		assert.equal(pnlRes.statusCode, 200, pnlRes.body);
		const pnlData = pnlRes.json().data;
		assert.ok(Array.isArray(pnlData.timeseries) && pnlData.timeseries.length === 1);
		assert.equal(pnlData.timeseries[0].revenueKopecks, 200_000);
		assert.equal(typeof pnlData.timeseries[0].previousPeriodKopecks, "number");

		// F9-B: /api/doctor/my-earnings?range=30d timeseries[]
		const earningsRes = await app.inject({
			method: "GET",
			url: "/api/doctor/my-earnings?range=30d",
			headers: makeHeaders(ORG_FK_SERIES_ID, doctorId, "doctor"),
		});
		assert.equal(earningsRes.statusCode, 200, earningsRes.body);
		const earningsBody = earningsRes.json();
		assert.ok(Array.isArray(earningsBody.timeseries) && earningsBody.timeseries.length >= 30);
		const todayPoint = earningsBody.timeseries.find((pt: { date: string }) => pt.date === todayIso);
		assert.ok(todayPoint);
		assert.equal(todayPoint.grossRevenueKopecks, 200_000);
		assert.equal(todayPoint.doctorEarnedKopecks, 60_000);
		assert.equal(todayPoint.appointmentsCount, 1);
	});
});
