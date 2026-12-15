import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	parseAcquiringReconcileInputOutsideTx,
	SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS,
} from "../financialArmorService.js";
import {
	addDaysToYmd,
	formatYmdInTimeZone,
	isAcquiringDiscrepancyOlderThan24h,
	matchAcquiringTransactions,
} from "../financialArmorModules/acquiringMatcher.pure.js";
import {
	extractPaymentRefs,
	parseAcquiringReconcileInputOutsideTx as parsePure,
	parseTimestampStrict,
	splitCsvLine,
} from "../financialArmorModules/acquiringParser.pure.js";

describe("Financial Armor Pure Parser & 3-Level Acquiring Matcher (6G)", () => {
	it("facade re-exports pure parser and threshold constant", () => {
		assert.equal(parseAcquiringReconcileInputOutsideTx, parsePure);
		assert.equal(SHIFT_DISCREPANCY_ALERT_THRESHOLD_KOPECKS, 10_000);
	});

	it("splits quoted CSV lines with escaped quotes and parses timestamps strictly", () => {
		assert.deepEqual(
			splitCsvLine('2026-12-14T10:00:00Z,"1,500.50","RRN""123",sbp1', ","),
			["2026-12-14T10:00:00Z", "1,500.50", 'RRN"123', "sbp1"],
		);
		assert.ok(parseTimestampStrict("2026-12-14T10:00:00Z") instanceof Date);
		assert.equal(parseTimestampStrict("not-a-timestamp"), null);
	});

	it("parses acquiring CSV with rublesToKopecks and terminalItems, rejecting invalid item timestamps", () => {
		const parsed = parseAcquiringReconcileInputOutsideTx({
			provider: "sberbank",
			terminalItems: [
				{
					externalTransactionId: "EXT-1",
					rrn: "RRN-001",
					grossAmountKopecks: 150_000,
					transactedAt: "2026-12-14T10:00:00Z",
				},
			],
			rawCsv: [
				"transacted_at;amount_rub;rrn;sbp_operation_id;external_transaction_id",
				"2026-12-14T10:05:00Z;2 500,50;RRN-002;;EXT-2",
				"invalid-date;100;RRN-BAD;;",
				"2026-12-14T10:06:00Z;0;RRN-ZERO;;",
			].join("\n"),
		});

		assert.equal(parsed.items.length, 2);
		assert.equal(parsed.items[0]?.grossAmountKopecks, 150_000);
		assert.equal(parsed.items[1]?.grossAmountKopecks, 250_050);
		assert.equal(parsed.items[1]?.rrn, "RRN-002");
		assert.equal(parsed.terminalTotalKopecks, 400_050);

		assert.throws(() =>
			parseAcquiringReconcileInputOutsideTx({
				provider: "sberbank",
				terminalItems: [
					{
						grossAmountKopecks: 100,
						transactedAt: "bad-ts",
					},
				],
			}),
		);
	});

	it("extracts RRN, SBP operation ID, and externalTransactionId from receipt, clientMutationId, and note", () => {
		const fromReceipt = extractPaymentRefs({
			clientMutationId: null,
			note: null,
			fiscalReceipt: {
				externalRrn: "  123456789012 ",
				operationId: "SBP-OP-99",
				externalTransactionId: "TX-88",
			},
		});
		assert.deepEqual(fromReceipt, {
			rrn: "123456789012",
			sbpOperationId: "SBP-OP-99",
			externalTransactionId: "TX-88",
		});

		const fromMutationAndNote = extractPaymentRefs({
			clientMutationId: "sbp:SBP_MUT_1",
			note: "Оплата по терминалу RRN: AB123456",
			fiscalReceipt: null,
		});
		assert.deepEqual(fromMutationAndNote, {
			rrn: "AB123456",
			sbpOperationId: "SBP_MUT_1",
			externalTransactionId: null,
		});
	});

	it("performs 3-level acquiring matching: RRN exact, amount_mismatch, 180s window boundary, and unmatched buckets", () => {
		const baseMs = Date.parse("2026-12-14T10:00:00Z");
		const { items: parsedItems } = parseAcquiringReconcileInputOutsideTx({
			provider: "tbank",
			terminalItems: [
				{
					rrn: "RRN-EXACT",
					grossAmountKopecks: 100_000,
					transactedAt: new Date(baseMs).toISOString(),
				},
				{
					sbpOperationId: "SBP-DIFF",
					grossAmountKopecks: 200_000,
					transactedAt: new Date(baseMs + 10_000).toISOString(),
				},
				{
					grossAmountKopecks: 300_000,
					transactedAt: new Date(baseMs + 180_000).toISOString(), // exact 180s boundary -> matches
				},
				{
					grossAmountKopecks: 400_000,
					transactedAt: new Date(baseMs + 180_001).toISOString(), // 180.001s -> misses!
				},
			],
		});

		const crmCandidates = [
			{
				id: "pay-1",
				amountKopecks: 100_000,
				paidAt: new Date(baseMs),
				method: "card",
				rrn: "RRN-EXACT",
				sbpOperationId: null,
				externalTransactionId: null,
			},
			{
				id: "pay-2",
				amountKopecks: 199_900,
				paidAt: new Date(baseMs + 10_000),
				method: "online",
				rrn: null,
				sbpOperationId: "SBP-DIFF",
				externalTransactionId: null,
			},
			{
				id: "pay-3",
				amountKopecks: 300_000,
				paidAt: new Date(baseMs),
				method: "card",
				rrn: null,
				sbpOperationId: null,
				externalTransactionId: null,
			},
			{
				id: "pay-4",
				amountKopecks: 400_000,
				paidAt: new Date(baseMs),
				method: "card",
				rrn: null,
				sbpOperationId: null,
				externalTransactionId: null,
			},
		];

		const summary = matchAcquiringTransactions(
			parsedItems,
			crmCandidates,
			999_900,
			1_000_000,
		);

		assert.equal(summary.matchedCount, 2);
		assert.equal(summary.mismatchCount, 1);
		assert.equal(summary.unmatchedTerminalCount, 1);
		assert.equal(summary.unmatchedCrmCount, 1);
		assert.equal(summary.deltaKopecks, 100);
		assert.equal(summary.hasDiscrepancy, true);

		const mismatch = summary.builtItems.find((i) => i.paymentId === "pay-2");
		assert.equal(mismatch?.matchStatus, "amount_mismatch");
	});

	it("computes clinic timezone dates and 24h unresolved discrepancy age accurately", () => {
		const instant = new Date("2026-12-14T20:00:00Z"); // 2026-12-15 06:00 in Vladivostok
		assert.equal(formatYmdInTimeZone(instant, "Europe/Moscow"), "2026-12-14");
		assert.equal(formatYmdInTimeZone(instant, "Asia/Vladivostok"), "2026-12-15");
		assert.equal(addDaysToYmd("2026-03-01", -1), "2026-02-28");

		assert.equal(
			isAcquiringDiscrepancyOlderThan24h("2026-12-14", [], "Europe/Moscow", instant),
			false,
		);
		assert.equal(
			isAcquiringDiscrepancyOlderThan24h("2026-12-13", [], "Asia/Vladivostok", instant),
			true,
		);
		assert.equal(
			isAcquiringDiscrepancyOlderThan24h(
				"2026-12-14",
				[
					{
						index: 0,
						externalTransactionId: null,
						rrn: null,
						sbpOperationId: null,
						grossAmountKopecks: 1000,
						transactedAt: new Date(instant.getTime() - 24 * 60 * 60 * 1000),
						rawPayload: {},
					},
				],
				"Europe/Moscow",
				instant,
			),
			true,
		);
	});
});
