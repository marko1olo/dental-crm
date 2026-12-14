/**
 * DENTE CRM — Mobile Offline Secure Storage & Thermal Binary Printing (Layer 2)
 *
 * Android Keystore / SessionStorage secure token storage and ESC/POS thermal printing.
 */

import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
	safeSessionStorageGetItem,
	safeSessionStorageSetItem,
	safeSessionStorageRemoveItem,
} from "../../lib/safeLocalStorage";
import { logger } from "../../utils/logger";
import { getMobileNativeApi, isNativePlatform } from "./platform";
import { loadCapacitorPreferences } from "./capacitorPlugins";

const MOBILE_DRAFT_PREFIX = "dente_mobile_draft_";
const MOBILE_DRAFT_INDEX_KEY = "dente_mobile_draft_index_v1";

function parseDraftIndex(raw: string | null): string[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((x): x is string => typeof x === "string" && x.length > 0);
	} catch (err: unknown) {
		logger.warn("[offlineStorageBridge] Corrupted mobile draft index reset", err);
		return [];
	}
}

/**
 * Persists a clinical/photo draft into Capacitor Preferences (native Android APK survives WebView eviction)
 * and mirrors to localStorage fallback so F5 or app backgrounding never drops chairside work.
 */
export async function saveMobileOfflineDraft(
	draftKey: string,
	payload: unknown,
): Promise<{ success: boolean; storage: "capacitor_preferences" | "local_storage"; error?: string | undefined }> {
	const fullKey = `${MOBILE_DRAFT_PREFIX}${draftKey}`;
	const serialized = JSON.stringify({
		draftKey,
		updatedAtIso: new Date().toISOString(),
		payload,
	});

	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				await prefs.set({ key: fullKey, value: serialized });
				const idxRes = await prefs.get({ key: MOBILE_DRAFT_INDEX_KEY });
				const keys = Array.from(new Set([...parseDraftIndex(idxRes.value), draftKey]));
				await prefs.set({ key: MOBILE_DRAFT_INDEX_KEY, value: JSON.stringify(keys) });
				return { success: true, storage: "capacitor_preferences" };
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences draft write failed, falling back to localStorage:", err);
			}
		}
	}

	try {
		safeLocalStorageSetItem(fullKey, serialized, true);
		const keys = Array.from(new Set([...parseDraftIndex(safeLocalStorageGetItem(MOBILE_DRAFT_INDEX_KEY)), draftKey]));
		safeLocalStorageSetItem(MOBILE_DRAFT_INDEX_KEY, JSON.stringify(keys), true);
		return { success: true, storage: "local_storage" };
	} catch (err: unknown) {
		logger.warn("[offlineStorageBridge] localStorage mobile draft write failed:", err);
		return {
			success: false,
			storage: "local_storage",
			error: err instanceof Error ? err.message : "Ошибка сохранения черновика",
		};
	}
}

export async function loadMobileOfflineDraft(
	draftKey: string,
): Promise<{ found: boolean; updatedAtIso?: string | undefined; payload?: unknown }> {
	const fullKey = `${MOBILE_DRAFT_PREFIX}${draftKey}`;
	let raw: string | null = null;

	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				const res = await prefs.get({ key: fullKey });
				raw = res.value;
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences draft read failed:", err);
			}
		}
	}

	if (raw === null) {
		raw = safeLocalStorageGetItem(fullKey);
	}
	if (!raw) return { found: false };

	try {
		const parsed: unknown = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && "payload" in parsed) {
			const record = parsed as { updatedAtIso?: unknown; payload: unknown };
			return {
				found: true,
				updatedAtIso: typeof record.updatedAtIso === "string" ? record.updatedAtIso : undefined,
				payload: record.payload,
			};
		}
		return { found: true, payload: parsed };
	} catch (err: unknown) {
		logger.warn("[offlineStorageBridge] Corrupted mobile offline draft payload:", err);
		return { found: false };
	}
}

export async function removeMobileOfflineDraft(draftKey: string): Promise<void> {
	const fullKey = `${MOBILE_DRAFT_PREFIX}${draftKey}`;
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				await prefs.remove({ key: fullKey });
				const idxRes = await prefs.get({ key: MOBILE_DRAFT_INDEX_KEY });
				const keys = parseDraftIndex(idxRes.value).filter((k) => k !== draftKey);
				await prefs.set({ key: MOBILE_DRAFT_INDEX_KEY, value: JSON.stringify(keys) });
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences draft remove failed:", err);
			}
		}
	}
	safeLocalStorageRemoveItem(fullKey);
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(MOBILE_DRAFT_INDEX_KEY)).filter((k) => k !== draftKey);
	safeLocalStorageSetItem(MOBILE_DRAFT_INDEX_KEY, JSON.stringify(localKeys), true);
}

export async function exportMobileOfflineDraftsJson(): Promise<string> {
	const exported: Record<string, unknown> = {};
	let keys: string[] = [];
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				const idxRes = await prefs.get({ key: MOBILE_DRAFT_INDEX_KEY });
				keys = parseDraftIndex(idxRes.value);
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences index read failed:", err);
			}
		}
	}
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(MOBILE_DRAFT_INDEX_KEY));
	const allKeys = Array.from(new Set([...keys, ...localKeys]));
	for (const key of allKeys) {
		const loaded = await loadMobileOfflineDraft(key);
		if (loaded.found) {
			exported[key] = { updatedAtIso: loaded.updatedAtIso, payload: loaded.payload };
		}
	}
	return JSON.stringify(
		{
			exportedAtIso: new Date().toISOString(),
			draftCount: Object.keys(exported).length,
			drafts: exported,
		},
		null,
		2,
	);
}

/**
 * Secure token storage backed by Android Keystore / Capacitor Preferences in native mobile app,
 * or encrypted session storage fallback in browser environments.
 */
export async function saveSecureToken(
	key: string,
	value: string,
): Promise<{ success: boolean; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.setSecureSecret) {
		return api.setSecureSecret(key, value);
	}
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				await prefs.set({ key: `dente_sec_${key}`, value });
				return { success: true };
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] @capacitor/preferences set failed:", err);
			}
		}
	}
	try {
		safeSessionStorageSetItem(`dente_sec_${key}`, value);
		return { success: true };
	} catch (err: unknown) {
		logger.warn("[offlineStorageBridge] Session storage write failed:", err);
		const msg = err instanceof Error ? err.message : "Session storage unavailable";
		return { success: false, error: msg };
	}
}

/**
 * Retrieves a secure token from native Keystore or session storage fallback.
 */
export async function getSecureToken(
	key: string,
): Promise<{ success: boolean; value?: string | undefined; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.getSecureSecret) {
		return api.getSecureSecret(key);
	}
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				const res = await prefs.get({ key: `dente_sec_${key}` });
				if (res.value !== null) {
					return { success: true, value: res.value };
				}
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] @capacitor/preferences get failed:", err);
			}
		}
	}
	const val = safeSessionStorageGetItem(`dente_sec_${key}`);
	if (val !== null) {
		return { success: true, value: val };
	}
	return { success: true };
}

/**
 * Removes a secure token from native Keystore or session storage.
 */
export async function removeSecureToken(
	key: string,
): Promise<{ success: boolean; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.removeSecureSecret) {
		return api.removeSecureSecret(key);
	}
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				await prefs.remove({ key: `dente_sec_${key}` });
				return { success: true };
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] @capacitor/preferences remove failed:", err);
			}
		}
	}
	safeSessionStorageRemoveItem(`dente_sec_${key}`);
	return { success: true };
}

/**
 * Direct thermal receipt binary printing on Android APK via native bridge
 * or Capacitor Bluetooth LE belt printer (Mandate 8e, 8n).
 */
export async function printMobileThermalBinary(
	bytes: number[] | Uint8Array,
): Promise<{ success: boolean; method: "mobile_native" | "bluetooth_le" | "unsupported"; error?: string }> {
	const byteArray = Array.isArray(bytes) ? bytes : Array.from(bytes);

	// 1. Injected Android Native API bridge
	const api = getMobileNativeApi();
	if (api?.printThermalBinary) {
		try {
			const res = await api.printThermalBinary(byteArray);
			return {
				success: res.success,
				method: "mobile_native",
				...(res.error ? { error: res.error } : {}),
			};
		} catch (err) {
			logger.warn("[offlineStorageBridge] Android native thermal print failed:", err);
			return {
				success: false,
				method: "mobile_native",
				error: err instanceof Error ? err.message : "Ошибка нативной печати Android",
			};
		}
	}

	// 2. Capacitor BluetoothLe Plugin fallback (portable ESC/POS belt printer)
	if (typeof window !== "undefined" && window.Capacitor?.Plugins?.BluetoothLe?.write) {
		try {
			const ble = window.Capacitor.Plugins.BluetoothLe;
			const targetDeviceId = typeof localStorage !== "undefined" ? localStorage.getItem("dente_ble_printer_id") : null;
			if (targetDeviceId && ble.write) {
				const base64 = btoa(String.fromCharCode(...byteArray));
				await ble.write({
					deviceId: targetDeviceId,
					service: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
					characteristic: "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
					value: base64,
				});
				return { success: true, method: "bluetooth_le" };
			}
		} catch (bleErr: unknown) {
			logger.warn("[offlineStorageBridge] Bluetooth LE thermal print failed:", bleErr);
		}
	}

	return {
		success: false,
		method: "unsupported",
		error: "Мобильная печать недоступна: нативный мост не обнаружен",
	};
}
