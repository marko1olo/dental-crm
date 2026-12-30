/**
 * batch292CbctGridDangerCssZero6G.test.tsx
 *
 * Verification for Batch 292 (6G):
 * 1. CbctMprViewportsGrid (volume !== null) routes dicomLoadError through SSOT
 *    sanitizeCbctLoadErrorDisplayRu (hides HTTP 500, NetworkError, stack traces,
 *    and "Файл >256 МБ HTTP 500", renders fallback for whitespace, preserves valid
 *    Russian size-limit messages including technical substrings in filenames).
 * 2. PostCSS AST scan across ALL apps/web/src/styles/**\/*.css hits 0/0 fallbacks for
 *    var(--warn-line, ...) and var(--danger, ...); migration-autopilot.css and
 *    onboardingStepDoctor.css bind bare var(--danger).
 * 3. 01-tokens.css resolves --danger across :root and all 11 live themes cleanly
 *    (valid color values, WCAG 2.1 AA >= 4.5:1 on --paper and --danger-soft).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_OBLIQUE_ROTATION,
	type CbctVoxelVolume,
} from "../components/radiology/cbctMprMath";
import { ResponseSizeLimitError } from "../components/radiology/dicomLoader/realDicomTypes";
import {
	CbctMprViewportsGrid,
	type CbctMprViewportsGridProps,
} from "../components/radiology/mpr/CbctMprViewportsGrid";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STYLES_DIR = path.join(WEB_SRC, "styles");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(STYLES_DIR, "layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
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
];

const WARN_LINE_OR_DANGER_FALLBACK_RE = /var\(\s*--(?:warn-line|danger)\s*,/i;

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkCssFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(fullPath);
		}
	}
	return out.sort();
}

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function collectFallbackHits(
	files: readonly { readonly relPath: string; readonly root: Root }[],
): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (WARN_LINE_OR_DANGER_FALLBACK_RE.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

function getDeclValue(root: Root, selector: string, prop: string): string | undefined {
	let matched: string | undefined;
	root.walkRules((rule: Rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== selector) return;
		rule.each((node) => {
			if (node.type === "decl" && node.prop.trim().toLowerCase() === prop.toLowerCase()) {
				matched = node.value.trim();
			}
		});
	});
	return matched;
}

function makePreviewVolume(): CbctVoxelVolume {
	return {
		id: "cbct-b292-preview",
		dimensions: { width: 16, height: 16, depth: 16 },
		spacingMm: { x: 0.25, y: 0.25, z: 0.25 },
		originMm: { x: -2, y: -2, z: -2 },
		physicalSizeMm: { x: 4, y: 4, z: 4 },
		data: new Int16Array(16 * 16 * 16).fill(-1000),
		minHU: -1000,
		maxHU: -1000,
		isProgressivePreview: true,
		isDisposed: false,
	};
}

function makeGridProps(dicomLoadError: string | null): CbctMprViewportsGridProps {
	const dummyRef = { current: null };
	return {
		isSidebarOpen: false,
		mobileActiveTab: "axial",
		volume: makePreviewVolume(),
		dicomLoadingStatus: null,
		dicomProgress: 0,
		dicomLoadError,
		onRetryDicomLoad: () => {},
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
}

describe("Batch 292: CbctMprViewportsGrid error sanitization & styles/ --danger/--warn-line 0/0 (6G)", () => {
	it("1. CbctMprViewportsGrid with volume !== null sanitizes raw HTTP 500, 'Файл >256 МБ HTTP 500', NetworkError, and stack traces", () => {
		const httpHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps("HTTP 500 при загрузке среза 190")),
		);
		assert.ok(httpHtml.includes('data-testid="cbct-progressive-load-error-bar"'));
		assert.ok(httpHtml.includes('data-testid="cbct-progressive-load-retry-btn"'));
		assert.equal(httpHtml.includes("HTTP 500"), false);
		assert.ok(httpHtml.includes("Не удалось открыть файл исследования."));

		const mixedLimitHttpHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps("Файл >256 МБ HTTP 500")),
		);
		assert.ok(mixedLimitHttpHtml.includes('data-testid="cbct-progressive-load-error-bar"'));
		assert.equal(mixedLimitHttpHtml.includes("HTTP 500"), false);
		assert.ok(mixedLimitHttpHtml.includes("Не удалось открыть файл исследования."));

		const stackHtml = renderToStaticMarkup(
			React.createElement(
				CbctMprViewportsGrid,
				makeGridProps("NetworkError when fetching slice\n    at fetchSlice (loader.ts:12:4)"),
			),
		);
		assert.equal(stackHtml.includes("NetworkError"), false);
		assert.equal(stackHtml.includes("at fetchSlice"), false);
		assert.equal(stackHtml.includes("loader.ts"), false);

		const whitespaceHtml = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps("   ")),
		);
		assert.ok(whitespaceHtml.includes('data-testid="cbct-progressive-load-error-bar"'));
		assert.ok(whitespaceHtml.includes("Не удалось открыть файл исследования."));
	});

	it("2. CbctMprViewportsGrid preserves valid Russian size-limit messages including technical substrings in filename", () => {
		const sizeLimitErr = new ResponseSizeLimitError(
			"Файл «HTTP 500.dcm» превышает лимит 256 МБ (300 МБ). Выберите серию из отдельных срезов.",
		);
		const html = renderToStaticMarkup(
			React.createElement(CbctMprViewportsGrid, makeGridProps(sizeLimitErr.message)),
		);
		assert.ok(html.includes('data-testid="cbct-progressive-load-error-bar"'));
		assert.ok(html.includes("256 МБ"));
		assert.ok(html.includes("300 МБ"));
		assert.equal(html.includes("Пропала связь с сервером"), false);
		assert.equal(html.includes("Не удалось открыть файл исследования."), false);
	});

	it("3. All apps/web/src/styles/**/*.css files have 0/0 var(--warn-line|danger, ...) fallbacks", () => {
		const allStyles = walkCssFiles(STYLES_DIR).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allStyles.length >= 200, `Expected >=200 styles CSS files, got ${allStyles.length}`);
		assert.deepEqual(collectFallbackHits(allStyles), []);

		const migrationRoot = parseCss("styles/modules/migration-autopilot.css");
		assert.equal(
			getDeclValue(migrationRoot, ".migration-triage-item.status-blocked", "border-left-color"),
			"var(--danger)",
		);
		const doctorStepRoot = parseCss("styles/onboardingStyles/onboardingStepDoctor.css");
		assert.equal(getDeclValue(doctorStepRoot, ".req-star", "color"), "var(--danger)");

		// Synthetic negative AST guard
		const injected = [
			{
				relPath: "bad.css",
				root: postcss.parse(
					".a { border-left-color: var(--danger, #dc2626); } .b { border-color: var(--warn-line, #d97706); }",
				),
			},
		];
		assert.equal(collectFallbackHits(injected).length, 2);
		const clean = [
			{
				relPath: "good.css",
				root: postcss.parse(".a { border-left-color: var(--danger); } .b { color: var(--warn-line); }"),
			},
		];
		assert.equal(collectFallbackHits(clean).length, 0);
	});

	it("4. 01-tokens.css resolves --danger cleanly across :root and all 11 live themes with WCAG AA >= 4.5:1", () => {
		const rootDanger = resolveToken(PARSED_TOKENS, "--danger", null);
		assert.ok(rootDanger && rootDanger.value.trim().length > 0, "Missing --danger on :root");
		parseColor(rootDanger.value);

		for (const theme of ALL_11_THEMES) {
			const danger = resolveToken(PARSED_TOKENS, "--danger", theme);
			assert.ok(danger && danger.value.trim().length > 0, `Missing --danger in theme ${theme}`);
			parseColor(danger.value);

			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--danger", "--paper"],
					["--danger", "--danger-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} --danger WCAG AA failed: ${fails.join("; ")}`);
		}
	});
});
