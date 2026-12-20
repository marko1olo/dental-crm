/**
 * scheduleGridSlotsAndBooking.test.tsx
 *
 * DENTE Dental CRM — Schedule Grid Slots & Quick Booking Drawer Suite.
 * Uses SSR renderToStaticMarkup + pure exported duty resolvers (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import {
	ScheduleGrid,
	type ChairDoctorShiftAssignment,
} from "../ScheduleGrid";
import {
	QuickBookingDrawer,
	resolveChairDutyDoctor,
} from "../QuickBookingDrawer";
import { QuickDoctorSelector } from "../quickBookingService/QuickDoctorSelector";
import { resolveDoctorForChairAndHour } from "../grid/chairDuty/chairDutyDoctorResolution";
import { createTestDashboard } from "./scheduleTestFixtures";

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

describe("Schedule Grid Slots & Quick Booking Drawer Suite (Mandates 8d, 8e, 8k)", () => {
	it("1. Renders 10:00, 15:00, and 20:00 slots and resolves morning vs evening doctor IDs accurately", () => {
		const chairAssignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-dual": {
				chairId: "chair-dual",
				doctorId: "doc-morn",
				doctorName: "Иванов Иван Иванович",
				shiftPreset: "two_shifts",
				shiftLabel: "2 смены",
				shiftHours: "08:00–14:00 & 14:00–20:00",
				subShifts: [
					{ doctorId: "doc-morn", doctorName: "Иванов И.И.", startHour: 8, endHour: 14, shiftHours: "08:00–14:00" },
					{ doctorId: "doc-eve", doctorName: "Петров П.П.", startHour: 14, endHour: 20, shiftHours: "14:00–20:00" },
				],
			},
		};

		const testDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { clinicName: "Клиника ДЕНТЕ", timezone: "Europe/Moscow", mode: "small_clinic" },
				chairs: [{ id: "chair-dual", name: "Кабинет 1", room: "1", active: true }],
				staff: [
					{ id: "doc-morn", fullName: "Иванов И.И.", role: "doctor", active: true },
					{ id: "doc-eve", fullName: "Петров П.П.", role: "doctor", active: true },
				],
			},
			appointments: [],
			patients: [],
		});

		const gridHtml = renderToStaticMarkup(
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

		assert.ok(gridHtml.includes('data-testid="btn-slot-chair-dual-1000"'), "Slot 10:00 must render");
		assert.ok(gridHtml.includes('data-testid="btn-slot-chair-dual-1500"'), "Slot 15:00 must render");
		assert.ok(gridHtml.includes('data-testid="btn-slot-chair-dual-2000"'), "Slot 20:00 must render");

		// Verify real slot duty-doctor resolution function used by ScheduleGrid
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "10:00", chairAssignments), "doc-morn");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "15:00", chairAssignments), "doc-eve");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "20:00", chairAssignments), "doc-eve");
		assert.equal(resolveDoctorForChairAndHour("chair-dual", "23:00", chairAssignments), null);
	});

	it("2. resolveChairDutyDoctor distinguishes morning, evening, boundary, out-of-shift, and empty assignments", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Д-р Иванов",
				shiftPreset: "two_shifts",
				shiftLabel: "2 смены",
				shiftHours: "08:00–14:00 & 14:00–20:00",
				subShifts: [
					{ doctorId: "doc-1", doctorName: "Д-р Иванов", startHour: 8, endHour: 14, shiftHours: "08:00–14:00" },
					{ doctorId: "doc-2", doctorName: "Д-р Петров", startHour: 14, endHour: 20, shiftHours: "14:00–20:00" },
				],
			},
		};

		const mornDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T10:00", assignments);
		assert.equal(mornDuty.doctorId, "doc-1");
		assert.equal(mornDuty.shiftHours, "08:00–14:00");

		const eveDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T16:30", assignments);
		assert.equal(eveDuty.doctorId, "doc-2");
		assert.equal(eveDuty.shiftHours, "14:00–20:00");

		const boundaryDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T20:00", assignments);
		assert.equal(boundaryDuty.doctorId, "doc-2");

		const nightDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T22:00", assignments);
		assert.equal(nightDuty.doctorId, null, "22:00 must return null doctorId");

		const earlyDuty = resolveChairDutyDoctor("chair-1", "2026-09-07T06:00", assignments);
		assert.equal(earlyDuty.doctorId, null, "06:00 must return null doctorId");

		// Negative cases: missing chair / empty assignments
		assert.equal(resolveChairDutyDoctor("unknown-chair", "2026-09-07T10:00", assignments).doctorId, null);
		assert.equal(resolveChairDutyDoctor("chair-1", "2026-09-07T10:00", {}).doctorId, null);
	});

	it("3. QuickDoctorSelector shows soft non-blocking override note only when selected doctor differs from duty doctor", () => {
		const doctors = [
			{ id: "doc-duty", fullName: "Д-р Дежурный А.А." },
			{ id: "doc-other", fullName: "Д-р Другой Б.Б." },
		];
		const dutyDoc = { id: "doc-duty", fullName: "Д-р Дежурный А.А." };
		const chair = { id: "chair-1", name: "Кабинет 1" };

		const matchingHtml = renderToStaticMarkup(
			<QuickDoctorSelector
				doctorUserId="doc-duty"
				setDoctorUserId={noop}
				doctors={doctors}
				dutyDoc={dutyDoc}
				dutyDoctorHours="08:00–20:00"
				currentChair={chair}
			/>,
		);
		assert.ok(matchingHtml.includes('data-testid="duty-doctor-badge"'));
		assert.ok(matchingHtml.includes("Дежурный врач"));
		assert.strictEqual(
			matchingHtml.includes('data-testid="duty-doctor-override-note"'),
			false,
			"Override note must NOT appear when selected doctor matches duty doctor",
		);

		const overrideHtml = renderToStaticMarkup(
			<QuickDoctorSelector
				doctorUserId="doc-other"
				setDoctorUserId={noop}
				doctors={doctors}
				dutyDoc={dutyDoc}
				dutyDoctorHours="08:00–20:00"
				currentChair={chair}
			/>,
		);
		assert.ok(overrideHtml.includes('data-testid="duty-doctor-override-note"'));
		assert.match(overrideHtml, /не блокируется/i);
	});

	it("4. QuickBookingDrawer keeps primary CTA unlocked, satisfies mobile >=44px touch targets, and uses semantic tokens", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-duty",
				doctorName: "Д-р Дежурный А.А.",
				shiftPreset: "full",
				shiftLabel: "Полный день",
				shiftHours: "08:00–20:00",
			},
		};
		const testDashboard: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: { clinicName: "Клиника ДЕНТЕ", timezone: "Europe/Moscow" },
				chairs: [{ id: "chair-1", name: "Кабинет 1", room: "1", active: true }],
				staff: [
					{ id: "doc-duty", fullName: "Д-р Дежурный А.А.", role: "doctor", active: true },
					{ id: "doc-other", fullName: "Д-р Другой Б.Б.", role: "doctor", active: true },
				],
			},
			appointments: [],
			patients: [{ id: "pat-1", fullName: "Сидоров Сидор", phone: "+7 999 111-22-33" }],
		});

		const html = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={noop}
				initialSlot={{
					chairId: "chair-1",
					dateKey: "2026-09-07",
					startTime: "10:00",
					doctorUserId: "doc-other",
				}}
				dashboard={testDashboard}
				chairDoctorAssignments={assignments}
			/>,
		);

		assert.ok(html.includes('data-testid="duty-doctor-badge"'));
		assert.ok(html.includes('data-testid="duty-doctor-override-note"'));

		const citoMatch = html.match(/<button[^>]*data-testid="quick-booking-cito-express-btn"[^>]*>/);
		assert.ok(citoMatch, "CITO button must render");
		assert.ok(
			citoMatch[0].includes("max-md:min-h-[44px]") || citoMatch[0].includes("min-h-[44px]"),
			"CITO button must satisfy mobile >=44px touch target",
		);

		const contractMatch = html.match(/<button[^>]*data-testid="quick-booking-print-blank-contract-btn"[^>]*>/);
		assert.ok(contractMatch, "Blank contract button must render");
		assert.ok(
			contractMatch[0].includes("max-md:min-h-[44px]") || contractMatch[0].includes("min-h-[44px]"),
			"Blank contract button must satisfy mobile >=44px touch target",
		);

		const submitMatch = html.match(/<button[^>]*data-testid="quick-drawer-save-btn"[^>]*>/);
		assert.ok(submitMatch, "Submit booking button must render");
		assert.strictEqual(/\bdisabled(?:=|[\s>])/.test(submitMatch[0]), false, "Submit button must NOT be disabled (Mandate 8e)");
		assert.ok(
			submitMatch[0].includes("var(--primary)") || submitMatch[0].includes("var(--teal-dark)"),
			"Submit button must use semantic primary CSS token",
		);

		const cancelMatch = html.match(/<button[^>]*data-testid="quick-booking-cancel-btn"[^>]*>/);
		assert.ok(cancelMatch, "Cancel button must render");
		assert.ok(
			cancelMatch[0].includes("max-md:min-h-[44px]") || cancelMatch[0].includes("min-h-[44px]"),
			"Cancel button must satisfy mobile >=44px touch target",
		);
		assert.ok(cancelMatch[0].includes("var(--paper)"), "Cancel button must use semantic var(--paper) token");
	});
});
