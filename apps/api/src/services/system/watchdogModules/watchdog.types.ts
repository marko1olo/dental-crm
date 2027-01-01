import type { sql } from "drizzle-orm";
import type { db } from "../../../db/client.js";
import { systemBackgroundJobs } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

export const MONITORED_PG_QUEUE_TABLES = [
	"system_background_jobs",
	"ai_jobs",
	"communication_outbox",
	"dente_telegram_outbox_delivery_receipts",
	"egisz_outbox",
	"fiscal_receipt_queue",
	"mdlp_outbox",
	"patient_duplicate_merge_queues",
] as const;

export const DISK_WARNING_AVAILABLE_BYTES = 2 * 1024 * 1024 * 1024;
export const DISK_CRITICAL_AVAILABLE_BYTES = 512 * 1024 * 1024;

export const DEFAULT_WARNING_THRESHOLD_RATIO = 0.8;
export const DEFAULT_CRITICAL_THRESHOLD_RATIO = 0.9;
export const DEFAULT_DB_PING_TIMEOUT_MS = 2000;
export const DEFAULT_DISK_STAT_TIMEOUT_MS = 2000;

export type HealthStatus = "healthy" | "warning" | "critical";

export interface MemoryMetrics {
	heapUsed: number;
	heapTotal: number;
	rss: number;
	external: number;
	arrayBuffers: number;
	heapSizeLimit: number;
	heapUsageRatio: number;
	heapUsagePercent: number;
	rssUsagePercentOfTotalMem: number;
	totalSystemMemory: number;
	freeSystemMemory: number;
	status: HealthStatus;
	warningThresholdPercent: number;
	criticalThresholdPercent: number;
	statusMessage: string;
}

export interface WatchdogPoolLike {
	readonly totalCount: number;
	readonly idleCount: number;
	readonly waitingCount: number;
	readonly options?: { readonly max?: number | undefined } | undefined;
	query: (queryText: string) => Promise<unknown>;
}

export interface WatchdogLegacyQueueSelectDb {
	select: (fields: {
		queueName: typeof systemBackgroundJobs.queueName;
		status: typeof systemBackgroundJobs.status;
		count: ReturnType<typeof sql<number>>;
	}) => {
		from: (table: typeof systemBackgroundJobs) => {
			groupBy: (
				col1: typeof systemBackgroundJobs.queueName,
				col2: typeof systemBackgroundJobs.status,
			) => Promise<
				Array<{
					queueName: string | null;
					status: string | null;
					count: number;
				}>
			>;
		};
	};
}

export interface WatchdogExecuteQueueDb {
	execute: (query: ReturnType<typeof sql>) => Promise<unknown>;
}

export type WatchdogQueueDbLike = typeof db | WatchdogLegacyQueueSelectDb | WatchdogExecuteQueueDb;

export function hasExecuteMethod(
	candidate: unknown,
): candidate is { execute: (query: ReturnType<typeof sql>) => Promise<unknown> } {
	return isPlainRecord(candidate) && typeof candidate.execute === "function";
}

export interface DatabasePoolMetrics {
	totalCount: number;
	idleCount: number;
	activeCount: number;
	waitingCount: number;
	maxConnections: number;
	utilizationRatio: number;
	status: HealthStatus;
	isResponsive: boolean;
	responseTimeMs: number | null;
	lastError: string | null;
}

export interface QueueBreakdown {
	pending: number;
	processing: number;
	deadLetter: number;
	failed: number;
	completed: number;
	cancelled: number;
}

export interface DiskMetrics {
	path: string;
	totalBytes: number;
	freeBytes: number;
	availableBytes: number;
	usedBytes: number;
	usedPercent: number;
	status: HealthStatus;
	statusMessage: string;
	lastError: string | null;
}

export interface QueueMetrics {
	totalJobs: number;
	pending: number;
	processing: number;
	deadLetter: number;
	failed: number;
	completed: number;
	cancelled: number;
	queues: Record<string, QueueBreakdown>;
	queueSubsystems?: Record<string, QueueBreakdown> | undefined;
	monitoredQueues?: readonly string[] | undefined;
	status: HealthStatus;
	lastError: string | null;
}

export interface SystemMetrics {
	timestamp: string;
	uptimeSeconds: number;
	status: HealthStatus;
	statusReason: string;
	environment: string;
	nodeVersion: string;
	pid: number;
	memory: MemoryMetrics;
	database: DatabasePoolMetrics;
	queues: QueueMetrics;
	disk?: DiskMetrics | undefined;
}

export interface StatfsSample {
	bsize: number;
	blocks: number;
	bfree: number;
	bavail: number;
}

export interface GetSystemMetricsOptions {
	customMemoryUsage?: NodeJS.MemoryUsage | undefined;
	customHeapLimit?: number | undefined;
	customPool?: WatchdogPoolLike | undefined;
	customDb?: WatchdogQueueDbLike | undefined;
	checkDbPing?: boolean | undefined;
	dbPingTimeoutMs?: number | undefined;
	warningThresholdRatio?: number | undefined;
	criticalThresholdRatio?: number | undefined;
	diskPath?: string | undefined;
	customStatfs?: ((targetPath: string) => Promise<StatfsSample>) | undefined;
	signal?: AbortSignal | undefined;
}

export interface ReadinessSnapshot {
	readonly ok: boolean;
	readonly dbReady: boolean;
	readonly migrationsOk: boolean;
	readonly appliedMigrationsCount: number;
	readonly latestMigration: string | null;
	readonly rlsGuardActive: boolean;
	readonly activeFiscalSagasCount: number | null;
	readonly activeKktPrintsCount: number | null;
	readonly activeOfflineLeasesCount: number | null;
	readonly error: string | null;
}

export interface QueueAggRow {
	queueName: string;
	subsystem: string;
	status: string;
	count: number;
}
