/**
 * useAppUpdate.ts — Честное управление обновлениями Web/PWA (08V §7, ROT-UPD-003).
 *
 * Что делает:
 * 1. Опрашивает лёгкий `GET /api/health` (`appVersion`, `minSupportedClientVersion`, `migrationHead`)
 *    и проверяет наличие ожидающего Service Worker (`registration.waiting`).
 * 2. Не скачивает фиктивные ZIP-архивы и не подменяет версию в `localStorage`.
 * 3. Активирует новый Service Worker строго по явному действию пользователя (`DENTE_SKIP_WAITING`),
 *    защищая активный визит и кассу от внезапного разрыва, с бюджетом `consumeOtaReloadBudget()`.
 */

import { compareSemver } from "@dental/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../components/GlobalToast";
import {
	denteClientVersionHeaderName,
	resolveDenteClientVersion,
} from "../lib/denteRequestHeaders";
import {
	CHUNK_RELOAD_DEFERRED_EVENT,
} from "../lib/lazyWithRetry";
import {
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_GUARD_KEY,
	OTA_RELOAD_WINDOW_MS,
	consumeOtaReloadBudget,
	performControlledAppReload,
} from "../lib/pwaUpdateReload";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
	safeLocalStorageRemoveItem,
} from "../lib/safeLocalStorage";
import {
	DEFAULT_BASE_VERSION,
	MAX_CONSECUTIVE_CRASHES_BEFORE_ROLLBACK,
	STORAGE_KEYS,
	recordBootCrashAndCheckRollback,
} from "../lib/otaCrashGuard";
import { hasDirtyVisitDraft } from "../lib/chairsideSessionBarrier";
import { logger } from "../utils/logger";

export {
	DEFAULT_BASE_VERSION,
	MAX_CONSECUTIVE_CRASHES_BEFORE_ROLLBACK,
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_GUARD_KEY,
	OTA_RELOAD_WINDOW_MS,
	STORAGE_KEYS,
	consumeOtaReloadBudget,
	recordBootCrashAndCheckRollback,
};
export const OTA_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15 минут
export const OTA_STABILIZATION_TIME_MS = 10000; // 10 секунд до фиксации стабильной версии

/**
 * Безопасное чтение из localStorage с in-memory кэшированием (0 мс, анти-HDD фриз).
 */
export function safeGetStorage(key: string): string | null {
	return safeLocalStorageGetItem(key);
}

/**
 * Безопасная запись в localStorage.
 */
export function safeSetStorage(key: string, value: string): void {
	safeLocalStorageSetItem(key, value);
}

/**
 * Безопасное удаление из localStorage.
 */
export function safeRemoveStorage(key: string): void {
	safeLocalStorageRemoveItem(key);
}

/**
 * Получение реальной текущей версии веб-клиента (из сборки / runtime, без подмены в localStorage).
 */
export function getInstalledOtaVersion(): string {
	return resolveDenteClientVersion();
}

/**
 * Вычисление SHA-256 хеша для ArrayBuffer через Web Crypto API
 * или fallback для тестового окружения Node.js.
 */
export async function computeSha256(
	buffer: ArrayBuffer | Uint8Array,
): Promise<string> {
	if (
		typeof window !== "undefined" &&
		window.crypto &&
		window.crypto.subtle
	) {
		const rawBuffer: ArrayBuffer =
			buffer instanceof Uint8Array
				? Uint8Array.from(buffer).buffer
				: buffer;
		const hashBuffer = await window.crypto.subtle.digest(
			"SHA-256",
			rawBuffer,
		);
		const hashArray = Array.from(new Uint8Array(hashBuffer));
		return hashArray
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("");
	}

	try {
		const nodeCrypto = await import("node:crypto");
		const uint8 =
			buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
		return nodeCrypto
			.createHash("sha256")
			.update(uint8)
			.digest("hex");
	} catch (cryptoErr: unknown) {
		logger.warn("[OTA] Node crypto SHA-256 fallback unavailable:", cryptoErr);
		throw new Error(
			"Криптографический модуль SHA-256 недоступен в данном окружении",
		);
	}
}

/**
 * Регистрация успешного запуска приложения и сброс счётчика сбоев.
 */
export function markAppBootStable(): void {
	const currentVersion = getInstalledOtaVersion();
	safeSetStorage(STORAGE_KEYS.LAST_KNOWN_GOOD_VERSION, currentVersion);
	safeSetStorage(STORAGE_KEYS.CRASH_COUNT, "0");
	safeSetStorage(STORAGE_KEYS.LAST_BOOT_TIME, new Date().toISOString());
	logger.info(
		`[OTA] Версия ${currentVersion} стабильна и зафиксирована.`,
	);
}

/**
 * Ответ `GET /api/health` для проверки совместимости клиента и сервера.
 */
export interface HealthUpdateSnapshot {
	readonly appVersion: string;
	readonly minSupportedClientVersion: string;
	readonly migrationHead: string | null;
	readonly swWaiting: boolean;
	readonly updateAvailable: boolean;
	readonly updateRecommended: boolean;
}

function parseHealthUpdatePayload(raw: unknown): {
	readonly appVersion: string;
	readonly minSupportedClientVersion: string;
	readonly migrationHead: string | null;
} | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return null;
	}
	const appVersion = Reflect.get(raw, "appVersion");
	if (typeof appVersion !== "string" || appVersion.trim().length === 0) {
		return null;
	}
	const minRaw = Reflect.get(raw, "minSupportedClientVersion");
	const minSupportedClientVersion =
		typeof minRaw === "string" && minRaw.trim().length > 0
			? minRaw.trim()
			: appVersion.trim();
	const migrationRaw = Reflect.get(raw, "migrationHead");
	const migrationHead =
		typeof migrationRaw === "string" && migrationRaw.trim().length > 0
			? migrationRaw.trim()
			: null;
	return {
		appVersion: appVersion.trim(),
		minSupportedClientVersion,
		migrationHead,
	};
}

export interface WaitingServiceWorkerLike {
	postMessage: (message: unknown) => void;
}

export interface ServiceWorkerRegistrationLike {
	readonly waiting: WaitingServiceWorkerLike | null;
	update?: () => Promise<unknown>;
}

export interface ServiceWorkerContainerLike {
	getRegistration: () => Promise<ServiceWorkerRegistrationLike | undefined>;
}

/**
 * Безопасная проверка ожидающего Service Worker (`registration.waiting`).
 */
export async function detectWaitingServiceWorker(
	swContainer: ServiceWorkerContainerLike | undefined =
		typeof navigator !== "undefined" ? navigator.serviceWorker : undefined,
): Promise<WaitingServiceWorkerLike | null> {
	if (!swContainer || typeof swContainer.getRegistration !== "function") {
		return null;
	}
	try {
		const registration = await swContainer.getRegistration();
		if (!registration) return null;
		if (typeof registration.update === "function") {
			await registration.update();
		}
		return registration.waiting ?? null;
	} catch (swErr: unknown) {
		logger.warn("[OTA] Не удалось проверить ожидающий Service Worker", swErr);
		return null;
	}
}

/**
 * Параметры хука обновления Web/PWA.
 */
export interface UseAppUpdateOptions {
	pollIntervalMs?: number;
	notifyOnUpdate?: boolean;
	apiBaseUrl?: string;
	currentVersion?: string;
	fetchImpl?: typeof fetch;
	isDirtyCheck?: () => boolean;
	reloadFn?: () => void;
	swContainer?: ServiceWorkerContainerLike;
}

/**
 * Возвращаемый интерфейс хука обновления Web/PWA.
 */
export interface UseAppUpdateResult {
	currentVersion: string;
	latestVersion: string | null;
	minSupportedClientVersion: string | null;
	migrationHead: string | null;
	isChecking: boolean;
	swWaiting: boolean;
	updateAvailable: boolean;
	updateRecommended: boolean;
	deferredDueToDirtyDraft: boolean;
	lastCheckedAt: Date | null;
	error: string | null;
	checkForUpdates: () => Promise<HealthUpdateSnapshot | null>;
	applyUpdate: () => boolean;
	dismissUpdate: () => void;
}

/**
 * Хук честного отслеживания обновлений Web/PWA через `GET /api/health` и `registration.waiting`.
 */
export function useAppUpdate(
	options: UseAppUpdateOptions = {},
): UseAppUpdateResult {
	const {
		pollIntervalMs = OTA_POLL_INTERVAL_MS,
		notifyOnUpdate = true,
		apiBaseUrl,
		currentVersion: customCurrentVersion,
		fetchImpl = typeof window !== "undefined" ? window.fetch.bind(window) : fetch,
		isDirtyCheck = hasDirtyVisitDraft,
		reloadFn,
		swContainer = typeof navigator !== "undefined" ? navigator.serviceWorker : undefined,
	} = options;

	const [currentVersion] = useState<string>(() =>
		customCurrentVersion ?? getInstalledOtaVersion(),
	);
	const [latestVersion, setLatestVersion] = useState<string | null>(null);
	const [minSupportedClientVersion, setMinSupportedClientVersion] = useState<string | null>(null);
	const [migrationHead, setMigrationHead] = useState<string | null>(null);
	const [isChecking, setIsChecking] = useState<boolean>(false);
	const [swWaiting, setSwWaiting] = useState<boolean>(false);
	const [updateAvailable, setUpdateAvailable] = useState<boolean>(false);
	const [updateRecommended, setUpdateRecommended] = useState<boolean>(false);
	const [deferredDueToDirtyDraft, setDeferredDueToDirtyDraft] = useState<boolean>(false);
	const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
	const [error, setError] = useState<string | null>(null);

	const waitingWorkerRef = useRef<WaitingServiceWorkerLike | null>(null);
	const isMountedRef = useRef<boolean>(true);

	useEffect(() => {
		const timer = setTimeout(() => {
			markAppBootStable();
		}, OTA_STABILIZATION_TIME_MS);
		return () => clearTimeout(timer);
	}, []);

	useEffect(() => {
		if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
			return;
		}
		const onDeferred = () => {
			if (!isMountedRef.current) return;
			setDeferredDueToDirtyDraft(true);
			setUpdateAvailable(true);
			if (notifyOnUpdate) {
				showToast(
					"Доступна новая версия экрана — сохраните черновик и обновите страницу",
					"info",
					7000,
				);
			}
		};
		window.addEventListener(CHUNK_RELOAD_DEFERRED_EVENT, onDeferred);
		return () => {
			window.removeEventListener(CHUNK_RELOAD_DEFERRED_EVENT, onDeferred);
		};
	}, [notifyOnUpdate]);

	const checkForUpdates = useCallback(async (): Promise<HealthUpdateSnapshot | null> => {
		if (!isMountedRef.current) return null;
		setIsChecking(true);
		setError(null);

		try {
			const normalizedBase = apiBaseUrl?.trim().replace(/\/+$/, "");
			const healthUrl = normalizedBase
				? `${normalizedBase}/health`
				: "/api/health";

			const [response, waitingWorker] = await Promise.all([
				fetchImpl(healthUrl, {
					method: "GET",
					headers: {
						Accept: "application/json",
						"Cache-Control": "no-cache",
						[denteClientVersionHeaderName]: currentVersion,
					},
				}),
				detectWaitingServiceWorker(swContainer),
			]);

			if (!response.ok) {
				throw new Error(`Проверка обновлений вернула HTTP ${response.status}`);
			}

			const rawData: unknown = await response.json();
			const parsed = parseHealthUpdatePayload(rawData);
			if (!parsed) {
				throw new Error("Некорректный ответ проверки версии сервера");
			}

			if (!isMountedRef.current) return null;
			waitingWorkerRef.current = waitingWorker;
			const hasWaiting = waitingWorker !== null;
			const isClientOlderThanServer = compareSemver(currentVersion, parsed.appVersion) < 0;
			const isBelowMinimum = compareSemver(currentVersion, parsed.minSupportedClientVersion) < 0;
			const hasUpdate = hasWaiting || isClientOlderThanServer || isBelowMinimum;

			setLatestVersion(parsed.appVersion);
			setMinSupportedClientVersion(parsed.minSupportedClientVersion);
			setMigrationHead(parsed.migrationHead);
			setSwWaiting(hasWaiting);
			setUpdateAvailable(hasUpdate);
			setUpdateRecommended(isBelowMinimum);
			setLastCheckedAt(new Date());

			const dismissedVersion = safeGetStorage(STORAGE_KEYS.DISMISSED_VERSION);
			if (hasUpdate && notifyOnUpdate && dismissedVersion !== parsed.appVersion) {
				showToast(
					`Доступна новая версия DENTE (${parsed.appVersion}). Обновите страницу после сохранения работы.`,
					"info",
					6000,
				);
			}

			return {
				appVersion: parsed.appVersion,
				minSupportedClientVersion: parsed.minSupportedClientVersion,
				migrationHead: parsed.migrationHead,
				swWaiting: hasWaiting,
				updateAvailable: hasUpdate,
				updateRecommended: isBelowMinimum,
			};
		} catch (err) {
			if (!isMountedRef.current) return null;
			const message =
				err instanceof Error ? err.message : "Не удалось проверить обновления";
			logger.warn(`[OTA] Ошибка проверки обновлений: ${message}`);
			setError(message);
			return null;
		} finally {
			if (isMountedRef.current) {
				setIsChecking(false);
			}
		}
	}, [apiBaseUrl, currentVersion, fetchImpl, notifyOnUpdate, swContainer]);

	/**
	 * Явное применение обновления по клику пользователя:
	 * проверяет черновик, отправляет `DENTE_SKIP_WAITING` ожидающему SW и соблюдает reload-бюджет.
	 */
	const applyUpdate = useCallback((): boolean => {
		let dirty = false;
		try {
			dirty = Boolean(isDirtyCheck());
		} catch (dirtyErr: unknown) {
			logger.warn("[OTA] Не удалось проверить состояние черновика перед обновлением", dirtyErr);
			dirty = true;
		}
		if (dirty) {
			setDeferredDueToDirtyDraft(true);
			setError("Сохраните несохранённый черновик перед обновлением страницы.");
			return false;
		}

		setDeferredDueToDirtyDraft(false);
		safeRemoveStorage(STORAGE_KEYS.DISMISSED_VERSION);

		const waiting = waitingWorkerRef.current;
		if (waiting && typeof waiting.postMessage === "function") {
			try {
				waiting.postMessage({ type: "DENTE_SKIP_WAITING" });
			} catch (swErr: unknown) {
				logger.warn("[OTA] Не удалось отправить DENTE_SKIP_WAITING ожидающему SW", swErr);
			}
		}

		if (typeof window !== "undefined") {
			const reloadBudget = consumeOtaReloadBudget();
			if (!reloadBudget.allowed) {
				logger.warn("[OTA] Reload loop guard triggered — skipping automatic reload", {
					latestVersion,
					recentCount: reloadBudget.recentCount,
				});
				setError("Перезагрузка приостановлена, чтобы избежать повтора. Обновите страницу вручную.");
				return false;
			}
			performControlledAppReload(reloadFn);
		}
		return true;
	}, [isDirtyCheck, latestVersion, reloadFn]);

	const dismissUpdate = useCallback(() => {
		if (latestVersion) {
			safeSetStorage(STORAGE_KEYS.DISMISSED_VERSION, latestVersion);
		}
		setUpdateAvailable(false);
	}, [latestVersion]);

	useEffect(() => {
		isMountedRef.current = true;
		void checkForUpdates();

		const intervalTimer = setInterval(() => {
			if (typeof document !== "undefined" && document.hidden) {
				return;
			}
			void checkForUpdates();
		}, pollIntervalMs);

		const handleOnline = () => {
			logger.info("[OTA] Сеть восстановлена, проверка обновлений...");
			void checkForUpdates();
		};

		const handleVisibility = () => {
			if (typeof document !== "undefined" && document.visibilityState === "visible") {
				void checkForUpdates();
			}
		};

		if (typeof window !== "undefined") {
			window.addEventListener("online", handleOnline);
			document.addEventListener("visibilitychange", handleVisibility);
		}

		return () => {
			isMountedRef.current = false;
			clearInterval(intervalTimer);
			if (typeof window !== "undefined") {
				window.removeEventListener("online", handleOnline);
				document.removeEventListener("visibilitychange", handleVisibility);
			}
		};
	}, [checkForUpdates, pollIntervalMs]);

	return {
		currentVersion,
		latestVersion,
		minSupportedClientVersion,
		migrationHead,
		isChecking,
		swWaiting,
		updateAvailable,
		updateRecommended,
		deferredDueToDirtyDraft,
		lastCheckedAt,
		error,
		checkForUpdates,
		applyUpdate,
		dismissUpdate,
	};
}
