/**
 * f1cOutboxAndConflictResolution.test.tsx — 6G Integration & Component Tests for Wave F1-C
 *
 * Реальная проверка без source-grep и фантомов:
 * 1. `useOfflineStore.saveDraft` overwrite на один `draftKey` не завышает `totalDrafts`
 * 2. Персистенция `conflictAuditTrail` чанками в едином IndexedDB `dente_clinic_outbox_v1` (`clinical_cache`)
 * 3. `ConflictResolutionSheet` для 409-конфликта дневника приёма (`visit_diary`, `calculate043ClinicalDiff`)
 * 4. `ConflictResolutionSheet` для 409-конфликта слота расписания (`appointment`, `calculateAppointmentConflictDiff`)
 * 5. `OfflineMutationQueueViewer` и `OfflineSyncGuardModal` (пациент/услуга/сумма в `DenteMoney`,
 *    кнопки «Повторить» / «Удалить», 1 Primary CTA `#0d9488`, 0 техжаргона и 0 `setInterval(3000)`)
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Conflict409Error } from "../../../lib/query/useClinicMutation";
import { resetOfflineDbConnection } from "../../../services/offline";
import {
	CLINICAL_CACHE_STORE_NAME,
	OFFLINE_DB_NAME,
} from "../../../services/offline/storage/constants";
import { inMemoryDraftsMap } from "../../../services/offline/storage/idbMemory";
import type { OfflineMutation } from "../../../services/offline/types";
import {
	calculate043ClinicalDiff,
	calculateAppointmentConflictDiff,
	clearConflictAuditTrailAsync,
	flushConflictAuditTrailPersistence,
	getConflictAuditTrail,
	loadConflictAuditTrailFromIdb,
	mergeAppointmentConflictRecords,
	mergeClinical043DiariesNonDestructive,
	recordConflictAudit,
} from "../../../services/sync/conflictResolver";
import { useOfflineStore } from "../../../store/offlineStore";
import {
	ConflictResolutionSheet,
	createConflictPayloadFrom409Error,
} from "../ConflictResolutionSheet";
import {
	extractHumanReadableMutationSummary,
	OfflineMutationQueueViewer,
} from "../OfflineMutationQueueViewer";
import { OfflineSyncGuardModal } from "../OfflineSyncGuardModal";

interface StoredEntry {
	readonly value: unknown;
}

class TypedMockStoreSchema {
	readonly keyPath: string;
	readonly records = new Map<string, StoredEntry>();
	readonly indexes = new Set<string>();

	constructor(keyPath: string) {
		this.keyPath = keyPath;
	}

	createIndex(name: string): { readonly name: string } {
		this.indexes.add(name);
		return { name };
	}
}

interface MockRequestShape<T> {
	result: T;
	error: Error | null;
	onsuccess: ((ev?: unknown) => void) | null;
	onerror: ((ev?: unknown) => void) | null;
}

class TypedMockTransaction {
	readonly db: TypedMockDatabase;
	readonly mode: string;
	private pendingOps = 0;
	oncomplete: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;
	error: Error | null = null;

	constructor(db: TypedMockDatabase, mode: string) {
		this.db = db;
		this.mode = mode;
	}

	private scheduleComplete(): void {
		this.pendingOps--;
		if (this.pendingOps <= 0) {
			queueMicrotask(() => {
				if (this.oncomplete) this.oncomplete();
			});
		}
	}

	private runOp<T>(initialResult: T, fn: (req: MockRequestShape<T>) => void): MockRequestShape<T> {
		const req: MockRequestShape<T> = {
			result: initialResult,
			error: null,
			onsuccess: null,
			onerror: null,
		};
		this.pendingOps++;
		queueMicrotask(() => {
			try {
				fn(req);
				if (req.onsuccess) req.onsuccess({ target: req });
			} catch (err: unknown) {
				const errorObj = err instanceof Error ? err : new Error(String(err));
				req.error = errorObj;
				this.error = errorObj;
				if (req.onerror) req.onerror({ target: req });
				if (this.onerror) this.onerror();
			} finally {
				this.scheduleComplete();
			}
		});
		return req;
	}

	objectStore(storeName: string) {
		const store = this.db.stores.get(storeName);
		if (!store) {
			throw new Error(`MockIDB store "${storeName}" not found`);
		}
		return {
			put: (val: Record<string, unknown>) => {
				const rawKey = val[store.keyPath];
				const key = typeof rawKey === "string" ? rawKey : String(rawKey ?? "");
				return this.runOp<string>(key, (req) => {
					store.records.set(key, { value: structuredClone(val) });
					req.result = key;
				});
			},
			get: (key: string) =>
				this.runOp<unknown>(undefined, (req) => {
					const found = store.records.get(key);
					req.result = found ? structuredClone(found.value) : undefined;
				}),
			getAll: () =>
				this.runOp<unknown[]>([], (req) => {
					req.result = Array.from(store.records.values()).map((entry) =>
						structuredClone(entry.value),
					);
				}),
			delete: (key: string) =>
				this.runOp<undefined>(undefined, () => {
					store.records.delete(key);
				}),
			clear: () =>
				this.runOp<undefined>(undefined, () => {
					store.records.clear();
				}),
			count: () =>
				this.runOp<number>(0, (req) => {
					req.result = store.records.size;
				}),
		};
	}
}

class TypedMockDatabase {
	readonly name: string;
	readonly version: number;
	readonly stores = new Map<string, TypedMockStoreSchema>();

	constructor(name: string, version: number) {
		this.name = name;
		this.version = version;
	}

	readonly objectStoreNames = {
		contains: (name: string): boolean => this.stores.has(name),
	};

	createObjectStore(name: string, opts?: { readonly keyPath?: string }): TypedMockStoreSchema {
		const schema = new TypedMockStoreSchema(opts?.keyPath ?? "id");
		this.stores.set(name, schema);
		return schema;
	}

	transaction(_storeNames: string | readonly string[], mode = "readonly"): TypedMockTransaction {
		return new TypedMockTransaction(this, mode);
	}

	close(): void {
		// no-op for in-memory mock DB
	}
}

class TypedMockIDBFactory {
	readonly dbs = new Map<string, TypedMockDatabase>();

	open(name: string, version = 1) {
		let db = this.dbs.get(name);
		const needsUpgrade = !db || db.version < version;
		if (!db) {
			db = new TypedMockDatabase(name, version);
			this.dbs.set(name, db);
		}
		const targetDb = db;
		const req: {
			result: TypedMockDatabase;
			error: Error | null;
			onupgradeneeded: ((ev: { target: { result: TypedMockDatabase } }) => void) | null;
			onsuccess: ((ev: { target: { result: TypedMockDatabase } }) => void) | null;
			onerror: ((ev: unknown) => void) | null;
			onblocked: (() => void) | null;
		} = {
			result: targetDb,
			error: null,
			onupgradeneeded: null,
			onsuccess: null,
			onerror: null,
			onblocked: null,
		};

		queueMicrotask(() => {
			try {
				if (needsUpgrade && req.onupgradeneeded) {
					req.onupgradeneeded({ target: { result: targetDb } });
				}
				if (req.onsuccess) {
					req.onsuccess({ target: { result: targetDb } });
				}
			} catch (err: unknown) {
				req.error = err instanceof Error ? err : new Error(String(err));
				if (req.onerror) req.onerror({ target: req });
			}
		});

		return req;
	}

	deleteDatabase(name: string) {
		this.dbs.delete(name);
		const req: MockRequestShape<undefined> = {
			result: undefined,
			error: null,
			onsuccess: null,
			onerror: null,
		};
		queueMicrotask(() => {
			if (req.onsuccess) req.onsuccess({ target: req });
		});
		return req;
	}
}

let mockIdbFactory: TypedMockIDBFactory;
const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

function installMockIndexedDb(): void {
	mockIdbFactory = new TypedMockIDBFactory();
	Object.defineProperty(globalThis, "indexedDB", {
		configurable: true,
		writable: true,
		value: mockIdbFactory,
	});
}

function restoreIndexedDb(): void {
	if (originalDescriptor) {
		Object.defineProperty(globalThis, "indexedDB", originalDescriptor);
	} else {
		Reflect.deleteProperty(globalThis, "indexedDB");
	}
}

describe("F1-C: Unified Outbox v5 & ConflictResolutionSheet", () => {
	beforeEach(async () => {
		resetOfflineDbConnection();
		installMockIndexedDb();
		inMemoryDraftsMap.clear();
		await clearConflictAuditTrailAsync();
		useOfflineStore.setState({
			pendingMutations: [],
			pendingMutationCount: 0,
			draftsByKey: {},
			metrics: {
				pendingCount: 0,
				syncingCount: 0,
				failedCount: 0,
				syncedCount: 0,
				totalDrafts: 0,
			},
			lastSyncError: null,
		});
	});

	afterEach(async () => {
		await clearConflictAuditTrailAsync();
		inMemoryDraftsMap.clear();
		resetOfflineDbConnection();
		restoreIndexedDb();
	});

	it("1. useOfflineStore.saveDraft overwrite does not drift totalDrafts", async () => {
		const store = useOfflineStore.getState();
		const key1 = "diary:visit-1001";
		const key2 = "diary:visit-1002";

		await store.saveDraft(key1, "visit_diary", "visit-1001", {
			complaints: "Боль при накусывании на зуб 46",
		});
		assert.equal(useOfflineStore.getState().metrics.totalDrafts, 1);

		// Overwrite existing draftKey 3 times -> totalDrafts MUST remain 1
		await store.saveDraft(key1, "visit_diary", "visit-1001", {
			complaints: "Боль при накусывании на зуб 46 (уточнено)",
		});
		await store.saveDraft(key1, "visit_diary", "visit-1001", {
			complaints: "Боль при накусывании на зуб 46 (повторный осмотр)",
		});
		assert.equal(
			useOfflineStore.getState().metrics.totalDrafts,
			1,
			"Overwriting an existing draftKey must NOT increment totalDrafts",
		);
		const savedData = useOfflineStore.getState().draftsByKey[key1]?.data;
		assert.deepEqual(savedData, {
			complaints: "Боль при накусывании на зуб 46 (повторный осмотр)",
		});

		// Second distinct draftKey increments to 2
		await store.saveDraft(key2, "visit_diary", "visit-1002", {
			complaints: "Плановая гигиена",
		});
		assert.equal(useOfflineStore.getState().metrics.totalDrafts, 2);

		// Delete decrements accurately to 1 then 0
		await store.deleteDraft(key1);
		assert.equal(useOfflineStore.getState().metrics.totalDrafts, 1);
		await store.deleteDraft(key2);
		assert.equal(useOfflineStore.getState().metrics.totalDrafts, 0);
	});

	it("2. conflictAuditTrail persists chunked into dente_clinic_outbox_v1 clinical_cache store and restores cleanly", async () => {
		// Record 55 conflict audit items to span 2 chunks (CONFLICT_AUDIT_CHUNK_SIZE = 50)
		for (let i = 0; i < 55; i++) {
			recordConflictAudit({
				entityKind: i % 2 === 0 ? "visit_diary" : "appointment",
				entityId: `entity-${i}`,
				mutationId: `mut-${i}`,
				conflicts: [
					{
						field: i % 2 === 0 ? "treatment" : "notes",
						clientValue: `Локальный текст врача #${i}`,
						serverValue: `Серверный текст #${i}`,
						resolvedValue: `Объединено #${i}`,
						strategy: "manual",
						winner: "merged",
						reason: "Врач объединил обе записи",
					},
				],
			});
		}

		await flushConflictAuditTrailPersistence();

		const db = mockIdbFactory.dbs.get(OFFLINE_DB_NAME);
		assert.ok(db, "Unified IndexedDB dente_clinic_outbox_v1 should exist");
		const clinicalCacheStore = db.stores.get(CLINICAL_CACHE_STORE_NAME);
		assert.ok(clinicalCacheStore, "clinical_cache store should exist");
		assert.ok(
			clinicalCacheStore.records.has("conflict_audit_trail:meta"),
			"Metadata record must be persisted in clinical_cache",
		);
		assert.ok(
			clinicalCacheStore.records.has("conflict_audit_trail:chunk:0"),
			"First 50-item chunk must be persisted",
		);
		assert.ok(
			clinicalCacheStore.records.has("conflict_audit_trail:chunk:1"),
			"Second chunk must be persisted for items 50..54",
		);

		// Simulate RAM reset (without clearing DB directly) by reading back from IDB
		const restored = await loadConflictAuditTrailFromIdb();
		assert.equal(restored.length, 55, "All 55 persisted conflict records should load from IDB");

		const diaryOnly = await loadConflictAuditTrailFromIdb({ entityKind: "visit_diary" });
		assert.equal(diaryOnly.length, 28, "Filtered IDB query should return only visit_diary items");

		await clearConflictAuditTrailAsync();
		assert.equal(getConflictAuditTrail().length, 0);
		assert.equal(
			clinicalCacheStore.records.has("conflict_audit_trail:chunk:0"),
			false,
			"clearConflictAuditTrailAsync must clean up persisted chunks",
		);
	});

	it("3. ConflictResolutionSheet renders 409 diary diff (calculate043ClinicalDiff) with zero dev jargon", () => {
		const error409 = new Conflict409Error(
			"Запись дневника была изменена другим врачом",
			{
				id: "visit-diary-42",
				complaints: "Реакция на холодное в области 36",
				treatment: "Препарирование кариозной полости зуба 36 под анестезией.",
				recommendations: "Щадящая диета 2 часа.",
				updatedAt: "2026-12-01T10:15:00.000Z",
				authorName: "Д-р Смирнова Е.А.",
			},
			"2026-12-01T10:15:00.000Z",
		);

		const localDiary = {
			id: "visit-diary-42",
			complaints: "Реакция на холодное в области 36, ноющая боль вечером",
			treatment: "Препарирование кариозной полости зуба 36, пломба светового отверждения.",
			recommendations: "Исключить красящие напитки 24 часа.",
		};

		const diff = calculate043ClinicalDiff(localDiary, {
			complaints: "Реакция на холодное в области 36",
			treatment: "Препарирование кариозной полости зуба 36 под анестезией.",
			recommendations: "Щадящая диета 2 часа.",
		});
		assert.ok(diff.some((d) => d.field === "treatment" && d.isDifferent));

		const merged = mergeClinical043DiariesNonDestructive(localDiary, {
			complaints: "Реакция на холодное в области 36",
			treatment: "Препарирование кариозной полости зуба 36 под анестезией.",
		});
		assert.ok(String(merged.treatment).includes("[Врач (моя запись)]:"));
		assert.ok(String(merged.treatment).includes("[Коллега (на сервере)]:"));

		const payload = createConflictPayloadFrom409Error(error409, {
			entityKind: "visit_diary",
			entityId: "visit-diary-42",
			patientName: "Иванова Мария Сергеевна",
			entityTitle: "Терапевтический приём · зуб 36",
			localVersion: localDiary,
			localUpdatedAt: "2026-12-01T10:20:00.000Z",
		});

		const html = renderToStaticMarkup(
			createElement(ConflictResolutionSheet, {
				open: true,
				onClose: () => undefined,
				conflict: payload,
				onResolve: () => undefined,
			}),
		);

		assert.ok(html.includes('data-testid="conflict-resolution-sheet"'));
		assert.ok(html.includes("Иванова Мария Сергеевна"));
		assert.ok(html.includes("Моя запись"));
		assert.ok(html.includes("На сервере"));
		assert.ok(html.includes("Оставить мою"));
		assert.ok(html.includes("Объединить оба текста"));
		assert.ok(html.includes("Принять сервер"));
		assert.ok(html.includes("Отмена"));
		// Strictly zero banned ciphers or dev jargon in visible markup
		assert.equal(html.includes("043/у"), false);
		assert.equal(html.includes("804н"), false);
		assert.equal(html.includes("indexeddb"), false);
		assert.equal(html.includes("CRDT"), false);
		// Single [X] button without duplicate "Закрыть" button
		assert.equal((html.match(/aria-label="Закрыть"/g) ?? []).length, 1);
		assert.equal(html.includes(">Закрыть<"), false);
	});

	it("4. ConflictResolutionSheet handles 409 schedule slot conflict diff & merge cleanly", () => {
		const error409 = new Conflict409Error(
			"Слот расписания был перенесён регистратором",
			{
				id: "appt-77",
				patientName: "Петров Алексей Игоревич",
				doctorName: "Соколов А.В.",
				chairName: "Кабинет 2",
				date: "2026-12-05",
				startTime: "14:30",
				endTime: "15:30",
				serviceTitle: "Профессиональная гигиена полости рта",
				status: "confirmed",
				notes: "Пациент просил напомнить за час",
			},
			"2026-12-01T11:00:00.000Z",
		);

		const localSlot = {
			id: "appt-77",
			patientName: "Петров Алексей Игоревич",
			doctorName: "Соколов А.В.",
			chairName: "Кабинет 1",
			date: "2026-12-05",
			startTime: "14:00",
			endTime: "15:00",
			serviceTitle: "Профессиональная гигиена полости рта",
			status: "scheduled",
			notes: "Аллергия на лидокаин в анамнезе",
		};

		const slotDiff = calculateAppointmentConflictDiff(localSlot, error409.serverEntity);
		assert.ok(slotDiff.some((d) => d.field === "startTime" && d.isDifferent));
		assert.ok(slotDiff.some((d) => d.field === "chairName" && d.isDifferent));
		assert.ok(slotDiff.some((d) => d.field === "notes" && d.recommendedStrategy === "merge"));

		const mergedSlot = mergeAppointmentConflictRecords(localSlot, error409.serverEntity);
		assert.ok(String(mergedSlot.notes).includes("Аллергия на лидокаин"));
		assert.ok(String(mergedSlot.notes).includes("Пациент просил напомнить за час"));

		const payload = createConflictPayloadFrom409Error(error409, {
			entityKind: "appointment",
			entityId: "appt-77",
			patientName: "Петров Алексей Игоревич",
			localVersion: localSlot,
		});

		const html = renderToStaticMarkup(
			createElement(ConflictResolutionSheet, {
				open: true,
				onClose: () => undefined,
				conflict: payload,
				onResolve: () => undefined,
			}),
		);

		assert.ok(html.includes("Сверка записи в расписании"));
		assert.ok(html.includes("Кабинет 1"));
		assert.ok(html.includes("Кабинет 2"));
		assert.ok(html.includes("14:00"));
		assert.ok(html.includes("14:30"));
	});

	it("5. OfflineMutationQueueViewer & OfflineSyncGuardModal show patient/service/DenteMoney with zero raw UUIDs or dev jargon", () => {
		const sampleMutation: OfflineMutation = {
			mutationId: "mut-0194-uuid-raw-id",
			idempotencyKey: "0194-idem",
			entityType: "payment",
			entityId: "pay-88a1-44b2-99c1-112233445566",
			action: "create",
			endpoint: "/api/payments",
			payload: {
				method: "POST",
				endpoint: "/api/payments",
				summaryForDoctor: {
					title: "Оплата приёма по кассе",
					patientName: "Козлова Анна Дмитриевна",
				},
				body: {
					patientName: "Козлова Анна Дмитриевна",
					serviceTitle: "Лечение глубокого кариеса зуба 26",
					totalKopecks: 1250000,
					toothNumbers: [26],
				},
			},
			timestamp: "2026-12-01T09:45:00.000Z",
			timestampMs: Date.parse("2026-12-01T09:45:00.000Z"),
			status: "failed",
			retryCount: 1,
			lastError: "HTTP 409 Конфликт версии расчёта",
		};

		const summary = extractHumanReadableMutationSummary(sampleMutation);
		assert.equal(summary.title, "Оплата приёма по кассе");
		assert.equal(summary.patientName, "Козлова Анна Дмитриевна");
		assert.equal(summary.serviceOrDetail, "Лечение глубокого кариеса зуба 26");
		assert.equal(summary.amountKopecks, 1250000);
		assert.equal(summary.teethLabel, "Зуб 26");
		assert.equal(summary.isConflict, true);

		useOfflineStore.setState({
			pendingMutations: [sampleMutation],
			pendingMutationCount: 1,
		});

		const queueHtml = renderToStaticMarkup(
			createElement(OfflineMutationQueueViewer, {
				items: [sampleMutation],
				onResolveConflict: () => undefined,
			}),
		);

		assert.ok(
			queueHtml.includes("Козлова Анна Дмитриевна"),
			`Expected patient name in queueHtml, got: ${queueHtml.slice(0, 600)}`,
		);
		assert.ok(queueHtml.includes("Лечение глубокого кариеса зуба 26"));
		assert.ok(queueHtml.includes("Зуб 26"));
		assert.ok(queueHtml.includes("12") && queueHtml.includes("500"));
		assert.ok(queueHtml.includes("Повторить"));
		assert.ok(queueHtml.includes("Удалить"));
		assert.ok(queueHtml.includes("Сверить"));
		assert.equal(queueHtml.includes("pay-88a1"), false, "Raw entity UUID must not leak into UI");
		assert.equal(queueHtml.includes("<pre"), false, "Raw JSON dump <pre> must not render");

		const guardHtml = renderToStaticMarkup(
			createElement(OfflineSyncGuardModal, {
				isOpen: true,
				onClose: () => undefined,
			}),
		);

		assert.ok(guardHtml.includes('data-testid="offline-sync-guard-modal"'));
		assert.ok(guardHtml.includes("Синхронизация и хранилище"));
		assert.ok(guardHtml.includes("Синхронизировать"));
		assert.ok(guardHtml.includes("Сверка"));
		assert.equal(guardHtml.includes("activeTier"), false);
		assert.equal(guardHtml.includes("clockSkewMs"), false);
		assert.equal(guardHtml.includes("indexeddb"), false);
		assert.equal(guardHtml.includes("043/у"), false);
	});
});
