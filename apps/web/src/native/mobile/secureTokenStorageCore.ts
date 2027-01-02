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

import { logger } from "../../utils/logger";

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
	| "legacy-plaintext-unmigrated"
	| "session"
	| "none";

export interface SecureTokenReadResult {
	readonly value: string | null;
	readonly source: SecureTokenReadSource;
}

export type SecureTokenWriteTarget = "secure" | "session" | "failed";

export interface SecureTokenWriteResult {
	readonly success: boolean;
	readonly target: SecureTokenWriteTarget;
	readonly persisted: boolean;
	readonly storage: "secure_storage" | "session_fallback" | "none";
	readonly fallbackReason?: string | undefined;
}

function errorName(err: unknown): string {
	return err instanceof Error ? err.name : "UnknownError";
}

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
		} catch (err) {
			logger.warn("[SecureTokenStorage] storage.read_secure failed", {
				op: "storage.read_secure",
				errorName: errorName(err),
			});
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
				logger.warn("[SecureTokenStorage] storage.read_legacy_unmigrated", {
					op: "storage.read_legacy_unmigrated",
				});
				return { value, source: "legacy-plaintext-unmigrated" };
			}
		} catch (err) {
			logger.warn("[SecureTokenStorage] storage.migrate failed", {
				op: "storage.migrate",
				errorName: errorName(err),
			});
		}
	}

	if (deps.sessionStore) {
		try {
			const value = await deps.sessionStore.get(key);
			if (value !== null && value !== undefined && value !== "") {
				return { value, source: "session" };
			}
		} catch (err) {
			logger.warn("[SecureTokenStorage] storage.read_session failed", {
				op: "storage.read_session",
				errorName: errorName(err),
			});
		}
	}

	return { value: null, source: "none" };
}

/**
 * Пишет токен с явным мета-результатом (persisted/storage/fallbackReason):
 * encrypted store -> session store fallback (без тихой маскировки) -> failed.
 * Plaintext-хранилище для записи не используется никогда.
 */
export async function writeSecureTokenWithMeta(
	deps: SecureTokenStorageDeps,
	key: string,
	value: string,
): Promise<SecureTokenWriteResult> {
	let fallbackReason: string | undefined;
	if (deps.secureStore) {
		try {
			await deps.secureStore.set(key, value);
			return {
				success: true,
				target: "secure",
				persisted: true,
				storage: "secure_storage",
			};
		} catch (err) {
			fallbackReason = errorName(err);
			logger.warn("[SecureTokenStorage] storage.write_secure failed", {
				op: "storage.write_secure",
				errorName: fallbackReason,
			});
		}
	}
	if (deps.sessionStore) {
		try {
			await deps.sessionStore.set(key, value);
			return {
				success: true,
				target: "session",
				persisted: false,
				storage: "session_fallback",
				...(fallbackReason ? { fallbackReason } : {}),
			};
		} catch (err) {
			const sessionError = errorName(err);
			logger.warn("[SecureTokenStorage] storage.write_session failed", {
				op: "storage.write_session",
				errorName: sessionError,
			});
			return {
				success: false,
				target: "failed",
				persisted: false,
				storage: "none",
				fallbackReason: fallbackReason ?? sessionError,
			};
		}
	}
	return {
		success: false,
		target: "failed",
		persisted: false,
		storage: "none",
		...(fallbackReason ? { fallbackReason } : {}),
	};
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
	const result = await writeSecureTokenWithMeta(deps, key, value);
	return result.target;
}

/** Удаляет токен из всех доступных хранилищ (идемпотентно). */
export async function deleteSecureToken(
	deps: SecureTokenStorageDeps,
	key: string,
): Promise<void> {
	const stores: Array<readonly [string, SecureTokenStore | null | undefined]> = [
		["secure", deps.secureStore],
		["legacy", deps.legacyPlaintextStore],
		["session", deps.sessionStore],
	];
	for (const [storeName, store] of stores) {
		if (!store) continue;
		try {
			await store.remove(key);
		} catch (err) {
			logger.warn("[SecureTokenStorage] storage.remove failed", {
				op: "storage.remove",
				store: storeName,
				errorName: errorName(err),
			});
		}
	}
}
