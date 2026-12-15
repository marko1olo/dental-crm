export const DEFAULT_CLINIC_QUERY_TIMEOUT_MS = 15_000;

export interface CombinedAbortSignalResult {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

/**
 * Безопасно объединяет внешний AbortSignal и таймаут
 * без утечки слушателей и таймеров в браузере и Node-тестах.
 */
export function createCombinedAbortSignal(
	externalSignal: AbortSignal | null | undefined,
	timeoutMs: number,
): CombinedAbortSignalResult {
	const safeTimeoutMs =
		Number.isFinite(timeoutMs) && timeoutMs > 0
			? timeoutMs
			: DEFAULT_CLINIC_QUERY_TIMEOUT_MS;

	if (
		typeof AbortSignal !== "undefined" &&
		typeof AbortSignal.timeout === "function" &&
		typeof AbortSignal.any === "function"
	) {
		const timeoutSignal = AbortSignal.timeout(safeTimeoutMs);
		const signal = externalSignal
			? AbortSignal.any([externalSignal, timeoutSignal])
			: timeoutSignal;
		return {
			signal,
			cleanup: () => {
				// Нативные AbortSignal.timeout / AbortSignal.any освобождаются движком
			},
		};
	}

	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
		controller.abort(
			new DOMException("The operation timed out.", "TimeoutError"),
		);
	}, safeTimeoutMs);
	if (
		typeof timer === "object" &&
		timer !== null &&
		"unref" in timer &&
		typeof timer.unref === "function"
	) {
		timer.unref();
	}

	const onExternalAbort = () => {
		controller.abort(externalSignal?.reason);
	};

	if (externalSignal) {
		if (externalSignal.aborted) {
			controller.abort(externalSignal.reason);
		} else {
			externalSignal.addEventListener("abort", onExternalAbort, {
				once: true,
			});
		}
	}

	const cleanup = () => {
		if (timer) {
			clearTimeout(timer);
			timer = null;
		}
		if (externalSignal) {
			externalSignal.removeEventListener("abort", onExternalAbort);
		}
	};

	return { signal: controller.signal, cleanup };
}
