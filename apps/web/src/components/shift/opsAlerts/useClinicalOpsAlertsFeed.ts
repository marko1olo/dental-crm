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
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly hasLoaded: boolean;
	readonly lastFetchedAt: number;
}

const DEFAULT_STALE_MS = 10_000;

let feedState: ClinicalOpsAlertsFeedState = {
	scopeKey: null,
	items: [],
	totalActiveCount: 0,
	clinicMode: null,
	isLoading: false,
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
			isLoading: false,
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
		isLoading: false,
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
}): Promise<void> {
	const scopeKey = readCurrentOpsAlertsScopeKey();
	ensureScope(scopeKey);

	if (inFlightPromise && inFlightScopeKey === scopeKey) {
		return inFlightPromise;
	}
	if (
		!options?.force &&
		feedState.hasLoaded &&
		Date.now() - feedState.lastFetchedAt < DEFAULT_STALE_MS
	) {
		return Promise.resolve();
	}

	feedState = {
		...feedState,
		isLoading: true,
		error: null,
	};
	notifySubscribers();

	inFlightScopeKey = scopeKey;
	const requestPromise = fetchClinicalOpsAlertsApi({
		status: "active",
		limit: 50,
		excludePatientReplies: true,
	})
		.then((res: ClinicalOpsAlertsResult) => {
			if (readCurrentOpsAlertsScopeKey() !== scopeKey) return;
			feedState = {
				scopeKey,
				items: res.items,
				totalActiveCount: res.totalActiveCount,
				clinicMode: res.clinicMode,
				isLoading: false,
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
	readonly error: string | null;
	readonly refresh: () => void;
	readonly acknowledge: (alertId: string) => Promise<void>;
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

	const acknowledge = useCallback(async (alertId: string) => {
		await acknowledgeClinicalOpsAlertInFeed(alertId);
	}, []);

	if (!enabled) {
		return {
			items: [],
			totalActiveCount: 0,
			clinicMode: null,
			isLoading: false,
			error: null,
			refresh,
			acknowledge,
		};
	}

	const current = feedState.scopeKey === scopeKey ? feedState : null;
	return {
		items: current?.items ?? [],
		totalActiveCount: current?.totalActiveCount ?? 0,
		clinicMode: current?.clinicMode ?? null,
		isLoading: current?.isLoading ?? false,
		error: current?.error ?? null,
		refresh,
		acknowledge,
	};
}
