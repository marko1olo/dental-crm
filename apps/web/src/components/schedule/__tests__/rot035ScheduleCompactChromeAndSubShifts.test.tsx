import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeDualChairSubShifts } from "../grid/chairDuty/chairDutySubShiftNormalizer";
import { resolveDoctorForChairAndHour } from "../grid/chairDuty/chairDutyDoctorResolution";
import { buildChairDoctorAssignmentsFromShifts } from "../view/scheduleViewShifts";
import { ScheduleChairHeader } from "../grid/ScheduleChairHeader";
import { ScheduleChairMultiShiftCard } from "../grid/ScheduleChairMultiShiftCard";
import { ScheduleFilterChips } from "../toolbarModules/ScheduleFilterChips";
import { DemoModeBanner } from "../../demo/DemoModeBanner";
import { setRuntimeDemoMode } from "../../../utils/demoModeEngine";
import {
	createTestChair,
	createTestDashboard,
	createTestStaffMember,
} from "./scheduleTestFixtures";
import type { ChairDoctorShiftAssignment } from "../grid/gridTypes";
import type { DoctorShift } from "../roster/DoctorShiftRosterModal";

describe("ROT-035: Schedule Desktop Compact Chrome, Chair Headers, Dual-Shift Normalization & Single Primary CTA", () => {
	describe("1. normalizeDualChairSubShifts & Duty Resolution", () => {
		it("splits identical full-day overlapping shifts (09:00–21:00 & 08:00–20:00) cleanly at midpoint", () => {
			const split921 = normalizeDualChairSubShifts([
				{
					doctorId: "doc-ortho",
					doctorName: "Д-р Орлов А. В.",
					startHour: 9,
					endHour: 21,
					shiftHours: "09:00–21:00",
					startTime: "09:00",
					endTime: "21:00",
				},
				{
					doctorId: "doc-surg",
					doctorName: "Д-р Громов К. Д.",
					startHour: 9,
					endHour: 21,
					shiftHours: "09:00–21:00",
					startTime: "09:00",
					endTime: "21:00",
				},
			]);
			assert.equal(split921.length, 2);
			assert.equal(split921[0]?.startHour, 9);
			assert.equal(split921[0]?.endHour, 15);
			assert.equal(split921[0]?.shiftHours, "09:00–15:00");
			assert.equal(split921[0]?.endTime, "15:00");
			assert.equal(split921[1]?.startHour, 15);
			assert.equal(split921[1]?.endHour, 21);
			assert.equal(split921[1]?.shiftHours, "15:00–21:00");
			assert.equal(split921[1]?.startTime, "15:00");

			const split820 = normalizeDualChairSubShifts([
				{
					doctorId: "doc-1",
					doctorName: "Иванов И.И.",
					startHour: 8,
					endHour: 20,
					shiftHours: "08:00–20:00",
				},
				{
					doctorId: "doc-2",
					doctorName: "Петров П.П.",
					startHour: 8,
					endHour: 20,
					shiftHours: "08:00–20:00",
				},
			]);
			assert.equal(split820[0]?.shiftHours, "08:00–14:00");
			assert.equal(split820[1]?.shiftHours, "14:00–20:00");
		});

		it("enforces exact >= 8h boundary and preserves distinct, short, or non-pair shifts", () => {
			// Exactly 8h (09:00–17:00) MUST split at 13:00
			const eightHours = normalizeDualChairSubShifts([
				{ doctorId: "d1", doctorName: "Врач 1", startHour: 9, endHour: 17, shiftHours: "09:00–17:00" },
				{ doctorId: "d2", doctorName: "Врач 2", startHour: 9, endHour: 17, shiftHours: "09:00–17:00" },
			]);
			assert.equal(eightHours[0]?.shiftHours, "09:00–13:00");
			assert.equal(eightHours[1]?.shiftHours, "13:00–17:00");

			// 7h (< 8h) MUST NOT be split
			const sevenHours = normalizeDualChairSubShifts([
				{ doctorId: "d1", doctorName: "Врач 1", startHour: 9, endHour: 16, shiftHours: "09:00–16:00" },
				{ doctorId: "d2", doctorName: "Врач 2", startHour: 9, endHour: 16, shiftHours: "09:00–16:00" },
			]);
			assert.equal(sevenHours[0]?.shiftHours, "09:00–16:00");
			assert.equal(sevenHours[1]?.shiftHours, "09:00–16:00");

			// Distinct intervals remain untouched
			const distinct = normalizeDualChairSubShifts([
				{ doctorId: "d1", doctorName: "Врач 1", startHour: 8, endHour: 13, shiftHours: "08:00–13:00" },
				{ doctorId: "d2", doctorName: "Врач 2", startHour: 13, endHour: 20, shiftHours: "13:00–20:00" },
			]);
			assert.equal(distinct[0]?.shiftHours, "08:00–13:00");
			assert.equal(distinct[1]?.shiftHours, "13:00–20:00");

			// Half-hour minutes preserved
			const halfHour = normalizeDualChairSubShifts([
				{ doctorId: "d1", doctorName: "Врач 1", startHour: 8, endHour: 20, shiftHours: "08:30–20:30" },
				{ doctorId: "d2", doctorName: "Врач 2", startHour: 8, endHour: 20, shiftHours: "08:30–20:30" },
			]);
			assert.equal(halfHour[0]?.shiftHours, "08:30–14:30");
			assert.equal(halfHour[1]?.shiftHours, "14:30–20:30");

			assert.deepEqual(normalizeDualChairSubShifts(undefined), []);
			assert.deepEqual(normalizeDualChairSubShifts([]), []);
		});

		it("buildChairDoctorAssignmentsFromShifts + resolveDoctorForChairAndHour route morning vs evening doctors cleanly", () => {
			const overlappingFullDayShifts: DoctorShift[] = [
				{
					id: "s-ortho",
					doctorId: "doc-ortho",
					doctorName: "Д-р Орлов А. В.",
					doctorRole: "orthopedist",
					assistantId: null,
					assistantName: null,
					cabinetId: "2",
					chairId: "chair-2",
					dateIso: "2026-12-24",
					archetypeId: "morning_shift",
					startTime: "09:00",
					endTime: "21:00",
					durationHours: 12,
					breakMinutes: 0,
					isNight: false,
					nightHours: 0,
					status: "scheduled",
				},
				{
					id: "s-surg",
					doctorId: "doc-surg",
					doctorName: "Д-р Громов К. Д.",
					doctorRole: "surgeon",
					assistantId: null,
					assistantName: null,
					cabinetId: "2",
					chairId: "chair-2",
					dateIso: "2026-12-24",
					archetypeId: "evening_shift",
					startTime: "09:00",
					endTime: "21:00",
					durationHours: 12,
					breakMinutes: 0,
					isNight: false,
					nightHours: 0,
					status: "scheduled",
				},
			];

			const assignments = buildChairDoctorAssignmentsFromShifts(
				overlappingFullDayShifts,
				"2026-12-24",
			);
			const chair2 = assignments["chair-2"];
			assert.ok(chair2, "chair-2 assignment must exist");
			assert.equal(chair2.subShifts?.[0]?.shiftHours, "09:00–15:00");
			assert.equal(chair2.subShifts?.[1]?.shiftHours, "15:00–21:00");
			assert.equal(chair2.shiftHours, "09:00–15:00 & 15:00–21:00");

			assert.equal(resolveDoctorForChairAndHour("chair-2", "11:30", assignments), "doc-ortho");
			assert.equal(resolveDoctorForChairAndHour("chair-2", "14:59", assignments), "doc-ortho");
			assert.equal(resolveDoctorForChairAndHour("chair-2", "15:00", assignments), "doc-surg");
			assert.equal(resolveDoctorForChairAndHour("chair-2", "16:00", assignments), "doc-surg");
			assert.equal(resolveDoctorForChairAndHour("chair-2", "08:00", assignments), null);
			assert.equal(resolveDoctorForChairAndHour("chair-2", "22:00", assignments), null);
		});
	});

	describe("2. ScheduleChairHeader & ScheduleChairMultiShiftCard Compact Geometry", () => {
		it("ScheduleChairHeader uses justify-start (no vertical whitespace gap) and suppresses empty Свободно badge", () => {
			const dashboard = createTestDashboard({
				clinicSettings: {
					chairs: [createTestChair({ id: "c1", name: "Кресло 1 (Основное)", active: true })],
					staff: [createTestStaffMember({ id: "d1", fullName: "Д-р Соколов А. В.", role: "doctor", active: true })],
					profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
				},
			});

			const emptyHtml = renderToStaticMarkup(
				<ScheduleChairHeader
					chair={{ id: "c1", name: "Кресло 1 (Основное)", color: "#0d9488" }}
					chairIndex={0}
					dailyTally={{ chairs: [{ chairId: "c1", appointmentsCount: 0, occupancyPercent: 0 }] }}
					effectiveChairAssignments={{
						c1: {
							chairId: "c1",
							doctorId: "d1",
							doctorName: "Д-р Соколов А. В.",
							shiftPreset: "full_9_21",
							shiftHours: "09:00–21:00",
						},
					}}
					doctors={[{ id: "d1", fullName: "Д-р Соколов А. В.", role: "doctor" }]}
					suggestedDoctor={null}
					isSoloDoctor={false}
					dateKey="2026-12-24"
					dashboard={dashboard}
					isToday={true}
					currentHour={11}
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

			const rootMatch = emptyHtml.match(/<div[^>]*data-testid="chair-header-c1"[^>]*>/);
			assert.ok(rootMatch, "Chair header root must render");
			assert.ok(rootMatch[0].includes("justify-start"), "Chair header must use justify-start to prevent vertical gap");
			assert.ok(rootMatch[0].includes("@container"), "Chair header must establish @container for responsive multi-shift");
			assert.equal(rootMatch[0].includes("justify-between"), false, "Chair header root must NOT use justify-between");
			assert.equal(emptyHtml.includes('data-testid="chair-load-badge-c1"'), false, "Empty chair must not render redundant Свободно badge");
			assert.equal(emptyHtml.includes("Свободно"), false, "Empty chair header must not duplicate Свободно noise");
		});

		it("ScheduleChairMultiShiftCard normalizes duplicate 09:00–21:00 shifts and activates only the on-duty shift badge", () => {
			const overlappingAssignment: ChairDoctorShiftAssignment = {
				chairId: "c2",
				doctorId: "doc-ortho",
				doctorName: "Д-р Орлов А. В. / Д-р Громов К. Д.",
				shiftPreset: "custom",
				shiftHours: "09:00–21:00 & 09:00–21:00",
				startHour: 9,
				endHour: 21,
				subShifts: [
					{
						doctorId: "doc-ortho",
						doctorName: "Д-р Орлов А. В.",
						startHour: 9,
						endHour: 21,
						shiftHours: "09:00–21:00",
					},
					{
						doctorId: "doc-surg",
						doctorName: "Д-р Громов К. Д.",
						startHour: 9,
						endHour: 21,
						shiftHours: "09:00–21:00",
					},
				],
			};

			const morningHtml = renderToStaticMarkup(
				<ScheduleChairMultiShiftCard
					chair={{ id: "c2", name: "Кресло 2" }}
					assignment={overlappingAssignment}
					isToday={true}
					currentHour={11}
					openAssignModal={() => {}}
					handleConfirmAssignDoctor={() => {}}
				/>,
			);
			assert.ok(morningHtml.includes('data-testid="chair-doctor-multishift-c2"'));
			assert.ok(morningHtml.includes('data-testid="chair-shift-morning-c2"'));
			assert.ok(morningHtml.includes('data-testid="chair-shift-evening-c2"'));
			assert.ok(morningHtml.includes("09:00–15:00"), "Morning sub-shift must display 09:00–15:00");
			assert.ok(morningHtml.includes("15:00–21:00"), "Evening sub-shift must display 15:00–21:00");
			assert.equal(morningHtml.includes("09:00–21:00"), false, "Must never display raw duplicated 09:00–21:00 on both shifts");
			assert.ok(morningHtml.includes("09–15"), "Compact narrow-column morning hours must render");
			assert.ok(morningHtml.includes("15–21"), "Compact narrow-column evening hours must render");
			assert.ok(morningHtml.includes('data-testid="chair-duty-morning-badge-c2"'), "Morning doctor must be on duty at 11:00");
			assert.equal(morningHtml.includes('data-testid="chair-duty-evening-badge-c2"'), false, "Evening doctor must NOT be on duty at 11:00");

			const eveningHtml = renderToStaticMarkup(
				<ScheduleChairMultiShiftCard
					chair={{ id: "c2", name: "Кресло 2" }}
					assignment={overlappingAssignment}
					isToday={true}
					currentHour={16}
					openAssignModal={() => {}}
					handleConfirmAssignDoctor={() => {}}
				/>,
			);
			assert.equal(eveningHtml.includes('data-testid="chair-duty-morning-badge-c2"'), false, "Morning doctor must NOT be on duty at 16:00");
			assert.ok(eveningHtml.includes('data-testid="chair-duty-evening-badge-c2"'), "Evening doctor must be on duty at 16:00");
		});
	});

	describe("3. DemoModeBanner Single-Primary-CTA & ScheduleFilterChips Compactness", () => {
		it("DemoModeBanner uses Secondary teal-accented CTA (zero duplicate Primary CTA and zero !important hacks)", () => {
			setRuntimeDemoMode(true);
			try {
				const html = renderToStaticMarkup(<DemoModeBanner />);
				const createBtnMatch = html.match(/<button[^>]*data-testid="create-clinic-free-btn"[^>]*>/);
				assert.ok(createBtnMatch, "Create clinic CTA must render in demo mode");
				assert.equal(
					createBtnMatch[0].includes("bg-[var(--primary)]"),
					false,
					"Create clinic button must NOT use solid Primary fill (conflicts with Schedule + Запись Primary CTA)",
				);
				assert.ok(
					createBtnMatch[0].includes("border-[var(--primary-border") ||
						createBtnMatch[0].includes("border-[var(--primary)]/50"),
					"Create clinic button must keep subtle teal border accent",
				);
				assert.ok(
					createBtnMatch[0].includes("text-[var(--primary-text,var(--primary))]"),
					"Create clinic button must use WCAG-safe --primary-text token for both Light and Dark mode",
				);
				assert.equal(html.includes("!h-7"), false, "DemoModeBanner must not rely on !important utility overrides");
				assert.equal(html.includes("!min-h-"), false, "DemoModeBanner must not rely on !important min-h overrides");
				assert.ok(html.includes("Создать клинику"));
			} finally {
				setRuntimeDemoMode(null);
			}
		});

		it("ScheduleFilterChips omits redundant Свободно summary while preserving real counts and mobile 44px touch targets", () => {
			const emptyHtml = renderToStaticMarkup(
				<ScheduleFilterChips
					isAllActive={true}
					onResetAll={() => {}}
					queueCounts={{ all: 0 }}
					displayChairs={[{ id: "c1", name: "Кресло 1" }, { id: "c2", name: "Кресло 2" }]}
					hideChairChips={true}
					chairFilterId={null}
					onSelectChair={() => {}}
					hasMultipleDoctors={true}
					activeDoctors={[
						{ id: "d1", fullName: "Соколов А. В." },
						{ id: "d2", fullName: "Орлов А. В." },
					]}
					doctorFilterId={null}
					onSelectDoctor={() => {}}
					hasMultipleChairs={true}
					myChair={null}
					isMyChairActive={false}
					onSelectMyChair={() => {}}
					onOpenAddChair={() => {}}
					daySummaryText="Свободно"
				/>,
			);
			assert.equal(emptyHtml.includes("Свободно"), false, "Filter strip must not echo redundant Свободно text");
			assert.ok(emptyHtml.includes("md:h-7"), "Desktop chips must use compact 28px height");
			assert.ok(emptyHtml.includes("min-h-[44px]"), "Mobile touch target >=44px must remain intact");

			const busyHtml = renderToStaticMarkup(
				<ScheduleFilterChips
					isAllActive={true}
					onResetAll={() => {}}
					queueCounts={{ all: 4 }}
					displayChairs={[{ id: "c1", name: "Кресло 1" }, { id: "c2", name: "Кресло 2" }]}
					hideChairChips={true}
					chairFilterId={null}
					onSelectChair={() => {}}
					hasMultipleDoctors={false}
					activeDoctors={[]}
					doctorFilterId={null}
					onSelectDoctor={() => {}}
					hasMultipleChairs={true}
					myChair={null}
					isMyChairActive={false}
					onSelectMyChair={() => {}}
					onOpenAddChair={() => {}}
					daySummaryText="4 записи · 35%"
				/>,
			);
			assert.ok(busyHtml.includes("4 записи · 35%"), "Real non-empty day summary must remain visible");
		});
	});
});
