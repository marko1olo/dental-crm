/**
 * useClinicalOpsAlertsFeed.ts — Реактивный источник (SSOT) оперативных задач смены
 * (`GET /api/clinical/ops-alerts?status=active&limit=50&excludePatientReplies=true`).
 *
 * Гарантирует:
 * - Ключ кэша включает `orgScope` + `userId` + `role` из токена сотрудника
 *   (мгновенная очистка при смене клиники или переключении PIN врача/админа).
 * - Дедупликацию параллельных запросов и отсутствие авто-ретрай шторма при `429`/`5xx`.
 * - Мгновенную инвалидацию после закрытия задачи без перезагрузки страницы.
 */

import { useCallback, useEffect, useState } from "react";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { extractStaffTokenClaims } from "../../../lib/denteRequestHeaders";
import { resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import {
	acknowledgeClinicalOpsAlertApi,
	fetchClinicalOpsAlertsApi,
	type ClinicalOpsAlertDto,
	type ClinicalOpsAlertsResult,
} from "../../../services/clinicalOpsAlertsApi";
import { clientLogger } from "../../../services/logging/clientLogger";

interface ClinicalOpsAlertsFeedState {
	readonly scopeKey: string | null;
	readonly items: readonly ClinicalOpsAlertDto[];
	readonly totalActiveCount: number;
	readonly clinicMode: string | null;
	readonly requestedLimit: number;
	readonly isLoading: boolean;
	readonly isLoadingMore: boolean;
	readonly error: string | null;
	readonly hasLoaded: boolean;
	readonly lastFetchedAt: number;
}

export interface BatchAcknowledgeResult {
	readonly succeededIds: readonly string[];
	readonly failed: readonly { readonly id: string; readonly message: string }[];
}

const DEFAULT_STALE_MS = 10_000;
export const OPS_ALERTS_INITIAL_LIMIT = 50;
export const OPS_ALERTS_LIMIT_STEP = 50;
export const OPS_ALERTS_SERVER_MAX_LIMIT = 100;

function clampRequestedLimit(raw?: number): number {
	if (raw === undefined || !Number.isFinite(raw)) return OPS_ALERTS_INITIAL_LIMIT;
	return Math.max(OPS_ALERTS_INITIAL_LIMIT, Math.min(OPS_ALERTS_SERVER_MAX_LIMIT, Math.trunc(raw)));
}

let feedState: ClinicalOpsAlertsFeedState = {
	scopeKey: null,
	items: [],
	totalActiveCount: 0,
	clinicMode: null,
	requestedLimit: OPS_ALERTS_INITIAL_LIMIT,
	isLoading: false,
	isLoadingMore: false,
	error: null,
	hasLoaded: false,
	lastFetchedAt: 0,
};

let inFlightPromise: Promise<void> | null = null;
let inFlightScopeKey: string | null = null;
const subscribers = new Set<() => void>();

function notifySubscribers(): void {
	for (const listener of subscribers) {
		listener();
	}
}

export function readCurrentOpsAlertsScopeKey(): string {
	if (typeof window === "undefined") return "ssr";
	const orgScope = resolveActiveOfflineOrgScope();
	const token = readDenteStaffToken();
	if (!token) return `${orgScope}::anon`;
	const claims = extractStaffTokenClaims(token);
	return `${orgScope}::${claims.userId ?? ""}::${claims.role ?? ""}`;
}

function ensureScope(scopeKey: string): void {
	if (feedState.scopeKey !== scopeKey) {
		feedState = {
			scopeKey,
			items: [],
			totalActiveCount: 0,
			clinicMode: null,
			requestedLimit: OPS_ALERTS_INITIAL_LIMIT,
			isLoading: false,
			isLoadingMore: false,
			error: null,
			hasLoaded: false,
			lastFetchedAt: 0,
		};
		inFlightPromise = null;
		inFlightScopeKey = null;
	}
}

export function resetClinicalOpsAlertsFeedForTests(): void {
	feedState = {
		scopeKey: null,
		items: [],
		totalActiveCount: 0,
		clinicMode: null,
		requestedLimit: OPS_ALERTS_INITIAL_LIMIT,
		isLoading: false,
		isLoadingMore: false,
		error: null,
		hasLoaded: false,
		lastFetchedAt: 0,
	};
	inFlightPromise = null;
	inFlightScopeKey = null;
	subscribers.clear();
}

export function refreshClinicalOpsAlertsFeed(options?: {
	readonly force?: boolean | undefined;
	readonly limit?: number | undefined;
	readonly isLoadMore?: boolean | undefined;
}): Promise<void> {
	const scopeKey = readCurrentOpsAlertsScopeKey();
	ensureScope(scopeKey);
	const nextLimit = clampRequestedLimit(options?.limit ?? feedState.requestedLimit);

	if (inFlightPromise && inFlightScopeKey === scopeKey && !options?.isLoadMore) {
		return inFlightPromise;
	}
	if (
		!options?.force &&
		feedState.hasLoaded &&
		nextLimit <= feedState.requestedLimit &&
		Date.now() - feedState.lastFetchedAt < DEFAULT_STALE_MS
	) {
		return Promise.resolve();
	}

	feedState = {
		...feedState,
		requestedLimit: nextLimit,
		isLoading: true,
		isLoadingMore: Boolean(options?.isLoadMore),
		error: null,
	};
	notifySubscribers();

	inFlightScopeKey = scopeKey;
	const requestPromise = fetchClinicalOpsAlertsApi({
		status: "active",
		limit: nextLimit,
		excludePatientReplies: true,
	})
		.then((res: ClinicalOpsAlertsResult) => {
			if (readCurrentOpsAlertsScopeKey() !== scopeKey) return;
			feedState = {
				scopeKey,
				items: res.items,
				totalActiveCount: res.totalActiveCount,
				clinicMode: res.clinicMode,
				requestedLimit: nextLimit,
				isLoading: false,
				isLoadingMore: false,
				error: null,
				hasLoaded: true,
				lastFetchedAt: Date.now(),
			};
		})
		.catch((err: unknown) => {
			if (readCurrentOpsAlertsScopeKey() !== scopeKey) return;
			const message =
				err instanceof Error
					? err.message
					: "Не удалось загрузить задачи смены";
			clientLogger.warn("[useClinicalOpsAlertsFeed] Load failed", {
				message,
			});
			feedState = {
				...feedState,
				isLoading: false,
				isLoadingMore: false,
				error: message,
			};
		})
		.finally(() => {
			if (inFlightPromise === requestPromise) {
				inFlightPromise = null;
				inFlightScopeKey = null;
			}
			notifySubscribers();
		});

	inFlightPromise = requestPromise;
	return requestPromise;
}

export function loadMoreClinicalOpsAlertsInFeed(): Promise<void> {
	const scopeKey = readCurrentOpsAlertsScopeKey();
	ensureScope(scopeKey);
	const currentBase = Math.max(feedState.requestedLimit, feedState.items.length);
	const nextLimit = Math.min(OPS_ALERTS_SERVER_MAX_LIMIT, currentBase + OPS_ALERTS_LIMIT_STEP);
	if (nextLimit <= feedState.items.length) {
		return Promise.resolve();
	}
	return refreshClinicalOpsAlertsFeed({
		force: true,
		limit: nextLimit,
		isLoadMore: true,
	});
}

export async function acknowledgeBatchClinicalOpsAlertsInFeed(
	alertIds: readonly string[],
): Promise<BatchAcknowledgeResult> {
	const scopeKey = readCurrentOpsAlertsScopeKey();
	const uniqueIds = Array.from(new Set(alertIds.map((id) => id.trim()).filter(Boolean)));
	const succeededIds: string[] = [];
	const failed: Array<{ id: string; message: string }> = [];
	let sawConflict = false;

	for (const id of uniqueIds) {
		if (readCurrentOpsAlertsScopeKey() !== scopeKey) break;
		try {
			await acknowledgeClinicalOpsAlertApi(id);
			if (readCurrentOpsAlertsScopeKey() !== scopeKey) break;
			succeededIds.push(id);
			ensureScope(scopeKey);
			feedState = {
				...feedState,
				items: feedState.items.filter((item) => item.id !== id),
				totalActiveCount: Math.max(0, feedState.totalActiveCount - 1),
				lastFetchedAt: Date.now(),
			};
			notifySubscribers();
		} catch (err: unknown) {
			if (err instanceof HttpResponseError && err.status === 409) {
				sawConflict = true;
			}
			const message =
				err instanceof Error
					? err.message
					: "Не удалось закрыть задачу смены.";
			failed.push({ id, message });
			clientLogger.warn("[useClinicalOpsAlertsFeed] Batch acknowledge item failed", {
				alertId: id,
				message,
			});
		}
	}

	if (sawConflict && readCurrentOpsAlertsScopeKey() === scopeKey) {
		void refreshClinicalOpsAlertsFeed({ force: true, limit: feedState.requestedLimit });
	}
	return { succeededIds, failed };
}

export async function acknowledgeClinicalOpsAlertInFeed(
	alertId: string,
): Promise<void> {
	const scopeKey = readCurrentOpsAlertsScopeKey();
	try {
		await acknowledgeClinicalOpsAlertApi(alertId);
	} catch (err: unknown) {
		if (err instanceof HttpResponseError && err.status === 409) {
			// Задача устарела или закрыта автоматически — сразу синхронизируем список с сервером.
			if (readCurrentOpsAlertsScopeKey() === scopeKey) {
				void refreshClinicalOpsAlertsFeed({ force: true });
			}
		}
		throw err;
	}
	if (readCurrentOpsAlertsScopeKey() !== scopeKey) return;
	ensureScope(scopeKey);
	feedState = {
		...feedState,
		items: feedState.items.filter((item) => item.id !== alertId),
		totalActiveCount: Math.max(0, feedState.totalActiveCount - 1),
		lastFetchedAt: Date.now(),
	};
	notifySubscribers();
}

export interface UseClinicalOpsAlertsFeedResult {
	readonly items: readonly ClinicalOpsAlertDto[];
	readonly totalActiveCount: number;
	readonly clinicMode: string | null;
	readonly isLoading: boolean;
	readonly isLoadingMore: boolean;
	readonly hasMoreOnServer: boolean;
	readonly isCappedByServerLimit: boolean;
	readonly error: string | null;
	readonly refresh: () => void;
	readonly loadMore: () => void;
	readonly acknowledge: (alertId: string) => Promise<void>;
	readonly acknowledgeBatch: (alertIds: readonly string[]) => Promise<BatchAcknowledgeResult>;
}

export function useClinicalOpsAlertsFeed(
	enabled: boolean,
): UseClinicalOpsAlertsFeedResult {
	const [, setVersion] = useState(0);
	const scopeKey = enabled ? readCurrentOpsAlertsScopeKey() : "";

	useEffect(() => {
		if (!enabled) return;
		const listener = () => setVersion((v) => v + 1);
		subscribers.add(listener);
		void refreshClinicalOpsAlertsFeed({ force: false });
		const handleVisibilityChange = () => {
			if (typeof document !== "undefined" && document.visibilityState === "visible") {
				void refreshClinicalOpsAlertsFeed({ force: true });
			}
		};
		if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
			document.addEventListener("visibilitychange", handleVisibilityChange);
		}
		return () => {
			subscribers.delete(listener);
			if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
				document.removeEventListener("visibilitychange", handleVisibilityChange);
			}
		};
	}, [enabled, scopeKey]);

	const refresh = useCallback(() => {
		if (!enabled) return;
		void refreshClinicalOpsAlertsFeed({ force: true });
	}, [enabled]);

	const loadMore = useCallback(() => {
		if (!enabled) return;
		void loadMoreClinicalOpsAlertsInFeed();
	}, [enabled]);

	const acknowledge = useCallback(async (alertId: string) => {
		await acknowledgeClinicalOpsAlertInFeed(alertId);
	}, []);

	const acknowledgeBatch = useCallback(
		async (alertIds: readonly string[]) => acknowledgeBatchClinicalOpsAlertsInFeed(alertIds),
		[],
	);

	if (!enabled) {
		return {
			items: [],
			totalActiveCount: 0,
			clinicMode: null,
			isLoading: false,
			isLoadingMore: false,
			hasMoreOnServer: false,
			isCappedByServerLimit: false,
			error: null,
			refresh,
			loadMore,
			acknowledge,
			acknowledgeBatch,
		};
	}

	const current = feedState.scopeKey === scopeKey ? feedState : null;
	const items = current?.items ?? [];
	const totalActiveCount = current?.totalActiveCount ?? 0;
	const hasRemaining = totalActiveCount > items.length;
	return {
		items,
		totalActiveCount,
		clinicMode: current?.clinicMode ?? null,
		isLoading: current?.isLoading ?? false,
		isLoadingMore: current?.isLoadingMore ?? false,
		hasMoreOnServer: hasRemaining && items.length < OPS_ALERTS_SERVER_MAX_LIMIT,
		isCappedByServerLimit: hasRemaining && items.length >= OPS_ALERTS_SERVER_MAX_LIMIT,
		error: current?.error ?? null,
		refresh,
		loadMore,
		acknowledge,
		acknowledgeBatch,
	};
}
