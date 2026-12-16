/**
 * L1 In-Memory RAM-кэш, резервное копирование сессионных токенов в Cookie и аварийное хранилище IndexedDB Fallback.
 *
 * Обеспечивает работу приложения в приватном режиме Safari, при блокировке Web Storage
 * и при переполнении квоты LocalStorage (Zero Keystroke Loss).
 */

import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	IDB_FALLBACK_DB_NAME,
	IDB_FALLBACK_STORE_NAME,
	IDB_FALLBACK_VERSION,
	MAX_IN_MEMORY_CACHE_ITEMS,
	PATIENT_TOKEN_KEY,
	type SafeStorageRuntimeConfig,
	storageState,
} from "./types.js";

export function logStorageFallback(scope: string, err: unknown): void {
	if (typeof console !== "undefined" && typeof console.warn === "function") {
		console.warn(`[safeStorage:${scope}]`, err);
	}
}

function isIdbKvRecord(value: unknown): value is { key: string; value: string } {
	if (!value || typeof value !== "object") return false;
	const k = Reflect.get(value, "key");
	const v = Reflect.get(value, "value");
	return typeof k === "string" && typeof v === "string";
}

export function configureSafeStorage(config: SafeStorageRuntimeConfig): void {
	if (config.bypassMemoryCache !== undefined) {
		storageState.bypassMemoryCache = config.bypassMemoryCache;
	}
	if (config.immediateDiskFlush !== undefined) {
		storageState.immediateDiskFlush = config.immediateDiskFlush;
	}
}
/**
 * СНОС ЛЕГАСИ-COOKIE ТОКЕНОВ (S64, секреты/PII).
 *
 * БЫЛО: staff/clinic токены дублировались в JS-cookie на 365 дней без
 * HttpOnly/Secure — cookie доступна любому JS (XSS-кража сессии) и уезжает
 * на каждый запрос домена. Сервер cookie-сессий не выдаёт (fail-closed тесты
 * universalLoginHandlers запрещают set-cookie), а API-клиент шлёт токены
 * заголовками — cookie-копия была мёртвым дублем с максимальной surface-атакой.
 *
 * СТАЛО: единственная копия токена — localStorage (immediate write).
 * Чтение/запись токенового ключа через cookie-канал сносит легаси-cookie,
 * оставшуюся от прежних сборок, — на случай, если она уже лежит на диске.
 * Переезд на HttpOnly-cookie — серверная волна (отдельный контур auth).
 */
const LEGACY_TOKEN_COOKIE_KEYS: readonly string[] = [
	DENTE_STAFF_TOKEN_KEY,
	DENTE_CLINIC_TOKEN_KEY,
	PATIENT_TOKEN_KEY,
];

function purgeLegacyTokenCookie(name: string): void {
	if (typeof document === "undefined") return;
	try {
		document.cookie = `${encodeURIComponent(name)}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
	} catch (err) {
		logStorageFallback("purgeLegacyTokenCookie", err);
	}
}

/**
 * Безопасное чтение cookie по имени (с защитой от SSR / запрета в приватном режиме).
 * Токеновым ключам в JS-cookie не место: легаси-копия сносится, возвращается null.
 */
export function safeGetCookie(name: string): string | null {
	if (typeof document === "undefined") return null;
	if (LEGACY_TOKEN_COOKIE_KEYS.includes(name)) {
		purgeLegacyTokenCookie(name);
		return null;
	}
	try {
		const prefix = `${encodeURIComponent(name)}=`;
		const cookies = document.cookie ? document.cookie.split("; ") : [];
		for (const cookie of cookies) {
			if (cookie.startsWith(prefix)) {
				return decodeURIComponent(cookie.slice(prefix.length));
			}
		}
	} catch (err) {
		logStorageFallback("getCookie", err);
	}
	return null;
}

/**
 * Cookie-канал для не-токеновых ключей. Токеновые ключи сюда не доходят:
 * safeLocalStorageSetItem больше не зеркалирует их в cookie
 * (см. storageEncryptionAndSanitizer.ts).
 */
export function safeSetCookie(name: string, value: string, days = 365): boolean {
	if (typeof document === "undefined") return false;
	if (LEGACY_TOKEN_COOKIE_KEYS.includes(name)) {
		purgeLegacyTokenCookie(name);
		return false;
	}
	try {
		const expires = new Date(Date.now() + days * 864e5).toUTCString();
		document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; path=/; expires=${expires}; SameSite=Lax`;
		return true;
	} catch (err) {
		logStorageFallback("setCookie", err);
		return false;
	}
}

/**
 * Удаление cookie (ручной логаут и очистка легаси-копий).
 */
export function safeDeleteCookie(name: string): boolean {
	if (typeof document === "undefined") return false;
	try {
		document.cookie = `${encodeURIComponent(name)}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
		return true;
	} catch (err) {
		logStorageFallback("deleteCookie", err);
		return false;
	}
}



function getIdbFactory(): IDBFactory | null {
	try {
		if (typeof window !== "undefined" && window.indexedDB) {
			return window.indexedDB;
		}
		if (typeof globalThis !== "undefined" && "indexedDB" in globalThis && globalThis.indexedDB) {
			return globalThis.indexedDB;
		}
	} catch (err) {
		logStorageFallback("getIdbFactory", err);
	}
	return null;
}

export function isIdbStorageFallbackAvailable(): boolean {
	const factory = getIdbFactory();
	return Boolean(factory && typeof factory.open === "function");
}

export function openIdbFallbackDb(): Promise<IDBDatabase | null> {
	if (!isIdbStorageFallbackAvailable()) return Promise.resolve(null);
	if (storageState.idbFallbackDbPromise) return storageState.idbFallbackDbPromise;

	storageState.idbFallbackDbPromise = new Promise<IDBDatabase | null>((resolve) => {
		try {
			const factory = getIdbFactory();
			if (!factory) {
				storageState.idbFallbackDbPromise = null;
				return resolve(null);
			}
			const req = factory.open(IDB_FALLBACK_DB_NAME, IDB_FALLBACK_VERSION);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(IDB_FALLBACK_STORE_NAME)) {
					db.createObjectStore(IDB_FALLBACK_STORE_NAME, { keyPath: "key" });
				}
			};
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => {
				storageState.idbFallbackDbPromise = null;
				resolve(null);
			};
			req.onblocked = () => {
				storageState.idbFallbackDbPromise = null;
				resolve(null);
			};
		} catch (err) {
			logStorageFallback("openIdb", err);
			storageState.idbFallbackDbPromise = null;
			resolve(null);
		}
	});

	return storageState.idbFallbackDbPromise;
}

async function runIdbStoreOp<T>(
	scope: string,
	mode: IDBTransactionMode,
	fallbackValue: T,
	buildRequest: (store: IDBObjectStore) => IDBRequest,
	extractResult: (result: unknown) => T,
): Promise<T> {
	try {
		const db = await openIdbFallbackDb();
		if (!db) return fallbackValue;
		return await new Promise<T>((resolve) => {
			try {
				const tx = db.transaction(IDB_FALLBACK_STORE_NAME, mode);
				const store = tx.objectStore(IDB_FALLBACK_STORE_NAME);
				const req = buildRequest(store);
				req.onsuccess = () => resolve(extractResult(req.result));
				req.onerror = () => resolve(fallbackValue);
				tx.onabort = () => resolve(fallbackValue);
			} catch (err) {
				logStorageFallback(`${scope}:tx`, err);
				resolve(fallbackValue);
			}
		});
	} catch (err) {
		logStorageFallback(scope, err);
		return fallbackValue;
	}
}

export async function saveIdbStorageFallback(key: string, value: string): Promise<boolean> {
	return runIdbStoreOp(
		"saveIdb",
		"readwrite",
		false,
		(store) => store.put({ key, value, updatedAt: Date.now() }),
		() => true,
	);
}

export async function getIdbStorageFallback(key: string): Promise<string | null> {
	return runIdbStoreOp(
		"getIdb",
		"readonly",
		null,
		(store) => store.get(key),
		(result) => (isIdbKvRecord(result) ? result.value : null),
	);
}

export async function removeIdbStorageFallback(key: string): Promise<boolean> {
	return runIdbStoreOp(
		"removeIdb",
		"readwrite",
		false,
		(store) => store.delete(key),
		() => true,
	);
}

export async function hydrateLocalStorageFromIdbFallback(): Promise<number> {
	return runIdbStoreOp(
		"hydrateIdb",
		"readonly",
		0,
		(store) => store.getAll(),
		(result) => {
			if (!Array.isArray(result)) return 0;
			let count = 0;
			for (const r of result) {
				if (isIdbKvRecord(r) && r.key && !storageState.inMemoryStorageCache.has(r.key)) {
					storageState.inMemoryStorageCache.set(r.key, r.value);
					count++;
				}
			}
			return count;
		},
	);
}

export function resetIdbFallbackConnection(): void {
	storageState.idbFallbackDbPromise = null;
}

function getSafeWebStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
	try {
		if (typeof window !== "undefined" && window[kind]) {
			return window[kind];
		}
		if (typeof globalThis !== "undefined" && kind in globalThis && globalThis[kind]) {
			return globalThis[kind];
		}
	} catch (err) {
		logStorageFallback(kind, err);
	}
	return null;
}

export function getUnderlyingLocalStorage(): Storage | null {
	return getSafeWebStorage("localStorage");
}

export function getUnderlyingSessionStorage(): Storage | null {
	return getSafeWebStorage("sessionStorage");
}

export function isImmediateDiskKey(key: string): boolean {
	if (storageState.immediateDiskFlush) {
		return true;
	}
	return (
		key === DENTE_STAFF_TOKEN_KEY ||
		key === DENTE_CLINIC_TOKEN_KEY ||
		key === PATIENT_TOKEN_KEY ||
		key === "dente_organization_id" ||
		key === "dente_active_organization_id" ||
		key === "dental-crm:organization-id" ||
		key.endsWith("_token") ||
		key.startsWith("__") ||
		key.includes("probe") ||
		key.includes("visit-draft") ||
		key.includes("diary_draft") ||
		key.includes("form043")
	);
}

export function putInMemoryStorageCache(key: string, value: string | null): void {
	if (
		storageState.inMemoryStorageCache.size >= MAX_IN_MEMORY_CACHE_ITEMS &&
		!storageState.inMemoryStorageCache.has(key)
	) {
		const iter = storageState.inMemoryStorageCache.keys();
		for (let i = 0; i < 20; i++) {
			const k = iter.next().value;
			if (!k) break;
			if (!isImmediateDiskKey(k)) {
				storageState.inMemoryStorageCache.delete(k);
			}
		}
	}
	storageState.inMemoryStorageCache.set(key, value);
}

export function putInMemorySessionStorageCache(key: string, value: string | null): void {
	if (
		storageState.inMemorySessionStorageCache.size >= MAX_IN_MEMORY_CACHE_ITEMS &&
		!storageState.inMemorySessionStorageCache.has(key)
	) {
		const iter = storageState.inMemorySessionStorageCache.keys();
		for (let i = 0; i < 20; i++) {
			const k = iter.next().value;
			if (!k) break;
			storageState.inMemorySessionStorageCache.delete(k);
		}
	}
	storageState.inMemorySessionStorageCache.set(key, value);
}

export function resetInMemoryAuthTokens(): void {
	storageState.inMemoryStaffToken = null;
	storageState.inMemoryClinicToken = null;
}
