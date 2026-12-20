/**
 * scheduleGridDoctorFilter.test.tsx
 *
 * DENTE Dental CRM — Schedule Grid Doctor Shifts, Chair Allocation & Viewport Resilience.
 * Uses SSR renderToStaticMarkup/renderToString + pure duty doctor helpers (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import {
	ScheduleGrid,
	type ChairDoctorShiftAssignment,
} from "../ScheduleGrid";
import {
	resolveDoctorForChairAndHour,
	resolveSuggestedDoctorForChair,
} from "../grid/chairDuty/chairDutyDoctorResolution";
import { createTestDashboard, createTestStaffMember } from "./scheduleTestFixtures";

const mockAppointmentLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Пришел",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};

const noop = () => {};

describe("Schedule Grid Doctor Shifts, Chair Allocation & Responsive Layout (Mandates 8d, 8n, 8ze)", () => {
	it("1. 2-shift chair header renders morning & evening doctor names, shift hours, and active shift highlight", () => {
		const chairAssignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-dual": {
				chairId: "chair-dual",
				doctorId: "doc-morn",
				doctorName: "Иванов Иван Иванович",
				shiftPreset: "two_shifts",
				shiftLabel: "2 смены: Утро + Вечер",
				shiftHours: "08:00–14:00 & 14:00–20:00",
				subShifts: [
					{
						doctorId: "doc-morn",
						doctorName: "Иванов Иван Иванович",
						doctorSpecialty: "Терапевт",
						startHour: 8,
						endHour: 14,
						shiftHours: "08:00–14:00",
					},
					{
						doctorId: "doc-eve",
						doctorName: "Петров Петр Петрович",
						doctorSpecialty: "Хирург",
						startHour: 14,
						endHour: 20,
						shiftHours: "14:00–20:00",
					},
				],
			},
		};

		const testDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Клиника ДЕНТЕ",
					timezone: "Europe/Moscow",
					mode: "small_clinic",
				},
				chairs: [{ id: "chair-dual", name: "Кабинет 1 (Терапия/Хирургия)", room: "1", active: true }],
				staff: [
					{ id: "doc-morn", fullName: "Иванов Иван Иванович", role: "doctor", active: true },
					{ id: "doc-eve", fullName: "Петров Петр Петрович", role: "doctor", active: true },
				],
			},
			appointments: [],
			patients: [],
		});

		const html = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={testDashboard}
				dateKey="2026-09-07"
				appointments={[]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				patientName={() => "Пациент"}
				formatTime={(iso: string) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso: string) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
				chairDoctorAssignments={chairAssignments}
			/>,
		);

		assert.ok(html.includes('data-testid="chair-doctor-multishift-chair-dual"'), "Multishift container must render");
		assert.ok(html.includes('data-testid="chair-shift-morning-chair-dual"'), "Morning shift badge must render");
		assert.ok(html.includes("08:00–14:00"), "Must display morning hours");
		assert.ok(html.includes("Иванов И.И."), "Must display formatted morning doctor short name");
		assert.ok(html.includes('data-testid="chair-shift-evening-chair-dual"'), "Evening shift badge must render");
		assert.ok(html.includes("14:00–20:00"), "Must display evening hours");
		assert.ok(html.includes("Петров П.П."), "Must display formatted evening doctor short name");

		// Boundary checks on the real duty resolver for 2-shift split & outside hours
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "08:00", chairAssignments), "doc-morn");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "13:59", chairAssignments), "doc-morn");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "14:00", chairAssignments), "doc-eve");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "20:00", chairAssignments), "doc-eve");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "22:00", chairAssignments), null);
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "06:00", chairAssignments), null);
		assert.equal(resolveDoctorForChairAndHour("missing-chair", "10:00", chairAssignments), null);
	});

	it("2. Unassigned chair button renders '+ Назначить врача' unlocked with >= 44px mobile touch target and handles empty doctors", () => {
		const testDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Клиника ДЕНТЕ",
					timezone: "Europe/Moscow",
					mode: "small_clinic",
				},
				chairs: [{ id: "chair-unassigned", name: "Кабинет 3", room: "3", active: true }],
				staff: [
					{ id: "doc-1", fullName: "Смирнов Сергей", role: "doctor", active: true },
					{ id: "doc-2", fullName: "Ковалев Игорь", role: "doctor", active: true },
				],
			},
			appointments: [],
			patients: [],
		});

		const html = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={testDashboard}
				dateKey="2026-09-07"
				appointments={[]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				patientName={() => "Пациент"}
				formatTime={(iso: string) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso: string) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
				chairDoctorAssignments={{}}
			/>,
		);

		const assignBtnMatch = html.match(/<button[^>]*data-testid="btn-assign-doctor-chair-unassigned"[^>]*>/);
		assert.ok(assignBtnMatch, "Unassigned chair button must render");
		assert.ok(html.includes("+ Назначить врача"), "Must contain '+ Назначить врача'");
		assert.ok(
			assignBtnMatch[0].includes("max-md:min-h-[44px]") || assignBtnMatch[0].includes("min-h-[44px]"),
			`Expected unassigned button to satisfy mobile >=44px touch target, got: ${assignBtnMatch[0]}`,
		);
		assert.strictEqual(
			/\bdisabled(?:=|[\s>])/.test(assignBtnMatch[0]),
			false,
			"Assign doctor button must NOT be disabled (Mandate 8e)",
		);

		// Negative case: empty doctors list must resolve suggested doctor to null
		const emptyDoctors = resolveSuggestedDoctorForChair(
			"chair-unassigned",
			testDashboard.clinicSettings.chairs,
			[],
		);
		assert.equal(emptyDoctors, null, "Must return null when no doctors exist");

		// Positive case: picks doctor matching specialty
		const matched = resolveSuggestedDoctorForChair(
			"chair-unassigned",
			testDashboard.clinicSettings.chairs,
			[createTestStaffMember({ id: "doc-1", fullName: "Смирнов Сергей", specialties: ["therapist"] })],
		);
		assert.equal(matched?.id, "doc-1");
	});

	it("3. 0 chairs in clinic renders empty state with unlocked '+ Создать первое кресло' CTA", () => {
		const zeroChairsDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Клиника ДЕНТЕ (Новый филиал)",
					timezone: "Europe/Moscow",
					mode: "small_clinic",
				},
				chairs: [],
				staff: [],
			},
			appointments: [],
			patients: [],
		});

		const html = renderToString(
			<ScheduleGrid
				dashboard={zeroChairsDashboard}
				dateKey="2026-09-07"
				appointments={[]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				patientName={() => "—"}
				formatTime={(iso: string) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso: string) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
			/>,
		);

		assert.match(html, /data-testid="schedule-zero-chairs-empty-state"/);
		assert.match(html, /В клинике пока нет настроенных кресел/);
		const ctaMatch = html.match(/<button[^>]*data-testid="btn-create-first-chair"[^>]*>/);
		assert.ok(ctaMatch, "Create first chair button must render");
		assert.strictEqual(/\bdisabled(?:=|[\s>])/.test(ctaMatch[0]), false, "Primary CTA must NOT be disabled");
		assert.match(html, /Создать первое кресло/);
		assert.match(html, /min-h-\[44px\]/);
	});

	it("4. 12 chairs renders with overflow-x-auto and sticky left-0 time column", () => {
		const twelveChairs = Array.from({ length: 12 }, (_, i) => ({
			id: `chair-${i + 1}`,
			name: `Кресло ${i + 1}`,
			room: `${i + 1}`,
			active: true,
		}));

		const largeClinicDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { clinicName: "Большой стоматологический центр", timezone: "Europe/Moscow", mode: "network_clinic" },
				chairs: twelveChairs,
				staff: [],
			},
			appointments: [],
			patients: [],
		});

		const html = renderToString(
			<ScheduleGrid
				dashboard={largeClinicDashboard}
				dateKey="2026-09-07"
				appointments={[]}
				onSlotClick={noop}
				onAppointmentClick={noop}
				patientName={() => "—"}
				formatTime={(iso: string) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso: string) => iso.slice(0, 16)}
				appointmentLabels={mockAppointmentLabels}
			/>,
		);

		assert.match(html, /overflow-x-auto/, "Must have horizontal scroll for 10+ chairs");
		assert.match(html, /repeat\(12, minmax\(180px, 1fr\)\)/, "Must render grid template columns for 12 chairs");
		assert.match(html, /sticky left-0/, "Time column must be pinned with sticky left-0 for horizontal scrolling");
	});
});
