import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CANONICAL_3D_CEPH_LANDMARKS,
	projectToSellaNasionBasis,
	type Vec2,
} from "../../../../../../../research/oraxis_ct_reference/oraxisCleanRoomContracts";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	calculateCephalometrics,
	distance,
} from "../../../orthodontics/cephalometricMath";
import {
	DEFAULT_MAX_CONTOUR_POINTS,
	DRAFT_PLACEMENT_NOTICE_RU,
	computeContourDraftLandmarks,
	estimateCranialBaseFromContour,
	extractSagittalBoneContourPoints,
	unprojectFromSellaNasionBasis,
	type CephPixelImageInput,
} from "../cephContourAutoAlign";
import { CephQualityAndWhatIfPanel } from "../CephQualityAndWhatIfPanel";
import { CephalometricAnalysisModal } from "../../CephalometricAnalysisModal";

/**
 * Generates a deterministic synthetic lateral skull X-ray (RGBA, 8-bit)
 * with bright cortical bone borders matching Class I proportions.
 */
function buildSyntheticSkullImage(
	width = 240,
	height = 240,
	contrastValue = 220,
): CephPixelImageInput {
	const data = new Uint8ClampedArray(width * height * 4);
	// Dark X-ray air background
	for (let i = 0; i < width * height; i++) {
		data[i * 4] = 12;
		data[i * 4 + 1] = 12;
		data[i * 4 + 2] = 12;
		data[i * 4 + 3] = 255;
	}

	const setPixel = (x: number, y: number, val: number) => {
		const ix = Math.round(x);
		const iy = Math.round(y);
		if (ix < 0 || ix >= width || iy < 0 || iy >= height) return;
		const idx = (iy * width + ix) * 4;
		data[idx] = val;
		data[idx + 1] = val;
		data[idx + 2] = val;
		data[idx + 3] = 255;
	};

	const drawFilledEllipse = (cx: number, cy: number, rx: number, ry: number, val: number) => {
		for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
			for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
				const nx = (x - cx) / rx;
				const ny = (y - cy) / ry;
				if (nx * nx + ny * ny <= 1) setPixel(x, y, val);
			}
		}
	};

	// Cranial vault (bone shell)
	drawFilledEllipse(width * 0.45, height * 0.36, width * 0.28, height * 0.24, contrastValue);
	drawFilledEllipse(width * 0.44, height * 0.36, width * 0.22, height * 0.19, Math.round(contrastValue * 0.35));

	// Facial profile & mandible block (anterior right)
	drawFilledEllipse(width * 0.56, height * 0.62, width * 0.14, height * 0.20, contrastValue);
	drawFilledEllipse(width * 0.44, height * 0.64, width * 0.16, height * 0.12, Math.round(contrastValue * 0.78));

	return { width, height, data, channels: 4 };
}

function buildFlatImage(width = 160, height = 160, value = 128): CephPixelImageInput {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		data[i * 4] = value;
		data[i * 4 + 1] = value;
		data[i * 4 + 2] = value;
		data[i * 4 + 3] = 255;
	}
	return { width, height, data, channels: 4 };
}

describe("cephContourAutoAlign: offline S->N contour draft placement", () => {
	it("extractSagittalBoneContourPoints extracts real Sobel bone edges (<=400) and returns [] for blank/invalid frames", () => {
		const skull = buildSyntheticSkullImage(240, 240);
		const contour = extractSagittalBoneContourPoints(skull);

		assert.ok(contour.length >= 20, `Expected >=20 real bone edge points, got ${contour.length}`);
		assert.ok(contour.length <= DEFAULT_MAX_CONTOUR_POINTS, `Expected <=400 points, got ${contour.length}`);
		for (const pt of contour) {
			assert.ok(Number.isFinite(pt.x) && pt.x >= 0 && pt.x < skull.width);
			assert.ok(Number.isFinite(pt.y) && pt.y >= 0 && pt.y < skull.height);
			assert.ok(Number.isFinite(pt.gradient) && pt.gradient > 0 && pt.gradient <= 1);
		}

		// Empty / uniform / too small / truncated buffer -> []
		assert.deepEqual(extractSagittalBoneContourPoints(buildFlatImage(160, 160, 0)), []);
		assert.deepEqual(extractSagittalBoneContourPoints(buildFlatImage(160, 160, 255)), []);
		assert.deepEqual(
			extractSagittalBoneContourPoints({ width: 2, height: 2, data: new Uint8ClampedArray(16), channels: 4 }),
			[],
		);
		assert.deepEqual(
			extractSagittalBoneContourPoints({ width: 100, height: 100, data: new Uint8ClampedArray(10), channels: 4 }),
			[],
		);
		// Hard cap enforcement even when caller requests 9999 points
		const capped = extractSagittalBoneContourPoints(skull, { maxPoints: 9999 });
		assert.ok(capped.length <= DEFAULT_MAX_CONTOUR_POINTS);
	});

	it("projectToSellaNasionBasis <-> unprojectFromSellaNasionBasis round-trips accurately across rotation and scale", () => {
		const cases: ReadonlyArray<{
			readonly s: Vec2;
			readonly n: Vec2;
			readonly pts: readonly Vec2[];
		}> = [
			{
				s: [280, 190],
				n: [440, 155],
				pts: [
					[280, 190],
					[440, 155],
					[462, 342],
					[446, 440],
					[250, 435],
				],
			},
			{
				// Rotated ~35 deg and scaled up
				s: [120, 310],
				n: [370, 485],
				pts: [
					[200, 500],
					[390, 290],
					[120, 310],
					[370, 485],
				],
			},
			{
				// Mirrored (facing left) + downscaled
				s: [320, 140],
				n: [210, 125],
				pts: [
					[220, 260],
					[330, 290],
					[195, 220],
				],
			},
		];

		for (const c of cases) {
			for (const pt of c.pts) {
				const projected = projectToSellaNasionBasis(pt, c.s, c.n);
				assert.ok(projected, "Expected finite projection");
				const reconstructed = unprojectFromSellaNasionBasis(projected, c.s, c.n);
				assert.ok(reconstructed, "Expected finite inverse projection");
				assert.ok(Math.abs(reconstructed[0] - pt[0]) < 1e-9);
				assert.ok(Math.abs(reconstructed[1] - pt[1]) < 1e-9);
			}
		}

		// Degenerate S == N / non-finite -> null (zero NaN/Infinity)
		assert.equal(unprojectFromSellaNasionBasis([0.5, 1.0], [100, 100], [100, 100]), null);
		assert.equal(unprojectFromSellaNasionBasis([0.5, 1.0], [100, 100], [100.0001, 100]), null);
		assert.equal(unprojectFromSellaNasionBasis([Number.NaN, 1.0], [100, 100], [200, 100]), null);
		assert.equal(unprojectFromSellaNasionBasis([0.5, 1.0], [Number.POSITIVE_INFINITY, 100], [200, 100]), null);
	});

	it("rejects degenerate S == N and blank frames honestly without NaN/Infinity", () => {
		const sameAnchor = computeContourDraftLandmarks({
			frameWidth: 800,
			frameHeight: 800,
			sellaAnchor: { x: 300, y: 200 },
			nasionAnchor: { x: 300, y: 200 },
		});
		assert.equal(sameAnchor.ok, false);
		assert.equal(sameAnchor.code, "degenerate_cranial_base");

		const tooCloseAnchor = computeContourDraftLandmarks({
			frameWidth: 800,
			frameHeight: 800,
			sellaAnchor: { x: 300, y: 200 },
			nasionAnchor: { x: 305, y: 203 },
		});
		assert.equal(tooCloseAnchor.ok, false);
		assert.equal(tooCloseAnchor.code, "degenerate_cranial_base");

		const blankNoAnchor = computeContourDraftLandmarks({
			image: buildFlatImage(200, 200, 30),
		});
		assert.equal(blankNoAnchor.ok, false);
		assert.equal(blankNoAnchor.code, "empty_contour");

		const badFrame = computeContourDraftLandmarks({
			frameWidth: 0,
			frameHeight: Number.NaN,
		});
		assert.equal(badFrame.ok, false);
		assert.equal(badFrame.code, "invalid_frame");

		assert.equal(estimateCranialBaseFromContour([], 800, 800), null);
	});

	it("places all canonical landmarks inside frame bounds and preserves manually placed points", () => {
		const skull = buildSyntheticSkullImage(320, 320);
		const manualA = { x: 185, y: 152 };
		const manualGo = { x: 96, y: 198 };

		const result = computeContourDraftLandmarks({
			image: skull,
			sellaAnchor: { x: 112, y: 88 },
			nasionAnchor: { x: 188, y: 74 },
			existingLandmarks: {
				A: manualA,
				Go: manualGo,
			},
			lockedKeys: new Set(["A", "Go"]),
			scaleMmPerPixel: 0.35,
		});

		assert.equal(result.ok, true);
		assert.equal(result.cranialBaseSource, "manual");
		assert.equal(result.noticeRu, DRAFT_PLACEMENT_NOTICE_RU);
		assert.ok(result.contourPoints.length > 0 && result.contourPoints.length <= DEFAULT_MAX_CONTOUR_POINTS);
		assert.equal(result.normalizedContour.length, result.contourPoints.length);

		// Every canonical 3D/bilateral landmark key is populated inside [0..width, 0..height]
		for (const canonKey of CANONICAL_3D_CEPH_LANDMARKS) {
			const pt = result.canonicalLandmarks[canonKey];
			assert.ok(pt, `Expected canonical landmark ${canonKey}`);
			assert.ok(Number.isFinite(pt.x) && pt.x >= 0 && pt.x < skull.width, `${canonKey}.x out of bounds`);
			assert.ok(Number.isFinite(pt.y) && pt.y >= 0 && pt.y < skull.height, `${canonKey}.y out of bounds`);
		}

		// Every lateral landmark is strictly bounded and finite
		for (const [key, pt] of Object.entries(result.landmarks)) {
			assert.ok(pt && Number.isFinite(pt.x) && Number.isFinite(pt.y), `${key} non-finite`);
			assert.ok(pt.x >= 0 && pt.x <= skull.width && pt.y >= 0 && pt.y <= skull.height, `${key} out of bounds`);
		}

		// Manually locked points were NOT overwritten
		assert.deepEqual(result.landmarks.A, manualA);
		assert.deepEqual(result.landmarks.Go, manualGo);
		assert.equal(result.assessments.A?.source, "manual");
		assert.equal(result.assessments.Go?.source, "manual");
		assert.equal(result.preservedManualCount, 2);
		assert.ok(result.draftPlacedCount >= 20);

		// Resulting landmarks produce valid non-NaN angles in SSOT calculateCephalometrics
		const calc = calculateCephalometrics(result.landmarks, 0.35);
		for (const m of calc.measurements) {
			if (m.value !== null) {
				assert.equal(Number.isFinite(m.value), true, `Expected finite measurement ${m.id}`);
			}
		}

		// Auto-estimation from contour without anchors still yields valid bounded points
		const autoOnly = computeContourDraftLandmarks({ image: skull });
		assert.equal(autoOnly.ok, true);
		assert.equal(autoOnly.cranialBaseSource, "contour_estimate");
		assert.ok(distance(autoOnly.sella, autoOnly.nasion) >= 10);
	});

	it("flags doubt on blurred/empty regions and clamped near-edge proposals", () => {
		// Flat image with doctor anchors S & N -> zero local contrast -> all points flagged doubtful
		const flat = buildFlatImage(400, 400, 120);
		const flatResult = computeContourDraftLandmarks({
			image: flat,
			sellaAnchor: { x: 140, y: 110 },
			nasionAnchor: { x: 240, y: 95 },
		});
		assert.equal(flatResult.ok, true);
		assert.ok(
			flatResult.doubtfulKeys.length > 0,
			"Expected low-contrast empty image points to be marked doubtful",
		);
		assert.ok(flatResult.assessments.A?.doubt === true);
		assert.ok(flatResult.assessments.A?.doubtCodes.includes("low_contour_contrast"));
		assert.equal(flatResult.assessments.A?.edgeStrength01, 0);

		// Anchors shoved against bottom-right edge -> proposals clamp cleanly inside frame and flag clamped_to_frame
		const clampedResult = computeContourDraftLandmarks({
			frameWidth: 200,
			frameHeight: 200,
			sellaAnchor: { x: 120, y: 140 },
			nasionAnchor: { x: 190, y: 140 },
		});
		assert.equal(clampedResult.ok, true);
		for (const [key, pt] of Object.entries(clampedResult.landmarks)) {
			assert.ok(pt && pt.x >= 0 && pt.x < 200 && pt.y >= 0 && pt.y < 200, `${key} escaped [0..200)`);
		}
		assert.equal(clampedResult.assessments.Me?.wasClamped, true);
		assert.equal(clampedResult.assessments.Me?.doubt, true);
		assert.ok(clampedResult.assessments.Me?.doubtCodes.includes("clamped_to_frame"));

		// Render check: panel surfaces calm draft notice + merged doubt banner without dev-jargon
		const panelHtml = renderToStaticMarkup(
			React.createElement(CephQualityAndWhatIfPanel, {
				landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
				scaleMmPerPixel: 0.15,
				contourAssessments: flatResult.assessments,
				contourDraftNoticeRu: flatResult.noticeRu,
			}),
		);
		assert.ok(panelHtml.includes('data-testid="ceph-contour-draft-notice"'));
		assert.ok(panelHtml.includes(DRAFT_PLACEMENT_NOTICE_RU));
		assert.ok(panelHtml.includes('data-testid="ceph-landmark-doubts-banner"'));
		assert.equal(panelHtml.includes("нейросеть"), false);
		assert.equal(panelHtml.includes("ИИ-диагноз"), false);
		assert.equal(panelHtml.includes("NaN"), false);

		// Modal SSR includes the single calm Secondary button without breaking scale bridge
		const modalHtml = renderToStaticMarkup(
			React.createElement(CephalometricAnalysisModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-contour-ssr",
				initialImageUrl: "data:image/png;base64,iVBORw0KGgo=",
				initialScaleMmPerPixel: 0.39,
				initialTab: "landmarks",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="ceph-contour-draft-btn"'));
		assert.ok(modalHtml.includes("Черновая расстановка"));
		assert.ok(modalHtml.includes("0.390 мм/пикс."));
		assert.equal(modalHtml.includes("нейросеть"), false);
		assert.equal(modalHtml.includes("NaN"), false);
	});
});
