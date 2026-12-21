/**
 * safeLocalStorage.test.ts — Unit tests for safeLocalStorage debouncing and in-memory cache.
 * Compliance: Mandates 8e, 8k, 8n (HDD 5400 RPM & Dual-Core low-spec laptop protection).
 */

import assert from "node:assert";
import { describe, it, beforeEach } from "node:test";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageGetItemAsync,
	safeLocalStorageGetJson,
	safeLocalStorageGetJsonAsync,
	parseJsonNonBlocking,
	hydrateLocalStorageFromIdbFallback,
	flushPendingStorageWrites,
	clearInMemoryStorageCache,
	DENTE_STAFF_TOKEN_KEY,
	DENTE_CLINIC_TOKEN_KEY,
	PATIENT_TOKEN_KEY,
	readDenteStaffToken,
	readDenteClinicToken,
	readPatientToken,
} from "../lib/safeLocalStorage.js";

type MockIdbCallback = (() => void) | null;

interface MockIdbRequest<T = unknown> {
	result?: T;
	onsuccess: MockIdbCallback;
	onerror: MockIdbCallback;
	onupgradeneeded?: MockIdbCallback;
}

function swapProperty(target: object, key: PropertyKey, value: unknown): () => void {
	const prev = Object.getOwnPropertyDescriptor(target, key);
	Object.defineProperty(target, key, {
		value,
		configurable: true,
		writable: true,
	});
	return () => {
		if (prev) {
			Object.defineProperty(target, key, prev);
		} else {
			Reflect.deleteProperty(target, key);
		}
	};
}

describe("safeLocalStorage — In-Memory Caching & Debounced Disk Writes", () => {
	beforeEach(() => {
		clearInMemoryStorageCache();
	});

	it("сохраняет и мгновенно возвращает значение из in-memory кэша", () => {
		safeLocalStorageSetItem("test_theme_key", "dark");
		const value = safeLocalStorageGetItem("test_theme_key");
		assert.strictEqual(value, "dark");
	});

	it("дебаунсит запись на диск для обычных UI-ключей и поддерживает flushPendingStorageWrites", () => {
		safeLocalStorageSetItem("sidebar_collapsed", "true");
		assert.strictEqual(safeLocalStorageGetItem("sidebar_collapsed"), "true");

		flushPendingStorageWrites();
		assert.strictEqual(safeLocalStorageGetItem("sidebar_collapsed"), "true");
	});

	it("немедленно записывает критические токены авторизации без задержки дебаунса", () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-jwt-token-123");
		assert.strictEqual(readDenteStaffToken(), "staff-jwt-token-123");

		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, "clinic-jwt-token-456");
		assert.strictEqual(readDenteClinicToken(), "clinic-jwt-token-456");

		safeLocalStorageSetItem(PATIENT_TOKEN_KEY, "patient-otp-token-789");
		assert.strictEqual(readPatientToken(), "patient-otp-token-789");
	});

	it("корректно удаляет записи из кэша и хранилища через safeLocalStorageRemoveItem", () => {
		safeLocalStorageSetItem("temp_key", "to_be_deleted");
		assert.strictEqual(safeLocalStorageGetItem("temp_key"), "to_be_deleted");

		safeLocalStorageRemoveItem("temp_key");
		assert.strictEqual(safeLocalStorageGetItem("temp_key"), null);
	});

	it("seamlessly falls back to IndexedDB when localStorage throws QuotaExceededError", async () => {
		const mockStoreData: { keyPath: string; records: Map<string, unknown> } = {
			keyPath: "key",
			records: new Map(),
		};
		const mockIdb = {
			open: (_name: string, _ver: number) => {
				const req = {
					result: {
						objectStoreNames: {
							contains: (n: string) => n === "storage_kv",
						},
						createObjectStore: (n: string, opts: { keyPath: string }) => {
							mockStoreData.keyPath = opts.keyPath;
							return {};
						},
						transaction: (_store: string, _mode: string) => ({
							objectStore: (_s: string) => ({
								put: (val: Record<string, unknown>) => {
									const key = String(val[mockStoreData.keyPath]);
									mockStoreData.records.set(key, val);
									const putReq: MockIdbRequest = { onsuccess: null, onerror: null };
									queueMicrotask(() => putReq.onsuccess?.());
									return putReq;
								},
								get: (key: string) => {
									const getReq: MockIdbRequest<unknown> = {
										result: mockStoreData.records.get(key) ?? null,
										onsuccess: null,
										onerror: null,
									};
									queueMicrotask(() => getReq.onsuccess?.());
									return getReq;
								},
								delete: (key: string) => {
									mockStoreData.records.delete(key);
									const delReq: MockIdbRequest = { onsuccess: null, onerror: null };
									queueMicrotask(() => delReq.onsuccess?.());
									return delReq;
								},
								getAll: () => {
									const allReq: MockIdbRequest<unknown[]> = {
										result: Array.from(mockStoreData.records.values()),
										onsuccess: null,
										onerror: null,
									};
									queueMicrotask(() => allReq.onsuccess?.());
									return allReq;
								},
							}),
						}),
					},
					onsuccess: null as MockIdbCallback,
					onerror: null as MockIdbCallback,
					onupgradeneeded: null as MockIdbCallback,
				};
				queueMicrotask(() => {
					req.onupgradeneeded?.();
					req.onsuccess?.();
				});
				return req;
			},
		};

		const restoreGlobalIdb = swapProperty(globalThis, "indexedDB", mockIdb);
		const restoreWindowIdb =
			typeof window !== "undefined" ? swapProperty(window, "indexedDB", mockIdb) : null;

		const mockLocalStorage = {
			getItem: (_k: string) => null,
			setItem: (_k: string, _v: string) => {
				const err = Object.assign(new Error("QuotaExceededError: DOM Exception 22"), {
					name: "QuotaExceededError",
					code: 22,
				});
				throw err;
			},
			removeItem: (_k: string) => {},
			key: (_i: number) => null,
			length: 0,
			clear: () => {},
		};

		const restoreGlobalStorage = swapProperty(globalThis, "localStorage", mockLocalStorage);
		const restoreWindowStorage =
			typeof window !== "undefined" ? swapProperty(window, "localStorage", mockLocalStorage) : null;

		try {
			const success = safeLocalStorageSetItem("heavy_clinical_field", "huge_payload_value", true);
			assert.strictEqual(success, true);

			assert.strictEqual(safeLocalStorageGetItem("heavy_clinical_field"), "huge_payload_value");

			// Allow asynchronous IDB fallback write to settle
			await new Promise((r) => setTimeout(r, 20));

			// Clear in-memory cache to simulate fresh session / tab restart
			clearInMemoryStorageCache();
			Object.defineProperty(globalThis, "indexedDB", { value: mockIdb, configurable: true, writable: true });
			if (typeof window !== "undefined") {
				Object.defineProperty(window, "indexedDB", { value: mockIdb, configurable: true, writable: true });
			}

			// In-memory cache is empty now; safeLocalStorageGetItemAsync reads from IndexedDB fallback
			const asyncVal = await safeLocalStorageGetItemAsync("heavy_clinical_field");
			assert.strictEqual(asyncVal, "huge_payload_value");

			// In-memory cache was hydrated by the read; sync get works!
			assert.strictEqual(safeLocalStorageGetItem("heavy_clinical_field"), "huge_payload_value");

			// Test hydrateLocalStorageFromIdbFallback
			clearInMemoryStorageCache();
			Object.defineProperty(globalThis, "indexedDB", { value: mockIdb, configurable: true, writable: true });
			if (typeof window !== "undefined") {
				Object.defineProperty(window, "indexedDB", { value: mockIdb, configurable: true, writable: true });
			}

			const hydratedCount = await hydrateLocalStorageFromIdbFallback();
			assert.strictEqual(hydratedCount, 1);
			assert.strictEqual(safeLocalStorageGetItem("heavy_clinical_field"), "huge_payload_value");

			// Test remove cleans from IDB fallback
			safeLocalStorageRemoveItem("heavy_clinical_field");
			await new Promise((r) => setTimeout(r, 20));
			assert.strictEqual(safeLocalStorageGetItem("heavy_clinical_field"), null);
		} finally {
			restoreGlobalStorage();
			restoreWindowStorage?.();
			restoreGlobalIdb();
			restoreWindowIdb?.();
		}
	});

	it("safeLocalStorageGetJson отклоняет битый JSON и несовпадающую форму без падения", () => {
		const fallbackArr: string[] = ["default"];
		const fallbackObj: Record<string, number> = { ok: 1 };

		safeLocalStorageSetItem("json_bad", "{not-json", true);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_bad", fallbackArr), fallbackArr);

		safeLocalStorageSetItem("json_obj_for_arr", JSON.stringify({ a: 1 }), true);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_obj_for_arr", fallbackArr), fallbackArr);

		safeLocalStorageSetItem("json_arr_for_obj", JSON.stringify(["a", "b"]), true);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_arr_for_obj", fallbackObj), fallbackObj);

		safeLocalStorageSetItem("json_str_for_num", JSON.stringify("42"), true);
		assert.strictEqual(safeLocalStorageGetJson("json_str_for_num", 7), 7);

		safeLocalStorageSetItem("json_valid_arr", JSON.stringify(["x", "y"]), true);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_valid_arr", fallbackArr), ["x", "y"]);

		const isStringArray = (value: unknown): value is string[] =>
			Array.isArray(value) && value.every((item) => typeof item === "string");
		safeLocalStorageSetItem("json_mixed_arr", JSON.stringify(["x", 123]), true);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_mixed_arr", fallbackArr, isStringArray), fallbackArr);
		assert.deepStrictEqual(safeLocalStorageGetJson("json_valid_arr", fallbackArr, isStringArray), ["x", "y"]);
	});

	it("parseJsonNonBlocking и safeLocalStorageGetJsonAsync валидируют форму и большой JSON (>32KB)", async () => {
		assert.strictEqual(await parseJsonNonBlocking(""), null);

		await assert.rejects(() => parseJsonNonBlocking("{broken"));

		const isConfig = (value: unknown): value is { version: number; items: string[] } =>
			typeof value === "object" &&
			value !== null &&
			!Array.isArray(value) &&
			"version" in value &&
			typeof value.version === "number" &&
			"items" in value &&
			Array.isArray(value.items) &&
			value.items.every((item) => typeof item === "string");

		const largeValid = JSON.stringify({
			version: 2,
			items: Array.from({ length: 4000 }, (_, i) => `item-${i}`),
		});
		assert.ok(largeValid.length > 32768);
		const parsedValid = await parseJsonNonBlocking(largeValid, isConfig);
		assert.strictEqual(parsedValid?.version, 2);
		assert.strictEqual(parsedValid?.items.length, 4000);

		const largeInvalid = JSON.stringify({
			version: "bad",
			items: Array.from({ length: 4000 }, (_, i) => `item-${i}`),
		});
		assert.strictEqual(await parseJsonNonBlocking(largeInvalid, isConfig), null);

		safeLocalStorageSetItem("async_bad_shape", JSON.stringify({ wrong: true }), true);
		const fallback: string[] = ["fallback"];
		assert.deepStrictEqual(await safeLocalStorageGetJsonAsync("async_bad_shape", fallback), fallback);

		safeLocalStorageSetItem("async_bad_json", "[1,2", true);
		assert.deepStrictEqual(await safeLocalStorageGetJsonAsync("async_bad_json", fallback), fallback);
		assert.deepStrictEqual(await safeLocalStorageGetJsonAsync("async_valid_cfg", { version: 0, items: [] }, isConfig), {
			version: 0,
			items: [],
		});
		safeLocalStorageSetItem("async_valid_cfg", largeValid, true);
		const loadedCfg = await safeLocalStorageGetJsonAsync("async_valid_cfg", { version: 0, items: [] }, isConfig);
		assert.strictEqual(loadedCfg.version, 2);
		assert.strictEqual(loadedCfg.items.length, 4000);
	});
});
