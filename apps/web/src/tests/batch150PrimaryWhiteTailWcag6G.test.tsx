/**
 * batch150PrimaryWhiteTailWcag6G.test.tsx
 *
 * Verifies Batch150 migration of the remaining `bg-[var(--primary|teal)] text-white` tail:
 * 1. PostCSS AST + WCAG 2.1 AA across :root, all 11 clinical themes + OLED, darkroom stylesheets
 *    (mobileRadiology.css & rvgDarkTheme.css), and staffMessengerContainer.css.
 * 2. Honest negative contrast proofs (#fff on #0d9488 fails, #fff on --teal fails in ocean/emerald/cyber_xray,
 *    synthetic light --primary fails with #fff, dark:text-[#2dd4bf] diverges from --primary-text).
 * 3. Live SSR of every migrated component + config builder + BUTTON_CLASSES.pillActive + StaffPinPadInput
 *    confirming semantic --primary-fg / --on-teal / --teal-text tokens and zero hardcoded text-white on
 *    --primary / --teal fills.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffPinPadInput } from "../components/auth/staffPinPad/StaffPinPadInput";
import { StaffChatSidebar } from "../components/communications/staffMessenger/StaffChatSidebar";
import { DiagnosticDrawerNetworkTab } from "../components/diagnostics/diagnosticDrawer/DiagnosticDrawerNetworkTab";
import { CbctNerveTracingHud } from "../components/radiology/CbctNerveTracingHud";
import { createTestAppointment } from "../components/schedule/__tests__/scheduleTestFixtures";
import { AppointmentCardWaitlistRecovery } from "../components/schedule/appointmentCardModules/AppointmentCardWaitlistRecovery";
import { buildQuickActionDefs } from "../components/schedule/appointmentQuickActions/quickActionConfig";
import { APPOINTMENT_STATUS_CONFIG } from "../components/schedule/appointmentStatusConfig";
import { DoctorChairScheduleGrid } from "../components/schedule/doctorChairSchedule/DoctorChairScheduleGrid";
import { DoctorChairShiftSelector } from "../components/schedule/doctorChairSchedule/DoctorChairShiftSelector";
import { ScheduleCurrentTimeIndicator } from "../components/schedule/grid/ScheduleCurrentTimeIndicator";
import { ScheduleMobileSheetHeader } from "../components/schedule/grid/scheduleMobileSheet/ScheduleMobileSheetHeader";
import { GridAppointmentStatusSubmenu } from "../components/schedule/gridAppointmentMenu/GridAppointmentStatusSubmenu";
import { ScheduleMiniMonthCalendar } from "../components/schedule/inspector/ScheduleMiniMonthCalendar";
import { ScheduleMobileWeekStrip } from "../components/schedule/mobile/ScheduleMobileWeekStrip";
import { SelectedServicesSummaryCard } from "../components/schedule/quickBookingService/SelectedServicesSummaryCard";
import { ScheduleOptionsMenu } from "../components/schedule/toolbarModules/ScheduleOptionsMenu";
import { WaitlistSlotBanner } from "../components/schedule/waitlist/modules/WaitlistSlotBanner";
import { AccessSecurityHero } from "../components/settings/access/AccessSecurityHero";
import { DoctorQuickProtocolsCard } from "../components/settings/doctorClinical/DoctorQuickProtocolsCard";
import { DoctorStandardsSignatureSection } from "../components/settings/doctorClinical/DoctorStandardsSignatureSection";
import { AVAILABLE_QUICK_PROTOCOLS } from "../components/settings/doctorClinicalConstants/quickProtocolConstants";
import { THEME_OPTIONS } from "../components/settings/doctorClinicalConstants/themeConstants";
import { RoleSelectorSegmentedBar } from "../components/settings/roleMatrix/RoleSelectorSegmentedBar";
import { PrimaryIntakePackageBanner } from "../documentsView/templateGridModules/PrimaryIntakePackageBanner";
import { BUTTON_CLASSES } from "../lib/buttonTokens";
import { PublicWarrantyVerificationPage } from "../pages/PublicWarrantyVerificationPage";
import { useDoctorPreferencesStore } from "../store/doctorPreferencesStore";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const MOBILE_RADIOLOGY_CSS = readFileSync(
	path.join(WEB_SRC, "components/radiology/mobileRadiology.css"),
	"utf8",
);
const RVG_DARK_THEME_CSS = readFileSync(
	path.join(WEB_SRC, "components/radiology/rvgStyles/rvgDarkTheme.css"),
	"utf8",
);
const STAFF_MESSENGER_CSS = readFileSync(
	path.join(WEB_SRC, "components/communications/styles/staffMessenger/staffMessengerContainer.css"),
	"utf8",
);

const ALL_THEMES = [
	null,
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

const BG_PRIMARY_WHITE_RE =
	/(?:bg-\[var\(--(?:primary|primary-strong|primary-hover|teal|teal-dark|teal-fill)(?:,[^\]]*)?\)\][^"'>]*\btext-white\b|\btext-white\b[^"'>]*bg-\[var\(--(?:primary|primary-strong|primary-hover|teal|teal-dark|teal-fill)(?:,[^\]]*)?\)\])/;
const INLINE_PRIMARY_WHITE_RE =
	/background(?:-color)?:\s*var\(--(?:primary|teal)(?:,[^)]*)?\)[^"']*color:\s*(?:#fff\b|#ffffff\b|white\b)/i;

const APPOINTMENT_LABELS = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Прибыл",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

function assertNoPrimaryWhiteLeak(label: string, html: string): void {
	assert.equal(
		BG_PRIMARY_WHITE_RE.test(html),
		false,
		`${label}: found forbidden hardcoded text-white paired with --primary/--teal`,
	);
	assert.equal(
		INLINE_PRIMARY_WHITE_RE.test(html),
		false,
		`${label}: found forbidden inline color:#ffffff paired with var(--primary/--teal)`,
	);
}

function readCustomPropsBySelectorMatch(cssSource: string, selectorNeedle: string): Record<string, string> {
	const ast = postcss.parse(cssSource);
	const props: Record<string, string> = {};
	ast.walkRules((rule) => {
		if (!rule.selector.includes(selectorNeedle)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.startsWith("--")) {
				props[decl.prop] = decl.value.trim();
			}
		});
	});
	return props;
}

function unwrapVarFallback(rawValue: string): string {
	const match = /^var\(\s*--[\w-]+\s*,\s*([^)]+)\s*\)$/.exec(rawValue.trim());
	return match?.[1]?.trim() ?? rawValue.trim();
}

describe("Batch150 — Remaining primary/teal text-white tail, buttonTokens.pillActive & StaffPinPadInput (6G)", () => {
	it("1. PostCSS AST verifies WCAG 2.1 AA across 11 themes + OLED, darkroom, and staffMessengerContainer.css", () => {
		const parsed = parseTokensCss(TOKENS_CSS);
		const failures: string[] = [];

		for (const theme of ALL_THEMES) {
			failures.push(
				...collectWcagFailures(parsed, theme, [
					["--primary-fg", "--primary"],
					["--primary-fg", "--primary-hover"],
					["--on-teal", "--teal"],
					["--on-teal", "--teal-fill"],
					["--primary-text", "--teal-soft"],
					["--primary-text", "--teal-surface"],
					["--teal-text", "--teal-soft"],
				]),
			);
		}
		assert.deepEqual(failures, [], `WCAG AA failures:\n${failures.join("\n")}`);

		// Verify staffMessengerContainer.css keeps active channel button on semantic --primary-fg
		const messengerAst = postcss.parse(STAFF_MESSENGER_CSS, { from: "staffMessengerContainer.css" });
		let activeBg = "";
		let activeFg = "";
		messengerAst.walkRules((rule) => {
			if (rule.selector.trim() !== ".staff-chat-channel-btn.active") return;
			rule.walkDecls("background-color", (decl) => {
				activeBg = decl.value.trim();
			});
			rule.walkDecls("color", (decl) => {
				activeFg = decl.value.trim();
			});
		});
		assert.equal(activeBg, "var(--primary)");
		assert.equal(activeFg, "var(--primary-fg)");

		// Verify radiology darkroom token isolation keeps >= 4.5:1 for CbctNerveTracingHud
		const mobDark = readCustomPropsBySelectorMatch(MOBILE_RADIOLOGY_CSS, 'data-radiology-darkroom="true"');
		assert.ok(mobDark["--primary"] && mobDark["--primary-fg"]);
		assert.ok(
			contrastRatio(
				parseColor(unwrapVarFallback(mobDark["--primary-fg"])),
				parseColor(unwrapVarFallback(mobDark["--primary"])),
			) >= 4.5,
		);
		const rvgDark = readCustomPropsBySelectorMatch(RVG_DARK_THEME_CSS, 'data-radiology-darkroom="true"');
		assert.ok(rvgDark["--primary"] && rvgDark["--primary-fg"]);
		assert.ok(
			contrastRatio(
				parseColor(unwrapVarFallback(rvgDark["--primary-fg"])),
				parseColor(unwrapVarFallback(rvgDark["--primary"])),
			) >= 4.5,
		);

		// Negative proofs
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5, "Legacy #0d9488 + #fff must fail AA");
		assert.ok(contrastRatio(white, parseColor("#0f766e")) >= 4.5, "Semantic #0f766e + #fff must pass AA");
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const tealTok = resolveToken(parsed, "--teal", theme);
			const onTealTok = resolveToken(parsed, "--on-teal", theme);
			assert.ok(tealTok && onTealTok);
			assert.ok(contrastRatio(white, parseColor(tealTok.value)) < 4.5);
			assert.ok(contrastRatio(parseColor(onTealTok.value), parseColor(tealTok.value)) >= 4.5);
		}
		// Synthetic light --primary overrides fail with hardcoded #ffffff
		for (const hex of ["#38bdf8", "#34d399", "#00f0ff"] as const) {
			assert.ok(contrastRatio(white, parseColor(hex)) < 4.5);
		}
		// Hardcoded dark:text-[#2dd4bf] diverges from ocean/emerald/cyber_xray --primary-text
		assert.notEqual(resolveToken(parsed, "--primary-text", "ocean")?.value.toLowerCase(), "#2dd4bf");
		assert.notEqual(resolveToken(parsed, "--primary-text", "emerald")?.value.toLowerCase(), "#2dd4bf");
		assert.notEqual(resolveToken(parsed, "--primary-text", "cyber_xray")?.value.toLowerCase(), "#2dd4bf");
	});

	it("2. Live SSR of all migrated Batch150 components, configs, buttonTokens.pillActive, and StaffPinPadInput", async () => {
		const prevPrefs = useDoctorPreferencesStore.getState().preferences;
		const prevLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const firstProto = AVAILABLE_QUICK_PROTOCOLS[0];
		const firstTheme = THEME_OPTIONS[0];
		assert.ok(firstProto && firstTheme);

		const futureIso = new Date(Date.now() + 2 * 3600_000).toISOString();
		const menuRef = React.createRef<HTMLDivElement>();

		// Seed localStorage before dynamic import so Zustand v5 SSR getInitialState() selects firstTheme.mode
		const storageMap = new Map<string, string>([["dente_theme_mode", firstTheme.mode]]);
		const mockStorage: Storage = {
			get length() {
				return storageMap.size;
			},
			clear: () => storageMap.clear(),
			getItem: (k: string) => storageMap.get(k) ?? null,
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
			removeItem: (k: string) => {
				storageMap.delete(k);
			},
			setItem: (k: string, v: string) => {
				storageMap.set(k, v);
			},
		};
		Object.defineProperty(globalThis, "localStorage", {
			value: mockStorage,
			configurable: true,
			writable: true,
		});

		try {
			const { DoctorThemeSelectorCard } = await import(
				"../components/settings/doctorClinical/DoctorThemeSelectorCard"
			);
			const { useThemeStore } = await import("../store/themeStore");
			useThemeStore.setState({ themeMode: firstTheme.mode });

			useDoctorPreferencesStore.setState({
				preferences: {
					...prevPrefs,
					quickProtocolIds: [firstProto.id],
				},
			});

			// Config builders must emit semantic --primary-fg and zero text-white
			const quickActions = buildQuickActionDefs("Тестовый Пациент");
			const primaryQuickActions = quickActions.filter((q) => q.activeClass.includes("bg-[var(--primary)]"));
			assert.equal(primaryQuickActions.length, 3);
			for (const def of primaryQuickActions) {
				assert.ok(def.activeClass.includes("text-[var(--primary-fg)]"));
				assert.equal(def.activeClass.includes("text-white"), false);
			}

			const primaryStatuses = APPOINTMENT_STATUS_CONFIG.filter((s) => s.activeClass.includes("bg-[var(--primary)]"));
			assert.equal(primaryStatuses.length, 4);
			for (const st of primaryStatuses) {
				assert.ok(st.activeClass.includes("text-[var(--primary-fg)]"));
				assert.equal(st.activeClass.includes("text-white"), false);
			}

			// BUTTON_CLASSES.pillActive must be 11-theme semantic with zero #0d9488 / #2dd4bf / text-white
			assert.ok(BUTTON_CLASSES.pillActive.includes("border-[var(--teal,#0f766e)]"));
			assert.ok(BUTTON_CLASSES.pillActive.includes("bg-[var(--teal-soft,#ccfbf1)]"));
			assert.ok(BUTTON_CLASSES.pillActive.includes("text-[var(--primary-text,#0f766e)]"));
			assert.equal(BUTTON_CLASSES.pillActive.includes("#0d9488"), false);
			assert.equal(BUTTON_CLASSES.pillActive.includes("#2dd4bf"), false);
			assert.equal(BUTTON_CLASSES.pillActive.includes("text-white"), false);

			const samples: ReadonlyArray<{
				readonly name: string;
				readonly html: string;
				readonly mustInclude: string;
				readonly mustExclude?: ReadonlyArray<string> | undefined;
			}> = [
				{
					name: "StaffChatSidebar (channel + direct active)",
					html: renderToStaticMarkup(
						React.createElement(StaffChatSidebar, {
							channels: [
								{ id: "c1", name: "Общий", slug: "general", type: "channel", isDefault: true, unreadCount: 0 },
								{ id: "d1", name: "Врач Тест", slug: "direct-1", type: "direct", isDefault: false, unreadCount: 1 },
							],
							activeChannelId: "c1",
							members: [],
							mobileView: "channels",
							onSelectChannel: () => {},
							onOpenDirectChat: () => {},
							onPlayChimeTest: () => {},
						}),
					),
					mustInclude: "!bg-[var(--primary)] !text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "StaffChatSidebar (direct active)",
					html: renderToStaticMarkup(
						React.createElement(StaffChatSidebar, {
							channels: [
								{ id: "d1", name: "Врач Тест", slug: "direct-1", type: "direct", isDefault: false, unreadCount: 0 },
							],
							activeChannelId: "d1",
							members: [],
							mobileView: "channels",
							onSelectChannel: () => {},
							onOpenDirectChat: () => {},
							onPlayChimeTest: () => {},
						}),
					),
					mustInclude: "text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "CbctNerveTracingHud (right active)",
					html: renderToStaticMarkup(
						React.createElement(CbctNerveTracingHud, {
							activeTool: "nerve",
							activeSide: "right",
							onSwitchSide: () => {},
							nervePoints: [],
							nerveTotalLengthMm: 0,
							onResetNerve: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "CbctNerveTracingHud (left active)",
					html: renderToStaticMarkup(
						React.createElement(CbctNerveTracingHud, {
							activeTool: "nerve",
							activeSide: "left",
							onSwitchSide: () => {},
							nervePoints: [],
							nerveTotalLengthMm: 0,
							onResetNerve: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "AppointmentCardWaitlistRecovery",
					html: renderToStaticMarkup(
						React.createElement(
							QueryClientProvider,
							{ client: queryClient },
							React.createElement(AppointmentCardWaitlistRecovery, {
								appointment: createTestAppointment({ status: "cancelled", startsAt: futureIso }),
								onOpenSmartRecovery: () => {},
							}),
						),
					),
					mustInclude: "hover:bg-[var(--primary)] hover:text-[var(--primary-fg)]",
					mustExclude: ["hover:text-white"],
				},
				{
					name: "DoctorChairScheduleGrid (day)",
					html: renderToStaticMarkup(
						React.createElement(DoctorChairScheduleGrid, {
							activeTab: "day",
							onSelectTab: () => {},
							selectedShiftPreset: "morning",
							rangeStartDate: "2026-12-30",
							onChangeRangeStartDate: () => {},
							rangeEndDate: "2027-01-05",
							onChangeRangeEndDate: () => {},
							rangeRotationPreset: "five_day",
							onSelectRangeRotationPreset: () => {},
						}),
					),
					mustInclude: "text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "DoctorChairScheduleGrid (range)",
					html: renderToStaticMarkup(
						React.createElement(DoctorChairScheduleGrid, {
							activeTab: "range",
							onSelectTab: () => {},
							selectedShiftPreset: "morning",
							rangeStartDate: "2026-12-30",
							onChangeRangeStartDate: () => {},
							rangeEndDate: "2027-01-05",
							onChangeRangeEndDate: () => {},
							rangeRotationPreset: "five_day",
							onSelectRangeRotationPreset: () => {},
						}),
					),
					mustInclude: "text-[var(--primary-fg)] opacity-85",
					mustExclude: ["text-white"],
				},
				{
					name: "DoctorChairShiftSelector",
					html: renderToStaticMarkup(
						React.createElement(DoctorChairShiftSelector, {
							selectedShiftPreset: "morning",
							onSelectShiftPreset: () => {},
							doctors: [{ id: "doc-1", fullName: "Тестов Врач" }],
							selectedDoctorId: "doc-1",
							onSelectDoctorId: () => {},
							selectedEveningDoctorId: "",
							onSelectEveningDoctorId: () => {},
							isInlineDoctorFormOpen: false,
							onToggleInlineDoctorForm: () => {},
							newDocName: "",
							onChangeNewDocName: () => {},
							newDocSpecialty: "therapist",
							onChangeNewDocSpecialty: () => {},
							onSubmitInlineDoctor: async () => {},
						}),
					),
					mustInclude: "text-[var(--primary-fg)] opacity-85",
					mustExclude: ["text-white"],
				},
				{
					name: "ScheduleCurrentTimeIndicator",
					html: renderToStaticMarkup(
						React.createElement(ScheduleCurrentTimeIndicator, {
							timeSlots: ["08:00", "08:30", "09:00", "09:30", "10:00"],
							gridStep: 30,
							dateKey: "2026-06-15",
							timezone: "Europe/Moscow",
							baseSlotHeightPx: 52,
							now: new Date("2026-06-15T06:50:00.000Z"),
						}),
					),
					mustInclude: "text-[var(--primary-fg)] tabular-nums",
					mustExclude: ["text-white"],
				},
				{
					name: "ScheduleMobileSheetHeader (in_treatment)",
					html: renderToStaticMarkup(
						React.createElement(ScheduleMobileSheetHeader, {
							selectedMobileAppt: createTestAppointment({ status: "in_treatment" }),
							mPatName: "Тестовый Пациент",
							mStart: "10:00",
							mEnd: "10:30",
							appointmentLabels: APPOINTMENT_LABELS,
							onClose: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white", "bg-white animate-ping"],
				},
				{
					name: "GridAppointmentStatusSubmenu",
					html: renderToStaticMarkup(
						React.createElement(GridAppointmentStatusSubmenu, {
							appointment: createTestAppointment({ status: "in_treatment" }),
							onQuickStatusChange: () => {},
							onCloseMenu: () => {},
						}),
					),
					mustInclude: "text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "ScheduleMiniMonthCalendar",
					html: renderToStaticMarkup(
						React.createElement(ScheduleMiniMonthCalendar, {
							selectedDate: "2026-12-30",
							appointments: [
								createTestAppointment({
									id: "appt-cal-1",
									startsAt: "2026-12-30T10:00:00.000Z",
									status: "planned",
								}),
							],
							onSelectDate: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)] font-bold",
					mustExclude: ["text-white", '"bg-white"'],
				},
				{
					name: "ScheduleMobileWeekStrip",
					html: renderToStaticMarkup(
						React.createElement(ScheduleMobileWeekStrip, {
							weekDays: [
								{
									dateIso: "2026-12-30",
									dayLabel: "Ср",
									dayNumber: 30,
									isToday: true,
									isSelected: true,
									hasAppointments: true,
									appointmentCount: 2,
								},
							],
							onDateChange: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "SelectedServicesSummaryCard",
					html: renderToStaticMarkup(
						React.createElement(SelectedServicesSummaryCard, {
							initialSlot: {
								chairId: "c1",
								startsAt: "2026-12-30T10:00:00.000Z",
								stageNumber: 1,
								stageTitle: "Диагностика и гигиена",
								estimatedDurationMinutes: 60,
							},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "ScheduleOptionsMenu",
					html: renderToStaticMarkup(
						React.createElement(ScheduleOptionsMenu, {
							isOpen: true,
							onToggle: () => {},
							onClose: () => {},
							menuRef,
							onQuickBooking: () => {},
							onSetDate: () => {},
							localNow: new Date("2026-12-30T10:00:00.000Z"),
							onSetStatusFilter: () => {},
							onOpenAddChair: () => {},
						}),
					),
					mustInclude: "hover:bg-[var(--primary)] hover:text-[var(--primary-fg)]",
					mustExclude: ["hover:text-white"],
				},
				{
					name: "WaitlistSlotBanner",
					html: renderToStaticMarkup(
						React.createElement(WaitlistSlotBanner, {
							targetSlot: {
								appointmentId: "appt-w-1",
								startsAt: "2026-12-30T10:00:00.000Z",
								endsAt: "2026-12-30T10:30:00.000Z",
								doctorName: "Врач Тест",
								chairName: "Кресло 1",
							},
							matchedCount: 2,
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "AccessSecurityHero",
					html: renderToStaticMarkup(React.createElement(AccessSecurityHero)),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "DoctorQuickProtocolsCard",
					html: renderToStaticMarkup(React.createElement(DoctorQuickProtocolsCard)),
					mustInclude: "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "DoctorStandardsSignatureSection",
					html: renderToStaticMarkup(React.createElement(DoctorStandardsSignatureSection)),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "DoctorThemeSelectorCard",
					html: renderToStaticMarkup(React.createElement(DoctorThemeSelectorCard)),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "RoleSelectorSegmentedBar",
					html: renderToStaticMarkup(
						React.createElement(RoleSelectorSegmentedBar, {
							selectedRole: "doctor",
							onSelectRole: () => {},
							activeCategory: "all",
							onChangeCategory: () => {},
							showAdvanced: false,
							onToggleAdvanced: () => {},
						}),
					),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["text-white"],
				},
				{
					name: "PrimaryIntakePackageBanner",
					html: renderToStaticMarkup(React.createElement(PrimaryIntakePackageBanner)),
					mustInclude: "bg-[var(--teal,#0f766e)] text-[var(--on-teal)]",
					mustExclude: ["#0d9488", "#0f172a", "#64748b", "text-white"],
				},
				{
					name: "PublicWarrantyVerificationPage",
					html: renderToStaticMarkup(React.createElement(PublicWarrantyVerificationPage)),
					mustInclude: "bg-[var(--primary)] text-[var(--primary-fg)]",
					mustExclude: ["bg-[var(--primary)] text-white"],
				},
				{
					name: "DiagnosticDrawerNetworkTab",
					html: renderToStaticMarkup(
						React.createElement(DiagnosticDrawerNetworkTab, {
							filteredNetworkLogs: [
								{
									id: "net-1",
									timestamp: "2026-12-30T10:00:00.000Z",
									method: "GET",
									url: "/api/health",
									path: "/api/health",
									statusCode: 200,
									latencyMs: 12,
									correlationId: "corr-1234567890abcdef",
									success: true,
								},
							],
							searchQuery: "",
							expandedLogIds: new Set<string>(),
							copiedCorrelationId: null,
							toggleExpandLog: () => {},
							handleCopyCorrelationId: () => {},
						}),
					),
					mustInclude: "color:var(--on-teal)",
					mustExclude: ["#ffffff"],
				},
				{
					name: "StaffPinPadInput (loading)",
					html: renderToStaticMarkup(
						React.createElement(StaffPinPadInput, {
							selectedUser: null,
							pin: "",
							loading: true,
							errorShake: false,
							errorText: null,
							listPhase: "loading",
							onKeyPress: () => {},
							onBackspace: () => {},
							onReset: () => {},
							onDemoLogin: () => {},
						}),
					),
					mustInclude: "Проверяем PIN…",
					mustExclude: ["Проверяем PIN..."],
				},
			];

			for (const sample of samples) {
				assert.equal(
					sample.html.includes(sample.mustInclude),
					true,
					`${sample.name}: missing expected "${sample.mustInclude}"`,
				);
				for (const forbidden of sample.mustExclude ?? []) {
					assert.equal(
						sample.html.includes(forbidden),
						false,
						`${sample.name}: unexpectedly emitted forbidden "${forbidden}"`,
					);
				}
				assertNoPrimaryWhiteLeak(sample.name, sample.html);
			}
		} finally {
			useDoctorPreferencesStore.setState({ preferences: prevPrefs });
			if (prevLocalStorageDescriptor) {
				Object.defineProperty(globalThis, "localStorage", prevLocalStorageDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});
});
