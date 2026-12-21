import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fetchLabOrdersList } from "../ordersView/hooks/useLabOrdersData";
import { CANONICAL_DEMO_LAB_ORDERS } from "../ordersView/constants";
import { isDemoShowcaseMode, setRuntimeDemoMode } from "../../../lib/demoMode";
import { clientLogger } from "../../../services/logging/clientLogger";

describe("useLabOrdersData demo mode SSOT isolation", () => {
	const originalWindow = globalThis.window;
	const originalLocalStorage = Reflect.get(globalThis, "localStorage") as Storage | undefined;

	function installMockWindowAndStorage(location: { search: string; hash: string; pathname: string }): void {
		const storage = new Map<string, string>();
		const mockStorage = {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => {
				storage.set(key, value);
			},
			removeItem: (key: string) => {
				storage.delete(key);
			},
			clear: () => {
				storage.clear();
			},
			key: (index: number) => Array.from(storage.keys())[index] ?? null,
			get length() {
				return storage.size;
			},
		};
		Reflect.set(globalThis, "localStorage", mockStorage);
		Object.defineProperty(globalThis, "window", {
			value: {
				location,
				localStorage: mockStorage,
			},
			configurable: true,
			writable: true,
		});
	}

	beforeEach(() => {
		setRuntimeDemoMode(false);
	});

	afterEach(() => {
		setRuntimeDemoMode(null);
		Object.defineProperty(globalThis, "window", {
			value: originalWindow,
			configurable: true,
			writable: true,
		});
		if (originalLocalStorage !== undefined) {
			Reflect.set(globalThis, "localStorage", originalLocalStorage);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	it("does not substitute demo lab orders when runtime demo mode is false even if URL has ?demo=true", async (t) => {
		installMockWindowAndStorage({ search: "?demo=true", hash: "", pathname: "/lab" });
		const warnMock = t.mock.method(clientLogger, "warn", () => ({}) as ReturnType<typeof clientLogger.warn>);

		assert.equal(isDemoShowcaseMode(), false);

		const on500 = await fetchLabOrdersList({
			headers: { Authorization: "Bearer live-token" },
			fetchImpl: (async () =>
				new Response(JSON.stringify({ message: "fail" }), { status: 500 })) as typeof fetch,
		});
		assert.equal(on500.usedDemoFallback, false);
		assert.deepEqual(on500.orders, []);
		assert.ok(on500.error && on500.error.includes("Не удалось загрузить наряды"));
		assert.ok(warnMock.mock.callCount() >= 1);

		const onEmpty = await fetchLabOrdersList({
			headers: { Authorization: "Bearer live-token" },
			fetchImpl: (async () =>
				new Response(JSON.stringify({ orders: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch,
		});
		assert.equal(onEmpty.usedDemoFallback, false);
		assert.deepEqual(onEmpty.orders, []);
		assert.equal(onEmpty.error, null);
	});

	it("returns canonical demo orders when SSOT isDemoShowcaseMode is active via hash or override", async () => {
		setRuntimeDemoMode(null);
		installMockWindowAndStorage({ search: "", hash: "#/lab?demo=true", pathname: "/" });

		assert.equal(isDemoShowcaseMode(), true);

		const result = await fetchLabOrdersList({
			headers: {},
			fetchImpl: (async () =>
				new Response(JSON.stringify({ orders: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch,
		});
		assert.equal(result.usedDemoFallback, true);
		assert.equal(result.error, null);
		assert.equal(result.orders.length, CANONICAL_DEMO_LAB_ORDERS.length);
	});

	it("surfaces a readable timeout message when request aborts in production mode", async () => {
		setRuntimeDemoMode(false);
		const result = await fetchLabOrdersList({
			headers: { Authorization: "Bearer live-token" },
			timeoutMs: 15,
			fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						const abortErr = new Error("Aborted");
						abortErr.name = "AbortError";
						reject(abortErr);
					});
				})) as typeof fetch,
		});

		assert.equal(result.usedDemoFallback, false);
		assert.deepEqual(result.orders, []);
		assert.equal(result.error, "Сервер не ответил вовремя. Повторите загрузку нарядов.");
	});
});
