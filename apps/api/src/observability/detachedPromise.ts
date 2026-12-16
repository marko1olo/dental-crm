/**
 * detachedPromise.ts — единый catch-хвост для плавающих (detached) промисов (R24 P0, F26).
 *
 * КОНТРАКТ: НЕ тихий проглот. Каждая ошибка плавающего промиса:
 *   1. логируется (error, санитизированный err + контекст + correlation ID, если есть);
 *   2. инкрементирует метрику `dente_unhandled_rejections_total`;
 *   3. процесс продолжает жить — fail-fast больше не срабатывает на фоновый воркер.
 *
 * Использование:
 *   void backgroundTask().catch(logAndCountRejection(logger, "Контекст операции", { key }));
 */

import { safeLogError } from "./logger.js";
import { incrementUnhandledRejectionCount } from "./unhandledRejectionMetrics.js";
import { getDbTelemetryStore } from "./dbTelemetry.js";

export interface DetachedPromiseLogger {
	error: (obj: unknown, msg: string) => void;
}

export function logAndCountRejection(
	logger: DetachedPromiseLogger,
	msg: string,
	context: Record<string, unknown> = {},
): (err: unknown) => void {
	return (err: unknown) => {
		const correlationId = getDbTelemetryStore()?.requestId ?? null;
		logger.error(
			{
				err: safeLogError(err),
				correlationId,
				...context,
			},
			`[F26] ${msg} (process stays alive)`,
		);
		incrementUnhandledRejectionCount();
	};
}
