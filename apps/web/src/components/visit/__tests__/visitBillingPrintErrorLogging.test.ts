/**
 * S23-11 · visitBillingPrint must not swallow the print error.
 *
 * Invariants (E6, reference: DentePrintEngine.ts error handling):
 * 1. printHtmlWithPopupFallback rejection → clientLogger.error receives the original error.
 * 2. User sees an error toast (not silence) on failure.
 * 3. Success path still shows the success toast.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, mock } from "node:test";
import { printVisitBillingEstimate } from "../visitBillingPrint.js";
import { hardwarePrinter } from "../../../services/hardware/HardwarePrinter.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import type { VisitBillingServiceItem, VisitBillingTotals } from "../visitBillingTypes.js";

interface ToastEvent {
	text: string;
	type: string;
}

function makeParams() {
	const services: VisitBillingServiceItem[] = [
		{
			id: "svc-1",
			code804n: "4101040",
			title: "Пломбировка зуба",
			toothCode: "11",
			quantity: 1,
			unitPriceRub: 3500,
		},
	];
	const totals: VisitBillingTotals = {
		rawTotalRub: 3500,
		discountRub: 0,
		totalDueRub: 3500,
		effectiveDiscountPercent: 0,
		isWarranty100: false,
		itemsCount: 1,
	};
	return {
		services,
		totals,
		clinicLegalName: "ООО Клиника",
		patientName: "Тестов Тест",
		doctorName: "Докторов Доктор",
	};
}

describe("S23-11 · visitBillingPrint error logging", () => {
	let toasts: ToastEvent[] = [];
	let unsubscribe: (() => void) | null = null;
	let errorSpy: ReturnType<typeof import("node:test").mock.method> | null = null;

	beforeEach(() => {
		toasts = [];
		unsubscribe = onClinicEvent("toast:show", (detail) => {
			toasts.push({ text: detail.text, type: detail.type });
		});
	});

	afterEach(() => {
		unsubscribe?.();
		unsubscribe = null;
		errorSpy?.mock.restore();
		errorSpy = null;
	});

	test("print failure logs the original error via clientLogger and shows an error toast", async () => {
		const failure = new Error("printer unavailable");
		const printSpy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", () =>
			Promise.reject(failure),
		);
		errorSpy = mock.method(clientLogger, "error", () => ({}));

		printVisitBillingEstimate(makeParams());
		await new Promise((resolve) => setTimeout(resolve, 20));

		assert.equal(printSpy.mock.callCount(), 1, "print attempt happened");
		assert.equal(errorSpy.mock.callCount(), 1, "clientLogger.error must be called exactly once");
		const logged = errorSpy.mock.calls[0];
		assert.match(String(logged.arguments[0]), /visitBillingPrint|Смета/i);
		assert.ok(
			logged.arguments[1] === failure || (logged.arguments[1] as Error)?.message === failure.message,
			"the original error object must reach clientLogger.error, not be discarded",
		);
		assert.ok(
			toasts.some((t) => t.type === "error" && t.text.includes("печать")),
			`error toast must be shown for the user, got: ${JSON.stringify(toasts)}`,
		);
		printSpy.mock.restore();
	});

	test("print success still shows the success toast and logs no error", async () => {
		const printSpy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", () =>
			Promise.resolve({ printed: true }),
		);
		errorSpy = mock.method(clientLogger, "error", () => ({}));

		printVisitBillingEstimate(makeParams());
		await new Promise((resolve) => setTimeout(resolve, 20));

		assert.equal(printSpy.mock.callCount(), 1);
		assert.equal(errorSpy.mock.callCount(), 0, "no error logged on success");
		assert.ok(
			toasts.some((t) => t.type === "success" && t.text.includes("печать")),
			`success toast expected, got: ${JSON.stringify(toasts)}`,
		);
		printSpy.mock.restore();
	});
});
