import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BatchTrackingItemCard } from "../batchTrackingModules/BatchTrackingItemCard.js";
import { useWarehouseBatchData } from "../batchTrackingModules/useWarehouseBatchData.js";
import { useInventoryViewAudit } from "../viewModules/useInventoryViewAudit.js";
import type { InventoryItem } from "../useInventoryLogic.js";

describe("Warehouse batch tracking & audit initial doc honesty (Layer-0)", () => {
	const itemWithoutLotOrExpiry: InventoryItem = {
		id: "11111111-2222-4333-8444-555555555555",
		sku: "TEST-001",
		name: "Композитный шприц без партии",
		category: "material",
		unit: "шт.",
		stockQuantity: 3,
		criticalThreshold: 1,
		unitCostRub: "950.00",
		lotNumber: "",
		expirationDate: "",
		updatedAt: "2026-12-29T00:00:00.000Z",
	};

	it("useWarehouseBatchData leaves lot/expiry empty and marks fefoStatus='unknown' without ПАРТИЯ- or false expired/good", () => {
		const holder: { current: ReturnType<typeof useWarehouseBatchData> | null } = { current: null };
		const Harness: React.FC = () => {
			holder.current = useWarehouseBatchData([itemWithoutLotOrExpiry], itemWithoutLotOrExpiry, false);
			return null;
		};

		renderToStaticMarkup(React.createElement(Harness));
		const result = holder.current;
		assert.ok(result, "Harness must capture hook output");
		assert.equal(result.filteredBatches.length, 1);
		const batch = result.filteredBatches[0];
		assert.ok(batch, "Batch must exist");
		assert.equal(batch.lotNumber, "");
		assert.equal(batch.lotNumber.includes("ПАРТИЯ-"), false);
		assert.equal(batch.expirationDate, "");
		assert.equal(batch.expirationDate.includes("2027-12-31"), false);
		assert.equal(batch.fefoStatus, "unknown");
		assert.equal(batch.fefoBadge, "Срок не указан");
		assert.equal(result.stats.expired, 0);
		assert.equal(result.stats.warning, 0);
		assert.equal(result.stats.good, 0);

		const cardHtml = renderToStaticMarkup(
			React.createElement(BatchTrackingItemCard, {
				batch,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(cardHtml.includes("Серия не указана"));
		assert.ok(cardHtml.includes("Срок не указан"));
		assert.equal(cardHtml.includes("Серия: "), false);
		assert.equal(cardHtml.includes("Годен до"), false);
		assert.equal(cardHtml.includes("ПАРТИЯ-"), false);
		assert.equal(cardHtml.includes("2027-12-31"), false);
	});

	it("useInventoryViewAudit leaves batchNumber and expiryDate empty with fefoStatus='unknown'", () => {
		const holder: { current: ReturnType<typeof useInventoryViewAudit> | null } = { current: null };
		const Harness: React.FC = () => {
			holder.current = useInventoryViewAudit(
				"org-test",
				[itemWithoutLotOrExpiry],
				(h) => h ?? {},
				() => {},
			);
			return null;
		};

		renderToStaticMarkup(React.createElement(Harness));
		const result = holder.current;
		assert.ok(result, "Harness must capture hook output");
		assert.equal(result.auditInitialDoc.items.length, 1);
		const line = result.auditInitialDoc.items[0];
		assert.ok(line, "Audit line must exist");
		assert.equal(line.batchNumber, "");
		assert.equal(line.batchNumber.includes("ПАРТИЯ-"), false);
		assert.equal(line.expiryDate, "");
		assert.equal(line.expiryDate.includes("2027-12-31"), false);
		assert.equal(line.fefoStatus, "unknown");
	});
});
