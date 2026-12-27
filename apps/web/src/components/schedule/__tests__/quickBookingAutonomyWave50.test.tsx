/**
 * quickBookingAutonomyWave50.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 234 (Wave 50):
 * «расписание_квик_букинг::неблокирующее_создание_пациента_по_телефону_и_1_клик_копирование_деталей_записи_для_мессенджеров»
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, Patient } from "@dental/shared";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import {
	QuickBookingDrawer,
	QuickBookingDrawerFooter,
} from "../QuickBookingDrawer";
import { QuickBookingInlinePatientForm } from "../QuickBookingInlinePatientForm";
import { executeCopyConfirmationFlow } from "../quickBookingConfirmationText";
import { purgeQuickBookingDraft } from "../useQuickBookingDraft";
import { resolveOrAutoCreateSubmitPatient } from "../quickBookingInlinePatient";
import { executeCreateInlinePatient } from "../useQuickBookingPatientSearch";
import { buildQuickBookingPayload } from "../quickBookingSubmitPayload";
import {
	createTestDashboard,
	createTestJsonResponse,
	createTestMockFetch,
	createTestPatient,
} from "./scheduleTestFixtures";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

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

describe("Feature 234 (Wave 50): QuickBookingDrawer Autonomy & Messenger Copy", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. Renders messenger copy confirmation button with mobile >=44px floor and zero cartoon emojis", () => {
		const html = renderToStaticMarkup(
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

		const copyBtnMatch = html.match(
			/<button[^>]*data-testid="quick-booking-copy-confirmation-btn"[^>]*>([\s\S]*?)<\/button>/,
		);
		assert.ok(copyBtnMatch, "Button quick-booking-copy-confirmation-btn must render in footer");
		assert.ok(
			copyBtnMatch[0].includes("max-md:min-h-[44px]") || copyBtnMatch[0].includes("min-h-[44px]"),
			"Copy confirmation button must satisfy Mandate 8c touch target floor on mobile",
		);
		assert.equal(CARTOON_EMOJI_REGEX.test((copyBtnMatch[1] ?? "").replace(/[✓✕]/g, "")), false);
	});

	it("2. executeCopyConfirmationFlow formats messenger text, copies it, and warns when clipboard fails", async () => {
		const toasts: Array<{ text?: string; type?: string }> = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		try {
			let copiedText = "";
			const text = await executeCopyConfirmationFlow({
				patientSearch: {
					selectedPatient: { fullName: "Иванов Иван Иванович" },
				},
				appointmentType: "primary",
				doctors: mockDashboard.clinicSettings.staff,
				doctorUserId: "doc-1",
				chairs: mockDashboard.clinicSettings.chairs,
				chairId: "chair-1",
				startsAtLocal: "2026-09-09T10:00",
				durationMinutes: 45,
				dashboard: mockDashboard,
				copyFn: async (value) => {
					copiedText = value;
					return true;
				},
			});

			assert.ok(copiedText.includes("Запись на приём в клинику «Тестовая Стоматология ДЕНТЕ»:"));
			assert.ok(copiedText.includes("Пациент: Иванов Иван Иванович"));
			assert.ok(copiedText.includes("09.09.2026") && copiedText.includes("10:00") && copiedText.includes("45 мин"));
			assert.ok(copiedText.includes("Врач: Д-р Тестов В.В."));
			assert.ok(copiedText.includes("Кабинет / кресло: Кресло 1"));
			assert.ok(copiedText.includes("Адрес клиники: г. Москва, ул. Клиническая, 10"));
			assert.ok(copiedText.includes("Телефон для справок: +7 (495) 123-45-67"));
			assert.ok(copiedText.includes("Пожалуйста, приходите за 10 минут до начала приёма."));
			assert.equal(CARTOON_EMOJI_REGEX.test(text), false);
			assert.equal(toasts[0]?.type, "success");
			assert.ok(toasts[0]?.text?.includes("Детали записи скопированы в буфер обмена"));

			// Negative case: clipboard write failure triggers warning toast
			await executeCopyConfirmationFlow({
				patientSearch: { selectedPatient: { fullName: "Иванов Иван Иванович" } },
				appointmentType: "primary",
				doctors: mockDashboard.clinicSettings.staff,
				doctorUserId: "doc-1",
				chairs: mockDashboard.clinicSettings.chairs,
				chairId: "chair-1",
				startsAtLocal: "2026-09-09T10:00",
				durationMinutes: 45,
				dashboard: mockDashboard,
				copyFn: async () => false,
			});
			assert.equal(toasts[toasts.length - 1]?.type, "warning");
		} finally {
			unsub();
		}
	});

	it("3. Phone-only booking forms 'Пациент (+7...)' and builds valid appointment payload without blocking error", async () => {
		const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];
		globalThis.fetch = createTestMockFetch(async (url, init) => {
			const bodyStr = typeof init?.body === "string" ? init.body : "";
			fetchCalls.push({ url, method: init?.method || "GET", body: bodyStr });
			const parsed = bodyStr ? (JSON.parse(bodyStr) as { fullName?: string; phone?: string }) : {};
			const created: Patient = createTestPatient({
				id: "pat-phone-created",
				organizationId: "org-1",
				status: "active",
				fullName: parsed.fullName || "Пациент",
				phone: parsed.phone || null,
				balanceRub: 0,
			});
			return createTestJsonResponse(created, 201);
		});

		const patientSearchState = {
			selectedPatient: null as Patient | null,
			patientId: "",
			searchQuery: "",
			searchResults: [],
			isSearching: false,
			showDropdown: false,
			setShowDropdown: () => {},
			showInlineNewPatient: true,
			setShowInlineNewPatient: () => {},
			newPatientFullName: "",
			setNewPatientFullName: () => {},
			newPatientPhone: "+7 999 123-45-67",
			setNewPatientPhone: () => {},
			newPatientBirthDate: "",
			setNewPatientBirthDate: () => {},
			setSelectedPatient: (p: Patient | null) => {
				patientSearchState.selectedPatient = p;
			},
			setPatientId: (id: string) => {
				patientSearchState.patientId = id;
			},
			setSearchQuery: () => {},
			handleSelectPatient: () => {},
		};

		const resolvedId = await resolveOrAutoCreateSubmitPatient(patientSearchState, "primary");
		assert.equal(resolvedId, "pat-phone-created");
		assert.equal(fetchCalls.length, 1);
		assert.ok(fetchCalls[0]?.body?.includes("Пациент (+7 999 123-45-67)"));

		const payload = buildQuickBookingPayload({
			params: {
				patientSearch: patientSearchState,
				appointmentType: "primary",
				reason: "Первичный осмотр",
				teethInput: "",
				comment: "",
				status: "planned",
				doctorUserId: "doc-1",
				dutyDoctorId: undefined,
				doctors: mockDashboard.clinicSettings.staff,
				chairId: "chair-1",
				chairs: mockDashboard.clinicSettings.chairs,
				assistantUserId: null,
				isSoloClinic: false,
				startsAtLocal: "2026-09-09T11:30",
				durationMinutes: 30,
				initialSlot: null,
				collision: null,
				setSlotConflict: () => {},
				setSubmitError: () => {},
				isEditing: false,
				editingAppointmentId: undefined,
				dashboard: mockDashboard,
				setDashboard: () => {},
				onClose: () => {},
				fromLocal: (v) => `${v}:00.000Z`,
			},
			activePatientId: resolvedId,
			startsAtIso: "2026-09-09T11:30:00.000Z",
			endsAtIso: "2026-09-09T12:00:00.000Z",
			isEmergency: false,
		});
		assert.equal(payload.patientId, "pat-phone-created");
	});

	it("4. Inline patient creation warns when both empty, creates fallback with phone only, and handles API failure", async () => {
		const toasts: Array<{ text?: string; type?: string }> = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		try {
			let focused = false;
			let selected: Patient | null = null;
			let assignedId = "";
			let updatedDash: Dashboard | null = null;

			const emptyResult = await executeCreateInlinePatient({
				newPatientFullName: "",
				newPatientPhone: "",
				newPatientBirthDate: "",
				searchQuery: "",
				dashboard: mockDashboard,
				setDashboard: (d) => {
					updatedDash = d;
				},
				setSelectedPatient: (p) => {
					selected = p;
				},
				setPatientId: (id) => {
					assignedId = id;
				},
				setSearchQuery: () => {},
				setShowInlineNewPatient: () => {},
				focusNameInput: () => {
					focused = true;
				},
			});

			assert.equal(emptyResult, null);
			assert.equal(focused, true);
			assert.ok(toasts.some((t) => t.type === "warning" && t.text?.includes("Укажите имя или телефон")));

			const requests: Array<{ body: string }> = [];
			globalThis.fetch = createTestMockFetch(async (_url, init) => {
				const body = typeof init?.body === "string" ? init.body : "";
				requests.push({ body });
				const parsed = JSON.parse(body) as { fullName: string; phone: string | null };
				return createTestJsonResponse(
					createTestPatient({
						id: "pat-inline-phone",
						organizationId: "org-1",
						status: "active",
						fullName: parsed.fullName,
						phone: parsed.phone,
						balanceRub: 0,
					}),
					201,
				);
			});

			const phoneCreated = await executeCreateInlinePatient({
				newPatientFullName: "",
				newPatientPhone: "+7 (916) 555-44-33",
				newPatientBirthDate: "",
				searchQuery: "",
				dashboard: mockDashboard,
				setDashboard: (d) => {
					updatedDash = d;
				},
				setSelectedPatient: (p) => {
					selected = p;
				},
				setPatientId: (id) => {
					assignedId = id;
				},
				setSearchQuery: () => {},
				setShowInlineNewPatient: () => {},
			});

			assert.ok(phoneCreated);
			assert.equal(phoneCreated.fullName, "Пациент (+7 (916) 555-44-33)");
			assert.equal(assignedId, "pat-inline-phone");
			assert.ok(selected);
			assert.ok(updatedDash);

			// Network failure case returns null and warns user cleanly
			globalThis.fetch = async () => {
				throw new Error("Сервер недоступен");
			};
			const errCreated = await executeCreateInlinePatient({
				newPatientFullName: "Сбой Тест",
				newPatientPhone: "",
				newPatientBirthDate: "",
				searchQuery: "",
				setSelectedPatient: () => {},
				setPatientId: () => {},
				setSearchQuery: () => {},
				setShowInlineNewPatient: () => {},
			});
			assert.equal(errCreated, null);
			assert.equal(toasts[toasts.length - 1]?.type, "error");
		} finally {
			unsub();
		}
	});

	it("5. HTML5 form validation: quick-booking-new-patient-name-input does NOT have required attribute", () => {
		const html = renderToStaticMarkup(
			React.createElement(QuickBookingInlinePatientForm, {
				showInlineNewPatient: true,
				setShowInlineNewPatient: () => {},
				newPatientFullName: "",
				setNewPatientFullName: () => {},
				newPatientPhone: "",
				setNewPatientPhone: () => {},
				newPatientBirthDate: "",
				setNewPatientBirthDate: () => {},
				isCreatingPatient: false,
				handleCreateInlinePatient: async () => {},
				newPatientFullNameInputRef: { current: null },
				potentialDuplicates: [],
				selectPatient: () => {},
				doctorUserId: "doc-1",
				doctors: mockDashboard.clinicSettings.staff,
			}),
		);

		const inputMatch = html.match(/<input[^>]*data-testid="quick-booking-new-patient-name-input"[^>]*>/);
		assert.ok(inputMatch, "newPatientFullName input must render");
		assert.equal(/\brequired(?:=|[\s>])/.test(inputMatch[0]), false);
	});

	it("6. Copy confirmation without selected patient uses phone fallback candidate name", async () => {
		const text = await executeCopyConfirmationFlow({
			patientSearch: {},
			appointmentType: "primary",
			doctors: mockDashboard.clinicSettings.staff,
			doctorUserId: "doc-1",
			chairs: mockDashboard.clinicSettings.chairs,
			chairId: "chair-1",
			startsAtLocal: "2026-09-09T14:00",
			durationMinutes: 30,
			dashboard: mockDashboard,
			initialSlot: {
				chairId: "chair-1",
				dateKey: "2026-09-09",
				startTime: "14:00",
				doctorUserId: "doc-1",
				patientPhone: "+7 999 777-66-55",
				durationMinutes: 30,
			},
			copyFn: async () => true,
		});

		assert.ok(text.includes("Пациент: Пациент (+7 999 777-66-55)"));
		assert.ok(text.includes("14:00 (30 мин)"));
	});

	it("7 & 8. Footer renders discard button only when dirty, and purgeQuickBookingDraft clears localStorage & fields", () => {
		const cleanFooterHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawerFooter, {
				isSubmitting: false,
				hasCollision: false,
				isDirty: false,
				onSubmit: () => {},
				onRequestClose: () => {},
				onDiscardDraft: () => {},
				onCopyConfirmation: () => {},
			}),
		);
		assert.equal(cleanFooterHtml.includes('data-testid="quick-booking-discard-draft-btn"'), false);

		const dirtyFooterHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawerFooter, {
				isSubmitting: false,
				hasCollision: false,
				isDirty: true,
				onSubmit: () => {},
				onRequestClose: () => {},
				onDiscardDraft: () => {},
				onCopyConfirmation: () => {},
			}),
		);
		assert.ok(dirtyFooterHtml.includes('data-testid="quick-booking-discard-draft-btn"'));

		const store = new Map<string, string>([
			["dente_organization_id", "org-a"],
			["dente_quick_booking_draft", JSON.stringify({ test: "data" })],
			["dente_schedule_quick_booking_draft:org-a", JSON.stringify({ test: "org-a" })],
			["dente_schedule_quick_booking_draft:org-b", JSON.stringify({ test: "org-b" })],
		]);
		const prevStorage = Reflect.get(globalThis, "localStorage");
		Reflect.set(globalThis, "localStorage", {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => store.set(k, v),
			removeItem: (k: string) => store.delete(k),
			clear: () => store.clear(),
			key: (i: number) => Array.from(store.keys())[i] ?? null,
			get length() {
				return store.size;
			},
		});

		try {
			const resetState = {
				patientId: "p-1",
				searchQuery: "Иван",
				showInlineNewPatient: true,
				newPatientFullName: "Иван",
				newPatientPhone: "+7 999 111-22-33",
				newPatientBirthDate: "1990-01-01",
			};
			purgeQuickBookingDraft({
				setSelectedPatient: () => {},
				setPatientId: (v) => {
					resetState.patientId = v;
				},
				setSearchQuery: (v) => {
					resetState.searchQuery = v;
				},
				setShowInlineNewPatient: (v) => {
					resetState.showInlineNewPatient = v;
				},
				setNewPatientFullName: (v) => {
					resetState.newPatientFullName = v;
				},
				setNewPatientPhone: (v) => {
					resetState.newPatientPhone = v;
				},
				setNewPatientBirthDate: (v) => {
					resetState.newPatientBirthDate = v;
				},
			});

			assert.equal(store.get("dente_quick_booking_draft") ?? null, null);
			assert.equal(store.get("dente_schedule_quick_booking_draft:org-a") ?? null, null);
			assert.equal(
				store.get("dente_schedule_quick_booking_draft:org-b"),
				JSON.stringify({ test: "org-b" }),
				"Clearing org-a draft must NOT delete org-b draft",
			);
			assert.equal(resetState.patientId, "");
			assert.equal(resetState.searchQuery, "");
			assert.equal(resetState.showInlineNewPatient, false);
			assert.equal(resetState.newPatientFullName, "");
			assert.equal(resetState.newPatientPhone, "");
			assert.equal(resetState.newPatientBirthDate, "");
		} finally {
			Reflect.set(globalThis, "localStorage", prevStorage);
		}
	});
});
