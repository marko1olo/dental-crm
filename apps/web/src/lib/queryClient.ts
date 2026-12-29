/**
 * apps/web/src/lib/queryClient.ts
 *
 * Единый канонический экземпляр QueryClient для React Query (TanStack Query) в DENTE CRM
 * с подключённым локальным IDB-адаптером для schedule.range, catalogs.* и bootstrap (Пакет F1-A).
 */
import React, { useContext, useEffect } from "react";
import { QueryClient, QueryClientContext, QueryClientProvider } from "@tanstack/react-query";
import { clientLogger } from "../services/logging/clientLogger.js";
import { getErrorStatus } from "./apiResponseHandler.js";
import { createIdbQueryPersister, type ClinicQueryPersister } from "./query/idbQueryPersister.js";

/**
 * Prevents React Query from double-retrying 502/503/504 (already handled with
 * bounded backoff in `resilientFetch`) or retrying deterministic 4xx errors.
 */
export function shouldRetryClinicQuery(failureCount: number, error: unknown): boolean {
	const status = getErrorStatus(error);
	if (status !== null) {
		if (status >= 400 && status < 500) return false;
		if (status === 502 || status === 503 || status === 504) return false;
	}
	return failureCount < 1;
}

export const denteQueryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 1000 * 60 * 5, // 5 минут
			gcTime: typeof document === "undefined" ? Infinity : 1000 * 60 * 30, // 30 минут (без 30m таймера в Node/SSR)
			retry: shouldRetryClinicQuery,
			retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30_000),
			retryOnMount: false,
			refetchOnWindowFocus: false,
		},
		mutations: {
			retry: 0,
			...(typeof document === "undefined" ? { gcTime: Infinity } : {}),
		},
	},
});

export const denteQueryPersister: ClinicQueryPersister = createIdbQueryPersister();

let persistenceInitPromise: Promise<number> | null = null;
let detachPersisterSubscription: (() => void) | null = null;

/**
 * Подключает персистенцию кэша (schedule.range, catalogs.*, bootstrap) в локальное IDB-хранилище
 * и гидратирует уже сохранённые данные в denteQueryClient.
 */
export function initDenteQueryPersistence(
	client: QueryClient = denteQueryClient,
	persister: ClinicQueryPersister = denteQueryPersister,
): Promise<number> {
	if (!detachPersisterSubscription) {
		detachPersisterSubscription = persister.attachToQueryClient(client);
	}
	if (!persistenceInitPromise) {
		persistenceInitPromise = persister.restoreClient(client).catch((error: unknown) => {
			clientLogger.warn(
				"Failed to restore React Query cache from local IDB storage",
				{ error: error instanceof Error ? error.message : String(error) },
				{ module: "QueryClient" },
			);
			return 0;
		});
	}
	return persistenceInitPromise;
}

/**
 * Безопасно очищает кэш React Query и локальное IDB-хранилище при смене клиники или выходе из аккаунта.
 * При передаче orgId удаляет только срез конкретной клиники; без orgId — очищает весь кэш.
 */
export async function clearClinicQueryCache(
	orgId?: string,
	client: QueryClient = denteQueryClient,
	persister: ClinicQueryPersister = denteQueryPersister,
): Promise<number> {
	const trimmedOrg = typeof orgId === "string" ? orgId.trim() : "";
	if (trimmedOrg) {
		return persister.clearOrgQueries(client, trimmedOrg);
	}
	await persister.clearAll(client);
	persistenceInitPromise = null;
	return 0;
}

/**
 * Сбрасывает ссылку на подписку персистенции (используется в unit-тестах и при unmount).
 */
export function resetDenteQueryPersistenceForTests(): void {
	if (detachPersisterSubscription) {
		detachPersisterSubscription();
		detachPersisterSubscription = null;
	}
	persistenceInitPromise = null;
}

/**
 * Безопасная обёртка: не создаёт дублирующий QueryClientProvider внутри живого дерева,
 * но обеспечивает единый denteQueryClient в изолированных unit-тестах без AppShell/App.
 */
export function DenteQueryClientProvider({ children }: { readonly children: React.ReactNode }) {
	const existingClient = useContext(QueryClientContext);

	useEffect(() => {
		if (existingClient || typeof window === "undefined") {
			return;
		}
		void initDenteQueryPersistence(denteQueryClient, denteQueryPersister);
	}, [existingClient]);

	if (existingClient) {
		return React.createElement(React.Fragment, null, children);
	}
	return React.createElement(QueryClientProvider, { client: denteQueryClient }, children);
}
