/**
 * Wave 60 Test Suite: Chair Management, Shift Rostering and Duty Doctor Auto-Assignment
 * Comprehensive Schedule & Chair Duty Assignment, enforcing Mandates 8d, 8e, 8k, 8n.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Appointment, Chair, Dashboard, Patient, StaffMember } from "@dental/shared";
import { buildOrgScopedStorageKey } from "../../../lib/orgScope";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage";
import { resolveChairDutyDoctor, QuickBookingDrawer } from "../QuickBookingDrawer";
import { DEFAULT_SOLO_CHAIR, type ChairDoctorShiftAssignment, ScheduleGrid } from "../ScheduleGrid";
import { buildChairDoctorAssignmentsFromShifts } from "../view/scheduleViewShifts";
import { applyCellShiftPreset } from "../chairRosterMath";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestStaffMember,
} from "./scheduleTestFixtures";

// Setup storage mock for Node environment
const storage: Record<string, string> = {};
const mockLocalStorage = {
	getItem: (key: string) => storage[key] ?? null,
	setItem: (key: string, val: string) => {
		storage[key] = String(val);
	},
	removeItem: (key: string) => {
		delete storage[key];
	},
	clear: () => {
		for (const k of Object.keys(storage)) delete storage[k];
	},
};
Reflect.set(globalThis, "localStorage", mockLocalStorage);
const existingWin = Reflect.get(globalThis, "window");
if (typeof existingWin === "undefined") {
	Reflect.set(globalThis, "window", { localStorage: mockLocalStorage });
} else if (typeof existingWin === "object" && existingWin !== null) {
	Reflect.set(existingWin, "localStorage", mockLocalStorage);
}

function expect(actual: unknown) {
	return {
		toBe: (expected: unknown) => {
			assert.strictEqual(actual, expected);
		},
		toEqual: (expected: unknown) => {
			assert.deepStrictEqual(actual, expected);
		},
		toBeNull: () => {
			assert.strictEqual(actual, null);
		},
		toBeTruthy: () => {
			assert.ok(Boolean(actual));
		},
		toBeFalsy: () => {
			assert.ok(!actual);
		},
		toContain: (expected: string) => {
			assert.ok(
				typeof actual === "string" && actual.includes(expected),
				`Expected string to contain "${expected}", but got: "${String(actual)}"`,
			);
		},
		toBeGreaterThanOrEqual: (expected: number) => {
			assert.ok(
				typeof actual === "number" && actual >= expected,
				`Expected ${String(actual)} >= ${expected}`,
			);
		},
	};
}

const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
	in_treatment: "На приеме",
	arrived: "Прибыл",
};

const mockDoctors: StaffMember[] = [
	createTestStaffMember({
		id: "doc-1",
		fullName: "Иванов Иван Иванович",
		role: "doctor",
		active: true,
		specialties: ["therapist"],
	}),
	createTestStaffMember({
		id: "doc-2",
		fullName: "Петров Петр Петрович",
		role: "doctor",
		active: true,
		specialties: ["surgeon"],
	}),
];

const mockChairs: Chair[] = [
	createTestChair({
		id: "chair-1",
		name: "Кабинет 1 (Терапия)",
		active: true,
		specialization: "therapist",
		defaultDoctorId: "doc-1",
	}),
	createTestChair({
		id: "chair-2",
		name: "Кабинет 2 (Хирургия)",
		active: true,
		specialization: "surgeon",
		defaultDoctorId: "doc-2",
	}),
];

const mockDashboard: Dashboard = createTestDashboard({
	appointments: [],
	todayAppointments: [],
	invoices: [],
	patients: [],
	activeVisit: null,
	stats: {
		todayRevenue: 0,
		monthlyRevenue: 0,
		activePatients: 0,
		todayAppointmentsCount: 0,
	},
	clinicSettings: {
		chairs: mockChairs,
		staff: mockDoctors,
		profile: {
			mode: "small_clinic",
		},
	},
});

describe("Wave 60: Chair Management, Doctor Duty Binding and Shift Resolution", () => {
	beforeEach(() => {
		mockLocalStorage.clear();
		clearInMemoryStorageCache();
	});

	describe("1. resolveChairDutyDoctor Fallback and Shift Boundaries", () => {
		it("1.1. Resolves defaultDoctorIdFallback when no date assignments exist", () => {
			const res = resolveChairDutyDoctor(
				"chair-1",
				"2026-09-10T10:00:00",
				undefined,
				"2026-09-10",
				null,
				"doc-1",
			);
			expect(res.doctorId).toBe("doc-1");
			expect(res.shiftHours).toBe("08:00–20:00");
		});

		it("1.2. Resolves chair default doctor from localStorage if no explicit date shift exists", () => {
			mockLocalStorage.setItem(
				buildOrgScopedStorageKey("dente_chair_default_doctors"),
				JSON.stringify({ "chair-2": "doc-2" }),
			);

			const res = resolveChairDutyDoctor(
				"chair-2",
				"2026-09-10T15:00:00",
				undefined,
				"2026-09-10",
			);
			expect(res.doctorId).toBe("doc-2");
			expect(res.shiftHours).toBe("08:00–20:00");
		});

		it("1.3. Explicit shift takes precedence over default doctor fallback", () => {
			const assignments: Record<string, ChairDoctorShiftAssignment> = {
				"chair-1": {
					chairId: "chair-1",
					doctorId: "doc-2",
					doctorName: "Петров Петр Петрович",
					shiftPreset: "morning",
					shiftLabel: "08:00–14:00",
					shiftHours: "08:00–14:00",
					startHour: 8,
					endHour: 14,
				},
			};

			const morningRes = resolveChairDutyDoctor(
				"chair-1",
				"2026-09-10T10:00:00",
				assignments,
				"2026-09-10",
				null,
				"doc-1",
			);
			expect(morningRes.doctorId).toBe("doc-2");
			expect(morningRes.shiftHours).toBe("08:00–14:00");

			const eveningRes = resolveChairDutyDoctor(
				"chair-1",
				"2026-09-10T16:00:00",
				assignments,
				"2026-09-10",
				null,
				"doc-1",
			);
			expect(eveningRes.doctorId).toBeNull();
		});

		it("1.4. Distinguishes two-shift chair morning (< 14:00) and evening (>= 14:00)", () => {
			const assignments: Record<string, ChairDoctorShiftAssignment> = {
				"chair-1": {
					chairId: "chair-1",
					doctorId: "doc-1",
					doctorName: "Иванов / Петров",
					shiftPreset: "two_shifts",
					shiftLabel: "Две смены",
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

			const morningRes = resolveChairDutyDoctor(
				"chair-1",
				"2026-09-10T11:00:00",
				assignments,
			);
			expect(morningRes.doctorId).toBe("doc-1");
			expect(morningRes.shiftHours).toBe("08:00–14:00");

			const eveningRes = resolveChairDutyDoctor(
				"chair-1",
				"2026-09-10T17:00:00",
				assignments,
			);
			expect(eveningRes.doctorId).toBe("doc-2");
			expect(eveningRes.shiftHours).toBe("14:00–20:00");
		});
	});

	describe("2. QuickBookingDrawer: Default Doctor Pre-selection and Switching", () => {
		it("2.1. Automatically resolves chair defaultDoctorId when slot has only chairId", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					initialSlot: {
						chairId: "chair-2",
						dateKey: "2026-09-10",
						startTime: "11:00",
						startsAt: "2026-09-10T11:00:00",
					},
					chairDoctorAssignments: {},
				}),
			);

			expect(html).toContain("Петров");
			expect(html).toContain("duty-doctor-badge");
		});

		it("2.2. Switching chair dropdown is not disabled and renders all chairs (Mandate 8e)", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-10",
						startTime: "10:00",
					},
					chairDoctorAssignments: {},
				}),
			);

			expect(html).toContain('data-testid="select-booking-chair"');
			expect(html).toContain("Кабинет 1 (Терапия)");
			expect(html).toContain('aria-haspopup="listbox"');
			const chairBtnMatch = html.match(/<button[^>]*data-testid="select-booking-chair"[^>]*>/);
			assert.ok(chairBtnMatch, "Chair DenteSelect trigger must render");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(chairBtnMatch[0]), false);
		});
	});

	describe("3. QuickBookingDrawer: Duty Doctor Resolution and Autonomy", () => {
		it("3.1. Auto-populates chair default doctor and displays duty badge", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					toDateTimeLocalValue: (iso: string) => iso?.slice(0, 16) || "",
					fromDateTimeLocalValue: (val: string) => (val ? `${val}:00.000Z` : ""),
					editingAppointment: createTestAppointment({
						chairId: "chair-2",
						startsAt: "2026-09-10T14:00:00.000Z",
						endsAt: "2026-09-10T14:30:00.000Z",
						status: "planned",
					}),
					chairDoctorAssignments: {},
				}),
			);

			expect(html).toContain("duty-doctor-badge");
			expect(html).toContain("Кабинет 2 (Хирургия)");
		});

		it("3.2. Displays non-blocking override note when chosen doctor differs from duty doctor", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					toDateTimeLocalValue: (iso: string) => iso?.slice(0, 16) || "",
					fromDateTimeLocalValue: (val: string) => (val ? `${val}:00.000Z` : ""),
					editingAppointment: createTestAppointment({
						chairId: "chair-1",
						doctorUserId: "doc-2",
						startsAt: "2026-09-10T10:00:00.000Z",
						endsAt: "2026-09-10T10:30:00.000Z",
						status: "planned",
					}),
					chairDoctorAssignments: {},
				}),
			);

			expect(html).toContain("duty-doctor-override-note");
			expect(html).toContain("Запись создается к выбранному врачу");
			assert.ok(!html.includes('data-testid="btn-save-appointment" disabled'));
		});
	});

	describe("4. Scale Sovereignty: Solo Doctor Mode (Mandate 8n)", () => {
		it("4.1. Works seamlessly with 1 doctor and 0 configured chairs", () => {
			const soloDashboard: Dashboard = createTestDashboard({
				...mockDashboard,
				clinicSettings: {
					chairs: [],
					staff: [mockDoctors[0]!],
					profile: {
						mode: "solo_doctor",
					},
				},
			});

			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: soloDashboard,
					initialSlot: {
						dateKey: "2026-09-10",
						startTime: "10:00",
					},
				}),
			);

			expect(html).toContain(DEFAULT_SOLO_CHAIR.name);
			expect(html).toContain("Иванов");
		});
	});

	describe("5. Ergonomics, WCAG and Zero Emojis (Mandate 8d)", () => {
		it("5.1. Renders zero cartoon emojis in UI output", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-10",
					},
				}),
			);

			const bannedEmojis = ["🦷", "📅", "⏰", "👨‍⚕️", "👩‍⚕️", "🏥", "🚨", "⚠️", "🔥"];
			for (const emoji of bannedEmojis) {
				assert.ok(
					!html.includes(emoji),
					`Found forbidden emoji "${emoji}" in QuickBookingDrawer output`,
				);
			}
		});
	});

	describe("6. Schedule & Chair Shift Presets Coverage & Calculation", () => {
		it("6.1. buildChairDoctorAssignmentsFromShifts calculates 'full_9_21' preset as 09:00–21:00", () => {
			const shifts = applyCellShiftPreset([], {
				dateIso: "2026-09-10",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "full_9_21",
				doctorId: "doc-1",
				staffList: mockDoctors,
			});
			const assignments = buildChairDoctorAssignmentsFromShifts(shifts, "2026-09-10");
			const res = assignments["chair-1"]!;
			expect(res.startHour).toBe(9);
			expect(res.endHour).toBe(21);
			expect(res.shiftHours).toBe("09:00–21:00");
			expect(res.shiftPreset).toBe("morning");
		});

		it("6.2. applyCellShiftPreset correctly generates 09:00–21:00 for full_9_21", () => {
			const shifts = applyCellShiftPreset([], {
				dateIso: "2026-09-10",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "full_9_21",
				doctorId: "doc-1",
				staffList: mockDoctors,
			});
			expect(shifts.length).toBe(1);
			expect(shifts[0]!.startTime).toBe("09:00");
			expect(shifts[0]!.endTime).toBe("21:00");
			expect(shifts[0]!.durationHours).toBe(12.0);
		});

		it("6.3. buildChairDoctorAssignmentsFromShifts correctly handles morning, evening and two shifts", () => {
			const mornShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-10",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "morning",
				doctorId: "doc-1",
				staffList: mockDoctors,
			});
			const mornAssignment = buildChairDoctorAssignmentsFromShifts(mornShifts, "2026-09-10")["chair-1"]!;
			expect(mornAssignment.shiftHours).toBe("08:00–14:00");
			expect(mornAssignment.startHour).toBe(8);
			expect(mornAssignment.endHour).toBe(14);
			expect(mornAssignment.shiftPreset).toBe("morning");

			const eveShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-10",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "evening",
				doctorId: "doc-1",
				staffList: mockDoctors,
			});
			const eveAssignment = buildChairDoctorAssignmentsFromShifts(eveShifts, "2026-09-10")["chair-1"]!;
			expect(eveAssignment.shiftHours).toBe("14:00–20:00");
			expect(eveAssignment.startHour).toBe(14);
			expect(eveAssignment.endHour).toBe(20);
			expect(eveAssignment.shiftPreset).toBe("evening");

			const eveDoctorShifts = applyCellShiftPreset([], {
				dateIso: "2026-09-10",
				cabinetId: "cab-1",
				chairId: "chair-1",
				presetType: "evening",
				doctorId: "doc-2",
				staffList: mockDoctors,
			});
			const twoShifts = [...mornShifts, ...eveDoctorShifts];
			const dualAssignment = buildChairDoctorAssignmentsFromShifts(twoShifts, "2026-09-10")["chair-1"]!;
			expect(dualAssignment.startHour).toBe(8);
			expect(dualAssignment.endHour).toBe(20);
			expect(dualAssignment.subShifts?.length).toBe(2);
		});
	});

	describe("7. Chair Column Header & Instant Reassignment Without Modal Hell", () => {
		it("7.1. Renders chair header with testids and doctor duty badge", () => {
			const html = renderToString(
				React.createElement(ScheduleGrid, {
					dashboard: mockDashboard,
					dateKey: "2026-09-10",
					appointments: [],
					onSlotClick: () => {},
					onAppointmentClick: () => {},
					patientName: (_p: Patient | null | undefined, id: string | null | undefined) => (id ? "Пациент" : "—"),
					formatTime: (iso: string) => iso.slice(11, 16),
					toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
					appointmentLabels: mockAppointmentLabels,
					chairDoctorAssignments: {
						"chair-1": {
							chairId: "chair-1",
							chairName: "Кабинет 1 (Терапия)",
							doctorId: "doc-1",
							doctorName: "Иванов Иван Иванович",
							shiftPreset: "full",
							shiftHours: "08:00–20:00",
							startHour: 8,
							endHour: 20,
						},
					},
				}),
			);

			expect(html).toContain('data-testid="chair-header-chair-1"');
			expect(html).toContain('data-testid="chair-doctor-badge-chair-1"');
			expect(html).toContain("Иванов И.И.");
		});

		it("7.2. 5-Second Booking: Assistant field is non-mandatory and allows save without assistant (Mandate 8e)", () => {
			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					dashboard: mockDashboard,
					initialSlot: {
						chairId: "chair-1",
						doctorUserId: "doc-1",
						dateKey: "2026-09-10",
						startTime: "10:00",
					},
				}),
			);

			// Assistant is not forced or mandatory
			assert.ok(!html.includes("Ассистент обязателен"));
			expect(html).toContain("quick-drawer-save-btn");
		});

		it("7.3. 1-Click Duty Badge in Chair Header and 1-Click Status Badge on Appointment Card (Schedule & Chair)", () => {
			const mockAppt: Appointment = createTestAppointment({
				id: "appt-test-1",
				chairId: "chair-1",
				doctorUserId: "doc-1",
				patientId: "pat-1",
				startsAt: "2026-09-10T10:00:00.000Z",
				endsAt: "2026-09-10T11:00:00.000Z",
				status: "planned",
				reason: "Лечение кариеса",
			});

			const html = renderToString(
				React.createElement(ScheduleGrid, {
					dashboard: mockDashboard,
					dateKey: "2026-09-10",
					appointments: [mockAppt],
					onSlotClick: () => {},
					onAppointmentClick: () => {},
					onQuickStatusChange: () => {},
					patientName: (_p: Patient | null | undefined, id: string | null | undefined) => (id ? "Сидоров С.С." : "—"),
					formatTime: (iso: string) => iso.slice(11, 16),
					toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
					appointmentLabels: mockAppointmentLabels,
					chairDoctorAssignments: {
						"chair-1": {
							chairId: "chair-1",
							chairName: "Кабинет 1 (Терапия)",
							doctorId: "doc-1",
							doctorName: "Иванов Иван Иванович",
							shiftPreset: "full",
							shiftHours: "08:00–20:00",
							startHour: 8,
							endHour: 20,
						},
					},
				}),
			);

			// Chair Header Doctor Badge
			expect(html).toContain('data-testid="chair-header-doctor-badge-chair-1"');
			expect(html).toContain("Иванов И.И.");

			// Appointment Card Status Badge (1-click trigger)
			expect(html).toContain('data-testid="appointment-card-status-badge-appt-test-1"');
			expect(html).toContain("Запланирован");

			// Quick doctor switching dropdown in chair header
			expect(html).toContain('data-testid="chair-duty-doctor-select-chair-1"');
		});
	});
});
