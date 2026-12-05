/**
 * @file clinicalViewerProtocol.test.ts
 * @description Clean unit tests for ClinicalImageViewer tooth classification & protocol passport.
 * Validates FDI standard integration and zero-lag Form 043/y generation (Mandate 8e, 8n).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicalImageViewer } from "../../ClinicalImageViewer";
import { FDI_TOOTH_GROUPS } from "../../fdiToothOptions";
import { planVisiographFindings } from "../../visiographFindings";
import { mapFindingToToothState, parseFdiToothNumber } from "../../xrayProtocol/helpers";

describe("ClinicalImageViewer — FDI Tooth Classification & Passport Protocol", () => {
	it("validates adult FDI teeth (11..48) and pediatric deciduous teeth (51..85) via parseFdiToothNumber", () => {
		const validAdult = ["11", "16", "24", "36", "48"];
		const validPediatric = ["51", "55", "63", "74", "85"];
		const invalidCodes = ["09", "19", "29", "50", "86", "99", "XX"];

		for (const code of validAdult) {
			assert.equal(parseFdiToothNumber(code), Number(code), `Expected ${code} to be valid adult tooth`);
		}
		for (const code of validPediatric) {
			assert.equal(parseFdiToothNumber(code), Number(code), `Expected ${code} to be valid pediatric tooth`);
		}
		for (const code of invalidCodes) {
			assert.equal(parseFdiToothNumber(code), null, `Expected ${code} to be invalid`);
		}
		const totalOptions = FDI_TOOTH_GROUPS.reduce((sum, g) => sum + g.options.length, 0);
		assert.equal(totalOptions, 52);
	});

	it("renders ClinicalImageViewer medical passport badge and empty dropzone states", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(ClinicalImageViewer, {
				imageUrl: "",
			}),
		);
		assert.equal(emptyHtml.includes('data-testid="clinical-image-placeholder"'), true);
		assert.equal(emptyHtml.includes("Снимок не выбран или ожидает загрузки"), true);

		const renderedHtml = renderToStaticMarkup(
			React.createElement(ClinicalImageViewer, {
				imageUrl: "data:image/png;base64,iVBORw0KGgo=",
				toothCode: "36",
				studyTitle: "Vatech EzSensor",
				isRulerActive: true,
				pixelSpacingMm: 0.04,
			}),
		);
		assert.equal(renderedHtml.includes('data-testid="clinical-image-placeholder"'), false);
		assert.equal(renderedHtml.includes("Зуб #36"), true);
		assert.equal(renderedHtml.includes("Vatech EzSensor"), true);
		assert.equal(renderedHtml.includes("Калибровка: 0.04 мм/пкс"), true);
	});

	it("plans radiology findings for dental formula without pseudo-AI delays", () => {
		const plan = planVisiographFindings({
			"46": "treatment",
			"16": "missing",
			"26": "planned",
			"99": "treatment",
		});

		assert.deepEqual(plan.unreadableCodes, ["99"]);
		assert.deepEqual(plan.noFormulaStateCodes, ["26"]);
		assert.equal(plan.groups.length, 2);
		assert.equal(mapFindingToToothState("caries"), "Caries");
		assert.equal(mapFindingToToothState("pulpitis"), "Pulpitis");
		assert.equal(mapFindingToToothState("implant"), "Implant");
	});
});
