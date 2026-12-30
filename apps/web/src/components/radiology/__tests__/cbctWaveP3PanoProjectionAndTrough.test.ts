import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildPanoArchSampleField,
	computeOcclusalTiltZOffsetMm,
} from "@dental/shared/radiology";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
	generateCrossSectionSlices,
} from "../dentalCurveEngine";
import {
	buildPanoArchGeometry,
	panoramicSlicePxToWorldMm,
	panoramicWorldMmToSlicePx,
} from "../cbctCoordinateMath";
import {
	createEmptyCbctVolume,
	DEFAULT_VIEWPORT_TRANSFORM,
	slicePxToScreenPx,
	type CbctMeasurementRuler,
	type CbctVoxelVolume,
} from "../cbctMprMath";
import { autoDetectDentalArch } from "../cbctAutoArchEngine";
import { reconstructPanoramicView } from "../cbctPanoramicCpuEngine";
import { mapPanoPointerToCrosshairAndSlice } from "../cbctPanoramicNavigationMath";
import { getPanoPointerWorldMm } from "../mpr/curvedViewport/curveSplineMath";
import { hitTestPanoramicHandles } from "../mpr/curvedViewport/panoramicMeasurementInteraction";
import { drawPanoramicScreenPass } from "../mpr/curvedOverlay/panoramicScreenPass";
import * as cbctLutMath from "../cbctLutMath";
import { CbctContrastPopover } from "../mpr/CbctContrastPopover";
import { computeAdaptiveTissueLevels } from "../mpr/cbctHistogramLevels";
import { computeOraxisDensityPresets } from "../mpr/windowPanel/cbctDensityPresets";
import { resolveFixedPanoTroughPreset } from "../studioModal/useCbctStudioModalState";
import { resolvePanoTroughPresetFromThickness } from "../studioModal/useCbctStudioViewerPersistence";
import {
	applyCbctStudioResetAll,
	type CbctResetAllStateSlice,
} from "../studioModal/useCbctStudioController";
import { DenteButton, DenteSlider } from "../../ui";

function paintSphere(
	vol: CbctVoxelVolume,
	cx: number,
	cy: number,
	cz: number,
	rMm: number,
	hu: number,
): void {
	const data = vol.data;
	if (!data) return;
	const { width, height, depth } = vol.dimensions;
	const sx = vol.spacingMm.x;
	const sy = vol.spacingMm.y;
	const sz = vol.spacingMm.z;
	for (let z = 0; z < depth; z++) {
		const wz = vol.originMm.z + z * sz;
		if (Math.abs(wz - cz) > rMm) continue;
		for (let y = 0; y < height; y++) {
			const wy = vol.originMm.y + y * sy;
			if (Math.abs(wy - cy) > rMm) continue;
			for (let x = 0; x < width; x++) {
				const wx = vol.originMm.x + x * sx;
				const dist = Math.hypot(wx - cx, wy - cy, wz - cz);
				if (dist <= rMm) {
					const idx = z * width * height + y * width + x;
					if (hu > (data[idx] ?? -10000)) data[idx] = hu;
				}
			}
		}
	}
}

function makeDualArchShiftedVolume(): CbctVoxelVolume {
	const vol = createEmptyCbctVolume(140, 140, 80, 1.0, -1000);
	// Paint mandible + maxilla with distinct AP offset so optimalTroughThicknessMm != 12.0
	for (const anchor of DEFAULT_MANDIBULAR_ARCH_ANCHORS) {
		paintSphere(vol, anchor.positionMm.x, anchor.positionMm.y + 24, -10, 3.2, 1950);
		paintSphere(vol, anchor.positionMm.x, anchor.positionMm.y + 18, 8, 3.2, 1900);
	}
	return vol;
}

function collectElements(
	node: React.ReactNode,
	predicate: (el: React.ReactElement) => boolean,
): React.ReactElement[] {
	const out: React.ReactElement[] = [];
	const visit = (cur: React.ReactNode): void => {
		if (Array.isArray(cur)) {
			for (const item of cur) visit(item);
			return;
		}
		if (!React.isValidElement(cur)) return;
		if (predicate(cur)) out.push(cur);
		const props = cur.props as { readonly children?: React.ReactNode };
		if (props?.children !== undefined) visit(props.children);
	};
	visit(node);
	return out;
}

function makeMockCanvasCtx(width: number, height: number): {
	ctx: CanvasRenderingContext2D;
	lines: Array<{ x: number; y: number }>;
} {
	const lines: Array<{ x: number; y: number }> = [];
	const noop = () => {};
	const rawCtx = {
		canvas: { width, height },
		save: noop,
		restore: noop,
		beginPath: noop,
		closePath: noop,
		moveTo: (x: number, y: number) => {
			lines.push({ x, y });
		},
		lineTo: (x: number, y: number) => {
			lines.push({ x, y });
		},
		stroke: noop,
		fill: noop,
		arc: noop,
		rect: noop,
		roundRect: noop,
		fillRect: noop,
		strokeRect: noop,
		setLineDash: noop,
		fillText: noop,
		measureText: (t: string) => ({ width: t.length * 6 }),
		strokeStyle: "",
		fillStyle: "",
		lineWidth: 1,
		font: "",
		textAlign: "left",
		textBaseline: "alphabetic",
	};
	return { ctx: rawCtx as CanvasRenderingContext2D, lines };
}

describe("CBCT Wave P3: 2D↔3D tilted/extended projection, adaptive trough & LUT anti-brand", () => {
	it("1. Round-trips world -> px -> world < 0.5 mm on tilted (±10° pitch/roll) & extended OPG arches", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		const baseArch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, -5.0);

		for (const [pitchDeg, rollDeg] of [
			[10, -10],
			[-10, 10],
		] as const) {
			const tiltedArch = {
				...baseArch,
				occlusalPlaneTilt: {
					centerZMm: -5.0,
					slopeXMmPerMm: Math.tan((rollDeg * Math.PI) / 180),
					slopeYMmPerMm: Math.tan((pitchDeg * Math.PI) / 180),
					pitchDeg,
					rollDeg,
					isCorrected: true,
				},
			};
			const pano = reconstructPanoramicView(vol, tiltedArch, {
				widthPx: 600,
				heightPx: 300,
				heightMm: 74.0,
				centerZMm: -5.0,
			});
			assert.ok((pano.opgStartExtendMm ?? 0) >= 10.0, "Expected retromolar wing extension on large FOV");
			assert.ok((pano.opgSplinePointsMm?.length ?? 0) > tiltedArch.splinePointsMm.length);

			const archGeo = buildPanoArchGeometry(tiltedArch, pano, tiltedArch.totalArcLengthMm);
			assert.ok(archGeo !== undefined);
			const field = buildPanoArchSampleField(archGeo.splinePointsMm);
			const transform = { zoom: 1.5, panX: 25, panY: -12 };

			let maxErrMm = 0;
			let maxFlatZDriftMm = 0;
			for (const fdi of ["48", "46", "43", "41", "31", "35", "38"]) {
				const anchor = tiltedArch.anchors.find((a) => a.toothFdi === fdi);
				assert.ok(anchor, `Missing anchor ${fdi}`);
				const zOff = computeOcclusalTiltZOffsetMm(
					anchor.positionMm.x,
					anchor.positionMm.y,
					tiltedArch.occlusalPlaneTilt,
					field.arcCentroid,
				);
				const worldPt = {
					x: anchor.positionMm.x,
					y: anchor.positionMm.y,
					z: -5.0 + zOff,
				};

				const slicePx = panoramicWorldMmToSlicePx(
					worldPt,
					pano,
					archGeo.totalArcLengthMm,
					{ archGeometry: archGeo },
				);
				const screenPx = slicePxToScreenPx(slicePx, transform);
				const recovered = getPanoPointerWorldMm(
					screenPx,
					transform,
					pano,
					tiltedArch.totalArcLengthMm,
					tiltedArch,
				);
				const errMm = Math.hypot(
					worldPt.x - recovered.x,
					worldPt.y - recovered.y,
					worldPt.z - recovered.z,
				);
				if (errMm > maxErrMm) maxErrMm = errMm;
				assert.ok(
					errMm < 0.5,
					`Tilt (${pitchDeg}°, ${rollDeg}°) tooth ${fdi}: err=${errMm.toFixed(4)} mm (>= 0.5 mm)`,
				);

				// Prove legacy flat 3-arg fallback fails badly on tilted distal/anterior anatomy
				const flatRecovered = panoramicSlicePxToWorldMm(slicePx, pano, tiltedArch.totalArcLengthMm);
				const flatDrift = Math.abs(worldPt.z - flatRecovered.z);
				if (flatDrift > maxFlatZDriftMm) maxFlatZDriftMm = flatDrift;
			}

			assert.ok(maxErrMm < 0.5);
			assert.ok(
				maxFlatZDriftMm >= 2.0,
				`Expected flat 3-arg fallback Z drift >= 2.0 mm on ±10° tilt, got ${maxFlatZDriftMm.toFixed(2)} mm`,
			);
		}
	});

	it("2. mapPanoPointerToCrosshairAndSlice compensates retromolar extension and occlusal tilt", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		const tiltedArch = {
			...buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, -5.0),
			occlusalPlaneTilt: {
				centerZMm: -5.0,
				slopeXMmPerMm: Math.tan((-10 * Math.PI) / 180),
				slopeYMmPerMm: Math.tan((10 * Math.PI) / 180),
				pitchDeg: 10,
				rollDeg: -10,
				isCorrected: true,
			},
		};
		const crossSections = generateCrossSectionSlices(vol, tiltedArch, 2.0, -5.0, {
			widthMm: 24,
			heightMm: 30,
			pixelSpacingMm: 0.25,
		});
		const pano = reconstructPanoramicView(vol, tiltedArch, {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74.0,
			centerZMm: -5.0,
		});
		const startExt = pano.opgStartExtendMm ?? 0;
		const opgArc = pano.opgArcLengthMm ?? tiltedArch.totalArcLengthMm;
		assert.ok(startExt >= 10.0);

		const denom = pano.widthPx - 1;
		// Click right at true start of dentition (tooth 48), NOT at x=0 of the retromolar wing
		const tooth48PxX = (startExt / opgArc) * denom;
		const sync48 = mapPanoPointerToCrosshairAndSlice(
			{ x: tooth48PxX, y: pano.heightPx / 2 },
			{ width: pano.widthPx, height: pano.heightPx },
			tiltedArch,
			crossSections,
			{ x: 0, y: 0, z: -5.0 },
			DEFAULT_VIEWPORT_TRANSFORM,
			pano.heightMm,
			pano.centerZMm,
			{
				opgArcLengthMm: opgArc,
				opgStartExtendMm: startExt,
				opgSplinePointsMm: pano.opgSplinePointsMm,
			},
		);
		assert.equal(sync48.crossSectionIdx, 0, "Extended click at tooth 48 must pick slice 0");

		const naiveSync48 = mapPanoPointerToCrosshairAndSlice(
			{ x: tooth48PxX, y: pano.heightPx / 2 },
			{ width: pano.widthPx, height: pano.heightPx },
			tiltedArch,
			crossSections,
			{ x: 0, y: 0, z: -5.0 },
			DEFAULT_VIEWPORT_TRANSFORM,
			pano.heightMm,
			pano.centerZMm,
		);
		assert.ok(
			naiveSync48.crossSectionIdx >= 4,
			`Expected uncompensated click to drift by >= 8 mm (>=4 slices), got idx=${naiveSync48.crossSectionIdx}`,
		);

		// Verify vertical tilt compensation at tooth 48 (distal right molar)
		const extField = buildPanoArchSampleField(pano.opgSplinePointsMm ?? tiltedArch.splinePointsMm);
		const slice0 = crossSections[0];
		assert.ok(slice0);
		const expectedZOff = computeOcclusalTiltZOffsetMm(
			slice0.centerPointMm.x,
			slice0.centerPointMm.y,
			tiltedArch.occlusalPlaneTilt,
			extField.arcCentroid,
		);
		const expectedZ = -5.0 + expectedZOff;
		assert.ok(Math.abs(expectedZOff) >= 2.0);
		assert.ok(
			Math.abs(sync48.worldMm.z - expectedZ) < 0.5,
			`Expected tilted Z=${expectedZ.toFixed(2)}, got ${sync48.worldMm.z.toFixed(2)}`,
		);
		const flatArch = { ...tiltedArch, occlusalPlaneTilt: undefined };
		const flatSync48 = mapPanoPointerToCrosshairAndSlice(
			{ x: tooth48PxX, y: pano.heightPx / 2 },
			{ width: pano.widthPx, height: pano.heightPx },
			flatArch,
			crossSections,
			{ x: 0, y: 0, z: -5.0 },
			DEFAULT_VIEWPORT_TRANSFORM,
			pano.heightMm,
			pano.centerZMm,
			{
				opgArcLengthMm: opgArc,
				opgStartExtendMm: startExt,
				opgSplinePointsMm: pano.opgSplinePointsMm,
			},
		);
		assert.ok(
			Math.abs(flatSync48.worldMm.z - expectedZ) >= 2.0,
			`Expected flat (no tilt) click to miss tilted Z by >= 2.0 mm (got ${Math.abs(flatSync48.worldMm.z - expectedZ).toFixed(2)} mm)`,
		);
	});

	it("3. hitTestPanoramicHandles and drawPanoramicScreenPass agree on curved tilted rulers", () => {
		const vol = createEmptyCbctVolume(160, 160, 90, 1.0, -1000);
		const tiltedArch = {
			...buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 12.0, -5.0),
			occlusalPlaneTilt: {
				centerZMm: -5.0,
				slopeXMmPerMm: Math.tan((-10 * Math.PI) / 180),
				slopeYMmPerMm: Math.tan((10 * Math.PI) / 180),
				pitchDeg: 10,
				rollDeg: -10,
				isCorrected: true,
			},
		};
		const pano = reconstructPanoramicView(vol, tiltedArch, {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74.0,
			centerZMm: -5.0,
		});
		const a48 = tiltedArch.anchors.find((a) => a.toothFdi === "48");
		const a38 = tiltedArch.anchors.find((a) => a.toothFdi === "38");
		assert.ok(a48 && a38);
		const startPt = { x: a48.positionMm.x, y: a48.positionMm.y, z: -2.0 };
		const endPt = { x: a38.positionMm.x, y: a38.positionMm.y, z: -8.0 };
		const ruler: CbctMeasurementRuler = {
			id: "r-curved-1",
			plane: "panoramic",
			startMm: startPt,
			endMm: endPt,
			distanceMm: Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y, endPt.z - startPt.z),
		};

		const archGeo = buildPanoArchGeometry(tiltedArch, pano, tiltedArch.totalArcLengthMm);
		assert.ok(archGeo);
		const expectedStartPx = panoramicWorldMmToSlicePx(startPt, pano, archGeo.totalArcLengthMm, { archGeometry: archGeo });

		const hit = hitTestPanoramicHandles(
			expectedStartPx,
			[ruler],
			[],
			pano,
			DEFAULT_VIEWPORT_TRANSFORM,
			tiltedArch.totalArcLengthMm,
			tiltedArch,
		);
		assert.ok(hit !== null, "Handle hit-test must hit curved tilted ruler endpoint");
		assert.equal(hit.id, "r-curved-1");
		assert.equal(hit.handleIndex, 0);

		const missFlat = hitTestPanoramicHandles(
			panoramicWorldMmToSlicePx(startPt, pano, tiltedArch.totalArcLengthMm),
			[ruler],
			[],
			pano,
			DEFAULT_VIEWPORT_TRANSFORM,
			tiltedArch.totalArcLengthMm,
			tiltedArch,
		);
		assert.equal(missFlat, null, "Flat 3-arg projection must not hit curved ruler handle");

		const { ctx, lines } = makeMockCanvasCtx(600, 300);
		drawPanoramicScreenPass(
			ctx,
			{
				activePano: pano,
				volume: vol,
				crosshairMm: { x: 0, y: 0, z: -5.0 },
				transform: DEFAULT_VIEWPORT_TRANSFORM,
				slabMode: "single",
				slabThicknessMm: 1.0,
				interpolatedNerve3D: [],
				archCurve: tiltedArch,
				nervePoints: [],
				studioMode: "panoramic",
				activeCrossSection: null,
				implant3DWorld: null,
				nerveAuditResult: {
					isDangerous: false,
					isWarning: false,
					netClearanceToCanalWallMm: 5,
					clinicalMessageRu: "OK",
				},
				crossSections: [],
				hoveredToothMarkerFdi: null,
				invertColors: false,
				rulers: [ruler],
			},
			{ panoImplantX: null, panoImplantYEntry: null, panoImplantStatusColor: "#10b981" },
		);
		assert.ok(
			lines.some((pt) => Math.hypot(pt.x - expectedStartPx.x, pt.y - expectedStartPx.y) < 1.5),
			"drawPanoramicScreenPass must draw ruler start at exact curved projected pixel",
		);
	});

	it("4. autoDetectDentalArch preserves optimalTroughThicknessMm when omitted and resolves fixed presets cleanly", () => {
		const dualVol = makeDualArchShiftedVolume();
		const autoCurve = autoDetectDentalArch(dualVol, "mandible", undefined, 2.0);
		assert.ok(autoCurve.optimalTroughThicknessMm !== undefined);
		assert.equal(autoCurve.focalTroughThicknessMm, autoCurve.optimalTroughThicknessMm);

		const forced12 = autoDetectDentalArch(dualVol, "mandible", 12.0, 2.0);
		if (Math.abs((autoCurve.optimalTroughThicknessMm ?? 12.0) - 12.0) > 0.2) {
			assert.notEqual(forced12.focalTroughThicknessMm, autoCurve.optimalTroughThicknessMm);
		}

		assert.equal(resolveFixedPanoTroughPreset(1.0), "1mm");
		assert.equal(resolveFixedPanoTroughPreset(6.5), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(8.5), "6.5mm");
		assert.equal(resolveFixedPanoTroughPreset(12.0), "12mm");
		assert.equal(resolveFixedPanoTroughPreset(25.0), "25mm");
		assert.equal(resolvePanoTroughPresetFromThickness(6.5), "6.5mm");
		assert.equal(resolvePanoTroughPresetFromThickness(12.0), "12mm");
	});

	it("5. CbctContrastPopover exits variable trough honestly on manual drag, resets to 6.5 mm, and preserves 6.5 mm on density preset click", () => {
		const varHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
				panoThicknessMm: 14.0,
				panoTroughPreset: "variable",
				onChangePanoThicknessMm: () => {},
				onSelectPanoTroughPreset: () => {},
			}),
		);
		assert.ok(varHtml.includes("Сейчас слой подбирается по дуге"));

		const fixedHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
				panoThicknessMm: 6.5,
				panoTroughPreset: "6.5mm",
				onChangePanoThicknessMm: () => {},
				onSelectPanoTroughPreset: () => {},
			}),
		);
		assert.equal(fixedHtml.includes("Сейчас слой подбирается по дуге"), false);

		const events: Array<string> = [];
		const tree = CbctContrastPopover({
			isOpen: true,
			windowWidth: 2600,
			windowLevel: 720,
			slabThicknessMm: 1.0,
			slabMode: "single",
			panoThicknessMm: 14.0,
			panoTroughPreset: "variable",
			onSelectPanoTroughPreset: (p) => events.push(`preset:${p}`),
			onChangePanoThicknessMm: (mm) => events.push(`mm:${mm}`),
		});
		const sliders = collectElements(
			tree,
			(el) => el.type === DenteSlider && (el.props as { testId?: string }).testId === "cbct-header-slider-pano-thickness",
		);
		assert.equal(sliders.length, 1);
		const sliderOnChange = (sliders[0]?.props as { onChange: (v: number) => void }).onChange;
		sliderOnChange(8.5);
		assert.deepEqual(events, ["preset:6.5mm", "mm:8.5"]);

		events.length = 0;
		sliderOnChange(12.0);
		assert.deepEqual(events, ["preset:12mm", "mm:12"]);

		events.length = 0;
		sliderOnChange(1.0);
		assert.deepEqual(events, ["preset:1mm", "mm:1"]);

		events.length = 0;
		sliderOnChange(25.0);
		assert.deepEqual(events, ["preset:25mm", "mm:25"]);

		events.length = 0;
		const resetBtns = collectElements(
			tree,
			(el) => el.type === DenteButton && String((el.props as { children?: unknown }).children).includes("Сбросить"),
		);
		assert.ok(resetBtns.length >= 1);
		const resetClick = (resetBtns[0]?.props as { onClick: () => void }).onClick;
		resetClick();
		assert.ok(events.includes("preset:6.5mm"), `Expected reset to exit variable mode to 6.5mm, got ${events.join(",")}`);
		assert.ok(events.includes("mm:6.5"), `Expected reset to set 6.5 mm, got ${events.join(",")}`);

		// Legacy "12mm" preset must also reset cleanly back to "6.5mm" / 6.5 mm
		const legacyEvents: Array<string> = [];
		const legacyTree = CbctContrastPopover({
			isOpen: true,
			windowWidth: 2600,
			windowLevel: 720,
			slabThicknessMm: 1.0,
			slabMode: "single",
			panoThicknessMm: 12.0,
			panoTroughPreset: "12mm",
			onSelectPanoTroughPreset: (p) => legacyEvents.push(`preset:${p}`),
			onChangePanoThicknessMm: (mm) => legacyEvents.push(`mm:${mm}`),
		});
		const legacyResetBtns = collectElements(
			legacyTree,
			(el) => el.type === DenteButton && String((el.props as { children?: unknown }).children).includes("Сбросить"),
		);
		assert.ok(legacyResetBtns.length >= 1);
		(legacyResetBtns[0]?.props as { onClick: () => void }).onClick();
		assert.ok(legacyEvents.includes("preset:6.5mm"), `Expected reset from 12mm to set 6.5mm, got ${legacyEvents.join(",")}`);
		assert.ok(legacyEvents.includes("mm:6.5"), `Expected reset from 12mm to set 6.5 mm, got ${legacyEvents.join(",")}`);

		// Density preset click must preserve 6.5 mm instead of resetting back to 12.0 mm
		const presetEvents: Array<number> = [];
		const presetTree = CbctContrastPopover({
			isOpen: true,
			windowWidth: 2600,
			windowLevel: 720,
			slabThicknessMm: 1.0,
			slabMode: "single",
			onChangePanoThicknessMm: (mm) => presetEvents.push(mm),
		});
		const teethBtn = collectElements(
			presetTree,
			(el) => el.type === DenteButton && (el.props as { "data-testid"?: string })["data-testid"] === "cbct-preset-teeth",
		);
		assert.equal(teethBtn.length, 1);
		(teethBtn[0]?.props as { onClick: () => void }).onClick();
		assert.deepEqual(presetEvents, [6.5]);
	});

	it("6. applyCbctStudioResetAll (used by handleResetAll) synchronizes panoTroughPreset with panoThicknessMm (6.5 mm / '6.5mm')", () => {
		const recorded: Record<string, unknown> = {};
		const noop = () => {};
		const resetSlice: CbctResetAllStateSlice = {
			volume: null,
			doctorDefaults: { gamma: 1.3 },
			setCrosshairMm: noop,
			setObliqueAngles: noop,
			setTransforms: noop,
			setRulers: noop,
			setAngles: noop,
			setProbeMarkers: noop,
			setActiveTool: (v) => { recorded.activeTool = v; },
			setSelectedMeasurement: noop,
			setWindowWidth: (v) => { recorded.windowWidth = v; },
			setWindowLevel: (v) => { recorded.windowLevel = v; },
			setWindowScope: (v) => { recorded.windowScope = v; },
			setViewportWindowOverrides: noop,
			setSlabMode: (v) => { recorded.slabMode = v; },
			setSlabThicknessMm: (v) => { recorded.slabThicknessMm = v; },
			setPanoThicknessMm: (v) => { recorded.panoThicknessMm = v; },
			setPanoTroughPreset: (v) => { recorded.panoTroughPreset = v; },
			setPanoProjectionMode: (v) => { recorded.panoProjectionMode = v; },
			setActivePreset: (v) => { recorded.activePreset = v; },
			setGamma: (v) => { recorded.gamma = v; },
			setDenoiseAmount: (v) => { recorded.denoiseAmount = v; },
			setMetalArtifactReduction: (v) => { recorded.metalArtifactReduction = v; },
		};

		applyCbctStudioResetAll(resetSlice);
		assert.equal(recorded.panoThicknessMm, 6.5);
		assert.equal(recorded.panoTroughPreset, "6.5mm");
		assert.equal(recorded.panoProjectionMode, "film_opg");
		assert.equal(recorded.slabMode, "single");
		assert.equal(recorded.slabThicknessMm, 1.0);
		assert.equal(recorded.gamma, 1.3);
		assert.equal(recorded.activePreset, "standard");
		assert.equal(recorded.activeTool, "crosshair");
	});

	it("7. Exports neutral CBCT_CONTRAST_PRESETS without legacy brand constant", () => {
		assert.ok(Array.isArray(cbctLutMath.CBCT_CONTRAST_PRESETS));
		assert.equal(cbctLutMath.CBCT_CONTRAST_PRESETS.length, 5);
		for (const preset of cbctLutMath.CBCT_CONTRAST_PRESETS) {
			assert.ok(Number.isFinite(preset.windowWidth) && preset.windowWidth > 0);
			assert.ok(Number.isFinite(preset.windowLevel));
			assert.ok(Number.isFinite(preset.airCutoffHU));
		}
		assert.equal("DENTE_CONTRAST_PRESETS" in cbctLutMath, false);
	});

	it("8. Defaults standard LUT/density presets to 6.5 mm while keeping endo=4.0 mm and mip=16.0 mm", () => {
		assert.equal(cbctLutMath.CANONICAL_CBCT_SETTINGS.panoThicknessMm, 6.5);
		for (const preset of cbctLutMath.CLINICAL_RADIOLOGY_PRESETS) {
			if (preset.id === "endo") {
				assert.equal(preset.panoThicknessMm, 4.0);
			} else if (preset.id === "mip") {
				assert.equal(preset.panoThicknessMm, 16.0);
			} else {
				assert.equal(
					preset.panoThicknessMm,
					6.5,
					`Expected CLINICAL_RADIOLOGY_PRESETS[${preset.id}].panoThicknessMm === 6.5, got ${preset.panoThicknessMm}`,
				);
			}
		}

		const fallbackPresets = computeOraxisDensityPresets(null);
		assert.equal(fallbackPresets.length, 8);
		for (const p of fallbackPresets) {
			assert.equal(p.panoThicknessMm, 6.5, `Fallback preset ${p.id} must use 6.5 mm`);
		}

		const samples = new Int16Array(4000);
		for (let i = 0; i < samples.length; i++) {
			const f = i / samples.length;
			if (f < 0.45) samples[i] = -960 + (i % 40);
			else if (f < 0.75) samples[i] = 30 + (i % 40);
			else if (f < 0.92) samples[i] = 700 + (i % 120);
			else if (f < 0.985) samples[i] = 1850 + (i % 180);
			else samples[i] = 2900 + (i % 120);
		}
		const levels = computeAdaptiveTissueLevels(samples);
		const adaptivePresets = computeOraxisDensityPresets(levels);
		assert.equal(adaptivePresets.length, 8);
		for (const p of adaptivePresets) {
			assert.equal(p.isAdaptive, true);
			assert.equal(p.panoThicknessMm, 6.5, `Adaptive preset ${p.id} must use 6.5 mm`);
		}
	});
});
