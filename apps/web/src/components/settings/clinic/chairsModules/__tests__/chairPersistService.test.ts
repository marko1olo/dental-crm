import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { onClinicEvent } from "../../../../../lib/clinicEventBus";
import { clientLogger } from "../../../../../services/logging/clientLogger";
import { persistChairDetails } from "../chairPersistService";
import { isChairDirty } from "../ClinicChairsList";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("chairPersistService (6G)", () => {
	it("skips network call when patch has no trackable chair fields", async () => {
		let fetchCalled = false;
		const fetchMock: typeof fetch = async () => {
			fetchCalled = true;
			return new Response(null, { status: 204 });
		};
		globalThis.fetch = fetchMock;

		await persistChairDetails("chair-noop", {});
		assert.equal(fetchCalled, false);
	});

	it("sends PUT request with mapped active flag and custom accessHeaders", async () => {
		let capturedUrl = "";
		let capturedInit: RequestInit | undefined;
		const fetchMock: typeof fetch = async (input, init) => {
			capturedUrl =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			capturedInit = init;
			return new Response("{}", { status: 200 });
		};
		globalThis.fetch = fetchMock;

		await persistChairDetails(
			"chair-1",
			{ name: "Кабинет 1", isActive: false, hasMicroscope: true },
			(extra) => ({
				...extra,
				Authorization: "Bearer staff-token-123",
				"x-dente-admin-secret": "sec-123",
			}),
		);

		assert.equal(capturedUrl, "/api/settings/chairs/chair-1");
		assert.equal(capturedInit?.method, "PUT");
		const headers = new Headers(capturedInit?.headers);
		assert.equal(headers.get("Content-Type"), "application/json");
		assert.equal(headers.get("Authorization"), "Bearer staff-token-123");
		assert.equal(headers.has("x-dente-admin-secret"), false);
		const idempotencyKey = headers.get("Idempotency-Key") ?? "";
		assert.ok(idempotencyKey.length >= 32);
		const parsedBody = JSON.parse(String(capturedInit?.body));
		assert.equal(parsedBody.name, "Кабинет 1");
		assert.equal(parsedBody.active, false);
		assert.equal(parsedBody.hasMicroscope, true);
	});

	it("surfaces server error text via toast and clientLogger when response is not ok", async () => {
		const toasts: Array<{ type: string; text: string }> = [];
		const unsubscribe = onClinicEvent("toast:show", (payload) => {
			toasts.push({ type: payload.type, text: payload.text });
		});

		const warnCalls: string[] = [];
		const origWarn = clientLogger.warn.bind(clientLogger);
		clientLogger.warn = (message, data, context) => {
			warnCalls.push(message);
			return origWarn(message, data, context);
		};

		const fetchMock: typeof fetch = async () =>
			new Response("Кресло заблокировано расписанием", { status: 409 });
		globalThis.fetch = fetchMock;

		try {
			await assert.rejects(
				() => persistChairDetails("chair-err", { name: "Кресло Б" }),
				/Кресло заблокировано расписанием/,
			);
			assert.ok(warnCalls.some((m) => m.includes("Failed to persist chair profile")));
			assert.ok(
				toasts.some(
					(t) => t.type === "error" && t.text.includes("Кресло заблокировано расписанием"),
				),
			);
		} finally {
			clientLogger.warn = origWarn;
			unsubscribe();
		}
	});

	it("handles res.text() rejection explicitly without swallowing the promise", async () => {
		const toasts: Array<{ type: string; text: string }> = [];
		const unsubscribe = onClinicEvent("toast:show", (payload) => {
			toasts.push({ type: payload.type, text: payload.text });
		});

		const warnCalls: string[] = [];
		const origWarn = clientLogger.warn.bind(clientLogger);
		clientLogger.warn = (message, data, context) => {
			warnCalls.push(message);
			return origWarn(message, data, context);
		};

		const brokenResponse = new Response(null, { status: 502 });
		brokenResponse.text = async () => {
			throw new Error("Stream aborted");
		};
		const fetchMock: typeof fetch = async () => brokenResponse;
		globalThis.fetch = fetchMock;

		try {
			await assert.rejects(
				() => persistChairDetails("chair-502", { room: "Каб. 202" }),
				/Не удалось сохранить параметры кресла \(HTTP 502\)/,
			);
			assert.ok(
				warnCalls.some((m) => m.includes("Failed to read error response body")),
				"Expected explicit clientLogger.warn when res.text() rejects",
			);
			assert.ok(
				warnCalls.some((m) => m.includes("Failed to persist chair profile")),
			);
			assert.ok(
				toasts.some((t) => t.type === "error" && t.text.includes("502")),
				"Expected error toast when res.text() rejects",
			);
		} finally {
			clientLogger.warn = origWarn;
			unsubscribe();
		}
	});
});

describe("ClinicChairsList.isChairDirty", () => {
	it("checks Set, Set-like, Array, and boolean Record without unsafe casts", () => {
		assert.equal(isChairDirty(undefined, "c1"), false);
		assert.equal(isChairDirty(null, "c1"), false);
		assert.equal(isChairDirty(new Set(["c1", "c2"]), "c1"), true);
		assert.equal(isChairDirty(new Set(["c2"]), "c1"), false);
		assert.equal(isChairDirty({ has: (id: string) => id === "c1" }, "c1"), true);
		assert.equal(isChairDirty(["c1", "c3"], "c1"), true);
		assert.equal(isChairDirty(["c2"], "c1"), false);
		assert.equal(isChairDirty({ c1: true, c2: false }, "c1"), true);
		assert.equal(isChairDirty({ c1: true, c2: false }, "c2"), false);
	});
});
