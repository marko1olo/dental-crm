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
	detectCephFacingFromWorkingLum01,
	detectSoftTissueProfileLandmarks,
	estimateCranialBaseFromContour,
	extractCephMandibleOutline2D,
	extractSagittalBoneContourPoints,
	extractSoftTissueProfileCurve,
	resolveCephFacing,
	toYDownScreenMmPoint,
	unprojectFromSellaNasionBasis,
	type CephMandibleMaskPoint2D,
	type CephPixelImageInput,
	type SoftTissueBoneAnchors,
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

	it("extractSoftTissueProfileCurve + detectSoftTissueProfileLandmarks seat Prn/Sn/Ls/Li/Pog'/Ns/Sm accurately on Class I, II, III and both facings", () => {
		const width = 240;
		const height = 240;

		interface ProfileSpec {
			readonly foreheadX: number;
			readonly ns: { x: number; y: number };
			readonly prn: { x: number; y: number };
			readonly sn: { x: number; y: number };
			readonly ls: { x: number; y: number };
			readonly stomionY: number;
			readonly stomionX: number;
			readonly li: { x: number; y: number };
			readonly sm: { x: number; y: number };
			readonly pogPrime: { x: number; y: number };
			readonly mentonY: number;
			readonly mentonX: number;
		}

		// Piecewise smoothstep profile curve mimicking real lateral TRG skin contour (right-facing).
		const smoothstep = (t: number) => {
			const c = Math.max(0, Math.min(1, t));
			return c * c * (3 - 2 * c);
		};
		const evalSkinX = (y: number, spec: ProfileSpec): number | null => {
			if (y < 22 || y > spec.mentonY + 12) return null;
			const knots: ReadonlyArray<readonly [number, number]> = [
				[22, spec.foreheadX - 8],
				[46, spec.foreheadX],
				[spec.ns.y, spec.ns.x],
				[spec.prn.y, spec.prn.x],
				[spec.sn.y, spec.sn.x],
				[spec.ls.y, spec.ls.x],
				[spec.stomionY, spec.stomionX],
				[spec.li.y, spec.li.x],
				[spec.sm.y, spec.sm.x],
				[spec.pogPrime.y, spec.pogPrime.x],
				[spec.mentonY, spec.mentonX],
				[spec.mentonY + 12, spec.mentonX - 24],
			];
			for (let i = 0; i < knots.length - 1; i++) {
				const k0 = knots[i];
				const k1 = knots[i + 1];
				if (!k0 || !k1) continue;
				if (y >= k0[0] && y <= k1[0]) {
					const t = (y - k0[0]) / Math.max(1e-6, k1[0] - k0[0]);
					return k0[1] + (k1[1] - k0[1]) * smoothstep(t);
				}
			}
			return null;
		};

		const buildProfileBuffer = (
			spec: ProfileSpec,
			facing: "right" | "left",
			options?: { readonly spikeRows?: readonly number[]; readonly airNoiseValue?: number },
		): { readonly gray: Uint8Array; readonly rgba: Uint8ClampedArray } => {
			const gray = new Uint8Array(width * height);
			const rgba = new Uint8ClampedArray(width * height * 4);
			for (let y = 0; y < height; y++) {
				const skinRightX = evalSkinX(y, spec);
				for (let x = 0; x < width; x++) {
					const canonicalX = facing === "right" ? x : width - 1 - x;
					let val = 0;
					if (skinRightX !== null && canonicalX >= 42 && canonicalX <= skinRightX) {
						// Soft tissue 42/255 matches real CT-derived TRG soft profile (42.1/255), bone bright 210/255
						val = canonicalX <= skinRightX - 10 && y >= 32 && y <= spec.mentonY - 4 ? 210 : 42;
					}
					const idx = y * width + x;
					gray[idx] = val;
					rgba[idx * 4] = val;
					rgba[idx * 4 + 1] = val;
					rgba[idx * 4 + 2] = val;
					rgba[idx * 4 + 3] = 255;
				}
			}
			// Inject isolated 1-pixel air spikes and thin 1-row whiskers to stress median(7) + opening(1)
			if (options?.spikeRows) {
				const spikeVal = options.airNoiseValue ?? 255;
				for (const sy of options.spikeRows) {
					if (sy < 0 || sy >= height) continue;
					const sx = facing === "right" ? width - 8 : 7;
					gray[sy * width + sx] = spikeVal;
					rgba[(sy * width + sx) * 4] = spikeVal;
					rgba[(sy * width + sx) * 4 + 1] = spikeVal;
					rgba[(sy * width + sx) * 4 + 2] = spikeVal;
					// 1-row whisker sticking far into air (survives opening only? No, opening kills 1px-high line too,
					// and median(7) kills it even with binaryOpening: false)
					for (let dx = 0; dx < 28; dx++) {
						const wx = facing === "right" ? width - 12 - dx : 11 + dx;
						if (wx >= 0 && wx < width) {
							gray[sy * width + wx] = spikeVal;
							rgba[(sy * width + wx) * 4] = spikeVal;
							rgba[(sy * width + wx) * 4 + 1] = spikeVal;
							rgba[(sy * width + wx) * 4 + 2] = spikeVal;
						}
					}
				}
			}
			return { gray, rgba };
		};

		// Anchors scaled proportionally to a 240x240 lateral radiograph
		const baseAnchorsRight: SoftTissueBoneAnchors = {
			S: { x: 84, y: 68 },
			N: { x: 146, y: 60 },
			ANS: { x: 156, y: 112 },
			A: { x: 152, y: 122 },
			U1t: { x: 162, y: 140 },
			B: { x: 146, y: 162 },
			Pog: { x: 150, y: 184 },
			Me: { x: 140, y: 202 },
			scaleMmPerPixel: 1.0, // 1 px = 1 mm in this compact 240x240 synthetic fixture
		};
		const mirrorAnchors = (a: SoftTissueBoneAnchors): SoftTissueBoneAnchors => {
			const m = (p: { x: number; y: number } | undefined) =>
				p ? { x: width - 1 - p.x, y: p.y } : undefined;
			return {
				S: m(a.S),
				N: m(a.N),
				ANS: m(a.ANS),
				A: m(a.A),
				U1t: m(a.U1t),
				B: m(a.B),
				Pog: m(a.Pog),
				Me: m(a.Me),
				scaleMmPerPixel: a.scaleMmPerPixel,
			};
		};
		const mirrorPt = (p: { x: number; y: number }, facing: "right" | "left") =>
			facing === "right" ? p : { x: width - 1 - p.x, y: p.y };

		const classIProfile: ProfileSpec = {
			foreheadX: 162,
			ns: { x: 154, y: 62 },
			prn: { x: 194, y: 102 },
			sn: { x: 170, y: 116 },
			ls: { x: 184, y: 132 },
			stomionY: 142,
			stomionX: 168,
			li: { x: 180, y: 152 },
			sm: { x: 162, y: 168 },
			pogPrime: { x: 174, y: 186 },
			mentonY: 206,
			mentonX: 156,
		};

		// Severe Class II convex profile: prominent nose + proclined upper lip + retrusive chin
		const classIIProfile: ProfileSpec = {
			...classIProfile,
			prn: { x: 206, y: 104 },
			sn: { x: 172, y: 118 },
			ls: { x: 192, y: 134 },
			li: { x: 172, y: 154 },
			sm: { x: 146, y: 170 },
			pogPrime: { x: 152, y: 188 },
			mentonX: 136,
		};

		// Severe Class III concave profile: prominent lower lip + prognathic chin
		const classIIIProfile: ProfileSpec = {
			...classIProfile,
			prn: { x: 188, y: 102 },
			sn: { x: 168, y: 116 },
			ls: { x: 174, y: 132 },
			li: { x: 194, y: 152 },
			sm: { x: 178, y: 168 },
			pogPrime: { x: 198, y: 186 },
			mentonX: 178,
		};

		// 1. Both facings (right & left) on Class I + injected 1px air spikes & whiskers
		for (const facing of ["right", "left"] as const) {
			const { gray } = buildProfileBuffer(classIProfile, facing, {
				spikeRows: [70, 102, 132, 152, 186],
			});
			const anchors = facing === "right" ? baseAnchorsRight : mirrorAnchors(baseAnchorsRight);

			// Verify both with binaryOpening=true and binaryOpening=false (median(7) alone defeats 1-row whiskers!)
			for (const binaryOpening of [true, false] as const) {
				const curve = extractSoftTissueProfileCurve(gray, width, height, facing, {
					binaryOpening,
				});
				assert.equal(curve.isUsable, true, `Expected usable curve (${facing}, open=${binaryOpening})`);
				assert.equal(curve.isAnteriorCropped, false);
				// Adaptive threshold matches Oraxis bg + 0.15 * (tissue - bg)
				assert.ok(curve.threshold > curve.backgroundLevel && curve.threshold < curve.tissueLevel);
				const expectedThr =
					curve.backgroundLevel + 0.15 * (curve.tissueLevel - curve.backgroundLevel);
				assert.ok(Math.abs(curve.threshold - expectedThr) < 1e-6);

				const detected = detectSoftTissueProfileLandmarks(curve, anchors, facing);
				assert.equal(detected.isUsable, true);
				assert.equal(detected.detectedCount, 7, `Expected all 7 soft landmarks (${facing}, open=${binaryOpening})`);

				const checks: ReadonlyArray<readonly [keyof typeof detected, { x: number; y: number }, number]> = [
					["Prn", mirrorPt(classIProfile.prn, facing), 4.5],
					["Sn", mirrorPt(classIProfile.sn, facing), 5.5],
					["Ls", mirrorPt(classIProfile.ls, facing), 4.5],
					["Li", mirrorPt(classIProfile.li, facing), 4.5],
					["Pog_prime", mirrorPt(classIProfile.pogPrime, facing), 4.5],
					["Ns", mirrorPt(classIProfile.ns, facing), 6.0],
					["Sm", mirrorPt(classIProfile.sm, facing), 6.0],
				];
				for (const [key, expectedPt, maxErrPx] of checks) {
					const actual = detected[key];
					assert.ok(actual && typeof actual === "object" && "x" in actual, `Missing ${key} (${facing})`);
					const err = distance(actual, expectedPt);
					assert.ok(
						err <= maxErrPx,
						`${key} (${facing}, open=${binaryOpening}) error ${err.toFixed(2)}px > ${maxErrPx}px (got ${actual.x.toFixed(1)},${actual.y.toFixed(1)} vs ${expectedPt.x},${expectedPt.y})`,
					);
				}
			}
		}

		// 2. End-to-end computeContourDraftLandmarks (doctor clicks ONLY S & N) on Class II & Class III profiles
		// Vertical proportions match real lateral TRG sample_trg_cephalogram.jpg (N-Me ~ 1.65..1.70 * S-N).
		const classIIEndToEnd: ProfileSpec = {
			foreheadX: 160,
			ns: { x: 152, y: 62 },
			prn: { x: 204, y: 96 },
			sn: { x: 168, y: 109 },
			ls: { x: 190, y: 122 },
			stomionY: 130,
			stomionX: 166,
			li: { x: 170, y: 138 },
			sm: { x: 148, y: 150 },
			pogPrime: { x: 152, y: 162 },
			mentonY: 174,
			mentonX: 138,
		};
		const classIIIEndToEnd: ProfileSpec = {
			...classIIEndToEnd,
			prn: { x: 186, y: 96 },
			ls: { x: 172, y: 122 },
			li: { x: 190, y: 138 },
			sm: { x: 174, y: 150 },
			pogPrime: { x: 194, y: 162 },
			mentonX: 174,
		};

		for (const [label, spec] of [
			["Class II", classIIEndToEnd],
			["Class III", classIIIEndToEnd],
		] as const) {
			const { rgba } = buildProfileBuffer(spec, "right");
			const sAnchor = baseAnchorsRight.S;
			const nAnchor = baseAnchorsRight.N;
			assert.ok(sAnchor && nAnchor);

			const templateOnly = computeContourDraftLandmarks({
				frameWidth: width,
				frameHeight: height,
				sellaAnchor: sAnchor,
				nasionAnchor: nAnchor,
				facing: "right",
				scaleMmPerPixel: 1.0,
			});
			const withSoftProfile = computeContourDraftLandmarks({
				image: { width, height, data: rgba, channels: 4 },
				frameWidth: width,
				frameHeight: height,
				sellaAnchor: sAnchor,
				nasionAnchor: nAnchor,
				facing: "right",
				scaleMmPerPixel: 1.0,
				maxWorkingDim: 240,
			});
			assert.equal(templateOnly.ok, true);
			assert.equal(withSoftProfile.ok, true);
			assert.equal(withSoftProfile.softTissueProfile?.isUsable, true);
			assert.equal(withSoftProfile.softTissueLandmarks?.isUsable, true);
			assert.ok(withSoftProfile.softTissueAppliedKeys?.includes("Prn"));
			assert.ok(withSoftProfile.softTissueAppliedKeys?.includes("Ls"));
			assert.ok(withSoftProfile.softTissueAppliedKeys?.includes("Pog_prime"));

			for (const [key, truth, maxErrPx] of [
				["Prn", spec.prn, 5.0],
				["Ls", spec.ls, 6.0],
				["Li", spec.li, 8.0],
				["Pog_prime", spec.pogPrime, 5.0],
			] as const) {
				const refinedPt = withSoftProfile.landmarks[key];
				const blindPt = templateOnly.landmarks[key];
				assert.ok(refinedPt && blindPt, `${label}: missing ${key}`);
				const refinedErr = distance(refinedPt, truth);
				const blindErr = distance(blindPt, truth);
				assert.ok(
					refinedErr <= maxErrPx,
					`${label} ${key}: expected <=${maxErrPx}px on real skin, got ${refinedErr.toFixed(2)}px (got ${refinedPt.x},${refinedPt.y} vs ${truth.x},${truth.y})`,
				);
				assert.ok(
					refinedErr < blindErr,
					`${label} ${key}: expected soft-tissue refinement (${refinedErr.toFixed(2)}px) to beat blind template (${blindErr.toFixed(2)}px)`,
				);
			}

			// Manual locked Prn must NOT be overwritten by soft-tissue curve
			const manualPrn = { x: 177, y: 99 };
			const lockedRes = computeContourDraftLandmarks({
				image: { width, height, data: rgba, channels: 4 },
				frameWidth: width,
				frameHeight: height,
				sellaAnchor: sAnchor,
				nasionAnchor: nAnchor,
				existingLandmarks: { Prn: manualPrn },
				lockedKeys: new Set(["Prn"]),
				facing: "right",
				scaleMmPerPixel: 1.0,
				maxWorkingDim: 240,
			});
			assert.equal(lockedRes.ok, true);
			assert.deepEqual(lockedRes.landmarks.Prn, manualPrn);
			assert.equal(lockedRes.assessments.Prn?.source, "manual");
			assert.equal(lockedRes.softTissueAppliedKeys?.includes("Prn") ?? false, false);
		}

		// 2b. Mirror check for end-to-end Class III facing="left"
		{
			const { rgba: leftRgba } = buildProfileBuffer(classIIIEndToEnd, "left");
			const sLeft = mirrorPt(baseAnchorsRight.S ?? { x: 84, y: 68 }, "left");
			const nLeft = mirrorPt(baseAnchorsRight.N ?? { x: 146, y: 60 }, "left");
			const resLeft = computeContourDraftLandmarks({
				image: { width, height, data: leftRgba, channels: 4 },
				frameWidth: width,
				frameHeight: height,
				sellaAnchor: sLeft,
				nasionAnchor: nLeft,
				facing: "left",
				scaleMmPerPixel: 1.0,
				maxWorkingDim: 240,
			});
			assert.equal(resLeft.ok, true);
			assert.equal(resLeft.softTissueLandmarks?.isUsable, true);
			const prnTruthL = mirrorPt(classIIIEndToEnd.prn, "left");
			const pogTruthL = mirrorPt(classIIIEndToEnd.pogPrime, "left");
			assert.ok(resLeft.landmarks.Prn && distance(resLeft.landmarks.Prn, prnTruthL) <= 5.0);
			assert.ok(resLeft.landmarks.Pog_prime && distance(resLeft.landmarks.Pog_prime, pogTruthL) <= 5.0);
			assert.ok(
				resLeft.landmarks.Me && resLeft.landmarks.N && resLeft.landmarks.Me.y > resLeft.landmarks.N.y,
			);
			assert.ok(
				resLeft.landmarks.Go && resLeft.landmarks.S && resLeft.landmarks.Go.y > resLeft.landmarks.S.y,
			);
			assert.ok(
				resLeft.landmarks.B && resLeft.landmarks.A && resLeft.landmarks.B.y > resLeft.landmarks.A.y,
			);
			assert.ok(
				resLeft.landmarks.Pog_prime && resLeft.landmarks.N && resLeft.landmarks.Pog_prime.x < resLeft.landmarks.N.x,
			);
			assert.ok(
				resLeft.landmarks.Prn && resLeft.landmarks.N && resLeft.landmarks.Prn.x < resLeft.landmarks.N.x,
			);
			assert.ok(
				resLeft.landmarks.Pog && resLeft.landmarks.S && resLeft.landmarks.Pog.x < resLeft.landmarks.S.x,
			);
		}

		// 3. Negative cases: pure black frame, flat uniform frame, anterior-cropped frame, cbct_crop without nose/forehead
		const blackGray = new Uint8Array(width * height);
		const blackCurve = extractSoftTissueProfileCurve(blackGray, width, height, "right");
		assert.equal(blackCurve.isUsable, false);
		const blackSoft = detectSoftTissueProfileLandmarks(blackCurve, baseAnchorsRight, "right");
		assert.equal(blackSoft.isUsable, false);
		assert.equal(blackSoft.doubt, true);
		assert.equal(blackSoft.Prn, null);
		assert.equal(blackSoft.Pog_prime, null);
		assert.equal(blackSoft.Sn, null);
		assert.equal(blackSoft.Ls, null);
		assert.equal(blackSoft.Li, null);
		assert.equal(blackSoft.Ns, null);
		assert.equal(blackSoft.Sm, null);

		// Anterior-cropped radiograph (skin hits right border x=width-1 across >35% of rows)
		const croppedEdge = new Uint8Array(width * height);
		for (let y = 30; y < 210; y++) {
			for (let x = 80; x < width; x++) {
				croppedEdge[y * width + x] = 65;
			}
		}
		const croppedCurve = extractSoftTissueProfileCurve(croppedEdge, width, height, "right");
		assert.equal(croppedCurve.isAnteriorCropped, true);
		assert.equal(croppedCurve.isUsable, false);
		const croppedSoft = detectSoftTissueProfileLandmarks(croppedCurve, baseAnchorsRight, "right");
		assert.equal(croppedSoft.isUsable, false);
		assert.equal(croppedSoft.doubt, true);
		assert.equal(croppedSoft.Prn, null);

		// Short cbct_crop missing forehead and nose tip (only small jaw slab below y=138, height < 25mm)
		const cbctCrop = new Uint8Array(width * height);
		for (let y = 138; y < 158; y++) {
			const skinX = evalSkinX(y, classIProfile) ?? 170;
			for (let x = 60; x <= skinX; x++) {
				cbctCrop[y * width + x] = 55;
			}
		}
		const shortCropCurve = extractSoftTissueProfileCurve(cbctCrop, width, height, "right");
		const shortCropSoft = detectSoftTissueProfileLandmarks(shortCropCurve, baseAnchorsRight, "right");
		assert.equal(shortCropSoft.isUsable, false);
		assert.equal(shortCropSoft.doubt, true);
		assert.equal(shortCropSoft.Prn, null);
		assert.equal(shortCropSoft.Ns, null);
	});

	it("ignores disconnected film-edge glare strips & X-ray text markers and auto-detects true facing direction", () => {
		const width = 240;
		const height = 180;
		const makeGrid = (facing: "right" | "left", addGlareAndMarkers: boolean) => {
			const lum = new Float32Array(width * height);
			const rgba = new Uint8ClampedArray(width * height * 4);
			for (let y = 10; y < height - 6; y++) {
				// Cranium wider posteriorly in upper half; jaw/nose protruding anteriorly in lower half.
				const t = (y - 10) / (height - 16);
				const backX = 28 + (t > 0.5 ? (t - 0.5) * 48 : 0);
				let frontX = 165;
				if (t < 0.3) frontX = 164 + t * 18; // forehead
				else if (t < 0.42) frontX = 170 - (t - 0.3) * 70; // nasion dip
				else if (t < 0.56) frontX = 162 + (t - 0.42) * 240; // nose bridge -> Prn
				else if (t < 0.64) frontX = 196 - (t - 0.56) * 250; // nose base -> Sn
				else if (t < 0.72) frontX = 176 + (t - 0.64) * 160; // upper lip -> Ls
				else if (t < 0.77) frontX = 189 - (t - 0.72) * 220; // stomion
				else if (t < 0.84) frontX = 178 + (t - 0.77) * 120; // lower lip -> Li
				else if (t < 0.90) frontX = 186 - (t - 0.84) * 180; // mentolabial fold -> Sm
				else frontX = 175 + (t - 0.90) * 120; // chin -> Pog'

				for (let x = 0; x < width; x++) {
					const cx = facing === "right" ? x : width - 1 - x;
					const val = cx >= backX && cx <= frontX ? (cx <= frontX - 8 ? 0.78 : 0.25) : 0.0;
					lum[y * width + x] = val;
					const u8 = Math.round(val * 255);
					const b = (y * width + x) * 4;
					rgba[b] = u8;
					rgba[b + 1] = u8;
					rgba[b + 2] = u8;
					rgba[b + 3] = 255;
				}
			}

			if (addGlareAndMarkers) {
				// Simulate 5px vertical film-edge glare strip + bright "L / ID" marker block in anterior lower corner.
				for (let y = 0; y < height; y++) {
					for (let dx = 0; dx < 5; dx++) {
						const gx = facing === "right" ? width - 1 - dx : dx;
						const b = (y * width + gx) * 4;
						lum[y * width + gx] = 0.22;
						rgba[b] = 56;
						rgba[b + 1] = 56;
						rgba[b + 2] = 56;
					}
				}
				for (let y = height - 42; y < height - 10; y++) {
					for (let dx = 10; dx < 28; dx++) {
						const mx = facing === "right" ? width - 1 - dx : dx;
						const b = (y * width + mx) * 4;
						lum[y * width + mx] = 0.95;
						rgba[b] = 242;
						rgba[b + 1] = 242;
						rgba[b + 2] = 242;
					}
				}
			}
			return { lum, rgba };
		};

		// 1. Film-edge glare + text marker must NOT cause false isAnteriorCropped=true or pull Prn onto the border.
		const rightGlare = makeGrid("right", true);
		const curveR = extractSoftTissueProfileCurve(rightGlare.lum, width, height, "right");
		assert.equal(curveR.isAnteriorCropped, false);
		assert.equal(curveR.isUsable, true);
		for (let y = 20; y < height - 15; y++) {
			const xv = curveR.xByRow[y];
			if (xv !== undefined && Number.isFinite(xv)) {
				assert.ok(xv < 210, `Expected profile x (${xv.toFixed(1)}) off glare edge at y=${y}`);
			}
		}

		// 2. Auto-detect facing must override wrong caller hint for both right- and left-facing radiographs.
		assert.equal(detectCephFacingFromWorkingLum01(rightGlare.lum, width, height, "left"), "right");
		const leftGlare = makeGrid("left", true);
		assert.equal(detectCephFacingFromWorkingLum01(leftGlare.lum, width, height, "right"), "left");

		// 3. Full pipeline with wrong facing="left" on a right-facing radiograph detects right & places nose tip on real face.
		const autoR = computeContourDraftLandmarks({
			image: { width, height, data: rightGlare.rgba, channels: 4 },
			frameWidth: width,
			frameHeight: height,
			facing: "left",
		});
		assert.equal(autoR.ok, true);
		assert.equal(autoR.softTissueProfile?.facing, "right");
		assert.equal(autoR.softTissueProfile?.isAnteriorCropped, false);
		assert.ok((autoR.softTissueLandmarks?.detectedCount ?? 0) >= 5);
		assert.ok(autoR.landmarks.Prn && autoR.landmarks.Prn.x > 180 && autoR.landmarks.Prn.x < 208);

		// 4. Genuine left-facing radiograph with wrong facing="right" detects left & places Prn on the left side.
		const autoL = computeContourDraftLandmarks({
			image: { width, height, data: leftGlare.rgba, channels: 4 },
			frameWidth: width,
			frameHeight: height,
			facing: "right",
		});
		assert.equal(autoL.ok, true);
		assert.equal(autoL.softTissueProfile?.facing, "left");
		assert.ok((autoL.softTissueLandmarks?.detectedCount ?? 0) >= 5);
		assert.ok(autoL.landmarks.Prn && autoL.landmarks.Prn.x > 30 && autoL.landmarks.Prn.x < 60);

		// 5. Cropped-FOV CBCT case: posterior cranium touches left edge, anterior face faces open air on right.
		const cbctLum = new Float32Array(width * height);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < 185; x++) {
				cbctLum[y * width + x] = 0.5;
			}
		}
		assert.equal(detectCephFacingFromWorkingLum01(cbctLum, width, height, "left"), "right");

		// 6. Mirrored CBCT crop: posterior cranium touches right edge -> detected left.
		const cbctLumLeft = new Float32Array(width * height);
		for (let y = 0; y < height; y++) {
			for (let x = 55; x < width; x++) {
				cbctLumLeft[y * width + x] = 0.5;
			}
		}
		assert.equal(detectCephFacingFromWorkingLum01(cbctLumLeft, width, height, "right"), "left");
	});

	it("strips bottom-margin anterior flare ledges and recovers Ns on cropped CBCT-like silhouettes", () => {
		const width = 240;
		const height = 160;
		for (const facing of ["right", "left"] as const) {
			const lum = new Float32Array(width * height);
			for (let y = 0; y < height; y++) {
				const t = y / (height - 1);
				let skinX = 200;
				if (t < 0.16) skinX = 238 - t * 60; // top circular FOV flare rim
				else if (t < 0.34) skinX = 228 - ((t - 0.16) / 0.18) * 18; // slope into nasion saddle (min ~210, y~54)
				else if (t < 0.58) skinX = 210 + ((t - 0.34) / 0.24) * 15; // nasal bridge to Prn (~225, y~92 -> noseH~38)
				else if (t < 0.72) skinX = 225 - ((t - 0.58) / 0.14) * 20; // columella to Sn (~205, y~115)
				else if (t < 0.85) skinX = 205 + ((t - 0.72) / 0.13) * 8; // upper lip Ls (~213, y~135)
				else skinX = 213 - ((t - 0.85) / 0.15) * 6; // stable lower edge (~207)

				// Inject a 6-row bottom-margin scanner/rim flare ledge jumping +28px anteriorly.
				if (y >= height - 6) {
					skinX = 236;
				}
				for (let x = 0; x < width; x++) {
					const cx = facing === "right" ? x : width - 1 - x;
					lum[y * width + x] = cx >= 0 && cx <= skinX ? 0.5 : 0.0;
				}
			}

			const curve = extractSoftTissueProfileCurve(lum, width, height, facing);
			assert.equal(curve.isUsable, true);
			assert.equal(curve.isAnteriorCropped, false);
			// The bottom flare ledge must be stripped so the smoothed curve never drags out toward the frame edge.
			for (let y = height - 12; y < height; y++) {
				const xv = curve.xByRow[y];
				if (xv !== undefined && Number.isFinite(xv)) {
					const ant = facing === "right" ? xv : width - 1 - xv;
					assert.ok(
						ant < 216,
						`Expected tail flare stripped (${facing}) at y=${y}, got ant=${ant.toFixed(1)}`,
					);
				}
			}
			assert.ok(curve.maxValidY !== null && curve.maxValidY <= height - 7);

			// Short CBCT-like bone anchors (S/N high, Pog/Me clamped at bottom edge; maxY - Prn.y ~ 61 < 1.8 * noseH ~ 68).
			const m = (x: number, y: number) => ({ x: facing === "right" ? x : width - 1 - x, y });
			const anchors: SoftTissueBoneAnchors = {
				S: m(85, 56),
				N: m(175, 52),
				ANS: m(175, 118),
				A: m(174, 126),
				U1t: m(176, 158),
				B: m(168, 159),
				Pog: m(172, 159),
				Me: m(162, 159),
			};
			const lm = detectSoftTissueProfileLandmarks(curve, anchors, facing);
			assert.equal(lm.isUsable, true);
			assert.ok(lm.Ns, `Expected Ns recovered via saddle fallback (${facing})`);
			assert.ok(lm.Ns.y >= 46 && lm.Ns.y <= 64, `Unexpected Ns.y=${lm.Ns.y} (${facing})`);
			assert.ok(lm.Prn, `Expected Prn (${facing})`);
			assert.ok(lm.Sn, `Expected Sn (${facing})`);
			assert.ok(lm.Ls, `Expected Ls (${facing})`);
			// Bottom truncated right below upper lip: must not hallucinate Li/Sm/Pog'.
			assert.equal(lm.Li, null);
			assert.equal(lm.Sm, null);
			assert.equal(lm.Pog_prime, null);
		}

		// Negative control: genuine gradual chin/chest protrusion in the bottom 10% (no sudden ledge jump) is preserved.
		const chinLum = new Float32Array(width * height);
		for (let y = 0; y < height; y++) {
			const skinX = y >= height - 10 ? 190 + (y - (height - 10)) * 2 : 190;
			for (let x = 0; x <= skinX; x++) {
				chinLum[y * width + x] = 0.5;
			}
		}
		const chinCurve = extractSoftTissueProfileCurve(chinLum, width, height, "right");
		assert.equal(chinCurve.maxValidY, height - 1);
	});

	it("extractCephMandibleOutline2D extracts closed smoothed contour, fills holes, caps grid, and wires into autoAlign", () => {
		// Synthetic L-shaped mandible with internal 3x3 mm hole and isolated 1-pixel noise speck
		const maskPts: CephMandibleMaskPoint2D[] = [];
		for (let a = 0; a <= 40; a += 0.5) {
			for (let s = 0; s <= 16; s += 0.5) {
				// Leave an interior hole [18..22] x [6..10]
				if (a >= 18 && a <= 22 && s >= 6 && s <= 10) continue;
				maskPts.push({ anteriorMm: a, superiorMm: s });
			}
		}
		// Ascending ramus
		for (let a = 0; a <= 12; a += 0.5) {
			for (let s = 16; s <= 44; s += 0.5) {
				maskPts.push({ anteriorMm: a, superiorMm: s });
			}
		}
		// Isolated far speck (should be removed by opening(1) and excluded from longest contour)
		maskPts.push({ anteriorMm: 62, superiorMm: 55 });

		const outline = extractCephMandibleOutline2D(maskPts, { stepMm: 0.5 });
		assert.equal(outline.ok, true);
		assert.equal(outline.stepMm, 0.5);
		assert.ok(outline.gridWidth <= 512 && outline.gridHeight <= 512);
		assert.ok(outline.contourMm.length >= 120, `Expected dense closed contour, got ${outline.contourMm.length}`);
		// Every contour point stays finite and inside the mandible body (isolated speck dropped!)
		for (const pt of outline.contourMm) {
			assert.ok(Number.isFinite(pt.anteriorMm) && Number.isFinite(pt.superiorMm));
			assert.ok(pt.anteriorMm >= -2 && pt.anteriorMm <= 43, `Speck leaked into contour: a=${pt.anteriorMm}`);
			assert.ok(pt.superiorMm >= -2 && pt.superiorMm <= 47, `Speck leaked into contour: s=${pt.superiorMm}`);
		}
		// Perimeter should wrap cleanly (first and last point close after wrap smoothing)
		const first = outline.contourMm[0];
		const last = outline.contourMm[outline.contourMm.length - 1];
		assert.ok(first && last);
		const seamDist = Math.hypot(first.anteriorMm - last.anteriorMm, first.superiorMm - last.superiorMm);
		assert.ok(seamDist < 2.0, `Expected closed wrapped contour seam < 2 mm, got ${seamDist}`);

		// Real Oraxis sagittal skull/mandible edge dataset (1128 points from ceph_template.npz)
		const realOraxisPts: CephMandibleMaskPoint2D[] = ORAXIS_CEPH_TEMPLATE_EDGES_MM.map(([x, y]) => ({
			anteriorMm: x,
			superiorMm: y,
		}));
		const realOutline = extractCephMandibleOutline2D(realOraxisPts, { stepMm: 0.5 });
		assert.equal(realOutline.ok, true);
		assert.ok(realOutline.contourMm.length >= 40);
		assert.ok(realOutline.gridWidth <= 512 && realOutline.gridHeight <= 512);

		// Huge span triggers RAM cap (grid <= 512x512, stepMm enlarged automatically)
		const hugePts: CephMandibleMaskPoint2D[] = [];
		for (let i = 0; i < 120; i++) {
			hugePts.push({ anteriorMm: (i % 12) * 180, superiorMm: Math.floor(i / 12) * 180 });
		}
		const hugeOutline = extractCephMandibleOutline2D(hugePts, { stepMm: 0.5, maxGridDim: 256, closingIterations: 3 });
		assert.ok(hugeOutline.gridWidth <= 256 && hugeOutline.gridHeight <= 256);
		assert.ok(hugeOutline.stepMm > 0.5);

		// Fewer than 100 valid points or all-NaN -> honest ok: false
		const tooSmall = extractCephMandibleOutline2D(maskPts.slice(0, 50));
		assert.equal(tooSmall.ok, false);
		assert.ok(tooSmall.reasonRu && tooSmall.reasonRu.length > 0);
		const nanPts = Array.from({ length: 120 }, () => ({ anteriorMm: Number.NaN, superiorMm: Number.NaN }));
		assert.equal(extractCephMandibleOutline2D(nanPts).ok, false);

		// Live integration through computeContourDraftLandmarks returns both mandibleOutline & distalMolarMd
		const integrated = computeContourDraftLandmarks({
			frameWidth: 800,
			frameHeight: 800,
			sellaAnchor: { x: 260, y: 200 },
			nasionAnchor: { x: 460, y: 180 },
			scaleMmPerPixel: 0.5,
			mandibleMaskPointsMm: maskPts,
			u6Anchor: { x: 380, y: 360 },
		});
		assert.equal(integrated.ok, true);
		assert.equal(integrated.mandibleOutline?.ok, true);
		assert.ok(integrated.distalMolarMd);
		assert.equal(integrated.distalMolarMd.offsetMm, 7.0);
		assert.equal(integrated.distalMolarMd.offsetPx, 14.0);
	});
});
