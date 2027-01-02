/**
 * useDicomDaemonStatus.ts — Хук опроса статуса фонового демона автодетекта КТ
 * Mandate 8b: строго <= 120 строк.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchDicomDaemonPendingApi,
	fetchDicomDaemonStatusApi,
} from "../../../services/imagingApi";

export interface DicomDaemonStatusPayload {
	isRunning: boolean;
	enabled: boolean;
	watchPaths: string[];
	activeRoots: string[];
	lastScanAt: string | null;
	lastScanDurationMs: number;
	totalDiscoveredFolders: number;
	autoBoundCount: number;
	pendingReviewCount: number;
	unassignedCount: number;
}

function isAbortError(err: unknown): boolean {
	return (
		(err instanceof DOMException && err.name === "AbortError") ||
		(err instanceof Error && err.name === "AbortError")
	);
}

function isAuthDeniedError(err: unknown): boolean {
	if (err instanceof HttpResponseError) {
		return err.status === 401 || err.status === 403;
	}
	if (typeof err === "object" && err !== null && "status" in err) {
		const status = Reflect.get(err, "status");
		return status === 401 || status === 403;
	}
	return false;
}

export function useDicomDaemonStatus() {
	const [status, setStatus] = useState<DicomDaemonStatusPayload | null>(null);
	const [pendingCount, setPendingCount] = useState<number>(0);
	const [isLoading, setIsLoading] = useState<boolean>(false);
	const [error, setError] = useState<string | null>(null);
	const [isPollingStopped, setIsPollingStopped] = useState<boolean>(false);

	const abortRef = useRef<AbortController | null>(null);
	const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const authDeniedRef = useRef<boolean>(false);

	const stopPolling = useCallback(() => {
		if (intervalRef.current !== null) {
			clearInterval(intervalRef.current);
			intervalRef.current = null;
		}
	}, []);

	const fetchStatus = useCallback(async () => {
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		try {
			setIsLoading(true);
			const [statusRes, pendingRes] = await Promise.allSettled([
				fetchDicomDaemonStatusApi({ signal: controller.signal }),
				fetchDicomDaemonPendingApi({ signal: controller.signal }),
			]);
			if (controller.signal.aborted) return;

			let sawAuthDenied = false;
			const errors: string[] = [];

			if (statusRes.status === "fulfilled" && statusRes.value) {
				const val = statusRes.value;
				const activeRoots = val.activeRoots ?? val.watchPaths ?? [];
				const watchPaths = val.watchPaths ?? activeRoots;
				const isRunning = val.isRunning ?? val.enabled ?? false;
				setStatus({
					isRunning,
					enabled: val.enabled ?? isRunning,
					watchPaths,
					activeRoots,
					lastScanAt: val.lastScanAt ?? null,
					lastScanDurationMs: val.lastScanDurationMs ?? 0,
					totalDiscoveredFolders: val.totalDiscoveredFolders ?? 0,
					autoBoundCount: val.autoBoundCount ?? 0,
					pendingReviewCount: val.pendingReviewCount ?? 0,
					unassignedCount: val.unassignedCount ?? 0,
				});
			} else if (statusRes.status === "rejected" && !isAbortError(statusRes.reason)) {
				clientLogger.warn("[useDicomDaemonStatus] Daemon status request failed", statusRes.reason);
				if (isAuthDeniedError(statusRes.reason)) {
					sawAuthDenied = true;
				}
				errors.push(
					statusRes.reason instanceof Error && statusRes.reason.message
						? statusRes.reason.message
						: "Не удалось получить статус службы КТ",
				);
			}

			if (pendingRes.status === "fulfilled") {
				setPendingCount(pendingRes.value.count);
			} else if (!isAbortError(pendingRes.reason)) {
				clientLogger.warn("[useDicomDaemonStatus] Pending queue count request failed", pendingRes.reason);
				if (isAuthDeniedError(pendingRes.reason)) {
					sawAuthDenied = true;
				}
				errors.push(
					pendingRes.reason instanceof Error && pendingRes.reason.message
						? pendingRes.reason.message
						: "Не удалось получить очередь снимков КТ",
				);
			}

			if (sawAuthDenied) {
				authDeniedRef.current = true;
				setIsPollingStopped(true);
				stopPolling();
				setError("Нет доступа к службе автопоиска КТ");
			} else if (errors.length > 0) {
				setError(errors[0] ?? "Не удалось обновить статус службы КТ");
			} else {
				authDeniedRef.current = false;
				setIsPollingStopped(false);
				setError(null);
			}
		} catch (err: unknown) {
			if (isAbortError(err)) return;
			if (isAuthDeniedError(err)) {
				authDeniedRef.current = true;
				setIsPollingStopped(true);
				stopPolling();
				setError("Нет доступа к службе автопоиска КТ");
			} else {
				setError(err instanceof Error && err.message ? err.message : "Служба автопоиска КТ недоступна");
			}
			clientLogger.warn("[useDicomDaemonStatus] Daemon status poll failed (offline/unavailable)", err);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [stopPolling]);

	useEffect(() => {
		const startPolling = () => {
			authDeniedRef.current = false;
			setIsPollingStopped(false);
			stopPolling();
			void fetchStatus();
			intervalRef.current = setInterval(() => {
				if (authDeniedRef.current) {
					stopPolling();
					return;
				}
				void fetchStatus();
			}, 30000);
		};
		startPolling();
		const unsubAuth = onClinicEvent("auth:changed", startPolling);
		const unsubStaff = onClinicEvent("staff:switched", startPolling);
		return () => {
			unsubAuth();
			unsubStaff();
			abortRef.current?.abort();
			stopPolling();
		};
	}, [fetchStatus, stopPolling]);

	return { status, pendingCount, isLoading, error, isPollingStopped, fetchStatus };
}
