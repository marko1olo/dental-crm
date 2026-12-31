/**
 * batch377SemanticSoftAlertsPart1AndDocBadges6G.test.tsx
 *
 * TS AST + 11-theme × 5-backdrop WCAG 2.1 AA + live React 19 SSR verification for Batch 377:
 * 10 soft-alert/badge files (`bg-(rose|emerald|amber)-50*`) + `PatientHeaderDocBadges` +
 * 2 Darkroom Ceph files (`CephCollageStudioPanel`, `CephalometricCanvas`).
 *
 * Guards:
 * - Zero raw Tailwind status/palette classes (`rose|emerald|amber|red|blue|purple|teal|slate`)
 *   across all 13 target files (`scanTsStringLiterals` via TS AST).
 * - Zero `var(--token, fallback)` ghost fallbacks across all 13 target files.
 * - 100% resolved CSS custom properties across `:root` + ALL 11 themes (plus `DARKROOM_TOKEN_SCOPE`).
 * - Icons inside semantic badges/alerts carry `text-current shrink-0` (`B337`).
 * - `PanelLoadFailure` (500/401/404/null), `BookingSlotsErrorFallback`, `DentalLabOrdersViewSwitch`
 *   (retry button + alert role), `PatientDuplicateComparisonCard` (opaque `--paper` backing inside
 *   `--warn-bg` archive side), `SmartParsePreview` (opaque inner pills + mobile `max-w` guard).
 * - All `readFileSync` calls stay strictly at module scope (`B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Dashboard } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { SmartParsePreview } from "../SmartParsePreview.js";
import { VisitNoteDraftPanel } from "../VisitNoteDraftPanel.js";
import { PanelLoadFailure } from "../components/PanelLoadFailure.js";
import { InvoiceCardIdentity } from "../components/billing/invoices/InvoiceCardIdentity.js";
import { BookingSlotsErrorFallback } from "../components/booking/BookingSlotsErrorFallback.js";
import { CommunicationsJournalAside } from "../components/communications/communicationsViewModules/CommunicationsJournalAside.js";
import { CopilotLabOrderItem } from "../components/copilot/labOrder/CopilotLabOrderItem.js";
import { PatientDuplicateComparisonCard } from "../components/crm/patientDuplicates/PatientDuplicateComparisonCard.js";
import { DocumentUkepSignButton } from "../components/documents/DocumentUkepSignButton.js";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { DentalLabOrdersViewSwitch } from "../components/lab/ordersView/DentalLabOrdersViewSwitch.js";
import { summarizeJournal } from "../components/communications/journalDigest.js";
import type { CommunicationEvent } from "../components/communications/communicationsViewModules/types.js";
import type { useDentalLabOrders } from "../components/lab/ordersView/useDentalLabOrders.js";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel.js";
import { CephalometricCanvas } from "../components/orthodontics/CephalometricCanvas.js";
import { PatientHeaderDocBadges } from "../components/patients/headerModules/PatientHeaderDocBadges.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import type { PanelSubject } from "../lib/panelStateText.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TARGET_13_FILES = [
	"components/PanelLoadFailure.tsx",
	"SmartParsePreview.tsx",
	"VisitNoteDraftPanel.tsx",
	"components/billing/invoices/InvoiceCardIdentity.tsx",
	"components/booking/BookingSlotsErrorFallback.tsx",
	"components/communications/communicationsViewModules/CommunicationsJournalAside.tsx",
	"components/copilot/labOrder/CopilotLabOrderItem.tsx",
	"components/crm/patientDuplicates/PatientDuplicateComparisonCard.tsx",
	"components/documents/DocumentUkepSignButton.tsx",
	"components/lab/ordersView/DentalLabOrdersViewSwitch.tsx",
	"components/patients/headerModules/PatientHeaderDocBadges.tsx",
	"components/orthodontics/CephCollageStudioPanel.tsx",
	"components/orthodontics/CephalometricCanvas.tsx",
] as const;

const SOURCE_RECORDS = TARGET_13_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const RAW_TW_STATUS_RE =
	/\b(?:dark:|hover:|focus:)?(?:bg|text|border)-(?:rose|emerald|amber|red|blue|purple|teal|slate)-\d{2,3}(?:\/\d+)?\b/;
const SOFT_50_RE = /\bbg-(?:rose|emerald|amber)-50(?:\/\d+)?\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const NOOP = () => undefined;

const TEST_PANEL_SUBJECT: PanelSubject = {
	notLoadedTitle: "Задачи по пациенту не загружены",
	accusative: "задачи по пациенту",
	emptyTitle: "Задач по пациенту пока нет",
	emptyHint: "Создайте задачу, чтобы напомнить администратору.",
	failureConsequence: "Данные в карте сохранены — повторите чтение списка.",
};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference: ${expr}`);
	const trimmed = expr.trim();
	const match = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
	if (match?.[1]) {
		const tok = match[1];
		const scoped = DARKROOM_TOKEN_SCOPE[tok as `--${string}`];
		if (scoped) return resolveDarkroomColor(scoped, depth + 1);
		return resolveColor(tok, "light");
	}
	return parseColor(trimmed);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function assertIconsUseTextCurrentShrink(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const tag of svgs) {
		assert.equal(
			tag.includes("text-current") && tag.includes("shrink-0"),
			true,
			`${label} SVG icon must carry text-current shrink-0: ${tag}`,
		);
	}
}

describe("Batch 377 — Soft alerts part 1, PatientHeaderDocBadges & Darkroom Ceph WCAG AA (6G)", () => {
	it("1. TS AST: all 13 files have 0 raw Tailwind status/palette classes, 0 var() fallbacks & 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_STATUS_RE));
			violations.push(...scanTsStringLiterals(relPath, source, SOFT_50_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (tok in DARKROOM_TOKEN_SCOPE) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath} ${tok} (:root)`);
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
			}
		}

		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls proving AST catches regressions and ignores comments
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-rose-50 text-rose-700";', SOFT_50_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-emerald-50 border-emerald-200";', SOFT_50_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-amber-50/50 dark:bg-amber-950/20";', RAW_TW_STATUS_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-emerald-500/10 text-emerald-600";', RAW_TW_STATUS_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "text-[var(--ink,#0f172a)]";', VAR_FALLBACK_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("ok.tsx", '// bg-amber-50 dark:bg-rose-950/50\nconst c = "bg-[var(--warn-bg)] text-[var(--warn-fg)]";', RAW_TW_STATUS_RE).length,
			0,
		);
	});

	it("2. PanelLoadFailure, BookingSlotsErrorFallback & DentalLabOrdersViewSwitch render semantic alerts with Retry & >=44px mobile target", () => {
		const fail500 = renderToStaticMarkup(
			React.createElement(PanelLoadFailure, { subject: TEST_PANEL_SUBJECT, status: 500, onRetry: NOOP }),
		);
		const fail401 = renderToStaticMarkup(
			React.createElement(PanelLoadFailure, { subject: TEST_PANEL_SUBJECT, status: 401, onRetry: NOOP }),
		);
		const fail404 = renderToStaticMarkup(
			React.createElement(PanelLoadFailure, { subject: TEST_PANEL_SUBJECT, status: 404, onRetry: NOOP }),
		);
		const failNet = renderToStaticMarkup(
			React.createElement(PanelLoadFailure, { subject: TEST_PANEL_SUBJECT, status: null, onRetry: NOOP }),
		);
		for (const [label, html] of [["500", fail500], ["401", fail401], ["404", fail404], ["null", failNet]] as const) {
			assert.equal(RAW_TW_STATUS_RE.test(html), false, `${label} leaked raw class`);
			assert.ok(html.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
			assert.ok(html.includes('role="alert"'));
			assertIconsUseTextCurrentShrink(`PanelLoadFailure(${label})`, html);
		}
		assert.ok(fail500.includes("Повторить") && fail500.includes("max-md:min-h-[44px]"));
		assert.ok(fail401.includes("Я вошёл — прочитать снова"));
		assert.equal(fail404.includes("<button"), false, "404 must not render futile retry button");
		assert.equal(fail500.includes("500"), false, "Never leak raw HTTP 500 code into user alert");

		const slotsWithPhone = renderToStaticMarkup(
			React.createElement(BookingSlotsErrorFallback, {
				slotError: "Сервер временно не отвечает.",
				clinicPhone: "+7 999 000-00-00",
				onRetry: NOOP,
			}),
		);
		const slotsNoPhone = renderToStaticMarkup(
			React.createElement(BookingSlotsErrorFallback, {
				slotError: "Нет связи с сервером клиники",
				onRetry: NOOP,
			}),
		);
		for (const [label, html] of [["phone", slotsWithPhone], ["offline", slotsNoPhone]] as const) {
			assert.equal(RAW_TW_STATUS_RE.test(html), false, `BookingSlotsErrorFallback(${label}) leaked raw class`);
			assert.ok(html.includes("border-[var(--warn-border)] bg-[var(--warn-bg)]"));
			assert.ok(html.includes("bg-[var(--paper)] border border-[var(--warn-border)] text-[var(--warn-fg)]"));
			assert.ok(html.includes("Выбранные параметры записи сохранены."));
			assert.ok(html.includes("min-h-[44px]"));
			assertIconsUseTextCurrentShrink(`BookingSlotsErrorFallback(${label})`, html);
		}
		assert.ok(slotsWithPhone.includes("Позвонить в клинику"));
		assert.ok(slotsNoPhone.includes("Связь с сервером клиники временно недоступна"));

		const baseLabLogic: ReturnType<typeof useDentalLabOrders> = {
			orders: [],
			setOrders: NOOP,
			isLoading: false,
			error: "Не удалось загрузить наряды лаборатории. Повторите попытку.",
			fetchOrders: async () => undefined,
			searchQuery: "",
			setSearchQuery: NOOP,
			statusFilter: "all",
			setStatusFilter: NOOP,
			doctorFilter: "all",
			setDoctorFilter: NOOP,
			viewMode: "table",
			setViewMode: NOOP,
			stageCounts: {},
			filteredOrders: [],
			metrics: {
				total: 0,
				inProgress: 0,
				fittingToday: 0,
				readyInClinic: 0,
				overdue: 0,
				urgent: 0,
				totalCostRub: 0,
				totalDoctorDeductionRub: 0,
			},
			doctorsList: [],
			kanbanOrdersByStage: {},
			isCourierBarOpen: false,
			setIsCourierBarOpen: NOOP,
			selectedTimelineOrderId: null,
			setSelectedTimelineOrderId: NOOP,
			selectedTimelineOrder: null,
			kanbanStageLimits: {},
			setKanbanStageLimits: NOOP,
			kanbanActiveMenuId: null,
			setKanbanActiveMenuId: NOOP,
			openMenuOrderId: null,
			setOpenMenuOrderId: NOOP,
			promptState: null,
			setPromptState: NOOP,
			isScanModalOpen: false,
			setIsScanModalOpen: NOOP,
			scanAttachOrder: null,
			scanAttachType: "stl",
			isWorkOrderModalOpen: false,
			setIsWorkOrderModalOpen: NOOP,
			isOrderDrawerOpen: false,
			setIsOrderDrawerOpen: NOOP,
			selectedOrderForEdit: null,
			setSelectedOrderForEdit: NOOP,
			modalInitialTab: "main",
			setModalInitialTab: NOOP,
			isPriceMatrixModalOpen: false,
			setIsPriceMatrixModalOpen: NOOP,
			isTrackerModalOpen: false,
			setIsTrackerModalOpen: NOOP,
			isTrackingDrawerOpen: false,
			setIsTrackingDrawerOpen: NOOP,
			selectedOrderForTracking: null,
			isReadyInClinicModalOpen: false,
			setIsReadyInClinicModalOpen: NOOP,
			readyInClinicOrder: null,
			view3DScanOrder: null,
			setView3DScanOrder: NOOP,
			isHubModalOpen: false,
			setIsHubModalOpen: NOOP,
			handleView3DScan: NOOP,
			handleStatusChange: async () => undefined,
			handleBatchStatusChange: async () => undefined,
			handleOpenReadyInClinicPrompt: NOOP,
			copyPortalLink: NOOP,
			handleOpenNewOrder: NOOP,
			handleOpenOrderDrawer: NOOP,
			handleOpenEditOrder: NOOP,
			handleOpenPrintOrder: NOOP,
			handleOpenTracking: NOOP,
			handlePayFromCashbox: async () => undefined,
			handleMarkInstalled: async () => undefined,
			handleAttach3DScan: NOOP,
			handleAttachBitePhoto: NOOP,
			handleSaveAttachedFile: async () => undefined,
			handleTechnicianComment: NOOP,
			handleRepeatFitting: NOOP,
			handleReclamation: NOOP,
			handleCreateOrderFromPriceMatrix: NOOP,
		};

		const labErrorHtml = renderToStaticMarkup(
			React.createElement(DentalLabOrdersViewSwitch, { logic: baseLabLogic }),
		);
		assert.equal(RAW_TW_STATUS_RE.test(labErrorHtml), false);
		assert.ok(labErrorHtml.includes('data-testid="lab-orders-load-error"'));
		assert.ok(labErrorHtml.includes('role="alert"'));
		assert.ok(labErrorHtml.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)]"));
		assert.ok(labErrorHtml.includes("Повторить"));
		assert.ok(labErrorHtml.includes("max-md:min-h-[44px]"));
		assertIconsUseTextCurrentShrink("DentalLabOrdersViewSwitch(error)", labErrorHtml);

		const labLoadingHtml = renderToStaticMarkup(
			React.createElement(DentalLabOrdersViewSwitch, {
				logic: { ...baseLabLogic, isLoading: true, error: null },
			}),
		);
		assert.ok(labLoadingHtml.includes("Загружаем наряды лаборатории"));
		assert.equal(labLoadingHtml.includes("..."), false);
	});

	it("3. SmartParsePreview, VisitNoteDraftPanel, InvoiceCardIdentity, CommunicationsJournalAside & CopilotLabOrderItem render clean tokens", () => {
		const smartScheduleCancel = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(SmartParsePreview, {
					isVisible: true,
					type: "schedule",
					rawText: "Отмени Петрову",
					parsedData: { action: "cancel", patientName: "Петрова", comment: "Просила перезвонить" },
					onApply: NOOP,
					onManual: NOOP,
					onClose: NOOP,
				}),
			),
		);
		const smartScheduleReschedule = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(SmartParsePreview, {
					isVisible: true,
					type: "schedule",
					rawText: "Перенеси",
					parsedData: { action: "reschedule", timeStr: "14:00" },
					onApply: NOOP,
					onManual: NOOP,
					onClose: NOOP,
				}),
			),
		);
		const smartPrices = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(SmartParsePreview, {
					isVisible: true,
					type: "prices",
					rawText: "Чистка 4500",
					parsedData: { serviceName: "Гигиена", price: 4500, category: "Терапия" },
					onApply: NOOP,
					onManual: NOOP,
					onClose: NOOP,
				}),
			),
		);
		const smartVisit = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(SmartParsePreview, {
					isVisible: true,
					type: "visit",
					rawText: "16 пломба",
					parsedData: { toothUpdates: [{ code: "16", state: "пломба" }] },
					onApply: NOOP,
					onManual: NOOP,
					onClose: NOOP,
				}),
			),
		);
		for (const [label, html] of [
			["cancel", smartScheduleCancel],
			["reschedule", smartScheduleReschedule],
			["prices", smartPrices],
			["visit", smartVisit],
		] as const) {
			assert.equal(RAW_TW_STATUS_RE.test(html), false, `SmartParsePreview(${label}) leaked raw class`);
			assert.ok(html.includes("max-w-[calc(100vw-2rem)]"));
			assert.ok(html.includes('aria-label="Закрыть"'));
		}
		assert.ok(smartScheduleCancel.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)]"));
		assert.ok(smartScheduleCancel.includes("bg-[var(--paper)] border border-[var(--bad-line)] text-[var(--bad-fg)]"));
		assert.ok(smartPrices.includes("bg-[var(--ok-bg)] border border-[var(--ok-border)] text-[var(--ok-fg)]"));
		assert.ok(smartPrices.includes("dente-money"));
		assert.ok(smartVisit.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));

		const visitEmptyPatient = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(VisitNoteDraftPanel, { patientId: null }),
			),
		);
		assert.equal(RAW_TW_STATUS_RE.test(visitEmptyPatient), false);
		assert.ok(visitEmptyPatient.includes("text-[var(--warn-fg)] bg-[var(--warn-bg)] border border-[var(--warn-border)]"));

		const invBase = {
			id: "inv-377",
			number: "СЧ-377",
			date: "31.12.2026",
			patientName: "Тестов Алексей",
			doctorName: "Доктор Тестовый",
			status: "paid" as const,
			items: [],
			totalAmountRub: 5000,
		};
		for (const [isPaid, isWarranty, expectedCls] of [
			[true, false, "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"],
			[false, true, "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]"],
			[false, false, "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"],
		] as const) {
			const html = renderToStaticMarkup(
				React.createElement(InvoiceCardIdentity, { invoice: invBase, isPaid, isWarranty }),
			);
			assert.equal(RAW_TW_STATUS_RE.test(html), false);
			assert.equal(VAR_FALLBACK_RE.test(html), false);
			assert.ok(html.includes(expectedCls));
			assertIconsUseTextCurrentShrink(`InvoiceCardIdentity(${isPaid}/${isWarranty})`, html);
		}

		const failedJournal = summarizeJournal<CommunicationEvent>(null);
		const journalFail = renderToStaticMarkup(
			React.createElement(CommunicationsJournalAside, {
				journal: { ...failedJournal, undeliveredLabel: "2 сообщения не дошли" },
				journalSlice: { visibleItems: [], hasMore: false, totalCount: 0 },
				onShowMoreJournal: NOOP,
				communicationChannelLabels: {},
				communicationStatusLabels: {},
				formatDateTime: (v) => v,
			}),
		);
		assert.equal(RAW_TW_STATUS_RE.test(journalFail), false);
		assert.equal(VAR_FALLBACK_RE.test(journalFail), false);
		assert.ok(journalFail.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));

		const copilotOrderHtml = renderToStaticMarkup(
			React.createElement(CopilotLabOrderItem, {
				order: {
					id: "LAB-377",
					prosthesis_kind: "Коронка ZrO2",
					vita_shade: "A2",
					status: "ready",
				},
				index: 0,
			}),
		);
		assert.equal(RAW_TW_STATUS_RE.test(copilotOrderHtml), false);
		assert.ok(copilotOrderHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		const vitaSpan = /title="VITA расцветка: A2"[^>]*>([\s\S]*?)<\/span>\s*<\/div>/.exec(copilotOrderHtml)?.[1] ?? "";
		assertIconsUseTextCurrentShrink("CopilotLabOrderItem(VITA)", vitaSpan);

		const ukepLoading = renderToStaticMarkup(
			React.createElement(DocumentUkepSignButton, { documentId: "doc-377" }),
		);
		assert.equal(RAW_TW_STATUS_RE.test(ukepLoading), false);
		assert.ok(ukepLoading.includes("Проверяем плагин КриптоПро"));
		assert.equal(ukepLoading.includes("..."), false);
		assertIconsUseTextCurrentShrink("DocumentUkepSignButton(loading)", ukepLoading);
	});

	it("4. PatientDuplicateComparisonCard, PatientHeaderDocBadges, CephCollageStudioPanel & CephalometricCanvas pass token & backing rules", () => {
		const dupHtml = renderToStaticMarkup(
			React.createElement(PatientDuplicateComparisonCard, {
				candidate: {
					leftPatientId: "pat-l",
					leftName: "Тестов Алексей",
					left: {
						patientId: "pat-l",
						fullName: "Тестов Алексей",
						phone: "+7 999 000-00-01",
						birthDate: "1990-01-01",
						email: null,
						visitsCount: 3,
						balanceKopecks: 200_000,
						bonusPoints: 100,
					},
					rightPatientId: "pat-r",
					rightName: "Тестов А.",
					right: {
						patientId: "pat-r",
						fullName: "Тестов А.",
						phone: "+7 999 000-00-01",
						birthDate: "1990-01-01",
						email: null,
						visitsCount: 1,
						balanceKopecks: -150_000,
						bonusPoints: 50,
					},
					reason: "same_phone",
					confidence: 0.72,
					explanation: "Совпадает номер телефона.",
					caution: "Проверьте дату рождения перед объединением.",
				},
				keepLeft: true,
				isBusy: false,
				onSwapSides: NOOP,
				onCancel: NOOP,
				onMerge: NOOP,
				onDismiss: NOOP,
			}),
		);
		assert.equal(RAW_TW_STATUS_RE.test(dupHtml), false);
		assert.ok(dupHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)]"));
		assert.ok(dupHtml.includes("inline-flex rounded-full bg-[var(--paper)] shrink-0"));
		assert.ok(dupHtml.includes("rounded-lg bg-[var(--paper)] border border-[var(--warn-border)]"));
		assert.ok(dupHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(dupHtml.includes("text-[var(--ok-fg)]"));

		for (const [contractStatus, consentStatus] of [
			["issued", "issued"],
			["draft", "draft"],
			["none", "none"],
		] as const) {
			const badgesHtml = renderToStaticMarkup(
				React.createElement(PatientHeaderDocBadges, {
					contractStatus,
					consentStatus,
					nextAppointment: { startsAt: "2026-12-31T10:00:00.000Z" },
					diagnosisText: "K02.1",
				}),
			);
			assert.equal(RAW_TW_STATUS_RE.test(badgesHtml), false);
			assert.equal(badgesHtml.includes("opacity-60"), false);
			assertIconsUseTextCurrentShrink(`PatientHeaderDocBadges(${contractStatus}/${consentStatus})`, badgesHtml);
			if (contractStatus === "issued") {
				assert.ok(badgesHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
			}
			if (consentStatus === "none") {
				assert.ok(badgesHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
			}
		}

		const cephHtml = renderToStaticMarkup(
			React.createElement(CephCollageStudioPanel, {
				patientId: "pat-377",
				snaDeg: null,
				snbDeg: null,
				anbDeg: null,
			}),
		);
		assert.equal(RAW_TW_STATUS_RE.test(cephHtml), false);
		const bannerOpen = /<div[^>]*data-testid="ceph-template-mode-banner"[^>]*>/.exec(cephHtml)?.[0] ?? "";
		assert.ok(bannerOpen.includes("--warn-fg:#fbbf24"));
		assert.ok(bannerOpen.includes("--warn-bg:rgba(251, 191, 36, 0.14)"));
		assert.ok(bannerOpen.includes("border-[var(--warn-border)]"));
		const bannerBody = /data-testid="ceph-template-mode-banner"[^>]*>([\s\S]*?)<\/div>/.exec(cephHtml)?.[1] ?? "";
		assertIconsUseTextCurrentShrink("CephCollageStudioPanel(template-banner)", bannerBody);

		const canvasHtml = renderToStaticMarkup(
			React.createElement(CephalometricCanvas, {
				darkroom: true,
				imageUrl: "https://example.local/trg.png",
				scaleMmPerPixel: 0.125,
			}),
		);
		assert.equal(RAW_TW_STATUS_RE.test(canvasHtml), false);
	});

	it("5. 11-theme × 5-backdrop WCAG 2.1 AA >= 4.5:1 holds across all semantic pairs + Darkroom + negative controls", () => {
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--violet-700", "--violet-50"],
			["--ink", "--warn-bg"],
			["--ink-2", "--warn-bg"],
			["--ink", "--bad-bg"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--paper-soft"],
		];
		const failures: string[] = [];

		for (const theme of ALL_11_THEMES) {
			for (const backdropTok of SOLID_BACKDROPS) {
				const backdrop = resolveColor(backdropTok, theme);
				for (const [fgTok, bgTok] of pairs) {
					const rawBg = resolveColor(bgTok, theme);
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
					const rawFg = resolveColor(fgTok, theme);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${theme}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
			// Opaque --paper backing for SmartParsePreview pills & PatientDuplicateComparisonCard archive metrics
			const paper = resolveColor("--paper", theme);
			for (const fgTok of ["--ok-fg", "--warn-fg", "--bad-fg", "--info-fg"] as const) {
				const ratio = contrastRatio(resolveColor(fgTok, theme), paper);
				if (ratio < 4.5) {
					failures.push(`${theme} ${fgTok} on --paper: ${ratio.toFixed(2)}:1`);
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Darkroom ceph banners & image-load-error card
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const dkWarnBg = alphaOver(resolveDarkroomColor("var(--warn-bg)"), g950);
		const dkWarnFg = resolveDarkroomColor("var(--warn-fg)");
		const dkBody = resolveDarkroomColor("var(--palette-graphite-200)");
		assert.ok(contrastRatio(dkWarnFg, dkWarnBg) >= 4.5, "Darkroom warn fg on warn bg >= 4.5:1");
		assert.ok(contrastRatio(dkWarnFg, g900) >= 4.5, "Darkroom warn fg on graphite-900 >= 4.5:1");
		assert.ok(contrastRatio(dkBody, dkWarnBg) >= 4.5, "Darkroom body on warn bg >= 4.5:1");

		// Negative controls proving old classes/combos fail AA
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#d97706")) < 4.5, "white on amber-600 fails AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#059669")) < 4.5, "white on emerald-600 fails AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#ef4444")) < 4.5, "white on red-500 fails AA");
		const oceanPaperStrong = resolveColor("--paper-strong", "ocean");
		const oceanWarnBg = alphaOver(resolveColor("--warn-bg", "ocean"), oceanPaperStrong);
		assert.ok(
			contrastRatio(resolveColor("--muted", "ocean"), oceanWarnBg) < 4.5,
			"ocean --muted on --warn-bg fails AA (< 4.5:1)",
		);
		assert.ok(
			contrastRatio(resolveColor("--ok-fg", "light"), resolveColor("--teal-soft", "light")) < 4.5,
			"light --ok-fg on --teal-soft fails AA (< 4.5:1)",
		);
		// Verify --bad-fg on --warn-bg fails AA in cyber_xray (4.03:1) so we never pair them
		const cxWarnBg = alphaOver(resolveColor("--warn-bg", "cyber_xray"), resolveColor("--paper", "cyber_xray"));
		assert.ok(
			contrastRatio(resolveColor("--bad-fg", "cyber_xray"), cxWarnBg) < 4.5,
			"cyber_xray --bad-fg on --warn-bg must fail AA (< 4.5:1)",
		);
		// Verify --muted on --line fails AA in contrast theme (1.19:1)
		assert.ok(
			contrastRatio(resolveColor("--muted", "contrast"), resolveColor("--line", "contrast")) < 4.5,
			"contrast --muted on --line must fail AA (< 4.5:1)",
		);
		// Verify --ok-fg on unbacked --ok-bg over --teal-soft fails AA in ocean
		const oceanSelectedBg = alphaOver(resolveColor("--teal-soft", "ocean"), resolveColor("--paper-strong", "ocean"));
		const oceanOkUnbacked = alphaOver(resolveColor("--ok-bg", "ocean"), oceanSelectedBg);
		assert.ok(
			contrastRatio(resolveColor("--ok-fg", "ocean"), oceanOkUnbacked) < 4.5,
			"ocean --ok-fg on unbacked --ok-bg over --teal-soft must fail AA (< 4.5:1)",
		);
		assert.throws(() => assertIconsUseTextCurrentShrink("neg", '<svg class="w-4 h-4 shrink-0"></svg>'));
	});
});
