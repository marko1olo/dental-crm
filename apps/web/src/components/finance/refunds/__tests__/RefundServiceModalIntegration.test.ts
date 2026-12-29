/**
 * RefundServiceModalIntegration.test.ts — Unit tests for 54-FZ Partial Refund & Doctor Clawback Integration.
 *
 * Verifies:
 * 1. Exact kopeck matching between refunded items and statutory tender distributions (Tag 1031 Cash, Tag 1081 Card, Tag 1215 Advance).
 * 2. Strict compliance with shared `fiscalRefundPayloadSchema` expected by POST /api/fiscal/refund.
 * 3. Exact calculation of Doctor Commission Clawback (вычет из сдельной зарплаты врача).
 * 4. Resilient handling of offline buffering and composite clientMutationId idempotency keys.
 */

import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import {
	calculatePartialRefund,
	fiscalRefundPayloadSchema,
	generate54FzIncomeReturnQrPayload,
	type PartialRefundCalculationInput,
} from "@dental/shared";
import { RefundSummaryCalculationPanel } from "../refundServiceModalModules/RefundSummaryCalculationPanel.js";
import { RefundModalFooter } from "../refundServiceModalModules/RefundModalFooter.js";

test("RefundServiceModal Integration: generates valid 54-FZ FFD 1.2 payload for card refund matching fiscalRefundPayloadSchema", () => {
	const calculationInput: PartialRefundCalculationInput = {
		invoiceId: "11111111-1111-1111-1111-111111111111",
		invoiceNumber: "АКТ-2026-4401",
		patientId: "22222222-2222-2222-2222-222222222222",
		patientName: "Иванов Иван Иванович",
		cashierFullName: "Кассир-администратор",
		paymentMethod: "card",
		reasonCategory: "warranty_case",
		customReasonDetailsRu: "Переделка реставрации по гарантии",
		defaultDoctorCommissionPct: 30,
		items: [
			{
				id: "item-1",
				name: "Восстановление зуба светоотверждаемым композитом Filtek",
				code804n: "A16.07.002.001",
				toothNumber: 46,
				unitPriceKop: 450000,
				quantity: 1,
				grossAmountKop: 450000,
				discountKop: 0,
				netAmountKop: 450000,
				alreadyRefundedKop: 0,
				doctorName: "Д-р Барабаш С.В.",
				commissionPct: 30,
				materialCostKop: 35000,
			},
			{
				id: "item-2",
				name: "Анестезия инфильтрационная Убистезин Форте",
				code804n: "B01.003.004.005",
				toothNumber: 46,
				unitPriceKop: 90000,
				quantity: 1,
				grossAmountKop: 90000,
				discountKop: 0,
				netAmountKop: 90000,
				alreadyRefundedKop: 0,
				doctorName: "Д-р Барабаш С.В.",
				commissionPct: 30,
				materialCostKop: 12000,
			},
		],
		refundRequests: [
			{
				itemId: "item-1",
				quantityToRefund: 1,
			},
		],
	};

	const calcResult = calculatePartialRefund(calculationInput);
	assert.equal(calcResult.isValid, true);
	assert.equal(calcResult.totalRefundKop, 450000);
	assert.equal(calcResult.totalRefundRub, 4500.0);

	// Check Doctor Clawback math:
	// Base for commission = 4500 - 350 (material) = 4150 ₽ = 415000 kop
	// 30% commission = 1245.00 ₽ = 124500 kop
	assert.equal(calcResult.totalDoctorClawbackKop, 124500);
	assert.equal(calcResult.totalDoctorClawbackRub, 1245.0);

	// Prepare payload as RefundServiceModal does for POST /api/fiscal/refund
	const refundPayload = {
		clientMutationId: "refund-mut-001",
		originalPaymentId: "33333333-3333-3333-3333-333333333333",
		originalReceiptNumber: "CHK-9912",
		originalFiscalSign: "1982736450",
		patientId: "22222222-2222-2222-2222-222222222222",
		refundCashKopecks: 0,
		refundElectronicKopecks: calcResult.totalRefundKop,
		refundPrepaidKopecks: 0,
		totalRefundKopecks: calcResult.totalRefundKop,
		reason: "Гарантийный случай: Переделка реставрации по гарантии",
		cashierFullName: "Кассир-администратор",
		items: calcResult.refundedItems.map((item) => ({
			name: item.name,
			priceKopecks: item.unitPriceKop,
			quantity: item.quantityRefunded,
			amountKopecks: item.refundedNetKop,
			subject: "service" as const,
			method: "full_payment" as const,
			vatRate: "vat_none" as const,
			measure: "piece" as const,
			taxDeductionCode: "code_1_standard" as const,
			medicalServiceCode804n: item.code804n,
			toothFdiNumber: item.toothNumber,
		})),
	};

	// Validate against backend schema
	const parsed = fiscalRefundPayloadSchema.safeParse(refundPayload);
	assert.equal(parsed.success, true, `Payload must pass fiscalRefundPayloadSchema: ${JSON.stringify(parsed.error?.issues)}`);

	// Verify QR code generation
	const qrPayload = generate54FzIncomeReturnQrPayload({
		result: calcResult,
		fnSerial: "9999078900012345",
		fdNumber: "1002",
		fpdNumber: "1234567890",
	});
	assert.ok(qrPayload.includes("t="), "QR payload must have timestamp");
	assert.ok(qrPayload.includes("s=4500.00"), "QR payload must have exact rubles");
	assert.ok(qrPayload.includes("fn=9999078900012345"), "QR payload must include FN");
	assert.ok(qrPayload.includes("i=1002"), "QR payload must include FD");
	assert.ok(qrPayload.includes("fp=1234567890"), "QR payload must include FPD");
	assert.ok(qrPayload.includes("n=2"), "QR payload must have Tag 1054 = 2 (income_return)");
});

test("RefundServiceModal Integration: validates cash refund tender exact parity", () => {
	const calculationInput: PartialRefundCalculationInput = {
		invoiceId: "11111111-1111-1111-1111-111111111111",
		invoiceNumber: "АКТ-2026-4402",
		patientId: "22222222-2222-2222-2222-222222222222",
		patientName: "Смирнова Ольга",
		cashierFullName: "Кассир-администратор",
		paymentMethod: "cash",
		reasonCategory: "patient_refusal",
		defaultDoctorCommissionPct: 20,
		items: [
			{
				id: "item-3",
				name: "Прицельная радиовизиография зуба",
				code804n: "A06.07.007",
				toothNumber: 21,
				unitPriceKop: 65000,
				quantity: 2,
				grossAmountKop: 130000,
				discountKop: 0,
				netAmountKop: 130000,
				alreadyRefundedKop: 0,
				doctorName: "Д-р Барабаш С.В.",
				commissionPct: 20,
			},
		],
		refundRequests: [
			{
				itemId: "item-3",
				quantityToRefund: 1, // Refund 1 of 2
			},
		],
	};

	const calcResult = calculatePartialRefund(calculationInput);
	assert.equal(calcResult.isValid, true);
	assert.equal(calcResult.totalRefundKop, 65000);
	assert.equal(calcResult.totalRefundRub, 650.0);

	const refundPayload = {
		clientMutationId: "refund-cash-002",
		originalPaymentId: "44444444-4444-4444-4444-444444444444",
		originalReceiptNumber: "CHK-9915",
		patientId: "22222222-2222-2222-2222-222222222222",
		refundCashKopecks: calcResult.totalRefundKop,
		refundElectronicKopecks: 0,
		refundPrepaidKopecks: 0,
		totalRefundKopecks: calcResult.totalRefundKop,
		reason: "Отказ пациента от услуги",
		cashierFullName: "Кассир-администратор",
		items: calcResult.refundedItems.map((item) => ({
			name: item.name,
			priceKopecks: item.unitPriceKop,
			quantity: item.quantityRefunded,
			amountKopecks: item.refundedNetKop,
			subject: "service" as const,
			method: "full_payment" as const,
			vatRate: "vat_none" as const,
			measure: "piece" as const,
			taxDeductionCode: "code_1_standard" as const,
			medicalServiceCode804n: item.code804n,
			toothFdiNumber: item.toothNumber,
		})),
	};

	const parsed = fiscalRefundPayloadSchema.safeParse(refundPayload);
	assert.equal(parsed.success, true);
});

test("RefundServiceModal Integration: forwards method, cashBoxId, originalPaymentId, and handles 500 error cleanly", async () => {
	const React = await import("react");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { RefundServiceModal } = await import("../RefundServiceModal.js");
	const { executeCashboxRefundApiCall } = await import(
		"../refundServiceModalModules/useRefundServiceModalController.js"
	);

	const testInvoiceId = "11111111-1111-4111-8111-111111111111";
	const testPatientId = "22222222-2222-4222-8222-222222222222";
	const testPaymentId = "33333333-3333-4333-8333-333333333333";
	const testCashBoxId = "44444444-4444-4444-8444-444444444444";

	const ssrHtml = renderToStaticMarkup(
		React.createElement(RefundServiceModal, {
			isOpen: true,
			onClose: () => {},
			invoiceId: testInvoiceId,
			invoiceNumber: "СЧ-2026-001",
			patientId: testPatientId,
			patientName: "Тестов Тест",
			cashBoxId: testCashBoxId,
			originalPaymentId: testPaymentId,
			services: [
				{
					id: "svc-1",
					name: "Лечение кариеса",
					priceRub: 4500,
					quantity: 1,
				},
			],
		}),
	);
	assert.ok(ssrHtml.includes('data-testid="refund-service-modal"'));
	assert.ok(ssrHtml.includes("Лечение кариеса"));
	assert.ok(ssrHtml.includes("СЧ-2026-001"));

	const capturedBodies: Array<Record<string, unknown>> = [];
	const capturedHeaders: Headers[] = [];
	const originalFetch = globalThis.fetch;
	let forceServerError = false;
	globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
		if (String(url).includes("/api/cashbox/refund")) {
			const parsed: unknown = JSON.parse(String(init?.body));
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				capturedBodies.push(parsed as Record<string, unknown>);
			}
			capturedHeaders.push(new Headers(init?.headers));
			if (forceServerError) {
				return new Response(
					JSON.stringify({ message: "Период закрыт для возврата" }),
					{ status: 500, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({
					success: true,
					status: "completed",
					fiscalReceiptQueueId: "queue-1",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}
		return new Response(JSON.stringify({ success: true }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;

	try {
		const cardResult = await executeCashboxRefundApiCall({
			clientMutationId: "refund-card-001",
			originalPaymentId: testPaymentId,
			invoiceId: testInvoiceId,
			patientId: testPatientId,
			cashBoxId: testCashBoxId,
			selectedItemIds: new Set(["svc-1"]),
			totalRefundRub: 4500,
			paymentMethod: "card",
			reasonText: "Гарантийный случай",
		});
		assert.equal(cardResult.ok, true);
		assert.equal(cardResult.finalQueueId, "queue-1");
		assert.equal(capturedBodies.length, 1);
		assert.equal(capturedBodies[0]?.method, "card");
		assert.equal(capturedBodies[0]?.cashBoxId, testCashBoxId);
		assert.equal(capturedBodies[0]?.paymentId, testPaymentId);
		assert.equal(capturedBodies[0]?.invoiceId, testInvoiceId);
		assert.equal(capturedBodies[0]?.amountRub, 4500);
		assert.equal(capturedHeaders[0]?.get("Idempotency-Key"), "refund-card-001");

		const depositResult = await executeCashboxRefundApiCall({
			clientMutationId: "refund-deposit-002",
			originalPaymentId: testPaymentId,
			invoiceId: testInvoiceId,
			patientId: testPatientId,
			cashBoxId: testCashBoxId,
			selectedItemIds: new Set(["svc-1"]),
			totalRefundRub: 4500,
			paymentMethod: "advance_deposit",
			reasonText: "Возврат на депозит",
		});
		assert.equal(depositResult.ok, true);
		assert.equal(capturedBodies.length, 2);
		assert.equal(capturedBodies[1]?.method, "advance_deposit");

		forceServerError = true;
		const errorResult = await executeCashboxRefundApiCall({
			clientMutationId: "refund-err-003",
			originalPaymentId: testPaymentId,
			invoiceId: testInvoiceId,
			patientId: testPatientId,
			cashBoxId: testCashBoxId,
			selectedItemIds: new Set(["svc-1"]),
			totalRefundRub: 4500,
			paymentMethod: "card",
			reasonText: "Ошибка",
		});
		assert.equal(errorResult.ok, false);
		assert.equal(errorResult.errorMessage, "Период закрыт для возврата");
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("RefundSummaryCalculationPanel and RefundModalFooter render exact fractional kopecks via DenteMoney/formatKopecksToRub", () => {
	const baseCalc = calculatePartialRefund({
		invoiceId: "11111111-1111-1111-1111-111111111111",
		invoiceNumber: "АКТ-2026-4402",
		patientId: "22222222-2222-2222-2222-222222222222",
		patientName: "Тестова Анна",
		cashierFullName: "",
		paymentMethod: "card",
		reasonCategory: "warranty_case",
		defaultDoctorCommissionPct: 30,
		items: [
			{
				id: "item-frac-1",
				name: "Услуга 1",
				code804n: "A16.07.002.010",
				unitPriceKop: 450050,
				quantity: 1,
				grossAmountKop: 450050,
				discountKop: 0,
				netAmountKop: 450050,
				alreadyRefundedKop: 0,
				doctorName: "Врач Тест",
				commissionPct: 30,
				materialCostKop: 0,
			},
			{
				id: "item-frac-2",
				name: "Услуга 2",
				code804n: "A16.07.051",
				unitPriceKop: 90075,
				quantity: 1,
				grossAmountKop: 90075,
				discountKop: 0,
				netAmountKop: 90075,
				alreadyRefundedKop: 0,
				doctorName: "Врач Тест",
				commissionPct: 30,
				materialCostKop: 0,
			},
		],
		refundRequests: [{ itemId: "item-frac-1", quantityToRefund: 1 }],
	});

	const panelHtml = renderToString(
		React.createElement(RefundSummaryCalculationPanel, {
			calculation: baseCalc,
			doctorCommissionPct: 30,
			doctorName: "Врач Тест",
		}),
	).replace(/\u00a0/g, " ");
	assert.ok(panelHtml.includes("4 500,50 ₽"), `Expected refund kopecks in panel: ${panelHtml}`);
	assert.ok(panelHtml.includes("1 350,15 ₽"), `Expected clawback kopecks in panel: ${panelHtml}`);
	assert.ok(panelHtml.includes("900,75 ₽"), `Expected remaining kopecks in panel: ${panelHtml}`);

	const footerHtml = renderToString(
		React.createElement(RefundModalFooter, {
			activeTab: "form",
			setActiveTab: () => {},
			onClose: () => {},
			handleExecuteRefund: async () => {},
			isProcessing: false,
			hasSelection: true,
			calculation: baseCalc,
		}),
	).replace(/\u00a0/g, " ");
	assert.ok(footerHtml.includes("4 500,50 ₽"), `Expected refund kopecks in footer: ${footerHtml}`);
});
