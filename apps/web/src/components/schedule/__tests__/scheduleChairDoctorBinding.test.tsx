/**
 * scheduleChairDoctorBinding.test.tsx
 *
 * DENTE Dental CRM — Schedule Chair Doctor Binding & Shift Allocation Test Suite
 */

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import type { Appointment, Dashboard } from "@dental/shared";
import {
	ScheduleGrid,
	DEFAULT_SOLO_CHAIR,
	CHAIR_SHIFT_PRESETS,
	formatDoctorShortName,
	type ChairDoctorShiftAssignment,
} from "../ScheduleGrid";
import {
	QuickBookingDrawer,
	resolveChairDutyDoctor,
} from "../QuickBookingDrawer";
import { resolveQuickBookingInitialValues } from "../quickBookingSlotMath";
import { DoctorChairScheduleModal } from "../DoctorChairScheduleModal";
import { ScheduleChairDoctorPopover } from "../grid/ScheduleChairDoctorPopover";
import { buildChairShiftAssignment } from "../grid/chairDuty/chairDutyAssignmentBuilder";
import {
	resolveDoctorForChairAndHour,
	resolveSuggestedDoctorForChair,
} from "../grid/chairDuty/chairDutyDoctorResolution";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { executeAssignDoctorWeek } from "../grid/useScheduleChairShiftBulkOps";
import { buildChairDoctorAssignmentsFromShifts } from "../../../ScheduleView";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Пришел",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};

const multiChairDashboard: Dashboard = createTestDashboard({
	clinicSettings: {
		profile: {
			organizationId: "clinic-test",
			clinicName: "Стоматология DENTE",
			timezone: "Europe/Moscow",
			mode: "small_clinic",
		},
		chairs: [
			{
				id: "chair-1",
				organizationId: "clinic-test",
				name: "Кабинет 1 (Терапия)",
				active: true,
				specialization: "therapist",
				room: "1",
			},
			{
				id: "chair-2",
				organizationId: "clinic-test",
				name: "Кабинет 2 (Хирургия)",
				active: true,
				specialization: "surgeon",
				room: "2",
			},
		],
		staff: [
			{
				id: "doc-1",
				organizationId: "clinic-test",
				fullName: "Иванов Иван Иванович",
				role: "doctor",
				specialties: ["therapist"],
				active: true,
			},
			{
				id: "doc-2",
				organizationId: "clinic-test",
				fullName: "Петров Петр Сергеевич",
				role: "doctor",
				specialties: ["surgeon"],
				active: true,
			},
		],
	},
	patients: [
		{
			id: "pat-1",
			fullName: "Сидоров Алексей",
			phone: "+7 999 111-22-33",
			status: "active",
		},
	],
	appointments: [],
});

const soloDoctorDashboard: Dashboard = createTestDashboard({
	clinicSettings: {
		profile: {
			organizationId: "clinic-solo",
			clinicName: "Стоматолог ИП Соловьев",
			timezone: "Europe/Moscow",
			mode: "solo_doctor",
		},
		chairs: [
			{
				id: "chair-solo",
				organizationId: "clinic-solo",
				name: "Кресло 1 (Основное)",
				active: true,
				room: "1",
			},
		],
		staff: [
			{
				id: "doc-solo",
				organizationId: "clinic-solo",
				fullName: "Соловьев Андрей Васильевич",
				role: "doctor",
				specialties: ["universal"],
				active: true,
			},
		],
	},
	patients: [
		{
			id: "pat-1",
			fullName: "Кузнецов Дмитрий",
			phone: "+7 900 333-44-55",
			status: "active",
		},
	],
	appointments: [],
});

describe("Schedule Chair Doctor Binding & Shift Allocation (Mandates 8e, 8k, 8n)", () => {
	beforeEach(() => {
		clearInMemoryStorageCache();
	});

	it("exports standard shift presets conforming to Mandate 8k (Morning, Evening, Full Day)", () => {
		assert.ok(CHAIR_SHIFT_PRESETS.length >= 3);
		assert.strictEqual(CHAIR_SHIFT_PRESETS[0]?.id, "morning");
		assert.strictEqual(CHAIR_SHIFT_PRESETS[0]?.hours, "08:00–14:00");
		assert.strictEqual(CHAIR_SHIFT_PRESETS[1]?.id, "evening");
		assert.strictEqual(CHAIR_SHIFT_PRESETS[1]?.hours, "14:00–20:00");
		assert.strictEqual(CHAIR_SHIFT_PRESETS[2]?.id, "full");
		assert.strictEqual(CHAIR_SHIFT_PRESETS[2]?.hours, "08:00–20:00");
	});

	it("formats doctor full names into clean short names correctly", () => {
		assert.strictEqual(formatDoctorShortName("Иванов Иван Иванович"), "Иванов И.И.");
		assert.strictEqual(formatDoctorShortName("Ковалев Сергей"), "Ковалев С.");
		assert.strictEqual(formatDoctorShortName("Соловьев"), "Соловьев");
		assert.strictEqual(formatDoctorShortName(""), "");
	});

	it("1 & 6 & 9 & 11 & 17 & 20. ScheduleGrid renders headers, inline '+ Кресло', sticky time column, and specialization suggestions", () => {
		const html = renderToStaticMarkup(
			React.createElement(ScheduleGrid, {
				dashboard: multiChairDashboard,
				dateKey: "2026-09-07",
				appointments: [],
				onSlotClick: () => {},
				onAppointmentClick: () => {},
				patientName: (_, id) => (id ? "Пациент" : "—"),
				formatTime: (iso: string) => iso.slice(11, 16),
				toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
				appointmentLabels: mockAppointmentLabels,
			}),
		);

		assert.ok(html.includes('data-testid="chair-header-chair-1"'));
		assert.ok(html.includes('data-testid="btn-assign-doctor-chair-1"'));
		assert.ok(html.includes('data-testid="btn-grid-inline-add-chair"'));
		assert.ok(html.includes("+ Кресло"));
		assert.ok(html.includes('data-testid="btn-quick-assign-chair-1"'));
		assert.ok(html.includes("Иванов И.И."));
		assert.ok(html.includes('data-testid="btn-quick-assign-chair-2"'));
		assert.ok(html.includes("Петров П.С."));
		assert.ok(html.includes("sticky left-0 z-20 bg-[var(--paper-soft)]"));
		assert.ok(html.includes("sticky left-0 z-10 bg-[var(--paper)]"));
		assert.ok(html.includes("min-h-[44px]"));

		const suggested1 = resolveSuggestedDoctorForChair(
			"chair-1",
			multiChairDashboard.clinicSettings.chairs,
			multiChairDashboard.clinicSettings.staff,
		);
		const suggested2 = resolveSuggestedDoctorForChair(
			"chair-2",
			multiChairDashboard.clinicSettings.chairs,
			multiChairDashboard.clinicSettings.staff,
		);
		assert.strictEqual(suggested1?.id, "doc-1");
		assert.strictEqual(suggested2?.id, "doc-2");
		assert.strictEqual(resolveSuggestedDoctorForChair("chair-1", [], []), null);
	});

	it("2 & 7 & 10. DoctorChairScheduleModal & buildChairShiftAssignment support morning, two_shifts, quick-switch & unassign", () => {
		const closedModal = renderToStaticMarkup(
			React.createElement(DoctorChairScheduleModal, {
				isOpen: false,
				onClose: () => {},
				chair: multiChairDashboard.clinicSettings.chairs[0] ?? null,
				doctors: multiChairDashboard.clinicSettings.staff,
				dateKey: "2026-09-07",
				onAssign: () => {},
			}),
		);
		assert.strictEqual(closedModal, "");

		const initialAssignment = buildChairShiftAssignment(
			"chair-1",
			"doc-1",
			"full",
			multiChairDashboard.clinicSettings.staff,
			{},
		);
		assert.strictEqual(initialAssignment.shiftHours, "08:00–20:00");

		const morningAssignment = buildChairShiftAssignment(
			"chair-1",
			"doc-2",
			"morning",
			multiChairDashboard.clinicSettings.staff,
			{},
		);
		assert.strictEqual(morningAssignment.doctorId, "doc-2");
		assert.strictEqual(morningAssignment.shiftPreset, "morning");
		assert.strictEqual(morningAssignment.shiftHours, "08:00–14:00");

		const twoShiftAssignment = buildChairShiftAssignment(
			"chair-1",
			"doc-1",
			"two_shifts",
			multiChairDashboard.clinicSettings.staff,
			{},
			"doc-2",
		);
		assert.strictEqual(twoShiftAssignment.subShifts?.length, 2);
		assert.strictEqual(twoShiftAssignment.subShifts?.[0]?.doctorId, "doc-1");
		assert.strictEqual(twoShiftAssignment.subShifts?.[1]?.doctorId, "doc-2");

		const modalHtml = renderToStaticMarkup(
			React.createElement(DoctorChairScheduleModal, {
				isOpen: true,
				onClose: () => {},
				chair: multiChairDashboard.clinicSettings.chairs[0] ?? null,
				doctors: multiChairDashboard.clinicSettings.staff,
				dateKey: "2026-09-07",
				currentAssignment: initialAssignment,
				onAssign: () => {},
			}),
		);

		assert.ok(modalHtml.includes('data-testid="chair-doctor-assignment-modal"'));
		assert.ok(modalHtml.includes('data-testid="select-chair-doctor"'));
		assert.ok(modalHtml.includes('data-testid="shift-preset-morning"'));
		assert.ok(modalHtml.includes('data-testid="btn-confirm-chair-doctor"'));
		assert.ok(modalHtml.includes('data-testid="doctor-quick-switch-pills"'));
		assert.ok(modalHtml.includes('data-testid="btn-quick-select-doctor-doc-2"'));
		assert.ok(modalHtml.includes('data-testid="btn-unassign-chair-doctor"'));
		assert.ok(modalHtml.includes("Снять назначение"));
	});

	it("3 & 13. resolveDoctorForChairAndHour returns shift doctor inside hours and null outside or unassigned", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Иванов Иван Иванович",
				doctorSpecialty: "Терапевт",
				shiftPreset: "morning",
				shiftLabel: "Утро 08:00–14:00",
				shiftHours: "08:00–14:00",
				startHour: 8,
				endHour: 14,
			},
		};

		assert.strictEqual(resolveDoctorForChairAndHour("chair-1", "10:00", assignments), "doc-1");
		assert.strictEqual(resolveDoctorForChairAndHour("chair-1", "17:00", assignments), null);
		assert.strictEqual(resolveDoctorForChairAndHour("chair-2", "10:00", assignments), null);
	});

	it("4 & 5 & 8 & 14 & 18 & 19 & 21 & 22. Duty doctor resolution, solo defaults, override note & initial slot values", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Иванов Иван Иванович",
				shiftPreset: "morning",
				shiftLabel: "08:00–14:00",
				shiftHours: "08:00–14:00",
				startHour: 8,
				endHour: 14,
			},
			"chair-2": {
				chairId: "chair-2",
				doctorId: "doc-2",
				doctorName: "Петров Петр Сергеевич",
				shiftPreset: "evening",
				shiftLabel: "14:00–20:00",
				shiftHours: "14:00–20:00",
				startHour: 14,
				endHour: 20,
			},
		};

		// 4: Explicit doctorUserId in initialSlot wins
		const explicitInit = resolveQuickBookingInitialValues({
			initialSlot: { dateKey: "2026-09-07", startTime: "11:00", chairId: "chair-1", doctorUserId: "doc-2" },
			editingAppt: null,
			doctors: multiChairDashboard.clinicSettings.staff,
			chairs: multiChairDashboard.clinicSettings.chairs,
			chairDoctorAssignments: assignments,
			isSoloClinic: false,
			toLocal: (iso) => iso.slice(0, 16),
		});
		assert.strictEqual(explicitInit.initDoctor, "doc-2");

		// 5: Solo doctor mode auto-defaults doctor and falls back to DEFAULT_SOLO_CHAIR when chairs empty
		const soloInit = resolveQuickBookingInitialValues({
			initialSlot: { dateKey: "2026-09-07", startTime: "10:00" },
			editingAppt: null,
			doctors: soloDoctorDashboard.clinicSettings.staff,
			chairs: [],
			isSoloClinic: true,
			toLocal: (iso) => iso.slice(0, 16),
		});
		assert.strictEqual(soloInit.initDoctor, "doc-solo");
		assert.strictEqual(soloInit.initChair, DEFAULT_SOLO_CHAIR.id);

		// 18 & 19: Chair without explicit doctor auto-populates duty doctor for that chair & time
		const chair2Init = resolveQuickBookingInitialValues({
			initialSlot: { dateKey: "2026-09-07", startTime: "15:00", chairId: "chair-2" },
			editingAppt: null,
			doctors: multiChairDashboard.clinicSettings.staff,
			chairs: multiChairDashboard.clinicSettings.chairs,
			chairDoctorAssignments: assignments,
			isSoloClinic: false,
			toLocal: (iso) => iso.slice(0, 16),
		});
		assert.strictEqual(chair2Init.initDoctor, "doc-2");

		// 21: Resolves doctor by initialSlot.doctorName when doctorUserId is omitted
		const byNameInit = resolveQuickBookingInitialValues({
			initialSlot: {
				dateKey: "2026-09-07",
				startTime: "10:00",
				chairId: "chair-1",
				doctorName: "Петров Петр Сергеевич",
			},
			editingAppt: null,
			doctors: multiChairDashboard.clinicSettings.staff,
			chairs: multiChairDashboard.clinicSettings.chairs,
			isSoloClinic: false,
			toLocal: (iso) => iso.slice(0, 16),
		});
		assert.strictEqual(byNameInit.initDoctor, "doc-2");

		// 8 & 22: QuickBookingDrawer renders duty-doctor-badge on match and override note on doctor mismatch
		const matchHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: multiChairDashboard,
				chairDoctorAssignments: assignments,
				initialSlot: {
					dateKey: "2026-09-07",
					startTime: "10:00",
					chairId: "chair-1",
					doctorUserId: "doc-1",
				},
			}),
		);
		assert.ok(matchHtml.includes('data-testid="duty-doctor-badge"'));
		assert.ok(matchHtml.includes("Дежурный врач: Иванов И.И."));
		assert.equal(matchHtml.includes('data-testid="duty-doctor-override-note"'), false);

		const overrideAppt = createTestAppointment({
			id: "appt-override",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-2",
			chairId: "chair-1",
			startsAt: "2026-09-07T10:00:00.000Z",
			endsAt: "2026-09-07T10:30:00.000Z",
			status: "confirmed",
		});
		const overrideHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: () => {},
				dashboard: multiChairDashboard,
				chairDoctorAssignments: assignments,
				editingAppointment: overrideAppt,
				toDateTimeLocalValue: () => "2026-09-07T10:00",
				fromDateTimeLocalValue: () => "2026-09-07T10:00:00.000Z",
			}),
		);
		assert.ok(overrideHtml.includes('data-testid="duty-doctor-override-note"'));
		assert.ok(overrideHtml.includes("Запись создается к выбранному врачу"));
	});

	it("12. buildChairDoctorAssignmentsFromShifts preserves morning + evening shifts for the same chair in subShifts", () => {
		const shifts = [
			{
				id: "shift-1",
				doctorId: "doc-1",
				doctorName: "Иванов Иван Иванович",
				doctorRole: "therapist" as const,
				assistantId: null,
				assistantName: null,
				cabinetId: "chair-1",
				chairId: "chair-1",
				dateIso: "2026-09-07",
				archetypeId: "morning_shift" as const,
				startTime: "08:00",
				endTime: "14:00",
				durationHours: 6,
				breakMinutes: 0,
				isNight: false,
				nightHours: 0,
				status: "scheduled" as const,
			},
			{
				id: "shift-2",
				doctorId: "doc-2",
				doctorName: "Петров Петр Петрович",
				doctorRole: "orthopedist" as const,
				assistantId: null,
				assistantName: null,
				cabinetId: "chair-1",
				chairId: "chair-1",
				dateIso: "2026-09-07",
				archetypeId: "evening_shift" as const,
				startTime: "14:00",
				endTime: "20:00",
				durationHours: 6,
				breakMinutes: 0,
				isNight: false,
				nightHours: 0,
				status: "scheduled" as const,
			},
		];

		const assignments = buildChairDoctorAssignmentsFromShifts(shifts, "2026-09-07");
		const chair1 = assignments["chair-1"];
		assert.ok(chair1);
		assert.strictEqual(chair1.subShifts?.length, 2);
		assert.strictEqual(chair1.subShifts?.[0]?.doctorId, "doc-1");
		assert.strictEqual(chair1.subShifts?.[0]?.shiftHours, "08:00–14:00");
		assert.strictEqual(chair1.subShifts?.[1]?.doctorId, "doc-2");
		assert.strictEqual(chair1.subShifts?.[1]?.shiftHours, "14:00–20:00");
		assert.ok(chair1.shiftLabel.includes("Иванов И.И."));
		assert.ok(chair1.shiftLabel.includes("Петров П.П."));
	});

	it("15. resolveChairDutyDoctor distinguishes morning vs evening doctors and returns null off-hours", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Иванов / Петров",
				shiftPreset: "custom",
				shiftLabel: "08–14: Иванов И.И. / 14–20: Петров П.П.",
				shiftHours: "08:00–14:00 & 14:00–20:00",
				startHour: 8,
				endHour: 20,
				subShifts: [
					{
						doctorId: "doc-1",
						doctorName: "Иванов Иван Иванович",
						startHour: 8,
						endHour: 14,
						shiftHours: "08:00–14:00",
					},
					{
						doctorId: "doc-2",
						doctorName: "Петров Петр Петрович",
						startHour: 14,
						endHour: 20,
						shiftHours: "14:00–20:00",
					},
				],
			},
		};

		const morningDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T10:00", assignments);
		assert.strictEqual(morningDuty.doctorId, "doc-1");
		assert.strictEqual(morningDuty.shiftHours, "08:00–14:00");

		const eveningDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T16:00", assignments);
		assert.strictEqual(eveningDuty.doctorId, "doc-2");
		assert.strictEqual(eveningDuty.shiftHours, "14:00–20:00");

		const nightDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T22:00", assignments);
		assert.strictEqual(nightDuty.doctorId, null);
	});

	it("16. ScheduleGrid renders multi-shift headers 08:00–14:00 / 14:00–20:00 and active ● На смене badge", (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-07T07:30:00.000Z") });
		try {
			const assignments: Record<string, ChairDoctorShiftAssignment> = {
				"chair-1": {
					chairId: "chair-1",
					doctorId: "doc-1",
					doctorName: "Иванов / Петров",
					shiftPreset: "custom",
					shiftLabel: "08:00–14:00 & 14:00–20:00",
					shiftHours: "08:00–14:00 & 14:00–20:00",
					startHour: 8,
					endHour: 20,
					subShifts: [
						{
							doctorId: "doc-1",
							doctorName: "Иванов Иван Иванович",
							startHour: 8,
							endHour: 14,
							shiftHours: "08:00–14:00",
						},
						{
							doctorId: "doc-2",
							doctorName: "Петров Петр Петрович",
							startHour: 14,
							endHour: 20,
							shiftHours: "14:00–20:00",
						},
					],
				},
			};

			const html = renderToStaticMarkup(
				React.createElement(ScheduleGrid, {
					dashboard: multiChairDashboard,
					dateKey: "2026-09-07",
					appointments: [],
					onSlotClick: () => {},
					onAppointmentClick: () => {},
					patientName: (_, id) => (id ? "Пациент" : "—"),
					formatTime: (iso: string) => iso.slice(11, 16),
					toDateTimeLocalValue: () => "2026-09-07T10:00",
					appointmentLabels: mockAppointmentLabels,
					chairDoctorAssignments: assignments,
				}),
			);

			assert.ok(html.includes("08:00–14:00:"));
			assert.ok(html.includes("14:00–20:00:"));
			assert.equal(/☀️|🌙/.test(html), false);
			assert.ok(html.includes("whitespace-nowrap"));
			assert.ok(html.includes("● На смене"));
			assert.ok(html.includes('data-testid="chair-duty-morning-badge-chair-1"'));
			assert.equal(html.includes('data-testid="chair-duty-evening-badge-chair-1"'), false);
		} finally {
			t.mock.timers.reset();
		}
	});

	it("23. ScheduleChairDoctorPopover renders shift presets cleanly & executeAssignDoctorWeek populates Mon–Fri storage", () => {
		const popoverHtml = renderToStaticMarkup(
			React.createElement(ScheduleChairDoctorPopover, {
				chair: { id: "chair-1", name: "Кабинет 1 (Терапия)" },
				doctors: multiChairDashboard.clinicSettings.staff,
				assignment: undefined,
				suggestedDoctor: multiChairDashboard.clinicSettings.staff[0] ?? null,
				hasDoctor: false,
				dateKey: "2026-09-07",
				dashboard: multiChairDashboard,
				onClose: () => {},
				handleConfirmAssignDoctor: () => {},
				handleAssignDoctorWeek: () => {},
				handleAssignDoctorMonth: () => {},
				handleQuickSubstituteDoctor: () => {},
				handleBindDoctorToChair: () => {},
				handleUnassignDoctor: () => {},
				openAssignModal: () => {},
			}),
		);

		for (const testId of [
			"chair-doctor-quick-popover-chair-1",
			"chair-popover-shift-morning-chair-1",
			"chair-popover-shift-evening-chair-1",
			"chair-popover-shift-full-chair-1",
			"chair-popover-shift-week-chair-1",
		]) {
			assert.ok(popoverHtml.includes(`data-testid="${testId}"`), `Expected ${testId}`);
		}
		assert.ok(popoverHtml.includes("Утро 08:00–14:00"));
		assert.ok(popoverHtml.includes("Вечер 14:00–20:00"));
		assert.ok(popoverHtml.includes("Весь день 08:00–20:00"));
		assert.ok(popoverHtml.includes("На всю неделю (Пн–Пт)"));
		assert.equal(/☀️|🌙|🏢|📅/.test(popoverHtml), false);

		const store = new Map<string, string>();
		const prevWin = Reflect.get(globalThis, "window");
		const prevStorage = Reflect.get(globalThis, "localStorage");
		const fakeStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => {
				store.set(k, v);
			},
			removeItem: (k: string) => {
				store.delete(k);
			},
			clear: () => store.clear(),
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			get length() {
				return store.size;
			},
		};
		Reflect.set(globalThis, "window", { localStorage: fakeStorage });
		Reflect.set(globalThis, "localStorage", fakeStorage);

		try {
			const callbacks: Array<{ chairId: string; shiftHours: string | undefined }> = [];
			const res = executeAssignDoctorWeek({
				chairId: "chair-1",
				docId: "doc-1",
				fullWeek: false,
				doctors: multiChairDashboard.clinicSettings.staff,
				effectiveChairs: multiChairDashboard.clinicSettings.chairs,
				dateKey: "2026-09-07",
				staffList: multiChairDashboard.clinicSettings.staff,
				setLocalChairAssignments: () => {},
				onAssignChairDoctor: (cId, assignment) => {
					callbacks.push({ chairId: cId, shiftHours: assignment?.shiftHours });
				},
			});

			assert.ok(res);
			assert.strictEqual(res.shiftHours, "08:00–20:00");
			assert.strictEqual(callbacks.length, 1);
			assert.ok(store.get(buildOrgScopedStorageKey("dente_chair_doctor_assignments_2026-09-07"))?.includes("chair-1"));
			assert.ok(store.get(buildOrgScopedStorageKey("dente_chair_doctor_assignments_2026-09-11"))?.includes("chair-1"));

			// Negative case: empty doctors list returns null safely without writing storage
			const noDocRes = executeAssignDoctorWeek({
				chairId: "chair-1",
				docId: "doc-missing",
				doctors: [],
				effectiveChairs: multiChairDashboard.clinicSettings.chairs,
				dateKey: "2026-09-07",
				setLocalChairAssignments: () => {},
			});
			assert.strictEqual(noDocRes, null);
		} finally {
			Reflect.set(globalThis, "window", prevWin);
			Reflect.set(globalThis, "localStorage", prevStorage);
		}
	});
});
