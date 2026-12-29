import "../../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeAdaptiveTissueLevels } from "../cbctHistogramLevels.js";
import {
	CbctWindowHistogramControl,
	applyHistogramDragDelta,
	applyHistogramKeyboardStep,
	buildWindowHistogramData,
	computeOraxisDensityPresets,
	computeTissueAxisLabels,
	computeWindowBandPct,
	resolveAdaptiveWindowBounds,
} from "../windowPanel/index.js";

function makeSyntheticVolume(offset: number, size = 10_000): Int16Array {
	const data = new Int16Array(size);
	for (let i = 0; i < size; i++) {
		const f = i / size;
		if (f < 0.45) data[i] = offset - 960 + (i % 40); // air
		else if (f < 0.75) data[i] = offset + 30 + (i % 40); // soft tissue
		else if (f < 0.92) data[i] = offset + 700 + (i % 120); // bone
		else if (f < 0.985) data[i] = offset + 1850 + (i % 180); // teeth/enamel
		else data[i] = offset + 2900 + (i % 120); // metal
	}
	return data;
}

describe("Oraxis 8 adaptive density presets (HU & shifted unsigned [0..4095])", () => {
	it("computes all 8 presets adaptively on calibrated HU [-1000..+3000] and shifts identically on [0..4095]", () => {
		const huData = makeSyntheticVolume(0);
		const unsignedData = makeSyntheticVolume(1000);
		const huLevels = computeAdaptiveTissueLevels(huData);
		const unsignedLevels = computeAdaptiveTissueLevels(unsignedData);

		const huPresets = computeOraxisDensityPresets(huLevels);
		const unsignedPresets = computeOraxisDensityPresets(unsignedLevels);

		assert.equal(huPresets.length, 8);
		assert.equal(unsignedPresets.length, 8);
		assert.deepEqual(
			huPresets.map((p) => p.label),
			[
				"Обзор",
				"Как в аппарате",
				"Весь диапазон",
				"Кость",
				"Зубы",
				"Мягкие ткани",
				"Дых. пути",
				"Металл",
			],
		);

		for (let i = 0; i < huPresets.length; i++) {
			const hp = huPresets[i];
			const up = unsignedPresets[i];
			assert.ok(hp && up);
			assert.equal(hp.isAdaptive, true);
			assert.equal(up.isAdaptive, true);
			assert.ok(hp.windowWidth > 0 && up.windowWidth > 0, `${hp.id} width must be > 0`);
			assert.ok(Number.isFinite(hp.windowLevel) && Number.isFinite(up.windowLevel));

			// Shift invariance (+1000 offset -> zero hardcoded HU!)
			assert.ok(
				Math.abs(up.windowLevel - hp.windowLevel - 1000) <= 5,
				`${hp.id} level must shift by +1000 (got ${hp.windowLevel} -> ${up.windowLevel})`,
			);
			assert.ok(
				Math.abs(up.windowWidth - hp.windowWidth) <= 5,
				`${hp.id} width must stay invariant under shift (got ${hp.windowWidth} -> ${up.windowWidth})`,
			);
		}

		// Clinical ordering
		const byId = (list: typeof huPresets, id: string) => {
			const found = list.find((p) => p.id === id);
			assert.ok(found, `Preset ${id} missing`);
			return found;
		};
		const huFull = byId(huPresets, "full_range");
		assert.equal(huFull.windowWidth, Math.round(huLevels.max - huLevels.min));
		assert.equal(huFull.windowLevel, Math.round((huLevels.min + huLevels.max) * 0.5));

		const huMetal = byId(huPresets, "metal");
		const huBone = byId(huPresets, "bone");
		const huAirway = byId(huPresets, "airway");
		const huTeeth = byId(huPresets, "teeth");
		assert.ok(huMetal.windowLevel >= huLevels.teeth, "metal level must be >= teeth threshold");
		assert.ok(huMetal.windowLevel > huBone.windowLevel, "metal level must be above bone");
		assert.ok(huMetal.windowLevel > huTeeth.windowLevel, "metal level must exceed teeth center");
		assert.ok(huAirway.windowLevel < huBone.windowLevel, "airway level must sit below bone");

		const uBounds = resolveAdaptiveWindowBounds(unsignedLevels);
		assert.ok(uBounds.wlMax >= byId(unsignedPresets, "metal").windowLevel);
		assert.ok(uBounds.wwMax >= byId(unsignedPresets, "metal").windowWidth);
	});

	it("returns safe non-adaptive fallback presets (including metal 2500/2750) when levels are null and positive widths on flat volumes", () => {
		const fallback = computeOraxisDensityPresets(null);
		assert.equal(fallback.length, 8);
		const metal = fallback.find((p) => p.id === "metal");
		assert.ok(metal);
		assert.equal(metal.windowWidth, 2500);
		assert.equal(metal.windowLevel, 2750);
		assert.equal(metal.isAdaptive, false);

		const flatLevels = computeAdaptiveTissueLevels(new Int16Array(200).fill(-850));
		const flatPresets = computeOraxisDensityPresets(flatLevels);
		assert.equal(flatPresets.length, 8);
		for (const p of flatPresets) {
			assert.ok(p.windowWidth >= 1 && Number.isFinite(p.windowWidth));
			assert.ok(Number.isFinite(p.windowLevel));
		}
	});
});

describe("CbctWindowHistogramControl & histogram drag math", () => {
	it("returns honest empty state for null, disposed, empty, and flat volumes without fake bars", () => {
		assert.deepEqual(buildWindowHistogramData({ volume: null, levels: null }), {
			ok: false,
			reason: "no_volume",
		});
		assert.deepEqual(
			buildWindowHistogramData({
				volume: { data: new Int16Array(100), isDisposed: true },
				levels: null,
			}),
			{ ok: false, reason: "no_volume" },
		);
		assert.deepEqual(
			buildWindowHistogramData({
				volume: { data: new Int16Array(0), isDisposed: false },
				levels: null,
			}),
			{ ok: false, reason: "no_volume" },
		);
		assert.deepEqual(
			buildWindowHistogramData({
				volume: { data: new Int16Array(120).fill(500), isDisposed: false },
				levels: null,
			}),
			{ ok: false, reason: "flat_volume" },
		);
		assert.deepEqual(
			buildWindowHistogramData({
				volume: { data: new Int16Array(120).fill(500), isDisposed: false },
				levels: null,
				rangeMin: -1000,
				rangeMax: 3000,
			}),
			{ ok: false, reason: "flat_volume" },
		);

		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctWindowHistogramControl, {
				volume: null,
				levels: null,
				windowWidth: 2600,
				windowLevel: 720,
			}),
		);
		assert.ok(emptyHtml.includes('data-testid="cbct-window-histogram-empty"'));
		assert.ok(emptyHtml.includes("Гистограмма появится после загрузки объёма"));
		assert.equal(emptyHtml.includes("<rect"), false, "Must never draw fake histogram bars");

		const flatHtml = renderToStaticMarkup(
			React.createElement(CbctWindowHistogramControl, {
				volume: { data: new Int16Array(120).fill(500), isDisposed: false },
				levels: null,
				windowWidth: 2600,
				windowLevel: 500,
			}),
		);
		assert.ok(flatHtml.includes("Все точки снимка имеют одинаковую плотность"));
		assert.equal(flatHtml.includes("<rect"), false);
	});

	it("orders tissue labels воздух < мягкие < кость < эмаль on both HU and unsigned [0..4095] volumes", () => {
		for (const offset of [0, 1000]) {
			const data = makeSyntheticVolume(offset);
			const levels = computeAdaptiveTissueLevels(data);
			const res = buildWindowHistogramData({
				volume: { data, isDisposed: false },
				levels,
				binCount: 128,
			});
			assert.equal(res.ok, true);
			if (!res.ok) continue;

			assert.equal(res.data.bins.length, 128);
			assert.deepEqual(
				res.data.tissueLabels.map((l) => l.label),
				["воздух", "мягкие", "кость", "эмаль"],
			);
			const [air, soft, bone, teeth] = res.data.tissueLabels;
			assert.ok(air && soft && bone && teeth);
			assert.ok(air.rawPct < soft.rawPct && soft.rawPct < bone.rawPct && bone.rawPct < teeth.rawPct);
			assert.ok(air.labelPct < soft.labelPct && soft.labelPct < bone.labelPct && bone.labelPct < teeth.labelPct);
		}

		// Close labels stay separated without overlapping
		const tightLabels = computeTissueAxisLabels(
			{
				min: -1000,
				max: 3000,
				sampleCount: 1000,
				airSoft: -900,
				air: -950,
				soft: -920,
				bone: -900,
				teeth: -880,
				metal: 2500,
				percentiles: { p05: -1000, p1: -980, p50: 0, p99: 2000, p995: 2200, p999: 2500, p9999: 3000 },
			},
			-1000,
			3000,
		);
		for (let i = 1; i < tightLabels.length; i++) {
			const prev = tightLabels[i - 1];
			const cur = tightLabels[i];
			assert.ok(prev && cur && cur.labelPct - prev.labelPct >= 15.9);
			assert.ok(prev.labelPct >= 9 && cur.labelPct <= 91);
		}
	});

	it("updates windowWidth and windowLevel accurately on center/edge drag and keyboard steps without edge inversion", () => {
		// Center drag preserves width and shifts level
		const moved = applyHistogramDragDelta({
			mode: "level",
			startWidth: 2000,
			startLevel: 500,
			deltaRatio: 0.25,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		assert.deepEqual(moved, { windowWidth: 2000, windowLevel: 1500 });

		// Left edge drag keeps high edge (1500) pinned
		const lowNarrowed = applyHistogramDragDelta({
			mode: "low",
			startWidth: 2000,
			startLevel: 500,
			deltaRatio: 0.25,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		assert.equal(lowNarrowed.windowLevel + lowNarrowed.windowWidth / 2, 1500);
		assert.equal(lowNarrowed.windowWidth, 1000);
		assert.equal(lowNarrowed.windowLevel, 1000);

		// Dragging left edge beyond right edge clamps to minWidth (never inverts)
		const lowClamped = applyHistogramDragDelta({
			mode: "low",
			startWidth: 2000,
			startLevel: 500,
			deltaRatio: 0.9,
			rangeMin: -1000,
			rangeMax: 3000,
			minWidth: 100,
		});
		assert.equal(lowClamped.windowWidth, 100);
		assert.equal(lowClamped.windowLevel, 1450);

		// Dragging right edge below left edge clamps to minWidth
		const highClamped = applyHistogramDragDelta({
			mode: "high",
			startWidth: 2000,
			startLevel: 500,
			deltaRatio: -0.9,
			rangeMin: -1000,
			rangeMax: 3000,
			minWidth: 100,
		});
		assert.equal(highClamped.windowWidth, 100);
		assert.equal(highClamped.windowLevel, -450);

		// Keyboard steps: regular = 1%, Shift = 5%
		const kSmall = applyHistogramKeyboardStep({
			mode: "level",
			windowWidth: 2000,
			windowLevel: 500,
			direction: 1,
			shiftKey: false,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		const kBig = applyHistogramKeyboardStep({
			mode: "level",
			windowWidth: 2000,
			windowLevel: 500,
			direction: 1,
			shiftKey: true,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		assert.equal(kSmall.windowLevel - 500, 40);
		assert.equal(kBig.windowLevel - 500, 200);

		const band = computeWindowBandPct(2000, 500, -1000, 3000);
		assert.equal(band.leftPct, 12.5);
		assert.equal(band.rightPct, 62.5);
		assert.equal(band.widthPct, 50);
	});

	it("renders interactive slider handles with touch-none, mobile >=44px hit targets, aria values, and keyboard bounds", () => {
		const data = makeSyntheticVolume(0);
		const levels = computeAdaptiveTissueLevels(data);
		const html = renderToStaticMarkup(
			React.createElement(CbctWindowHistogramControl, {
				volume: { data, isDisposed: false },
				levels,
				windowWidth: 2000,
				windowLevel: 500,
				onChangeWindowWidth: () => {},
				onChangeWindowLevel: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="cbct-window-histogram"'));
		assert.ok(html.includes("<rect"));
		assert.ok(html.includes("touch-none"));
		assert.ok(html.includes("max-md:min-w-[44px]"));
		assert.ok(html.includes('role="slider"'));
		assert.ok(html.includes('tabindex="0"'));
		assert.ok(html.includes('aria-label="Уровень окна на гистограмме"'));
		assert.ok(html.includes('aria-label="Нижняя граница окна"'));
		assert.ok(html.includes('aria-label="Верхняя граница окна"'));
		assert.ok(html.includes('aria-valuenow="500"'));
		assert.ok(html.includes('aria-valuenow="-500"'));
		assert.ok(html.includes('aria-valuenow="1500"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-handle-low"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-handle-high"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-label-air"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-label-soft"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-label-bone"'));
		assert.ok(html.includes('data-testid="cbct-window-histogram-label-teeth"'));

		// Read-only mode (no callbacks) hides edge resize handles and removes band focus
		const readonlyHtml = renderToStaticMarkup(
			React.createElement(CbctWindowHistogramControl, {
				volume: { data, isDisposed: false },
				levels,
				windowWidth: 2000,
				windowLevel: 500,
			}),
		);
		assert.equal(readonlyHtml.includes('data-testid="cbct-window-histogram-handle-low"'), false);
		assert.equal(readonlyHtml.includes('data-testid="cbct-window-histogram-handle-high"'), false);
		assert.ok(readonlyHtml.includes('tabindex="-1"'));

		// Keyboard steps on low/high handles adjust width without inverting window
		const lowRight = applyHistogramKeyboardStep({
			mode: "low",
			windowWidth: 2000,
			windowLevel: 500,
			direction: 1,
			shiftKey: true,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		assert.equal(lowRight.windowWidth, 1800);
		assert.equal(lowRight.windowLevel, 600);

		const highRight = applyHistogramKeyboardStep({
			mode: "high",
			windowWidth: 2000,
			windowLevel: 500,
			direction: 1,
			shiftKey: false,
			rangeMin: -1000,
			rangeMax: 3000,
		});
		assert.equal(highRight.windowWidth, 2040);
		assert.equal(highRight.windowLevel, 520);
	});
});
