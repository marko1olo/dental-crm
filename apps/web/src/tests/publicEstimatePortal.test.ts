import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateEstimateItemNet,
	calculateEstimateTotals,
	computeEstimateDocumentHash,
	type PublicEstimateDetail,
	type PublicEstimateItem,
	type PublicEstimateMeta,
} from "@dental/shared";

describe("PublicEstimatePortal - Financial Totals, Discounts & 2FA Hashing", () => {
	it("correctly computes net line totals with discounts", () => {
		const itemWithoutDiscount: PublicEstimateItem = {
			id: "i1",
			title: "КЛКТ",
			tooth_number: null,
			quantity: 1,
			unit_price_kopecks: 450_000,
			line_total_kopecks: 450_000,
			discount_kopecks: 0,
			net_line_total_kopecks: 450_000,
		};
		assert.equal(calculateEstimateItemNet(itemWithoutDiscount), 450_000);

		const itemWithDiscount: PublicEstimateItem = {
			id: "i2",
			title: "Коронка ZrO2",
			tooth_number: 16,
			quantity: 2,
			unit_price_kopecks: 2_500_000,
			line_total_kopecks: 5_000_000,
			discount_kopecks: 500_000,
			net_line_total_kopecks: 4_500_000,
		};
		assert.equal(calculateEstimateItemNet(itemWithDiscount), 4_500_000);
	});

	it("calculates multi-item estimate subtotal, discount and grand total", () => {
		const items: PublicEstimateItem[] = [
			{
				id: "i1",
				title: "Консультация",
				tooth_number: null,
				quantity: 1,
				unit_price_kopecks: 200_000,
				line_total_kopecks: 200_000,
				discount_kopecks: 50_000,
				net_line_total_kopecks: 150_000,
			},
			{
				id: "i2",
				title: "Пломбирование",
				tooth_number: 24,
				quantity: 2,
				unit_price_kopecks: 700_000,
				line_total_kopecks: 1_400_000,
				discount_kopecks: 100_000,
				net_line_total_kopecks: 1_300_000,
			},
		];

		const totals = calculateEstimateTotals(items);
		assert.equal(totals.subtotal, 1_600_000);
		assert.equal(totals.discount, 150_000);
		assert.equal(totals.total, 1_450_000);
	});

	it("generates deterministic tamper-proof SHA-256 document signature hash", () => {
		const estimate = {
			id: "est-123",
			estimate_number: "СМ-2026/001",
			total_kopecks: 1_450_000,
			items: [
				{ id: "i1", net_line_total_kopecks: 150_000 },
				{ id: "i2", net_line_total_kopecks: 1_300_000 },
			],
		};

		const sig = {
			signed_by_name: "Иван Иванов",
			signed_at_iso: "2026-08-27T10:00:00.000Z",
			signature_png: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
		};

		const hash1 = computeEstimateDocumentHash(estimate, sig);
		const hash2 = computeEstimateDocumentHash(estimate, sig);

		assert.ok(hash1.length === 64);
		assert.equal(hash1, hash2);

		// Any modification changes hash
		const tamperedEstimate = {
			...estimate,
			total_kopecks: 1_000_000,
		};
		const tamperedHash = computeEstimateDocumentHash(tamperedEstimate, sig);
		assert.notEqual(hash1, tamperedHash);
	});
});
