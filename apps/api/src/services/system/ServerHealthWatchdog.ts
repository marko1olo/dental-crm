/**
 * ServerHealthWatchdog.ts — Thin facade for server resource monitoring, RAM watchdog,
 * PG18 pool/queue checks, and Prometheus OpenMetrics exposition (Feature #44).
 */

import type { db } from "../../db/client.js";
import {
	type DatabasePoolMetrics,
	DEFAULT_CRITICAL_THRESHOLD_RATIO,
	DEFAULT_DB_PING_TIMEOUT_MS,
	DEFAULT_WARNING_THRESHOLD_RATIO,
	DISK_CRITICAL_AVAILABLE_BYTES,
	DISK_WARNING_AVAILABLE_BYTES,
	type DiskMetrics,
	type GetSystemMetricsOptions,
	type HealthStatus,
	type MemoryMetrics,
	MONITORED_PG_QUEUE_TABLES,
	type QueueBreakdown,
	type QueueMetrics,
	type ReadinessSnapshot,
	type StatfsSample,
	type SystemMetrics,
	type WatchdogLegacyQueueSelectDb,
	type WatchdogPoolLike,
	type WatchdogQueueDbLike,
} from "./watchdogModules/watchdog.types.js";
import { evaluateMemoryStatus as evaluateMemoryStatusPure } from "./watchdogModules/watchdogMetrics.pure.js";
import { getSystemMetricsSnapshot } from "./watchdogModules/watchdogOrchestrator.js";
import {
	collectDatabaseMetricsProbe,
	collectDiskMetricsProbe,
	collectMemoryMetricsProbe,
	collectReadinessSnapshotProbe,
	getCachedMigrationHead as getCachedMigrationHeadState,
	getV8HeapLimit,
	setCachedMigrationHead as setCachedMigrationHeadState,
} from "./watchdogModules/watchdogProbes.js";
import { formatPrometheusExposition } from "./watchdogModules/watchdogPrometheus.pure.js";
import {
	collectQueueMetricsFromDb,
	recordRamSnapshotInDb,
} from "./watchdogModules/watchdogQueueAndRamRepo.js";

export {
	DISK_CRITICAL_AVAILABLE_BYTES,
	DISK_WARNING_AVAILABLE_BYTES,
	MONITORED_PG_QUEUE_TABLES,
	type DatabasePoolMetrics,
	type DiskMetrics,
	type GetSystemMetricsOptions,
	type HealthStatus,
	type MemoryMetrics,
	type QueueBreakdown,
	type QueueMetrics,
	type ReadinessSnapshot,
	type StatfsSample,
	type SystemMetrics,
	type WatchdogLegacyQueueSelectDb,
	type WatchdogPoolLike,
	type WatchdogQueueDbLike,
};

export class ServerHealthWatchdog {
	public static readonly DEFAULT_WARNING_THRESHOLD_RATIO = DEFAULT_WARNING_THRESHOLD_RATIO;
	public static readonly DEFAULT_CRITICAL_THRESHOLD_RATIO = DEFAULT_CRITICAL_THRESHOLD_RATIO;
	public static readonly DEFAULT_DB_PING_TIMEOUT_MS = DEFAULT_DB_PING_TIMEOUT_MS;

	public static getHeapLimit(): number {
		return getV8HeapLimit();
	}

	public static evaluateMemoryStatus(
		heapUsed: number,
		heapSizeLimit: number,
		warningThresholdRatio = ServerHealthWatchdog.DEFAULT_WARNING_THRESHOLD_RATIO,
		criticalThresholdRatio = ServerHealthWatchdog.DEFAULT_CRITICAL_THRESHOLD_RATIO,
	): { status: HealthStatus; ratio: number; percent: number; message: string } {
		return evaluateMemoryStatusPure(
			heapUsed,
			heapSizeLimit,
			warningThresholdRatio,
			criticalThresholdRatio,
		);
	}

	public static collectMemoryMetrics(options?: {
		customMemoryUsage?: NodeJS.MemoryUsage | undefined;
		customHeapLimit?: number | undefined;
		warningThresholdRatio?: number | undefined;
		criticalThresholdRatio?: number | undefined;
	}): MemoryMetrics {
		return collectMemoryMetricsProbe(options);
	}

	public static async collectDatabaseMetrics(options?: {
		customPool?: WatchdogPoolLike | undefined;
		checkDbPing?: boolean | undefined;
		dbPingTimeoutMs?: number | undefined;
		signal?: AbortSignal | undefined;
	}): Promise<DatabasePoolMetrics> {
		return collectDatabaseMetricsProbe(options);
	}

	public static async collectReadinessSnapshot(
		signal?: AbortSignal | undefined,
	): Promise<ReadinessSnapshot> {
		return collectReadinessSnapshotProbe(signal);
	}

	public static getCachedMigrationHead(): string | null {
		return getCachedMigrationHeadState();
	}

	public static setCachedMigrationHead(head: string | null): void {
		setCachedMigrationHeadState(head);
	}

	public static async collectDiskMetrics(options?: {
		targetPath?: string | undefined;
		customStatfs?: ((targetPath: string) => Promise<StatfsSample>) | undefined;
		signal?: AbortSignal | undefined;
	}): Promise<DiskMetrics> {
		return collectDiskMetricsProbe(options);
	}

	public static async collectQueueMetrics(options?: {
		customDb?: WatchdogQueueDbLike | undefined;
		timeoutMs?: number | undefined;
		signal?: AbortSignal | undefined;
	}): Promise<QueueMetrics> {
		return collectQueueMetricsFromDb(options);
	}

	public static async getSystemMetrics(
		options: GetSystemMetricsOptions = {},
	): Promise<SystemMetrics> {
		return getSystemMetricsSnapshot(options);
	}

	public static toPrometheusMetrics(metrics: SystemMetrics): string {
		return formatPrometheusExposition(metrics);
	}

	public static async recordRamSnapshot(
		organizationId: string,
		customDb?: typeof db,
	): Promise<void> {
		return recordRamSnapshotInDb(organizationId, customDb);
	}
}
