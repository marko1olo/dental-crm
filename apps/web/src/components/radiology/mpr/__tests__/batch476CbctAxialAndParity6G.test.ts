import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import {
	computeSynchronizedCrosshairProjections,
	DEFAULT_OBLIQUE_ROTATION,
	DEFAULT_VIEWPORT_TRANSFORM,
	getOrthogonalSliceGeometry,
	mapCanvasPointerToWorldMmWithTransform,
	worldMmToSlicePx,
	worldMmToVoxel,
} from "../../cbctMprMath";
import { buildDentalArchCurve, DEFAULT_MANDIBULAR_ARCH_ANCHORS } from "../../dentalCurveEngine";
import { drawAxialMprOverlay } from "../cbctAxialOverlayRenderer";
import { drawCoronalMprOverlay } from "../cbctCoronalOverlayRenderer";
import { drawSagittalMprOverlay } from "../cbctSagittalOverlayRenderer";
import {
	IMPLANT_BADGE_GAP_X,
	IMPLANT_BADGE_GAP_Y,
	IMPLANT_BADGE_HEIGHT,
	IMPLANT_BADGE_MARGIN,
	IMPLANT_BADGE_TIP_HEIGHT,
	IMPLANT_BADGE_WIDTH,
	layoutImplantFdiBadges,
	type ImplantFdiBadgeInput,
} from "../cbctOrthogonalOverlayRenderer";
import type { MprOverlayParams } from "../cbctOverlayTypes";

interface RecordedDrawOp {
	readonly op: string;
	readonly args: readonly unknown[];
	readonly stroke: string;
	readonly fill: string;
	readonly lineWidth: number;
}

function createRecordingCanvasContext(width: number, height: number): {
	readonly ctx: CanvasRenderingContext2D;
	readonly ops: RecordedDrawOp[];
	readonly texts: Array<{ readonly text: string; readonly x: number; readonly y: number }>;
	readonly badgeRects: Array<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }>;
} {
	const ops: RecordedDrawOp[] = [];
	const texts: Array<{ readonly text: string; readonly x: number; readonly y: number }> = [];
	const badgeRects: Array<{ readonly x: number; readonly y: number; readonly w: number; readonly h: number }> = [];
	let fillStyle = "";
	let strokeStyle = "";
	let lineWidth = 1;
	let lineCap = "butt";
	let lineJoin = "miter";
	let font = "";
	let textAlign = "left";
	let textBaseline = "alphabetic";
	let globalAlpha = 1;
	let shadowColor = "";
	let shadowBlur = 0;

	const record =
		(op: string) =>
		(...args: readonly unknown[]) => {
			ops.push({
				op,
				args: args.map((a) => (typeof a === "number" ? Number(a.toFixed(4)) : a)),
				stroke: strokeStyle,
				fill: fillStyle,
				lineWidth,
			});
			if (op === "fillText" && typeof args[0] === "string" && typeof args[1] === "number" && typeof args[2] === "number") {
				texts.push({ text: args[0], x: args[1], y: args[2] });
			}
			if (
				(op === "roundRect" || op === "rect") &&
				typeof args[0] === "number" &&
				typeof args[1] === "number" &&
				args[2] === IMPLANT_BADGE_WIDTH &&
				args[3] === IMPLANT_BADGE_HEIGHT
			) {
				badgeRects.push({ x: args[0], y: args[1], w: args[2], h: args[3] });
			}
		};

	const raw = {
		canvas: { width, height },
		save: record("save"),
		restore: record("restore"),
		translate: record("translate"),
		scale: record("scale"),
		rotate: record("rotate"),
		beginPath: record("beginPath"),
		closePath: record("closePath"),
		moveTo: record("moveTo"),
		lineTo: record("lineTo"),
		arc: record("arc"),
		ellipse: record("ellipse"),
		rect: record("rect"),
		roundRect: record("roundRect"),
		stroke: record("stroke"),
		fill: record("fill"),
		fillRect: record("fillRect"),
		strokeRect: record("strokeRect"),
		clearRect: record("clearRect"),
		setLineDash: record("setLineDash"),
		fillText: record("fillText"),
		strokeText: record("strokeText"),
		measureText: (text: string) => ({ width: text.length * 7 }),
		get fillStyle() { return fillStyle; },
		set fillStyle(val: string) { fillStyle = val; },
		get strokeStyle() { return strokeStyle; },
		set strokeStyle(val: string) { strokeStyle = val; },
		get lineWidth() { return lineWidth; },
		set lineWidth(val: number) { lineWidth = val; },
		get lineCap() { return lineCap; },
		set lineCap(val: string) { lineCap = val; },
		get lineJoin() { return lineJoin; },
		set lineJoin(val: string) { lineJoin = val; },
		get font() { return font; },
		set font(val: string) { font = val; },
		get textAlign() { return textAlign; },
		set textAlign(val: string) { textAlign = val; },
		get textBaseline() { return textBaseline; },
		set textBaseline(val: string) { textBaseline = val; },
		get globalAlpha() { return globalAlpha; },
		set globalAlpha(val: number) { globalAlpha = val; },
		get shadowColor() { return shadowColor; },
		set shadowColor(val: string) { shadowColor = val; },
		get shadowBlur() { return shadowBlur; },
		set shadowBlur(val: number) { shadowBlur = val; },
	};

	const ctx: CanvasRenderingContext2D = Object.create(
		null,
		Object.getOwnPropertyDescriptors(raw),
	);
	return { ctx, ops, texts, badgeRects };
}

function makeVolume(
	dims: { width: number; height: number; depth: number },
	sp: { x: number; y: number; z: number },
): CbctVoxelVolume {
	const physX = dims.width * sp.x;
	const physY = dims.height * sp.y;
	const physZ = dims.depth * sp.z;
	return {
		id: `vol-b476-${sp.x}-${sp.y}-${sp.z}`,
		dimensions: dims,
		spacingMm: sp,
		originMm: { x: -physX / 2, y: -physY / 2, z: -physZ / 2 },
		physicalSizeMm: { x: physX, y: physY, z: physZ },
		data: new Int16Array(dims.width * dims.height * dims.depth).fill(-1000),
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

function makeBaseParams(
	volume: CbctVoxelVolume,
	overrides: Partial<MprOverlayParams> = {},
): MprOverlayParams {
	return {
		volume,
		crosshairMm: { x: 0, y: 0, z: 0 },
		transform: DEFAULT_VIEWPORT_TRANSFORM,
		invertColors: false,
		slabMode: "single",
		slabThicknessMm: 1.0,
		rulers: [],
		activeRuler: null,
		angles: [],
		activeAngle: null,
		probeMarkers: [],
		activeProbe: null,
		selectedMeasurement: null,
		hoveredMeasurementHandle: null,
		draggingMeasurementHandle: null,
		activeTool: "crosshair",
		studioMode: "implant",
		implant3DWorld: null,
		nerveAuditResult: {
			isDangerous: false,
			isWarning: false,
			netClearanceToCanalWallMm: 5.0,
			clinicalMessageRu: "Безопасно",
		},
		interpolatedNerve3D: [],
		nervePoints: [],
		nerveTotalLengthMm: 0,
		selectedNerveNodeIdx: null,
		obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
		activeRotationHandle: null,
		hoveredHandle: null,
		showEdgeRulers: false,
		isHovered: false,
		...overrides,
	};
}

function assertClose(actual: number, expected: number, eps: number, label: string): void {
	assert.ok(
		Math.abs(actual - expected) <= eps,
		`${label}: expected ${expected} ± ${eps}, got ${actual}`,
	);
}

function assertNoBadgeOverlap(
	rects: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[],
	canvasW: number,
	canvasH: number,
): void {
	for (const r of rects) {
		assert.ok(r.x >= IMPLANT_BADGE_MARGIN - 0.01, `Badge left ${r.x} clipped outside margin`);
		assert.ok(r.x + r.w <= canvasW - IMPLANT_BADGE_MARGIN + 0.01, `Badge right ${r.x + r.w} clipped past ${canvasW}`);
		assert.ok(r.y >= IMPLANT_BADGE_MARGIN - 0.01, `Badge top ${r.y} clipped outside margin`);
		assert.ok(r.y + r.h + IMPLANT_BADGE_TIP_HEIGHT <= canvasH - IMPLANT_BADGE_MARGIN + 0.01, `Badge bottom ${r.y + r.h + IMPLANT_BADGE_TIP_HEIGHT} clipped past ${canvasH}`);
	}
	for (let i = 0; i < rects.length; i++) {
		for (let j = i + 1; j < rects.length; j++) {
			const a = rects[i];
			const b = rects[j];
			if (!a || !b) continue;
			const horizOverlap = Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) < IMPLANT_BADGE_WIDTH + IMPLANT_BADGE_GAP_X - 0.01;
			const vertOverlap = Math.abs((a.y + a.h / 2) - (b.y + b.h / 2)) < IMPLANT_BADGE_HEIGHT + IMPLANT_BADGE_GAP_Y - 0.01;
			assert.equal(horizOverlap && vertOverlap, false, `Badges ${i} and ${j} overlap: (${a.x},${a.y}) vs (${b.x},${b.y})`);
		}
	}
}

describe("Batch476 — CBCT Axial Per-Implant Audit, Anisotropic Sync/Pointer & All-on-4 Badge Stacking", () => {
	it("1. drawAxialMprOverlay evaluates per-implant IAN nerve safety independently with strict no-spline isolation", () => {
		const vol = makeVolume({ width: 160, height: 160, depth: 100 }, { x: 0.25, y: 0.25, z: 0.25 });
		const ianSpline = [
			{ x: 0, y: -15, z: -10.0 },
			{ x: 0, y: 0, z: -10.0 },
			{ x: 0, y: 15, z: -10.0 },
		];
		const safeImplant = {
			entry3D: { x: -10.0, y: 0, z: 4.0 },
			apex3D: { x: -10.0, y: 0, z: -4.0 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8.0,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 36,
			normal2D: { x: 0, y: 1 },
		};
		const dangerImplant = {
			entry3D: { x: 0.0, y: 0, z: 0.0 },
			apex3D: { x: 0.0, y: 0, z: -8.5 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8.5,
			diameterMm: 4.0,
			platformDiameterMm: 4.0,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: 37,
			normal2D: { x: 0, y: 1 },
		};

		// Even when nerveAuditResult is stale-danger, safeImplant (#36) MUST remain green (#10b981) while dangerImplant (#37) is red (#ef4444)
		const withSplineDanger = createRecordingCanvasContext(160, 160);
		drawAxialMprOverlay(
			withSplineDanger.ctx,
			makeBaseParams(vol, {
				crosshairMm: { x: 0, y: 0, z: -2.0 },
				implant3DWorld: dangerImplant,
				implants3DWorld: [dangerImplant, safeImplant],
				nerveAuditResult: {
					isDangerous: true,
					isWarning: false,
					netClearanceToCanalWallMm: 0.1,
					clinicalMessageRu: "Опасность",
				},
				nervePoints: ianSpline,
				interpolatedNerve3D: ianSpline,
			}),
		);
		assert.equal(withSplineDanger.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0), true);
		assert.equal(withSplineDanger.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0), true);

		// Even when nerveAuditResult is stale-safe, 3D spline audit MUST paint #37 red (#ef4444) and #36 green (#10b981)
		const withSplineSafeOverride = createRecordingCanvasContext(160, 160);
		drawAxialMprOverlay(
			withSplineSafeOverride.ctx,
			makeBaseParams(vol, {
				crosshairMm: { x: 0, y: 0, z: -2.0 },
				implant3DWorld: dangerImplant,
				implants3DWorld: [dangerImplant, safeImplant],
				nerveAuditResult: {
					isDangerous: false,
					isWarning: false,
					netClearanceToCanalWallMm: 9.0,
					clinicalMessageRu: "Устаревший статус",
				},
				nervePoints: ianSpline,
				interpolatedNerve3D: ianSpline,
			}),
		);
		assert.equal(withSplineSafeOverride.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0), true);
		assert.equal(withSplineSafeOverride.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0), true);

		// Strict no-spline isolation: secondary implant must NOT leak danger color from primary implant3DWorld
		const noSpline = createRecordingCanvasContext(160, 160);
		drawAxialMprOverlay(
			noSpline.ctx,
			makeBaseParams(vol, {
				crosshairMm: { x: 0, y: 0, z: -2.0 },
				implant3DWorld: dangerImplant,
				implants3DWorld: [dangerImplant, safeImplant],
				nerveAuditResult: {
					isDangerous: true,
					isWarning: false,
					netClearanceToCanalWallMm: 0.1,
					clinicalMessageRu: "Опасность",
				},
				nervePoints: [],
				interpolatedNerve3D: [],
			}),
		);
		assert.equal(noSpline.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444" && o.lineWidth === 2.0), true);
		assert.equal(noSpline.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0), true);

		// When primary implant3DWorld is null and no spline exists, neither implant inherits danger color
		const noPrimaryNoSpline = createRecordingCanvasContext(160, 160);
		drawAxialMprOverlay(
			noPrimaryNoSpline.ctx,
			makeBaseParams(vol, {
				crosshairMm: { x: 0, y: 0, z: -2.0 },
				implant3DWorld: null,
				implants3DWorld: [dangerImplant, safeImplant],
				nerveAuditResult: {
					isDangerous: true,
					isWarning: false,
					netClearanceToCanalWallMm: 0.1,
					clinicalMessageRu: "Опасность",
				},
				nervePoints: [],
				interpolatedNerve3D: [],
			}),
		);
		assert.equal(noPrimaryNoSpline.ops.some((o) => o.op === "stroke" && o.stroke === "#ef4444"), false);
		assert.equal(noPrimaryNoSpline.ops.some((o) => o.op === "stroke" && o.stroke === "#10b981" && o.lineWidth === 2.0), true);
	});

	it("2. computeSynchronizedCrosshairProjections matches worldMmToSlicePx, spline arc length, and cross-section height", () => {
		const isoVol = makeVolume({ width: 80, height: 90, depth: 70 }, { x: 0.3, y: 0.3, z: 0.3 });
		const pt = { x: 3.0, y: -6.0, z: 4.5 };
		const isoVox = worldMmToVoxel(pt, isoVol);
		const isoProj = computeSynchronizedCrosshairProjections(pt, isoVol);
		assert.deepEqual(isoProj.axial.centerSlicePx, { x: isoVox.x, y: isoVox.y });
		assert.deepEqual(isoProj.coronal.centerSlicePx, { x: isoVox.x, y: 69 - isoVox.z });
		assert.deepEqual(isoProj.sagittal.centerSlicePx, { x: isoVox.y, y: 69 - isoVox.z });

		// Symmetric left/right jaw points MUST map to distinct panoCrossX along arch spline (never radial hypot!)
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");
		const leftPt = { x: -25.0, y: 0.0, z: 0.0 };
		const rightPt = { x: 25.0, y: 0.0, z: 0.0 };
		const panoDims = { widthPx: 800, heightPx: 300, heightMm: 74, centerZMm: 0, totalArcLengthMm: arch.totalArcLengthMm };
		const leftProj = computeSynchronizedCrosshairProjections(
			leftPt,
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			panoDims,
			{ centerPointMm: leftPt, widthMm: 24, heightMm: 32, pixelSpacingMm: 0.25 },
			arch,
		);
		const rightProj = computeSynchronizedCrosshairProjections(
			rightPt,
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			panoDims,
			{ centerPointMm: rightPt, widthMm: 24, heightMm: 32, pixelSpacingMm: 0.25 },
			arch,
		);
		assert.ok(leftProj.panoramic.crossSectionLineX !== null && rightProj.panoramic.crossSectionLineX !== null);
		assert.ok(
			Math.abs((leftProj.panoramic.crossSectionLineX ?? 0) - (rightProj.panoramic.crossSectionLineX ?? 0)) > 200,
			`Symmetric arch halves must map far apart on panorama: left=${leftProj.panoramic.crossSectionLineX}, right=${rightProj.panoramic.crossSectionLineX}`,
		);

		// Cross-section axialLineY reacts dynamically to worldMm.z relative to centerPointMm.z (not hardcoded 15.0 / sp)
		const highZProj = computeSynchronizedCrosshairProjections(
			{ x: 0, y: 0, z: 4.0 },
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			panoDims,
			{ centerPointMm: { x: 0, y: 0, z: 0 }, widthMm: 24, heightMm: 32, pixelSpacingMm: 0.25 },
			arch,
		);
		const lowZProj = computeSynchronizedCrosshairProjections(
			{ x: 0, y: 0, z: -4.0 },
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			panoDims,
			{ centerPointMm: { x: 0, y: 0, z: 0 }, widthMm: 24, heightMm: 32, pixelSpacingMm: 0.25 },
			arch,
		);
		assert.ok(highZProj.crossSection.axialLineY < lowZProj.crossSection.axialLineY, "Higher Z must sit closer to top of cross-section");
		assertClose(lowZProj.crossSection.axialLineY - highZProj.crossSection.axialLineY, 32, 1, "8 mm delta / 0.25 mm/px = 32 px");

		// Fallback without archCurve uses distanceAlongArchMm (not radial hypot)
		const fallbackLeft = computeSynchronizedCrosshairProjections(
			leftPt,
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			{ widthPx: 800, heightPx: 300, totalArcLengthMm: 100 },
			{ centerPointMm: leftPt, distanceAlongArchMm: 20, pixelSpacingMm: 0.25 },
		);
		const fallbackRight = computeSynchronizedCrosshairProjections(
			rightPt,
			isoVol,
			DEFAULT_OBLIQUE_ROTATION,
			undefined,
			{ widthPx: 800, heightPx: 300, totalArcLengthMm: 100 },
			{ centerPointMm: rightPt, distanceAlongArchMm: 80, pixelSpacingMm: 0.25 },
		);
		assertClose(fallbackLeft.panoramic.crossSectionLineX ?? -1, Math.round(0.2 * 799), 0, "fallback left arc X");
		assertClose(fallbackRight.panoramic.crossSectionLineX ?? -1, Math.round(0.8 * 799), 0, "fallback right arc X");

		const anisoVol = makeVolume({ width: 100, height: 120, depth: 80 }, { x: 0.2, y: 0.3, z: 0.4 });
		const anisoPt = { x: 2.0, y: -3.0, z: 8.0 };
		const anisoTransforms = {
			axial: { zoom: 1.5, panX: 10, panY: -5 },
			coronal: { zoom: 2.0, panX: -4, panY: 12 },
			sagittal: { zoom: 1.25, panX: 6, panY: 8 },
		};
		const anisoProj = computeSynchronizedCrosshairProjections(
			anisoPt,
			anisoVol,
			DEFAULT_OBLIQUE_ROTATION,
			anisoTransforms,
		);
		const expectedCor = worldMmToSlicePx(anisoPt, "coronal", anisoVol);
		const expectedSag = worldMmToSlicePx(anisoPt, "sagittal", anisoVol);
		assert.notEqual(expectedCor.y, expectedSag.y, "Anisotropic coronal and sagittal Y must differ");
		assert.deepEqual(anisoProj.coronal.centerSlicePx, expectedCor);
		assert.deepEqual(anisoProj.sagittal.centerSlicePx, expectedSag);
		assertClose(anisoProj.coronal.axialLineY, expectedCor.y * 2.0 + 12, 1e-4, "coronal screen axialLineY");
		assertClose(anisoProj.sagittal.axialLineY, expectedSag.y * 1.25 + 8, 1e-4, "sagittal screen axialLineY");
	});

	it("3. mapCanvasPointerToWorldMmWithTransform scales X and Y symmetrically via getOrthogonalSliceGeometry", () => {
		// Edge case where cHeight === depth - 1 triggers the old fragile `Math.abs(cHeight - depth) < 2` branch
		const nearDepthVol = makeVolume({ width: 120, height: 120, depth: 100 }, { x: 0.25, y: 0.25, z: 0.248 });
		const geomCor = getOrthogonalSliceGeometry(nearDepthVol, "coronal");
		assert.equal(geomCor.heightPx, 99);
		const mappedNear = mapCanvasPointerToWorldMmWithTransform(
			{ x: 60, y: 9 },
			{ width: geomCor.widthPx, height: geomCor.heightPx },
			"coronal",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			DEFAULT_VIEWPORT_TRANSFORM,
			nearDepthVol,
		);
		const expectedOffsetZ = ((100 * 0.248) / 99) * (9 - worldMmToSlicePx({ x: 0, y: 0, z: 0 }, "coronal", nearDepthVol).y) * -1;
		assertClose(mappedNear.z, Number(expectedOffsetZ.toFixed(2)), 0.02, "near-depth coronal Z");

		// Scaled display canvas (2x width AND 2x height): X and Y MUST scale symmetrically!
		const anisoVol = makeVolume({ width: 100, height: 120, depth: 80 }, { x: 0.2, y: 0.3, z: 0.4 });
		const corG = getOrthogonalSliceGeometry(anisoVol, "coronal");
		const scaledCanvas = { width: corG.widthPx * 2, height: corG.heightPx * 2 };
		const pivotScaled = {
			x: worldMmToSlicePx({ x: 0, y: 0, z: 0 }, "coronal", anisoVol).x * 2,
			y: worldMmToSlicePx({ x: 0, y: 0, z: 0 }, "coronal", anisoVol).y * 2,
		};
		const scaledRight = mapCanvasPointerToWorldMmWithTransform(
			{ x: pivotScaled.x + 20, y: pivotScaled.y },
			scaledCanvas,
			"coronal",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			DEFAULT_VIEWPORT_TRANSFORM,
			anisoVol,
		);
		const scaledUp = mapCanvasPointerToWorldMmWithTransform(
			{ x: pivotScaled.x, y: pivotScaled.y - 20 },
			scaledCanvas,
			"coronal",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			DEFAULT_VIEWPORT_TRANSFORM,
			anisoVol,
		);
		assertClose(scaledRight.x, 2.0, 0.02, "2x canvas +20px X must map to +2.0 mm (symmetric X/Y)");
		assertClose(scaledUp.z, 2.0, 0.02, "2x canvas -20px Y must map to +2.0 mm (symmetric X/Y)");

		// Unstretched canvas (width=100, height=80 vs corG=100x160): pixelSpacingY scales to 0.4 mm/px
		const unstretched1 = mapCanvasPointerToWorldMmWithTransform(
			{ x: 50, y: 20 },
			{ width: 100, height: 80 },
			"coronal",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			DEFAULT_VIEWPORT_TRANSFORM,
			anisoVol,
		);
		const unstretched2 = mapCanvasPointerToWorldMmWithTransform(
			{ x: 50, y: 40 },
			{ width: 100, height: 80 },
			"coronal",
			{ x: 0, y: 0, z: 0 },
			DEFAULT_OBLIQUE_ROTATION,
			DEFAULT_VIEWPORT_TRANSFORM,
			anisoVol,
		);
		assertClose(unstretched1.z - unstretched2.z, 20 * 0.4, 0.03, "unstretched cHeight=depth uses physZ/cHeight");
	});

	it("4. All-on-4 FDI badges (#31/#32/#41/#42) stack deterministically with zero overlap and strict canvas bounds", () => {
		const vol = makeVolume({ width: 160, height: 160, depth: 120 }, { x: 0.25, y: 0.25, z: 0.25 });
		const makeImplant = (fdi: number, xMm: number, entryZMm: number) => ({
			entry3D: { x: xMm, y: 0, z: entryZMm },
			apex3D: { x: xMm, y: 0, z: entryZMm - 8 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8,
			diameterMm: 4,
			platformDiameterMm: 4,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: fdi,
			normal2D: { x: 0, y: 1 },
		});

		const allOn4Mid = [
			makeImplant(31, -2.0, 0),
			makeImplant(32, -0.5, 0),
			makeImplant(41, 1.0, 0),
			makeImplant(42, 2.5, 0),
		];
		const midCor = createRecordingCanvasContext(160, 120);
		drawCoronalMprOverlay(
			midCor.ctx,
			makeBaseParams(vol, { implants3DWorld: allOn4Mid }),
		);
		assert.deepEqual(
			midCor.texts.filter((t) => t.text.startsWith("#")).map((t) => t.text).sort(),
			["#31", "#32", "#41", "#42"],
		);
		assert.equal(midCor.badgeRects.length, 4);
		assertNoBadgeOverlap(midCor.badgeRects, 160, 120);

		// Permutation invariance: reverse input yields exact same laid-out coordinates
		const reversed = [...allOn4Mid].reverse().map((imp) => ({
			pEntry: worldMmToSlicePx(imp.entry3D, "coronal", vol),
			statusColor: "#10b981",
			targetToothFdi: imp.targetToothFdi,
		}));
		const forward: ImplantFdiBadgeInput[] = allOn4Mid.map((imp) => ({
			pEntry: worldMmToSlicePx(imp.entry3D, "coronal", vol),
			statusColor: "#10b981",
			targetToothFdi: imp.targetToothFdi,
		}));
		assert.deepEqual(
			layoutImplantFdiBadges(forward, DEFAULT_VIEWPORT_TRANSFORM, 160, 120).map((b) => [b.targetToothFdi, b.x, b.y]),
			layoutImplantFdiBadges(reversed, DEFAULT_VIEWPORT_TRANSFORM, 160, 120).map((b) => [b.targetToothFdi, b.x, b.y]),
		);

		// Top-edge maxilla All-on-4: no headroom above -> stacks downward strictly inside canvas
		const allOn4Top = [
			makeImplant(11, -1.5, 13.5),
			makeImplant(12, 0.0, 13.5),
			makeImplant(21, 1.5, 13.5),
			makeImplant(22, 3.0, 13.5),
		];
		const topCor = createRecordingCanvasContext(160, 120);
		drawCoronalMprOverlay(
			topCor.ctx,
			makeBaseParams(vol, { implants3DWorld: allOn4Top }),
		);
		assert.equal(topCor.badgeRects.length, 4);
		assertNoBadgeOverlap(topCor.badgeRects, 160, 120);

		// Edge-clamping and sagittal stacking (4 implants close along Y)
		const edgeBadges = layoutImplantFdiBadges(
			[
				{ pEntry: { x: 1, y: 118 }, statusColor: "#10b981", targetToothFdi: 31 },
				{ pEntry: { x: 3, y: 118 }, statusColor: "#10b981", targetToothFdi: 32 },
				{ pEntry: { x: 159, y: 4 }, statusColor: "#10b981", targetToothFdi: 41 },
			],
			DEFAULT_VIEWPORT_TRANSFORM,
			160,
			120,
		);
		assertNoBadgeOverlap(
			edgeBadges.map((b) => ({ x: b.x - IMPLANT_BADGE_WIDTH / 2, y: b.y, w: IMPLANT_BADGE_WIDTH, h: IMPLANT_BADGE_HEIGHT })),
			160,
			120,
		);

		// Non-overlapping horizontal spacing keeps exact anchor Y (isDisplaced === false)
		const spread = layoutImplantFdiBadges(
			[
				{ pEntry: { x: 30, y: 60 }, statusColor: "#10b981", targetToothFdi: 46 },
				{ pEntry: { x: 120, y: 60 }, statusColor: "#10b981", targetToothFdi: 36 },
			],
			DEFAULT_VIEWPORT_TRANSFORM,
			160,
			120,
		);
		assert.equal(spread.every((b) => !b.isDisplaced && b.y === 42), true);

		// Sagittal renders all 4 stacked cleanly without overlap
		const allOn4Sag = [31, 32, 41, 42].map((fdi, i) => ({
			entry3D: { x: 0, y: i * 0.5, z: 0 },
			apex3D: { x: 0, y: i * 0.5, z: -8 },
			axisUnit3D: { x: 0, y: 0, z: -1 },
			lengthMm: 8,
			diameterMm: 4,
			platformDiameterMm: 4,
			apexDiameterMm: 2.8,
			angulationDeg: 0,
			targetToothFdi: fdi,
			normal2D: { x: 1, y: 0 },
		}));
		const sagRec = createRecordingCanvasContext(160, 120);
		drawSagittalMprOverlay(sagRec.ctx, makeBaseParams(vol, { implants3DWorld: allOn4Sag }));
		assert.equal(sagRec.badgeRects.length, 4);
		assertNoBadgeOverlap(sagRec.badgeRects, 160, 120);
	});
});
