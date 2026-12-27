/**
 * pwaUpdateReload.ts — Единый SSOT контролируемой перезагрузки оболочки при
 * применении обновления Service Worker или восстановлении после ChunkLoadError.
 *
 * Инварианты:
 * - Защищён скользящим окном `consumeOtaReloadBudget()` (макс. 2 перезагрузки за 60 с),
 *   чтобы не уйти в бесконечный цикл при сбое сети или прокси.
 * - Вызывается ТОЛЬКО после проверки черновиков (`isDirty === false`) либо явного клика пользователя.
 */

import { clientLogger } from "../services/logging/clientLogger";

export const OTA_RELOAD_GUARD_KEY = "dente_ota_reload_guard_v1";
export const OTA_RELOAD_WINDOW_MS = 60_000;
export const OTA_MAX_RELOADS_IN_WINDOW = 2;

export function consumeOtaReloadBudget(nowMs = Date.now()): {
	readonly allowed: boolean;
	readonly recentCount: number;
} {
	if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") {
		return { allowed: true, recentCount: 0 };
	}
	let raw: string | null = null;
	try {
		raw = window.sessionStorage.getItem(OTA_RELOAD_GUARD_KEY);
	} catch (err: unknown) {
		clientLogger.warn(
			"[OTA] Не удалось прочитать бюджет авто-перезагрузок из sessionStorage",
			err,
			{ module: "OTA" },
		);
		return { allowed: false, recentCount: OTA_MAX_RELOADS_IN_WINDOW };
	}
	let timestamps: number[] = [];
	if (raw) {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (Array.isArray(parsed)) {
				timestamps = parsed.filter(
					(t): t is number =>
						typeof t === "number" &&
						Number.isFinite(t) &&
						nowMs - t < OTA_RELOAD_WINDOW_MS,
				);
			}
		} catch (err: unknown) {
			clientLogger.warn(
				"[OTA] Повреждённое состояние бюджета авто-перезагрузок сброшено",
				err,
				{ module: "OTA" },
			);
			timestamps = [];
		}
	}
	if (timestamps.length >= OTA_MAX_RELOADS_IN_WINDOW) {
		return { allowed: false, recentCount: timestamps.length };
	}
	const next = [...timestamps, nowMs];
	try {
		window.sessionStorage.setItem(OTA_RELOAD_GUARD_KEY, JSON.stringify(next));
	} catch (err: unknown) {
		clientLogger.warn(
			"[OTA] Не удалось сохранить бюджет авто-перезагрузок в sessionStorage",
			err,
			{ module: "OTA" },
		);
		return { allowed: false, recentCount: timestamps.length };
	}
	return { allowed: true, recentCount: next.length };
}

export function performControlledAppReload(reloadFn?: () => void): void {
	if (reloadFn) {
		reloadFn();
		return;
	}
	if (typeof window !== "undefined") {
		window.location.reload();
	}
}
