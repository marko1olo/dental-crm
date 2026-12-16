/**
 * apiAuthFetch401.test.ts — тесты 401-интерсептора apiAuthFetch (S10).
 *
 * Ключевые инварианты:
 *  - 401 при подставленном токене вычищает протухшие креды (localStorage) и
 *    поднимает auth:changed (UI показывает re-login);
 *  - повторной попытки НЕТ — автоматическая петля невозможна;
 *  - demo-токены не участвуют в очистке (showcase-режим не логаутит);
 *  - не-401 ответы не трогают сессию.
 *
 * Стиль — node:test, как в остальном проекте.
 */

import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

type StorageMap = Map<string, string>;

function mapStorage(storage: StorageMap) {
	return {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => {
			storage.set(key, value);
		},
		removeItem: (key: string) => {
			storage.delete(key);
		},
		clear: () => storage.clear(),
		key: () => null,
		get length() {
			return storage.size;
		},
	};
}

before(() => {
	const existingWin = (globalThis as { window?: Record<string, unknown> }).window;
	if (!existingWin) {
		(globalThis as { window?: Record<string, unknown> }).window = {
			location: { origin: "https://crm.example.ru" },
			addEventListener: () => {},
			removeEventListener: () => {},
		};
	}
});

async function loadModule() {
	// Динамический импорт после постановки window-стенда, как в apiAuthFetch.test.ts
	const [authFetch, eventBus] = await Promise.all([
		import("../lib/apiAuthFetch.js"),
		import("../lib/clinicEventBus.js"),
	]);
	return { ...authFetch, onClinicEvent: eventBus.onClinicEvent };
}

describe("apiAuthFetch 401 interceptor (S10)", () => {
	it("401 вычищает протухшие токены, поднимает auth:changed и не ретраит", async () => {
		const win = (globalThis as { window: Record<string, unknown> }).window;
		const storage: StorageMap = new Map();
		win.localStorage = mapStorage(storage);
		storage.set("dente_staff_token", "stale-staff-token");
		storage.set("dente_clinic_token", "stale-clinic-token");

		const { apiAuthFetch, onClinicEvent } = await loadModule();

		const authEvents: unknown[] = [];
		const off = onClinicEvent("auth:changed", (detail) => {
			authEvents.push(detail);
		});

		let fetchCalls = 0;
		const seenAuthHeaders: (string | null)[] = [];
		const prevFetch = win.fetch;
		win.fetch = (async (_input: unknown, init?: { headers?: Headers }) => {
			fetchCalls += 1;
			const headers = new Headers(init?.headers);
			seenAuthHeaders.push(headers.get("authorization"));
			return new Response(JSON.stringify({ error: "Unauthorized" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		try {
			const res = await apiAuthFetch("/api/patients", { method: "GET" });
			assert.equal(res.status, 401);

			// единственная попытка: токены вычищены, ретрая нет
			assert.equal(fetchCalls, 1, "401 не должен ретраиться — петля невозможна");

			// протухшие креды вычищены из localStorage
			assert.ok(!storage.has("dente_staff_token"), "staff token должен быть удалён");
			assert.ok(!storage.has("dente_clinic_token"), "clinic token должен быть удалён");

			// UI уведомлён о необходимости re-login
			assert.equal(authEvents.length, 1, "должен подняться один auth:changed");

			// следующий запрос уже без токена — серверу нечего отвергать
			await apiAuthFetch("/api/patients", { method: "GET" });
			assert.equal(fetchCalls, 2);
			assert.equal(seenAuthHeaders[1], null, "после очистки токен не подставляется");
		} finally {
			off();
			if (prevFetch) win.fetch = prevFetch;
		}
	});

	it("demo-режим не логаутит: demo-токены не участвуют в очистке", async () => {
		const win = (globalThis as { window: Record<string, unknown> }).window;
		const storage: StorageMap = new Map();
		win.localStorage = mapStorage(storage);
		storage.set("dente_staff_token", "demo-showcase-staff-token");

		const { apiAuthFetch } = await loadModule();

		let fetchCalls = 0;
		const prevFetch = win.fetch;
		win.fetch = (async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 401 });
		}) as typeof fetch;

		try {
			const res = await apiAuthFetch("/api/patients", { method: "GET" });
			assert.equal(res.status, 401);
			assert.ok(
				storage.has("dente_staff_token"),
				"demo-токен не должен вычищаться как протухший",
			);
		} finally {
			if (prevFetch) win.fetch = prevFetch;
		}
	});

	it("не-401 ответы не трогают сессию", async () => {
		const win = (globalThis as { window: Record<string, unknown> }).window;
		const storage: StorageMap = new Map();
		win.localStorage = mapStorage(storage);
		storage.set("dente_staff_token", "healthy-staff-token");

		const { apiAuthFetch } = await loadModule();

		const prevFetch = win.fetch;
		win.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;

		try {
			await apiAuthFetch("/api/patients", { method: "GET" });
			assert.ok(
				storage.has("dente_staff_token"),
				"успешный ответ не должен чистить токены",
			);
		} finally {
			if (prevFetch) win.fetch = prevFetch;
		}
	});
});
