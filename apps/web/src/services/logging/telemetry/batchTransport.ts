/**
 * DENTE CRM — Telemetry Backend Transport & Persistence Layer
 *
 * Отвечает за:
 * 1. Сетевую пакетную передачу в /api/audit/events/batch (HTTP POST) с Correlation-ID.
 * 2. Beacon fallback при выгрузке страницы.
 * 3. Локальное хранение (localStorage + IndexedDB backup).
 * 4. P2P трансляцию по локальной сети клиники (LAN P2P).
 * 5. Регистрацию системного логгер-моста.
 */

import {
	CORRELATION_ID_HEADER,
	generateCorrelationId,
	type StaffActionAuditEntry,
} from "@dental/shared/logging";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders.js";
import {
	LEGACY_OFFLINE_STAFF_AUDIT_KEY,
	LOCAL_STORAGE_STAFF_EVENTS_KEY,
	MAX_OFFLINE_STAFF_EVENTS,
	STAFF_AUDIT_IDB_STORE,
	telemetryLoggerBridgeState,
	type TelemetryLoggerBridge,
} from "./types.js";

export type TelemetryLanBroadcaster = (entry: StaffActionAuditEntry) => void | Promise<void>;

let registeredLanBroadcaster: TelemetryLanBroadcaster | null = null;
let lanBroadcastEnabled = true;

export function registerTelemetryLoggerBridge(bridge: TelemetryLoggerBridge | null): void {
	telemetryLoggerBridgeState.current = bridge;
}

export function registerTelemetryLanBroadcaster(broadcaster: TelemetryLanBroadcaster | null): void {
	registeredLanBroadcaster = broadcaster;
}

export function setTelemetryLanBroadcastEnabled(enabled: boolean): void {
	lanBroadcastEnabled = enabled;
}

export function getActiveLoggerBridge(): TelemetryLoggerBridge | null {
	return telemetryLoggerBridgeState.current;
}

/**
 * Загрузка сохраненных событий аудита из localStorage с миграцией legacy-ключа
 */
export function loadStaffEventsFromStorage(): StaffActionAuditEntry[] {
	const storage =
		typeof window !== "undefined" && window.localStorage
			? window.localStorage
			: typeof localStorage !== "undefined"
				? localStorage
				: null;
	if (!storage) return [];
	try {
		const saved = storage.getItem(LOCAL_STORAGE_STAFF_EVENTS_KEY);
		if (saved) {
			const parsed = JSON.parse(saved);
			if (Array.isArray(parsed)) {
				return parsed.slice(-MAX_OFFLINE_STAFF_EVENTS);
			}
		} else {
			// Fallback: миграция из legacy-ключа
			const legacySaved = storage.getItem(LEGACY_OFFLINE_STAFF_AUDIT_KEY);
			if (legacySaved) {
				const parsed = JSON.parse(legacySaved);
				if (Array.isArray(parsed) && parsed.length > 0) {
					const events = parsed.slice(-MAX_OFFLINE_STAFF_EVENTS);
					saveStaffEventsToStorage(events);
					return events;
				}
			}
		}
	} catch (err: unknown) {
		telemetryLoggerBridgeState.current?.warn("Failed to load staff events from localStorage", { err });
		return [];
	}
	return [];
}

/**
 * Сохранение очереди событий в localStorage и IndexedDB
 */
export function saveStaffEventsToStorage(events: StaffActionAuditEntry[]): void {
	const storage =
		typeof window !== "undefined" && window.localStorage
			? window.localStorage
			: typeof localStorage !== "undefined"
				? localStorage
				: null;
	if (!storage) return;
	try {
		const serialized = JSON.stringify(events);
		storage.setItem(LOCAL_STORAGE_STAFF_EVENTS_KEY, serialized);
		// Зеркалируем в legacy-ключ для 100% совместимости
		storage.setItem(LEGACY_OFFLINE_STAFF_AUDIT_KEY, serialized);
	} catch (err) {
		telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] LocalStorage quota exceeded", err);
	}
	backupStaffEventsToIndexedDb(events);
}

/**
 * Удаление сохраненных событий из хранилища
 */
export function clearStaffEventsFromStorage(): void {
	const storage =
		typeof window !== "undefined" && window.localStorage
			? window.localStorage
			: typeof localStorage !== "undefined"
				? localStorage
				: null;
	if (storage) {
		try {
			storage.removeItem(LOCAL_STORAGE_STAFF_EVENTS_KEY);
			storage.removeItem(LEGACY_OFFLINE_STAFF_AUDIT_KEY);
		} catch (err) {
			telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] Failed to clear storage keys", err);
		}
	}
}

/**
 * Асинхронный бэкап в IndexedDB для предотвращения потери данных при сбросе кэша
 */
export function backupStaffEventsToIndexedDb(events: StaffActionAuditEntry[]): void {
	if (typeof window === "undefined" || events.length === 0) return;
	void import("../../offline/storage/idbDatabase.js")
		.then(({ openOfflineOutboxDb }) => openOfflineOutboxDb())
		.then((idb) => {
			try {
				if (!idb.objectStoreNames.contains(STAFF_AUDIT_IDB_STORE)) return;
				const tx = idb.transaction(STAFF_AUDIT_IDB_STORE, "readwrite");
				const store = tx.objectStore(STAFF_AUDIT_IDB_STORE);
				for (const item of events) {
					store.put(item);
				}
			} catch (err) {
				telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] IDB write failed", err);
			}
		})
		.catch((err) => {
			telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] IDB open failed", err);
		});
}

const AUDIT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidAuditUuid(value: unknown): value is string {
	return typeof value === "string" && AUDIT_UUID_RE.test(value.trim());
}

/**
 * Приводит событие аудита к строгому контракту сервера POST /api/audit/events/batch:
 * - Не отправляет пустой/невалидный organizationId (сервер всегда подставляет tenant из токена).
 * - Нормализует id/patientId/actorUserId к валидному UUID или null/omitted.
 */
export function serializeAuditEventForServer(entry: StaffActionAuditEntry): Record<string, unknown> {
	const entityType = typeof entry.entityType === "string" ? entry.entityType.trim().slice(0, 100) : "";
	const entityId = typeof entry.entityId === "string" ? entry.entityId.trim().slice(0, 255) : "";
	const sanitized: Record<string, unknown> = {
		actionType: entry.actionType,
		entityType: entityType || "unknown",
		entityId: entityId || "unknown",
		details: entry.details && typeof entry.details === "object" && !Array.isArray(entry.details)
			? entry.details
			: {},
	};

	if (isValidAuditUuid(entry.id)) {
		sanitized.id = entry.id.trim();
	}
	if (isValidAuditUuid(entry.organizationId)) {
		sanitized.organizationId = entry.organizationId.trim();
	}
	sanitized.actorUserId = isValidAuditUuid(entry.actorUserId) ? entry.actorUserId.trim() : null;
	sanitized.patientId = isValidAuditUuid(entry.patientId) ? entry.patientId.trim() : null;
	if (entry.actorRole !== undefined) sanitized.actorRole = entry.actorRole;
	if (entry.actorName !== undefined) sanitized.actorName = entry.actorName;
	if (entry.reason !== undefined) {
		sanitized.reason = typeof entry.reason === "string" ? entry.reason.slice(0, 1000) : entry.reason;
	}
	if (typeof entry.clientTimestamp === "string" && !Number.isNaN(Date.parse(entry.clientTimestamp))) {
		sanitized.clientTimestamp = entry.clientTimestamp;
	}
	if (entry.ipAddress !== undefined) sanitized.ipAddress = entry.ipAddress;
	if (entry.userAgent !== undefined) sanitized.userAgent = entry.userAgent;

	return sanitized;
}

/**
 * Пакетная отправка событий телеметрии на сервер
 */
export async function sendTelemetryBatch(
	events: StaffActionAuditEntry[],
	fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
	if (events.length === 0) return false;
	if (typeof navigator !== "undefined" && !navigator.onLine) {
		return false;
	}

	try {
		const correlationId = generateCorrelationId("staff_audit");
		const payloadEvents = events.map(serializeAuditEventForServer);
		const response = await fetchImpl("/api/audit/events/batch", {
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				[CORRELATION_ID_HEADER]: correlationId,
				"Idempotency-Key": generateUuidV7(),
			}),
			credentials: "include",
			body: JSON.stringify({ events: payloadEvents }),
		});

		if (response.ok) {
			return true;
		}

		let errorSnippet = "";
		try {
			errorSnippet = (await response.text()).slice(0, 240);
		} catch (readErr: unknown) {
			telemetryLoggerBridgeState.current?.warn(
				"[StaffTelemetry] Не удалось прочитать тело ответа ошибки аудита",
				readErr,
			);
		}
		if (telemetryLoggerBridgeState.current) {
			telemetryLoggerBridgeState.current.warn(
				`[StaffTelemetry] Не удалось отправить аудит-события: статус ${response.status}${errorSnippet ? ` (${errorSnippet})` : ""}`,
			);
		}
		return false;
	} catch (err) {
		// Сетевой сбой: оставляем события в очереди для следующей попытки
		if (telemetryLoggerBridgeState.current) {
			telemetryLoggerBridgeState.current.warn(
				"[StaffTelemetry] Ошибка сети при отправке телеметрии персонала",
				err,
			);
		}
		return false;
	}
}

/**
 * Fallback-отправка через fetch keepalive (с Idempotency-Key и Correlation-ID) при закрытии вкладки
 */
export function sendTelemetryBeaconFallback(
	events: StaffActionAuditEntry[],
	fetchImpl: typeof fetch | undefined = typeof fetch === "function" ? fetch : undefined,
): boolean {
	if (typeof fetchImpl !== "function" || events.length === 0) {
		return false;
	}
	try {
		const correlationId = generateCorrelationId("staff_audit");
		const payload = JSON.stringify({ events: events.map(serializeAuditEventForServer) });
		void (async () => {
			try {
				const res = await fetchImpl("/api/audit/events/batch", {
					method: "POST",
					keepalive: true,
					credentials: "include",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						[CORRELATION_ID_HEADER]: correlationId,
						"Idempotency-Key": generateUuidV7(),
					}),
					body: payload,
				});
				if (!res.ok) {
					telemetryLoggerBridgeState.current?.warn(
						"[StaffTelemetry] Keepalive dispatch returned HTTP error",
						res.status,
					);
				}
			} catch (err) {
				telemetryLoggerBridgeState.current?.warn(
					"[StaffTelemetry] Keepalive dispatch failed during page unload",
					err,
				);
			}
		})();
		return true;
	} catch (err) {
		telemetryLoggerBridgeState.current?.warn(
			"[StaffTelemetry] Unable to schedule keepalive dispatch",
			err,
		);
		return false;
	}
}

export interface BroadcastStaffActionOptions {
	readonly lanBroadcaster?: TelemetryLanBroadcaster | null | undefined;
	readonly disableLanBroadcast?: boolean | undefined;
}

/**
 * Трансляция события по локальной сети клиники (LAN P2P)
 */
export function broadcastStaffActionToLan(
	entry: StaffActionAuditEntry,
	options: BroadcastStaffActionOptions = {},
): void {
	try {
		if (options.disableLanBroadcast || !lanBroadcastEnabled) {
			return;
		}
		const broadcaster = options.lanBroadcaster ?? registeredLanBroadcaster;
		if (broadcaster) {
			Promise.resolve(broadcaster(entry)).catch((err: unknown) => {
				telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] Custom LAN P2P broadcast failed", err);
			});
			return;
		}
		if (typeof window !== "undefined" && typeof window.document?.createElement === "function") {
			import("../../offline/lanP2PDispatcher.js")
				.then(({ lanP2PDispatcher }) => {
					void lanP2PDispatcher.broadcastStaffAction(entry);
				})
				.catch((err) => {
					telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] LAN P2P broadcast failed", err);
				});
		}
	} catch (err) {
		telemetryLoggerBridgeState.current?.warn("[StaffTelemetry] LAN P2P dispatch failed", err);
	}
}
