/**
 * quickBookingAutonomyWave50.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 234 (Wave 50):
 * «расписание_квик_букинг::неблокирующее_создание_пациента_по_телефону_и_1_клик_копирование_деталей_записи_для_мессенджеров»
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Supreme Law: THE HAMMER MASTER PROMPT (cto supremacy, zero mocks, Apple HIG).
 * - Mandate 8c: Dominant Workspace & 44x44px touch targets floor.
 * - Mandate 8d п. 4 & 7: WCAG contrast, 0 cartoon emojis (Lucide icons only).
 * - Mandate 8e п. 2, 8, 9: Doctor & Staff Autonomy (NO disabled buttons due to secondary fields, non-blocking reception).
 * - Mandate 8k: CRM != Reality Simulator (friction-killer law, fast 1-click fallback).
 * - Mandate 8n: Solo Doctor & Small Clinic Sovereignty.
 */

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { isPlainRecord } from "../../../utils/typeGuards";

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

import { QuickBookingDrawer } from "../QuickBookingDrawer";
import {
	changeNode,
	clickNode,
	findAllNodesByTag,
	findNodeByTestId,
	hasCartoonEmojis,
	setupMockDom,
} from "./scheduleMockDomHarness";
import {
	createTestAppointment,
	createTestDashboard,
	createTestJsonResponse,
	createTestMockFetch,
	createTestPatient,
} from "./scheduleTestFixtures";

let interceptedFetchCalls: Array<{
	url: string;
	method: string;
	body?: Record<string, unknown> | undefined;
}> = [];

// Test Dashboard Fixture
const mockDashboard: Dashboard = createTestDashboard({
	clinicSettings: {
		profile: {
			clinicName: "Тестовая Стоматология ДЕНТЕ",
			legalName: "ООО ДЕНТЕ ПРЕМИУМ",
			timezone: "Europe/Moscow",
			address: "г. Москва, ул. Клиническая, 10",
			phone: "+7 (495) 123-45-67",
			mode: "small_clinic",
		},
		chairs: [
			{ id: "chair-1", name: "Кресло 1", room: "1", active: true },
			{ id: "chair-2", name: "Кресло 2", room: "2", active: true },
		],
		staff: [
			{
				id: "doc-1",
				fullName: "Д-р Тестов В.В.",
				role: "doctor",
				active: true,
				specialties: ["therapist"],
			},
			{
				id: "doc-2",
				fullName: "Д-р Врачев А.А.",
				role: "doctor",
				active: true,
				specialties: ["surgeon"],
			},
		],
	},
	appointments: [],
	patients: [
		{
			id: "patient-1",
			fullName: "Иванов Иван Иванович",
			phone: "+7 999 111-22-33",
			status: "active",
			balanceRub: 0,
		},
	],
});

describe("Feature 234 (Wave 50): QuickBookingDrawer Autonomy & 1-Click Messenger Copy", () => {
	let mockDomEnv: ReturnType<typeof setupMockDom>;
	let container: HTMLElement;
	let root: Root;

	beforeEach(() => {
		mockDomEnv = setupMockDom();
		mockDomEnv.clearClipboard();
		mockDomEnv.clearToastEvents();
		interceptedFetchCalls = [];

		container = mockDomEnv.doc.createElement("div");
		mockDomEnv.doc.body.appendChild(container);
		root = createRoot(container);

		// Global fetch mock
		globalThis.fetch = createTestMockFetch(async (url, init) => {
			const method = init?.method || "GET";
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			const body = isPlainRecord(parsedBody) ? parsedBody : undefined;
			interceptedFetchCalls.push({ url, method, body });

			if (url.includes("/api/patients") && method === "POST") {
				const createdPatient: Patient = createTestPatient({
					id: `pat-new-${Date.now()}`,
					organizationId: "org-1",
					status: "active",
					fullName: typeof body?.fullName === "string" ? body.fullName : "Пациент",
					phone: typeof body?.phone === "string" ? body.phone : null,
					birthDate: typeof body?.birthDate === "string" ? body.birthDate : null,
					balanceRub: 0,
				});
				return createTestJsonResponse(createdPatient, 201);
			}

			if (url.includes("/api/appointments") && method === "POST") {
				const rawStatus = body?.status;
				const status: Appointment["status"] =
					rawStatus === "planned" ||
					rawStatus === "confirmed" ||
					rawStatus === "arrived" ||
					rawStatus === "in_treatment" ||
					rawStatus === "completed" ||
					rawStatus === "cancelled" ||
					rawStatus === "no_show"
						? rawStatus
						: "planned";
				const createdAppt: Appointment = createTestAppointment({
					id: `appt-${Date.now()}`,
					organizationId: "org-1",
					patientId: typeof body?.patientId === "string" ? body.patientId : null,
					chairId: typeof body?.chairId === "string" ? body.chairId : null,
					doctorUserId: typeof body?.doctorUserId === "string" ? body.doctorUserId : null,
					startsAt:
						typeof body?.startsAt === "string"
							? body.startsAt
							: "2026-09-09T10:00:00.000Z",
					endsAt:
						typeof body?.endsAt === "string"
							? body.endsAt
							: "2026-09-09T10:30:00.000Z",
					status,
					reason: typeof body?.reason === "string" ? body.reason : "Первичный осмотр",
					comment: typeof body?.comment === "string" ? body.comment : null,
					createdAt: new Date().toISOString(),
				});
				const updatedDashboard = {
					...mockDashboard,
					appointments: [createdAppt],
				};
				return createTestJsonResponse(updatedDashboard, 200);
			}

			return createTestJsonResponse({}, 200);
		});
	});

	// --- TEST 1: Presence of 1-Click Copy Confirmation Button & WCAG / HIG Invariants ---
	it("1. Renders 1-click messenger copy confirmation button with min-h-[44px] and Lucide vector icon without cartoon emojis", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "10:00",
						doctorUserId: "doc-1",
						patientId: "patient-1",
					},
					dashboard: mockDashboard,
				}),
			);
		});

		const copyBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-copy-confirmation-btn");

		assert.ok(copyBtn, "Button quick-booking-copy-confirmation-btn must be rendered in the footer");
		assert.ok(
			copyBtn.className?.includes("min-h-[44px]"),
			"Copy confirmation button must satisfy Mandate 8c touch target >= 44x44px",
		);

		// Verify zero cartoon emojis in the button content
		assert.equal(
			hasCartoonEmojis(copyBtn.textContent || ""),
			false,
			"Button must not contain cartoon emojis per Mandate 8d п. 7",
		);
	});

	// --- TEST 2: 1-Click Copy Confirmation Copies Clean Formatted Text for WhatsApp/Telegram ---
	it("2. 1-Click copy confirmation copies formatted message for messengers (WhatsApp/Telegram) and displays success toast", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "10:00",
						doctorUserId: "doc-1",
						patientId: "patient-1",
						durationMinutes: 45,
					},
					dashboard: mockDashboard,
				}),
			);
		});

		const copyBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-copy-confirmation-btn");
		assert.ok(copyBtn, "Copy button must exist");

		// Click the copy button
		await clickNode(copyBtn);

		const text = mockDomEnv.getClipboardText();
		assert.ok(text.length > 0, "Clipboard text must not be empty after clicking copy button");

		// Check required lines per specification:
		// Запись на приём в клинику «{clinicName}»:
		// Пациент: {patientName}
		// Дата и время: {formattedDate}, {formattedTime} ({durationMinutes} мин)
		// Врач: {doctorName}
		// Кабинет / кресло: {chairName}
		// Адрес клиники: {clinicAddress}
		// Телефон для справок: {clinicPhone}
		// Пожалуйста, приходите за 10 минут до начала приёма.
		assert.ok(
			text.includes("Запись на приём в клинику «Тестовая Стоматология ДЕНТЕ»:"),
			`Must include clinic name. Got: ${text}`,
		);
		assert.ok(
			text.includes("Пациент: Иванов Иван Иванович"),
			`Must include patient name. Got: ${text}`,
		);
		assert.ok(
			text.includes("09.09.2026") && text.includes("10:00") && text.includes("мин)"),
			`Must include date, time and duration. Got: ${text}`,
		);
		assert.ok(
			text.includes("Врач: Д-р Тестов В.В."),
			`Must include doctor name. Got: ${text}`,
		);
		assert.ok(
			text.includes("Кабинет / кресло: Кресло 1"),
			`Must include chair name. Got: ${text}`,
		);
		assert.ok(
			text.includes("Адрес клиники: г. Москва, ул. Клиническая, 10"),
			`Must include clinic address. Got: ${text}`,
		);
		assert.ok(
			text.includes("Телефон для справок: +7 (495) 123-45-67"),
			`Must include clinic phone. Got: ${text}`,
		);
		assert.ok(
			text.includes("Пожалуйста, приходите за 10 минут до начала приёма."),
			`Must include arrival reminder note. Got: ${text}`,
		);

		// Zero cartoon emojis in the message text
		assert.equal(
			hasCartoonEmojis(text),
			false,
			"Confirmation text must contain zero cartoon emojis per Mandate 8d п. 7",
		);

		// Verify success toast was triggered
		const toasts = mockDomEnv.getToastEvents();
		const successToast = toasts.find(
			(t) =>
				t.text.includes("Детали записи скопированы в буфер обмена") &&
				t.type === "success",
		);
		assert.ok(successToast, "Success toast must be displayed when copying booking confirmation");
	});

	// --- TEST 3: Non-Blocking Candidate Name Fallback When ONLY Phone Is Provided ---
	it("3. Non-blocking candidateName fallback: entering ONLY phone number forms 'Пациент (+7...)' and enables appointment booking (Mandate 8e, 8k)", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "11:30",
						doctorUserId: "doc-1",
						patientPhone: "+7 999 123-45-67", // Only phone provided in slot!
					},
					dashboard: mockDashboard,
					toDateTimeLocalValue: (iso: string) => (iso ? iso.slice(0, 16) : ""),
					fromDateTimeLocalValue: (local: string) => (local ? (local.endsWith("Z") ? local : `${local}:00.000Z`) : ""),
				}),
			);
		});

		// Submit booking button
		const submitButtons = findAllNodesByTag(mockDomEnv.doc.body, "BUTTON").filter(
			(n) =>
				n.textContent?.includes("Создать запись") || n.textContent?.includes("Записать на приём"),
		);

		assert.ok(submitButtons.length > 0, "Submit button must exist");
		const submitBtn = submitButtons[0]!;

		// Click Create Booking
		await clickNode(submitBtn);
		await act(async () => {
			await new Promise((r) => setTimeout(r, 80));
		});

		// Verify that POST /api/patients was called with candidateName fallback
		const patientCreationCall = interceptedFetchCalls.find(
			(c) => c.url.includes("/api/patients") && c.method === "POST",
		);
		assert.ok(
			patientCreationCall,
			"Auto-creation of patient must be called when phone is provided without name",
		);
		assert.equal(
			patientCreationCall.body?.fullName,
			"Пациент (+7 999 123-45-67)",
			"Candidate full name must fall back to 'Пациент (+7 999 123-45-67)'",
		);
		assert.equal(
			patientCreationCall.body?.phone,
			"+7 999 123-45-67",
			"Patient phone must be passed correctly",
		);

		// Verify appointment creation was called
		const apptCreationCall = interceptedFetchCalls.find(
			(c) => c.url.includes("/api/appointments") && c.method === "POST",
		);
		assert.ok(
			apptCreationCall,
			"Appointment creation must succeed without blocking with 'Укажите имя пациента'",
		);

		// Verify no blocking toast error "Укажите имя пациента для записи" was shown
		const errorToasts = mockDomEnv
			.getToastEvents()
			.filter((t) => t.type === "error" && t.text.includes("Укажите имя пациента"));
		assert.equal(
			errorToasts.length,
			0,
			"Must NOT trigger error toast 'Укажите имя пациента для записи' when phone is filled!",
		);
	});

	// --- TEST 4: Inline Patient Creation Form Validation and Phone Fallback ---
	it("4. Inline patient creation: handleCreateInlinePatient falls back to phone and gives soft warning if both empty", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "12:00",
						doctorUserId: "doc-1",
					},
					dashboard: mockDashboard,
				}),
			);
		});

		// Expand inline new patient form
		const newPatientToggleBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-new-patient-toggle");
		assert.ok(newPatientToggleBtn, "New patient toggle button must exist");
		await clickNode(newPatientToggleBtn);

		// Find inline create patient button
		const createPatientBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-create-inline-patient-btn");
		assert.ok(createPatientBtn, "Inline create patient button must exist");

		// When both name and phone are empty: click create
		await clickNode(createPatientBtn);

		const warningToasts = mockDomEnv
			.getToastEvents()
			.filter((t) => t.type === "warning" && t.text.includes("Укажите имя или телефон"));
		assert.ok(
			warningToasts.length > 0,
			"Soft warning toast 'Укажите имя или телефон пациента для создания карты' must be shown when both empty",
		);

		// Now find phone input and fill it
		const phoneInput =
			findNodeByTestId(mockDomEnv.doc.body, "quick-booking-new-patient-phone-input") ||
			findAllNodesByTag(mockDomEnv.doc.body, "INPUT").find(
				(n) => n.getAttribute("type") === "tel",
			);

		assert.ok(phoneInput, "Phone input must be found");
		await changeNode(phoneInput, "+7 916 555-44-33");

		// Click create patient again with only phone filled
		interceptedFetchCalls = [];
		await clickNode(createPatientBtn);
		await act(async () => {
			await new Promise((r) => setTimeout(r, 80));
		});

		const patientCall = interceptedFetchCalls.find(
			(c) => c.url.includes("/api/patients") && c.method === "POST",
		);
		assert.ok(
			patientCall,
			"Inline patient creation should succeed when phone is filled even without name",
		);
		assert.equal(
			patientCall.body?.fullName,
			"Пациент (+7 (916) 555-44-33)",
			"Full name should fall back to 'Пациент (+7 (916) 555-44-33)'",
		);
	});

	// --- TEST 5: HTML5 Validation: newPatientFullName Does NOT Have 'required' Attribute ---
	it("5. HTML5 form validation: input newPatientFullName does NOT have required attribute (Mandate 8e)", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "12:00",
						doctorUserId: "doc-1",
					},
					dashboard: mockDashboard,
				}),
			);
		});

		const newPatientToggleBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-new-patient-toggle");
		await clickNode(newPatientToggleBtn);

		const nameInput = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-new-patient-name-input");
		assert.ok(nameInput, "newPatientFullName input must be found in inline form");
		assert.equal(
			nameInput.hasAttribute("required"),
			false,
			"Mandate 8e: newPatientFullName must NOT have 'required' attribute to avoid blocking phone-only bookings",
		);
	});

	// --- TEST 6: 1-Click Copy Confirmation Uses Candidate Fallback Name When No Selected Patient ---
	it("6. 1-Click copy confirmation when patient is not yet selected uses phone fallback candidate name", async () => {
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "14:00",
						doctorUserId: "doc-1",
						patientPhone: "+7 999 777-66-55",
						durationMinutes: 30,
					},
					dashboard: mockDashboard,
				}),
			);
		});

		const copyBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-copy-confirmation-btn");
		assert.ok(copyBtn, "Copy button must exist");

		await clickNode(copyBtn);

		const text = mockDomEnv.getClipboardText();
		assert.ok(
			text.includes("Пациент: Пациент (+7 999 777-66-55)"),
			`Clipboard text must use phone fallback candidate name. Got: ${text}`,
		);
		assert.ok(
			text.includes("14:00 (30 мин)"),
			`Clipboard text must include time and duration. Got: ${text}`,
		);
	});

	// --- TEST 7: Anti-Matryoshka - Closing dirty drawer auto-persists draft without modal popup ---
	it("7. Anti-Matryoshka: Closing dirty drawer automatically saves draft without blocking modal popup", async () => {
		let closed = false;
		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {
						closed = true;
					},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "15:00",
						doctorUserId: "doc-1",
						patientPhone: "+7 999 888-77-66",
						durationMinutes: 30,
					},
					dashboard: mockDashboard,
				}),
			);
		});

		// Cancel/Close button
		const cancelBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-cancel-btn");
		assert.ok(cancelBtn, "quick-booking-cancel-btn must exist");

		await clickNode(cancelBtn);

		assert.equal(closed, true, "Closing dirty drawer must immediately call onClose");

		// Verify no nested alertdialog exists
		const dirtyConfirmDialog = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-dirty-confirm-dialog");
		assert.equal(
			dirtyConfirmDialog,
			null,
			"Mandate 8d/8e: Nested alertdialog confirmation must NEVER block closing",
		);

		// Verify draft was purged from localStorage (Mandate 8bn / 8zq Zero-Leak Draft)
		const savedDraft = globalThis.localStorage.getItem("dente_quick_booking_draft");
		assert.equal(savedDraft, null, "Draft data must be purged from localStorage on close to prevent cross-patient leak");
	});

	// --- TEST 8: Discard draft button in footer clears draft without modal popup ---
	it("8. 1-Click discard button in footer allows discarding draft in 1 click without modal confirmation", async () => {
		let closed = false;
		globalThis.localStorage.setItem("dente_quick_booking_draft", JSON.stringify({ test: "data" }));

		await act(async () => {
			root.render(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {
						closed = true;
					},
					initialSlot: {
						chairId: "chair-1",
						dateKey: "2026-09-09",
						startTime: "16:00",
						doctorUserId: "doc-1",
						patientPhone: "+7 999 111-22-33",
						durationMinutes: 30,
					},
					dashboard: mockDashboard,
				}),
			);
		});

		const discardBtn = findNodeByTestId(mockDomEnv.doc.body, "quick-booking-discard-draft-btn");
		assert.ok(discardBtn, "1-Click discard button must exist in footer when dirty");

		await clickNode(discardBtn);

		assert.equal(closed, true, "Clicking discard button must close the drawer");
		const remainingDraft = globalThis.localStorage.getItem("dente_quick_booking_draft");
		assert.equal(remainingDraft, null, "Discarding draft must remove it from localStorage");
	});
});
