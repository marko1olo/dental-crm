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
	ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS,
	ORAXIS_NORMALIZED_SKULL_CONTOUR_SN,
	computeContourDraftLandmarks,
	estimateCranialBaseFromContour,
	extractSagittalBoneContourPoints,
	resolveCephFacing,
	toYDownScreenMmPoint,
	unprojectFromSellaNasionBasis,
	type CephPixelImageInput,
} from "../cephContourAutoAlign";
import {
	ORAXIS_CEPH_TEMPLATE_EDGES_MM,
	ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM,
} from "../index";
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

	it("maps MIT Oraxis Y-up landmarks and 1128 contour edges into Y-down S->N basis with exact signs and bilateral midpoints", () => {
		const p = ORAXIS_CEPH_TEMPLATE_SN_PROPORTIONS;
		assert.ok(p.S && p.N && p.Me && p.A && p.B && p.Go && p.Po && p.Or && p.Co);

		// Basis anchors
		assert.ok(Math.abs(p.S[0]) < 1e-9 && Math.abs(p.S[1]) < 1e-9);
		assert.ok(Math.abs(p.N[0] - 1) < 1e-9 && Math.abs(p.N[1]) < 1e-9);

		// Anatomical signs in Y-down S->N basis (+s anterior, +t inferior)
		assert.ok(p.Me[1] > 0, `Expected Me.t > 0 (inferior), got ${p.Me[1]}`);
		assert.ok(p.A[1] > 0, `Expected A.t > 0 (inferior), got ${p.A[1]}`);
		assert.ok(p.B[0] > 0 && p.B[1] > 0, `Expected B anterior-inferior, got [${p.B[0]}, ${p.B[1]}]`);
		assert.ok(p.B[1] > p.A[1], `Expected B inferior to A (B.t > A.t), got B.t=${p.B[1]}, A.t=${p.A[1]}`);
		assert.ok(p.Go[0] < 0, `Expected Go.s < 0 (posterior), got ${p.Go[0]}`);
		assert.ok(p.Go[1] > 0, `Expected Go.t > 0 (inferior), got ${p.Go[1]}`);
		assert.ok(p.Po[0] < 0, `Expected Po.s < 0 (posterior), got ${p.Po[0]}`);
		assert.ok(p.Po[1] > 0, `Expected Po.t > 0 (inferior), got ${p.Po[1]}`);
		assert.ok(p.Or[1] > 0, `Expected Or.t > 0 (inferior), got ${p.Or[1]}`);
		assert.ok(p.Co[0] < 0 && p.Co[1] > 0, `Expected Co posterior-inferior, got [${p.Co[0]}, ${p.Co[1]}]`);

		// Source readonly contour array must remain untouched and match exact count
		assert.equal(ORAXIS_CEPH_TEMPLATE_EDGES_MM.length, 1128);
		assert.deepEqual(ORAXIS_CEPH_TEMPLATE_EDGES_MM[0], [-23.67, -109.27]);
		assert.deepEqual(ORAXIS_CEPH_TEMPLATE_EDGES_MM[1127], [59.83, 44.73]);
		assert.equal(Object.is(ORAXIS_NORMALIZED_SKULL_CONTOUR_SN, ORAXIS_CEPH_TEMPLATE_EDGES_MM), false);

		// Regression guard: projecting Oraxis raw Y-up coords without inverting Y flips Me above S->N (wrong sign)
		const wrongUnflippedMe = projectToSellaNasionBasis(
			ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.Me,
			ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.S,
			ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.N,
		);
		assert.ok(wrongUnflippedMe && wrongUnflippedMe[1] < 0);

		// Verify exact midpoint averaging for bilateral pairs
		const sYDown = toYDownScreenMmPoint(ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.S);
		const nYDown = toYDownScreenMmPoint(ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.N);
		const pairs = [
			["Po", ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.PoL, ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.PoR],
			["Or", ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.OrL, ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.OrR],
			["Go", ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.GoL, ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.GoR],
			["Co", ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.CoL, ORAXIS_CEPH_TEMPLATE_LANDMARKS_MM.CoR],
		] as const;
		for (const [key, left, right] of pairs) {
			const expected = projectToSellaNasionBasis(
				toYDownScreenMmPoint([(left[0] + right[0]) / 2, (left[1] + right[1]) / 2]),
				sYDown,
				nYDown,
			);
			const actual = p[key];
			assert.ok(expected && actual);
			assert.ok(Math.abs(actual[0] - expected[0]) < 1e-9, `${key}.s midpoint mismatch`);
			assert.ok(Math.abs(actual[1] - expected[1]) < 1e-9, `${key}.t midpoint mismatch`);
		}

		// All 1128 contour edges projected into Y-down S->N basis remain finite and predominantly inferior
		assert.equal(ORAXIS_NORMALIZED_SKULL_CONTOUR_SN.length, ORAXIS_CEPH_TEMPLATE_EDGES_MM.length);
		assert.ok(ORAXIS_NORMALIZED_SKULL_CONTOUR_SN.length >= 1000);
		let inferiorCount = 0;
		for (const [s, t] of ORAXIS_NORMALIZED_SKULL_CONTOUR_SN) {
			assert.ok(Number.isFinite(s) && Number.isFinite(t));
			if (t > 0) inferiorCount += 1;
		}
		assert.ok(
			inferiorCount > ORAXIS_NORMALIZED_SKULL_CONTOUR_SN.length * 0.7,
			`Expected >70% of skull contour points inferior to S->N, got ${inferiorCount}/${ORAXIS_NORMALIZED_SKULL_CONTOUR_SN.length}`,
		);

		// Default computeContourDraftLandmarks uses Oraxis template (differs from legacy preset fallback)
		const oraxisDraft = computeContourDraftLandmarks({
			frameWidth: 800,
			frameHeight: 800,
			sellaAnchor: { x: 260, y: 200 },
			nasionAnchor: { x: 460, y: 180 },
		});
		const presetDraft = computeContourDraftLandmarks({
			frameWidth: 800,
			frameHeight: 800,
			sellaAnchor: { x: 260, y: 200 },
			nasionAnchor: { x: 460, y: 180 },
			templateSource: "class_i_preset",
		});
		assert.equal(oraxisDraft.ok, true);
		assert.equal(presetDraft.ok, true);
		assert.ok(oraxisDraft.landmarks.Me && presetDraft.landmarks.Me);
		assert.notDeepEqual(oraxisDraft.landmarks.Me, presetDraft.landmarks.Me);
	});

	it("facing='left' preserves Y-down anatomy (Me.y > N.y, Go.y > S.y, B.y > A.y, Pog.x < N.x) and exact round-trip", () => {
		const sRight = { x: 625.2, y: 303.3 };
		const nRight = { x: 956.1, y: 238.1 };
		const frameW = 1200;
		const frameH = 896;
		// Mirror horizontally to simulate facing="left" lateral TRG
		const sLeft = { x: frameW - sRight.x, y: sRight.y };
		const nLeft = { x: frameW - nRight.x, y: nRight.y };

		const leftDraft = computeContourDraftLandmarks({
			frameWidth: frameW,
			frameHeight: frameH,
			sellaAnchor: sLeft,
			nasionAnchor: nLeft,
			facing: "left",
		});
		assert.equal(leftDraft.ok, true);
		const { Me, Go, B, A, Pog, S, N } = leftDraft.landmarks;
		assert.ok(Me && Go && B && A && Pog && S && N);

		// Strict anatomical orientation checks — previously upside-down (Go/Me flew above skull!)
		assert.ok(Me.y > N.y, `Expected Me.y (${Me.y}) > N.y (${N.y}) on facing="left"`);
		assert.ok(Go.y > S.y, `Expected Go.y (${Go.y}) > S.y (${S.y}) on facing="left"`);
		assert.ok(B.y > A.y, `Expected B.y (${B.y}) > A.y (${A.y}) on facing="left"`);
		assert.ok(Pog.x < N.x, `Expected Pog.x (${Pog.x}) < N.x (${N.x}) on facing="left"`);

		// Compare mirrored right vs left drafts: Y coordinates match within rounding, X mirrors to frameW - x
		const rightDraft = computeContourDraftLandmarks({
			frameWidth: frameW,
			frameHeight: frameH,
			sellaAnchor: sRight,
			nasionAnchor: nRight,
			facing: "right",
		});
		assert.equal(rightDraft.ok, true);
		for (const key of ["Me", "Go", "A", "B", "Pog", "Po", "Or"] as const) {
			const lPt = leftDraft.landmarks[key];
			const rPt = rightDraft.landmarks[key];
			assert.ok(lPt && rPt, `Missing ${key}`);
			assert.ok(Math.abs(lPt.y - rPt.y) <= 1, `${key}.y mirrored mismatch: ${lPt.y} vs ${rPt.y}`);
			assert.ok(Math.abs(lPt.x + rPt.x - frameW) <= 1, `${key}.x mirrored mismatch: ${lPt.x} + ${rPt.x} != ${frameW}`);
		}

		// Round-trip precision < 0.001 px for both right and left bases
		const probes: readonly Vec2[] = [
			[sLeft.x, sLeft.y],
			[nLeft.x, nLeft.y],
			[260, 720],
			[610, 680],
		];
		for (const pt of probes) {
			const proj = projectToSellaNasionBasis(pt, [sLeft.x, sLeft.y], [nLeft.x, nLeft.y]);
			assert.ok(proj);
			const rt = unprojectFromSellaNasionBasis(proj, [sLeft.x, sLeft.y], [nLeft.x, nLeft.y]);
			assert.ok(rt);
			assert.ok(Math.abs(rt[0] - pt[0]) < 0.001);
			assert.ok(Math.abs(rt[1] - pt[1]) < 0.001);
		}

		// resolveCephFacing handles right/left/ap/undefined
		assert.equal(resolveCephFacing("left"), "left");
		assert.equal(resolveCephFacing("right"), "right");
		assert.equal(resolveCephFacing("ap"), "right");
		assert.equal(resolveCephFacing(undefined), "right");
	});
});
