/**
 * scheduleAppointmentModalInlinePatient.test.tsx
 *
 * DENTE Dental CRM — Wave 41 Parity Suite (Mandates 8b, 8zi, 8wx):
 * 1. QuickBookingDrawer mode toggle buttons ('Из базы' / '+ Новый пациент')
 * 2. QuickBookingInlinePatientForm inline creation controls
 * 3. executeCreateInlinePatient & resolveOrAutoCreateSubmitPatient pure flows + error/empty boundaries
 *
 * Uses SSR renderToStaticMarkup + real exported helpers (0 createRoot / setupMockDom).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { QuickBookingInlinePatientForm } from "../QuickBookingInlinePatientForm";
import { executeCreateInlinePatient } from "../useQuickBookingPatientSearch";
import { resolveOrAutoCreateSubmitPatient } from "../quickBookingInlinePatient";
import {
	createTestAppointment,
	createTestDashboard,
	createTestJsonResponse,
	createTestMockFetch,
	createTestQuickBookingPatientSearch,
} from "./scheduleTestFixtures";

const mockDoctors = [
	{
		id: "doc-1",
		fullName: "Иванов Иван Иванович",
		role: "doctor" as const,
		specialties: ["therapist" as const],
		active: true,
	},
	{
		id: "doc-2",
		fullName: "Петров Петр Сергеевич",
		role: "doctor" as const,
		specialties: ["surgeon" as const],
		active: true,
	},
];

const mockChairs = [
	{
		id: "chair-1",
		name: "Кресло 1 (Терапия)",
		room: "1",
		color: "#0d9488",
		specialization: "therapist" as const,
		defaultDoctorId: "doc-1",
		active: true,
	},
	{
		id: "chair-2",
		name: "Кресло 2 (Хирургия)",
		room: "2",
		color: "#2563eb",
		specialization: "surgeon" as const,
		defaultDoctorId: "doc-2",
		active: true,
	},
];

const mockPatients = [
	{
		id: "pat-1",
		fullName: "Смирнов Алексей Владимирович",
		phone: "+7 999 111-22-33",
		status: "active" as const,
	},
	{
		id: "pat-2",
		fullName: "Кузнецова Мария Ивановна",
		phone: "+7 999 444-55-66",
		status: "active" as const,
	},
];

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
		staff: mockDoctors,
		chairs: mockChairs,
	},
	patients: mockPatients,
	appointments: [],
	activeVisit: null,
});

describe("1. AppointmentModal: Inline Quick Patient Mode (Mandates 8e, 8k)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("renders mode toggle buttons: 'Из базы' and '+ Новый пациент'", () => {
		const appt: Appointment = createTestAppointment({
			id: "new-123",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-09-08T10:00:00.000Z",
			endsAt: "2026-09-08T11:00:00.000Z",
			status: "planned",
		});

		const html = renderToStaticMarkup(
			<QuickBookingDrawer
				isOpen={true}
				editingAppointment={appt}
				dashboard={mockDashboard}
				onClose={() => {}}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				fromDateTimeLocalValue={(val) => `${val}:00.000Z`}
			/>,
		);

		assert.ok(html.includes('data-testid="appointment-patient-mode-select"'), "Mode select button must render");
		assert.ok(html.includes("Из базы"), "Select mode label must be rendered");
		assert.ok(html.includes('data-testid="quick-booking-new-patient-toggle"'), "New patient toggle must render");
		assert.ok(html.includes("+ Новый пациент"), "New patient label must be rendered");
	});

	it("renders inline patient creation form when showInlineNewPatient is true and omits it when false", () => {
		const baseProps = {
			dashboard: mockDashboard,
			setShowInlineNewPatient: () => {},
			newPatientFullName: "",
			setNewPatientFullName: () => {},
			newPatientPhone: "",
			setNewPatientPhone: () => {},
			newPatientBirthDate: "",
			setNewPatientBirthDate: () => {},
			isCreatingPatient: false,
			handleCreateInlinePatient: async () => {},
			newPatientFullNameInputRef: createRef<HTMLInputElement>(),
			potentialDuplicates: [],
			selectPatient: () => {},
			doctorUserId: "doc-1",
			doctors: mockDoctors,
		};

		const closedHtml = renderToStaticMarkup(
			<QuickBookingInlinePatientForm {...baseProps} showInlineNewPatient={false} />,
		);
		assert.strictEqual(closedHtml, "", "Inline patient form must be hidden when showInlineNewPatient=false");

		const openHtml = renderToStaticMarkup(
			<QuickBookingInlinePatientForm {...baseProps} showInlineNewPatient={true} />,
		);
		assert.match(openHtml, /<form[^>]*data-legacy-testid="appointment-inline-new-patient-panel"/);
		assert.ok(openHtml.includes('data-legacy-testid="appointment-quick-patient-name"'));
		assert.ok(openHtml.includes('data-legacy-testid="appointment-quick-patient-phone"'));
		assert.ok(openHtml.includes('data-legacy-testid="appointment-quick-patient-save-btn"'));
		assert.ok(openHtml.includes('data-legacy-testid="appointment-quick-patient-cancel-btn"'));
	});

	it("creates patient via executeCreateInlinePatient and auto-selects them", async () => {
		const received: Array<{ fullName: string; phone?: string | null }> = [];
		let selected: Patient | null = null;
		let selectedId = "";
		let searchQuery = "";
		let inlineOpen = true;
		let nextDashboard: Dashboard | null = null;

		const created = await executeCreateInlinePatient({
			newPatientFullName: "Соколов Дмитрий Петрович",
			newPatientPhone: "+7 900 123-45-67",
			newPatientBirthDate: "",
			searchQuery: "",
			dashboard: mockDashboard,
			setDashboard: (next) => {
				nextDashboard = next;
			},
			setSelectedPatient: (p) => {
				selected = p;
			},
			setPatientId: (id) => {
				selectedId = id;
			},
			setSearchQuery: (q) => {
				searchQuery = q;
			},
			setShowInlineNewPatient: (show) => {
				inlineOpen = show;
			},
			onQuickCreatePatient: async (data) => {
				received.push(data);
				return {
					id: "pat-quick-999",
					fullName: data.fullName,
					phone: data.phone ?? null,
				};
			},
		});

		assert.strictEqual(received.length, 1);
		assert.strictEqual(received[0]?.fullName, "Соколов Дмитрий Петрович");
		assert.strictEqual(received[0]?.phone, "+7 900 123-45-67");
		assert.strictEqual(created?.id, "pat-quick-999");
		assert.strictEqual(selectedId, "pat-quick-999");
		const capturedSelected: Patient | null = selected;
		assert.ok(capturedSelected !== null);
		assert.strictEqual(capturedSelected.fullName, "Соколов Дмитрий Петрович");
		assert.strictEqual(searchQuery, "Соколов Дмитрий Петрович");
		assert.strictEqual(inlineOpen, false);
		assert.ok(nextDashboard !== null, "Dashboard must be updated with newly created patient");
	});

	it("auto-creates inline patient on resolveOrAutoCreateSubmitPatient when name was typed", async () => {
		const calls: Array<{ fullName: string; phone?: string | null }> = [];
		let chosenId = "";
		let chosenPatient: Patient | null = null;

		const patientSearch = createTestQuickBookingPatientSearch({
			patientId: "",
			newPatientFullName: "Быстрый Пациент Без Спешки",
			newPatientPhone: "",
			searchQuery: "",
			setPatientId: (id) => {
				chosenId = id;
			},
			setSelectedPatient: (p) => {
				chosenPatient = p;
			},
			onQuickCreatePatient: async (data) => {
				calls.push(data);
				return {
					id: "pat-auto-created",
					fullName: data.fullName,
				};
			},
		});

		const resolvedId = await resolveOrAutoCreateSubmitPatient(patientSearch, "primary");
		assert.strictEqual(resolvedId, "pat-auto-created");
		assert.strictEqual(calls.length, 1);
		assert.strictEqual(calls[0]?.fullName, "Быстрый Пациент Без Спешки");
		assert.strictEqual(chosenId, "pat-auto-created");
		const capturedChosen: Patient | null = chosenPatient;
		assert.ok(capturedChosen !== null);
		assert.strictEqual(capturedChosen.id, "pat-auto-created");
	});

	it("rejects blank inline input without API call and returns null when both callback and API fail", async () => {
		let focusCount = 0;
		let callbackCalls = 0;

		const emptyResult = await executeCreateInlinePatient({
			newPatientFullName: "   ",
			newPatientPhone: "",
			newPatientBirthDate: "",
			searchQuery: "   ",
			setSelectedPatient: () => {},
			setPatientId: () => {},
			setSearchQuery: () => {},
			setShowInlineNewPatient: () => {},
			focusNameInput: () => {
				focusCount += 1;
			},
			onQuickCreatePatient: async () => {
				callbackCalls += 1;
				return null;
			},
		});
		assert.strictEqual(emptyResult, null);
		assert.strictEqual(focusCount, 1, "Empty input must focus name field");
		assert.strictEqual(callbackCalls, 0, "Empty input must not call onQuickCreatePatient");

		globalThis.fetch = createTestMockFetch(async () =>
			createTestJsonResponse({ error: "Service unavailable" }, 500),
		);
		let selectedAfterFail = "";
		const failedResult = await executeCreateInlinePatient({
			newPatientFullName: "Пациент Ошибка Сети",
			newPatientPhone: "+7 900 000-00-00",
			newPatientBirthDate: "",
			searchQuery: "",
			setSelectedPatient: () => {},
			setPatientId: (id) => {
				selectedAfterFail = id;
			},
			setSearchQuery: () => {},
			setShowInlineNewPatient: () => {},
			onQuickCreatePatient: async () => {
				throw new Error("Simulated callback failure");
			},
		});
		assert.strictEqual(failedResult, null, "Must return null when callback throws and API returns 500");
		assert.strictEqual(selectedAfterFail, "", "Must not select a phantom patient ID on failure");
	});
});
