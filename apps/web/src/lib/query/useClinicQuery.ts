/**
 * apps/web/src/lib/query/useClinicQuery.ts
 *
 * Типизированный хук чтения React Query для DENTE CRM (Пакет F1-A).
 * Автоматически прикладывает клинические заголовки (staffToken || clinicToken),
 * вешает AbortSignal.timeout против зависших соединений и строго валидирует
 * ответ через unwrapApiEnvelope + Zod / type guard без тихих заглушек.
 */

import { useContext } from "react";
import {
	QueryClientContext,
	useQuery,
	type QueryKey,
	type UseQueryOptions,
	type UseQueryResult,
} from "@tanstack/react-query";
import { denteQueryClient } from "../queryClient.js";
import {
	parseJsonEnvelope,
	type HttpResponseError,
	type JsonValidator,
} from "../apiResponseHandler.js";
import { denteClinicalReadHeaders } from "../denteRequestHeaders.js";
import { resolveApiUrl } from "../resolveApiUrl.js";

export const DEFAULT_CLINIC_QUERY_TIMEOUT_MS = 15_000;

export interface CombinedAbortSignalResult {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

/**
 * Безопасно объединяет внешний AbortSignal (отмена React Query) и таймаут
 * без утечки слушателей и таймеров в браузере и Node-тестах.
 */
export function createCombinedAbortSignal(
	externalSignal: AbortSignal | null | undefined,
	timeoutMs: number,
): CombinedAbortSignalResult {
	const safeTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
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
		controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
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
			externalSignal.addEventListener("abort", onExternalAbort, { once: true });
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

export interface FetchClinicQueryParams<TOutput> {
	readonly endpoint: string;
	readonly responseSchema: JsonValidator<TOutput>;
	readonly signal?: AbortSignal | undefined;
	readonly timeoutMs?: number | undefined;
	readonly errorTitle?: string | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

/**
 * Исполнитель сетевого запроса для useClinicQuery и prefetchQuery.
 * При !res.ok никогда не возвращает [] или null — всегда пробрасывает HttpResponseError.
 */
export async function fetchClinicQueryData<TOutput>(
	params: FetchClinicQueryParams<TOutput>,
): Promise<TOutput> {
	const fetchImpl =
		params.fetchFn ??
		(typeof window !== "undefined" && typeof window.fetch === "function"
			? window.fetch.bind(window)
			: globalThis.fetch);

	const { signal, cleanup } = createCombinedAbortSignal(
		params.signal,
		params.timeoutMs ?? DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
	);

	try {
		const headers = denteClinicalReadHeaders(params.headers ?? {});
		const targetUrl = resolveApiUrl(params.endpoint);
		const response = await fetchImpl(targetUrl, {
			method: "GET",
			headers,
			signal,
		});
		return await parseJsonEnvelope(
			response,
			params.responseSchema,
			params.errorTitle ?? "Не удалось загрузить данные клиники",
		);
	} finally {
		cleanup();
	}
}

export interface ClinicQueryOptions<TOutput, TSelected = TOutput> {
	readonly queryKey: QueryKey;
	readonly endpoint: string;
	readonly responseSchema: JsonValidator<TOutput>;
	readonly enabled?: boolean | undefined;
	readonly staleTime?: number | undefined;
	readonly gcTime?: number | undefined;
	readonly retry?: number | boolean | undefined;
	readonly timeoutMs?: number | undefined;
	readonly errorTitle?: string | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly select?: ((data: TOutput) => TSelected) | undefined;
	readonly initialData?:
		| UseQueryOptions<TOutput, HttpResponseError, TSelected>["initialData"]
		| undefined;
	readonly placeholderData?:
		| UseQueryOptions<TOutput, HttpResponseError, TSelected>["placeholderData"]
		| undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export function useClinicQuery<TOutput, TSelected = TOutput>(
	options: ClinicQueryOptions<TOutput, TSelected>,
): UseQueryResult<TSelected, HttpResponseError> {
	const activeQueryClient = useContext(QueryClientContext) ?? denteQueryClient;
	return useQuery<TOutput, HttpResponseError, TSelected>({
		queryKey: options.queryKey,
		queryFn: ({ signal }) =>
			fetchClinicQueryData({
				endpoint: options.endpoint,
				responseSchema: options.responseSchema,
				signal,
				timeoutMs: options.timeoutMs,
				errorTitle: options.errorTitle,
				headers: options.headers,
				fetchFn: options.fetchFn,
			}),
		...(options.enabled !== undefined ? { enabled: options.enabled } : {}),
		...(options.staleTime !== undefined ? { staleTime: options.staleTime } : {}),
		...(options.gcTime !== undefined ? { gcTime: options.gcTime } : {}),
		...(options.retry !== undefined ? { retry: options.retry } : {}),
		...(options.select !== undefined ? { select: options.select } : {}),
		...(options.initialData !== undefined ? { initialData: options.initialData } : {}),
		...(options.placeholderData !== undefined
			? { placeholderData: options.placeholderData }
			: {}),
	}, activeQueryClient);
}
