/**
 * batch176CssOkFgZeroAndThemes6G.test.ts
 *
 * PostCSS AST + full-repo sweep + 11-theme WCAG 2.1 AA verification for Batch 176:
 * 1. Zero `var(--ok-fg, ...)` fallback declarations remain across ALL `apps/web/src/**\/*.css`.
 * 2. All 16 migrated CSS files bind bare `var(--ok-fg)` on every migrated selector/property.
 * 3. `--ok-fg` is explicitly defined in `:root` and all 11 theme blocks of `01-tokens.css`
 *    (covering every non-`auto` value of `ThemeMode`), passing WCAG 2.1 AA (>=4.5:1) on
 *    `--ok-bg`, `--paper`, and `--paper-soft`.
 * 4. Synthetic negative PostCSS AST guards prove the detector catches hex, var(), and
 *    color-mix() `--ok-fg` fallbacks.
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

const OK_FG_FALLBACK_RE = /var\(\s*--ok-fg\s*,/i;

const MIGRATED_16_FILES = [
	"components/copilot/hudStyles/copilotHudHeader.css",
	"components/dashboard/doctorKickoff/kickoffActions.css",
	"components/dashboard/doctorKickoff/kickoffLayout.css",
	"components/emr/emrStyles/emrDiagnosisAndBlack.css",
	"components/lounge/loungeCabinetRow.css",
	"components/lounge/loungeHeader.css",
	"components/mdlp/mdlpScanning.css",
	"components/odontogram/odontogramStyles/odontogramCariesShaders.css",
	"components/photography/styles/photoGrid.css",
	"pages/marketingStyles/marketingDashboardHeader.css",
	"pages/marketingStyles/marketingDashboardKpis.css",
	"pages/marketingStyles/marketingDashboardRomi.css",
	"styles/documentStyles/documentsThemeTokens.css",
	"styles/modules/mobile-patients-list.css",
	"styles/premiumStyles/premiumCardSurfaces.css",
	"styles/shadowAnalystStyles/shadowAnalystFindings.css",
] as const;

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

function collectOkFgFallbacks(
	files: readonly { readonly name: string; readonly root: Root }[],
): string[] {
	const hits: string[] = [];
	for (const { name, root } of files) {
		root.walkDecls((decl) => {
			if (OK_FG_FALLBACK_RE.test(decl.value)) {
				hits.push(`${name}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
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

function findRule(root: Root, selector: string): Rule | null {
	const target = selector.replace(/\s+/g, " ").trim();
	let found: Rule | null = null;
	root.walkRules((rule) => {
		if (found !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			found = rule;
		}
	});
	return found;
}

function findRuleByMember(root: Root, member: string): Rule | null {
	const target = member.replace(/\s+/g, " ").trim();
	let found: Rule | null = null;
	root.walkRules((rule) => {
		if (found !== null) return;
		const members = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((p) => p.trim());
		if (members.includes(target)) {
			found = rule;
		}
	});
	return found;
}

describe("Batch 176: Zero var(--ok-fg, ...) across apps/web/src CSS & 11-theme coverage (6G)", () => {
	it("1. PostCSS AST scan finds 0 var(--ok-fg, ...) fallbacks across all apps/web/src/**/*.css", () => {
		const cssPaths = walkCssFiles(WEB_SRC);
		assert.ok(cssPaths.length >= 400, `Expected >=400 CSS files under apps/web/src, got ${cssPaths.length}`);
		const parsed = cssPaths.map((fullPath) => ({
			name: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
			root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
		}));
		assert.deepEqual(
			collectOkFgFallbacks(parsed),
			[],
			"Residual var(--ok-fg, ...) fallbacks remain in apps/web/src CSS",
		);
	});

	it("2. All 16 migrated CSS files (25 active assertions after B184 .sa-toast--success SSOT consolidation) bind bare var(--ok-fg)", () => {
		const byName = new Map<string, Root>(
			MIGRATED_16_FILES.map((relPath) => [
				relPath,
				postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
			]),
		);

		const expectations: ReadonlyArray<readonly [string, string, string, string, boolean]> = [
			[MIGRATED_16_FILES[0], ".chairside-hud-status-dot", "background-color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[1], ".kickoff-action-btn.btn-shift-active", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[1], '[data-theme="dark"] .kickoff-action-btn.btn-shift-active', "color", "var(--ok-fg)", true],
			[MIGRATED_16_FILES[2], ".doctor-kickoff-telemetry.telemetry-online", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[3], ".emr-studio-status-badge.approved", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[4], ".lounge-cabinet-item--calling", "border-color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[4], ".lounge-cabinet-item--calling .lounge-flow-arrow", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[4], ".lounge-cabinet-item--calling .lounge-patient-name", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[4], ".lounge-status-badge--calling", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[4], ".lounge-status-badge--calling", "border", "1px solid var(--ok-fg)", false],
			[MIGRATED_16_FILES[5], ".lounge-welcome-beacon", "background", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[5], ".lounge-welcome-beacon", "box-shadow", "0 0 8px var(--ok-fg)", false],
			[MIGRATED_16_FILES[6], ".mdlp-status-badge.verified", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[6], ".mdlp-status-badge.verified", "border-color", "var(--ok-fg)", false],
			[
				MIGRATED_16_FILES[7],
				':is([data-theme="dark"], [data-theme="oled"], [data-theme="night"], [data-theme="ocean"], [data-theme="cyber_xray"], [data-theme="emerald"], html.dark:not([data-theme="light"])) .tooth-done',
				"color",
				"var(--ok-fg)",
				false,
			],
			[MIGRATED_16_FILES[8], ".photo-category-pill.intraoral", "color", "var(--ok-fg)", false],
			[
				MIGRATED_16_FILES[8],
				".photo-category-pill.intraoral",
				"border",
				"1px solid color-mix(in srgb, var(--ok-fg) 24%, transparent)",
				false,
			],
			[MIGRATED_16_FILES[8], '[data-theme="dark"] .photo-category-pill.intraoral', "color", "var(--ok-fg)", true],
			[
				MIGRATED_16_FILES[8],
				'[data-theme="dark"] .photo-category-pill.intraoral',
				"border",
				"1px solid color-mix(in srgb, var(--ok-fg) 32%, transparent)",
				true,
			],
			[MIGRATED_16_FILES[9], ".marketing-telemetry-dot", "background", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[10], ".marketing-kpi-tag-good", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[11], ".marketing-romi-val", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[12], ":root", "--doc-badge-issued-fg", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[13], ".mobile-patient-advance-chip", "color", "var(--ok-fg)", false],
			[MIGRATED_16_FILES[14], ".sa-toast--success", "border-color", "var(--ok-fg)", false],
		];
		assert.equal(expectations.length, 25);

		for (const [file, sel, prop, expected, byMember] of expectations) {
			const root = byName.get(file);
			assert.ok(root, `Missing parsed AST for ${file}`);
			const rule = byMember ? findRuleByMember(root, sel) : findRule(root, sel);
			assert.ok(rule, `Missing selector ${sel} in ${file}`);
			assert.equal(getDeclMap(rule).get(prop), expected, `${file} ${sel} ${prop}`);
		}
		const findingsRoot = byName.get(MIGRATED_16_FILES[15]);
		assert.ok(findingsRoot, "Missing parsed AST for shadowAnalystFindings.css");
		assert.equal(
			findRule(findingsRoot, ".sa-toast--success"),
			null,
			"Duplicate .sa-toast--success must stay removed from shadowAnalystFindings.css (SSOT: premiumCardSurfaces.css)",
		);
		const premiumRoot = byName.get(MIGRATED_16_FILES[14]);
		assert.ok(premiumRoot, "Missing parsed AST for premiumCardSurfaces.css");
		const premiumSuccessRule = findRule(premiumRoot, ".sa-toast--success");
		assert.ok(premiumSuccessRule, "Missing .sa-toast--success in premiumCardSurfaces.css");
		let premiumDeclCount = 0;
		premiumSuccessRule.walkDecls((decl) => {
			premiumDeclCount += 1;
			assert.equal(
				Boolean(decl.important),
				false,
				`premiumCardSurfaces.css .sa-toast--success ${decl.prop} must not use !important`,
			);
		});
		assert.equal(premiumDeclCount, 3, "Expected background, border-color, color in SSOT .sa-toast--success");
	});

	it("3. --ok-fg is explicitly defined in :root + all 11 ThemeMode themes and passes WCAG AA", () => {
		assert.ok(PARSED_TOKENS.rootVars["--ok-fg"], "Missing --ok-fg on :root");
		for (const theme of ALL_11_THEMES) {
			assert.ok(
				PARSED_TOKENS.themeVars[theme]?.["--ok-fg"],
				`Missing explicit --ok-fg declaration for data-theme="${theme}"`,
			);
			assert.ok(resolveToken(PARSED_TOKENS, "--ok-fg", theme), `Failed to resolve --ok-fg in ${theme}`);
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--ok-fg", "--paper"],
					["--ok-fg", "--paper-soft"],
				],
				["--paper"],
			);
			assert.deepEqual(failures, [], `WCAG AA failed for ${theme}: ${failures.join("; ")}`);
		}
	});

	it("4. Synthetic negative AST guards catch hex, var(), and color-mix() --ok-fg fallbacks", () => {
		const samples = [
			".a { background-color: var(--ok-fg, #16a34a); }",
			".b { color: var( --ok-fg , var(--success-ink)); }",
			".c { border: 1px solid color-mix(in srgb, var(--ok-fg, #15803d) 24%, transparent); }",
			".d { border: 1px solid var(--ok-fg, #86efac); color: var(--ok-fg, #166534); }",
		];
		const hits = collectOkFgFallbacks(
			samples.map((css, i) => ({ name: `bad-${i}.css`, root: postcss.parse(css) })),
		);
		assert.equal(hits.length, 5);
		const cleanHits = collectOkFgFallbacks([
			{ name: "ok.css", root: postcss.parse(".x { color: var(--ok-fg); border: 1px solid color-mix(in srgb, var(--ok-fg) 24%, transparent); }") },
		]);
		assert.deepEqual(cleanHits, []);
	});
});
