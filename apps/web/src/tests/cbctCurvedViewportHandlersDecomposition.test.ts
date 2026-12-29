/**
 * DENTE CRM — CBCT Curved Viewport Handlers Decomposition Unit Tests
 * Standards: DICOM Part 3, Planmeca Romexis 6.x, Vatech Ez3D-i
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	CBCT_MAX_WINDOW_LEVEL,
	CBCT_MAX_WINDOW_WIDTH,
	CBCT_MAX_ZOOM,
	CBCT_MIN_WINDOW_LEVEL,
	CBCT_MIN_WINDOW_WIDTH,
	CBCT_MIN_ZOOM,
	CBCT_ZOOM_IN_STEP_FACTOR,
	CBCT_ZOOM_OUT_STEP_FACTOR,
	IMPLANT_MAX_ANGULATION_DEG,
	IMPLANT_MIN_ANGULATION_DEG,
	calculateCrossSectionNerveWorldPoint,
	calculateImplantAngulationDeg,
	computeCurveNormal2D,
	getCrossPointerWorldMm,
	getPanoPointerWorldMm,
	interpolateCatmullRom2D,
	isImplantResetButtonHit,
	useCbctCurvedViewportHandlers,
} from "../components/radiology/mpr/useCbctCurvedViewportHandlers";

describe("CBCT Curved Viewport Handlers Decomposition Invariants", () => {
	it("verifies panoramic and cross-section pointer coordinate transforms", () => {
		const panoPt = getPanoPointerWorldMm(
			{ x: 500, y: 250 },
			{ zoom: 1, panX: 0, panY: 0 },
			null,
			80,
		);
		assert.deepEqual(panoPt, { x: 40, y: 0, z: 0 });

		const panoZoomedPt = getPanoPointerWorldMm(
			{ x: 1100, y: 550 },
			{ zoom: 2, panX: 100, panY: 50 },
			null,
			80,
		);
		assert.deepEqual(panoZoomedPt, { x: 40, y: 0, z: 0 });

		const crossPt = getCrossPointerWorldMm(
			{ x: 200, y: 100 },
			{ zoom: 1, panX: 0, panY: 0 },
			null,
			400,
		);
		assert.deepEqual(crossPt, { x: 0, y: 0, z: 20 });

		const crossOffsetPt = getCrossPointerWorldMm(
			{ x: 520, y: 100 },
			{ zoom: 2, panX: 40, panY: -20 },
			null,
			400,
		);
		assert.deepEqual(crossOffsetPt, { x: 10, y: 0, z: 10 });
	});

	it("verifies public export parity and function bindings", () => {
		assert.equal(typeof useCbctCurvedViewportHandlers, "function");
		assert.equal(typeof getPanoPointerWorldMm, "function");
		assert.equal(typeof getCrossPointerWorldMm, "function");
		assert.equal(typeof calculateCrossSectionNerveWorldPoint, "function");
		assert.equal(typeof calculateImplantAngulationDeg, "function");
		assert.equal(typeof interpolateCatmullRom2D, "function");
		assert.equal(typeof computeCurveNormal2D, "function");
		assert.equal(typeof isImplantResetButtonHit, "function");

		assert.equal(CBCT_MIN_ZOOM, 0.5);
		assert.equal(CBCT_MAX_ZOOM, 5.0);
		assert.equal(CBCT_ZOOM_IN_STEP_FACTOR, 1.25);
		assert.equal(CBCT_ZOOM_OUT_STEP_FACTOR, 0.8);
		assert.equal(CBCT_MIN_WINDOW_WIDTH, 100);
		assert.equal(CBCT_MAX_WINDOW_WIDTH, 10000);
		assert.equal(CBCT_MIN_WINDOW_LEVEL, -1000);
		assert.equal(CBCT_MAX_WINDOW_LEVEL, 4000);
		// Widened from ±30° to ±45° in commit 24b6d471b4 (v3-f7) to cover tilted All-on-4 / zygomatic / pterygoid implant planning (30–45°).
		assert.equal(IMPLANT_MIN_ANGULATION_DEG, -45);
		assert.equal(IMPLANT_MAX_ANGULATION_DEG, 45);
	});

	it("verifies Catmull-Rom cubic spline interpolation math", () => {
		const p0 = { x: 0, y: 0 };
		const p1 = { x: 10, y: 0 };
		const p2 = { x: 20, y: 10 };
		const p3 = { x: 30, y: 10 };

		const startPt = interpolateCatmullRom2D(p0, p1, p2, p3, 0);
		assert.equal(Math.round(startPt.x), 10);
		assert.equal(Math.round(startPt.y), 0);

		const endPt = interpolateCatmullRom2D(p0, p1, p2, p3, 1);
		assert.equal(Math.round(endPt.x), 20);
		assert.equal(Math.round(endPt.y), 10);

		const midPt = interpolateCatmullRom2D(p0, p1, p2, p3, 0.5);
		assert.ok(midPt.x > 10 && midPt.x < 20);
	});

	it("verifies curve orthogonal normal calculation", () => {
		const pA = { x: 0, y: 0 };
		const pB = { x: 10, y: 0 };

		const { tangent, normal } = computeCurveNormal2D(pA, pB);
		assert.equal(tangent.x, 1);
		assert.equal(tangent.y, 0);
		assert.equal(normal.x, 0);
		assert.equal(normal.y, 1);
	});

	it("verifies virtual implant angulation clamping (-45 to +45 deg for tilted protocols)", () => {
		// Commit 24b6d471b4 (v3-f7) widened clamp to ±45° for tilted All-on-4 / zygomatic implant axes.
		const vertical = calculateImplantAngulationDeg(0, 10);
		assert.equal(vertical, 0);

		const smallTilt = calculateImplantAngulationDeg(5, 10);
		assert.equal(smallTilt, 27);

		const tiltedAllOn4 = calculateImplantAngulationDeg(10, 10);
		assert.equal(tiltedAllOn4, 45);

		const fineTilt = calculateImplantAngulationDeg(3, 10, true);
		assert.equal(fineTilt, 16.75);

		const extremeTilt = calculateImplantAngulationDeg(50, 10);
		assert.equal(extremeTilt, 45);

		const negativeExtreme = calculateImplantAngulationDeg(-50, 10);
		assert.equal(negativeExtreme, -45);
	});

	it("verifies implant reset button hit detection box", () => {
		const canvasWidth = 400;
		// Reset button box: x in [canvasWidth - 85, canvasWidth - 10], y in [8, 30]
		assert.equal(isImplantResetButtonHit(350, 15, canvasWidth), true);
		assert.equal(isImplantResetButtonHit(315, 8, canvasWidth), true);
		assert.equal(isImplantResetButtonHit(390, 30, canvasWidth), true);
		assert.equal(isImplantResetButtonHit(300, 15, canvasWidth), false);
		assert.equal(isImplantResetButtonHit(350, 35, canvasWidth), false);
		assert.equal(isImplantResetButtonHit(350, 5, canvasWidth), false);
	});

	it("verifies cross-section nerve world 3D projection math", () => {
		const localMm = { x: 5, y: 0, z: 12 };
		const sliceDataTyped: Parameters<typeof calculateCrossSectionNerveWorldPoint>[0] = {
			sliceIndex: 5,
			distanceAlongArchMm: 25,
			centerPointMm: { x: 20, y: 30, z: -10 },
			normalVector2D: { x: 0, y: 1 },
			tangentVector2D: { x: 1, y: 0 },
			nearestToothFdi: "46",
			toothLabelRu: "46",
			widthMm: 40,
			heightMm: 40,
			widthPx: 400,
			heightPx: 400,
			pixelSpacingMm: 0.1,
			pixelData: new Uint8ClampedArray(400 * 400 * 4),
		};
		const nerve3D = calculateCrossSectionNerveWorldPoint(sliceDataTyped, localMm);

		// x: center.x + normal.x * local.x = 20 + 0 = 20
		// y: center.y + normal.y * local.x = 30 + 1 * 5 = 35
		// crestZ: center.z + (heightMm / 2 - 4) = -10 + (20 - 4) = 6
		// z: crestZ - local.z = 6 - 12 = -6
		assert.equal(nerve3D.x, 20);
		assert.equal(nerve3D.y, 35);
		assert.equal(nerve3D.z, -6);
	});
});
