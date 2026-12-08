/**
 * DENTE CRM — Web Workers Module Exports & Factory Helpers
 */

import { clientLogger } from "../utils/logger";

export * from "../utils/math/mprMath";

export interface MprWorkerClientOptions {
	readonly workerUrl?: string | URL;
}

/**
 * Безопасная фабрика для создания экземпляра MPR Web Worker.
 * Проверяет доступность окружения Worker и автоматически конфигурирует модуль.
 */
export function createMprWorker(options?: MprWorkerClientOptions): Worker | null {
	if (typeof window === "undefined" || typeof Worker === "undefined") {
		return null;
	}

	try {
		const targetUrl = options?.workerUrl ?? new URL("./mprWorker.ts", import.meta.url);
		return new Worker(targetUrl, {
			type: "module",
		});
	} catch (err: unknown) {
		clientLogger.warn("[workers] Failed to create MPR worker", err);
		return null;
	}
}

export * from "./endoCanalWorker";
export * from "./endoWorkerBridge";
export * from "./offscreenBackgroundSlicerBridge";

export interface EndoCanalWorkerClientOptions {
	readonly workerUrl?: string | URL;
}

/**
 * Безопасная фабрика для создания экземпляра Endo Canal Web Worker.
 * Проверяет доступность окружения Worker и автоматически конфигурирует модуль.
 */
export function createEndoCanalWorker(options?: EndoCanalWorkerClientOptions): Worker | null {
	if (typeof window === "undefined" || typeof Worker === "undefined") {
		return null;
	}

	try {
		const targetUrl = options?.workerUrl ?? new URL("./endoCanalWorker.ts", import.meta.url);
		return new Worker(targetUrl, {
			type: "module",
		});
	} catch (err: unknown) {
		clientLogger.warn("[workers] Failed to create MPR worker", err);
		return null;
	}
}

