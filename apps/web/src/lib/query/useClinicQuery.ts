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
	parseJsonResponse,
	HttpResponseError,
	type JsonValidator,
} from "../apiResponseHandler.js";
import { denteClinicalReadHeaders } from "../denteRequestHeaders.js";
import { resolveApiUrl } from "../resolveApiUrl.js";
import {
	createCombinedAbortSignal,
	DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
	type CombinedAbortSignalResult,
} from "./combinedAbortSignal.js";

export {
	createCombinedAbortSignal,
	DEFAULT_CLINIC_QUERY_TIMEOUT_MS,
	type CombinedAbortSignalResult,
};

export interface ClinicQueryCustomResponseArgs {
	readonly signal: AbortSignal;
	readonly headers: Record<string, string>;
}

export interface FetchClinicQueryParams<TOutput> {
	readonly endpoint?: string | undefined;
	readonly responseFn?: ((args: ClinicQueryCustomResponseArgs) => Promise<Response>) | undefined;
	readonly responseSchema: JsonValidator<TOutput>;
	readonly signal?: AbortSignal | undefined;
	readonly timeoutMs?: number | undefined;
	readonly errorTitle?: string | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly unwrapEnvelope?: boolean | undefined;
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
		let response: Response;
		if (params.responseFn) {
			response = await params.responseFn({ signal, headers });
		} else if (params.endpoint !== undefined) {
			const targetUrl = resolveApiUrl(params.endpoint);
			response = await fetchImpl(targetUrl, {
				method: "GET",
				headers,
				signal,
			});
		} else {
			throw new HttpResponseError("Не указан адрес запроса клиники.", 400);
		}
		return await parseJsonResponse(
			response,
			params.responseSchema,
			params.errorTitle ?? "Не удалось загрузить данные клиники",
			{ unwrapEnvelope: params.unwrapEnvelope ?? true },
		);
	} finally {
		cleanup();
	}
}

export interface ClinicQueryOptions<TOutput, TSelected = TOutput> {
	readonly queryKey: QueryKey;
	readonly endpoint?: string | undefined;
	readonly responseFn?: ((args: ClinicQueryCustomResponseArgs) => Promise<Response>) | undefined;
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
	readonly unwrapEnvelope?: boolean | undefined;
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
				...(options.responseFn !== undefined ? { responseFn: options.responseFn } : {}),
				responseSchema: options.responseSchema,
				signal,
				timeoutMs: options.timeoutMs,
				errorTitle: options.errorTitle,
				headers: options.headers,
				fetchFn: options.fetchFn,
				unwrapEnvelope: options.unwrapEnvelope,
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
