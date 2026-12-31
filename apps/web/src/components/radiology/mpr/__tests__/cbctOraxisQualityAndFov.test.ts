import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyColorMapAndSharpenRgba } from "../../cbctColorizeFilter";
import {
	CLINICAL_RADIOLOGY_PRESETS,
	generate16BitLut,
	huToGrayscale,
} from "../../cbctLutMath";
import {
	MISCH_EXPECTED_TORQUE_NCM,
	analyzeMischBoneQuality,
	computeHUZoneProfile,
	formatMischDrillingRecommendation,
} from "../../boneDensityMischMath";
import {
	evaluateCbctFov,
	formatCbctCursorReadoutRu,
	formatCbctStatusCursorCompactRu,
	formatCbctVolumeMetaRu,
	formatSmallFovSummaryBanner,
	resolveCbctVolumeBitDepth,
	sampleCbctCursorHU,
} from "../cbctFovAwareness";
import { CbctVolume3DTelemetryHud } from "../cbctVolume3D/CbctVolume3DTelemetryHud";
import { CbctContrastPopover } from "../CbctContrastPopover";
import { CbctHeaderBar } from "../CbctHeaderBar";
import { applyPostProcessToCanvas2D } from "../sliceRenderer/slicePixelBufferBuilder";
import { CbctHotkeysStatusBar } from "../../CbctHotkeysStatusBar";
import { ImplantSurgeonStationPanel } from "../workspaces/modules/implant/ImplantSurgeonStationPanel";
import { ImplantWorkspace } from "../workspaces/ImplantWorkspace";
import { buildDentalArchCurve, DEFAULT_MANDIBULAR_ARCH_ANCHORS } from "../../dentalCurveEngine";
import { extractMprSlice, computeSlabRaySumHU, type CbctVoxelVolume } from "../../cbctMprMath";
import { extractObliqueMprSlice } from "../../cbctObliqueSliceMath";
import { DEFAULT_OBLIQUE_ROTATION } from "../../cbctObliqueMatrixMath";
import { computeGlSliceCoordinates, computeGlCrossSectionCoordinates } from "../webgl/CbctVolumeGlTextures";
import { CbctSlabFlyout } from "../../CbctSlabFlyout";
import { CbctWlScopeToggle } from "../../CbctLeftToolDock";
import { CbctViewportHud, CbctViewportOrientationLabels } from "../../CbctViewportHud";
import { CbctMprImplantStudioModal, formatCbctMobileBottomBarSummary, shouldRenderCbctMobileBottomBar } from "../../CbctMprImplantStudioModal";
import { CbctMprGridMobileNav } from "../viewportsGrid/CbctMprGridMobileNav";
import { CbctMprGridWorkspaceRenderer } from "../viewportsGrid/CbctMprGridWorkspaceRenderer";
import type { CbctMprViewportsGridProps } from "../viewportsGrid/CbctMprGridProps";
import { drawCalibratedMillimeterRulers, selectScaleBarLengthMm } from "../../cbctOverlayDecorationMath";
import { drawAxialMprOverlay } from "../cbctAxialOverlayRenderer";
import { drawCoronalMprOverlay } from "../cbctCoronalOverlayRenderer";
import { drawSagittalMprOverlay } from "../cbctSagittalOverlayRenderer";
import { drawPanoramicScreenPass } from "../curvedOverlay/panoramicScreenPass";
import { drawCrossSectionScreenPass } from "../curvedOverlay/crossSectionScreenPass";
import { applyScopedWindowChange, resolveEffectiveWindowScope, resolveViewportWindow } from "../cbctStudioTypes";

function fillGrayRgba(values: readonly number[]): Uint8ClampedArray {
	const buf = new Uint8ClampedArray(values.length * 4);
	for (let i = 0; i < values.length; i++) {
		const v = values[i] ?? 0;
		buf[i * 4] = v;
		buf[i * 4 + 1] = v;
		buf[i * 4 + 2] = v;
		buf[i * 4 + 3] = 255;
	}
	return buf;
}

function variance(nums: readonly number[]): number {
	const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
	return nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / nums.length;
}

describe("CBCT Oraxis-Grade Quality Filters (Gamma, Bilateral Denoise, Metal Artifact Reduction, Invert)", () => {
	it("1. gamma < 1 brightens midtones, gamma > 1 darkens midtones, and pins 0 and 255", () => {
		const src = [0, 64, 128, 192, 255];

		const bright = fillGrayRgba(src);
		applyColorMapAndSharpenRgba(bright, 5, 1, "grayscale", 0, { gamma: 0.6 });
		assert.equal(bright[0], 0, "black stays pinned at 0");
		assert.equal(bright[4 * 4], 255, "white stays pinned at 255");
		assert.ok((bright[2 * 4] ?? 0) > 128, `gamma 0.6 must brighten midtone 128, got ${bright[2 * 4]}`);

		const dark = fillGrayRgba(src);
		applyColorMapAndSharpenRgba(dark, 5, 1, "grayscale", 0, { gamma: 1.8 });
		assert.equal(dark[0], 0, "black stays pinned at 0");
		assert.equal(dark[4 * 4], 255, "white stays pinned at 255");
		assert.ok((dark[2 * 4] ?? 0) < 128, `gamma 1.8 must darken midtone 128, got ${dark[2 * 4]}`);
	});

	it("2. denoiseAmount reduces quantum noise variance while preserving sharp bone/air edge (20 -> 220)", () => {
		const w = 16;
		const h = 16;
		const raw: number[] = [];
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				// Sharp vertical bone/air boundary at x = 8
				const base = x < 8 ? 20 : 220;
				// Deterministic high-frequency quantum noise (+-10)
				const noise = (x + y) % 2 === 0 ? 10 : -10;
				raw.push(Math.max(0, Math.min(255, base + noise)));
			}
		}

		const sampleRegion = (buf: Uint8ClampedArray, x0: number, x1: number): number[] => {
			const out: number[] = [];
			for (let y = 2; y < h - 2; y++) {
				for (let x = x0; x < x1; x++) {
					out.push(buf[(y * w + x) * 4] ?? 0);
				}
			}
			return out;
		};

		const before = fillGrayRgba(raw);
		const after = fillGrayRgba(raw);
		applyColorMapAndSharpenRgba(after, w, h, "grayscale", 0, { denoiseAmount: 0.85 });

		const varBefore = variance(sampleRegion(before, 2, 6));
		const varAfter = variance(sampleRegion(after, 2, 6));
		assert.ok(varAfter < varBefore * 0.5, `expected noise variance to drop sharply (${varBefore.toFixed(1)} -> ${varAfter.toFixed(1)})`);

		// Edge jump across x=7 -> x=8 must stay crisp (> 170 out of 200)
		const leftEdge = after[(8 * w + 7) * 4] ?? 0;
		const rightEdge = after[(8 * w + 8) * 4] ?? 0;
		assert.ok(rightEdge - leftEdge > 170, `sharp edge must stay crisp, got ${leftEdge} -> ${rightEdge}`);
	});

	it("3. metalArtifactReduction lowers peak-to-trough streak contrast around bright metal (255) and skips non-metal slices", () => {
		const w = 11;
		const h = 11;
		const metalSlice: number[] = Array(w * h).fill(110);
		// Central bright metal implant/crown core with adjacent dark photon-starvation bands
		metalSlice[5 * w + 5] = 255;
		metalSlice[5 * w + 4] = 255;
		metalSlice[5 * w + 6] = 255;
		metalSlice[4 * w + 4] = 0;
		metalSlice[4 * w + 5] = 0;
		metalSlice[4 * w + 6] = 0;
		metalSlice[6 * w + 4] = 0;
		metalSlice[6 * w + 5] = 0;
		metalSlice[6 * w + 6] = 0;

		const buf = fillGrayRgba(metalSlice);
		applyColorMapAndSharpenRgba(buf, w, h, "grayscale", 0, { metalArtifactReduction: true });

		const dampedBright = buf[(5 * w + 5) * 4] ?? 255;
		const liftedDark = buf[(4 * w + 5) * 4] ?? 0;
		assert.ok(dampedBright < 245, `bright metal peak must be damped, got ${dampedBright}`);
		assert.ok(liftedDark > 30, `dark beam-hardening streak must be lifted, got ${liftedDark}`);
		assert.ok(dampedBright - liftedDark < 200, `streak contrast must drop substantially from 255, got ${dampedBright - liftedDark}`);

		// Non-metal slice must stay untouched
		const cleanValues = Array(w * h).fill(120);
		cleanValues[5 * w + 5] = 180;
		const cleanBuf = fillGrayRgba(cleanValues);
		const cleanSnapshot = new Uint8ClampedArray(cleanBuf);
		applyColorMapAndSharpenRgba(cleanBuf, w, h, "grayscale", 0, { metalArtifactReduction: true });
		assert.deepEqual(cleanBuf, cleanSnapshot);
	});

	it("4. invert option reverses grayscale output cleanly", () => {
		const buf = fillGrayRgba([0, 55, 200, 255]);
		applyColorMapAndSharpenRgba(buf, 4, 1, "grayscale", 0, { invert: true });
		assert.equal(buf[0], 255);
		assert.equal(buf[4], 200);
		assert.equal(buf[8], 55);
		assert.equal(buf[12], 0);
	});
});

describe("CBCT FOV Awareness & Oraxis-Grade Status Telemetry", () => {
	it("5. Carestream CS 8100 3D small FOV (277x333x344 @ 0.15 mm) flags limited modules accurately", () => {
		const cs8100 = {
			dimensions: { width: 277, height: 333, depth: 344 },
			spacingMm: { x: 0.15, y: 0.15, z: 0.15 },
			physicalSizeMm: { x: 277 * 0.15, y: 333 * 0.15, z: 344 * 0.15 },
		};
		const report = evaluateCbctFov(cs8100);
		assert.equal(report.isSmallFov, true);
		assert.equal(report.modules.diagnostic.available, true);
		assert.equal(report.modules.endo.available, true);
		assert.equal(report.modules.volume3d.available, true);
		assert.equal(report.modules.implant.available, true);
		assert.equal(report.modules.implant.isSmallFov, false);
		assert.equal(report.modules.panoramic.available, false);
		assert.equal(report.modules.tmj.available, false);
		assert.equal(report.limitedModuleLabelsRu.includes("Дых. пути"), false);
		assert.equal(report.modules.ceph.available, false);

		const banner = formatSmallFovSummaryBanner(report);
		assert.equal(banner, "Область КТ 41,6×50×51,6 мм недостаточна для разделов: Панорама, ВНЧС, ТРГ.");
		assert.equal(
			formatCbctVolumeMetaRu(cs8100),
			"277×333×344 · 0,15×0,15×0,15 мм · 41,6×50,0×51,6 мм",
		);
	});

	it("6. Large full-arch CBCT (512x512x400 @ 0.3 mm) returns null banner (0px noise) and all modules available", () => {
		const largeVol = {
			dimensions: { width: 512, height: 512, depth: 400 },
			spacingMm: { x: 0.3, y: 0.3, z: 0.3 },
			physicalSizeMm: { x: 153.6, y: 153.6, z: 120.0 },
		};
		const report = evaluateCbctFov(largeVol);
		assert.equal(report.isSmallFov, false);
		assert.equal(report.modules.panoramic.available, true);
		assert.equal(report.modules.tmj.available, true);
		assert.equal("airway" in report.modules, false);
		assert.equal(report.modules.ceph.available, true);
		assert.equal(formatSmallFovSummaryBanner(report), null);
	});

	it("7. formatCbctCursorReadoutRu uses Russian comma, normalizes -0, and guards NaN/Infinity", () => {
		assert.equal(
			formatCbctCursorReadoutRu(3.5, -1.8, -0.0, 1114.4),
			"x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU",
		);
		assert.equal(formatCbctCursorReadoutRu(3.5, -1.8, 0), "x 3,5  y -1,8  z 0,0 мм");
		assert.equal(formatCbctCursorReadoutRu(NaN, 1, 2, 100), null);
		assert.equal(formatCbctCursorReadoutRu(1, Infinity, 2, 100), null);
		assert.equal(formatCbctCursorReadoutRu(1, 2, 3, NaN), "x 1,0  y 2,0  z 3,0 мм");
		assert.equal(
			formatCbctCursorReadoutRu(3.5, -1.8, 0, 1114.4, 16),
			"x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU · 16 бит",
		);
		assert.equal(
			formatCbctCursorReadoutRu(3.5, -1.8, 0, null, 12),
			"x 3,5  y -1,8  z 0,0 мм · 12 бит",
		);
		assert.equal(
			formatCbctCursorReadoutRu(3.5, -1.8, 0, 800, 0),
			"x 3,5  y -1,8  z 0,0 мм · плотность 800 HU",
		);
	});

	it("7b. sampleCbctCursorHU & resolveCbctVolumeBitDepth stay strictly honest on bounds, nulls, calibration, and bit depth", () => {
		const data = new Int16Array(3 * 3 * 3).fill(-1000);
		data[0] = 150; // (0,0,0) boundary
		data[1 * 9 + 1 * 3 + 1] = 1114; // (1,1,1) center
		data[1 * 9 + 1 * 3 + 2] = 1200; // (2,1,1) cortical bone
		data[2 * 9 + 2 * 3 + 2] = 2400; // (2,2,2) far boundary
		const vol: CbctVoxelVolume = {
			id: "vol-hu-check",
			dimensions: { width: 3, height: 3, depth: 3 },
			spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 1.5, y: 1.5, z: 1.5 },
			data,
			minHU: -1000,
			maxHU: 2400,
			bitsStored: 12,
			bitsAllocated: 16,
			isDisposed: false,
		};

		// Inside & exact boundary voxels (air -1000, soft 150, trabecular 1114, cortical 1200, enamel/metal 2400)
		assert.equal(sampleCbctCursorHU({ x: 0, y: 0, z: 0 }, vol), 150);
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0, z: 0 }, vol), -1000);
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0.5, z: 0.5 }, vol), 1114);
		assert.equal(sampleCbctCursorHU({ x: 1.0, y: 0.5, z: 0.5 }, vol), 1200);
		assert.equal(sampleCbctCursorHU({ x: 1.0, y: 1.0, z: 1.0 }, vol), 2400);

		// Uncalibrated volume applies rescaleSlope / rescaleIntercept
		const uncalVol: CbctVoxelVolume = {
			...vol,
			isCalibrated: false,
			rescaleSlope: 2,
			rescaleIntercept: -1024,
		};
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0.5, z: 0.5 }, uncalVol), 1204);

		// Strictly outside bounds -> null (no border clamping!)
		assert.equal(sampleCbctCursorHU({ x: -0.3, y: 0, z: 0 }, vol), null);
		assert.equal(sampleCbctCursorHU({ x: 1.3, y: 0, z: 0 }, vol), null);
		assert.equal(sampleCbctCursorHU({ x: 0, y: -0.3, z: 0 }, vol), null);
		assert.equal(sampleCbctCursorHU({ x: 0, y: 0, z: 1.3 }, vol), null);
		assert.equal(sampleCbctCursorHU({ x: NaN, y: 0, z: 0 }, vol), null);

		// Unloaded / disposed / null data -> null
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0.5, z: 0.5 }, null), null);
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0.5, z: 0.5 }, { ...vol, data: null }), null);
		assert.equal(sampleCbctCursorHU({ x: 0.5, y: 0.5, z: 0.5 }, { ...vol, isDisposed: true }), null);

		// Bit depth resolution (prefers bitsStored, falls back to bitsAllocated, never fakes 16)
		assert.equal(resolveCbctVolumeBitDepth(vol), 12);
		assert.equal(resolveCbctVolumeBitDepth({ bitsStored: 0, bitsAllocated: 16 }), 16);
		assert.equal(resolveCbctVolumeBitDepth({ bitsStored: undefined, bitsAllocated: undefined }), null);
		assert.equal(resolveCbctVolumeBitDepth(null), null);
	});

	it("8. CbctContrastPopover & CbctHotkeysStatusBar render calm Russian labels with zero dev-jargon", () => {
		const popoverHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1,
				slabMode: "single",
				gamma: 1.0,
				onChangeGamma: () => {},
				denoiseAmount: 0.2,
				onChangeDenoiseAmount: () => {},
				sharpenAmount: 0.3,
				onChangeSharpenAmount: () => {},
				metalArtifactReduction: true,
				onToggleMetalArtifactReduction: () => {},
			}),
		);
		assert.ok(popoverHtml.includes("Гамма"));
		assert.ok(popoverHtml.includes("Шумоподавление"));
		assert.ok(popoverHtml.includes("Резкость"));
		assert.ok(popoverHtml.includes("Меньше полос от металла"));
		assert.equal(/\bMAR\b|\bLUT\b|\bUUID\b/.test(popoverHtml), false);

		const statusHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				isHelpOpen: true,
				onToggleHelp: () => {},
				volume: {
					id: "vol-cs8100",
					dimensions: { width: 277, height: 333, depth: 344 },
					spacingMm: { x: 0.15, y: 0.15, z: 0.15 },
					originMm: { x: 0, y: 0, z: 0 },
					physicalSizeMm: { x: 41.55, y: 49.95, z: 51.6 },
					data: null,
					minHU: -1000,
					maxHU: 3000,
					isDisposed: false,
				},
				cursorReadout: { xMm: 3.5, yMm: -1.8, zMm: 0, hu: 1114 },
			}),
		);
		assert.ok(statusHtml.includes("277×333×344 · 0,15×0,15×0,15 мм · 41,6×50,0×51,6 мм"));
		assert.ok(statusHtml.includes("x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU"));
		assert.equal(statusHtml.includes("16 бит"), false);

		const bitDepthHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				isHelpOpen: true,
				onToggleHelp: () => {},
				volume: {
					id: "vol-12bit",
					dimensions: { width: 277, height: 333, depth: 344 },
					spacingMm: { x: 0.15, y: 0.15, z: 0.15 },
					originMm: { x: 0, y: 0, z: 0 },
					physicalSizeMm: { x: 41.55, y: 49.95, z: 51.6 },
					data: null,
					minHU: -1000,
					maxHU: 3000,
					bitsStored: 12,
					bitsAllocated: 16,
					isDisposed: false,
				},
				cursorReadout: { xMm: 3.5, yMm: -1.8, zMm: 0, hu: 1114 },
			}),
		);
		assert.ok(bitDepthHtml.includes("x 3,5  y -1,8  z 0,0 мм · плотность 1114 HU · 12 бит"));

		const collapsedStatusHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				isHelpOpen: false,
				onToggleHelp: () => {},
				volume: {
					id: "vol-cs8100",
					dimensions: { width: 277, height: 333, depth: 344 },
					spacingMm: { x: 0.15, y: 0.15, z: 0.15 },
					originMm: { x: 0, y: 0, z: 0 },
					physicalSizeMm: { x: 41.55, y: 49.95, z: 51.6 },
					data: null,
					minHU: -1000,
					maxHU: 3000,
					bitsStored: 12,
					bitsAllocated: 16,
					isDisposed: false,
				},
				cursorReadout: { xMm: 3.5, yMm: -1.8, zMm: 0, hu: 1114 },
			}),
		);
		assert.equal(collapsedStatusHtml.includes('data-testid="cbct-status-volume-meta"'), false);
		assert.equal(collapsedStatusHtml.includes('data-testid="cbct-status-cursor-readout"'), false);
		assert.equal(collapsedStatusHtml.includes("277×333×344"), false, "28px footer bar must omit voxel matrix noise");
		assert.equal(collapsedStatusHtml.includes("12 бит"), false, "28px footer bar must omit bit depth noise");
		assert.equal(collapsedStatusHtml.includes("плотность"), false, "28px footer bar must omit verbose 'плотность' word");
		assert.equal(collapsedStatusHtml.includes("  "), false, "28px footer bar must not render double spaces");
		assert.equal(collapsedStatusHtml.includes("font-mono"), false, "28px footer bar must use sans-serif tabular-nums instead of font-mono");
		assert.ok(collapsedStatusHtml.includes("x 3,5 · y -1,8 · z 0,0 мм · 1114 HU"), "28px footer bar must show compact cursor readout");
		assert.ok(collapsedStatusHtml.includes("Окно, масштаб: все окна · с Alt одно окно"), "28px footer bar must show live window scope");

		assert.equal(
			formatCbctStatusCursorCompactRu(1.2, -46.1, -3.5, 1788.4),
			"x 1,2 · y -46,1 · z -3,5 мм · 1788 HU",
		);
		assert.equal(formatCbctStatusCursorCompactRu(1.2, -0.0, 3.0), "x 1,2 · y 0,0 · z 3,0 мм");
		assert.equal(formatCbctStatusCursorCompactRu(NaN, 0, 0, 500), null);

		const hudHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DTelemetryHud, {
				volume: {
					id: "vol-hud",
					dimensions: { width: 600, height: 600, depth: 312 },
					spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
					originMm: { x: 0, y: 0, z: 0 },
					physicalSizeMm: { x: 150, y: 150, z: 78 },
					data: null,
					minHU: -1000,
					maxHU: 3000,
					isDisposed: false,
				},
				activePreset: "skull",
				crosshairMm: { x: 1.2, y: -46.1, z: -3.5 },
				yaw: -24,
				pitch: 18,
				hasActiveClipping: false,
				effectiveHibernated: false,
				isGpuActive: true,
				isMarActive: true,
				isMaximized: true,
			}),
		);
		assert.ok(hudHtml.includes("150 × 78 мм"));
		assert.equal(hudHtml.includes("Область ["), false);
		assert.equal(hudHtml.includes("[1.2, -46.1, -3.5]"), false);
		assert.ok(hudHtml.includes("1.2, -46.1, -3.5"));
		assert.equal(hudHtml.includes("font-mono"), false, "3D telemetry HUD must use sans-serif tabular-nums");
	});
});

function collectElements(node: React.ReactNode, out: React.ReactElement<Record<string, unknown>>[] = []): React.ReactElement<Record<string, unknown>>[] {
	if (Array.isArray(node)) {
		for (const item of node) collectElements(item, out);
		return out;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		out.push(node);
		const children = node.props.children;
		if (React.isValidElement(children) || Array.isArray(children) || typeof children === "string" || typeof children === "number") {
			collectElements(children, out);
		}
	}
	return out;
}

describe("Misch Torque SSOT, Oraxis HU Presets & Real Filter/Implant Wiring", () => {
	it("9. boneDensityMischMath keeps expectedNcm consistent with drilling recommendation text for all D1-D5 and unmeasured", () => {
		const cases = [
			{ cls: "D1" as const, hu: 1400, expected: MISCH_EXPECTED_TORQUE_NCM.D1 },
			{ cls: "D2" as const, hu: 1000, expected: MISCH_EXPECTED_TORQUE_NCM.D2 },
			{ cls: "D3" as const, hu: 600, expected: MISCH_EXPECTED_TORQUE_NCM.D3 },
			{ cls: "D4" as const, hu: 250, expected: MISCH_EXPECTED_TORQUE_NCM.D4 },
			{ cls: "D5" as const, hu: 80, expected: MISCH_EXPECTED_TORQUE_NCM.D5 },
		];

		for (const c of cases) {
			const sampling = computeHUZoneProfile(c.hu, c.hu, c.hu, "measured");
			const analysis = analyzeMischBoneQuality(sampling, 4.0);
			assert.equal(analysis.mischClass, c.cls);
			assert.equal(analysis.estimatedInsertionTorqueNcm.expectedNcm, c.expected);
			assert.equal(
				analysis.clinicalDrillingRecommendation,
				formatMischDrillingRecommendation(c.cls, 4.0),
				`SSOT mismatch for ${c.cls}`,
			);
			assert.ok(
				analysis.clinicalDrillingRecommendation.includes(`торк ${c.expected} Н·см`),
				`${c.cls} recommendation must state exact expected torque ${c.expected} Н·см, got: ${analysis.clinicalDrillingRecommendation}`,
			);
		}

		const d3 = analyzeMischBoneQuality(computeHUZoneProfile(600, 600, 600, "measured"), 4.0);
		assert.equal(d3.estimatedInsertionTorqueNcm.expectedNcm, 30);
		assert.equal(d3.clinicalDrillingRecommendation.includes("35 Н·см"), false, "D3 must not contradict expectedNcm=30 with 35 Н·см");

		// Small implant diameter clamps final drill to >= 2.0 mm in both functions
		const d3Small = formatMischDrillingRecommendation("D3", 2.0);
		assert.ok(d3Small.includes("Ø 2.0 мм"));
		assert.equal(d3Small.includes("Ø 1.8 мм"), false);

		const unmeasured = analyzeMischBoneQuality(computeHUZoneProfile(600, 600, 600, "unmeasured"), 4.0);
		assert.equal(unmeasured.mischClass, "unmeasured");
		assert.equal(unmeasured.estimatedInsertionTorqueNcm.expectedNcm, 0);
		assert.equal(unmeasured.clinicalDrillingRecommendation.includes("Н·см"), false);
	});

	it("10. cbctLutMath defines Oraxis presets full_range and metal with calibrated HU windows and hides airway preset from clinical UI", () => {
		const fullRange = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "full_range");
		const airway = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "airway");
		const metal = CLINICAL_RADIOLOGY_PRESETS.find((p) => p.id === "metal");

		assert.ok(fullRange, "full_range preset must exist");
		assert.equal(airway, undefined, "airway preset must be removed from visible clinical UI presets");
		assert.ok(metal, "metal preset must exist");

		// full_range covers -1000..+3000 HU
		assert.equal(fullRange.windowLevel - fullRange.windowWidth / 2, -1000);
		assert.equal(fullRange.windowLevel + fullRange.windowWidth / 2, 3000);
		assert.equal(huToGrayscale(-1000, fullRange.windowWidth, fullRange.windowLevel), 0);
		assert.equal(huToGrayscale(3000, fullRange.windowWidth, fullRange.windowLevel), 255);

		// metal covers +1500..+4000 HU (bone dark/gray, titanium/crown unclipped)
		assert.equal(metal.windowLevel - metal.windowWidth / 2, 1500);
		assert.equal(metal.windowLevel + metal.windowWidth / 2, 4000);
		const metalLut = generate16BitLut(metal.windowWidth, metal.windowLevel, false);
		assert.equal(metalLut[1500 + 32768], 0);
		const metalMid = metalLut[2750 + 32768] ?? 0;
		assert.ok(metalMid >= 120 && metalMid <= 135, `metal midpoint should stay ~128 without blowout, got ${metalMid}`);
		assert.equal(metalLut[4000 + 32768], 255);
	});

	it("11. CbctContrastPopover invokes gamma, denoise, MAR, and preset callbacks and exposes full WL range for metal/airway", () => {
		const calls: Record<string, unknown[]> = {
			gamma: [],
			denoise: [],
			mar: [],
			preset: [],
			wl: [],
			ww: [],
		};

		const tree = CbctContrastPopover({
			isOpen: true,
			activePresetId: "teeth",
			windowWidth: 2600,
			windowLevel: 720,
			slabThicknessMm: 1,
			slabMode: "single",
			gamma: 1.05,
			onChangeGamma: (g) => { calls.gamma?.push(g); },
			denoiseAmount: 0.2,
			onChangeDenoiseAmount: (d) => { calls.denoise?.push(d); },
			metalArtifactReduction: false,
			onToggleMetalArtifactReduction: (next) => { calls.mar?.push(next); },
			onSelectPreset: (id) => { calls.preset?.push(id); },
			onChangeWindowWidth: (w) => { calls.ww?.push(w); },
			onChangeWindowLevel: (l) => { calls.wl?.push(l); },
		});

		const elements = collectElements(tree);
		const gammaSlider = elements.find((el) => el.props.testId === "cbct-header-slider-gamma");
		const denoiseSlider = elements.find((el) => el.props.testId === "cbct-header-slider-denoise");
		const marToggle = elements.find((el) => el.props["data-testid"] === "cbct-header-toggle-metal-reduction");
		const metalPresetBtn = elements.find((el) => el.props["data-testid"] === "cbct-preset-metal");
		const wlSlider = elements.find((el) => el.props.testId === "cbct-header-slider-wl");

		assert.ok(gammaSlider && typeof gammaSlider.props.onChange === "function");
		assert.ok(denoiseSlider && typeof denoiseSlider.props.onChange === "function");
		assert.ok(marToggle && typeof marToggle.props.onCheckedChange === "function");
		assert.ok(metalPresetBtn && typeof metalPresetBtn.props.onClick === "function");
		assert.ok(wlSlider, "WL slider must be rendered");
		assert.ok(typeof wlSlider.props.min === "number" && wlSlider.props.min <= -500, "WL min must cover airway preset (-500 HU)");
		assert.ok(typeof wlSlider.props.max === "number" && wlSlider.props.max >= 2750, "WL max must cover metal preset (2750 HU)");

		gammaSlider.props.onChange(1.65);
		denoiseSlider.props.onChange(0.45);
		marToggle.props.onCheckedChange(true);
		metalPresetBtn.props.onClick();

		assert.deepEqual(calls.gamma, [1.65]);
		assert.deepEqual(calls.denoise, [0.45]);
		assert.deepEqual(calls.mar, [true]);
		assert.deepEqual(calls.preset, ["metal"]);
		assert.deepEqual(calls.ww, [2500]);
		assert.deepEqual(calls.wl, [2750]);
	});

	it("12. CbctHeaderBar keeps contrast toggle hidden on desktop (0 extra PC header buttons) while accepting quality callbacks", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				modalId: "test-header",
				patientDisplayName: "Тест",
				resolvedPatientName: "Тест",
				loadedSliceCount: 100,
				volume: null,
				studioMode: "diagnostic",
				handleSelectStudioMode: () => {},
				handleExportToEmr: () => {},
				isSidebarOpen: false,
				setIsSidebarOpen: () => {},
				isStudioMenuOpen: false,
				setIsStudioMenuOpen: () => {},
				studioMenuRef: { current: null },
				handleResetAll: () => {},
				handleAutoDetectArch: () => {},
				showDentalArch: false,
				setShowDentalArch: () => {},
				handleExportPdfReport: () => {},
				maximizedViewport: null,
				setMaximizedViewport: () => {},
				viewLayout: "quad_view",
				setViewLayout: () => {},
				isFullscreen: false,
				handleToggleFullscreenModal: () => {},
				onClose: () => {},
				windowWidth: 2600,
				windowLevel: 720,
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
				gamma: 1.2,
				onChangeGamma: () => {},
				denoiseAmount: 0.3,
				onChangeDenoiseAmount: () => {},
				metalArtifactReduction: true,
				onToggleMetalArtifactReduction: () => {},
			}),
		);
		assert.ok(headerHtml.includes("relative md:hidden"), "Header contrast toggle must stay mobile-only on PC");
		assert.ok(headerHtml.includes('data-testid="cbct-header-wl-toggle-btn"'));
	});

	it("13. applyPostProcessToCanvas2D skips work when filters are off and applies denoise/MAR without double gamma", () => {
		const w = 7;
		const h = 7;
		const base = new Uint8ClampedArray(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			base[i * 4] = 128;
			base[i * 4 + 1] = 128;
			base[i * 4 + 2] = 128;
			base[i * 4 + 3] = 255;
		}
		// Add metal spike + adjacent dark streak
		const center = (3 * w + 3) * 4;
		base[center] = 255;
		base[center + 1] = 255;
		base[center + 2] = 255;
		const darkStreak = (2 * w + 3) * 4;
		base[darkStreak] = 0;
		base[darkStreak + 1] = 0;
		base[darkStreak + 2] = 0;

		let getCalls = 0;
		let putCalls = 0;
		let buffer = new Uint8ClampedArray(base);
		const mockCanvas = {
			getContext: (kind: "2d") =>
				kind === "2d"
					? {
							getImageData: () => {
								getCalls++;
								return { data: buffer };
							},
							putImageData: (img: { data: Uint8ClampedArray }) => {
								putCalls++;
								buffer = img.data;
							},
						}
					: null,
		};

		// Disabled filters -> zero-GC no-op even if gamma !== 1.0
		applyPostProcessToCanvas2D(mockCanvas, w, h, { gamma: 2.0, denoiseAmount: 0, metalArtifactReduction: false });
		assert.equal(getCalls, 0);
		assert.equal(putCalls, 0);

		// Enabled MAR -> runs once and preserves untouched midtone 128 far from metal (proves gamma 2.0 was NOT double-applied)
		applyPostProcessToCanvas2D(mockCanvas, w, h, { gamma: 2.0, denoiseAmount: 0, metalArtifactReduction: true });
		assert.equal(getCalls, 1);
		assert.equal(putCalls, 1);
		assert.equal(buffer[0], 128, "far pixel must remain 128 (no double gamma)");
		assert.ok((buffer[center] ?? 255) < 245, "metal peak must be damped");
		assert.ok((buffer[darkStreak] ?? 0) > 30, "adjacent dark streak must be lifted");
	});

	it("14. ImplantSurgeonStationPanel and ImplantWorkspace propagate isProtocolDirty & onResetProtocolDraft cleanly", () => {
		let resetCount = 0;
		const panelTree = ImplantSurgeonStationPanel({
			selectedBrand: "osstem",
			clinicalImplant: null,
			selectedDiameterMm: 4.0,
			selectedLengthMm: 10.0,
			platformColor: "#10b981",
			currentXOffsetMm: 0,
			currentDepthMm: 2,
			currentAngulationDeg: 0,
			handleUpdateXOffset: () => {},
			handleUpdateDepth: () => {},
			handleUpdateAngulation: () => {},
			handleResetPose: () => {},
			displayBoneClass: "D3",
			displayMeanHU: 600,
			displayTorque: "30 Н·см",
			displayNerveClearanceMm: null,
			displayDrillingProtocol: formatMischDrillingRecommendation("D3", 4.0),
			isNerveDanger: false,
			isNerveWarning: false,
			ridgeWidths: { w2: null, w4: null, w6: null, h: null, isAdequate: false, isDetected: false },
			edentulousTooth: 26,
			setEdentulousTooth: () => {},
			isEditing043: true,
			setIsEditing043: () => {},
			edited043Text: "Заметка хирурга",
			setEdited043Text: () => {},
			isProtocolDirty: true,
			onResetProtocolDraft: () => { resetCount++; },
			edentulousData: null,
			resolvedPatient: "Пациент",
		});

		const elements = collectElements(panelTree);
		const morphCard = elements.find((el) => el.props.isProtocolDirty === true);
		assert.ok(morphCard, "ImplantRidgeMorphometryCard must receive isProtocolDirty: true");
		assert.equal(typeof morphCard.props.onResetProtocolDraft, "function");
		if (typeof morphCard.props.onResetProtocolDraft === "function") {
			morphCard.props.onResetProtocolDraft();
		}
		assert.equal(resetCount, 1);

		const wsHtml = renderToStaticMarkup(
			React.createElement(ImplantWorkspace, {
				volume: null,
				renderers: {
					renderAxial: () => null,
					renderCoronal: () => null,
					renderSagittal: () => null,
					renderPanoramic: () => null,
					renderCrossSection: () => null,
					renderVolume3D: () => null,
				},
				activeViewport: "axial",
				setActiveViewport: () => {},
				maximizedViewport: null,
				handleToggleMaximize: () => {},
				mobileActiveTab: "planner",
				archCurve: buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible"),
			}),
		);
		assert.ok(wsHtml.includes('data-testid="cbct-workspace-implant-root"'));
	});
});

describe("Oraxis Slab Ray-Sum & Per-Viewport Window Scope", () => {
	it("15. computeSlabRaySumHU stays bounded without Int16/Uint8 overflow, keeps air at -1000 HU, and distinguishes sum from average/mip", () => {
		// Pure air stays -1000 HU; slabCount=1 preserves exact voxel HU with zero Beer-Lambert distortion
		assert.equal(computeSlabRaySumHU(0, 11), -1000);
		assert.equal(computeSlabRaySumHU(0, 1), -1000);
		assert.equal(computeSlabRaySumHU(1050, 1), 50);
		assert.equal(computeSlabRaySumHU(2200, 1), 1200);
		assert.equal(computeSlabRaySumHU(4000, 1), 3000);
		assert.equal(computeSlabRaySumHU(NaN, 10), -1000);
		assert.equal(computeSlabRaySumHU(2000, 0), -1000);
		// slabCount=10 with negative HU (-1024 clamped to 0 att) stays -1000 HU
		const negSliceVol: CbctVoxelVolume = {
			id: "neg-sum-vol",
			dimensions: { width: 3, height: 3, depth: 11 },
			spacingMm: { x: 1, y: 1, z: 1 },
			originMm: { x: -1, y: -1, z: -5 },
			physicalSizeMm: { x: 3, y: 3, z: 11 },
			data: new Int16Array(3 * 3 * 11).fill(-1024),
			minHU: -1024,
			maxHU: -1024,
			isDisposed: false,
		};
		const negSumSlice = extractMprSlice(negSliceVol, "axial", 5, {
			windowWidth: 4000,
			windowLevel: 1000,
			slabThicknessMm: 10,
			slabMode: "sum",
		});
		assert.equal(negSumSlice.data[4 * 4], 0, "negative HU air slab must stay 0 gray without underflow");

		// 11-sample ray: 1 peak 3000 HU (att=4000) + 10 air -1000 HU (att=0)
		const sparseSumHU = computeSlabRaySumHU(4000, 11);
		const sparseAvgHU = Math.round((3000 + 10 * -1000) / 11);
		assert.ok(sparseSumHU > sparseAvgHU, `sum (${sparseSumHU}) must exceed average (${sparseAvgHU}) on sparse peak`);
		assert.ok(sparseSumHU < 3000, `sum (${sparseSumHU}) must stay below mip (3000) on sparse peak`);

		// Adding a second 3000 HU voxel increases sum monotonically while MIP stays pinned at 3000
		const twoPeakSumHU = computeSlabRaySumHU(8000, 11);
		assert.ok(twoPeakSumHU > sparseSumHU, `2 peaks (${twoPeakSumHU}) must exceed 1 peak (${sparseSumHU})`);
		assert.ok(twoPeakSumHU < 3000);

		// Extreme peak overflow guard (clamped to <= 3071 HU)
		const saturatedHU = computeSlabRaySumHU(11 * 4000, 11);
		assert.ok(saturatedHU <= 3071 && saturatedHU > -1000, `saturated ray-sum must stay bounded: ${saturatedHU}`);
		assert.equal(computeSlabRaySumHU(999999999, 11), 3000);

		// Real volume extraction parity across orthogonal & oblique engines
		const w = 5;
		const h = 5;
		const d = 11;
		const data = new Int16Array(w * h * d).fill(-1000);
		// Center column (x=2, y=2): 1 peak at z=5 (3000 HU) + soft tissue at z=4,6 (100 HU) + air elsewhere
		data[5 * w * h + 2 * w + 2] = 3000;
		data[4 * w * h + 2 * w + 2] = 100;
		data[6 * w * h + 2 * w + 2] = 100;
		// Corner column (x=0, y=0): extreme Int16 max spikes (32767 HU) must not overflow
		for (let z = 0; z < d; z++) data[z * w * h] = 32767;

		const vol: CbctVoxelVolume = {
			id: "sum-test-vol",
			dimensions: { width: w, height: h, depth: d },
			spacingMm: { x: 1, y: 1, z: 1 },
			originMm: { x: -2, y: -2, z: -5 },
			physicalSizeMm: { x: w, y: h, z: d },
			data,
			minHU: -1000,
			maxHU: 32767,
			isDisposed: false,
		};

		const opts = { windowWidth: 4000, windowLevel: 1000, slabThicknessMm: 10 };
		const sumSlice = extractMprSlice(vol, "axial", 5, { ...opts, slabMode: "sum" });
		const avgSlice = extractMprSlice(vol, "axial", 5, { ...opts, slabMode: "average" });
		const mipSlice = extractMprSlice(vol, "axial", 5, { ...opts, slabMode: "mip" });

		const centerIdx = (2 * w + 2) * 4;
		const airIdx = (0 * w + 4) * 4;
		const spikeIdx = 0;

		const sumCenter = sumSlice.data[centerIdx] ?? 0;
		const avgCenter = avgSlice.data[centerIdx] ?? 0;
		const mipCenter = mipSlice.data[centerIdx] ?? 0;

		assert.notEqual(sumCenter, avgCenter, `sum pixel (${sumCenter}) must differ from average (${avgCenter})`);
		assert.notEqual(sumCenter, mipCenter, `sum pixel (${sumCenter}) must differ from mip (${mipCenter})`);
		assert.ok(sumCenter > avgCenter && sumCenter < mipCenter, `expected avg (${avgCenter}) < sum (${sumCenter}) < mip (${mipCenter})`);
		assert.equal(sumSlice.data[airIdx], 0, "ambient air pixel must stay 0");
		const spikeGray = sumSlice.data[spikeIdx] ?? 0;
		assert.ok(spikeGray > 180 && spikeGray <= 255, `extreme 32767 HU column must clamp cleanly without wraparound, got ${spikeGray}`);

		// Monotonicity across density & thickness on mixed air(-1000) / soft tissue(50) / bone(1200) / metal(3000)
		assert.ok(Number.isFinite(sumCenter) && !Number.isNaN(sumCenter));
		const uniformBoneVol: CbctVoxelVolume = {
			...vol,
			id: "sum-thick-vol",
			data: new Int16Array(w * h * d).fill(1200),
		};
		const thinSum = extractMprSlice(uniformBoneVol, "axial", 5, { windowWidth: 4000, windowLevel: 1000, slabThicknessMm: 2, slabMode: "sum" });
		const thickSum = extractMprSlice(uniformBoneVol, "axial", 5, { windowWidth: 4000, windowLevel: 1000, slabThicknessMm: 10, slabMode: "sum" });
		assert.ok(
			(thickSum.data[centerIdx] ?? 0) > (thinSum.data[centerIdx] ?? 0),
			`thicker 10mm slab (${thickSum.data[centerIdx]}) must exceed thinner 2mm slab (${thinSum.data[centerIdx]}) in sum mode`,
		);
		assert.ok((thickSum.data[centerIdx] ?? 0) < 255, "10mm 1200 HU bone slab must stay readable (< 255, not white milk)");

		// Oblique engine produces identical distinct result and GL coords emit slabModeCode = 4
		const obliqueSum = extractObliqueMprSlice(vol, "axial", { x: 0, y: 0, z: 0 }, DEFAULT_OBLIQUE_ROTATION, {
			...opts,
			slabMode: "sum",
			interpolation: "nearest",
		});
		const obliqueAvg = extractObliqueMprSlice(vol, "axial", { x: 0, y: 0, z: 0 }, DEFAULT_OBLIQUE_ROTATION, {
			...opts,
			slabMode: "average",
			interpolation: "nearest",
		});
		assert.notEqual(obliqueSum.data[centerIdx], obliqueAvg.data[centerIdx]);
		assert.equal(obliqueSum.data[airIdx], 0);

		const glCoords = computeGlSliceCoordinates(vol, "axial", { x: 0, y: 0, z: 0 }, DEFAULT_OBLIQUE_ROTATION, {
			...opts,
			slabMode: "sum",
		});
		const csCoords = computeGlCrossSectionCoordinates(vol, { x: 0, y: 0, z: 0 }, { x: 0, y: 1 }, {
			slabMode: "sum",
			slabThicknessMm: 10,
		});
		assert.equal(glCoords.slabModeCode, 4);
		assert.equal(csCoords.slabModeCode, 4);
	});

	it("16. windowScope 'active' isolates axial W/L from coronal/sagittal, 'all' syncs all 3, and CbctViewportHud/Flyout show honest labels", () => {
		const step1 = applyScopedWindowChange({
			scope: "active",
			activeViewport: "axial",
			baseWw: 4400,
			baseWl: 1300,
			overrides: null,
			nextWw: 1800,
			nextWl: 300,
		});
		assert.equal(step1.windowWidth, 4400, "base WW must stay intact in 'active' scope");
		assert.equal(step1.windowLevel, 1300, "base WL must stay intact in 'active' scope");
		assert.deepEqual(resolveViewportWindow("axial", step1.windowWidth, step1.windowLevel, step1.overrides), { ww: 1800, wl: 300 });
		assert.deepEqual(resolveViewportWindow("coronal", step1.windowWidth, step1.windowLevel, step1.overrides), { ww: 4400, wl: 1300 });
		assert.deepEqual(resolveViewportWindow("sagittal", step1.windowWidth, step1.windowLevel, step1.overrides), { ww: 4400, wl: 1300 });

		// Switching/updating in 'all' clears per-viewport overrides and synchronizes all 3 planes
		const step2 = applyScopedWindowChange({
			scope: "all",
			activeViewport: "axial",
			baseWw: step1.windowWidth,
			baseWl: step1.windowLevel,
			overrides: step1.overrides,
			nextWw: 2600,
			nextWl: 700,
		});
		assert.equal(step2.overrides, null);
		assert.deepEqual(resolveViewportWindow("axial", step2.windowWidth, step2.windowLevel, step2.overrides), { ww: 2600, wl: 700 });
		assert.deepEqual(resolveViewportWindow("coronal", step2.windowWidth, step2.windowLevel, step2.overrides), { ww: 2600, wl: 700 });
		assert.deepEqual(resolveViewportWindow("sagittal", step2.windowWidth, step2.windowLevel, step2.overrides), { ww: 2600, wl: 700 });

		// UI smoke: Segmented toggle, SlabFlyout sum chip, and HUD label accuracy
		const scopeHtml = renderToStaticMarkup(
			React.createElement(CbctWlScopeToggle, { windowScope: "active", onChangeWindowScope: () => {} }),
		);
		assert.ok(scopeHtml.includes('data-testid="cbct-wl-scope-segmented"'));
		assert.ok(scopeHtml.includes("Все окна"));
		assert.ok(scopeHtml.includes("Это окно"));
		assert.ok(scopeHtml.includes('data-testid="cbct-wl-scope-active" aria-pressed="true"') || scopeHtml.includes('aria-pressed="true" data-testid="cbct-wl-scope-active"'));

		const flyoutHtml = renderToStaticMarkup(
			React.createElement(CbctSlabFlyout, {
				normalizedSlabMode: "sum",
				slabThicknessMm: 5,
				onSelectSlabMode: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(flyoutHtml.includes('data-testid="cbct-slab-mode-sum"'));
		assert.ok(flyoutHtml.includes("Сумма"));

		const hudHtml = renderToStaticMarkup(
			React.createElement(CbctViewportHud, {
				viewportType: "axial",
				slabMode: "sum",
				slabThicknessMm: 5,
			}),
		);
		assert.ok(hudHtml.includes("Сумма 5 мм"), `HUD must show Сумма 5 мм instead of hardcoded MIP: ${hudHtml}`);
		assert.equal(hudHtml.includes("MIP 5 мм"), false);

		// Alt modifier temporarily inverts scope for single-viewport vs synchronized drag
		assert.equal(resolveEffectiveWindowScope("all", false), "all");
		assert.equal(resolveEffectiveWindowScope("all", true), "active");
		assert.equal(resolveEffectiveWindowScope("active", false), "active");
		assert.equal(resolveEffectiveWindowScope("active", true), "all");

		// Mobile CbctContrastPopover exposes the same clean Segmented scope toggle
		const mobilePopoverHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				windowScope: "active",
				onChangeWindowScope: () => {},
				slabThicknessMm: 5,
				slabMode: "sum",
				onChangeSlabMode: () => {},
			}),
		);
		assert.ok(mobilePopoverHtml.includes('data-testid="cbct-wl-scope-segmented"'));
		assert.ok(mobilePopoverHtml.includes("Все окна"));
		assert.ok(mobilePopoverHtml.includes("Это окно"));
		assert.ok(mobilePopoverHtml.includes('data-testid="cbct-header-slab-mode-sum"'));
	});

	it("17. Round-102 P0/P1/P2 guards: mobile footer hides on null/0 slices with zero phantom #48/D3/35 Н·см/Ø4.0×10.0, mobile nav fits 390px without clipping, mobile header collapses 3D tools into menu", () => {
		const emptyVol: CbctVoxelVolume = {
			id: "vol-empty-preview",
			dimensions: { width: 4, height: 4, depth: 4 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 1, y: 1, z: 1 },
			data: new Int16Array(64),
			minHU: -1000,
			maxHU: 1000,
			isProgressivePreview: true,
			isDisposed: false,
		};
		assert.equal(shouldRenderCbctMobileBottomBar(null, 0), false);
		assert.equal(shouldRenderCbctMobileBottomBar(emptyVol, 0), false);
		assert.equal(shouldRenderCbctMobileBottomBar({ ...emptyVol, data: null }, 10), false);
		assert.equal(shouldRenderCbctMobileBottomBar({ ...emptyVol, isDisposed: true }, 10), false);
		assert.equal(shouldRenderCbctMobileBottomBar(emptyVol, 1), true);

		const emptySummary = formatCbctMobileBottomBarSummary({
			studioMode: "implant",
			activeToothFdi: null,
			plannedImplantCount: 0,
			selectedDiameterMm: 4.0,
			selectedLengthMm: 10.0,
			displayBoneClass: "—",
			displayTorque: "—",
		});
		assert.equal(emptySummary.primaryLabel, "Имплантат не выбран");
		assert.equal(emptySummary.secondaryLabel, "Плотность не измерялась");
		for (const forbidden of ["#48", "#36", "Ø4.0×10.0", "D3", "35 Н·см"]) {
			assert.equal(emptySummary.primaryLabel.includes(forbidden), false);
			assert.equal(emptySummary.secondaryLabel.includes(forbidden), false);
		}

		const modalEmptyHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialVolume: null,
				initialStudioMode: "diagnostic",
				initialSidebarOpen: false,
			}),
		);
		assert.equal(modalEmptyHtml.includes('data-testid="cbct-mobile-bottom-bar"'), false);
		for (const forbidden of ["#48", "#36", "Ø4.0×10.0", "D3", "35 Н·см", "1114 HU"]) {
			assert.equal(modalEmptyHtml.includes(forbidden), false, `Found phantom "${forbidden}" in empty modal SSR`);
		}

		const modalZeroSlicesHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialVolume: emptyVol,
				initialStudioMode: "implant",
				initialSidebarOpen: false,
			}),
		);
		assert.equal(modalZeroSlicesHtml.includes('data-testid="cbct-mobile-bottom-bar"'), false, "Mobile footer must stay hidden while loadedSliceCount === 0");
		for (const forbidden of ["#48", "#36", "Ø4.0×10.0", "D3 ·", "35 Н·см"]) {
			assert.equal(modalZeroSlicesHtml.includes(forbidden), false, `Found phantom "${forbidden}" with 0 loaded slices`);
		}

		const navHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "axial",
				onSelectMobileTab: () => {},
			}),
		);
		assert.ok(navHtml.includes("overflow-x-auto"));
		assert.ok(navHtml.includes('data-testid="cbct-mobile-primary-projections"'));
		assert.ok(navHtml.includes(">Аксиал<"));
		assert.ok(navHtml.includes(">Коронал<"));
		assert.ok(navHtml.includes(">Сагиттал<"));
		assert.ok(navHtml.includes('aria-label="Аксиальный срез"'));
		assert.ok(navHtml.includes('aria-label="Корональный срез"'));
		assert.ok(navHtml.includes('aria-label="Сагиттальный срез"'));
		assert.ok(navHtml.includes(">Панорама<"));
		assert.ok(navHtml.includes(">Имплантация<"));
		assert.ok(navHtml.includes(">Эндо<"));
		assert.equal(navHtml.includes("grid grid-cols-7"), false);
		assert.equal(navHtml.includes(">Аксиал.<"), false);
		assert.equal(navHtml.includes(">Коронал.<"), false);
		assert.equal(navHtml.includes(">Сагиттал.<"), false);
		assert.equal(navHtml.includes(">Корон<"), false);
		assert.equal(navHtml.includes(">Сагит<"), false);
		assert.equal(navHtml.includes(">Панор<"), false);
		assert.equal(navHtml.includes(">Импл<"), false);
		assert.ok(navHtml.includes('data-testid="cbct-mobile-tab-panoramic"'));
		assert.equal(navHtml.includes("..."), false);

		const headerHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				modalId: "test-mob-header",
				patientDisplayName: "Тест",
				resolvedPatientName: "Тест",
				loadedSliceCount: 0,
				volume: null,
				studioMode: "diagnostic",
				handleSelectStudioMode: () => {},
				handleExportToEmr: () => {},
				isSidebarOpen: false,
				setIsSidebarOpen: () => {},
				isStudioMenuOpen: true,
				setIsStudioMenuOpen: () => {},
				studioMenuRef: { current: null },
				handleResetAll: () => {},
				handleAutoDetectArch: () => {},
				showDentalArch: false,
				setShowDentalArch: () => {},
				handleExportPdfReport: () => {},
				maximizedViewport: null,
				setMaximizedViewport: () => {},
				viewLayout: "quad_view",
				setViewLayout: () => {},
				isFullscreen: false,
				handleToggleFullscreenModal: () => {},
				onClose: () => {},
				windowWidth: 2600,
				windowLevel: 720,
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.ok(headerHtml.includes("hidden md:flex"), "3D tools trigger must collapse into studio menu on mobile");
		assert.ok(headerHtml.includes('data-testid="cbct-mobile-menu-tools-3d-btn"'));
		assert.ok(headerHtml.includes('aria-label="Яркость и контраст снимка"'));
		assert.ok(headerHtml.includes('aria-label="Закрыть 3D-просмотрщик"'));
	});

	it("18. Oraxis scale bar adapts to FOV/zoom across all 4 renderers, stays hidden without valid volume/spacing, and mounts non-duplicating R/L/A/P/S/I & B/L labels", () => {
		// 1. Adaptive scale bar selection
		assert.equal(selectScaleBarLengthMm(0, 512), 0);
		assert.equal(selectScaleBarLengthMm(NaN, 512), 0);
		assert.equal(selectScaleBarLengthMm(2.5, 0), 0);
		// Standard 512 @ 0.4 mm (pxPerMm = 2.5)
		assert.equal(selectScaleBarLengthMm(2.5, 512), 10);
		assert.equal(selectScaleBarLengthMm(2.5 * 0.5, 512), 20);
		// Small FOV Carestream CS 8100 3D (277 @ 0.15 mm, pxPerMm = 6.667)
		assert.equal(selectScaleBarLengthMm(1 / 0.15, 277), 10);
		assert.equal(selectScaleBarLengthMm((1 / 0.15) * 1.5, 277), 5);
		assert.equal(selectScaleBarLengthMm((1 / 0.15) * 3.0, 277), 2);
		assert.equal(selectScaleBarLengthMm((1 / 0.15) * 6.0, 277), 1);

		const makeRecordingCtx = (w = 512, h = 512) => {
			const texts: string[] = [];
			const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
			const rawCtx = {
				canvas: { width: w, height: h },
				save: () => {},
				restore: () => {},
				translate: () => {},
				scale: () => {},
				rotate: () => {},
				beginPath: () => {},
				moveTo: () => {},
				lineTo: () => {},
				closePath: () => {},
				arc: () => {},
				ellipse: () => {},
				rect: () => {},
				roundRect: () => {},
				stroke: () => {},
				fill: () => {},
				fillRect: (x: number, y: number, rw: number, rh: number) => {
					rects.push({ x, y, w: rw, h: rh });
				},
				strokeRect: () => {},
				setLineDash: () => {},
				measureText: (t: string) => ({ width: t.length * 6 }),
				fillText: (t: string) => {
					texts.push(String(t));
				},
				strokeText: () => {},
				fillStyle: "",
				strokeStyle: "",
				shadowColor: "",
				shadowBlur: 0,
				lineWidth: 1,
				lineCap: "butt",
				lineJoin: "miter",
				font: "",
				textAlign: "left",
				textBaseline: "alphabetic",
				globalAlpha: 1,
			};
			return { ctx: rawCtx as CanvasRenderingContext2D, texts, rects };
		};

		// 2. Direct drawCalibratedMillimeterRulers with CS 8100 small FOV @ zoom=1.5 -> "5 mm"
		const smallFovCtx = makeRecordingCtx(277, 333);
		drawCalibratedMillimeterRulers(smallFovCtx.ctx, {
			widthPx: 277,
			heightPx: 333,
			pixelSpacingMmX: 0.15,
			pixelSpacingMmY: 0.15,
			showXAxis: false,
			showYAxis: false,
			showScaleBar: true,
			transform: { zoom: 1.5, panX: 0, panY: 0 },
		});
		assert.equal(smallFovCtx.rects.length, 1);
		assert.ok(smallFovCtx.texts.includes("5 мм"), `Expected 5 мм bar on zoomed small FOV, got: ${smallFovCtx.texts.join(",")}`);

		// Invalid spacing -> 0 scale bars
		const zeroSpacingCtx = makeRecordingCtx(512, 512);
		drawCalibratedMillimeterRulers(zeroSpacingCtx.ctx, {
			widthPx: 512,
			heightPx: 512,
			pixelSpacingMmX: 0,
			pixelSpacingMmY: 0.4,
			showScaleBar: true,
		});
		assert.equal(zeroSpacingCtx.rects.length, 0);
		assert.equal(zeroSpacingCtx.texts.length, 0);

		// 3. All 4 overlay renderers enable scale bar only when volume is valid and spacingMm > 0
		const validVol: CbctVoxelVolume = {
			id: "vol-scalebar-valid",
			dimensions: { width: 277, height: 333, depth: 344 },
			spacingMm: { x: 0.15, y: 0.15, z: 0.15 },
			originMm: { x: -20, y: -25, z: -25 },
			physicalSizeMm: { x: 41.55, y: 49.95, z: 51.6 },
			data: new Int16Array(8),
			minHU: -1000,
			maxHU: 3000,
			isDisposed: false,
		};
		const archCurve = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible");
		const baseOverlay = {
			volume: validVol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			transform: { zoom: 1.5, panX: 0, panY: 0 },
			invertColors: false,
			slabMode: "single" as const,
			slabThicknessMm: 1,
			rulers: [],
			activeRuler: null,
			angles: [],
			activeAngle: null,
			probeMarkers: [],
			activeProbe: null,
			selectedMeasurement: null,
			hoveredMeasurementHandle: null,
			draggingMeasurementHandle: null,
			activeTool: "crosshair" as const,
			studioMode: "diagnostic" as const,
			implant3DWorld: null,
			nerveAuditResult: {
				isDangerous: false,
				isWarning: false,
				netClearanceToCanalWallMm: 5,
				clinicalMessageRu: "OK",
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
		};

		for (const [name, draw] of [
			["axial", drawAxialMprOverlay],
			["coronal", drawCoronalMprOverlay],
			["sagittal", drawSagittalMprOverlay],
		] as const) {
			const ok = makeRecordingCtx(277, 333);
			draw(ok.ctx, baseOverlay);
			assert.equal(ok.rects.length, 1, `${name} overlay must draw scale bar for valid volume`);
			assert.ok(ok.texts.some((t) => /^\d+ мм$/.test(t)), `${name} overlay must label scale bar`);

			const disposed = makeRecordingCtx(277, 333);
			draw(disposed.ctx, { ...baseOverlay, volume: { ...validVol, isDisposed: true } });
			assert.equal(disposed.rects.length, 0, `${name} overlay must hide scale bar when disposed`);

			const noData = makeRecordingCtx(277, 333);
			draw(noData.ctx, { ...baseOverlay, volume: { ...validVol, data: null } });
			assert.equal(noData.rects.length, 0, `${name} overlay must hide scale bar when data is null`);

			const badSpacing = makeRecordingCtx(277, 333);
			draw(badSpacing.ctx, { ...baseOverlay, volume: { ...validVol, spacingMm: { x: 0, y: 0, z: 0 } } });
			assert.equal(badSpacing.rects.length, 0, `${name} overlay must hide scale bar when spacingMm <= 0`);
		}

		const panoData = {
			widthPx: 600,
			heightPx: 300,
			heightMm: 74,
			thicknessMm: 12,
			centerZMm: 0,
			pixelData: new Uint8ClampedArray(4),
			archLengthMm: archCurve.totalArcLengthMm,
			pixelSpacingX: archCurve.totalArcLengthMm / 600,
			pixelSpacingY: 74 / 300,
		};
		const panoBase = {
			activePano: panoData,
			volume: validVol,
			crosshairMm: { x: 0, y: 0, z: 0 },
			transform: { zoom: 1.0, panX: 0, panY: 0 },
			slabMode: "single" as const,
			slabThicknessMm: 1,
			interpolatedNerve3D: [],
			archCurve,
			nervePoints: [],
			studioMode: "panoramic" as const,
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
		};
		const panoOk = makeRecordingCtx(600, 300);
		drawPanoramicScreenPass(panoOk.ctx, panoBase, { panoImplantX: null, panoImplantYEntry: null, panoImplantStatusColor: "#10b981" });
		assert.equal(panoOk.rects.length, 1, "panoramic overlay must draw scale bar for valid volume");
		assert.ok(panoOk.texts.some((t) => /^\d+ мм$/.test(t)));

		const panoNullVol = makeRecordingCtx(600, 300);
		drawPanoramicScreenPass(panoNullVol.ctx, { ...panoBase, volume: null }, { panoImplantX: null, panoImplantYEntry: null, panoImplantStatusColor: "#10b981" });
		assert.equal(panoNullVol.rects.length, 0, "panoramic overlay must hide scale bar when volume is null");

		// 4. Cross-section screen pass does not duplicate bottom-corner B/L canvas badges
		const csCtx = makeRecordingCtx(200, 260);
		drawCrossSectionScreenPass(csCtx.ctx, {
			activeCrossSection: {
				sliceIndex: 0,
				distanceAlongArchMm: 10,
				centerPointMm: { x: 0, y: -20, z: 0 },
				tangentVector2D: { x: 1, y: 0 },
				normalVector2D: { x: 0, y: 1 },
				widthMm: 24,
				heightMm: 32,
				pixelSpacingMm: 0.25,
				widthPx: 96,
				heightPx: 128,
				pixelData: new Uint8ClampedArray(4),
				nearestToothFdi: "46",
				toothLabelRu: "46 зуб",
			},
			transform: { zoom: 1, panX: 0, panY: 0 },
			studioMode: "implant",
			currentCanal: null,
			currentImplantPose: {
				targetToothFdi: 46,
				entryOffsetXMm: 0,
				entryDepthMm: 2,
				angulationDeg: 0,
				lengthMm: 10,
				diameterMm: 4,
			},
			currentImplantSpec: {
				id: "imp-test",
				brand: "osstem",
				diameterMm: 4,
				lengthMm: 10,
				platformDiameterMm: 4,
				apexDiameterMm: 3.2,
				label: "Osstem 4x10",
			},
			nerveAuditResult: {
				isDangerous: false,
				isWarning: false,
				netClearanceToCanalWallMm: 5,
				clinicalMessageRu: "OK",
			},
			selectedMeasurement: null,
			hoveredImplantPart: null,
			dragImplantPart: null,
			invertColors: false,
		}, { crossSectionClearanceMidPoint: null, crossSectionStatusStroke: "#10b981" });
		assert.equal(csCtx.texts.includes("B"), false);
		assert.equal(csCtx.texts.includes("L"), false);

		// 5. Orientation labels match radiological convention for all 5 viewport types
		const expectedPairs = [
			["axial", ["A", "P", "R", "L"]],
			["coronal", ["S", "I", "R", "L"]],
			["sagittal", ["S", "I", "A", "P"]],
			["panoramic", ["S", "I", "R", "L"]],
			["cross_section", ["S", "I", "B", "L"]],
		] as const;
		for (const [vp, [t, b, l, r]] of expectedPairs) {
			const html = renderToStaticMarkup(React.createElement(CbctViewportOrientationLabels, { viewportType: vp }));
			assert.ok(html.includes(`data-testid="cbct-viewport-orientation-${vp}"`));
			assert.ok(
				html.includes("bg-[color-mix(in_srgb,var(--palette-graphite-950)_75%,transparent)]"),
				"Orientation badges must carry Darkroom contrast backdrop token",
			);
			assert.ok(html.includes("pointer-events-none"));
			assert.ok(html.includes(`data-testid="cbct-orient-${vp}-top">${t}<`));
			assert.ok(html.includes(`data-testid="cbct-orient-${vp}-bottom">${b}<`));
			assert.ok(html.includes(`data-testid="cbct-orient-${vp}-left">${l}<`));
			assert.ok(html.includes(`data-testid="cbct-orient-${vp}-right">${r}<`));
		}

		// 6. CbctMprGridWorkspaceRenderer mounts orientation labels ONLY with valid loaded volume and never duplicates CbctViewportHud
		const dummyRef = { current: null };
		const gridBaseProps: CbctMprViewportsGridProps = {
			isSidebarOpen: false,
			mobileActiveTab: "axial",
			volume: null,
			dicomLoadingStatus: null,
			dicomProgress: 0,
			maximizedViewport: null,
			viewLayout: "quad_view",
			studioMode: "diagnostic",
			folderInputRef: dummyRef,
			zipInputRef: dummyRef,
			handleDicomFilesChange: () => {},
			activeViewport: "axial",
			setActiveViewport: () => {},
			handleToggleMaximize: () => {},
			axialBaseCanvasRef: dummyRef,
			axialOverlayCanvasRef: dummyRef,
			coronalBaseCanvasRef: dummyRef,
			coronalOverlayCanvasRef: dummyRef,
			sagittalBaseCanvasRef: dummyRef,
			sagittalOverlayCanvasRef: dummyRef,
			panoBaseCanvasRef: dummyRef,
			panoOverlayCanvasRef: dummyRef,
			crossSectionBaseCanvasRef: dummyRef,
			crossSectionOverlayCanvasRef: dummyRef,
			handleCanvasDoubleClick: () => {},
			handleCanvasMouseDown: () => {},
			handleCanvasMouseMove: () => {},
			handleCanvasMouseUp: () => {},
			handleCanvasWheel: () => {},
			getCanvasCursor: () => "crosshair",
			crosshairMm: { x: 0, y: 0, z: 0 },
			currentVoxel: { x: 0, y: 0, z: 0 },
			slabMode: "single",
			slabThicknessMm: 1,
			obliqueAngles: DEFAULT_OBLIQUE_ROTATION,
			setObliqueAngles: () => {},
			handleFullResetViewport: () => {},
			activeRotationHandle: null,
			isShiftRotating: null,
			hoveredHandle: null,
			transforms: {
				axial: { zoom: 1, panX: 0, panY: 0 },
				coronal: { zoom: 1, panX: 0, panY: 0 },
				sagittal: { zoom: 1, panX: 0, panY: 0 },
				panoramic: { zoom: 1, panX: 0, panY: 0 },
				cross_section: { zoom: 1, panX: 0, panY: 0 },
			},
			windowWidth: 2600,
			windowLevel: 720,
			renderViewportOverlays: () => null,
			handlePanoMouseDown: () => {},
			handlePanoMouseMove: () => {},
			handlePanoMouseUp: () => {},
			handleCrossSectionMouseDown: () => {},
			handleCrossSectionMouseMove: () => {},
			handleCrossSectionMouseUp: () => {},
			dragImplantPart: null,
			hoveredImplantPart: null,
			activeCrossSection: null,
			activeCrossSectionIdx: 0,
			crossSections: [],
		};
		const emptyGridHtml = renderToStaticMarkup(React.createElement(CbctMprGridWorkspaceRenderer, gridBaseProps));
		assert.equal(emptyGridHtml.includes("cbct-viewport-orientation-"), false, "volume=null must render 0 orientation labels");

		const loadedGridHtml = renderToStaticMarkup(React.createElement(CbctMprGridWorkspaceRenderer, { ...gridBaseProps, volume: validVol }));
		assert.ok(loadedGridHtml.includes('data-testid="cbct-viewport-orientation-axial"'));
		assert.ok(loadedGridHtml.includes('data-testid="cbct-viewport-orientation-coronal"'));
		assert.ok(loadedGridHtml.includes('data-testid="cbct-viewport-orientation-sagittal"'));
		assert.equal(loadedGridHtml.includes("cbct-bottom-telemetry-"), false, "Must not duplicate full CbctViewportHud bottom telemetry");
		assert.equal(loadedGridHtml.includes("cbct-viewport-hud-"), false, "Must not duplicate full CbctViewportHud header/controls");
	});
});
