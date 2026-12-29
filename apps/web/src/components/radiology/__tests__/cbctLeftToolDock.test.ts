import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CBCT_HOUNSFIELD_PRESETS,
	type CbctVoxelVolume,
	type SlabProjectionMode,
} from "../cbctMprMath";
import { CbctDesktopWlFlyout, CbctLeftToolDock, type CbctToolMode } from "../CbctLeftToolDock";
import { CbctSlabFlyout } from "../CbctSlabFlyout";
import { resolveAdaptivePresetWindow } from "../studioModal/useCbctStudioController";

function makeMultimodalVolume(offset: number, id = "vol-dock-test"): CbctVoxelVolume {
	const len = 4000;
	const data = new Int16Array(len);
	for (let i = 0; i < len; i++) {
		const f = i / len;
		if (f < 0.45) data[i] = offset - 960 + (i % 40);
		else if (f < 0.75) data[i] = offset + 30 + (i % 40);
		else if (f < 0.92) data[i] = offset + 700 + (i % 120);
		else if (f < 0.985) data[i] = offset + 1850 + (i % 180);
		else data[i] = offset + 2900 + (i % 120);
	}
	return {
		id,
		dimensions: { width: 20, height: 20, depth: 10 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: 5, y: 5, z: 2.5 },
		data,
		minHU: offset - 960,
		maxHU: offset + 3019,
		isDisposed: false,
	};
}

describe("Planmeca Romexis 6.x / Ez3D-i Left Tool Dock Architecture", () => {
	describe("1. Tool Mode Registry & Cursor Navigation Invariants", () => {
		it("renders CbctLeftToolDock with complete sleek left-side tool dock and active highlight", () => {
			const expectedTools: CbctToolMode[] = [
				"crosshair",
				"window_level",
				"pan",
				"zoom",
				"ruler",
				"angle",
				"nerve",
				"probe",
			];
			assert.equal(expectedTools.length, 8);

			const crosshairHtml = renderToStaticMarkup(
				React.createElement(CbctLeftToolDock, {
					activeTool: "crosshair",
					onSelectTool: () => {},
					onResetView: () => {},
					onOpenSettings: () => {},
				}),
			);
			assert.equal(crosshairHtml.includes("Перекрестие срезов (C)"), true);
			assert.equal(crosshairHtml.includes("Окно и контраст (С)"), true);
			assert.equal(crosshairHtml.includes("Перемещение среза (П)"), true);
			assert.equal(crosshairHtml.includes("Увеличение (Z)"), true);
			assert.equal(crosshairHtml.includes("Линейка (M)"), true);
			assert.equal(crosshairHtml.includes("Угломер (A)"), true);
			assert.equal(crosshairHtml.includes("Трассировка нерва (N)"), true);
			assert.equal(crosshairHtml.includes("Плотность кости HU (P)"), true);
			assert.equal(crosshairHtml.includes("Опции"), true);
			assert.equal(crosshairHtml.includes("Сброс"), true);
			assert.equal(crosshairHtml.includes("bg-[var(--primary)]/15"), true);

			const nerveHtml = renderToStaticMarkup(
				React.createElement(CbctLeftToolDock, {
					activeTool: "nerve",
					onSelectTool: () => {},
					onResetView: () => {},
				}),
			);
			assert.notEqual(nerveHtml, crosshairHtml);
		});
	});

	describe("2. Slab Projection Modes & Thickness Constraints (1..30 mm)", () => {
		it("renders CbctSlabFlyout with all 5 standard slab projection modes and active highlight", () => {
			const modes: SlabProjectionMode[] = ["single", "mip", "minip", "average", "sum"];
			assert.equal(modes.length, 5);

			const html = renderToStaticMarkup(
				React.createElement(CbctSlabFlyout, {
					normalizedSlabMode: "mip",
					slabThicknessMm: 5,
					onSelectSlabMode: () => {},
					onClose: () => {},
				}),
			);
			for (const mode of modes) {
				assert.equal(html.includes(`data-testid="cbct-slab-mode-${mode}"`), true);
			}
			assert.equal(html.includes("Плотный MIP"), true);
			assert.equal(html.includes("Усреднённый"), true);
			assert.equal(html.includes("Воздушный"), true);
			assert.equal(html.includes("Сумма"), true);
			assert.equal(html.includes("5.0 мм"), true);
		});

		it("renders CbctSlabFlyout thickness presets strictly within valid clinical range [0..30 mm]", () => {
			const quickPresets = [1, 2, 3, 5, 10, 15, 30];
			const html = renderToStaticMarkup(
				React.createElement(CbctSlabFlyout, {
					normalizedSlabMode: "average",
					slabThicknessMm: 0,
					onSelectSlabMode: () => {},
					onClose: () => {},
				}),
			);
			assert.equal(html.includes("0.0 мм (1 воксель)"), true);
			assert.equal(html.includes('min="0"'), true);
			assert.equal(html.includes('max="30"'), true);
			for (const t of quickPresets) {
				assert.equal(html.includes(`data-testid="cbct-slab-thickness-${t}"`), true);
			}
		});
	});

	describe("3. Clinical HU Contrast Presets Exact Specifications", () => {
		it("contains Dental/Зубы preset with WW 4400 / WL 1300", () => {
			const dental = CBCT_HOUNSFIELD_PRESETS.find((p) => p.id === "bone_dense");
			assert.ok(dental);
			assert.equal(dental.windowWidth, 4400);
			assert.equal(dental.windowLevel, 1300);
		});

		it("contains Endodontics/Эндо preset with WW 5500 / WL 1600", () => {
			const endo = CBCT_HOUNSFIELD_PRESETS.find((p) => p.id === "enamel_dentin");
			assert.ok(endo);
			assert.equal(endo.windowWidth, 5500);
			assert.equal(endo.windowLevel, 1600);
		});

		it("contains Cortical bone/Кортикал preset with WW 3500 / WL 900", () => {
			const cortical = CBCT_HOUNSFIELD_PRESETS.find((p) => p.id === "bone_cortical");
			assert.ok(cortical);
			assert.equal(cortical.windowWidth, 3500);
			assert.equal(cortical.windowLevel, 900);
		});

		it("contains Soft tissue/Мягкие ткани preset with WW 600 / WL 50", () => {
			const soft = CBCT_HOUNSFIELD_PRESETS.find((p) => p.id === "soft_tissue");
			assert.ok(soft);
			assert.equal(soft.windowWidth, 600);
			assert.equal(soft.windowLevel, 50);
		});

		it("contains Airways & Sinuses/Пазухи preset with WW 1600 / WL -400", () => {
			const sinus = CBCT_HOUNSFIELD_PRESETS.find((p) => p.id === "airways_sinus");
			assert.ok(sinus);
			assert.equal(sinus.windowWidth, 1600);
			assert.equal(sinus.windowLevel, -400);
		});
	});

	describe("4. W4b Desktop W/L Flyout Histogram, Adaptive Presets & Controller Resolution", () => {
		it("renders CbctDesktopWlFlyout with 8 adaptive presets, live histogram, scope toggle, and override badge on desktop", () => {
			const unsignedVol = makeMultimodalVolume(1000, "vol-unsigned-dock");
			const html = renderToStaticMarkup(
				React.createElement(CbctDesktopWlFlyout, {
					volume: unsignedVol,
					activePresetId: "teeth",
					windowWidth: 2600,
					windowLevel: 1700,
					windowScope: "active",
					onChangeWindowScope: () => {},
					activeViewportLabel: "Аксиальный",
					hasActiveViewportWindowOverride: true,
					onResetViewportWindow: () => {},
					sharpenAmount: 0.25,
					onChangeSharpenAmount: () => {},
					gamma: 1.05,
					onChangeGamma: () => {},
					denoiseAmount: 0.1,
					onChangeDenoiseAmount: () => {},
					colorMap: "grayscale",
					onSelectColorMap: () => {},
					metalArtifactReduction: false,
					onToggleMetalArtifactReduction: () => {},
					invertColors: false,
					onToggleInvertColors: () => {},
					onOpenSettings: () => {},
					onClose: () => {},
				}),
			);
			assert.ok(html.includes('data-testid="cbct-wl-flyout"'));
			assert.ok(html.includes('data-testid="cbct-wl-flyout-presets-grid"'));
			assert.ok(html.includes('data-testid="cbct-wl-flyout-histogram"'));
			assert.equal(html.includes('data-testid="cbct-wl-flyout-histogram-empty"'), false);
			assert.ok(html.includes('data-testid="cbct-wl-scope-segmented"'));
			assert.ok(html.includes('data-testid="cbct-wl-flyout-override-badge"'));
			assert.ok(html.includes("своё"));
			assert.ok(html.includes("эмаль"));
			for (const presetId of ["view", "auto", "full_range", "bone", "teeth", "soft", "airway", "metal"]) {
				assert.ok(
					html.includes(`data-testid="cbct-wl-flyout-preset-${presetId}"`),
					`Missing desktop preset button: ${presetId}`,
				);
			}
			// Unwired interpolationMethod handler must NOT render a dead checkbox
			assert.equal(html.includes('data-testid="cbct-wl-flyout-toggle-cubic-interp"'), false);
			// Uncalibrated unsigned CT must NOT stamp fake HU unit
			assert.equal(html.includes(" HU"), false);
		});

		it("shows honest empty histogram state when volume is null and hides override badge when scope is all", () => {
			const html = renderToStaticMarkup(
				React.createElement(CbctDesktopWlFlyout, {
					volume: null,
					windowWidth: 2600,
					windowLevel: 720,
					windowScope: "all",
					onChangeWindowScope: () => {},
					sharpenAmount: 0,
					gamma: 1.05,
					denoiseAmount: 0,
					colorMap: "grayscale",
					metalArtifactReduction: false,
					onClose: () => {},
				}),
			);
			assert.ok(html.includes('data-testid="cbct-wl-flyout-histogram-empty"'));
			assert.equal(html.includes('data-testid="cbct-wl-flyout-override-badge"'), false);
			assert.equal(html.includes('data-testid="cbct-wl-flyout-toggle-metal-reduction"'), false);
		});

		it("resolveAdaptivePresetWindow shifts preset levels by +1000 on unsigned CT and never overwrites with static HU", () => {
			assert.equal(resolveAdaptivePresetWindow("teeth", null), null);
			const huRes = resolveAdaptivePresetWindow("teeth", makeMultimodalVolume(0, "vol-hu"));
			const unsignedRes = resolveAdaptivePresetWindow("teeth", makeMultimodalVolume(1000, "vol-u12"));
			assert.ok(huRes && unsignedRes);
			assert.ok(Math.abs(unsignedRes.windowLevel - huRes.windowLevel - 1000) <= 5);
			assert.ok(Math.abs(unsignedRes.windowWidth - huRes.windowWidth) <= 5);
			assert.equal(resolveAdaptivePresetWindow("unknown_custom", makeMultimodalVolume(0, "vol-u")), null);
		});
	});
});
