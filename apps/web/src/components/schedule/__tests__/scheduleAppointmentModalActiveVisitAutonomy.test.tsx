/**
 * scheduleAppointmentModalActiveVisitAutonomy.test.tsx
 *
 * DENTE Dental CRM — Wave 42 StomX & IDENT Parity: AppointmentModal Active Visit Autonomy
 * SSOT for Mandates 8b, 8zi, 8e (Doctor Autonomy & Unblocked Patient Select).
 *
 * Uses SSR renderToStaticMarkup (Mandate 8wx, 0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";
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
				fullName: "Петров Петр Сергеевич",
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
				color: "#2563eb",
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
		},
		{
			id: "pat-2",
			fullName: "Кузнецова Мария Ивановна",
			phone: "+7 999 444-55-66",
			status: "active",
		},
	],
	appointments: [],
	activeVisit: null,
});

function buildAppointmentWithOpenVisit(): Appointment {
	return createTestAppointment({
		id: "apt-1",
		organizationId: "org-1",
		patientId: "pat-1",
		doctorUserId: "doc-1",
		cabinet: "1",
		startsAt: "2026-09-08T10:00:00.000Z",
		endsAt: "2026-09-08T11:00:00.000Z",
		status: "in_treatment",
		type: "treatment",
		notes: "Лечение кариеса",
		createdAt: "2026-09-08T09:00:00.000Z",
		updatedAt: "2026-09-08T09:00:00.000Z",
	});
}

describe("Wave 42: AppointmentModal Active Visit Autonomy (Mandate 8e)", () => {
	it("keeps patient selector enabled when hasOpenVisit is true and renders informative warning badge", () => {
		const appointmentWithOpenVisit = buildAppointmentWithOpenVisit();
		const dashboardWithActiveVisit: Dashboard = createTestDashboard({
			...mockDashboard,
			activeVisit: {
				id: "visit-1",
				appointmentId: "apt-1",
				patientId: "pat-1",
				doctorId: "doc-1",
			},
		});

		const html = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={() => {}}
				editingAppointment={appointmentWithOpenVisit}
				dashboard={dashboardWithActiveVisit}
				toDateTimeLocalValue={(iso) => (iso ? iso.slice(0, 16) : "")}
				fromDateTimeLocalValue={(val) => val}
			/>,
		);

		const patientBtnMatch = html.match(/<button[^>]*data-testid="select-appointment-patient"[^>]*>/);
		assert.ok(patientBtnMatch, "Patient select button must render");
		assert.strictEqual(
			/\bdisabled(?:=|[\s>])/.test(patientBtnMatch[0]),
			false,
			"Patient select must NOT be disabled even when hasOpenVisit is true (Mandate 8e)",
		);

		assert.ok(
			html.includes('data-testid="appointment-open-visit-warning"'),
			"Informative warning badge must be rendered",
		);
		assert.match(
			html,
			/активный визит.*новую карту/i,
			"Warning must inform that active visit does not block creating/switching card",
		);
	});

	it("omits active visit warning when activeVisit is null or belongs to a different patient/appointment", () => {
		const appointment = buildAppointmentWithOpenVisit();

		const noVisitHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={() => {}}
				editingAppointment={appointment}
				dashboard={mockDashboard}
				toDateTimeLocalValue={(iso) => (iso ? iso.slice(0, 16) : "")}
				fromDateTimeLocalValue={(val) => val}
			/>,
		);
		assert.strictEqual(
			noVisitHtml.includes('data-testid="appointment-open-visit-warning"'),
			false,
			"Warning badge must NOT appear when activeVisit is null",
		);

		const otherPatientDashboard = createTestDashboard({
			...mockDashboard,
			activeVisit: {
				id: "visit-other",
				appointmentId: "apt-other",
				patientId: "pat-2",
				doctorId: "doc-2",
			},
		});
		const otherVisitHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				onClose={() => {}}
				editingAppointment={appointment}
				dashboard={otherPatientDashboard}
				toDateTimeLocalValue={(iso) => (iso ? iso.slice(0, 16) : "")}
				fromDateTimeLocalValue={(val) => val}
			/>,
		);
		assert.strictEqual(
			otherVisitHtml.includes('data-testid="appointment-open-visit-warning"'),
			false,
			"Warning badge must NOT appear when activeVisit belongs to another patient and appointment",
		);
	});

	it("renders empty markup when drawer is closed", () => {
		const closedHtml = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={false}
				onClose={() => {}}
				editingAppointment={buildAppointmentWithOpenVisit()}
				dashboard={mockDashboard}
			/>,
		);
		assert.strictEqual(closedHtml, "", "Closed QuickBookingDrawer must render nothing");
	});
});
