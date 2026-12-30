/**
 * batch172A2hsLightModeWaAndNeon6G.test.tsx
 *
 * Behavioral SSR + PostCSS AST + Canvas 2D + WCAG 2.1 AA verification for Batch 172:
 * 1. A2hsPromptModal (iOS + Android branches): zero `text-white` or dark-only icon colors
 *    over `--paper-soft`, proper `--primary-fg` on `.a2hs-app-badge`, proper Russian orthography
 *    ("офлайн", nested quotes), and 11-theme WCAG 2.1 AA contrast on `pwaModal.css`.
 * 2. cabinetCareWhatsApp.css: replaces acid `#25d366`/`#20ba59` (`1.97:1`/`2.50:1` with `#fff`)
 *    with `#15803d`/`#166534` (`>= 4.5:1` AA on default and hover).
 * 3. Residual 3 non-CSS `#2dd4bf` files:
 *    - IntraoralScan3DViewerModal (legacy iframe tooth badge uses `--teal-soft`/`--teal-text`/`--teal-ring`)
 *    - TmjAxialGuideCard (active cutline & crosshair dot use `var(--palette-teal-300)` on `bg-black`)
 *    - drawEndoCanalMeasurement (Canvas 2D orifice dot uses `#5eead4`, WCAG 1.4.11 >=3:1 on mid-gray bone)
 * 4. Negative proofs verifying pre-Batch172 defects fail WCAG contrast checks.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { A2hsPromptModal } from "../pwa/A2hsPromptModal";
import { IntraoralScan3DViewerModal } from "../components/radiology/IntraoralScan3DViewerModal";
import { drawEndoCanalMeasurement } from "../components/radiology/endoCanal/endoCanalRenderer";
import { TmjAxialGuideCard } from "../components/radiology/mpr/workspaces/tmj/TmjAxialGuideCard";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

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

function parseCssFile(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function findRule(root: Root, selector: string): Rule {
	const target = selector.replace(/\s+/g, " ").trim();
	let found: Rule | null = null;
	root.walkRules((rule) => {
		if (found !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			found = rule;
		}
	});
	assert.ok(found, `Expected rule "${selector}"`);
	return found;
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function makeMinimalCbctVolume(): CbctVoxelVolume {
	const w = 8;
	const h = 8;
	const d = 8;
	return {
		id: "tmj-b172-test",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: 1, y: 1, z: 1 },
		originMm: { x: -4, y: -4, z: -4 },
		physicalSizeMm: { x: 8, y: 8, z: 8 },
		data: new Int16Array(w * h * d).fill(200),
		minHU: -1000,
		maxHU: 1000,
		isCalibrated: true,
		isDisposed: false,
	};
}

describe("Batch 172: A2HS Light Mode, WhatsApp AA, and residual #2dd4bf elimination", () => {
	it("1. A2hsPromptModal renders iOS and Android branches without text-white or dark-only icon colors on --paper-soft", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(A2hsPromptModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, "");

		const iosHtml = renderToStaticMarkup(
			React.createElement(A2hsPromptModal, { isOpen: true, isIos: true, onClose: () => {} }),
		);
		const androidHtml = renderToStaticMarkup(
			React.createElement(A2hsPromptModal, { isOpen: true, isIos: false, onClose: () => {} }),
		);

		assert.equal(iosHtml.includes('data-testid="a2hs-ios-instructions"'), true);
		assert.equal(iosHtml.includes('data-testid="a2hs-install-btn"'), false);
		assert.equal(androidHtml.includes('data-testid="a2hs-install-btn"'), true);
		assert.equal(androidHtml.includes('data-testid="a2hs-ios-instructions"'), false);

		for (const [label, html] of [
			["iOS", iosHtml],
			["Android", androidHtml],
		] as const) {
			assert.equal(html.includes("text-white"), false, `${label}: text-white must not appear`);
			assert.equal(html.includes("text-emerald-400"), false, `${label}: dark-only emerald-400`);
			assert.equal(html.includes("text-cyan-400"), false, `${label}: dark-only cyan-400`);
			assert.equal(html.includes("text-amber-400"), false, `${label}: dark-only amber-400`);
			assert.equal(html.includes("text-sky-400"), false, `${label}: dark-only sky-400`);
			assert.equal(html.includes("text-[var(--primary-fg)]"), true, `${label}: badge icon must use --primary-fg`);
			assert.equal(html.includes("офлайн"), true, `${label}: expected Russian spelling 'офлайн'`);
			assert.equal(html.includes("оффлайн"), false, `${label}: misspelled 'оффлайн'`);
			assert.equal(html.includes("1 клик"), false, `${label}: forbidden dev copy`);
			assert.equal(html.includes("..."), false, `${label}: forbidden ellipsis`);
		}

		assert.equal(iosHtml.includes("text-[var(--ink)]"), true, "iOS heading must use --ink");
		assert.equal(iosHtml.includes("text-[var(--warn-fg)]"), true, "iOS Sparkles icon must use --warn-fg");
		assert.equal(iosHtml.includes("text-[var(--info-fg)]"), true, "iOS action icons must use --info-fg");
		assert.equal(iosHtml.includes("«Домой»»"), false, "Double nested guillemets must be replaced");
		assert.equal(iosHtml.includes("«На экран „Домой“»"), true, "Expected proper nested Russian quotes");
	});

	it("2. pwaModal.css binds semantic tokens that pass WCAG 2.1 AA across all 11 themes", () => {
		const root = parseCssFile("pwa/pwaModal.css");
		const card = getDeclMap(findRule(root, ".a2hs-modal-card"));
		assert.equal(card.get("max-height"), "88dvh");
		assert.equal(card.get("overflow-y"), "auto");

		const perkIcon = getDeclMap(findRule(root, ".a2hs-perk-icon-wrap"));
		assert.equal(perkIcon.get("background"), "var(--teal-soft)");
		assert.equal(perkIcon.get("color"), "var(--teal-text)");

		const iosSteps = getDeclMap(findRule(root, ".a2hs-ios-steps"));
		assert.equal(iosSteps.get("background"), "var(--paper-soft)");

		for (const sel of [".a2hs-app-badge", ".a2hs-step-num", ".a2hs-install-btn"]) {
			const decls = getDeclMap(findRule(root, sel));
			assert.equal(decls.get("background"), "var(--primary)", `${sel} background`);
			assert.equal(decls.get("color"), "var(--primary-fg)", `${sel} color`);
		}

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(
				...collectWcagFailures(
					PARSED_TOKENS,
					theme,
					[
						["--primary-fg", "--primary"],
						["--teal-text", "--teal-soft"],
						["--ink", "--paper-soft"],
						["--ink-muted", "--paper-soft"],
						["--warn-fg", "--paper-soft"],
						["--info-fg", "--paper-soft"],
					],
					["--paper", "--paper-strong"],
				),
			);
		}
		assert.deepEqual(failures, [], `A2HS WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("3. cabinetCareWhatsApp.css replaces neon #25d366/#20ba59 with AA forest green (>=4.5:1)", () => {
		const root = parseCssFile("components/portal/patientCabinet/cabinetStyles/cabinetCareWhatsApp.css");
		root.walkDecls((decl) => {
			assert.equal(/#25d366|#20ba59/i.test(decl.value), false, `Neon WA hex left: ${decl.prop}: ${decl.value}`);
		});

		const base = getDeclMap(findRule(root, ".pc-whatsapp-btn"));
		const hover = getDeclMap(findRule(root, ".pc-whatsapp-btn:hover"));
		const fg = parseColor(base.get("color") ?? "");
		const bg = parseColor(base.get("background") ?? "");
		const hoverBg = parseColor(hover.get("background") ?? "");

		assert.ok(contrastRatio(fg, bg) >= 4.5, `WA button contrast < 4.5:1: ${contrastRatio(fg, bg).toFixed(2)}`);
		assert.ok(contrastRatio(fg, hoverBg) >= 4.5, `WA hover contrast < 4.5:1: ${contrastRatio(fg, hoverBg).toFixed(2)}`);
	});

	it("4. All 3 residual non-CSS radiology files emit zero #2dd4bf and preserve darkroom/light-mode contrast", () => {
		// (a) IntraoralScan3DViewerModal legacy iframe header tooth badge
		const legacyModalHtml = renderToStaticMarkup(
			React.createElement(IntraoralScan3DViewerModal, {
				isOpen: true,
				onClose: () => {},
				useLegacyIframe: true,
				patientName: "Тестовый Пациент",
				toothCode: 16,
			}),
		);
		assert.equal(legacyModalHtml.includes("#2dd4bf"), false, "Legacy 3D modal must not emit #2dd4bf");
		assert.equal(legacyModalHtml.includes("var(--teal-text)"), true, "Tooth badge must use var(--teal-text)");
		assert.equal(legacyModalHtml.includes("var(--teal-soft)"), true, "Tooth badge must use var(--teal-soft)");
		assert.equal(legacyModalHtml.includes("var(--teal-ring)"), true, "Tooth badge must use var(--teal-ring)");

		// (b) TmjAxialGuideCard active cutline & center dot on bg-black
		const tmjHtml = renderToStaticMarkup(
			React.createElement(TmjAxialGuideCard, {
				volume: makeMinimalCbctVolume(),
				side: "right",
				seedMm: { x: 0, y: 0, z: 0 },
				axisYawDeg: 0,
				sliceStepMm: 2,
				activeSliceIndex: 4,
				windowWidth: 2600,
				windowLevel: 720,
				minZMm: -4,
				maxZMm: 4,
				onPickPoint: () => {},
				onChangeYawDeg: () => {},
				onSelectSliceIndex: () => {},
				onFocusSide: () => {},
			}),
		);
		assert.equal(tmjHtml.includes("#2dd4bf"), false, "TmjAxialGuideCard must not emit #2dd4bf");
		assert.equal(
			tmjHtml.includes('stroke="var(--palette-teal-300)"'),
			true,
			"Active TMJ cutline must use var(--palette-teal-300)",
		);
		assert.equal(
			tmjHtml.includes('fill="var(--palette-teal-300)"'),
			true,
			"TMJ center dot must use var(--palette-teal-300)",
		);

		// (c) endoCanalRenderer Canvas 2D orifice dot (#5eead4 == --palette-teal-300)
		const recordedFills: string[] = [];
		const recordedFillTexts: string[] = [];
		const recordedStrokes: string[] = [];
		const mockCtxState = {
			fillStyle: "",
			strokeStyle: "",
			lineWidth: 1,
			font: "",
			textAlign: "",
			textBaseline: "",
		};
		const mockCtx: Pick<
			CanvasRenderingContext2D,
			| "save"
			| "restore"
			| "beginPath"
			| "moveTo"
			| "lineTo"
			| "stroke"
			| "fill"
			| "arc"
			| "rect"
			| "roundRect"
			| "fillText"
			| "measureText"
			| "fillStyle"
			| "strokeStyle"
			| "lineWidth"
			| "font"
			| "textAlign"
			| "textBaseline"
		> = {
			get fillStyle() {
				return mockCtxState.fillStyle;
			},
			set fillStyle(val: string | CanvasGradient | CanvasPattern) {
				mockCtxState.fillStyle = typeof val === "string" ? val : "";
			},
			get strokeStyle() {
				return mockCtxState.strokeStyle;
			},
			set strokeStyle(val: string | CanvasGradient | CanvasPattern) {
				mockCtxState.strokeStyle = typeof val === "string" ? val : "";
			},
			get lineWidth() {
				return mockCtxState.lineWidth;
			},
			set lineWidth(val: number) {
				mockCtxState.lineWidth = val;
			},
			get font() {
				return mockCtxState.font;
			},
			set font(val: string) {
				mockCtxState.font = val;
			},
			get textAlign() {
				return mockCtxState.textAlign as CanvasTextAlign;
			},
			set textAlign(val: CanvasTextAlign) {
				mockCtxState.textAlign = val;
			},
			get textBaseline() {
				return mockCtxState.textBaseline as CanvasTextBaseline;
			},
			set textBaseline(val: CanvasTextBaseline) {
				mockCtxState.textBaseline = val;
			},
			save: () => {},
			restore: () => {},
			beginPath: () => {},
			moveTo: () => {},
			lineTo: () => {},
			arc: () => {},
			rect: () => {},
			roundRect: () => {},
			fillText: () => recordedFillTexts.push(mockCtxState.fillStyle),
			measureText: (text: string) => ({ width: text.length * 8 }) as TextMetrics,
			fill: () => recordedFills.push(mockCtxState.fillStyle),
			stroke: () => recordedStrokes.push(mockCtxState.strokeStyle),
		};

		drawEndoCanalMeasurement(mockCtx as CanvasRenderingContext2D, {
			id: "canal-b172",
			orificePx: { x: 40, y: 40 },
			apexPx: { x: 90, y: 150 },
			inflectionPx: { x: 60, y: 100 },
			lengthMm: 20.5,
			schneiderAngleDeg: 14,
			curvatureGradeRu: "Средний изгиб",
			isSelected: true,
		});

		const paletteTeal300 = resolveToken(PARSED_TOKENS, "--palette-teal-300", "light");
		assert.ok(paletteTeal300, "Missing --palette-teal-300 in 01-tokens.css");
		assert.equal(recordedFills.includes("#2dd4bf"), false, "Canvas fill must not emit #2dd4bf");
		assert.equal(recordedFillTexts.includes("#2dd4bf"), false, "Canvas fillText must not emit #2dd4bf");
		assert.equal(recordedStrokes.includes("#2dd4bf"), false, "Canvas stroke must not emit #2dd4bf");
		assert.equal(recordedFills.includes(paletteTeal300.value), true, "Orifice dot must use #5eead4");
		assert.equal(recordedFillTexts.includes(paletteTeal300.value), true, "Badge text must use #5eead4");

		const teal300Rgba = parseColor(paletteTeal300.value);
		assert.ok(contrastRatio(teal300Rgba, parseColor("#000000")) >= 14.0);
		assert.ok(contrastRatio(teal300Rgba, parseColor("#707070")) >= 3.0);
		assert.ok(contrastRatio(teal300Rgba, parseColor("#134e4a")) >= 6.0);
	});

	it("5. Negative proofs confirm every pre-Batch172 defect fails WCAG contrast", () => {
		const lightPaperSoft = parseColor(resolveToken(PARSED_TOKENS, "--paper-soft", "light")?.value ?? "");
		const lightPaper = parseColor(resolveToken(PARSED_TOKENS, "--paper", "light")?.value ?? "");

		// Pre-fix A2HS iOS heading: white text on light --paper-soft
		assert.ok(contrastRatio(parseColor("#ffffff"), lightPaperSoft) < 1.1);
		// Pre-fix A2HS perk icon: #38bdf8 on rgba(14,165,233,0.15) over light --paper-soft
		assert.ok(
			contrastRatio(parseColor("#38bdf8"), alphaOver([14, 165, 233, 0.15], lightPaperSoft)) < 2.5,
		);
		// Pre-fix WhatsApp button: white on #25d366 and #20ba59
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#25d366")) < 2.1);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#20ba59")) < 2.6);
		// Pre-fix IntraoralScan3DViewerModal tooth badge in Light Mode
		assert.ok(
			contrastRatio(parseColor("#2dd4bf"), alphaOver([13, 148, 136, 0.15], lightPaper)) < 2.0,
		);
		// Pre-fix endoCanalRenderer orifice dot #2dd4bf on #707070 mid-gray bone fails WCAG 1.4.11 (3:1)
		assert.ok(contrastRatio(parseColor("#2dd4bf"), parseColor("#707070")) < 3.0);
	});
});
