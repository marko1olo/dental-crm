import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	calculateChairUtilization,
	calculateShiftDurationHours,
	calculateStaffRosterStats,
	createDefaultWeeklySchedule,
	detectRosterConflicts,
	doIntervalsOverlap,
	type DoctorShift,
	generatePrintableRosterHtml,
	getIsoWeekKey,
	minutesToTimeString,
	timeStringToMinutes,
} from "./doctorShiftRosterEngine";
import {
	ANNUAL_NORM_TOTALS_2026,
	CLINIC_CABINETS_CATALOG,
	DEFAULT_CLINIC_STAFF,
	MEDICAL_STAFF_ROLES,
	RUSSIAN_PRODUCTION_CALENDAR_2026,
	SHIFT_ARCHETYPES,
	type StaffMember,
} from "./doctorShiftRosterPresets";
import { DoctorShiftRosterModal } from "./DoctorShiftRosterModal";
import { buildBreakMinuteOptions } from "./DoctorShiftDrawer";

describe("DoctorShiftRoster — Time & Shift Duration Arithmetic", () => {
	it("parses time strings to minutes and converts back correctly", () => {
		assert.equal(timeStringToMinutes("00:00"), 0);
		assert.equal(timeStringToMinutes("08:30"), 510);
		assert.equal(timeStringToMinutes("14:30"), 870);
		assert.equal(timeStringToMinutes("23:59"), 1439);
		assert.equal(timeStringToMinutes("invalid"), 0);

		assert.equal(minutesToTimeString(0), "00:00");
		assert.equal(minutesToTimeString(510), "08:30");
		assert.equal(minutesToTimeString(870), "14:30");
		assert.equal(minutesToTimeString(1439), "23:59");
	});

	it("calculates standard daytime shift duration without breaks", () => {
		const { durationHours, nightHours } = calculateShiftDurationHours("08:30", "14:30", 0);
		assert.equal(durationHours, 6.0);
		assert.equal(nightHours, 0);
	});

	it("deducts lunch break minutes from total duration", () => {
		const { durationHours, nightHours } = calculateShiftDurationHours("09:00", "17:00", 60);
		// 8 hours total minus 1 hour lunch = 7.0 hours
		assert.equal(durationHours, 7.0);
		assert.equal(nightHours, 0);

		assert.equal(calculateShiftDurationHours("08:30", "14:30", 0).durationHours, 6.0);
		assert.equal(calculateShiftDurationHours("08:30", "14:30", 30).durationHours, 5.5);
		assert.equal(calculateShiftDurationHours("08:30", "14:30", 45).durationHours, 5.25);
		assert.equal(calculateShiftDurationHours("08:30", "14:30", 20).durationHours, 5.67);
	});

	it("builds break minute options with standard presets and preserves custom template values", () => {
		const standard = buildBreakMinuteOptions(30);
		assert.deepEqual(
			standard.map((o) => o.value),
			["0", "15", "30", "45", "60"],
		);
		const withCustom = buildBreakMinuteOptions(20);
		assert.deepEqual(
			withCustom.map((o) => o.value),
			["0", "15", "20", "30", "45", "60"],
		);
		assert.equal(withCustom.find((o) => o.value === "20")?.label, "20 мин");
	});

	it("accurately computes night hours (22:00 to 06:00 per TK RF Article 96) for overnight shifts", () => {
		// Overnight shift: 20:00 to 08:00 (12 hours total)
		// Night portion is 22:00 to 06:00 = 8.0 hours
		const { durationHours, nightHours } = calculateShiftDurationHours("20:00", "08:00", 0);
		assert.equal(durationHours, 12.0);
		assert.equal(nightHours, 8.0);
	});

	it("detects time interval overlaps on the same day and across midnight", () => {
		// Disjoint morning and evening
		assert.equal(doIntervalsOverlap("08:30", "14:30", "14:30", "20:30"), false);
		// Overlapping daytime
		assert.equal(doIntervalsOverlap("08:30", "15:00", "14:00", "20:30"), true);
		// Complete containment
		assert.equal(doIntervalsOverlap("08:00", "20:00", "10:00", "14:00"), true);
	});

	it("computes ISO week keys correctly", () => {
		assert.equal(getIsoWeekKey("2026-08-24"), "2026-W35");
		assert.equal(getIsoWeekKey("2026-01-01"), "2026-W01");
	});
});

describe("DoctorShiftRoster — Statutory Production Calendar & Shift Archetypes", () => {
	it("verifies 2026 Russian Production Calendar month norms for 33h medical week (ТК РФ ст. 350)", () => {
		for (let m = 1; m <= 12; m++) {
			const monthNorm = RUSSIAN_PRODUCTION_CALENDAR_2026[m];
			assert.ok(monthNorm, `Month ${m} must exist in 2026 production calendar`);
			assert.ok(monthNorm.normHours33 > 0);
			assert.ok(monthNorm.workingDays > 0);
		}

		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[1]!.normHours33, 99.0);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[2]!.normHours33, 124.4);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[3]!.normHours33, 138.6);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[4]!.normHours33, 144.2);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[5]!.normHours33, 124.4);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[7]!.normHours33, 151.8);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[8]!.normHours33, 138.6);
		assert.equal(RUSSIAN_PRODUCTION_CALENDAR_2026[11]!.normHours33, 131.0);

		assert.equal(ANNUAL_NORM_TOTALS_2026.totalWorkDays, 247);
		assert.equal(ANNUAL_NORM_TOTALS_2026.totalPreHolidayDays, 6);
		assert.equal(ANNUAL_NORM_TOTALS_2026.totalNormHours33, 1624.2);
	});

	it("verifies shift archetypes, staff roles, and clinic cabinets catalog", () => {
		assert.equal(SHIFT_ARCHETYPES.morning_shift.durationHours, 6.0);
		assert.equal(SHIFT_ARCHETYPES.morning_shift.startTime, "08:30");
		assert.equal(SHIFT_ARCHETYPES.morning_shift.endTime, "14:30");
		assert.equal(SHIFT_ARCHETYPES.morning_shift.t13Code, "Я");

		assert.equal(SHIFT_ARCHETYPES.evening_shift.durationHours, 6.0);
		assert.equal(SHIFT_ARCHETYPES.saturday_shift.durationHours, 7.0);
		assert.equal(SHIFT_ARCHETYPES.sunday_duty.durationHours, 6.0);
		assert.equal(SHIFT_ARCHETYPES.night_duty.durationHours, 12.0);
		assert.equal(SHIFT_ARCHETYPES.night_duty.nightHours, 8.0);
		assert.equal(SHIFT_ARCHETYPES.night_duty.t13Code, "Н");
		assert.equal(SHIFT_ARCHETYPES.sick_leave.t13Code, "Б");
		assert.equal(SHIFT_ARCHETYPES.vacation.t13Code, "ОТ");

		assert.equal(MEDICAL_STAFF_ROLES.therapist.standardWeeklyHours, 33);
		assert.equal(MEDICAL_STAFF_ROLES.surgeon.standardWeeklyHours, 33);
		assert.equal(MEDICAL_STAFF_ROLES.surgeon.requiresAssistant, false);
		assert.equal(MEDICAL_STAFF_ROLES.assistant.isAssistant, true);

		assert.equal(CLINIC_CABINETS_CATALOG.length, 4);
		assert.equal(CLINIC_CABINETS_CATALOG[0]!.chairs.length, 2);
	});
});

describe("DoctorShiftRoster — Conflict & Labor Law Detection", () => {
	const mockDoctor: StaffMember = {
		id: "doc-1",
		fullName: "Иванов Иван Иванович",
		shortName: "Иванов И.И.",
		role: "therapist",
		tabNumber: "001",
		isDoctor: true,
		isAssistant: false,
		weeklyHourLimit: 33.0,
		avatarColor: "#0284c7",
	};

	const mockSurgeon: StaffMember = {
		id: "doc-2",
		fullName: "Петров Петр Петрович",
		shortName: "Петров П.П.",
		role: "surgeon",
		tabNumber: "002",
		isDoctor: true,
		isAssistant: false,
		weeklyHourLimit: 33.0,
		avatarColor: "#dc2626",
	};

	const mockAssistant: StaffMember = {
		id: "asst-1",
		fullName: "Смирнова Анна Сергеевна",
		shortName: "Смирнова А.С.",
		role: "assistant",
		tabNumber: "003",
		isDoctor: false,
		isAssistant: true,
		weeklyHourLimit: 39.0,
		avatarColor: "#16a34a",
	};

	it("detects doctor double booking across different chairs at overlapping times", () => {
		const shift1: DoctorShift = {
			id: "s1",
			doctorId: "doc-1",
			doctorName: "Иванов И.И.",
			doctorRole: "therapist",
			assistantId: null,
			assistantName: null,
			cabinetId: "cab-1",
			chairId: "chair-1a",
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "08:30",
			endTime: "14:30",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const shift2: DoctorShift = {
			id: "s2",
			doctorId: "doc-1", // SAME DOCTOR
			doctorName: "Иванов И.И.",
			doctorRole: "therapist",
			assistantId: null,
			assistantName: null,
			cabinetId: "cab-2",
			chairId: "chair-2a",
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "10:00", // OVERLAPS with 08:30-14:30
			endTime: "16:00",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const conflicts = detectRosterConflicts([shift1, shift2], [mockDoctor]);
		const docDoubleBooking = conflicts.find((c) => c.type === "doctor_double_booking");
		assert.ok(docDoubleBooking, "Should flag doctor_double_booking");
		assert.equal(docDoubleBooking?.severity, "error");
	});

	it("detects chair collision when 2 doctors are assigned to the same chair at overlapping times", () => {
		const shift1: DoctorShift = {
			id: "s1",
			doctorId: "doc-1",
			doctorName: "Иванов И.И.",
			doctorRole: "therapist",
			assistantId: null,
			assistantName: null,
			cabinetId: "cab-1",
			chairId: "chair-1a", // SAME CHAIR
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "08:30",
			endTime: "14:30",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const shift2: DoctorShift = {
			id: "s2",
			doctorId: "doc-2", // DIFFERENT DOCTOR
			doctorName: "Петров П.П.",
			doctorRole: "therapist",
			assistantId: null,
			assistantName: null,
			cabinetId: "cab-1",
			chairId: "chair-1a", // SAME CHAIR
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "12:00", // OVERLAPS with 08:30-14:30
			endTime: "18:00",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const conflicts = detectRosterConflicts([shift1, shift2], [mockDoctor, mockSurgeon]);
		const chairCollision = conflicts.find((c) => c.type === "chair_double_booking");
		assert.ok(chairCollision, "Should flag chair_double_booking");
		assert.equal(chairCollision?.severity, "error");
	});

	it("detects assistant double booking across two doctors", () => {
		const shift1: DoctorShift = {
			id: "s1",
			doctorId: "doc-1",
			doctorName: "Иванов И.И.",
			doctorRole: "therapist",
			assistantId: "asst-1", // SAME ASSISTANT
			assistantName: "Смирнова А.С.",
			cabinetId: "cab-1",
			chairId: "chair-1a",
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "08:30",
			endTime: "14:30",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const shift2: DoctorShift = {
			id: "s2",
			doctorId: "doc-2",
			doctorName: "Петров П.П.",
			doctorRole: "surgeon",
			assistantId: "asst-1", // SAME ASSISTANT
			assistantName: "Смирнова А.С.",
			cabinetId: "cab-2",
			chairId: "chair-2a",
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "09:00",
			endTime: "15:00",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const conflicts = detectRosterConflicts([shift1, shift2], [mockDoctor, mockSurgeon, mockAssistant]);
		const asstConflict = conflicts.find((c) => c.type === "assistant_double_booking");
		assert.notEqual(asstConflict, undefined, "Should flag assistant_double_booking");
		assert.equal(asstConflict?.severity, "error");
		assert.equal(asstConflict?.message.includes("Смирнова"), true);
	});

	it("warns when a surgical shift has no assigned assistant", () => {
		const surgeryShift: DoctorShift = {
			id: "surg-1",
			doctorId: "doc-2",
			doctorName: "Петров П.П.",
			doctorRole: "surgeon",
			assistantId: null, // NO ASSISTANT
			assistantName: null,
			cabinetId: "cab-2",
			chairId: "chair-2a",
			dateIso: "2026-08-24",
			archetypeId: "morning_shift",
			startTime: "08:30",
			endTime: "14:30",
			durationHours: 6.0,
			breakMinutes: 0,
			isNight: false,
			nightHours: 0,
			status: "scheduled",
		};

		const conflicts = detectRosterConflicts([surgeryShift], [mockSurgeon]);
		const noAsst = conflicts.find((c) => c.type === "no_assistant_for_surgery");
		assert.ok(noAsst, "Should warn about surgery without assistant");
		assert.equal(noAsst?.severity, "warning");
	});

	it("flags weekly overtime exceeding statutory 33-hour norm (TK RF Art. 350)", () => {
		// Create 7 shifts of 6 hours in the same ISO week = 42.0 hours (exceeds 33.0 limit)
		const shifts: DoctorShift[] = ["2026-08-24", "2026-08-25", "2026-08-26", "2026-08-27", "2026-08-28", "2026-08-29", "2026-08-30"].map(
			(dateIso, idx) => ({
				id: `ot-${idx}`,
				doctorId: "doc-1",
				doctorName: "Иванов И.И.",
				doctorRole: "therapist",
				assistantId: null,
				assistantName: null,
				cabinetId: "cab-1",
				chairId: "chair-1a",
				dateIso,
				archetypeId: "morning_shift",
				startTime: "08:30",
				endTime: "14:30",
				durationHours: 6.0,
				breakMinutes: 0,
				isNight: false,
				nightHours: 0,
				status: "scheduled",
			}),
		);

		const conflicts = detectRosterConflicts(shifts, [mockDoctor]);
		const overtime = conflicts.find((c) => c.type === "weekly_overtime_tk_rf");
		assert.ok(overtime, "Should detect weekly overtime violation");
		assert.equal(overtime?.severity, "warning");
	});
});

describe("DoctorShiftRoster — Staff Statistics & T-13 Matrix", () => {
	it("calculates staff roster statistics with norm delta for August 2026", () => {
		const staff = DEFAULT_CLINIC_STAFF;
		const defaultShifts = createDefaultWeeklySchedule("2026-08-24", staff, CLINIC_CABINETS_CATALOG);
		const stats = calculateStaffRosterStats(staff, defaultShifts, 2026, 8);

		assert.ok(stats.length > 0);
		const firstDoc = stats.find((s) => s.isDoctor);
		assert.ok(firstDoc);
		// August 2026 has working days per production calendar
		assert.ok(firstDoc.monthNormHours > 0);
		assert.ok(typeof firstDoc.totalScheduledHours === "number");
	});

	it("verifies schedule roster autonomy: clean schedule without bureaucratic Soviet Goskomstat T-13 simulation", () => {
		const staff = DEFAULT_CLINIC_STAFF.slice(0, 3);
		const defaultShifts = createDefaultWeeklySchedule("2026-08-24", staff, CLINIC_CABINETS_CATALOG);
		assert.ok(defaultShifts.length > 0);
		for (const shift of defaultShifts) {
			assert.ok(shift.doctorId);
			assert.ok(shift.dateIso);
			assert.ok(shift.startTime && shift.endTime);
		}
	});

	it("calculates chair utilization metrics and heat levels accurately", () => {
		const cabinets = CLINIC_CABINETS_CATALOG;
		const defaultShifts = createDefaultWeeklySchedule("2026-08-24", DEFAULT_CLINIC_STAFF, cabinets);
		const mockAppointments = [
			{
				chairId: "chair-1a",
				startsAt: "2026-08-24T08:30:00Z",
				endsAt: "2026-08-24T12:30:00Z", // 240 mins booked
			},
		];

		const utilization = calculateChairUtilization(defaultShifts, mockAppointments, "2026-08-24", cabinets);
		assert.ok(utilization.length > 0);
		const chair1a = utilization.find((u) => u.chairId === "chair-1a");
		assert.ok(chair1a);
		assert.ok(chair1a.bookedAppointmentMinutes >= 240);
		assert.ok(chair1a.utilizationRatePercent > 0);
		assert.ok(["empty", "cold", "optimal", "peak", "overload"].includes(chair1a.heatLevel));
	});

	it("generates printable HTML roster document without crashing", () => {
		const html = generatePrintableRosterHtml(
			[],
			"2026-08-24",
			"2026-08-30",
			'ООО "Денте Клиник"',
			CLINIC_CABINETS_CATALOG,
		);
		assert.ok(html.includes("<!DOCTYPE html>"));
		assert.ok(html.includes("ГРАФИК СМЕННОСТИ"));
		assert.ok(html.includes("ООО &quot;Денте Клиник&quot;"));
		assert.equal(html.includes('ООО "Денте Клиник"'), false);
	});
});

describe("DoctorShiftRosterModal — Component Rendering", () => {
	it("renders DoctorShiftRosterModal structure with header, tabs and KPI cards", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftRosterModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: 'ООО "Денте Клиник"',
			}),
		);

		assert.ok(html.includes("График сменности и табель учета врачей"));
		assert.ok(html.includes("По кабинетам"));
		assert.ok(html.includes("Расписание врачей"));
		assert.ok(html.includes("Учет рабочих смен врача") || html.includes("Табель учёта времени") || html.includes("Табель Т-13"));
		assert.ok(html.includes("Загрузка кресел"));
		assert.ok(html.includes("Смен на неделю"));
		assert.ok(html.includes("Ассистентские пары"));
	});

	it("returns null when isOpen is false", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftRosterModal, {
				isOpen: false,
				onClose: () => {},
			}),
		);

		assert.equal(html, "");
	});

	it("renders quick shift edit drawer with 44px touch targets, design tokens, and no inline styles", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftRosterModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: 'ООО "Денте Клиник"',
				initialEditingShift: {
					id: "test-shift-1",
					doctorId: DEFAULT_CLINIC_STAFF[0]?.id || "doc-1",
					doctorName: "Иванов И.И.",
					doctorRole: "therapist",
					assistantId: null,
					assistantName: null,
					cabinetId: "cab-1",
					chairId: "chair-1a",
					dateIso: "2026-08-24",
					archetypeId: "morning_shift",
					startTime: "08:30",
					endTime: "14:30",
					durationHours: 6.0,
					breakMinutes: 0,
					isNight: false,
					nightHours: 0,
					customNotes: "Только терапия",
					status: "scheduled",
				},
			}),
		);

		// Drawer presence (DenteDrawer UI Kit 2.0)
		assert.ok(html.includes("Редактирование смены"));
		assert.ok(
			html.includes("roster-drawer-panel") ||
				html.includes('data-testid="doctor-shift-drawer-overlay"'),
		);

		// 44x44px touch-target close button
		assert.ok(html.includes("min-h-[44px]") && html.includes("min-w-[44px]"));
		assert.ok(html.includes('aria-label="Закрыть"') || html.includes('aria-label="Закрыть панель"'));

		// Strict design system tokens & 44px min-height on inputs and selects (UI Kit 2.0)
		assert.ok(
			html.includes("border-[var(--line)]") && html.includes("text-[var(--ink)]"),
			"Must apply design system tokens to form fields",
		);
		assert.ok(html.includes("min-h-[44px]"), "Form inputs must have min-h-[44px] touch target");

		// Values properly populated
		assert.ok(html.includes("2026-08-24"));
		assert.ok(html.includes("08:30"));
		assert.ok(html.includes("14:30"));
		assert.ok(html.includes("Только терапия"));

		// Break duration select (DF-BUG-03b)
		assert.ok(html.includes("Перерыв"));
		assert.ok(html.includes('data-testid="shift-break-minutes-select"'));
		assert.ok(html.includes("Без перерыва"));

		// Zero inline styles in drawer form fields
		assert.ok(!html.includes('style="width:100%'), "Must not have raw inline styles on drawer form fields");
	});

	it("renders custom breakMinutes from shift template inside DoctorShiftDrawer select", () => {
		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftRosterModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: 'ООО "Денте Клиник"',
				initialEditingShift: {
					id: "test-shift-custom-break",
					doctorId: DEFAULT_CLINIC_STAFF[0]?.id || "doc-1",
					doctorName: "Иванов И.И.",
					doctorRole: "therapist",
					assistantId: null,
					assistantName: null,
					cabinetId: "cab-1",
					chairId: "chair-1a",
					dateIso: "2026-08-24",
					archetypeId: "morning_shift",
					startTime: "08:30",
					endTime: "14:30",
					durationHours: 5.67,
					breakMinutes: 20,
					isNight: false,
					nightHours: 0,
					status: "scheduled",
				},
			}),
		);

		assert.ok(html.includes('data-testid="shift-break-minutes-select"'));
		assert.ok(html.includes("20 мин"));
	});
});
