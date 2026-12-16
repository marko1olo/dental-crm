import assert from "node:assert/strict";
import { test } from "node:test";
import { sumPaymentFlowBigInt } from "@dental/shared";
import { bigintToSafeKopecks } from "../../routes/billingRoutes/invoiceBalanceReconciler.js";

/**
 * Regression guards for the billing invoice-balance SSOT:
 * - invoicePayWrapper and invoiceBalanceReconciler must agree on ledger math
 *   (in-place refunds = positive rows with status "refunded" contribute 0).
 * - bigint kopecks must never round-trip through Number() unchecked.
 */

test("bigintToSafeKopecks passes safe values through exactly", () => {
	assert.equal(bigintToSafeKopecks(0n), 0);
	assert.equal(bigintToSafeKopecks(12345n), 12345);
	assert.equal(bigintToSafeKopecks(-98765n), -98765);
	assert.equal(bigintToSafeKopecks(BigInt(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
	assert.equal(bigintToSafeKopecks(-BigInt(Number.MAX_SAFE_INTEGER)), -Number.MAX_SAFE_INTEGER);
});

test("bigintToSafeKopecks clamps beyond MAX_SAFE_INTEGER instead of losing kopecks", () => {
	const huge = BigInt(Number.MAX_SAFE_INTEGER) * 100n;
	assert.equal(bigintToSafeKopecks(huge), Number.MAX_SAFE_INTEGER);
	assert.equal(bigintToSafeKopecks(-huge), -Number.MAX_SAFE_INTEGER);
	// Contrast with the naive conversion this replaces:
	assert.notEqual(Number(huge), huge);
});

test("ledger mode treats in-place refunds (positive rows, status refunded) as zero contribution", () => {
	const rows = [
		{ amountKopecks: 10000n, status: "paid" },
		// In-place refund: positive amountKopecks with status refunded — must NOT
		// inflate net paid (the old wrapper math treated Math.abs as a refund only
		// when negative, so it overcharged remaining balance the other way).
		{ amountKopecks: 4000n, status: "refunded" },
	];
	const flow = sumPaymentFlowBigInt(rows, "ledger");
	assert.equal(flow.netKopecks, 10000n);
	assert.equal(flow.paidKopecks, 10000n);
});

test("ledger mode deducts negative counter-entry refunds", () => {
	const rows = [
		{ amountKopecks: 10000n, status: "paid" },
		{ amountKopecks: -4000n, status: "refunded" },
	];
	const flow = sumPaymentFlowBigInt(rows, "ledger");
	assert.equal(flow.netKopecks, 6000n);
});
