import {
	hydrateCatalogsFromPersistentStorage,
	warmupStatutoryCatalogs,
} from "../lib/apiCacheEngine";
import { retryDynamicImport } from "../lib/lazyWithRetry";
import { prewarmOfflineCachesToRam } from "../services/offline/offlineStorage";
import {
	clinicalHotModulePreloaders,
	CLINICAL_WARMUP_PRIORITY_ORDER,
	type ClinicalHotModule,
} from "./viewPreloadersMap";
import { isLowSpecDevice } from "./preloadGraphPlan";
import { logger } from "../utils/logger";

export { hydrateCatalogsFromPersistentStorage, warmupStatutoryCatalogs };

const preloadedClinicalHotModules = new Set<ClinicalHotModule>();

/**
 * Прогрев клинических модулей горячего пути врача (расписание -> приём/ЭМК -> зубная формула -> касса/оплата -> документы)
 * и прогрев справочников (прейскурант, МКБ-10, шаблоны медкарт) в локальное хранилище и L1 RAM.
 * Выполняется строго во время покоя (requestIdleCallback / отложенный запуск с минимальным приоритетом),
 * исключая параллельную конкуренцию за медленный 5400 RPM HDD и фризы 2-ядерных CPU Celeron/Pentium.
 */
export function scheduleClinicalHotModulesWarmup(): (() => void) | undefined {
	if (typeof window === "undefined") return undefined;
	if (typeof document !== "undefined") {
		const docEl = document.documentElement;
		if (docEl.getAttribute("data-ct-active") === "true") {
			return undefined;
		}
	}

	let cancelled = false;
	let catalogTimerId: number | null = null;
	let catalogIdleId: number | null = null;
	let timerId: number | null = null;
	let idleId: number | null = null;
	let stepIndex = 0;

	const clearCatalogHandles = () => {
		if (catalogTimerId !== null) {
			window.clearTimeout(catalogTimerId);
			catalogTimerId = null;
		}
		if (catalogIdleId !== null && window.cancelIdleCallback) {
			window.cancelIdleCallback(catalogIdleId);
			catalogIdleId = null;
		}
	};

	const clearHandles = () => {
		if (timerId !== null) {
			window.clearTimeout(timerId);
			timerId = null;
		}
		if (idleId !== null && window.cancelIdleCallback) {
			window.cancelIdleCallback(idleId);
			idleId = null;
		}
	};

	// Фоновый прогрев и гидратация кэша справочников (прейскурант, МКБ-10, шаблоны медкарт) в L1 RAM во время простоя
	const runCatalogWarmup = () => {
		if (cancelled) return;
		void warmupStatutoryCatalogs().catch((err: unknown) => {
			logger.debug("[preload:warmup] warmupStatutoryCatalogs failed:", err);
		});
		void prewarmOfflineCachesToRam().catch((err: unknown) => {
			logger.debug("[preload:warmup] prewarmOfflineCachesToRam failed:", err);
		});
	};

	if (window.requestIdleCallback) {
		catalogIdleId = window.requestIdleCallback(
			() => {
				catalogIdleId = null;
				runCatalogWarmup();
			},
			{ timeout: 5000 },
		);
	} else {
		catalogTimerId = window.setTimeout(() => {
			catalogTimerId = null;
			runCatalogWarmup();
		}, 250);
	}

	const modulesToWarm = CLINICAL_WARMUP_PRIORITY_ORDER.filter(
		(key) => !preloadedClinicalHotModules.has(key),
	);

	if (!modulesToWarm.length) {
		return () => {
			cancelled = true;
			clearCatalogHandles();
		};
	}

	const lowSpec = isLowSpecDevice();

	const executeNext = () => {
		if (cancelled || stepIndex >= modulesToWarm.length) return;
		const modKey = modulesToWarm[stepIndex];
		stepIndex++;
		if (!modKey) return;

		if (!preloadedClinicalHotModules.has(modKey)) {
			preloadedClinicalHotModules.add(modKey);
			const preloader = clinicalHotModulePreloaders[modKey];
			if (preloader) {
				void retryDynamicImport(preloader, {
					maxRetries: 2,
					intervalMs: lowSpec ? 1500 : 1000,
					backoffFactor: 2,
				}).catch((error) => {
					preloadedClinicalHotModules.delete(modKey);
					logger.warn(
						`[preload:warmup] Ошибка фонового прогрева модуля ${modKey}:`,
						error,
					);
				});
			}
		}

		if (stepIndex < modulesToWarm.length && !cancelled) {
			// Дозируем нагрузку на диск: даем механическому 5400 RPM HDD время на спокойное чтение без конкуренции (3000 мс на lowSpec, 1200 мс на обычном ПК)
			scheduleNext(lowSpec ? 3000 : 1200);
		}
	};

	const scheduleNext = (delayMs: number) => {
		clearHandles();
		if (cancelled) return;

		timerId = window.setTimeout(() => {
			timerId = null;
			if (cancelled) return;

			if (window.requestIdleCallback) {
				idleId = window.requestIdleCallback(
					(deadline) => {
						idleId = null;
						if (cancelled) return;
						if (deadline.timeRemaining() > 10 || deadline.didTimeout) {
							executeNext();
						} else {
							// Главный поток занят — не забиваем Celeron CPU, пробуем через паузу
							scheduleNext(lowSpec ? 2500 : 1200);
						}
					},
					{ timeout: lowSpec ? 7000 : 3500 },
				);
			} else {
				executeNext();
			}
		}, delayMs);
	};

	// Начальный старт: 4000 мс на lowSpec / 1800 мс на обычном ПК, чтобы первый экран отрисовался без помех I/O
	scheduleNext(lowSpec ? 4000 : 1800);

	return () => {
		cancelled = true;
		clearCatalogHandles();
		clearHandles();
	};
}
