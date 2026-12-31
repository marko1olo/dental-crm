/**
 * batch313Status4TokenWave2AndSanpinSlate6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + live SSR/export verification for Batch 313:
 * 1. All 15 Wave 2 target files drop all 39 `var(--(?:warn-line|danger|warning|rust), ...)`
 *    fallbacks and ghost `var(--info, ...)` in `waitlistTypes.ts`.
 * 2. All 9 changed CSS files (7 Wave 2 CSS + `sanpin.css` + `sanpinMobileCards.css`) parse cleanly
 *    with PostCSS AST, contain 0 undefined `var(--...)` tokens across `:root` and all 11 live themes,
 *    0 `var(--(?:warn-line|danger|warning|rust),`, and 0 `rgba(51, 65, 85`.
 * 3. Dark-mode contrast bug fixes verified across all 11 themes:
 *    - `.inventory-confirm-danger` uses `--bad-fg` on `--bad-bg` (not `#ffffff` on `--rust`!)
 *    - `--dbw-warning-light` -> `var(--warn-bg)` and `--dbw-danger-light` -> `var(--bad-bg)`
 *    - `.selfcheckin-allergy-chip.active` and `.selfcheckin-alert-badge` use canonical tokens
 *    - `sanpin.css` and `sanpinMobileCards.css` replace slate `rgba(51, 65, 85, 0.6)` with `var(--line)`.
 * 4. All changed status/badge fg/bg pairs satisfy WCAG 2.1 AA (>= 4.5:1) across all 11 live themes
 *    over `--bg`, `--paper`, `--paper-soft`, and `--paper-strong`.
 * 5. Live SSR renders (`StatusBlockOfflineSync`, `BatchWriteoffShiftStats`, `SbpQrHeader`,
 *    `ActiveDiffCard`, `CopilotToolLogsView`, `StageItemLabOrderButtons`) and real exports
 *    (`URGENCY_CONFIG`, `APPOINTMENT_TYPE_PRESETS`, `APPOINTMENT_STATUS_OPTIONS`,
 *    `QUICK_APPOINTMENT_REASONS`) emit zero fallback leaks and canonical `"Повторный приём (Лечение)"`.
 * 6. Synthetic negative guards catch injected 4-token fallbacks, `rgba(51, 65, 85, 0.6)`,
 *    undefined `var(--...)`, and `#ffffff` on dark `--rust` (`< 4.5:1`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeMode } from "../lib/themeClasses.js";
import { SbpQrHeader } from "../components/billing/sbp/SbpQrHeader.js";
import { ActiveDiffCard } from "../components/copilot/cards/ActiveDiffCard.js";
import { CopilotToolLogsView } from "../components/copilot/cards/CopilotToolLogsView.js";
import { StatusBlockOfflineSync } from "../components/headerModules/headerStatus/StatusBlockOfflineSync.js";
import type { ClinicSystemStatus } from "../components/headerModules/headerStatus/headerStatusTypes.js";
import { BatchWriteoffShiftStats } from "../components/inventory/writeoff/BatchWriteoffShiftStats.js";
import {
	APPOINTMENT_STATUS_OPTIONS,
	APPOINTMENT_TYPE_PRESETS,
	QUICK_APPOINTMENT_REASONS,
} from "../components/schedule/scheduleCatalogData.js";
import { URGENCY_CONFIG } from "../components/schedule/waitlist/waitlistTypes.js";
import { StageItemLabOrderButtons } from "../components/treatment-plans/stageRow/StageItemLabOrderButtons.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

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

const DARK_6_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
];

const WAVE2_7_CSS_FILES = [
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinAllergies.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinSomatic.css",
	"styles/modules/components/button-primitives.css",
	"styles/payloadStyles/payloadInventoryFields.css",
	"components/copilot/actionStyles/copilotActionConfirmForms.css",
	"components/copilot/cardsStyles/copilotPatientFinanceStrip.css",
	"components/copilot/cardsStyles/copilotSentimentBadges.css",
	"components/booking/styles/bookingRoot.css",
] as const;

const SANPIN_2_CSS_FILES = [
	"styles/modules/sanpin.css",
	"styles/modules/sanpinStyles/sanpinMobileCards.css",
] as const;

const WAVE2_7_TS_FILES = [
	"components/headerModules/headerStatus/StatusBlockOfflineSync.tsx",
	"components/inventory/writeoff/BatchWriteoffShiftStats.tsx",
	"components/schedule/waitlist/waitlistTypes.ts",
	"components/treatment-plans/stageRow/StageItemLabOrderButtons.tsx",
	"components/copilot/cards/ActiveDiffCard.tsx",
	"components/copilot/cards/CopilotToolLogsView.tsx",
	"components/billing/sbp/SbpQrHeader.tsx",
] as const;

const FOUR_TOKEN_FALLBACK_RE = /var\(\s*--(?:warn-line|danger|warning|rust)\s*,/i;
const RAW_SLATE_51_65_85_RE = /rgba\(\s*51,\s*65,\s*85/i;
const GHOST_INFO_FALLBACK_RE = /var\(\s*--info\s*,/i;
const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function stripCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function collectCssHits(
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

function collectTsHits(relPaths: readonly string[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const relPath of relPaths) {
		const cleaned = stripCommentsPreservingLines(readFileSync(path.join(WEB_SRC, relPath), "utf8"));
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

function collectUndefinedVars(
	files: readonly { readonly relPath: string; readonly root: Root }[],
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
				if (!resolveToken(PARSED_TOKENS, tokenName, null)) {
					missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (:root)`);
					continue;
				}
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(PARSED_TOKENS, tokenName, theme)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (${theme})`);
					}
				}
			}
		});
	}
	return missing;
}

function getRuleDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== selector) return;
		const val = getRuleDeclMap(rule).get(prop.toLowerCase());
		if (val !== undefined) found = val;
	});
	return found;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function makeStatus(overrides: Partial<ClinicSystemStatus>): ClinicSystemStatus {
	return {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Онлайн",
		syncLatencyMs: 12,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-30T10:00:00Z"),
		formattedLastSync: "10:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 2,
		isShiftOpen: true,
		shiftNumber: 1,
		shiftDurationSeconds: 600,
		formattedShiftTime: "00:10",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "На линии",
		activeLineId: 1,
		isMuted: false,
		handleManualSync: async () => undefined,
		handleToggleShift: async () => undefined,
		setAgentState: () => undefined,
		switchLine: () => undefined,
		toggleMute: () => undefined,
		...overrides,
	};
}

describe("Batch 313: 4-token CSS fallback Wave 2 (15 files / 39 hits), scheduleCatalogData ё & sanpin raw slate", () => {
	it("1. All 15 Wave 2 files hit 0 4-token fallbacks, sanpin CSS hits 0 rgba(51, 65, 85), and 0 undefined tokens exist", () => {
		const wave2CssParsed = WAVE2_7_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		const sanpinCssParsed = SANPIN_2_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		const allChangedCss = [...wave2CssParsed, ...sanpinCssParsed];

		assert.equal(WAVE2_7_CSS_FILES.length + WAVE2_7_TS_FILES.length, 15);
		assert.deepEqual(collectCssHits(wave2CssParsed, FOUR_TOKEN_FALLBACK_RE), []);
		assert.deepEqual(collectTsHits(WAVE2_7_TS_FILES, FOUR_TOKEN_FALLBACK_RE), []);
		assert.deepEqual(collectTsHits(["components/schedule/waitlist/waitlistTypes.ts"], GHOST_INFO_FALLBACK_RE), []);
		assert.deepEqual(collectCssHits(sanpinCssParsed, RAW_SLATE_51_65_85_RE), []);
		assert.deepEqual(collectUndefinedVars(allChangedCss), []);

		const byPath = new Map(allChangedCss.map((item) => [item.relPath, item.root]));
		const payloadRoot = byPath.get("styles/payloadStyles/payloadInventoryFields.css");
		assert.ok(payloadRoot);
		assert.equal(readRuleDecl(payloadRoot, ".inventory-confirm-danger", "background"), "var(--bad-bg)");
		assert.equal(readRuleDecl(payloadRoot, ".inventory-confirm-danger", "border"), "1px solid var(--bad-line)");
		assert.equal(readRuleDecl(payloadRoot, ".inventory-confirm-danger", "color"), "var(--bad-fg)");
		assert.equal(readRuleDecl(payloadRoot, ".inventory-confirm-danger:hover", "border-color"), "var(--bad-fg)");
		assert.equal(readRuleDecl(payloadRoot, ".inventory-expiry-expired", "color"), "var(--rust)");

		const bookingRoot = byPath.get("components/booking/styles/bookingRoot.css");
		assert.ok(bookingRoot);
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-warning"), "var(--warning)");
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-warning-light"), "var(--warn-bg)");
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-danger"), "var(--danger)");
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-danger-light"), "var(--bad-bg)");

		const allergyRoot = byPath.get("components/portal/selfCheckin/selfCheckinStyles/selfCheckinAllergies.css");
		assert.ok(allergyRoot);
		assert.equal(readRuleDecl(allergyRoot, ".selfcheckin-allergy-chip.active", "border-color"), "var(--bad-line)");
		assert.equal(readRuleDecl(allergyRoot, ".selfcheckin-allergy-chip.active", "background"), "var(--bad-bg)");
		assert.equal(readRuleDecl(allergyRoot, ".selfcheckin-allergy-chip.active", "color"), "var(--danger)");
		assert.equal(readRuleDecl(allergyRoot, ".selfcheckin-allergy-chip.active .selfcheckin-chip-icon", "color"), "var(--danger)");

		const somaticRoot = byPath.get("components/portal/selfCheckin/selfCheckinStyles/selfCheckinSomatic.css");
		assert.ok(somaticRoot);
		assert.equal(readRuleDecl(somaticRoot, ".selfcheckin-alerts-header", "color"), "var(--warning)");
		assert.equal(readRuleDecl(somaticRoot, ".selfcheckin-alert-badge.alert-danger", "background"), "var(--bad-bg)");
		assert.equal(readRuleDecl(somaticRoot, ".selfcheckin-alert-badge.alert-danger", "color"), "var(--danger)");
		assert.equal(readRuleDecl(somaticRoot, ".selfcheckin-alert-badge.alert-warning", "background"), "var(--warn-bg)");
		assert.equal(readRuleDecl(somaticRoot, ".selfcheckin-alert-badge.alert-warning", "color"), "var(--warning)");

		for (const sanpinRel of SANPIN_2_CSS_FILES) {
			const root = byPath.get(sanpinRel);
			assert.ok(root);
			const darkHeaderSel =
				'[data-theme="dark"] .sanpin-mobile-card-header, .dark .sanpin-mobile-card-header, [data-theme="oled"] .sanpin-mobile-card-header';
			const darkActionsSel =
				'[data-theme="dark"] .sanpin-mobile-card-actions, .dark .sanpin-mobile-card-actions, [data-theme="oled"] .sanpin-mobile-card-actions';
			assert.equal(readRuleDecl(root, darkHeaderSel, "border-bottom-color"), "var(--line)");
			assert.equal(readRuleDecl(root, darkActionsSel, "border-top-color"), "var(--line)");
		}
	});

	it("2. Changed status, badge, allergy, booking, and sanpin token pairs pass WCAG AA (>= 4.5:1) across all 11 themes", () => {
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--bad-fg", "--bad-bg"],
					["--danger", "--bad-bg"],
					["--danger", "--danger-soft"],
					["--rust", "--rust-soft"],
					["--rust", "--paper"],
					["--warning", "--warn-bg"],
					["--warning", "--warning-soft"],
					["--warning", "--paper"],
					["--danger", "--paper"],
					["--info-fg", "--info-bg"],
					["--ink", "--paper-strong"],
					["--ink-2", "--paper-strong"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} WCAG AA failures: ${failures.join("; ")}`);
		}

		// Verify --bad-line visibility on dark themes where sanpin/payload/selfCheckin render borders
		for (const theme of DARK_6_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)!.value);
			const badLineRaw = parseColor(resolveToken(PARSED_TOKENS, "--bad-line", theme)!.value);
			const effBadLine = badLineRaw[3] < 1 ? alphaOver(badLineRaw, paper) : badLineRaw;
			assert.ok(
				contrastRatio(effBadLine, paper) >= 1.5,
				`${theme}: --bad-line contrast vs --paper too low`,
			);
		}
	});

	it("3. Live SSR components and catalog exports emit bare canonical tokens and corrected Russian ё copy", () => {
		const noop = () => undefined;

		assert.equal(URGENCY_CONFIG.urgent?.color, "var(--danger)");
		assert.equal(URGENCY_CONFIG.acute_pain?.color, "var(--danger)");
		assert.equal(URGENCY_CONFIG.high?.color, "var(--danger)");
		assert.equal(URGENCY_CONFIG.hygiene?.color, "var(--info-fg)");

		const secondaryPreset = APPOINTMENT_TYPE_PRESETS.find((p) => p.type === "secondary");
		assert.equal(secondaryPreset?.defaultReason, "Повторный приём (Лечение)");
		const inProgress = APPOINTMENT_STATUS_OPTIONS.find((s) => s.code === "in_progress");
		assert.equal(inProgress?.label, "Приём идёт");
		const extraction = QUICK_APPOINTMENT_REASONS.find((r) => r.label === "Удаление зуба");
		assert.equal(extraction?.reason, "Хирургический приём: удаление зуба / анестезия");
		const labFitting = QUICK_APPOINTMENT_REASONS.find((r) => r.label === "Примерка / ЗТЛ");
		assert.equal(labFitting?.reason, "Ортопедический приём: примерка / фиксация конструкции ЗТЛ");

		const samples: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"StatusBlockOfflineSync(reconnecting)",
				renderToStaticMarkup(
					React.createElement(StatusBlockOfflineSync, {
						status: makeStatus({ isOnline: false, isReconnecting: true, pendingMutationCount: 3 }),
						onClose: noop,
					}),
				),
				["text-[var(--warning)]"],
			],
			[
				"StatusBlockOfflineSync(offline)",
				renderToStaticMarkup(
					React.createElement(StatusBlockOfflineSync, {
						status: makeStatus({ isOnline: false, isReconnecting: false, pendingMutationCount: 1 }),
						onClose: noop,
					}),
				),
				["text-[var(--danger)]", "text-[var(--warning)]"],
			],
			[
				"BatchWriteoffShiftStats",
				renderToStaticMarkup(
					React.createElement(BatchWriteoffShiftStats, {
						date: "2026-12-30",
						shiftStats: { completedVisitsCount: 2, totalProceduresCount: 4, breakdown: [] },
						hasOverdraft: true,
					}),
				),
				["border-[var(--warning)]/30", "text-[var(--warning)]"],
			],
			[
				"SbpQrHeader",
				renderToStaticMarkup(
					React.createElement(SbpQrHeader, { status: "awaiting", secondsLeft: 5 }),
				),
				["bg-[var(--warning-soft)]", "border-[var(--warning-line)]", "text-[var(--warning-ink)]"],
			],
			[
				"ActiveDiffCard",
				renderToStaticMarkup(
					React.createElement(ActiveDiffCard, {
						diff: {
							id: "diff-313",
							title: "Правка дневника",
							targetEntity: "ЭМК",
							beforeText: "Старое",
							afterText: "Новое",
						},
					}),
				),
				["border-[var(--danger)]/30", "text-[var(--danger)]"],
			],
			[
				"CopilotToolLogsView",
				renderToStaticMarkup(
					React.createElement(CopilotToolLogsView, {
						logs: [
							{
								id: "log-313",
								toolName: "update_tooth",
								category: "clinical",
								status: "rejected",
								args: {},
								resultSummary: "Отклонено",
								timestamp: "10:30",
							},
						],
					}),
				),
				["text-[var(--danger)]", "border-[var(--danger)]/30"],
			],
			[
				"StageItemLabOrderButtons",
				renderToStaticMarkup(
					React.createElement(StageItemLabOrderButtons, {
						item: { id: "it-313", name: "Коронка", toothNumber: 16, priceRub: 15000 },
						onOpenLabOrder: noop,
						onOneClickLabOrder: noop,
					}),
				),
				["!text-[var(--warning)]", "!border-[var(--warning)]/30", "text-[var(--warning)]"],
			],
		];

		for (const [label, html, expected] of samples) {
			assert.ok(html.length > 0, `${label} rendered empty HTML`);
			assert.equal(FOUR_TOKEN_FALLBACK_RE.test(html), false, `${label} leaked a 4-token fallback`);
			for (const snippet of expected) {
				assert.ok(html.includes(snippet), `${label} missing expected "${snippet}"`);
			}
		}
	});

	it("4. Negative guards prove legacy #ffffff on --rust and hardcoded booking light bg failed dark themes, and detectors catch regressions", () => {
		const white = parseColor("#ffffff");
		for (const theme of DARK_6_THEMES) {
			const rust = parseColor(resolveToken(PARSED_TOKENS, "--rust", theme)!.value);
			assert.ok(
				contrastRatio(white, rust) < 4.5,
				`${theme}: expected legacy #ffffff on --rust to fail AA (<4.5:1), got ${contrastRatio(white, rust).toFixed(2)}:1`,
			);
			const warnFg = parseColor(resolveToken(PARSED_TOKENS, "--warning", theme)!.value);
			const dangerFg = parseColor(resolveToken(PARSED_TOKENS, "--danger", theme)!.value);
			assert.ok(contrastRatio(warnFg, parseColor("#fef3c7")) < 4.5, `${theme}: expected --warning on #fef3c7 to fail AA`);
			assert.ok(contrastRatio(dangerFg, parseColor("#fee2e2")) < 4.5, `${theme}: expected --danger on #fee2e2 to fail AA`);
		}

		const badCss = [
			{
				relPath: "synthetic.css",
				root: postcss.parse(
					[
						".a { color: var(--warning, #d97706); }",
						".b { color: var(--danger, #ef4444); }",
						".c { color: var(--rust, #b91c1c); }",
						".d { border-color: var(--warn-line, #d97706); }",
						".e { border-color: rgba(51, 65, 85, 0.6); }",
						".f { color: var(--missing-batch313-token); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectCssHits(badCss, FOUR_TOKEN_FALLBACK_RE).length, 4);
		assert.equal(collectCssHits(badCss, RAW_SLATE_51_65_85_RE).length, 1);
		assert.ok(collectUndefinedVars(badCss).some((m) => m.includes("--missing-batch313-token")));

		const cleanCss = [
			{
				relPath: "clean.css",
				root: postcss.parse(".ok { color: var(--danger); border-color: var(--line); }"),
			},
		];
		assert.deepEqual(collectCssHits(cleanCss, FOUR_TOKEN_FALLBACK_RE), []);
		assert.deepEqual(collectCssHits(cleanCss, RAW_SLATE_51_65_85_RE), []);
		assert.deepEqual(collectUndefinedVars(cleanCss), []);
	});
});
