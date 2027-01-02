import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ROLE_REGISTRY } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OverlayLoadingFallback } from "../../../app/orchestratorModules/orchestratorShared";
import { ScheduleUnifiedToolbar } from "../ScheduleUnifiedToolbar";
import { ScheduleMobileWeekStrip } from "../mobile/ScheduleMobileWeekStrip";
import { ScheduleMobileMonthNav } from "../mobile/ScheduleMobileMonthNav";
import { AppointmentTrackGridLines } from "../grid/scheduleAppointmentTrackModules/AppointmentTrackGridLines";
import { computeSmartGridInitialScrollTop, calcBaseSlotHeightPx } from "../grid/scheduleAppointmentTrackModules/appointmentTrackUtils";
import { ScheduleGridTimeCorner } from "../grid/ScheduleGridToolbar";
import { ScheduleChairHeader } from "../grid/ScheduleChairHeader";
import { AppointmentGridCard } from "../AppointmentGridCard";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "./scheduleTestFixtures";
import { ProgressiveSetupChecklistWidget } from "../../../features/settings-onboarding/onboarding/ProgressiveSetupChecklistWidget";
import { WorkspaceTopbar } from "../../../workspaceShellModules/WorkspaceTopBar";

describe("Round 103 Schedule UI/UX Fixes (SCH-02..SCH-09)", () => {
	it("SCH-02: OverlayLoadingFallback is a non-blocking pointer-events-none floating badge", () => {
		const html = renderToStaticMarkup(<OverlayLoadingFallback />);
		assert.ok(html.includes("Открытие раздела…"), "Must announce section loading");
		assert.ok(html.includes("pointer-events-none"), "Must never block pointer events on underlying UI");
		assert.ok(!html.includes("inset-0"), "Must not cover the entire viewport");
		assert.ok(!html.includes("bg-black/40"), "Must not dim the screen behind a blocking backdrop");
		assert.ok(!html.includes("data-fullscreen-backdrop"), "Must not register as fullscreen backdrop");
		assert.ok(html.includes('role="status"'), "Must preserve polite status announcement");
	});

	it("SCH-04 & SCH-05: Primary + Запись CTA is canonical h-9 bg-[var(--primary)] text-[var(--primary-fg)] and rightmost", () => {
		const html = renderToStaticMarkup(
			<ScheduleUnifiedToolbar
				scheduleDateFilter="2026-12-21"
				todayIso="2026-12-21"
				setScheduleDateFilter={() => {}}
				stepScheduleDay={() => {}}
				onQuickBooking={() => {}}
				onOpenDoctorFreeSlots={() => {}}
				onOpenWaitlist={() => {}}
				onOpenTimeReservation={() => {}}
				waitlistCount={2}
				pendingOnlineBookingsCount={1}
			/>,
		);

		const optionsIdx = html.indexOf('data-testid="schedule-toolbar-options-btn"');
		const primaryIdx = html.indexOf('data-testid="schedule-toolbar-primary-quick-booking-btn"');
		assert.ok(optionsIdx > 0, "Опции button must render");
		assert.ok(primaryIdx > optionsIdx, "Primary + Запись must sit to the right of Опции");

		const primaryBtnStart = html.lastIndexOf("<button", primaryIdx);
		const primaryBtnEnd = html.indexOf(">", primaryIdx);
		assert.ok(
			primaryBtnStart >= 0 && primaryBtnEnd > primaryBtnStart,
			"Primary CTA <button> opening tag must be present",
		);
		const primaryBtnSlice = html.slice(primaryBtnStart, primaryBtnEnd + 1);
		assert.ok(primaryBtnSlice.includes("h-9"), "Primary CTA must be 36px (h-9)");
		assert.ok(primaryBtnSlice.includes("bg-[var(--primary)]"), "Primary CTA must use var(--primary)");
		assert.ok(primaryBtnSlice.includes("text-[var(--primary-fg)]"), "Primary CTA must use semantic --primary-fg");

		assert.ok(!html.includes('data-testid="schedule-toolbar-free-slots-btn"'));
		assert.ok(!html.includes('data-testid="schedule-toolbar-waitlist-btn"'));
		assert.ok(!html.includes('data-testid="schedule-toolbar-time-reservation-btn"'));

		assert.ok(html.includes('data-testid="schedule-options-free-slots-btn"'));
		assert.ok(html.includes('data-testid="schedule-options-waitlist-btn"'));
		assert.ok(html.includes('data-testid="schedule-options-time-reservation-btn"'));
		assert.ok(html.includes(">3<"), "Опции badge must summarize waitlist + online bookings count");
	});

	it("SCH-06: Sidebar setup checklist uses monochrome Lucide Rocket icon without cartoon emoji", () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const html = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<ProgressiveSetupChecklistWidget
					role="owner"
					variant="sidebar"
					forceVisible={true}
					initialChecklist={{
						onboardingCompleted: false,
						completionPercent: 60,
						items: [
							{ key: "k1", title: "1", completed: true, href: "settings" },
							{ key: "k2", title: "2", completed: true, href: "settings" },
							{ key: "k3", title: "3", completed: true, href: "settings" },
							{ key: "k4", title: "4", completed: false, href: "settings" },
							{ key: "k5", title: "5", completed: false, href: "settings" },
						],
					}}
				/>
			</QueryClientProvider>,
		);

		assert.ok(html.includes("Настройка: 3 из 5"), "Must render compact clinic setup progress label with right breathing room");
		assert.ok(html.includes('title="Настройка клиники: 3 из 5"'), "Must preserve full clinic setup progress tooltip");
		assert.ok(!html.includes("🚀"), "Must never render cartoon rocket emoji");
		assert.ok(html.includes("lucide-rocket"), "Must render Lucide Rocket SVG icon");
		assert.ok(html.includes("w-4 h-4 shrink-0 text-current"), "Icon must be monochrome w-4 h-4 currentColor");
	});

	it("SCH-08: ScheduleMobileWeekStrip highlights selected day with soft surface + primary numeral circle (no 2nd Primary CTA conflict)", () => {
		const html = renderToStaticMarkup(
			<ScheduleMobileWeekStrip
				onDateChange={() => {}}
				weekDays={[
					{
						dateIso: "2026-12-21",
						dayLabel: "Пн",
						dayNumber: 21,
						isSelected: true,
						isToday: true,
						hasAppointments: true,
						appointmentCount: 2,
					},
					{
						dateIso: "2026-12-22",
						dayLabel: "Вт",
						dayNumber: 22,
						isSelected: false,
						isToday: false,
						hasAppointments: false,
						appointmentCount: 0,
					},
				]}
			/>,
		);

		assert.ok(html.includes("bg-[var(--primary-soft)]"), "Selected day button must use primary-soft surface so it does not compete with sticky Primary CTA");
		assert.ok(html.includes("bg-[var(--primary)] text-[var(--primary-fg)]"), "Selected day numeral circle must keep crisp primary circle and semantic --primary-fg text");
		assert.equal(html.includes("bg-[var(--primary)] text-white"), false, "Selected day numeral circle must not hardcode text-white");
		assert.ok(!html.includes("border-black"), "Must not use harsh black border");
	});

	it("SCH-07: WorkspaceTopbar renders at canonical h-12 (48px) height aligned with sidebar logo", () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const html = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceTopbar
					clinicName="Денте"
					todayIso="2026-12-21"
					selectedWorkspaceRole="owner"
					roleFocusOrder={["owner", "doctor"]}
					staffRoleLabels={{
						owner: "Владелец",
						admin: ROLE_REGISTRY.admin.labelRu,
						head_doctor: "Главный врач",
						manager: "Управляющий",
						accountant: "Бухгалтер",
						senior_admin: "Старший администратор",
						administrator: "Администратор",
						registrar: "Регистратор",
						doctor: "Врач",
						senior_nurse: "Старшая медсестра",
						assistant: "Ассистент",
						curator: "Куратор",
						call_center_operator: "Оператор колл-центра",
						marketer: "Маркетолог",
						dental_technician: "Зубной техник",
					}}
					showAdministrationTopActions={true}
					showDoctorVisitShortcut={false}
					onGoToDictation={() => {}}
					onGoToSchedule={() => {}}
					onGoToVisit={() => {}}
					onReopenOnboarding={() => {}}
					onRoleChange={() => {}}
				/>
			</QueryClientProvider>,
		);

		assert.ok(html.includes("topbar h-12 min-h-[48px] max-h-[48px]"), "TopBar must align at 48px height");
	});

	it("SCH-09: AppointmentTrackGridLines renders crisp 08:00 label with top breathing room and high-contrast ink tokens", () => {
		const minimalDashboard: Parameters<typeof AppointmentTrackGridLines>[0]["props"]["dashboard"] = {
			patients: [],
			appointments: [],
			clinicSettings: {
				chairs: [],
				staff: [],
				profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
			},
		};
		const html = renderToStaticMarkup(
			<AppointmentTrackGridLines
				props={{
					timeSlots: ["08:00", "08:30", "09:00"],
					gridStep: 30,
					effectiveChairs: [{ id: "c1", name: "Кресло 1" }, { id: "c2", name: "Кресло 2" }],
					dateKey: "2026-12-21",
					chairSlotCellMap: new Map(),
					EMPTY_SLOT_CELL_DATA: {
						cellAppointments: [],
						continuingAppointments: [],
						cellMaintenance: [],
					},
					patientName: () => "Пациент",
					dashboard: minimalDashboard,
					handleRemoveMaintenance: () => {},
					doctors: [],
					patientLookupMap: new Map(),
					staffLookupMap: new Map(),
					labOrderLookupMap: new Map(),
					collisionMap: new Map(),
					timezone: "Europe/Moscow",
					toDateTimeLocalValue: (iso) => iso,
					appointmentLabels: {
						planned: "Запланирован",
						confirmed: "Подтверждён",
						arrived: "Прибыл",
						in_treatment: "В кресле",
						completed: "Завершён",
						cancelled: "Отменён",
						no_show: "Не явился",
					},
					hoveredApptId: null,
					activeStatusPickerApptId: null,
					activeMenuApptId: null,
					onAppointmentClick: () => {},
					handleSelectMobileAppt: () => {},
					handleAdjustAppointmentDuration: () => {},
					handleShiftAppointmentLateness: () => {},
					handleReassignAppointmentChair: () => {},
					handleReassignAppointmentDoctor: () => {},
					handleFreeSlotToWaitlist: () => {},
					handleAppointmentMouseEnter: () => {},
					handleAppointmentMouseLeave: () => {},
					handleKeepHovered: () => {},
					handleToggleStatusPicker: () => {},
					handleToggleMenu: () => {},
					handleCloseStatusPicker: () => {},
					handleCloseMenu: () => {},
					appointments: [],
					getDoctorForChairAndHour: () => null,
					selectedDoctorId: null,
					effectiveChairAssignments: {},
					effectiveMaintenanceBlocks: [],
					emergencyReserveSlots: [],
				}}
				controller={{
					canSplitShift: false,
					morningSlots: [],
					eveningSlots: [],
					baseSlotHeightPx: 82,
					effectiveDensityMode: "normal",
					handleSlotDrop: () => {},
				}}
			/>,
		);

		assert.ok(html.includes("pt-2"), "Top 08:00 label must have pt-2 breathing room below sticky chair header");
		assert.ok(html.includes('data-slot-index="0"'), "Top 08:00 cell must carry data-slot-index=0 so scroll-clipper never hides 08:00");
		assert.ok(html.includes('data-testid="schedule-time-label-0800"'), "Top 08:00 time label testid must be present");
		assert.ok(html.includes(">08:00<"), "Top 08:00 label text must render visibly");
		assert.ok(!html.includes("text-[var(--ink)]/75"), "Whole-hour labels must not be dimmed with /75 opacity");
		assert.ok(!html.includes("text-[var(--muted)]/85"), "Half-hour labels must not be dimmed with /85 opacity");
		assert.ok(html.includes("text-[var(--ink)]"), "Whole-hour labels must use full-contrast var(--ink)");
		assert.ok(html.includes("text-[var(--ink-muted)]"), "Half-hour labels must use var(--ink-muted)");
	});

	it("SCH-10: Chair header renders daily occupancy badge & progress bar without duplicating shift hours", () => {
		const chairDashboard = createTestDashboard({
			patients: [],
			appointments: [],
			clinicSettings: {
				chairs: [createTestChair({ id: "c1", name: "Кабинет 1 (Терапия)", active: true })],
				staff: [createTestStaffMember({ id: "d1", fullName: "Орлов Алексей Викторович", role: "doctor", active: true })],
				profile: { mode: "clinic", timezone: "Europe/Moscow" },
			},
		});

		const html = renderToStaticMarkup(
			<ScheduleChairHeader
				chair={{ id: "c1", name: "Кабинет 1 (Терапия)", color: "#8b5cf6" }}
				chairIndex={0}
				dailyTally={{
					chairs: [{ chairId: "c1", appointmentsCount: 3, occupancyPercent: 62 }],
				}}
				effectiveChairAssignments={{
					c1: {
						chairId: "c1",
						doctorId: "d1",
						doctorName: "Орлов Алексей Викторович",
						shiftPreset: "full",
						shiftHours: "08:00–20:00",
					},
				}}
				doctors={[{ id: "d1", fullName: "Орлов Алексей Викторович", role: "doctor" }]}
				suggestedDoctor={null}
				isSoloDoctor={false}
				dateKey="2026-12-21"
				dashboard={chairDashboard}
				isToday={true}
				currentHour={10}
				activeHeaderDoctorPopoverChairId={null}
				setActiveHeaderDoctorPopoverChairId={() => {}}
				openAssignModal={() => {}}
				handleConfirmAssignDoctor={() => {}}
				handleUnassignDoctor={() => {}}
				handleAssignDoctorWeek={() => {}}
				handleAssignDoctorMonth={() => {}}
				handleQuickSubstituteDoctor={() => {}}
				handleBindDoctorToChair={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="chair-load-badge-c1"'), "Chair header must display load badge");
		assert.ok(html.includes("3 записи · загрузка 62%"), "Chair load badge must render count and occupancy percent");
		assert.equal(html.includes("h-[2px]"), false, "Chair header must omit orphaned stub occupancy bar (waveA_r6)");
		assert.ok(html.includes("08:00–20:00"), "Shift hours must remain visible in compact selector");
	});

	it("SCH-11: AppointmentGridCard adapts 15m/30m/60m density and shows quiet allergy & debt badges only when present", () => {
		const patientWithRisk = createTestPatient({
			id: "pat-risk",
			fullName: "Смирнова Елена Викторовна",
			allergies: "Лидокаин",
			balanceRub: -4500,
		});
		const patientClean = createTestPatient({
			id: "pat-clean",
			fullName: "Петров Андрей Николаевич",
			balanceRub: 0,
		});
		const doctor = createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей Викторович", role: "doctor" });
		const chair = createTestChair({ id: "c1", name: "Кабинет 1" });
		const baseDashboard = createTestDashboard({
			patients: [patientWithRisk, patientClean],
			appointments: [],
			clinicSettings: {
				chairs: [chair],
				staff: [doctor],
				profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
			},
		});

		const toLocal = (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);
		const commonProps = {
			gridStep: 30 as const,
			baseSlotHeightPx: 82,
			chair,
			effectiveChairs: [chair],
			doctors: [doctor],
			patientLookupMap: new Map([
				[patientWithRisk.id, patientWithRisk],
				[patientClean.id, patientClean],
			]),
			staffLookupMap: new Map([[doctor.id, doctor]]),
			collisionMap: new Map(),
			dashboard: baseDashboard,
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: toLocal,
			appointmentLabels: {
				planned: "Запланирован",
				confirmed: "Подтверждён",
				arrived: "В холле",
				in_treatment: "В кресле",
				completed: "Завершён",
				cancelled: "Отменён",
				no_show: "Не явился",
			},
			isHovered: false,
			isStatusPickerOpen: false,
			isMenuOpen: false,
			isNearBottom: false,
			isNearRightEdge: false,
			onAppointmentClick: () => {},
			onSelectMobileAppt: () => {},
			onQuickStatusChange: () => {},
			onAdjustDuration: () => {},
			onShiftLateness: () => {},
			onReassignChair: () => {},
			onReassignDoctor: () => {},
			onFreeSlotToWaitlist: () => {},
			onMouseEnter: () => {},
			onMouseLeave: () => {},
			onKeepHovered: () => {},
			onToggleStatusPicker: () => {},
			onToggleMenu: () => {},
			onCloseStatusPicker: () => {},
			onCloseMenu: () => {},
		};

		const html60 = renderToStaticMarkup(
			<AppointmentGridCard
				{...commonProps}
				exactCardHeightPx={160}
				appointment={createTestAppointment({
					id: "a-60",
					patientId: "pat-risk",
					doctorUserId: "doc-1",
					chairId: "c1",
					startsAt: "2026-12-21T06:00:00.000Z",
					endsAt: "2026-12-21T07:00:00.000Z",
					status: "in_treatment",
					reason: "Лечение кариеса 36 зуба",
				})}
			/>,
		);
		assert.ok(html60.includes('data-testid="appointment-allergy-badge-a-60"'), "Allergy signal must show when present");
		assert.ok(html60.includes('data-testid="appointment-debt-badge-a-60"'), "Debt signal must show when balance < 0");
		assert.ok(/\d{2}:\d{2}–\d{2}:\d{2}/.test(html60), "60m card shows full time range in header");
		assert.equal(html60.includes("60 мин"), false, "60m card omits redundant duration when header shows time range and procedure is present");
		assert.ok(html60.includes("bg-[var(--teal-surface)]"), "In-chair status must apply subtle semantic teal surface tint");
		assert.equal(html60.includes("bg-teal-50/65"), false, "In-chair status must not use raw bg-teal-50/65");

		const html15 = renderToStaticMarkup(
			<AppointmentGridCard
				{...commonProps}
				gridStep={15}
				baseSlotHeightPx={42}
				exactCardHeightPx={46}
				appointment={createTestAppointment({
					id: "a-15",
					patientId: "pat-clean",
					doctorUserId: "doc-1",
					chairId: "c1",
					startsAt: "2026-12-21T07:00:00.000Z",
					endsAt: "2026-12-21T07:15:00.000Z",
					status: "confirmed",
					reason: "Осмотр",
				})}
			/>,
		);
		assert.ok(!html15.includes('data-testid="appointment-allergy-badge-a-15"'), "Normal patient must have 0px allergy noise");
		assert.ok(!html15.includes('data-testid="appointment-debt-badge-a-15"'), "Zero-debt patient must have 0px debt noise");
		assert.ok(html15.includes("10:00") && !html15.includes("10:00–10:15"), "Tight 15m card must render compact start time without clipping");
	});

	it("SCH-03: ScheduleMobileMonthNav keeps compact single-row Лента | Сетка without colliding Сегодня chip", () => {
		const html = renderToStaticMarkup(
			<ScheduleMobileMonthNav
				monthHeaderTitle="Декабрь 2026"
				isDifferentFromToday={false}
				viewMode="agenda"
				onViewModeChange={() => {}}
				onTodayClick={() => {}}
				onShiftWeek={() => {}}
			/>,
		);
		assert.ok(html.includes("schedule-mobile-month-nav"));
		assert.ok(html.includes("dente-segmented-bar"));
		assert.ok(html.includes("Лента"));
		assert.ok(html.includes("Сетка"));
		assert.equal(html.includes("schedule-mobile-today-chip"), false, "Must never render overlapping Сегодня chip");
		assert.equal(html.includes("schedule-mobile-month-today-btn"), false, "Today shortcut stays static div on today");

		const offTodayHtml = renderToStaticMarkup(
			<ScheduleMobileMonthNav
				monthHeaderTitle="Январь 2027"
				isDifferentFromToday={true}
				viewMode="agenda"
				onViewModeChange={() => {}}
				onTodayClick={() => {}}
				onShiftWeek={() => {}}
			/>,
		);
		assert.equal(offTodayHtml.includes("schedule-mobile-today-chip"), false, "Must never add separate Сегодня chip beside Лента|Сетка");
		assert.equal(offTodayHtml.includes(">Сегодня<"), false, "Visible Сегодня text must not collide with segmented switch");
		assert.ok(offTodayHtml.includes('data-testid="schedule-mobile-month-today-btn"'), "Month title doubles as clean today shortcut when off today");
		assert.ok(offTodayHtml.includes("Янв 2027"));
	});

	it("DAY1-SCH: 90m standard card separates procedure row from shrink-0 Оплатить footer and chair header shows offscreen-below hint", () => {
		const patient = createTestPatient({
			id: "pat-90",
			fullName: "Петров Сергей Алексеевич",
			balanceRub: 0,
		});
		const doctor = createTestStaffMember({ id: "doc-90", fullName: "Смирнов Алексей Викторович", role: "doctor" });
		const chair = createTestChair({ id: "c1", name: "Кресло 1" });
		const dash = createTestDashboard({
			patients: [patient],
			appointments: [],
			clinicSettings: {
				chairs: [chair],
				staff: [doctor],
				profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
			},
		});
		const toLocal = (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);
		const card90Html = renderToStaticMarkup(
			<AppointmentGridCard
				gridStep={30}
				baseSlotHeightPx={42}
				exactCardHeightPx={122}
				chair={chair}
				effectiveChairs={[chair]}
				doctors={[doctor]}
				patientLookupMap={new Map([[patient.id, patient]])}
				staffLookupMap={new Map([[doctor.id, doctor]])}
				collisionMap={new Map()}
				dashboard={dash}
				timezone="Europe/Moscow"
				toDateTimeLocalValue={toLocal}
				appointmentLabels={{
					planned: "Запланирован",
					confirmed: "Подтверждён",
					arrived: "В холле",
					in_treatment: "В кресле",
					completed: "Ожидает оплаты",
					cancelled: "Отменён",
					no_show: "Не явился",
				}}
				isHovered={false}
				isStatusPickerOpen={false}
				isMenuOpen={false}
				isNearBottom={false}
				isNearRightEdge={false}
				onAppointmentClick={() => {}}
				onSelectMobileAppt={() => {}}
				onQuickStatusChange={() => {}}
				onAdjustDuration={() => {}}
				onShiftLateness={() => {}}
				onReassignChair={() => {}}
				onReassignDoctor={() => {}}
				onFreeSlotToWaitlist={() => {}}
				onMouseEnter={() => {}}
				onMouseLeave={() => {}}
				onKeepHovered={() => {}}
				onToggleStatusPicker={() => {}}
				onToggleMenu={() => {}}
				onCloseStatusPicker={() => {}}
				onCloseMenu={() => {}}
				appointment={createTestAppointment({
					id: "a-90",
					patientId: "pat-90",
					doctorUserId: "doc-90",
					chairId: "c1",
					startsAt: "2026-12-21T09:00:00.000Z",
					endsAt: "2026-12-21T10:30:00.000Z",
					status: "completed",
					reason: "Эндодонтия, 3 канала, временная пломба зуба 36",
					comment: "Контроль через неделю после рентгена",
				})}
			/>,
		);
		const procIdx = card90Html.indexOf('data-testid="appointment-card-procedure-row-a-90"');
		const footerIdx = card90Html.indexOf('data-testid="appointment-card-footer-a-90"');
		assert.ok(procIdx > 0 && footerIdx > procIdx, "Standard 90m card must render procedure row ABOVE footer row (not crammed beside Оплатить)");
		assert.equal(card90Html.includes("Контроль через неделю после рентгена"), false, "90m (122px) card must omit comment so footer CTA is never clipped");
		assert.ok(card90Html.includes("line-clamp-2"), "90m card without signals must give procedure 2 full-width lines");
		assert.ok(card90Html.includes("shrink-0 min-h-[28px]"), "Footer CTA row must keep >=28px desktop target and never shrink vertically");
		assert.ok(card90Html.includes("Оплатить"), "Completed 90m card must keep Оплатить button");
		assert.ok(card90Html.includes("Смирнов А.В."), "Multi-chair 90m card must show doctor in footer row");

		const chairWithHint = renderToStaticMarkup(
			<ScheduleChairHeader
				chair={{ id: "c2", name: "Кресло 2", color: "#0d9488" }}
				chairIndex={1}
				dailyTally={{ chairs: [{ chairId: "c2", appointmentsCount: 2, occupancyPercent: 23 }] }}
				offscreenBelowHint={{ count: 2, firstTime: "17:00" }}
				onJumpToOffscreenBelow={() => {}}
				effectiveChairAssignments={{}}
				doctors={[]}
				suggestedDoctor={null}
				isSoloDoctor={false}
				dateKey="2026-12-21"
				dashboard={dash}
				isToday={true}
				currentHour={9}
				activeHeaderDoctorPopoverChairId={null}
				setActiveHeaderDoctorPopoverChairId={() => {}}
				openAssignModal={() => {}}
				handleConfirmAssignDoctor={() => {}}
				handleUnassignDoctor={() => {}}
				handleAssignDoctorWeek={() => {}}
				handleAssignDoctorMonth={() => {}}
				handleQuickSubstituteDoctor={() => {}}
				handleBindDoctorToChair={() => {}}
			/>,
		);
		assert.ok(chairWithHint.includes('data-testid="chair-offscreen-below-hint-c2"'));
		assert.ok(chairWithHint.includes("Ниже в расписании · 17:00"));
		assert.ok(chairWithHint.includes("pb-2"), "Header must leave breathing space above bottom occupancy bar");

		const chairNoHint = renderToStaticMarkup(
			<ScheduleChairHeader
				chair={{ id: "c2", name: "Кресло 2", color: "#0d9488" }}
				chairIndex={1}
				dailyTally={{ chairs: [{ chairId: "c2", appointmentsCount: 2, occupancyPercent: 23 }] }}
				offscreenBelowHint={null}
				effectiveChairAssignments={{}}
				doctors={[]}
				suggestedDoctor={null}
				isSoloDoctor={false}
				dateKey="2026-12-21"
				dashboard={dash}
				isToday={true}
				currentHour={9}
				activeHeaderDoctorPopoverChairId={null}
				setActiveHeaderDoctorPopoverChairId={() => {}}
				openAssignModal={() => {}}
				handleConfirmAssignDoctor={() => {}}
				handleUnassignDoctor={() => {}}
				handleAssignDoctorWeek={() => {}}
				handleAssignDoctorMonth={() => {}}
				handleQuickSubstituteDoctor={() => {}}
				handleBindDoctorToChair={() => {}}
			/>,
		);
		assert.equal(chairNoHint.includes("chair-offscreen-below-hint-c2"), false, "Must render 0px hint when appointments are visible");
	});

	it("Q-03A: ScheduleGridTimeCorner enforces >=32px step buttons, toolbar hides redundant <=3 chair chips in grid mode, and smart auto-scroll brings evening appointments into frame", () => {
		const cornerHtml = renderToStaticMarkup(
			<ScheduleGridTimeCorner gridStep={30} handleSetGridStep={() => {}} />,
		);
		assert.ok(cornerHtml.includes("min-w-[32px]"), "Grid step buttons 15м/30м/60м must enforce >= 32px width");
		assert.ok(cornerHtml.includes('data-testid="btn-grid-step-15"'));
		assert.ok(cornerHtml.includes('data-testid="btn-grid-step-30"'));
		assert.ok(cornerHtml.includes('data-testid="btn-grid-step-60"'));

		const toolbar2ChairsGridHtml = renderToStaticMarkup(
			<ScheduleUnifiedToolbar
				scheduleDateFilter="2026-12-21"
				todayIso="2026-12-21"
				scheduleViewMode="grid"
				setScheduleDateFilter={() => {}}
				stepScheduleDay={() => {}}
				chairs={[
					{ id: "c1", name: "Кабинет 1", specialization: "therapist", active: true },
					{ id: "c2", name: "Кабинет 2", specialization: "surgeon", active: true },
				]}
				staffMembers={[{ id: "d1", fullName: "Орлов А.В.", active: true, role: "doctor" }]}
				onQuickBooking={() => {}}
			/>,
		);
		assert.equal(toolbar2ChairsGridHtml.includes("schedule-filter-chips"), false, "Must hide duplicate chair chip strip in grid mode when chairs <= 3");
		assert.equal(toolbar2ChairsGridHtml.includes("background-color:var(--primary-soft)"), false, "Сегодня button must be calm Secondary without teal highlight");

		const toolbar4ChairsGridHtml = renderToStaticMarkup(
			<ScheduleUnifiedToolbar
				scheduleDateFilter="2026-12-21"
				todayIso="2026-12-21"
				scheduleViewMode="grid"
				setScheduleDateFilter={() => {}}
				stepScheduleDay={() => {}}
				chairs={[
					{ id: "c1", name: "Кабинет 1", active: true },
					{ id: "c2", name: "Кабинет 2", active: true },
					{ id: "c3", name: "Кабинет 3", active: true },
					{ id: "c4", name: "Кабинет 4", active: true },
				]}
				staffMembers={[{ id: "d1", fullName: "Орлов А.В.", active: true, role: "doctor" }]}
			/>,
		);
		assert.ok(toolbar4ChairsGridHtml.includes("schedule-filter-chips"), "Must retain chair chip filter strip when chairs >= 4");

		const toLocal = (iso: string) => new Date(Date.parse(iso) + 3 * 3600 * 1000).toISOString().slice(0, 16);
		const slots = Array.from({ length: 27 }, (_, i) => {
			const total = 8 * 60 + i * 30;
			return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
		});
		const base30 = calcBaseSlotHeightPx(30);
		assert.equal(base30, 42, "Compact 30m slot must be 42px (84px/hr)");

		// Empty day keeps 08:00 at top
		assert.equal(
			computeSmartGridInitialScrollTop({
				appointments: [],
				dateKey: "2026-12-21",
				timeSlots: slots,
				gridStep: 30,
				baseSlotHeightPx: base30,
				toDateTimeLocalValue: toLocal,
			}),
			0,
		);

		// Morning appointment keeps 08:00 at top
		assert.equal(
			computeSmartGridInitialScrollTop({
				appointments: [
					createTestAppointment({
						id: "am-1",
						startsAt: "2026-12-21T07:00:00.000Z", // 10:00 MSK
						endsAt: "2026-12-21T08:00:00.000Z",
						status: "confirmed",
					}),
				],
				dateKey: "2026-12-21",
				timeSlots: slots,
				gridStep: 30,
				baseSlotHeightPx: base30,
				toDateTimeLocalValue: toLocal,
			}),
			0,
		);

		// Evening-only appointment (17:00 MSK, morning empty, cancelled morning ignored) scrolls cleanly to bring 17:00 into frame
		const eveningScroll = computeSmartGridInitialScrollTop({
			appointments: [
				createTestAppointment({
					id: "cancelled-am",
					startsAt: "2026-12-21T06:00:00.000Z", // 09:00 MSK cancelled
					endsAt: "2026-12-21T07:00:00.000Z",
					status: "cancelled",
				}),
				createTestAppointment({
					id: "pm-1",
					startsAt: "2026-12-21T14:00:00.000Z", // 17:00 MSK
					endsAt: "2026-12-21T15:00:00.000Z",
					status: "confirmed",
				}),
			],
			dateKey: "2026-12-21",
			timeSlots: slots,
			gridStep: 30,
			baseSlotHeightPx: base30,
			toDateTimeLocalValue: toLocal,
			viewportHeightPx: 680,
		});
		assert.ok(eveningScroll > 200, `Expected evening smart scroll > 200px, got ${eveningScroll}`);
	});
});
