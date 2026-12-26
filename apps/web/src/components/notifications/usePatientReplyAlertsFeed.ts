/**
 * usePatientReplyAlertsFeed.ts — Единый реактивный источник (SSOT) оповещений
 * об ответах пациентов (`Decisions #9`) между `NotificationBell` и `PatientNotificationCenter`.
 *
 * Гарантирует:
 * - Ровно 1 сетевой запрос `/api/revenue/alerts/patient-replies` при одновременном
 *   монтировании колокольчика и полного центра уведомлений (0 дублей).
 * - Мгновенную синхронизацию счётчика колокольчика при «Принято» / «Подтвердить отписку» /
 *   «Оставить в рассылке» и при приходе WebSocket-события `PATIENT_REPLY_CLASSIFIED`.
 * - Полную очистку кеша при смене организации или явном сбросе (0 утечек между тенантами).
 */

import { useCallback, useEffect, useState } from "react";
import {
	acknowledgePatientReplyAlertApi,
	fetchPatientReplyAlertsApi,
	type PatientReplyAlertResolution,
	type PatientReplyAlertsResult,
} from "../../services/communicationsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import type { PatientReplyAlertDto } from "./patientReplyAlerts";

interface PatientReplyAlertsFeedState {
	readonly orgScope: string | null;
	readonly items: readonly PatientReplyAlertDto[];
	readonly clinicMode: string | null;
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly hasLoaded: boolean;
	readonly lastFetchedAt: number;
}

const DEFAULT_STALE_MS = 10_000;

let feedState: PatientReplyAlertsFeedState = {
	orgScope: null,
	items: [],
	clinicMode: null,
	isLoading: false,
	error: null,
	hasLoaded: false,
	lastFetchedAt: 0,
};

let inFlightPromise: Promise<void> | null = null;
let inFlightOrgScope: string | null = null;
const subscribers = new Set<() => void>();

function notifySubscribers(): void {
	for (const listener of subscribers) {
		listener();
	}
}

function readCurrentOrgScope(): string {
	if (typeof window === "undefined") return "ssr";
	try {
		return window.localStorage.getItem("dente_organization_id")?.trim() || "default";
	} catch (storageErr: unknown) {
		clientLogger.warn("[usePatientReplyAlertsFeed] localStorage unavailable", {
			message: storageErr instanceof Error ? storageErr.message : String(storageErr),
		});
		return "default";
	}
}

function ensureOrgScope(orgScope: string): void {
	if (feedState.orgScope !== orgScope) {
		feedState = {
			orgScope,
			items: [],
			clinicMode: null,
			isLoading: false,
			error: null,
			hasLoaded: false,
			lastFetchedAt: 0,
		};
		inFlightPromise = null;
		inFlightOrgScope = null;
	}
}

export function resetPatientReplyAlertsFeedForTests(): void {
	feedState = {
		orgScope: null,
		items: [],
		clinicMode: null,
		isLoading: false,
		error: null,
		hasLoaded: false,
		lastFetchedAt: 0,
	};
	inFlightPromise = null;
	inFlightOrgScope = null;
	subscribers.clear();
}

export function refreshPatientReplyAlertsFeed(options?: {
	readonly force?: boolean | undefined;
}): Promise<void> {
	const orgScope = readCurrentOrgScope();
	ensureOrgScope(orgScope);

	if (inFlightPromise && inFlightOrgScope === orgScope) {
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

	inFlightOrgScope = orgScope;
	const requestPromise = fetchPatientReplyAlertsApi({ status: "active", limit: 50 })
		.then((res: PatientReplyAlertsResult) => {
			if (readCurrentOrgScope() !== orgScope) return;
			feedState = {
				orgScope,
				items: res.items,
				clinicMode: res.clinicMode,
				isLoading: false,
				error: null,
				hasLoaded: true,
				lastFetchedAt: Date.now(),
			};
		})
		.catch((err: unknown) => {
			if (readCurrentOrgScope() !== orgScope) return;
			const message =
				err instanceof Error
					? err.message
					: "Не удалось загрузить ответы пациентов";
			clientLogger.warn("[usePatientReplyAlertsFeed] Alerts load failed", {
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
				inFlightOrgScope = null;
			}
			notifySubscribers();
		});

	inFlightPromise = requestPromise;
	return requestPromise;
}

export async function acknowledgePatientReplyAlertInFeed(
	alertId: string,
	resolution: PatientReplyAlertResolution = "acknowledged",
): Promise<void> {
	await acknowledgePatientReplyAlertApi(alertId, { resolution });
	feedState = {
		...feedState,
		items: feedState.items.filter((item) => item.id !== alertId),
		lastFetchedAt: Date.now(),
	};
	notifySubscribers();
}

export interface UsePatientReplyAlertsFeedResult {
	readonly items: readonly PatientReplyAlertDto[];
	readonly clinicMode: string | null;
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly refresh: () => void;
	readonly acknowledge: (
		alertId: string,
		resolution?: PatientReplyAlertResolution,
	) => Promise<void>;
}

export function usePatientReplyAlertsFeed(
	enabled: boolean,
): UsePatientReplyAlertsFeedResult {
	const [, setVersion] = useState(0);

	useEffect(() => {
		if (!enabled) return;
		const listener = () => setVersion((v) => v + 1);
		subscribers.add(listener);
		void refreshPatientReplyAlertsFeed({ force: false });
		return () => {
			subscribers.delete(listener);
		};
	}, [enabled]);

	const refresh = useCallback(() => {
		if (!enabled) return;
		void refreshPatientReplyAlertsFeed({ force: true });
	}, [enabled]);

	const acknowledge = useCallback(
		async (
			alertId: string,
			resolution: PatientReplyAlertResolution = "acknowledged",
		) => {
			await acknowledgePatientReplyAlertInFeed(alertId, resolution);
		},
		[],
	);

	if (!enabled) {
		return {
			items: [],
			clinicMode: null,
			isLoading: false,
			error: null,
			refresh,
			acknowledge,
		};
	}

	const orgScope = readCurrentOrgScope();
	const current = feedState.orgScope === orgScope ? feedState : null;
	return {
		items: current?.items ?? [],
		clinicMode: current?.clinicMode ?? null,
		isLoading: current?.isLoading ?? false,
		error: current?.error ?? null,
		refresh,
		acknowledge,
	};
}
