/**
 * SSOT-очистка клинических и финансовых ключей localStorage при выходе (logout),
 * смене врача по PIN и смене филиала (ROT-041 / 152-ФЗ).
 *
 * Гарантирует удаление всех пациентских/клинических/финансовых ключей `dente_*` / `dental_*`,
 * сохраняя строго разрешённые настройки устройства (SAFE_DEVICE_UI_PREF_KEYS),
 * системные флаги миграции IndexedDB и ключи жизненного цикла сессии, которыми
 * управляют вызывающие барьеры (`dente_staff_token`, `dente_clinic_token`, припаркованные
 * по `ownerStaffId` черновики `dente_offline_draft_v1:*`, очередь `dente_offline_mutations_v1`).
 */

import { ORG_IDENTITY_STORAGE_KEYS } from "../offlineOrgScopeConstants.js";
import {
	getUnderlyingLocalStorage,
	getUnderlyingSessionStorage,
	logStorageFallback,
	removeIdbStorageFallback,
} from "./memoryFallbackStore.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_INACTIVITY_TIMEOUT_KEY,
	DENTE_STAFF_TOKEN_KEY,
	PATIENT_TOKEN_KEY,
	storageState,
} from "./types.js";

/** Безопасные настройки устройства/UI и системные флаги, переживающие logout, PIN-свитч и смену филиала. */
export const SAFE_DEVICE_UI_PREF_KEYS: ReadonlySet<string> = new Set([
	"dente_theme_mode",
	"dente_theme_mode_prev",
	"dente_a11y_mode",
	"dente_a11y_font_size",
	"dente_theme",
	"dental_schedule_density_mode",
	"dente_odontogram_3d_display_prefs_v1",
	"dente_odontogram_palette_preset_v1",
	"dente_odontogram_custom_stamps_v1",
	"dente_preferred_camera_device_id",
	"dente_portal_token",
	"dente_clinic_outbox_v1_unified_migrated_v6",
	"dente_offline_autonomy_mode",
	DENTE_INACTIVITY_TIMEOUT_KEY,
]);

/** Префиксы безопасных настроек устройства, sync-курсоров и флагов миграции IDB. */
export const SAFE_DEVICE_UI_PREF_PREFIXES: readonly string[] = [
	"dente_portal_push_banner_dismissed:",
	"dente_clinic_outbox_v1_unified_migrated",
	"dente_sync_cursor",
	"sync_cursor",
];

/**
 * Ключи жизненного цикла auth/org/offline, которыми управляют явно вызывающие барьеры:
 * - при PIN-свитче новый `dente_staff_token` и `dente_cached_active_staff_user` записываются ДО сброса;
 * - при смене филиала пользователь остаётся в сессии;
 * - при полном logout их чистят `clearCachedAuthTokens()` и `clearOfflineClinicCaches()`.
 */
export const SESSION_LIFECYCLE_PRESERVED_KEYS: ReadonlySet<string> = new Set([
	DENTE_STAFF_TOKEN_KEY,
	DENTE_CLINIC_TOKEN_KEY,
	PATIENT_TOKEN_KEY,
	...ORG_IDENTITY_STORAGE_KEYS,
	"dente_cached_active_staff_user",
	"dente_cached_clinic_profile",
	"dente_cached_staff_list",
	"dental-crm:active-user:v1",
	"dente_offline_mutations_v1",
]);

/**
 * Префиксы изолированных по ownerStaffId черновиков (parkDirtyVisitDraftForStaff)
 * в аварийном localStorage-зеркале IDB.
 */
export const SESSION_LIFECYCLE_PRESERVED_PREFIXES: readonly string[] = [
	"dente_offline_draft_v1:",
];

const SESSION_STORAGE_CLINIC_DRAFT_KEYS: readonly string[] = [
	"dente_chairside_ortho_order_draft",
];

function isClinicScopedSessionStorageKey(key: string): boolean {
	if (!key) return false;
	return SESSION_STORAGE_CLINIC_DRAFT_KEYS.some(
		(base) => key === base || key.startsWith(`${base}:`),
	);
}

export function isSafeDeviceUiPrefKey(key: string): boolean {
	if (SAFE_DEVICE_UI_PREF_KEYS.has(key)) return true;
	return SAFE_DEVICE_UI_PREF_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function isClinicScopedLocalStorageKey(key: string): boolean {
	if (!key) return false;
	const isDenteDomainKey =
		key.startsWith("dente_") ||
		key.startsWith("dental_") ||
		key.startsWith("dental-crm:");
	if (!isDenteDomainKey) return false;
	if (isSafeDeviceUiPrefKey(key)) return false;
	if (SESSION_LIFECYCLE_PRESERVED_KEYS.has(key)) return false;
	if (SESSION_LIFECYCLE_PRESERVED_PREFIXES.some((prefix) => key.startsWith(prefix))) {
		return false;
	}
	return true;
}

export interface ClearClinicScopedStorageOptions {
	readonly sessionStorage?: Storage | null | undefined;
}

/**
 * Удаляет все клинические, пациентские и финансовые `dente_*` / `dental_*` ключи,
 * включая не-сброшенные отложенные записи в `storageState.pendingDiskWrites` (защита от
 * возврата ПДн на диск спустя 400 мс после logout/смены врача).
 */
export function clearClinicScopedLocalStorage(
	storage?: Storage | null,
	options?: ClearClinicScopedStorageOptions,
): number {
	const usesExplicitStorage = storage !== undefined;
	const underlyingLocal = getUnderlyingLocalStorage();
	const targetStorage = usesExplicitStorage ? storage : underlyingLocal;
	const syncMemoryCache = !usesExplicitStorage || targetStorage === underlyingLocal;

	const keysToRemove = new Set<string>();

	if (targetStorage) {
		try {
			const len = targetStorage.length;
			for (let i = 0; i < len; i++) {
				const key = targetStorage.key(i);
				if (key && isClinicScopedLocalStorageKey(key)) {
					keysToRemove.add(key);
				}
			}
		} catch (err) {
			logStorageFallback("clearClinicScopedLocalStorage:scan", err);
		}
	}

	if (syncMemoryCache) {
		for (const key of storageState.inMemoryStorageCache.keys()) {
			if (isClinicScopedLocalStorageKey(key)) {
				keysToRemove.add(key);
			}
		}
		for (const key of storageState.pendingDiskWrites.keys()) {
			if (isClinicScopedLocalStorageKey(key)) {
				keysToRemove.add(key);
			}
		}
	}

	let removedCount = 0;
	for (const key of keysToRemove) {
		if (targetStorage) {
			try {
				targetStorage.removeItem(key);
				removedCount += 1;
			} catch (err) {
				logStorageFallback("clearClinicScopedLocalStorage:remove", err);
			}
		}
		if (syncMemoryCache) {
			storageState.inMemoryStorageCache.set(key, null);
			storageState.pendingDiskWrites.delete(key);
			void removeIdbStorageFallback(key);
			if (!targetStorage) {
				removedCount += 1;
			}
		}
	}

	const underlyingSession = getUnderlyingSessionStorage();
	const targetSession =
		options && "sessionStorage" in options
			? options.sessionStorage
			: usesExplicitStorage
				? null
				: underlyingSession;
	const syncSessionMemoryCache = !usesExplicitStorage || targetSession === underlyingSession;
	if (targetSession) {
		const sessionKeysToRemove = new Set<string>();
		try {
			const len = targetSession.length;
			for (let i = 0; i < len; i++) {
				const key = targetSession.key(i);
				if (key && isClinicScopedSessionStorageKey(key)) {
					sessionKeysToRemove.add(key);
				}
			}
		} catch (err) {
			logStorageFallback("clearClinicScopedLocalStorage:sessionScan", err);
		}
		if (syncSessionMemoryCache) {
			for (const key of storageState.inMemorySessionStorageCache.keys()) {
				if (isClinicScopedSessionStorageKey(key)) {
					sessionKeysToRemove.add(key);
				}
			}
			for (const key of storageState.pendingSessionDiskWrites.keys()) {
				if (isClinicScopedSessionStorageKey(key)) {
					sessionKeysToRemove.add(key);
				}
			}
		}
		for (const sessionKey of sessionKeysToRemove) {
			try {
				targetSession.removeItem(sessionKey);
				removedCount += 1;
			} catch (err) {
				logStorageFallback("clearClinicScopedLocalStorage:sessionRemove", err);
			}
			if (syncSessionMemoryCache) {
				storageState.inMemorySessionStorageCache.set(sessionKey, null);
				storageState.pendingSessionDiskWrites.delete(sessionKey);
			}
		}
	}

	return removedCount;
}
