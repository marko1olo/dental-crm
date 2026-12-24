/**
 * DENTE CRM — Patient PWA Offline Storage & Background Sync Engine
 * (DOMAIN: PATIENT PORTAL AUTONOMY, METRO OFFLINE UPCOMING VISIT, OFFLINE BOOKINGS QUEUE)
 */

import { useEffect, useState, useCallback, useRef } from "react";
import { parseStrictInteger } from "@dental/shared";
import { showToast } from "../components/GlobalToast";
import { logger } from "../utils/logger";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
	safeLocalStorageRemoveItem,
} from "../lib/safeLocalStorage";
import {
	LEGACY_PATIENT_OFFLINE_DB_NAME,
	OFFLINE_DB_NAME,
	OFFLINE_DB_VERSION,
	PATIENT_BOOKINGS_QUEUE_STORE_NAME,
	PATIENT_UPCOMING_VISIT_STORE_NAME,
} from "../services/offline/storage/constants";
import {
	isIndexedDbAvailable,
	withIdbTransactionRetry,
} from "../services/offline/storage/idbDatabase";

export interface UpcomingVisit {
	id: string;
	patientId: string;
	patientFullName: string;
	dateIso: string; // e.g. "2026-09-02"
	timeRu: string; // e.g. "14:30"
	doctorId: string;
	doctorName: string;
	doctorSpecialty: string;
	doctorAvatarUrl?: string;
	clinicName: string;
	clinicAddress: string;
	metroStationRu: string;
	metroLineColor: string; // e.g. "#10b981", "#3b82f6", "#ef4444"
	clinicPhone: string;
	cabinetNumber: string;
	procedureTitle: string;
	directionsRu?: string;
	parkingInfoRu?: string;
	preparationInstructionsRu?: string;
	cachedAtIso: string;
}

export interface OfflinePatientBookingRequest {
	id: string;
	patientId?: string | undefined;
	patientFullName: string;
	patientPhone: string;
	patientBirthDate?: string | undefined;
	branchId: string;
	branchName?: string | undefined;
	doctorId: string;
	doctorName: string;
	serviceId: string;
	serviceTitle: string;
	dateIso: string;
	slotId: string;
	timeRu: string;
	patientComment?: string | undefined;
	consentPersonalData152Fz: boolean;
	createdAtIso: string;
	status: "queued" | "syncing" | "synced" | "failed";
	retryCount: number;
	lastError?: string | undefined;
}

export const PATIENT_OFFLINE_DB_NAME = OFFLINE_DB_NAME;
export const LEGACY_PATIENT_OFFLINE_DB_NAME_ALIAS = LEGACY_PATIENT_OFFLINE_DB_NAME;
export const PATIENT_OFFLINE_DB_VERSION = OFFLINE_DB_VERSION;
export const UPCOMING_VISIT_STORE = PATIENT_UPCOMING_VISIT_STORE_NAME;
export const BOOKINGS_QUEUE_STORE = PATIENT_BOOKINGS_QUEUE_STORE_NAME;
export const LEGACY_BOOKINGS_QUEUE_STORE = "offline_booking_queue";

export const LOCAL_STORAGE_UPCOMING_VISIT_KEY = "dente_pwa_cached_upcoming_visit_v1";
export const LOCAL_STORAGE_BOOKING_QUEUE_KEY = "dente_pwa_offline_booking_queue_v1";

let storagePersistRequested = false;

function requestBrowserPersistentStorageOnce(): void {
	if (storagePersistRequested || typeof navigator === "undefined" || !navigator.storage?.persist) {
		return;
	}
	storagePersistRequested = true;
	navigator.storage.persist().catch((err: unknown) => {
		logger.warn("navigator.storage.persist() rejected in patientOfflineStorage", err);
	});
}

function isUpcomingVisitRecord(value: unknown): value is UpcomingVisit {
	if (!value || typeof value !== "object") return false;
	const id = Reflect.get(value, "id");
	const patientId = Reflect.get(value, "patientId");
	const dateIso = Reflect.get(value, "dateIso");
	return typeof id === "string" && typeof patientId === "string" && typeof dateIso === "string";
}

function isOfflineBookingRecord(value: unknown): value is OfflinePatientBookingRequest {
	if (!value || typeof value !== "object") return false;
	const id = Reflect.get(value, "id");
	const patientFullName = Reflect.get(value, "patientFullName");
	const patientPhone = Reflect.get(value, "patientPhone");
	return (
		typeof id === "string" &&
		typeof patientFullName === "string" &&
		typeof patientPhone === "string"
	);
}

function isUnifiedStorageSupported(): boolean {
	return isIndexedDbAvailable();
}

// ─────────────────────────────────────────────────────────────────────────────
// Upcoming Visit Caching (Offline Subway Invariant)
// ─────────────────────────────────────────────────────────────────────────────

export async function cacheUpcomingVisit(visit: UpcomingVisit): Promise<void> {
	requestBrowserPersistentStorageOnce();
	const enrichedVisit: UpcomingVisit = {
		...visit,
		cachedAtIso: new Date().toISOString(),
	};

	try {
		if (isUnifiedStorageSupported()) {
			await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(UPCOMING_VISIT_STORE)) return;
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(UPCOMING_VISIT_STORE, "readwrite");
					const store = tx.objectStore(UPCOMING_VISIT_STORE);
					const req = store.put(enrichedVisit);
					req.onsuccess = () => resolve();
					req.onerror = () => reject(req.error);
				});
			});
		}
	} catch (err) {
		logger.warn("Local store cacheUpcomingVisit fallback to localStorage", err);
	}

	// Always update localStorage as immediate synchronous fallback
	try {
		safeLocalStorageSetItem(LOCAL_STORAGE_UPCOMING_VISIT_KEY, JSON.stringify(enrichedVisit));
	} catch (err) {
		logger.warn("localStorage cacheUpcomingVisit fallback error", err);
	}
}

export async function getCachedUpcomingVisit(): Promise<UpcomingVisit | null> {
	// Try unified local store first
	try {
		if (isUnifiedStorageSupported()) {
			const result = await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(UPCOMING_VISIT_STORE)) return null;
				return new Promise<UpcomingVisit | null>((resolve, reject) => {
					const tx = db.transaction(UPCOMING_VISIT_STORE, "readonly");
					const store = tx.objectStore(UPCOMING_VISIT_STORE);
					const req = store.getAll();
					req.onsuccess = () => {
						const raw: unknown = req.result;
						if (Array.isArray(raw)) {
							const valid = raw.find(isUpcomingVisitRecord);
							resolve(valid ?? null);
						} else {
							resolve(null);
						}
					};
					req.onerror = () => reject(req.error);
				});
			});

			if (result) return result;
		}
	} catch (err) {
		logger.warn("Local store getCachedUpcomingVisit error, checking localStorage", err);
	}

	// Fallback to localStorage
	try {
		const raw = safeLocalStorageGetItem(LOCAL_STORAGE_UPCOMING_VISIT_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			if (isUpcomingVisitRecord(parsed)) {
				return parsed;
			}
		}
	} catch (err) {
		logger.warn("localStorage getCachedUpcomingVisit parse error", err);
	}

	return null;
}

export async function clearCachedUpcomingVisit(): Promise<void> {
	try {
		if (isUnifiedStorageSupported()) {
			await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(UPCOMING_VISIT_STORE)) return;
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(UPCOMING_VISIT_STORE, "readwrite");
					const store = tx.objectStore(UPCOMING_VISIT_STORE);
					const req = store.clear();
					req.onsuccess = () => resolve();
					req.onerror = () => reject(req.error);
				});
			});
		}
	} catch (err) {
		logger.warn("Local store clearCachedUpcomingVisit error", err);
	}

	try {
		safeLocalStorageRemoveItem(LOCAL_STORAGE_UPCOMING_VISIT_KEY);
	} catch (err) {
		logger.warn("localStorage clearCachedUpcomingVisit error", err);
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// Offline Booking Queue (Background Sync)
// ─────────────────────────────────────────────────────────────────────────────

let offlineBookingSeq = 0;

export async function enqueueOfflinePatientBooking(
	bookingInput: Omit<OfflinePatientBookingRequest, "id" | "createdAtIso" | "status" | "retryCount"> & { id?: string; createdAtIso?: string },
): Promise<OfflinePatientBookingRequest> {
	requestBrowserPersistentStorageOnce();
	const booking: OfflinePatientBookingRequest = {
		...bookingInput,
		id: bookingInput.id || `offline-book-${Date.now()}-${++offlineBookingSeq}`,
		createdAtIso: bookingInput.createdAtIso || new Date().toISOString(),
		status: "queued",
		retryCount: 0,
	};

	try {
		if (isUnifiedStorageSupported()) {
			await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(BOOKINGS_QUEUE_STORE)) return;
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(BOOKINGS_QUEUE_STORE, "readwrite");
					const store = tx.objectStore(BOOKINGS_QUEUE_STORE);
					const req = store.put(booking);
					req.onsuccess = () => resolve();
					req.onerror = () => reject(req.error);
				});
			});
		}
	} catch (err) {
		logger.warn("Local store enqueueOfflinePatientBooking error, using localStorage fallback", err);
	}

	// Always sync to localStorage
	try {
		const raw = safeLocalStorageGetItem(LOCAL_STORAGE_BOOKING_QUEUE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : [];
		const queue: OfflinePatientBookingRequest[] = Array.isArray(parsed)
			? parsed.filter(isOfflineBookingRecord)
			: [];
		queue.push(booking);
		safeLocalStorageSetItem(LOCAL_STORAGE_BOOKING_QUEUE_KEY, JSON.stringify(queue));
	} catch (err) {
		logger.warn("localStorage enqueueOfflinePatientBooking error", err);
	}

	// Request Background Sync if Service Worker SyncManager is available
	requestServiceWorkerBackgroundSync();

	return booking;
}

export async function getQueuedOfflinePatientBookings(): Promise<OfflinePatientBookingRequest[]> {
	try {
		if (isUnifiedStorageSupported()) {
			const result = await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(BOOKINGS_QUEUE_STORE)) return [];
				return new Promise<OfflinePatientBookingRequest[]>((resolve, reject) => {
					const tx = db.transaction(BOOKINGS_QUEUE_STORE, "readonly");
					const store = tx.objectStore(BOOKINGS_QUEUE_STORE);
					const req = store.getAll();
					req.onsuccess = () => {
						const raw: unknown = req.result;
						resolve(Array.isArray(raw) ? raw.filter(isOfflineBookingRecord) : []);
					};
					req.onerror = () => reject(req.error);
				});
			});

			if (result.length > 0) return result;
		}
	} catch (err) {
		logger.warn("Local store getQueuedOfflinePatientBookings error, checking localStorage", err);
	}

	// Fallback to localStorage
	try {
		const raw = safeLocalStorageGetItem(LOCAL_STORAGE_BOOKING_QUEUE_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				return parsed.filter(isOfflineBookingRecord);
			}
		}
	} catch (err) {
		logger.warn("localStorage getQueuedOfflinePatientBookings parse error", err);
	}

	return [];
}

/**
 * Exports cached upcoming visit + queued offline patient bookings to a portable JSON backup
 * (protects against iOS Safari 7-day ITP cache eviction).
 */
export async function exportPatientOfflineBackupJson(): Promise<string> {
	const [upcomingVisit, queuedBookings] = await Promise.all([
		getCachedUpcomingVisit(),
		getQueuedOfflinePatientBookings(),
	]);
	return JSON.stringify(
		{
			exportedAtIso: new Date().toISOString(),
			upcomingVisit,
			queuedBookings,
		},
		null,
		2,
	);
}

export async function removeQueuedOfflinePatientBooking(id: string): Promise<void> {
	try {
		if (isUnifiedStorageSupported()) {
			await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(BOOKINGS_QUEUE_STORE)) return;
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(BOOKINGS_QUEUE_STORE, "readwrite");
					const store = tx.objectStore(BOOKINGS_QUEUE_STORE);
					const req = store.delete(id);
					req.onsuccess = () => resolve();
					req.onerror = () => reject(req.error);
				});
			});
		}
	} catch (err) {
		logger.warn("Local store removeQueuedOfflinePatientBooking error", err);
	}

	try {
		const raw = safeLocalStorageGetItem(LOCAL_STORAGE_BOOKING_QUEUE_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			const queue = Array.isArray(parsed) ? parsed.filter(isOfflineBookingRecord) : [];
			const filtered = queue.filter((item) => item.id !== id);
			safeLocalStorageSetItem(LOCAL_STORAGE_BOOKING_QUEUE_KEY, JSON.stringify(filtered));
		}
	} catch (err) {
		logger.warn("localStorage removeQueuedOfflinePatientBooking error", err);
	}
}

/**
 * Strictly parses an offline booking time string ("HH:MM") with valid range checks (00..23, 00..59).
 * Preserves midnight ("00:30" -> { hours: 0, minutes: 30 }) and returns `null` for corrupted inputs.
 */
export function parseOfflineBookingTime(
	timeRu: string | null | undefined,
): { readonly hours: number; readonly minutes: number } | null {
	if (typeof timeRu !== "string") return null;
	const match = /^(\d{1,2}):(\d{2})$/.exec(timeRu.trim());
	if (!match || match[1] === undefined || match[2] === undefined) return null;
	const hours = parseStrictInteger(match[1], 10);
	const minutes = parseStrictInteger(match[2], 10);
	if (hours === null || minutes === null || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
		return null;
	}
	return { hours, minutes };
}

/**
 * Dispatches all queued offline patient bookings when network connectivity is restored
 */
export async function flushOfflinePatientBookings(
	syncFn?: (booking: OfflinePatientBookingRequest) => Promise<boolean>,
): Promise<{ successCount: number; failedCount: number }> {
	const queue = await getQueuedOfflinePatientBookings();
	if (queue.length === 0) return { successCount: 0, failedCount: 0 };

	let successCount = 0;
	let failedCount = 0;

	for (const booking of queue) {
		let isSuccess = false;

		if (syncFn) {
			try {
				isSuccess = await syncFn(booking);
			} catch (err) {
				logger.warn(`Failed to dispatch offline booking ${booking.id}`, err);
				isSuccess = false;
			}
		} else {
			// Real API fetch attempt: send directly to canonical /api/public/booking/:orgId/book
			try {
				const parsedTime = parseOfflineBookingTime(booking.timeRu);
				if (!parsedTime) {
					logger.warn(`[patientOfflineStorage] Invalid timeRu in offline booking ${booking.id}`, {
						timeRu: booking.timeRu,
					});
					failedCount++;
					continue;
				}
				const { hours, minutes } = parsedTime;
				const dateParts = booking.dateIso ? booking.dateIso.split("-").map(Number) : [];
				let startDt: Date;
				if (dateParts.length === 3 && dateParts[0] && dateParts[1] && dateParts[2]) {
					startDt = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], hours, minutes, 0);
				} else {
					startDt = new Date();
				}
				const endDt = new Date(startDt.getTime() + 30 * 60_000);

				const canonicalPayload = {
					doctorId: booking.doctorId,
					patientId: booking.patientId || undefined,
					startsAt: startDt.toISOString(),
					endsAt: endDt.toISOString(),
					patientName: booking.patientFullName.trim(),
					patientPhone: booking.patientPhone.trim(),
					comment: booking.patientComment?.trim() || undefined,
				};

				const bookingOrgId = booking.branchId || "default";
				const response = await fetch(
					`/api/public/booking/${encodeURIComponent(bookingOrgId)}/book`,
					{
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(canonicalPayload),
					},
				);

				isSuccess = response.ok;
			} catch (err) {
				logger.warn(`Network error dispatching booking ${booking.id}`, err);
				isSuccess = false;
			}
		}

		if (isSuccess) {
			await removeQueuedOfflinePatientBooking(booking.id);
			successCount++;
		} else {
			failedCount++;
		}
	}

	if (successCount > 0) {
		showToast("Заявка синхронизирована", "success");
	}

	return { successCount, failedCount };
}

export const syncOfflineBookingsWithServer = flushOfflinePatientBookings;

interface SyncManagerLike {
	register(tag: string): Promise<void>;
}

function getRegistrationSyncManager(reg: ServiceWorkerRegistration): SyncManagerLike | null {
	if (!("sync" in reg)) return null;
	const candidate = reg.sync;
	if (candidate && typeof candidate === "object" && "register" in candidate && typeof candidate.register === "function") {
		return candidate as SyncManagerLike;
	}
	return null;
}

function requestServiceWorkerBackgroundSync(): void {
	if (
		typeof window !== "undefined" &&
		"serviceWorker" in navigator &&
		"SyncManager" in window
	) {
		navigator.serviceWorker.ready
			.then((reg) => getRegistrationSyncManager(reg)?.register("dente-offline-sync"))
			.catch((err: unknown) => {
				logger.warn("Background sync registration unsupported or denied", err);
			});
	}
}

// ─────────────────────────────────────────────────────────────────────────────
// React Hook for Patient Offline Status & Synchronization
// ─────────────────────────────────────────────────────────────────────────────

export interface UseOfflinePatientSyncResult {
	isOnline: boolean;
	queuedBookingsCount: number;
	isSyncing: boolean;
	flushNow: () => Promise<void>;
}

export function useOfflinePatientSync(
	onSyncCompleted?: (successCount: number) => void,
): UseOfflinePatientSyncResult {
	const [isOnline, setIsOnline] = useState<boolean>(() =>
		typeof navigator !== "undefined" ? navigator.onLine : true,
	);
	const [queuedCount, setQueuedCount] = useState<number>(0);
	const [isSyncing, setIsSyncing] = useState<boolean>(false);

	const isSyncingRef = useRef(false);
	isSyncingRef.current = isSyncing;

	const onSyncCompletedRef = useRef(onSyncCompleted);
	onSyncCompletedRef.current = onSyncCompleted;

	const refreshQueueCount = useCallback(async () => {
		try {
			const queue = await getQueuedOfflinePatientBookings();
			setQueuedCount(queue.length);
		} catch (err) {
			logger.warn("refreshQueueCount failed", err);
			setQueuedCount(0);
		}
	}, []);

	const triggerFlush = useCallback(async () => {
		if (isSyncingRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) return;
		isSyncingRef.current = true;
		setIsSyncing(true);
		try {
			const { successCount } = await flushOfflinePatientBookings();
			await refreshQueueCount();
			if (successCount > 0 && onSyncCompletedRef.current) {
				onSyncCompletedRef.current(successCount);
			}
		} finally {
			isSyncingRef.current = false;
			setIsSyncing(false);
		}
	}, [refreshQueueCount]);

	useEffect(() => {
		void refreshQueueCount();

		const handleOnline = () => {
			setIsOnline(true);
			void triggerFlush();
		};

		const handleOffline = () => {
			setIsOnline(false);
		};

		const handleSwMessage = (event: MessageEvent) => {
			if (event.data?.type === "DENTE_BACKGROUND_SYNC_TRIGGER") {
				void triggerFlush();
			}
		};

		window.addEventListener("online", handleOnline);
		window.addEventListener("offline", handleOffline);
		if ("serviceWorker" in navigator) {
			navigator.serviceWorker.addEventListener("message", handleSwMessage);
		}

		return () => {
			window.removeEventListener("online", handleOnline);
			window.removeEventListener("offline", handleOffline);
			if ("serviceWorker" in navigator) {
				navigator.serviceWorker.removeEventListener("message", handleSwMessage);
			}
		};
	}, [refreshQueueCount, triggerFlush]);

	return {
		isOnline,
		queuedBookingsCount: queuedCount,
		isSyncing,
		flushNow: triggerFlush,
	};
}
