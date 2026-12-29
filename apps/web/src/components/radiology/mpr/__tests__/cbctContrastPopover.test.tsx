import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath.js";
import {
	CbctContrastPopover,
	CbctViewportWindowOverrideBadge,
	formatSlabModeLabel,
} from "../CbctContrastPopover.js";
import { computeAdaptiveTissueLevels } from "../cbctHistogramLevels.js";
import { resolveAdaptiveWindowBounds } from "../windowPanel/cbctDensityPresets.js";
import { CbctSettingsDrawer } from "../CbctSettingsDrawer.js";

function collectElements(
	node: React.ReactNode,
	out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
	if (Array.isArray(node)) {
		for (const item of node) collectElements(item, out);
		return out;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		out.push(node);
		const children = node.props.children;
		if (
			React.isValidElement(children) ||
			Array.isArray(children) ||
			typeof children === "string" ||
			typeof children === "number"
		) {
			collectElements(children, out);
		}
	}
	return out;
}

function makeMultimodalVolume(offset: number, id = "vol-popover-test"): CbctVoxelVolume {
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

describe("CbctContrastPopover & formatSlabModeLabel", () => {
	it("maps every SlabProjectionMode to a clean Russian clinical label", () => {
		assert.equal(formatSlabModeLabel("single"), "Тонкий");
		assert.equal(formatSlabModeLabel("average"), "Мягкий");
		assert.equal(formatSlabModeLabel("sum"), "Сумма");
		assert.equal(formatSlabModeLabel("minip"), "Воздушный");
		assert.equal(formatSlabModeLabel("mip"), "MIP");
	});

	it("renders all 8 density presets, slab controls, and honest empty histogram when open without volume", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: false,
				windowWidth: 4025,
				windowLevel: 525,
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 4025,
				windowLevel: 525,
				slabThicknessMm: 2.0,
				slabMode: "sum",
				onChangeSlabMode: () => {},
				onChangeSlabThicknessMm: () => {},
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.ok(openHtml.includes('data-testid="cbct-contrast-controls-popover"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-single"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-average"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-mip"'));
		assert.ok(openHtml.includes('data-testid="cbct-header-slab-mode-sum"'));
		assert.ok(openHtml.includes("Настройка яркости и контраста"));
		assert.ok(openHtml.includes('data-testid="cbct-window-histogram-empty"'));
		assert.ok(openHtml.includes("Гистограмма появится после загрузки объёма"));

		for (const label of [
			"Обзор",
			"Как в аппарате",
			"Весь диапазон",
			"Кость",
			"Зубы",
			"Мягкие ткани",
			"Дых. пути",
			"Металл",
		]) {
			assert.ok(openHtml.includes(label), `Missing density preset label: ${label}`);
		}
		assert.ok(openHtml.includes("Ширина"));
		assert.ok(openHtml.includes("Уровень"));
		assert.equal(openHtml.includes("..."), false);
		assert.equal(openHtml.includes("text-white"), false);
		assert.equal(openHtml.includes("pointer:coarse"), false);
		assert.equal(/\bLUT\b|\bHUD\b|\bAPI\b|\bUUID\b/.test(openHtml), false);
	});

	it("hides scope switcher and every image quality toggle when handlers are not wired (0 dead controls)", () => {
		const bareHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.equal(bareHtml.includes('data-testid="cbct-wl-scope-segmented"'), false);
		assert.equal(bareHtml.includes("Все окна"), false);
		assert.equal(bareHtml.includes("Это окно"), false);
		assert.equal(bareHtml.includes('data-testid="cbct-image-quality-section"'), false);
		assert.equal(bareHtml.includes("Кубическая интерполяция"), false);
		assert.equal(bareHtml.includes("Инверсия"), false);
		assert.equal(bareHtml.includes("Цвет по плотности"), false);
		assert.equal(bareHtml.includes("Меньше полос от металла"), false);
	});

	it("renders scope switcher, honest local hint, and override reset badge cleanly and fires real callbacks", () => {
		let scopeChangedTo: string | null = null;
		let resetCount = 0;

		const allHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				windowScope: "all",
				onChangeWindowScope: () => {},
				activeViewportLabel: "Аксиальный",
				onResetViewportWindow: () => {},
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.ok(allHtml.includes('data-testid="cbct-wl-scope-segmented"'));
		assert.ok(allHtml.includes("Все окна · с Alt только одно окно"));
		assert.equal(allHtml.includes('data-testid="cbct-viewport-window-override-badge"'), false);

		const localHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2600,
				windowLevel: 720,
				windowScope: "active",
				onChangeWindowScope: () => {},
				activeViewportLabel: "Аксиальный",
				onResetViewportWindow: () => {},
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.ok(localHtml.includes("«Аксиальный»: своё окно и уровень. Остальные окна не меняются."));
		assert.ok(localHtml.includes('data-testid="cbct-viewport-window-override-badge"'));
		assert.ok(localHtml.includes("своё"));

		const tree = CbctContrastPopover({
			isOpen: true,
			windowWidth: 2600,
			windowLevel: 720,
			windowScope: "active",
			onChangeWindowScope: (next) => { scopeChangedTo = next; },
			activeViewportLabel: "Аксиальный",
			onResetViewportWindow: () => { resetCount += 1; },
			slabThicknessMm: 1.0,
			slabMode: "single",
		});
		const els = collectElements(tree);
		const seg = els.find((el) => typeof el.props.ariaLabel === "string" && el.props.ariaLabel === "Применение окна и уровня");
		assert.ok(seg && typeof seg.props.onChange === "function");
		seg.props.onChange("all");
		assert.equal(scopeChangedTo, "all");

		const badgeTree = CbctViewportWindowOverrideBadge({
			viewportLabel: "Аксиальный",
			onReset: () => { resetCount += 1; },
		});
		assert.ok(badgeTree && React.isValidElement<Record<string, unknown>>(badgeTree));
		assert.equal(typeof badgeTree.props.onClick, "function");
		(badgeTree.props.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} });
		assert.equal(resetCount, 1);
	});

	it("wires all image quality toggles only when handlers are provided and invokes each callback", () => {
		const events: string[] = [];
		const tree = CbctContrastPopover({
			isOpen: true,
			windowWidth: 2600,
			windowLevel: 720,
			slabThicknessMm: 1.0,
			slabMode: "single",
			sharpenAmount: 0.4,
			onChangeSharpenAmount: (v) => events.push(`sharpen:${v}`),
			denoiseAmount: 0.2,
			onChangeDenoiseAmount: (v) => events.push(`denoise:${v}`),
			gamma: 1.1,
			onChangeGamma: (v) => events.push(`gamma:${v}`),
			interpolationMethod: "bilinear",
			onChangeInterpolationMethod: (m) => events.push(`interp:${m}`),
			invertColors: false,
			onToggleInvertColors: () => events.push("invert:toggle"),
			colorMap: "grayscale",
			onSelectColorMap: (c) => events.push(`cmap:${c}`),
			metalArtifactReduction: false,
			onToggleMetalArtifactReduction: (next) => events.push(`mar:${next}`),
		});

		const els = collectElements(tree);
		const cubicToggle = els.find((el) => el.props["data-testid"] === "cbct-header-toggle-cubic-interp");
		const invertToggle = els.find((el) => el.props["data-testid"] === "cbct-header-toggle-invert");
		const colorToggle = els.find((el) => el.props["data-testid"] === "cbct-header-toggle-density-color");
		const marToggle = els.find((el) => el.props["data-testid"] === "cbct-header-toggle-metal-reduction");
		assert.ok(cubicToggle && invertToggle && colorToggle && marToggle);

		(cubicToggle.props.onCheckedChange as (c: boolean) => void)(true);
		(invertToggle.props.onCheckedChange as (c: boolean) => void)(true);
		(colorToggle.props.onCheckedChange as (c: boolean) => void)(true);
		(marToggle.props.onCheckedChange as (c: boolean) => void)(true);

		assert.deepEqual(events, [
			"interp:catmull_rom",
			"invert:toggle",
			"cmap:bone_density",
			"mar:true",
		]);
	});

	it("renders live adaptive histogram and expands slider bounds on shifted unsigned [0..4095] CT", () => {
		const unsignedVol = makeMultimodalVolume(1000, "vol-unsigned-popover");
		const html = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				volume: unsignedVol,
				windowWidth: 2600,
				windowLevel: 1700,
				slabThicknessMm: 1.0,
				slabMode: "single",
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="cbct-window-histogram"'));
		assert.equal(html.includes('data-testid="cbct-window-histogram-empty"'), false);
		assert.ok(html.includes("воздух"));
		assert.ok(html.includes("мягкие"));
		assert.ok(html.includes("кость"));
		assert.ok(html.includes("эмаль"));
		// Uncalibrated unsigned CT must NOT stamp fake "HU" unit on width/level sliders
		assert.equal(html.includes(" HU"), false);

		const tree = CbctContrastPopover({
			isOpen: true,
			volume: unsignedVol,
			windowWidth: 2600,
			windowLevel: 1700,
			slabThicknessMm: 1.0,
			slabMode: "single",
			onChangeWindowWidth: () => {},
			onChangeWindowLevel: () => {},
		});
		const els = collectElements(tree);
		const wlSlider = els.find((el) => el.props.testId === "cbct-header-slider-wl");
		const wwSlider = els.find((el) => el.props.testId === "cbct-header-slider-ww");
		assert.ok(wlSlider && typeof wlSlider.props.max === "number" && wlSlider.props.max > 3500);
		assert.ok(wwSlider && typeof wwSlider.props.max === "number" && wwSlider.props.max >= 6000);
	});

	it("renders CbctSettingsDrawer with honest histogram empty state, full W/L range, and Russian decimal commas", () => {
		const settingsHtml = renderToStaticMarkup(
			React.createElement(CbctSettingsDrawer, {
				isOpen: true,
				onClose: () => {},
				onApplySaved: () => {},
			}),
		);
		assert.ok(settingsHtml.includes('data-testid="cbct-settings-histogram-empty"'));
		assert.ok(settingsHtml.includes("Гистограмма появится после загрузки объёма"));
		assert.ok(settingsHtml.includes("Окно и качество изображения"));
		assert.ok(settingsHtml.includes("1,5 мм"));
		assert.equal(/\bLUT\b|\bHUD\b|\bAPI\b/.test(settingsHtml), false);

		const settingsWithVolHtml = renderToStaticMarkup(
			React.createElement(CbctSettingsDrawer, {
				isOpen: true,
				onClose: () => {},
				onApplySaved: () => {},
				volume: makeMultimodalVolume(0, "vol-settings-hu"),
			}),
		);
		assert.ok(settingsWithVolHtml.includes('data-testid="cbct-settings-histogram"'));
		assert.ok(settingsWithVolHtml.includes("эмаль"));
	});

	it("never emits NaN or Infinity in sliders/bounds on flat volumes or invalid windowWidth/windowLevel", () => {
		const flatVol: CbctVoxelVolume = {
			id: "vol-flat-zero",
			dimensions: { width: 10, height: 10, depth: 5 },
			spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
			originMm: { x: 0, y: 0, z: 0 },
			physicalSizeMm: { x: 2.5, y: 2.5, z: 1.25 },
			data: new Int16Array(500).fill(0),
			minHU: 0,
			maxHU: 0,
			isDisposed: false,
		};
		const flatLevels = computeAdaptiveTissueLevels(flatVol.data);
		const bounds = resolveAdaptiveWindowBounds(
			flatLevels,
			Number.NaN,
			Number.POSITIVE_INFINITY,
		);
		for (const val of [bounds.wwMin, bounds.wwMax, bounds.wwStep, bounds.wlMin, bounds.wlMax, bounds.wlStep]) {
			assert.equal(Number.isFinite(val), true, `Expected finite bound, got ${val}`);
		}
		assert.ok(bounds.wwMax > bounds.wwMin);
		assert.ok(bounds.wlMax > bounds.wlMin);

		const html = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				volume: flatVol,
				windowWidth: Number.NaN,
				windowLevel: Number.NEGATIVE_INFINITY,
				slabThicknessMm: 1.0,
				slabMode: "single",
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.equal(html.includes("NaN"), false, "Popover must never print NaN");
		assert.equal(html.includes("Infinity"), false, "Popover must never print Infinity");
		assert.ok(html.includes("Все точки снимка имеют одинаковую плотность"));

		const tree = CbctContrastPopover({
			isOpen: true,
			volume: flatVol,
			windowWidth: -50,
			windowLevel: Number.NaN,
			slabThicknessMm: 1.0,
			slabMode: "single",
			onChangeWindowWidth: () => {},
			onChangeWindowLevel: () => {},
		});
		const els = collectElements(tree);
		const wwSlider = els.find((el) => el.props.testId === "cbct-header-slider-ww");
		const wlSlider = els.find((el) => el.props.testId === "cbct-header-slider-wl");
		assert.ok(wwSlider && wlSlider);
		assert.equal(Number.isFinite(wwSlider.props.value), true);
		assert.ok((wwSlider.props.value as number) > 0);
		assert.equal(Number.isFinite(wwSlider.props.min) && Number.isFinite(wwSlider.props.max), true);
		assert.equal(Number.isFinite(wlSlider.props.value), true);
		assert.equal(Number.isFinite(wlSlider.props.min) && Number.isFinite(wlSlider.props.max), true);
	});

	it("reflects in-place interior volume mutation through the SSOT WeakMap cache", () => {
		const mutVol = makeMultimodalVolume(0, "vol-mut-popover");
		// Start with flat interior except endpoints kept non-flat so only SSOT hash catches mutation
		const flatMutVol: CbctVoxelVolume = {
			...mutVol,
			id: "vol-flat-mut-popover",
			data: new Int16Array(mutVol.data!.length).fill(0),
			minHU: 0,
			maxHU: 0,
		};
		const beforeHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				volume: flatMutVol,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.ok(beforeHtml.includes("Все точки снимка имеют одинаковую плотность"));

		// Mutate interior voxels without touching index 0, mid, or last
		for (let i = 1; i < 400; i++) {
			flatMutVol.data![i] = 1200;
		}
		const afterHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				volume: flatMutVol,
				windowWidth: 2600,
				windowLevel: 720,
				slabThicknessMm: 1.0,
				slabMode: "single",
			}),
		);
		assert.ok(afterHtml.includes('data-testid="cbct-window-histogram"'));
		assert.equal(afterHtml.includes("Все точки снимка имеют одинаковую плотность"), false);
	});
});
