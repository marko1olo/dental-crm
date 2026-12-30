/**
 * batch205CssFallbacksPart3AndFastPrintZero6G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 205:
 * 1. `fastPrintPart09.css` and `fastPrintPart11.css` drop the last 3 legacy
 *    `--paper-soft` / `--line` fallbacks, leaving 0 legacy fallbacks across all
 *    `components/documents/styles/fastPrint/*.css` files.
 * 2. All 18 non-odontogram/non-darkroom CSS files drop all 39
 *    `var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...)` fallbacks and
 *    bind bare canonical tokens (`--warn-fg`, `--bad-fg`, `--bad`, `--info-fg`, `--ok-bg`).
 * 3. Repo-wide semantic fallback ratchet drops from 58/23 to <= 19/5, with the
 *    only remaining hits strictly inside `odontogramStyles/*` and `shadowAnalyst*`.
 * 4. Every referenced token resolves on `:root` and across all 11 live themes of
 *    `01-tokens.css` and satisfies WCAG 2.1 AA (>= 4.5:1) for semantic fg/bg pairs
 *    and `--ink`/`--muted` on `--paper-soft`.
 * 5. Synthetic negative AST guards prove every detector catches injected regressions.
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
const FAST_PRINT_DIR = path.join(WEB_SRC, "components/documents/styles/fastPrint");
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

const FAST_PRINT_TAIL_FILES = [
	"components/documents/styles/fastPrint/fastPrintPart09.css",
	"components/documents/styles/fastPrint/fastPrintPart11.css",
] as const;

const CLUSTER_18_FILES = [
	"components/egisz/remdStyles/egiszShellAndLayout.css",
	"components/lab/guestPortal/styles/guestPortalShell.css",
	"components/leads/styles/mobileFeedActions.css",
	"components/marketing/romiStyles/marketingRomiBadgesAndTotals.css",
	"components/mdlp/mdlpScanning.css",
	"components/recalls/styles/recallStudio.css",
	"components/security/auditTrail.css",
	"components/visit/diaryStyles/clinicalDiarySomaticNorm.css",
	"styles/canonicalButtons.css",
	"styles/clinicOnboardingStyles/clinicOnboardingLegal.css",
	"styles/marketingStyles/marketingThemeTokens.css",
	"styles/modalStyles/clinicalContextBody.css",
	"styles/modalStyles/modalImagingViewerControls.css",
	"styles/modules/header.css",
	"styles/modules/mobile-patients-list.css",
	"styles/modules/workspace-continuity.css",
	"styles/patientsRedesignStyles/patientsRedesignBadges.css",
	"styles/visitViewStyles/visitStatusDotsAndWarnings.css",
] as const;

const ALLOWED_REMAINING_FILES = new Set([
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/odontogram/odontogramStyles/odontogramEndoShaders.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"styles/shadowAnalystStyles/shadowAnalystFindings.css",
	"styles/shadowAnalystStyles/shadowAnalystOdontogramHints.css",
]);

const FAST_PRINT_LEGACY_FALLBACK_RE = /var\(\s*--(?:line|muted|paper-soft|slate-100)\s*,/i;
const STALE_SEMANTIC_FALLBACK_RE = /var\(\s*--(?:warn-fg|bad-fg|info-fg|ok-bg|ok-border)\s*,/i;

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

describe("Batch 205: fastPrintPart09/11 legacy zero & 18-file semantic fallback cluster (6G)", () => {
	it("1. fastPrintPart09/11 drop the last 3 legacy fallbacks; all fastPrint/*.css files hit 0", () => {
		const allFastPrint = walkCssFiles(FAST_PRINT_DIR).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allFastPrint.length >= 11, `Expected >=11 fastPrint CSS files, got ${allFastPrint.length}`);
		assert.deepEqual(
			collectDeclHits(allFastPrint, FAST_PRINT_LEGACY_FALLBACK_RE),
			[],
			"Residual legacy fallback found in fastPrint/*.css",
		);

		const byPath = new Map(allFastPrint.map((item) => [item.relPath, item.root]));
		assertRuleDecls(byPath, [
			[FAST_PRINT_TAIL_FILES[0], ".fast-print-mobile-handle-wrap", "background", "var(--paper-soft)"],
			[FAST_PRINT_TAIL_FILES[1], ".fast-print-mobile-bottom-bar", "background", "var(--paper-soft)"],
			[FAST_PRINT_TAIL_FILES[1], ".fast-print-mobile-bottom-bar", "border-top", "1px solid var(--line)"],
		]);
	});

	it("2. All 18 non-odontogram/non-darkroom CSS files eliminate all 39 semantic fallbacks with exact bare tokens", () => {
		const parsed = CLUSTER_18_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, STALE_SEMANTIC_FALLBACK_RE),
			[],
			"Residual semantic fallback found in 18-file cluster",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[CLUSTER_18_FILES[0], ".egisz-nonblocking-banner", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[1], ".guest-portal-icon-wrapper", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[2], ".leads-mobile-existing-patient", "background", "var(--ok-bg)"],
			[CLUSTER_18_FILES[3], ".romi-badge.organic", "color", "var(--info-fg)"],
			[CLUSTER_18_FILES[3], ':is([data-theme="dark"], [data-theme="night"], .dark) .romi-badge.organic', "color", "var(--info-fg)"],
			[CLUSTER_18_FILES[4], ".mdlp-status-badge.verified", "background", "var(--ok-bg)"],
			[CLUSTER_18_FILES[4], ".mdlp-status-badge.warning", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[4], ".mdlp-status-badge.warning", "border-color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[4], ".mdlp-status-badge.expired, .mdlp-status-badge.invalid", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[4], ".mdlp-status-badge.expired, .mdlp-status-badge.invalid", "border-color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[5], ".recall-studio-badge--due", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[5], ".recall-studio-badge--due", "border-color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[6], ".audit-integrity-banner.valid", "background", "var(--ok-bg)"],
			[CLUSTER_18_FILES[6], ".audit-integrity-banner.invalid", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[6], ".audit-anomalies-header", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[6], ".audit-anomaly-item", "border-left", "3px solid var(--warn-fg)"],
			[CLUSTER_18_FILES[6], ".audit-anomaly-item.critical, .audit-anomaly-item.alert", "border-left-color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[6], ".audit-filter-toggle-btn.active", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[7], ".clinical-diary__btn--danger, .vde-043__btn--danger", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[7], ".clinical-diary__btn--danger:hover:not(:disabled), .vde-043__btn--danger:hover:not(:disabled)", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[8], ".dente-btn-danger", "color", "var(--bad)"],
			[CLUSTER_18_FILES[8], ".dente-btn-danger:hover:not(:disabled)", "border-color", "var(--bad)"],
			[CLUSTER_18_FILES[8], ".dente-btn-danger:hover:not(:disabled)", "color", "var(--bad)"],
			[CLUSTER_18_FILES[9], ".save-state-saved", "background", "var(--ok-bg)"],
			[CLUSTER_18_FILES[10], ":root", "--mkt-badge-ok-bg", "var(--ok-bg)"],
			[CLUSTER_18_FILES[10], ":root", "--mkt-badge-warn-fg", "var(--warn-fg)"],
			[CLUSTER_18_FILES[10], ":root", "--mkt-badge-danger-fg", "var(--bad-fg)"],
			[CLUSTER_18_FILES[11], "._ccm-warn", "border", "1px solid var(--warn-fg)"],
			[CLUSTER_18_FILES[11], "._ccm-warn", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[12], ".imaging-modal-ai-box", "border", "1px solid var(--warn-fg)"],
			[CLUSTER_18_FILES[12], ".imaging-modal-ai-box h4", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[13], ".dnt-pill-dot--online", "box-shadow", "0 0 0 2px var(--ok-bg)"],
			[CLUSTER_18_FILES[13], ".dnt-pill-dot--busy", "background", "var(--bad-fg)"],
			[CLUSTER_18_FILES[13], ".dnt-pill-dot--pause", "background", "var(--warn-fg)"],
			[CLUSTER_18_FILES[14], ".mobile-patient-advance-chip", "background", "var(--ok-bg)"],
			[CLUSTER_18_FILES[15], ".hero-call-guidance", "color", "var(--warn-fg)"],
			[CLUSTER_18_FILES[16], ".patient-allergy-badge, .allergy-indicator", "color", "var(--bad-fg)"],
			[CLUSTER_18_FILES[17], "._ccm-warn", "border", "1px solid var(--warn-fg)"],
			[CLUSTER_18_FILES[17], "._ccm-warn", "color", "var(--warn-fg)"],
		];
		assert.equal(expectations.length, 39);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("3. Repo-wide semantic fallback ratchet drops from 58/23 to <= 19/5 (only odontogram/shadowAnalyst left)", () => {
		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		const remaining = collectDeclHits(allCss, STALE_SEMANTIC_FALLBACK_RE);
		const remainingFiles = new Set(remaining.map((line) => line.split(":")[0] ?? ""));
		assert.ok(
			remaining.length <= 19,
			`Semantic fallback ratchet regressed: ${remaining.length} > 19\n${remaining.join("\n")}`,
		);
		assert.ok(
			remainingFiles.size <= 5,
			`Semantic fallback file count regressed: ${remainingFiles.size} > 5\n${[...remainingFiles].join("\n")}`,
		);
		for (const file of remainingFiles) {
			assert.ok(
				ALLOWED_REMAINING_FILES.has(file),
				`Unexpected file outside odontogram/shadowAnalyst still has semantic fallback: ${file}`,
			);
		}
	});

	it("4. All tokens used in migrated rules resolve and pass WCAG 2.1 AA (>=4.5:1) in all 11 live themes", () => {
		const requiredTokens = [
			"--warn-fg",
			"--bad-fg",
			"--bad",
			"--info-fg",
			"--ok-bg",
			"--ok-border",
			"--ok-fg",
			"--warn-bg",
			"--bad-bg",
			"--info-bg",
			"--paper-soft",
			"--line",
		] as const;

		for (const tok of requiredTokens) {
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
					["--bad", "--paper"],
					["--bad", "--paper-strong"],
					["--bad", "--bad-bg"],
					["--info-fg", "--info-bg"],
					["--warn-fg", "--paper"],
					["--bad-fg", "--paper"],
					["--info-fg", "--paper"],
					["--ink", "--paper-soft"],
					["--muted", "--paper-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative AST guards catch injected legacy & semantic fallbacks", () => {
		const badFastPrint = [
			{
				relPath: "components/documents/styles/fastPrint/fastPrintPart09.css",
				root: postcss.parse(".a { background: var(--paper-soft, #f8fafc); border-top: 1px solid var(--line, #e2e8f0); }"),
			},
		];
		assert.equal(collectDeclHits(badFastPrint, FAST_PRINT_LEGACY_FALLBACK_RE).length, 2);

		const badSemantic = [
			{
				relPath: "styles/modules/header.css",
				root: postcss.parse(
					".a { color: var(--warn-fg, #d97706); background: var(--ok-bg, rgba(16,185,129,0.1)); border-color: var(--bad-fg, #ef4444); }",
				),
			},
			{
				relPath: "styles/marketingStyles/marketingThemeTokens.css",
				root: postcss.parse(":root { --x: var(--info-fg, #0284c7); --y: var(--ok-border, #22c55e); }"),
			},
		];
		assert.equal(collectDeclHits(badSemantic, STALE_SEMANTIC_FALLBACK_RE).length, 5);

		// Clean bare tokens must produce 0 hits
		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(".a { color: var(--warn-fg); background: var(--ok-bg); border-top: 1px solid var(--line); }"),
			},
		];
		assert.equal(collectDeclHits(clean, FAST_PRINT_LEGACY_FALLBACK_RE).length, 0);
		assert.equal(collectDeclHits(clean, STALE_SEMANTIC_FALLBACK_RE).length, 0);
	});
});
