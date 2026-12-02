import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ALL_PRIMARY_TEETH, isPrimaryTooth } from "@dental/shared";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PediatricQuickProtocols } from "../../../odontogram/pediatricModal/PediatricQuickProtocols";
import {
	PediatricAnesthesiaCalculator,
	calculatePediatricAnesthesia,
	PEDIATRIC_ANESTHETIC_SPECS,
} from "../../PediatricAnesthesiaCalculator";
import { PediatricTeethChart } from "../../PediatricTeethChart";
import { PediatricWeightQuickChips, PEDIATRIC_WEIGHT_PRESETS } from "../../PediatricWeightQuickChips";
import { PediatricAnesthesiaQuickSelector } from "../../PediatricAnesthesiaQuickSelector";

describe("Pediatric Doctor Autonomy (Mandate 8e: Zero Disabled Buttons)", () => {
	it("proves apply anesthesia button is NEVER disabled, even with overdose or allergy", () => {
		const overdoseCalc = calculatePediatricAnesthesia({
			drug: PEDIATRIC_ANESTHETIC_SPECS.articaine_4,
			selectedDrugId: "articaine_4",
			weightKg: 15,
			carpules: 2.0,
			patientAgeYears: 4,
			articaineContraindicated: true,
			mepivacaineContraindicated: false,
		});

		assert.strictEqual(overdoseCalc.isOverdose, true);
		assert.strictEqual(overdoseCalc.isContraindicated, true);

		const html = renderToString(createElement(PediatricAnesthesiaQuickSelector, {
			selectedDrugId: "articaine_4",
			onSelectDrugId: () => {},
			carpules: 2.0,
			onSelectCarpules: () => {},
			calculation: overdoseCalc,
			isArticaineContraindicated: true,
			isMepivacaineContraindicated: false,
			onSetMaxSafeDose: () => {},
			onApplyAnesthesia: () => {},
		}));

		assert.ok(!/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), "Selector must NOT have disabled buttons (Mandate 8e)");
		assert.ok(html.includes("btn-apply-anesthesia-protocol"));
		assert.ok(html.includes("btn-reduce-to-safe-dose"));
	});

	it("provides weight preset chips (12-15 kg, 16-20 kg, 21-25 kg)", () => {
		const html = renderToString(createElement(PediatricWeightQuickChips, {
			weightKg: 18, onWeightChange: () => {}, patientAgeYears: 5,
		}));
		for (const preset of PEDIATRIC_WEIGHT_PRESETS) {
			assert.ok(html.includes(`data-testid="btn-weight-preset-${preset.weight}"`));
		}
		assert.ok(html.includes('data-testid="pediatric-weight-input"'));
	});

	it("provides carpule dose options (0.25, 0.5, 1.0, 1.5)", () => {
		const html = renderToString(createElement(PediatricAnesthesiaCalculator, {
			initialWeightKg: 20, initialCarpules: 0.5, patientAgeYears: 6,
		}));
		for (const dose of [0.25, 0.5, 1.0, 1.5]) {
			assert.ok(html.includes(`data-testid="btn-pediatric-carpules-${dose}"`));
		}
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
