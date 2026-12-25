import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MaterialBomItemRow } from "../bomModules/MaterialBomItemRow.js";
import { MaterialBomServiceCard } from "../bomModules/MaterialBomServiceCard.js";
import { mapRawWarehouseItemForBom } from "../bomModules/useMaterialBomsData.js";
import type {
	ProcedureMaterialRuleViewItem,
	ServiceGroupViewItem,
} from "../bomModules/materialBomTypes.js";

function makeRule(overrides: Partial<ProcedureMaterialRuleViewItem>): ProcedureMaterialRuleViewItem {
	return {
		id: "rule-1",
		serviceId: "svc-1",
		inventoryItemId: "inv-1",
		itemName: "Композит тестовый",
		unit: "г",
		stockQuantity: 3,
		unitCostRub: "1 250,50",
		criticalThreshold: 0,
		quantityToDeduct: 1,
		...overrides,
	};
}

function renderRow(rule: ProcedureMaterialRuleViewItem): string {
	return renderToStaticMarkup(
		<table>
			<tbody>
				<MaterialBomItemRow rule={rule} onEdit={() => {}} onDelete={() => {}} />
			</tbody>
		</table>,
	);
}

function renderCard(rule: ProcedureMaterialRuleViewItem): string {
	const serviceGroup: ServiceGroupViewItem = {
		serviceId: "svc-1",
		serviceCode: "A16.07.002",
		serviceTitle: "Восстановление зуба",
		serviceCategory: "therapy",
		specialty: "therapist",
		rules: [rule],
		totalCostRub: 1250.5,
		hasDeficit: false,
	};
	return renderToStaticMarkup(
		<MaterialBomServiceCard
			serviceGroup={serviceGroup}
			onAddMaterialToService={() => {}}
			onEditRule={() => {}}
			onDeleteRule={() => {}}
		/>,
	);
}

describe("MaterialBomItemRow & MaterialBomServiceCard strict threshold parsing (no || 5 phantom)", () => {
	it("treats explicit criticalThreshold: 0 as zero (stock 3 is success, stock 0 is warning)", () => {
		const rowOk = renderRow(makeRule({ stockQuantity: 3, criticalThreshold: 0, quantityToDeduct: 1 }));
		assert.ok(rowOk.includes("--success-soft"), "stock 3 with threshold 0 must render success tone");
		assert.equal(rowOk.includes("--warn-bg"), false);

		const cardOk = renderCard(makeRule({ stockQuantity: 3, criticalThreshold: 0, quantityToDeduct: 1 }));
		assert.equal(cardOk.includes("--warn-bg"), false);

		const rowZero = renderRow(makeRule({ stockQuantity: 0, criticalThreshold: "0", quantityToDeduct: 0 }));
		assert.equal(rowZero.includes("--warn-bg"), true, "stock 0 with explicit threshold 0 must warn");
	});

	it("does not invent threshold 5 when criticalThreshold is null, undefined, empty, or corrupted", () => {
		for (const threshold of [null, undefined, "", "abc", -2]) {
			const rowHtml = renderRow(
				makeRule({ stockQuantity: 3, criticalThreshold: threshold as number | string | null | undefined, quantityToDeduct: 1 }),
			);
			assert.equal(
				rowHtml.includes("--warn-bg"),
				false,
				`MaterialBomItemRow must not invent warning threshold 5 for ${String(threshold)}`,
			);
			const cardHtml = renderCard(
				makeRule({ stockQuantity: 3, criticalThreshold: threshold as number | string | null | undefined, quantityToDeduct: 1 }),
			);
			assert.equal(
				cardHtml.includes("--warn-bg"),
				false,
				`MaterialBomServiceCard must not invent warning threshold 5 for ${String(threshold)}`,
			);
		}
	});

	it("parses Russian spaced/comma numeric strings and keeps Soft Negative Stock deficit visible", () => {
		const rowSpaced = renderRow(
			makeRule({ stockQuantity: "1 200", criticalThreshold: "1 250,50", unitCostRub: "1 250,50", quantityToDeduct: "1" }),
		);
		assert.equal(rowSpaced.includes("--warn-bg"), true, "1 200 <= 1 250,50 should warn");
		assert.equal(rowSpaced.includes("NaN"), false);

		const rowDeficit = renderRow(
			makeRule({ stockQuantity: -2, criticalThreshold: 0, quantityToDeduct: 1 }),
		);
		assert.equal(rowDeficit.includes("--bad-bg"), true, "negative stock -2 < 1 must render danger badge");
		assert.equal(rowDeficit.includes("NaN"), false);
	});

	it("mapRawWarehouseItemForBom keeps null/undefined/empty/garbage criticalThreshold as null (never 0) while preserving explicit 0", () => {
		for (const rawThreshold of [null, undefined, "", "   ", "abc", -5]) {
			const mapped = mapRawWarehouseItemForBom({
				id: "inv-null",
				name: "Перчатки",
				stockQuantity: 0,
				criticalThreshold: rawThreshold,
				unitCostRub: "1 250,50",
				updatedAt: "2026-12-25T00:00:00Z",
				unit: "уп.",
			});
			assert.equal(
				mapped.criticalThreshold,
				null,
				`Expected null criticalThreshold for ${String(rawThreshold)}, got ${String(mapped.criticalThreshold)}`,
			);
			assert.equal(mapped.stockQuantity, 0);
			assert.equal(mapped.unitCostRub, "1250.5");
		}

		const explicitZeroNum = mapRawWarehouseItemForBom({
			id: "inv-zero-num",
			name: "Бонд",
			stockQuantity: "1 200",
			criticalThreshold: 0,
			unitCostRub: 0,
		});
		assert.equal(explicitZeroNum.criticalThreshold, 0);
		assert.equal(explicitZeroNum.stockQuantity, 1200);

		const explicitZeroStr = mapRawWarehouseItemForBom({
			id: "inv-zero-str",
			name: "Адгезив",
			stockQuantity: -3,
			criticalThreshold: "0",
			unitCostRub: "450,25",
		});
		assert.equal(explicitZeroStr.criticalThreshold, 0);
		assert.equal(explicitZeroStr.stockQuantity, -3);
		assert.equal(explicitZeroStr.unitCostRub, "450.25");

		const positiveThreshold = mapRawWarehouseItemForBom({
			id: "inv-pos",
			name: "Композит",
			currentQty: "10,5",
			minQty: "2,5",
			unitCostRub: "3 500",
		});
		assert.equal(positiveThreshold.stockQuantity, 10.5);
		assert.equal(positiveThreshold.criticalThreshold, 2.5);
		assert.equal(positiveThreshold.unitCostRub, "3500");
	});
});
