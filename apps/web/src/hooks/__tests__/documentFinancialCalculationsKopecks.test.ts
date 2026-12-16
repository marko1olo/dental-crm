import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Payment, TreatmentPlanItem } from "@dental/shared";
import { useDocumentStore } from "../../store/documentStore";
import { createDocumentFinancialCalculations } from "../domains/documents/documentFinancialCalculations";

const uuid = (n: number): string =>
	`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function paidPayment(id: number, amountRub: number): Payment {
	return {
		id: uuid(id),
		organizationId: uuid(900),
		patientId: uuid(901),
		visitId: null,
		documentId: null,
		amountRub,
		method: "cash",
		status: "paid",
		paidAt: null,
		createdAt: "2026-07-28T10:00:00.000Z",
		note: null,
	};
}

function plannedItem(id: number, unitPriceRub: number): TreatmentPlanItem {
	return {
		id: uuid(id),
		organizationId: uuid(900),
		patientId: uuid(901),
		visitId: null,
		serviceId: "srv-kopecks",
		snapshotServiceName: "Услуга с копейками",
		toothCode: null,
		quantity: 1,
		unitPriceRub,
		discountRub: 0,
		status: "proposed",
		plannedDoctorUserId: null,
		plannedChairId: null,
		notes: null,
	};
}

function calculations(
	payments: Payment[],
	plannedItems: TreatmentPlanItem[],
	plannedTotalRub: number,
) {
	const documentState = {
		...useDocumentStore.getState(),
		completedActPaidRub: "",
		installmentScheduleTotalRub: "",
		installmentSchedulePrepaidRub: "",
		installmentScheduleRows: "",
	};
	return createDocumentFinancialCalculations({
		activeTreatmentPlanItems: plannedItems,
		dashboard: null,
		activePayments: payments,
		documentState,
		documentPatient: null,
		activeDoctor: null,
		selectedPaymentReceiptPayments: [],
		activeUsableDocuments: [],
		treatmentAcceptancePlannedTotalRub: () => plannedTotalRub,
	});
}

describe("documentFinancialCalculations: whole-kopecks money (ROT-030)", () => {
	// Старый float-путь: 0.1+0.2 = 0.30000000000000004, 0.05*3-сумма =
	// 0.15000000000000002. Целые копейки обязаны давать ровно 0.3 / 0.15.
	it("sums paid amounts in whole kopecks, not float rubles", () => {
		const act = calculations(
			[paidPayment(1, 0.1), paidPayment(2, 0.2)],
			[],
			0,
		);
		assert.equal(act.completedActPaidRubValue(), 0.3);
		assert.equal(act.installmentSchedulePrepaidRubValue(), 0.3);

		const three = calculations(
			[paidPayment(3, 0.05), paidPayment(4, 0.05), paidPayment(5, 0.05)],
			[],
			0,
		);
		assert.equal(three.completedActPaidRubValue(), 0.15);
	});

	it("subtracts prepaid in whole kopecks", () => {
		const calc = calculations([paidPayment(6, 0.01)], [], 0.15);
		assert.equal(calc.installmentScheduleRemainingRubValue(), 0.14);
	});

	it("sums planned lines in whole kopecks for the payment invoice total", () => {
		const calc = calculations(
			[],
			[plannedItem(7, 0.1), plannedItem(8, 0.2)],
			0,
		);
		assert.equal(calc.paymentInvoiceTotalRubValue(), 0.3);
	});

	// Сплит остатка 100.01: старый Math.ceil(remaining/2) давал 51 целым рублём;
	// копеечный сплит обязан делить 10001 коп. как 5001 + 5000.
	it("splits remaining installment in whole kopecks, first part rounded up a kopeck", () => {
		const calc = calculations([], [], 100.01);
		const rows = calc._installmentScheduleInstallmentRows();
		assert.equal(rows.length, 2);
		assert.equal(rows[0]?.amountRub, 50.01);
		assert.equal(rows[1]?.amountRub, 50);
	});
});
