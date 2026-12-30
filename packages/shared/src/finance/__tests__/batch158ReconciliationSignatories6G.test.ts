/**
 * batch158ReconciliationSignatories6G.test.ts — 6G regression tests verifying
 * 402-FZ reconciliation protocol never injects phantom signatory names when options omit them.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	formatReconciliationProtocolA4,
	reconcileAcquiringTransactions,
} from "../accountingExportEngine.js";

const CLINIC_INFO = {
	name: "ООО «Тестовая клиника»",
	inn: "7707083893",
	kpp: "770701001",
	bankAccount: "40702810400000012345",
	bankName: "ПАО Банк",
	bankBik: "044525225",
} as const;

function buildBalancedResult() {
	return reconcileAcquiringTransactions(
		[
			{
				id: "pay-1",
				date: "2026-10-01 09:00:00",
				amountKopecks: 500000,
				paymentMethod: "card",
				acquirerName: "sberbank",
				rrn: "123456789012",
				patientName: "Пациент Тестовый",
				expectedFeeRatePercent: 1.8,
				expectedFeeKopecks: 9000,
			},
		],
		[
			{
				id: "st-1",
				date: "2026-10-01 09:00:05",
				rrn: "123456789012",
				grossAmountKopecks: 500000,
				feeKopecks: 9000,
				netAmountKopecks: 491000,
				feeRatePercent: 1.8,
			},
		],
		{
			reconciliationId: "RECON-B158-001",
			reconciliationDate: "01.10.2026",
			periodFrom: "01.10.2026",
			periodTo: "01.10.2026",
			acquirerName: "Банк-эквайер",
		},
	);
}

describe("Batch158 — 402-FZ Reconciliation Protocol Signatories (6G)", () => {
	it("leaves blank signature placeholders when options are omitted", () => {
		const protocol = formatReconciliationProtocolA4(buildBalancedResult(), CLINIC_INFO);
		assert.equal(protocol.includes("Смирнова Е.А."), false);
		assert.equal(protocol.includes("Барабаш С.В."), false);
		assert.ok(protocol.includes("Главный бухгалтер:                  ____________________ / _______________ /"));
		assert.ok(protocol.includes("Ответственный за кассу:             ____________________ / _______________ /"));
	});

	it("leaves blank signature placeholders when options contain only whitespace", () => {
		const protocol = formatReconciliationProtocolA4(buildBalancedResult(), CLINIC_INFO, {
			chiefAccountant: "   ",
			cashier: "\t\n",
		});
		assert.equal(protocol.includes("Смирнова"), false);
		assert.equal(protocol.includes("Барабаш"), false);
		assert.ok(protocol.includes("____________________ / _______________ /"));
	});

	it("renders explicit trimmed signatory names when provided by the clinic", () => {
		const protocol = formatReconciliationProtocolA4(buildBalancedResult(), CLINIC_INFO, {
			chiefAccountant: "  Козлова И.В.  ",
			cashier: "  Орлов Д.М. ",
		});
		assert.ok(protocol.includes("____________________ / Козлова И.В. /"));
		assert.ok(protocol.includes("____________________ / Орлов Д.М. /"));
		assert.equal(protocol.includes("Смирнова"), false);
		assert.equal(protocol.includes("Барабаш"), false);
	});
});
