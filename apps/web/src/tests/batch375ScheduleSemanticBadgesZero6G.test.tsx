/**
 * batch375ScheduleSemanticBadgesZero6G.test.tsx
 *
 * TS AST + 11-theme WCAG 2.1 AA + live React 19 SSR verification for Batch 375:
 * Last 13 production modules in `components/schedule/` migrated from raw Tailwind
 * `(emerald|rose|amber)-500/15` (and paired raw palette classes, `animate-bounce`,
 * `animate-ping`, `bg-rose-600`, and `var(--token, fallback)`) to canonical semantic
 * tokens from `styles/layers/01-tokens.css`.
 *
 * Guards:
 * - Zero `(emerald|rose|amber)-500/15` across ALL non-test files in `components/schedule/`.
 * - Zero raw Tailwind status/palette classes, zero `var(--token, fallback)` fallbacks,
 *   zero `animate-bounce`/`animate-ping`/`animate-pulse`, zero `fill-white`, and 100%
 *   resolved CSS custom properties across all 13 target files.
 * - `bg-[var(--paper)]` backing prevents ocean/emerald contrast drops when translucent
 *   semantic badges render over `--teal-soft` / `--primary-soft` / tinted cards.
 * - 11-theme WCAG 2.1 AA (>= 4.5:1) verified via `collectWcagFailures` on `--paper`
 *   and `--paper-strong` backdrops plus header/subtitle pairs over `--bad-bg` / `--warn-bg`.
 * - Live React 19 SSR for every target module (plus `dragGhostManager` lifecycle & AST).
 * - All `readFileSync` / `readdirSync` calls strictly at module scope (`B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Appointment, Dashboard, UrgentScheduleRequest } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { PendingOnlineBookingCard } from "../components/schedule/PendingOnlineBookingCard.js";
import {
	QuickBookingDrawer,
	QuickBookingDrawerHeader,
} from "../components/schedule/QuickBookingDrawer.js";
import { UrgentScheduleRequestsWidget } from "../components/schedule/UrgentScheduleRequestsWidget.js";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { AppointmentPatientSummary } from "../components/schedule/appointmentCardModules/AppointmentPatientSummary.js";
import { AppointmentStatusBadgeSelector } from "../components/schedule/appointmentPaymentBadges/AppointmentStatusBadgeSelector.js";
import { APPOINTMENT_STATUS_CONFIG } from "../components/schedule/appointmentStatusConfig.js";
import { resolveBadgesPart2 } from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart2.js";
import { resolveBadgesPart3 } from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart3.js";
import {
	DoctorFreeSlotsResults,
	type DoctorFreeSlotsResultsProps,
} from "../components/schedule/doctorFreeSlots/DoctorFreeSlotsResults.js";
import {
	DecoupledDragGhost,
	dragGhostManager,
} from "../components/schedule/grid/DecoupledDragGhost.js";
import { ScheduleMobileSheetPatientInfo } from "../components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetPatientInfo.js";
import { GridAppointmentHudHeader } from "../components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudHeader.js";
import { SlotConflictInlineView } from "../components/schedule/slotConflict/SlotConflictInlineView.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEDULE_DIR = path.join(WEB_SRC, "components/schedule");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TARGET_13_FILES = [
	"components/schedule/PendingOnlineBookingCard.tsx",
	"components/schedule/QuickBookingDrawer.tsx",
	"components/schedule/UrgentScheduleRequestsWidget.tsx",
	"components/schedule/appointmentCardModules/AppointmentPatientSummary.tsx",
	"components/schedule/appointmentPaymentBadges/AppointmentStatusBadgeSelector.tsx",
	"components/schedule/appointmentStatusConfig.ts",
	"components/schedule/clinicalBadges/clinicalBadgeRulesPart2.ts",
	"components/schedule/clinicalBadges/clinicalBadgeRulesPart3.ts",
	"components/schedule/doctorFreeSlots/DoctorFreeSlotsResults.tsx",
	"components/schedule/grid/DecoupledDragGhost.tsx",
	"components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetPatientInfo.tsx",
	"components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudHeader.tsx",
	"components/schedule/slotConflict/SlotConflictInlineView.tsx",
] as const;

const SOURCE_RECORDS = TARGET_13_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

function collectProdTsFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			out.push(...collectProdTsFiles(full));
			continue;
		}
		if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
		if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
		out.push(full);
	}
	return out;
}

const ALL_SCHEDULE_PROD_RECORDS = collectProdTsFiles(SCHEDULE_DIR).map((absPath) => ({
	relPath: path.relative(WEB_SRC, absPath).replace(/\\/g, "/"),
	source: readFileSync(absPath, "utf8"),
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

const RAW_500_15_RE = /\b(?:emerald|rose|amber)-500\/15\b/;
const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|ring|dark:bg|dark:text|dark:border)-(?:emerald|rose|amber|indigo|violet|blue|orange|cyan|slate|zinc|red|green)-\d{2,3}(?:\/\d+)?\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const CIRCUS_ANIM_RE = /\banimate-(?:bounce|ping|pulse)\b/;
const FILL_WHITE_RE = /\bfill-white\b/;
const NOOP = () => undefined;

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const kind = relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, kind);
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

const SAMPLE_APPOINTMENT: Appointment = {
	id: "appt-b375-1",
	organizationId: "org-b375",
	patientId: "pat-b375-1",
	doctorUserId: "doc-b375-1",
	chairId: "chair-b375-1",
	startsAt: "2026-12-31T09:00:00.000Z",
	endsAt: "2026-12-31T09:45:00.000Z",
	status: "planned",
	reason: "CITO Острая боль, снимок КТ, ДМС",
	comment: "Пациент просил ближайшее окно",
};

const SAMPLE_DASHBOARD: Dashboard = createTestDashboard({
	clinicSettings: {
		staff: [{ id: "doc-b375-1", fullName: "Петров Пётр Петрович", role: "doctor", active: true }],
		chairs: [{ id: "chair-b375-1", name: "Кабинет 1", active: true }],
		profile: { timezone: "Europe/Moscow", mode: "small_clinic" },
	},
	patients: [
		{
			id: "pat-b375-1",
			organizationId: "org-b375",
			fullName: "Иванов Иван Иванович",
			phone: "+7 (999) 123-45-67",
			allergies: "Пенициллин",
		},
	],
	appointments: [SAMPLE_APPOINTMENT],
});

const SAMPLE_LABELS: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "В холле",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

const SAMPLE_URGENT: UrgentScheduleRequest = {
	id: "urg-b375-1",
	organizationId: "org-b375",
	patientName: "Смирнов Алексей",
	requestType: "Острая боль",
	urgencyLevel: "Высокий",
	doctorName: "Петров П.П.",
	preferredSlotTime: "Сегодня до 16:00",
	isResolved: false,
	createdAt: "2026-12-31T08:00:00.000Z",
};

const SEMANTIC_BADGE_WCAG_PAIRS: readonly (readonly [string, string])[] = [
	["--ok-fg", "--ok-bg"],
	["--warn-fg", "--warn-bg"],
	["--bad-fg", "--bad-bg"],
	["--info-fg", "--info-bg"],
	["--violet-700", "--violet-50"],
	["--primary-text", "--teal-soft"],
	["--ink-2", "--paper-soft"],
	["--ink", "--bad-bg"],
	["--ink", "--warn-bg"],
	["--ink-2", "--warn-bg"],
];

describe("Batch 375 — Schedule zero (emerald|rose|amber)-500/15, semantic tokens & WCAG AA (6G)", () => {
	it("1. TS AST: entire schedule/ production tree has 0 (emerald|rose|amber)-500/15; all 13 targets are clean", () => {
		const remaining50015: string[] = [];
		for (const { relPath, source } of ALL_SCHEDULE_PROD_RECORDS) {
			remaining50015.push(...scanTsStringLiterals(relPath, source, RAW_500_15_RE));
		}
		assert.deepEqual(
			remaining50015,
			[],
			`Residual (emerald|rose|amber)-500/15 in schedule/: ${remaining50015.join("; ")}`,
		);

		const violations: string[] = [];
		const unresolvedTokens: string[] = [];
		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsStringLiterals(relPath, source, CIRCUS_ANIM_RE));
			violations.push(...scanTsStringLiterals(relPath, source, FILL_WHITE_RE));
			for (const match of source.matchAll(VAR_REF_RE)) {
				const tokenName = match[1];
				if (!tokenName) continue;
				if (!resolveToken(PARSED_TOKENS, tokenName, "light")) {
					unresolvedTokens.push(`${relPath}: unresolved ${tokenName}`);
				}
			}
		}
		assert.deepEqual(violations, [], `AST violations in 13 targets:\n${violations.join("\n")}`);
		assert.deepEqual(
			unresolvedTokens,
			[],
			`Unresolved CSS tokens in 13 targets:\n${unresolvedTokens.join("\n")}`,
		);
	});

	it("2. WCAG 2.1 AA (>= 4.5:1) across all 11 themes over --paper and --paper-strong backdrops", () => {
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(
				...collectWcagFailures(PARSED_TOKENS, theme, SEMANTIC_BADGE_WCAG_PAIRS, [
					"--paper",
					"--paper-strong",
				]),
			);
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("3. PendingOnlineBookingCard, UrgentScheduleRequestsWidget & SlotConflictInlineView render backed semantic badges and unlocked CTAs", () => {
		const pendingHtml = renderToStaticMarkup(
			React.createElement(PendingOnlineBookingCard, {
				booking: SAMPLE_APPOINTMENT,
				dashboard: SAMPLE_DASHBOARD,
				isConfirming: false,
				onConfirm: NOOP,
				onSelectAppointment: NOOP,
			}),
		);
		assert.ok(pendingHtml.includes("bg-[var(--paper)]"));
		assert.ok(pendingHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(pendingHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(pendingHtml.includes("border-[var(--warn-border)]"));
		assert.ok(pendingHtml.includes("text-[var(--primary-text)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(pendingHtml), false);
		assert.equal(/\sdisabled(?:=""|\s|>)/.test(pendingHtml), false);

		const urgentHtml = renderToStaticMarkup(
			React.createElement(UrgentScheduleRequestsWidget, {
				initialRequests: [SAMPLE_URGENT],
				onBookUrgentRequest: NOOP,
			}),
		);
		assert.ok(urgentHtml.includes("bg-[var(--paper)]"));
		assert.ok(urgentHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(urgentHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(urgentHtml.includes("border-[var(--bad-line)]"));
		assert.ok(urgentHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(urgentHtml.includes("text-[var(--info-fg)]"));
		assert.ok(urgentHtml.includes("color-mix(in srgb, var(--bad-fg) 30%, transparent)"));
		assert.ok(urgentHtml.includes("Записать срочно"));
		assert.equal(urgentHtml.includes("Записать срочно (острая боль)"), false);
		assert.equal(urgentHtml.includes("animate-bounce"), false);
		assert.equal(urgentHtml.includes("bg-rose-600"), false);
		assert.equal(/\sdisabled(?:=""|\s|>)/.test(urgentHtml), false);

		const conflictHtml = renderToStaticMarkup(
			React.createElement(SlotConflictInlineView, {
				isDoctorConflict: true,
				isChairConflict: false,
				onClose: NOOP,
				onOverbook: NOOP,
				children: React.createElement("div", null, "Свободные слоты"),
			}),
		);
		assert.ok(conflictHtml.includes("border-[var(--warn-border)]"));
		assert.ok(conflictHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(conflictHtml.includes("bg-[var(--paper)]"));
		assert.ok(conflictHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(conflictHtml.includes("text-[var(--ink-2)]"));
		assert.equal(conflictHtml.includes("amber-"), false);
		assert.equal(/\sdisabled(?:=""|\s|>)/.test(conflictHtml), false);
	});

	it("4. QuickBookingDrawerHeader & QuickBookingDrawer emergency mode use --bad-* tokens with --paper backing", () => {
		const emergencyHeader = renderToStaticMarkup(
			React.createElement(QuickBookingDrawerHeader, {
				isEmergencyMode: true,
				startsAtLocal: "2026-12-31T09:00",
				durationMinutes: 30,
				chairName: "Кабинет 1",
				onClose: NOOP,
			}),
		);
		assert.ok(emergencyHeader.includes("bg-[var(--bad-bg)]"));
		assert.ok(emergencyHeader.includes("border-[var(--bad-line)]"));
		assert.ok(emergencyHeader.includes("text-[var(--bad-fg)]"));
		assert.ok(emergencyHeader.includes("bg-[var(--paper)]"));
		assert.ok(emergencyHeader.includes("data-testid=\"cito-header-badge\""));
		assert.equal(emergencyHeader.includes("rose-"), false);

		const regularHeader = renderToStaticMarkup(
			React.createElement(QuickBookingDrawerHeader, {
				isEmergencyMode: false,
				startsAtLocal: "2026-12-31T09:00",
				durationMinutes: 30,
				chairName: "Кабинет 1",
				onClose: NOOP,
			}),
		);
		assert.ok(regularHeader.includes("bg-[var(--primary-soft)]"));
		assert.ok(regularHeader.includes("border-[var(--teal-border)]"));
		assert.equal(regularHeader.includes("cito-header-badge"), false);

		const drawerHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: NOOP,
				dashboard: SAMPLE_DASHBOARD,
				initialSlot: {
					dateKey: "2026-12-31",
					startTime: "10:00",
					durationMinutes: 30,
					isCitoEmergency: true,
				},
			}),
		);
		assert.ok(drawerHtml.includes("data-testid=\"cito-header-badge\""));
		assert.ok(drawerHtml.includes("bg-[var(--bad-bg)]"));
		assert.equal(drawerHtml.includes("введенные"), false);
		const citoBadgeIdx = drawerHtml.indexOf('data-testid="cito-header-badge"');
		assert.ok(citoBadgeIdx > 0, "cito-header-badge must render in drawer");
		const citoBadgeTag = drawerHtml.slice(
			drawerHtml.lastIndexOf("<span", citoBadgeIdx),
			drawerHtml.indexOf(">", citoBadgeIdx) + 1,
		);
		assert.ok(citoBadgeTag.includes("bg-[var(--bad-bg)]"), `Header badge must use --bad-bg: ${citoBadgeTag}`);
		assert.equal(citoBadgeTag.includes("bg-rose-600"), false, `Header badge must not use bg-rose-600: ${citoBadgeTag}`);
		// Note: child QuickAppointmentTypeSelector & QuickSegmentedStatusHeader still emit bg-rose-600 (disjoint files outside B375 13-file scope).
	});

	it("5. AppointmentPatientSummary, AppointmentStatusBadgeSelector (all 7 statuses) & APPOINTMENT_STATUS_CONFIG emit zero raw Tailwind", () => {
		const summaryHtml = renderToStaticMarkup(
			React.createElement(AppointmentPatientSummary, {
				appointment: SAMPLE_APPOINTMENT,
				pName: "Иванов Иван Иванович",
				aStart: "09:00",
				aEnd: "09:45",
				isCito: true,
				durationMin: 60,
				patientAgeLabel: "36 лет",
				patObj: { id: "pat-b375-1", allergies: "Пенициллин" },
			}),
		);
		assert.ok(summaryHtml.includes("bg-[var(--paper)]"));
		assert.ok(summaryHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(summaryHtml.includes("fill-current"));
		assert.equal(summaryHtml.includes("fill-white"), false);
		assert.equal(summaryHtml.includes("rose-"), false);

		const expectedStatusClasses: Record<Appointment["status"], string> = {
			in_treatment: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
			confirmed: "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)]",
			arrived: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
			completed: "bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line-strong)]",
			cancelled: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
			no_show: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
			planned: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
		};
		for (const status of Object.keys(expectedStatusClasses) as Appointment["status"][]) {
			const html = renderToStaticMarkup(
				React.createElement(AppointmentStatusBadgeSelector, {
					appointmentId: `appt-${status}`,
					displayStatus: status,
					appointmentLabels: SAMPLE_LABELS,
					isQuickStatusUpdating: false,
					isLocked: false,
					onStatusChange: NOOP,
				}),
			);
			assert.ok(html.includes("bg-[var(--paper)]"), `${status} must carry --paper backing`);
			assert.ok(
				html.includes(expectedStatusClasses[status]),
				`${status} missing semantic classes: ${expectedStatusClasses[status]}`,
			);
			assert.ok(html.includes("Изменить статус приёма"), `${status} missing ё aria-label`);
			assert.ok(html.includes("min-h-[44px] md:min-h-0 md:h-8"), `${status} must keep 44px mobile touch target up to 768px (max-md:)`);
			assert.ok(html.includes("[&amp;_button]:min-h-[44px] md:[&amp;_button]:h-7 md:[&amp;_button]:min-h-[28px]"), `${status} inner select button must keep 44px mobile target up to 768px`);
			assert.equal(html.includes("animate-ping"), false, `${status} must not animate-ping`);
			assert.equal(RAW_TW_PALETTE_RE.test(html), false, `${status} leaked raw Tailwind class`);
		}

		const confirmedCfg = APPOINTMENT_STATUS_CONFIG.find((c) => c.status === "confirmed");
		assert.equal(confirmedCfg?.label, "Подтверждён");
		const noShowCfg = APPOINTMENT_STATUS_CONFIG.find((c) => c.status === "no_show");
		assert.ok(noShowCfg?.activeClass.includes("bg-[var(--bad-bg)]"));
		assert.ok(noShowCfg?.activeClass.includes("text-[var(--bad-fg)]"));
		assert.ok(noShowCfg?.idleClass.includes("hover:bg-[var(--bad-bg)]"));
		assert.equal(noShowCfg?.activeClass.includes("rose-"), false);
		const primaryStatuses = APPOINTMENT_STATUS_CONFIG.filter((s) =>
			s.activeClass.includes("bg-[var(--primary)] text-[var(--primary-fg)]"),
		);
		assert.equal(primaryStatuses.length, 4);
	});

	it("6. resolveBadgesPart2/3, DoctorFreeSlotsResults, ScheduleMobileSheetPatientInfo, GridAppointmentHudHeader & DecoupledDragGhost", () => {
		const part2Badges = resolveBadgesPart2(
			{
				...SAMPLE_APPOINTMENT,
				treatmentPlanId: "plan-1",
				confirmedViaMessenger: true,
				isDms: true,
			} as Appointment,
			{ hasXrays: true, insurancePolicy: "ДМС-001" },
		);
		assert.equal(part2Badges.length, 5);
		for (const badge of part2Badges) {
			assert.equal(RAW_TW_PALETTE_RE.test(badge.badgeClass), false, `part2 ${badge.id}: ${badge.badgeClass}`);
		}
		assert.equal(part2Badges.find((b) => b.id === "cito_emergency")?.labelRu, "Срочно");

		const part3Badges = resolveBadgesPart3(
			{ ...SAMPLE_APPOINTMENT, status: "arrived", discountPercent: 10 } as Appointment,
			{ birthDate: "2018-05-10" },
		);
		assert.equal(part3Badges.length, 3);
		for (const badge of part3Badges) {
			assert.equal(RAW_TW_PALETTE_RE.test(badge.badgeClass), false, `part3 ${badge.id}: ${badge.badgeClass}`);
		}
		const inChairBadges = resolveBadgesPart3(
			{ ...SAMPLE_APPOINTMENT, status: "in_treatment" },
			null,
		);
		assert.ok(inChairBadges.some((b) => b.id === "in_chair" && b.badgeClass.includes("var(--teal-soft)")));

		const ctrlBase: DoctorFreeSlotsResultsProps["ctrl"] = {
			staffDoctors: [],
			clinicChairs: [],
			selectedDoctorId: "",
			setSelectedDoctorId: NOOP,
			selectedChairId: "",
			setSelectedChairId: NOOP,
			horizonDays: 7,
			setHorizonDays: NOOP,
			durationMinutes: 60,
			setDurationMinutes: NOOP,
			timeOfDayFilter: "all",
			setTimeOfDayFilter: NOOP,
			setStartDateOffsetDays: NOOP,
			customStartDateIso: null,
			setCustomStartDateIso: NOOP,
			activeRangeLabel: "На этой неделе",
			setActiveRangeLabel: NOOP,
			freeSlotsByDay: [
				{
					date: "2026-12-31",
					dateFormatted: "31 дек",
					isDayOff: true,
					dayOffReason: "Праздничный день",
					slots: [],
				},
			],
			totalSlotsCount: 1,
			isLoadingServerSlots: false,
			selectedDoctor: undefined,
			selectedChair: undefined,
		};
		const dayOffHtml = renderToStaticMarkup(
			React.createElement(DoctorFreeSlotsResults, {
				ctrl: ctrlBase,
				onSelectSlot: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(dayOffHtml.includes("bg-[var(--paper)]"));
		assert.ok(dayOffHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(dayOffHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(dayOffHtml.includes("#f8fafc"), false);
		assert.equal(dayOffHtml.includes("amber-"), false);

		const emptySlotsHtml = renderToStaticMarkup(
			React.createElement(DoctorFreeSlotsResults, {
				ctrl: { ...ctrlBase, totalSlotsCount: 0, freeSlotsByDay: [] },
				onSelectSlot: NOOP,
				onClose: NOOP,
			}),
		);
		assert.equal(emptySlotsHtml.includes("#64748b"), false);
		assert.equal(emptySlotsHtml.includes("slate-"), false);

		const mobileHtml = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetPatientInfo, {
				selectedMobileAppt: SAMPLE_APPOINTMENT,
				mPatName: "Иванов Иван",
				mPatObj: SAMPLE_DASHBOARD.patients[0],
				mDocObj: SAMPLE_DASHBOARD.clinicSettings.staff[0],
				mChairObj: { id: "chair-b375-1", name: "Кабинет 1" },
				mBalance: 0,
				mAllergyAlert: "Аллергия: пенициллин",
				mTeeth: ["36"],
				dashboard: SAMPLE_DASHBOARD,
			}),
		);
		assert.ok(mobileHtml.includes("bg-[var(--paper)]"));
		assert.ok(mobileHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(mobileHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(mobileHtml.includes("animate-bounce"), false);
		assert.equal(mobileHtml.includes("amber-"), false);
		assert.equal(mobileHtml.includes("var(--teal-soft,var(--paper-soft))"), false);

		const hudDepositHtml = renderToStaticMarkup(
			React.createElement(GridAppointmentHudHeader, {
				pName: "Иванов Иван",
				pBalance: 5000,
				patObj: { id: "pat-b375-1" },
				pAllergyAlert: "Аллергия: лидокаин",
			}),
		);
		assert.ok(hudDepositHtml.includes("bg-[var(--paper)]"));
		assert.ok(hudDepositHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(hudDepositHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(hudDepositHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(hudDepositHtml.includes("text-[var(--bad-fg)]"));
		assert.equal(hudDepositHtml.includes("emerald-"), false);
		assert.equal(hudDepositHtml.includes("rose-"), false);

		const ghostHtml = renderToStaticMarkup(React.createElement(DecoupledDragGhost));
		assert.ok(ghostHtml.includes("schedule-decoupled-drag-ghost"));
		assert.equal(ghostHtml.includes("var(--primary-text,var(--teal))"), false);
		dragGhostManager.endDrag();
		dragGhostManager.startDrag(
			{ appointmentId: "appt-g1", patientName: "Тестов", isCito: true, durationMinutes: 30 },
			{ offsetX: 10, offsetY: 10, startX: 50, startY: 50 },
		);
		assert.equal(dragGhostManager.getActiveData()?.isCito, true);
		dragGhostManager.endDrag();
		assert.equal(dragGhostManager.getActiveData(), null);
	});
});
