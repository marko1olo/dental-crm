/**
 * e2bLocalStorageGhostDedup.test.ts — E2b / S23-04 regression suite.
 *
 * ЗАЧЕМ. В enqueueOfflineMutation / enqueueOfflineMutationsBatch свежий конверт
 * регистрировался в in-memory map ДО проверки дедупа и ДО записи в стор. Когда
 * IndexedDB недоступен и срабатывает LocalStorage-фолбэк, чтение фолбэка
 * (getPendingOfflineMutations -> catch) подмешивает записи in-memory map к
 * прочитанному из LocalStorage списку. В результате «ghost-конверт» — конверт,
 * отброшенный дедупом (вернули существующий дубликат) — оставался читаемым
 * фолбэк-стором как pending: флеш отправлял одну и ту же логическую мутацию
 * дважды с разными Idempotency-Keys (класс дефекта S23-04, другой файл —
 * idbBatchOperations.ts, в отличие от E2/odontogramApiBatchSync.ts).
 *
 * Контракт после фикса (унификация порядка дедупа с E2):
 *  1. Дедуп проверяется по персистентному ключу стора (LocalStorage-фолбэк),
 *     а не по in-memory map; ghost-конверт не регистрируется нигде.
 *  2. Двойное помещение одной мутации -> в сторе ровно 1 конверт, читаемый
 *     и после «рестарта приложения» (сброс in-memory) / переоткрытия страницы.
 *  3. Батч с одинаковыми входами дедуплицируется и внутри пачки.
 *  4. Разные мутации не схлопываются (нет ложного дедупа).
 *
 * Среда: IndexedDB принудительно отсутствует (window.indexedDB: undefined),
 * LocalStorage — инъекция фейкового стора на Map — как в
 * offlineMutationQueue.test.ts (describe "LocalStorage Fallback").
 */

import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { clearInMemoryOfflineStorage, enqueueOfflineMutation, enqueueOfflineMutationsBatch, getPendingOfflineMutations, LOCAL_STORAGE_MUTATIONS_KEY, resetOfflineDbConnection } from "../services/offline/offlineStorage";
import type { OfflineMutation } from "../services/offline/offlineStorage";
import { clearInMemoryStorageCache, flushPendingStorageWrites } from "../lib/safeLocalStorage";

describe("E2b / S23-04: дедуп по персистентному ключу стора в LocalStorage-фолбэке", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	let localStorageMap = new Map<string, string>();
	let injectedLocalStorage: Storage;

	function installFallbackStores(): void {
		resetOfflineDbConnection();
		localStorageMap = new Map();
		injectedLocalStorage = {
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
		} as Storage;

		// IndexedDB отсутствует -> боевой путь уходит в LocalStorage-фолбэк.
		Object.defineProperty(globalThis, "window", {
			value: {
				indexedDB: undefined,
				localStorage: injectedLocalStorage,
				location: { hostname: "clinic.local" },
			},
			configurable: true,
			writable: true,
		});
	}

	beforeEach(installFallbackStores);

	afterEach(() => {
		resetOfflineDbConnection();
		flushPendingStorageWrites();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			delete (globalThis as { window?: unknown }).window;
		}
	});

	/**
	 * «Рестарт приложения / переоткрытие страницы»: отложенные записи диска
	 * успевают сброситься, вся процессная память потеряна — персистентный
	 * стор остаётся единственным источником правды.
	 */
	function simulateAppRestart(): void {
		flushPendingStorageWrites();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
	}

	function readFallbackStore(): OfflineMutation[] {
		const raw = localStorageMap.get(LOCAL_STORAGE_MUTATIONS_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as OfflineMutation[]) : [];
	}

	const baseInput = {
		entityType: "ODONTOGRAM_STATUS" as const,
		entityId: "patient-e2b_tooth_16_17",
		action: "update" as const,
		payload: { patientId: "patient-e2b", toothNumbers: [16, 17], state: "Caries" },
		organizationId: "org-e2b",
	};

	it("(а) двойное помещение одной мутации: ровно 1 читаемый конверт (ghost не читаем)", async () => {
		const first = await enqueueOfflineMutation(baseInput);
		const second = await enqueueOfflineMutation(baseInput);

		// Дедуп обязан вернуть существующий конверт, а не плодить новый.
		assert.equal(
			second.mutationId,
			first.mutationId,
			"повторный энкью той же мутации обязан вернуть существующий конверт",
		);

		const pending = await getPendingOfflineMutations({ entityType: "ODONTOGRAM_STATUS", organizationId: "org-e2b" });
		const mine = pending.filter((m) => m.organizationId === "org-e2b");
		assert.equal(
			mine.length,
			1,
			`после двойного энкью фолбэк-стор обязан отдавать 1 конверт, а не ${mine.length} (ghost из in-memory map читаем)`,
		);
	});

	it("(б) в сторе ровно 1 конверт после рестарта приложения (сброс in-memory)", async () => {
		await enqueueOfflineMutation(baseInput);
		await enqueueOfflineMutation(baseInput);

		simulateAppRestart();

		const pending = await getPendingOfflineMutations({ entityType: "ODONTOGRAM_STATUS", organizationId: "org-e2b" });
		const mine = pending.filter((m) => m.organizationId === "org-e2b");
		assert.equal(mine.length, 1, "после рестарта в сторе ровно 1 конверт");

		const persisted = readFallbackStore();
		const persistedMine = persisted.filter((m) => m.organizationId === "org-e2b");
		assert.equal(
			persistedMine.length,
			1,
			`в LocalStorage-фолбэке ровно 1 конверт, а не ${persistedMine.length}`,
		);
	});

	it("(в) батч с двумя одинаковыми мутациями: ровно 1 конверт в сторе", async () => {
		const created = await enqueueOfflineMutationsBatch([baseInput, baseInput]);
		assert.equal(created.length, 2, "батч возвращает результат на каждый вход");

		const pending = await getPendingOfflineMutations({ entityType: "ODONTOGRAM_STATUS", organizationId: "org-e2b" });
		const mine = pending.filter((m) => m.organizationId === "org-e2b");
		assert.equal(
			mine.length,
			1,
			`батч с дубликатами обязан оставить 1 конверт, а не ${mine.length}`,
		);

		simulateAppRestart();
		const persistedMine = readFallbackStore().filter((m) => m.organizationId === "org-e2b");
		assert.equal(persistedMine.length, 1, "в персистентном сторе ровно 1 конверт");
	});

	it("(г) разные мутации не схлопываются ложным дедупом", async () => {
		await enqueueOfflineMutation(baseInput);
		await enqueueOfflineMutation({
			...baseInput,
			payload: { ...baseInput.payload, state: "Sealant" },
		});

		const pending = await getPendingOfflineMutations({ entityType: "ODONTOGRAM_STATUS", organizationId: "org-e2b" });
		const mine = pending.filter((m) => m.organizationId === "org-e2b");
		assert.equal(
			mine.length,
			2,
			"разные payload-ы одной сущности обязаны дать 2 отдельных конверта",
		);
	});

	it("(д) два параллельных энкью одной мутации: ровно 1 конверт (in-flight дедуп)", async () => {
		const [a, b] = await Promise.all([
			enqueueOfflineMutation(baseInput),
			enqueueOfflineMutation(baseInput),
		]);

		assert.ok(a.mutationId && b.mutationId, "оба вызова получают результат");

		const pending = await getPendingOfflineMutations({ entityType: "ODONTOGRAM_STATUS", organizationId: "org-e2b" });
		const mine = pending.filter((m) => m.organizationId === "org-e2b");
		assert.equal(
			mine.length,
			1,
			`параллельный двойной энкью обязан дать 1 конверт, а не ${mine.length}`,
		);

		simulateAppRestart();
		const persistedMine = readFallbackStore().filter((m) => m.organizationId === "org-e2b");
		assert.equal(persistedMine.length, 1, "после рестарта в сторе ровно 1 конверт");
	});
});
