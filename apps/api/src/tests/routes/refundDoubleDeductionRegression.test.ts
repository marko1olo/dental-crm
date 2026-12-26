/**
 * refundDoubleDeductionRegression.test.ts — PG18 Integration Tests for Double-Entry Refund Accounting.
 *
 * Verifies ZERO double deduction and ZERO phantom revenue across ALL 4 in-place refund shapes:
 *   1. Document refund via `applyPaymentRefundSettlementsInDb` (sets `refundedInPlace: true`, strips on restore)
 *   2. Legacy unpaired document refund (no `refundedInPlace`, WITH issued `payment_refund_correction_request` doc)
 *   3. Paired cashbox/acquiring refund (`refundedInPlace: true` original + negative counter-entry via `parentPaymentId`)
 *   4. Legacy paired refund (no `refundedInPlace`, WITH negative counter-entry via `[ref:<id>]` note tag)
 *
 * Checked consistently across `revenueTimeline`, `doctorPerformance`, `financialExecutiveSummary`,
 * `calculateDoctorProfitability`, `receivables`, `buildFinancialTimeseries`, `getNetworkConsolidatedPnlInTx`,
 * and `fetchDoctorPayrollDataset`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import {
	hasIssuedRefundDocumentSql,
	hasPairedRefundCounterEntrySql,
} from "../../db/paymentRefundSql.js";
import { applyPaymentRefundSettlementsInDb } from "../../db/billing/refundSettlements.js";
import { withSuperuserBypass } from "../../db/rls.js";
import {
	appointments,
	clinics,
	generatedDocuments,
	organizations,
	patients,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { getNetworkConsolidatedPnlInTx } from "../../services/network/networkConsolidatedPnlService.js";
import { receivables } from "../../services/reports/managerReports/debtReports.js";
import { doctorPerformance } from "../../services/reports/managerReports/doctorReports.js";
import { financialExecutiveSummary } from "../../services/reports/managerReports/financialExecutiveReports.js";
import { buildFinancialTimeseries } from "../../services/reports/managerReports/financialTimeseriesBuilder.js";
import { revenueTimeline } from "../../services/reports/managerReports/revenueReports.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = "refundDoubleDed";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const DOC_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const APPT_ID = fixtureUuid(NS, 5);
const VISIT_ID = fixtureUuid(NS, 6);
const PAY1_ID = fixtureUuid(NS, 11);
const PAY2_ID = fixtureUuid(NS, 12);
const PAY3_ID = fixtureUuid(NS, 13);
const REFUND_ROW_ID = fixtureUuid(NS, 14);
const REFUND_DOC_ID = fixtureUuid(NS, 15);

const BASE_TIME = new Date("2026-07-15T12:00:00.000Z");
const PERIOD_FROM = new Date("2026-07-01T00:00:00.000Z");
const PERIOD_TO = new Date("2026-07-31T23:59:59.999Z");

async function resetFixtures(): Promise<void> {
	await withSuperuserBypass(async (tx) => {
		await tx.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, ORG_ID));
		await tx.delete(payments).where(eq(payments.organizationId, ORG_ID));
		await tx.delete(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID));
		await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
		await tx.delete(appointments).where(eq(appointments.organizationId, ORG_ID));
		await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
		await tx.delete(clinics).where(eq(clinics.organizationId, ORG_ID));
		await tx.delete(users).where(eq(users.organizationId, ORG_ID));
		await tx.delete(organizations).where(eq(organizations.id, ORG_ID));

		await tx.insert(organizations).values({ id: ORG_ID, name: "Refund Double-Deduction Test" });
		await tx.insert(clinics).values({
			id: CLINIC_ID,
			organizationId: ORG_ID,
			name: "Филиал Тест",
			timezone: "Europe/Moscow",
		});
		await tx.insert(users).values({
			id: DOC_ID,
			organizationId: ORG_ID,
			email: `doc-ref-dd-${Date.now()}@clinic.local`,
			passwordHash: "hash",
			fullName: "Врач Тестов",
			role: "doctor",
			isActive: true,
		});
		await tx.insert(patients).values({
			id: PATIENT_ID,
			organizationId: ORG_ID,
			fullName: "Пациент Двойной Записи",
			phone: "+79001119988",
			createdAt: PERIOD_FROM,
		});
		await tx.insert(appointments).values({
			id: APPT_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			doctorUserId: DOC_ID,
			startsAt: new Date("2026-07-15T10:00:00.000Z"),
			endsAt: new Date("2026-07-15T11:00:00.000Z"),
			status: "completed",
		});
		await tx.insert(visits).values({
			id: VISIT_ID,
			organizationId: ORG_ID,
			appointmentId: APPT_ID,
			patientId: PATIENT_ID,
			status: "signed",
			createdAt: BASE_TIME,
		});
		// Total billed: 3 491.49 ₽ (349 149 kopecks)
		await tx.insert(treatmentItems).values({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			visitId: VISIT_ID,
			title: "Лечение кариеса",
			quantity: "1",
			unitPriceKopecks: 349149n,
			priceKopecks: 349149n,
			status: "completed",
		});
		// Three paid payments: 1000.00 + 2491.49 + 500.00 = 3991.49 ₽ (500.00 ₽ overpayment)
		await tx.insert(payments).values([
			{
				id: PAY1_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				amountKopecks: 100000n,
				method: "card",
				status: "paid",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
			},
			{
				id: PAY2_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				amountKopecks: 249149n,
				method: "card",
				status: "paid",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
			},
			{
				id: PAY3_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				amountKopecks: 50000n,
				method: "cash",
				status: "paid",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
			},
		]);
	});
}

async function assertAllReportsMatch(
	expectedKopecks: number,
	expectedDebtRub: number,
	expectedPayrollClawbackKop: number,
	label: string,
): Promise<void> {
	const scope = {
		organizationId: ORG_ID,
		from: PERIOD_FROM,
		to: PERIOD_TO,
		timeZone: "Europe/Moscow",
	};

	const [rev, docRep, exec, prof, debt, ts, netPnl, payrollData] = await Promise.all([
		revenueTimeline(scope, "day"),
		doctorPerformance(scope),
		financialExecutiveSummary(scope),
		calculateDoctorProfitability(ORG_ID, PERIOD_FROM),
		receivables(ORG_ID),
		withFixtureTenant(ORG_ID, (tx) =>
			buildFinancialTimeseries(tx, {
				organizationId: ORG_ID,
				from: PERIOD_FROM,
				to: PERIOD_TO,
				timeZone: "Europe/Moscow",
				granularity: "month",
			}),
		),
		withFixtureTenant(ORG_ID, (tx) =>
			getNetworkConsolidatedPnlInTx(tx, {
				organizationId: ORG_ID,
				query: {
					from: "2026-07-01",
					to: "2026-07-31",
					hqTimezone: "Europe/Moscow",
				},
			}),
		),
		fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_ID,
			fromStr: "2026-07-01",
			toStr: "2026-07-31",
			fromDate: PERIOD_FROM,
			toDate: PERIOD_TO,
		}),
	]);

	assert.equal(rev.totalKopecks, expectedKopecks, `${label}: revenueTimeline.totalKopecks`);
	assert.equal(docRep.rows[0]?.revenueKopecks ?? 0, expectedKopecks, `${label}: doctorPerformance.revenueKopecks`);
	assert.equal(exec.totalRevenueKopecks, expectedKopecks, `${label}: financialExecutiveSummary.totalRevenueKopecks`);
	assert.equal(prof[0]?.revenueKopecks ?? 0, expectedKopecks, `${label}: doctorProfitability.revenueKopecks`);
	assert.equal(debt.totalDebtRub, expectedDebtRub, `${label}: receivables.totalDebtRub`);
	assert.equal(debt.totalPrepaidRub, expectedKopecks === 399149 ? 500 : 0, `${label}: receivables.totalPrepaidRub`);
	assert.equal(
		ts.timeseries.reduce((sum, pt) => sum + pt.revenueKopecks, 0),
		expectedKopecks,
		`${label}: buildFinancialTimeseries net revenue`,
	);
	assert.equal(netPnl.totals.netRevenueKopecks, expectedKopecks, `${label}: networkConsolidatedPnl.netRevenueKopecks`);
	const totalClawback = payrollData.refundDeductions.reduce((s, r) => s + r.refundedGrossKop, 0);
	assert.equal(totalClawback, expectedPayrollClawbackKop, `${label}: payroll refund clawback`);
}

describe("Double-entry refund accounting regression (no double deduction / no phantom revenue)", () => {
	let dbAvailable = true;

	before(async () => {
		try {
			await resetFixtures();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				return;
			}
			throw err;
		}
	});

	after(async () => {
		if (dbAvailable) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
		await endPool();
	});

	it("1. applyPaymentRefundSettlementsInDb sets refundedInPlace=true on refund and clears it on restore", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		const settled = await withFixtureTenant(ORG_ID, (tx) =>
			applyPaymentRefundSettlementsInDb(
				ORG_ID,
				[{ paymentId: PAY3_ID, fullyRefunded: true }],
				tx,
			),
		);
		assert.deepEqual(settled.refunded, [PAY3_ID]);

		const [afterRefund] = await withSuperuserBypass((tx) =>
			tx.select().from(payments).where(eq(payments.id, PAY3_ID)),
		);
		assert.equal(afterRefund?.status, "refunded");
		assert.equal(afterRefund?.fiscalReceipt?.refundedInPlace, true);

		await assertAllReportsMatch(349149, 0, 0, "doc_refund_with_flag");

		const payrollAfter = await fetchDoctorPayrollDataset({
			orgId: ORG_ID,
			resolvedDocId: DOC_ID,
			fromStr: "2026-07-01",
			toStr: "2026-07-31",
			fromDate: PERIOD_FROM,
			toDate: PERIOD_TO,
		});
		assert.equal(payrollAfter.refundDeductions.length, 0, "unpaired in-place doc refund must not double-clawback");

		// Restore (voided refund doc) -> clears refundedInPlace and returns to 3991.49 ₽
		const restored = await withFixtureTenant(ORG_ID, (tx) =>
			applyPaymentRefundSettlementsInDb(
				ORG_ID,
				[{ paymentId: PAY3_ID, fullyRefunded: false }],
				tx,
			),
		);
		assert.deepEqual(restored.restored, [PAY3_ID]);

		const [afterRestore] = await withSuperuserBypass((tx) =>
			tx.select().from(payments).where(eq(payments.id, PAY3_ID)),
		);
		assert.equal(afterRestore?.status, "paid");
		assert.equal(afterRestore?.fiscalReceipt?.refundedInPlace ?? null, null);

		await assertAllReportsMatch(399149, 0, 0, "restored_after_void");
	});

	it("2. Legacy unpaired doc refund (no refundedInPlace flag, issued refund doc exists) does not double-deduct", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		await withSuperuserBypass(async (tx) => {
			await tx
				.update(payments)
				.set({ status: "refunded", fiscalReceipt: null })
				.where(eq(payments.id, PAY3_ID));
			await tx.insert(generatedDocuments).values({
				id: REFUND_DOC_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				kind: "payment_refund_correction_request",
				title: "Legacy возврат",
				status: "issued",
				payloadJson: JSON.stringify({
					paymentRefundCorrection: {
						selectedPaymentIds: [PAY3_ID],
						amountRub: 500,
					},
				}),
			});
		});

		await assertAllReportsMatch(349149, 0, 0, "legacy_unpaired_doc_refund");
	});

	it("3. Paired cashbox refund (refundedInPlace=true original + negative counter-entry) nets to 3491.49 ₽ and 0 ₽ debt", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		await withSuperuserBypass(async (tx) => {
			await tx
				.update(payments)
				.set({ status: "refunded", fiscalReceipt: { refundedInPlace: true } })
				.where(eq(payments.id, PAY3_ID));
			await tx.insert(payments).values({
				id: REFUND_ROW_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				parentPaymentId: PAY3_ID,
				amountKopecks: -50000n,
				method: "cash",
				status: "refunded",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
				fiscalReceipt: { operationType: "income_return" },
				note: `Возврат [ref:${PAY3_ID}]`,
			});
		});

		await assertAllReportsMatch(349149, 0, 50000, "paired_cashbox_refund");
	});

	it("4. Legacy paired refund (no refundedInPlace flag, negative counter-entry via [ref:<id>]) nets to 3491.49 ₽ and 0 ₽ debt", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		await withSuperuserBypass(async (tx) => {
			await tx
				.update(payments)
				.set({ status: "refunded", fiscalReceipt: null })
				.where(eq(payments.id, PAY3_ID));
			await tx.insert(payments).values({
				id: REFUND_ROW_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				parentPaymentId: null,
				amountKopecks: -50000n,
				method: "cash",
				status: "refunded",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
				fiscalReceipt: { operationType: "income_return" },
				note: `Старый возврат [ref:${PAY3_ID}]`,
			});
		});

		await assertAllReportsMatch(349149, 0, 50000, "legacy_paired_ref_tag_refund");
	});

	it("5. Partial counter-entry refund (1000.00 paid + -300.00 refund) nets to 700.00 ₽ across all reports", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		await withSuperuserBypass(async (tx) => {
			await tx.delete(payments).where(eq(payments.organizationId, ORG_ID));
			await tx.delete(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID));
			await tx.insert(treatmentItems).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				title: "Частичный возврат тест",
				quantity: "1",
				unitPriceKopecks: 70000n,
				priceKopecks: 70000n,
				status: "completed",
			});
			await tx.insert(payments).values([
				{
					id: PAY1_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					amountKopecks: 100000n,
					method: "card",
					status: "paid",
					paidAt: BASE_TIME,
					updatedAt: BASE_TIME,
					createdAt: BASE_TIME,
				},
				{
					id: REFUND_ROW_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					parentPaymentId: PAY1_ID,
					amountKopecks: -30000n,
					method: "card",
					status: "refunded",
					paidAt: BASE_TIME,
					updatedAt: BASE_TIME,
					createdAt: BASE_TIME,
					fiscalReceipt: { operationType: "income_return" },
					note: `Частичный возврат [ref:${PAY1_ID}]`,
				},
			]);
		});

		await assertAllReportsMatch(70000, 0, 30000, "partial_counter_entry_refund");
	});

	it("6. hasPairedRefundCounterEntrySql and hasIssuedRefundDocumentSql qualify outer columns directly in single-table SELECT", async () => {
		assert.equal(dbAvailable, true, "PG18 database must be running for refund regression tests");
		await resetFixtures();

		await withSuperuserBypass(async (tx) => {
			await tx
				.update(payments)
				.set({ status: "refunded", fiscalReceipt: null })
				.where(eq(payments.id, PAY3_ID));
			await tx.insert(payments).values({
				id: REFUND_ROW_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				parentPaymentId: PAY3_ID,
				amountKopecks: -50000n,
				method: "cash",
				status: "refunded",
				paidAt: BASE_TIME,
				updatedAt: BASE_TIME,
				createdAt: BASE_TIME,
				fiscalReceipt: { operationType: "income_return" },
				note: `Сторно [ref:${PAY3_ID}]`,
			});
			await tx.insert(generatedDocuments).values({
				id: REFUND_DOC_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				kind: "payment_refund_correction_request",
				title: "Заявление на возврат",
				status: "issued",
				payloadJson: JSON.stringify({ selectedPaymentIds: [PAY2_ID] }),
			});
		});

		const rows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({
					id: payments.id,
					hasPaired: hasPairedRefundCounterEntrySql(),
					hasIssuedDoc: hasIssuedRefundDocumentSql(),
				})
				.from(payments)
				.where(eq(payments.organizationId, ORG_ID)),
		);
		const byId = new Map(rows.map((r) => [r.id, r]));
		assert.equal(byId.get(PAY3_ID)?.hasPaired, true, "PAY3 paired counter-entry must be detected in direct single-table SELECT");
		assert.equal(byId.get(PAY1_ID)?.hasPaired, false, "PAY1 has no counter-entry");
		assert.equal(byId.get(PAY2_ID)?.hasIssuedDoc, true, "PAY2 issued refund doc must be detected in direct single-table SELECT");
		assert.equal(byId.get(PAY1_ID)?.hasIssuedDoc, false, "PAY1 has no issued refund doc");
	});
});
