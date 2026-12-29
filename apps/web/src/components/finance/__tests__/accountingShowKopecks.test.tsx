import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { toExactKopecks } from "@dental/shared";
import { CashReceiptA4Document } from "../cashReceiptPrintModules/CashReceiptA4Document";
import { CashReceiptModalFooter } from "../cashReceiptPrintModules/CashReceiptModalFooter";
import { DoctorShiftDetailSheet } from "../doctorPayoutWallet/DoctorShiftDetailSheet";
import { OneCExportItemsTable } from "../one-c/OneCExportItemsTable";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine";
import { InstallmentsScheduleTable } from "../../billing/installments/InstallmentsScheduleTable";
import type { InstallmentPlan } from "../../billing/installmentsEngine";

function normSpaces(html: string): string {
	return html.replace(/[\u00a0\u202f]/g, " ");
}

describe("Primary accounting documents render exact kopecks (showKopecks)", () => {
	it("CashReceiptA4Document and CashReceiptModalFooter display explicit ,00 and fractional ,50 kopecks", () => {
		const receipt: FiscalReceipt54FzResult = {
			receiptNumber: "ЧК-100",
			receiptDateRu: "29.12.2026",
			timestampIso: "2026-12-29T10:00:00.000Z",
			clinicLegalName: "ООО Тест",
			clinicInn: "7701234567",
			clinicAddress: "г. Самара",
			cashierFullName: "Кассир",
			patientId: "p-1",
			patientName: "Пациент",
			customerContact: "+79001112233",
			payerType: "individual",
			isWarrantyZeroAct: false,
			items: [
				{
					id: "i-1",
					name: "Услуга дробная",
					code804n: "A16.07.002.010",
					quantity: 1,
					unitPriceRub: 1500.5,
					unitPriceKopecks: toExactKopecks(150050),
					discountRub: 0,
					discountKopecks: toExactKopecks(0),
					grossRub: 1500.5,
					grossKopecks: toExactKopecks(150050),
					amountRub: 1500.5,
					amountKopecks: toExactKopecks(150050),
					vatRate: "vat_none",
					taxRateKopecks: toExactKopecks(0),
					paymentSubject: "service",
					paymentMethod: "full_payment",
					quantityMeasure: "piece",
					taxDeductionCategory: "1",
				},
			],
			totalRub: 1500.5,
			totalKopecks: toExactKopecks(150050),
			payments: {
				cashRub: 0,
				cashKopecks: toExactKopecks(0),
				receivedCashRub: 0,
				changeRub: 0,
				cardRub: 1500.5,
				cardKopecks: toExactKopecks(150050),
				sbpRub: 0,
				sbpKopecks: toExactKopecks(0),
				depositRub: 0,
				depositKopecks: toExactKopecks(0),
				advanceOffsetRub: 0,
				advanceOffsetKopecks: toExactKopecks(0),
				allocatedKopecks: toExactKopecks(150050),
				isFullyAllocated: true,
				isOverallocated: false,
				isCashShortage: false,
				remainingKopecks: toExactKopecks(0),
			},
			taxSystem: "osn",
			fnSerial: "",
			fiscalDocumentNumber: "",
			fiscalSign: "",
			ofdUrl: "",
		};

		const a4Html = normSpaces(
			renderToStaticMarkup(
				React.createElement(CashReceiptA4Document, {
					effectiveReceipt: receipt,
					attendingDoctorName: "Врач",
				}),
			),
		);
		assert.ok(a4Html.includes("1 500,50 ₽"), `Expected 1 500,50 ₽ in A4 receipt: ${a4Html}`);
		assert.ok(a4Html.includes("Банковская карта (1 500,50 ₽)"), `Expected exact payment line in A4 receipt: ${a4Html}`);

		const wholeTotalHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(CashReceiptA4Document, {
					effectiveReceipt: {
						...receipt,
						totalRub: 2000,
						totalKopecks: toExactKopecks(200000),
					},
					attendingDoctorName: "Врач",
				}),
			),
		);
		assert.ok(wholeTotalHtml.includes("2 000,00 ₽"), `Expected explicit 2 000,00 ₽ in A4 receipt total: ${wholeTotalHtml}`);

		const footerHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(CashReceiptModalFooter, {
					effectiveReceipt: { ...receipt, totalRub: 2000, totalKopecks: toExactKopecks(200000) },
					isCopied: false,
					onPrint: () => {},
					onCopyText: () => {},
					onClose: () => {},
				}),
			),
		);
		assert.ok(footerHtml.includes("2 000,00 ₽"), `Expected 2 000,00 ₽ in footer: ${footerHtml}`);
	});

	it("OneCExportItemsTable, DoctorShiftDetailSheet and InstallmentsScheduleTable show explicit kopecks", () => {
		const oneCHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(OneCExportItemsTable, {
					items: [{ id: "1", name: "Услуга", priceRub: 1000, quantity: 1, discountRub: 0 }],
					calculatedTotalRub: 1000,
				}),
			),
		);
		assert.ok(oneCHtml.includes("1 000,00 ₽"));

		const shiftHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(DoctorShiftDetailSheet, {
					activeShift: {
						date: "2026-12-29",
						formattedDate: "29 дек 2026",
						dayOfWeek: "Вт",
						estimatedHours: 6,
						patientCount: 1,
						shiftRevenueRub: 5000,
						shiftEarnedRub: 1500,
						visits: [
							{
								visitId: "v-1",
								patientName: "Пациент",
								medicalCardNumber: "12",
								revenueRub: 5000,
								earnedRub: 1500.25,
								materialsCostRub: 300,
								labCostRub: 200,
								materials: [
									{
										id: "m-1",
										itemName: "Материал",
										quantity: 1,
										unit: "шт",
										unitCostRub: 300,
										totalCostRub: 300,
									},
								],
								services: [
									{
										id: "s-1",
										title: "Пломба",
										priceRub: 5000,
										quantity: 1,
									},
								],
							},
						],
					},
					currentDoctor: {
						doctorUserId: "d-1",
						doctorName: "Врач",
						role: "Терапевт",
						revenueRub: 5000,
						accruedRub: 1500.25,
						payoutRub: 1500.25,
						commissionPct: 30,
					} as never,
					onClose: () => {},
				}),
			),
		);
		assert.ok(shiftHtml.includes("5 000,00 ₽"), `Expected 5 000,00 ₽ in shift sheet`);
		assert.ok(shiftHtml.includes("1 500,25 ₽"), `Expected 1 500,25 ₽ in shift sheet`);
		assert.ok(shiftHtml.includes("300,00 ₽"), `Expected 300,00 ₽ material deduction in shift sheet`);
		assert.ok(shiftHtml.includes("200,00 ₽"), `Expected 200,00 ₽ lab deduction in shift sheet`);

		const plan: InstallmentPlan = {
			id: "plan-1",
			patientId: "p-1",
			patientName: "Пациент",
			title: "Рассрочка",
			totalAmountKopecks: toExactKopecks(1000000),
			downPaymentKopecks: toExactKopecks(0),
			financedAmountKopecks: toExactKopecks(1000000),
			paidKopecks: toExactKopecks(333334),
			remainingKopecks: toExactKopecks(666666),
			monthsCount: 3,
			createdAtIso: "2026-12-29T10:00:00.000Z",
			status: "active",
			schedule: [
				{
					id: "tr-1",
					paymentNumber: 1,
					title: "Платёж 1",
					dueDateIso: "2026-12-29T10:00:00.000Z",
					amountKopecks: toExactKopecks(333334),
					paidKopecks: toExactKopecks(333334),
					status: "paid",
				},
				{
					id: "tr-2",
					paymentNumber: 2,
					title: "Платёж 2",
					dueDateIso: "2027-01-29T10:00:00.000Z",
					amountKopecks: toExactKopecks(333333),
					paidKopecks: toExactKopecks(0),
					status: "scheduled",
				},
			],
		};
		const schedHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(InstallmentsScheduleTable, {
					plan,
					onInitiateQuickPay: () => {},
					clinicTimezone: "Europe/Moscow",
				}),
			),
		);
		assert.ok(schedHtml.includes("3 333,34 ₽"), `Expected 3 333,34 ₽ in installments table`);
		assert.ok(schedHtml.includes("3 333,33 ₽"), `Expected 3 333,33 ₽ in installments table`);
		assert.ok(schedHtml.includes("0,00 ₽"), `Expected 0,00 ₽ paid in installments table`);
	});
});
