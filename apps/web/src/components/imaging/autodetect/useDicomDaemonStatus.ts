/**
 * useDicomDaemonStatus.ts — Хук опроса статуса фонового демона автодетекта КТ
 * Mandate 8b: строго <= 120 строк.
 */

import { useState, useEffect, useCallback, useRef } from "react";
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

export function useDicomDaemonStatus() {
	const [status, setStatus] = useState<DicomDaemonStatusPayload | null>(null);
	const [pendingCount, setPendingCount] = useState<number>(0);
	const [isLoading, setIsLoading] = useState<boolean>(false);

	const abortRef = useRef<AbortController | null>(null);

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
			}

			if (pendingRes.status === "fulfilled") {
				setPendingCount(pendingRes.value.count);
			}
		} catch (err: unknown) {
			if (err instanceof DOMException && err.name === "AbortError") return;
			clientLogger.warn("[useDicomDaemonStatus] Daemon status poll failed (offline/unavailable)", err);
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		void fetchStatus();
		const interval = setInterval(() => { void fetchStatus(); }, 30000);
		return () => {
			abortRef.current?.abort();
			clearInterval(interval);
		};
	}, [fetchStatus]);

	return { status, pendingCount, isLoading, fetchStatus };
}
