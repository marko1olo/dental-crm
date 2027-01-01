/**
 * DENTE CRM — Offline-First Zustand Store
 *
 * Централизованное реактивное управление:
 * - Состоянием сети (Облако / LAN / Офлайн)
 * - Единой очередью мутаций (dente_clinic_outbox_v1)
 * - Черновиками медицинских карт, зубных формул, назначений, документов и чеков
 */

import { create } from "zustand";
import {
	INITIAL_NETWORK_STATE,
	type NetworkState,
} from "../utils/networkConnectivity";
import {
	clearSyncedOfflineMutations,
	deleteOfflineDraft,
	deleteOfflineMutation,
	type EnqueueMutationInput,
	enqueueOfflineMutation,
	getOfflineMutationById,
	getOfflineQueueMetrics,
	getPendingOfflineMutations,
	loadOfflineDraft,
	type MutationEntityType,
	type OfflineDraft,
	type OfflineMutation,
	type OfflineQueueMetrics,
	resetOfflineMutationForRetry,
	saveOfflineDraft,
	updateOfflineMutationStatus,
} from "../utils/offlineMutationQueue";
import { inMemoryDraftsMap } from "../services/offline/storage/idbMemory";
import { resolveActiveOfflineOrgScope } from "../lib/orgScope";
import { OfflineSyncService } from "../services/offline/offlineSyncService";
import { logger } from "../utils/logger";

export interface OfflineStore {
	networkState: NetworkState;
	setNetworkState: (
		val: NetworkState | ((prev: NetworkState) => NetworkState),
	) => void;

	pendingMutations: OfflineMutation[];
	pendingMutationCount: number;
	isSyncing: boolean;
	lastSyncAt: string | null;
	lastSyncError: string | null;
	activeOrganizationId: string | null;
	activeBranchId: string | null;
	setActiveBranchId: (branchId: string | null) => void;
	draftsByKey: Record<string, OfflineDraft>;
	metrics: OfflineQueueMetrics;

	refreshQueue: (filter?: {
		entityType?: MutationEntityType | undefined;
		organizationId?: string | undefined;
	}) => Promise<void>;

	enqueue: <T = unknown>(
		input: EnqueueMutationInput<T>,
	) => Promise<OfflineMutation<T>>;

	syncOutbox: (
		executor?: (mutation: OfflineMutation) => Promise<boolean>,
	) => Promise<{ syncedCount: number; failedCount: number }>;

	removeMutation: (mutationId: string) => Promise<void>;

	retryMutation: (
		mutationId: string,
		executor?: (mutation: OfflineMutation) => Promise<boolean>,
	) => Promise<{ synced: boolean; error?: string | undefined }>;

	saveDraft: <T = unknown>(
		draftKey: string,
		entityType: MutationEntityType,
		entityId: string,
		data: T,
		organizationId?: string | undefined,
	) => Promise<OfflineDraft<T>>;

	loadDraft: <T = unknown>(
		draftKey: string,
	) => Promise<OfflineDraft<T> | null>;

	deleteDraft: (draftKey: string) => Promise<void>;

	clearSynced: () => Promise<number>;
}

const initialMetrics: OfflineQueueMetrics = {
	pendingCount: 0,
	syncingCount: 0,
	failedCount: 0,
	syncedCount: 0,
	totalDrafts: 0,
};

function normalizeMutation(mutation: OfflineMutation<unknown>): OfflineMutation {
	return {
		mutationId: mutation.mutationId,
		idempotencyKey: mutation.idempotencyKey,
		payloadHash: mutation.payloadHash,
		entityType: mutation.entityType,
		entityId: mutation.entityId,
		action: mutation.action,
		endpoint: mutation.endpoint,
		payload: mutation.payload,
		timestamp: mutation.timestamp,
		timestampMs: mutation.timestampMs,
		organizationId: mutation.organizationId,
		mutationVector: mutation.mutationVector,
		authorUserId: mutation.authorUserId,
		status: mutation.status,
		retryCount: mutation.retryCount,
		...(mutation.syncingStartedAtMs !== undefined
			? { syncingStartedAtMs: mutation.syncingStartedAtMs }
			: {}),
		...(mutation.nextRetryAtMs !== undefined
			? { nextRetryAtMs: mutation.nextRetryAtMs }
			: {}),
		lastError: mutation.lastError,
	};
}

function normalizeDraft(draft: OfflineDraft<unknown>): OfflineDraft {
	return {
		draftKey: draft.draftKey,
		entityType: draft.entityType,
		entityId: draft.entityId,
		data: draft.data,
		updatedAt: draft.updatedAt,
		updatedAtMs: draft.updatedAtMs,
		organizationId: draft.organizationId,
		version: draft.version,
	};
}

export const useOfflineStore = create<OfflineStore>((set, get) => ({
	networkState: INITIAL_NETWORK_STATE,
	setNetworkState: (val) =>
		set((state) => ({
			networkState:
				typeof val === "function" ? val(state.networkState) : val,
		})),

	pendingMutations: [],
	pendingMutationCount: 0,
	isSyncing: false,
	lastSyncAt: null,
	lastSyncError: null,
	activeOrganizationId: null,
	activeBranchId: null,
	setActiveBranchId: (branchId) => {
		const trimmed = typeof branchId === "string" ? branchId.trim() : "";
		const normalized = trimmed.length > 0 && trimmed !== "all" ? trimmed : null;
		set((state) =>
			state.activeBranchId === normalized ? state : { activeBranchId: normalized },
		);
	},
	draftsByKey: {},
	metrics: initialMetrics,

	refreshQueue: async (filter) => {
		try {
			if (filter?.organizationId !== undefined) {
				set({ activeOrganizationId: filter.organizationId || null });
			}
			const effectiveOrgId = filter?.organizationId ?? get().activeOrganizationId ?? resolveActiveOfflineOrgScope();
			const pending = await getPendingOfflineMutations({
				...filter,
				organizationId: effectiveOrgId,
			});
			const metrics = await getOfflineQueueMetrics();
			set({
				pendingMutations: pending,
				pendingMutationCount: pending.length,
				metrics,
			});
		} catch (err) {
			logger.error("[offlineStore] refreshQueue failed", {
				error: err instanceof Error ? err.message : String(err),
			});
			set({
				lastSyncError: "Ошибка локального хранилища",
			});
		}
	},

	enqueue: async <T = unknown>(input: EnqueueMutationInput<T>) => {
		const mutation = await enqueueOfflineMutation<T>(input);
		const normalized = normalizeMutation(mutation);
		set((state) => {
			const alreadyQueued = state.pendingMutations.some(
				(item) => item.mutationId === normalized.mutationId,
			);
			const pendingMutations = alreadyQueued
				? state.pendingMutations.map((item) =>
						item.mutationId === normalized.mutationId ? normalized : item,
					)
				: [...state.pendingMutations, normalized];
			return {
				pendingMutations,
				pendingMutationCount: pendingMutations.length,
				metrics: {
					...state.metrics,
					pendingCount: alreadyQueued
						? state.metrics.pendingCount
						: state.metrics.pendingCount + 1,
				},
			};
		});
		return mutation;
	},

	syncOutbox: async (executor) => {
		const { isSyncing, networkState, activeOrganizationId } = get();
		const effectiveOrgId = activeOrganizationId ?? resolveActiveOfflineOrgScope();
		const orgFilter = { organizationId: effectiveOrgId };
		const isConnected = networkState.isOnline || networkState.isLan;
		if (isSyncing || !isConnected) {
			return { syncedCount: 0, failedCount: 0 };
		}

		set({ isSyncing: true, lastSyncError: null });
		let syncedCount = 0;
		let failedCount = 0;

		try {
			if (executor) {
				const pending = await getPendingOfflineMutations(orgFilter);

				for (const mutation of pending) {
					try {
						await updateOfflineMutationStatus(mutation.mutationId, "syncing");

						const success = await executor(mutation);

						if (success) {
							await updateOfflineMutationStatus(mutation.mutationId, "synced");
							syncedCount++;
						} else {
							await updateOfflineMutationStatus(
								mutation.mutationId,
								"failed",
								"Sync executor returned false",
							);
							failedCount++;
						}
					} catch (err) {
						const errorMsg =
							err instanceof Error ? err.message : "Sync failure";
						await updateOfflineMutationStatus(
							mutation.mutationId,
							"failed",
							errorMsg,
						);
						failedCount++;
					}
				}

				await clearSyncedOfflineMutations(effectiveOrgId);
			} else {
				const drainResult = await OfflineSyncService.getInstance().drainOutbox(
					activeOrganizationId ? { organizationId: activeOrganizationId } : undefined,
				);
				syncedCount =
					drainResult.appliedCount +
					drainResult.duplicateCount +
					drainResult.mergedCount;
				failedCount = drainResult.failedCount;

				if (drainResult.errors.length > 0 && syncedCount === 0) {
					const firstError = drainResult.errors[0];
					const errText =
						firstError?.error ||
						(firstError &&
						typeof firstError === "object" &&
						"message" in firstError &&
						typeof firstError.message === "string"
							? firstError.message
							: undefined) ||
						"Sync gateway batch drain failed";
					throw new Error(errText);
				}
			}

			const remaining = await getPendingOfflineMutations(orgFilter);
			const metrics = await getOfflineQueueMetrics();

			set({
				pendingMutations: remaining,
				pendingMutationCount: remaining.length,
				metrics,
				lastSyncAt: new Date().toISOString(),
				lastSyncError:
					failedCount > 0
						? `Не удалось синхронизировать операций: ${failedCount}`
						: null,
				isSyncing: false,
			});

			return { syncedCount, failedCount };
		} catch (err) {
			const errorMsg =
				err instanceof Error ? err.message : "General sync error";
			const remaining = await getPendingOfflineMutations(orgFilter).catch((refreshErr: unknown) => {
				logger.warn("[offlineStore] Failed to refresh pending mutations after sync error", refreshErr);
				return [];
			});
			const metrics = await getOfflineQueueMetrics().catch((metricsErr: unknown) => {
				logger.warn("[offlineStore] Failed to refresh queue metrics after sync error", metricsErr);
				return initialMetrics;
			});
			set({
				pendingMutations: remaining,
				pendingMutationCount: remaining.length,
				metrics,
				isSyncing: false,
				lastSyncError: errorMsg,
			});
			return { syncedCount, failedCount };
		}
	},

	removeMutation: async (mutationId: string) => {
		const orgId = get().activeOrganizationId ?? resolveActiveOfflineOrgScope();
		await deleteOfflineMutation(mutationId);
		const remaining = await getPendingOfflineMutations({ organizationId: orgId });
		const metrics = await getOfflineQueueMetrics();
		set({
			pendingMutations: remaining,
			pendingMutationCount: remaining.length,
			metrics,
		});
	},

	retryMutation: async (mutationId: string, executor) => {
		const { isSyncing, networkState } = get();
		const isConnected = networkState.isOnline || networkState.isLan;
		if (isSyncing) {
			return { synced: false, error: "Синхронизация уже выполняется" };
		}
		if (!isConnected) {
			return { synced: false, error: "Нет подключения к сети клиники" };
		}

		const existing = await getOfflineMutationById(mutationId);
		if (existing?.status === "quarantined") {
			await resetOfflineMutationForRetry(mutationId);
		} else {
			await updateOfflineMutationStatus(mutationId, "pending");
		}
		const result = await get().syncOutbox(executor);
		const stillPending = get().pendingMutations.some(
			(item) => item.mutationId === mutationId,
		);
		if (!stillPending && result.failedCount === 0) {
			return { synced: true };
		}
		const target = get().pendingMutations.find(
			(item) => item.mutationId === mutationId,
		);
		return {
			synced: !stillPending,
			error: target?.lastError ?? get().lastSyncError ?? undefined,
		};
	},

	saveDraft: async <T = unknown>(
		draftKey: string,
		entityType: MutationEntityType,
		entityId: string,
		data: T,
		organizationId?: string | undefined,
	) => {
		const existedBefore =
			Object.prototype.hasOwnProperty.call(get().draftsByKey, draftKey) ||
			inMemoryDraftsMap.has(draftKey);
		const draft = await saveOfflineDraft<T>(
			draftKey,
			entityType,
			entityId,
			data,
			organizationId,
		);
		const normalized = normalizeDraft(draft);
		set((state) => {
			const existedInState = Object.prototype.hasOwnProperty.call(
				state.draftsByKey,
				draftKey,
			);
			const nextDrafts = {
				...state.draftsByKey,
				[draftKey]: normalized,
			};
			const isOverwrite = existedBefore || existedInState;
			const nextTotalDrafts = isOverwrite
				? Math.max(state.metrics.totalDrafts, Object.keys(nextDrafts).length)
				: state.metrics.totalDrafts + 1;
			return {
				draftsByKey: nextDrafts,
				metrics: {
					...state.metrics,
					totalDrafts: nextTotalDrafts,
				},
			};
		});
		return draft;
	},

	loadDraft: async <T = unknown>(draftKey: string) => {
		const draft = await loadOfflineDraft<T>(draftKey);
		if (draft) {
			const normalized = normalizeDraft(draft);
			set((state) => ({
				draftsByKey: {
					...state.draftsByKey,
					[draftKey]: normalized,
				},
			}));
		}
		return draft;
	},

	deleteDraft: async (draftKey: string) => {
		const existedInRam = inMemoryDraftsMap.has(draftKey);
		await deleteOfflineDraft(draftKey);
		set((state) => {
			const existedInState = Object.prototype.hasOwnProperty.call(
				state.draftsByKey,
				draftKey,
			);
			const nextDrafts = { ...state.draftsByKey };
			delete nextDrafts[draftKey];
			const shouldDecrement = existedInState || existedInRam;
			return {
				draftsByKey: nextDrafts,
				metrics: {
					...state.metrics,
					totalDrafts: shouldDecrement
						? Math.max(0, state.metrics.totalDrafts - 1)
						: state.metrics.totalDrafts,
				},
			};
		});
	},

	clearSynced: async () => {
		const orgId = get().activeOrganizationId ?? resolveActiveOfflineOrgScope();
		const count = await clearSyncedOfflineMutations(orgId);
		const remaining = await getPendingOfflineMutations({ organizationId: orgId });
		const metrics = await getOfflineQueueMetrics();
		set({
			pendingMutations: remaining,
			pendingMutationCount: remaining.length,
			metrics,
		});
		return count;
	},
}));
