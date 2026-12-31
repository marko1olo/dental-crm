/**
 * batch387ScheduleQuantumQuickBookingPolish6G.test.tsx
 *
 * TS AST + 11-theme WCAG 2.1 AA + behavioral + live React 19 SSR verification for Batch 387:
 * Schedule polish across `quantumCollisionChecker.ts`, `quickBookingService/`,
 * `ScheduleMobileSheetHeader.tsx`, and 7 high-priority `components/schedule/` modules.
 *
 * Guards:
 * - Zero raw Tailwind status/palette classes (`emerald|rose|amber|indigo|sky|...`),
 *   zero `animate-ping`/`animate-bounce`/`animate-pulse`, zero `var(--token, fallback)`,
 *   zero `sm:min-h-[28px]`/`sm:h-7` mobile touch regressions, zero `(а)` / `СРОЧНО` / missing `ё`.
 * - 100% resolved CSS custom properties in `styles/layers/01-tokens.css` (light + dark).
 * - 11-theme WCAG 2.1 AA (>= 4.5:1) across `--paper` and `--paper-soft` backdrops.
 * - Behavioral checks on `checkQuantumQuanta` / `ScheduleQuantumCollisionIndex`.
 * - Live React 19 SSR across all 11 UI modules.
 * - All `readFileSync` calls strictly at module scope.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Appointment } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { createTestAppointment } from "../components/schedule/__tests__/scheduleTestFixtures.js";
import { CancellationMenuSection } from "../components/schedule/appointmentContextMenu/CancellationMenuSection.js";
import { DoctorCalendarSyncModal } from "../components/schedule/DoctorCalendarSyncModal.js";
import { DoctorCalendarSyncTokenRotation } from "../components/schedule/calendarSync/DoctorCalendarSyncTokenRotation.js";
import { ScheduleChairMultiShiftCard } from "../components/schedule/grid/ScheduleChairMultiShiftCard.js";
import { ScheduleGridFooter } from "../components/schedule/grid/ScheduleGridFooter.js";
import { ScheduleSwapPreviewModal } from "../components/schedule/grid/ScheduleSwapPreviewModal.js";
import {
	checkQuantumQuanta,
} from "../components/schedule/grid/quantumCollisionChecker.js";
import { ScheduleQuantumCollisionIndex } from "../components/schedule/grid/scheduleQuantumEngine.js";
import { ScheduleMobileSheetHeader } from "../components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetHeader.js";
import { ScheduleInspectorHeaderAndChair } from "../components/schedule/inspector/ScheduleInspectorHeaderAndChair.js";
import { QuickAppointmentTypeSelector } from "../components/schedule/quickBookingService/QuickAppointmentTypeSelector.js";
import { QuickSegmentedStatusHeader } from "../components/schedule/quickBookingService/QuickSegmentedStatusHeader.js";
import { QuickStatusSelector } from "../components/schedule/quickBookingService/QuickStatusSelector.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TARGET_12_FILES = [
	"components/schedule/grid/quantumCollisionChecker.ts",
	"components/schedule/quickBookingService/QuickAppointmentTypeSelector.tsx",
	"components/schedule/quickBookingService/QuickSegmentedStatusHeader.tsx",
	"components/schedule/quickBookingService/QuickStatusSelector.tsx",
	"components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetHeader.tsx",
	"components/schedule/appointmentContextMenu/CancellationMenuSection.tsx",
	"components/schedule/DoctorCalendarSyncModal.tsx",
	"components/schedule/calendarSync/DoctorCalendarSyncTokenRotation.tsx",
	"components/schedule/grid/ScheduleChairMultiShiftCard.tsx",
	"components/schedule/grid/ScheduleGridFooter.tsx",
	"components/schedule/grid/ScheduleSwapPreviewModal.tsx",
	"components/schedule/inspector/ScheduleInspectorHeaderAndChair.tsx",
] as const;

const SOURCE_RECORDS = TARGET_12_FILES.map((relPath) => ({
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

const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|ring|dark:bg|dark:text|dark:border)-(?:emerald|rose|amber|indigo|violet|sky|blue|orange|cyan|slate|zinc|red|green)-\d{2,3}(?:\/\d+)?\b/;
const CIRCUS_ANIM_RE = /\banimate-(?:ping|bounce|pulse)\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const SM_TOUCH_SHRINK_RE = /\bsm:(?:h-7|min-h-\[(?:2[0-9]|3[0-9]|4[0-3])px\])/;
const BAD_COPY_RE = /\(а\)|уже ведет прием|записан\(а\)|СРОЧНО|подключенные|время приема|Внимание:/;
const NOOP = () => undefined;
const ASYNC_NOOP = async () => undefined;

const APPOINTMENT_LABELS: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "В холле",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

function scanTsLiterals(relPath: string, source: string, pattern: RegExp): string[] {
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
			ts.isTemplateTail(node) ||
			ts.isJsxText(node)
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

const B387_WCAG_PAIRS: readonly (readonly [string, string])[] = [
	["--ok-fg", "--ok-bg"],
	["--warn-fg", "--warn-bg"],
	["--bad-fg", "--bad-bg"],
	["--primary-fg", "--primary"],
	["--primary-text", "--teal-soft"],
	["--ink", "--bad-bg"],
	["--ink", "--warn-bg"],
	["--ink", "--paper"],
	["--muted", "--paper"],
	["--violet-700", "--paper"],
	["--info-fg", "--paper"],
	["--warn-fg", "--paper"],
	["--ok-fg", "--paper"],
	["--bad-fg", "--paper"],
];

describe("Batch 387 — Schedule quantum copy, quickBookingService & top-7 semantic polish (6G)", () => {
	it("1. TS AST: all 12 targets have 0 raw palette, 0 animate-ping/bounce/pulse, 0 var fallbacks, 0 sm shrink, 0 bad copy", () => {
		const violations: string[] = [];
		const unresolvedTokens: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsLiterals(relPath, source, CIRCUS_ANIM_RE));
			violations.push(...scanTsLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsLiterals(relPath, source, SM_TOUCH_SHRINK_RE));
			violations.push(...scanTsLiterals(relPath, source, BAD_COPY_RE));

			for (const match of source.matchAll(VAR_REF_RE)) {
				const tok = match[1];
				if (!tok) continue;
				if (!resolveToken(PARSED_TOKENS, tok, "light") || !resolveToken(PARSED_TOKENS, tok, "dark")) {
					unresolvedTokens.push(`${relPath}: unresolved ${tok}`);
				}
			}
		}

		const syncModalSource = SOURCE_RECORDS.find((r) =>
			r.relPath.endsWith("DoctorCalendarSyncModal.tsx"),
		)?.source ?? "";
		assert.equal(syncModalSource.includes("style={{"), false, "DoctorCalendarSyncModal must not use inline style");

		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolvedTokens, [], `Unresolved CSS tokens:\n${unresolvedTokens.join("\n")}`);

		// Scanner self-check: catches real bad literals and ignores comments
		assert.equal(scanTsLiterals("neg.tsx", 'const c = "bg-rose-600 text-white";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsLiterals("neg.tsx", 'const c = "animate-ping";', CIRCUS_ANIM_RE).length, 1);
		assert.equal(scanTsLiterals("neg.tsx", 'const c = "sm:min-h-[28px]";', SM_TOUCH_SHRINK_RE).length, 1);
		assert.equal(scanTsLiterals("neg.tsx", 'const s = "уже записан(а) на прием";', BAD_COPY_RE).length, 1);
		assert.equal(scanTsLiterals("neg.tsx", 'const s = "СРОЧНО";', BAD_COPY_RE).length, 1);
		assert.equal(scanTsLiterals("ok.tsx", '// bg-rose-600 animate-ping (а)\nconst c = "bg-[var(--bad-bg)]";', RAW_TW_PALETTE_RE).length, 0);
	});

	it("2. WCAG 2.1 AA (>= 4.5:1) holds for all Batch 387 semantic pairs across all 11 themes", () => {
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, B387_WCAG_PAIRS, ["--paper", "--paper-soft"]));
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("3. checkQuantumQuanta uses proper Russian ё and gender-neutral phrasing (0 chancery '(а)' / '(занят)')", () => {
		const docAppt = createTestAppointment({ id: "appt-doc-1", doctorUserId: "doc-1" });
		const patAppt = createTestAppointment({ id: "appt-pat-1", patientId: "pat-1" });

		const docOccupancy = new Map([["doc-1", new Map([[570, docAppt]])]]);
		const patOccupancy = new Map([["pat-1", new Map([[585, patAppt]])]]);
		const emptyChairs = new Map();
		const emptyInactive = new Set<string>();

		const unnamedDoc = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			doctorUserId: "doc-1",
			doctorName: "   ",
			slotHour: "09:30",
			durationMinutes: 30,
		});
		assert.equal(unnamedDoc.hasCollision, true);
		assert.equal(unnamedDoc.conflictType, "doctor");
		assert.equal(unnamedDoc.message, "Врач уже ведёт приём в 09:30.");

		const namedDoc = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			doctorUserId: "doc-1",
			doctorName: "  Иванова А. С.  ",
			slotHour: "09:30",
			durationMinutes: 30,
		});
		assert.equal(namedDoc.message, "Врач Иванова А. С. уже ведёт приём в 09:30.");

		const unnamedPat = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			patientId: "pat-1",
			patientName: "  ",
			slotHour: "09:45",
			durationMinutes: 30,
		});
		assert.equal(unnamedPat.hasCollision, true);
		assert.equal(unnamedPat.conflictType, "patient");
		assert.equal(unnamedPat.message, "Пациент уже записан на приём в 09:45.");

		const namedPat = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			patientId: "pat-1",
			patientName: "  Смирнова Елена  ",
			slotHour: "09:45",
			durationMinutes: 30,
		});
		assert.equal(namedPat.message, "Пациент Смирнова Елена — уже есть запись на приём в 09:45.");
		assert.equal(namedPat.message?.includes("(а)"), false);

		const selfExcluded = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			patientId: "pat-1",
			slotHour: "09:45",
			durationMinutes: 30,
			excludeAppointmentId: "appt-pat-1",
		});
		assert.equal(selfExcluded.hasCollision, false);

		const citoDoc = checkQuantumQuanta(emptyChairs, docOccupancy, patOccupancy, emptyInactive, {
			doctorUserId: "doc-1",
			doctorName: "Иванова А. С.",
			slotHour: "09:30",
			durationMinutes: 30,
			isCito: true,
		});
		assert.equal(citoDoc.hasCollision, true);
		assert.equal(citoDoc.isCitoOverbooking, true);

		// Back-to-back boundary: 10:00–10:30 and 10:30–11:00 MUST NOT collide; 10:15–11:00 MUST collide
		const baseDate = "2026-12-31";
		const btbAppt = createTestAppointment({
			id: "appt-btb-1",
			chairId: "chair-1",
			doctorUserId: "doc-1",
			patientId: "pat-1",
			startsAt: `${baseDate}T10:00:00.000Z`,
			endsAt: `${baseDate}T10:30:00.000Z`,
			status: "confirmed",
		});
		const btbIndex = new ScheduleQuantumCollisionIndex({
			dateKey: baseDate,
			appointments: [btbAppt],
			timezone: "UTC",
			chairs: [
				{ id: "chair-1", name: "Кабинет 1", active: true },
				{ id: "chair-off", name: "Резерв", active: false },
			],
		});
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-1",
				doctorUserId: "doc-1",
				patientId: "pat-1",
				startsAt: `${baseDate}T10:30:00.000Z`,
				endsAt: `${baseDate}T11:00:00.000Z`,
			}).hasCollision,
			false,
		);
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-1",
				doctorUserId: "doc-1",
				patientId: "pat-1",
				startsAt: `${baseDate}T09:30:00.000Z`,
				endsAt: `${baseDate}T10:00:00.000Z`,
			}).hasCollision,
			false,
		);
		// Contained / nested inside 10:00–10:30
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-1",
				startsAt: `${baseDate}T10:05:00.000Z`,
				endsAt: `${baseDate}T10:20:00.000Z`,
			}).hasCollision,
			true,
		);
		// Zero / negative duration clamps safely to 15-min quantum and still checks the slot
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-1",
				startsAt: `${baseDate}T10:00:00.000Z`,
				endsAt: `${baseDate}T10:00:00.000Z`,
				durationMinutes: 0,
			}).hasCollision,
			true,
		);
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-1",
				startsAt: `${baseDate}T10:15:00.000Z`,
				endsAt: `${baseDate}T09:45:00.000Z`,
				durationMinutes: -30,
			}).hasCollision,
			true,
		);
		// Inactive chair blocks cleanly
		assert.equal(
			btbIndex.checkCollision({
				chairId: "chair-off",
				chairName: "Резерв",
				startsAt: `${baseDate}T12:00:00.000Z`,
				endsAt: `${baseDate}T12:30:00.000Z`,
			}).conflictType,
			"chair",
		);
		// Different timezones (Moscow +3 / Samara +4 / Vladivostok +10) convert 10:00Z honestly via Intl
		for (const { tz, startHour, expectedNext } of [
			{ tz: "Europe/Moscow", startHour: "13:00", expectedNext: "13:30" },
			{ tz: "Europe/Samara", startHour: "14:00", expectedNext: "14:30" },
			{ tz: "Asia/Vladivostok", startHour: "20:00", expectedNext: "20:30" },
		] as const) {
			const tzIndex = new ScheduleQuantumCollisionIndex({
				dateKey: baseDate,
				appointments: [btbAppt],
				timezone: tz,
			});
			const nextSlot = tzIndex.findNextFreeSlot({
				chairId: "chair-1",
				durationMinutes: 30,
				preferredStartHour: startHour,
			});
			assert.ok(nextSlot !== null, `findNextFreeSlot must return a slot for ${tz}`);
			assert.equal(nextSlot.timeDisplay, expectedNext, `Next free slot after ${startHour} in ${tz}`);
		}
		// Full-day [0, 1440] default allows 20:45 (30m -> 21:15) and stops at 23:45 (15m -> 24:00)
		assert.equal(
			btbIndex.findNextFreeSlot({
				chairId: "chair-1",
				durationMinutes: 15,
				preferredStartHour: "23:45",
			})?.timeDisplay,
			"23:45",
		);
		assert.equal(
			btbIndex.findNextFreeSlot({
				chairId: "chair-1",
				durationMinutes: 30,
				preferredStartHour: "23:45",
			}),
			null,
		);
		// Explicit workday bounds [08:00, 21:00] clamp last 30m slot before 20:45
		const boundedIndex = new ScheduleQuantumCollisionIndex({
			dateKey: baseDate,
			appointments: [btbAppt],
			timezone: "UTC",
			workdayStartMinutes: 8 * 60,
			workdayEndMinutes: 21 * 60,
		});
		assert.equal(
			boundedIndex.findNextFreeSlot({
				chairId: "chair-1",
				durationMinutes: 15,
				preferredStartHour: "20:45",
			})?.timeDisplay,
			"20:45",
		);
		assert.equal(
			boundedIndex.findNextFreeSlot({
				chairId: "chair-1",
				durationMinutes: 30,
				preferredStartHour: "20:45",
			}),
			null,
		);
	});

	it("4. QuickBookingService selectors render calm semantic --bad-bg/--warn-bg badges with --paper backing", () => {
		const typeHtml = renderToStaticMarkup(
			React.createElement(QuickAppointmentTypeSelector, {
				appointmentType: "emergency",
				handleSelectAppointmentType: NOOP,
			}),
		);
		assert.ok(typeHtml.includes('data-testid="cito-slot-priority-badge-secondary"'));
		assert.ok(typeHtml.includes("bg-[var(--paper)]"));
		assert.ok(typeHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.ok(typeHtml.includes("text-current"));
		assert.equal(RAW_TW_PALETTE_RE.test(typeHtml), false);

		const segHtml = renderToStaticMarkup(
			React.createElement(QuickSegmentedStatusHeader, {
				appointmentType: "emergency",
				handleSelectAppointmentType: NOOP,
				status: "planned",
				setStatus: NOOP,
				reason: "",
				setReason: NOOP,
			}),
		);
		assert.ok(segHtml.includes('data-testid="cito-slot-priority-badge"'));
		assert.ok(segHtml.includes("bg-[var(--paper)]"));
		assert.ok(segHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(segHtml), false);

		const segPlannedHtml = renderToStaticMarkup(
			React.createElement(QuickSegmentedStatusHeader, {
				appointmentType: "primary",
				handleSelectAppointmentType: NOOP,
				status: "planned",
				setStatus: NOOP,
				reason: "",
				setReason: NOOP,
			}),
		);
		assert.equal(segPlannedHtml.includes('data-testid="cito-slot-priority-badge"'), false);

		const arrivedHtml = renderToStaticMarkup(
			React.createElement(QuickStatusSelector, {
				status: "arrived",
				setStatus: NOOP,
			}),
		);
		assert.ok(arrivedHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		assert.ok(arrivedHtml.includes("md:h-7 md:min-h-[28px]"));
		assert.equal(arrivedHtml.includes("sm:min-h-[28px]"), false);
		assert.equal(RAW_TW_PALETTE_RE.test(arrivedHtml), false);

		const noShowHtml = renderToStaticMarkup(
			React.createElement(QuickStatusSelector, {
				status: "no_show",
				setStatus: NOOP,
			}),
		);
		assert.ok(noShowHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(noShowHtml), false);
	});

	it("5. ScheduleMobileSheetHeader, CancellationMenuSection & calendarSync render cleanly without ping/raw colors", () => {
		const inChairHtml = renderToStaticMarkup(
			React.createElement(ScheduleMobileSheetHeader, {
				selectedMobileAppt: createTestAppointment({ status: "in_treatment" }),
				mPatName: "Тестовый Пациент",
				mStart: "10:00",
				mEnd: "10:30",
				appointmentLabels: APPOINTMENT_LABELS,
				onClose: NOOP,
			}),
		);
		assert.ok(inChairHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
		assert.ok(inChairHtml.includes("bg-current shrink-0"));
		assert.equal(inChairHtml.includes("animate-ping"), false);

		const cancelHtml = renderToStaticMarkup(
			React.createElement(CancellationMenuSection, {
				appointment: createTestAppointment({ status: "confirmed" }),
				isQuickStatusUpdating: false,
				handleQuickStatusChange: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(cancelHtml.includes('data-testid="appointment-card-refusal-menu-trigger"'));
		assert.equal(RAW_TW_PALETTE_RE.test(cancelHtml), false);

		const syncModalHtml = renderToStaticMarkup(
			React.createElement(DoctorCalendarSyncModal, { isOpen: true, onClose: NOOP }),
		);
		// ResponsiveModalSurface backdrop legitimately renders overlay `bg-black/80`; strip only the modal overlay wrapper class.
		const syncModalInnerHtml = syncModalHtml.replace(/bg-black\/80 backdrop-blur-\[4px\]/g, "");
		assert.ok(syncModalHtml.includes('data-testid="doctor-calendar-sync-modal"'));
		assert.ok(syncModalHtml.includes("Синхронизация календаря врача"));
		assert.ok(syncModalHtml.includes("bg-[var(--success-soft)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(syncModalInnerHtml), false);

		const rotationHtml = renderToStaticMarkup(
			React.createElement(DoctorCalendarSyncTokenRotation, {
				isRotating: false,
				onRotateToken: ASYNC_NOOP,
			}),
		);
		assert.ok(rotationHtml.includes('data-testid="rotate-calendar-token-btn"'));
		assert.equal(rotationHtml.includes("webcal://"), false);
		assert.equal(rotationHtml.includes("token="), false);
		assert.equal(RAW_TW_PALETTE_RE.test(rotationHtml), false);
	});

	it("6. MultiShift, GridFooter, SwapPreviewModal & InspectorHeader render semantic tokens across states", () => {
		const multiShiftHtml = renderToStaticMarkup(
			React.createElement(ScheduleChairMultiShiftCard, {
				chair: { id: "c1", name: "Кабинет 1" },
				assignment: {
					chairId: "c1",
					doctorId: "d1",
					doctorName: "Орлов А. В. / Громов К. Д.",
					shiftPreset: "two_shifts",
					shiftHours: "09:00–15:00 & 15:00–21:00",
					startHour: 9,
					endHour: 21,
					subShifts: [
						{ doctorId: "d1", doctorName: "Орлов А. В.", startHour: 9, endHour: 15, shiftHours: "09:00–15:00" },
						{ doctorId: "d2", doctorName: "Громов К. Д.", startHour: 15, endHour: 21, shiftHours: "15:00–21:00" },
					],
				},
				isToday: true,
				currentHour: 11,
				openAssignModal: NOOP,
				handleConfirmAssignDoctor: NOOP,
			}),
		);
		assert.ok(multiShiftHtml.includes('data-testid="chair-duty-morning-badge-c1"'));
		assert.equal(multiShiftHtml.includes('data-testid="chair-duty-evening-badge-c1"'), false);
		assert.ok(multiShiftHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(multiShiftHtml.includes("text-[var(--violet-700)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(multiShiftHtml), false);

		const footerHtml = renderToStaticMarkup(
			React.createElement(ScheduleGridFooter, {
				dailyTally: {
					totalAppointmentsCount: 3,
					clinicOccupancyPercent: 40,
					totalDurationMinutes: 135,
					totalRevenueRub: 12500,
				},
				effectiveChairs: [{ id: "c1", name: "Кабинет 1" }],
				handleCopyWeekShiftsToNextWeek: NOOP,
				showRevenue: true,
				handleToggleShowRevenue: NOOP,
				isInspectorOpen: true,
				onToggleInspector: NOOP,
			}),
		);
		assert.ok(footerHtml.includes("Общее время приёма: 2 ч 15 мин"));
		assert.ok(footerHtml.includes("bg-[var(--ok-bg)]"));
		assert.ok(footerHtml.includes("bg-[var(--paper)]"));
		assert.ok(footerHtml.includes("bg-[var(--primary-soft)]"));
		assert.ok(footerHtml.includes("md:h-7 md:min-h-[28px]"));
		assert.equal(RAW_TW_PALETTE_RE.test(footerHtml), false);

		const swapClosedHtml = renderToStaticMarkup(
			React.createElement(ScheduleSwapPreviewModal, {
				isOpen: false,
				sourceAppointment: createTestAppointment({ id: "a1" }),
				targetAppointment: createTestAppointment({ id: "a2" }),
				sourceLabel: "Иванов И.",
				targetLabel: "Петров П.",
				sourceTimeRange: "09:00–09:30",
				targetTimeRange: "10:00–10:30",
				onConfirm: NOOP,
				onClose: NOOP,
			}),
		);
		assert.equal(swapClosedHtml, "");

		const swapHtml = renderToStaticMarkup(
			React.createElement(ScheduleSwapPreviewModal, {
				isOpen: true,
				sourceAppointment: createTestAppointment({ id: "a1" }),
				targetAppointment: createTestAppointment({ id: "a2" }),
				sourceLabel: "Иванов И.",
				targetLabel: "Петров П.",
				sourceTimeRange: "09:00–09:30",
				targetTimeRange: "10:00–10:30",
				conflictWarning: "Слот рядом с обеденным перерывом",
				onConfirm: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(swapHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)] text-xs text-[var(--warn-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(swapHtml), false);

		const inspectorCitoHtml = renderToStaticMarkup(
			React.createElement(ScheduleInspectorHeaderAndChair, {
				aStart: "09:00",
				aEnd: "09:45",
				durationMin: 45,
				isCito: true,
				chairName: "Кресло 1",
				docName: "Петрова Анна",
				onDeselect: NOOP,
			}),
		);
		assert.ok(inspectorCitoHtml.includes(">Срочно<"));
		assert.equal(inspectorCitoHtml.includes("СРОЧНО"), false);
		assert.ok(inspectorCitoHtml.includes("text-[var(--info-fg)]"));
		assert.ok(inspectorCitoHtml.includes("text-[var(--violet-700)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(inspectorCitoHtml), false);
	});
});
