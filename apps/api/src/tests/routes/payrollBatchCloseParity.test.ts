/**
 * PR #819: Batch payroll dataset query parity vs single-doctor path (live PostgreSQL 18).
 *
 * Proves exact 1:1 kopeck parity between:
 * - `fetchDoctorPayrollDataset` + `resolveDoctorCommissionContext` (per-doctor)
 * - `fetchDoctorPayrollDatasetBatch` + `buildDoctorCommissionContextFromRows` (batch)
 * Covers:
 * - P0 `salaryPriceKop × qty` scaling (`quantity = 4`)
 * - All 3 IDENT discount models (`gross_before_discount`, `net_proportional_discount`, `net_doctor_bears_discount`)
 * - `priorDebtCarryOverKop` from finalized prior-period statement (`negativeCarryOverKopecks`)
 * - `LEFT JOIN visits` payments with `payments.visitId = null` via BOTH `documentId` AND `invoiceId`
 * - Paired refund counter-entry guard (no double-deduction)
 * - Orphan visit (`visits.appointmentId = null`) anchored via `treatment_plans.doctor_id`
 * - O(1) SQL query count vs O(N) per-doctor loop
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { calculateDoctorPeriodPayroll, type IdentSalaryModel } from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import {
	assertPayrollBatchWithinCap,
	buildDoctorCommissionContextFromRows,
	fetchDoctorPayrollDatasetBatch,
	PayrollDatasetTooLargeError,
} from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	type DoctorCommissionResolutionContext,
	type DoctorPayrollDatasetResult,
	resolveDoctorCommissionContext,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NAMESPACE = "payrollBatchCloseParityPR819";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const DOC_A_ID = fixtureUuid(NAMESPACE, 10);
const DOC_B_ID = fixtureUuid(NAMESPACE, 11);
const PATIENT_ID = fixtureUuid(NAMESPACE, 20);
const SVC_QTY_ID = fixtureUuid(NAMESPACE, 30);
const SVC_ORTHO_ID = fixtureUuid(NAMESPACE, 31);
const APPT_A_ID = fixtureUuid(NAMESPACE, 40);
const VISIT_A_ID = fixtureUuid(NAMESPACE, 50);
const VISIT_B_ORPHAN_ID = fixtureUuid(NAMESPACE, 51);
const PLAN_A_ID = fixtureUuid(NAMESPACE, 60);
const PLAN_B_ID = fixtureUuid(NAMESPACE, 61);
const INVOICE_A_ID = fixtureUuid(NAMESPACE, 70);
const INVOICE_B_ID = fixtureUuid(NAMESPACE, 71);
const PAY_A_ID = fixtureUuid(NAMESPACE, 80);
const PAY_A_REFUND_ID = fixtureUuid(NAMESPACE, 81);
const PAY_A_PAIR_ORIG_ID = fixtureUuid(NAMESPACE, 82);
const PAY_A_PAIR_COUNTER_ID = fixtureUuid(NAMESPACE, 83);
const PAY_B_ID = fixtureUuid(NAMESPACE, 84);

function countSelectQueries(tx: TenantDb): { proxy: TenantDb; getCount: () => number } {
	let count = 0;
	const proxy = new Proxy(tx, {
		get(target, prop, receiver) {
			if (prop === "select") {
				count += 1;
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	return { proxy, getCount: () => count };
}

describe("PR #819: payroll batch close parity & N+1 elimination (PostgreSQL 18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника паритета ЗП",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал ЗП",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: DOC_A_ID,
					organizationId: ORG_ID,
					fullName: "Врач Альфа",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				},
				{
					id: DOC_B_ID,
					organizationId: ORG_ID,
					fullName: "Врач Бета",
					role: "doctor",
					specialties: ["orthopedics"],
					isActive: true,
				},
			]);
			await tx.insert(doctorCommissions).values([
				{
					organizationId: ORG_ID,
					userId: DOC_A_ID,
					doctorId: DOC_A_ID,
					serviceCategory: null,
					commissionPercent: "35.00",
					commissionPct: "35.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					userId: DOC_A_ID,
					doctorId: DOC_A_ID,
					serviceCategory: "orthopedics",
					commissionPercent: "25.00",
					commissionPct: "25.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					userId: DOC_B_ID,
					doctorId: DOC_B_ID,
					serviceCategory: null,
					commissionPercent: "40.00",
					commissionPct: "40.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Паритетов",
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_QTY_ID,
					organizationId: ORG_ID,
					code: "SVC-QTY-4",
					title: "Пломба по количеству",
					category: "therapy",
					specialty: "therapist",
					priceKopecks: 250000n,
					basePriceKopecks: 250000n,
					salaryPriceKopecks: 150000n,
				},
				{
					id: SVC_ORTHO_ID,
					organizationId: ORG_ID,
					code: "SVC-ORPHAN-ORTHO",
					title: "Вкладка керамическая",
					category: "prosthetics",
					specialty: "orthopedist",
					priceKopecks: 1200000n,
					basePriceKopecks: 1200000n,
					salaryPriceKopecks: 800000n,
				},
			]);

			// Prior closed statement for DOC_A carrying over 75 000 kopecks debt
			await tx.insert(doctorPayrollStatements).values({
				organizationId: ORG_ID,
				doctorId: DOC_A_ID,
				period: "2026-08",
				netPayoutKopecks: -75000n,
				negativeCarryOverKopecks: 75000n,
				isFinalized: true,
			});

			// DOC_A: appointment in September, quantity=4 (salaryPriceKop = 150000 × 4 = 600000)
			await tx.insert(appointments).values({
				id: APPT_A_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOC_A_ID,
				startsAt: new Date("2026-09-10T10:00:00Z"),
				endsAt: new Date("2026-09-10T11:00:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values([
				{
					id: VISIT_A_ID,
					organizationId: ORG_ID,
					appointmentId: APPT_A_ID,
					patientId: PATIENT_ID,
					status: "signed",
					signedAt: new Date("2026-09-10T10:50:00Z"),
				},
				// DOC_B: orphan visit (appointmentId = null) anchored via treatmentPlans.doctorId
				{
					id: VISIT_B_ORPHAN_ID,
					organizationId: ORG_ID,
					appointmentId: null,
					patientId: PATIENT_ID,
					status: "signed",
					signedAt: new Date("2026-09-12T12:00:00Z"),
				},
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOC_A_ID,
					name: "План Альфа",
				},
				{
					id: PLAN_B_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOC_B_ID,
					name: "План Бета",
				},
			]);
			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_A_ID,
					treatmentPlanId: PLAN_A_ID,
					serviceId: SVC_QTY_ID,
					title: "Пломба по количеству",
					quantity: "4",
					unitPriceKopecks: 250000n,
					discountKopecks: 100000n,
					priceKopecks: 900000n,
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_B_ORPHAN_ID,
					treatmentPlanId: PLAN_B_ID,
					serviceId: SVC_ORTHO_ID,
					title: "Вкладка керамическая",
					quantity: "1",
					unitPriceKopecks: 1200000n,
					discountKopecks: 0n,
					priceKopecks: 1200000n,
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_A_ID,
					treatmentPlanId: PLAN_A_ID,
					totalPriceKopecks: 900000n,
					status: "paid",
				},
				{
					id: INVOICE_B_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: VISIT_B_ORPHAN_ID,
					treatmentPlanId: PLAN_B_ID,
					totalPriceKopecks: 1200000n,
					status: "paid",
				},
			]);

			// Payment via documentId (visitId = null) + explicit refund + paired refund guard test
			await tx.insert(payments).values([
				{
					id: PAY_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: null,
					documentId: INVOICE_A_ID,
					amountKopecks: 900000n,
					status: "paid",
					paidAt: new Date("2026-09-10T11:05:00Z"),
					fiscalReceiptNumber: "RCP-A-1",
				},
				{
					id: PAY_A_REFUND_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: null,
					documentId: INVOICE_A_ID,
					amountKopecks: 100000n,
					status: "refunded",
					paidAt: new Date("2026-09-15T10:00:00Z"),
					updatedAt: new Date("2026-09-15T10:00:00Z"),
					fiscalReceiptNumber: "RCP-A-REF-1",
					note: "Частичный возврат",
				},
				// Original row with paired counter entry: counter entry is counted once, original MUST NOT double-count
				{
					id: PAY_A_PAIR_ORIG_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: null,
					documentId: INVOICE_A_ID,
					amountKopecks: 50000n,
					status: "refunded",
					paidAt: new Date("2026-09-16T09:00:00Z"),
					updatedAt: new Date("2026-09-16T09:00:00Z"),
					note: "Исходный чек (пара)",
				},
				{
					id: PAY_A_PAIR_COUNTER_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: null,
					documentId: INVOICE_A_ID,
					parentPaymentId: PAY_A_PAIR_ORIG_ID,
					amountKopecks: -50000n,
					status: "paid",
					paidAt: new Date("2026-09-16T09:05:00Z"),
					updatedAt: new Date("2026-09-16T09:05:00Z"),
					note: "Сторно возврата (пара)",
				},
				// DOC_B payment linked strictly via invoiceId (visitId = null, documentId = null)
				{
					id: PAY_B_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					visitId: null,
					documentId: null,
					invoiceId: INVOICE_B_ID,
					amountKopecks: 1200000n,
					status: "paid",
					paidAt: new Date("2026-09-12T12:10:00Z"),
					fiscalReceiptNumber: "RCP-B-1",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("batch dataset и commission context 1:1 совпадают с single-doctor по всем копейкам, qty×4, 3 моделям скидки и O(1) SQL", async () => {
		const fromStr = "2026-09-01";
		const toStr = "2026-09-30";
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(fromStr, toStr, "Europe/Moscow");

		await withFixtureTenant(ORG_ID, async (tx) => {
			const batchCounter = countSelectQueries(tx);
			const emptyBatch = await fetchDoctorPayrollDatasetBatch({
				orgId: ORG_ID,
				doctorIds: [],
				fromStr,
				toStr,
				fromDate,
				toDate,
				tx: batchCounter.proxy,
			});
			assert.equal(emptyBatch.byDoctor.size, 0);
			assert.equal(batchCounter.getCount(), 0, "Empty doctorIds must return immediately with 0 SQL queries");

			assert.doesNotThrow(() => assertPayrollBatchWithinCap([1, 2], "payments", 2));
			assert.throws(
				() => assertPayrollBatchWithinCap([1, 2, 3], "payments", 2),
				(err: unknown) =>
					err instanceof PayrollDatasetTooLargeError &&
					err.statusCode === 422 &&
					err.code === "PayrollDatasetTooLarge" &&
					err.tableLabel === "payments" &&
					err.limit === 2,
			);

			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId: ORG_ID,
				doctorIds: [DOC_A_ID, "", DOC_B_ID, DOC_A_ID],
				fromStr,
				toStr,
				fromDate,
				toDate,
				tx: batchCounter.proxy,
			});
			const batchSelects = batchCounter.getCount();

			const singleCounter = countSelectQueries(tx);
			const singleEntries: Array<{
				docId: string;
				ds: DoctorPayrollDatasetResult;
				commCtx: DoctorCommissionResolutionContext;
			}> = [];
			for (const docId of [DOC_A_ID, DOC_B_ID]) {
				const ds = await fetchDoctorPayrollDataset({
					orgId: ORG_ID,
					resolvedDocId: docId,
					fromStr,
					toStr,
					fromDate,
					toDate,
					tx: singleCounter.proxy,
				});
				const commCtx = await resolveDoctorCommissionContext(singleCounter.proxy, ORG_ID, docId);
				singleEntries.push({ docId, ds, commCtx });
			}
			const singleSelects = singleCounter.getCount();

			assert.ok(
				batchSelects < singleSelects,
				`Expected batch selects (${batchSelects}) < single loop selects (${singleSelects})`,
			);

			const discountModels: IdentSalaryModel[] = [
				"gross_before_discount",
				"net_proportional_discount",
				"net_doctor_bears_discount",
			];

			for (const { docId, ds: singleDs, commCtx: singleComm } of singleEntries) {
				const batchDs = batch.byDoctor.get(docId);
				assert.ok(batchDs, `Missing batch dataset for ${docId}`);
				const batchComm = buildDoctorCommissionContextFromRows({
					commissionRows: batch.commissionRows,
					pricelistRows: batch.pricelistRules,
					resolvedDocId: docId,
				});

				assert.deepEqual(batchDs, singleDs, `Dataset mismatch for doctor ${docId}`);
				assert.equal(batchComm.basePercent, singleComm.basePercent);
				assert.equal(batchComm.rateConfigured, singleComm.rateConfigured);
				assert.deepEqual(batchComm.categoryRatesMap, singleComm.categoryRatesMap);

				for (const identSalaryModel of discountModels) {
					const singleEnriched = singleDs.completedServices.map((cs) => ({
						...cs,
						customCommissionPercent: singleComm.resolveServiceCommissionPercent(
							cs.category,
							cs.serviceNameRu,
							cs.serviceCode,
						),
					}));
					const batchEnriched = batchDs.completedServices.map((cs) => ({
						...cs,
						customCommissionPercent: batchComm.resolveServiceCommissionPercent(
							cs.category,
							cs.serviceNameRu,
							cs.serviceCode,
						),
					}));

					const singleCalc = calculateDoctorPeriodPayroll({
						doctorId: docId,
						doctorName: docId === DOC_A_ID ? "Врач Альфа" : "Врач Бета",
						specialtyId: "therapy",
						periodStartIso: fromStr,
						periodEndIso: toStr,
						services: singleEnriched,
						customBasePercentage: singleComm.basePercent,
						categoryRates: singleComm.categoryRatesMap,
						payoutModel: "percentage",
						chairRentalKop: 0,
						advancePayoutKop: 0,
						taxRegime: "employee",
						refundDeductions: singleDs.refundDeductions,
						unallocatedLabKop: singleDs.unallocatedLabKop,
						identSalaryModel,
						priorDebtCarryOverKop: singleDs.priorDebtCarryOverKop,
					});
					const batchCalc = calculateDoctorPeriodPayroll({
						doctorId: docId,
						doctorName: docId === DOC_A_ID ? "Врач Альфа" : "Врач Бета",
						specialtyId: "therapy",
						periodStartIso: fromStr,
						periodEndIso: toStr,
						services: batchEnriched,
						customBasePercentage: batchComm.basePercent,
						categoryRates: batchComm.categoryRatesMap,
						payoutModel: "percentage",
						chairRentalKop: 0,
						advancePayoutKop: 0,
						taxRegime: "employee",
						refundDeductions: batchDs.refundDeductions,
						unallocatedLabKop: batchDs.unallocatedLabKop,
						identSalaryModel,
						priorDebtCarryOverKop: batchDs.priorDebtCarryOverKop,
					});

					assert.deepEqual(batchCalc, singleCalc, `Payroll mismatch for ${docId} / ${identSalaryModel}`);
					if (docId === DOC_A_ID) {
						assert.equal(batchDs.priorDebtCarryOverKop, 75000);
						assert.equal(batchCalc.serviceSalaryPriceKop, 600000, "salaryPriceKop must scale as 150000 × qty(4)");
						assert.equal(batchDs.refundDeductions.length, 2, "Explicit refund + paired counter entry = 2 (no triple count)");
						const refundedSum = batchDs.refundDeductions.reduce((acc, r) => acc + r.refundedGrossKop, 0);
						assert.equal(refundedSum, 150000, "Refund sum must be 100000 + 50000 (paired original not double-counted)");
					}
					if (docId === DOC_B_ID) {
						assert.equal(batchDs.completedServices.length, 1, "Orphan visit must be included via treatment_plans.doctor_id");
						assert.equal(batchDs.completedServices[0]?.grossRevenueKop, 1200000, "Service gross revenue for DOC_B must stay 1200000");
						assert.equal(batchCalc.totalGrossRevenueKop, 800000, "Payroll effective basis uses configured salaryPriceKop = 800000");
						assert.equal(batchCalc.serviceSalaryPriceKop, 800000, "Salary price basis for DOC_B must equal 800000");
						assert.equal(batchDs.completedServices[0]?.paidAmountKop, 1200000, "Payment via invoiceId without visitId/documentId must link");
					}
				}
			}
		});
	});
});
