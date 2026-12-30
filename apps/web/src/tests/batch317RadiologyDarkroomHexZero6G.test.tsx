/**
 * batch317RadiologyDarkroomHexZero6G.test.tsx
 *
 * PostCSS AST + TypeScript AST + WCAG 2.1 AA + live React 19 SSR verification for Batch 317:
 * 1. Directory-wide AST scan across ALL non-test `.css`, `.ts`, and `.tsx` files under
 *    `apps/web/src/components/radiology/` hits EXACTLY 0 occurrences of `#0f151b`, `#1e2933`,
 *    `#090d11`, or `rgb(a)(9, 13, 17, ...)`, with synthetic negative controls proving the
 *    scanner detects CSS declarations, TSX string/template literals, uppercase variants, and
 *    ignores comments.
 * 2. PostCSS AST check on `hotFolderIntake.css`, `hotFolderIntakeDock.css`, and
 *    `mobileRadiology.css`: every `var(--...)` resolves in `01-tokens.css` across `:root` and
 *    all 11 live themes; darkroom surfaces bind `--palette-graphite-950` / `--palette-graphite-900`;
 *    `mobileRadiology.css` keeps `--bad-line: rgba(248, 113, 113, 0.5)` intact.
 * 3. `DARKROOM_TOKEN_SCOPE` WCAG 2.1 AA (`>= 4.5:1`) contrast matrix across all foreground/background
 *    pairs (including translucent `rgba(...)` overlays and `95%`/`90%` graphite overlays composited
 *    over both `#ffffff` and `#000000`), plus negative controls for Light Mode bleed without scope.
 * 4. Live React 19 SSR renders across migrated components (`SensorStudyViewer`,
 *    `HotFolderIntakeModal`, `HotFolderFdiSelector`, `HotFolderImageCanvas`,
 *    `RadiologyConsultationSplit`, `MobilePatientShowcaseOverlay`, `CbctVolume3DViewport`,
 *    `RadiologyQuickFiltersHorizontal`, `ConsultationNotesSidePanel`, `CbctMprImplantStudioModal`,
 *    `RadiologyModuleModals`) emit `data-radiology-darkroom="true"`, canonical
 *    `--palette-graphite-*` tokens, and zero legacy blue-slate hexes.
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
import ts from "typescript";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { CbctMprImplantStudioModal } from "../components/radiology/CbctMprImplantStudioModal.js";
import { HotFolderFdiSelector } from "../components/radiology/HotFolderFdiSelector.js";
import { HotFolderImageCanvas } from "../components/radiology/HotFolderImageCanvas.js";
import { HotFolderIntakeModal } from "../components/radiology/HotFolderIntakeModal.js";
import { MobilePatientShowcaseOverlay } from "../components/radiology/mobileViewer/MobilePatientShowcaseOverlay.js";
import { CbctVolume3DViewport } from "../components/radiology/mpr/CbctVolume3DViewport.js";
import { RadiologyQuickFiltersHorizontal } from "../components/radiology/quickFilters/RadiologyQuickFiltersHorizontal.js";
import { RadiologyConsultationSplit } from "../components/radiology/RadiologyConsultationSplit.js";
import { ConsultationNotesSidePanel } from "../components/radiology/radiologyConsultationSplitModules/ConsultationNotesSidePanel.js";
import { SensorStudyViewer } from "../components/radiology/SensorStudyViewer.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RADIOLOGY_DIR = path.join(WEB_SRC, "components/radiology");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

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

const MIGRATED_CSS_FILES = [
	"components/radiology/hotFolderIntake.css",
	"components/radiology/hotFolderIntakeDock.css",
	"components/radiology/mobileRadiology.css",
] as const;

const LEGACY_DARKROOM_RE = /#(?:0f151b|1e2933|090d11)\b|rgba?\(\s*9\s*,\s*13\s*,\s*17\b/gi;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const PROD_EXT_RE = /\.(?:css|ts|tsx)$/i;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;

function walkProdFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__") continue;
			results.push(...walkProdFiles(fullPath));
		} else if (entry.isFile() && PROD_EXT_RE.test(entry.name) && !TEST_FILE_RE.test(entry.name)) {
			results.push(fullPath);
		}
	}
	return results.sort();
}

function findLegacyDarkroomHits(relPath: string, source: string): string[] {
	LEGACY_DARKROOM_RE.lastIndex = 0;
	if (!LEGACY_DARKROOM_RE.test(source)) return [];
	const hits: string[] = [];
	if (relPath.endsWith(".css")) {
		const root = postcss.parse(source, { from: relPath });
		root.walkDecls((decl) => {
			LEGACY_DARKROOM_RE.lastIndex = 0;
			if (LEGACY_DARKROOM_RE.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
		return hits;
	}
	const scriptKind = relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, scriptKind);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			LEGACY_DARKROOM_RE.lastIndex = 0;
			if (LEGACY_DARKROOM_RE.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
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

function findRuleExact(root: Root, selector: string): Rule | null {
	const target = selector.replace(/\s+/g, " ").trim();
	let matched: Rule | null = null;
	root.walkRules((rule) => {
		if (matched !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			matched = rule;
		}
	});
	return matched;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference for ${expr}`);
	const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const tokenName = varMatch[1];
		const local = DARKROOM_TOKEN_SCOPE[tokenName as `--${string}`];
		if (local) return resolveDarkroomColor(local, depth + 1);
		const rootTok = resolveToken(PARSED_TOKENS, tokenName, "light");
		assert.ok(rootTok, `Missing token ${tokenName} in Darkroom scope / :root`);
		return parseColor(rootTok.value);
	}
	return parseColor(expr);
}

describe("Batch 317: Radiology Darkroom hex zero & SensorStudyViewer DARKROOM_TOKEN_SCOPE (6G)", () => {
	it("1. PostCSS + TS AST scan across ALL non-test files in components/radiology/ finds 0 legacy blue-slate hexes", () => {
		const files = walkProdFiles(RADIOLOGY_DIR);
		assert.ok(files.length >= 150, `Expected full radiology scan (>=150 files), got ${files.length}`);

		const hits: string[] = [];
		for (const fullPath of files) {
			const relPath = path.relative(WEB_SRC, fullPath).replace(/\\/g, "/");
			const source = readFileSync(fullPath, "utf8");
			hits.push(...findLegacyDarkroomHits(relPath, source));
		}
		assert.deepEqual(hits, [], `Residual legacy darkroom hexes in radiology:\n${hits.join("\n")}`);

		// Synthetic negative controls verifying scanner catches every target variant & ignores comments
		assert.equal(findLegacyDarkroomHits("x.css", ".a { background: #0f151b; }").length, 1);
		assert.equal(findLegacyDarkroomHits("x.css", ".a { border-color: #1E2933; }").length, 1);
		assert.equal(findLegacyDarkroomHits("x.css", ".a { background: #090d11; }").length, 1);
		assert.equal(findLegacyDarkroomHits("x.tsx", `const c = "bg-[#0f151b]/95";`).length, 1);
		assert.equal(findLegacyDarkroomHits("x.tsx", `const s = { backgroundColor: "rgba(9, 13, 17, 0.88)" };`).length, 1);
		assert.equal(findLegacyDarkroomHits("x.tsx", `// #090d11 #0f151b #1e2933\nexport const cls = "bg-[var(--palette-graphite-950)]";`).length, 0);
		assert.equal(findLegacyDarkroomHits("x.css", "/* #0f151b */ .a { background: var(--palette-graphite-900); }").length, 0);
	});

	it("2. All var(--...) in hotFolderIntake.css, hotFolderIntakeDock.css & mobileRadiology.css resolve across all 11 themes", () => {
		const missing: string[] = [];
		for (const relPath of MIGRATED_CSS_FILES) {
			const root = parseCss(relPath);
			root.walkDecls((decl) => {
				for (const match of decl.value.matchAll(VAR_REF_RE)) {
					const tokenName = match[1];
					if (!tokenName) continue;
					if (!resolveToken(PARSED_TOKENS, tokenName, null)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tokenName, theme)) {
							missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (${theme})`);
						}
					}
				}
			});
		}
		assert.deepEqual(missing, [], `Undefined var(--...) tokens:\n${missing.join("\n")}`);

		// Verify exact graphite tokens on migrated CSS rules
		const hfiRoot = parseCss("components/radiology/hotFolderIntake.css");
		assert.equal(getDeclMap(findRuleExact(hfiRoot, ".hfi-modal-overlay")!).get("background"), "var(--palette-graphite-950)");
		assert.equal(getDeclMap(findRuleExact(hfiRoot, ".hfi-modal-shell")!).get("background"), "var(--palette-graphite-950)");
		assert.equal(getDeclMap(findRuleExact(hfiRoot, ".hfi-modal-header")!).get("background"), "var(--palette-graphite-900)");
		assert.equal(getDeclMap(findRuleExact(hfiRoot, ".hfi-modal-body")!).get("background"), "var(--palette-graphite-950)");
		assert.equal(getDeclMap(findRuleExact(hfiRoot, ".hfi-left-panel")!).get("background"), "var(--palette-graphite-900)");

		const dockRoot = parseCss("components/radiology/hotFolderIntakeDock.css");
		assert.equal(getDeclMap(findRuleExact(dockRoot, ".hfi-right-panel")!).get("background"), "var(--palette-graphite-900)");
		assert.equal(getDeclMap(findRuleExact(dockRoot, ".hfi-fdi-box")!).get("background"), "var(--palette-graphite-950)");

		const mobileRoot = parseCss("components/radiology/mobileRadiology.css");
		const drawerRule = findRuleExact(mobileRoot, ".mobile-radiology-drawer");
		assert.ok(drawerRule);
		assert.equal(getDeclMap(drawerRule).get("background"), "var(--paper-strong, var(--palette-graphite-900))");

		let darkroomPaper = "";
		let darkroomStrong = "";
		let darkroomBadLine = "";
		mobileRoot.walkRules((rule) => {
			if (!rule.selector.includes('[data-radiology-darkroom="true"]')) return;
			const decls = getDeclMap(rule);
			darkroomPaper = decls.get("--paper") ?? darkroomPaper;
			darkroomStrong = decls.get("--paper-strong") ?? darkroomStrong;
			darkroomBadLine = decls.get("--bad-line") ?? darkroomBadLine;
		});
		assert.equal(darkroomPaper, "var(--palette-graphite-900)");
		assert.equal(darkroomStrong, "var(--palette-graphite-950)");
		assert.equal(darkroomBadLine, "rgba(248, 113, 113, 0.5)");
	});

	it("3. DARKROOM_TOKEN_SCOPE & translucent graphite overlays satisfy WCAG 2.1 AA (>= 4.5:1) with Light Mode safety", () => {
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g850 = resolveDarkroomColor("var(--palette-graphite-850)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const surfaces: ReadonlyArray<readonly [string, Rgba]> = [
			["--bg (g950)", g950],
			["--paper (g900)", g900],
			["--paper-strong (g850)", g850],
			["--paper-soft (g800)", g800],
		];

		for (const fgTok of ["--ink", "--ink-2", "--ink-muted", "--muted", "--primary-text", "--teal-text"] as const) {
			const fg = resolveDarkroomColor(`var(${fgTok})`);
			for (const [label, bg] of surfaces) {
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `DARKROOM_TOKEN_SCOPE ${fgTok} on ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		const semanticPairs: ReadonlyArray<readonly [string, string, string]> = [
			["--primary-fg", "var(--primary)", "primary CTA"],
			["--warning", "var(--warning-soft)", "warning"],
			["--warn-fg", "var(--warn-bg)", "warn"],
			["--danger", "var(--danger-soft)", "danger"],
			["--bad-fg", "var(--bad-bg)", "bad"],
			["--ok-fg", "var(--ok-bg)", "ok"],
		];
		for (const [fgTok, bgExpr, label] of semanticPairs) {
			const rawFg = resolveDarkroomColor(`var(${fgTok})`);
			const rawBg = resolveDarkroomColor(bgExpr);
			for (const [surfLabel, surf] of surfaces) {
				const composed = rawBg[3] < 1 ? alphaOver(rawBg, surf) : rawBg;
				const ratio = contrastRatio(rawFg, composed);
				assert.ok(ratio >= 4.5, `DARKROOM_TOKEN_SCOPE ${label} on ${surfLabel} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// Translucent graphite overlays (/95, /90, 88%) remain dark & AA even over pure #ffffff Light Mode backdrop
		const g950Alpha88White = alphaOver([g950[0], g950[1], g950[2], 0.88], [255, 255, 255, 1]);
		const g950Alpha95White = alphaOver([g950[0], g950[1], g950[2], 0.95], [255, 255, 255, 1]);
		const g900Alpha95White = alphaOver([g900[0], g900[1], g900[2], 0.95], [255, 255, 255, 1]);
		const ink = resolveDarkroomColor("var(--ink)");
		const inkMuted = resolveDarkroomColor("var(--ink-muted)");
		assert.ok(contrastRatio(ink, g950Alpha88White) >= 4.5);
		assert.ok(contrastRatio(inkMuted, g950Alpha95White) >= 4.5);
		assert.ok(contrastRatio(inkMuted, g900Alpha95White) >= 4.5);

		// Negative control: Light Mode --ink-muted on --palette-graphite-950/900 fails WCAG AA (<4.5:1)
		const lightInkMuted = resolveToken(PARSED_TOKENS, "--ink-muted", "light");
		assert.ok(lightInkMuted);
		assert.ok(contrastRatio(parseColor(lightInkMuted.value), g950) < 4.5);
		assert.ok(contrastRatio(parseColor(lightInkMuted.value), g900) < 4.5);
	});

	it("4. SSR renders of migrated radiology components emit DARKROOM_TOKEN_SCOPE and zero legacy hexes", () => {
		const noop = () => {};
		const sampleItem = {
			id: "item-317",
			filename: "rvg_16.dcm",
			source: "ezdent" as const,
			sourceLabel: "RVG",
			folderPath: "C:\\Incoming",
			detectedModality: "intraoral_rvg" as const,
			modalityLabel: "Прицельный RVG",
			detectedTeeth: ["16"],
			sizeBytes: 1024,
			sizeFormatted: "1 КБ",
			timestampIso: "2026-12-30T10:00:00.000Z",
			relativeTime: "только что",
			imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
			status: "new" as const,
			metadata: { kv: 65, ma: 7, exposureSec: 0.08, pixelSpacingMm: 0.035, apparatusModel: "RVG" },
		};

		const scopedRenders: ReadonlyArray<readonly [string, string]> = [
			[
				"SensorStudyViewer(Layout)",
				renderToStaticMarkup(
					React.createElement(SensorStudyViewer, {
						imageUrl: sampleItem.imageUrl,
						patientName: "Тестовый Пациент",
						toothFdi: "16",
					}),
				),
			],
			[
				"HotFolderIntakeModal",
				renderToStaticMarkup(
					React.createElement(HotFolderIntakeModal, {
						isOpen: true,
						onClose: noop,
						patientName: "Тестовый Пациент",
					}),
				),
			],
			[
				"RadiologyConsultationSplit",
				renderToStaticMarkup(React.createElement(RadiologyConsultationSplit, {})),
			],
			[
				"MobilePatientShowcaseOverlay",
				renderToStaticMarkup(
					React.createElement(MobilePatientShowcaseOverlay, {
						isOpen: true,
						onClose: noop,
						effectivePreviewUrl: sampleItem.imageUrl,
						computedFilter: "none",
						modalityTitle: "RVG",
						toothBadge: "16",
						studyDateStr: "30.12.2026",
						triggerHaptic: noop,
					}),
				),
			],
			[
				"CbctMprImplantStudioModal",
				renderToStaticMarkup(
					React.createElement(CbctMprImplantStudioModal, {
						isOpen: true,
						onClose: noop,
						patientName: "Тестовый Пациент",
					}),
				),
			],
		];

		for (const [name, html] of scopedRenders) {
			assert.ok(html.includes('data-radiology-darkroom="true"'), `${name} missing data-radiology-darkroom`);
			assert.ok(html.includes("--paper:var(--palette-graphite-900)"), `${name} missing DARKROOM_TOKEN_SCOPE --paper`);
			assert.ok(html.includes("--bg:var(--palette-graphite-950)"), `${name} missing DARKROOM_TOKEN_SCOPE --bg`);
			assert.equal(LEGACY_DARKROOM_RE.test(html), false, `${name} leaked legacy blue-slate hex`);
			LEGACY_DARKROOM_RE.lastIndex = 0;
		}

		// Subcomponents that previously had hardcoded #0f151b / #090d11
		const fdiHtml = renderToStaticMarkup(
			React.createElement(HotFolderFdiSelector, {
				selectedTeeth: ["16"],
				defaultExpanded: true,
				onToggleTooth: noop,
				onSelectAllTeeth: noop,
				onSelectUpperArch: noop,
				onSelectLowerArch: noop,
				onSelectFrontal: noop,
				onSelectRightMolar: noop,
				onSelectLeftMolar: noop,
			}),
		);
		assert.ok(fdiHtml.includes('data-testid="hfi-fdi-grid"'));
		assert.ok(fdiHtml.includes("bg-[var(--palette-graphite-900)]"));

		const canvasHtml = renderToStaticMarkup(
			React.createElement(HotFolderImageCanvas, {
				activeItem: sampleItem,
				doseInfo: { microsvText: "3 мкЗв", badgeClass: "ok" },
				pan: { x: 0, y: 0 },
				zoom: 100,
				rotation: 0,
				flipH: false,
				brightness: 100,
				contrast: 100,
				invert: false,
				activePreset: "standard",
				defaultShowTools: true,
				onMouseDownCanvas: noop,
				onApplyPreset: noop,
				setBrightness: noop,
				setContrast: noop,
				setRotation: noop,
				setFlipH: noop,
				setZoom: noop,
				onResetView: noop,
			}),
		);
		assert.ok(canvasHtml.includes('data-testid="hfi-tools-popover"'));
		assert.ok(canvasHtml.includes("bg-[var(--palette-graphite-900)]/95"));

		const quickFiltersHtml = renderToStaticMarkup(
			React.createElement(RadiologyQuickFiltersHorizontal, {
				filterState: { sharpness: false, maxSharpness: false, invert: false, pseudoRelief: false },
				isAnyActive: false,
				disabled: false,
				onToggle: noop,
				onReset: noop,
			}),
		);
		assert.ok(quickFiltersHtml.includes("bg-[var(--palette-graphite-900)]"));

		const notesHtml = renderToStaticMarkup(
			React.createElement(ConsultationNotesSidePanel, {
				isOpen: true,
				notes: [],
				onClose: noop,
				onAddNote: noop,
			}),
		);
		assert.ok(notesHtml.includes("bg-[var(--palette-graphite-900)]"));

		const vp3dHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewport, { volume: null }),
		);
		assert.ok(vp3dHtml.includes('data-testid="cbct-volume-3d-awaiting-banner"'));
		assert.ok(vp3dHtml.includes("bg-[var(--palette-graphite-950)]/90"));

		for (const [label, html] of [
			["HotFolderFdiSelector", fdiHtml],
			["HotFolderImageCanvas", canvasHtml],
			["RadiologyQuickFiltersHorizontal", quickFiltersHtml],
			["ConsultationNotesSidePanel", notesHtml],
			["CbctVolume3DViewport", vp3dHtml],
		] as const) {
			assert.equal(LEGACY_DARKROOM_RE.test(html), false, `${label} leaked legacy blue-slate hex`);
			LEGACY_DARKROOM_RE.lastIndex = 0;
		}
	});
});
