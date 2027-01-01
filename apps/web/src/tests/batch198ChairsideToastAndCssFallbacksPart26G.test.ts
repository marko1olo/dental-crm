/**
 * batch198ChairsideToastAndCssFallbacksPart26G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 198:
 * 1. `chairside-ergonomics.css` is purified to the live Privacy Shield rule (0 dead toast/badge rules,
 *    0 `!important`, wired in `styles/index.css` `layer(overrides)`), masks `.dente-money` /
 *    `mobile-patient-balance-value` / `[data-privacy-auto-masked="true"]`, excludes privacy exit buttons
 *    and `[data-testid="global-toast"]`, and provides a GPU-free `.low-spec-mode` fallback;
 *    `shadowAnalystMobile.css` preserves the 158px sticky-CTA clearance contract.
 * 2. `fastPrintPart01..04.css` drop all 19 legacy fallbacks for `--line`, `--muted`, `--paper-soft`,
 *    and `--slate-100`; every bare token resolves in `:root` and all 11 live themes.
 * 3. All 9 semantic fallback cluster CSS files (`curatorFiltersAndQueue.css`, `executiveDashboardTables.css`,
 *    `execKpiCards.css`, `mobileExecPaymentBreakdown.css`, `mobileExecTiles.css`, `icd10Results.css`,
 *    `icd10ToothBinding.css`, `materialBomsTable.css`, `sanpinTables.css`) drop all 20
 *    `var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...)` fallbacks.
 * 4. Every semantic token pair (`--ok-fg/--ok-bg`, `--warn-fg/--warn-bg`, `--bad-fg/--bad-bg`,
 *    `--info-fg/--info-bg`, and foregrounds on `--paper`/`--paper-strong`) passes WCAG 2.1 AA (>=4.5:1)
 *    across all 11 themes of `01-tokens.css`.
 * 5. Synthetic negative AST guards prove each detector catches injected regressions.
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

const FAST_PRINT_4_FILES = [
	"components/documents/styles/fastPrint/fastPrintPart01.css",
	"components/documents/styles/fastPrint/fastPrintPart02.css",
	"components/documents/styles/fastPrint/fastPrintPart03.css",
	"components/documents/styles/fastPrint/fastPrintPart04.css",
] as const;

const CLUSTER_9_FILES = [
	"components/analytics/curatorStyles/curatorFiltersAndQueue.css",
	"components/analytics/executiveDashboardTables.css",
	"components/analytics/executiveStyles/execKpiCards.css",
	"components/analytics/executiveStyles/mobileExecPaymentBreakdown.css",
	"components/analytics/executiveStyles/mobileExecTiles.css",
	"components/diagnostics/icd10/styles/icd10Results.css",
	"components/diagnostics/icd10/styles/icd10ToothBinding.css",
	"components/inventory/styles/materialBomsTable.css",
	"components/sanpin/styles/sanpinTables.css",
] as const;

const FAST_PRINT_LEGACY_FALLBACK_RE = /var\(\s*--(?:line|muted|paper-soft|slate-100)\s*,/i;
const STALE_SEMANTIC_FALLBACK_RE = /var\(\s*--(?:warn-fg|bad-fg|info-fg|ok-bg|ok-border)\s*,/i;
const PRIVACY_MASK_REQUIRED_TARGETS = [
	".dente-money",
	'[data-testid="mobile-patient-balance-value"]',
	'[data-testid="patient-financial-balance"]',
	'[data-testid="doctor-salary-card"]',
	'[data-privacy-auto-masked="true"]',
	'[data-privacy-sensitive="true"]',
] as const;
const PRIVACY_EXEMPT_REQUIRED_GUARDS = [
	"#topbar-patient-privacy-btn",
	'[data-testid="topbar-patient-privacy-btn"]',
	'[data-testid="privacy-shield-active-indicator"]',
	'[data-testid="global-toast"]',
	".sa-toast",
] as const;
const DEAD_CHAIRSIDE_SELECTORS = [
	".chairside-toast-container",
	".chairside-toast-card",
	".chairside-privacy-bottom-badge",
	".chairside-privacy-pill",
	"chairside-ergonomics-host",
	"chairsideToastSlideUp",
	"chairsidePulse",
] as const;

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

function collectDeclHits(files: readonly { readonly relPath: string; readonly root: Root }[], re: RegExp): string[] {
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
		if (node.type === "decl") map.set(node.prop.trim().toLowerCase(), node.value.trim());
	});
	return map;
}

function findPrivacyShieldIssues(root: Root, label: string): string[] {
	const issues: string[] = [];
	const rules: Rule[] = [];
	root.walkRules((rule) => rules.push(rule));
	const blurRule = rules.find((r) => getDeclMap(r).get("filter") === "blur(8px)");
	if (!blurRule) {
		issues.push(`${label}: missing Privacy Shield filter: blur(8px) rule`);
	} else {
		const normSel = blurRule.selector.replace(/\s+/g, " ").trim();
		for (const target of PRIVACY_MASK_REQUIRED_TARGETS) {
			if (!normSel.includes(target)) {
				issues.push(`${label}: blur rule missing target ${target}`);
			}
		}
		for (const guard of PRIVACY_EXEMPT_REQUIRED_GUARDS) {
			if (!normSel.includes(`:not(${guard})`)) {
				issues.push(`${label}: blur rule missing :not(${guard}) exemption`);
			}
		}
	}
	const lowSpecRule = rules.find(
		(r) =>
			r.selector.includes(".low-spec-mode") &&
			getDeclMap(r).get("filter") === "none" &&
			getDeclMap(r).get("color") === "transparent",
	);
	if (!lowSpecRule) {
		issues.push(`${label}: missing GPU-free .low-spec-mode privacy mask fallback`);
	}
	root.walkDecls((decl) => {
		if (decl.important) {
			issues.push(`${label}: forbidden !important on ${decl.prop}: ${decl.value}`);
		}
	});
	const raw = root.toString();
	for (const dead of DEAD_CHAIRSIDE_SELECTORS) {
		if (raw.includes(dead)) {
			issues.push(`${label}: dead selector remains: ${dead}`);
		}
	}
	return issues;
}

describe("Batch 198 (updated Batch 211): Live Privacy Shield CSS, fastPrintPart01..04 legacy zero & 9-file semantic cluster (6G)", () => {
	it("1. chairside-ergonomics.css ships live Privacy Shield without !important or dead toast rules, and shadowAnalystMobile keeps 158px sticky-CTA clearance", () => {
		const chairsideRoot = parseCss("styles/modules/chairside-ergonomics.css");
		assert.deepEqual(findPrivacyShieldIssues(chairsideRoot, "chairside-ergonomics.css"), []);

		// Confirm mobile sticky CTA height stays aligned with shadowAnalystMobile.css SSOT
		const mobileSaRoot = parseCss("styles/shadowAnalystStyles/shadowAnalystMobile.css");
		let saStickyBottom = "";
		mobileSaRoot.walkAtRules("media", (at) => {
			if (at.params.trim() === "(max-width: 767.98px)") {
				at.walkRules((rule) => {
					if (rule.selector.includes('[data-mobile-sticky-cta="true"]')) {
						saStickyBottom = getDeclMap(rule).get("bottom") ?? "";
					}
				});
			}
		});
		assert.equal(saStickyBottom, "calc(var(--bottom-nav-height, 68px) + 90px + env(safe-area-inset-bottom, 0px))");
	});

	it("2. fastPrintPart01..04.css eliminate all 19 legacy --line/--muted/--paper-soft/--slate-100 fallbacks", () => {
		const parsed = FAST_PRINT_4_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, FAST_PRINT_LEGACY_FALLBACK_RE),
			[],
			"Residual legacy fallback found in fastPrintPart01..04.css",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[FAST_PRINT_4_FILES[0], ".fast-print-modal-container", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[0], ".fast-print-header", "border-bottom", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[0], ".fast-print-header", "background", "var(--paper-soft)"],
			[FAST_PRINT_4_FILES[0], ".fast-print-tabs-strip", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[1], ".fast-print-tab-btn", "color", "var(--muted)"],
			[FAST_PRINT_4_FILES[1], ".fast-print-close-btn", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[1], ".fast-print-close-btn", "color", "var(--muted)"],
			[FAST_PRINT_4_FILES[1], ".fast-print-subbar", "border-bottom", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-subbar-label", "color", "var(--muted)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-format-pills", "background", "var(--paper-soft)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-format-pills", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-pill-btn", "color", "var(--muted)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-landlord-btn", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-landlord-btn", "background", "var(--paper-soft)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-landlord-drawer", "border-bottom", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-landlord-drawer", "background", "var(--paper-soft)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-field-label", "color", "var(--muted)"],
			[FAST_PRINT_4_FILES[2], ".fast-print-input", "border", "1px solid var(--line)"],
			[FAST_PRINT_4_FILES[3], ".fast-print-preview-scroll", "background", "var(--slate-100)"],
		];
		assert.equal(expectations.length, 19);
		const byPath = new Map(parsed.map((item) => [item.relPath, item.root]));
		for (const [relPath, sel, prop, expected] of expectations) {
			const root = byPath.get(relPath);
			assert.ok(root, `Missing AST for ${relPath}`);
			let matchedRule: Rule | null = null;
			root.walkRules((rule) => {
				if (matchedRule === null && rule.selector.replace(/\s+/g, " ").trim() === sel) {
					matchedRule = rule;
				}
			});
			assert.ok(matchedRule, `Missing rule ${sel} in ${relPath}`);
			assert.equal(getDeclMap(matchedRule).get(prop), expected, `${relPath} ${sel} ${prop}`);
		}

		for (const tok of ["--line", "--muted", "--paper-soft", "--slate-100", "--paper-canvas"]) {
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing ${tok} in ${theme}`);
			}
		}
	});

	it("3. All 9 semantic fallback cluster CSS files have 0 stale fallbacks & bind bare tokens; global ratchet <= 58", () => {
		const clusterParsed = CLUSTER_9_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(clusterParsed, STALE_SEMANTIC_FALLBACK_RE),
			[],
			"Residual semantic fallback found in 9-file cluster",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[CLUSTER_9_FILES[0], ".curator-toggle-filter-btn.active", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[0], ".curator-toggle-filter-btn.active", "border-color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[1], ".rank-badge.rank-1", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[2], ".executive-pill-warning", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[3], ".segment-deposit", "background", "var(--warn-fg)"],
			[CLUSTER_9_FILES[3], ".dot-deposit", "background", "var(--warn-fg)"],
			[CLUSTER_9_FILES[4], ".exec-tile-icon.icon-amber", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[5], ".icd10-severity-badge.critical", "color", "var(--bad-fg)"],
			[CLUSTER_9_FILES[5], ".icd10-severity-badge.critical", "border", "1px solid var(--bad-fg)"],
			[CLUSTER_9_FILES[5], ".icd10-severity-badge.high", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[5], ".icd10-severity-badge.high", "border", "1px solid var(--warn-fg)"],
			[CLUSTER_9_FILES[5], ".icd10-severity-badge.low", "background", "var(--ok-bg)"],
			[CLUSTER_9_FILES[6], ".icd10-tooth-required-star", "color", "var(--bad-fg)"],
			[CLUSTER_9_FILES[7], ".material-boms-stock-ok", "background", "var(--ok-bg)"],
			[CLUSTER_9_FILES[7], ".material-boms-stock-warn", "color", "var(--warn-fg)"],
			[CLUSTER_9_FILES[7], ".material-boms-stock-crit", "color", "var(--bad-fg)"],
			[CLUSTER_9_FILES[7], ".material-boms-icon-btn-danger:hover", "color", "var(--bad-fg)"],
			[CLUSTER_9_FILES[7], ".material-boms-icon-btn-danger:hover", "border-color", "var(--bad-fg)"],
			[CLUSTER_9_FILES[8], ".sanpin-progress-fill.warning", "background", "var(--warn-fg)"],
			[CLUSTER_9_FILES[8], ".sanpin-progress-fill.expired", "background", "var(--bad-fg)"],
		];
		assert.equal(expectations.length, 20);
		const byPath = new Map(clusterParsed.map((item) => [item.relPath, item.root]));
		for (const [relPath, sel, prop, expected] of expectations) {
			const root = byPath.get(relPath);
			assert.ok(root, `Missing AST for ${relPath}`);
			let matchedRule: Rule | null = null;
			root.walkRules((rule) => {
				if (matchedRule === null && rule.selector.replace(/\s+/g, " ").trim() === sel) {
					matchedRule = rule;
				}
			});
			assert.ok(matchedRule, `Missing rule ${sel} in ${relPath}`);
			assert.equal(getDeclMap(matchedRule).get(prop), expected, `${relPath} ${sel} ${prop}`);
		}

		// Repo-wide ratchet: down from 78 declarations (32 files) to <= 58 (23 files)
		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		const remaining = collectDeclHits(allCss, STALE_SEMANTIC_FALLBACK_RE);
		assert.ok(
			remaining.length <= 58,
			`Semantic fallback ratchet regressed: ${remaining.length} > 58\n${remaining.join("\n")}`,
		);
	});

	it("4. All semantic tokens resolve and satisfy WCAG 2.1 AA (>=4.5:1) across all 11 live themes", () => {
		for (const tok of ["--warn-fg", "--bad-fg", "--info-fg", "--ok-bg", "--ok-border", "--ok-fg", "--warn-bg", "--bad-bg", "--info-bg"]) {
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing ${tok} in ${theme}`);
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
					["--bad-fg", "--paper"],
					["--info-fg", "--paper"],
					["--warn-fg", "--paper-strong"],
					["--bad-fg", "--paper-strong"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} semantic WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative AST guards catch !important privacy mask, dead selectors, missing exemptions & stale fallbacks", () => {
		const badPrivacy = postcss.parse(
			'[data-dente-privacy-shield="active"] .dente-money { filter: blur(8px) !important; } .chairside-toast-card { color: var(--ink); }',
		);
		const privacyIssues = findPrivacyShieldIssues(badPrivacy, "bad.css");
		assert.ok(privacyIssues.some((i) => i.includes("!important")));
		assert.ok(privacyIssues.some((i) => i.includes('[data-testid="global-toast"]')));
		assert.ok(privacyIssues.some((i) => i.includes("#topbar-patient-privacy-btn")));
		assert.ok(privacyIssues.some((i) => i.includes(".low-spec-mode")));
		assert.ok(privacyIssues.some((i) => i.includes(".chairside-toast-card")));

		const badFastPrint = [
			{
				relPath: "fp.css",
				root: postcss.parse(".a { border: 1px solid var(--line, #e2e8f0); color: var(--muted, #64748b); background: var(--paper-soft, #f8fafc); }"),
			},
		];
		assert.equal(collectDeclHits(badFastPrint, FAST_PRINT_LEGACY_FALLBACK_RE).length, 3);

		const badSemantic = [
			{
				relPath: "sem.css",
				root: postcss.parse(".x { color: var(--warn-fg, #f59e0b); border: 1px solid var(--bad-fg, #ef4444); background: var(--ok-bg, #dcfce7); }"),
			},
		];
		assert.equal(collectDeclHits(badSemantic, STALE_SEMANTIC_FALLBACK_RE).length, 3);
	});
});
