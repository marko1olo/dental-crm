/**
 * DENTE CRM — Hook for Comprehensive Offline-First Synchronization
 *
 * Предоставляет полный реактивный интерфейс:
 * - Мониторинг сети (Облако / LAN / Офлайн)
 * - Управление локальной очередью мутаций (Outbox) и черновиками в IndexedDB
 * - Автоматический бесшовный дренаж при восстановлении связи
 * - Ручной запуск синхронизации (syncNow) с экспоненциальным бэкоффом
 * - Отслеживание разрешенных конфликтов Field-Level LWW / CRDT
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
	type EnqueueMutationInput,
	type MutationEntityType,
	type OfflineDraft,
	type SyncBatchDrainOptions,
	type SyncBatchDrainResult,
	type SyncConflictEvent,
	offlineSyncService,
} from "../services/offline";
import { syncEngine } from "../services/sync/syncEngine";
import { useOfflineStore } from "../store/offlineStore";
import { useNetworkConnectivity } from "./useNetworkConnectivity";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSyncConflictEvent(value: unknown): value is SyncConflictEvent {
	return (
		isPlainObject(value) &&
		typeof value.mutationId === "string" &&
		typeof value.entityKind === "string" &&
		typeof value.entityId === "string" &&
		Array.isArray(value.conflicts) &&
		typeof value.appliedAt === "string"
	);
}

function isSyncBatchDrainResult(value: unknown): value is SyncBatchDrainResult {
	return (
		isPlainObject(value) &&
		typeof value.processedCount === "number" &&
		typeof value.appliedCount === "number" &&
		Array.isArray(value.conflicts) &&
		Array.isArray(value.errors)
	);
}

export interface UseOfflineSyncOptions extends SyncBatchDrainOptions {
	autoSyncOnReconnect?: boolean | undefined;
	autoRefreshIntervalMs?: number | undefined;
	onConflictResolved?: ((event: SyncConflictEvent) => void) | undefined;
	onSyncCompleted?: ((result: SyncBatchDrainResult) => void) | undefined;
}

export function useOfflineSync(options: UseOfflineSyncOptions = {}) {
	const {
		autoSyncOnReconnect = true,
		autoRefreshIntervalMs = 15000,
		onConflictResolved,
		onSyncCompleted,
		batchSize,
		maxRetries,
		baseBackoffMs,
		maxBackoffMs,
		jitter,
		organizationId,
		gatewayUrl,
		headers,
		fetchImpl,
	} = options;

	const { networkState, mode, label, badgeClass, rttMs, isOnline, isLan } =
		useNetworkConnectivity();

	const pendingMutations = useOfflineStore((state) => state.pendingMutations);
	const pendingMutationCount = useOfflineStore(
		(state) => state.pendingMutationCount,
	);
	const isStoreSyncing = useOfflineStore((state) => state.isSyncing);
	const lastSyncAt = useOfflineStore((state) => state.lastSyncAt);
	const lastSyncError = useOfflineStore((state) => state.lastSyncError);
	const metrics = useOfflineStore((state) => state.metrics);

	const enqueue = useOfflineStore((state) => state.enqueue);
	const refreshQueue = useOfflineStore((state) => state.refreshQueue);
	const saveDraft = useOfflineStore((state) => state.saveDraft);
	const loadDraft = useOfflineStore((state) => state.loadDraft);
	const deleteDraft = useOfflineStore((state) => state.deleteDraft);
	const clearSynced = useOfflineStore((state) => state.clearSynced);

	const [isServiceSyncing, setIsServiceSyncing] = useState(false);
	const [lastDrainResult, setLastDrainResult] =
		useState<SyncBatchDrainResult | null>(null);
	const [recentConflicts, setRecentConflicts] = useState<SyncConflictEvent[]>(
		[],
	);

	const isConnected = isOnline || isLan;
	const prevConnectedRef = useRef(isConnected);
	const syncMutexRef = useRef(false);
	const isSyncing = isStoreSyncing || isServiceSyncing;
	const isMountedRef = useRef(true);

	useEffect(() => {
		return () => {
			isMountedRef.current = false;
		};
	}, []);

	// 1. Подписка на события OfflineSyncService
	useEffect(() => {
		const unsubscribe = offlineSyncService.subscribe((event) => {
			if (!isMountedRef.current) return;
			if (event.type === "conflict" && isSyncConflictEvent(event.data)) {
				const conflict = event.data;
				setRecentConflicts((prev) => [conflict, ...prev].slice(0, 50));
				if (onConflictResolved) {
					onConflictResolved(conflict);
				}
			} else if (event.type === "complete" && isSyncBatchDrainResult(event.data)) {
				const result = event.data;
				setLastDrainResult(result);
				if (onSyncCompleted) {
					onSyncCompleted(result);
				}
			}
		});

		return () => {
			unsubscribe();
		};
	}, [onConflictResolved, onSyncCompleted]);

	// 2. Первичное обновление и периодический опрос очереди
	const refresh = useCallback(() => {
		return refreshQueue({ organizationId });
	}, [refreshQueue, organizationId]);

	useEffect(() => {
		void refresh();
		if (autoRefreshIntervalMs > 0) {
			const timer = setInterval(() => {
				if (typeof document !== "undefined" && document.hidden) {
					return; // Пропускаем опрос дисковой очереди на 5400 RPM HDD при скрытой вкладке
				}
				void refresh();
			}, autoRefreshIntervalMs);

			const onVisibilityChange = () => {
				if (typeof document !== "undefined" && !document.hidden) {
					void refresh();
				}
			};

			if (typeof document !== "undefined") {
				document.addEventListener("visibilitychange", onVisibilityChange);
			}

			return () => {
				clearInterval(timer);
				if (typeof document !== "undefined") {
					document.removeEventListener("visibilitychange", onVisibilityChange);
				}
			};
		}
	}, [refresh, autoRefreshIntervalMs]);

	// 3. Выполнение синхронизации (разрешено как при доступе к облаку, так и при локальной сети LAN клиники)
	const syncNow = useCallback(
		async (drainOptions?: SyncBatchDrainOptions): Promise<SyncBatchDrainResult> => {
			const liveNet = useOfflineStore.getState().networkState;
			const liveConnected = liveNet.isOnline || liveNet.isLan;
			if (!liveConnected && (!isOnline && !isLan || !liveNet.isOnline && !liveNet.isLan)) {
				return {
					processedCount: 0,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					failedCount: 0,
					conflicts: [],
					errors: [],
				};
			}

			// Предотвращение дублирующего состояния гонки параллельного дренажа
			if (syncMutexRef.current) {
				return {
					processedCount: 0,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					failedCount: 0,
					conflicts: [],
					errors: [],
				};
			}

			syncMutexRef.current = true;
			setIsServiceSyncing(true);
			try {
				const mergedOptions: SyncBatchDrainOptions = {
					batchSize,
					maxRetries,
					baseBackoffMs,
					maxBackoffMs,
					jitter,
					organizationId,
					gatewayUrl,
					headers,
					fetchImpl,
					...drainOptions,
				};

				// Единый двусторонний конвейер SyncEngine:
				// 1) Дренаж Outbox через TempIdChainCoordinator -> /api/sync/gateway
				// 2) Дельта-пулл GET /api/sync/pull?sinceSeq=... + применение tombstones + invalidation
				const biResult = await syncEngine.syncBidirectional(mergedOptions);
				const result: SyncBatchDrainResult = {
					processedCount: biResult.pushedBatch.processedCount,
					appliedCount: biResult.pushedBatch.appliedCount,
					duplicateCount: biResult.pushedBatch.duplicateCount,
					mergedCount: biResult.pushedBatch.mergedCount,
					rejectedCount: biResult.pushedBatch.rejectedCount,
					...(biResult.pushedBatch.quarantinedCount !== undefined
						? { quarantinedCount: biResult.pushedBatch.quarantinedCount }
						: {}),
					failedCount: biResult.pushedBatch.failedCount,
					conflicts: biResult.pushedBatch.conflicts,
					errors: biResult.pushedBatch.errors,
					...(biResult.pushedBatch.resolvedTempIds !== undefined
						? { resolvedTempIds: biResult.pushedBatch.resolvedTempIds }
						: {}),
					...(biResult.serverTime !== undefined ? { serverTime: biResult.serverTime } : {}),
				};

				await refresh();
				return result;
			} finally {
				syncMutexRef.current = false;
				if (isMountedRef.current) {
					setIsServiceSyncing(false);
				}
			}
		},
		[
			isOnline,
			isLan,
			batchSize,
			maxRetries,
			baseBackoffMs,
			maxBackoffMs,
			jitter,
			organizationId,
			gatewayUrl,
			headers,
			fetchImpl,
			refresh,
		],
	);

	// 4. Автоматический дренаж очереди при возвращении в сеть (Reconnect — Cloud или LAN)
	useEffect(() => {
		const wasConnected = prevConnectedRef.current;
		const nowConnected = isOnline || isLan;
		prevConnectedRef.current = nowConnected;

		if (!wasConnected && nowConnected && autoSyncOnReconnect && pendingMutationCount > 0) {
			void syncNow();
		}
	}, [isOnline, isLan, autoSyncOnReconnect, pendingMutationCount, syncNow]);

	// 5. Удобные обертки для мутаций и черновиков
	const enqueueMutation = useCallback(
		<T = unknown>(input: EnqueueMutationInput<T>) => {
			return enqueue<T>({
				...input,
				organizationId: input.organizationId ?? organizationId,
			});
		},
		[enqueue, organizationId],
	);

	const saveOfflineDraft = useCallback(
		<T = unknown>(
			draftKey: string,
			entityType: MutationEntityType,
			entityId: string,
			data: T,
		): Promise<OfflineDraft<T>> => {
			return saveDraft<T>(
				draftKey,
				entityType,
				entityId,
				data,
				organizationId,
			);
		},
		[saveDraft, organizationId],
	);

	return {
		networkState,
		mode,
		label,
		badgeClass,
		rttMs,
		isOnline,
		isLan,
		pendingMutations,
		pendingMutationCount,
		isSyncing,
		lastSyncAt,
		lastSyncError,
		lastDrainResult,
		recentConflicts,
		metrics,
		enqueueMutation,
		saveOfflineDraft,
		loadOfflineDraft: loadDraft,
		deleteOfflineDraft: deleteDraft,
		syncNow,
		refresh,
		clearSynced,
	};
}
