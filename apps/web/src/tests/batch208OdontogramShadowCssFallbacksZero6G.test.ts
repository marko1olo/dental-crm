/**
 * batch208OdontogramShadowCssFallbacksZero6G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 208:
 * 1. All 5 odontogram & shadowAnalyst CSS files drop the final 19
 *    `var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...)` fallbacks and
 *    bind bare canonical tokens, preserving artistic tooth palettes, endo canals,
 *    and darkroom badge tokens.
 * 2. Repo-wide PostCSS AST scan across ALL `apps/web/src/**\/*.css` hits EXACTLY 0
 *    for `var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...)`.
 * 3. `icd10Results.css` and `materialBomsTable.css` drop all 5
 *    `var(--warn-bg|--bad-bg, ...)` fallbacks and bind bare `var(--bad-bg)` /
 *    `var(--warn-bg)`.
 * 4. Every referenced token resolves on `:root` and all 11 live themes of
 *    `01-tokens.css` and satisfies WCAG 2.1 AA (>= 4.5:1) for rendered fg/bg pairs
 *    across solid and translucent backdrops.
 * 5. Synthetic negative AST guards prove both detectors catch injected fallbacks
 *    while sparing clean bare tokens.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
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

const DARK_6_THEMES = ["dark", "oled", "night", "ocean", "cyber_xray", "emerald"] as const;

const CLUSTER_5_FILES = [
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/odontogram/odontogramStyles/odontogramEndoShaders.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"styles/shadowAnalystStyles/shadowAnalystFindings.css",
	"styles/shadowAnalystStyles/shadowAnalystOdontogramHints.css",
] as const;

const BG_FALLBACK_2_FILES = [
	"components/diagnostics/icd10/styles/icd10Results.css",
	"components/inventory/styles/materialBomsTable.css",
] as const;

const STALE_SEMANTIC_FALLBACK_RE = /var\(\s*--(?:warn-fg|bad-fg|info-fg|ok-bg|ok-border)\s*,/i;
const WARN_BAD_BG_FALLBACK_RE = /var\(\s*--(?:warn-bg|bad-bg)\s*,/i;

const DARK_ODONTOGRAM_SELECTOR =
	':is([data-theme="dark"], [data-theme="oled"], [data-theme="night"], [data-theme="ocean"], [data-theme="cyber_xray"], [data-theme="emerald"], html.dark:not([data-theme="light"]))';

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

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

function collectDeclHits(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	re: RegExp,
): string[] {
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

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function assertRuleDecls(
	byPath: ReadonlyMap<string, Root>,
	expectations: ReadonlyArray<readonly [string, string, string, string]>,
): void {
	for (const [relPath, sel, prop, expected] of expectations) {
		const root = byPath.get(relPath);
		assert.ok(root, `Missing AST for ${relPath}`);
		let matchedRule: Rule | null = null;
		root.walkRules((rule) => {
			if (matchedRule === null && rule.selector.replace(/\s+/g, " ").trim() === sel) {
				matchedRule = rule;
			}
		});
		assert.ok(matchedRule, `Missing rule "${sel}" in ${relPath}`);
		assert.equal(getDeclMap(matchedRule).get(prop), expected, `${relPath} ${sel} ${prop}`);
	}
}

describe("Batch 208: Odontogram & shadowAnalyst semantic fallback zero + icd10/materialBoms bg fallbacks (6G)", () => {
	it("1. All 5 odontogram/shadowAnalyst CSS files drop 19 semantic fallbacks while preserving tooth shaders & darkroom tokens", () => {
		const parsed = CLUSTER_5_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, STALE_SEMANTIC_FALLBACK_RE),
			[],
			"Residual semantic fallback found in odontogram/shadowAnalyst CSS files",
		);

		const byPath = new Map(parsed.map((item) => [item.relPath, item.root]));
		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[CLUSTER_5_FILES[0], ".tooth-menu-btn.caries", "color", "var(--bad-fg)"],
			[CLUSTER_5_FILES[0], ".tooth-menu-btn.caries", "border-color", "var(--bad-fg)"],
			[CLUSTER_5_FILES[0], ".tooth-menu-btn.caries:hover", "border-color", "var(--bad-fg)"],
			[CLUSTER_5_FILES[0], `${DARK_ODONTOGRAM_SELECTOR} .tooth-planned`, "color", "var(--bad-fg)"],
			[CLUSTER_5_FILES[0], `${DARK_ODONTOGRAM_SELECTOR} .tooth-watch`, "color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[0], `${DARK_ODONTOGRAM_SELECTOR} .tooth-treatment`, "color", "var(--info-fg)"],
			[CLUSTER_5_FILES[1], ".tooth-menu-btn.pulpitis", "color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[1], ".tooth-menu-btn.pulpitis", "border-color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[1], ".tooth-menu-btn.pulpitis:hover", "border-color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.crown", "color", "var(--info-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.crown", "border-color", "var(--info-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.crown:hover", "border-color", "var(--info-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.implant", "color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.implant", "border-color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[2], ".tooth-menu-btn.implant:hover", "border-color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[3], ".sa-badge-risk", "color", "var(--warn-fg)"],
			[CLUSTER_5_FILES[3], ".sa-badge-risk", "border", "1px solid var(--warn-fg)"],
			[CLUSTER_5_FILES[3], ".sa-allergy-alert", "border-left", "3px solid var(--warn-fg)"],
			[CLUSTER_5_FILES[4], ".sa-canal-warning", "color", "var(--warn-fg)"],
		];
		assert.equal(expectations.length, 19);
		assertRuleDecls(byPath, expectations);

		// Confirm artistic tooth palettes, endo canals, and darkroom badges were preserved untouched
		assertRuleDecls(byPath, [
			[CLUSTER_5_FILES[0], ".tooth-planned", "color", "#7d2c25"],
			[CLUSTER_5_FILES[0], ".tooth-watch", "color", "#79500f"],
			[CLUSTER_5_FILES[0], ".tooth-done", "color", "#26562f"],
			[CLUSTER_5_FILES[0], ".tooth-treatment", "color", "#3730a3"],
			[CLUSTER_5_FILES[1], ".endo-canal-gutta-percha", "stroke", "#dc2626"],
			[CLUSTER_5_FILES[3], ".sa-ai-badge, .imaging-row .sa-ai-badge", "background", "var(--palette-graphite-950)"],
			[CLUSTER_5_FILES[3], ".sa-ai-badge, .imaging-row .sa-ai-badge", "color", "var(--palette-teal-300)"],
		]);

		// Verify all 6 dark themes + scoped html.dark are covered in odontogram dark overrides
		for (const darkTheme of DARK_6_THEMES) {
			assert.ok(DARK_ODONTOGRAM_SELECTOR.includes(`[data-theme="${darkTheme}"]`));
		}
		assert.ok(DARK_ODONTOGRAM_SELECTOR.includes('html.dark:not([data-theme="light"])'));
	});

	it("2. Repo-wide scan across ALL apps/web/src/**/*.css finds EXACTLY 0 semantic fallbacks", () => {
		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		assert.deepEqual(
			collectDeclHits(allCss, STALE_SEMANTIC_FALLBACK_RE),
			[],
			"Expected 0 var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...) hits across entire apps/web/src CSS",
		);
	});

	it("3. icd10Results.css and materialBomsTable.css drop all 5 var(--warn-bg|--bad-bg, ...) fallbacks", () => {
		const parsed = BG_FALLBACK_2_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, WARN_BAD_BG_FALLBACK_RE),
			[],
			"Residual var(--warn-bg|--bad-bg, ...) fallback found in icd10Results.css / materialBomsTable.css",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[BG_FALLBACK_2_FILES[0], ".icd10-severity-badge.critical", "background", "var(--bad-bg)"],
			[BG_FALLBACK_2_FILES[0], ".icd10-severity-badge.high", "background", "var(--warn-bg)"],
			[BG_FALLBACK_2_FILES[1], ".material-boms-stock-warn", "background", "var(--warn-bg)"],
			[BG_FALLBACK_2_FILES[1], ".material-boms-stock-crit", "background", "var(--bad-bg)"],
			[BG_FALLBACK_2_FILES[1], ".material-boms-icon-btn-danger:hover", "background", "var(--bad-bg)"],
		];
		assert.equal(expectations.length, 5);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("4. Every referenced token resolves on :root and passes WCAG 2.1 AA (>=4.5:1) in all 11 live themes", () => {
		const requiredTokens = [
			"--warn-fg",
			"--bad-fg",
			"--info-fg",
			"--ok-bg",
			"--ok-border",
			"--ok-fg",
			"--warn-bg",
			"--bad-bg",
			"--info-bg",
			"--ink",
			"--muted",
			"--paper",
			"--paper-soft",
			"--paper-strong",
			"--bg",
		] as const;

		for (const tok of requiredTokens) {
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing ${tok} in ${theme}`);
			}
		}

		// Explicitly confirm each semantic color token is declared in all 11 theme blocks (not just :root)
		const themeExplicitTokens = ["--warn-fg", "--bad-fg", "--info-fg", "--ok-bg", "--ok-fg", "--warn-bg", "--bad-bg", "--info-bg"] as const;
		for (const theme of ALL_11_THEMES) {
			for (const tok of themeExplicitTokens) {
				assert.ok(
					PARSED_TOKENS.themeVars[theme]?.[tok],
					`Missing explicit ${tok} declaration in :root[data-theme="${theme}"]`,
				);
			}
		}

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--warn-fg", "--warn-bg"],
					["--bad-fg", "--bad-bg"],
					["--info-fg", "--info-bg"],
					["--warn-fg", "--paper"],
					["--warn-fg", "--paper-strong"],
					["--bad-fg", "--paper"],
					["--bad-fg", "--paper-strong"],
					["--info-fg", "--paper"],
					["--info-fg", "--paper-strong"],
					["--ink", "--warn-bg"],
					["--ink", "--bad-bg"],
					["--ink", "--paper-soft"],
					["--muted", "--paper-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative AST guards catch injected semantic fg/ok & warn/bad bg fallbacks", () => {
		const badSemantic = [
			{
				relPath: "odontogram.css",
				root: postcss.parse(
					".a { color: var(--bad-fg, #dc2626); border-color: var(--warn-fg, #b45309); background: var(--ok-bg, #dcfce7); }",
				),
			},
			{
				relPath: "shadow.css",
				root: postcss.parse(
					".b { color: var(--info-fg, #2563eb); border-color: color-mix(in srgb, var(--ok-border, #22c55e) 50%, transparent); }",
				),
			},
		];
		assert.equal(collectDeclHits(badSemantic, STALE_SEMANTIC_FALLBACK_RE).length, 5);

		const badBg = [
			{
				relPath: "icd10Results.css",
				root: postcss.parse(
					".a { background: var(--bad-bg, rgba(239, 68, 68, 0.15)); } .b { background: var(--warn-bg, #fef3c7); }",
				),
			},
		];
		assert.equal(collectDeclHits(badBg, WARN_BAD_BG_FALLBACK_RE).length, 2);

		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(
					".a { color: var(--warn-fg); border-color: var(--bad-fg); background: var(--bad-bg); } .b { background: var(--warn-bg); color: var(--info-fg); }",
				),
			},
		];
		assert.equal(collectDeclHits(clean, STALE_SEMANTIC_FALLBACK_RE).length, 0);
		assert.equal(collectDeclHits(clean, WARN_BAD_BG_FALLBACK_RE).length, 0);
	});
});
