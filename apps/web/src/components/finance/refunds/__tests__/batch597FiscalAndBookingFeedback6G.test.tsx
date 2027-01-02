/**
 * batch597FiscalAndBookingFeedback6G.test.tsx
 *
 * Batch597 UI honesty tests:
 * 1. `KktLanPrinterService.printRefundReceipt` and `printReceipt` preserve
 *    `needsLedgerReconciliation: true` and `fiscalWarning` (no 54-FZ/FFD slang in fallback).
 * 2. `executeCashboxRefundApiCall` preserves `needsLedgerReconciliation: true` and `fiscalWarning`.
 * 3. `RefundReceiptVerificationView` renders calm amber alert banner when `needsLedgerReconciliation: true`
 *    and green confirmation when absent.
 * 4. `resolveQuickBookingToast` never lies "Пациент уведомлен в чате" when `confirmationSent === false`
 *    or confirmation was not requested or omitted.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculatePartialRefund,
	type FiscalRefundPayloadInput,
	type PartialRefundCalculationResult,
} from "@dental/shared";
import {
	DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING,
	KktLanPrinterService,
} from "../../../../services/hardware/kktLanPrinter.js";
import { resolveQuickBookingToast } from "../../../chat/operatorDesk/useOmnichannelOperatorDesk.js";
import { RefundReceiptVerificationView } from "../refundServiceModalModules/RefundReceiptVerificationView.js";
import { executeCashboxRefundApiCall } from "../refundServiceModalModules/useRefundServiceModalController.js";

const SAMPLE_CALCULATION: PartialRefundCalculationResult = calculatePartialRefund({
	invoiceId: "11111111-1111-4111-8111-111111111111",
	invoiceNumber: "INV-597",
	patientId: "22222222-2222-4222-8222-222222222222",
	patientName: "Тестов Иван",
	cashierFullName: "Кассир Тестовый",
	paymentMethod: "card",
	reasonCategory: "warranty_case",
	customReasonDetailsRu: "Гарантийный случай",
	defaultDoctorCommissionPct: 25,
	items: [
		{
			id: "33333333-3333-4333-8333-333333333333",
			name: "Профессиональная гигиена",
			unitPriceKop: 250000,
			unitPriceRub: 2500,
			quantity: 1,
			doctorName: "Врач Тестовый",
			doctorCommissionPct: 25,
			materialCostKop: 0,
			materialCostRub: 0,
			discountKop: 0,
			discountRub: 0,
			netAmountKop: 250000,
			netAmountRub: 2500,
			vatRate: "vat_none",
		},
	],
	refundRequests: [
		{
			itemId: "33333333-3333-4333-8333-333333333333",
			quantityToRefund: 1,
		},
	],
});

const REFUND_PAYLOAD: FiscalRefundPayloadInput = {
	clientMutationId: "01950f4b-8e2a-7c1d-9a0b-1234567890ef",
	patientId: "22222222-2222-4222-8222-222222222222",
	originalReceiptNumber: "CHK-597",
	refundCashKopecks: 0,
	refundElectronicKopecks: 250000,
	refundPrepaidKopecks: 0,
	totalRefundKopecks: 250000,
	reason: "Отказ от услуги",
	cashierFullName: "Кассир Тестовый",
	items: [
		{
			name: "Профессиональная гигиена",
			priceKopecks: 250000,
			quantity: 1,
			amountKopecks: 250000,
			subject: "service",
			method: "full_payment",
			vatRate: "vat_none",
			measure: "piece",
			taxDeductionCode: "code_1_standard",
			isUpsell: false,
			requiresAddendum: false,
			addendumConfirmed: false,
		},
	],
};

describe("Batch597 — Honest fiscalWarning & confirmationSent UI feedback", () => {
	const originalFetch = globalThis.fetch;
	const originalWindow = globalThis.window;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		KktLanPrinterService.resetCircuitBreaker();
		if (originalWindow !== undefined) {
			globalThis.window = originalWindow;
		} else {
			// @ts-expect-error cleanup test mock
			delete globalThis.window;
		}
	});

	it("1. KktLanPrinterService.printRefundReceipt & printReceipt propagate needsLedgerReconciliation and fiscalWarning", async () => {
		// @ts-expect-error force web fetch path
		delete globalThis.window;
		const serverWarning =
			"Возвратный чек уже пробит на кассе, но обновление учёта требует сверки. Не пробивайте чек повторно.";

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					status: "completed",
					refundQueueId: "rfq-reconcile-1",
					fnSerial: "9999078900012345",
					fiscalDocumentNumber: 88,
					fiscalSign: "1122334455",
					needsLedgerReconciliation: true,
					fiscalWarning: serverWarning,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const refundRes = await KktLanPrinterService.printRefundReceipt(REFUND_PAYLOAD);
		assert.equal(refundRes.success, true);
		assert.equal(refundRes.needsLedgerReconciliation, true);
		assert.equal(refundRes.fiscalWarning, serverWarning);
		assert.equal(refundRes.fiscalDocNum, "88");

		// Fallback warning when server omits fiscalWarning
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					status: "completed",
					refundQueueId: "rfq-reconcile-2",
					fiscalDocumentNumber: 89,
					fiscalSign: "6677889900",
					needsLedgerReconciliation: true,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const fallbackRes = await KktLanPrinterService.printRefundReceipt(REFUND_PAYLOAD);
		assert.equal(fallbackRes.needsLedgerReconciliation, true);
		assert.equal(fallbackRes.fiscalWarning, DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING);
		assert.doesNotMatch(fallbackRes.fiscalWarning ?? "", /54-ФЗ|ФФД|\.\.\./i);

		// printReceipt also preserves reconciliation flag
		const receiptRes = await KktLanPrinterService.printReceipt({
			operationType: "income",
			cashierFullName: "Кассир Тестовый",
			items: [{ name: "Осмотр", priceRub: 1500, quantity: 1, amountRub: 1500 }],
			totalRub: 1500,
			electronicRub: 1500,
		});
		assert.equal(receiptRes.needsLedgerReconciliation, true);
		assert.equal(receiptRes.fiscalWarning, DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING);
	});

	it("2. executeCashboxRefundApiCall preserves needsLedgerReconciliation & fiscalWarning", async () => {
		const warnMsg = "Чек возврата уже напечатан, проверьте остаток смены.";
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					status: "completed",
					fiscalDocumentNumber: 91,
					fiscalSign: "5544332211",
					needsLedgerReconciliation: true,
					fiscalWarning: warnMsg,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const apiRes = await executeCashboxRefundApiCall({
			clientMutationId: "01950f4b-8e2a-7c1d-9a0b-1234567890aa",
			invoiceId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			selectedItemIds: new Set(["33333333-3333-4333-8333-333333333333"]),
			totalRefundRub: 2500,
			paymentMethod: "card",
			reasonText: "Возврат",
		});
		assert.equal(apiRes.ok, true);
		assert.equal(apiRes.needsLedgerReconciliation, true);
		assert.equal(apiRes.fiscalWarning, warnMsg);
	});

	it("3. RefundReceiptVerificationView renders amber reconciliation alert instead of green success banner", () => {
		const warnHtml = renderToStaticMarkup(
			React.createElement(RefundReceiptVerificationView, {
				completedResult: SAMPLE_CALCULATION,
				clinicInfo: { name: "Клиника", inn: "7707083893", kpp: "770701001", address: "Москва" },
				receiptQrPayload: "",
				fiscalInfo: {
					fnSerial: "9999078900012345",
					fiscalDocNumber: "88",
					fiscalSign: "1122334455",
					isOfflineBuffered: false,
					needsLedgerReconciliation: true,
					fiscalWarning: "Чек уже напечатан. Не повторяйте печать — проверьте остаток кассы.",
				},
			}),
		);
		const bannerMatch = warnHtml.match(
			/<div[^>]*data-testid="refund-ledger-reconciliation-warning"[\s\S]*?<\/div><\/div><\/div>/,
		);
		assert.ok(bannerMatch, "Reconciliation alert banner must render");
		assert.ok(warnHtml.includes('role="alert"'));
		assert.ok(bannerMatch[0].includes("Чек напечатан — проверьте учёт"));
		assert.ok(bannerMatch[0].includes("Не повторяйте печать"));
		assert.equal(warnHtml.includes("Возврат проведён в кассе"), false);
		assert.doesNotMatch(bannerMatch[0], /54-ФЗ|ФФД/);

		const okHtml = renderToStaticMarkup(
			React.createElement(RefundReceiptVerificationView, {
				completedResult: SAMPLE_CALCULATION,
				clinicInfo: { name: "Клиника", inn: "7707083893", kpp: "770701001", address: "Москва" },
				receiptQrPayload: "",
				fiscalInfo: {
					fnSerial: "9999078900012345",
					fiscalDocNumber: "88",
					fiscalSign: "1122334455",
					isOfflineBuffered: false,
				},
			}),
		);
		assert.ok(okHtml.includes("Возврат проведён в кассе"));
		assert.equal(okHtml.includes("refund-ledger-reconciliation-warning"), false);
	});

	it("4. resolveQuickBookingToast never claims patient was notified when confirmationSent is false/omitted/unrequested", () => {
		const failedWithError = resolveQuickBookingToast(
			{ ok: true, confirmationSent: false, confirmationError: "Канал недоступен" },
			true,
		);
		assert.equal(failedWithError.tone, "warning");
		assert.ok(failedWithError.message.includes("Канал недоступен"));
		assert.equal(failedWithError.message.includes("уведомлен в чате"), false);

		const failedNoError = resolveQuickBookingToast(
			{ ok: true, confirmationSent: false },
			true,
		);
		assert.equal(failedNoError.tone, "warning");
		assert.ok(failedNoError.message.includes("сообщение не доставлено"));
		assert.equal(failedNoError.message.includes("уведомлен в чате"), false);

		const notRequested = resolveQuickBookingToast({ ok: true, confirmationSent: false }, false);
		assert.equal(notRequested.tone, "success");
		assert.ok(notRequested.message.includes("не отправляли"));
		assert.equal(notRequested.message.includes("уведомлен в чате"), false);

		const sent = resolveQuickBookingToast({ ok: true, confirmationSent: true }, true);
		assert.equal(sent.tone, "success");
		assert.ok(sent.message.includes("подтверждение отправили в чат"));

		const missingFlag = resolveQuickBookingToast({ ok: true }, true);
		assert.equal(missingFlag.tone, "info");
		assert.equal(missingFlag.message.includes("уведомлен в чате"), false);
	});
});
