/**
 * batch107OrthoHonestCephDeadTypePreview6G.test.tsx
 *
 * 6G pure behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, and live SSR verification for Batch 107:
 * 1. OrthoCourseLifecycleCard starts with empty course price (never hardcoded 220000) and shows placeholder.
 * 2. CephCollageStudioPanel honestly displays template-mode banner when patient landmarks are absent,
 *    never fabricates S-N superposition Δ/mm, blocks saving template data via canPersistVerifiedCephAnalysis,
 *    and computes real superposition when both baseline & follow-up landmarks are supplied.
 * 3. OrthodonticsTabsContent photo_trg tab displays honest template-mode badge without cephStudy.landmarks,
 *    hides it when real patient landmarks exist, and computeCephLandmarkDragUpdate never mixes untouched
 *    template coordinates into patient TRG measurements.
 * 4. DoctorCbctPreviewCanvas & CBCT_QUICK_TISSUE_PRESETS use immutable darkroom --palette-* tokens and
 *    high-contrast 300-series accents achieving >= 4.5:1 across all 11 themes in 01-tokens.css (PostCSS AST),
 *    with zero legacy slate/400/host-inverted surface classes.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CephCollageStudioPanel,
	canPersistVerifiedCephAnalysis,
} from "../components/orthodontics/CephCollageStudioPanel";
import { OrthoCourseLifecycleCard } from "../components/orthodontics/OrthoCourseLifecycleCard";
import {
	OrthodonticsTabsContent,
	computeCephLandmarkDragUpdate,
	type OrthodonticsTabsContentProps,
} from "../components/orthodontics/OrthodonticsTabsContent";
import { createDefaultOrthoProtocolState } from "../components/orthodontics/orthodonticsCatalogData";
import { DoctorCbctPreviewCanvas } from "../components/settings/cbct/DoctorCbctPreviewCanvas";
import { CBCT_QUICK_TISSUE_PRESETS } from "../components/settings/cbct/cbctPreferencesTypes";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "styles/layers/01-tokens.css"),
	"utf8",
);
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS_RAW);

const ALL_11_THEMES = [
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

function requireTokenHex(token: string, theme: (typeof ALL_11_THEMES)[number]): string {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return entry.value;
}

const NOOP = () => undefined;

function makeBaseTabsProps(
	overrides: Partial<OrthodonticsTabsContentProps> = {},
): OrthodonticsTabsContentProps {
	return {
		activeTab: "photo_trg",
		patientId: "01a00000-0000-4000-8000-000000000107",
		patientName: "Тестов Пациент",
		doctorName: "Врач Тест",
		protocol: createDefaultOrthoProtocolState(),
		setProtocol: NOOP,
		selectedElasticSize: "3/16 Medium",
		setSelectedElasticSize: NOOP,
		handleToggleAction: NOOP,
		handleSyncUpperToLower: NOOP,
		handleAdvanceAlignerStep: NOOP,
		handleTogglePhotoSlot: NOOP,
		handleCopyText: NOOP,
		soapSummary: "",
		memoText: "",
		onOpenPhotoModal: NOOP,
		onOpenCephModal: NOOP,
		...overrides,
	};
}

function makeVolumeFixture(): CbctVoxelVolume {
	return {
		id: "vol-107",
		patientName: "Тестов Пациент",
		dimensions: { width: 320, height: 320, depth: 200 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: 0, y: 0, z: 0 },
		physicalSizeMm: { x: 80, y: 80, z: 50 },
		data: new Int16Array(16),
		rescaleSlope: 1,
		rescaleIntercept: 0,
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

describe("Batch 107: Honest ortho price/ceph template mode, darkroom CBCT preview WCAG (6G)", () => {
	it("1. OrthoCourseLifecycleCard starts with empty course price and zero hardcoded 220000", () => {
		const html = renderToStaticMarkup(
			React.createElement(OrthoCourseLifecycleCard, {
				patientId: "01a00000-0000-4000-8000-000000000107",
				plannedMonths: 18,
			}),
		);
		assert.ok(html.includes('data-testid="ortho-course-lifecycle-card"'));
		assert.equal(html.includes("220000"), false, "Course price input must not prefill phantom 220000");
		assert.equal(html.includes('value="220000"'), false);
		assert.ok(html.includes('placeholder="Укажите сумму в рублях"'));
		assert.ok(/type="number"[^>]*value=""|value=""[^>]*type="number"/.test(html));
	});

	it("2. CephCollageStudioPanel marks absent landmarks as template mode, avoids fake superposition, and guards saving", () => {
		const templateHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000107",
				snaDeg: null,
				snbDeg: null,
				anbDeg: null,
			}),
		);
		assert.ok(templateHtml.includes('data-testid="ceph-template-mode-banner"'));
		assert.ok(templateHtml.includes("Шаблонная разметка (укажите точки)"));
		assert.ok(templateHtml.includes("— (укажите точки)"));
		assert.equal(templateHtml.includes("Δ 0°"), false, "Must not fabricate S-N Δ angle in template mode");
		assert.equal(templateHtml.includes("Скрыть S-N"), false, "Superposition toggle must stay hidden without real pair");

		const guardBlocked = canPersistVerifiedCephAnalysis(true);
		assert.equal(guardBlocked.allowed, false);
		if (!guardBlocked.allowed) {
			assert.ok(guardBlocked.reasonRu.includes("шаблонная разметка"));
		}
		assert.deepEqual(canPersistVerifiedCephAnalysis(false), { allowed: true });

		// Baseline only (no follow-up study) — no template banner, no fake Δ rotation
		const baselineOnlyHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000107",
				snaDeg: 82,
				snbDeg: 80,
				anbDeg: 2,
				landmarks: {
					S: { xRatio: 0.3, yRatio: 0.3 },
					N: { xRatio: 0.7, yRatio: 0.3 },
				},
			}),
		);
		assert.equal(baselineOnlyHtml.includes("ceph-template-mode-banner"), false);
		assert.ok(baselineOnlyHtml.includes("— (нет контрольного снимка)"));
		assert.equal(baselineOnlyHtml.includes("Δ 0°"), false);

		// Real baseline + follow-up pair — computes real superposition Δ and baseline length
		const pairedHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000107",
				snaDeg: 82,
				snbDeg: 80,
				anbDeg: 2,
				landmarks: {
					S: { xRatio: 0.3, yRatio: 0.3 },
					N: { xRatio: 0.7, yRatio: 0.3 },
				},
				followUpLandmarks: {
					S: { xRatio: 0.3, yRatio: 0.3 },
					N: { xRatio: 0.7, yRatio: 0.35 },
				},
			}),
		);
		assert.equal(pairedHtml.includes("ceph-template-mode-banner"), false);
		assert.ok(pairedHtml.includes("Δ -7.13°"), `Expected real S-N rotation Δ -7.13°, got: ${pairedHtml}`);
		assert.ok(pairedHtml.includes("50 мм"), "Expected real S-N baseline length 50 мм at 0.125 мм/px");
		assert.ok(pairedHtml.includes("Скрыть S-N"));

		// Invalid ratio coordinates are rejected back into template mode
		const badCoordsHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "01a00000-0000-4000-8000-000000000107",
				landmarks: { S: { xRatio: 1.5, yRatio: -0.2 } },
			}),
		);
		assert.ok(badCoordsHtml.includes("ceph-template-mode-banner"));
	});

	it("3. OrthodonticsTabsContent marks template TRG honestly and drag updates never mix untouched template points", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(OrthodonticsTabsContent, makeBaseTabsProps()),
		);
		assert.ok(emptyHtml.includes('data-testid="ceph-template-mode-badge"'));
		assert.ok(emptyHtml.includes("Шаблонная разметка (укажите точки)"));
		assert.ok(emptyHtml.includes("Шаблонная схема боковой ТРГ"));
		assert.ok(emptyHtml.includes("ceph-template-mode-banner"));
		assert.ok(emptyHtml.includes("— / — / —"));

		const withStudyHtml = renderToStaticMarkup(
			React.createElement(
				OrthodonticsTabsContent,
				makeBaseTabsProps({
					cephStudy: {
						id: "ceph-study-1",
						patientId: "01a00000-0000-4000-8000-000000000107",
						imageUrl: "https://example.local/trg.png",
						landmarks: {
							S: { x: 248, y: 150 },
							N: { x: 544, y: 136 },
							A: { x: 564, y: 294 },
						},
						scaleMmPerPixel: 0.125,
					},
				}),
			),
		);
		assert.equal(withStudyHtml.includes("ceph-template-mode-badge"), false);
		assert.equal(withStudyHtml.includes("ceph-template-mode-banner"), false);
		assert.ok(withStudyHtml.includes("Боковая ТРГ пациента"));

		// Dragging 1 point in template mode must leave ALL angles empty (never fabricate from remaining 18 template coords)
		const singleDrag = computeCephLandmarkDragUpdate({
			hasStoredPatientLandmarks: false,
			storedPatientLandmarks: {},
			draftPatientLandmarks: {},
			landmarkId: "S",
			point: { x: 250, y: 152 },
			scaleMmPerPixel: 0.125,
		});
		assert.deepEqual(singleDrag.nextMeasuredLandmarks, { S: { x: 250, y: 152 } });
		assert.deepEqual(singleDrag.trgPatch, {});

		// Dragging S, N, and A computes ONLY SNA, leaving SNB/ANB/U1/L1/FMA absent
		const tripleDrag = computeCephLandmarkDragUpdate({
			hasStoredPatientLandmarks: false,
			storedPatientLandmarks: {},
			draftPatientLandmarks: {
				S: { x: 248, y: 150 },
				N: { x: 544, y: 136 },
			},
			landmarkId: "A",
			point: { x: 564, y: 294 },
			scaleMmPerPixel: 0.125,
		});
		assert.ok(typeof tripleDrag.trgPatch.sna === "number" && Number.isFinite(tripleDrag.trgPatch.sna));
		assert.equal(tripleDrag.trgPatch.snb, undefined);
		assert.equal(tripleDrag.trgPatch.anb, undefined);
		assert.equal(tripleDrag.trgPatch.fma, undefined);

		// Stored patient study updates cleanly from existing patient landmarks
		const storedDrag = computeCephLandmarkDragUpdate({
			hasStoredPatientLandmarks: true,
			storedPatientLandmarks: {
				S: { x: 248, y: 150 },
				N: { x: 544, y: 136 },
				A: { x: 564, y: 294 },
				B: { x: 492, y: 394 },
			},
			draftPatientLandmarks: { S: { x: 999, y: 999 } },
			landmarkId: "B",
			point: { x: 500, y: 392 },
			scaleMmPerPixel: 0.125,
		});
		assert.deepEqual(storedDrag.nextMeasuredLandmarks.S, { x: 248, y: 150 });
		assert.ok(typeof storedDrag.trgPatch.sna === "number");
		assert.ok(typeof storedDrag.trgPatch.snb === "number");
		assert.ok(typeof storedDrag.trgPatch.anb === "number");
	});

	it("4. DoctorCbctPreviewCanvas & CBCT_QUICK_TISSUE_PRESETS pass PostCSS AST & 11-theme WCAG 2.1 AA", () => {
		const root = postcss.parse(TOKENS_CSS_RAW, { from: "styles/layers/01-tokens.css" });
		const requiredPaletteTokens = new Set([
			"--palette-graphite-950",
			"--palette-graphite-900",
			"--palette-graphite-850",
			"--palette-graphite-750",
			"--palette-graphite-100",
			"--palette-graphite-200",
			"--palette-teal-200",
			"--palette-teal-300",
		]);
		const foundInRoot = new Set<string>();
		const themeOverrides: string[] = [];

		root.walkRules((rule) => {
			const sel = rule.selector.trim();
			rule.walkDecls((decl) => {
				if (!requiredPaletteTokens.has(decl.prop)) return;
				if (sel === ":root") foundInRoot.add(decl.prop);
				else if (sel.includes("data-theme")) themeOverrides.push(`${sel} -> ${decl.prop}`);
			});
		});

		assert.equal(foundInRoot.size, requiredPaletteTokens.size);
		assert.deepEqual(themeOverrides, []);

		const ref = { current: null };
		const axialHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctPreviewCanvas, {
				previewTab: "axial",
				onSelectTab: NOOP,
				volume: makeVolumeFixture(),
				isLoading: true,
				loadStatus: null,
				axialCanvasRef: ref,
				panoCanvasRef: ref,
				onAxialWheel: NOOP,
				sliceZIndex: 12,
				onSliceZChange: NOOP,
				mprThicknessMm: 0.5,
				panoThicknessMm: 6.5,
				onApplyPreset: NOOP,
			}),
		);
		const panoHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctPreviewCanvas, {
				previewTab: "pano",
				onSelectTab: NOOP,
				volume: null,
				isLoading: false,
				loadStatus: null,
				axialCanvasRef: ref,
				panoCanvasRef: ref,
				onAxialWheel: NOOP,
				sliceZIndex: 0,
				onSliceZChange: NOOP,
				mprThicknessMm: 0.5,
				panoThicknessMm: 6.5,
				onApplyPreset: NOOP,
			}),
		);

		for (const [label, html] of [
			["axial", axialHtml],
			["pano", panoHtml],
		] as const) {
			for (const banned of [
				"bg-slate-900",
				"border-slate-800",
				"border-slate-700",
				"text-slate-400",
				"text-slate-300",
				"text-teal-400",
				"text-amber-400",
				"text-cyan-400",
				"text-indigo-400",
				"text-[var(--primary-text)]",
			]) {
				assert.equal(html.includes(banned), false, `${label} must not emit legacy class "${banned}"`);
			}
			// Check every class="..." attribute: any DenteButton base paper-soft/ink-muted class must be paired with an !override darkroom class on the same element
			for (const match of html.matchAll(/class="([^"]+)"/g)) {
				const tokens = (match[1] ?? "").split(/\s+/).filter(Boolean);
				if (tokens.includes("bg-[var(--paper-soft)]")) {
					assert.fail(`${label} emitted unprefixed bg-[var(--paper-soft)] in "${match[1]}"`);
				}
				if (tokens.includes("hover:bg-[var(--paper-soft)]")) {
					const hasDarkHover = tokens.some((t) => /^hover:!bg-\[var\(--palette-graphite-\d+\)\]$/.test(t));
					assert.ok(hasDarkHover, `${label} hover:bg-[var(--paper-soft)] lacks darkroom hover:!bg override in "${match[1]}"`);
				}
				if (tokens.includes("text-[var(--ink-muted)]")) {
					const hasDarkText = tokens.some((t) => /^!text-\[var\(--palette-graphite-\d+\)\]$/.test(t));
					assert.ok(hasDarkText, `${label} text-[var(--ink-muted)] lacks darkroom !text override in "${match[1]}"`);
				}
			}
			assert.ok(html.includes("bg-[var(--palette-graphite-900)]"));
			assert.ok(html.includes("text-[var(--palette-teal-200)]"));
			assert.ok(html.includes("text-[var(--palette-graphite-200)]"));
		}
		assert.ok(axialHtml.includes("text-[var(--palette-teal-300)]"));
		assert.ok(axialHtml.includes("Загружаем срезы КЛКТ"));
		assert.ok(panoHtml.includes("Демо"));
		assert.equal(CBCT_QUICK_TISSUE_PRESETS[0]?.colorClass, "text-[var(--palette-teal-300)]");
		assert.equal(CBCT_QUICK_TISSUE_PRESETS.some((p) => /-400\b/.test(p.colorClass)), false);

		const tw300HexByClass: Readonly<Record<string, string>> = {
			"text-amber-300": "#fcd34d",
			"text-cyan-300": "#67e8f9",
			"text-indigo-300": "#a5b4fc",
		};

		for (const theme of ALL_11_THEMES) {
			const g900 = parseColor(requireTokenHex("--palette-graphite-900", theme));
			const g950 = parseColor(requireTokenHex("--palette-graphite-950", theme));
			const g750 = parseColor(requireTokenHex("--palette-graphite-750", theme));
			const g100 = parseColor(requireTokenHex("--palette-graphite-100", theme));
			const g200 = parseColor(requireTokenHex("--palette-graphite-200", theme));
			const t200 = parseColor(requireTokenHex("--palette-teal-200", theme));
			const t300 = parseColor(requireTokenHex("--palette-teal-300", theme));

			for (const [pairLabel, fg, bg] of [
				["g100 on g750 (active tab)", g100, g750],
				["g200 on g950 (inactive tab)", g200, g950],
				["g200 on g900 (labels)", g200, g900],
				["g100 on #000 (loader)", g100, parseColor("#000000")],
				["t200 on g900 (slice badge)", t200, g900],
				["t200 on #000 (overlay badge)", t200, parseColor("#000000")],
				["t300 on g900 (canon preset)", t300, g900],
			] as const) {
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${theme} ${pairLabel}: ${ratio.toFixed(2)}:1 < 4.5:1`);
			}

			for (const preset of CBCT_QUICK_TISSUE_PRESETS) {
				const fgHex =
					preset.colorClass === "text-[var(--palette-teal-300)]"
						? requireTokenHex("--palette-teal-300", theme)
						: tw300HexByClass[preset.colorClass];
				assert.ok(fgHex, `Unknown preset color class: ${preset.colorClass}`);
				const ratio = contrastRatio(parseColor(fgHex), g900);
				assert.ok(
					ratio >= 4.5,
					`${theme} preset "${preset.title}" (${fgHex}) on g900 = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}

		// Negative proofs: legacy 400-series accents on light --paper & light --ink-muted on black fail AA
		assert.ok(contrastRatio(parseColor("#2dd4bf"), parseColor("#ffffff")) < 2.0);
		assert.ok(contrastRatio(parseColor("#fbbf24"), parseColor("#ffffff")) < 2.0);
		assert.ok(contrastRatio(parseColor("#22d3ee"), parseColor("#ffffff")) < 2.0);
		const lightMuted = requireTokenHex("--ink-2", "light");
		assert.ok(contrastRatio(parseColor(lightMuted), parseColor("#000000")) < 3.0);
	});
});
