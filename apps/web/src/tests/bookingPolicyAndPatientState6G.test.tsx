import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	PUBLIC_BOOKING_SETTING_KEYS,
	toPublicBookingWidgetPolicyDto,
} from "@dental/shared";
import {
	DEFAULT_BOOKING_CONFIG,
	mapResolvedSettingsToBookingConfig,
	fetchBookingConfigFromServer,
	saveBookingConfigToServer,
} from "../components/settings/booking/bookingConfigTypes";
import { buildBookingRibbonDays } from "../components/booking/BookingDaysRibbon";
import { PublicBookingLinkPanel } from "../components/settings/PublicBookingLinkPanel";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { usePatientStore } from "../store/patientStore";
import { usePatientCreationState } from "../components/patients/patientCreation/usePatientCreationState";
import { setRuntimeDemoMode } from "../lib/demoMode";

describe("Booking Policy Web SSOT, PatientCreationState & No-Blind-Cast Contracts", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		usePatientStore.getState().resetDraft();
		setRuntimeDemoMode(false);
	});

	it("1. mapResolvedSettingsToBookingConfig maps settings/v2 envelope and ignores malformed values", () => {
		const mapped = mapResolvedSettingsToBookingConfig({
			[PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays]: { value: 7 },
			[PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes]: { value: 45 },
			[PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp]: { value: true },
			[PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode]: { value: "invalid_mode" },
			[PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment]: { value: 6 },
			[PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield]: { value: false },
		});
		assert.equal(mapped.bookingHorizonDays, 7);
		assert.equal(mapped.slotDurationMinutes, 45);
		assert.equal(mapped.requirePhoneOtp, true);
		assert.equal(mapped.allowedServicesMode, DEFAULT_BOOKING_CONFIG.allowedServicesMode);
		assert.equal(mapped.minHoursBeforeAppointment, 6);
		assert.equal(mapped.honeypotSpamShield, false);
	});

	it("2. fetchBookingConfigFromServer & saveBookingConfigToServer hit /api/settings/v2/resolved and /batch", async () => {
		const calls: Array<{ url: string; method: string; body?: string }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			calls.push({
				url,
				method: init?.method ?? "GET",
				...(typeof init?.body === "string" ? { body: init.body } : {}),
			});
			if (url.includes("/api/settings/v2/resolved")) {
				return new Response(
					JSON.stringify({
						ok: true,
						resolved: {
							[PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays]: { value: 30 },
							[PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone]: { value: 3 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true, updatedCount: 11, updatedKeys: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const loaded = await fetchBookingConfigFromServer();
		assert.equal(loaded.bookingHorizonDays, 30);
		assert.equal(loaded.maxActiveBookingsPerPhone, 3);
		assert.ok(calls[0]?.url.includes("/api/settings/v2/resolved"));

		await saveBookingConfigToServer(loaded, "00000000-0000-4000-8000-000000000001");
		assert.equal(calls[1]?.url, "/api/settings/v2/batch");
		assert.equal(calls[1]?.method, "PUT");
		const parsedBody = JSON.parse(calls[1]?.body ?? "{}") as { items?: Array<{ key: string; value: unknown }> };
		assert.ok(parsedBody.items?.some((i) => i.key === PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays && i.value === 30));
		assert.ok(parsedBody.items?.some((i) => i.key === PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment));
	});

	it("3. buildBookingRibbonDays respects bookingHorizonDays and PublicBookingLinkPanel renders cleanly", () => {
		const days3 = buildBookingRibbonDays("2026-12-26", "Europe/Moscow", "2026-12-26T10:00:00.000Z", 3);
		assert.equal(days3.length, 3);
		const days7 = buildBookingRibbonDays("2026-12-26", "Europe/Moscow", "2026-12-26T10:00:00.000Z", 7);
		assert.equal(days7.length, 7);

		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							clinicSettings: {
								profile: {
									organizationId: "00000000-0000-4000-8000-000000000001",
									clinicName: "Тестовая Клиника",
								},
							},
						},
					},
				},
				React.createElement(PublicBookingLinkPanel),
			),
		);
		assert.ok(html.includes("Когда закрывать запись"));
		assert.equal(html.includes("Минимум часов до приёма"), false);
		assert.ok(html.includes("Показывать фотографию врача в списке"));
	});

	it("4. toPublicBookingWidgetPolicyDto strips internal clinic limits", () => {
		const dto = toPublicBookingWidgetPolicyDto({
			onlineBookingEnabled: true,
			onlyDoctorsWithActiveShifts: true,
			showDoctorExperience: false,
			showDoctorPhoto: false,
			allowedServicesMode: "basic_treatments",
			slotDurationMinutes: 45,
			requirePhoneOtp: true,
			maxActiveBookingsPerPhone: 5,
			bookingHorizonDays: 21,
			minHoursBeforeAppointment: 3,
			honeypotSpamShield: true,
		});
		assert.equal("maxActiveBookingsPerPhone" in dto, false);
		assert.equal("onlyDoctorsWithActiveShifts" in dto, false);
		assert.equal(dto.bookingHorizonDays, 21);
		assert.equal(dto.allowedServicesMode, "basic_treatments");
	});

	it("5. usePatientCreationState initializes cleanly with narrowed Zustand selector and live store", () => {
		usePatientStore.getState().setNewPatientName("Тестовый Пациент");
		usePatientStore.getState().setNewPatientPhone("+79990001122");
		let capturedName = "";
		let capturedPhone = "";
		function Probe() {
			const state = usePatientCreationState({
				isOpen: true,
				onClose: () => {},
				createPatient: async () => null,
			});
			capturedName = state.newPatientName;
			capturedPhone = state.newPatientPhone;
			return React.createElement("span", null, `${state.newPatientName}|${state.newPatientPhone}`);
		}
		renderToStaticMarkup(React.createElement(Probe));
		assert.equal(capturedName, "Тестовый Пациент");
		assert.equal(capturedPhone, "+79990001122");
	});
});
