/**
 * @file clinicalViewerRuler.test.ts
 * @description Clean unit tests for ClinicalImageViewer endodontic calibrated ruler.
 * Validates physical scale invariance and multi-segment canal calculation (Mandate 8e, 8n).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicalRulerOverlay } from "../../clinicalImageViewer/ClinicalRulerOverlay";
import { buildRulerMeasurement, clientToImagePercent } from "../../clinicalImageViewer/transformHelpers";

describe("ClinicalImageViewer — Endodontic Calibrated Ruler (Mandates 8e, 8n)", () => {
	it("calculates exact physical canal length in mm with RVG sensor calibration (0.04 mm/px)", () => {
		const measurement = buildRulerMeasurement({
			startX: 10,
			startY: 10,
			endX: 10,
			endY: 63.75,
			naturalWidth: 1000,
			naturalHeight: 1000,
			pixelSpacingMm: 0.04,
			toothCode: "46",
		});

		assert.notEqual(measurement, null);
		assert.strictEqual(measurement?.lengthMm, 21.5);
		assert.strictEqual(measurement?.distanceMm, 21.5);
		assert.strictEqual(measurement?.label, "Канал #46");

		const microClick = buildRulerMeasurement({
			startX: 10,
			startY: 10,
			endX: 10.2,
			endY: 10.2,
			naturalWidth: 1000,
			naturalHeight: 1000,
			pixelSpacingMm: 0.04,
		});
		assert.strictEqual(microClick, null);
	});

	it("guarantees 100% scale invariance of physical measurement under user zoom and pan", () => {
		const measurement = buildRulerMeasurement({
			startX: 20,
			startY: 30,
			endX: 20,
			endY: 60,
			naturalWidth: 1600,
			naturalHeight: 1200,
			pixelSpacingMm: 0.035,
			toothCode: "11",
		});

		assert.notEqual(measurement, null);
		assert.strictEqual(measurement?.lengthMm, 12.6);

		const mockRect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
		const centerPct = clientToImagePercent(400, 300, mockRect, "translate(0px, 0px) scale(3)");
		assert.strictEqual(centerPct.x, 50);
		assert.strictEqual(centerPct.y, 50);

		if (measurement) {
			const svg = renderToStaticMarkup(
				React.createElement(ClinicalRulerOverlay, {
					activeMeasurements: [measurement],
					isRulerActive: true,
					transformStr: "scale(3)",
					drawingRuler: null,
					onDeleteMeasurement: () => {},
				}),
			);
			assert.strictEqual(svg.includes("12.6 мм"), true);
			assert.strictEqual(svg.includes("scale("), true);
		}
	});

	it("verifies multi-segment canal measurement accumulation and overlay rendering for curved canals", () => {
		const coronal = buildRulerMeasurement({
			startX: 20,
			startY: 10,
			endX: 20,
			endY: 40,
			naturalWidth: 1000,
			naturalHeight: 1000,
			pixelSpacingMm: 0.04,
			toothCode: "36",
		});
		const apical = buildRulerMeasurement({
			startX: 20,
			startY: 40,
			endX: 40,
			endY: 40,
			naturalWidth: 1000,
			naturalHeight: 1000,
			pixelSpacingMm: 0.04,
			toothCode: "36",
		});

		assert.notEqual(coronal, null);
		assert.notEqual(apical, null);
		const totalMm = Number((((coronal?.lengthMm ?? 0) + (apical?.lengthMm ?? 0))).toFixed(2));
		assert.strictEqual(totalMm, 20.0);

		if (coronal && apical) {
			const svg = renderToStaticMarkup(
				React.createElement(ClinicalRulerOverlay, {
					activeMeasurements: [coronal, apical],
					isRulerActive: true,
					drawingRuler: null,
					onDeleteMeasurement: () => {},
				}),
			);
			assert.strictEqual(svg.includes("12.0 мм"), true);
			assert.strictEqual(svg.includes("8.0 мм"), true);
		}
	});
});
