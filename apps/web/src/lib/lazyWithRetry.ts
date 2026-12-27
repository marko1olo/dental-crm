import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import { clientLogger } from "../services/logging/clientLogger";
import { hasDirtyVisitDraft } from "./chairsideSessionBarrier";
import {
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_GUARD_KEY,
	OTA_RELOAD_WINDOW_MS,
	consumeOtaReloadBudget,
	performControlledAppReload,
} from "./pwaUpdateReload";
import { isPlainRecord } from "../utils/typeGuards";

export {
	OTA_MAX_RELOADS_IN_WINDOW,
	OTA_RELOAD_GUARD_KEY,
	OTA_RELOAD_WINDOW_MS,
	consumeOtaReloadBudget,
};
export const CHUNK_RELOAD_DEFERRED_EVENT = "dente:chunk-reload-deferred";

/**
 * Типизированная ошибка отложенной перезагрузки чанка: бросается при ChunkLoadError,
 * когда у врача есть несохранённый черновик (isDirty === true), чтобы НЕ потерять ввод.
 */
export class ChunkReloadDeferredError extends Error {
	readonly code = "CHUNK_RELOAD_DEFERRED_DIRTY_DRAFT";
	readonly cause: unknown;

	constructor(originalError: unknown) {
		super(
			"Доступна обновлённая версия экрана. Сохраните несохранённый черновик и обновите страницу.",
		);
		this.name = "ChunkReloadDeferredError";
		this.cause = originalError;
	}
}

export interface LazyRetryOptions {
	/** Максимальное количество попыток (по умолчанию 3) */
	maxRetries?: number;
	/** Начальная задержка перед повтором в мс (по умолчанию 500) */
	intervalMs?: number;
	/** Множитель экспоненциального отката (по умолчанию 2) */
	backoffFactor?: number;
	/** Ключ для предотвращения повторных перезагрузок страницы */
	chunkReloadKey?: string;
	/** Callback при возникновении повторной попытки */
	onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
	/** Переопределение проверки несохранённого черновика (для DI в тестах) */
	isDirtyCheck?: () => boolean;
	/** Переопределение reload-действия (для DI в тестах) */
	reloadFn?: () => void;
	/** Переопределение текущего времени для бюджета reload (для тестов) */
	nowMsFn?: () => number;
}

/**
 * Определение слабых ПК с медленными HDD 5400 RPM и малым объемом RAM (<= 4GB).
 * На таких устройствах очередь дискового ввода-вывода (I/O) и подкачка страниц (swap)
 * вызывают периодические задержки чтения скриптов до 1-3 секунд.
 */
export function isLowSpecHardware(): boolean {
	if (typeof document !== "undefined") {
		const docEl = document.documentElement;
		if (
			docEl.getAttribute("data-low-spec") === "true" ||
			docEl.getAttribute("data-hardware-tier") === "low" ||
			docEl.getAttribute("data-hardware-tier") === "potato" ||
			docEl.getAttribute("data-perf-tier") === "low" ||
			docEl.getAttribute("data-perf-tier") === "potato" ||
			docEl.getAttribute("data-perf-state") === "degraded" ||
			docEl.getAttribute("data-ct-active") === "true" ||
			docEl.classList.contains("low-spec-mode")
		) {
			return true;
		}
	}
	if (typeof navigator !== "undefined") {
		if (
			typeof navigator.hardwareConcurrency === "number" &&
			navigator.hardwareConcurrency <= 4
		) {
			return true;
		}
		const deviceMemory: unknown = Reflect.get(navigator, "deviceMemory");
		if (typeof deviceMemory === "number" && deviceMemory <= 4) {
			return true;
		}
	}
	return false;
}

/**
 * Проверяет, является ли ошибка следствием сбоя чтения или загрузки чанка:
 * на медленном 5400 RPM HDD диск может не успеть отдать файл, либо после деплоя
 * обновился хэш в имени чанка.
 */
export function isChunkLoadError(error: unknown): boolean {
	if (!error) return false;
	const rawMessage =
		error instanceof Error
			? error.message
			: isPlainRecord(error) && typeof error.message === "string"
				? error.message
				: error;
	const message = String(rawMessage).toLowerCase();
	return (
		message.includes("loading chunk") ||
		message.includes("failed to fetch dynamically imported module") ||
		message.includes("error loading dynamically imported module") ||
		message.includes("importing a module script failed") ||
		message.includes("networkerror") ||
		message.includes("failed to load") ||
		message.includes("chunkloaderror") ||
		message.includes("load failed") ||
		message.includes("dynamically imported module") ||
		message.includes("unable to load") ||
		message.includes("error resolving module specifier") ||
		message.includes("timed out")
	);
}

/**
 * Обертка над динамическим импортом с автоматическим повтором при задержке I/O
 * на медленных накопителях (HDD) и кратковременных сбоях сети.
 */
export async function retryDynamicImport<T>(
	importer: () => Promise<T>,
	options: LazyRetryOptions = {},
): Promise<T> {
	const isLowSpec = isLowSpecHardware();
	const {
		maxRetries = isLowSpec ? 4 : 3,
		intervalMs = isLowSpec ? 600 : 500,
		backoffFactor = 2,
		chunkReloadKey,
		onRetry,
		isDirtyCheck = hasDirtyVisitDraft,
		reloadFn,
		nowMsFn = () => Date.now(),
	} = options;

	let lastError: unknown;

	for (let attempt = 0; attempt < maxRetries; attempt++) {
		try {
			return await importer();
		} catch (error) {
			lastError = error;

			if (attempt < maxRetries - 1) {
				const delay = Math.round(intervalMs * backoffFactor ** attempt);
				if (onRetry) {
					onRetry(attempt + 1, error, delay);
				}
				await new Promise((resolve) => setTimeout(resolve, delay));
			}
		}
	}

	// Если все попытки исчерпаны и это ошибка устаревшего чанка в браузере:
	// 1) не рвём несохранённый клинический ввод врача (isDirty === true),
	// 2) ограничиваем число авто-перезагрузок единым consumeOtaReloadBudget().
	if (
		isChunkLoadError(lastError) &&
		typeof window !== "undefined"
	) {
		let hasDirtyDraft = false;
		try {
			hasDirtyDraft = Boolean(isDirtyCheck());
		} catch (dirtyErr: unknown) {
			// Fail-safe: при ошибке чтения состояния черновика логируем и не делаем внезапный reload.
			clientLogger.warn(
				"[lazyWithRetry] Не удалось проверить несохранённый черновик — откладываем перезагрузку",
				dirtyErr,
				{ module: "ChunkLoader" },
			);
			hasDirtyDraft = true;
		}
		if (hasDirtyDraft) {
			if (typeof window.dispatchEvent === "function") {
				window.dispatchEvent(
					new CustomEvent(CHUNK_RELOAD_DEFERRED_EVENT, {
						detail: {
							reason: "dirty_draft",
							chunkReloadKey: chunkReloadKey ?? window.location?.pathname ?? "",
						},
					}),
				);
			}
			throw new ChunkReloadDeferredError(lastError);
		}
		const budget = consumeOtaReloadBudget(nowMsFn());
		if (budget.allowed) {
			performControlledAppReload(reloadFn);
			// Возвращаем вечный промис пока страница перезагружается, чтобы не взрывать Suspense / ErrorBoundary
			return new Promise<never>(() => {});
		}
	}

	throw lastError;
}

type LazyComponentConstraint = Parameters<typeof lazy>[0] extends (
	...args: unknown[]
) => Promise<{ default: infer C }>
	? C
	: never;

/**
 * Безопасная обертка над React.lazy с автоматическим повтором при задержках I/O.
 * Поддерживает как дефолтные экспорты, так и маппинг именованных:
 * lazyWithRetry(() => import("./ScheduleView").then(m => ({ default: m.ScheduleView })))
 */
export function lazyWithRetry<T extends LazyComponentConstraint>(
	importer: () => Promise<{ default: T }>,
	options?: LazyRetryOptions,
): LazyExoticComponent<T> {
	return lazy(() => retryDynamicImport(importer, options));
}

/**
 * Вспомогательный хелпер для именованных экспортов без ручного .then(m => ({ default: m.X }))
 */
export function lazyWithNamedRetry<
	TModule extends Record<string, unknown>,
	TKey extends keyof TModule,
>(
	importer: () => Promise<TModule>,
	exportName: TKey,
	options?: LazyRetryOptions,
): LazyExoticComponent<ComponentType<Record<string, unknown>>> {
	return lazy(async () => {
		const mod = await retryDynamicImport(importer, options);
		const component = mod[exportName] as ComponentType<Record<string, unknown>>;
		return { default: component };
	});
}

/**
 * Упреждающая фоновая предзагрузка чанка с защитой от сбоев I/O на медленных HDD 5400 RPM.
 * Позволяет заранее прогревать тяжелые модули в моменты простоя (idle).
 */
export function preloadWithRetry<T>(
	importer: () => Promise<T>,
	options?: LazyRetryOptions,
): Promise<T> {
	return retryDynamicImport(importer, options);
}

