/**
 * batch389CbctHistBorderCtPanelsDicomCssPurple6G.test.tsx
 *
 * TypeScript AST + PostCSS AST + 12-theme WCAG 2.1 AA + live React 19 SSR suite for Batch 389:
 * 1. `CbctHistogramPanel.tsx`: 0 invalid `border-zinc-850`, 5 valid `border-[var(--palette-graphite-800)]` dividers.
 * 2. 4 `ctPlanning*.tsx` panels (`Artifact`, `PlanBoard`, `QuickActions`, `ImplantLibrary`):
 *    0 inline `#hex` and 0 inline `rgba(...)`, 100% resolved tokens across `:root` + 11 themes (incl. `oled`).
 * 3. 3 CSS modules (`imaging-mpr.css`, `dicom-capabilities.css`, `dicom-workstation.css`):
 *    0 raw `#hex` outside scoped `--darkroom-*` custom properties on dark roots,
 *    0 overrides of shared theme tokens (`--ink`, `--paper`, `--warn-bg`, `--bad-fg`, `--teal-text`)
 *    protecting Light-Mode `DicomServerConfigPanel` and `mpr-canonical-studio-dock`,
 *    0 `var(--*, ...)` fallbacks, 100% resolved custom properties.
 * 4. `dentalLabStatusData.ts` & `clinicalToothStates.ts`: 0 `purple-950`, semantic `--violet-*` tokens,
 *    unique badge signatures across all statuses/states, and 12-theme × 5-backdrop WCAG 2.1 AA >= 4.5:1.
 * 5. Live React 19 SSR renders verify every touched panel and registry works cleanly without errors.
 *
 * NOTE: All `readFileSync` calls stay strictly at module scope (zero `readFileSync` inside `it()`).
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
import ts from "typescript";
import { DENTAL_LAB_STATUSES } from "../components/lab/definitions/dentalLabStatusData.js";
import { CLINICAL_TOOTH_STATES } from "../components/odontogram/clinical/clinicalToothStates.js";
import { DEFAULT_TUNER_PARAMS } from "../components/radiology/tuner/cbctTunerTypes.js";
import { CbctHistogramPanel } from "../components/radiology/tuner/studio/CbctHistogramPanel.js";
import { ImagingMprRoadmapSection } from "../components/imaging/imagingMprPanel/ImagingMprRoadmapSection.js";
import { DicomMprHeader } from "../components/settings/sources/dicomCapability/DicomMprHeader.js";
import { DicomResourcePolicyPanel } from "../components/settings/sources/dicomCapability/DicomResourcePolicyPanel.js";
import { DicomSeriesLabPanel } from "../components/settings/sources/dicomCapability/DicomSeriesLabPanel.js";
import {
	ctPlanningArtifactCommands,
	type CtPlanningArtifactCommandState,
} from "../ctPlanningArtifactCommands.js";
import { CtPlanningArtifactPanel } from "../ctPlanningArtifactPanel.js";
import { ctImplantLibrary, ctPlanningQuickActions } from "../ctPlanningCatalog.js";
import { CtPlanningImplantLibraryPanel } from "../ctPlanningImplantLibraryPanel.js";
import { CtPlanningPlanBoardPanel } from "../ctPlanningPlanBoardPanel.js";
import { CtPlanningQuickActionsPanel } from "../ctPlanningQuickActionsPanel.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const HISTOGRAM_REL = "components/radiology/tuner/studio/CbctHistogramPanel.tsx";
const HISTOGRAM_SRC = readFileSync(path.join(WEB_SRC, HISTOGRAM_REL), "utf8");

const CT_PANEL_FILES = [
	"ctPlanningArtifactPanel.tsx",
	"ctPlanningPlanBoardPanel.tsx",
	"ctPlanningQuickActionsPanel.tsx",
	"ctPlanningImplantLibraryPanel.tsx",
] as const;

const CT_PANEL_SOURCES = CT_PANEL_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const PURPLE_FILES = [
	"components/lab/definitions/dentalLabStatusData.ts",
	"components/odontogram/clinical/clinicalToothStates.ts",
] as const;

const PURPLE_SOURCES = PURPLE_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const DICOM_CSS_FILES = [
	"styles/modules/imaging-mpr.css",
	"styles/modules/dicom-capabilities.css",
	"styles/modules/dicom-workstation.css",
] as const;

const DICOM_CSS_PARSED = DICOM_CSS_FILES.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const INVALID_BORDER_ZINC_850_RE = /\bborder-zinc-850\b/;
const PURPLE_950_RE = /\bpurple-950(?:\/\d+)?\b/;
const INLINE_HEX_OR_RGBA_RE = /#[0-9a-f]{3,8}\b|rgba?\s*\(/i;
const RAW_HEX_RE = /#[0-9a-f]{3,8}\b/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const GHOST_VAR_HEX_RE = /var\(\s*--[\w-]+\s*,\s*#[0-9a-f]{3,8}\s*\)/i;

const DARKROOM_SCOPED_CUSTOM_PROPS = new Map<string, string>([
	["--darkroom-warn", "#fbbf24"],
	["--darkroom-warn-soft", "#fde68a"],
	["--darkroom-bad", "#fca5a5"],
	["--darkroom-ok", "#4ade80"],
	["--darkroom-info", "#7dd3fc"],
]);

const FORBIDDEN_SHARED_OVERRIDES = new Set([
	"--bg",
	"--surface",
	"--paper",
	"--paper-soft",
	"--paper-strong",
	"--ink",
	"--ink-2",
	"--muted",
	"--line",
	"--teal-text",
	"--teal-soft",
	"--warn-fg",
	"--warn-bg",
	"--bad-fg",
	"--bad-bg",
	"--ok-fg",
	"--ok-bg",
]);

const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function getTokenRgba(name: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, name, theme);
	assert.ok(entry, `Missing CSS token ${name} in ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(
		relPath,
		source,
		ts.ScriptTarget.Latest,
		true,
		relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

describe("Batch 389: CbctHistogram border-zinc-850, ctPlanning inline tokens, DICOM CSS & purple-950 zero (6G)", () => {
	it("1. TS AST: CbctHistogramPanel removes all border-zinc-850; 4 ctPlanning panels have 0 inline hex/rgba; lab & tooth registries have 0 purple-950", () => {
		assert.deepEqual(
			scanTsStringLiterals(HISTOGRAM_REL, HISTOGRAM_SRC, INVALID_BORDER_ZINC_850_RE),
			[],
			"CbctHistogramPanel still contains invalid border-zinc-850",
		);
		assert.deepEqual(
			scanTsStringLiterals(HISTOGRAM_REL, HISTOGRAM_SRC, GHOST_VAR_HEX_RE),
			[],
			"CbctHistogramPanel contains ghost var(--*, #hex) fallback",
		);

		const inlineHits: string[] = [];
		const unresolved: string[] = [];
		for (const { relPath, source } of CT_PANEL_SOURCES) {
			inlineHits.push(...scanTsStringLiterals(relPath, source, INLINE_HEX_OR_RGBA_RE));
			inlineHits.push(...scanTsStringLiterals(relPath, source, GHOST_VAR_HEX_RE));
			const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
			const visit = (node: ts.Node): void => {
				if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
					for (const m of node.text.matchAll(VAR_REF_RE)) {
						const tok = m[1];
						if (!tok) continue;
						if (!resolveToken(PARSED_TOKENS, tok, null)) unresolved.push(`${relPath} ${tok} (:root)`);
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, tok, theme)) unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(sf);
		}
		assert.deepEqual(inlineHits, [], `Inline hex/rgba leaked in ctPlanning panels:\n${inlineHits.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved tokens in ctPlanning panels:\n${unresolved.join("\n")}`);

		const purpleHits: string[] = [];
		for (const { relPath, source } of PURPLE_SOURCES) {
			purpleHits.push(...scanTsStringLiterals(relPath, source, PURPLE_950_RE));
		}
		assert.deepEqual(purpleHits, [], `Residual purple-950 class:\n${purpleHits.join("\n")}`);

		// Negative controls for detectors
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "border-b border-zinc-850";', INVALID_BORDER_ZINC_850_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const s = { color: "#eafffa" };', INLINE_HEX_OR_RGBA_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const s = { bg: "rgba(119, 215, 199, 0.14)" };', INLINE_HEX_OR_RGBA_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.ts", 'const c = "dark:bg-purple-950/40";', PURPLE_950_RE).length, 1);
	});

	it("2. PostCSS AST: 3 DICOM/MPR CSS modules have 0 raw hex outside --darkroom-* scope, 0 shared-token bleed & 100% resolved tokens", () => {
		const rawHexViolations: string[] = [];
		const fallbackViolations: string[] = [];
		const bleedViolations: string[] = [];
		const unresolved: string[] = [];
		const declaredDarkroom = new Set<string>();

		for (const { relPath, root } of DICOM_CSS_PARSED) {
			root.walkDecls((decl) => {
				const line = decl.source?.start?.line ?? 0;
				const sel = decl.parent?.type === "rule" ? decl.parent.selector.replace(/\s+/g, " ").trim() : "";
				const isClinicalMprScope =
					relPath === "styles/modules/imaging-mpr.css" && sel === ".clinical-mpr-panel";
				const isDicomDarkScope =
					relPath === "styles/modules/dicom-capabilities.css" &&
					sel === ".dicom-mpr-workbench, .dicom-folder-workup-result, .dicom-first-frame-preview";

				if (FORBIDDEN_SHARED_OVERRIDES.has(decl.prop) && (isClinicalMprScope || isDicomDarkScope || sel.includes(".dicom-mpr-workbench") || sel.includes(".clinical-mpr-panel"))) {
					bleedViolations.push(`${relPath}:${line} ${sel} overrides shared ${decl.prop}`);
				}

				if ((isClinicalMprScope || isDicomDarkScope) && DARKROOM_SCOPED_CUSTOM_PROPS.has(decl.prop)) {
					assert.equal(
						decl.value.toLowerCase(),
						DARKROOM_SCOPED_CUSTOM_PROPS.get(decl.prop),
						`${relPath}:${line} unexpected value for ${decl.prop}`,
					);
					declaredDarkroom.add(decl.prop);
					return;
				}

				if (RAW_HEX_RE.test(decl.value)) rawHexViolations.push(`${relPath}:${line} ${decl.prop}: ${decl.value}`);
				if (VAR_FALLBACK_RE.test(decl.value)) fallbackViolations.push(`${relPath}:${line} ${decl.prop}: ${decl.value}`);

				for (const m of decl.value.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok || DARKROOM_SCOPED_CUSTOM_PROPS.has(tok)) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath}:${line} ${tok} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) unresolved.push(`${relPath}:${line} ${tok} (${theme})`);
					}
				}
			});
		}

		assert.deepEqual(rawHexViolations, [], `Raw hex leaked in DICOM/MPR CSS:\n${rawHexViolations.join("\n")}`);
		assert.deepEqual(fallbackViolations, [], `var() fallback leaked in DICOM/MPR CSS:\n${fallbackViolations.join("\n")}`);
		assert.deepEqual(bleedViolations, [], `Shared theme token override would bleed into DicomServerConfigPanel/studio dock:\n${bleedViolations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved DICOM/MPR CSS tokens:\n${unresolved.join("\n")}`);
		assert.equal(declaredDarkroom.size, DARKROOM_SCOPED_CUSTOM_PROPS.size, "Expected all 5 --darkroom-* tokens declared");

		// Ensure dicom-workstation.css Light-Mode rule stays intact
		let localGuidanceUsesThemeVars = false;
		DICOM_CSS_PARSED[2].root.walkRules(".local-dicom-guidance", (rule) => {
			const props = new Map<string, string>();
			rule.walkDecls((d) => props.set(d.prop, d.value.trim()));
			localGuidanceUsesThemeVars =
				props.get("background") === "var(--warn-bg)" &&
				props.get("border-color") === "var(--warn-border)" &&
				props.get("color") === "var(--ink)";
		});
		assert.equal(localGuidanceUsesThemeVars, true, ".local-dicom-guidance must remain bound to 12-theme tokens");
	});

	it("3. 12-theme × 5-backdrop WCAG 2.1 AA holds for --violet-* badges/text and Darkroom Imaging/DICOM pairs (with negative proofs)", () => {
		const themes: ReadonlyArray<string | null> = [null, ...ALL_11_THEMES];
		const failures: string[] = [];

		for (const theme of themes) {
			for (const bdTok of SOLID_BACKDROPS) {
				const bd = getTokenRgba(bdTok, theme);
				const v50Raw = getTokenRgba("--violet-50", theme);
				const v50 = v50Raw[3] < 1 ? alphaOver(v50Raw, bd) : v50Raw;
				const v700Raw = getTokenRgba("--violet-700", theme);
				const v700OnBadge = v700Raw[3] < 1 ? alphaOver(v700Raw, v50) : v700Raw;
				const v700Direct = v700Raw[3] < 1 ? alphaOver(v700Raw, bd) : v700Raw;
				const badgeRatio = contrastRatio(v700OnBadge, v50);
				const directRatio = contrastRatio(v700Direct, bd);
				if (badgeRatio < 4.5) failures.push(`${theme ?? ":root"}/${bdTok} violet badge = ${badgeRatio.toFixed(2)}:1`);
				if (directRatio < 4.5) failures.push(`${theme ?? ":root"}/${bdTok} violet direct = ${directRatio.toFixed(2)}:1`);
			}
		}

		const g950 = getTokenRgba("--palette-graphite-950", null);
		const g900 = getTokenRgba("--palette-graphite-900", null);
		const g850 = getTokenRgba("--palette-graphite-850", null);
		const g100 = getTokenRgba("--palette-graphite-100", null);
		const g200 = getTokenRgba("--palette-graphite-200", null);
		const t100 = getTokenRgba("--palette-teal-100", null);
		const drWarn = parseColor(DARKROOM_SCOPED_CUSTOM_PROPS.get("--darkroom-warn") ?? "");
		const drWarnSoft = parseColor(DARKROOM_SCOPED_CUSTOM_PROPS.get("--darkroom-warn-soft") ?? "");
		const drBad = parseColor(DARKROOM_SCOPED_CUSTOM_PROPS.get("--darkroom-bad") ?? "");
		const drOk = parseColor(DARKROOM_SCOPED_CUSTOM_PROPS.get("--darkroom-ok") ?? "");
		const drInfo = parseColor(DARKROOM_SCOPED_CUSTOM_PROPS.get("--darkroom-info") ?? "");
		const white = parseColor("#ffffff");

		const darkPairs: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["g100/g900", g100, g900],
			["g100/g850", g100, g850],
			["g100/summary-card", g100, alphaOver([234, 255, 250, 0.08], g900)],
			["g100/preset-active", g100, alphaOver([119, 215, 199, 0.2], g900)],
			["g100/artifact-btn", g100, alphaOver([94, 234, 212, 0.14], g900)],
			["g200/g900", g200, g900],
			["g200/card-06", g200, alphaOver([255, 255, 255, 0.06], g900)],
			["g200/preset-active", g200, alphaOver([119, 215, 199, 0.2], g900)],
			["g200/workup-card", g200, alphaOver([7, 27, 30, 0.58], g900)],
			["t100/g900", t100, g900],
			["t100/fact-pill", t100, alphaOver([215, 255, 246, 0.1], g900)],
			["drWarnSoft/warn-note", drWarnSoft, alphaOver([240, 180, 75, 0.12], g900)],
			["drWarnSoft/guidance", drWarnSoft, alphaOver([216, 184, 102, 0.12], g900)],
			["drInfo/progressive", drInfo, alphaOver([117, 196, 255, 0.12], g900)],
			["drWarn/g900", drWarn, g900],
			["drBad/g900", drBad, g900],
			["drOk/g900", drOk, g900],
			["hist-g200/black60@g900", g200, alphaOver([0, 0, 0, 0.6], g900)],
			["hist-g100/black60@g950", g100, alphaOver([0, 0, 0, 0.6], g950)],
		];
		for (const [label, fg, bg] of darkPairs) {
			const r = contrastRatio(fg, bg);
			if (r < 4.5) failures.push(`Darkroom ${label} = ${r.toFixed(2)}:1`);
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);

		// Negative proofs: Light tokens fail on Darkroom g900, and Darkroom tokens fail on Light #ffffff
		for (const tok of ["--ink", "--teal-text", "--warn-fg", "--bad-fg"] as const) {
			assert.ok(contrastRatio(getTokenRgba(tok, "light"), g900) < 4.5, `Expected Light ${tok} < 4.5:1 on g900`);
		}
		assert.ok(contrastRatio(drBad, white) < 4.5, "Expected --darkroom-bad < 4.5:1 on Light #fff");
		assert.ok(contrastRatio(getTokenRgba("--palette-teal-300", null), white) < 4.5, "Expected --palette-teal-300 < 4.5:1 on Light #fff");
	});

	it("4. Live React 19 SSR renders verify CbctHistogramPanel, all 4 ctPlanning panels & Imaging/DICOM sub-panels emit clean tokens", () => {
		const histNullHtml = renderToStaticMarkup(
			React.createElement(CbctHistogramPanel, { params: DEFAULT_TUNER_PARAMS, cursorHU: null }),
		);
		const histBoneHtml = renderToStaticMarkup(
			React.createElement(CbctHistogramPanel, { params: DEFAULT_TUNER_PARAMS, cursorHU: 1000 }),
		);
		assert.equal(INVALID_BORDER_ZINC_850_RE.test(histNullHtml), false);
		assert.equal((histNullHtml.match(/border-\[var\(--palette-graphite-800\)\]/g) ?? []).length, 5);
		assert.equal(histNullHtml.includes("Курсор:"), false);
		assert.ok(histBoneHtml.includes("D2: Плотная губчатая"));
		assert.equal(INVALID_BORDER_ZINC_850_RE.test(histBoneHtml), false);

		const artifactStates: CtPlanningArtifactCommandState[] = ctPlanningArtifactCommands.map((command) => ({
			command,
			status: "ready",
			count: 1,
			draftCount: 0,
			statusLabel: "Готово",
			actionLabel: "Открыть",
			blocker: null,
		}));
		const firstArtifact = artifactStates[0];
		const firstAction = ctPlanningQuickActions[0] ?? null;
		const firstImplant = ctImplantLibrary[0] ?? null;
		assert.ok(firstArtifact);

		const ctRenders = [
			renderToStaticMarkup(
				React.createElement(CtPlanningArtifactPanel, { commands: artifactStates, onCreateArtifact: NOOP }),
			),
			renderToStaticMarkup(
				React.createElement(CtPlanningPlanBoardPanel, {
					canPlan: true,
					selectedImplant: firstImplant,
					activeQuickAction: firstAction,
					activeActionArtifactStates: [firstArtifact],
					activeActionNextArtifact: firstArtifact,
					onCreateArtifact: NOOP,
					toolStateBundle: null,
					bundleSummary: "Готово",
				}),
			),
			renderToStaticMarkup(
				React.createElement(CtPlanningQuickActionsPanel, {
					canPlan: true,
					activeQuickActionId: firstAction?.id ?? null,
					onActivateTool: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CtPlanningQuickActionsPanel, {
					canPlan: false,
					activeQuickActionId: null,
					onActivateTool: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CtPlanningImplantLibraryPanel, {
					effectiveSelectedImplantId: firstImplant?.id ?? "",
					setLocalSelectedImplantId: NOOP,
					onSelectImplant: NOOP,
				}),
			),
		];
		for (const html of ctRenders) {
			assert.equal(INLINE_HEX_OR_RGBA_RE.test(html), false, `Inline hex/rgba leaked in SSR: ${html.slice(0, 260)}`);
		}
		assert.ok(ctRenders[0]?.includes("var(--palette-graphite-100)"));
		assert.ok(ctRenders[1]?.includes("var(--palette-graphite-100)"));
		assert.ok(ctRenders[2]?.includes("var(--palette-teal-300)"));
		assert.ok(ctRenders[3]?.includes("var(--warn-fg)"));
		assert.ok(ctRenders[4]?.includes("color-mix(in srgb, var(--palette-teal-300) 14%, transparent)"));

		// Smoke-render Imaging/DICOM components backed by the 3 migrated CSS files
		const mprRenders = [
			renderToStaticMarkup(
				React.createElement(ImagingMprRoadmapSection, {
					mprClinicalNextStep: "Выберите серию",
					mprClinicalChecklist: [{ id: "s1", title: "Серия", detail: "Ожидает выбора", status: "ready" }],
					mprOperatorSummaryCards: [{ id: "c1", title: "Объём", value: "0", detail: "Пусто", tone: "attention" }],
				}),
			),
			renderToStaticMarkup(React.createElement(DicomMprHeader, { cbctWorkbenchSeries: null })),
			renderToStaticMarkup(
				React.createElement(DicomResourcePolicyPanel, {
					cbctWorkbenchSeries: null,
					mprLoadStrategyLabels: {},
					mprResourceTierLabels: {},
					mprCacheModeLabels: {},
					cbctResourceSafetyCaps: [],
				}),
			),
			renderToStaticMarkup(
				React.createElement(DicomSeriesLabPanel, {
					previewDicomSeries: NOOP,
					isDicomSeriesPreviewLoading: false,
					dicomSeriesPreview: null,
					seriesList: [],
					parserNotes: [],
					imagingKindLabels: {},
					dicomSeriesViewerLabels: {},
					mprLoadStrategyLabels: {},
					mprResourceTierLabels: {},
				}),
			),
		];
		assert.ok(mprRenders[0]?.includes("mpr-clinical-roadmap"));
		assert.ok(mprRenders[1]?.includes("dicom-mpr-head"));
		assert.equal(mprRenders[2], "");
		assert.ok(mprRenders[3]?.includes("dicom-series-lab"));
	});

	it("5. DENTAL_LAB_STATUSES.try_in and CLINICAL_TOOTH_STATES.Retained use semantic --violet-* tokens and stay distinct", () => {
		const tryIn = DENTAL_LAB_STATUSES.try_in;
		assert.equal(tryIn.badgeClass, "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]");
		const labBadgeSet = new Set(Object.values(DENTAL_LAB_STATUSES).map((s) => s.badgeClass));
		assert.equal(labBadgeSet.size, Object.keys(DENTAL_LAB_STATUSES).length, "All dental lab status badges must stay distinct");
		for (const def of Object.values(DENTAL_LAB_STATUSES)) {
			assert.equal(PURPLE_950_RE.test(def.badgeClass), false, `purple-950 leaked in lab status ${def.id}`);
		}

		const retained = CLINICAL_TOOTH_STATES.Retained;
		assert.equal(retained.colorClass, "text-[var(--violet-700)]");
		assert.equal(retained.badgeBg, "bg-[var(--violet-50)]");
		assert.equal(retained.badgeText, "text-[var(--violet-700)]");
		assert.equal(retained.badgeBorder, "border-[var(--violet-200)]");
		for (const [state, desc] of Object.entries(CLINICAL_TOOTH_STATES)) {
			if (!desc) continue;
			const all = `${desc.colorClass} ${desc.badgeBg} ${desc.badgeText} ${desc.badgeBorder}`;
			assert.equal(PURPLE_950_RE.test(all), false, `purple-950 leaked in tooth state ${state}`);
		}
		assert.notEqual(
			`${retained.badgeBg}|${retained.badgeText}|${retained.badgeBorder}`,
			`${CLINICAL_TOOTH_STATES.Pulpitis.badgeBg}|${CLINICAL_TOOTH_STATES.Pulpitis.badgeText}|${CLINICAL_TOOTH_STATES.Pulpitis.badgeBorder}`,
		);
	});
});
