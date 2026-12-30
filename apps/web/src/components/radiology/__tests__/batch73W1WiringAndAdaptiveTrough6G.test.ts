import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OPG_R4_SHARPEN_AMOUNT } from "@dental/shared/radiology";
import { createEmptyCbctVolume, DEFAULT_VIEWPORT_TRANSFORM, type CbctVoxelVolume } from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	buildManualDentalArchCurveFromPoints,
	calculateArchTangentsAndNormals,
	createEmptyDentalArchCurve,
	interpolateAdaptiveTroughThicknessMm,
	remeasureArchCurveAdaptiveTrough,
	updateDentalArchAnchorPosition,
	updateMagneticArchControlPoint,
	type DentalArchCurve,
} from "../cbctArchSplineMath";
import { reconstructPanoramicView } from "../cbctPanoramicCpuEngine";
import { resolveR4SynthSigmaMm } from "../cbctPanoramicR4Adapter";
import { CbctMprGridWorkspaceRenderer } from "../mpr/viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../mpr/viewportsGrid/CbctMprGridProps";
import { handleMprCanvasMouseDown } from "../mpr/interactionHandlers/mprCanvasMouseDown";
import { handleMprCanvasMouseMove } from "../mpr/interactionHandlers/mprCanvasMouseMove";
import type { MprCanvasEventContext } from "../mpr/interactionHandlers/types";

function buildProclinedCbct(): { readonly vol: CbctVoxelVolume; readonly arch: DentalArchCurve } {
	const w = 140;
	const h = 120;
	const d = 64;
	const vol = createEmptyCbctVolume(w, h, d, 1.0, -1000);
	vol.originMm = { x: -70, y: -76, z: -32 };
	const data = vol.data;
	assert.ok(data);
	const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.0, 0);
	const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);
	const midIdx = Math.floor(vecs.length / 2);

	for (let z = 6; z < d - 6; z++) {
		for (let y = 10; y < h - 10; y++) {
			for (let x = 10; x < w - 10; x++) {
				data[z * w * h + y * w + x] = 40;
			}
		}
	}

	for (let i = 0; i < vecs.length; i++) {
		const n = vecs[i];
		if (!n) continue;
		const distFromMid = Math.abs(i - midIdx);
		const isAnterior = distFromMid < vecs.length * 0.16;
		const isTooth = i % 7 < 4;
		for (let z = 10; z < d - 10; z++) {
			const wz = vol.originMm.z + z;
			// Proclined incisors shift labially with Z (-4.5 mm -> +4.5 mm) so EXP3b Z-tilt changes output.
			const tiltShiftMm = isAnterior && wz >= -12 && wz <= 12 ? (wz / 12) * 4.5 : 0;
			const halfBone = i < vecs.length * 0.25 ? 7 : 3;
			for (let r = -halfBone; r <= halfBone; r++) {
				const vx = Math.round(n.point.x + n.normal.x * (r + tiltShiftMm) - vol.originMm.x);
				const vy = Math.round(n.point.y + n.normal.y * (r + tiltShiftMm) - vol.originMm.y);
				if (vx < 0 || vx >= w || vy < 0 || vy >= h) continue;
				const idx = z * w * h + vy * w + vx;
				let val = Math.abs(r) >= halfBone - 1 ? 1180 : 480;
				if (isTooth && Math.abs(r) <= 2 && wz >= -12 && wz <= 12) {
					val = wz > 2 ? 2200 : 1550;
				}
				if (val > (data[idx] ?? -1000)) data[idx] = val;
			}
		}
	}
	return { vol, arch };
}

function buildOffsetPlateCbct(): { readonly vol: CbctVoxelVolume; readonly arch: DentalArchCurve } {
	const w = 140;
	const h = 120;
	const d = 56;
	const vol = createEmptyCbctVolume(w, h, d, 1.0, -1000);
	vol.originMm = { x: -70, y: -76, z: -28 };
	const data = vol.data;
	assert.ok(data);
	const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 4.0, 0);
	const vecs = calculateArchTangentsAndNormals(arch.splinePointsMm);

	for (let z = 6; z < d - 6; z++) {
		for (let y = 12; y < h - 12; y++) {
			for (let x = 12; x < w - 12; x++) {
				data[z * w * h + y * w + x] = 35;
			}
		}
	}
	for (let i = 0; i < vecs.length; i++) {
		const n = vecs[i];
		if (!n) continue;
		for (let z = 12; z < d - 12; z++) {
			// Continuous trabecular bone band [-10..+10 mm] around arch centerline
			for (let r = -10; r <= 10; r++) {
				const vx = Math.round(n.point.x + n.normal.x * r - vol.originMm.x);
				const vy = Math.round(n.point.y + n.normal.y * r - vol.originMm.y);
				if (vx >= 0 && vx < w && vy >= 0 && vy < h) {
					const idx = z * w * h + vy * w + vx;
					if ((data[idx] ?? -1000) < 420) data[idx] = 420;
				}
			}
			// Bright dense plate strictly at +4.5 mm along continuous spline normal
			for (const off of [4.0, 4.5, 5.0]) {
				const vx = Math.round(n.point.x + n.normal.x * off - vol.originMm.x);
				const vy = Math.round(n.point.y + n.normal.y * off - vol.originMm.y);
				if (vx >= 0 && vx < w && vy >= 0 && vy < h) {
					data[z * w * h + vy * w + vx] = 2200;
				}
			}
		}
	}
	return { vol, arch };
}

function countDiffPixels(a: Uint8ClampedArray, b: Uint8ClampedArray, threshold = 2): number {
	const len = Math.min(a.length, b.length);
	let diff = 0;
	for (let i = 0; i < len; i += 4) {
		if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > threshold) diff++;
	}
	return diff;
}

function maxAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
	const len = Math.min(a.length, b.length);
	let maxD = 0;
	for (let i = 0; i < len; i += 4) {
		const d = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
		if (d > maxD) maxD = d;
	}
	return maxD;
}

function meanLuma(rgba: Uint8ClampedArray): number {
	let sum = 0;
	let count = 0;
	for (let i = 0; i < rgba.length; i += 4) {
		sum += rgba[i] ?? 0;
		count++;
	}
	return count > 0 ? sum / count : 0;
}

function meanEdgeEnergy(rgba: Uint8ClampedArray, w: number, h: number): number {
	let sum = 0;
	let count = 0;
	for (let y = 1; y < h - 1; y++) {
		for (let x = 1; x < w - 1; x++) {
			const c = rgba[(y * w + x) * 4] ?? 0;
			const l = rgba[(y * w + x - 1) * 4] ?? 0;
			const r = rgba[(y * w + x + 1) * 4] ?? 0;
			const u = rgba[((y - 1) * w + x) * 4] ?? 0;
			const d = rgba[((y + 1) * w + x) * 4] ?? 0;
			sum += Math.abs(4 * c - l - r - u - d);
			count++;
		}
	}
	return count > 0 ? sum / count : 0;
}

function makeDummyRef(): React.RefObject<HTMLCanvasElement | null> {
	return { current: null };
}

function makeBaseGridProps(overrides: Partial<CbctMprViewportsGridProps> = {}): CbctMprViewportsGridProps {
	const noop = () => undefined;
	return {
		isSidebarOpen: false,
		mobileActiveTab: "panoramic",
		volume: null,
		dicomLoadingStatus: null,
		dicomProgress: 0,
		maximizedViewport: null,
		viewLayout: "quad_view",
		studioMode: "panoramic",
		folderInputRef: { current: null },
		zipInputRef: { current: null },
		handleDicomFilesChange: noop,
		activeViewport: "panoramic",
		setActiveViewport: noop,
		handleToggleMaximize: noop,
		axialBaseCanvasRef: makeDummyRef(),
		axialOverlayCanvasRef: makeDummyRef(),
		coronalBaseCanvasRef: makeDummyRef(),
		coronalOverlayCanvasRef: makeDummyRef(),
		sagittalBaseCanvasRef: makeDummyRef(),
		sagittalOverlayCanvasRef: makeDummyRef(),
		panoBaseCanvasRef: makeDummyRef(),
		panoOverlayCanvasRef: makeDummyRef(),
		crossSectionBaseCanvasRef: makeDummyRef(),
		crossSectionOverlayCanvasRef: makeDummyRef(),
		handleCanvasDoubleClick: noop,
		handleCanvasMouseDown: noop,
		handleCanvasMouseMove: noop,
		handleCanvasMouseUp: noop,
		handleCanvasWheel: noop,
		getCanvasCursor: () => "crosshair",
		crosshairMm: { x: 0, y: 0, z: 0 },
		currentVoxel: { x: 0, y: 0, z: 0 },
		slabMode: "single",
		slabThicknessMm: 1.0,
		obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
		setObliqueAngles: noop,
		handleFullResetViewport: noop,
		activeRotationHandle: null,
		isShiftRotating: null,
		hoveredHandle: null,
		transforms: {
			axial: DEFAULT_VIEWPORT_TRANSFORM,
			coronal: DEFAULT_VIEWPORT_TRANSFORM,
			sagittal: DEFAULT_VIEWPORT_TRANSFORM,
			panoramic: DEFAULT_VIEWPORT_TRANSFORM,
			cross_section: DEFAULT_VIEWPORT_TRANSFORM,
		},
		windowWidth: 4025,
		windowLevel: 525,
		renderViewportOverlays: () => null,
		handlePanoMouseDown: noop,
		handlePanoMouseMove: noop,
		handlePanoMouseUp: noop,
		handleCrossSectionMouseDown: noop,
		handleCrossSectionMouseMove: noop,
		handleCrossSectionMouseUp: noop,
		dragImplantPart: null,
		hoveredImplantPart: null,
		activeCrossSection: null,
		activeCrossSectionIdx: 0,
		crossSections: [],
		...overrides,
	};
}

describe("Batch73 08AA-W1 wiring fix & live adaptive focal trough", () => {
	it("1. Keeps R4_SYNTH default parity (maxAbsDiff === 0) and switches output when enableAnteriorTilt toggles", () => {
		const { vol, arch } = buildProclinedCbct();
		const baseline = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		const explicitDefaults = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			enableAnteriorTilt: true,
			sharpenAmount: OPG_R4_SHARPEN_AMOUNT,
			layerOffsetMm: 0,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(
			maxAbsDiff(baseline.pixelData, explicitDefaults.pixelData),
			0,
			"Explicit UI defaults must match R4_SYNTH baseline bit-for-bit",
		);

		const vertical = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			enableAnteriorTilt: false,
			opgExtendRetromolarMm: 0,
		});
		const diffPx = countDiffPixels(baseline.pixelData, vertical.pixelData, 3);
		assert.ok(diffPx > 30, `enableAnteriorTilt false vs true must change output visibly (diffPx=${diffPx})`);
	});

	it("2. Threads continuous sharpenAmount, heightMm, and layerOffsetMm directly into rendering", () => {
		const { vol, arch } = buildProclinedCbct();
		const sharp0 = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			sharpenAmount: 0,
			opgExtendRetromolarMm: 0,
		});
		const sharpDefault = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			sharpenAmount: OPG_R4_SHARPEN_AMOUNT,
			opgExtendRetromolarMm: 0,
		});
		const sharpHigh = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 52,
			centerZMm: 0,
			projectionMode: "film_opg",
			sharpenAmount: 2.8,
			opgExtendRetromolarMm: 0,
		});
		const e0 = meanEdgeEnergy(sharp0.pixelData, 140, 56);
		const eDef = meanEdgeEnergy(sharpDefault.pixelData, 140, 56);
		const eHi = meanEdgeEnergy(sharpHigh.pixelData, 140, 56);
		assert.ok(eDef > e0, `Default sharpen (${eDef.toFixed(2)}) must exceed 0 (${e0.toFixed(2)})`);
		assert.ok(eHi > eDef, `High sharpen 2.8 (${eHi.toFixed(2)}) must exceed default (${eDef.toFixed(2)})`);

		const shortH = reconstructPanoramicView(vol, arch, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 36,
			centerZMm: 0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		assert.equal(shortH.heightMm, 36);
		assert.ok(countDiffPixels(shortH.pixelData, sharpDefault.pixelData, 4) > 200);

		const offsetCase = buildOffsetPlateCbct();
		const atCenter = reconstructPanoramicView(offsetCase.vol, offsetCase.arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 40,
			centerZMm: 0,
			projectionMode: "film_opg",
			slabSigmaMm: 0.6,
			layerOffsetMm: 0,
			enableAnteriorTilt: false,
			opgExtendRetromolarMm: 0,
		});
		const shiftedToPlate = reconstructPanoramicView(offsetCase.vol, offsetCase.arch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 40,
			centerZMm: 0,
			projectionMode: "film_opg",
			slabSigmaMm: 0.6,
			layerOffsetMm: 4.5,
			enableAnteriorTilt: false,
			opgExtendRetromolarMm: 0,
		});
		assert.ok(
			meanLuma(shiftedToPlate.pixelData) > meanLuma(atCenter.pixelData) + 25,
			`layerOffsetMm=+4.5 must land on dense plate (shifted=${meanLuma(shiftedToPlate.pixelData).toFixed(1)}, center=${meanLuma(atCenter.pixelData).toFixed(1)})`,
		);
	});

	it("3. Honors enableVariableTrough in resolveR4SynthSigmaMm and per-column R4_SYNTH sampling", () => {
		assert.equal(resolveR4SynthSigmaMm({ enableVariableTrough: true, focalTroughThicknessMm: 12.0 }), 2.25);
		assert.equal(resolveR4SynthSigmaMm({ enableVariableTrough: true, slabSigmaMm: 0.9 }), 0.9);
		assert.equal(
			resolveR4SynthSigmaMm(
				{ enableVariableTrough: true },
				{ distanceAlongArchMm: 0, totalArcLengthMm: 100, adaptiveTroughThicknessesMm: [6.0, 20.0] },
			),
			1.5,
		);
		assert.equal(
			resolveR4SynthSigmaMm(
				{ enableVariableTrough: true },
				{ distanceAlongArchMm: 100, totalArcLengthMm: 100, adaptiveTroughThicknessesMm: [6.0, 20.0] },
			),
			5.0,
		);
		assert.equal(interpolateAdaptiveTroughThicknessMm([6.0, 20.0], 50, 100), 13.0);

		const offsetCase = buildOffsetPlateCbct();
		const narrowAdaptArch: DentalArchCurve = {
			...offsetCase.arch,
			adaptiveTroughThicknessesMm: [3.0, 3.0, 3.0, 20.0, 20.0],
		};
		const wideFlat = reconstructPanoramicView(offsetCase.vol, narrowAdaptArch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 40,
			centerZMm: 0,
			projectionMode: "film_opg",
			focalTroughThicknessMm: 20.0,
			enableVariableTrough: false,
			enableAnteriorTilt: false,
			opgExtendRetromolarMm: 0,
		});
		const variableAdapt = reconstructPanoramicView(offsetCase.vol, narrowAdaptArch, {
			widthPx: 120,
			heightPx: 48,
			heightMm: 40,
			centerZMm: 0,
			projectionMode: "film_opg",
			focalTroughThicknessMm: 20.0,
			enableVariableTrough: true,
			enableAnteriorTilt: false,
			opgExtendRetromolarMm: 0,
		});
		const zoneMean = (res: ReturnType<typeof reconstructPanoramicView>, cStart: number, cEnd: number) => {
			let sum = 0;
			let cnt = 0;
			for (let r = 8; r < 40; r++) {
				for (let c = cStart; c < cEnd; c++) {
					sum += res.pixelData[(r * 120 + c) * 4] ?? 0;
					cnt++;
				}
			}
			return sum / Math.max(1, cnt);
		};
		const leftVar = zoneMean(variableAdapt, 4, 36);
		const leftFlat = zoneMean(wideFlat, 4, 36);
		const rightVar = zoneMean(variableAdapt, 84, 116);
		const rightFlat = zoneMean(wideFlat, 84, 116);
		assert.ok(
			leftVar < leftFlat - 10,
			`Variable adaptive trough (narrow left=3mm) must suppress +4.5mm distractor (var=${leftVar.toFixed(1)}, flat=${leftFlat.toFixed(1)})`,
		);
		assert.ok(
			Math.abs(rightVar - rightFlat) < 5,
			`Wide right zone (20mm) must match flat 20mm baseline (var=${rightVar.toFixed(1)}, flat=${rightFlat.toFixed(1)})`,
		);
	});

	it("4. Re-measures optimalTroughThicknessMm and adaptiveTroughThicknessesMm on drag without losing isManual or triggering H5c", () => {
		const { vol, arch } = buildProclinedCbct();
		const measuredBase = remeasureArchCurveAdaptiveTrough(
			{ ...arch, optimalTroughThicknessMm: 12.0, focalTroughThicknessMm: 12.0 },
			vol,
		);
		assert.ok(measuredBase.adaptiveTroughThicknessesMm && measuredBase.adaptiveTroughThicknessesMm.length >= 9);
		assert.ok(measuredBase.optimalTroughThicknessMm !== undefined);

		const editedAnchor = updateDentalArchAnchorPosition(
			measuredBase,
			"46",
			{ x: -33.0, y: -24.0 },
			{ volume: vol, preserveManualThickness: false },
		);
		assert.equal(editedAnchor.isManual, true);
		assert.ok(editedAnchor.adaptiveTroughThicknessesMm && editedAnchor.adaptiveTroughThicknessesMm.length >= 9);
		assert.notEqual(
			editedAnchor.optimalTroughThicknessMm,
			measuredBase.optimalTroughThicknessMm,
			"Dragging anchor onto wider/offset bone must re-measure optimalTroughThicknessMm",
		);
		assert.equal(editedAnchor.focalTroughThicknessMm, editedAnchor.optimalTroughThicknessMm);

		// Preserving manual clinician thickness slider must still refresh optimal & per-sample adaptive arrays
		const editedPreserve = updateMagneticArchControlPoint(
			{ ...measuredBase, focalTroughThicknessMm: 6.5 },
			0,
			{ x: -34.0, y: 0.0 },
			{ volume: vol, preserveManualThickness: true },
		);
		assert.equal(editedPreserve.isManual, true);
		assert.equal(editedPreserve.focalTroughThicknessMm, 6.5);
		assert.ok(editedPreserve.optimalTroughThicknessMm !== undefined);
		assert.ok(editedPreserve.adaptiveTroughThicknessesMm && editedPreserve.adaptiveTroughThicknessesMm.length >= 9);

		// H5c MUST stay skipped for isManual=true curves (both with and without volume remeasure)
		const reEdited = updateDentalArchAnchorPosition(editedAnchor, "38", { x: 34.0, y: 6.0 });
		assert.equal(reEdited.isManual, true, "No-volume anchor edit must still mark curve isManual=true");
		const manualPano = reconstructPanoramicView(vol, reEdited, {
			widthPx: 140,
			heightPx: 56,
			heightMm: 48,
			centerZMm: 0,
			projectionMode: "film_opg",
			opgExtendRetromolarMm: 0,
		});
		const lastPt = manualPano.opgSplinePointsMm?.[manualPano.opgSplinePointsMm.length - 1];
		assert.ok(lastPt && Math.hypot(lastPt.x - 34.0, lastPt.y - 6.0) < 0.05);

		// Dragging completely into empty air must drop stale bone widths honestly
		const airCurve = buildManualDentalArchCurveFromPoints(
			[
				{ x: -68, y: -74 },
				{ x: -68, y: -60 },
			],
			"mandible",
			{ volume: vol },
		);
		assert.equal(airCurve.isManual, true);
		assert.equal(airCurve.optimalTroughThicknessMm, undefined);
		assert.equal(airCurve.adaptiveTroughThicknessesMm, undefined);
	});

	it("5. Clears stale metadata cleanly on Clear -> Draw and measures fresh trough widths on newly drawn curve", () => {
		const { vol, arch } = buildProclinedCbct();
		const cleared = createEmptyDentalArchCurve(arch.jawType, 9.0);
		assert.equal(cleared.anchors.length, 0);
		assert.equal(cleared.splinePointsMm.length, 0);
		assert.equal(cleared.totalArcLengthMm, 0);
		assert.equal(cleared.optimalTroughThicknessMm, undefined);
		assert.equal(cleared.adaptiveTroughThicknessesMm, undefined);
		assert.equal(cleared.dualJawTrough, undefined);
		assert.equal(cleared.huCalibration, undefined);
		assert.equal(cleared.isManual, true);

		const clearedPano = reconstructPanoramicView(vol, cleared, { projectionMode: "film_opg" });
		assert.equal(clearedPano.toothMarkersOnPano.length, 0);

		const pts = DEFAULT_MANDIBULAR_ARCH_ANCHORS.slice(0, 6).map((a) => a.positionMm);
		const drawn = buildManualDentalArchCurveFromPoints(pts, "mandible", { volume: vol });
		assert.equal(drawn.isManual, true);
		assert.equal(drawn.anchors[0]?.toothFdi, "p-1");
		assert.equal(drawn.anchors[0]?.labelRu, "Точка 1");
		assert.ok(drawn.optimalTroughThicknessMm !== undefined);
		assert.ok(drawn.adaptiveTroughThicknessesMm && drawn.adaptiveTroughThicknessesMm.length >= 9);
	});

	it("6. Wires all 15 props through CbctMprGridWorkspaceRenderer and avoids stuck loading overlay on empty arch", () => {
		const { vol, arch } = buildProclinedCbct();
		const noop = () => undefined;
		const html = renderToStaticMarkup(
			React.createElement(
				CbctMprGridWorkspaceRenderer,
				makeBaseGridProps({
					volume: vol,
					archCurve: arch,
					onAutoDetectArch: noop,
					onDrawArch: noop,
					isDrawingArch: true,
					onClearArch: noop,
					panoTiltMode: "vertical",
					onChangePanoTiltMode: noop,
					sharpnessAmount: 2.4,
					onChangeSharpnessAmount: noop,
					panoHeightMm: 112,
					onChangePanoHeightMm: noop,
					panoLayerOffsetMm: -2.5,
					onChangePanoLayerOffsetMm: noop,
					nervePoints: [{ x: -20, y: -20, z: -8 }],
					onOpenEndoTab: noop,
					onOpenImplantTab: noop,
				}),
			),
		);
		assert.match(
			html,
			/aria-selected="true"[^>]*data-testid="cbct-pano-tilt-vertical"|data-testid="cbct-pano-tilt-vertical"[^>]*aria-selected="true"/,
			"panoTiltMode='vertical' must mark vertical segment active (aria-selected=true)",
		);
		for (const expected of [
			'data-testid="cbct-pano-auto-arch-btn"',
			'data-testid="cbct-pano-draw-arch-btn"',
			'aria-pressed="true"',
			'data-testid="cbct-pano-clear-arch-btn"',
			'data-testid="cbct-pano-tilt-vertical"',
			'data-testid="cbct-pano-sharpness-slider"',
			'value="2.4"',
			'data-testid="cbct-pano-height-slider"',
			'value="112"',
			'data-testid="cbct-pano-layer-offset-slider"',
			'value="-2.5"',
			'data-testid="cbct-pano-tab-canals"',
			'data-testid="cbct-pano-tab-implants"',
		]) {
			assert.ok(html.includes(expected), `Missing wired panoramic control fragment: ${expected}`);
		}

		const clearedHtml = renderToStaticMarkup(
			React.createElement(
				CbctMprGridWorkspaceRenderer,
				makeBaseGridProps({
					volume: vol,
					archCurve: createEmptyDentalArchCurve("mandible", 12.0),
					onAutoDetectArch: noop,
					onDrawArch: noop,
					onClearArch: noop,
				}),
			),
		);
		assert.ok(clearedHtml.includes("Дуга не построена — нажмите «Найти автоматически» или «Нарисовать»"));
		assert.equal(clearedHtml.includes("формируется после загрузки полного 3D-объёма"), false);
		assert.equal(clearedHtml.includes("Строим панорамный снимок"), false);
	});

	it("7. Dispatches axial click to onAddDrawArchPoint when isDrawingArch is true and flags didDragArchAnchorRef on move", () => {
		const { vol, arch } = buildProclinedCbct();
		const capturedPts: Array<{ x: number; y: number }> = [];
		const didDragRef = { current: false };
		const noop = () => undefined;
		const baseCtx: MprCanvasEventContext = {
			volume: vol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			setCrosshairMm: noop,
			obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
			setObliqueAngles: noop,
			activeTool: "crosshair",
			studioMode: "panoramic",
			windowWidth: 4025,
			setWindowWidth: noop,
			windowLevel: 525,
			setWindowLevel: noop,
			transforms: {
				axial: DEFAULT_VIEWPORT_TRANSFORM,
				coronal: DEFAULT_VIEWPORT_TRANSFORM,
				sagittal: DEFAULT_VIEWPORT_TRANSFORM,
				panoramic: DEFAULT_VIEWPORT_TRANSFORM,
				cross_section: DEFAULT_VIEWPORT_TRANSFORM,
			},
			setTransforms: noop,
			rulers: [],
			setRulers: noop,
			activeRuler: null,
			setActiveRuler: noop,
			angles: [],
			setAngles: noop,
			activeAngle: null,
			setActiveAngle: noop,
			probeMarkers: [],
			setProbeMarkers: noop,
			activeProbe: null,
			setActiveProbe: noop,
			selectedMeasurement: null,
			setSelectedMeasurement: noop,
			hoveredMeasurementHandle: null,
			setHoveredMeasurementHandle: noop,
			draggingMeasurementHandle: null,
			setDraggingMeasurementHandle: noop,
			nervePoints: [],
			setNervePoints: noop,
			selectedNerveNodeIdx: null,
			setSelectedNerveNodeIdx: noop,
			showDentalArch: true,
			isDrawingArch: true,
			onAddDrawArchPoint: (pt) => capturedPts.push(pt),
			archCurve: arch,
			setArchCurve: noop,
			crossSections: [],
			setActiveCrossSectionIdx: noop,
			handleToggleMaximize: noop,
			isDraggingCrosshair: null,
			setIsDraggingCrosshair: noop,
			activeRotationHandle: null,
			setActiveRotationHandle: noop,
			hoveredHandle: null,
			setHoveredHandle: noop,
			isShiftRotating: null,
			setIsShiftRotating: noop,
			isPanning: null,
			setIsPanning: noop,
			isDraggingZoom: null,
			setIsDraggingZoom: noop,
			isDraggingWL: null,
			setIsDraggingWL: noop,
			isDraggingArchAnchor: null,
			setIsDraggingArchAnchor: noop,
			hoveredArchAnchorIdx: null,
			setHoveredArchAnchorIdx: noop,
			isDraggingNerveNode: null,
			setIsDraggingNerveNode: noop,
			pendingCrosshairMmRef: { current: null },
			rafCrosshairIdRef: { current: null },
			pendingObliqueAnglesRef: { current: null },
			rafObliqueIdRef: { current: null },
			pendingArchAnchorMmRef: { current: null },
			didDragArchAnchorRef: didDragRef,
			rafArchAnchorIdRef: { current: null },
			hasDraggedZoomRef: { current: false },
			wheelAccumulatorsRef: { current: {} },
			rafWheelIdRef: { current: null },
			latestShiftKeyRef: { current: false },
		};

		const fakeCanvas = {
			width: 140,
			height: 120,
			getBoundingClientRect: () => ({ left: 0, top: 0, width: 140, height: 120 }),
		} satisfies Pick<HTMLCanvasElement, "width" | "height" | "getBoundingClientRect">;
		const nativeEvt = new Event("mousedown");
		const mouseEvt: React.MouseEvent<HTMLCanvasElement> = {
			button: 0,
			buttons: 1,
			clientX: 70,
			clientY: 60,
			altKey: true,
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
			detail: 1,
			movementX: 0,
			movementY: 0,
			pageX: 70,
			pageY: 60,
			relatedTarget: null,
			screenX: 70,
			screenY: 60,
			view: null,
			getModifierState: () => false,
			nativeEvent: nativeEvt,
			currentTarget: fakeCanvas,
			target: fakeCanvas,
			bubbles: true,
			cancelable: true,
			defaultPrevented: false,
			eventPhase: 2,
			isTrusted: true,
			timeStamp: 0,
			type: "mousedown",
			isDefaultPrevented: () => false,
			isPropagationStopped: () => false,
			persist: noop,
			preventDefault: noop,
			stopPropagation: noop,
		};

		handleMprCanvasMouseDown(baseCtx, "axial", mouseEvt);
		assert.equal(capturedPts.length, 1);
		assert.ok(Number.isFinite(capturedPts[0]?.x) && Number.isFinite(capturedPts[0]?.y));

		// Also verify full pointerdrag -> pointerup re-measures adaptive trough widths while keeping isManual=true!
		let updatedCurve = arch;
		const setArchCurveFn: React.Dispatch<React.SetStateAction<DentalArchCurve>> = (action) => {
			updatedCurve = typeof action === "function" ? action(updatedCurve) : action;
		};
		const prevRaf = globalThis.requestAnimationFrame;
		globalThis.requestAnimationFrame = () => 1;
		try {
			handleMprCanvasMouseMove(
				{ ...baseCtx, isDraggingArchAnchor: 0, setArchCurve: setArchCurveFn },
				"axial",
				mouseEvt,
			);
			assert.equal(didDragRef.current, true);
		} finally {
			globalThis.requestAnimationFrame = prevRaf;
		}
		assert.ok(baseCtx.pendingArchAnchorMmRef.current !== null);
		const released = updateDentalArchAnchorPosition(
			arch,
			baseCtx.pendingArchAnchorMmRef.current.index,
			baseCtx.pendingArchAnchorMmRef.current.positionMm,
			{ volume: vol, zCenterMm: 0, preserveManualThickness: true },
		);
		assert.equal(released.isManual, true);
		assert.ok(released.adaptiveTroughThicknessesMm && released.adaptiveTroughThicknessesMm.length >= 9);
		assert.ok(released.optimalTroughThicknessMm !== undefined);
		assert.equal(released.focalTroughThicknessMm, arch.focalTroughThicknessMm);
	});
});
