import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../../cbctMprMath";
import type { CrossSectionSliceData, DentalArchCurve } from "../../../dentalCurveEngine";
import {
	CbctPanoramicCurvePanel,
	formatArchCurveSummaryRu,
	formatWindowLevelReadoutRu,
	getArchControlPointCount,
	hasValidArchCurve,
	type CbctPanoramicCurvePanelProps,
} from "../CbctPanoramicCurvePanel";
import { DEFAULT_PANO_CROSS_SECTION_CONFIG } from "../cbctCrossSectionSeriesMath";
import { PanoramicWorkspace, type PanoramicWorkspaceProps } from "../../workspaces/PanoramicWorkspace";
import { PanoramicCrossSectionGrid } from "../../workspaces/PanoramicCrossSectionGrid";
import {
	MultiCrossSectionCard,
	computeCrossSectionScaleBarPx,
	resolveCrossSectionOrientationLabels,
} from "../../workspaces/panoramicGrid/MultiCrossSectionCard";
import { formatCrossSectionCardLabelRu } from "../../workspaces/panoramicGrid/multiCrossSectionExtractor";
import { CbctPanoProjectionModeSwitch } from "../../workspaces/PanoramicWorkspace";
import { resolveToken, parseTokensCss, parseColor, contrastRatio } from "../../../../../tests/helpers/cssTokenContrast";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TOKENS_CSS_PATH = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../../../../styles/layers/01-tokens.css",
);
const PARSED_TOKENS = parseTokensCss(readFileSync(TOKENS_CSS_PATH, "utf8"));
const PRIMARY_CTA_RE = /bg-\[var\(--primary\)\][^"]*text-\[var\(--primary-fg\)\]/g;
const ALL_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

function makeValidArchCurve(overrides: Partial<DentalArchCurve> = {}): DentalArchCurve {
	return {
		id: "arch-test-1",
		jawType: "mandible",
		anchors: [
			{ id: "a1", toothFdi: "46", labelRu: "46", positionMm: { x: -24, y: -20 }, isQuadrantRight: true },
			{ id: "a2", toothFdi: "41", labelRu: "41", positionMm: { x: -3, y: -50 }, isQuadrantRight: true },
			{ id: "a3", toothFdi: "36", labelRu: "36", positionMm: { x: 24, y: -20 }, isQuadrantRight: false },
		],
		splinePointsMm: [
			{ x: -24, y: -20 },
			{ x: -3, y: -50 },
			{ x: 24, y: -20 },
		],
		totalArcLengthMm: 129.4,
		focalTroughThicknessMm: 6.5,
		...overrides,
	};
}

function makeEmptyArchCurve(): DentalArchCurve {
	return {
		id: "arch-empty",
		jawType: "mandible",
		anchors: [],
		splinePointsMm: [],
		totalArcLengthMm: 0,
		focalTroughThicknessMm: 12,
	};
}

function makeSyntheticVolume(): CbctVoxelVolume {
	const w = 16;
	const h = 16;
	const d = 16;
	const data = new Int16Array(w * h * d);
	for (let i = 0; i < data.length; i++) {
		const mod = i % 10;
		data[i] = mod < 3 ? -950 : mod < 6 ? 40 : mod < 9 ? 650 : 1850;
	}
	return {
		id: "vol-synthetic-w1",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: -2, y: -2, z: -2 },
		physicalSizeMm: { x: 4, y: 4, z: 4 },
		data,
		minHU: -950,
		maxHU: 1850,
		isDisposed: false,
	};
}

function makeSlice(overrides: Partial<CrossSectionSliceData> = {}): CrossSectionSliceData {
	const widthPx = overrides.widthPx ?? 96;
	const heightPx = overrides.heightPx ?? 128;
	return {
		sliceIndex: 1,
		distanceAlongArchMm: 129.4,
		centerPointMm: { x: 0, y: -30, z: -10 },
		normalVector2D: { x: 0, y: -1 },
		tangentVector2D: { x: 1, y: 0 },
		nearestToothFdi: "41",
		toothLabelRu: "41",
		widthMm: 24,
		heightMm: 32,
		pixelSpacingMm: 0.25,
		widthPx,
		heightPx,
		pixelData: new Uint8ClampedArray(widthPx * heightPx * 4),
		...overrides,
	};
}

function makeBasePanelProps(
	overrides: Partial<CbctPanoramicCurvePanelProps> = {},
): CbctPanoramicCurvePanelProps {
	return {
		crossSectionConfig: DEFAULT_PANO_CROSS_SECTION_CONFIG,
		onChangeCrossSectionConfig: () => undefined,
		centerArcMm: null,
		totalArcLengthMm: null,
		...overrides,
	};
}

function makeWorkspaceProps(
	overrides: Partial<PanoramicWorkspaceProps> = {},
): PanoramicWorkspaceProps {
	return {
		volume: null,
		renderers: {
			renderAxial: () => React.createElement("div", null, "AXIAL"),
			renderCoronal: () => React.createElement("div", null, "CORONAL"),
			renderSagittal: () => React.createElement("div", null, "SAGITTAL"),
			renderPanoramic: () => React.createElement("div", null, "PANO"),
			renderCrossSection: () => React.createElement("div", null, "CROSS"),
			renderVolume3D: () => React.createElement("div", null, "VOL3D"),
		},
		maximizedViewport: null,
		mobileActiveTab: "panoramic",
		activeViewport: "panoramic",
		setActiveViewport: () => undefined,
		handleToggleMaximize: () => undefined,
		...overrides,
	};
}

describe("08AA-W1 CbctPanoramicCurvePanel honesty & zero dead controls", () => {
	it("shows 'Дуга не построена' for null/empty/invalid archCurve with zero fake counts", () => {
		assert.equal(formatArchCurveSummaryRu(null), "Дуга не построена");
		assert.equal(formatArchCurveSummaryRu(undefined), "Дуга не построена");
		assert.equal(formatArchCurveSummaryRu(makeEmptyArchCurve()), "Дуга не построена");
		assert.equal(
			formatArchCurveSummaryRu(makeValidArchCurve({ totalArcLengthMm: Number.NaN })),
			"Дуга не построена",
		);
		assert.equal(
			formatArchCurveSummaryRu(
				makeValidArchCurve({
					anchors: [
						{ id: "a1", toothFdi: "41", labelRu: "41", positionMm: { x: 0, y: -50 }, isQuadrantRight: true },
					],
					splinePointsMm: [{ x: 0, y: -50 }],
					totalArcLengthMm: 10,
				}),
			),
			"Дуга не построена",
		);
		assert.equal(hasValidArchCurve(makeEmptyArchCurve()), false);
		assert.equal(getArchControlPointCount(null), 0);

		const html = renderToStaticMarkup(
			React.createElement(CbctPanoramicCurvePanel, makeBasePanelProps({ archCurve: makeEmptyArchCurve() })),
		);
		assert.ok(html.includes("Дуга не построена"));
		assert.equal(html.includes("210,3"), false);
		assert.equal(html.includes("Точек: 13"), false);
	});

	it("formats valid arch curve accurately with Russian decimal comma and prefers magneticControlPoints", () => {
		const threePointCurve = makeValidArchCurve({ totalArcLengthMm: 129.4 });
		assert.equal(formatArchCurveSummaryRu(threePointCurve), "Точек: 3, длина 129,4 мм");

		const roles = [
			"right_molar",
			"right_canine",
			"incisal_midline",
			"left_canine",
			"left_molar",
			"segment_start",
			"segment_mid",
			"segment_end",
		] as const;
		const thirteenPts = Array.from({ length: 13 }, (_, idx) => ({
			index: idx,
			role: roles[idx % roles.length] ?? "segment_mid",
			label: `Т${idx + 1}`,
			xMm: idx * 2,
			yMm: -20,
		}));
		const curveWithMagnetic = makeValidArchCurve({
			magneticControlPoints: thirteenPts,
			totalArcLengthMm: 184.25,
		});
		assert.equal(getArchControlPointCount(curveWithMagnetic), 13);
		assert.equal(formatArchCurveSummaryRu(curveWithMagnetic), "Точек: 13, длина 184,3 мм");
	});

	it("renders zero dead buttons or tabs when handlers are omitted", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctPanoramicCurvePanel, makeBasePanelProps()),
		);
		const forbiddenIds = [
			'data-testid="cbct-pano-auto-arch-btn"',
			'data-testid="cbct-pano-draw-arch-btn"',
			'data-testid="cbct-pano-clear-arch-btn"',
			'data-testid="cbct-pano-tilt-control"',
			'data-testid="cbct-pano-thickness-slider"',
			'data-testid="cbct-pano-sharpness-slider"',
			'data-testid="cbct-pano-unsharp-toggle-btn"',
			'data-testid="cbct-pano-layer-mode-control"',
			'data-testid="cbct-pano-height-slider"',
			'data-testid="cbct-pano-layer-offset-slider"',
			'data-testid="cbct-pano-tab-canals"',
			'data-testid="cbct-pano-tab-implants"',
			'data-testid="cbct-pano-panel-collapse-btn"',
		];
		for (const idAttr of forbiddenIds) {
			assert.equal(html.includes(idAttr), false, `Dead control ${idAttr} must NOT render without handler`);
		}
		assert.equal((html.match(PRIMARY_CTA_RE) ?? []).length, 0);
	});

	it("renders all 6 controls, 1 Primary CTA, status notices, adaptive О/У hint, and tabs with real values", () => {
		for (const theme of ALL_THEMES) {
			const bgTok = resolveToken(PARSED_TOKENS, "--primary", theme);
			const fgTok = resolveToken(PARSED_TOKENS, "--primary-fg", theme);
			assert.ok(bgTok && fgTok, `Missing --primary/--primary-fg in theme ${theme}`);
			const ratio = contrastRatio(parseColor(fgTok.value), parseColor(bgTok.value));
			assert.ok(ratio >= 4.5, `DenteButton primary contrast in ${theme} is ${ratio.toFixed(2)}:1 (< 4.5:1)`);
		}
		const fullProps = makeBasePanelProps({
			archCurve: makeValidArchCurve({
				isSmallFov: true,
				archAbstainReasonsRu: ["Нечёткая задняя граница дуги"],
			}),
			volume: makeSyntheticVolume(),
			windowWidth: 5140,
			windowLevel: 1934,
			panoTiltMode: "teeth",
			onChangePanoTiltMode: () => undefined,
			panoThicknessMm: 6.5,
			onChangePanoThicknessMm: () => undefined,
			sharpnessAmount: 2.0,
			onChangeSharpnessAmount: () => undefined,
			projectionModeSlot: React.createElement(CbctPanoProjectionModeSwitch, {
				panoProjectionMode: "film_opg",
				onChangePanoProjectionMode: () => undefined,
			}),
			panoHeightMm: 108,
			onChangePanoHeightMm: () => undefined,
			panoLayerOffsetMm: 0,
			onChangePanoLayerOffsetMm: () => undefined,
			onAutoDetectArch: () => undefined,
			onDrawArch: () => undefined,
			onClearArch: () => undefined,
			onOpenEndoTab: () => undefined,
			onOpenImplantTab: () => undefined,
			initialWindowSectionOpen: true,
		});

		const html = renderToStaticMarkup(React.createElement(CbctPanoramicCurvePanel, fullProps));
		assert.equal((html.match(PRIMARY_CTA_RE) ?? []).length, 1);
		assert.ok(html.includes("Найти автоматически"));
		assert.ok(html.includes("Нарисовать"));
		assert.ok(html.includes("Очистить"));
		assert.ok(html.includes("Точек: 3, длина 129,4 мм"));
		assert.ok(html.includes("Нечёткая задняя граница дуги"));
		assert.ok(html.includes("Малое поле обзора"));
		assert.ok(html.includes("О 5140 / У 1934"));
		assert.ok(html.includes('data-testid="cbct-pano-adaptive-wl-hint"'));
		assert.ok(html.includes('data-testid="cbct-pano-tab-canals"'));
		assert.ok(html.includes('data-testid="cbct-pano-tab-implants"'));
		assert.equal(formatWindowLevelReadoutRu(undefined, 500), "О — / У —");
		assert.equal(html.includes("..."), false);

		const visibleOnly = html
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ");
		for (const rx of [/\bLUT\b/i, /\bHUD\b/i, /\bMIP\b/i, /1 клик/i, /\bAPI\b/]) {
			assert.equal(rx.test(visibleOnly), false, `Forbidden jargon ${rx} in CbctPanoramicCurvePanel`);
		}

		assert.ok(html.includes('value="6.5"'));
		assert.ok(html.includes('value="2"'));
		assert.ok(html.includes('value="108"'));
		assert.match(html, /aria-selected="true"[^>]*data-testid="cbct-pano-tilt-teeth"/);
		assert.ok(html.includes('data-testid="cbct-pano-layer-offset-slider"'));
		assert.ok(html.includes('data-testid="cbct-pano-projection-mode-switch"'));

		const renderedVertical = renderToStaticMarkup(
			React.createElement(CbctPanoramicCurvePanel, {
				...fullProps,
				panoTiltMode: "vertical",
				panoThicknessMm: 8.5,
				sharpnessAmount: 2.3,
				panoHeightMm: 120,
				panoLayerOffsetMm: -3.5,
			}),
		);
		assert.match(renderedVertical, /aria-selected="true"[^>]*data-testid="cbct-pano-tilt-vertical"/);
		assert.ok(renderedVertical.includes('value="8.5"'));
		assert.ok(renderedVertical.includes("8,5 мм"));
		assert.ok(renderedVertical.includes('value="2.3"'));
		assert.ok(renderedVertical.includes("2,30"));
		assert.ok(renderedVertical.includes('value="120"'));
		assert.ok(renderedVertical.includes("120 мм"));
		assert.ok(renderedVertical.includes('value="-3.5"'));
		assert.ok(renderedVertical.includes("-3,5 мм"));
		assert.equal(renderedVertical.includes("NaN"), false);
	});
});

describe("08AA-W1 PanoramicCrossSectionGrid Я/Щ labels & dynamic 20 мм scale bar", () => {
	it("scales the 20 мм bar strictly by 2x between pixelSpacingMm 0.25 and 0.50 and hides bar on invalid spacing", () => {
		const barAt025 = computeCrossSectionScaleBarPx(0.25, 120, 20);
		const barAt050 = computeCrossSectionScaleBarPx(0.5, 120, 20);
		assert.ok(barAt025 !== null && barAt050 !== null);
		assert.equal(barAt025.labelMm, 20);
		assert.equal(barAt050.labelMm, 20);
		assert.equal(barAt025.widthPx, 80);
		assert.equal(barAt050.widthPx, 40);
		assert.equal(barAt025.widthPx / barAt050.widthPx, 2);

		// Narrow slice falls back cleanly to 10 мм instead of drawing an overflow bar
		const narrowBar = computeCrossSectionScaleBarPx(0.25, 64, 20);
		assert.deepEqual(narrowBar, { widthPx: 40, labelMm: 10 });

		// Missing or invalid spacing -> no fabricated bar
		assert.equal(computeCrossSectionScaleBarPx(0, 120, 20), null);
		assert.equal(computeCrossSectionScaleBarPx(-0.25, 120, 20), null);
		assert.equal(computeCrossSectionScaleBarPx(Number.NaN, 120, 20), null);
	});

	it("renders Щ/Я orientation badges and dynamic scale-bar data attributes on cards", () => {
		const slice025 = makeSlice({ pixelSpacingMm: 0.25, widthPx: 96, heightPx: 128 });
		const slice050 = makeSlice({ pixelSpacingMm: 0.5, widthPx: 96, heightPx: 128 });

		const html025 = renderToStaticMarkup(
			React.createElement(MultiCrossSectionCard, {
				item: { slice: slice025, deltaOffsetMm: 0, isCenter: true, labelMm: "129,4 мм" },
				indexInGrid: 2,
				onClick: () => undefined,
			}),
		);
		const html050 = renderToStaticMarkup(
			React.createElement(MultiCrossSectionCard, {
				item: { slice: slice050, deltaOffsetMm: 0, isCenter: true, labelMm: "129,4 мм" },
				indexInGrid: 2,
				onClick: () => undefined,
			}),
		);

		assert.ok(html025.includes(">Щ<"));
		assert.ok(html025.includes(">Я<"));
		assert.ok(html025.includes("129,4 мм"));
		assert.ok(html025.includes('data-scale-mm="20"'));
		assert.ok(html025.includes('data-scale-px="80"'));
		assert.ok(html050.includes('data-scale-mm="20"'));
		assert.ok(html050.includes('data-scale-px="40"'));
		assert.equal(html025.includes(">B<"), false);
		assert.equal(html025.includes(">L<"), false);

		// Orientation invariance on right/anterior/left teeth + reversed outward normal
		const arch = makeValidArchCurve();
		assert.deepEqual(
			resolveCrossSectionOrientationLabels(
				{ centerPointMm: { x: -24, y: -20, z: 0 }, normalVector2D: { x: 1, y: 0 } },
				arch,
			),
			{ left: "Щ", right: "Я", leftIsBuccal: true },
		);
		assert.deepEqual(
			resolveCrossSectionOrientationLabels(
				{ centerPointMm: { x: 0, y: -50, z: 0 }, normalVector2D: { x: 0, y: 1 } },
				arch,
			),
			{ left: "Щ", right: "Я", leftIsBuccal: true },
		);
		assert.deepEqual(
			resolveCrossSectionOrientationLabels(
				{ centerPointMm: { x: 24, y: -20, z: 0 }, normalVector2D: { x: -1, y: 0 } },
				arch,
			),
			{ left: "Щ", right: "Я", leftIsBuccal: true },
		);
		assert.deepEqual(
			resolveCrossSectionOrientationLabels(
				{ centerPointMm: { x: 24, y: -20, z: 0 }, normalVector2D: { x: 1, y: 0 } },
				arch,
			),
			{ left: "Я", right: "Щ", leftIsBuccal: false },
		);
		const maxillaCardHtml = renderToStaticMarkup(
			React.createElement(MultiCrossSectionCard, {
				item: {
					slice: makeSlice({ centerPointMm: { x: 24, y: -20, z: 0 }, normalVector2D: { x: -1, y: 0 } }),
					deltaOffsetMm: 0,
					isCenter: true,
					labelMm: "129,4 мм",
				},
				indexInGrid: 2,
				archCurve: arch,
				jawType: "maxilla",
				onClick: () => undefined,
			}),
		);
		assert.ok(maxillaCardHtml.includes("Нёбная сторона (внутренняя)"));
		const reversedCardHtml = renderToStaticMarkup(
			React.createElement(MultiCrossSectionCard, {
				item: {
					slice: makeSlice({ centerPointMm: { x: 24, y: -20, z: 0 }, normalVector2D: { x: 1, y: 0 } }),
					deltaOffsetMm: 0,
					isCenter: true,
					labelMm: "129,4 мм",
				},
				indexInGrid: 2,
				archCurve: arch,
				jawType: "mandible",
				onClick: () => undefined,
			}),
		);
		assert.match(reversedCardHtml, /top-1 left-1[^>]*>Я</);
		assert.match(reversedCardHtml, /top-1 right-1[^>]*>Щ</);

		assert.equal(formatCrossSectionCardLabelRu(129.4, -2, 1.0, false), "-2");
		assert.equal(formatCrossSectionCardLabelRu(129.4, -1, 1.0, false), "-1");
		assert.equal(formatCrossSectionCardLabelRu(129.4, 0, 1.0, true), "129,4 мм");
		assert.equal(formatCrossSectionCardLabelRu(129.4, 1, 1.0, false), "+1");
		assert.equal(formatCrossSectionCardLabelRu(129.4, 2, 1.0, false), "+2");
	});

	it("renders 5-card cross-section strip (-2, -1, pos мм, +1, +2) and mounts right panel in PanoramicWorkspace", () => {
		const crossSections = [127.4, 128.4, 129.4, 130.4, 131.4].map((dist, idx) =>
			makeSlice({ sliceIndex: idx + 1, distanceAlongArchMm: dist }),
		);
		const gridHtml = renderToStaticMarkup(
			React.createElement(PanoramicCrossSectionGrid, {
				archCurve: makeValidArchCurve({ totalArcLengthMm: 200 }),
				crossSections,
				activeCrossSection: crossSections[2],
				activeCrossSectionIdx: 2,
				crossSectionStepMm: 1.0,
				stripLayout: "single_row_desktop",
				hideToolbar: true,
			}),
		);
		assert.equal((gridHtml.match(/data-testid="cbct-multi-cross-card-/g) ?? []).length, 5);
		assert.ok(gridHtml.includes(">-2<"));
		assert.ok(gridHtml.includes(">-1<"));
		assert.ok(gridHtml.includes(">129,4 мм<"));
		assert.ok(gridHtml.includes(">+1<"));
		assert.ok(gridHtml.includes(">+2<"));
		assert.equal(gridHtml.includes("data-testid=\"cbct-grid-step-1\""), false);

		const wsHtml = renderToStaticMarkup(
			React.createElement(
				PanoramicWorkspace,
				makeWorkspaceProps({
					archCurve: makeValidArchCurve({ totalArcLengthMm: 200 }),
					crossSections,
					activeCrossSection: crossSections[2],
					activeCrossSectionIdx: 2,
					onAutoDetectArch: () => undefined,
					onChangePanoThicknessMm: () => undefined,
					onChangeSharpnessAmount: () => undefined,
					onChangePanoTiltMode: () => undefined,
					onChangePanoProjectionMode: () => undefined,
				}),
			),
		);
		assert.ok(wsHtml.includes('data-testid="cbct-panoramic-curve-panel"'));
		assert.ok(wsHtml.includes("lg:w-[270px]"));
		assert.ok(wsHtml.includes("Точек: 3, длина 200,0 мм"));
		assert.equal((wsHtml.match(PRIMARY_CTA_RE) ?? []).length, 1);

		const emptyWsHtml = renderToStaticMarkup(
			React.createElement(PanoramicWorkspace, makeWorkspaceProps({ archCurve: makeEmptyArchCurve() })),
		);
		assert.ok(emptyWsHtml.includes("Дуга не построена"));
		assert.equal(emptyWsHtml.includes("..."), false);
	});
});
