import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildPortalAppointmentIntervalUtc,
	useCabinetAppointmentsBooking,
} from "../components/portal/patientCabinet/modal/hooks/useCabinetAppointmentsBooking.js";
import {
	createEmptyPatientCabinetData,
	type PatientPersonalCabinetData,
} from "../components/portal/patientCabinet/patientCabinetEngine.js";
import type { AvailableDoctorItem } from "../components/portal/patientCabinet/modal/types.js";

function readStringField(obj: unknown, key: string): string | undefined {
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
	const value = Reflect.get(obj, key);
	return typeof value === "string" ? value : undefined;
}

describe("Role 9 Patient Portal Booking Timezone 6G Suite (3-Timezone & Hook Integration)", () => {
	it("converts clinic wall-clock date/time to exact UTC across Vladivostok (+10), Yekaterinburg (+5), and Moscow (+3) regardless of browser TZ", () => {
		// Asia/Vladivostok (UTC+10): 2026-12-28 10:00 -> 2026-12-28T00:00:00.000Z
		const vlad = buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", "Asia/Vladivostok");
		assert.deepEqual(vlad, {
			startsAt: "2026-12-28T00:00:00.000Z",
			endsAt: "2026-12-28T00:30:00.000Z",
		});

		// Europe/Moscow (UTC+3): 2026-12-28 10:00 -> 2026-12-28T07:00:00.000Z
		const msk = buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", "Europe/Moscow");
		assert.deepEqual(msk, {
			startsAt: "2026-12-28T07:00:00.000Z",
			endsAt: "2026-12-28T07:30:00.000Z",
		});

		// Asia/Yekaterinburg (UTC+5): 2026-12-28 23:45 -> 2026-12-28T18:45:00.000Z .. 19:15:00.000Z
		const ekb = buildPortalAppointmentIntervalUtc("2026-12-28", "23:45", "Asia/Yekaterinburg");
		assert.deepEqual(ekb, {
			startsAt: "2026-12-28T18:45:00.000Z",
			endsAt: "2026-12-28T19:15:00.000Z",
		});

		// Midnight rollover backward into previous UTC day: 2026-12-28 00:15 Vladivostok (+10) -> 2026-12-27T14:15:00.000Z
		const midnightRollover = buildPortalAppointmentIntervalUtc(
			"2026-12-28",
			"00:15",
			"Asia/Vladivostok",
			45,
		);
		assert.deepEqual(midnightRollover, {
			startsAt: "2026-12-27T14:15:00.000Z",
			endsAt: "2026-12-27T15:00:00.000Z",
		});

		// Missing or invalid timezone safely defaults to Europe/Moscow (never browser local TZ)
		const fallbackDefault = buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", undefined);
		assert.deepEqual(fallbackDefault, msk);
		const invalidOffsetTz = buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", "+05:00");
		assert.deepEqual(invalidOffsetTz, msk);
	});

	it("strictly rejects malformed dates, out-of-range times, and non-positive durations without silent || 0 fallbacks", () => {
		assert.equal(buildPortalAppointmentIntervalUtc("2026-02-30", "10:00", "Asia/Vladivostok"), null);
		assert.equal(buildPortalAppointmentIntervalUtc("not-a-date", "10:00", "Asia/Vladivostok"), null);
		assert.equal(buildPortalAppointmentIntervalUtc("2026-12-28", "25:00", "Asia/Vladivostok"), null);
		assert.equal(buildPortalAppointmentIntervalUtc("2026-12-28", "10:60", "Asia/Vladivostok"), null);
		assert.equal(buildPortalAppointmentIntervalUtc("2026-12-28", "", "Asia/Vladivostok"), null);
		assert.equal(buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", "Asia/Vladivostok", 0), null);
		assert.equal(buildPortalAppointmentIntervalUtc("2026-12-28", "10:00", "Asia/Vladivostok", -30), null);
	});

	it("useCabinetAppointmentsBooking sends exact clinic-TZ UTC timestamps for both booking and reschedule", async () => {
		const prevFetch = globalThis.fetch;
		const capturedPayloads: Array<{ url: string; method: string; startsAt?: string | undefined; endsAt?: string | undefined }> = [];

		globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = init?.method ?? "GET";
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			const parsed: unknown = JSON.parse(rawBody);
			capturedPayloads.push({
				url,
				method,
				startsAt: readStringField(parsed, "startsAt"),
				endsAt: readStringField(parsed, "endsAt"),
			});
			if (url.includes("/reschedule")) {
				return new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					success: true,
					appointment: { id: "01950000-0000-7000-8000-000000000001" },
				}),
				{
					status: 201,
					headers: { "content-type": "application/json" },
				},
			);
		};

		try {
			const doctors: AvailableDoctorItem[] = [
				{
					id: "01950000-0000-7000-8000-0000000000aa",
					fullName: "Власов Игорь Николаевич",
					specialties: ["Терапевт"],
				},
			];

			const runHookForTimezone = (tz: string) => {
				const holder: { hook: ReturnType<typeof useCabinetAppointmentsBooking> | null } = {
					hook: null,
				};
				const toasts: string[] = [];
				let state: PatientPersonalCabinetData = createEmptyPatientCabinetData();
				const setData: React.Dispatch<React.SetStateAction<PatientPersonalCabinetData>> = (updater) => {
					state = typeof updater === "function" ? updater(state) : updater;
				};

				function Harness() {
					holder.hook = useCabinetAppointmentsBooking(
						"synthetic-portal-token",
						doctors,
						setData,
						(msg) => {
							toasts.push(msg);
						},
						undefined,
						{
							nameRu: "Клиника Тест",
							timezone: tz,
						},
					);
					return null;
				}

				renderToStaticMarkup(React.createElement(Harness));
				const hook = holder.hook;
				if (!hook) {
					throw new Error("Hook must initialize during render");
				}
				return {
					hook,
					toasts,
					getState: () => state,
				};
			};

			// 1. Asia/Vladivostok booking + reschedule -> 00:00:00.000Z
			const vladRun = runHookForTimezone("Asia/Vladivostok");
			await vladRun.hook.handleBookingSubmit({
				goalId: "Осмотр",
				doctorId: doctors[0]?.id ?? "",
				date: "2026-12-28",
				time: "10:00",
				comment: "Утренний приём во Владивостоке",
			});
			await vladRun.hook.handleRescheduleSubmit({
				appointmentId: "01950000-0000-7000-8000-000000000001",
				newDate: "2026-12-28",
				newTime: "10:00",
				reason: "Перенос во Владивостоке",
			});

			// 2. Europe/Moscow booking + reschedule -> 07:00:00.000Z
			const mskRun = runHookForTimezone("Europe/Moscow");
			await mskRun.hook.handleBookingSubmit({
				goalId: "Осмотр",
				doctorId: doctors[0]?.id ?? "",
				date: "2026-12-28",
				time: "10:00",
				comment: "Утренний приём в Москве",
			});
			await mskRun.hook.handleRescheduleSubmit({
				appointmentId: "01950000-0000-7000-8000-000000000001",
				newDate: "2026-12-28",
				newTime: "10:00",
				reason: "Перенос в Москве",
			});

			// 3. Invalid time shows toast and does NOT call fetch
			await mskRun.hook.handleBookingSubmit({
				goalId: "Осмотр",
				doctorId: doctors[0]?.id ?? "",
				date: "2026-12-28",
				time: "99:99",
				comment: "",
			});

			assert.equal(capturedPayloads.length, 4);
			assert.equal(capturedPayloads[0]?.startsAt, "2026-12-28T00:00:00.000Z");
			assert.equal(capturedPayloads[0]?.endsAt, "2026-12-28T00:30:00.000Z");
			assert.equal(capturedPayloads[1]?.startsAt, "2026-12-28T00:00:00.000Z");
			assert.equal(capturedPayloads[1]?.endsAt, "2026-12-28T00:30:00.000Z");
			assert.equal(capturedPayloads[2]?.startsAt, "2026-12-28T07:00:00.000Z");
			assert.equal(capturedPayloads[2]?.endsAt, "2026-12-28T07:30:00.000Z");
			assert.equal(capturedPayloads[3]?.startsAt, "2026-12-28T07:00:00.000Z");
			assert.equal(capturedPayloads[3]?.endsAt, "2026-12-28T07:30:00.000Z");
			assert.ok(
				mskRun.toasts.some((t) => t.includes("корректную дату")),
				"Invalid time must show user-facing validation toast",
			);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});
});
