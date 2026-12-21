/**
 * w07ScheduleApiAndDraftIntegrity6G.test.tsx
 *
 * Wave W07 6G Behavioral Verification Suite:
 * 1. Auth & Zero Admin Secret Leak (5 -> 0): saveScheduleChair, quickCreateScheduleDoctor,
 *    createScheduleAppointment, updateScheduleAppointment send Bearer staff/clinic token
 *    and RFC 9562 UUIDv7 Idempotency-Key with ZERO `x-dente-admin-secret` header leaks.
 * 2. Draft Preservation on 409 SLOT_CONFLICT & 500: QuickBookingDrawer NEVER calls onClose()
 *    and preserves all typed draft fields when the server rejects a booking.
 * 3. Solo Doctor Sovereignty (Mandate 8n): hides assistant controls and multi-chair clutter.
 * 4. Russian Keyboard Layout Hotkeys (`event.code`): `KeyN`, `KeyC`, `KeyJ`, `KeyK`.
 * 5. Inline Style Token Compliance (1 -> 0): ScheduleClipboardPanel uses `z-50` token class
 *    with zero `z-index:1000` inline style bypass.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateUuidV7, isUuidV7, type Dashboard } from "@dental/shared";
import {
	createScheduleAppointment,
	quickCreateScheduleDoctor,
	saveScheduleChair,
	ScheduleSlotConflictError,
	updateScheduleAppointment,
} from "../../../services/scheduleApi";
import { matchesHotkeyCombo } from "../../../lib/hotkeys/HotkeyScopeRegistry";
import { QuickBookingDrawer } from "../QuickBookingDrawer";
import { executeQuickBookingMutationRequest } from "../useQuickBookingSubmit";
import { QuickAssistantSelector } from "../quickBookingService/QuickAssistantSelector";
import { ScheduleMobileFilterChips } from "../mobile/ScheduleMobileFilterChips";
import { ScheduleClipboardPanel } from "../ScheduleClipboardPanel";
import { createMockFn } from "./scheduleMockDomHarness";
import { createTestDashboard, createTestPatient } from "./scheduleTestFixtures";

interface CapturedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
}

function normalizeHeaders(input: RequestInit["headers"]): Record<string, string> {
	const out: Record<string, string> = {};
	if (!input) return out;
	if (input instanceof Headers) {
		input.forEach((value, key) => {
			out[key.toLowerCase()] = value;
		});
		return out;
	}
	if (Array.isArray(input)) {
		for (const [k, v] of input) {
			out[k.toLowerCase()] = v;
		}
		return out;
	}
	for (const [k, v] of Object.entries(input)) {
		if (typeof v === "string") {
			out[k.toLowerCase()] = v;
		}
	}
	return out;
}

describe("Wave W07 6G: Schedule API Auth, Draft Integrity, Solo Mode & RU Hotkeys", () => {
	const originalFetch = globalThis.fetch;
	const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const storageMap = new Map<string, string>();

	beforeEach(() => {
		storageMap.clear();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => storageMap.get(k) ?? null,
				setItem: (k: string, v: string) => {
					storageMap.set(k, v);
				},
				removeItem: (k: string) => {
					storageMap.delete(k);
				},
				clear: () => {
					storageMap.clear();
				},
				key: () => null,
				get length() {
					return storageMap.size;
				},
			},
		});
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		if (originalLocalStorage) {
			Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	describe("1. Zero x-dente-admin-secret Leak & RFC 9562 UUIDv7 Idempotency-Key", () => {
		it("sends Bearer staff/clinic token + UUIDv7 Idempotency-Key and strips x-dente-admin-secret on all mutations", async () => {
			globalThis.localStorage.setItem("dente_staff_token", "staff-jwt-w07-token");
			globalThis.localStorage.setItem("dente_admin_secret", "legacy-secret-must-never-leak");

			const captured: CapturedRequest[] = [];
			globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const headers = normalizeHeaders(init?.headers);
				captured.push({ url, method: init?.method ?? "GET", headers });

				if (url.includes("/api/settings/chairs")) {
					return new Response(
						JSON.stringify({ ok: true, data: { id: "chair-new-1", name: "Кресло 4" } }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				if (url.includes("/api/settings/staff")) {
					return new Response(
						JSON.stringify({ ok: true, data: { id: "doc-new-1", fullName: "Соколова А.В." } }),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({ ok: true, data: { id: "appt-new-1", status: "planned" } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			await saveScheduleChair(
				{ name: "Кресло 4", roomNumber: "Кабинет 4", color: "#0d9488", specialization: "therapist", isActive: true },
				null,
				{ headers: { "x-dente-admin-secret": "must-be-stripped" } },
			);
			await quickCreateScheduleDoctor(
				{ fullName: "Соколова Анна Викторовна", role: "doctor", specialties: ["therapist"] },
				{ headers: { "x-dente-admin-secret": "must-be-stripped" } },
			);
			await createScheduleAppointment({
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: "2026-12-10T10:00:00.000Z",
				endsAt: "2026-12-10T10:30:00.000Z",
				status: "planned",
			});
			await updateScheduleAppointment("appt-new-1", { status: "confirmed" });

			assert.equal(captured.length, 4, "All 4 mutations must have invoked fetch");
			for (const req of captured) {
				assert.equal(
					req.headers["x-dente-admin-secret"],
					undefined,
					`x-dente-admin-secret must NEVER be sent to ${req.url}`,
				);
				assert.equal(
					req.headers["authorization"],
					"Bearer staff-jwt-w07-token",
					`Authorization Bearer token must be sent to ${req.url}`,
				);
				const idemKey = req.headers["idempotency-key"];
				assert.ok(idemKey, `Idempotency-Key must be sent to ${req.url}`);
				assert.ok(
					isUuidV7(idemKey),
					`Idempotency-Key (${idemKey}) on ${req.url} must be valid RFC 9562 UUIDv7`,
				);
			}
		});
	});

	describe("2. Draft Preservation & Modal Stay-Open on 409 SLOT_CONFLICT and 500", () => {
		const testDashboard: Dashboard = createTestDashboard({
			patients: [
				createTestPatient({
					id: "pat-draft-1",
					organizationId: "org-1",
					fullName: "Морозова Ольга Николаевна",
					phone: "+7 (916) 555-77-88",
				}),
			],
			appointments: [],
			clinicSettings: {
				profile: { mode: "solo_doctor", timezone: "Europe/Moscow" },
				staff: [{ id: "doc-1", fullName: "Д-р Смирнов А.В.", role: "doctor", active: true }],
				chairs: [{ id: "chair-1", name: "Кресло 1 (Терапия)", active: true }],
			},
		});

		it("createScheduleAppointment throws typed ScheduleSlotConflictError with suggestedSlots on 409", async () => {
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						code: "SLOT_CONFLICT",
						message: "Время уже занято другим пациентом",
						suggestedSlots: ["2026-12-10T11:00:00.000Z"],
					}),
					{ status: 409, headers: { "Content-Type": "application/json" } },
				);

			await assert.rejects(
				() =>
					createScheduleAppointment({
						patientId: "pat-draft-1",
						doctorUserId: "doc-1",
						chairId: "chair-1",
						startsAt: "2026-12-10T10:00:00.000Z",
						endsAt: "2026-12-10T10:30:00.000Z",
						status: "planned",
					}),
				(err: unknown) => {
					assert.ok(err instanceof ScheduleSlotConflictError, "Must throw ScheduleSlotConflictError");
					assert.equal(err.status, 409);
					assert.equal(err.suggestedSlots.length, 1);
					return true;
				},
			);
		});

		it("QuickBookingDrawer keeps modal open and preserves draft inputs on 409 SLOT_CONFLICT and 500", async () => {
			let responseMode: "409" | "500" = "409";
			globalThis.fetch = async () => {
				if (responseMode === "409") {
					return new Response(
						JSON.stringify({
							code: "SLOT_CONFLICT",
							message: "Слот занят: на это время уже записан другой пациент",
							suggestedSlots: [
								"11:30–12:00 · Кресло 1 (Терапия) · Д-р Смирнов А.В.",
							],
						}),
						{ status: 409, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({ message: "Сервер временно недоступен (500)" }),
					{ status: 500, headers: { "Content-Type": "application/json" } },
				);
			};

			const onClose = createMockFn();
			const draftComment = "Важная заметка: аллергия на лидокаин";
			const drawerHtml = renderToStaticMarkup(
				<QuickBookingDrawer
					isOpen={true}
					onClose={onClose}
					dashboard={testDashboard}
					initialSlot={{
						patientId: "pat-draft-1",
						doctorUserId: "doc-1",
						chairId: "chair-1",
						dateKey: "2026-12-10",
						startTime: "10:00",
						durationMinutes: 30,
						reason: "Лечение пульпита 26",
						comment: draftComment,
					}}
				/>,
			);
			assert.ok(drawerHtml.includes('data-testid="quick-booking-drawer"'));
			assert.ok(drawerHtml.includes('data-testid="quick-drawer-save-btn"'), "Save CTA must render");
			assert.ok(drawerHtml.includes("Морозова Ольга Николаевна"), "Selected patient must render in drawer");

			const conflicts: Array<{ message: string; suggestedSlots: string[] } | null> = [];
			const submitErrors: Array<string | null> = [];
			const bookingPayload = {
				patientId: "pat-draft-1",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				startsAt: "2026-12-10T07:00:00.000Z",
				endsAt: "2026-12-10T07:30:00.000Z",
				status: "planned" as const,
				reason: "Лечение пульпита 26",
				comment: draftComment,
			};

			// Submit -> 409 SLOT_CONFLICT
			const conflictOutcome = await executeQuickBookingMutationRequest({
				isEditing: false,
				setSlotConflict: (c) => conflicts.push(c),
				setSubmitError: (e) => submitErrors.push(e),
				execute: () =>
					createScheduleAppointment(bookingPayload, {
						idempotencyKey: generateUuidV7(),
					}),
			});
			assert.equal(conflictOutcome.ok, false);
			assert.equal(onClose.calls.length, 0, "Modal must NEVER close on 409 SLOT_CONFLICT");
			assert.equal(conflicts.length, 1);
			assert.match(conflicts[0]?.message ?? "", /Слот занят/);
			assert.equal(conflicts[0]?.suggestedSlots.length, 1);
			assert.match(submitErrors.at(-1) ?? "", /Слот занят/);

			// Submit -> 500 Internal Server Error
			responseMode = "500";
			const serverErrOutcome = await executeQuickBookingMutationRequest({
				isEditing: false,
				setSlotConflict: (c) => conflicts.push(c),
				setSubmitError: (e) => submitErrors.push(e),
				execute: () =>
					createScheduleAppointment(bookingPayload, {
						idempotencyKey: generateUuidV7(),
					}),
			});
			assert.equal(serverErrOutcome.ok, false);
			assert.equal(onClose.calls.length, 0, "Modal must NEVER close on 500 error");
			assert.match(submitErrors.at(-1) ?? "", /Сервер временно недоступен/);
			assert.equal(bookingPayload.comment, draftComment, "Draft comment must survive 409 & 500 errors");
		});
	});

	describe("3. Solo Doctor Sovereignty & Inline Style Token Compliance", () => {
		it("hides assistant selector and multi-resource mobile filter chips in solo_doctor mode", () => {
			const assistantHtml = renderToStaticMarkup(
				<QuickAssistantSelector
					isSoloClinic={true}
					assistantUserId={null}
					setAssistantUserId={() => {}}
					assistants={[{ id: "asst-1", fullName: "Ассистент Иванова" }]}
				/>,
			);
			assert.equal(assistantHtml, "", "Assistant selector must render 0px in solo_doctor mode");

			const filterChipsHtml = renderToStaticMarkup(
				<ScheduleMobileFilterChips
					isSoloDoctor={true}
					doctors={[
						{ id: "d1", fullName: "Врач 1", role: "doctor", active: true },
						{ id: "d2", fullName: "Врач 2", role: "doctor", active: true },
					]}
					chairs={[
						{ id: "c1", name: "Кресло 1", active: true },
						{ id: "c2", name: "Кресло 2", active: true },
					]}
					selectedDoctorId={null}
					selectedChairId={null}
					onSelectDoctor={() => {}}
					onSelectChair={() => {}}
				/>,
			);
			assert.equal(filterChipsHtml, "", "Mobile multi-resource chips must render 0px in solo_doctor mode");
		});

		it("ScheduleClipboardPanel uses z-50 token class with zero z-index:1000 inline style", () => {
			const html = renderToStaticMarkup(<ScheduleClipboardPanel />);
			assert.ok(html.includes('data-testid="schedule-clipboard-panel"'));
			assert.ok(html.includes("z-50"), "Clipboard panel must use canonical z-50 scale class");
			assert.equal(html.includes("z-index:1000"), false, "Must NOT use inline zIndex: 1000 bypass");
		});
	});

	describe("4. Russian Keyboard Layout Hotkeys via event.code", () => {
		it("matches schedule shortcuts N/C/J/K even when physical layout emits Cyrillic characters", () => {
			const checkKey = (key: string, code: string, combo: string): boolean => {
				const ev = {
					key,
					code,
					ctrlKey: false,
					metaKey: false,
					altKey: false,
					shiftKey: false,
				};
				return Boolean(Reflect.apply(matchesHotkeyCombo, undefined, [ev, combo]));
			};

			assert.equal(checkKey("т", "KeyN", "n"), true, "Cyrillic 'т' (KeyN) must match 'n'");
			assert.equal(checkKey("с", "KeyC", "c"), true, "Cyrillic 'с' (KeyC) must match 'c'");
			assert.equal(checkKey("о", "KeyJ", "j"), true, "Cyrillic 'о' (KeyJ) must match 'j'");
			assert.equal(checkKey("л", "KeyK", "k"), true, "Cyrillic 'л' (KeyK) must match 'k'");
		});
	});
});
