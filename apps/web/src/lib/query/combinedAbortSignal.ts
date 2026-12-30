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
	if (externalSignal?.aborted) {
		const controller = new AbortController();
		controller.abort(externalSignal.reason);
		return {
			signal: controller.signal,
			cleanup: () => {},
		};
	}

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
	let timer: ReturnType<typeof setTimeout> | null = null;
	let cleaned = false;

	const cleanup = () => {
		if (cleaned) return;
		cleaned = true;
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		if (externalSignal) {
			externalSignal.removeEventListener("abort", onExternalAbort);
		}
	};

	const onExternalAbort = () => {
		const reason = externalSignal?.reason;
		cleanup();
		controller.abort(reason);
	};

	if (externalSignal) {
		externalSignal.addEventListener("abort", onExternalAbort, {
			once: true,
		});
	}

	timer = setTimeout(() => {
		cleanup();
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

	return { signal: controller.signal, cleanup };
}
