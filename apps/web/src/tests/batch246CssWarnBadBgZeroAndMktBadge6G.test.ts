/**
 * batch246CssWarnBadBgZeroAndMktBadge6G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 246:
 * 1. All 24 migrated prod CSS files drop all 36 `var(--warn-bg, ...)` (20) and
 *    `var(--bad-bg, ...)` (16) fallback literals and bind bare semantic tokens.
 * 2. Repo-wide PostCSS AST scan across ALL `apps/web/src/**\/*.css` hits EXACTLY 0
 *    for `var(--warn-bg, ...)` and `var(--bad-bg, ...)`.
 * 3. `01-tokens.css` defines `--warn-bg`, `--bad-bg`, `--ok-bg`, `--warn-fg`,
 *    `--bad-fg`, `--ok-fg` explicitly on `:root` and all 11 live themes with
 *    WCAG 2.1 AA (>= 4.5:1) across `--bg`, `--paper`, `--paper-soft`, `--paper-strong`.
 * 4. `marketingThemeTokens.css` maps all 6 `--mkt-badge-{ok,warn,danger}-{bg,fg}`
 *    tokens strictly to bare semantic variables on `:root`, eliminates all raw dark
 *    overrides (`#34d399`, `#fbbf24`, `#f87171`, `rgba(..., 0.2)`), and passes
 *    WCAG 2.1 AA (>= 4.5:1) across all 6 dark themes over `--paper` & `--paper-strong`.
 * 5. Synthetic negative AST guards prove both detectors catch injected fallbacks
 *    and raw dark `--mkt-badge-*` overrides while sparing clean bare tokens.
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

const TARGET_24_CSS_FILES = [
	"components/dashboard/doctorKickoff/kickoffLayout.css",
	"components/egisz/remdStyles/egiszShellAndLayout.css",
	"components/emr/emrStyles/emrDiagnosisAndBlack.css",
	"components/mdlp/mdlpScanning.css",
	"components/odontogram/odontogramStyles/odontogramEndoShaders.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/recalls/styles/recallStudio.css",
	"components/security/auditTrail.css",
	"styles/documentStyles/documentsThemeTokens.css",
	"styles/marketingStyles/marketingThemeTokens.css",
	"styles/modalStyles/clinicalContextBody.css",
	"styles/modalStyles/modalImagingViewerControls.css",
	"styles/modules/header.css",
	"styles/modules/workspace-continuity.css",
	"styles/shadowAnalystStyles/shadowAnalystFindings.css",
	"styles/visitViewStyles/visitStatusDotsAndWarnings.css",
	"components/lab/guestPortal/styles/guestPortalShell.css",
	"components/visit/diaryStyles/clinicalDiarySomaticNorm.css",
	"styles/canonicalButtons.css",
	"styles/clinicOnboardingStyles/clinicOnboardingLegal.css",
	"styles/modules/components/button-tokens.css",
	"styles/patientsRedesignStyles/patientsRedesignBadges.css",
	"styles/visitViewStyles/visitClinicalRulesAndDictation.css",
] as const;

const WARN_BAD_BG_FALLBACK_RE = /var\(\s*--(?:warn-bg|bad-bg)\s*,/i;
const MKT_BADGE_RAW_DARK_RE = /(?:#34d399|#fbbf24|#f87171|rgba\(\s*(?:16,\s*185,\s*129|245,\s*158,\s*11|239,\s*68,\s*68)\s*,\s*0\.2\s*\))/i;
const MKT_BADGE_PROPS = [
	"--mkt-badge-ok-bg",
	"--mkt-badge-ok-fg",
	"--mkt-badge-warn-bg",
	"--mkt-badge-warn-fg",
	"--mkt-badge-danger-bg",
	"--mkt-badge-danger-fg",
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

function findDarkMktBadgeIssues(root: Root): string[] {
	const issues: string[] = [];
	root.walkRules((rule) => {
		const normalizedSel = rule.selector.replace(/\s+/g, " ").trim();
		const isThemeRule = normalizedSel.includes("[data-theme=");
		rule.each((node) => {
			if (node.type !== "decl") return;
			const prop = node.prop.trim().toLowerCase();
			if (!prop.startsWith("--mkt-badge-")) return;
			const val = node.value.trim();
			if (isThemeRule) {
				issues.push(`unexpected theme override ${normalizedSel} ${prop}: ${val}`);
			}
			if (MKT_BADGE_RAW_DARK_RE.test(val)) {
				issues.push(`raw dark literal ${normalizedSel} ${prop}: ${val}`);
			}
		});
	});
	return issues;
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

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

describe("Batch 246: warn-bg/bad-bg CSS fallback zero & marketing badge token cleanup (6G)", () => {
	it("1. All 24 target CSS files drop all 36 var(--warn-bg|--bad-bg, ...) fallbacks and bind bare semantic tokens", () => {
		const parsed = TARGET_24_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, WARN_BAD_BG_FALLBACK_RE),
			[],
			"Residual var(--warn-bg|--bad-bg, ...) fallback found in 24 target CSS files",
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			[TARGET_24_CSS_FILES[0], ".doctor-kickoff-telemetry.telemetry-offline", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[1], ".egisz-nonblocking-banner", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[2], ".emr-studio-status-badge.pending", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[3], ".mdlp-status-badge.warning", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[3], ".mdlp-status-badge.expired, .mdlp-status-badge.invalid", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[4], ".tooth-menu-btn.pulpitis", "background-color", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[4], ".tooth-menu-btn.pulpitis:hover", "background-color", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[5], ".tooth-menu-btn.implant", "background-color", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[5], ".tooth-menu-btn.implant:hover", "background-color", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[6], ".tooth-menu-btn.caries", "background-color", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[6], ".tooth-menu-btn.caries:hover", "background-color", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[7], ".recall-studio-badge--due", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[8], ".audit-integrity-banner.invalid", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[8], ".audit-anomalies-box", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[8], ".audit-anomalies-box", "border", "1px solid var(--warn-bg)"],
			[TARGET_24_CSS_FILES[8], ".audit-filter-toggle-btn.active", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[9], ":root", "--doc-badge-draft-bg", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[10], ":root", "--mkt-badge-warn-bg", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[10], ":root", "--mkt-badge-danger-bg", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[11], "._ccm-warn", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[12], ".imaging-modal-ai-box", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[13], ".dnt-pill-dot--busy", "box-shadow", "0 0 0 2px var(--bad-bg)"],
			[TARGET_24_CSS_FILES[13], ".dnt-pill-dot--pause", "box-shadow", "0 0 0 2px var(--warn-bg)"],
			[TARGET_24_CSS_FILES[14], ".hero-call-guidance", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[15], ".sa-badge-risk", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[15], ".sa-allergy-alert", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[16], "._ccm-warn", "background", "var(--warn-bg)"],
			[TARGET_24_CSS_FILES[17], ".guest-portal-icon-wrapper", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[18], ".clinical-diary__btn--danger, .vde-043__btn--danger", "border-color", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[18], ".clinical-diary__btn--danger:hover:not(:disabled), .vde-043__btn--danger:hover:not(:disabled)", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[19], ".dente-btn-danger", "border-color", "var(--bad-line, var(--rust-soft, var(--bad-bg)))"],
			[TARGET_24_CSS_FILES[19], ".dente-btn-danger:hover:not(:disabled)", "background", "var(--bad-soft, var(--bad-bg))"],
			[TARGET_24_CSS_FILES[20], ".save-state-error", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[21], ":root", "--rose-soft", "var(--rust-soft, var(--bad-bg))"],
			[TARGET_24_CSS_FILES[22], ".patient-allergy-badge, .allergy-indicator", "background", "var(--bad-bg)"],
			[TARGET_24_CSS_FILES[23], ".recording-icon-pulse", "background-color", "var(--bad-bg)"],
		];
		assert.equal(expectations.length, 36);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("2. Repo-wide PostCSS AST scan across ALL apps/web/src/**/*.css finds EXACTLY 0 var(--warn-bg|--bad-bg, ...) hits", () => {
		const allCss = walkCssFiles(WEB_SRC).map((fullPath) => ({
			relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.ok(allCss.length >= 1100, `Expected >=1100 CSS files, got ${allCss.length}`);
		assert.deepEqual(
			collectDeclHits(allCss, WARN_BAD_BG_FALLBACK_RE),
			[],
			"Expected 0 var(--warn-bg|--bad-bg, ...) hits across entire apps/web/src CSS",
		);
	});

	it("3. 01-tokens.css defines --warn-bg/--bad-bg/--ok-bg/--warn-fg/--bad-fg/--ok-fg in all 11 themes with WCAG AA >= 4.5:1", () => {
		const explicitTokens = ["--warn-bg", "--bad-bg", "--ok-bg", "--warn-fg", "--bad-fg", "--ok-fg"] as const;
		for (const tok of explicitTokens) {
			assert.ok(PARSED_TOKENS.rootVars[tok], `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(
					PARSED_TOKENS.themeVars[theme]?.[tok],
					`Missing explicit ${tok} in :root[data-theme="${theme}"]`,
				);
			}
		}

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--warn-fg", "--warn-bg"],
					["--bad-fg", "--bad-bg"],
					["--ok-fg", "--ok-bg"],
					["--ink", "--warn-bg"],
					["--ink", "--bad-bg"],
					["--ink", "--ok-bg"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} semantic bg/fg WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("4. marketingThemeTokens.css removes all dark raw --mkt-badge-* overrides and passes 6-dark-theme WCAG AA", () => {
		const mktRoot = parseCss("styles/marketingStyles/marketingThemeTokens.css");
		assert.deepEqual(findDarkMktBadgeIssues(mktRoot), []);

		let rootRule: Rule | null = null;
		mktRoot.walkRules((rule) => {
			if (rule.selector.trim() === ":root") rootRule = rule;
		});
		assert.ok(rootRule, "Missing :root rule in marketingThemeTokens.css");
		const rootDecls = getDeclMap(rootRule);

		const expectedMappings: Readonly<Record<(typeof MKT_BADGE_PROPS)[number], string>> = {
			"--mkt-badge-ok-bg": "var(--ok-bg)",
			"--mkt-badge-ok-fg": "var(--ok-fg)",
			"--mkt-badge-warn-bg": "var(--warn-bg)",
			"--mkt-badge-warn-fg": "var(--warn-fg)",
			"--mkt-badge-danger-bg": "var(--bad-bg)",
			"--mkt-badge-danger-fg": "var(--bad-fg)",
		};
		for (const prop of MKT_BADGE_PROPS) {
			assert.equal(rootDecls.get(prop), expectedMappings[prop], `Unexpected :root ${prop}`);
		}

		const resolveMktColor = (prop: (typeof MKT_BADGE_PROPS)[number], theme: string): Rgba => {
			const raw = rootDecls.get(prop) ?? "";
			const m = /^var\(\s*(--[^,)\s]+)\s*\)$/.exec(raw);
			const tok = m?.[1];
			assert.ok(tok, `Expected bare var() token for ${prop}, got "${raw}"`);
			const entry = resolveToken(PARSED_TOKENS, tok, theme);
			assert.ok(entry, `Failed to resolve ${tok} in theme ${theme}`);
			return parseColor(entry.value);
		};

		for (const theme of DARK_6_THEMES) {
			for (const surfaceTok of ["--paper", "--paper-strong"] as const) {
				const baseEntry = resolveToken(PARSED_TOKENS, surfaceTok, theme);
				assert.ok(baseEntry, `Missing ${surfaceTok} in ${theme}`);
				const base = parseColor(baseEntry.value);
				for (const [fgProp, bgProp] of [
					["--mkt-badge-ok-fg", "--mkt-badge-ok-bg"],
					["--mkt-badge-warn-fg", "--mkt-badge-warn-bg"],
					["--mkt-badge-danger-fg", "--mkt-badge-danger-bg"],
				] as const) {
					const fg = resolveMktColor(fgProp, theme);
					const bgOverlay = resolveMktColor(bgProp, theme);
					const bg = bgOverlay[3] < 1 ? alphaOver(bgOverlay, base) : bgOverlay;
					const ratio = contrastRatio(fg, bg);
					assert.ok(
						ratio >= 4.5,
						`${theme} marketing ${fgProp} on ${bgProp} over ${surfaceTok} = ${ratio.toFixed(2)}:1 < 4.5:1`,
					);
				}
			}
		}
	});

	it("5. Synthetic negative AST guards catch injected warn-bg/bad-bg fallbacks and raw dark --mkt-badge-* overrides", () => {
		const badFallbackAst = [
			{
				relPath: "sample.css",
				root: postcss.parse(
					".a { background: var(--warn-bg, rgba(245, 158, 11, 0.12)); } .b { background: var(--bad-bg, #fee2e2); }",
				),
			},
		];
		assert.equal(collectDeclHits(badFallbackAst, WARN_BAD_BG_FALLBACK_RE).length, 2);

		const badMktAst = postcss.parse(
			'[data-theme="dark"] { --mkt-badge-ok-fg: #34d399; --mkt-badge-warn-bg: rgba(245, 158, 11, 0.2); --mkt-badge-danger-fg: #f87171; }',
		);
		const mktIssues = findDarkMktBadgeIssues(badMktAst);
		assert.equal(mktIssues.filter((s) => s.startsWith("unexpected theme override")).length, 3);
		assert.equal(mktIssues.filter((s) => s.startsWith("raw dark literal")).length, 3);

		const cleanAst = [
			{
				relPath: "clean.css",
				root: postcss.parse(
					":root { --mkt-badge-warn-bg: var(--warn-bg); --mkt-badge-danger-bg: var(--bad-bg); } .a { background: var(--warn-bg); border-color: var(--bad-bg); }",
				),
			},
		];
		assert.equal(collectDeclHits(cleanAst, WARN_BAD_BG_FALLBACK_RE).length, 0);
		const firstClean = cleanAst[0];
		assert.ok(firstClean);
		assert.deepEqual(findDarkMktBadgeIssues(firstClean.root), []);
	});
});
