/**
 * batch153ComponentsCssPrimaryFgWcag6G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + darkroom isolation + live A4 print verification
 * for Batch 153 (components/**\/*.css primary/teal foreground tokens & #0d9488 removal).
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowEngine.js";
import { generateDentalLabOrderA4PrintBlank } from "../components/lab/dentalLabWorkflowExport.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPONENTS_DIR = path.join(WEB_SRC, "components");
const TOKENS_CSS_TEXT = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS_TEXT);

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

const CHART_DATAVIZ_ALLOWLIST = new Set(["components/ui/charts/chartsTokens.css"]);

const MIGRATED_47_FILES = [
	"components/analytics/curatorStyles/curatorHeaderAndKpi.css",
	"components/analytics/curatorStyles/curatorPatientCard.css",
	"components/analytics/executiveStyles/execFunnel.css",
	"components/analytics/executiveStyles/execKpiCards.css",
	"components/analytics/executiveStyles/mobileExecPaymentBreakdown.css",
	"components/analytics/styles/analyticsStudio.css",
	"components/booking/styles/bookingElectronicTicket.css",
	"components/booking/styles/bookingFloatingBottomBar.css",
	"components/booking/styles/bookingHeader.css",
	"components/booking/styles/bookingStepperBar.css",
	"components/communications/styles/mobileMessenger/mobileMessengerAvatars.css",
	"components/copilot/CopilotVoiceStenographer.css",
	"components/copilot/styles/copilotStudio.css",
	"components/copilot/styles/copilotTrigger.css",
	"components/dashboard/doctorKickoff/kickoffActions.css",
	"components/dashboard/doctorKickoff/kickoffLayout.css",
	"components/diagnostics/toothDrawer/styles/toothDrawerRvgImaging.css",
	"components/diagnostics/toothDrawer/styles/toothDrawerStatePills.css",
	"components/documents/documentsStudio.css",
	"components/emr/emrStyles/emrLayoutAndHeader.css",
	"components/finance/pnl/pnlStyles/pnlFooter.css",
	"components/implants/implants.css",
	"components/lab/mobile/styles/mobileLabThumbBar.css",
	"components/layout/MobileTabBar.css",
	"components/leads/styles/focusTableRows.css",
	"components/leads/styles/leadsCardStyles.css",
	"components/leads/styles/leadsKanbanPart18.css",
	"components/mobile/mobileHigPrimitives.css",
	"components/orthodontics/styles/orthodonticsStudio.css",
	"components/patients/patientHistory/styles/timelineActions.css",
	"components/patients/patientHistory/styles/timelineButtons.css",
	"components/patients/styles/patientStudio.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinHeader.css",
	"components/radiology/cephModal/CephalometricAnalysisModal.css",
	"components/radiology/hotFolderIntakeDock.css",
	"components/radiology/mobileRadiology.css",
	"components/schedule/chairStyles/chairSchedulePillsAndDrag.css",
	"components/schedule/mobile/agendaStyles/agendaBottomBar.css",
	"components/schedule/mobile/agendaStyles/agendaDarkThemeAndAnimations.css",
	"components/schedule/mobile/agendaStyles/agendaDayStrip.css",
	"components/schedule/roster/doctorMatrix/shiftEditor/shiftEditor.css",
	"components/schedule/scheduleStyles/scheduleToolbarAndChips.css",
	"components/settings/HardwareSettingsTab.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css",
	"components/surgery/surgery.css",
	"components/surgery/surgeryHub.css",
	"components/treatment-plans/styles/treatmentPlanStudio.css",
] as const;

type ParsedCssEntry = {
	readonly relPath: string;
	readonly root: Root;
};

function collectComponentCssPaths(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			collectComponentCssPaths(full, out);
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(path.relative(WEB_SRC, full).replace(/\\/g, "/"));
		}
	}
	return out.sort();
}

const ALL_COMPONENT_CSS_PATHS = collectComponentCssPaths(COMPONENTS_DIR);
const PARSED_COMPONENT_CSS: readonly ParsedCssEntry[] = ALL_COMPONENT_CSS_PATHS.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));
const PARSED_BY_PATH = new Map<string, Root>(
	PARSED_COMPONENT_CSS.map((entry) => [entry.relPath, entry.root]),
);

const WHITE_LITERAL_RE =
	/^(?:#fff|#ffffff|white|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1(?:\.0*)?\s*)?\))$/i;
const PRIMARY_FILL_VAR_RE =
	/var\(\s*--(?:primary|primary-hover|primary-strong|brand-primary|accent-primary|tp-primary)\b/i;
const TEAL_FILL_VAR_RE = /var\(\s*--(?:teal|teal-dark|teal-fill)(?:\s*,|\s*\))/i;
const BG_ANY_ACCENT_RE =
	/var\(\s*--(?:primary|primary-hover|primary-strong|brand-primary|accent-primary|tp-primary|teal|teal-dark|teal-fill)(?:\s*,|\s*\))/i;
const FG_UNSAFE_ACCENT_RE = /^var\(\s*--(?:teal|primary)(?:\s*,|\s*\))/i;
const LEGACY_0D9488_RE = /#0d9488\b/i;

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
	let matched: Rule | null = null;
	const target = selector.replace(/\s+/g, " ").trim();
	root.walkRules((rule) => {
		if (matched !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			matched = rule;
		}
	});
	return matched;
}

function auditRuleContrastTokens(entries: readonly ParsedCssEntry[]): {
	readonly whiteOnAccent: string[];
	readonly legacy0d9488: string[];
	readonly unsafeFgAccent: string[];
	readonly mismatchedFgPair: string[];
} {
	const whiteOnAccent: string[] = [];
	const legacy0d9488: string[] = [];
	const unsafeFgAccent: string[] = [];
	const mismatchedFgPair: string[] = [];

	for (const { relPath, root } of entries) {
		root.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			const decls = getDeclMap(rule);
			const bg = decls.get("background") ?? decls.get("background-color") ?? "";
			const color = decls.get("color") ?? "";

			rule.each((node) => {
				if (node.type !== "decl") return;
				const prop = node.prop.trim().toLowerCase();
				const val = node.value.trim();
				const line = node.source?.start?.line ?? 0;

				if (!CHART_DATAVIZ_ALLOWLIST.has(relPath) && LEGACY_0D9488_RE.test(val)) {
					legacy0d9488.push(`${relPath}:${line} [${sel}] ${prop}: ${val}`);
				}
				if (prop === "color" && FG_UNSAFE_ACCENT_RE.test(val)) {
					unsafeFgAccent.push(`${relPath}:${line} [${sel}] color: ${val}`);
				}
			});

			if ((BG_ANY_ACCENT_RE.test(bg) || LEGACY_0D9488_RE.test(bg)) && WHITE_LITERAL_RE.test(color)) {
				whiteOnAccent.push(`${relPath} [${sel}] bg="${bg}" color="${color}"`);
			}
			if (TEAL_FILL_VAR_RE.test(bg) && !PRIMARY_FILL_VAR_RE.test(bg) && /^var\(\s*--primary-fg\b/i.test(color)) {
				mismatchedFgPair.push(`${relPath} [${sel}] teal bg with --primary-fg`);
			}
			if (PRIMARY_FILL_VAR_RE.test(bg) && /^var\(\s*--on-teal\b/i.test(color)) {
				mismatchedFgPair.push(`${relPath} [${sel}] primary bg with --on-teal`);
			}
		});
	}

	return { whiteOnAccent, legacy0d9488, unsafeFgAccent, mismatchedFgPair };
}

function resolveColorOrThrow(token: string, theme: (typeof ALL_11_THEMES)[number]) {
	const resolved = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(resolved, `Missing CSS token ${token} in theme ${theme}`);
	return parseColor(resolved.value);
}

describe("Batch 153: components/**/*.css primary-fg/on-teal WCAG & lab A4 print", () => {
	it("1. All 642+ components CSS files have zero white-on-primary/teal, zero #0d9488 (excl. chart series), zero fg var(--teal|--primary)", () => {
		assert.ok(
			ALL_COMPONENT_CSS_PATHS.length >= 600,
			`Expected full components CSS tree, got ${ALL_COMPONENT_CSS_PATHS.length}`,
		);
		for (const relPath of MIGRATED_47_FILES) {
			assert.ok(PARSED_BY_PATH.has(relPath), `Missing migrated CSS file: ${relPath}`);
		}

		const report = auditRuleContrastTokens(PARSED_COMPONENT_CSS);
		assert.deepEqual(report.whiteOnAccent, [], `Literal white on primary/teal bg:\n${report.whiteOnAccent.join("\n")}`);
		assert.deepEqual(report.legacy0d9488, [], `Legacy #0d9488 remains:\n${report.legacy0d9488.join("\n")}`);
		assert.deepEqual(report.unsafeFgAccent, [], `Unsafe fg var(--teal|--primary):\n${report.unsafeFgAccent.join("\n")}`);
		assert.deepEqual(report.mismatchedFgPair, [], `Mismatched fg/bg token pairs:\n${report.mismatchedFgPair.join("\n")}`);

		// Verify synthetic regression detection catches each bug class
		const broken = auditRuleContrastTokens([
			{
				relPath: "components/demo/broken.css",
				root: postcss.parse(
					".a { background: var(--teal, #0d9488); color: #ffffff; } .b { color: var(--teal, #0d9488); } .c { background: var(--teal); color: var(--primary-fg); }",
				),
			},
		]);
		assert.equal(broken.whiteOnAccent.length, 1);
		assert.equal(broken.legacy0d9488.length, 2);
		assert.equal(broken.unsafeFgAccent.length, 1);
		assert.equal(broken.mismatchedFgPair.length, 1);
	});

	it("2. Migrated high-risk rules bind exact semantic foreground tokens with zero gradient/hex fallbacks", () => {
		const checks: ReadonlyArray<{
			readonly file: string;
			readonly selector: string;
			readonly bgProp: "background" | "background-color";
			readonly expectedBg: string;
			readonly expectedColor: string;
		}> = [
			{
				file: "components/emr/emrStyles/emrLayoutAndHeader.css",
				selector: ".emr-studio-btn-primary",
				bgProp: "background",
				expectedBg: "var(--teal, #0f766e)",
				expectedColor: "var(--on-teal)",
			},
			{
				file: "components/mobile/mobileHigPrimitives.css",
				selector: ".mobile-primary-cta",
				bgProp: "background",
				expectedBg: "var(--teal, #0f766e)",
				expectedColor: "var(--on-teal)",
			},
			{
				file: "components/dashboard/doctorKickoff/kickoffActions.css",
				selector: ".kickoff-action-btn.btn-shift-open",
				bgProp: "background",
				expectedBg: "var(--teal, #0f766e)",
				expectedColor: "var(--on-teal)",
			},
			{
				file: "components/radiology/hotFolderIntakeDock.css",
				selector: ".hfi-primary-attach-btn",
				bgProp: "background",
				expectedBg: "var(--teal, #0f766e)",
				expectedColor: "var(--on-teal)",
			},
			{
				file: "components/radiology/hotFolderIntakeDock.css",
				selector: ".hfi-fdi-quick-chip.active, .hfi-fdi-quick-chip.active.dente-ui-btn",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/radiology/hotFolderIntakeDock.css",
				selector: ".hfi-tooth-btn.selected",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/settings/HardwareSettingsTab.css",
				selector: ".hw-btn-compact.primary",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/booking/styles/bookingHeader.css",
				selector: ".dbw-header",
				bgProp: "background",
				expectedBg: "var(--primary, #0f766e)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/booking/styles/bookingFloatingBottomBar.css",
				selector:
					".dente-booking-widget .dbw-floating-cta-btn, .dente-booking-widget .dbw-floating-cta-btn.primary-button",
				bgProp: "background",
				expectedBg: "var(--primary, var(--dbw-primary))",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/leads/styles/leadsCardStyles.css",
				selector: ".lead-kanban-card button.primary-button",
				bgProp: "background",
				expectedBg: "var(--teal)",
				expectedColor: "var(--on-teal)",
			},
			{
				file: "components/diagnostics/toothDrawer/styles/toothDrawerRvgImaging.css",
				selector: ".dente-rvg-ctrl-btn.active",
				bgProp: "background",
				expectedBg: "var(--brand-primary, var(--teal))",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/diagnostics/toothDrawer/styles/toothDrawerStatePills.css",
				selector: ".dente-state-quick-chip.active",
				bgProp: "background",
				expectedBg: "var(--brand-primary, var(--teal))",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/surgery/surgeryHub.css",
				selector: ".surgery-primary-cta",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/analytics/curatorStyles/curatorHeaderAndKpi.css",
				selector: ".curator-header-icon",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/analytics/curatorStyles/curatorPatientCard.css",
				selector: ".curator-action-primary",
				bgProp: "background-color",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/treatment-plans/styles/treatmentPlanStudio.css",
				selector: ".tp-primary-cta-btn",
				bgProp: "background",
				expectedBg: "var(--primary)",
				expectedColor: "var(--primary-fg)",
			},
			{
				file: "components/treatment-plans/styles/treatmentPlanStudio.css",
				selector: ".tp-primary-cta-btn:hover",
				bgProp: "background",
				expectedBg: "var(--primary-hover)",
				expectedColor: "var(--primary-fg)",
			},
		];

		for (const item of checks) {
			const root = PARSED_BY_PATH.get(item.file);
			assert.ok(root, `Missing parsed AST for ${item.file}`);
			const rule = findRule(root, item.selector);
			assert.ok(rule, `Missing selector "${item.selector}" in ${item.file}`);
			const decls = getDeclMap(rule);
			assert.equal(decls.get(item.bgProp), item.expectedBg, `${item.file} ${item.selector} bg mismatch`);
			assert.equal(decls.get("color"), item.expectedColor, `${item.file} ${item.selector} color mismatch`);
		}

		// Foreground text rules moved from var(--teal, #0d9488) to var(--teal-text)
		const fgTextChecks: ReadonlyArray<readonly [string, string]> = [
			["components/dashboard/doctorKickoff/kickoffLayout.css", ".doctor-kickoff-icon-box"],
			["components/layout/MobileTabBar.css", ".ios-grouped-row.active .ios-row-title"],
			["components/mobile/mobileHigPrimitives.css", ".mobile-item-leading-icon"],
		];
		for (const [file, selector] of fgTextChecks) {
			const root = PARSED_BY_PATH.get(file);
			assert.ok(root, `Missing AST for ${file}`);
			const rule = findRule(root, selector);
			assert.ok(rule, `Missing selector "${selector}" in ${file}`);
			assert.equal(getDeclMap(rule).get("color"), "var(--teal-text)");
		}

		// HotFolder tooth chip must be solid primary fill (no gradient)
		const dockRoot = PARSED_BY_PATH.get("components/radiology/hotFolderIntakeDock.css");
		assert.ok(dockRoot);
		const toothSel = findRule(dockRoot, ".hfi-tooth-btn.selected");
		assert.ok(toothSel);
		assert.equal((getDeclMap(toothSel).get("background") ?? "").includes("gradient"), false);
	});

	it("3. All 11 themes (incl. oled, ocean, emerald, cyber_xray, sakura) and darkroom isolation pass WCAG 2.1 AA (>= 4.5:1)", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-hover"],
			["--primary-fg", "--primary-strong"],
			["--on-teal", "--teal"],
			["--on-teal", "--teal-fill"],
			["--teal-text", "--paper"],
			["--teal-text", "--paper-soft"],
			["--teal-text", "--teal-soft"],
		];

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, pairs, ["--paper", "--paper-soft"]));
		}
		assert.deepEqual(failures, [], `11-theme WCAG failures:\n${failures.join("\n")}`);

		// Negative guards proving why #ffffff on --teal/#0d9488/#14b8a6 is forbidden
		const white = parseColor("#ffffff");
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const tealBg = resolveColorOrThrow("--teal", theme);
			assert.ok(
				contrastRatio(white, tealBg) < 4.5,
				`Expected #ffffff on ${theme} --teal to fail AA`,
			);
			const onTeal = resolveColorOrThrow("--on-teal", theme);
			assert.ok(
				contrastRatio(onTeal, tealBg) >= 4.5,
				`Expected --on-teal on ${theme} --teal to pass AA`,
			);
		}
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5, "#ffffff on #0d9488 must fail AA");
		assert.ok(contrastRatio(white, parseColor("#14b8a6")) < 4.5, "#ffffff on #14b8a6 must fail AA");
		assert.ok(contrastRatio(white, parseColor("#0f766e")) >= 4.5, "#ffffff on #0f766e must pass AA");
		assert.ok(contrastRatio(white, parseColor("#0284c7")) < 4.5, "#ffffff on #0284c7 must fail AA");

		// Verify radiology darkroom isolation block defines --primary-fg and --on-teal with >= 4.5:1
		const radRoot = PARSED_BY_PATH.get("components/radiology/mobileRadiology.css");
		assert.ok(radRoot);
		const darkroomDecls = new Map<string, string>();
		radRoot.walkRules((rule) => {
			if (rule.selector.includes('[data-radiology-darkroom="true"]')) {
				for (const [k, v] of getDeclMap(rule)) {
					darkroomDecls.set(k, v);
				}
			}
		});
		assert.equal(darkroomDecls.get("--primary-fg"), "#ffffff");
		assert.equal(darkroomDecls.get("--on-teal"), "#ffffff");
		assert.ok((darkroomDecls.get("--primary") ?? "").includes("#0f766e"));
		assert.ok((darkroomDecls.get("--teal") ?? "").includes("#0f766e"));

		// Verify MobileTabBar.css has zero #2dd4bf fallbacks and passes AA across all 6 dark themes (incl. oled & cyber_xray)
		const tabBarRoot = PARSED_BY_PATH.get("components/layout/MobileTabBar.css");
		assert.ok(tabBarRoot);
		const tabBar2dd4bf: string[] = [];
		tabBarRoot.walkDecls((decl) => {
			if (/#2dd4bf\b/i.test(decl.value)) {
				tabBar2dd4bf.push(`L${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
		assert.deepEqual(tabBar2dd4bf, [], `MobileTabBar.css still contains #2dd4bf fallback: ${tabBar2dd4bf.join(", ")}`);
		let activeStroke = "";
		tabBarRoot.walkRules((rule) => {
			if (rule.selector.includes('[data-theme="cyber_xray"] .mobile-tab-item.active .mobile-tab-icon')) {
				activeStroke = getDeclMap(rule).get("stroke") ?? "";
			}
		});
		assert.equal(activeStroke, "var(--teal-text)");
		for (const darkTheme of ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const) {
			const fg = resolveColorOrThrow("--teal-text", darkTheme);
			const paperStrong = resolveColorOrThrow("--paper-strong", darkTheme);
			const pillBg = [
				0.18 * 45 + 0.82 * paperStrong[0],
				0.18 * 212 + 0.82 * paperStrong[1],
				0.18 * 191 + 0.82 * paperStrong[2],
				1,
			] as const;
			assert.ok(
				contrastRatio(fg, paperStrong) >= 4.5,
				`${darkTheme}: MobileTabBar --teal-text on --paper-strong < 4.5:1`,
			);
			assert.ok(
				contrastRatio(fg, pillBg) >= 4.5,
				`${darkTheme}: MobileTabBar --teal-text on active pill < 4.5:1`,
			);
		}
	});

	it("4. Live A4 print blank from dentalLabWorkflowExport keeps AAA #115e59 --primary (>= 7.0:1) and zero #0d9488; @media print uses no var(--primary-fg|--on-teal)", () => {
		const badPrintDecls: string[] = [];
		for (const { relPath, root } of PARSED_COMPONENT_CSS) {
			root.walkAtRules("media", (atRule) => {
				if (!/print/i.test(atRule.params)) return;
				atRule.walkDecls((decl) => {
					if (/var\(\s*--(?:primary-fg|on-teal)\b/i.test(decl.value)) {
						badPrintDecls.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
					}
				});
			});
		}
		assert.deepEqual(badPrintDecls, [], `Light-text var inside @media print:\n${badPrintDecls.join("\n")}`);
		const order = createDentalLabOrder({
			patientId: "pt-b153-1",
			patientName: "Пациент Тестовый",
			doctorId: "doc-b153-1",
			doctorName: "Врач Тестовый",
			orderNumber: "ЗТЛ-153",
			workTypeId: "crown_zirconia",
			selectedTeeth: [16],
		});
		const html = generateDentalLabOrderA4PrintBlank(order);
		assert.equal(LEGACY_0D9488_RE.test(html), false, "A4 print blank must never emit #0d9488");
		const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(html);
		assert.ok(styleMatch?.[1], "A4 blank must embed <style>");
		const printAst = postcss.parse(styleMatch[1]);
		const rootRule = findRule(printAst, ":root");
		assert.ok(rootRule, "A4 print blank must declare :root");
		const rootPrimary = getDeclMap(rootRule).get("--primary") ?? "";
		assert.equal(rootPrimary, "#115e59", "Keep AAA #115e59 (7.59:1), do not downgrade to AA #0f766e (5.47:1)");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor(rootPrimary)) >= 7.0);
		assert.ok(contrastRatio(parseColor(rootPrimary), parseColor("#ffffff")) >= 7.0);
		const activeCell = findRule(printAst, ".status-cell.active");
		assert.ok(activeCell);
		assert.equal(getDeclMap(activeCell).get("background"), "var(--primary)");
		assert.equal(getDeclMap(activeCell).get("color"), "#ffffff");
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#ffffff")) >= 5.4);
	});
});
