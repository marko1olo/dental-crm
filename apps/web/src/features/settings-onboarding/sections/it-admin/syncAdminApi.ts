import { generateUuidV7 } from "@dental/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { resolveActiveClinicQueryOrgId } from "../../../../lib/query/clinicQueryKeys";
import {
	settingsGetJson,
	settingsMutateJson,
} from "../../../../services/settingsApi";

export type SyncReconcileEntityKind =
	| "patient"
	| "visit"
	| "visit_diary"
	| "odontogram_state"
	| "treatment_plan"
	| "patient_invoice"
	| "payment"
	| "refund";

export interface SyncReconcileMutationInput {
	readonly mutationId: string;
	readonly idempotencyKey: string;
	readonly entityKind: SyncReconcileEntityKind;
	readonly entityId: string;
	readonly action: "create" | "update" | "delete" | "upsert";
	readonly payload: Record<string, unknown>;
	readonly baseSnapshot?: Record<string, unknown> | undefined;
	readonly createdTempId?: string | undefined;
	readonly dependsOnTempIds?: readonly string[] | undefined;
	readonly clientTimestampLabel?: string | undefined;
}

const syncQueueMemoryBufferSchema = z.object({
	organizationId: z.string().optional(),
	pendingCount: z.number().int().nonnegative().default(0),
	processingCount: z.number().int().nonnegative().default(0),
	deadLetterCount: z.number().int().nonnegative().default(0),
	oldestEnqueuedAt: z.string().nullable().optional(),
});

const syncQueuePersistentJobsSchema = z.object({
	pending: z.number().int().nonnegative().default(0),
	processing: z.number().int().nonnegative().default(0),
	completed: z.number().int().nonnegative().default(0),
	failed: z.number().int().nonnegative().default(0),
	deadLetter: z.number().int().nonnegative().default(0),
	total: z.number().int().nonnegative().default(0),
});

const syncQueueStatsResponseSchema = z.object({
	organizationId: z.string().optional(),
	memoryBuffer: syncQueueMemoryBufferSchema.default({
		pendingCount: 0,
		processingCount: 0,
		deadLetterCount: 0,
	}),
	persistentJobs: syncQueuePersistentJobsSchema.default({
		pending: 0,
		processing: 0,
		completed: 0,
		failed: 0,
		deadLetter: 0,
		total: 0,
	}),
	recentIdempotencyRecordsCount: z.number().int().nonnegative().default(0),
	activeEntityVectorsCount: z.number().int().nonnegative().default(0),
	serverTime: z.string().optional(),
});
export type SyncQueueStatsDto = z.infer<typeof syncQueueStatsResponseSchema>;

const syncDeadLetterJobSchema = z.object({
	id: z.string(),
	taskName: z.string().optional().default("sync.process_push_batch"),
	status: z.string().optional().default("dead_letter"),
	attempts: z.number().int().nonnegative().optional().default(0),
	maxRetries: z.number().int().nonnegative().nullable().optional(),
	lastError: z.string().nullable().optional(),
	createdAt: z.string().nullable().optional(),
	updatedAt: z.string().nullable().optional(),
});
export type SyncDeadLetterJobDto = z.infer<typeof syncDeadLetterJobSchema>;

const syncRejectedRecordSchema = z.object({
	id: z.string(),
	entityKind: z.string().optional().default("patient"),
	entityId: z.string().optional().default(""),
	action: z.string().optional().default("rejected"),
	createdAt: z.string().nullable().optional(),
});
export type SyncRejectedRecordDto = z.infer<typeof syncRejectedRecordSchema>;

const syncDeadLetterResponseSchema = z.object({
	organizationId: z.string().optional(),
	deadLetterJobs: z.array(syncDeadLetterJobSchema).default([]),
	rejectedIdempotencyRecords: z.array(syncRejectedRecordSchema).default([]),
	totalDeadLetterCount: z.number().int().nonnegative().default(0),
});
export type SyncDeadLetterResponseDto = z.infer<typeof syncDeadLetterResponseSchema>;

const syncEntityVectorRowSchema = z.object({
	id: z.string(),
	entityKind: z.string(),
	entityId: z.string(),
	currentVersion: z.number().int().nonnegative().optional().default(1),
	lastMutationId: z.string().nullable().optional(),
	updatedAt: z.string().nullable().optional(),
});
export type SyncEntityVectorRowDto = z.infer<typeof syncEntityVectorRowSchema>;

const syncVectorsResponseSchema = z.object({
	organizationId: z.string().optional(),
	vectors: z.array(syncEntityVectorRowSchema).default([]),
	count: z.number().int().nonnegative().default(0),
});
export type SyncVectorsAuditResponseDto = z.infer<typeof syncVectorsResponseSchema>;

const syncReplayResponseSchema = z.object({
	success: z.boolean().optional().default(true),
	message: z.string().optional().default("Задача возвращена в очередь синхронизации"),
});

const syncRecoverStaleResponseSchema = z.object({
	organizationId: z.string().optional(),
	recovered: z.number().int().nonnegative().default(0),
	deadLettered: z.number().int().nonnegative().default(0),
	message: z.string().optional(),
});
export type SyncRecoverStaleResultDto = z.infer<typeof syncRecoverStaleResponseSchema>;

const syncReconcileResponseSchema = z
	.object({
		appliedCount: z.number().int().nonnegative().optional(),
		mergedCount: z.number().int().nonnegative().optional(),
		conflictCount: z.number().int().nonnegative().optional(),
		rejectedCount: z.number().int().nonnegative().optional(),
		results: z.array(z.unknown()).optional(),
	})
	.passthrough();
export type SyncReconcileResultDto = z.infer<typeof syncReconcileResponseSchema>;

export async function fetchSyncQueueStats(
	signal?: AbortSignal,
): Promise<SyncQueueStatsDto> {
	return settingsGetJson(
		"/api/sync/admin/queue/stats",
		(d) => syncQueueStatsResponseSchema.safeParse(d),
		{ ...(signal ? { signal } : {}) },
		"Не удалось загрузить состояние очереди синхронизации",
	);
}

export async function fetchSyncDeadLetterQueue(
	limit = 20,
	signal?: AbortSignal,
): Promise<SyncDeadLetterResponseDto> {
	return settingsGetJson(
		`/api/sync/admin/dlq?limit=${encodeURIComponent(String(limit))}`,
		(d) => syncDeadLetterResponseSchema.safeParse(d),
		{ ...(signal ? { signal } : {}) },
		"Не удалось загрузить неотправленные записи синхронизации",
	);
}

export async function fetchSyncEntityVectors(
	options: {
		readonly limit?: number | undefined;
		readonly entityKind?: SyncReconcileEntityKind | undefined;
		readonly signal?: AbortSignal | undefined;
	} = {},
): Promise<SyncVectorsAuditResponseDto> {
	const params = new URLSearchParams();
	params.set("limit", String(options.limit ?? 20));
	if (options.entityKind) {
		params.set("entityKind", options.entityKind);
	}
	return settingsGetJson(
		`/api/sync/admin/vectors?${params.toString()}`,
		(d) => syncVectorsResponseSchema.safeParse(d),
		{ ...(options.signal ? { signal: options.signal } : {}) },
		"Не удалось загрузить журнал версий синхронизации",
	);
}

export async function replaySyncAdminJob(
	jobId: string,
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{ readonly success: boolean; readonly message: string }> {
	return settingsMutateJson(
		"POST",
		"/api/sync/admin/replay",
		{ jobId },
		(d) => syncReplayResponseSchema.safeParse(d),
		{
			idempotencyKey: options?.idempotencyKey ?? generateUuidV7(),
			...(options?.signal ? { signal: options.signal } : {}),
		},
		"Не удалось перезапустить задачу синхронизации",
	);
}

export async function recoverStaleSyncTasks(
	staleThresholdMs?: number,
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<SyncRecoverStaleResultDto> {
	const body =
		typeof staleThresholdMs === "number" && Number.isFinite(staleThresholdMs)
			? { staleThresholdMs: Math.trunc(staleThresholdMs) }
			: {};
	return settingsMutateJson(
		"POST",
		"/api/sync/admin/recover-stale",
		body,
		(d) => syncRecoverStaleResponseSchema.safeParse(d),
		{
			idempotencyKey: options?.idempotencyKey ?? generateUuidV7(),
			...(options?.signal ? { signal: options.signal } : {}),
		},
		"Не удалось вернуть зависшие задачи синхронизации",
	);
}

export async function reconcileOfflineSyncBatch(
	mutations: readonly SyncReconcileMutationInput[],
	options?: {
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<SyncReconcileResultDto> {
	return settingsMutateJson(
		"POST",
		"/api/sync/reconcile",
		{ mutations },
		(d) => syncReconcileResponseSchema.safeParse(d),
		{
			idempotencyKey: options?.idempotencyKey ?? generateUuidV7(),
			...(options?.signal ? { signal: options.signal } : {}),
		},
		"Не удалось сверить локальные изменения с сервером",
	);
}

export function useSyncAdminStatsQuery() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "sync-stats"],
		queryFn: ({ signal }) => fetchSyncQueueStats(signal),
		staleTime: 15_000,
		retry: false,
	});
}

export function useSyncDeadLetterQuery() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "sync-dlq"],
		queryFn: ({ signal }) => fetchSyncDeadLetterQueue(20, signal),
		staleTime: 15_000,
		retry: false,
	});
}

export function useSyncEntityVectorsQuery(enabled: boolean) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "sync-vectors"],
		queryFn: ({ signal }) => fetchSyncEntityVectors({ limit: 20, signal }),
		enabled,
		staleTime: 15_000,
		retry: false,
	});
}

export function useReplaySyncJobMutation() {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();
	return useMutation({
		mutationFn: (jobId: string) => replaySyncAdminJob(jobId),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "sync-stats"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "sync-dlq"],
			});
		},
	});
}

export function useRecoverStaleSyncMutation() {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();
	return useMutation({
		mutationFn: (staleThresholdMs?: number) => recoverStaleSyncTasks(staleThresholdMs),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "sync-stats"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "it-admin", "sync-dlq"],
			});
		},
	});
}
