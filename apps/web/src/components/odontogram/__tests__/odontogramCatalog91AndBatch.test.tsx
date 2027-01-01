import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseDentalFormulaShorthand } from "@dental/shared";
import {
	dispatchOdontogramQuickBatch,
	OdontogramActiveViewSlot,
} from "../OdontogramActiveViewSlot";
import {
	applyCatalogDefectChoice,
	type CatalogDefectOption,
	mapToothDefectsApiItems,
	OdontogramStampPalette,
} from "../OdontogramStampPalette";

describe("Odontogram 91 Defects Catalog, Single-Fire Stamp & Batch Quick Input", () => {
	it("loads 91 defects into OdontogramStampPalette, renders popover, and applies defect cleanly", () => {
		const apiDefects = Array.from({ length: 91 }, (_, i) => ({
			id: i + 1,
			name: i === 89 ? "Клиновидный дефект (StomX 90)" : `Патология #${i + 1}`,
			alias: `D${i + 1}`,
			type: "outpatient",
			key: "require_treatment",
			color: "red",
		}));

		const mappedDefects = mapToothDefectsApiItems(apiDefects);
		assert.equal(mappedDefects.length, 91);
		const item90 = mappedDefects.find((d) => d.alias === "D90");
		assert.ok(item90, "Item #90 from 91-item catalog must map cleanly");
		assert.equal(item90.id, 90);

		const paletteHtml = renderToStaticMarkup(
			<OdontogramStampPalette
				activeStampTool={null}
				setActiveStampTool={() => {}}
				selectedTeeth={[16]}
				initialCatalogOpen={true}
				initialCatalogDefects={mappedDefects}
				onQuickStateChange={() => {}}
				handleQuickTriggerState={() => {}}
			/>,
		);
		assert.ok(paletteHtml.includes('data-testid="odontogram-all-defects-trigger"'), "Trigger button must render");
		assert.ok(paletteHtml.includes('data-defect-count="91"'), `Expected 91 defects metadata on trigger`);
		assert.ok(paletteHtml.includes("Диагнозы и услуги"), "Trigger label must use human clinical wording");
		assert.ok(paletteHtml.includes('data-testid="odontogram-all-defects-popover"'), "Popover must render when opened");
		assert.ok(paletteHtml.includes('data-testid="catalog-defect-item-D90"'), "Item #90 must render in catalog popover");

		const quickCalls: Array<{ targets: number[]; state: string }> = [];
		const appliedDefects: CatalogDefectOption[] = [];

		applyCatalogDefectChoice({
			defect: item90,
			selectedTeeth: [16],
			onQuickStateChange: (targets, state) => {
				quickCalls.push({ targets, state });
			},
			handleQuickTriggerState: () => {},
			onApplyCatalogDefect: (defect) => {
				appliedDefects.push(defect);
			},
		});

		assert.equal(quickCalls.length, 1, "Applying catalog defect must trigger onQuickStateChange strictly once");
		assert.deepEqual(quickCalls[0]?.targets, [16]);
		assert.equal(appliedDefects.length, 1);
		assert.equal(appliedDefects[0]?.id, 90);
		assert.equal(appliedDefects[0]?.alias, "D90");
	});

	it("renders quick triggers & OdontogramQuickTextInput and sends 1 grouped batch call for multi-tooth shorthand", () => {
		const stateCalls: Array<{ targets: number[]; state: string; surfaces?: readonly string[] | undefined }> = [];
		const onQuickStateChange = (targets: number[], state: string, surfaces?: readonly string[] | undefined) => {
			stateCalls.push({ targets, state, surfaces });
		};

		const slotHtml = renderToStaticMarkup(
			<OdontogramActiveViewSlot
				activeMode="compact_clinical"
				sharedViewProps={{
					teethData: [{ toothNumber: 16, state: "Healthy" }],
					selectedTeeth: [16, 17],
					onSelectTeethGroup: () => {},
					onClearSelection: () => {},
					onInvertSelection: () => {},
				}}
				showPulpAndCanals={false}
				onQuickStateChange={onQuickStateChange}
				activeStampTool={null}
				setActiveStampTool={() => {}}
				handleQuickTriggerState={(state) => {
					onQuickStateChange([16, 17], state, []);
				}}
				selectedTeeth={[16, 17]}
				isLiveInvoiceOpen={false}
				setIsLiveInvoiceOpen={() => {}}
				teethData={[{ toothNumber: 16, state: "Healthy" }]}
			/>,
		);

		assert.ok(slotHtml.includes('data-testid="quick-trigger-caries-btn"'), "Caries stamp button must render");
		assert.ok(slotHtml.includes('data-testid="odontogram-quick-text-input"'), "OdontogramQuickTextInput must render");
		assert.ok(slotHtml.includes('data-testid="odontogram-quick-input-apply-btn"'), "Quick text apply button must render");
		assert.equal(stateCalls.length, 0);

		const parsed = parseDentalFormulaShorthand("16, 17, 26 кариес");
		assert.equal(parsed.items.length, 3);
		const batch = parsed.items.map((it) => ({
			toothNumber: it.toothNumber,
			state: it.state,
			...(it.surfaces ? { surfaces: [...it.surfaces] } : {}),
		}));

		dispatchOdontogramQuickBatch({
			batchOrTargets: batch,
			applyStateChange: onQuickStateChange,
		});

		assert.equal(stateCalls.length, 1, "Quick text batch for 3 teeth with same pathology must fire 1 batch call");
		assert.deepEqual(stateCalls[0]?.targets, [16, 17, 26]);
		assert.equal(stateCalls[0]?.state, "Caries");
	});
});
