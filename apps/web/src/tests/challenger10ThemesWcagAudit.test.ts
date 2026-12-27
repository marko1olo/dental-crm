/**
 * challenger10ThemesWcagAudit.test.ts
 *
 * LIVE EMPIRICAL WCAG 2.1 AA AUDIT OF ALL 11 THEMES + :root IN layers/01-tokens.css
 *
 * Replaces the former hardcoded THEME_PALETTES mirror mock so real CSS regressions
 * immediately fail CI. Parses apps/web/src/styles/layers/01-tokens.css directly via
 * the shared cssTokenContrast helper, resolves nested var(...) chains, composites
 * translucent rgba(...) backgrounds over --paper, and enforces WCAG 2.1 AA (>= 4.5:1)
 * across 22 clinical pairs.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveTheme, type ResolvedTheme } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseColor,
	parseTokensCss,
	relativeLuminance,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const TOKENS_CSS_PATH = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../styles/layers/01-tokens.css",
);

const ALL_THEMES: readonly ResolvedTheme["theme"][] = [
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

const LIVE_TOKENS_CSS = readFileSync(TOKENS_CSS_PATH, "utf8");
const PARSED_LIVE_TOKENS = parseTokensCss(LIVE_TOKENS_CSS);

describe("LIVE 11-THEME + :root WCAG 2.1 AA AUDIT (layers/01-tokens.css SSOT)", () => {
	it("1. Parses :root and strictly all 11 clinical themes directly from 01-tokens.css", () => {
		const discovered = Object.keys(PARSED_LIVE_TOKENS.themeVars).sort();
		const expected = [...ALL_THEMES].sort();
		assert.deepEqual(
			discovered,
			expected,
			"01-tokens.css must define exactly the 11 concrete themes matching ThemeMode",
		);
		for (const themeName of ALL_THEMES) {
			assert.equal(resolveTheme(themeName, false).theme, themeName);
		}
		assert.ok(
			Object.keys(PARSED_LIVE_TOKENS.rootVars).length >= 50,
			":root default block must define the base token contract",
		);
	});

	it("2. Enforces light/dark surface luminance boundaries on live --paper values", () => {
		for (const themeName of ALL_THEMES) {
			const resolved = resolveTheme(themeName, false);
			assert.equal(resolved.theme, themeName);
			const paperEntry = resolveToken(PARSED_LIVE_TOKENS, "--paper", themeName);
			assert.ok(paperEntry, `Missing --paper for theme ${themeName}`);
			const lum = relativeLuminance(parseColor(paperEntry.value));
			if (resolved.darkClass) {
				assert.ok(
					lum < 0.15,
					`Dark theme [${themeName}] --paper ${paperEntry.value} luminance (${lum.toFixed(4)}) must be < 0.15`,
				);
			} else {
				assert.ok(
					lum > 0.6,
					`Light theme [${themeName}] --paper ${paperEntry.value} luminance (${lum.toFixed(4)}) must be > 0.60`,
				);
			}
		}
	});

	it("3. Enforces WCAG 2.1 AA (>= 4.5:1) across all 22 pairs in :root default and all 11 themes", () => {
		const allFailures: string[] = [
			...collectWcagFailures(PARSED_LIVE_TOKENS, null),
			...ALL_THEMES.flatMap((themeName) =>
				collectWcagFailures(PARSED_LIVE_TOKENS, themeName),
			),
		];
		assert.deepEqual(
			allFailures,
			[],
			`Live 01-tokens.css WCAG 2.1 AA violations (${allFailures.length}):\n${allFailures.join("\n")}`,
		);
	});

	it("4. Self-test: catches regressed light warn (#a16207 on #fef3c7 = 4.42) and cyber_xray bad (#ff0055 on alpha = 4.32)", () => {
		const regressedCss = `
			:root {
				--paper: #ffffff;
				--warn-bg: #fef3c7;
				--warn-fg: #a16207;
			}
			:root[data-theme="cyber_xray"] {
				--paper: #081026;
				--bad-bg: rgba(255, 0, 85, 0.18);
				--bad-fg: #ff0055;
			}
		`;
		const regressed = parseTokensCss(regressedCss);
		const rootFails = collectWcagFailures(regressed, null, [["--warn-fg", "--warn-bg"]]);
		assert.equal(rootFails.length, 1);
		assert.ok(rootFails[0]?.includes("4.42:1"));

		const cyberFails = collectWcagFailures(regressed, "cyber_xray", [["--bad-fg", "--bad-bg"]]);
		assert.equal(cyberFails.length, 1);
		assert.ok(cyberFails[0]?.includes("4.32:1"));
	});
});
