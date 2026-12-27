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
import { buildOrgScopedStorageKey } from "../../lib/orgScope";
import { logger } from "../../utils/logger";
import { getMobileNativeApi, isNativePlatform } from "./platform";
import { loadCapacitorPreferences, loadDenteSecureStorage } from "./capacitorPlugins";
import {
	deleteSecureToken,
	readSecureToken,
	writeSecureToken,
	type SecureTokenStorageDeps,
	type SecureTokenStore,
} from "./secureTokenStorageCore";

const SECURE_TOKEN_KEY_PREFIX = "dente_sec_";

const MOBILE_DRAFT_PREFIX = "dente_mobile_draft_";
const MOBILE_DRAFT_INDEX_KEY = "dente_mobile_draft_index_v1";

function resolveMobileDraftStorageKey(draftKey: string, explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(`${MOBILE_DRAFT_PREFIX}${draftKey}`, explicitOrgId);
}

function resolveMobileDraftIndexKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(MOBILE_DRAFT_INDEX_KEY, explicitOrgId);
}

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
	explicitOrgId?: string | null,
): Promise<{ success: boolean; storage: "capacitor_preferences" | "local_storage"; error?: string | undefined }> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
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
				const idxRes = await prefs.get({ key: indexKey });
				const keys = Array.from(new Set([...parseDraftIndex(idxRes.value), draftKey]));
				await prefs.set({ key: indexKey, value: JSON.stringify(keys) });
				return { success: true, storage: "capacitor_preferences" };
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences draft write failed, falling back to localStorage:", err);
			}
		}
	}

	try {
		safeLocalStorageSetItem(fullKey, serialized, true);
		const keys = Array.from(new Set([...parseDraftIndex(safeLocalStorageGetItem(indexKey)), draftKey]));
		safeLocalStorageSetItem(indexKey, JSON.stringify(keys), true);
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
	explicitOrgId?: string | null,
): Promise<{ found: boolean; updatedAtIso?: string | undefined; payload?: unknown }> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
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

export async function removeMobileOfflineDraft(
	draftKey: string,
	explicitOrgId?: string | null,
): Promise<void> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				await prefs.remove({ key: fullKey });
				const idxRes = await prefs.get({ key: indexKey });
				const keys = parseDraftIndex(idxRes.value).filter((k) => k !== draftKey);
				await prefs.set({ key: indexKey, value: JSON.stringify(keys) });
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences draft remove failed:", err);
			}
		}
	}
	safeLocalStorageRemoveItem(fullKey);
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(indexKey)).filter((k) => k !== draftKey);
	safeLocalStorageSetItem(indexKey, JSON.stringify(localKeys), true);
}

/**
 * 152-FZ logout cleanup: wipes all org-scoped and legacy mobile drafts (`dente_mobile_draft_*`)
 * and draft indexes from Capacitor Preferences and localStorage on shared clinic tablets.
 */
export async function clearMobileOfflineDrafts(explicitOrgId?: string | null): Promise<number> {
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	let nativeKeys: string[] = [];
	const prefs = isNativePlatform() ? await loadCapacitorPreferences() : null;
	if (prefs) {
		try {
			const idxRes = await prefs.get({ key: indexKey });
			nativeKeys = parseDraftIndex(idxRes.value);
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to read native mobile draft index on logout:", err);
		}
	}
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(indexKey));
	const allKeys = Array.from(new Set([...nativeKeys, ...localKeys]));

	if (prefs) {
		for (const key of allKeys) {
			try {
				await prefs.remove({ key: resolveMobileDraftStorageKey(key, explicitOrgId) });
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Failed to remove native mobile draft on logout:", err);
			}
		}
		try {
			await prefs.remove({ key: indexKey });
			await prefs.remove({ key: MOBILE_DRAFT_INDEX_KEY });
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to remove native mobile draft index on logout:", err);
		}
	}

	for (const key of allKeys) {
		safeLocalStorageRemoveItem(resolveMobileDraftStorageKey(key, explicitOrgId));
	}
	let extraRemoved = 0;
	if (typeof localStorage !== "undefined") {
		try {
			const extraKeys: string[] = [];
			for (let i = 0; i < localStorage.length; i += 1) {
				const k = localStorage.key(i);
				if (
					k &&
					(k.startsWith(MOBILE_DRAFT_PREFIX) ||
						k === MOBILE_DRAFT_INDEX_KEY ||
						k.startsWith(`${MOBILE_DRAFT_INDEX_KEY}:`))
				) {
					extraKeys.push(k);
				}
			}
			for (const k of extraKeys) {
				safeLocalStorageRemoveItem(k);
				extraRemoved += 1;
			}
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to scan localStorage mobile drafts on logout:", err);
		}
	}
	safeLocalStorageRemoveItem(indexKey);
	safeLocalStorageRemoveItem(MOBILE_DRAFT_INDEX_KEY);
	return Math.max(allKeys.length, extraRemoved);
}

export async function exportMobileOfflineDraftsJson(explicitOrgId?: string | null): Promise<string> {
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	const exported: Record<string, unknown> = {};
	let keys: string[] = [];
	if (isNativePlatform()) {
		const prefs = await loadCapacitorPreferences();
		if (prefs) {
			try {
				const idxRes = await prefs.get({ key: indexKey });
				keys = parseDraftIndex(idxRes.value);
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Capacitor Preferences index read failed:", err);
			}
		}
	}
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(indexKey));
	const allKeys = Array.from(new Set([...keys, ...localKeys]));
	for (const key of allKeys) {
		const loaded = await loadMobileOfflineDraft(key, explicitOrgId);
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

function sessionStorageTokenStore(): SecureTokenStore {
	return {
		get: (key) =>
			Promise.resolve(safeSessionStorageGetItem(`${SECURE_TOKEN_KEY_PREFIX}${key}`)),
		set: async (key, value) => {
			safeSessionStorageSetItem(`${SECURE_TOKEN_KEY_PREFIX}${key}`, value);
		},
		remove: (key) => {
			safeSessionStorageRemoveItem(`${SECURE_TOKEN_KEY_PREFIX}${key}`);
			return Promise.resolve();
		},
	};
}

/**
 * Сборка бэкендов для хранилища auth-токенов (S10).
 *
 * Android: основной контур — нативный DenteSecureStorage (EncryptedSharedPreferences).
 * @capacitor/preferences (plaintext SharedPreferences) остаётся ТОЛЬКО как источник
 * однократной миграции старых токенов, и его запись для токенов запрещена —
 * это страховка от регрессии к plaintext.
 */
async function buildSecureTokenDeps(): Promise<SecureTokenStorageDeps> {
	if (!isNativePlatform()) {
		return { sessionStore: sessionStorageTokenStore() };
	}
	const [securePlugin, prefs] = await Promise.all([
		loadDenteSecureStorage(),
		loadCapacitorPreferences(),
	]);

	const secureStore: SecureTokenStore | null = securePlugin
		? {
				get: async (key) => (await securePlugin.get({ key })).value ?? null,
				set: (key, value) => securePlugin.set({ key, value }),
				remove: async (key) => {
					await securePlugin.remove({ key });
				},
			}
		: null;

	const legacyPlaintextStore: SecureTokenStore | null = prefs
		? {
				get: async (key) => (await prefs.get({ key })).value ?? null,
				set: async () => {
					throw new Error(
						"[offlineStorageBridge] plaintext preferences must never store auth tokens (S10)",
					);
				},
				remove: async (key) => {
					await prefs.remove({ key });
				},
			}
		: null;

	return { secureStore, legacyPlaintextStore, sessionStore: sessionStorageTokenStore() };
}

/**
 * Secure token storage: native EncryptedSharedPreferences (Android Keystore),
 * либо session storage fallback в браузерных окружениях.
 */
export async function saveSecureToken(
	key: string,
	value: string,
): Promise<{ success: boolean; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.setSecureSecret) {
		return api.setSecureSecret(key, value);
	}
	const deps = await buildSecureTokenDeps();
	const target = await writeSecureToken(deps, key, value);
	if (target === "failed") {
		const msg = "Secure token storage unavailable";
		logger.warn("[offlineStorageBridge] secure token write failed", { key });
		return { success: false, error: msg };
	}
	return { success: true };
}

/**
 * Retrieves a secure token from native EncryptedSharedPreferences or session storage fallback.
 */
export async function getSecureToken(
	key: string,
): Promise<{ success: boolean; value?: string | undefined; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.getSecureSecret) {
		return api.getSecureSecret(key);
	}
	const deps = await buildSecureTokenDeps();
	const result = await readSecureToken(deps, key);
	if (result.value !== null) {
		return { success: true, value: result.value };
	}
	return { success: true };
}

/**
 * Removes a secure token from all stores (encrypted, legacy plaintext, session).
 */
export async function removeSecureToken(
	key: string,
): Promise<{ success: boolean; error?: string | undefined }> {
	const api = getMobileNativeApi();
	if (api?.removeSecureSecret) {
		return api.removeSecureSecret(key);
	}
	await deleteSecureToken(await buildSecureTokenDeps(), key);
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
			const targetDeviceId = safeLocalStorageGetItem("dente_ble_printer_id");
			if (targetDeviceId && ble.write) {
				let binary = "";
				const chunkSize = 0x8000;
				for (let offset = 0; offset < byteArray.length; offset += chunkSize) {
					binary += String.fromCharCode(...byteArray.slice(offset, offset + chunkSize));
				}
				const base64 = btoa(binary);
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
