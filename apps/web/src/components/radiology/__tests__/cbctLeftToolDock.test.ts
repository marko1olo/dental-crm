import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CBCT_HOUNSFIELD_PRESETS,
	type SlabProjectionMode,
} from "../cbctMprMath";
import { CbctLeftToolDock, type CbctToolMode } from "../CbctLeftToolDock";
import { CbctSlabFlyout } from "../CbctSlabFlyout";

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
			assert.equal(crosshairHtml.includes("Яркость / Контраст (W)"), true);
			assert.equal(crosshairHtml.includes("Перемещение среза (H)"), true);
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
});
