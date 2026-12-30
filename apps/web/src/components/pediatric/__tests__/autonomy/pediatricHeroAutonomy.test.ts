import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ALL_PRIMARY_TEETH, isPrimaryTooth } from "@dental/shared";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PediatricQuickProtocols } from "../../../odontogram/pediatricModal/PediatricQuickProtocols";
import { PediatricTeethChart } from "../../PediatricTeethChart";
import { PediatricWeightQuickChips, PEDIATRIC_WEIGHT_PRESETS } from "../../PediatricWeightQuickChips";

describe("Pediatric Doctor Autonomy (Mandate 8e: Weight Presets & Primary Dentition)", () => {
	it("provides weight preset chips (12-15 kg, 16-20 kg, 21-25 kg) with zero disabled buttons", () => {
		const html = renderToString(createElement(PediatricWeightQuickChips, {
			weightKg: 18, onWeightChange: () => {}, patientAgeYears: 5,
		}));
		for (const preset of PEDIATRIC_WEIGHT_PRESETS) {
			assert.ok(html.includes(`data-testid="btn-weight-preset-${preset.weight}"`));
		}
		assert.ok(html.includes('data-testid="pediatric-weight-input"'));
		assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), "Weight chips must NOT have disabled buttons (Mandate 8e)");
	});

	it("renders physiological primary dentition norm preset and all 20 deciduous teeth (51-85)", () => {
		assert.strictEqual(ALL_PRIMARY_TEETH.length, 20, "ALL_PRIMARY_TEETH must have exactly 20 primary teeth");
		for (const tooth of ALL_PRIMARY_TEETH) {
			assert.strictEqual(isPrimaryTooth(tooth), true);
		}

		const protocolsHtml = renderToString(createElement(PediatricQuickProtocols, {
			onApplyPrimaryNorm: () => {},
			onApplyFirstMolarNorm: () => {},
			onApplyEarlyMixedNorm: () => {},
			onApplyPermanentNorm: () => {},
			onApplyProcedurePreset: () => {},
		}));
		assert.ok(protocolsHtml.includes('data-testid="pediatric-preset-3y-btn"'));
		assert.ok(protocolsHtml.includes("51–85 интактны"));

		const chartHtml = renderToString(createElement(PediatricTeethChart, {
			mode: "primary",
			activeTooth: 51,
		}));
		for (const tooth of ALL_PRIMARY_TEETH) {
			assert.ok(
				chartHtml.includes(`data-testid="anatomical-tooth-cell-${tooth}"`),
				`Chart must render primary tooth ${tooth}`,
			);
		}
		assert.ok(!chartHtml.includes('data-testid="anatomical-tooth-cell-16"'));
	});
});
