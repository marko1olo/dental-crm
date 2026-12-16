/**
 * apps/web/src/tests/paymentSplitAndExecution.test.ts
 *
 * Unit tests for Payment Split Math, Integer-Kopeck Parity, Idempotency Locks,
 * and Canonical 54-FZ FFD 1.2 SSOT Integration (@dental/shared/fiscal).
 *
 * Mandate 8e: Cashier Autonomy (Non-blocking buyer INN for physical persons).
 * Mandate 8i: Zero Float Drift / Integer-Kopeck Math.
 */

import { describe, expect, it } from "vitest";
import {
	autoAlignSplitRemainder,
	calculate5050Split,
	isSplitBalanced,
	rublesToKopecks,
	kopecksToRubles,
} from "@dental/shared";
import { validate54FzBuyerInn } from "../components/finance/cashboxInnValidation.js";
import {
	calculateCanonicalSplit,
	validateTenderParity,
} from "@dental/shared/fiscal";
import {
	ensureIdempotencyHeader,
	IDEMPOTENCY_HEADER,
	resilientFetch,
} from "../lib/resilience/apiClientResilience";
import {
	clearInFlightRequests,
	deleteInFlightRequest,
	getInFlightCount,
	hasInFlightRequest,
	setInFlightRequest,
} from "../lib/apiCache/requestCoalescer";

describe("Payment Split Math & Kopeck Parity (Mandate 8i)", () => {
	it("calculates 50/50 split with exact kopeck parity for even amounts", () => {
		const totalRub = 5000.50;
		const split = calculate5050Split(totalRub);

		expect(split.electronicRub).toBe(2500.25);
		expect(split.cashRub).toBe(2500.25);
		expect(split.electronicRub + split.cashRub).toBe(totalRub);

		// Kopeck validation
		const totalKop = rublesToKopecks(totalRub);
		const splitKop = rublesToKopecks(split.electronicRub) + rublesToKopecks(split.cashRub);
		expect(splitKop).toBe(totalKop);
	});

	it("calculates 50/50 split with odd kopeck remainder preservation without penny loss", () => {
		const totalRub = 100.01;
		const split = calculate5050Split(totalRub);

		// 10001 kopecks: electronic = 5001 kop (50.01 RUB), cash = 5000 kop (50.00 RUB)
		expect(split.electronicRub).toBe(50.01);
		expect(split.cashRub).toBe(50.00);

		const totalKop = rublesToKopecks(totalRub);
		const splitKop = rublesToKopecks(split.electronicRub) + rublesToKopecks(split.cashRub);
		expect(splitKop).toBe(totalKop);
		expect(totalKop).toBe(10001);
	});

	it("handles zero edge case safely in 50/50 split", () => {
		const zeroSplit = calculate5050Split(0);
		expect(zeroSplit.electronicRub).toBe(0);
		expect(zeroSplit.cashRub).toBe(0);
	});

	it("correctly auto-aligns split remainder to card when under-allocated", () => {
		const totalDueRub = 10000;
		const splitCardRub = 3000;
		const splitCashRub = 2000;
		const splitDepositRub = 1000;
		const totalAllocatedRub = splitCardRub + splitCashRub + splitDepositRub; // 6000

		const result = autoAlignSplitRemainder({
			totalDueRub,
			totalAllocatedRub,
			splitCardRub,
			splitCashRub,
			splitDepositRub,
		});

		// 4000 diff added to card (3000 + 4000 = 7000)
		expect(result.nextCardRub).toBe(7000);
		expect(result.nextCashRub).toBe(2000);
		expect(result.nextCardRub + result.nextCashRub + splitDepositRub).toBe(totalDueRub);
	});

	it("correctly auto-aligns split remainder when over-allocated (excess reduction)", () => {
		const totalDueRub = 5000;
		const splitCardRub = 4000;
		const splitCashRub = 2000;
		const totalAllocatedRub = 6000; // 1000 excess

		const result = autoAlignSplitRemainder({
			totalDueRub,
			totalAllocatedRub,
			splitCardRub,
			splitCashRub,
		});

		// Excess 1000 deducted from card: 4000 - 1000 = 3000
		expect(result.nextCardRub).toBe(3000);
		expect(result.nextCashRub).toBe(2000);
		expect(result.nextCardRub + result.nextCashRub).toBe(totalDueRub);
	});

	it("verifies isSplitBalanced accurately across all payment tenders down to kopeck", () => {
		const totalRub = 15000;

		// Exactly balanced
		expect(
			isSplitBalanced(totalRub, [5000, 4000, 2000, 2000, 1000, 500, 500]),
		).toBe(true);

		// Underpaid by 1 kopeck (499.99 instead of 500)
		expect(
			isSplitBalanced(totalRub, [5000, 4000, 2000, 2000, 1000, 500, 499.99]),
		).toBe(false);

		// Overpaid
		expect(
			isSplitBalanced(totalRub, [10000, 6000]),
		).toBe(false);
	});
});

describe("Canonical 54-FZ FFD 1.2 SSOT Integration (@dental/shared/fiscal)", () => {
	it("maps multi-tender split to statutory FFD 1.2 tags (1031, 1081, 1215, 1217) with exact kopeck parity", () => {
		const splitSummary = calculateCanonicalSplit({
			totalDueRub: 25000,
			cashRub: 5000,
			cardRub: 8000,
			sbpRub: 2000,
			depositRub: 3000,
			familyWalletRub: 2000,
			insuranceRub: 4000,
			certificateRub: 1000,
		});

		expect(splitSummary.isBalanced).toBe(true);
		expect(splitSummary.tag1031_cashRub).toBe(5000);
		expect(splitSummary.tag1081_electronicRub).toBe(10000); // card 8000 + sbp 2000
		expect(splitSummary.tag1215_advanceOffsetRub).toBe(5000); // deposit 3000 + family 2000
		expect(splitSummary.tag1217_counterProvisionRub).toBe(5000); // dms 4000 + cert 1000
	});

	it("validates tender parity in integer kopecks via validateTenderParity", () => {
		const validParity = validateTenderParity({
			totalDueKopecks: 1500000,
			cashKopecks: 500000,
			cardKopecks: 1000000,
		});
		expect(validParity.isValid).toBe(true);
		expect(validParity.diffKopecks).toBe(0);

		const underAllocated = validateTenderParity({
			totalDueKopecks: 1500000,
			cashKopecks: 500000,
			cardKopecks: 999999,
		});
		expect(underAllocated.isValid).toBe(false);
		expect(underAllocated.remainingKopecks).toBe(1);
	});

	it("never blocks physical persons for empty INN (Mandate 8e Cashier Autonomy)", () => {
		const individualNoInn = validate54FzBuyerInn("", "physical");
		expect(individualNoInn.isValid).toBe(true);
		expect(individualNoInn.isRequired).toBe(false);

		const legalEmptyInn = validate54FzBuyerInn("", "legal_entity");
		expect(legalEmptyInn.isValid).toBe(false);
		expect(legalEmptyInn.isRequired).toBe(true);

		const legalValidInn = validate54FzBuyerInn("7707083893", "legal_entity");
		expect(legalValidInn.isValid).toBe(true);
	});
});


describe("Payment Idempotency & Concurrency Lock Manager (Mandate 8e)", () => {
	it("generates unique UUIDv7 X-Idempotency-Key headers for mutations and reuses key across retries", async () => {
		const h1 = ensureIdempotencyHeader(undefined, "POST");
		const h2 = ensureIdempotencyHeader(undefined, "POST");
		const getHeaders = ensureIdempotencyHeader(undefined, "GET");

		const key1 = h1.get(IDEMPOTENCY_HEADER);
		const key2 = h2.get(IDEMPOTENCY_HEADER);
		expect(key1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
		expect(key2).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
		expect(key1).not.toBe(key2);
		expect(getHeaders.has(IDEMPOTENCY_HEADER)).toBe(false);

		const seenKeys: string[] = [];
		let attempts = 0;
		const res = await resilientFetch(
			"http://127.0.0.1:4100/api/payments",
			{ method: "POST", body: JSON.stringify({ patientId: "patient-100", amountKopecks: 500_000 }) },
			{
				maxRetries: 1,
				retryDelays: [1],
				applyJitter: false,
				skipCircuitBreaker: true,
				fetchFn: async (_input, init) => {
					attempts += 1;
					const hdrs = new Headers(init?.headers);
					seenKeys.push(hdrs.get(IDEMPOTENCY_HEADER) ?? "");
					if (attempts === 1) return new Response("Bad Gateway", { status: 502 });
					return new Response(JSON.stringify({ ok: true }), { status: 200 });
				},
			},
		);

		expect(res.status).toBe(200);
		expect(attempts).toBe(2);
		expect(seenKeys[0]).toBeTruthy();
		expect(seenKeys[0]).toBe(seenKeys[1]);
	});

	it("requestCoalescer tracks and clears in-flight payment submission guards cleanly", async () => {
		clearInFlightRequests();
		const requestKey = `pay:patient-100:${Date.now()}`;
		expect(hasInFlightRequest(requestKey)).toBe(false);
		expect(getInFlightCount()).toBe(0);

		const pending = Promise.resolve("paid");
		setInFlightRequest(requestKey, pending);
		expect(hasInFlightRequest(requestKey)).toBe(true);
		expect(getInFlightCount()).toBe(1);

		expect(deleteInFlightRequest(requestKey)).toBe(true);
		expect(hasInFlightRequest(requestKey)).toBe(false);
		expect(getInFlightCount()).toBe(0);
	});
});
