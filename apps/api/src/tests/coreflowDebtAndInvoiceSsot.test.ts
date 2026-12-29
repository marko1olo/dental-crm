import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { kopecksToRubles, paymentSchema, rublesToKopecks } from "@dental/shared";
import {
	buildPatientLedger,
	buildPatientLedgers,
	patientAccountBalanceKopecks,
	patientOwesClinicKopecks,
} from "../money/patientDebt.js";
import {
	extractPatients,
	extractPayments,
} from "../db/domainHydration/sliceModules/financeSliceExtractors.js";
import { buildPatientInsights } from "../sampleData/patients.js";
import { buildBillingSummary } from "../sampleData/billing.js";
import { inMemoryDomainState } from "../sampleData.js";
import { formatCanonicalInvoiceNumber } from "../routes/invoiceRoutes/helpers/invoiceNumberFormatHelper.js";
import type { DomainStateHydrationReport } from "../db/domainHydration/types.js";
import type { DomainState } from "../types/domainState.js";

function makeReport(): DomainStateHydrationReport {
	return {
		organizationId: "01a00000-0000-0000-0000-000000000000",
		mode: "database",
		organizationFound: true,
		counts: {},
		skipped: {},
		warnings: [],
		unavailable: [],
	};
}

describe("CoreFlow Debt SSOT + UUIDv7 Invoice Numbers", () => {
	const orgId = "01a00000-0000-0000-0000-000000000000";
	const patientId = "01a00000-0000-0004-0000-000000000001";
	const visitId = "01a00000-0000-0005-0000-000000000001";
	const now = new Date("2026-12-26T09:00:00Z");

	test("1. Historical atol_online_v4 fiscalReceipt and negative refunded rows survive hydration (0 silent drops)", () => {
		const report = makeReport();
		const linkedInvoiceId = "01a00000-0000-1007-0000-000000000077";
		const hydratedPayments = extractPayments(
			[
				{
					id: "01a00000-0000-1006-0000-000000000001",
					organizationId: orgId,
					clinicId: null,
					patientId,
					visitId,
					invoiceId: linkedInvoiceId,
					documentId: null,
					parentPaymentId: null,
					installmentContractId: null,
					clientMutationId: null,
					amountKopecks: 1500000n,
					method: "card",
					status: "paid",
					paidAt: now,
					createdAt: now,
					updatedAt: now,
					fiscalReceiptNumber: "ФД-00001",
					fiscalReceiptIssuedAt: null,
					fiscalReceiptUrl: null,
					fiscalReceipt: { provider: "atol_online_v4", method: "card" },
					payerFullName: null,
					payerInn: null,
					payerBirthDate: null,
					payerIdentityDocument: null,
					payerRelationship: null,
					taxDeductionCode: null,
					legacyAdvanceAlreadyFiscalized: false,
					legacyFiscalDocNumber: null,
					legacyFiscalReceiptDate: null,
					legacyAdvanceRemainingKopecks: null,
					note: "Историческая оплата",
				},
				{
					id: "01a00000-0000-1006-0000-000000000002",
					organizationId: orgId,
					clinicId: null,
					patientId,
					visitId,
					invoiceId: null,
					documentId: null,
					parentPaymentId: "01a00000-0000-1006-0000-000000000001",
					installmentContractId: null,
					clientMutationId: null,
					amountKopecks: -500000n,
					method: "card",
					status: "refunded",
					paidAt: now,
					createdAt: now,
					updatedAt: now,
					fiscalReceiptNumber: null,
					fiscalReceiptIssuedAt: null,
					fiscalReceiptUrl: null,
					fiscalReceipt: { operationType: "income_return" },
					payerFullName: null,
					payerInn: null,
					payerBirthDate: null,
					payerIdentityDocument: null,
					payerRelationship: null,
					taxDeductionCode: null,
					legacyAdvanceAlreadyFiscalized: false,
					legacyFiscalDocNumber: null,
					legacyFiscalReceiptDate: null,
					legacyAdvanceRemainingKopecks: null,
					note: "Частичный возврат",
				},
			],
			report,
		);

		assert.strictEqual(hydratedPayments.length, 2, "ни одна оплата и ни один возврат не должны тихо отбрасываться");
		assert.strictEqual(report.skipped["payments"] ?? 0, 0);
		assert.strictEqual(hydratedPayments[0]?.amountRub, 15000);
		assert.strictEqual(hydratedPayments[0]?.invoiceId, linkedInvoiceId);
		assert.strictEqual(hydratedPayments[1]?.status, "refunded");
		assert.strictEqual(hydratedPayments[1]?.amountRub, 5000);
		assert.strictEqual(hydratedPayments[1]?.fiscalReceipt?.operationType, "income_return");
		const parsed0 = paymentSchema.safeParse(hydratedPayments[0]);
		assert.ok(parsed0.success);
		assert.strictEqual(parsed0.data.invoiceId, linkedInvoiceId);
		assert.ok(paymentSchema.safeParse(hydratedPayments[1]).success);
	});

	test("2. Full mutation lifecycle: charge 15 000 -> partial pay 5 000 -> 100% refund + cancelled item = identical debt across all consumers", () => {
		const report = makeReport();
		// Step A: Issued charge 15 000 RUB, cancelled draft item 40 000 RUB (must NOT count as debt!)
		const treatmentRows = [
			{
				id: "01a00000-0000-1004-0000-000000000001",
				organizationId: orgId,
				patientId,
				visitId,
				treatmentPlanId: null,
				treatmentPlanItemId: null,
				invoiceId: null,
				serviceId: null,
				title: "Лечение кариеса 16",
				toothCode: "16",
				quantity: "1.00",
				priceKopecks: 1500000n,
				unitPriceKopecks: 1500000n,
				discountKopecks: 0n,
				status: "completed" as const,
				plannedDoctorUserId: null,
				plannedChairId: null,
				notes: null,
				isSynced: false,
				version: 1,
			},
			{
				id: "01a00000-0000-1004-0000-000000000002",
				organizationId: orgId,
				patientId,
				visitId: null,
				treatmentPlanId: null,
				treatmentPlanItemId: null,
				invoiceId: null,
				serviceId: null,
				title: "Отменённый черновик",
				toothCode: "26",
				quantity: "1.00",
				priceKopecks: 4000000n,
				unitPriceKopecks: 4000000n,
				discountKopecks: 0n,
				status: "cancelled" as const,
				plannedDoctorUserId: null,
				plannedChairId: null,
				notes: null,
				isSynced: false,
				version: 1,
			},
		];

		// Step B: Partial payment 5 000 RUB -> debt must be 10 000 RUB everywhere
		const partialPaymentRows = [
			{
				id: "01a00000-0000-1006-0000-000000000010",
				organizationId: orgId,
				clinicId: null,
				patientId,
				visitId,
				invoiceId: null,
				documentId: null,
				parentPaymentId: null,
				installmentContractId: null,
				clientMutationId: null,
				amountKopecks: 500000n,
				method: "card" as const,
				status: "paid" as const,
				paidAt: now,
				createdAt: now,
				updatedAt: now,
				fiscalReceiptNumber: null,
				fiscalReceiptIssuedAt: null,
				fiscalReceiptUrl: null,
				fiscalReceipt: { provider: "atol_online_v4", method: "card" },
				payerFullName: null,
				payerInn: null,
				payerBirthDate: null,
				payerIdentityDocument: null,
				payerRelationship: null,
				taxDeductionCode: null,
				legacyAdvanceAlreadyFiscalized: false,
				legacyFiscalDocNumber: null,
				legacyFiscalReceiptDate: null,
				legacyAdvanceRemainingKopecks: null,
				note: null,
			},
		];

		const patientRows = [
			{
				id: patientId,
				organizationId: orgId,
				status: "active" as const,
				fullName: "Кузнецов Михаил Викторович",
				birthDate: "1985-05-15",
				phone: "+7 999 000-00-01",
				email: null,
				notes: null,
				weightKg: null,
				administrativeProfile: null,
				familyGroupId: null,
				homeClinicId: null,
				mergedIntoPatientId: null,
				isSynced: false,
				isTrainingSandbox: false,
				version: 1,
				createdAt: now,
				updatedAt: now,
			},
		];

		const hydratedPatients = extractPatients(patientRows, partialPaymentRows, treatmentRows, report);
		const hydratedPayments = extractPayments(partialPaymentRows, report);
		const planItemsForDomain = treatmentRows.map((it) => ({
			id: it.id,
			organizationId: it.organizationId,
			patientId: it.patientId,
			visitId: it.visitId,
			serviceId: it.serviceId ?? "",
			snapshotServiceName: it.title,
			snapshotServiceCategory: null,
			toothCode: it.toothCode,
			quantity: 1,
			unitPriceRub: kopecksToRubles(Number(it.unitPriceKopecks)),
			discountRub: 0,
			status: it.status,
			plannedDoctorUserId: null,
			plannedChairId: null,
			notes: null,
		}));

		const stateStub: DomainState = {
			...inMemoryDomainState,
			activeVisit: {
				...inMemoryDomainState.activeVisit,
				patientId: "01a00000-0000-0004-0000-000000000099",
				status: "signed",
			},
			appointments: [],
			communicationTasks: [],
			documents: [],
			imagingStudies: [],
			patients: hydratedPatients,
			payments: hydratedPayments,
			treatmentPlanItems: planItemsForDomain,
			serviceCatalog: [],
		};

		const insights = buildPatientInsights(stateStub);
		const billing = buildBillingSummary(stateStub);

		assert.strictEqual(hydratedPatients[0]?.balanceRub, -10000);
		assert.strictEqual(hydratedPatients[0]?.balanceKopecks, -1000000);
		assert.strictEqual(insights[0]?.balanceDueRub, 10000);
		assert.strictEqual(billing.totalDueRub, 10000);

		// Step C: Refund 5 000 RUB -> net paid becomes 0, debt returns to 15 000 RUB identically across ALL views!
		const firstPartialPayment = partialPaymentRows[0];
		assert.ok(firstPartialPayment, "Ожидалась первая частичная оплата");
		const withRefundRows = [
			...partialPaymentRows,
			{
				...firstPartialPayment,
				id: "01a00000-0000-1006-0000-000000000011",
				parentPaymentId: firstPartialPayment.id,
				amountKopecks: -500000n,
				status: "refunded" as const,
				fiscalReceipt: { operationType: "income_return" as const },
			},
		];
		const patientsAfterRefund = extractPatients(patientRows, withRefundRows, treatmentRows, report);
		const paymentsAfterRefund = extractPayments(withRefundRows, report);
		const stateAfterRefund: DomainState = {
			...stateStub,
			patients: patientsAfterRefund,
			payments: paymentsAfterRefund,
		};

		const insightsAfterRefund = buildPatientInsights(stateAfterRefund);
		const billingAfterRefund = buildBillingSummary(stateAfterRefund);

		assert.strictEqual(patientsAfterRefund[0]?.balanceRub, -15000);
		assert.strictEqual(insightsAfterRefund[0]?.balanceDueRub, 15000);
		assert.strictEqual(billingAfterRefund.totalDueRub, 15000);

		// Step D: Personal advance topup + personal advance offset must NEVER double-count paid amount
		const advanceLedger = buildPatientLedger(
			patientId,
			[
				{
					patientId,
					status: "completed",
					unitPriceRub: "15000.00",
					quantity: 1,
					discountRub: "0.00",
				},
			],
			[
				{
					patientId,
					status: "paid",
					method: "card",
					amountKopecks: 1000000n,
					fiscalReceipt: { isPersonalAdvanceTopup: true },
				},
				{
					patientId,
					status: "paid",
					method: "deposit",
					amountKopecks: 1000000n,
					fiscalReceipt: { isPersonalAdvanceOffset: true },
				},
			],
		);
		assert.strictEqual(advanceLedger.paidKopecks, rublesToKopecks(10000));
		assert.strictEqual(patientOwesClinicKopecks(advanceLedger), rublesToKopecks(5000));
		assert.strictEqual(patientAccountBalanceKopecks(advanceLedger), -rublesToKopecks(5000));
	});

	test("3. UUIDv7 invoice numbers sharing timestamp prefix 01a000... are ALWAYS unique", () => {
		const voronovInvoiceId = "01a00000-0000-0006-0000-000000000002";
		const kuznetsovInvoiceId = "01a00000-0000-0006-0000-000000000003";

		const numVoronov = formatCanonicalInvoiceNumber(voronovInvoiceId, 2026);
		const numKuznetsov = formatCanonicalInvoiceNumber(kuznetsovInvoiceId, 2026);

		assert.notStrictEqual(numVoronov, numKuznetsov, "Два разных пациента не могут иметь одинаковый СЧ-2026-01A000!");
		assert.strictEqual(numVoronov, "СЧ-2026-000002");
		assert.strictEqual(numKuznetsov, "СЧ-2026-000003");
		assert.ok(!numVoronov.endsWith("01A000"));
		assert.ok(!numKuznetsov.endsWith("01A000"));
	});
});
