import { logger } from "../../../utils/logger";
import {
	CATALOG_CACHE_STORE_NAME,
	CLINICAL_CACHE_STORE_NAME,
	DICOM_LOCAL_SLICES_STORE_NAME,
	DICOM_LOCAL_STUDIES_STORE_NAME,
	DICOM_PENDING_STUDIES_STORE_NAME,
	DICOM_WORKBENCH_DRAFTS_STORE_NAME,
	DICTATION_SPOOL_STORE_NAME,
	DRAFTS_STORE_NAME,
	ICD10_CACHE_STORE_NAME,
	L2_MUTATIONS_STORE_NAME,
	L2_PATIENTS_STORE_NAME,
	L2_SCHEDULE_STORE_NAME,
	LEGACY_CATALOG_DB_NAME,
	LEGACY_DICTATION_SPOOL_DB_NAME,
	LEGACY_L2_DB_NAME,
	LEGACY_OFFLINE_DB_NAME,
	LEGACY_OPG_MODELS_DB_NAME,
	LEGACY_PATIENT_OFFLINE_DB_NAME,
	LEGACY_QUERY_CACHE_DB_NAME,
	MEDIA_BLOBS_STORE_NAME,
	MEDIA_ITEMS_STORE_NAME,
	MPR_WORKBENCH_DRAFTS_STORE_NAME,
	MUTATIONS_STORE_NAME,
	ODONTOGRAM_CACHE_STORE_NAME,
	OFFLINE_DB_NAME,
	OFFLINE_DB_VERSION,
	PATIENT_BOOKINGS_QUEUE_STORE_NAME,
	PATIENT_UPCOMING_VISIT_STORE_NAME,
	PATIENTS_CACHE_STORE_NAME,
	PENDING_SPEECH_CHUNKS_STORE_NAME,
	PENDING_VISIT_SAVES_STORE_NAME,
	PRICELIST_CACHE_STORE_NAME,
	QUERY_CACHE_ENTRIES_STORE_NAME,
	SCHEDULES_CACHE_STORE_NAME,
	STAFF_AUDIT_STORE_NAME,
	VOICE_TRANSCRIPTIONS_STORE_NAME,
} from "./constants";
import { clearInMemoryOfflineStorage } from "./idbMemory";
import { resetBatchedStoreWrites } from "./idbBatchBuffer";

let dbPromiseInstance: Promise<IDBDatabase> | null = null;

function getIndexedDbFactory(): IDBFactory | null {
	if (
		typeof window !== "undefined" &&
		Boolean(window.indexedDB) &&
		typeof window.indexedDB.open === "function"
	) {
		return window.indexedDB;
	}
	if (
		typeof globalThis !== "undefined" &&
		Boolean(globalThis.indexedDB) &&
		typeof globalThis.indexedDB.open === "function"
	) {
		return globalThis.indexedDB;
	}
	return null;
}

const LEGACY_MIGRATION_DONE_KEY = "dente_clinic_outbox_v1_unified_migrated_v6";

interface LegacyStoreMapping {
	readonly dbName: string;
	readonly storeMap: Readonly<Record<string, string>>;
	readonly keyPrefix?: string | undefined;
}

const LEGACY_DB_MAPPINGS: readonly LegacyStoreMapping[] = [
	{
		dbName: LEGACY_PATIENT_OFFLINE_DB_NAME,
		storeMap: {
			upcoming_visit: PATIENT_UPCOMING_VISIT_STORE_NAME,
			bookings_queue: PATIENT_BOOKINGS_QUEUE_STORE_NAME,
			offline_booking_queue: PATIENT_BOOKINGS_QUEUE_STORE_NAME,
		},
	},
	{
		dbName: LEGACY_CATALOG_DB_NAME,
		storeMap: {
			catalogs: CATALOG_CACHE_STORE_NAME,
		},
	},
	{
		dbName: LEGACY_DICTATION_SPOOL_DB_NAME,
		storeMap: {
			spool_chunks: DICTATION_SPOOL_STORE_NAME,
		},
	},
	{
		dbName: LEGACY_QUERY_CACHE_DB_NAME,
		storeMap: {
			react_query_entries: QUERY_CACHE_ENTRIES_STORE_NAME,
		},
	},
	{
		dbName: LEGACY_L2_DB_NAME,
		storeMap: {
			offline_mutations: L2_MUTATIONS_STORE_NAME,
			patient_snapshots: L2_PATIENTS_STORE_NAME,
			schedule_cache: L2_SCHEDULE_STORE_NAME,
		},
	},
	{
		dbName: LEGACY_OPG_MODELS_DB_NAME,
		storeMap: {
			models: MEDIA_BLOBS_STORE_NAME,
		},
		keyPrefix: "ai_model:",
	},
];

async function copyLegacyStoreIntoTarget(
	legacyDb: IDBDatabase,
	sourceStoreName: string,
	targetDb: IDBDatabase,
	targetStoreName: string,
	keyPrefix?: string,
): Promise<number> {
	if (!legacyDb.objectStoreNames.contains(sourceStoreName) || !targetDb.objectStoreNames.contains(targetStoreName)) {
		return 0;
	}
	return new Promise<number>((resolve) => {
		try {
			const rTx = legacyDb.transaction(sourceStoreName, "readonly");
			const rStore = rTx.objectStore(sourceStoreName);
			if (keyPrefix) {
				const cursorReq = rStore.openCursor();
				const entries: Array<{ key: IDBValidKey; value: unknown }> = [];
				cursorReq.onsuccess = () => {
					const cursor = cursorReq.result;
					if (cursor) {
						entries.push({ key: cursor.key, value: cursor.value });
						cursor.continue();
						return;
					}
					if (entries.length === 0) {
						resolve(0);
						return;
					}
					const wTx = targetDb.transaction(targetStoreName, "readwrite");
					const wStore = wTx.objectStore(targetStoreName);
					for (const item of entries) {
						const rawKey = String(item.key);
						const targetKey = rawKey.startsWith(keyPrefix) ? rawKey : `${keyPrefix}${rawKey}`;
						wStore.put(item.value, targetKey);
					}
					wTx.oncomplete = () => resolve(entries.length);
					wTx.onerror = () => resolve(0);
				};
				cursorReq.onerror = () => resolve(0);
				return;
			}
			const getAllReq = rStore.getAll();
			getAllReq.onsuccess = () => {
				const rows: unknown[] = Array.isArray(getAllReq.result) ? getAllReq.result : [];
				if (rows.length === 0) {
					resolve(0);
					return;
				}
				const wTx = targetDb.transaction(targetStoreName, "readwrite");
				const wStore = wTx.objectStore(targetStoreName);
				for (const row of rows) {
					wStore.put(row);
				}
				wTx.oncomplete = () => resolve(rows.length);
				wTx.onerror = () => resolve(0);
			};
			getAllReq.onerror = () => resolve(0);
		} catch (copyErr: unknown) {
			logger.debug(`[OfflineStorage] Legacy store copy skipped (${sourceStoreName} -> ${targetStoreName}):`, copyErr);
			resolve(0);
		}
	});
}

export async function migrateLegacyOutboxDatabases(
	idb: IDBFactory,
	targetDb: IDBDatabase,
	knownDbNames?: readonly string[],
): Promise<number> {
	let dbNames = knownDbNames;
	if (!dbNames) {
		if (typeof idb.databases !== "function") return 0;
		const dbs = await idb.databases();
		dbNames = dbs.map((d) => d.name).filter((n): n is string => typeof n === "string");
	}

	let migratedTotal = 0;

	if (dbNames.includes(LEGACY_OFFLINE_DB_NAME)) {
		migratedTotal += await new Promise<number>((resolve) => {
			const legacyReq = idb.open(LEGACY_OFFLINE_DB_NAME);
			legacyReq.onerror = () => resolve(0);
			legacyReq.onsuccess = () => {
				const legacyDb = legacyReq.result;
				const stores = Array.from(legacyDb.objectStoreNames).filter((name) =>
					targetDb.objectStoreNames.contains(name),
				);
				void (async () => {
					let count = 0;
					for (const storeName of stores) {
						count += await copyLegacyStoreIntoTarget(legacyDb, storeName, targetDb, storeName);
					}
					legacyDb.close();
					resolve(count);
				})();
			};
		});
	}

	for (const mapping of LEGACY_DB_MAPPINGS) {
		if (!dbNames.includes(mapping.dbName)) continue;
		migratedTotal += await new Promise<number>((resolve) => {
			const legacyReq = idb.open(mapping.dbName);
			legacyReq.onerror = () => resolve(0);
			legacyReq.onsuccess = () => {
				const legacyDb = legacyReq.result;
				void (async () => {
					let count = 0;
					for (const [srcStore, destStore] of Object.entries(mapping.storeMap)) {
						count += await copyLegacyStoreIntoTarget(
							legacyDb,
							srcStore,
							targetDb,
							destStore,
							mapping.keyPrefix,
						);
					}
					legacyDb.close();
					resolve(count);
				})();
			};
		});
	}

	return migratedTotal;
}

async function migrateLegacyOutboxIfPresent(
	idb: IDBFactory,
	targetDb: IDBDatabase,
): Promise<void> {
	if (
		typeof localStorage !== "undefined" &&
		localStorage.getItem(LEGACY_MIGRATION_DONE_KEY) === "1"
	) {
		return;
	}
	await migrateLegacyOutboxDatabases(idb, targetDb);
	if (typeof localStorage !== "undefined") {
		localStorage.setItem(LEGACY_MIGRATION_DONE_KEY, "1");
	}
}

/**
 * Проверка доступности IndexedDB в текущем окружении
 */
export function isIndexedDbAvailable(): boolean {
	return getIndexedDbFactory() !== null;
}

/**
 * Открытие базы данных IndexedDB для очереди мутаций
 */
export function openOfflineOutboxDb(): Promise<IDBDatabase> {
	const idb = getIndexedDbFactory();
	if (!idb) {
		return Promise.reject(
			new Error("IndexedDB is not available in current environment"),
		);
	}

	if (dbPromiseInstance) {
		return dbPromiseInstance;
	}

	dbPromiseInstance = new Promise<IDBDatabase>((resolve, reject) => {
		try {
			const request = idb.open(
				OFFLINE_DB_NAME,
				OFFLINE_DB_VERSION,
			);

			request.onupgradeneeded = (event?: IDBVersionChangeEvent) => {
				const db = request.result;
				const tx = request.transaction;
				const oldVersion = event?.oldVersion ?? 0;
				logger.info(
					`[Dente] [OfflineStorage] Upgrading IndexedDB schema: v${oldVersion} -> v${OFFLINE_DB_VERSION}`,
				);

				// Helper to check index existence safely across browsers and node test mock IDB
				const safeCreateIndex = (store: IDBObjectStore, name: string, keyPath?: string) => {
					if (!store) return;
					try {
						const hasIndex =
							store.indexNames &&
							(typeof store.indexNames.contains === "function"
								? store.indexNames.contains(name)
								: Array.from(store.indexNames).includes(name));
						if (!hasIndex) {
							store.createIndex(name, keyPath ?? name);
						}
					} catch (err: unknown) {
						logger.debug(`[OfflineStorage] Index ${name} check/creation skipped:`, err);
					}
				};

				const ensureObjectStore = (
					storeName: string,
					options?: IDBObjectStoreParameters,
				): IDBObjectStore | undefined => {
					if (!db.objectStoreNames.contains(storeName)) {
						return options
							? db.createObjectStore(storeName, options)
							: db.createObjectStore(storeName);
					}
					if (!tx) return undefined;
					try {
						return tx.objectStore(storeName);
					} catch (err: unknown) {
						logger.warn(`[OfflineStorage] Failed to access ${storeName} in tx upgrade:`, err);
						return undefined;
					}
				};

				// 1. Mutations Outbox Store
				const mutStore = ensureObjectStore(MUTATIONS_STORE_NAME, { keyPath: "mutationId" });
				if (mutStore) {
					safeCreateIndex(mutStore, "timestamp", "timestamp");
					safeCreateIndex(mutStore, "timestampMs", "timestampMs");
					safeCreateIndex(mutStore, "entityType", "entityType");
					safeCreateIndex(mutStore, "entityId", "entityId");
					safeCreateIndex(mutStore, "status", "status");
					safeCreateIndex(mutStore, "organizationId", "organizationId");
				}

				// 2. Clinical Drafts Store (Form 043/u, SOAP, Odontogram)
				const draftStore = ensureObjectStore(DRAFTS_STORE_NAME, { keyPath: "draftKey" });
				if (draftStore) {
					safeCreateIndex(draftStore, "entityType", "entityType");
					safeCreateIndex(draftStore, "entityId", "entityId");
					safeCreateIndex(draftStore, "updatedAt", "updatedAt");
					safeCreateIndex(draftStore, "updatedAtMs", "updatedAtMs");
					safeCreateIndex(draftStore, "organizationId", "organizationId");
				}

				// 3. Clinical Fast Cache Store
				const cacheStore = ensureObjectStore(CLINICAL_CACHE_STORE_NAME, { keyPath: "cacheKey" });
				if (cacheStore) {
					safeCreateIndex(cacheStore, "entityKind", "entityKind");
					safeCreateIndex(cacheStore, "entityId", "entityId");
					safeCreateIndex(cacheStore, "cachedAtMs", "cachedAtMs");
					safeCreateIndex(cacheStore, "organizationId", "organizationId");
				}

				// 4. Schedules Cache Store
				const schedulesStore = ensureObjectStore(SCHEDULES_CACHE_STORE_NAME, { keyPath: "scheduleKey" });
				if (schedulesStore) {
					safeCreateIndex(schedulesStore, "date", "date");
					safeCreateIndex(schedulesStore, "organizationId", "organizationId");
					safeCreateIndex(schedulesStore, "cachedAtMs", "cachedAtMs");
				}

				// 5. Patients Cache Store
				const patientsStore = ensureObjectStore(PATIENTS_CACHE_STORE_NAME, { keyPath: "patientId" });
				if (patientsStore) {
					safeCreateIndex(patientsStore, "organizationId", "organizationId");
					safeCreateIndex(patientsStore, "cachedAtMs", "cachedAtMs");
				}

				// 6. Odontogram Cache Store
				const odontogramStore = ensureObjectStore(ODONTOGRAM_CACHE_STORE_NAME, { keyPath: "patientId" });
				if (odontogramStore) {
					safeCreateIndex(odontogramStore, "organizationId", "organizationId");
					safeCreateIndex(odontogramStore, "cachedAtMs", "cachedAtMs");
				}

				// 7. Price List 804n Cache Store
				const priceStore = ensureObjectStore(PRICELIST_CACHE_STORE_NAME, { keyPath: "catalogKey" });
				if (priceStore) {
					safeCreateIndex(priceStore, "organizationId", "organizationId");
					safeCreateIndex(priceStore, "cachedAtMs", "cachedAtMs");
				}

				// 8. ICD-10 Dictionary Cache Store
				const icd10Store = ensureObjectStore(ICD10_CACHE_STORE_NAME, { keyPath: "dictionaryKey" });
				if (icd10Store) {
					safeCreateIndex(icd10Store, "cachedAtMs", "cachedAtMs");
				}

				// 9. Pending Visit Saves Store (migrated from dental-crm-offline)
				ensureObjectStore(PENDING_VISIT_SAVES_STORE_NAME, { keyPath: "id" });

				// 10. DICOM Workbench Drafts Store
				const dicomDraftStore = ensureObjectStore(DICOM_WORKBENCH_DRAFTS_STORE_NAME, { keyPath: "id" });
				if (dicomDraftStore) {
					safeCreateIndex(dicomDraftStore, "savedAt", "savedAt");
				}

				// 11. MPR Workbench Drafts Store
				const mprDraftStore = ensureObjectStore(MPR_WORKBENCH_DRAFTS_STORE_NAME, { keyPath: "id" });
				if (mprDraftStore) {
					safeCreateIndex(mprDraftStore, "savedAt", "savedAt");
				}

				// 12. Pending Speech Chunks Store
				const speechChunkStore = ensureObjectStore(PENDING_SPEECH_CHUNKS_STORE_NAME, { keyPath: "chunkId" });
				if (speechChunkStore) {
					safeCreateIndex(speechChunkStore, "visitId", "visitId");
					safeCreateIndex(speechChunkStore, "createdAt", "createdAt");
				}

				// 13. Voice Offline Transcriptions Store (migrated from dente_voice_offline_db)
				const voiceStore = ensureObjectStore(VOICE_TRANSCRIPTIONS_STORE_NAME, { keyPath: "id" });
				if (voiceStore) {
					safeCreateIndex(voiceStore, "timestamp", "timestamp");
					safeCreateIndex(voiceStore, "status", "status");
					safeCreateIndex(voiceStore, "retryCount", "retryCount");
					safeCreateIndex(voiceStore, "patientId", "patientId");
					safeCreateIndex(voiceStore, "createdAt", "createdAt");
				}

				// 14. DICOM Pending Studies Store (migrated from dente-dicom-offline-cache)
				const dicomPendingStore = ensureObjectStore(DICOM_PENDING_STUDIES_STORE_NAME, { keyPath: "id" });
				if (dicomPendingStore) {
					safeCreateIndex(dicomPendingStore, "savedAt", "savedAt");
					safeCreateIndex(dicomPendingStore, "syncStatus", "syncStatus");
					safeCreateIndex(dicomPendingStore, "status", "status");
					safeCreateIndex(dicomPendingStore, "patientId", "patientId");
				}

				// 15. DICOM Local Studies Store
				const dicomLocalStudiesStore = ensureObjectStore(DICOM_LOCAL_STUDIES_STORE_NAME, {
					keyPath: "studyInstanceUid",
				});
				if (dicomLocalStudiesStore) {
					safeCreateIndex(dicomLocalStudiesStore, "patientId", "patientId");
					safeCreateIndex(dicomLocalStudiesStore, "syncStatus", "syncStatus");
					safeCreateIndex(dicomLocalStudiesStore, "savedAt", "savedAt");
					safeCreateIndex(dicomLocalStudiesStore, "seriesUid", "seriesUid");
					safeCreateIndex(dicomLocalStudiesStore, "cachedAt", "cachedAt");
				}

				// 16. DICOM Local Slices Store
				const dicomLocalSlicesStore = ensureObjectStore(DICOM_LOCAL_SLICES_STORE_NAME, { keyPath: "id" });
				if (dicomLocalSlicesStore) {
					safeCreateIndex(dicomLocalSlicesStore, "studyInstanceUid", "studyInstanceUid");
					safeCreateIndex(dicomLocalSlicesStore, "seriesUid", "seriesUid");
					safeCreateIndex(dicomLocalSlicesStore, "sliceIndex", "sliceIndex");
					safeCreateIndex(dicomLocalSlicesStore, "syncStatus", "syncStatus");
					safeCreateIndex(dicomLocalSlicesStore, "sopInstanceUid", "sopInstanceUid");
				}

				// 17. Media Vault Items Store (migrated from dente-media-vault)
				const mediaItemsStore = ensureObjectStore(MEDIA_ITEMS_STORE_NAME, { keyPath: "mediaId" });
				if (mediaItemsStore) {
					safeCreateIndex(mediaItemsStore, "patientId", "patientId");
					safeCreateIndex(mediaItemsStore, "toothNumber", "toothNumber");
					safeCreateIndex(mediaItemsStore, "visitId", "visitId");
					safeCreateIndex(mediaItemsStore, "syncStatus", "syncStatus");
					safeCreateIndex(mediaItemsStore, "capturedAtMs", "capturedAtMs");
					safeCreateIndex(mediaItemsStore, "organizationId", "organizationId");
				}

				// 18. Media Vault Blobs Store (explicit keyPut/keyGet)
				ensureObjectStore(MEDIA_BLOBS_STORE_NAME);

				// 19. Staff Audit Telemetry Store (unified into dente_clinic_outbox_v1)
				const staffAuditStore = ensureObjectStore(STAFF_AUDIT_STORE_NAME, { keyPath: "id" });
				if (staffAuditStore) {
					safeCreateIndex(staffAuditStore, "occurredAt", "occurredAt");
					safeCreateIndex(staffAuditStore, "organizationId", "organizationId");
				}

				// 20. Patient Upcoming Visit Cache Store (migrated from dente-patient-pwa-storage)
				ensureObjectStore(PATIENT_UPCOMING_VISIT_STORE_NAME, { keyPath: "id" });

				// 21. Patient Offline Bookings Queue Store (migrated from dente-patient-pwa-storage)
				const patientBookingsStore = ensureObjectStore(PATIENT_BOOKINGS_QUEUE_STORE_NAME, {
					keyPath: "id",
				});
				if (patientBookingsStore) {
					safeCreateIndex(patientBookingsStore, "status", "status");
					safeCreateIndex(patientBookingsStore, "createdAtIso", "createdAtIso");
				}

				// 22. Persistent Statutory Catalogs Cache Store (migrated from dente-catalog-persistent-cache-v1)
				ensureObjectStore(CATALOG_CACHE_STORE_NAME, { keyPath: "url" });

				// 23. Encrypted Offline Dictation Spool Store (migrated from dente_offline_dictation_spool_v1)
				const dictationSpoolStore = ensureObjectStore(DICTATION_SPOOL_STORE_NAME, {
					keyPath: "spoolChunkId",
				});
				if (dictationSpoolStore) {
					safeCreateIndex(dictationSpoolStore, "visitId", "visitId");
					safeCreateIndex(dictationSpoolStore, "expiresAtIso", "expiresAtIso");
				}

				// 24. React Query Persister Entries Store (migrated from dente_clinic_query_cache_v1)
				const queryCacheStore = ensureObjectStore(QUERY_CACHE_ENTRIES_STORE_NAME, {
					keyPath: "queryHash",
				});
				if (queryCacheStore) {
					safeCreateIndex(queryCacheStore, "orgId", "orgId");
					safeCreateIndex(queryCacheStore, "expiresAt", "expiresAt");
				}

				// 25. Clinical L2 Offline Mutations Store (migrated from dente_clinical_offline_v1)
				const l2MutationsStore = ensureObjectStore(L2_MUTATIONS_STORE_NAME, {
					keyPath: "mutationId",
				});
				if (l2MutationsStore) {
					safeCreateIndex(l2MutationsStore, "status", "status");
					safeCreateIndex(l2MutationsStore, "createdAtMs", "createdAtMs");
					safeCreateIndex(l2MutationsStore, "entityType", "entityType");
					safeCreateIndex(l2MutationsStore, "organizationId", "organizationId");
				}

				// 26. Clinical L2 Patient Snapshots Store (migrated from dente_clinical_offline_v1)
				const l2PatientsStore = ensureObjectStore(L2_PATIENTS_STORE_NAME, {
					keyPath: "patientId",
				});
				if (l2PatientsStore) {
					safeCreateIndex(l2PatientsStore, "updatedAtMs", "updatedAtMs");
					safeCreateIndex(l2PatientsStore, "organizationId", "organizationId");
				}

				// 27. Clinical L2 Schedule Cache Store (migrated from dente_clinical_offline_v1)
				const l2ScheduleStore = ensureObjectStore(L2_SCHEDULE_STORE_NAME, {
					keyPath: "scheduleKey",
				});
				if (l2ScheduleStore) {
					safeCreateIndex(l2ScheduleStore, "date", "date");
					safeCreateIndex(l2ScheduleStore, "updatedAtMs", "updatedAtMs");
					safeCreateIndex(l2ScheduleStore, "organizationId", "organizationId");
				}
			};

			request.onsuccess = () => {
				const db = request.result;
				db.onversionchange = () => {
					dbPromiseInstance = null;
					db.close();
				};
				db.onclose = () => {
					dbPromiseInstance = null;
				};
				void migrateLegacyOutboxIfPresent(idb, db)
					.catch((err) => {
						logger.warn("[OfflineStorage] Legacy outbox migration skipped:", err);
					})
					.finally(() => {
						resolve(db);
					});
			};

			request.onerror = () => {
				dbPromiseInstance = null;
				reject(request.error ?? new Error("Failed to open offline IndexedDB"));
			};

			request.onblocked = () => {
				dbPromiseInstance = null;
				reject(new Error("Offline IndexedDB open was blocked by another tab"));
			};
		} catch (err) {
			dbPromiseInstance = null;
			reject(err instanceof Error ? err : new Error(String(err)));
		}
	});

	return dbPromiseInstance;
}

export function resetOfflineDbConnection(clearMemory = true): void {
	dbPromiseInstance = null;
	if (clearMemory) {
		clearInMemoryOfflineStorage();
		resetBatchedStoreWrites();
	}
}

/**
 * Выполнение IndexedDB операции с автоматическим повтором (Exponential Backoff, 3 попытки)
 * при транзакционных таймаутах TransactionInactiveError / TimeoutError / AbortError.
 */
export async function withIdbTransactionRetry<R>(
	operation: (db: IDBDatabase) => Promise<R>,
	maxAttempts = 3,
	initialDelayMs = 50,
): Promise<R> {
	let lastError: unknown;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		try {
			const db = await openOfflineOutboxDb();
			return await operation(db);
		} catch (err: unknown) {
			lastError = err;
			const isTransient =
				err instanceof Error &&
				(err.name === "TransactionInactiveError" ||
					err.name === "TimeoutError" ||
					err.name === "AbortError" ||
					err.name === "InvalidStateError" ||
					(typeof err.message === "string" &&
						(err.message.includes("TransactionInactiveError") ||
							err.message.includes("TimeoutError") ||
							err.message.includes("transaction has finished") ||
							err.message.includes("transaction is not active") ||
							err.message.includes("timed out"))));

			if (isTransient && attempt < maxAttempts) {
				logger.warn(
					`[OfflineStorage] IndexedDB transient error (${(err as Error).name || (err as Error).message}) on attempt ${attempt}/${maxAttempts}, retrying with exponential backoff...`,
				);
				resetOfflineDbConnection(false);
				await new Promise((resolve) =>
					setTimeout(resolve, initialDelayMs * Math.pow(2, attempt - 1)),
				);
				continue;
			}
			throw err;
		}
	}
	throw lastError;
}
