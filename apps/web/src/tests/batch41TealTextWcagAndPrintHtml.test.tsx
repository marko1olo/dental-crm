/**
 * batch41TealTextWcagAndPrintHtml.test.tsx
 *
 * Real WCAG 2.1 AA verification across all 11 live themes for Batch 41:
 * 1. Exercises `parseTokensCss`, `resolveToken`, `collectWcagFailures`, and `contrastRatio`
 *    directly against `01-tokens.css` and all 43 migrated CSS files (35 clean + 8 surgical
 *    Batch39 overlaps; balanced braces, zero foreground `color: var(--teal[,)])`, zero
 *    accidental non-text `--teal-text`, preserved `border-color: var(--teal)`).
 * 2. Extracts actual `(color, background)` token pairs from migrated domain selectors across
 *    every domain plus permanent darkroom canvases (`hotFolderIntake.css` and
 *    `hotFolderIntakeDock.css` using `--palette-teal-300`), asserting WCAG 2.1 AA >= 4.5:1
 *    across all 11 themes (including alpha tint backgrounds).
 * 3. Proves the evaluator catches exact pre-Batch41 regressions (`--teal` fails in `dark`,
 *    `night`, `oled`, and `sakura`, and light `--teal-text` fails on permanent darkroom canvases).
 * 4. Executes `generateDentalLabOrderA4PrintBlank()` directly and verifies that the standalone
 *    A4 HTML defines `:root { --primary: #0f766e; }`, resolves every `var(--primary)` declaration,
 *    escapes untrusted XSS payloads via `escapeHtml`, and keeps >= 4.5:1 contrast for body,
 *    tech stage statuses, and white `.status-cell.active` text.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowEngine.js";
import {
	A4_PRINT_BLANK_CSS,
	generateDentalLabOrderA4PrintBlank,
} from "../components/lab/dentalLabWorkflowExport.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

const ALL_11_THEMES = [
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
] as const;

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const MIGRATED_43_CSS_FILES = [
	"styles/modules/dente/documents.css",
	"components/settings/SettingsRulesTab.css",
	"components/tasks/ClinicalTasksTable.css",
	"styles/modules/components/button-primitives.css",
	"styles/modules/dente/panel-themes.css",
	"styles/modules/header.css",
	"styles/modules/plan-scenarios.css",
	"styles/patientsRedesignStyles/patientsRedesignQuickCreate.css",
	"styles/shiftStyles/shiftLayout.css",
	"components/analytics/executiveStyles/execKpiCards.css",
	"components/copilot/actionStyles/copilotActionConfirmDiff.css",
	"components/diagnostics/diagnosticDrawer/styles/diagnosticCards.css",
	"components/documents/sickLeave/styles/elnPart03.css",
	"components/documents/styles/navigation/docNavPart03.css",
	"components/documents/styles/navigation/docNavPart04.css",
	"components/documents/styles/navigation/docNavPart07.css",
	"components/documents/styles/navigation/docNavPart08.css",
	"components/inventory/styles/acceptanceMeta.css",
	"components/lab/styles/dentalLabCardActions.css",
	"components/lab/styles/dentalLabHub.css",
	"components/lab/styles/dentalLabKanbanColumns.css",
	"components/lab/styles/dentalLabTeeth.css",
	"components/patients/patientHistory/styles/timelineActions.css",
	"components/patients/patientHistory/styles/timelineExpanded.css",
	"components/settings/SettingsProtocolsTab.css",
	"components/settings/staffProfile.css",
	"components/visit/chairsideStyles/chairsideServicesCart.css",
	"components/visit/diaryStyles/clinicalDiarySoapFields.css",
	"styles/marketingStyles/marketingWorkspace.css",
	"styles/modules/chairside-ergonomics.css",
	"styles/modules/components/button-tokens.css",
	"styles/modules/dente/base-buttons.css",
	"styles/modules/leads.css",
	"styles/modules/omnibar.css",
	"styles/modules/sync-bridge.css",
	// Surgical overlaps with Batch39 (foreground color: var(--teal) only):
	"components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesServiceRows.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesTechnologicalMap.css",
	"components/odontogram/odontogramStyles/odontogramEstimator.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"components/radiology/hotFolderIntake.css",
	"components/radiology/hotFolderIntakeDock.css",
	"components/sanpin/styles/sanpinNavigation.css",
] as const;

const BORDER_PRESERVED_FILES = [
	"styles/modules/dente/documents.css",
	"components/settings/SettingsRulesTab.css",
	"components/tasks/ClinicalTasksTable.css",
	"components/lab/styles/dentalLabTeeth.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"components/radiology/hotFolderIntakeDock.css",
] as const;

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function readCss(relPath: string): string {
	return stripComments(readFileSync(path.join(WEB_SRC, relPath), "utf8"));
}

function extractRuleBody(css: string, selector: string): string {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`(?:^|[}\\s,])${escaped}\\s*\\{([^}]*)\\}`, "m");
	const match = re.exec(css);
	assert.ok(match?.[1], `Expected CSS rule body for selector "${selector}"`);
	return match[1];
}

function extractVar(
	ruleBody: string,
	prop: "color" | "background" | "background-color",
): string {
	const re = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*var\\(\\s*(--[\\w-]+)`, "m");
	const match = re.exec(ruleBody);
	assert.ok(match?.[1], `Expected "${prop}: var(--...)" inside rule:\n${ruleBody}`);
	return match[1];
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function assertBalancedBraces(css: string, relPath: string): void {
	let depth = 0;
	for (const ch of css) {
		if (ch === "{") depth += 1;
		else if (ch === "}") depth -= 1;
		assert.ok(depth >= 0, `Unmatched '}' in ${relPath}`);
	}
	assert.equal(depth, 0, `Unbalanced braces (depth=${depth}) in ${relPath}`);
}

function extractStandaloneRootPrimary(html: string): string | null {
	const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(html);
	if (!styleMatch?.[1]) return null;
	const rootMatch = /:root\s*\{([^}]*)\}/i.exec(styleMatch[1]);
	if (!rootMatch?.[1]) return null;
	const primaryMatch = /--primary\s*:\s*(#[0-9a-f]{3,6})\s*;/i.exec(rootMatch[1]);
	return primaryMatch?.[1] ?? null;
}

describe("Batch 41: --teal-text 11-theme WCAG AA sweep & standalone lab A4 print HTML", () => {
	it("1. Migrated CSS token evaluator verifies 43 files, zero foreground var(--teal), intact borders, and 11-theme --teal-text", () => {
		const forbiddenFgTeal = /(?<![a-zA-Z0-9-])color\s*:\s*var\(\s*--teal(?:\s*[,)])/m;
		const forbiddenNonTextTealText =
			/(?:border|background|outline|fill|stroke|caret|text-decoration)(?:-color)?\s*:\s*var\(\s*--teal-text\b/m;

		for (const relPath of MIGRATED_43_CSS_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			assert.equal(
				forbiddenFgTeal.test(clean),
				false,
				`Foreground color: var(--teal) remains in ${relPath}`,
			);
			assert.equal(
				forbiddenNonTextTealText.test(clean),
				false,
				`Non-text property accidentally switched to --teal-text in ${relPath}`,
			);
		}

		for (const relPath of BORDER_PRESERVED_FILES) {
			const clean = readCss(relPath);
			assert.equal(
				/border-color\s*:\s*var\(\s*--teal\b/m.test(clean),
				true,
				`Expected border-color: var(--teal) preserved in ${relPath}`,
			);
		}

		for (const theme of ALL_11_THEMES) {
			const tok = resolveToken(PARSED_TOKENS, "--teal-text", theme);
			assert.ok(tok, `Missing --teal-text for theme ${theme}`);
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[["--teal-text", "--paper"]],
				SOLID_BACKDROPS,
			);
			assert.deepEqual(failures, [], `Theme ${theme} failed --teal-text on --paper: ${failures.join("; ")}`);
		}
	});

	it("2. Migrated selector pairs, darkroom canvases, and tinted backgrounds pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const directSelectors: ReadonlyArray<
			readonly [string, string, "background" | "background-color"]
		> = [
			["components/diagnostics/diagnosticDrawer/styles/diagnosticCards.css", ".dente-diagnostic-pill-audit", "background"],
			["components/documents/sickLeave/styles/elnPart03.css", ".sick-leave-preset-chip:hover", "background"],
			["components/inventory/styles/acceptanceMeta.css", ".acceptance-preset-chip--accent", "background"],
			["components/lab/styles/dentalLabCardActions.css", ".ztl-empty-icon-wrap", "background"],
			["components/lab/styles/dentalLabHub.css", ".ztl-hub-icon-wrap", "background"],
			["components/lab/styles/dentalLabKanbanColumns.css", ".ztl-column-count.has-items", "background"],
			["components/lab/styles/dentalLabTeeth.css", ".lab-modal-tab-btn.is-active", "background"],
			["components/odontogram/odontogramStyles/odontogramRestorations.css", ".tooth-menu-btn.filled", "background-color"],
			["components/sanpin/styles/sanpinNavigation.css", ".sanpin-tab-btn.active", "background"],
			["components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css", ".pricelist-studio-container .icon-button:hover:not(:disabled)", "background"],
			["components/settings/pricesTab/styles/catalogStyles/pricesTechnologicalMap.css", ".pricelist-vendor-badge", "background"],
			["components/settings/staffProfile.css", ".staff-profile-badge-role", "background"],
			["components/tasks/ClinicalTasksTable.css", ".task-deadline-badge--info", "background"],
			["styles/marketingStyles/marketingWorkspace.css", ".marketing-badge-category", "background"],
			["styles/modules/dente/documents.css", ".doc-nav-cat-count", "background"],
			["styles/modules/dente/panel-themes.css", '[class*="bg-sky-"]:not(.primary-button):not(.secondary-button)', "background-color"],
			["styles/modules/header.css", ".topbar .topbar-copilot-button:hover", "background-color"],
			["styles/patientsRedesignStyles/patientsRedesignQuickCreate.css", ".create-patient-modal-icon-badge", "background"],
		];

		const pairs: Array<readonly [string, string]> = [];
		for (const [relPath, selector, bgProp] of directSelectors) {
			const rule = extractRuleBody(readCss(relPath), selector);
			pairs.push([extractVar(rule, "color"), extractVar(rule, bgProp)]);
		}
		for (const bg of SOLID_BACKDROPS) {
			pairs.push(["--teal-text", bg]);
		}
		pairs.push(
			["--teal-text", "--teal-soft"],
			["--teal-text", "--teal-surface"],
			["--teal-text", "--ok-bg"],
		);

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, pairs, SOLID_BACKDROPS));
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);

		// Permanent darkroom badges in hotFolderIntake.css over #0f151b / #090d11
		const hfiCss = readCss("components/radiology/hotFolderIntake.css");
		const hfiIconTok = extractVar(extractRuleBody(hfiCss, ".hfi-header-icon-box"), "color");
		const hfiHeaderBadgeTok = extractVar(extractRuleBody(hfiCss, ".hfi-header-badge"), "color");
		const hfiFileBadgeTok = extractVar(extractRuleBody(hfiCss, ".hfi-file-modality-badge"), "color");
		assert.equal(hfiIconTok, "--palette-teal-300");
		assert.equal(hfiHeaderBadgeTok, "--palette-teal-300");
		assert.equal(hfiFileBadgeTok, "--palette-teal-300");

		const hfiCanvasBase: Rgba = [15, 21, 27, 1];
		const hfiIconBg = alphaOver([13, 148, 136, 0.25], hfiCanvasBase);
		const hfiHeaderBadgeBg = alphaOver([20, 184, 166, 0.15], hfiCanvasBase);
		const hfiFileBadgeBg = alphaOver([20, 184, 166, 0.2], hfiCanvasBase);

		// Permanent darkroom dock active buttons/chips over rgba(15, 23, 42, 0.92)
		const dockCss = readCss("components/radiology/hotFolderIntakeDock.css");
		const dockBtnTok = extractVar(extractRuleBody(dockCss, ".hfi-dock-btn.active"), "color");
		const dockChipTok = extractVar(extractRuleBody(dockCss, ".hfi-preset-chip.active"), "color");
		assert.equal(dockBtnTok, "--palette-teal-300");
		assert.equal(dockChipTok, "--palette-teal-300");
		const dockPillBg = alphaOver([15, 23, 42, 0.92], [0, 0, 0, 1]);
		const dockBtnBg = alphaOver([20, 184, 166, 0.25], dockPillBg);
		const dockChipBg = alphaOver([20, 184, 166, 0.2], dockPillBg);

		for (const theme of ALL_11_THEMES) {
			const hfiFg = parseColor(resolveToken(PARSED_TOKENS, hfiHeaderBadgeTok, theme)?.value ?? "");
			assert.ok(contrastRatio(hfiFg, hfiIconBg) >= 4.5, `${theme}: .hfi-header-icon-box failed >= 4.5:1`);
			assert.ok(contrastRatio(hfiFg, hfiHeaderBadgeBg) >= 4.5, `${theme}: .hfi-header-badge failed >= 4.5:1`);
			assert.ok(contrastRatio(hfiFg, hfiFileBadgeBg) >= 4.5, `${theme}: .hfi-file-modality-badge failed >= 4.5:1`);

			const dockFg = parseColor(resolveToken(PARSED_TOKENS, dockBtnTok, theme)?.value ?? "");
			assert.ok(contrastRatio(dockFg, dockBtnBg) >= 4.5, `${theme}: .hfi-dock-btn.active failed >= 4.5:1`);
			assert.ok(contrastRatio(dockFg, dockChipBg) >= 4.5, `${theme}: .hfi-preset-chip.active failed >= 4.5:1`);
		}

		// Negative checks: light --teal-text (#0f766e) fails on permanent darkroom badges & dock chips
		const lightTealText = parseColor(resolveToken(PARSED_TOKENS, "--teal-text", "light")?.value ?? "");
		assert.ok(contrastRatio(lightTealText, hfiFileBadgeBg) < 4.5, "Light --teal-text must fail on dark HFI badge");
		assert.ok(contrastRatio(lightTealText, dockChipBg) < 4.5, "Light --teal-text must fail on dark dock chip");

		// Verify tinted alpha backgrounds used in migrated rules
		const alphaCases: ReadonlyArray<{
			label: string;
			themes: readonly (typeof ALL_11_THEMES)[number][];
			bgRgba: Rgba;
			backdrop: "--paper" | "--paper-strong";
		}> = [
			{ label: "rgba(13,148,136,0.08)/--paper", themes: ALL_11_THEMES, bgRgba: [13, 148, 136, 0.08], backdrop: "--paper" },
			{ label: "rgba(13,148,136,0.10)/--paper", themes: ALL_11_THEMES, bgRgba: [13, 148, 136, 0.1], backdrop: "--paper" },
			{ label: "rgba(13,148,136,0.12)/--paper", themes: ALL_11_THEMES, bgRgba: [13, 148, 136, 0.12], backdrop: "--paper" },
			{ label: "rgba(15,118,110,0.10)/--paper", themes: ALL_11_THEMES, bgRgba: [15, 118, 110, 0.1], backdrop: "--paper" },
			{
				label: "rgba(13,148,136,0.22)/--paper-strong",
				themes: ["dark", "night", "cyber_xray", "ocean", "emerald"],
				bgRgba: [13, 148, 136, 0.22],
				backdrop: "--paper-strong",
			},
			{
				label: "rgba(30,41,59,0.50)/--paper",
				themes: ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"],
				bgRgba: [30, 41, 59, 0.5],
				backdrop: "--paper",
			},
		];

		for (const c of alphaCases) {
			for (const theme of c.themes) {
				const fg = parseColor(resolveToken(PARSED_TOKENS, "--teal-text", theme)?.value ?? "");
				const base = parseColor(resolveToken(PARSED_TOKENS, c.backdrop, theme)?.value ?? "");
				const bg = alphaOver(c.bgRgba, base);
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${theme}: --teal-text on ${c.label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// Verify evaluator catches pre-Batch41 --teal regressions in dark/night/oled/sakura
		assert.equal(collectWcagFailures(PARSED_TOKENS, "dark", [["--teal", "--paper"]], ["--paper"]).length, 1);
		assert.equal(collectWcagFailures(PARSED_TOKENS, "night", [["--teal", "--paper"]], ["--paper"]).length, 1);
		assert.equal(collectWcagFailures(PARSED_TOKENS, "oled", [["--teal", "--paper"]], ["--paper"]).length, 1);
		assert.equal(
			collectWcagFailures(PARSED_TOKENS, "sakura", [["--teal", "--paper-soft"]], ["--paper-soft"]).length,
			1,
		);
	});

	it("3. Standalone A4 lab print HTML defines :root --primary, escapes XSS, and keeps >= 7:1 print contrast", () => {
		const order = createDentalLabOrder({
			patientId: "pt-b41-1",
			patientName: `Тест <img src=x onerror="alert('1')">&`,
			doctorId: "doc-b41-1",
			doctorName: "Врач <script>alert(2)</script>",
			orderNumber: `ЗТЛ-41"'><script>`,
			clinicalNotes: `Заметка <svg onload="alert('3')">&'`,
			workTypeId: "crown_zirconia",
			selectedTeeth: [16],
		});
		const html = generateDentalLabOrderA4PrintBlank(order);

		assert.equal(html.includes(`<img src=x onerror="alert('1')">`), false, "Patient XSS must be escaped");
		assert.equal(html.includes("<script>alert(2)</script>"), false, "Doctor XSS must be escaped");
		assert.equal(html.includes(`"'><script>`), false, "Order number XSS must be escaped");
		assert.equal(html.includes(`<svg onload="alert('3')">`), false, "Clinical notes XSS must be escaped");
		assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;"));
		assert.ok(html.includes("&lt;script&gt;alert(2)&lt;/script&gt;"));
		assert.ok(html.includes("ЗТЛ-41&quot;&#39;&gt;&lt;script&gt;"));
		assert.ok(html.includes("&lt;svg onload=&quot;alert(&#39;3&#39;)&quot;&gt;&amp;&#39;"));

		const primaryHex = extractStandaloneRootPrimary(html);
		assert.ok(primaryHex, "Standalone A4 print HTML must define :root { --primary: #...; }");
		assert.equal(
			extractStandaloneRootPrimary(
				`<style>${A4_PRINT_BLANK_CSS.replace(/:root\s*\{[^}]*\}/, "")}</style>`,
			),
			null,
			"Negative check: removing :root block must be detected as undefined --primary",
		);

		const varPrimaryCount = (html.match(/var\(--primary\)/g) ?? []).length;
		assert.equal(varPrimaryCount, 6, `Expected all 6 var(--primary) usages in A4 blank, got ${varPrimaryCount}`);
		assert.match(html, /\.status-cell\.active\s*\{\s*background:\s*var\(--primary\);\s*color:\s*#ffffff;/);

		const primaryColor = parseColor(primaryHex);
		for (const [label, bgHex] of [
			["A4 white body", "#ffffff"],
			["current tech stage row", "#f0fdfa"],
			["box / status strip", "#f8fafc"],
		] as const) {
			const ratio = contrastRatio(primaryColor, parseColor(bgHex));
			assert.ok(ratio >= 7.0, `:root --primary (${primaryHex}) on ${label} (${bgHex}) = ${ratio.toFixed(2)}:1 < 7.0:1`);
		}
		assert.ok(
			contrastRatio(primaryColor, parseColor("#f1f5f9")) >= 6.9,
			`:root --primary (${primaryHex}) on section title (#f1f5f9) must be >= 6.9:1`,
		);
		assert.ok(
			contrastRatio(parseColor("#ffffff"), primaryColor) >= 7.0,
			`#ffffff on active status cell (${primaryHex}) must be >= 7.0:1`,
		);

		// Verify tech stage done/waiting status colors and empty-note text pass WCAG AA/AAA on #f8fafc box
		const statusMatch = /<td[^>]*color:\s*(#[0-9a-f]{6}|var\(--primary\))[^>]*>\s*(ВЫПОЛНЕНО|В РАБОТЕ|ОЖИДАНИЕ)\s*<\/td>/i.exec(html);
		assert.ok(statusMatch, "Expected tech stage status cell in A4 blank");
		assert.equal(html.includes("color: #059669"), false, "Low-contrast #059669 must be replaced");
		assert.equal(html.includes("color: #94a3b8"), false, "Low-contrast #94a3b8 must be replaced");
		assert.ok(contrastRatio(parseColor("#065f46"), parseColor("#f8fafc")) >= 7.0);
		assert.ok(contrastRatio(parseColor("#475569"), parseColor("#f8fafc")) >= 7.0);
		assert.ok(contrastRatio(parseColor("#0f172a"), parseColor("#ffffff")) >= 7.0);
	});
});
