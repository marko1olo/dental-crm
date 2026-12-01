/**
 * @file clinicalViewerTransforms.test.ts
 * @description Clean unit tests for ClinicalImageViewer transform mapping and contrast presets.
 * Validates CSS transform decomposition and radiological filters (Mandate 8e, 8n).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractTransformParams } from "../../ClinicalImageViewer";
import { computeViewerImageStyle } from "../../viewerImageStyle";
import { DENTAL_RADIOGRAPHY_PRESETS, clampZoom } from "../../rvgViewer/rvgPresetsAndKernels";

describe("ClinicalImageViewer — Transforms & Diagnostic Contrast Presets", () => {
	describe("Transform Extraction and Coordinate Mapping", () => {
		it("extracts zoom, pan, and rotation from standard CSS transform strings", () => {
			const transformStr = "translate(120px, -45px) scale(2.5) rotate(90deg)";
			const params = extractTransformParams(transformStr);

			assert.strictEqual(params.zoom, 2.5);
			assert.strictEqual(params.panX, 120);
			assert.strictEqual(params.panY, -45);
			assert.strictEqual(params.rotationDeg, 90);
		});

		it("falls back to default identity transform when string is empty or invalid", () => {
			const emptyParams = extractTransformParams("");
			assert.strictEqual(emptyParams.zoom, 1);
			assert.strictEqual(emptyParams.panX, 0);
			assert.strictEqual(emptyParams.panY, 0);
			assert.strictEqual(emptyParams.rotationDeg, 0);

			const invalidParams = extractTransformParams("matrix(1, 0, 0, 1, 0, 0)");
			assert.strictEqual(invalidParams.zoom, 1);
		});

		it("handles fractional zoom and floating point translations", () => {
			const transformStr = "translate(-12.75px, 88.5px) scale(1.75)";
			const params = extractTransformParams(transformStr);

			assert.strictEqual(params.zoom, 1.75);
			assert.strictEqual(params.panX, -12.75);
			assert.strictEqual(params.panY, 88.5);
		});
	});

	describe("Window/Level & Radiological Contrast Presets", () => {
		it("provides standard diagnostic presets with exact clinical filters and zoom clamping", () => {
			const invertPreset = DENTAL_RADIOGRAPHY_PRESETS.find((p) => p.id === "negative_cracks");
			const endoPreset = DENTAL_RADIOGRAPHY_PRESETS.find((p) => p.id === "endo_apex");
			const bonePreset = DENTAL_RADIOGRAPHY_PRESETS.find((p) => p.id === "bone_structure");

			assert.strictEqual(invertPreset?.invert, true);
			assert.strictEqual(endoPreset?.windowWidth, 1500);
			assert.strictEqual(bonePreset?.windowWidth, 2000);
			assert.strictEqual(clampZoom(0.01), 0.2);
			assert.strictEqual(clampZoom(25), 16);
		});

		it("generates correct CSS filter and transform strings for inverted radiological view", () => {
			const style = computeViewerImageStyle({
				brightness: 1.05,
				contrast: 1.3,
				inverted: true,
				pan: { x: 10, y: -20 },
				zoom: 1.5,
				rotationDeg: 90,
				flipHorizontal: true,
			});

			assert.strictEqual(style.filter, "brightness(1.05) contrast(1.3) invert(1)");
			assert.strictEqual(style.transform, "translate(10px, -20px) scale(1.5) rotate(90deg) scaleX(-1)");
		});
	});
});
