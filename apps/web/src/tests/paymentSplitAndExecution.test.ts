/**
 * apps/web/src/tests/paymentSplitAndExecution.test.ts
 *
 * Unit tests for Payment Split Math, Integer-Kopeck Parity, Idempotency Locks,
 * and Canonical 54-FZ FFD 1.2 SSOT Integration (@dental/shared/fiscal).
 *
 * Mandate 8e: Cashier Autonomy (Non-blocking buyer INN for physical persons).
 * Mandate 8i: Zero Float Drift / Integer-Kopeck Math.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	autoAlignSplitRemainder,
	calculate5050Split,
	isSplitBalanced,
	rubToKopecks,
	kopecksToRub,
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

		assert.strictEqual(split.electronicRub, 2500.25);
		assert.strictEqual(split.cashRub, 2500.25);
		assert.strictEqual(split.electronicRub + split.cashRub, totalRub);

		// Kopeck validation
		const totalKop = rubToKopecks(totalRub);
		const splitKop = rubToKopecks(split.electronicRub) + rubToKopecks(split.cashRub);
		assert.strictEqual(splitKop, totalKop);
	});

	it("calculates 50/50 split with odd kopeck remainder preservation without penny loss", () => {
		const totalRub = 100.01;
		const split = calculate5050Split(totalRub);

		// 10001 kopecks: electronic = 5001 kop (50.01 RUB), cash = 5000 kop (50.00 RUB)
		assert.strictEqual(split.electronicRub, 50.01);
		assert.strictEqual(split.cashRub, 50.00);

		const totalKop = rubToKopecks(totalRub);
		const splitKop = rubToKopecks(split.electronicRub) + rubToKopecks(split.cashRub);
		assert.strictEqual(splitKop, totalKop);
		assert.strictEqual(totalKop, 10001);
	});

	it("handles zero edge case safely in 50/50 split", () => {
		const zeroSplit = calculate5050Split(0);
		assert.strictEqual(zeroSplit.electronicRub, 0);
		assert.strictEqual(zeroSplit.cashRub, 0);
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
		assert.strictEqual(result.nextCardRub, 7000);
		assert.strictEqual(result.nextCashRub, 2000);
		assert.strictEqual(result.nextCardRub + result.nextCashRub + splitDepositRub, totalDueRub);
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
		assert.strictEqual(result.nextCardRub, 3000);
		assert.strictEqual(result.nextCashRub, 2000);
		assert.strictEqual(result.nextCardRub + result.nextCashRub, totalDueRub);
	});

	it("verifies isSplitBalanced accurately across all payment tenders down to kopeck", () => {
		const totalRub = 15000;

		// Exactly balanced
		assert.strictEqual(
			isSplitBalanced(totalRub, [5000, 4000, 2000, 2000, 1000, 500, 500]),
			true,
		);

		// Underpaid by 1 kopeck (499.99 instead of 500)
		assert.strictEqual(
			isSplitBalanced(totalRub, [5000, 4000, 2000, 2000, 1000, 500, 499.99]),
			false,
		);

		// Overpaid
		assert.strictEqual(
			isSplitBalanced(totalRub, [10000, 6000]),
			false,
		);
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

		assert.strictEqual(splitSummary.isBalanced, true);
		assert.strictEqual(splitSummary.tag1031_cashRub, 5000);
		assert.strictEqual(splitSummary.tag1081_electronicRub, 10000); // card 8000 + sbp 2000
		assert.strictEqual(splitSummary.tag1215_advanceOffsetRub, 5000); // deposit 3000 + family 2000
		assert.strictEqual(splitSummary.tag1217_counterProvisionRub, 5000); // dms 4000 + cert 1000
	});

	it("validates tender parity in integer kopecks via validateTenderParity", () => {
		const validParity = validateTenderParity({
			totalDueKopecks: 1500000,
			cashKopecks: 500000,
			cardKopecks: 1000000,
		});
		assert.strictEqual(validParity.isValid, true);
		assert.strictEqual(validParity.diffKopecks, 0);

		const underAllocated = validateTenderParity({
			totalDueKopecks: 1500000,
			cashKopecks: 500000,
			cardKopecks: 999999,
		});
		assert.strictEqual(underAllocated.isValid, false);
		assert.strictEqual(underAllocated.remainingKopecks, 1);
	});

	it("never blocks physical persons for empty INN (Mandate 8e Cashier Autonomy)", () => {
		const individualNoInn = validate54FzBuyerInn("", "physical");
		assert.strictEqual(individualNoInn.isValid, true);
		assert.strictEqual(individualNoInn.isRequired, false);

		const legalEmptyInn = validate54FzBuyerInn("", "legal_entity");
		assert.strictEqual(legalEmptyInn.isValid, false);
		assert.strictEqual(legalEmptyInn.isRequired, true);

		const legalValidInn = validate54FzBuyerInn("7707083893", "legal_entity");
		assert.strictEqual(legalValidInn.isValid, true);
	});
});


describe("Payment Idempotency & Concurrency Lock Manager (Mandate 8e)", () => {
	it("generates unique UUIDv7 X-Idempotency-Key headers for mutations and reuses key across retries", async () => {
		const h1 = ensureIdempotencyHeader(undefined, "POST");
		const h2 = ensureIdempotencyHeader(undefined, "POST");
		const getHeaders = ensureIdempotencyHeader(undefined, "GET");

		const key1 = h1.get(IDEMPOTENCY_HEADER);
		const key2 = h2.get(IDEMPOTENCY_HEADER);
		assert.match(key1 ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
		assert.match(key2 ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
		assert.notStrictEqual(key1, key2);
		assert.strictEqual(getHeaders.has(IDEMPOTENCY_HEADER), false);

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

		assert.strictEqual(res.status, 200);
		assert.strictEqual(attempts, 2);
		assert.ok(seenKeys[0]);
		assert.strictEqual(seenKeys[0], seenKeys[1]);
	});

	it("requestCoalescer tracks and clears in-flight payment submission guards cleanly", async () => {
		clearInFlightRequests();
		const requestKey = `pay:patient-100:${Date.now()}`;
		assert.strictEqual(hasInFlightRequest(requestKey), false);
		assert.strictEqual(getInFlightCount(), 0);

		const pending = Promise.resolve("paid");
		setInFlightRequest(requestKey, pending);
		assert.strictEqual(hasInFlightRequest(requestKey), true);
		assert.strictEqual(getInFlightCount(), 1);

		assert.strictEqual(deleteInFlightRequest(requestKey), true);
		assert.strictEqual(hasInFlightRequest(requestKey), false);
		assert.strictEqual(getInFlightCount(), 0);
	});
});
