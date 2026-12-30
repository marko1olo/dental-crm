/**
 * batch301BadLineContrastAnd4TokenWave16G.test.tsx
 *
 * PostCSS AST + 11-theme + html.dark fallback contrast + runtime SSR/utility verification
 * for Batch 301:
 * 1. `01-tokens.css` separates `--bad-line` from `--bad-bg` on `:root`, all 11 live themes,
 *    and `html.dark:not([data-theme])`, keeps ghost `--bad-border` absent, uses zero
 *    `color-mix(...)`, and guarantees >= 1.5:1 contrast vs `--paper`, `--paper-soft`, and `--bad-bg`.
 * 2. All 8 Wave 1 target files drop all 50 `var(--(?:warn-line|danger|warning|rust), ...)` fallbacks;
 *    both target CSS files (`ClinicalTasksTable.css`, `scheduleModalCtaAndSlots.css`) pass PostCSS
 *    AST with 0 fallbacks and 0 undefined `var(--...)` tokens across `:root` and all 11 themes.
 * 3. Live runtime SSR and catalog outputs (`PerioIndicesPanel`, `HygieneExpressPresetsStrip`,
 *    `TONE_TO_CLASS`, `TONE_TO_HEX`, `PSR_CODES_CATALOG`) emit bare canonical tokens with zero
 *    fallback leaks.
 * 4. Synthetic negative guards catch injected 4-token fallbacks, `--bad-line === --bad-bg`,
 *    and undefined `var(--...)` tokens while sparing clean bare tokens.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeMode } from "../lib/themeClasses.js";
import { HygieneExpressPresetsStrip } from "../components/hygiene/HygieneExpressPresetsStrip.js";
import { PerioIndicesPanel } from "../components/perio/PerioIndicesPanel.js";
import { PSR_CODES_CATALOG } from "../components/perio/perioCatalogData.js";
import { TONE_TO_CLASS, TONE_TO_HEX, probingDepthClasses, probingDepthHex } from "../components/perio/perioHeatmap.js";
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

const TARGET_2_CSS_FILES = [
	"components/tasks/ClinicalTasksTable.css",
	"components/schedule/scheduleStyles/scheduleModalCtaAndSlots.css",
] as const;

const TARGET_6_TS_FILES = [
	"components/perio/perioHeatmap.ts",
	"components/perio/PerioIndicesPanel.tsx",
	"components/perio/perioCatalogData.ts",
	"components/hygiene/HygieneExpressPresetsStrip.tsx",
	"components/cashbox/CashRegisterStudioModal.tsx",
	"components/hygiene/useHygieneCalculations.ts",
] as const;

const FOUR_TOKEN_FALLBACK_RE = /var\(\s*--(?:warn-line|danger|warning|rust)\s*,/i;
const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function stripCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function measureBadLineMetrics(
	badLineVal: string,
	badBgVal: string,
	paperVal: string,
	paperSoftVal: string,
): { vsPaper: number; vsSoft: number; vsBadBg: number } {
	const paper = parseColor(paperVal);
	const soft = parseColor(paperSoftVal);
	const rawBg = parseColor(badBgVal);
	const rawLine = parseColor(badLineVal);
	const effBg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
	const lineOnPaper = rawLine[3] < 1 ? alphaOver(rawLine, paper) : rawLine;
	const lineOnSoft = rawLine[3] < 1 ? alphaOver(rawLine, soft) : rawLine;
	const lineOnBadBg = rawLine[3] < 1 ? alphaOver(rawLine, effBg) : rawLine;
	return {
		vsPaper: contrastRatio(lineOnPaper, paper),
		vsSoft: contrastRatio(lineOnSoft, soft),
		vsBadBg: contrastRatio(lineOnBadBg, effBg),
	};
}

function getRuleDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function collectCssFallbackHits(files: readonly { readonly relPath: string; readonly root: Root }[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

function collectTsFallbackHits(relPaths: readonly string[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const relPath of relPaths) {
		const cleaned = stripCommentsPreservingLines(readFileSync(path.join(WEB_SRC, relPath), "utf8"));
		const lines = cleaned.split(/\r?\n/);
		for (let i = 0; i < lines.length; i += 1) {
			const line = lines[i] ?? "";
			if (re.test(line)) {
				hits.push(`${relPath}:${i + 1} ${line.trim()}`);
			}
		}
	}
	return hits;
}

function collectUndefinedVars(files: readonly { readonly relPath: string; readonly root: Root }[]): string[] {
	const missing: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			for (const match of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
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
	return missing;
}

function findBadLineFailures(tokensRaw: string): string[] {
	const parsed = parseTokensCss(tokensRaw);
	const failures: string[] = [];
	const scopes: readonly (Exclude<ThemeMode, "auto"> | null)[] = [null, ...ALL_11_THEMES];
	for (const scope of scopes) {
		const label = scope ?? ":root";
		const badLine = resolveToken(parsed, "--bad-line", scope);
		const badBg = resolveToken(parsed, "--bad-bg", scope);
		const paper = resolveToken(parsed, "--paper", scope);
		const paperSoft = resolveToken(parsed, "--paper-soft", scope);
		if (!badLine || !badBg || !paper || !paperSoft) {
			failures.push(`${label}: missing required token`);
			continue;
		}
		if (badLine.value === badBg.value) {
			failures.push(`${label}: --bad-line aliases --bad-bg (${badLine.value})`);
		}
		const m = measureBadLineMetrics(badLine.value, badBg.value, paper.value, paperSoft.value);
		if (m.vsPaper < 1.5) failures.push(`${label}: vsPaper=${m.vsPaper.toFixed(2)} < 1.5`);
		if (m.vsSoft < 1.5) failures.push(`${label}: vsSoft=${m.vsSoft.toFixed(2)} < 1.5`);
		if (m.vsBadBg < 1.5) failures.push(`${label}: vsBadBg=${m.vsBadBg.toFixed(2)} < 1.5`);
	}
	return failures;
}

describe("Batch 301: --bad-line contrast fix & 4-token CSS fallback Wave 1 (8 files / 50 hits -> 0/0)", () => {
	it("1. 01-tokens.css separates --bad-line from --bad-bg with >= 1.5:1 contrast across :root, all 11 themes, and html.dark fallback", () => {
		assert.equal(TOKENS_RAW.includes("color-mix("), false, "01-tokens.css must not introduce color-mix()");
		assert.equal(TOKENS_RAW.includes("--bad-border"), false, "Ghost token --bad-border must remain absent");
		assert.equal(resolveToken(PARSED_TOKENS, "--bad-border", null), null);
		assert.deepEqual(findBadLineFailures(TOKENS_RAW), []);

		// Explicitly check html.dark:not([data-theme]) selector via PostCSS AST
		const tokensAst = postcss.parse(TOKENS_RAW, { from: "styles/layers/01-tokens.css" });
		let htmlDarkDecls: Map<string, string> | null = null;
		tokensAst.walkRules((rule) => {
			const selectors = rule.selector.split(",").map((s) => s.replace(/\s+/g, " ").trim());
			if (selectors.includes("html.dark:not([data-theme])")) {
				htmlDarkDecls = getRuleDeclMap(rule);
			}
		});
		assert.ok(htmlDarkDecls, "Missing html.dark:not([data-theme]) rule in 01-tokens.css");
		const darkDeclMap: Map<string, string> = htmlDarkDecls;
		const hdLine = darkDeclMap.get("--bad-line");
		const hdBg = darkDeclMap.get("--bad-bg");
		const hdPaper = darkDeclMap.get("--paper");
		const hdSoft = darkDeclMap.get("--paper-soft");
		assert.ok(hdLine && hdBg && hdPaper && hdSoft, "html.dark:not([data-theme]) missing --bad-line/--bad-bg/--paper/--paper-soft");
		assert.notEqual(hdLine, hdBg, "html.dark:not([data-theme]) --bad-line must not alias --bad-bg");
		const hdMetrics = measureBadLineMetrics(hdLine, hdBg, hdPaper, hdSoft);
		assert.ok(hdMetrics.vsPaper >= 1.5, `html.dark vsPaper ${hdMetrics.vsPaper.toFixed(2)} < 1.5`);
		assert.ok(hdMetrics.vsSoft >= 1.5, `html.dark vsSoft ${hdMetrics.vsSoft.toFixed(2)} < 1.5`);
		assert.ok(hdMetrics.vsBadBg >= 1.5, `html.dark vsBadBg ${hdMetrics.vsBadBg.toFixed(2)} < 1.5`);
	});

	it("2. All 8 target files have 0 hits for var(--(?:warn-line|danger|warning|rust), ...) and both CSS files have 0 undefined tokens", () => {
		const parsedCss = TARGET_2_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(collectCssFallbackHits(parsedCss, FOUR_TOKEN_FALLBACK_RE), []);
		assert.deepEqual(collectUndefinedVars(parsedCss), []);
		assert.deepEqual(collectTsFallbackHits(TARGET_6_TS_FILES, FOUR_TOKEN_FALLBACK_RE), []);
	});

	it("3. Live runtime SSR and catalog helpers emit bare canonical --warning / --danger tokens with zero fallback leaks", () => {
		assert.ok(TONE_TO_CLASS["warning-low"].includes("text-[var(--warning)]"));
		assert.ok(TONE_TO_CLASS["warning-low"].includes("ring-[var(--warning)]"));
		assert.ok(TONE_TO_CLASS["warning-low"].includes("border-[var(--warning)]/30"));
		assert.ok(TONE_TO_CLASS.error.includes("text-[var(--danger)]"));
		assert.ok(TONE_TO_CLASS.critical.includes("border-[var(--danger)]"));
		assert.equal(TONE_TO_HEX["warning-low"], "var(--warning)");
		assert.equal(TONE_TO_HEX.error, "var(--danger)");
		assert.equal(TONE_TO_HEX.critical, "var(--danger)");
		assert.equal(probingDepthHex(4), "var(--warning)");
		assert.equal(probingDepthHex(8, "clinical"), "var(--danger)");
		assert.equal(FOUR_TOKEN_FALLBACK_RE.test(probingDepthClasses(4)), false);
		assert.equal(FOUR_TOKEN_FALLBACK_RE.test(probingDepthClasses(8, "clinical")), false);

		assert.ok(PSR_CODES_CATALOG[1].badgeClass.includes("text-[var(--warning)]"));
		assert.ok(PSR_CODES_CATALOG[3].badgeClass.includes("text-[var(--warning)]"));
		assert.ok(PSR_CODES_CATALOG[4].badgeClass.includes("text-[var(--danger)]"));
		for (const code of [0, 1, 2, 3, 4] as const) {
			assert.equal(FOUR_TOKEN_FALLBACK_RE.test(PSR_CODES_CATALOG[code].badgeClass), false);
		}

		const noop = () => {};
		const indicesWarningHtml = renderToStaticMarkup(
			React.createElement(PerioIndicesPanel, {
				isOpen: true,
				onClose: noop,
				olearySummary: {
					totalSites: 168,
					plaqueSites: 34,
					pcrPercent: 20,
					rating: "fair",
					ratingDescriptionRu: "Удовлетворительная гигиена",
					isSurgicalClearanceMet: false,
				},
				ohiResult: { debrisScore: 0.8, calculusScore: 0.4, totalScore: 1.2, ratingText: "Удовлетворительная" },
				pmaResult: { pmaPercent: 18, ratingText: "Лёгкое воспаление" },
				summary: {
					totalTeethExamined: 28,
					totalSitesExamined: 168,
					bleedingSitesCount: 16,
					fmbsPercent: 10,
					plaqueSitesCount: 34,
					fmpsPercent: 20,
					deepPocketsCount: 3,
					furcationInvolvementCount: 0,
					pathologicalMobilityCount: 0,
				},
				psrFormula: "PSR: 2 / 2 / 1 / 0 / 0 / 0",
				suggestedDiagnosisRu: "Хронический гингивит",
				icd10Code: "K05.1",
			}),
		);
		assert.ok(indicesWarningHtml.includes("text-[var(--warning)]"));
		assert.ok(indicesWarningHtml.includes("text-[var(--danger)]"));
		assert.equal(FOUR_TOKEN_FALLBACK_RE.test(indicesWarningHtml), false);

		const indicesSevereHtml = renderToStaticMarkup(
			React.createElement(PerioIndicesPanel, {
				isOpen: true,
				onClose: noop,
				olearySummary: {
					totalSites: 168,
					plaqueSites: 90,
					pcrPercent: 54,
					rating: "poor",
					ratingDescriptionRu: "Плохая гигиена",
					isSurgicalClearanceMet: false,
				},
				ohiResult: { debrisScore: 2.0, calculusScore: 1.2, totalScore: 3.2, ratingText: "Плохая" },
				pmaResult: { pmaPercent: 60, ratingText: "Тяжёлое воспаление" },
				summary: {
					totalTeethExamined: 28,
					totalSitesExamined: 168,
					bleedingSitesCount: 80,
					fmbsPercent: 48,
					plaqueSitesCount: 90,
					fmpsPercent: 54,
					deepPocketsCount: 8,
					furcationInvolvementCount: 2,
					pathologicalMobilityCount: 2,
				},
				psrFormula: "PSR: 4* / 3 / 3 / 4 / 2 / 3",
				suggestedDiagnosisRu: "Хронический пародонтит тяжёлой степени",
				icd10Code: "K05.32",
			}),
		);
		assert.ok(indicesSevereHtml.includes("text-[var(--danger)]"));
		assert.equal(FOUR_TOKEN_FALLBACK_RE.test(indicesSevereHtml), false);

		const hygieneHtml = renderToStaticMarkup(
			React.createElement(HygieneExpressPresetsStrip, {
				onPresetPeriodontalNorm: noop,
				onPresetCatarrhalGingivitis: noop,
				onPresetMildPeriodontitis: noop,
				onPresetModeratePeriodontitis: noop,
				onPresetSeverePeriodontitis: noop,
				onPresetProHygieneDone: noop,
				onPresetDeepFluoridation: noop,
				onPresetPerioAntiseptic: noop,
			}),
		);
		assert.ok(hygieneHtml.includes("border-[var(--danger)]/40"));
		assert.ok(hygieneHtml.includes("text-[var(--danger)]"));
		assert.equal(FOUR_TOKEN_FALLBACK_RE.test(hygieneHtml), false);
	});

	it("4. Synthetic negative guards catch injected 4-token fallbacks, --bad-line === --bad-bg, and undefined tokens", () => {
		const injectedCss = [
			{
				relPath: "synthetic.css",
				root: postcss.parse(
					[
						".a { border-color: var(--warn-line, #d97706); }",
						".b { color: var(--danger, #ef4444); }",
						".c { background: color-mix(in srgb, var(--warning, #d97706) 10%, var(--paper)); }",
						".d { color: var(--rust, #b91c1c); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectCssFallbackHits(injectedCss, FOUR_TOKEN_FALLBACK_RE).length, 4);

		const brokenTokens = TOKENS_RAW.replace(
			":root {",
			":root {",
		).replace("--bad-line: rgba(185, 28, 28, 0.38);", "--bad-line: var(--bad-bg);");
		const badFailures = findBadLineFailures(brokenTokens);
		assert.ok(badFailures.some((f) => f.includes(":root: --bad-line aliases --bad-bg")));

		const undefCss = [
			{
				relPath: "undef.css",
				root: postcss.parse(".u { color: var(--nonexistent-batch301-token); }"),
			},
		];
		assert.ok(collectUndefinedVars(undefCss).some((f) => f.includes("--nonexistent-batch301-token")));

		const cleanCss = [
			{
				relPath: "clean.css",
				root: postcss.parse(".ok { color: var(--danger); border-color: var(--warning); }"),
			},
		];
		assert.deepEqual(collectCssFallbackHits(cleanCss, FOUR_TOKEN_FALLBACK_RE), []);
		assert.deepEqual(collectUndefinedVars(cleanCss), []);
	});
});
