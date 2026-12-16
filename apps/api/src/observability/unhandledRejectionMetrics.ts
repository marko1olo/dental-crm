/**
 * unhandledRejectionMetrics.ts — глобальный процесс-уровень счётчик unhandled rejections.
 *
 * Подключается в watchdog-снапшот (SystemMetrics.unhandledRejections) и в
 * Prometheus-экспозицию (`dente_unhandled_rejections_total`). Счётчик живёт в
 * isolation: без зависимостей от db/fastify — можно инкрементить из любого
 * контекста (в т.ч. из process-level хендлера, где ALS/fastify недоступны).
 */

let unhandledRejectionCount = 0;

export function incrementUnhandledRejectionCount(): void {
	unhandledRejectionCount += 1;
}

export function getUnhandledRejectionCount(): number {
	return unhandledRejectionCount;
}

/** Для тестов. */
export function resetUnhandledRejectionCount(): void {
	unhandledRejectionCount = 0;
}
