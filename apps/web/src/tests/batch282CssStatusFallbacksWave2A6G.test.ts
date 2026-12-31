/**
 * batch282CssStatusFallbacksWave2A6G.test.ts
 *
 * PostCSS AST + runtime SSR/hook + 11-theme WCAG 2.1 AA verification for Batch 282 (Wave 2A):
 * 1. All 13 target CSS files drop all 22 dead status fallback declarations for
 *    `var(--warn-border|bad-border|bad-line|bad-soft|rust-soft|warning-soft|danger-soft, ...)`
 *    and bind bare canonical tokens.
 * 2. All 13 target TS/TSX files have 0 status fallbacks (comment-stripped source scan across
 *    all 16 migrated sites -> bare tokens) AND live runtime execution of Wave 2A components,
 *    style builders, and hooks renders bare canonical tokens with 0 status fallbacks
 *    (`computeLeadCardStyle`, `SbpQrHeader`, `LostPatientsRiskList`, `ActionConfirmDiffBox`,
 *    `ActiveDiffCard`, `CopilotToolLogsView`, `DicomAiFindingsDrawer`, `BatchWriteoffShiftStats`,
 *    `LeadCardBadges`, `EndoCanalsTableSection`, `useHygieneCalculations`).
 * 3. `01-tokens.css` defines all 6 real status tokens across `:root` and all 11 live themes,
 *    keeps ghost token `--bad-border` strictly absent across `:root` and all 11 themes, and
 *    defines every `var(--...)` referenced in the 13 CSS files and on all migrated TS/TSX lines.
 * 4. Status fg/bg pairs used in Wave 2A pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes.
 * 5. Synthetic negative guards catch all 7 status fallbacks, nested fallbacks, ghost `--bad-border`,
 *    and undefined `var(--...)` references while sparing clean bare tokens.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeMode } from "../lib/themeClasses.js";
import { LostPatientsRiskList } from "../components/analytics/lostPatientsModules/LostPatientsRiskList.js";
import { SbpQrHeader } from "../components/billing/sbp/SbpQrHeader.js";
import { ActionConfirmDiffBox } from "../components/copilot/actionConfirm/ActionConfirmDiffBox.js";
import { ActiveDiffCard } from "../components/copilot/cards/ActiveDiffCard.js";
import { CopilotToolLogsView } from "../components/copilot/cards/CopilotToolLogsView.js";
import { EndoCanalsTableSection } from "../components/endo/studioModules/EndoCanalsTableSection.js";
import { useHygieneCalculations } from "../components/hygiene/useHygieneCalculations.js";
import { DicomAiFindingsDrawer } from "../components/imaging/DicomAiFindingsDrawer.js";
import { BatchWriteoffShiftStats } from "../components/inventory/writeoff/BatchWriteoffShiftStats.js";
import { LeadCardBadges } from "../components/leads/card/LeadCardBadges.js";
import { computeLeadCardStyle } from "../components/leads/card/leadCardStyles.js";
import {
	collectWcagFailures,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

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

const TARGET_13_CSS_FILES = [
	"components/analytics/styles/analyticsStudio.css",
	"components/billing/installmentsStyles/installmentsTableAndBadges.css",
	"components/copilot/actionStyles/copilotActionConfirmCard.css",
	"components/copilot/actionStyles/copilotActionConfirmForms.css",
	"components/copilot/cardsStyles/copilotPatientFinanceStrip.css",
	"components/copilot/cardsStyles/copilotProactiveAlertBody.css",
	"components/copilot/cardsStyles/copilotProactiveAlertHeader.css",
	"components/copilot/cardsStyles/copilotSentimentBadges.css",
	"components/dashboard/doctorKickoff/kickoffLayout.css",
	"components/emr/emrStyles/emrDiagnosisAndBlack.css",
	"components/emr/emrStyles/emrObjectiveExam.css",
	"components/finance/pnl/pnlStyles/pnlBreakdownTable.css",
	"components/leads/styles/mobileFeedHeader.css",
] as const;

const TARGET_13_TS_FILES = [
	"components/analytics/CuratorDashboard.tsx",
	"components/analytics/lostPatientsModules/LostPatientsRiskList.tsx",
	"components/billing/sbp/SbpQrHeader.tsx",
	"components/cashbox/CashRegisterStudioModal.tsx",
	"components/copilot/actionConfirm/ActionConfirmDiffBox.tsx",
	"components/copilot/cards/ActiveDiffCard.tsx",
	"components/copilot/cards/CopilotToolLogsView.tsx",
	"components/endo/studioModules/EndoCanalsTableSection.tsx",
	"components/hygiene/useHygieneCalculations.ts",
	"components/imaging/DicomAiFindingsDrawer.tsx",
	"components/inventory/writeoff/BatchWriteoffShiftStats.tsx",
	"components/leads/card/LeadCardBadges.tsx",
	"components/leads/card/leadCardStyles.ts",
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

const MIGRATED_TS_LINE_TOKENS: ReadonlyArray<readonly [string, readonly string[]]> = [
	["components/analytics/CuratorDashboard.tsx", ["--bad-line"]],
	["components/analytics/lostPatientsModules/LostPatientsRiskList.tsx", ["--danger", "--danger-soft"]],
	["components/billing/sbp/SbpQrHeader.tsx", ["--warning-soft", "--warning"]],
	["components/cashbox/CashRegisterStudioModal.tsx", ["--danger-soft"]],
	["components/copilot/actionConfirm/ActionConfirmDiffBox.tsx", ["--danger", "--danger-soft"]],
	["components/copilot/cards/ActiveDiffCard.tsx", ["--danger", "--danger-soft"]],
	["components/copilot/cards/CopilotToolLogsView.tsx", ["--danger-soft", "--danger"]],
	["components/endo/studioModules/EndoCanalsTableSection.tsx", ["--warning-soft", "--warning", "--ink"]],
	["components/hygiene/useHygieneCalculations.ts", ["--warn-bg", "--warn-fg", "--warn-border", "--bad-bg", "--bad-fg", "--bad-line"]],
	["components/imaging/DicomAiFindingsDrawer.tsx", ["--warning", "--warning-soft", "--danger", "--danger-soft"]],
	["components/inventory/writeoff/BatchWriteoffShiftStats.tsx", ["--warning-soft", "--warning"]],
	["components/leads/card/LeadCardBadges.tsx", ["--rust-soft"]],
	["components/leads/card/leadCardStyles.ts", ["--rust-soft"]],
];

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function stripTsCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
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

function collectTsFallbackHits(relPaths: readonly string[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const relPath of relPaths) {
		const raw = readFileSync(path.join(WEB_SRC, relPath), "utf8");
		const cleaned = stripTsCommentsPreservingLines(raw);
		const lines = cleaned.split(/\r?\n/);
		for (let i = 0; i < lines.length; i += 1) {
			const line = lines[i] ?? "";
			if (re.test(line)) {
				hits.push(`${relPath}:${i + 1} ${line.trim()}`);
			}
		}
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

describe("Batch 282: Wave 2A status token fallbacks (26 files / 38 hits -> 0/0) & 11-theme invariant (6G)", () => {
	it("1. All 13 CSS target files drop all 22 dead status fallbacks and bind bare canonical tokens", () => {
		const parsed = TARGET_13_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(parsed, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found in Wave 2A CSS files",
		);

		const darkEmrToothPathology =
			':is( [data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark ) .emr-studio-tooth-cell.pathology';

		const darkAll6Prefix =
			':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark)';

		const expectations: ReadonlyArray<readonly [string, string, string, string]> = [
			["components/analytics/styles/analyticsStudio.css", ".studio-badge-norm-reserve", "background", "var(--warning-soft)"],
			["components/analytics/styles/analyticsStudio.css", ".studio-badge-norm-overload", "background", "var(--danger-soft)"],
			["components/analytics/styles/analyticsStudio.css", `${darkAll6Prefix} .studio-badge-norm-reserve`, "background", "var(--warning-soft)"],
			["components/analytics/styles/analyticsStudio.css", `${darkAll6Prefix} .studio-badge-norm-overload`, "background", "var(--danger-soft)"],
			["components/billing/installmentsStyles/installmentsTableAndBadges.css", ".patient-installments-badge-overdue", "background", "var(--danger-soft)"],
			["components/copilot/actionStyles/copilotActionConfirmCard.css", ".copilot-action-confirm-card.destructive", "background-color", "var(--rust-soft)"],
			["components/copilot/actionStyles/copilotActionConfirmForms.css", ".copilot-action-confirm-actions button.copilot-btn-reject:hover", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotPatientFinanceStrip.css", ".copilot-pp-allergy-alert.danger", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotProactiveAlertBody.css", ".copilot-proactive-action-btn.danger", "box-shadow", "0 2px 6px var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotProactiveAlertHeader.css", ".copilot-proactive-card.critical", "box-shadow", "0 4px 14px var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotProactiveAlertHeader.css", ".copilot-proactive-card.critical .copilot-proactive-badge", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-emergency", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-emergency", "border-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-negative", "background-color", "var(--rust-soft)"],
			["components/copilot/cardsStyles/copilotSentimentBadges.css", ".copilot-sentiment-badge.sentiment-negative", "border-color", "var(--rust-soft)"],
			["components/dashboard/doctorKickoff/kickoffLayout.css", ".doctor-kickoff-telemetry.telemetry-offline", "border", "1px solid var(--warn-border)"],
			["components/emr/emrStyles/emrDiagnosisAndBlack.css", ".emr-studio-status-badge.pending", "border", "1px solid var(--warn-border)"],
			["components/emr/emrStyles/emrObjectiveExam.css", ".emr-studio-tooth-cell.pathology", "background", "var(--rust-soft)"],
			["components/emr/emrStyles/emrObjectiveExam.css", darkEmrToothPathology, "background", "var(--rust-soft)"],
			["components/finance/pnl/pnlStyles/pnlBreakdownTable.css", ".pnl-tag-cogs", "background", "var(--rust-soft)"],
			["components/finance/pnl/pnlStyles/pnlBreakdownTable.css", ".pnl-status-pill.danger", "background", "var(--rust-soft)"],
			["components/leads/styles/mobileFeedHeader.css", ".leads-mobile-sla-alert", "background", "var(--rust-soft)"],
		];
		assert.equal(expectations.length, 22);
		assertRuleDecls(new Map(parsed.map((item) => [item.relPath, item.root])), expectations);
	});

	it("2. Wave 2A runtime components, style builders, and hooks emit bare canonical status tokens with 0 fallbacks across all 13 TS/TSX files", () => {
		assert.equal(TARGET_13_CSS_FILES.length + TARGET_13_TS_FILES.length, 26);
		assert.deepEqual(
			collectTsFallbackHits(TARGET_13_TS_FILES, STATUS_FALLBACK_RE),
			[],
			"Residual status fallback found in Wave 2A TS/TSX files",
		);
		const noop = () => {};
		const breachedStyle = computeLeadCardStyle({
			cardBg: "var(--paper)",
			borderColor: "var(--line)",
			sla: {
				urgency: "breached",
				minutesElapsed: 42,
				label: "SLA просрочен (+42м)",
				badgeColor: "var(--rust)",
				badgeBg: "var(--rust-soft)",
				badgeBorder: "var(--rust)",
				isBreached: true,
				formattedDuration: "+42м",
			},
		});
		assert.equal(breachedStyle.border, "1px solid var(--rust-soft)");

		const renderedSamples: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"LostPatientsRiskList",
				renderToStaticMarkup(
					React.createElement(LostPatientsRiskList, {
						loading: false,
						error: "Сбой загрузки",
						filteredPatients: [],
						openMenuPatientId: null,
						onToggleMenu: noop,
						onOpenCard: noop,
						onGenerateOffer: noop,
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
			[
				"SbpQrHeader",
				renderToStaticMarkup(
					React.createElement(SbpQrHeader, { status: "awaiting", secondsLeft: 5 }),
				),
				["bg-[var(--warning-soft)]"],
			],
			[
				"ActionConfirmDiffBox",
				renderToStaticMarkup(
					React.createElement(ActionConfirmDiffBox, {
						clinicalDiff: { target: "Зуб 36", from: "Интактный", to: "Кариес" },
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
			[
				"ActiveDiffCard",
				renderToStaticMarkup(
					React.createElement(ActiveDiffCard, {
						diff: {
							id: "diff-282",
							title: "Обновление дневника",
							targetEntity: "ЭМК",
							beforeText: "Старый текст",
							afterText: "Новый текст",
						},
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
			[
				"CopilotToolLogsView",
				renderToStaticMarkup(
					React.createElement(CopilotToolLogsView, {
						logs: [
							{
								id: "log-282",
								toolName: "update_tooth_status",
								category: "clinical",
								status: "rejected",
								args: {},
								resultSummary: "Отклонено врачом",
								timestamp: "10:15",
							},
						],
					}),
				),
				["bg-[var(--danger-soft)]"],
			],
			[
				"DicomAiFindingsDrawer",
				renderToStaticMarkup(
					React.createElement(DicomAiFindingsDrawer, {
						isOpen: true,
						onClose: noop,
						plan: { groups: [], unreadableCodes: [], noFormulaStateCodes: ["36"] },
						selectedFindingCodes: new Set<string>(),
						setSelectedFindingCodes: noop,
						appliedToothCodes: [],
						formulaFailure: "Ошибка записи в формулу",
						aiReport: null,
						isApplyingToChart: false,
						onApplyFindingsToChart: noop,
					}),
				),
				["background-color:var(--warning-soft)", "background-color:var(--danger-soft)"],
			],
			[
				"BatchWriteoffShiftStats",
				renderToStaticMarkup(
					React.createElement(BatchWriteoffShiftStats, {
						date: "2026-12-30",
						shiftStats: { completedVisitsCount: 3, totalProceduresCount: 5, breakdown: [] },
						hasOverdraft: true,
					}),
				),
				["bg-[var(--warning-soft)]"],
			],
			[
				"LeadCardBadges",
				renderToStaticMarkup(
					React.createElement(LeadCardBadges, {
						lead: {
							id: "lead-282",
							name: "Тестов Иван",
							status: "trash",
							dropReason: "Дорого",
						},
						sla: {
							urgency: "breached",
							minutesElapsed: 42,
							label: "SLA просрочен (+42м)",
							badgeColor: "var(--rust)",
							badgeBg: "var(--rust-soft)",
							badgeBorder: "var(--rust)",
							isBreached: true,
							formattedDuration: "+42м",
						},
						dropReasonMatch: "Дорого",
						onOpenPatient: noop,
						formatTimestamp: () => "10:00",
					}),
				),
				["background:var(--rust-soft)", "border:1px solid var(--rust-soft)"],
			],
			[
				"EndoCanalsTableSection",
				renderToStaticMarkup(
					React.createElement(EndoCanalsTableSection, {
						activeTooth: 11,
						canals: [
							{
								id: "c1",
								canalName: "K1",
								workingLengthMm: 21,
								masterApicalFile: "25",
								taper: ".04 (Конусность 4%)",
							},
							{
								id: "c2",
								canalName: "K2",
								workingLengthMm: 20,
								masterApicalFile: "25",
								taper: ".04 (Конусность 4%)",
							},
						],
						onApplyAllCanalsApex00: noop,
						onUpdateCanal: noop,
						onToggleObliteration: noop,
						onAdjustLength: noop,
						onUpdateCanalLength: noop,
						onRemoveCanal: noop,
					}),
				),
				["bg-[var(--warning-soft)]"],
			],
		];

		for (const [label, html, expectedTokens] of renderedSamples) {
			assert.ok(html.length > 0, `${label} rendered empty HTML`);
			assert.equal(
				STATUS_FALLBACK_RE.test(html),
				false,
				`${label} leaked a status token fallback in rendered HTML`,
			);
			for (const snippet of expectedTokens) {
				assert.ok(html.includes(snippet), `${label} missing expected "${snippet}"`);
			}
		}

		// Runtime hook check for useHygieneCalculations (moderate & poor Silness-Löe badge classes)
		const runner = createHookRunner(() => useHygieneCalculations());
		let hook = runner.render(undefined);
		hook.setSilnessScores({
			16: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			12: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			24: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			36: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			32: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
			44: { vestibular: 1, oral: 1, mesial: 1, distal: 1 },
		});
		hook = runner.rerender();
		assert.ok(hook.silnessResult.badgeClass.includes("bg-[var(--warn-bg)]"));
		assert.ok(hook.silnessResult.badgeClass.includes("text-[var(--warn-fg)]"));
		assert.equal(STATUS_FALLBACK_RE.test(hook.silnessResult.badgeClass), false);

		hook.setSilnessScores({
			16: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			12: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			24: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			36: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			32: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
			44: { vestibular: 3, oral: 3, mesial: 3, distal: 3 },
		});
		hook = runner.rerender();
		assert.ok(hook.silnessResult.badgeClass.includes("bg-[var(--bad-bg)]"));
		assert.ok(hook.silnessResult.badgeClass.includes("text-[var(--bad-fg)]"));
		assert.equal(STATUS_FALLBACK_RE.test(hook.silnessResult.badgeClass), false);
		runner.unmount();
	});

	it("3. 01-tokens.css defines the 6 real status tokens and all referenced vars across all 11 themes, keeping --bad-border absent", () => {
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

		assert.equal(TOKENS_RAW.includes("--bad-border"), false, "Ghost token --bad-border must not be defined in 01-tokens.css");
		assert.equal(resolveToken(PARSED_TOKENS, "--bad-border", null), null);
		for (const theme of ALL_11_THEMES) {
			assert.equal(resolveToken(PARSED_TOKENS, "--bad-border", theme), null);
		}

		const parsedCss = TARGET_13_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectUndefinedVarTokens(parsedCss, PARSED_TOKENS),
			[],
			"Undefined var(--...) token referenced inside Wave 2A CSS files",
		);

		for (const [relPath, tokens] of MIGRATED_TS_LINE_TOKENS) {
			for (const tok of tokens) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, null), `${relPath} -> ${tok} missing on :root`);
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `${relPath} -> ${tok} missing in ${theme}`);
				}
			}
		}
	});

	it("4. Status fg/bg pairs used in Wave 2A pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes", () => {
		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--warning-ink", "--warning-soft"],
					["--warning", "--warning-soft"],
					["--danger-ink", "--danger-soft"],
					["--danger", "--danger-soft"],
					["--rust", "--rust-soft"],
					["--warn-fg", "--warn-bg"],
					["--bad-fg", "--bad-bg"],
					["--bad", "--paper"],
					["--ink", "--warning-soft"],
					["--ink", "--danger-soft"],
					["--ink", "--rust-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} status WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative guards catch all 7 status fallbacks, nested fallbacks, ghost --bad-border, and undefined tokens", () => {
		const injectedCss = [
			{
				relPath: "synthetic.css",
				root: postcss.parse(
					[
						".a { border: 1px solid var(--warn-border, rgba(217, 119, 6, 0.3)); }",
						".b { border: 1px solid var(--bad-border, #ef4444); }",
						".c { border-color: var(--bad-line, var(--line)); }",
						".d { background: var(--bad-soft, rgba(239, 68, 68, 0.2)); }",
						".e { background: var(--rust-soft, #fee2e2); }",
						".f { background: var(--warning-soft, var(--amber-soft, #fef3c7)); }",
						".g { background: var(--danger-soft, rgba(239, 68, 68, 0.1)); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectDeclHits(injectedCss, STATUS_FALLBACK_RE).length, 7);

		const injectedUndef = [
			{
				relPath: "undef.css",
				root: postcss.parse(".u { border-color: var(--nonexistent-wave2a-token); }"),
			},
		];
		const missing = collectUndefinedVarTokens(injectedUndef, PARSED_TOKENS);
		assert.ok(missing.some((item) => item.includes("--nonexistent-wave2a-token")));

		const clean = [
			{
				relPath: "clean.css",
				root: postcss.parse(
					".ok { border-color: var(--warn-border); background: var(--danger-soft); box-shadow: 0 2px 6px var(--rust-soft); }",
				),
			},
		];
		assert.deepEqual(collectDeclHits(clean, STATUS_FALLBACK_RE), []);
		assert.deepEqual(collectUndefinedVarTokens(clean, PARSED_TOKENS), []);
	});
});
