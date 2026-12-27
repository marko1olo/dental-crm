/**
 * Защищенные операции чтения/записи/удаления ключей, изоляция токенов сессий (152-ФЗ)
 * и неблокирующая сериализация/десериализация JSON для слабых ПК.
 */

import { isPlainRecord } from "../../utils/typeGuards.js";
import {
	getIdbStorageFallback,
	getUnderlyingLocalStorage,
	getUnderlyingSessionStorage,
	isIdbStorageFallbackAvailable,
	isImmediateDiskKey,
	logStorageFallback,
	putInMemorySessionStorageCache,
	putInMemoryStorageCache,
	removeIdbStorageFallback,
	safeDeleteCookie,
	saveIdbStorageFallback,
} from "./memoryFallbackStore.js";
import {
	ensureTokenStorageListener,
	evictDisposableLocalStorageKeys,
	flushPendingSessionStorageWrites,
	flushPendingStorageWrites,
	isQuotaExceededError,
} from "./quotaEvictionEngine.js";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	DISK_FLUSH_DEBOUNCE_MS,
	PATIENT_TOKEN_KEY,
	storageState,
} from "./types.js";

function readWindowTokenGlobal(prop: "__denteStaffToken" | "__denteClinicToken"): string | undefined {
	if (typeof window === "undefined") return undefined;
	const value = Reflect.get(window, prop);
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function scheduleIdleOrImmediate(callback: () => void): void {
	if (typeof window !== "undefined") {
		const ric = Reflect.get(window, "requestIdleCallback");
		if (typeof ric === "function") {
			Reflect.apply(ric, window, [callback, { timeout: 1000 }]);
			return;
		}
	}
	callback();
}

function maybeUnrefTimer(timer: ReturnType<typeof setTimeout>): void {
	if (typeof timer === "object" && timer !== null && "unref" in timer) {
		const unref = Reflect.get(timer, "unref");
		if (typeof unref === "function") {
			Reflect.apply(unref, timer, []);
		}
	}
}

function syncLocalStorageRef(storage: Storage | null): void {
	if (storage && storageState.lastLocalStorageRef && storage !== storageState.lastLocalStorageRef) {
		storageState.inMemoryStorageCache.clear();
		storageState.pendingDiskWrites.clear();
	}
	if (storage) {
		storageState.lastLocalStorageRef = storage;
	}
}

function syncSessionStorageRef(storage: Storage | null): void {
	if (storage && storageState.lastSessionStorageRef && storage !== storageState.lastSessionStorageRef) {
		storageState.inMemorySessionStorageCache.clear();
		storageState.pendingSessionDiskWrites.clear();
	}
	if (storage) {
		storageState.lastSessionStorageRef = storage;
	}
}

export function safeLocalStorageGetItem(key: string): string | null {
	const storage = getUnderlyingLocalStorage();
	syncLocalStorageRef(storage);

	// 1. Проверяем очередь отложенных записей (самое свежее состояние)
	if (storageState.pendingDiskWrites.has(key)) {
		return storageState.pendingDiskWrites.get(key) ?? null;
	}

	// 2. В браузере проверяем in-memory кэш (0 мс, 0 дискового I/O на HDD 5400 RPM)
	if (!storageState.bypassMemoryCache && storageState.inMemoryStorageCache.has(key)) {
		return storageState.inMemoryStorageCache.get(key) ?? null;
	}

	if (!storage) {
		return storageState.inMemoryStorageCache.get(key) ?? null;
	}
	try {
		ensureTokenStorageListener();
		const val = storage.getItem(key);
		if (val !== null) {
			putInMemoryStorageCache(key, val);
			return val;
		}
		const memVal = storageState.inMemoryStorageCache.get(key) ?? null;
		if (memVal !== null) {
			return memVal;
		}
		putInMemoryStorageCache(key, null);
		return null;
	} catch (err) {
		logStorageFallback("getLocal", err);
		return storageState.inMemoryStorageCache.get(key) ?? null;
	}
}

export function safeLocalStorageSetItem(key: string, value: string, immediate = false): boolean {
	// S64: единственная копия токена — localStorage. JS-cookie (365 дней,
	// без HttpOnly/Secure) и IndexedDB-дубль больше не пишутся — оба канала
	// читаемы любым JS и расширяли surface-атаку без единого потребителя:
	// сервер cookie-сессий не выдаёт, API-клиент шлёт токен заголовками из JS.
	if (key === DENTE_STAFF_TOKEN_KEY) {
		storageState.inMemoryStaffToken = value.trim();
		safeDeleteCookie(DENTE_STAFF_TOKEN_KEY);
		void removeIdbStorageFallback(DENTE_STAFF_TOKEN_KEY);
	} else if (key === DENTE_CLINIC_TOKEN_KEY) {
		storageState.inMemoryClinicToken = value.trim();
		safeDeleteCookie(DENTE_CLINIC_TOKEN_KEY);
		void removeIdbStorageFallback(DENTE_CLINIC_TOKEN_KEY);
	}

	const storage = getUnderlyingLocalStorage();
	syncLocalStorageRef(storage);
	if (!storage) {
		putInMemoryStorageCache(key, value);
		if (isIdbStorageFallbackAvailable()) {
			void saveIdbStorageFallback(key, value);
			return true;
		}
		return false;
	}

	// 1. Проверка на идентичность: исключаем паразитный дисковый I/O на HDD 5400 RPM, если значение уже записано/в очереди
	const currentCached = storageState.inMemoryStorageCache.get(key);
	const hasPending = storageState.pendingDiskWrites.has(key);
	if (storageState.inMemoryStorageCache.has(key) && currentCached === value) {
		if (!hasPending || storageState.pendingDiskWrites.get(key) === value) {
			return true;
		}
	}

	// Мгновенное обновление памяти: последующие чтения сразу видят новое значение
	putInMemoryStorageCache(key, value);

	ensureTokenStorageListener();

	// Критические ключи или явный флаг immediate пишутся синхронно с защитой от QuotaExceeded
	if (immediate || isImmediateDiskKey(key)) {
		storageState.pendingDiskWrites.delete(key);
		try {
			storage.setItem(key, value);
			return true;
		} catch (err) {
			if (isQuotaExceededError(err)) {
				evictDisposableLocalStorageKeys();
				try {
					storage.setItem(key, value);
					return true;
				} catch (retryErr) {
					logStorageFallback("setLocalQuotaRetry", retryErr);
					// Резервная запись в браузерное хранилище при переполнении localStorage после очистки
					if (isIdbStorageFallbackAvailable()) {
						void saveIdbStorageFallback(key, value);
						return true;
					}
					storageState.inMemoryStorageCache.delete(key);
					return false;
				}
			}
			logStorageFallback("setLocalImmediate", err);
			if (isIdbStorageFallbackAvailable()) {
				void saveIdbStorageFallback(key, value);
				return true;
			}
			storageState.inMemoryStorageCache.delete(key);
			return false;
		}
	}

	// Регулярные ключи дебаунсятся для защиты HDD 5400 RPM от постоянного фриза главного потока
	storageState.pendingDiskWrites.set(key, value);
	if (storageState.diskFlushTimer === null) {
		storageState.diskFlushTimer = setTimeout(() => {
			storageState.diskFlushTimer = null;
			scheduleIdleOrImmediate(() => flushPendingStorageWrites());
		}, DISK_FLUSH_DEBOUNCE_MS);
		maybeUnrefTimer(storageState.diskFlushTimer);
	}
	return true;
}

export function safeLocalStorageRemoveItem(key: string): boolean {
	if (key === DENTE_STAFF_TOKEN_KEY) {
		storageState.inMemoryStaffToken = "";
		safeDeleteCookie(DENTE_STAFF_TOKEN_KEY);
	} else if (key === DENTE_CLINIC_TOKEN_KEY) {
		storageState.inMemoryClinicToken = "";
		safeDeleteCookie(DENTE_CLINIC_TOKEN_KEY);
	}

	const alreadyNull =
		storageState.inMemoryStorageCache.has(key) &&
		storageState.inMemoryStorageCache.get(key) === null;
	const hadPending = storageState.pendingDiskWrites.has(key);
	storageState.inMemoryStorageCache.set(key, null);
	storageState.pendingDiskWrites.delete(key);

	const storage = getUnderlyingLocalStorage();
	syncLocalStorageRef(storage);
	if (!storage) {
		void removeIdbStorageFallback(key);
		return false;
	}
	if (alreadyNull && !hadPending) {
		void removeIdbStorageFallback(key);
		return true;
	}
	try {
		ensureTokenStorageListener();
		storage.removeItem(key);
		void removeIdbStorageFallback(key);
		return true;
	} catch (err) {
		logStorageFallback("removeLocal", err);
		void removeIdbStorageFallback(key);
		return false;
	}
}

export function readDenteStaffToken(): string {
	const globalStaffToken = readWindowTokenGlobal("__denteStaffToken");
	if (globalStaffToken) {
		return globalStaffToken;
	}
	if (storageState.inMemoryStaffToken !== null && storageState.inMemoryStaffToken !== "") {
		return storageState.inMemoryStaffToken;
	}
	ensureTokenStorageListener();
	// S64: cookie-восстановление снесено — легаси-cookie токена сносится при записи токена.
	const token = safeLocalStorageGetItem(DENTE_STAFF_TOKEN_KEY)?.trim() || "";
	if (token) {
		storageState.inMemoryStaffToken = token;
	}
	return token;
}

export function readDenteClinicToken(): string {
	const globalClinicToken = readWindowTokenGlobal("__denteClinicToken");
	if (globalClinicToken) {
		return globalClinicToken;
	}
	if (storageState.inMemoryClinicToken !== null && storageState.inMemoryClinicToken !== "") {
		return storageState.inMemoryClinicToken;
	}
	ensureTokenStorageListener();
	// S64: cookie-восстановление снесено — легаси-cookie токена сносится при записи токена.
	const token = safeLocalStorageGetItem(DENTE_CLINIC_TOKEN_KEY)?.trim() || "";
	if (token) {
		storageState.inMemoryClinicToken = token;
	}
	return token;
}

export function readPatientToken(): string {
	return safeLocalStorageGetItem(PATIENT_TOKEN_KEY)?.trim() || "";
}

/**
 * Безопасный доступ к sessionStorage.
 *
 * Та же DOMException в приватном режиме / при запрете хранения, что и у
 * localStorage. Нужен для маркера однократной перезагрузки после смены
 * Service Worker controller (main.tsx) — без try/catch вкладка падает
 * белым экраном ещё до AppShell.
 */

export function safeSessionStorageGetItem(key: string): string | null {
	const storage = getUnderlyingSessionStorage();
	syncSessionStorageRef(storage);

	if (storageState.pendingSessionDiskWrites.has(key)) {
		return storageState.pendingSessionDiskWrites.get(key) ?? null;
	}

	if (!storageState.bypassMemoryCache && storageState.inMemorySessionStorageCache.has(key)) {
		return storageState.inMemorySessionStorageCache.get(key) ?? null;
	}
	if (!storage) {
		return storageState.inMemorySessionStorageCache.get(key) ?? null;
	}
	try {
		const val = storage.getItem(key);
		putInMemorySessionStorageCache(key, val);
		return val;
	} catch (err) {
		logStorageFallback("getSession", err);
		return storageState.inMemorySessionStorageCache.get(key) ?? null;
	}
}

export function safeSessionStorageSetItem(key: string, value: string, immediate = false): boolean {
	const storage = getUnderlyingSessionStorage();
	syncSessionStorageRef(storage);
	if (!storage) {
		putInMemorySessionStorageCache(key, value);
		return false;
	}
	// 1. Проверка на идентичность: исключаем паразитный дисковый I/O на медленных накопителях
	const currentCached = storageState.inMemorySessionStorageCache.get(key);
	const hasPending = storageState.pendingSessionDiskWrites.has(key);
	if (storageState.inMemorySessionStorageCache.has(key) && currentCached === value) {
		if (!hasPending || storageState.pendingSessionDiskWrites.get(key) === value) {
			return true;
		}
	}

	putInMemorySessionStorageCache(key, value);
	if (immediate) {
		storageState.pendingSessionDiskWrites.delete(key);
		try {
			storage.setItem(key, value);
			return true;
		} catch (err) {
			logStorageFallback("setSession", err);
			return false;
		}
	}
	storageState.pendingSessionDiskWrites.set(key, value);
	if (storageState.sessionDiskFlushTimer === null) {
		storageState.sessionDiskFlushTimer = setTimeout(() => {
			storageState.sessionDiskFlushTimer = null;
			scheduleIdleOrImmediate(() => flushPendingSessionStorageWrites());
		}, DISK_FLUSH_DEBOUNCE_MS);
		maybeUnrefTimer(storageState.sessionDiskFlushTimer);
	}
	return true;
}

export function safeSessionStorageRemoveItem(key: string): boolean {
	const alreadyNull =
		storageState.inMemorySessionStorageCache.has(key) &&
		storageState.inMemorySessionStorageCache.get(key) === null;
	const hadPending = storageState.pendingSessionDiskWrites.has(key);
	storageState.inMemorySessionStorageCache.set(key, null);
	storageState.pendingSessionDiskWrites.delete(key);
	const storage = getUnderlyingSessionStorage();
	syncSessionStorageRef(storage);
	if (!storage) return false;
	if (alreadyNull && !hadPending) {
		return true;
	}
	try {
		storage.removeItem(key);
		return true;
	} catch (err) {
		logStorageFallback("removeSession", err);
		return false;
	}
}

function matchesDefaultValueShape<T>(candidate: unknown, defaultValue: T): candidate is T {
	if (defaultValue === null || defaultValue === undefined) {
		return true;
	}
	if (Array.isArray(defaultValue)) {
		return Array.isArray(candidate);
	}
	if (isPlainRecord(defaultValue)) {
		return isPlainRecord(candidate);
	}
	if (typeof defaultValue === "number") {
		return typeof candidate === "number" && Number.isFinite(candidate);
	}
	return typeof candidate === typeof defaultValue;
}

/**
 * Чтение JSON из кэша памяти без синхронного дискового I/O (Anti-Freeze 5400 RPM).
 */
export function safeLocalStorageGetJson<T>(
	key: string,
	defaultValue: T,
	guard?: (value: unknown) => value is T,
): T {
	const raw = safeLocalStorageGetItem(key);
	if (!raw) return defaultValue;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (guard) {
			if (guard(parsed)) {
				return parsed;
			}
			logStorageFallback("getJsonGuard", new Error(`Stored JSON for "${key}" failed runtime validation`));
			return defaultValue;
		}
		if (matchesDefaultValueShape(parsed, defaultValue)) {
			return parsed;
		}
		logStorageFallback("getJsonShape", new Error(`Stored JSON for "${key}" does not match expected type`));
		return defaultValue;
	} catch (err) {
		logStorageFallback("getJson", err);
		return defaultValue;
	}
}

/**
 * Запись JSON с отложенным сбросом на диск (Debounced 400ms) для защиты HDD от фризов.
 */
export function safeLocalStorageSetJson(
	key: string,
	value: unknown,
	immediate = false,
): boolean {
	try {
		return safeLocalStorageSetItem(key, JSON.stringify(value), immediate);
	} catch (err) {
		logStorageFallback("setJson", err);
		return false;
	}
}

/**
 * Асинхронный неблокирующий парсинг больших JSON-строк (>32KB).
 * Для объемных сериализованных структур (каталоги услуг, история приемов, дампы)
 * задействует нативный поток декодирования браузера через Response.prototype.json(),
 * предотвращая просадку FPS и блокировку главного потока на 2-ядерных CPU картофельных ноутбуков.
 */
export async function parseJsonNonBlocking<T = unknown>(raw: string): Promise<unknown>;
export async function parseJsonNonBlocking<T>(
	raw: string,
	guard: (value: unknown) => value is T,
): Promise<T | null>;
export async function parseJsonNonBlocking<T = unknown>(
	raw: string,
	guard?: (value: unknown) => value is T,
): Promise<unknown> {
	if (!raw) return null;
	let parsed: unknown;
	// Для компактных строк синхронный JSON.parse быстрее, так как не имеет оверхеда Stream/Promise
	if (raw.length < 32768) {
		parsed = JSON.parse(raw);
	} else if (typeof Response !== "undefined") {
		try {
			parsed = await new Response(raw).json();
		} catch (err) {
			logStorageFallback("parseJsonNonBlockingStream", err);
			parsed = JSON.parse(raw);
		}
	} else {
		parsed = JSON.parse(raw);
	}
	if (guard) {
		if (!guard(parsed)) {
			logStorageFallback("parseJsonNonBlockingGuard", new Error("Parsed JSON failed runtime guard"));
			return null;
		}
		return parsed;
	}
	return parsed;
}

/**
 * Асинхронное получение значения из safeLocalStorage с автоматической проверкой резервного хранилища.
 */
export async function safeLocalStorageGetItemAsync(key: string): Promise<string | null> {
	const syncVal = safeLocalStorageGetItem(key);
	if (syncVal !== null) return syncVal;
	const idbVal = await getIdbStorageFallback(key);
	if (idbVal !== null) {
		putInMemoryStorageCache(key, idbVal);
		return idbVal;
	}
	return null;
}

/**
 * Асинхронное чтение JSON из safeLocalStorage с фоновым парсингом больших объемов и проверкой резервного хранилища.
 */
export async function safeLocalStorageGetJsonAsync<T>(
	key: string,
	defaultValue: T,
	guard?: (value: unknown) => value is T,
): Promise<T> {
	const raw = await safeLocalStorageGetItemAsync(key);
	if (!raw) return defaultValue;
	try {
		const parsed: unknown = await parseJsonNonBlocking(raw);
		if (parsed === null || parsed === undefined) {
			return defaultValue;
		}
		if (guard) {
			if (guard(parsed)) {
				return parsed;
			}
			logStorageFallback("getJsonAsyncGuard", new Error(`Stored JSON for "${key}" failed runtime validation`));
			return defaultValue;
		}
		if (matchesDefaultValueShape(parsed, defaultValue)) {
			return parsed;
		}
		logStorageFallback("getJsonAsyncShape", new Error(`Stored JSON for "${key}" does not match expected type`));
		return defaultValue;
	} catch (err) {
		logStorageFallback("getJsonAsync", err);
		return defaultValue;
	}
}
