/**
 * batch275CssStatusFallbacksStylesWave16G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 275:
 * 1. All 9 CSS files under `apps/web/src/styles/` drop all 14 dead fallback declarations
 *    for `var(--warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft, ...)`
 *    and bind bare canonical tokens (`--warn-border`, `--bad-line`, `--bad-soft`, `--rust-soft`, `--danger-soft`).
 * 2. Directory-wide PostCSS AST scan across ALL `apps/web/src/styles/**\/*.css` hits EXACTLY 0
 *    fallbacks for those 7 tokens, and none of the 9 target files contain typo theme selectors
 *    (`calm-teal`, `cyber-xray`, `[data-theme="xray"]`).
 * 3. `01-tokens.css` resolves all 6 real tokens (`--warn-border`, `--bad-line`, `--bad-soft`,
 *    `--rust-soft`, `--warning-soft`, `--danger-soft`) across `:root` and all 11 live themes,
 *    keeps ghost token `--bad-border` strictly absent across `:root` and all 11 themes, and
 *    defines every `var(--...)` referenced anywhere inside the 9 target CSS files.
 * 4. Affected status foreground/background pairs pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes
 *    over `--bg`, `--paper`, `--paper-soft`, and `--paper-strong`, and border tokens parse cleanly.
 * 5. Synthetic negative PostCSS AST guards prove detectors catch fallbacks for all 7 tokens,
 *    undefined `var(--...)` tokens, and typo theme selectors while sparing clean bare tokens.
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

const TARGET_9_CSS_FILES = [
	"styles/canonicalButtons.css",
	"styles/inventoryStyles/desktopStockActions.css",
	"styles/inventoryStyles/desktopStockBadges.css",
	"styles/modules/components/button-primitives.css",
	"styles/modules/components/button-tokens.css",
	"styles/modules/patient-communications.css",
	"styles/modules/workspace-continuity.css",
	"styles/onboardingStyles/onboardingStepChairs.css",
	"styles/patientsRedesignStyles/patientsRedesignBadges.css",
] as const;

const DEFINED_6_STATUS_TOKENS = [
	"--warn-border",
	"--bad-line",
	"--bad-soft",
	"--rust-soft",
	"--warning-soft",
	"--danger-soft",
] as const;

const STATUS_FALLBACK_RE =
	/var\(\s*--(?:warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft)\s*,/i;
const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;
const THEME_TYPO_RE = /\[data-theme=["'](?:calm-teal|cyber-xray|xray)["']\]/i;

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

function collectThemeTypoSelectors(
	files: readonly { readonly relPath: string; readonly root: Root }[],
): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkRules((rule) => {
			if (THEME_TYPO_RE.test(rule.selector)) {
				hits.push(`${relPath}:${rule.source?.start?.line ?? 0} ${rule.selector}`);
			}
		});
	}
	return hits;
}

function collectUndefinedVarTokens(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	tokens: typeof PARSED_TOKENS,
): string[] {
	const missing: string[] = [];
	for (const { relPath, root } of files) {
		const localDefs = new Set<string>();
		root.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) localDefs.add(decl.prop.trim());
		});
		root.walkDecls((decl) => {
			for (const match of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
				const tokenName = match[1];
				if (!tokenName || localDefs.has(tokenName)) continue;
				if (!resolveToken(tokens, tokenName, null)) {
					missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (:root)`);
					continue;
				}
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(tokens, tokenName, theme)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (${theme})`);
					}
				}
			}
		});
	}
	return missing;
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
		const matchedValues: string[] = [];
		root.walkRules((rule) => {
			if (rule.selector.replace(/\s+/g, " ").trim() !== sel) return;
			const val = getDeclMap(rule).get(prop);
			if (val !== undefined) matchedValues.push(val);
		});
		assert.ok(matchedValues.length >= 1, `Missing ${prop} in rule "${sel}" of ${relPath}`);
		for (const actual of matchedValues) {
			assert.equal(actual, expected, `${relPath} ${sel} ${prop}`);
		}
	}
}

describe("Batch 275: styles/ status token fallbacks wave 1 & 11-theme invariant (6G)", () => {
	it("1. All 9 target CSS files drop all 14 dead status fallbacks and bind bare canonical tokens", () => {
		const parsed = TARGET_9_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found in the 9 target CSS files",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[TARGET_9_CSS_FILES[0], ".dente-btn-danger", "border-color", "var(--bad-line)"],
			[TARGET_9_CSS_FILES[0], ".dente-btn-danger:hover:not(:disabled)", "background", "var(--bad-soft)"],
			[TARGET_9_CSS_FILES[0], ".danger-button, .btn-danger, .dente-btn-danger", "border", "1px solid var(--bad-line)"],
			[
				TARGET_9_CSS_FILES[0],
				".danger-button:hover:not(:disabled), .btn-danger:hover:not(:disabled), .dente-btn-danger:hover:not(:disabled)",
				"background",
				"var(--bad-soft)",
			],
			[TARGET_9_CSS_FILES[1], ".inventory-action-btn.writeoff", "border-color", "var(--bad-line)"],
			[TARGET_9_CSS_FILES[1], ".inventory-action-btn.writeoff:hover", "background", "var(--bad-soft)"],
			[TARGET_9_CSS_FILES[2], ".inventory-stock-badge.low", "border", "1px solid var(--bad-line)"],
			[
				TARGET_9_CSS_FILES[3],
				".danger-button, .btn-danger, .btn-danger-action, button.danger-button, button.btn-danger, a.danger-button",
				"background",
				"var(--rust-soft)",
			],
			[
				TARGET_9_CSS_FILES[3],
				".danger-button:hover:not(:disabled), .btn-danger:hover:not(:disabled), button.danger-button:hover:not(:disabled), button.btn-danger:hover:not(:disabled), a.danger-button:hover:not(:disabled)",
				"background",
				"var(--rust-soft)",
			],
			[TARGET_9_CSS_FILES[4], ":root", "--rose-soft", "var(--rust-soft)"],
			[TARGET_9_CSS_FILES[5], ".priority-urgent", "background", "var(--danger-soft)"],
			[TARGET_9_CSS_FILES[6], ".hero-call-guidance", "border", "1px solid var(--warn-border)"],
			[TARGET_9_CSS_FILES[7], ".chair-delete-btn:hover:not(:disabled)", "background", "var(--danger-soft)"],
			[TARGET_9_CSS_FILES[8], ".patient-allergy-badge, .allergy-indicator", "border", "1px solid var(--bad-line)"],
		];
		assert.equal(expectations.length, 14);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("2. Directory-wide PostCSS AST scan across ALL apps/web/src/styles/**/*.css hits 0 status fallbacks and 0 typo theme selectors", () => {
		const allStyles = walkCssFiles(STYLES_DIR).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allStyles.length >= 200, `Expected >=200 styles CSS files, got ${allStyles.length}`);
		assert.deepEqual(
			collectDeclHits(allStyles, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found inside apps/web/src/styles/**",
		);
		assert.deepEqual(
			collectThemeTypoSelectors(allStyles),
			[],
			"Typo theme selector (calm-teal/cyber-xray/xray) found inside apps/web/src/styles/**",
		);
	});

	it("3. 01-tokens.css defines the 6 real status tokens across all 11 themes, keeps ghost --bad-border absent, and covers every var(--...) in all 9 files", () => {
		for (const tok of DEFINED_6_STATUS_TOKENS) {
			const rootResolved = resolveToken(PARSED_TOKENS, tok, null);
			assert.ok(rootResolved && rootResolved.value.trim().length > 0, `Missing ${tok} on :root`);
			parseColor(rootResolved.value);
			for (const theme of ALL_11_THEMES) {
				const resolved = resolveToken(PARSED_TOKENS, tok, theme);
				assert.ok(resolved && resolved.value.trim().length > 0, `Missing ${tok} in theme ${theme}`);
				parseColor(resolved.value);
			}
		}

		assert.equal(
			resolveToken(PARSED_TOKENS, "--bad-border", null),
			null,
			"Ghost token --bad-border must remain absent on :root (see batch214)",
		);
		for (const theme of ALL_11_THEMES) {
			assert.equal(
				resolveToken(PARSED_TOKENS, "--bad-border", theme),
				null,
				`Ghost token --bad-border must remain absent in theme ${theme} (see batch214)`,
			);
		}

		const parsed9 = TARGET_9_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectUndefinedVarTokens(parsed9, PARSED_TOKENS),
			[],
			"Found undefined var(--...) token reference in one of the 9 target CSS files",
		);
	});

	it("4. Affected status fg/bg pairs satisfy WCAG 2.1 AA (>= 4.5:1) across all 11 live themes", () => {
		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--bad-fg", "--bad-soft"],
					["--bad", "--bad-soft"],
					["--bad", "--paper"],
					["--rust", "--rust-soft"],
					["--danger", "--danger-soft"],
					["--ink", "--danger-soft"],
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--warning-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} status WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative PostCSS AST guards catch all 7 fallbacks, undefined tokens, and typo theme selectors", () => {
		const injectedFallbacks = [
			{
				relPath: "injected.css",
				root: postcss.parse(
					[
						".a { border-color: var(--warn-border, rgba(217, 119, 6, 0.3)); }",
						".b { border-color: var(--bad-border, #ef4444); }",
						".c { border-color: var(--bad-line, rgba(239, 68, 68, 0.25)); }",
						".d { background: var(--bad-soft, rgba(239, 68, 68, 0.2)); }",
						".e { background: var(--rust-soft, rgba(239, 68, 68, 0.1)); }",
						".f { background: var(--warning-soft, #fef3c7); }",
						".g { background: var(--danger-soft, var(--paper)); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectDeclHits(injectedFallbacks, STATUS_FALLBACK_RE).length, 7);

		const injectedUndefined = [
			{
				relPath: "undef.css",
				root: postcss.parse(".x { outline-color: var(--nonexistent-status-token); }"),
			},
		];
		const missingTokens = collectUndefinedVarTokens(injectedUndefined, PARSED_TOKENS);
		assert.ok(missingTokens.length >= 1);
		assert.ok(missingTokens[0]?.includes("--nonexistent-status-token"));

		const injectedTypo = [
			{
				relPath: "typo.css",
				root: postcss.parse(
					'[data-theme="calm-teal"] .a {} [data-theme="cyber-xray"] .b {} [data-theme="xray"] .c {}',
				),
			},
		];
		assert.equal(collectThemeTypoSelectors(injectedTypo).length, 3);

		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(
					':root[data-theme="calm_teal"] .ok { border-color: var(--warn-border); background: var(--bad-soft); }',
				),
			},
		];
		assert.equal(collectDeclHits(clean, STATUS_FALLBACK_RE).length, 0);
		assert.deepEqual(collectUndefinedVarTokens(clean, PARSED_TOKENS), []);
		assert.deepEqual(collectThemeTypoSelectors(clean), []);
	});
});
