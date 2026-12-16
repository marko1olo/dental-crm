/**
 * e2OdontogramEntityIdIdempotency.test.ts — E2 / S23-04 regression suite.
 *
 * ЗАЧЕМ. Аудит S23-04: офлайн-энкью одонтограммы строил entityId с суффиксом
 * Date.now() (6 сайтов) — дедуп Outbox (точное равенство entityId+payloadHash)
 * никогда не срабатывал, повторное действие создавало вторую запись очереди.
 * Флеш генерировал свежий Idempotency-Key на каждую попытку (3 сайта) — сервер
 * не мог вернуть закэшированный replay, retryCount конверта не рос.
 *
 * Контракт после фикса:
 *  1. Стабильный entityId из семантики сущности:
 *     `${patientId}_tooth_${toothNumbers.join("_")}` / `${patientId}_resorption`.
 *  2. Idempotency-Key генерируется ОДИН раз при энкью, персистится в конверте
 *     Outbox и переиспользуется всеми ретраями флеша (как в gateway-дрейне).
 *  3. Повторный флеш после 5xx-сбоя: дедуп срабатывает, retryCount растёт.
 *  4. Серверный replay: повторная отправка с тем же ключом возвращает исходный
 *     результат (X-Idempotency-Status: replayed), хендлер не исполняется повторно.
 *
 * Среда: mock IndexedDB по образцу offlineMutationQueue.test.ts — дедуп и
 * retryCount живут в IDB-пути (боевой путь браузера), а не в LocalStorage-фолбэке.
 */

import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateUuidV7 } from "@dental/shared";
import {
	sendToothStatesBatch,
	sendToothResorptionBatch,
	flushPendingOdontogramMutations,
} from "../components/odontogram/syncModules/odontogramApiBatchSync";
import {
	getPendingOfflineMutations,
	removeOfflineMutation,
	resetOfflineDbConnection,
} from "../services/offline/offlineStorage";

// ─────────────────────────────────────────────────────────────────────────────
// Mock In-Memory IndexedDB (образец — offlineMutationQueue.test.ts)
// ─────────────────────────────────────────────────────────────────────────────

interface MockStoreData {
	keyPath: string;
	records: Map<string, Record<string, unknown>>;
}

class MockIDBTransaction {
	db: MockIDBDatabase;
	mode: string;
	activeRequests = 0;
	oncomplete: (() => void) | null = null;
	onerror: ((err?: unknown) => void) | null = null;

	constructor(db: MockIDBDatabase, mode: string) {
		this.db = db;
		this.mode = mode;
	}

	private requestDone(): void {
		this.activeRequests--;
		if (this.activeRequests <= 0) {
			setTimeout(() => {
				if (this.oncomplete) this.oncomplete();
			}, 0);
		}
	}

	objectStore(storeName: string) {
		const store = this.db.stores.get(storeName);
		if (!store) throw new Error(`Store ${storeName} not found`);
		const wrap = (
			req: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; error?: unknown },
			op: () => void,
		) => {
			this.activeRequests++;
			setTimeout(() => {
				try {
					op();
					if (req.onsuccess) req.onsuccess();
				} catch (err) {
					req.error = err;
					if (req.onerror) req.onerror();
				} finally {
					this.requestDone();
				}
			}, 0);
			return req;
		};
		return {
			put: (value: Record<string, unknown>) => {
				const key = value[store.keyPath] as string;
				const req: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; error?: unknown } = {};
				return wrap(req, () => {
					store.records.set(key, JSON.parse(JSON.stringify(value)));
					req.result = key;
				});
			},
			get: (key: string) => {
				const req: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; error?: unknown } = {};
				return wrap(req, () => {
					const record = store.records.get(key);
					req.result = record ? JSON.parse(JSON.stringify(record)) : undefined;
				});
			},
			getAll: () => {
				const req: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; error?: unknown } = {};
				return wrap(req, () => {
					req.result = Array.from(store.records.values()).map((r) => JSON.parse(JSON.stringify(r)));
				});
			},
			delete: (key: string) => {
				const req: { result?: unknown; onsuccess?: (() => void) | null; onerror?: (() => void) | null; error?: unknown } = {};
				return wrap(req, () => {
					store.records.delete(key);
				});
			},
		};
	}
}

class MockIDBDatabase {
	name: string;
	version: number;
	objectStoreNames: { contains: (name: string) => boolean };
	stores = new Map<string, MockStoreData>();

	constructor(name: string, version: number) {
		this.name = name;
		this.version = version;
		this.objectStoreNames = {
			contains: (storeName: string) => this.stores.has(storeName),
		};
	}

	createObjectStore(name: string, options?: { keyPath?: string }) {
		const storeData: MockStoreData = {
			keyPath: options?.keyPath ?? "",
			records: new Map(),
		};
		this.stores.set(name, storeData);
		return {
			createIndex: () => storeData,
			indexNames: { contains: () => false, [Symbol.iterator]: Array.prototype[Symbol.iterator] },
		};
	}

	transaction(_storeNames: string | string[], mode: "readonly" | "readwrite") {
		return new MockIDBTransaction(this, mode);
	}

	close() {
		// no-op
	}
}

function setupMockIndexedDb() {
	let currentDb: MockIDBDatabase | null = null;
	const mockIndexedDb = {
		open: (name: string, version: number) => {
			const req: {
				result?: MockIDBDatabase;
				onsuccess?: (() => void) | null;
				onupgradeneeded?: (() => void) | null;
			} = {};
			setTimeout(() => {
				if (!currentDb || currentDb.version !== version) {
					currentDb = new MockIDBDatabase(name, version);
					req.result = currentDb;
					if (req.onupgradeneeded) req.onupgradeneeded();
				} else {
					req.result = currentDb;
				}
				if (req.onsuccess) req.onsuccess();
			}, 0);
			return req;
		},
	};
	return { mockIndexedDb };
}

// ─────────────────────────────────────────────────────────────────────────────
// Тестовое окружение
// ─────────────────────────────────────────────────────────────────────────────

/** Ставит navigator в офлайн/онлайн для быстрого энкью в Outbox. */
function setNavigatorOnline(online: boolean): void {
	Object.defineProperty(globalThis, "navigator", {
		value: { onLine: online },
		configurable: true,
	});
}

/** Уникальный пациент на прогон, чтобы очереди кейсов не перемешивались. */
const patientId = `11111111-2222-4333-8444-555555555555`;

interface CapturedRequest {
	keys: string[];
	bodies: unknown[];
}

/**
 * Стаб POST /tooth-states/batch: по очереди статусов снимает Idempotency-Key
 * и тело каждого запроса.
 */
function captureBatchPosts(statusSequence: number[]): CapturedRequest {
	const captured: CapturedRequest = { keys: [], bodies: [] };
	let call = 0;
	globalThis.fetch = (async (
		_url: RequestInfo | URL,
		init?: RequestInit,
	) => {
		const headers = (init?.headers ?? {}) as Record<string, string>;
		captured.keys.push(headers["Idempotency-Key"] ?? "");
		captured.bodies.push(init?.body ? JSON.parse(String(init.body)) : null);
		const status = statusSequence[Math.min(call, statusSequence.length - 1)];
		call++;
		return new Response(JSON.stringify({ success: true }), {
			status,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;
	return captured;
}

describe("E2 / S23-04: стабильный entityId и персистентный Idempotency-Key офлайн-одонтограммы", () => {
	const originalFetch = globalThis.fetch;
	const originalNavigator = globalThis.navigator;
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	let localStorageMap = new Map<string, string>();

	beforeEach(() => {
		resetOfflineDbConnection();
		localStorageMap = new Map();
		const { mockIndexedDb } = setupMockIndexedDb();
		Object.defineProperty(globalThis, "window", {
			value: {
				indexedDB: mockIndexedDb,
				localStorage: {
					getItem: (key: string) => localStorageMap.get(key) ?? null,
					setItem: (key: string, val: string) => {
						localStorageMap.set(key, String(val));
					},
					removeItem: (key: string) => {
						localStorageMap.delete(key);
					},
					clear: () => localStorageMap.clear(),
					get length() {
						return localStorageMap.size;
					},
					key: (i: number) => Array.from(localStorageMap.keys())[i] ?? null,
				},
				location: { hostname: "clinic.local" },
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(async () => {
		globalThis.fetch = originalFetch;
		if (originalNavigator) {
			Object.defineProperty(globalThis, "navigator", {
				value: originalNavigator,
				configurable: true,
			});
		}
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			delete (globalThis as { window?: unknown }).window;
		}
		resetOfflineDbConnection();
	});

	it("(а) повторный флеш после 5xx-сбоя: дедуп срабатывает и retryCount растёт", async () => {
		setNavigatorOnline(false);
		const captured = captureBatchPosts([502, 200]);

		// Первое сохранение — сервер недоступен офлайн-проверкой, уходит в Outbox.
		const firstOk = await sendToothStatesBatch(patientId, [11, 12], "Caries", ["O"]);
		assert.equal(firstOk, false, "офлайн-энкью должен вернуть false");

		// Повторное сохранение ТОЙ ЖЕ сущности (повторный клик / «Повторить»).
		const secondOk = await sendToothStatesBatch(patientId, [11, 12], "Caries", ["O"]);
		assert.equal(secondOk, false);

		const afterEnqueue = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
		});
		const mine = afterEnqueue.filter(
			(m) => (m.payload as { patientId?: string } | null)?.patientId === patientId,
		);
		assert.equal(
			mine.length,
			1,
			`Дедуп Outbox обязан оставить 1 запись, а не ${mine.length} (Date.now()-суффикс entityId ломал равенство)`,
		);
		const envelope = mine[0];
		assert.ok(envelope, "конверт должен существовать");
		assert.ok(
			envelope.idempotencyKey,
			"конверт обязан нести персистентный Idempotency-Key",
		);

		// Первый флеш — 502: конверт остаётся, retryCount растёт.
		const firstFlush = await flushPendingOdontogramMutations(patientId);
		assert.equal(firstFlush.failedCount, 1);
		assert.equal(firstFlush.syncedCount, 0);

		const afterFailedFlush = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
		});
		const survived = afterFailedFlush.find(
			(m) => m.mutationId === envelope.mutationId,
		);
		assert.ok(survived, "конверт обязан пережить 5xx-флеш");
		assert.equal(
			survived.retryCount,
			envelope.retryCount + 1,
			"retryCount конверта должен расти при неудачном флеше",
		);

		// Второй флеш — 200: конверт уходит.
		const secondFlush = await flushPendingOdontogramMutations(patientId);
		assert.equal(secondFlush.syncedCount, 1);
		const afterOkFlush = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
		});
		assert.ok(
			!afterOkFlush.some((m) => m.mutationId === envelope.mutationId),
			"после успешного флеша конверт удаляется",
		);

		// Ключ переиспользуется между попытками флеша и равен ключу конверта.
		assert.equal(
			captured.keys[0],
			captured.keys[1],
			"флеш обязан переиспользовать Idempotency-Key конверта, а не генерить новый",
		);
		assert.equal(
			captured.keys[0],
			envelope.idempotencyKey,
			"ключ флеша должен совпадать с ключом, персистенным при энкью",
		);
		assert.match(
			captured.keys[0] ?? "",
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
			"ключ должен быть чистым UUID (сервер отклоняет не-UUID: 400 InvalidIdempotencyKey)",
		);
	});

	it("(б) два быстрых сохранения одной сущности — один стабильный entityId", async () => {
		setNavigatorOnline(false);
		captureBatchPosts([502]);

		await sendToothStatesBatch(patientId, [16, 17], "Caries", ["M"]);
		await sendToothStatesBatch(patientId, [16, 17], "Caries", ["M"]);

		const pending = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
		});
		const mine = pending.filter(
			(m) => (m.payload as { patientId?: string })?.patientId === patientId,
		);
		assert.equal(mine.length, 1, "дедуп должен схлопнуть двойной энкью");
		assert.equal(
			mine[0]?.entityId,
			`${patientId}_tooth_16_17`,
			"entityId обязан быть семантическим и без суффикса Date.now()",
		);

		// Резорбция: тот же контракт, отдельная сигнатура.
		await sendToothResorptionBatch(patientId, [
			{ toothNumber: 51, resorptionStage: 50 },
		]);
		await sendToothResorptionBatch(patientId, [
			{ toothNumber: 51, resorptionStage: 50 },
		]);
		const afterResorption = await getPendingOfflineMutations({
			entityType: "ODONTOGRAM_STATUS",
		});
		const resorptionEnvelopes = afterResorption.filter(
			(m) =>
				(m.payload as { patientId?: string })?.patientId === patientId &&
				Array.isArray((m.payload as { updates?: unknown[] })?.updates),
		);
		assert.equal(
			resorptionEnvelopes.length,
			1,
			"двойной энкью резорбции обязан дедуплицироваться в 1 запись",
		);
		assert.equal(
			resorptionEnvelopes[0]?.entityId,
			`${patientId}_resorption`,
			"entityId резорбции обязан быть стабильным без Date.now()",
		);
	});

	it("(в) серверный replay: повторная отправка с тем же ключом возвращает исходный результат", async () => {
		// Ин-мемориальный двойник executeIdempotentMutationTx
		// (unifiedAuthPerimeter.ts): тот же ключ + тот же payload -> replay
		// закэшированного ответа без повторного исполнения хендлера;
		// тот же ключ + другой payload -> 409 collision.
		const seen = new Map<string, { hash: string; status: number; body: string }>();
		let handlerExecutions = 0;
		const payloadHashOf = (body: unknown): string =>
			JSON.stringify(body, Object.keys((body ?? {}) as object).sort());

		globalThis.fetch = (async (
			_url: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const headers = (init?.headers ?? {}) as Record<string, string>;
			const key = headers["Idempotency-Key"] ?? "";
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			const hash = payloadHashOf(body);
			const existing = seen.get(key);
			if (existing) {
				if (existing.hash !== hash) {
					return new Response(
						JSON.stringify({ error: "Conflict", reason: "collision" }),
						{ status: 409 },
					);
				}
				// Replay: закэшированный ответ без повторного исполнения.
				return new Response(existing.body, {
					status: existing.status,
					headers: {
						"Content-Type": "application/json",
						"X-Idempotency-Status": "replayed",
						"X-Cache-Lookup": "HIT",
					},
				});
			}
			handlerExecutions++;
			const bodyStr = JSON.stringify({ success: true, execution: handlerExecutions });
			seen.set(key, { hash, status: 200, body: bodyStr });
			// Сервер исполнил и закэшировал, но ответ до клиента не дошёл.
			throw new TypeError("Failed to fetch (response lost in transit)");
		}) as typeof fetch;

		// Сценарий replay: сервер УЖЕ исполнил хендлер и закэшировал ответ,
		// но клиент потерял ответ сетью (fetch бросает после обработки).
		// Повторный флеш с тем же ключом обязан получить закэшированный
		// replay, а хендлер — не исполниться второй раз.
		setNavigatorOnline(false);
		await sendToothStatesBatch(patientId, [21, 22], "Filled", ["O"]);
		setNavigatorOnline(true);

		const first = await flushPendingOdontogramMutations(patientId);
		assert.equal(first.syncedCount, 0, "первая попытка теряет ответ сетью");
		assert.equal(first.failedCount, 1);
		assert.equal(handlerExecutions, 1, "сервер исполнил хендлер один раз");

		const second = await flushPendingOdontogramMutations(patientId);
		assert.equal(second.syncedCount, 1, "повторная попытка получает replay");
		assert.equal(
			handlerExecutions,
			1,
			"сервер не должен исполнять хендлер повторно при том же ключе и payload",
		);
	});
});
