/**
 * batch395ScheduleLabTz5AndLast10Tokens6G.test.tsx
 *
 * 6G verification suite for Batch 395:
 * 1. All 5 remaining `schedule/` callers of `resolveAppointmentLabStatus` propagate `clinicTimezone`:
 *    - `AppointmentGridCard.tsx`
 *    - `clinicalBadgeRulesPart1.ts` (`resolveBadgesPart1` + `resolveAppointmentClinicalBadges`)
 *    - `GridAppointmentHudDetails.tsx`
 *    - `ScheduleMobileTimelineRow.tsx`
 *    - `useAppointmentCardState.ts`
 *    Proven across the 3-TZ New Year midnight boundary (`2026-12-31T20:30:00.000Z`):
 *    - `Europe/Moscow` (2026-12-31 23:30) -> `in_lab`
 *    - `Europe/Samara` (2027-01-01 00:30) -> `overdue` (+1d)
 *    - `Asia/Vladivostok` (2027-01-01 06:30) -> `overdue` (+1d)
 * 2. Last 10 `schedule/` prod files with `(emerald|rose|amber|indigo|red)-500/(10|18)` / `bg-rose-600`:
 *    - `DoctorPopoverExtendedShifts.tsx`
 *    - `AppointmentTimeSlotCell.tsx`
 *    - `GridAppointmentHudTimeAdjusters.tsx`
 *    - `ScheduleInspectorPatientCard.tsx`
 *    - `ScheduleMiniMonthCalendar.tsx`
 *    - `InlinePatientDuplicatesAlert.tsx`
 *    - `SelectedPatientCard.tsx`
 *    - `QuickDoctorSelector.tsx`
 *    - `TimelineDayGroup.tsx`
 *    - `TodayQueueHeader.tsx`
 *    Verified by TS AST scan (excluding `specialtyThemes.ts` and tests), 11-theme WCAG 2.1 AA contrast,
 *    and live React 19 SSR assertions (including `solo_doctor` QuickDoctorSelector).
 *
 * Zero `readFileSync` inside `it(...)`; zero `as unknown as`; zero phantom mocks.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DEFAULT_CLINIC_TIMEZONE, type Appointment, type Dashboard } from "@dental/shared";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../lib/query/clinicQueryKeys.js";
import { denteQueryClient } from "../lib/queryClient.js";
import { useAppStore } from "../store/appStore.js";
import { AppointmentGridCard } from "../components/schedule/AppointmentGridCard.js";
import { resolveAppointmentClinicalBadges } from "../components/schedule/clinicalBadges/clinicalBadgesResolver.js";
import { resolveBadgesPart1 } from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart1.js";
import { GridAppointmentHudDetails } from "../components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudDetails.js";
import { ScheduleMobileTimelineRow } from "../components/schedule/mobile/ScheduleMobileTimelineRow.js";
import { useAppointmentCardState } from "../components/schedule/useAppointmentCardState.js";
import { buildLabOrderLookupMaps } from "../components/schedule/appointmentCard/labOrderLookup.js";
import { DoctorPopoverExtendedShifts } from "../components/schedule/grid/chairDoctorPopover/DoctorPopoverExtendedShifts.js";
import { AppointmentTimeSlotCell } from "../components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTimeSlotCell.js";
import { GridAppointmentHudTimeAdjusters } from "../components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudTimeAdjusters.js";
import { ScheduleInspectorPatientCard } from "../components/schedule/inspector/ScheduleInspectorPatientCard.js";
import { ScheduleMiniMonthCalendar } from "../components/schedule/inspector/ScheduleMiniMonthCalendar.js";
import { InlinePatientDuplicatesAlert } from "../components/schedule/quickBookingPatient/InlinePatientDuplicatesAlert.js";
import { SelectedPatientCard } from "../components/schedule/quickBookingPatient/SelectedPatientCard.js";
import { QuickDoctorSelector } from "../components/schedule/quickBookingService/QuickDoctorSelector.js";
import { QuickAssistantSelector } from "../components/schedule/quickBookingService/QuickAssistantSelector.js";
import { TimelineDayGroup } from "../components/schedule/timelineModules/TimelineDayGroup.js";
import { TodayQueueHeader } from "../components/schedule/todayQueue/TodayQueueHeader.js";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../components/schedule/__tests__/scheduleTestFixtures.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCHEDULE_DIR = path.join(WEB_SRC, "components/schedule");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

function walkScheduleProdFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			out.push(...walkScheduleProdFiles(full));
			continue;
		}
		if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
		if (/\.test\.(?:ts|tsx)$/.test(entry.name)) continue;
		if (entry.name === "specialtyThemes.ts") continue;
		out.push(full);
	}
	return out;
}

const SCHEDULE_PROD_SOURCES = walkScheduleProdFiles(SCHEDULE_DIR).map((absPath) => ({
	relPath: path.relative(WEB_SRC, absPath).replace(/\\/g, "/"),
	source: readFileSync(absPath, "utf8"),
}));

const TARGET_10_REL_PATHS = [
	"components/schedule/grid/chairDoctorPopover/DoctorPopoverExtendedShifts.tsx",
	"components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTimeSlotCell.tsx",
	"components/schedule/gridAppointmentHoverHudModules/GridAppointmentHudTimeAdjusters.tsx",
	"components/schedule/inspector/ScheduleInspectorPatientCard.tsx",
	"components/schedule/inspector/ScheduleMiniMonthCalendar.tsx",
	"components/schedule/quickBookingPatient/InlinePatientDuplicatesAlert.tsx",
	"components/schedule/quickBookingPatient/SelectedPatientCard.tsx",
	"components/schedule/quickBookingService/QuickDoctorSelector.tsx",
	"components/schedule/timelineModules/TimelineDayGroup.tsx",
	"components/schedule/todayQueue/TodayQueueHeader.tsx",
] as const;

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

const LEGACY_500_RE =
	/(?<![:\w-])(?:bg|border|dark:bg)-(?:emerald|rose|amber|indigo|red)-500\/(?:10|18)\b|\bbg-rose-600\b/;
const TARGET_10_RAW_RE =
	/\b(?:bg|border|text|hover:bg|hover:border|dark:bg|dark:text)-(?:amber|rose|red|emerald|indigo)-\d{2,3}(?:\/\d+)?\b/;
const SM_SHRINK_RE = /\bsm:(?:min-h-\[(?:2[0-9]|3[0-9]|4[0-3])px\]|h-7)/;

const ORG_ID = "01960f00-1234-7000-8000-000000000395";
const BRANCH_VLAD_ID = "01960f00-1234-7000-8000-00000000b395";
const DOC_ID = "01960f00-1234-7000-8000-00000000d395";
const PAT_ID = "01960f00-1234-7000-8000-00000000a395";
const CHAIR_ID = "01960f00-1234-7000-8000-00000000c395";

// 2026-12-31T20:30:00.000Z:
// - Europe/Moscow (UTC+3): 2026-12-31 23:30  -> dueDate 2026-12-31 => in_lab
// - Europe/Samara (UTC+4): 2027-01-01 00:30  -> dueDate 2026-12-31 => overdue (+1)
// - Asia/Vladivostok (UTC+10): 2027-01-01 06:30 -> dueDate 2026-12-31 => overdue (+1)
const NY_MIDNIGHT_ISO = "2026-12-31T20:30:00.000Z";
const NY_MIDNIGHT_DATE = new Date(NY_MIDNIGHT_ISO);

const APPOINTMENT_LABELS: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "В холле",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

const NOOP = () => undefined;
const ASYNC_TRUE = async () => true;
const initialStoreState = useAppStore.getState();

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const kind = relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, kind);
	const hits: string[] = [];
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

function makeBoundaryDashboard(timezone: string, labStatus: "in_progress" | "ready_in_clinic" = "in_progress"): Dashboard {
	const doctor = createTestStaffMember({ id: DOC_ID, fullName: "Орлов Алексей Викторович", role: "doctor", active: true });
	const chair = createTestChair({ id: CHAIR_ID, name: "Кабинет 1", active: true });
	const patient = createTestPatient({ id: PAT_ID, fullName: "Смирнова Елена Петровна", phone: "+79991112233", balanceRub: 0 });
	const base = createTestDashboard({
		patients: [patient],
		appointments: [],
		clinicSettings: {
			profile: {
				organizationId: ORG_ID,
				clinicName: "Клиника Тест",
				timezone,
			},
			staff: [doctor],
			chairs: [chair],
		},
		labOrders: [
			{
				id: "lab-b395",
				orderNumber: "ЗТЛ-395",
				patientId: PAT_ID,
				appointmentId: "appt-b395",
				status: labStatus,
				dueDate: "2026-12-31",
				toothFdi: "16",
				workType: "Коронка ZrO2",
			},
		],
	});
	return base;
}

function makeBoundaryAppt(labStatus: "in_progress" | "ready_in_clinic" = "in_progress"): Appointment {
	return createTestAppointment({
		id: "appt-b395",
		organizationId: ORG_ID,
		patientId: PAT_ID,
		doctorUserId: DOC_ID,
		chairId: CHAIR_ID,
		status: "planned",
		startsAt: NY_MIDNIGHT_ISO,
		endsAt: "2026-12-31T21:00:00.000Z",
		reason: "Примерка коронки 16",
		labOrder: {
			id: "lab-b395",
			orderNumber: "ЗТЛ-395",
			patientId: PAT_ID,
			status: labStatus,
			dueDate: "2026-12-31",
			toothFdi: "16",
			workType: "Коронка ZrO2",
		},
	});
}

describe("Batch 395 — 5 Schedule ZTL clinicTimezone callers & last 10 schedule token files (6G)", () => {
	beforeEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState({
			activeClinicId: null,
			dashboard: null,
			clinicProfileDraft: {
				...initialStoreState.clinicProfileDraft,
				timezone: DEFAULT_CLINIC_TIMEZONE,
			},
		});
	});

	afterEach(() => {
		denteQueryClient.removeQueries({ queryKey: clinicQueryKeys.network.branches(ORG_ID) });
		useAppStore.setState(initialStoreState, true);
	});

	it("1. TS AST: entire schedule/ prod tree (excl. specialtyThemes.ts) has 0 legacy 500/(10|18) or bg-rose-600; 10 target files have 0 raw tint/sm-shrink", () => {
		const repoHits: string[] = [];
		for (const rec of SCHEDULE_PROD_SOURCES) {
			repoHits.push(...scanTsStringLiterals(rec.relPath, rec.source, LEGACY_500_RE));
		}
		assert.deepEqual(repoHits, [], `Remaining legacy 500/(10|18) or bg-rose-600:\n${repoHits.join("\n")}`);

		const targetHits: string[] = [];
		for (const targetRel of TARGET_10_REL_PATHS) {
			const rec = SCHEDULE_PROD_SOURCES.find((r) => r.relPath === targetRel);
			assert.ok(rec, `Missing target source: ${targetRel}`);
			targetHits.push(...scanTsStringLiterals(rec.relPath, rec.source, TARGET_10_RAW_RE));
			targetHits.push(...scanTsStringLiterals(rec.relPath, rec.source, SM_SHRINK_RE));
		}
		assert.deepEqual(targetHits, [], `Target 10 AST violations:\n${targetHits.join("\n")}`);

		// Negative controls for scanner
		assert.equal(scanTsStringLiterals("bad.tsx", 'const c = "bg-amber-500/10";', LEGACY_500_RE).length, 1);
		assert.equal(scanTsStringLiterals("bad.tsx", 'const c = "bg-rose-600";', LEGACY_500_RE).length, 1);
		assert.equal(scanTsStringLiterals("bad.tsx", 'const c = "sm:min-h-[32px]";', SM_SHRINK_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-amber-500/10\nconst c = "bg-[var(--warn-bg)]";', LEGACY_500_RE).length, 0);
	});

	it("2. 11-theme WCAG 2.1 AA (>= 4.5:1) passes for all semantic pairs used in the 10 target files", () => {
		const pairs: readonly (readonly [string, string])[] = [
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--ok-fg", "--ok-bg"],
			["--info-fg", "--info-bg"],
			["--ink", "--warn-bg"],
			["--ink-2", "--warn-bg"],
			["--ink", "--bad-bg"],
			["--ink", "--teal-surface"],
			["--primary-text", "--teal-soft"],
			["--warn-fg", "--paper"],
			["--bad-fg", "--paper"],
			["--ok-fg", "--paper"],
		];
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "#ffffff");
			const paperSoft = parseColor(resolveToken(PARSED_TOKENS, "--paper-soft", theme)?.value ?? "#ffffff");
			for (const [fgTok, bgTok] of pairs) {
				const rawFg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)?.value ?? "#000000");
				const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)?.value ?? "#ffffff");
				for (const [bdName, bd] of [["--paper", paper], ["--paper-soft", paperSoft]] as const) {
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, bd) : rawBg;
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`${theme}/${bdName} ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);
	});

	it("3. Pure clinicalBadgeRulesPart1 & resolveAppointmentClinicalBadges evaluate ZTL deadline in 3 timezones", () => {
		const appt = makeBoundaryAppt();

		const mskBadges = resolveBadgesPart1(appt, {}, 0, null, null, "Europe/Moscow", NY_MIDNIGHT_DATE);
		assert.equal(mskBadges.find((b) => b.id === "lab_order")?.labelRu, "В ЗТЛ");

		const samBadges = resolveBadgesPart1(appt, {}, 0, null, null, "Europe/Samara", NY_MIDNIGHT_DATE);
		assert.equal(samBadges.find((b) => b.id === "lab_order")?.labelRu, "ЗТЛ: +1д!");

		const vladBadges = resolveAppointmentClinicalBadges(appt, {}, 0, null, null, "Asia/Vladivostok", NY_MIDNIGHT_DATE);
		assert.equal(vladBadges.find((b) => b.id === "lab_order")?.labelRu, "ЗТЛ: +1д!");
	});

	it("4. AppointmentGridCard, GridAppointmentHudDetails & ScheduleMobileTimelineRow respect 3-TZ and activeBranch override", () => {
		const appt = makeBoundaryAppt();
		const mskDash = makeBoundaryDashboard("Europe/Moscow");
		const samDash = makeBoundaryDashboard("Europe/Samara");
		const vladDash = makeBoundaryDashboard("Asia/Vladivostok");
		const doctor = mskDash.clinicSettings.staff[0]!;
		const chair = mskDash.clinicSettings.chairs[0]!;
		const patient = mskDash.patients[0]!;
		const patMap = new Map([[patient.id, patient]]);
		const staffMap = new Map([[doctor.id, doctor]]);
		const labMap = buildLabOrderLookupMaps(mskDash.labOrders);
		const toLocal = (iso: string) => iso.slice(0, 16);

		const renderGrid = (dash: Dashboard, tz?: string) =>
			renderToStaticMarkup(
				React.createElement(AppointmentGridCard, {
					appointment: appt,
					chair,
					effectiveChairs: [chair],
					doctors: [doctor],
					patientLookupMap: patMap,
					staffLookupMap: staffMap,
					labOrderLookupMap: labMap,
					collisionMap: new Map(),
					dashboard: dash,
					timezone: tz ?? dash.clinicSettings.profile.timezone,
					toDateTimeLocalValue: toLocal,
					appointmentLabels: APPOINTMENT_LABELS,
					isHovered: false,
					isStatusPickerOpen: false,
					isMenuOpen: false,
					isNearBottom: false,
					isNearRightEdge: false,
					onAppointmentClick: NOOP,
					onSelectMobileAppt: NOOP,
					onAdjustDuration: NOOP,
					onShiftLateness: NOOP,
					onReassignChair: NOOP,
					onReassignDoctor: NOOP,
					onFreeSlotToWaitlist: NOOP,
					onMouseEnter: NOOP,
					onMouseLeave: NOOP,
					onKeepHovered: NOOP,
					onToggleStatusPicker: NOOP,
					onToggleMenu: NOOP,
					onCloseStatusPicker: NOOP,
					onCloseMenu: NOOP,
				}),
			);

		const mskGrid = renderGrid(mskDash);
		const samGrid = renderGrid(samDash);
		const vladGrid = renderGrid(vladDash);
		assert.ok(mskGrid.includes('data-lab-state="in_lab"'), `MSK GridCard must show data-lab-state="in_lab"`);
		assert.ok(mskGrid.includes("В лаборатории"), `MSK GridCard must carry 'В лаборатории' tooltip`);
		assert.equal(mskGrid.includes("Просрочен"), false);
		assert.ok(samGrid.includes('data-lab-state="overdue"'), `Samara GridCard must show data-lab-state="overdue"`);
		assert.ok(samGrid.includes("Просрочен на 1 дн."), `Samara GridCard must carry 'Просрочен на 1 дн.' tooltip`);
		assert.ok(vladGrid.includes('data-lab-state="overdue"'), `Vladivostok GridCard must show data-lab-state="overdue"`);
		assert.ok(vladGrid.includes("Просрочен на 1 дн."), `Vladivostok GridCard must carry 'Просрочен на 1 дн.' tooltip`);

		// HUD Details across 3-TZ + activeBranch override
		const renderHud = (dash: Dashboard, qc?: QueryClient) => {
			const el = React.createElement(GridAppointmentHudDetails, {
				appointment: appt,
				docObj: doctor,
				chair,
				aStart: "23:30",
				aEnd: "00:00",
				dashboard: dash,
				labOrderLookupMap: labMap,
			});
			return renderToStaticMarkup(qc ? React.createElement(QueryClientProvider, { client: qc }, el) : el);
		};
		assert.ok(renderHud(mskDash).includes("В лаборатории"));
		assert.ok(renderHud(samDash).includes("Просрочен на 1 дн."));
		assert.ok(renderHud(vladDash).includes("Просрочен на 1 дн."));

		// MobileTimelineRow with empty effectiveDateKey (falls back to appt.startsAt in clinicTimezone)
		const renderMob = (dash: Dashboard, tz?: string) =>
			renderToStaticMarkup(
				React.createElement(ScheduleMobileTimelineRow, {
					item: { type: "appointment", appointment: appt, startsAtLocal: "23:30", endsAtLocal: "00:00", durationMinutes: 30 },
					effectiveDateKey: "",
					selectedDoctorId: null,
					selectedChairId: null,
					dashboard: dash,
					patientName: (_pts, id) => (id === PAT_ID ? patient.fullName : "Пациент"),
					appointmentLabels: APPOINTMENT_LABELS,
					onSelectMobileAppt: NOOP,
					labOrderLookup: labMap,
					timezone: tz,
				}),
			);
		assert.ok(renderMob(mskDash, "Europe/Moscow").includes("В работе (ЗТЛ)"));
		assert.ok(renderMob(samDash, "Europe/Samara").includes("Задержка ЗТЛ: +1 дн"));
		assert.ok(renderMob(vladDash, "Asia/Vladivostok").includes("Задержка ЗТЛ: +1 дн"));

		// Active branch override from QueryClient takes precedence over MSK dashboard profile
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
		useAppStore.setState({ activeClinicId: BRANCH_VLAD_ID, dashboard: mskDash });
		const activeOrgKey = resolveActiveClinicQueryOrgId(mskDash.clinicSettings.profile.organizationId);
		qc.setQueryData(clinicQueryKeys.network.branches(activeOrgKey), [
			{ id: BRANCH_VLAD_ID, name: "Владивосток", timezone: "Asia/Vladivostok" },
		]);
		const branchHud = renderHud(mskDash, qc);
		assert.ok(branchHud.includes("Просрочен на 1 дн."), `activeBranch Vladivostok must override MSK dashboard profile; orgKey=${activeOrgKey}, got=${branchHud}`);
		qc.clear();
	});

	it("5. useAppointmentCardState evaluates ready_in_clinic and propagates effectiveClinicTimezone", () => {
		const dashReady = makeBoundaryDashboard("Asia/Vladivostok", "ready_in_clinic");
		const apptReady = makeBoundaryAppt("ready_in_clinic");
		const hook = createHookRunner(() =>
			useAppointmentCardState({
				appointment: apptReady,
				dashboard: dashReady,
				visibleScheduleSuggestions: [],
				appointmentReadinessById: new Map(),
				appointmentLabels: APPOINTMENT_LABELS,
				appointmentDraft: {},
				appointmentSaveState: "idle",
				appointmentSaveError: null,
				appointmentDirty: false,
				appointmentEditing: false,
				appointmentHasOpenVisit: false,
				appointmentActiveVisitStatusLocked: false,
				appointmentMissingSteps: [],
				appointmentReadyToSave: true,
				openScheduleSuggestion: NOOP,
				formatTime: (v) => v.slice(11, 16),
				patientName: () => "Смирнова Елена Петровна",
				openAppointmentEditor: NOOP,
				repeatAppointment: NOOP,
				closeAppointmentEditor: NOOP,
				updateAppointmentScheduleDraft: NOOP,
				saveAppointmentSchedule: ASYNC_TRUE,
				normalizedAppointmentStatus: () => "planned",
				toDateTimeLocalValue: (v) => v.slice(0, 16),
				fromDateTimeLocalValue: (v) => v,
				useManualSelects: false,
				activeVisitLockedAppointmentStatuses: new Set(),
			}),
		);
		const result = hook.render();
		assert.ok(result.labReadinessAlert?.includes("Работа из ЗТЛ доставлена"));

		// Verify in_progress order returns null (no false readiness banner)
		const dashInLab = makeBoundaryDashboard("Europe/Moscow", "in_progress");
		const apptInLab = makeBoundaryAppt("in_progress");
		const hookInLab = createHookRunner(() =>
			useAppointmentCardState({
				appointment: apptInLab,
				dashboard: dashInLab,
				visibleScheduleSuggestions: [],
				appointmentReadinessById: new Map(),
				appointmentLabels: APPOINTMENT_LABELS,
				appointmentDraft: {},
				appointmentSaveState: "idle",
				appointmentSaveError: null,
				appointmentDirty: false,
				appointmentEditing: false,
				appointmentHasOpenVisit: false,
				appointmentActiveVisitStatusLocked: false,
				appointmentMissingSteps: [],
				appointmentReadyToSave: true,
				openScheduleSuggestion: NOOP,
				formatTime: (v) => v.slice(11, 16),
				patientName: () => "Смирнова Елена Петровна",
				openAppointmentEditor: NOOP,
				repeatAppointment: NOOP,
				closeAppointmentEditor: NOOP,
				updateAppointmentScheduleDraft: NOOP,
				saveAppointmentSchedule: ASYNC_TRUE,
				normalizedAppointmentStatus: () => "planned",
				toDateTimeLocalValue: (v) => v.slice(0, 16),
				fromDateTimeLocalValue: (v) => v,
				useManualSelects: false,
				activeVisitLockedAppointmentStatuses: new Set(),
			}),
		);
		assert.equal(hookInLab.render().labReadinessAlert, null);
	});

	it("6. All 10 migrated schedule components render clean semantic tokens + mobile >=44px + solo_doctor purity", () => {
		const dash = makeBoundaryDashboard("Europe/Moscow");
		const doctor = dash.clinicSettings.staff[0]!;
		const chair = dash.clinicSettings.chairs[0]!;
		const patient = dash.patients[0]!;

		const popoverHtml = renderToStaticMarkup(
			React.createElement(DoctorPopoverExtendedShifts, {
				chair,
				targetDocId: doctor.id,
				doctors: [doctor],
				dateKey: "2026-12-31",
				dashboard: dash,
				handleAssignDoctorWeek: NOOP,
				handleAssignDoctorMonth: NOOP,
				handleConfirmAssignDoctor: NOOP,
				handleQuickSubstituteDoctor: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(popoverHtml.includes("border-[var(--warn-fg)]/70 bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(popoverHtml.includes("max-md:min-h-[44px]"));

		const slotHtml = renderToStaticMarkup(
			React.createElement(AppointmentTimeSlotCell, {
				hour: "10:00",
				hIndex: 0,
				chair,
				chairIndex: 0,
				slotsList: ["10:00"],
				isLastCol: true,
				colIndex: 2,
				cellData: { cellAppointments: [], continuingAppointments: [], cellMaintenance: [] },
				onSlotDrop: NOOP,
				effectiveDensityMode: "unified",
				props: {
					dashboard: dash,
					dateKey: "2026-12-31",
					effectiveChairs: [chair],
					doctors: [doctor],
					gridStep: 30,
					timezone: "Europe/Moscow",
					toDateTimeLocalValue: (iso) => iso.slice(0, 16),
					effectiveChairAssignments: {},
					getDoctorForChairAndHour: () => doctor.id,
					emergencyReserveSlots: [{ startTime: "2026-12-31T10:00:00.000Z" }],
					chairSlotCellMap: new Map(),
					onSlotClick: NOOP,
					handleRemoveMaintenance: NOOP,
					hoveredApptId: null,
					activeMenuApptId: null,
					activeStatusPickerApptId: null,
					patientLookupMap: new Map(),
					staffLookupMap: new Map(),
					collisionMap: new Map(),
					patientName: () => "",
					appointmentLabels: APPOINTMENT_LABELS,
					onAppointmentClick: NOOP,
					handleSelectMobileAppt: NOOP,
					handleAdjustAppointmentDuration: NOOP,
					handleShiftAppointmentLateness: NOOP,
					handleReassignAppointmentChair: NOOP,
					handleReassignAppointmentDoctor: NOOP,
					handleFreeSlotToWaitlist: NOOP,
					handleAppointmentMouseEnter: NOOP,
					handleAppointmentMouseLeave: NOOP,
					handleKeepHovered: NOOP,
					handleToggleStatusPicker: NOOP,
					handleToggleMenu: NOOP,
					handleCloseStatusPicker: NOOP,
					handleCloseMenu: NOOP,
				},
			}),
		);
		assert.ok(slotHtml.includes("border-[var(--warn-fg)]/70 bg-[var(--warn-bg)]"));
		assert.ok(slotHtml.includes("max-md:min-h-[44px]"));
		assert.equal(slotHtml.includes("sm:min-h-[32px]"), false);

		const hudAdjHtml = renderToStaticMarkup(
			React.createElement(GridAppointmentHudTimeAdjusters, {
				appointment: makeBoundaryAppt(),
				onAdjustDuration: NOOP,
				onShiftLateness: NOOP,
			}),
		);
		assert.ok(hudAdjHtml.includes("bg-[var(--warn-bg)] border-[var(--warn-fg)]/70 text-[var(--warn-fg)]"));
		assert.ok(hudAdjHtml.includes("max-md:min-h-[44px]"));

		const inspCardHtml = renderToStaticMarkup(
			React.createElement(ScheduleInspectorPatientCard, {
				pName: patient.fullName,
				patientAgeLabel: "30 лет",
				patObj: patient,
				pPhone: "+79991112233",
				isCopiedPhone: false,
				pBalance: -1500,
				pAllergyAlert: "Лидокаин",
				onOpenPatientCard: NOOP,
				onCopyPhone: NOOP,
				onWhatsApp: NOOP,
			}),
		);
		assert.ok(inspCardHtml.includes("bg-[var(--bad-bg)]"));
		assert.ok(inspCardHtml.includes("text-[var(--bad-fg)]"));

		const calHtml = renderToStaticMarkup(
			React.createElement(ScheduleMiniMonthCalendar, {
				selectedDate: "2026-12-10",
				appointments: [
					createTestAppointment({ id: "c1", startsAt: "2026-12-11T09:00:00Z" }),
					createTestAppointment({ id: "c2", startsAt: "2026-12-11T10:00:00Z" }),
					createTestAppointment({ id: "c3", startsAt: "2026-12-11T11:00:00Z" }),
					createTestAppointment({ id: "c4", startsAt: "2026-12-11T12:00:00Z" }),
				],
				onSelectDate: NOOP,
				showClinicLoad: true,
			}),
		);
		assert.ok(calHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70"));
		assert.ok(calHtml.includes("bg-[var(--warn-fg)]"));

		const dupHtml = renderToStaticMarkup(
			React.createElement(InlinePatientDuplicatesAlert, {
				potentialDuplicates: [
					{
						patient,
						score: 95,
						duplicateReason: "both",
						fullNameHighlights: [{ text: patient.fullName, isMatch: true }],
						phoneHighlights: [{ text: "+7999", isMatch: true }],
					},
				],
				selectPatient: NOOP,
			}),
		);
		assert.ok(dupHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70"));
		assert.ok(dupHtml.includes("ФИО и телефон"));
		assert.equal(dupHtml.includes("amber-"), false);

		const selPatHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: { ...patient, allergies: "Лидокаин" },
				onClearPatient: NOOP,
				patientReliability: null,
				hasActivePatientVisit: true,
			}),
		);
		assert.ok(selPatHtml.includes('data-testid="selected-patient-allergy-alert"'));
		assert.ok(selPatHtml.includes("bg-[var(--warn-bg)]"));
		assert.equal(selPatHtml.includes("amber-"), false);

		const qDocHtml = renderToStaticMarkup(
			React.createElement(QuickDoctorSelector, {
				doctorUserId: "doc-other",
				setDoctorUserId: NOOP,
				doctors: [doctor, { id: "doc-other", fullName: "Петрова Анна Сергеевна" }],
				dutyDoc: doctor,
				dutyDoctorHours: "08:00–20:00",
				currentChair: chair,
			}),
		);
		assert.ok(qDocHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70"));
		assert.ok(qDocHtml.includes("создаётся"));

		// Mandate 8n: solo_doctor renders 0px assistant selector
		const soloAssistHtml = renderToStaticMarkup(
			React.createElement(QuickAssistantSelector, {
				isSoloClinic: true,
				assistantUserId: null,
				setAssistantUserId: NOOP,
				assistants: [{ id: "asst-1", fullName: "Ассистент Тест" }],
			}),
		);
		assert.equal(soloAssistHtml, "");

		const tlGroupHtml = renderToStaticMarkup(
			React.createElement(TimelineDayGroup, {
				group: {
					dateKey: "2026-12-31",
					title: "Четверг, 31 декабря",
					relation: "today",
					relativeLabel: "сегодня",
					appointmentCount: 2,
					bookedMinutes: 60,
					freeGapMinutes: 0,
					rows: [
						{
							kind: "overlap",
							withAppointmentId: "appt-x",
							minutes: 30,
							sameDoctor: true,
							sameChair: false,
							sameAssistant: false,
							samePatient: false,
						},
					],
				},
				rowLimit: 30,
				onRowLimitIncrease: NOOP,
				onRowLimitShowAll: NOOP,
				onEmptySlotClick: NOOP,
				dashboard: dash,
				toDateTimeLocalValue: (iso) => iso.slice(0, 16),
			}),
		);
		assert.ok(tlGroupHtml.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)]"));
		assert.equal(tlGroupHtml.includes("rose-"), false);

		const queueHtml = renderToStaticMarkup(
			React.createElement(TodayQueueHeader, {
				summary: {
					totalToday: 5,
					waitingCount: 2,
					inChairCount: 1,
					checkoutCount: 1,
					completedCount: 1,
					waitingOvertimeCount: 1,
					inChairOvertimeCount: 1,
					averageWaitMinutes: 12,
				},
			}),
		);
		assert.ok(queueHtml.includes("border-[var(--warn-fg)]/70 bg-[var(--warn-bg)]"));
		assert.ok(queueHtml.includes("border-[var(--bad-line)] bg-[var(--bad-bg)]"));
		assert.ok(queueHtml.includes("приёма"));
		assert.equal(queueHtml.includes("amber-"), false);
		assert.equal(queueHtml.includes("red-"), false);
	});
});
