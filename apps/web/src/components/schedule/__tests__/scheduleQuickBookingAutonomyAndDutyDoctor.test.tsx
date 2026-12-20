/**
 * scheduleQuickBookingAutonomyAndDutyDoctor.test.tsx
 *
 * DENTE Dental CRM — Wave 43 StomX & IDENT Parity: QuickBooking Autonomy & Duty Doctor
 * Uses SSR renderToStaticMarkup + pure resolveChairDutyDoctor (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
import { resolveChairDutyDoctor, type ChairDoctorShiftAssignment } from "../ScheduleGrid";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const mockDashboard: Dashboard = createTestDashboard({
	stats: {
		totalPatients: 2,
		activeTreatmentPlans: 1,
		todayAppointmentsCount: 1,
		monthRevenue: 100000,
	},
	todayAppointments: [],
	recentPatients: [],
	clinicSettings: {
		profile: {
			clinicName: "Клиника ДЕНТЕ",
			timezone: "Europe/Moscow",
		},
		staff: [
			{
				id: "doc-1",
				fullName: "Константинопольский Александр Владимирович",
				role: "doctor",
				specialties: ["therapist"],
				active: true,
			},
			{
				id: "doc-2",
				fullName: "Соколова Елена Дмитриевна",
				role: "doctor",
				specialties: ["surgeon"],
				active: true,
			},
		],
		chairs: [
			{
				id: "chair-1",
				name: "Кресло 1 (Терапия)",
				room: "1",
				color: "#0d9488",
				defaultDoctorId: "doc-1",
				active: true,
			},
			{
				id: "chair-2",
				name: "Кресло 2 (Хирургия)",
				room: "2",
				color: "#0284c7",
				defaultDoctorId: "doc-2",
				active: true,
			},
		],
	},
	patients: [
		{
			id: "pat-1",
			fullName: "Смирнов Алексей Владимирович",
			phone: "+7 999 111-22-33",
			status: "active",
			balance: 0,
			gender: "male",
		},
		{
			id: "pat-2",
			fullName: "Кузнецова Мария Ивановна",
			phone: "+7 999 444-55-66",
			status: "active",
			balance: 5000,
			gender: "female",
		},
	],
	appointments: [],
	activeVisit: null,
});

const noop = () => {};

function assertControlNotDisabled(html: string, testId: string) {
	const tagMatch = html.match(new RegExp(`<(?:button|select|input)[^>]*data-testid="${testId}"[^>]*>`));
	assert.ok(tagMatch, `Control data-testid="${testId}" must render`);
	assert.strictEqual(
		/\bdisabled(?:=|[\s>])/.test(tagMatch[0]),
		false,
		`Control data-testid="${testId}" must NOT be disabled (Mandate 8e)`,
	);
}

describe("Wave 43: QuickBooking Autonomy & Duty Doctor Resolution (Mandate 8e)", () => {
	it("QuickBookingDrawer renders auto-resolved duty doctor badge and soft active visit warning without disabling selectors", () => {
		const existingAssignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Константинопольский Александр Владимирович",
				shiftPreset: "morning",
				shiftLabel: "Утро 08-14",
				shiftHours: "08:00–14:00",
				startHour: 8,
				endHour: 14,
			},
		};
		const dashboardWithActiveVisit: Dashboard = createTestDashboard({
			...mockDashboard,
			activeVisit: {
				id: "vis-1",
				appointmentId: "apt-1",
				patientId: "pat-1",
				doctorId: "doc-1",
			},
		});

		const html = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={noop}
				dashboard={dashboardWithActiveVisit}
				chairDoctorAssignments={existingAssignments}
				initialSlot={{
					chairId: "chair-1",
					dateKey: "2026-09-08",
					startTime: "10:00",
					startsAt: "2026-09-08T10:00:00.000Z",
					patientId: "pat-1",
				}}
			/>,
		);

		assertControlNotDisabled(html, "select-booking-doctor");
		assertControlNotDisabled(html, "select-booking-chair");
		assert.ok(html.includes('data-testid="duty-doctor-badge"'), "Duty doctor badge must render");
		assert.ok(html.includes('data-testid="quick-booking-active-visit-warning"'), "Active visit soft badge must render");
		assert.match(html, /активный приём в кресле/i);
	});

	it("AppointmentModal keeps patient, doctor, chair, and status selectors enabled when hasOpenVisit is true", () => {
		const appointmentWithOpenVisit: Appointment = createTestAppointment({
			id: "apt-1",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-09-08T10:00:00.000Z",
			endsAt: "2026-09-08T11:00:00.000Z",
			status: "in_treatment",
		});
		const dashboardWithActiveVisit: Dashboard = createTestDashboard({
			...mockDashboard,
			activeVisit: {
				id: "vis-1",
				appointmentId: "apt-1",
				patientId: "pat-1",
				doctorId: "doc-1",
			},
		});

		const html = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={noop}
				editingAppointment={appointmentWithOpenVisit}
				dashboard={dashboardWithActiveVisit}
				toDateTimeLocalValue={(iso) => (iso ? iso.slice(0, 16) : "")}
				fromDateTimeLocalValue={(val) => val}
			/>,
		);

		assertControlNotDisabled(html, "select-appointment-patient");
		assertControlNotDisabled(html, "select-booking-doctor");
		assertControlNotDisabled(html, "select-booking-chair");
		assert.ok(
			html.includes('data-testid="quick-booking-status-selector"') ||
				html.includes('data-testid="select-appointment-status"'),
			"Status selector must render",
		);
		assert.ok(html.includes('data-testid="appointment-open-visit-warning"'), "Open visit warning badge must render");

		// Negative case: when drawer is closed, zero markup is emitted
		const closedHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={false}
				onClose={noop}
				editingAppointment={appointmentWithOpenVisit}
				dashboard={dashboardWithActiveVisit}
			/>,
		);
		assert.strictEqual(closedHtml, "");
	});

	it("resolveChairDutyDoctor distinguishes morning, evening, out-of-shift, and missing chair/assignments", () => {
		const assignments: Record<string, ChairDoctorShiftAssignment> = {
			"chair-1": {
				chairId: "chair-1",
				doctorId: "doc-1",
				doctorName: "Константинопольский Александр Владимирович",
				shiftPreset: "two_shifts",
				shiftLabel: "2 смены",
				shiftHours: "08:00–20:00",
				subShifts: [
					{
						doctorId: "doc-1",
						doctorName: "Константинопольский Александр Владимирович",
						startHour: 8,
						endHour: 14,
						shiftHours: "08:00–14:00",
					},
					{
						doctorId: "doc-2",
						doctorName: "Соколова Е.Д.",
						startHour: 14,
						endHour: 20,
						shiftHours: "14:00–20:00",
					},
				],
			},
		};

		const morning = resolveChairDutyDoctor("chair-1", "2026-09-08T10:00:00", assignments);
		assert.equal(morning.doctorId, "doc-1");
		assert.equal(morning.shiftHours, "08:00–14:00");

		const evening = resolveChairDutyDoctor("chair-1", "2026-09-08T16:00:00", assignments);
		assert.equal(evening.doctorId, "doc-2");
		assert.equal(evening.shiftHours, "14:00–20:00");

		const night = resolveChairDutyDoctor("chair-1", "2026-09-08T22:00:00", assignments);
		assert.equal(night.doctorId, null);

		const unknownChair = resolveChairDutyDoctor("chair-999", "2026-09-08T10:00:00", assignments);
		assert.equal(unknownChair.doctorId, null);

		const emptyAssignments = resolveChairDutyDoctor("chair-1", "2026-09-08T10:00:00", {});
		assert.equal(emptyAssignments.doctorId, null);
	});
});
