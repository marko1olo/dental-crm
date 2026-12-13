/**
 * appointmentQuickActionsAutonomyWave49.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 232 (Wave 49):
 * «расписание_действие::разблокировка_действий_связи_в_карточке_приёма_и_неблокирующее_создание_пациента_у_кресла»
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Supreme Law: THE HAMMER MASTER PROMPT (cto supremacy, zero mocks, Apple HIG).
 * - Mandate 8c: Dominant Workspace & 44x44px touch targets floor.
 * - Mandate 8d п. 4 & 7: WCAG contrast, 0 cartoon emojis (Lucide icons only).
 * - Mandate 8e п. 2: Doctor & Staff Autonomy (NO disabled buttons due to empty secondary fields).
 * - Mandate 8k: CRM != Reality Simulator (friction-killer law, fast 1-click fallback).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it, beforeEach, afterEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { Appointment, Dashboard } from "@dental/shared";

if (typeof registerHooks === "function") {
	try {
		registerHooks({
			load(url, context, nextLoad) {
				if (url.endsWith(".css")) {
					return {
						format: "module",
						shortCircuit: true,
						source: "export default {};",
					};
				}
				return nextLoad(url, context);
			},
		});
	} catch {
		// Ignore if already registered
	}
}

import { AppointmentQuickActions } from "../AppointmentQuickActions";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { resolveOrAutoCreateSubmitPatient } from "../quickBookingInlinePatient";
import {
	clickNode,
	findNodeByTestId,
	hasCartoonEmojis,
	setupMockDom,
} from "./scheduleMockDomHarness";
import { createTestAppointment, createTestDashboard } from "./scheduleTestFixtures";

const mockAppointment: Appointment = createTestAppointment({
	id: "appt-wave49-01",
	organizationId: "00000000-0000-0000-0000-000000000000",
	patientId: "pat-101",
	doctorUserId: "doc-1",
	chairId: "chair-1",
	startsAt: "2026-09-09T14:00:00.000Z",
	endsAt: "2026-09-09T15:00:00.000Z",
	status: "planned",
	reason: "Осмотр и консультация",
	comment: null,
});

const mockDashboard: Dashboard = createTestDashboard({
	patients: [
		{ id: "pat-101", fullName: "Кузнецов Денис Иванович", phone: "+7 (999) 111-22-33" },
	],
	appointments: [mockAppointment],
	clinicSettings: {
		staff: [
			{ id: "doc-1", fullName: "Д-р Смирнова Анна", role: "doctor", active: true, specialties: ["therapist"] },
		],
		chairs: [
			{ id: "chair-1", name: "Кабинет №1", active: true },
		],
		profile: {
			mode: "solo_doctor",
			timezone: "Europe/Moscow",
		},
	},
});

const mockLabels: Record<Appointment["status"], string> = {
	planned: "Запланирован",
	confirmed: "Подтвержден",
	arrived: "Пришел",
	in_treatment: "В кресле",
	completed: "Завершен",
	cancelled: "Отменен",
	no_show: "Не явился",
};

describe("Wave 49 (Feature 232): Unblocked Communication Actions & Non-blocking Inline Patient", () => {
	let mockDomEnv: ReturnType<typeof setupMockDom>;
	const originalFetch = globalThis.fetch;

	beforeEach(() => {
		mockDomEnv = setupMockDom();
		mockDomEnv.clearClipboard();
		mockDomEnv.clearToastEvents();
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 1: AppointmentQuickActions Communication Buttons Autonomy (Mandate 8e, 8k)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("1. AppointmentQuickActions: Unblocked Communication Buttons", () => {
		it("1.1. Omits communication group only when startsAt is missing, regardless of patientPhone", () => {
			const htmlNoTime = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-no-time",
					currentStatus: "planned",
					patientName: "Алексеев Алексей",
					patientPhone: "+7 (999) 111-22-33",
					startsAt: undefined,
					onStatusChange: () => {},
				}),
			);
			assert.equal(htmlNoTime.includes('data-testid="appointment-communication-actions"'), false);

			const htmlWithTime = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-with-time",
					currentStatus: "planned",
					patientName: "Алексеев Алексей",
					patientPhone: null,
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);
			assert.equal(htmlWithTime.includes('data-testid="appointment-communication-actions"'), true);
		});

		it("1.2. Renders SMS and WhatsApp buttons when patientPhone is null", () => {
			const html = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-null-phone",
					currentStatus: "planned",
					patientName: "Алексеев Алексей",
					patientPhone: null,
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);

			assert.ok(html.includes("data-testid=\"appointment-communication-actions\""), "Communication group must render");
			assert.ok(html.includes("data-testid=\"appointment-action-wa-reminder\""), "WA reminder button must render");
			assert.ok(html.includes("data-testid=\"appointment-action-copy-sms\""), "SMS copy button must render");
			assert.ok(html.includes("data-testid=\"appointment-action-wa-confirm\""), "WA confirm button must render");
			assert.ok(html.includes("data-testid=\"appointment-action-wa-shift\""), "WA shift button must render");
		});

		it("1.3. Renders SMS and WhatsApp buttons when patientPhone is undefined", () => {
			const html = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-undef-phone",
					currentStatus: "planned",
					patientName: "Сергеев Сергей",
					patientPhone: undefined,
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);

			assert.ok(html.includes("data-testid=\"appointment-action-copy-sms\""), "SMS button must render with undefined phone");
			assert.ok(html.includes("data-testid=\"appointment-action-wa-reminder\""), "WA button must render with undefined phone");
		});

		it("1.4. Renders SMS and WhatsApp buttons when patientPhone is empty string", () => {
			const html = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-empty-phone",
					currentStatus: "planned",
					patientName: "Михайлов Михаил",
					patientPhone: "",
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);

			assert.ok(html.includes("data-testid=\"appointment-action-copy-sms\""), "SMS button must render with empty phone");
			assert.ok(html.includes("data-testid=\"appointment-action-wa-reminder\""), "WA button must render with empty phone");
		});

		it("1.5. Communication buttons have disabled={false} and no disabled attributes in rendered HTML", () => {
			const html = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-unblocked",
					currentStatus: "planned",
					patientName: "Васильев Василий",
					patientPhone: null,
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);

			const waMatch = html.match(/<button[^>]*data-testid="appointment-action-wa-reminder"[^>]*>/);
			assert.ok(waMatch, "Must find WA reminder button");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(waMatch[0]), false, "WA button must not have disabled attribute");

			const smsMatch = html.match(/<button[^>]*data-testid="appointment-action-copy-sms"[^>]*>/);
			assert.ok(smsMatch, "Must find SMS button");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(smsMatch[0]), false, "SMS button must not have disabled attribute");
		});

		it("1.6. Satisfies touch target floor >= 44x44px and zero cartoon emojis in rendered HTML (Mandate 8c & 8d)", () => {
			const html = renderToString(
				React.createElement(AppointmentQuickActions, {
					appointmentId: "appt-touch-floor",
					currentStatus: "planned",
					patientName: "Васильев Василий",
					patientPhone: "+7 (999) 123-45-67",
					startsAt: "2026-09-09T14:00:00.000Z",
					onStatusChange: () => {},
				}),
			);
			assert.ok(
				html.includes("min-h-[44px] min-w-[44px]"),
				"Communication buttons must render min-h-[44px] min-w-[44px] touch target floor",
			);
			assert.equal(hasCartoonEmojis(html), false, "Zero cartoon emojis allowed in rendered HTML");
		});

		it("1.7. Clicking WhatsApp button without patientPhone triggers warning toast and copies text to clipboard", async () => {
			const container = mockDomEnv.doc.createElement("div");
			const root: Root = createRoot(container);

			await act(async () => {
				root.render(
					React.createElement(AppointmentQuickActions, {
						appointmentId: "appt-click-wa",
						currentStatus: "planned",
						patientName: "Фёдоров Фёдор",
						patientPhone: null,
						doctorName: "Д-р Смирнова",
						startsAt: "2026-09-09T14:00:00.000Z",
						onStatusChange: () => {},
					}),
				);
			});

			const waBtn = findNodeByTestId(container, "appointment-action-wa-reminder");
			assert.ok(waBtn, "Must find WA reminder button in mounted DOM");

			await clickNode(waBtn);

			// Toast events: warning about missing phone, then info about text copied to clipboard
			const toasts = mockDomEnv.getToastEvents();
			assert.ok(toasts.length >= 2, `Expected at least 2 toast notifications, got ${toasts.length}`);

			const warningToast = toasts.find((t) => t.type === "warning");
			assert.ok(warningToast, "Must show warning toast");
			assert.ok(
				warningToast.text.includes("Укажите номер телефона пациента в карточке приёма для отправки в WhatsApp"),
				`Unexpected toast message: ${warningToast.text}`,
			);

			const infoToast = toasts.find((t) => t.type === "info");
			assert.ok(infoToast, "Must show info toast about copied text");
			assert.ok(
				infoToast.text.includes("Текст сообщения скопирован в буфер обмена"),
				`Unexpected info toast message: ${infoToast.text}`,
			);

			// Clipboard text must contain patient name and appointment details
			const clipboard = mockDomEnv.getClipboardText();
			assert.ok(clipboard.length > 0, "Clipboard must contain generated appointment message");
			assert.ok(clipboard.includes("Фёдоров Фёдор"), "Clipboard text must mention patient name");
		});

		it("1.8. Clicking SMS button copies reminder text to clipboard and triggers success toast", async () => {
			const container = mockDomEnv.doc.createElement("div");
			const root: Root = createRoot(container);

			await act(async () => {
				root.render(
					React.createElement(AppointmentQuickActions, {
						appointmentId: "appt-click-sms",
						currentStatus: "planned",
						patientName: "Николаев Николай",
						patientPhone: null,
						doctorName: "Д-р Смирнова",
						startsAt: "2026-09-09T14:00:00.000Z",
						onStatusChange: () => {},
					}),
				);
			});

			const smsBtn = findNodeByTestId(container, "appointment-action-copy-sms");
			assert.ok(smsBtn, "Must find SMS button in mounted DOM");

			await clickNode(smsBtn);

			const toasts = mockDomEnv.getToastEvents();
			const successToast = toasts.find((t) => t.type === "success");
			assert.ok(successToast, "Must show success toast for SMS copy");
			assert.ok(
				successToast.text.includes("Николаев Николай"),
				`Success toast must mention patient: ${successToast.text}`,
			);

			const clipboard = mockDomEnv.getClipboardText();
			assert.ok(clipboard.length > 0, "Clipboard must contain generated SMS text");
			assert.ok(clipboard.includes("Николаев Николай"), "Clipboard must mention patient name");
		});
	});

	// ─────────────────────────────────────────────────────────────────────────────
	// Suite 2: QuickBooking Non-blocking Inline Patient Creation (Mandates 8e, 8k, 8n)
	// ─────────────────────────────────────────────────────────────────────────────
	describe("2. QuickBooking: Non-blocking Inline Patient Creation", () => {
		it("2.1. QuickBookingDrawer renders primary submit button without disabled:cursor-not-allowed", () => {
			const emptyDashboard: Dashboard = createTestDashboard({
				patients: [],
				appointments: [],
				clinicSettings: {
					staff: [{ id: "doc-1", fullName: "Д-р Смирнова", role: "doctor", active: true }],
					chairs: [{ id: "chair-1", name: "Кресло 1", active: true }],
					profile: { clinicName: "ДЕНТЕ" },
				},
			});
			const prevDoc = Reflect.get(globalThis, "document");
			Reflect.set(globalThis, "document", undefined);
			let html = "";
			try {
				html = renderToString(
					React.createElement(QuickBookingDrawer, {
						isOpen: true,
						onClose: () => {},
						initialDateIso: "2026-09-09",
						initialTimeStr: "14:00",
						dashboard: emptyDashboard,
						denteClinicalMutationHeaders: () => ({}),
						onSuccess: () => {},
						showToast: () => {},
					}),
				);
			} finally {
				Reflect.set(globalThis, "document", prevDoc);
			}
			assert.ok(html.includes('data-testid="quick-booking-drawer"'));
			const saveBtnMatch = html.match(/<button[^>]*data-testid="quick-drawer-save-btn"[^>]*>/);
			assert.ok(saveBtnMatch, "Save CTA button must render");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(saveBtnMatch[0]), false, "Save CTA must never be disabled");
			assert.equal(hasCartoonEmojis(html), false);
		});

		it("2.2. resolveOrAutoCreateSubmitPatient resolves existing, emergency fallback, phone fallback, and 409 conflict", async () => {
			const noopSelect = () => {};
			const existing = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "pat-already",
					newPatientFullName: "",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
				},
				"planned",
			);
			assert.equal(existing, "pat-already");

			const emptyNonEmergency = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
				},
				"planned",
			);
			assert.equal(emptyNonEmergency, null);

			let createdEmergencyName = "";
			const emergencyRes = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
					onQuickCreatePatient: async (payload) => {
						createdEmergencyName = payload.fullName;
						return { id: "pat-emerg-1" };
					},
				},
				"emergency",
			);
			assert.equal(emergencyRes, "pat-emerg-1");
			assert.equal(createdEmergencyName, "Пациент с острой болью (срочно)");

			let createdPhoneName = "";
			const phoneOnlyRes = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "",
					newPatientPhone: "+7 (999) 555-12-34",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
					onQuickCreatePatient: async (payload) => {
						createdPhoneName = payload.fullName;
						return { id: "pat-phone-1" };
					},
				},
				"planned",
			);
			assert.equal(phoneOnlyRes, "pat-phone-1");
			assert.equal(createdPhoneName, "Пациент (+7 (999) 555-12-34)");

			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({ existingPatient: { id: "pat-conflict-existing" } }),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			const conflictRes = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "Дубль Пациент",
					newPatientPhone: "+7 (999) 000-11-22",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
					denteClinicalMutationHeaders: () => ({}),
				},
				"planned",
			);
			assert.equal(conflictRes, "pat-conflict-existing");

			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "DB down" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const httpFailedRes = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "Ошибка Тест",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
				},
				"planned",
			);
			assert.equal(httpFailedRes, null);

			mockDomEnv.clearToastEvents();
			globalThis.fetch = (async () => {
				throw new Error("Network offline");
			}) as typeof fetch;
			const failedRes = await resolveOrAutoCreateSubmitPatient(
				{
					patientId: "",
					newPatientFullName: "Сеть Ошибка",
					newPatientPhone: "",
					newPatientBirthDate: "",
					searchQuery: "",
					setSelectedPatient: noopSelect,
					setPatientId: noopSelect,
				},
				"planned",
			);
			assert.equal(failedRes, null);
			const errorToasts = mockDomEnv.getToastEvents().filter((t) => t.type === "error");
			assert.equal(errorToasts[0]?.type, "error");
			assert.ok(errorToasts[0]?.text.includes("проверьте сетевое соединение"));
		});
	});
});
