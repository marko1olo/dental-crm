/**
 * secureTokenStorageCore.ts — чистое ядро выбора хранилища auth-токенов (S10).
 *
 * Инвариант безопасности: auth-токены никогда не попадают в plaintext
 * SharedPreferences (@capacitor/preferences). На Android основным хранилищем
 * служит нативный плагин DenteSecureStorage (EncryptedSharedPreferences,
 * AES-256-GCM, ключ в Android Keystore); legacy-plaintext используется только
 * для однократной миграции старых токенов (прочитали → переложили в
 * зашифрованное хранилище → удалили plaintext). В браузере — sessionStorage.
 *
 * Ядро зависит только от переданных бэкендов (DI), поэтому тестируется
 * в изоляции без Capacitor.
 */

export interface SecureTokenStore {
	get(key: string): Promise<string | null>;
	set(key: string, value: string): Promise<void>;
	remove(key: string): Promise<void>;
}

export interface SecureTokenStorageDeps {
	/** Нативный EncryptedSharedPreferences (плагин DenteSecureStorage) — основной контур Android. */
	readonly secureStore?: SecureTokenStore | null;
	/** Legacy plaintext @capacitor/preferences — ТОЛЬКО для однократной миграции при чтении. */
	readonly legacyPlaintextStore?: SecureTokenStore | null;
	/** Браузерный фолбэк (sessionStorage). */
	readonly sessionStore?: SecureTokenStore | null;
}

export type SecureTokenReadSource =
	| "secure"
	| "migrated-from-plaintext"
	| "session"
	| "none";

export interface SecureTokenReadResult {
	readonly value: string | null;
	readonly source: SecureTokenReadSource;
}

export type SecureTokenWriteTarget = "secure" | "session" | "failed";

/**
 * Читает токен по приоритету: encrypted → legacy plaintext (с миграцией) → session.
 * Сбой зашифрованного хранилища (повреждённый Keystore) не «теряет» токен:
 * идём дальше по цепочке, но никогда не возвращаемся к записи в plaintext.
 */
export async function readSecureToken(
	deps: SecureTokenStorageDeps,
	key: string,
): Promise<SecureTokenReadResult> {
	if (deps.secureStore) {
		try {
			const value = await deps.secureStore.get(key);
			if (value !== null && value !== undefined && value !== "") {
				return { value, source: "secure" };
			}
		} catch {
			// Повреждённое хранилище — считаем токенов нет, миграция невозможна.
		}
	}

	if (deps.legacyPlaintextStore) {
		try {
			const value = await deps.legacyPlaintextStore.get(key);
			if (value !== null && value !== undefined && value !== "") {
				// Однократная миграция: в зашифрованное хранилище и удаление plaintext.
				if (deps.secureStore) {
					await deps.secureStore.set(key, value);
					await deps.legacyPlaintextStore.remove(key);
					return { value, source: "migrated-from-plaintext" };
				}
				return { value, source: "migrated-from-plaintext" };
			}
		} catch {
			// Legacy-хранилище недоступно — идём к session-фолбэку.
		}
	}

	if (deps.sessionStore) {
		try {
			const value = await deps.sessionStore.get(key);
			if (value !== null && value !== undefined && value !== "") {
				return { value, source: "session" };
			}
		} catch {
			// Session-хранилище недоступно — токенов нет.
		}
	}

	return { value: null, source: "none" };
}

/**
 * Пишет токен: encrypted store, при его отсутствии/сбое — session store.
 * Plaintext-хранилище для записи не используется никогда.
 */
export async function writeSecureToken(
	deps: SecureTokenStorageDeps,
	key: string,
	value: string,
): Promise<SecureTokenWriteTarget> {
	if (deps.secureStore) {
		try {
			await deps.secureStore.set(key, value);
			return "secure";
		} catch {
			// Сбой шифрованного хранилища — пробуем session-фолбэк ниже.
		}
	}
	if (deps.sessionStore) {
		try {
			await deps.sessionStore.set(key, value);
			return "session";
		} catch {
			// Падение ниже — в "failed".
		}
	}
	return "failed";
}

/** Удаляет токен из всех доступных хранилищ (идемпотентно). */
export async function deleteSecureToken(
	deps: SecureTokenStorageDeps,
	key: string,
): Promise<void> {
	const stores = [deps.secureStore, deps.legacyPlaintextStore, deps.sessionStore];
	for (const store of stores) {
		if (!store) continue;
		try {
			await store.remove(key);
		} catch {
			// Не мешаем удалить из остальных хранилищ.
		}
	}
}
