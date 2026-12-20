/**
 * appointmentQuickActionsAutonomyWave49.test.tsx
 *
 * Targeted Unit & Integration Test Suite for Feature 232 (Wave 49):
 * «расписание_действие::разблокировка_действий_связи_в_карточке_приёма_и_неблокирующее_создание_пациента_у_кресла»
 */

import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { AppointmentQuickActions } from "../AppointmentQuickActions";
import {
	executeAppointmentCopySmsAction,
	executeAppointmentWhatsAppAction,
} from "../appointmentQuickActions/useQuickActionCommunication";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { resolveOrAutoCreateSubmitPatient } from "../quickBookingInlinePatient";
import { createTestDashboard } from "./scheduleTestFixtures";

const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Wave 49 (Feature 232): Unblocked Communication Actions & Non-blocking Inline Patient", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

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

			assert.ok(html.includes('data-testid="appointment-communication-actions"'));
			assert.ok(html.includes('data-testid="appointment-action-wa-reminder"'));
			assert.ok(html.includes('data-testid="appointment-action-copy-sms"'));
			assert.ok(html.includes('data-testid="appointment-action-wa-confirm"'));
			assert.ok(html.includes('data-testid="appointment-action-wa-shift"'));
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

			assert.ok(html.includes('data-testid="appointment-action-copy-sms"'));
			assert.ok(html.includes('data-testid="appointment-action-wa-reminder"'));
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

			assert.ok(html.includes('data-testid="appointment-action-copy-sms"'));
			assert.ok(html.includes('data-testid="appointment-action-wa-reminder"'));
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
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(waMatch[0]), false);

			const smsMatch = html.match(/<button[^>]*data-testid="appointment-action-copy-sms"[^>]*>/);
			assert.ok(smsMatch, "Must find SMS button");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(smsMatch[0]), false);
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
			assert.ok(html.includes("min-h-[44px] min-w-[44px]"));
			assert.equal(CARTOON_EMOJI_REGEX.test(html.replace(/[✓✕]/g, "")), false);
		});

		it("1.7. WhatsApp action without patientPhone warns & copies text; with phone opens chat; without startsAt skips", async () => {
			const toasts: Array<{ text?: string; type?: string }> = [];
			const unsub = onClinicEvent("toast:show", (detail) => {
				toasts.push(detail);
			});

			try {
				let copiedText = "";
				const noPhoneRes = await executeAppointmentWhatsAppAction({
					patientName: "Фёдоров Фёдор",
					patientPhone: null,
					doctorName: "Д-р Смирнова",
					startsAt: "2026-09-09T14:00:00.000Z",
					copyFn: async (text) => {
						copiedText = text;
						return true;
					},
				});

				assert.equal(noPhoneRes.status, "copied_no_phone");
				assert.ok(copiedText.includes("Фёдоров Фёдор"));
				assert.equal(toasts[0]?.type, "warning");
				assert.ok(toasts[0]?.text?.includes("скопирован в буфер обмена"));

				// With phone present: invokes openChatFn & confirmation callback
				let openedPhone = "";
				let confirmedCount = 0;
				const openedRes = await executeAppointmentWhatsAppAction({
					patientName: "Фёдоров Фёдор",
					patientPhone: "+7 999 111-22-33",
					startsAt: "2026-09-09T14:00:00.000Z",
					openChatFn: (phone) => {
						openedPhone = phone;
					},
					onWhatsAppConfirm: () => {
						confirmedCount++;
					},
				});
				assert.equal(openedRes.status, "opened");
				assert.equal(openedPhone, "+7 999 111-22-33");
				assert.equal(confirmedCount, 1);

				// Negative boundary: missing startsAt skips action cleanly
				const skippedRes = await executeAppointmentWhatsAppAction({
					patientName: "Фёдоров Фёдор",
					startsAt: undefined,
				});
				assert.equal(skippedRes.status, "skipped");
			} finally {
				unsub();
			}
		});

		it("1.8. SMS copy action copies reminder text with success toast and warns on clipboard failure", async () => {
			const toasts: Array<{ text?: string; type?: string }> = [];
			const unsub = onClinicEvent("toast:show", (detail) => {
				toasts.push(detail);
			});

			try {
				let clipboard = "";
				const okRes = await executeAppointmentCopySmsAction({
					patientName: "Николаев Николай",
					doctorName: "Д-р Смирнова",
					startsAt: "2026-09-09T14:00:00.000Z",
					copyFn: async (text) => {
						clipboard = text;
						return true;
					},
				});

				assert.equal(okRes.status, "copied");
				assert.ok(clipboard.includes("Николаев Николай"));
				assert.equal(toasts[0]?.type, "success");
				assert.ok(toasts[0]?.text?.includes("Николаев Николай"));

				// Clipboard failure triggers warning toast cleanly
				const failRes = await executeAppointmentCopySmsAction({
					patientName: "Николаев Николай",
					startsAt: "2026-09-09T14:00:00.000Z",
					copyFn: async () => false,
				});
				assert.equal(failRes.status, "failed");
				assert.equal(toasts[1]?.type, "warning");
			} finally {
				unsub();
			}
		});
	});

	describe("2. QuickBooking: Non-blocking Inline Patient Creation", () => {
		it("2.1. QuickBookingDrawer renders primary submit button without disabled attribute", () => {
			const emptyDashboard: Dashboard = createTestDashboard({
				patients: [],
				appointments: [],
				clinicSettings: {
					staff: [{ id: "doc-1", fullName: "Д-р Смирнова", role: "doctor", active: true }],
					chairs: [{ id: "chair-1", name: "Кресло 1", active: true }],
					profile: { clinicName: "ДЕНТЕ" },
				},
			});

			const html = renderToString(
				React.createElement(QuickBookingDrawer, {
					isOpen: true,
					onClose: () => {},
					initialSlot: { dateKey: "2026-09-09", startTime: "14:00" },
					dashboard: emptyDashboard,
				}),
			);

			assert.ok(html.includes('data-testid="quick-booking-drawer"'));
			const saveBtnMatch = html.match(/<button[^>]*data-testid="quick-drawer-save-btn"[^>]*>/);
			assert.ok(saveBtnMatch, "Save CTA button must render");
			assert.equal(/\sdisabled(?:=""|="true"|[\s>])/.test(saveBtnMatch[0]), false);
			assert.equal(CARTOON_EMOJI_REGEX.test(html.replace(/[✓✕]/g, "")), false);
		});

		it("2.2. resolveOrAutoCreateSubmitPatient resolves existing, emergency fallback, phone fallback, 409 conflict, 500 and network error", async () => {
			const noopSelect = () => {};
			const baseSearch = {
				selectedPatient: null,
				patientId: "",
				searchQuery: "",
				searchResults: [],
				isSearching: false,
				showDropdown: false,
				setShowDropdown: noopSelect,
				showInlineNewPatient: false,
				setShowInlineNewPatient: noopSelect,
				newPatientFullName: "",
				setNewPatientFullName: noopSelect,
				newPatientPhone: "",
				setNewPatientPhone: noopSelect,
				newPatientBirthDate: "",
				setNewPatientBirthDate: noopSelect,
				setSelectedPatient: noopSelect,
				setPatientId: noopSelect,
				setSearchQuery: noopSelect,
				handleSelectPatient: noopSelect,
			};

			const existing = await resolveOrAutoCreateSubmitPatient(
				{ ...baseSearch, patientId: "pat-already" },
				"primary",
			);
			assert.equal(existing, "pat-already");

			const emptyNonEmergency = await resolveOrAutoCreateSubmitPatient(baseSearch, "primary");
			assert.equal(emptyNonEmergency, null);

			let createdEmergencyName = "";
			const emergencyRes = await resolveOrAutoCreateSubmitPatient(
				{
					...baseSearch,
					onQuickCreatePatient: async (payload) => {
						createdEmergencyName = payload.fullName;
						return { id: "pat-emerg-1", fullName: payload.fullName };
					},
				},
				"emergency",
			);
			assert.equal(emergencyRes, "pat-emerg-1");
			assert.equal(createdEmergencyName, "Пациент с острой болью (срочно)");

			let createdPhoneName = "";
			const phoneOnlyRes = await resolveOrAutoCreateSubmitPatient(
				{
					...baseSearch,
					newPatientPhone: "+7 (999) 555-12-34",
					onQuickCreatePatient: async (payload) => {
						createdPhoneName = payload.fullName;
						return { id: "pat-phone-1", fullName: payload.fullName };
					},
				},
				"primary",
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
					...baseSearch,
					newPatientFullName: "Дубль Пациент",
					newPatientPhone: "+7 (999) 000-11-22",
				},
				"primary",
			);
			assert.equal(conflictRes, "pat-conflict-existing");

			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "DB down" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const httpFailedRes = await resolveOrAutoCreateSubmitPatient(
				{ ...baseSearch, newPatientFullName: "Ошибка Тест" },
				"primary",
			);
			assert.equal(httpFailedRes, null);

			const toasts: Array<{ text?: string; type?: string }> = [];
			const unsub = onClinicEvent("toast:show", (detail) => {
				toasts.push(detail);
			});
			try {
				globalThis.fetch = (async () => {
					throw new Error("Network offline");
				}) as typeof fetch;
				const failedRes = await resolveOrAutoCreateSubmitPatient(
					{ ...baseSearch, newPatientFullName: "Сеть Ошибка" },
					"primary",
				);
				assert.equal(failedRes, null);
				const errorToast = toasts.find((t) => t.type === "error");
				assert.ok(errorToast?.text?.includes("проверьте сетевое соединение"));
			} finally {
				unsub();
			}
		});
	});
});
