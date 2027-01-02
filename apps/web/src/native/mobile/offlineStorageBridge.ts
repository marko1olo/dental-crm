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
import { buildOrgScopedStorageKey, resolveActiveOfflineOrgScope } from "../../lib/orgScope";
import { clientLogger } from "../../services/logging/clientLogger";
import { logger } from "../../utils/logger";
import { getMobileNativeApi, isNativePlatform } from "./platform";
import {
	loadCapacitorPreferences,
	loadDenteSecureStorage,
	type DenteSecureStoragePluginApi,
} from "./capacitorPlugins";
import {
	deleteSecureToken,
	readSecureToken,
	writeSecureTokenWithMeta,
	type SecureTokenStorageDeps,
	type SecureTokenStore,
} from "./secureTokenStorageCore";

const SECURE_TOKEN_KEY_PREFIX = "dente_sec_";

const MOBILE_DRAFT_PREFIX = "dente_mobile_draft_";
const MOBILE_DRAFT_INDEX_KEY = "dente_mobile_draft_index_v1";
const MOBILE_DRAFT_ORGS_REGISTRY_KEY = "dente_mobile_draft_orgs_v1";

function isSafeMobileDraftKey(draftKey: string): boolean {
	if (typeof draftKey !== "string" || draftKey.trim().length === 0) return false;
	if (/[\0\r\n]/.test(draftKey)) return false;
	if (draftKey.includes("..") || draftKey.includes("/") || draftKey.includes("\\")) return false;
	return true;
}

function resolveMobileDraftStorageKey(draftKey: string, explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(`${MOBILE_DRAFT_PREFIX}${draftKey}`, explicitOrgId);
}

function resolveMobileDraftIndexKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey(MOBILE_DRAFT_INDEX_KEY, explicitOrgId);
}

function resolveDraftOrgId(explicitOrgId?: string | null): string {
	return resolveActiveOfflineOrgScope(explicitOrgId);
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

async function registerDraftOrg(
	secureStore: DenteSecureStoragePluginApi,
	orgScope: string,
): Promise<void> {
	const existing = await secureStore.get({ key: MOBILE_DRAFT_ORGS_REGISTRY_KEY });
	const orgs = Array.from(new Set([...parseDraftIndex(existing.value), orgScope]));
	await secureStore.set({ key: MOBILE_DRAFT_ORGS_REGISTRY_KEY, value: JSON.stringify(orgs) });
}

async function resolveNativeDraftStores(deps?: {
	readonly secureStore?: DenteSecureStoragePluginApi | null;
	readonly legacyPrefs?: DenteSecureStoragePluginApi | null;
}): Promise<{
	readonly secureStore: DenteSecureStoragePluginApi | null;
	readonly legacyPrefs: DenteSecureStoragePluginApi | null;
}> {
	if (deps) {
		return {
			secureStore: deps.secureStore ?? null,
			legacyPrefs: deps.legacyPrefs ?? null,
		};
	}
	const [secureStore, legacyPrefs] = await Promise.all([
		loadDenteSecureStorage(),
		loadCapacitorPreferences(),
	]);
	return { secureStore, legacyPrefs };
}

export interface MobileDraftStorageDeps {
	readonly secureStore?: DenteSecureStoragePluginApi | null;
	readonly legacyPrefs?: DenteSecureStoragePluginApi | null;
	readonly forceNative?: boolean;
}

async function readNativeSecureDraft(
	draftKey: string,
	explicitOrgId?: string | null,
	deps?: MobileDraftStorageDeps,
): Promise<{ readonly handled: boolean; readonly raw: string | null }> {
	if (!deps?.forceNative && !isNativePlatform()) {
		return { handled: false, raw: null };
	}
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	if (!isSafeMobileDraftKey(draftKey)) {
		return { handled: false, raw: null };
	}
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	const orgScope = resolveDraftOrgId(explicitOrgId);
	const { secureStore, legacyPrefs } = await resolveNativeDraftStores(
		deps ? { secureStore: deps.secureStore, legacyPrefs: deps.legacyPrefs } : undefined,
	);

	if (secureStore) {
		try {
			const res = await secureStore.get({ key: fullKey });
			if (res.value !== null && res.value !== undefined && res.value !== "") {
				return { handled: true, raw: res.value };
			}
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] DenteSecureStorage draft read failed:", err);
		}
	}

	// One-shot migration from legacy plaintext @capacitor/preferences -> EncryptedSharedPreferences.
	if (legacyPrefs) {
		try {
			const legacyRes = await legacyPrefs.get({ key: fullKey });
			if (legacyRes.value !== null && legacyRes.value !== undefined && legacyRes.value !== "") {
				if (secureStore) {
					await secureStore.set({ key: fullKey, value: legacyRes.value });
					const idxRes = await secureStore.get({ key: indexKey });
					const keys = Array.from(new Set([...parseDraftIndex(idxRes.value), draftKey]));
					await secureStore.set({ key: indexKey, value: JSON.stringify(keys) });
					await registerDraftOrg(secureStore, orgScope);
					await legacyPrefs.remove({ key: fullKey });
				}
				return { handled: true, raw: legacyRes.value };
			}
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Legacy Preferences draft migration failed:", err);
		}
	}

	return { handled: Boolean(secureStore), raw: null };
}

/**
 * Persists a clinical/photo draft into native DenteSecureStorage (EncryptedSharedPreferences,
 * AES-256-GCM in Android Keystore) so PHI never touches plaintext SharedPreferences on disk.
 * Non-native browsers keep org-scoped localStorage fallback.
 */
export async function saveMobileOfflineDraft(
	draftKey: string,
	payload: unknown,
	explicitOrgId?: string | null,
	deps?: MobileDraftStorageDeps,
): Promise<{
	success: boolean;
	storage: "secure_storage" | "local_storage";
	error?: string | undefined;
}> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	if (!isSafeMobileDraftKey(draftKey)) {
		return {
			success: false,
			storage: deps?.forceNative || isNativePlatform() ? "secure_storage" : "local_storage",
			error: "Недопустимый ключ черновика",
		};
	}
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	const orgScope = resolveDraftOrgId(explicitOrgId);
	const serialized = JSON.stringify({
		draftKey,
		updatedAtIso: new Date().toISOString(),
		payload,
	});

	if (deps?.forceNative || isNativePlatform()) {
		const { secureStore, legacyPrefs } = await resolveNativeDraftStores(
			deps ? { secureStore: deps.secureStore, legacyPrefs: deps.legacyPrefs } : undefined,
		);
		if (!secureStore) {
			logger.warn("[offlineStorageBridge] DenteSecureStorage unavailable on native platform; refusing plaintext draft storage");
			return {
				success: false,
				storage: "secure_storage",
				error: "Защищённое хранилище устройства недоступно",
			};
		}
		try {
			await secureStore.set({ key: fullKey, value: serialized });
			const idxRes = await secureStore.get({ key: indexKey });
			const keys = Array.from(new Set([...parseDraftIndex(idxRes.value), draftKey]));
			await secureStore.set({ key: indexKey, value: JSON.stringify(keys) });
			await registerDraftOrg(secureStore, orgScope);
			if (legacyPrefs) {
				await legacyPrefs.remove({ key: fullKey }).catch((rmErr: unknown) => {
					logger.warn("[offlineStorageBridge] Failed to purge legacy plaintext draft after encrypted write:", rmErr);
				});
			}
			return { success: true, storage: "secure_storage" };
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] DenteSecureStorage draft write failed:", err);
			return {
				success: false,
				storage: "secure_storage",
				error: err instanceof Error ? err.message : "Ошибка защищённого сохранения черновика",
			};
		}
	}

	try {
		safeLocalStorageSetItem(fullKey, serialized, true);
		const keys = Array.from(new Set([...parseDraftIndex(safeLocalStorageGetItem(indexKey)), draftKey]));
		safeLocalStorageSetItem(indexKey, JSON.stringify(keys), true);
		const orgs = Array.from(new Set([...parseDraftIndex(safeLocalStorageGetItem(MOBILE_DRAFT_ORGS_REGISTRY_KEY)), orgScope]));
		safeLocalStorageSetItem(MOBILE_DRAFT_ORGS_REGISTRY_KEY, JSON.stringify(orgs), true);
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
	deps?: MobileDraftStorageDeps,
): Promise<{ found: boolean; updatedAtIso?: string | undefined; payload?: unknown }> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	let raw: string | null = null;

	const nativeRead = await readNativeSecureDraft(draftKey, explicitOrgId, deps);
	if (nativeRead.handled) {
		raw = nativeRead.raw;
	} else {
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
	deps?: MobileDraftStorageDeps,
): Promise<void> {
	const fullKey = resolveMobileDraftStorageKey(draftKey, explicitOrgId);
	if (!isSafeMobileDraftKey(draftKey)) {
		return;
	}
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	if (deps?.forceNative || isNativePlatform()) {
		const { secureStore, legacyPrefs } = await resolveNativeDraftStores(
			deps ? { secureStore: deps.secureStore, legacyPrefs: deps.legacyPrefs } : undefined,
		);
		if (secureStore) {
			try {
				await secureStore.remove({ key: fullKey });
				const idxRes = await secureStore.get({ key: indexKey });
				const keys = parseDraftIndex(idxRes.value).filter((k) => k !== draftKey);
				await secureStore.set({ key: indexKey, value: JSON.stringify(keys) });
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] DenteSecureStorage draft remove failed:", err);
			}
		}
		if (legacyPrefs) {
			try {
				await legacyPrefs.remove({ key: fullKey });
				const idxRes = await legacyPrefs.get({ key: indexKey });
				const keys = parseDraftIndex(idxRes.value).filter((k) => k !== draftKey);
				await legacyPrefs.set({ key: indexKey, value: JSON.stringify(keys) });
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Legacy Preferences draft remove failed:", err);
			}
		}
	}
	safeLocalStorageRemoveItem(fullKey);
	const localKeys = parseDraftIndex(safeLocalStorageGetItem(indexKey)).filter((k) => k !== draftKey);
	safeLocalStorageSetItem(indexKey, JSON.stringify(localKeys), true);
}

/**
 * 152-FZ logout cleanup: wipes ALL org-scoped and legacy mobile drafts (`dente_mobile_draft_*`)
 * across EVERY clinic recorded in the global org registry from DenteSecureStorage,
 * legacy plaintext @capacitor/preferences, and localStorage on shared clinic tablets.
 */
export async function clearMobileOfflineDrafts(
	explicitOrgId?: string | null,
	deps?: MobileDraftStorageDeps,
): Promise<number> {
	const candidateOrgScopes = new Set<string>([resolveDraftOrgId(explicitOrgId)]);
	const removedDraftKeys = new Set<string>();
	const { secureStore, legacyPrefs } =
		deps?.forceNative || isNativePlatform()
			? await resolveNativeDraftStores(
					deps ? { secureStore: deps.secureStore, legacyPrefs: deps.legacyPrefs } : undefined,
				)
			: { secureStore: null, legacyPrefs: null };

	// Collect ALL orgIds ever stored on this shared device.
	for (const org of parseDraftIndex(safeLocalStorageGetItem(MOBILE_DRAFT_ORGS_REGISTRY_KEY))) {
		candidateOrgScopes.add(org);
	}
	if (secureStore) {
		try {
			const reg = await secureStore.get({ key: MOBILE_DRAFT_ORGS_REGISTRY_KEY });
			for (const org of parseDraftIndex(reg.value)) {
				candidateOrgScopes.add(org);
			}
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to read secure draft org registry on logout:", err);
		}
	}
	if (legacyPrefs) {
		try {
			const reg = await legacyPrefs.get({ key: MOBILE_DRAFT_ORGS_REGISTRY_KEY });
			for (const org of parseDraftIndex(reg.value)) {
				candidateOrgScopes.add(org);
			}
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to read legacy draft org registry on logout:", err);
		}
	}

	const wipeStoreForOrg = async (
		store: DenteSecureStoragePluginApi,
		orgScope: string,
		label: string,
	): Promise<void> => {
		const orgIndexKey = resolveMobileDraftIndexKey(orgScope);
		let keys: string[] = [];
		try {
			const idxRes = await store.get({ key: orgIndexKey });
			keys = parseDraftIndex(idxRes.value);
		} catch (err: unknown) {
			logger.warn(`[offlineStorageBridge] Failed to read ${label} mobile draft index on logout:`, err);
		}
		for (const key of keys) {
			const scopedKey = resolveMobileDraftStorageKey(key, orgScope);
			try {
				await store.remove({ key: scopedKey });
				removedDraftKeys.add(scopedKey);
			} catch (err: unknown) {
				logger.warn(`[offlineStorageBridge] Failed to remove ${label} mobile draft on logout:`, err);
			}
		}
		try {
			await store.remove({ key: orgIndexKey });
		} catch (err: unknown) {
			logger.warn(`[offlineStorageBridge] Failed to remove ${label} mobile draft index on logout:`, err);
		}
	};

	for (const orgScope of candidateOrgScopes) {
		if (secureStore) {
			await wipeStoreForOrg(secureStore, orgScope, "secure");
		}
		if (legacyPrefs) {
			await wipeStoreForOrg(legacyPrefs, orgScope, "legacy");
		}
		const localIndexKey = resolveMobileDraftIndexKey(orgScope);
		for (const key of parseDraftIndex(safeLocalStorageGetItem(localIndexKey))) {
			const scopedKey = resolveMobileDraftStorageKey(key, orgScope);
			safeLocalStorageRemoveItem(scopedKey);
			removedDraftKeys.add(scopedKey);
		}
		safeLocalStorageRemoveItem(localIndexKey);
	}

	// Wipe legacy unscoped index and its referenced drafts plus global org registry.
	for (const store of [secureStore, legacyPrefs]) {
		if (!store) continue;
		try {
			const legacyIdx = await store.get({ key: MOBILE_DRAFT_INDEX_KEY });
			for (const key of parseDraftIndex(legacyIdx.value)) {
				await store.remove({ key: `${MOBILE_DRAFT_PREFIX}${key}` });
				removedDraftKeys.add(`${MOBILE_DRAFT_PREFIX}${key}`);
			}
			await store.remove({ key: MOBILE_DRAFT_INDEX_KEY });
			await store.remove({ key: MOBILE_DRAFT_ORGS_REGISTRY_KEY });
		} catch (err: unknown) {
			logger.warn("[offlineStorageBridge] Failed to wipe legacy native draft index/registry on logout:", err);
		}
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
						k.startsWith(`${MOBILE_DRAFT_INDEX_KEY}:`) ||
						k === MOBILE_DRAFT_ORGS_REGISTRY_KEY)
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
	safeLocalStorageRemoveItem(MOBILE_DRAFT_INDEX_KEY);
	safeLocalStorageRemoveItem(MOBILE_DRAFT_ORGS_REGISTRY_KEY);
	return Math.max(removedDraftKeys.size, extraRemoved);
}

export async function exportMobileOfflineDraftsJson(explicitOrgId?: string | null): Promise<string> {
	const indexKey = resolveMobileDraftIndexKey(explicitOrgId);
	const exported: Record<string, unknown> = {};
	let keys: string[] = [];
	if (isNativePlatform()) {
		const [secureStore, legacyPrefs] = await Promise.all([
			loadDenteSecureStorage(),
			loadCapacitorPreferences(),
		]);
		if (secureStore) {
			try {
				const idxRes = await secureStore.get({ key: indexKey });
				keys = [...keys, ...parseDraftIndex(idxRes.value)];
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] DenteSecureStorage index read failed:", err);
			}
		}
		if (legacyPrefs) {
			try {
				const idxRes = await legacyPrefs.get({ key: indexKey });
				keys = [...keys, ...parseDraftIndex(idxRes.value)];
			} catch (err: unknown) {
				logger.warn("[offlineStorageBridge] Legacy Preferences index read failed:", err);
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
): Promise<{
	success: boolean;
	persisted?: boolean | undefined;
	storage?: "secure_storage" | "session_fallback" | undefined;
	error?: string | undefined;
}> {
	const api = getMobileNativeApi();
	if (api?.setSecureSecret) {
		const res = await api.setSecureSecret(key, value);
		if (res.success) {
			return { ...res, persisted: true, storage: "secure_storage" };
		}
		return { ...res, persisted: false };
	}
	const deps = await buildSecureTokenDeps();
	const result = await writeSecureTokenWithMeta(deps, key, value);
	if (!result.success || result.storage === "none") {
		const msg = "Secure token storage unavailable";
		clientLogger.warn("[offlineStorageBridge] secure token write failed", {
			key,
			fallbackReason: result.fallbackReason,
		});
		return { success: false, persisted: false, error: msg };
	}
	if (result.storage === "session_fallback") {
		clientLogger.warn(
			"[offlineStorageBridge] Secure token fell back to non-persistent sessionStorage",
			{
				key,
				fallbackReason: result.fallbackReason ?? (deps.secureStore ? "secure_write_failed" : "no_secure_store"),
			},
		);
		return { success: true, persisted: false, storage: "session_fallback" };
	}
	return { success: true, persisted: true, storage: "secure_storage" };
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
