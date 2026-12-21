import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fetchDoctorPreferencesFromApi } from "../../../api/doctorPreferencesApi";
import {
	executeCloseShiftDbTransaction,
	introduceCashToCashboxApi,
	withdrawCashFromCashboxApi,
} from "../cashShiftService";
import { useShiftRealtimeTelemetry } from "../useShiftRealtimeTelemetry";

function captureOvertimeFlag(clinicTimezone?: string | null): boolean {
	let captured = false;
	function Probe(): React.ReactElement {
		const result = useShiftRealtimeTelemetry({
			todayAppointments: [],
			patientsById: new Map(),
			todayIso: "2026-12-21",
			clinicTimezone,
		});
		captured = result.hasActiveOvertime;
		return React.createElement("span", null, result.hasActiveOvertime ? "1" : "0");
	}
	renderToStaticMarkup(React.createElement(Probe));
	return captured;
}

describe("Wave 15: shift envelope unwrapping and clinicTimezone overtime", () => {
	it("computes hasActiveOvertime using clinicTimezone instead of host local clock", (t) => {
		// 2026-12-21T16:30:00Z => 19:30 Europe/Moscow, 21:30 Asia/Yekaterinburg
		t.mock.timers.enable({
			apis: ["Date"],
			now: new Date("2026-12-21T16:30:00.000Z").getTime(),
		});

		assert.equal(captureOvertimeFlag("Europe/Moscow"), false);
		assert.equal(captureOvertimeFlag("Asia/Yekaterinburg"), true);
		assert.equal(captureOvertimeFlag("MSK+99"), false);
		assert.equal(captureOvertimeFlag(null), false);
	});

	it("fetchDoctorPreferencesFromApi unwraps Fastify { data } envelope and rejects null data", async (t) => {
		const originalFetch = globalThis.fetch;
		t.after(() => {
			globalThis.fetch = originalFetch;
		});

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: {
						preferences: {
							defaultVisitDuration: 60,
							specialty: "surgeon",
							autoMkb10: true,
						},
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const prefs = await fetchDoctorPreferencesFromApi();
		assert.equal(prefs.defaultVisitDuration, 60);
		assert.equal(prefs.specialty, "surgeon");
		assert.equal(prefs.autoMkb10, true);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ success: true, data: null }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(() => fetchDoctorPreferencesFromApi(), /некорректный формат/i);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "База недоступна" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(() => fetchDoctorPreferencesFromApi(), /База недоступна/);
	});

	it("cashShiftService unwraps { data } envelope, throws on invalid 200 JSON, and surfaces backend error messages", async (t) => {
		const originalFetch = globalThis.fetch;
		t.after(() => {
			globalThis.fetch = originalFetch;
		});

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					data: { operationId: "op-1", amountKopecks: 300000 },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		const introResult = await introduceCashToCashboxApi({
			amountRub: 3000,
			reasonText: "Размен",
		});
		assert.deepEqual(introResult, { operationId: "op-1", amountKopecks: 300000 });

		globalThis.fetch = async () =>
			new Response("{not-json", {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => withdrawCashFromCashboxApi({ amountRub: 1000, reasonText: "Инкассация" }),
			/некорректный ответ/i,
		);

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Смена уже закрыта" }), {
				status: 409,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => executeCloseShiftDbTransaction({ shiftNumber: 7 }),
			/Смена уже закрыта/,
		);
	});
});
