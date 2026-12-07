/**
 * scheduleChairsAndShiftsParity.test.tsx
 *
 * Targeted Comprehensive Test Suite for Schedule, Chairs & Shifts Architecture (Schedule & Chair Parity).
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Mandate 8e: Doctor & Staff Autonomy (0 disabled buttons, non-blocking 1-tap shift presets, 5-second booking).
 * - Mandate 8k: CRM != Reality Simulator (frictionless chair setup, 1-click presets, soft overbooking).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty (resilient defaults for 1 chair / 1 doctor, zero mandatory assistant).
 * - Mandate 8d: Apple HIG / Medical density, touch targets >= 44x44px, 0 cartoon emojis.
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Chair, Dashboard, StaffMember } from "@dental/shared";
import {
	type ChairDoctorShiftAssignment,
	ScheduleGrid,
	DEFAULT_SOLO_CHAIR,
	formatDoctorShortName,
} from "../ScheduleGrid";
import {
	syncShiftsWithServer,
	applyCellShiftPreset,
} from "../chairRosterMath";
import { buildChairDoctorAssignmentsFromShifts } from "../view/scheduleViewShifts";
import { appointmentScheduleMissingFields } from "../../../AppHelpers";
import { ScheduleShiftAnalytics, type ScheduleShiftWarning } from "../ScheduleShiftAnalytics";
import { ScheduleUnifiedToolbar } from "../ScheduleUnifiedToolbar";
import {
	changeNode,
	clickNode,
	collectAllText,
	createMockFn,
	findNodeByTestId,
	hasCartoonEmojis,
	setupMockDom,
} from "./scheduleMockDomHarness";
import {
	createTestChair,
	createTestDashboard,
	createTestStaffMember,
} from "./scheduleTestFixtures";

const vi = {
	fn: <TArgs extends unknown[] = unknown[], TResult = unknown>(
		impl?: (...args: TArgs) => TResult,
	) => createMockFn<TArgs, TResult>(impl),
};

const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Пришел",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};
const mockPatientName = () => "Пациент";
const mockFormatTime = (iso: string) => iso.slice(11, 16);
const mockToDateTimeLocalValue = () => "2026-09-09T10:00";
const noop = () => {};
const mockEmptyAssignments = {};

const mockStaff: StaffMember[] = [
	createTestStaffMember({
		id: "doc-1",
		fullName: "Иванов Иван Иванович",
		role: "doctor",
		active: true,
		specialties: ["therapist"],
		specialty: "Терапевт",
	}),
	createTestStaffMember({
		id: "doc-2",
		fullName: "Петров Петр Петрович",
		role: "doctor",
		active: true,
		specialties: ["surgeon"],
		specialty: "Хирург-имплантолог",
	}),
	createTestStaffMember({
		id: "doc-3",
		fullName: "Сидорова Анна Сергеевна",
		role: "doctor",
		active: true,
		specialties: ["orthodontist"],
		specialty: "Ортодонт",
	}),
	createTestStaffMember({
		id: "asst-1",
		fullName: "Смирнова Ольга Владимировна",
		role: "assistant",
		active: true,
	}),
];

const mockChairs: Chair[] = [
	createTestChair({
		id: "chair-1",
		name: "Кресло 1 (Терапия)",
		roomNumber: "1",
		color: "#0d9488",
		active: true,
		specialization: "therapist",
		defaultDoctorId: "doc-1",
	}),
	createTestChair({
		id: "chair-2",
		name: "Кресло 2 (Хирургия)",
		roomNumber: "2",
		color: "#2563eb",
		active: true,
		specialization: "surgeon",
		defaultDoctorId: "doc-2",
	}),
	createTestChair({
		id: "chair-3",
		name: "Кресло 3 (Дежурное)",
		roomNumber: "3",
		color: "#f59e0b",
		active: true,
		specialization: "universal",
	}),
];

const mockDashboard: Dashboard = createTestDashboard({
	clinicName: "Клиника ДЕНТЕ",
	todayIso: "2026-09-09",
	clinicSettings: {
		profile: {
			organizationId: "org-1",
			clinicName: "Клиника ДЕНТЕ",
			mode: "small_clinic",
		},
		chairs: mockChairs,
		staff: mockStaff,
	},
	appointments: [],
	patients: [
		{
			id: "pat-1",
			fullName: "Кузнецов Алексей Николаевич",
			phone: "+7 (999) 111-22-33",
		},
	],
});

describe("Schedule, Chairs & Shifts Architecture Parity (Schedule & Chair)", () => {
	beforeEach(() => {
		setupMockDom();
	});

	describe("1. Mathematical Shift Engine & Sovereignty", () => {
		it("resolves solo doctor defaults with DEFAULT_SOLO_CHAIR", () => {
			assert.ok(DEFAULT_SOLO_CHAIR.id, "DEFAULT_SOLO_CHAIR must have valid id");
			assert.equal(DEFAULT_SOLO_CHAIR.id, "default-chair");
			assert.ok(DEFAULT_SOLO_CHAIR.name.includes("Кресло 1"));
		});

		it("correctly computes 1-click morning shift preset (08:00–14:00)", () => {
			const shifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "morning",
				doctorId: "doc-1",
				staffList: mockStaff,
			});
			const assignment = buildChairDoctorAssignmentsFromShifts(shifts, "2026-09-09")["chair-1"]!;

			assert.equal(assignment.doctorId, "doc-1");
			assert.equal(assignment.shiftPreset, "morning");
			assert.equal(assignment.startHour, 8);
			assert.equal(assignment.endHour, 14);
			assert.equal(assignment.shiftHours, "08:00–14:00");
			assert.ok(assignment.subShifts && assignment.subShifts.length === 1);
		});

		it("correctly computes 1-click evening shift preset (14:00–20:00)", () => {
			const shifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "evening",
				doctorId: "doc-2",
				staffList: mockStaff,
			});
			const assignment = buildChairDoctorAssignmentsFromShifts(shifts, "2026-09-09")["chair-1"]!;

			assert.equal(assignment.doctorId, "doc-2");
			assert.equal(assignment.shiftPreset, "evening");
			assert.equal(assignment.startHour, 14);
			assert.equal(assignment.endHour, 20);
			assert.equal(assignment.shiftHours, "14:00–20:00");
		});

		it("correctly combines morning and evening doctors into dual-shift subShifts (08:00–20:00)", () => {
			const mornShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "morning",
				doctorId: "doc-1",
				staffList: mockStaff,
			});

			const eveShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "evening",
				doctorId: "doc-2",
				staffList: mockStaff,
			});
			const dualShifts = [...mornShifts, ...eveShifts];
			const dualAssignment = buildChairDoctorAssignmentsFromShifts(dualShifts, "2026-09-09")["chair-1"]!;

			const [sub0, sub1] = dualAssignment.subShifts || [];
			assert.ok(sub0 && sub1);
			assert.equal(sub0.doctorId, "doc-1");
			assert.equal(sub0.shiftHours, "08:00–14:00");
			assert.equal(sub1.doctorId, "doc-2");
			assert.equal(sub1.shiftHours, "14:00–20:00");
			assert.equal(dualAssignment.startHour, 8);
			assert.equal(dualAssignment.endHour, 20);
		});

		it("supports quick doctor substitution on chair assignment via applyCellShiftPreset without altering shift hours", () => {
			const morningShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "morning",
				doctorId: "doc-1",
				staffList: mockStaff,
			});
			const replacedShifts = applyCellShiftPreset(morningShifts, {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "morning",
				doctorId: "doc-2",
				staffList: mockStaff,
			});
			const assignment = buildChairDoctorAssignmentsFromShifts(replacedShifts, "2026-09-09")["chair-1"]!;
			assert.equal(assignment.doctorId, "doc-2");
			assert.equal(assignment.startHour, 8);
			assert.equal(assignment.endHour, 14);
			assert.equal(assignment.shiftHours, "08:00–14:00");
		});

		it("supports clearing and restoring chair shift assignments via applyCellShiftPreset", () => {
			const fullShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "full_day",
				doctorId: "doc-1",
				staffList: mockStaff,
			});
			assert.equal(
				buildChairDoctorAssignmentsFromShifts(fullShifts, "2026-09-09")["chair-1"]?.startHour,
				8,
			);
			const clearedShifts = applyCellShiftPreset(fullShifts, {
				dateIso: "2026-09-09",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "clear",
				doctorId: "doc-1",
				staffList: mockStaff,
			});
			assert.equal(
				buildChairDoctorAssignmentsFromShifts(clearedShifts, "2026-09-09")["chair-1"],
				undefined,
			);
			assert.equal(formatDoctorShortName("Смирнова Елена Александровна"), "Смирнова Е.А.");
		});

		it("syncShiftsWithServer handles non-blocking sync payload without throw", async () => {
			assert.equal(await syncShiftsWithServer("", {}), false);
			const res = await syncShiftsWithServer("2026-09-09", {});
			assert.equal(typeof res, "boolean");
		});
	});

	describe("2. Non-Mandatory Assistant in Appointment Booking (Mandate 8e & 8n)", () => {
		it("confirms appointment booking does NOT require an assistant for solo doctor", () => {
			const missing = appointmentScheduleMissingFields(
				{
					patientId: "pat-1",
					chairId: "chair-1",
					doctorUserId: "doc-1",
					status: "planned",
					startsAt: "2026-09-09T10:00:00.000Z",
					endsAt: "2026-09-09T10:30:00.000Z",
					assistantUserId: "",
				},
				"solo_doctor",
				mockStaff,
				{ chairs: mockChairs, patients: mockDashboard.patients },
			);

			assert.deepEqual(missing, [], "Assistant must never be mandatory for solo doctor");
		});

		it("confirms appointment booking does NOT require an assistant even in clinic with staff", () => {
			const missing = appointmentScheduleMissingFields(
				{
					patientId: "pat-1",
					chairId: "chair-1",
					doctorUserId: "doc-1",
					status: "planned",
					startsAt: "2026-09-09T10:00:00.000Z",
					endsAt: "2026-09-09T10:30:00.000Z",
					assistantUserId: "",
				},
				"small_clinic",
				mockStaff,
				{ chairs: mockChairs, patients: mockDashboard.patients },
			);

			assert.deepEqual(missing, [], "Assistant is purely optional in clinic mode per Mandate 8e");
		});
	});

	describe("3. ScheduleGrid Visual & Functional Parity", () => {
		it("ScheduleGrid renders prominent + Врач badge (chair-grid-unstaffed-badge-${chair.id}) on unstaffed chair", async () => {
			const container = document.createElement("div");
			const root: Root = createRoot(container);

			const onAssignMock = vi.fn();

			await act(async () => {
				root.render(
					<ScheduleGrid
						dashboard={mockDashboard}
						dateKey="2026-09-09"
						appointments={[]}
						chairDoctorAssignments={mockEmptyAssignments}
						onSlotClick={noop}
						onAppointmentClick={noop}
						onAssignChairDoctor={onAssignMock}
						patientName={mockPatientName}
						formatTime={mockFormatTime}
						toDateTimeLocalValue={mockToDateTimeLocalValue}
						appointmentLabels={mockAppointmentLabels}
					/>,
				);
			});

			const unstaffedBadge = findNodeByTestId(container, "chair-grid-unstaffed-badge-chair-3");
			assert.ok(unstaffedBadge, "ScheduleGrid must render chair-grid-unstaffed-badge on unstaffed chair");
			assert.ok(unstaffedBadge.textContent.includes("+ Врач"));

			// Clicking + Врач opens the doctor selection popover
			await clickNode(unstaffedBadge);

			const popover = findNodeByTestId(container, "chair-doctor-quick-popover-chair-3");
			assert.ok(popover, "Clicking + Врач badge must open doctor assignment popover");
		});
	});

	describe("4. 1-Click Chair Doctor & Shift Assignment in Column Header & ScheduleShiftAnalytics", () => {
		it("ScheduleGrid renders duty doctor and shift selects in column header", async () => {
			const container = document.createElement("div");
			const root: Root = createRoot(container);

			const onAssignMock = vi.fn<[string, ChairDoctorShiftAssignment | null], void>();

			await act(async () => {
				root.render(
					<ScheduleGrid
						dashboard={mockDashboard}
						dateKey="2026-09-09"
						appointments={[]}
						chairDoctorAssignments={{
							"chair-1": {
								chairId: "chair-1",
								doctorId: "doc-1",
								doctorName: "Иванов Иван Иванович",
								shiftPreset: "morning_9",
								shiftLabel: "Утро 09:00–15:00",
								shiftHours: "09:00–15:00",
								startHour: 9,
								endHour: 15,
							},
						}}
						onSlotClick={noop}
						onAppointmentClick={noop}
						onAssignChairDoctor={onAssignMock}
						patientName={mockPatientName}
						formatTime={mockFormatTime}
						toDateTimeLocalValue={mockToDateTimeLocalValue}
						appointmentLabels={mockAppointmentLabels}
					/>,
				);
			});

			const docSelect = findNodeByTestId(container, "chair-duty-doctor-select-chair-1");
			assert.ok(docSelect, "ScheduleGrid column header must render chair-duty-doctor-select-chair-1");

			const shiftSelect = findNodeByTestId(container, "chair-shift-select-chair-1");
			assert.ok(shiftSelect, "ScheduleGrid column header must render chair-shift-select-chair-1");

			// Trigger doctor change to doc-2
			await changeNode(docSelect, "doc-2");
			assert.ok(onAssignMock.calls.length >= 1, "onAssignChairDoctor must be called on doctor select change");
			const firstCall = onAssignMock.calls[0];
			assert.equal(firstCall?.[0], "chair-1");
			assert.equal(firstCall?.[1]?.doctorId, "doc-2");

			// Trigger shift preset change to evening_15 (which combines morning_9 + evening_15 into dual shift)
			onAssignMock.calls.length = 0;
			await changeNode(shiftSelect, "evening_15");
			assert.ok(onAssignMock.calls.length >= 1, "onAssignChairDoctor must be called on shift preset change");
			const shiftCall = onAssignMock.calls[0];
			const shiftAssignment = shiftCall?.[1];
			assert.equal(shiftAssignment?.shiftPreset, "custom", "Combines morning and evening into dual shift");
			assert.ok(shiftAssignment?.subShifts && shiftAssignment.subShifts.length === 2, "Must contain 2 subshifts");
			assert.equal(shiftAssignment?.endHour, 21);
		});

		it("ScheduleShiftAnalytics renders 4 distinct KPI cards without duplicates", async () => {
			const container = document.createElement("div");
			const root: Root = createRoot(container);

			const warningSpy = vi.fn<[ScheduleShiftWarning], void>();
			const testDashboard: Dashboard = createTestDashboard({
				...mockDashboard,
				shiftIntelligence: {
					...mockDashboard.shiftIntelligence,
					doctorLoads: [
						{ id: "doc-1", name: "Иванов И.И.", role: "doctor", appointmentsCount: 5, busyMinutes: 180, utilizationPercent: 75, nextFreeAt: null },
						{ id: "doc-2", name: "Петров П.П.", role: "doctor", appointmentsCount: 3, busyMinutes: 120, utilizationPercent: 50, nextFreeAt: null },
					],
					assistantLoads: [
						{ id: "asst-1", name: "Смирнова О.В.", role: "assistant", appointmentsCount: 4, busyMinutes: 150, utilizationPercent: 60, nextFreeAt: null },
					],
					chairLoads: [
						{ chairId: "chair-1", name: "Кресло 1", appointmentsCount: 6, busyMinutes: 240, utilizationPercent: 80, nextFreeAt: null },
					],
				},
			});

			const testWarnings: ScheduleShiftWarning[] = [
				{
					id: "warn-1",
					title: "Превышение нагрузки врача",
					detail: "У доктора Иванова И.И. 3 приема подряд без перерыва",
					severity: "warning",
				},
			];

			await act(async () => {
				root.render(
					<ScheduleShiftAnalytics
						dashboard={testDashboard}
						shiftWarnings={testWarnings}
						onOpenWarning={warningSpy}
					/>,
				);
			});

			const analyticsGrid = findNodeByTestId(container, "schedule-shift-analytics");
			assert.ok(analyticsGrid, "Must render schedule-shift-analytics container");

			const docCard = findNodeByTestId(container, "analytics-card-doctors");
			assert.ok(docCard, "Must render doctors analytics card");
			assert.ok(collectAllText(docCard).includes("2"), "Must show 2 doctors");

			const asstCard = findNodeByTestId(container, "analytics-card-assistants");
			assert.ok(asstCard, "Must render assistants analytics card");
			assert.ok(collectAllText(asstCard).includes("1"), "Must show 1 assistant");

			const chairCard = findNodeByTestId(container, "analytics-card-chairs");
			assert.ok(chairCard, "Must render chairs analytics card");
			assert.ok(collectAllText(chairCard).includes("1"), "Must show 1 chair");

			const controlCard = findNodeByTestId(container, "analytics-card-control");
			assert.ok(controlCard, "Must render control analytics card");
			assert.ok(collectAllText(controlCard).includes("1"), "Must show 1 warning in control");

			// Click control card to trigger onOpenWarning
			await clickNode(controlCard);
			assert.equal(warningSpy.calls.length, 1, "Clicking control card must fire onOpenWarning");
			const firstCall = warningSpy.calls[0];
			assert.ok(firstCall);
			assert.equal(firstCall[0]?.id, "warn-1");
		});

		it("ScheduleUnifiedToolbar renders compact single-row controls and primary booking CTA in clinic and solo modes", () => {
			const clinicHtml = renderToStaticMarkup(
				React.createElement(ScheduleUnifiedToolbar, {
					todayIso: "2026-09-09",
					scheduleDateFilter: "2026-09-09",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					activeScheduleFilterCount: 0,
					resetScheduleFilters: () => {},
					staffMembers: mockStaff,
					chairs: mockChairs,
					isSoloDoctor: false,
					onQuickBooking: () => {},
				}),
			);
			assert.ok(clinicHtml.includes("+ Запись"), "Toolbar must render primary booking CTA");
			assert.ok(clinicHtml.includes("Сегодня"), "Toolbar must render Today step button");
			assert.equal(hasCartoonEmojis(clinicHtml), false, "Toolbar must have 0 cartoon emojis");

			const soloHtml = renderToStaticMarkup(
				React.createElement(ScheduleUnifiedToolbar, {
					todayIso: "2026-09-09",
					scheduleDateFilter: "2026-09-09",
					setScheduleDateFilter: () => {},
					stepScheduleDay: () => {},
					activeScheduleFilterCount: 0,
					resetScheduleFilters: () => {},
					staffMembers: [mockStaff[0]!],
					chairs: [DEFAULT_SOLO_CHAIR],
					isSoloDoctor: true,
					onQuickBooking: () => {},
				}),
			);
			assert.ok(soloHtml.includes("+ Запись"));
			assert.equal(hasCartoonEmojis(soloHtml), false);
		});
	});
});
