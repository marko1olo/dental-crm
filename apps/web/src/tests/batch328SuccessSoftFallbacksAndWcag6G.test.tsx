/**
 * batch328SuccessSoftFallbacksAndWcag6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + full prod-tree scan + live SSR/hook/catalog verification
 * for Batch 328 (22 files: 8 CSS + 14 TS/TSX):
 * 1. All 8 CSS files parse cleanly with PostCSS AST, contain 0 `var(--success|--success-soft,)`
 *    and 0 alias/4-token fallbacks, 0 undefined `var(--...)` tokens across `:root` and all 11
 *    live themes, and bind canonical `--ok-bg` / `--ok-fg` / `--warn-fg` / `--warn-line` /
 *    `--bad-bg` / `--bad-fg` / `--bad-line`.
 * 2. All 14 TS/TSX files contain 0 target fallbacks (comment-stripped), and a full non-test
 *    scan of `apps/web/src` confirms `var(--(?:success|success-soft),` remains ONLY in the
 *    2 stop-zone peer files (`DentalLabOrdersKanbanBoard.tsx`, `ViewerCanvasViewport.tsx`).
 * 3. Every semantic fg/bg pair used across the 22 files satisfies WCAG 2.1 AA (>= 4.5:1) in all
 *    11 live themes (`light`, `dark`, `night`, `oled`, `calm_teal`, `contrast`, `sakura`,
 *    `ocean`, `emerald`, `cyber_xray`, `warm_sand`).
 * 4. Live SSR renders and runtime hook/catalog calls emit bare canonical tokens with 0 fallback
 *    leaks and fix the dark-theme `GuestLabPortalHeader` `--primary` contrast defect.
 * 5. Synthetic negative guards prove legacy `#ffffff` on dark `--ok-fg`, `--primary` on dark
 *    `--primary-soft`, and `#10b981` on white fail AA (< 4.5:1), and detectors catch regressions.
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
import type { PartialRefundCalculationResult } from "@dental/shared";
import type { ThemeMode } from "../lib/themeClasses.js";
import { SbpQrHeader } from "../components/billing/sbp/SbpQrHeader.js";
import { CopilotCashboxInvoiceCard } from "../components/copilot/cards/CopilotCashboxInvoiceCard.js";
import { RefundSummaryCalculationPanel } from "../components/finance/refunds/refundServiceModalModules/RefundSummaryCalculationPanel.js";
import { StatusBlockOfflineSync } from "../components/headerModules/headerStatus/StatusBlockOfflineSync.js";
import type { ClinicSystemStatus } from "../components/headerModules/headerStatus/headerStatusTypes.js";
import { CLEANING_PROTOCOLS } from "../components/hygiene/hygieneCatalogData.js";
import { HygieneStudioProtocolSection } from "../components/hygiene/HygieneStudioProtocolSection.js";
import { useHygieneCalculations } from "../components/hygiene/useHygieneCalculations.js";
import { GuestLabPortalHeader } from "../components/lab/guestPortal/GuestLabPortalHeader.js";
import { FranklManagementStrategiesAccordion } from "../components/pediatric/frankl/FranklManagementStrategiesAccordion.js";
import { PerioIndicesPanel } from "../components/perio/PerioIndicesPanel.js";
import { PSR_CODES_CATALOG } from "../components/perio/perioCatalogData.js";
import {
	KktActionToolbar,
	getKktConnectionStatusView,
} from "../components/settings/hardware/kkt/KktActionToolbar.js";
import { KktHealthCard } from "../components/settings/hardware/kkt/KktHealthCard.js";
import { KktReceiptFeedbackCard } from "../components/settings/hardware/kkt/KktReceiptFeedbackCard.js";
import { ScannerResultCard } from "../components/settings/hardware/scanner/ScannerResultCard.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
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

const DARK_6_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
];

const TARGET_8_CSS_FILES = [
	"components/analytics/styles/analyticsStudio.css",
	"components/booking/styles/bookingRoot.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetPlansThreeTier.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetThemeVariables.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinCompletedTicket.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinSignature.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinSignaturePreview.css",
	"styles/modules/patient-communications.css",
] as const;

const TARGET_14_TS_FILES = [
	"components/billing/sbp/SbpQrHeader.tsx",
	"components/copilot/cards/CopilotCashboxInvoiceCard.tsx",
	"components/finance/refunds/refundServiceModalModules/RefundSummaryCalculationPanel.tsx",
	"components/headerModules/headerStatus/StatusBlockOfflineSync.tsx",
	"components/hygiene/HygieneStudioProtocolSection.tsx",
	"components/hygiene/useHygieneCalculations.ts",
	"components/lab/guestPortal/GuestLabPortalHeader.tsx",
	"components/pediatric/frankl/FranklManagementStrategiesAccordion.tsx",
	"components/perio/PerioIndicesPanel.tsx",
	"components/perio/perioCatalogData.ts",
	"components/settings/hardware/kkt/KktActionToolbar.tsx",
	"components/settings/hardware/kkt/KktHealthCard.tsx",
	"components/settings/hardware/kkt/KktReceiptFeedbackCard.tsx",
	"components/settings/hardware/scanner/ScannerResultCard.tsx",
] as const;

const STOP_ZONE_SUCCESS_FALLBACK_FILES = [
	"components/lab/DentalLabOrdersKanbanBoard.tsx",
	"components/radiology/sensorViewer/ViewerCanvasViewport.tsx",
] as const;

const SUCCESS_FALLBACK_RE = /var\(\s*--(?:success|success-soft)\s*,/i;
const EXTENDED_STATUS_FALLBACK_RE =
	/var\(\s*--(?:success|success-soft|success-ink|success-line|warning-ink|warning-line|danger-ink|danger-line|warn-line|danger|warning|rust|amber)\s*,/i;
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

function collectProdFilesWithMatch(rootDir: string, re: RegExp): string[] {
	const files = new Set<string>();
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				walk(full);
				continue;
			}
			if (!/\.(ts|tsx|css)$/.test(entry.name)) continue;
			const rel = path.relative(WEB_SRC, full).replace(/\\/g, "/");
			if (/(^|\/)(__tests__|tests)\/|\.(test|spec)\.[tj]sx?$/.test(rel)) continue;
			const cleaned = stripCommentsPreservingLines(readFileSync(full, "utf8"));
			if (re.test(cleaned)) files.add(rel);
		}
	};
	walk(rootDir);
	return [...files].sort();
}

function collectUndefinedVars(
	files: readonly { readonly relPath: string; readonly root: Root }[],
	sharedDefs?: ReadonlySet<string>,
): string[] {
	const missing: string[] = [];
	const allLocalDefs = new Set<string>(sharedDefs);
	for (const { root } of files) {
		root.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) allLocalDefs.add(decl.prop.trim());
		});
	}
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			for (const match of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
				const tokenName = match[1];
				if (!tokenName || allLocalDefs.has(tokenName)) continue;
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
		syncLatencyMs: 10,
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

function makeRefundCalc(): PartialRefundCalculationResult {
	return {
		invoiceId: "inv-328",
		invoiceNumber: "000328",
		refundOperationNumber: "R-328",
		dateIso: "2026-12-30",
		patientId: "pat-328",
		patientName: "Тестов Пациент",
		cashierFullName: "Кассир Тестов",
		reasonCategory: "service_cancelled",
		reasonLabelRu: "Отказ пациента",
		reasonDetailsRu: "До начала лечения",
		paymentMethod: "card",
		totalOriginalInvoiceKop: 1000000,
		totalOriginalInvoiceRub: 10000,
		totalRefundKop: 400000,
		totalRefundRub: 4000,
		totalRefundRubFormatted: "4 000,00 ₽",
		totalRemainingInvoiceKop: 600000,
		totalRemainingInvoiceRub: 6000,
		isFullRefund: false,
		refundedItems: [],
		remainingActiveItemsCount: 1,
		vatSummary: {
			vatRateCode: 6,
			vatRateLabelRu: "Без НДС",
			vatKop: 0,
			vatRub: 0,
			baseKop: 400000,
			baseRub: 4000,
		},
		doctorClawbacks: [],
		totalDoctorClawbackKop: 80000,
		totalDoctorClawbackRub: 800,
		fiscal54FzPayload: {
			tag1054_operationType: 2,
			operationLabelRu: "Возврат прихода",
			totalKopecks: 400000,
			totalRub: 4000,
			totalRubString: "4000.00",
			tag1031_cashRub: 0,
			tag1081_electronicRub: 4000,
			tag1215_advanceOffsetRub: 0,
			positions: [],
		},
		validationErrors: [],
		isValid: true,
	};
}

function requireTokenColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

describe("Batch 328: var(--success|--success-soft,) sweep (22 files -> 0 outside stop-zones) & 11-theme WCAG AA", () => {
	it("1. All 8 CSS files and 14 TS/TSX files have 0 target fallbacks, 0 undefined tokens, and bind canonical tokens", () => {
		const parsedCss = TARGET_8_CSS_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.equal(TARGET_8_CSS_FILES.length + TARGET_14_TS_FILES.length, 22);

		assert.deepEqual(collectCssHits(parsedCss, EXTENDED_STATUS_FALLBACK_RE), []);
		assert.deepEqual(collectTsHits(TARGET_14_TS_FILES, EXTENDED_STATUS_FALLBACK_RE), []);
		assert.deepEqual(
			collectUndefinedVars(parsedCss),
			[],
			"Undefined CSS var(--...) found across :root or 11 themes",
		);

		// Verify entire production tree only retains live hits inside the stop-zone peer file(s)
		// (ViewerCanvasViewport.tsx match is comment-only; DentalLabOrdersKanbanBoard.tsx is owned by B323)
		const remainingSuccessFallbacks = collectProdFilesWithMatch(WEB_SRC, SUCCESS_FALLBACK_RE);
		const stopZoneSet = new Set<string>(STOP_ZONE_SUCCESS_FALLBACK_FILES);
		assert.deepEqual(
			remainingSuccessFallbacks.filter((rel) => !stopZoneSet.has(rel)),
			[],
			`Unexpected non-stop-zone var(--success|--success-soft,) hits: ${remainingSuccessFallbacks.join(", ")}`,
		);

		const byPath = new Map(parsedCss.map((item) => [item.relPath, item.root]));
		const darkPrefix =
			':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark)';

		const analytics = byPath.get("components/analytics/styles/analyticsStudio.css");
		assert.ok(analytics);
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-optimal", "background"), "var(--ok-bg)");
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-optimal", "color"), "var(--ok-fg)");
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-reserve", "color"), "var(--warn-fg)");
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-reserve", "border"), "1px solid var(--warn-line)");
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-overload", "color"), "var(--bad-fg)");
		assert.equal(readRuleDecl(analytics, ".studio-badge-norm-overload", "border"), "1px solid var(--bad-line)");
		assert.equal(readRuleDecl(analytics, ".studio-footer", "background-color"), "var(--paper-strong)");
		assert.equal(readRuleDecl(analytics, `${darkPrefix} .studio-badge-norm-optimal`, "background"), "var(--ok-bg)");
		assert.equal(readRuleDecl(analytics, `${darkPrefix} .studio-badge-norm-optimal`, "color"), "var(--ok-fg)");
		assert.equal(readRuleDecl(analytics, `${darkPrefix} .studio-badge-norm-reserve`, "color"), "var(--warn-fg)");
		assert.equal(readRuleDecl(analytics, `${darkPrefix} .studio-badge-norm-overload`, "color"), "var(--bad-fg)");

		const bookingRoot = byPath.get("components/booking/styles/bookingRoot.css");
		assert.ok(bookingRoot);
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-success"), "var(--ok-fg)");
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-success-hover"), "var(--ok-fg)");
		assert.equal(readRuleDecl(bookingRoot, ".dente-booking-widget", "--dbw-success-light"), "var(--ok-bg)");

		const cabinetTier = byPath.get("components/portal/patientCabinet/cabinetStyles/cabinetPlansThreeTier.css");
		assert.ok(cabinetTier);
		assert.equal(readRuleDecl(cabinetTier, ".pc-icon-success", "color"), "var(--ok-fg)");

		const cabinetVars = byPath.get("components/portal/patientCabinet/cabinetStyles/cabinetThemeVariables.css");
		assert.ok(cabinetVars);
		assert.equal(readRuleDecl(cabinetVars, ".patient-cabinet-modal, .pc-sheet-overlay", "--pc-success"), "var(--ok-fg)");
		assert.equal(readRuleDecl(cabinetVars, ".patient-cabinet-modal, .pc-sheet-overlay", "--pc-warning"), "var(--warn-fg)");
		assert.equal(readRuleDecl(cabinetVars, ".patient-cabinet-modal, .pc-sheet-overlay", "--pc-danger"), "var(--bad-fg)");

		const ticket = byPath.get("components/portal/selfCheckin/selfCheckinStyles/selfCheckinCompletedTicket.css");
		assert.ok(ticket);
		assert.equal(readRuleDecl(ticket, ".selfcheckin-success-ring", "background"), "var(--ok-bg)");
		assert.equal(readRuleDecl(ticket, ".selfcheckin-success-ring", "border"), "3px solid var(--ok-fg)");
		assert.equal(readRuleDecl(ticket, ".selfcheckin-ticket-number-display", "background"), "var(--ok-bg)");

		const sig = byPath.get("components/portal/selfCheckin/selfCheckinStyles/selfCheckinSignature.css");
		assert.ok(sig);
		assert.equal(readRuleDecl(sig, ".signature-pad-btn-outline", "border"), "1px solid var(--bad-line)");
		assert.equal(readRuleDecl(sig, ".signature-pad-btn-outline", "background"), "var(--bad-bg)");
		assert.equal(readRuleDecl(sig, ".signature-pad-btn-outline", "color"), "var(--bad-fg)");
		assert.equal(readRuleDecl(sig, ".signature-status-valid", "color"), "var(--ok-fg)");

		const sigPrev = byPath.get("components/portal/selfCheckin/selfCheckinStyles/selfCheckinSignaturePreview.css");
		assert.ok(sigPrev);
		assert.equal(readRuleDecl(sigPrev, ".selfcheckin-signed-badge-box", "background"), "var(--ok-bg)");
		assert.equal(readRuleDecl(sigPrev, ".selfcheckin-signed-success", "color"), "var(--ok-fg)");
		assert.equal(readRuleDecl(sigPrev, ".selfcheckin-signed-meta", "color"), "var(--ink-2)");

		const comms = byPath.get("styles/modules/patient-communications.css");
		assert.ok(comms);
		assert.equal(readRuleDecl(comms, ".communication-empty-state", "background"), "var(--ok-bg)");
	});

	it("2. All affected fg/bg token pairs pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes", () => {
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ok-fg", "--ok-bg"],
					["--ok-fg", "--paper"],
					["--ok-fg", "--paper-soft"],
					["--ok-fg", "--paper-strong"],
					["--primary-text", "--primary-soft"],
					["--primary-text", "--ok-bg"],
					["--warn-fg", "--warn-bg"],
					["--warn-fg", "--paper"],
					["--warn-fg", "--paper-soft"],
					["--bad-fg", "--bad-bg"],
					["--bad-fg", "--paper"],
					["--bad-fg", "--paper-soft"],
					["--ink-2", "--ok-bg"],
					["--ink", "--ok-bg"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(failures, [], `${theme} WCAG AA failures: ${failures.join("; ")}`);
		}
	});

	it("3. Live SSR components, hook, and catalog exports emit canonical bare tokens with 0 fallback leaks", () => {
		const noop = () => undefined;

		assert.deepEqual(getKktConnectionStatusView("CLOSED"), {
			label: "Подключение активно",
			background: "var(--ok-bg)",
			color: "var(--ok-fg)",
		});
		assert.deepEqual(getKktConnectionStatusView("HALF_OPEN"), {
			label: "Проверка связи",
			background: "var(--warn-bg)",
			color: "var(--warn-fg)",
		});
		assert.deepEqual(getKktConnectionStatusView("OPEN"), {
			label: "Подключение приостановлено",
			background: "var(--bad-bg)",
			color: "var(--bad-fg)",
		});

		assert.equal(
			PSR_CODES_CATALOG[0].badgeClass,
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30",
		);

		const runner = createHookRunner(() => useHygieneCalculations());
		let hygiene = runner.render(undefined);
		assert.equal(hygiene.silnessResult.score, null);
		assert.equal(hygiene.silnessResult.ratingText, "Не измерено");
		hygiene.handleSetIdealSilness();
		hygiene = runner.rerender();
		assert.equal(
			hygiene.silnessResult.badgeClass,
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30",
		);
		runner.unmount();

		const samples: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			[
				"SbpQrHeader(paid)",
				renderToStaticMarkup(React.createElement(SbpQrHeader, { status: "paid", secondsLeft: 0 })),
				["bg-[var(--ok-bg)]", "text-[var(--ok-fg)]", "border-[var(--ok-fg)]/30"],
			],
			[
				"CopilotCashboxInvoiceCard(paid+discount)",
				renderToStaticMarkup(
					React.createElement(CopilotCashboxInvoiceCard, {
						data: {
							patientName: "Тестов Иван",
							items: [{ name: "Осмотр", priceRub: 2000 }],
							totalKopecks: 180000,
							doctorDiscountPercent: 10,
							isFiscalized: true,
						},
					}),
				),
				["border-[var(--ok-fg)]/30", "bg-[var(--ok-bg)]", "text-[var(--ok-fg)]", "text-[var(--warn-fg)]"],
			],
			[
				"RefundSummaryCalculationPanel",
				renderToStaticMarkup(
					React.createElement(RefundSummaryCalculationPanel, {
						calculation: makeRefundCalc(),
						doctorCommissionPct: 20,
						doctorName: "Врач Тестов",
					}),
				),
				["text-[var(--bad-fg)]", "text-[var(--warn-fg)]", "text-[var(--ok-fg)]"],
			],
			[
				"StatusBlockOfflineSync(online)",
				renderToStaticMarkup(
					React.createElement(StatusBlockOfflineSync, {
						status: makeStatus({ isOnline: true, pendingMutationCount: 0 }),
						onClose: noop,
					}),
				),
				["text-[var(--ok-fg)]"],
			],
			[
				"HygieneStudioProtocolSection",
				renderToStaticMarkup(
					React.createElement(HygieneStudioProtocolSection, {
						selectedProtocol: CLEANING_PROTOCOLS[0],
						setSelectedProtocol: noop,
					}),
				),
				["text-[var(--ok-fg)]"],
			],
			[
				"GuestLabPortalHeader",
				renderToStaticMarkup(
					React.createElement(GuestLabPortalHeader, {
						order: {
							id: "01948a20-0000-7000-8000-000000000328",
							orderNumber: "ЗТЛ-328",
							patientInitials: "И.П.",
							status: "in_progress",
						},
					}),
				),
				["color:var(--primary-text)", "background:var(--ok-bg)", "color:var(--ok-fg)"],
			],
			[
				"FranklManagementStrategiesAccordion",
				renderToStaticMarkup(
					React.createElement(FranklManagementStrategiesAccordion, {
						strategies: ["Показать и объяснить", "Игровой режим"],
					}),
				),
				["text-[var(--warn-fg)]"],
			],
			[
				"PerioIndicesPanel",
				renderToStaticMarkup(
					React.createElement(PerioIndicesPanel, {
						isOpen: true,
						onClose: noop,
						olearySummary: {
							totalSites: 112,
							plaqueSites: 8,
							pcrPercent: 7,
							rating: "excellent",
							ratingDescriptionRu: "Отличный контроль налёта",
							isSurgicalClearanceMet: true,
						},
						ohiResult: {
							debrisScore: 0.2,
							calculusScore: 0.1,
							totalScore: 0.3,
							rating: "good",
							ratingText: "Хорошая гигиена",
						},
						pmaResult: {
							totalScore: 0,
							maxPossibleScore: 18,
							pmaPercent: 0,
							rating: "norm",
							ratingText: "Воспаления нет",
						},
						summary: {
							assessedTeethCount: 28,
							totalSitesCount: 168,
							meanProbingDepthMm: 2,
							maxProbingDepthMm: 2,
							deepPocketsCount: 0,
							fmpsPercent: 7,
							fmbsPercent: 0,
							bopSitesCount: 0,
							suppurationSitesCount: 0,
							recessionSitesCount: 0,
							severeTeethCount: 0,
						},
						psrFormula: "0 / 0 / 0 / 0 / 0 / 0",
						suggestedDiagnosisRu: "Интактный пародонт",
					}),
				),
				["text-[var(--ok-fg)]"],
			],
			[
				"KktActionToolbar(OPEN)",
				renderToStaticMarkup(
					React.createElement(KktActionToolbar, {
						isChecking: false,
						isPrinting: false,
						circuitTelemetry: {
							state: "OPEN",
							consecutiveFailures: 3,
							lastFailureTime: 1700000000000,
							nextAllowedAttemptTime: 1700000030000,
						},
						onCheckHealth: noop,
						onPrintTestReceipt: noop,
						onSaveConfig: noop,
						onResetCircuitBreaker: noop,
					}),
				),
				["background:var(--bad-bg)", "color:var(--bad-fg)", "color:var(--warn-fg)", "border-color:var(--warn-line)"],
			],
			[
				"KktHealthCard(ok)",
				renderToStaticMarkup(
					React.createElement(KktHealthCard, {
						healthStatus: {
							online: true,
							paperOk: true,
							coverClosed: true,
							fnPresent: true,
							fnFiscalized: true,
							latencyMs: 14,
							modelName: "Кассовый аппарат",
							fnSerial: "FN-328",
							checkedAt: "2026-12-30T10:00:00Z",
						},
					}),
				),
				["color:var(--ok-fg)"],
			],
			[
				"KktHealthCard(paper-out+unfiscalized)",
				renderToStaticMarkup(
					React.createElement(KktHealthCard, {
						healthStatus: {
							online: true,
							paperOk: false,
							coverClosed: true,
							fnPresent: true,
							fnFiscalized: false,
							latencyMs: 18,
							modelName: "Кассовый аппарат",
							checkedAt: "2026-12-30T10:00:00Z",
						},
					}),
				),
				["color:var(--bad-fg)", "color:var(--warn-fg)"],
			],
			[
				"KktReceiptFeedbackCard(ok)",
				renderToStaticMarkup(
					React.createElement(KktReceiptFeedbackCard, {
						lastReceipt: {
							docNum: "12",
							fpd: "34567890",
							qrString: "t=20261230T1000&s=10.00",
							totalRub: 10,
							timestamp: "10:00",
						},
					}),
				),
				["color:var(--ok-fg)"],
			],
			[
				"KktReceiptFeedbackCard(missing)",
				renderToStaticMarkup(
					React.createElement(KktReceiptFeedbackCard, {
						lastReceipt: {
							docNum: null,
							fpd: null,
							qrString: "",
							totalRub: 10,
							timestamp: "10:00",
							fiscalMissing: true,
						},
					}),
				),
				["border:1px solid var(--warn-line)", "color:var(--warn-fg)"],
			],
			[
				"ScannerResultCard",
				renderToStaticMarkup(
					React.createElement(ScannerResultCard, {
						scanResult: {
							rawText: "010460000000001721ABC",
							scanSource: "usb_hid_keyboard",
							barcodeType: "gs1_datamatrix",
							timestamp: "2026-12-30T10:00:00Z",
							parsedGs1: {
								gtin: "04600000000017",
								serialNumber: "ABC",
								isValid: true,
							},
						},
					}),
				),
				["color:var(--ok-fg)"],
			],
		];

		for (const [label, html, expected] of samples) {
			assert.ok(html.length > 0, `${label} rendered empty HTML`);
			assert.equal(EXTENDED_STATUS_FALLBACK_RE.test(html), false, `${label} leaked fallback token`);
			for (const snippet of expected) {
				assert.ok(html.includes(snippet), `${label} missing "${snippet}"`);
			}
		}

		// Verify PerioIndicesPanel emits all 5 healthy --ok-fg slots simultaneously
		const perioHtml = samples.find(([label]) => label === "PerioIndicesPanel")?.[1] ?? "";
		assert.equal((perioHtml.match(/text-\[var\(--ok-fg\)\]/g) ?? []).length, 5);
	});

	it("4. Negative guards prove legacy contrast defects fail AA and AST/regex detectors catch regressions", () => {
		const white = parseColor("#ffffff");
		// Legacy #10b981 on white fails WCAG AA
		assert.ok(contrastRatio(parseColor("#10b981"), white) < 4.5);

		// Ocean --muted on --ok-bg over --paper-strong fails AA (4.10:1), confirming --ink-2 fix in selfCheckinSignaturePreview.css
		const oceanPaperStrong = requireTokenColor("--paper-strong", "ocean");
		const oceanOkBgRaw = requireTokenColor("--ok-bg", "ocean");
		const oceanOkBg = alphaOver(oceanOkBgRaw, oceanPaperStrong);
		const oceanMuted = requireTokenColor("--muted", "ocean");
		assert.ok(contrastRatio(oceanMuted, oceanOkBg) < 4.5);

		// Legacy white text on dark --ok-fg fails badly, and legacy bare --primary on --primary-soft fails dark themes
		for (const theme of DARK_6_THEMES) {
			const okFg = requireTokenColor("--ok-fg", theme);
			assert.ok(
				contrastRatio(white, okFg) < 2.5,
				`${theme}: expected white on --ok-fg < 2.5:1`,
			);
			const paper = requireTokenColor("--paper", theme);
			const primary = requireTokenColor("--primary", theme);
			const softRaw = requireTokenColor("--primary-soft", theme);
			const soft = softRaw[3] < 1 ? alphaOver(softRaw, paper) : softRaw;
			assert.ok(
				contrastRatio(primary, soft) < 4.5,
				`${theme}: expected legacy --primary on --primary-soft to fail AA`,
			);
		}

		const badCss = [
			{
				relPath: "synthetic.css",
				root: postcss.parse(
					[
						".a { color: var(--success, #10b981); }",
						".b { background: var(--success-soft, rgba(16, 185, 129, 0.12)); }",
						".c { color: var(--warning-ink, #b45309); }",
						".d { color: var(--danger, #ef4444); }",
						".e { color: var(--missing-batch328-token); }",
					].join("\n"),
				),
			},
		];
		assert.equal(collectCssHits(badCss, SUCCESS_FALLBACK_RE).length, 2);
		assert.equal(collectCssHits(badCss, EXTENDED_STATUS_FALLBACK_RE).length, 4);
		assert.ok(collectUndefinedVars(badCss).some((m) => m.includes("--missing-batch328-token")));

		const cleanCss = [
			{
				relPath: "clean.css",
				root: postcss.parse(".ok { background: var(--ok-bg); color: var(--ok-fg); border-color: var(--warn-line); }"),
			},
		];
		assert.deepEqual(collectCssHits(cleanCss, EXTENDED_STATUS_FALLBACK_RE), []);
		assert.deepEqual(collectUndefinedVars(cleanCss), []);
	});
});
