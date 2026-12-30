/**
 * batch298ZeroRawSlateUiCss6G.test.tsx
 *
 * Verification for Batch 298 (Zero Raw Slate `rgba(30, 41, 59, ...)` outside odontogram/gate0):
 * 1. Directory-wide scan across ALL production `.css`/`.ts`/`.tsx` files under `apps/web/src`
 *    (excluding `components/odontogram/gate0/` anatomical SVG shaders and test files) hits
 *    EXACTLY 0 occurrences of `rgba(30, 41, 59` / `rgb(30, 41, 59`, while synthetic negative
 *    inputs (CSS decl, whitespace variant, TSX inline literal) are caught.
 * 2. All 5 migrated CSS files (`checkoutPaymentMethods.css`, `visit-notes.css`,
 *    `telegramDarkTheme.css`, `hotFolderIntake.css`, `hotFolderIntakeDock.css`) parse cleanly
 *    via PostCSS AST, preserve all 6 dark theme selectors (`dark`, `night`, `oled`, `ocean`,
 *    `emerald`, `cyber_xray`) on every dark override rule in the 3 themed files, and bind the
 *    exact semantic `01-tokens.css` variables (zero raw slate, zero dead fallbacks on touched rules).
 * 3. Every `var(--...)` referenced in the 5 migrated CSS files resolves in `01-tokens.css` across
 *    `:root` and all 11 live themes; touched fg/bg pairs (including `.telegram-settings` gradient
 *    and `.telegram-save-state.save-saved` emerald fix) satisfy WCAG 2.1 AA (>= 4.5:1) in all 11 themes.
 * 4. Permanent darkroom surfaces (`.hfi-viewport-area`, `.hfi-preset-chip`, `RadiologyClinicalHud`)
 *    use immutable `--palette-graphite-800` / `--palette-graphite-750` so Light Mode never flashes
 *    a white center/chip/border, and pass WCAG AA (>= 4.5:1) even without `data-radiology-darkroom`.
 * 5. Real SSR renders of `RadiologyClinicalHud` (populated & empty non-demo) emit
 *    `border:1px solid var(--palette-graphite-750)`, zero `rgba(30, 41, 59`, and honest empty dashes.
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
import { RadiologyClinicalHud } from "../components/radiology/RadiologyClinicalHud.js";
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

const ALL_6_DARK_THEMES = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
] as const;

const MIGRATED_5_CSS_FILES = [
	"styles/checkoutStyles/checkoutPaymentMethods.css",
	"styles/modules/visit-notes.css",
	"styles/telegramStyles/telegramDarkTheme.css",
	"components/radiology/hotFolderIntake.css",
	"components/radiology/hotFolderIntakeDock.css",
] as const;

const THEMED_3_CSS_FILES = [
	"styles/checkoutStyles/checkoutPaymentMethods.css",
	"styles/modules/visit-notes.css",
	"styles/telegramStyles/telegramDarkTheme.css",
] as const;

const RAW_SLATE_RE = /rgba?\(\s*30\s*,\s*41\s*,\s*59\b/gi;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const PROD_EXT_RE = /\.(?:css|ts|tsx)$/i;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function isExcludedFromProdScan(relPath: string): boolean {
	if (relPath.startsWith("components/odontogram/gate0/")) return true;
	if (relPath.startsWith("tests/")) return true;
	if (relPath.includes("/__tests__/")) return true;
	if (TEST_FILE_RE.test(relPath)) return true;
	return false;
}

function walkFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkFiles(fullPath));
		} else if (entry.isFile()) {
			out.push(fullPath);
		}
	}
	return out.sort();
}

function findRawSlateHitsInSource(relPath: string, source: string): string[] {
	RAW_SLATE_RE.lastIndex = 0;
	if (!RAW_SLATE_RE.test(source)) return [];
	const hits: string[] = [];
	if (relPath.endsWith(".css")) {
		const root = postcss.parse(source, { from: relPath });
		root.walkDecls((decl) => {
			RAW_SLATE_RE.lastIndex = 0;
			if (RAW_SLATE_RE.test(decl.value)) {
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
			RAW_SLATE_RE.lastIndex = 0;
			if (RAW_SLATE_RE.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function collectProdRawSlateAudit(rootDir: string): {
	readonly scannedCount: number;
	readonly gate0Count: number;
	readonly prodHits: string[];
} {
	const allFiles = walkFiles(rootDir);
	const prodHits: string[] = [];
	let gate0Count = 0;
	let scannedCount = 0;

	for (const fullPath of allFiles) {
		const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
		if (!PROD_EXT_RE.test(relPath)) continue;
		if (relPath.startsWith("components/odontogram/gate0/")) {
			gate0Count += 1;
			continue;
		}
		if (isExcludedFromProdScan(relPath)) continue;
		scannedCount += 1;
		const content = readFileSync(fullPath, "utf8");
		prodHits.push(...findRawSlateHitsInSource(relPath, content));
	}

	return { scannedCount, gate0Count, prodHits };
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

function findDarkRuleBySubstring(root: Root, selectorNeedle: string): Rule | null {
	let found: Rule | null = null;
	root.walkRules((rule) => {
		if (found) return;
		const norm = rule.selector.replace(/\s+/g, " ").trim();
		if (norm.includes('[data-theme="dark"]') && norm.includes(selectorNeedle)) {
			found = rule;
		}
	});
	return found;
}

function findRuleExact(root: Root, selector: string): Rule | null {
	let found: Rule | null = null;
	const target = selector.replace(/\s+/g, " ").trim();
	root.walkRules((rule) => {
		if (found) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			found = rule;
		}
	});
	return found;
}

function resolveColorOrFail(tokenName: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, tokenName, theme);
	assert.ok(entry, `Missing CSS token ${tokenName} for theme ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

function splitTopLevelSelectors(selector: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < selector.length; i += 1) {
		const ch = selector[i];
		if (ch === "(") depth += 1;
		else if (ch === ")") depth = Math.max(0, depth - 1);
		else if (ch === "," && depth === 0) {
			const piece = selector.slice(start, i).replace(/\s+/g, " ").trim();
			if (piece) out.push(piece);
			start = i + 1;
		}
	}
	const tail = selector.slice(start).replace(/\s+/g, " ").trim();
	if (tail) out.push(tail);
	return out;
}

describe("Batch 298: zero raw slate rgba(30, 41, 59) in UI outside odontogram/gate0 (6G)", () => {
	it("1. Production apps/web/src tree (excl. odontogram/gate0 & tests) has 0 rgba(30, 41, 59) hits", () => {
		const { scannedCount, gate0Count, prodHits } = collectProdRawSlateAudit(WEB_SRC);

		assert.ok(scannedCount >= 1000, `Expected full production scan (>=1000 files), got ${scannedCount}`);
		assert.ok(gate0Count >= 5, `Expected odontogram/gate0 anatomical SVG shaders preserved, got ${gate0Count}`);
		assert.deepEqual(prodHits, [], `Residual raw slate rgba(30,41,59) found:\n${prodHits.join("\n")}`);

		// Synthetic negative checks for CSS declaration, whitespace variant, TSX string literal, and comment exclusion
		assert.equal(
			findRawSlateHitsInSource("x.css", ".card { background: rgba(30, 41, 59, 0.8); }").length,
			1,
		);
		assert.equal(
			findRawSlateHitsInSource("x.css", ".card { background: rgba( 30 , 41 , 59 , 0.25 ); }").length,
			1,
		);
		assert.equal(
			findRawSlateHitsInSource("x.tsx", `const s = { border: "1px solid rgb(30, 41, 59)" };`).length,
			1,
		);
		assert.equal(
			findRawSlateHitsInSource("x.ts", `// rgba(30, 41, 59, 0.5) comment only\nexport const ok = "var(--paper-soft)";`).length,
			0,
		);
		assert.equal(
			findRawSlateHitsInSource("x.css", ".card { background: var(--paper-soft); }").length,
			0,
		);
	});

	it("2. All 5 migrated CSS files bind exact semantic tokens and cover all 6 dark themes on every dark rule", () => {
		const darkPrefixRe = /^\[data-theme="(dark|night|oled|ocean|emerald|cyber_xray)"\]\s+(.+)$/;
		for (const relPath of THEMED_3_CSS_FILES) {
			const root = parseCss(relPath);
			let darkRulesCount = 0;
			root.walkRules((rule) => {
				if (!rule.selector.includes('[data-theme="dark"]')) return;
				darkRulesCount += 1;
				const parts = splitTopLevelSelectors(rule.selector);
				const isBlockMatches = parts.filter((p) => p.startsWith(":is("));
				if (isBlockMatches.length > 0) {
					for (const part of parts) {
						let depth = 0;
						let isEnd = -1;
						for (let idx = 0; idx < part.length; idx += 1) {
							const ch = part[idx];
							if (ch === "(") depth += 1;
							else if (ch === ")") {
								depth -= 1;
								if (depth === 0) {
									isEnd = idx;
									break;
								}
							}
						}
						assert.ok(isEnd > 0, `${relPath}:${rule.source?.start?.line ?? 0} unclosed :is() in "${part}"`);
						const isHead = part.slice(0, isEnd + 1);
						for (const darkTheme of ALL_6_DARK_THEMES) {
							assert.ok(
								isHead.includes(`[data-theme="${darkTheme}"]`),
								`${relPath}:${rule.source?.start?.line ?? 0} :is() selector "${part}" missing [data-theme="${darkTheme}"]`,
							);
						}
					}
					return;
				}
				const themesByTarget = new Map<string, Set<string>>();
				for (const part of parts) {
					const m = darkPrefixRe.exec(part);
					if (!m?.[1] || !m[2]) continue;
					const set = themesByTarget.get(m[2]) ?? new Set<string>();
					set.add(m[1]);
					themesByTarget.set(m[2], set);
				}
				assert.ok(
					themesByTarget.size >= 1,
					`${relPath}:${rule.source?.start?.line ?? 0} expected themed targets in "${rule.selector}"`,
				);
				for (const [target, covered] of themesByTarget.entries()) {
					for (const darkTheme of ALL_6_DARK_THEMES) {
						assert.ok(
							covered.has(darkTheme),
							`${relPath}:${rule.source?.start?.line ?? 0} target "${target}" missing [data-theme="${darkTheme}"]`,
						);
					}
				}
			});
			assert.ok(darkRulesCount >= 1, `Expected dark theme rules in ${relPath}`);
		}

		// 2a. checkoutPaymentMethods.css
		const checkoutRoot = parseCss("styles/checkoutStyles/checkoutPaymentMethods.css");
		const payBtnRule = findDarkRuleBySubstring(checkoutRoot, ".payment-methods button");
		assert.ok(payBtnRule, "Missing dark .payment-methods button rule");
		const payBtnDecls = getDeclMap(payBtnRule);
		assert.equal(payBtnDecls.get("background"), "var(--paper-soft)");
		assert.equal(payBtnDecls.get("color"), "var(--ink)");
		assert.equal(payBtnDecls.get("border-color"), "var(--line)");

		// 2b. visit-notes.css
		const visitRoot = parseCss("styles/modules/visit-notes.css");
		const emkFieldRule = findDarkRuleBySubstring(visitRoot, ".emk-field-container");
		assert.ok(emkFieldRule, "Missing dark .emk-field-container rule");
		const emkFieldDecls = getDeclMap(emkFieldRule);
		assert.equal(emkFieldDecls.get("background"), "var(--paper-soft)");
		assert.equal(emkFieldDecls.get("border-color"), "var(--line)");

		const emkTabsRule = findDarkRuleBySubstring(visitRoot, ".emk-tabs-container");
		assert.ok(emkTabsRule, "Missing dark .emk-tabs-container rule");
		const emkTabsDecls = getDeclMap(emkTabsRule);
		assert.equal(emkTabsDecls.get("background"), "var(--paper-soft)");
		assert.equal(emkTabsDecls.get("border-color"), "var(--line)");

		const statusBadgeRule = findDarkRuleBySubstring(visitRoot, ".visit-note-status-badge");
		assert.ok(statusBadgeRule, "Missing dark .visit-note-status-badge rule");
		const statusBadgeDecls = getDeclMap(statusBadgeRule);
		assert.equal(statusBadgeDecls.get("background"), "var(--paper-strong)");
		assert.equal(statusBadgeDecls.get("color"), "var(--ink)");
		assert.equal(statusBadgeDecls.get("border"), "1px solid var(--line)");

		// 2c. telegramDarkTheme.css
		const tgRoot = parseCss("styles/telegramStyles/telegramDarkTheme.css");
		const tgSettingsRule = findDarkRuleBySubstring(tgRoot, ".telegram-settings");
		assert.ok(tgSettingsRule, "Missing dark .telegram-settings rule");
		const tgBg = (getDeclMap(tgSettingsRule).get("background") ?? "").replace(/\s+/g, " ").trim();
		assert.equal(tgBg, "linear-gradient(135deg, var(--teal-surface), transparent), var(--paper-strong)");

		const tgSavedRule = findDarkRuleBySubstring(tgRoot, ".telegram-save-state.save-saved");
		assert.ok(tgSavedRule, "Missing dark .telegram-save-state.save-saved rule");
		const tgSavedDecls = getDeclMap(tgSavedRule);
		assert.equal(tgSavedDecls.get("background"), "var(--ok-bg)");
		assert.equal(tgSavedDecls.get("color"), "var(--ok-fg)");

		// 2d. hotFolderIntake.css (permanent darkroom immutable graphite vignette)
		const hfiRoot = parseCss("components/radiology/hotFolderIntake.css");
		const hfiVpRule = findRuleExact(hfiRoot, ".hfi-viewport-area");
		assert.ok(hfiVpRule, "Missing .hfi-viewport-area rule");
		const hfiVpBg = getDeclMap(hfiVpRule).get("background") ?? "";
		assert.ok(
			hfiVpBg.includes("color-mix(in srgb, var(--palette-graphite-800) 25%, transparent)"),
			`Unexpected .hfi-viewport-area background: ${hfiVpBg}`,
		);

		// 2e. hotFolderIntakeDock.css (permanent darkroom immutable graphite chip)
		const dockRoot = parseCss("components/radiology/hotFolderIntakeDock.css");
		const chipRule = findRuleExact(dockRoot, ".hfi-preset-chip");
		assert.ok(chipRule, "Missing .hfi-preset-chip rule");
		assert.equal(
			getDeclMap(chipRule).get("background"),
			"color-mix(in srgb, var(--palette-graphite-750) 80%, transparent)",
		);
		const chipActiveRule = findRuleExact(dockRoot, ".hfi-preset-chip.active");
		assert.ok(chipActiveRule, "Missing .hfi-preset-chip.active rule");
		assert.equal(getDeclMap(chipActiveRule).get("color"), "var(--palette-teal-300)");
	});

	it("3. All var(--...) tokens resolve & touched pairs pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes + darkroom Light Mode safety", () => {
		const missingTokens: string[] = [];
		for (const relPath of MIGRATED_5_CSS_FILES) {
			const root = parseCss(relPath);
			root.walkDecls((decl) => {
				for (const match of decl.value.matchAll(VAR_REF_RE)) {
					const tokenName = match[1];
					if (!tokenName) continue;
					if (!resolveToken(PARSED_TOKENS, tokenName, null)) {
						missingTokens.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tokenName, theme)) {
							missingTokens.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (${theme})`);
						}
					}
				}
			});
		}
		assert.deepEqual(missingTokens, [], `Undefined var(--...) tokens:\n${missingTokens.join("\n")}`);

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ink", "--paper-soft"],
					["--ink", "--paper-strong"],
					["--ink", "--paper"],
					["--muted", "--paper-soft"],
					["--ok-fg", "--ok-bg"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} WCAG AA failed: ${fails.join("; ")}`);

			// Exact .telegram-settings gradient start stop: alphaOver(--teal-surface, --paper-strong)
			const paperStrong = resolveColorOrFail("--paper-strong", theme);
			const tealSurface = resolveColorOrFail("--teal-surface", theme);
			const tgGradBg = alphaOver(tealSurface, paperStrong);
			for (const fgTok of ["--ink", "--ink-2", "--muted", "--teal-text"] as const) {
				const fg = resolveColorOrFail(fgTok, theme);
				const ratio = contrastRatio(fg, tgGradBg);
				assert.ok(
					ratio >= 4.5,
					`${theme}: ${fgTok} on .telegram-settings gradient = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}

			// Immutable darkroom graphite primitives must stay dark across all 11 themes (incl. light/sakura/warm_sand/contrast)
			const g750 = resolveColorOrFail("--palette-graphite-750", theme);
			const g800 = resolveColorOrFail("--palette-graphite-800", theme);
			const chipOnBlack = alphaOver([g750[0], g750[1], g750[2], 0.8], [0, 0, 0, 1]);
			const chipOnDockPill = alphaOver(
				[g750[0], g750[1], g750[2], 0.8],
				alphaOver([15, 23, 42, 0.92], [0, 0, 0, 1]),
			);
			assert.ok(contrastRatio(parseColor("#94a3b8"), chipOnBlack) >= 4.5, `${theme}: .hfi-preset-chip #94a3b8 on black < 4.5:1`);
			assert.ok(contrastRatio(parseColor("#94a3b8"), chipOnDockPill) >= 4.5, `${theme}: .hfi-preset-chip #94a3b8 on dock pill < 4.5:1`);
			assert.ok(contrastRatio(parseColor("#ffffff"), chipOnDockPill) >= 4.5, `${theme}: .hfi-preset-chip:hover #fff on dock pill < 4.5:1`);
			const vpCenter = alphaOver([g800[0], g800[1], g800[2], 0.25], [0, 0, 0, 1]);
			assert.ok(vpCenter[0] < 16 && vpCenter[1] < 16 && vpCenter[2] < 16, `${theme}: .hfi-viewport-area center must stay darkroom black`);
		}

		// Negative regression proof: old emerald save-saved (#34d399 on rgba(16,185,129,0.18) over #064e3b) fails < 4.5:1
		const oldEmeraldBg = alphaOver([16, 185, 129, 0.18], resolveColorOrFail("--paper-strong", "emerald"));
		assert.ok(
			contrastRatio(parseColor("#34d399"), oldEmeraldBg) < 4.5,
			"Old emerald .telegram-save-state.save-saved must fail WCAG AA",
		);

		// Negative regression proof: light --paper-soft on darkroom .hfi-preset-chip with #94a3b8 fails < 4.5:1
		const lightPaperSoft = resolveColorOrFail("--paper-soft", "light");
		assert.ok(
			contrastRatio(parseColor("#94a3b8"), lightPaperSoft) < 4.5,
			"Light --paper-soft must NOT be used on permanent darkroom .hfi-preset-chip",
		);
	});

	it("4. RadiologyClinicalHud SSR renders immutable --palette-graphite-750 border, zero raw slate, and honest empty values", () => {
		const populatedHtml = renderToStaticMarkup(
			React.createElement(RadiologyClinicalHud, {
				patientName: "Смирнов Алексей",
				medicalCardNumber: "МК-298",
				patientBirthDate: "1990-05-12",
				patientGender: "М",
				toothFdi: "16",
				studyDate: "2026-12-30",
				modalityLabel: "IO-сенсор",
				onToggleFullscreen: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(populatedHtml.includes('data-testid="radiology-clinical-hud"'));
		assert.ok(populatedHtml.includes("border:1px solid var(--palette-graphite-750)"));
		assert.equal(/rgba?\(\s*30\s*,\s*41\s*,\s*59/i.test(populatedHtml), false);
		assert.ok(populatedHtml.includes("Смирнов Алексей"));
		assert.ok(populatedHtml.includes("МК-298"));
		assert.ok(populatedHtml.includes("#16"));
		assert.ok(populatedHtml.includes('data-testid="hud-collapse-btn"'));
		assert.ok(populatedHtml.includes('data-testid="hud-fullscreen-btn"'));
		assert.ok(populatedHtml.includes('data-testid="hud-close-btn"'));

		const emptyHtml = renderToStaticMarkup(React.createElement(RadiologyClinicalHud, {}));
		assert.ok(emptyHtml.includes("border:1px solid var(--palette-graphite-750)"));
		assert.equal(/rgba?\(\s*30\s*,\s*41\s*,\s*59/i.test(emptyHtml), false);
		assert.ok(emptyHtml.includes('data-testid="hud-patient-name">—</span>'));
		assert.ok(emptyHtml.includes('data-testid="hud-card-number">—</span>'));
		assert.ok(emptyHtml.includes("Дата не указана"));
		assert.equal(emptyHtml.includes('data-testid="hud-tooth-fdi"'), false);

		// Verify HUD #94a3b8 labels keep >= 4.5:1 even when overlaid on pure white radiograph area
		const hudOverWhite = alphaOver([2, 6, 23, 0.82], [255, 255, 255, 1]);
		const hudOverBlack = alphaOver([2, 6, 23, 0.82], [0, 0, 0, 1]);
		assert.ok(contrastRatio(parseColor("#94a3b8"), hudOverWhite) >= 4.5);
		assert.ok(contrastRatio(parseColor("#94a3b8"), hudOverBlack) >= 4.5);
		const borderColorLight = resolveColorOrFail("--palette-graphite-750", "light");
		assert.ok(borderColorLight[0] < 40 && borderColorLight[1] < 50 && borderColorLight[2] < 50);
	});
});
