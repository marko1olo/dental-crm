import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fetchClipboardItems } from "../clipboardApi";

describe("clipboardApi — scheduleClipboardRoutes contract & envelope parsing", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("parses routeFactories { ok: true, data } envelope with appointmentId & clipboardStatus", async () => {
		const row = {
			id: "clip-1",
			appointmentId: "appt-1",
			patientName: "Иванов И. И.",
			doctorName: "Петров П. П.",
			serviceTitle: "Лечение кариеса",
			durationMinutes: 45,
			clipboardStatus: "copied",
			copiedAt: "2026-12-03T07:00:00.000Z",
		};
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ ok: true, data: [row] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});

		const result = await fetchClipboardItems({ Authorization: "Bearer tok" });
		assert.equal(result.error, undefined);
		assert.deepEqual(result.items, [row]);
	});

	it("rejects mismatched legacy payload without appointmentId or clipboardStatus", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify([
					{
						id: "clip-old",
						patientId: null,
						patientName: "Старый формат",
						doctorId: null,
						doctorName: "Врач",
						serviceTitle: "Осмотр",
						durationMinutes: 30,
						copiedAt: "2026-12-03T07:00:00.000Z",
					},
				]),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);

		const result = await fetchClipboardItems({});
		assert.equal(result.items, undefined);
		assert.match(result.error ?? "", /списка буфера в ответе нет/i);
	});

	it("returns clear error when response body is invalid JSON", async () => {
		globalThis.fetch = async () => new Response("not-json", { status: 502 });

		const result = await fetchClipboardItems({});
		assert.equal(result.items, undefined);
		assert.match(result.error ?? "", /не прочитан/i);
	});
});
