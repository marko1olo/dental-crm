import fsp from "node:fs/promises";
import os from "node:os";
import v8 from "node:v8";
import { sql } from "drizzle-orm";
import { parseStrictInteger } from "@dental/shared";
import { pool } from "../../../db/client.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	type DatabasePoolMetrics,
	DEFAULT_DB_PING_TIMEOUT_MS,
	DEFAULT_DISK_STAT_TIMEOUT_MS,
	type DiskMetrics,
	type HealthStatus,
	type MemoryMetrics,
	type ReadinessSnapshot,
	type StatfsSample,
	type WatchdogPoolLike,
} from "./watchdog.types.js";
import { buildMemoryMetrics, evaluateDiskStatSample } from "./watchdogMetrics.pure.js";

const logger = createApiLogger("ServerHealthWatchdog");

let cachedMigrationHead: string | null = null;

export function getCachedMigrationHead(): string | null {
	return cachedMigrationHead;
}

export function setCachedMigrationHead(head: string | null): void {
	cachedMigrationHead = head;
}

/**
 * Races an async probe against an unref'd timeout and optional external AbortSignal.
 * Always cleans up timer and abort listener so no event loop handle leaks.
 */
export async function raceProbeWithTimeout<T>(
	runProbe: () => Promise<T>,
	timeoutMs: number,
	timeoutMessage: string,
	externalSignal?: AbortSignal | undefined,
): Promise<T> {
	if (externalSignal?.aborted) {
		throw new Error("Probe aborted by signal");
	}

	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;

	const timeoutPromise = new Promise<never>((_, reject) => {
		timeoutId = setTimeout(() => {
			reject(new Error(timeoutMessage));
		}, timeoutMs);
		timeoutId.unref?.();

		if (externalSignal) {
			onAbort = () => {
				reject(new Error("Probe aborted by signal"));
			};
			externalSignal.addEventListener("abort", onAbort, { once: true });
		}
	});

	try {
		return await Promise.race([runProbe(), timeoutPromise]);
	} finally {
		if (timeoutId !== undefined) {
			clearTimeout(timeoutId);
		}
		if (externalSignal && onAbort) {
			externalSignal.removeEventListener("abort", onAbort);
		}
	}
}

export function getV8HeapLimit(): number {
	try {
		const heapStats = v8.getHeapStatistics();
		if (heapStats.heap_size_limit && heapStats.heap_size_limit > 0) {
			return heapStats.heap_size_limit;
		}
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err) },
			"v8.getHeapStatistics unavailable, falling back to totalmem",
		);
	}

	const totalMem = os.totalmem();
	return Math.min(totalMem, 4 * 1024 * 1024 * 1024);
}

export function collectMemoryMetricsProbe(options?: {
	customMemoryUsage?: NodeJS.MemoryUsage | undefined;
	customHeapLimit?: number | undefined;
	warningThresholdRatio?: number | undefined;
	criticalThresholdRatio?: number | undefined;
}): MemoryMetrics {
	const mem = options?.customMemoryUsage ?? process.memoryUsage();
	const heapSizeLimit = options?.customHeapLimit ?? getV8HeapLimit();
	const totalSystemMem = os.totalmem();
	const freeSystemMem = os.freemem();

	return buildMemoryMetrics({
		mem,
		heapSizeLimit,
		totalSystemMem,
		freeSystemMem,
		warningThresholdRatio: options?.warningThresholdRatio,
		criticalThresholdRatio: options?.criticalThresholdRatio,
	});
}

export async function collectDatabaseMetricsProbe(options?: {
	customPool?: WatchdogPoolLike | undefined;
	checkDbPing?: boolean | undefined;
	dbPingTimeoutMs?: number | undefined;
	signal?: AbortSignal | undefined;
}): Promise<DatabasePoolMetrics> {
	const targetPool: WatchdogPoolLike | undefined = options?.customPool ?? pool;
	const totalCount = targetPool?.totalCount ?? 0;
	const idleCount = targetPool?.idleCount ?? 0;
	const waitingCount = targetPool?.waitingCount ?? 0;
	const activeCount = Math.max(0, totalCount - idleCount);

	const poolOptions =
		targetPool && "options" in targetPool && isPlainRecord(targetPool.options)
			? targetPool.options
			: null;
	const parsedMax = poolOptions?.max;
	const maxConnections = typeof parsedMax === "number" && parsedMax > 0 ? parsedMax : 30;
	const utilizationRatio = maxConnections > 0 ? activeCount / maxConnections : 0;

	let status: HealthStatus = "healthy";
	if (waitingCount > 5 || utilizationRatio >= 0.95) {
		status = "critical";
	} else if (waitingCount > 0 || utilizationRatio >= 0.8) {
		status = "warning";
	}

	let isResponsive = true;
	let responseTimeMs: number | null = null;
	let lastError: string | null = null;

	const shouldPing = options?.checkDbPing !== false;
	if (shouldPing && targetPool) {
		const timeoutMs = options?.dbPingTimeoutMs ?? DEFAULT_DB_PING_TIMEOUT_MS;
		const startTime = Date.now();

		try {
			await raceProbeWithTimeout(
				() => targetPool.query("SELECT 1 AS health_check;"),
				timeoutMs,
				`PostgreSQL ping timeout after ${timeoutMs}ms`,
				options?.signal,
			);
			responseTimeMs = Date.now() - startTime;
		} catch (err) {
			isResponsive = false;
			status = "critical";
			lastError = err instanceof Error ? err.message : String(err);
		}
	}

	return {
		totalCount,
		idleCount,
		activeCount,
		waitingCount,
		maxConnections,
		utilizationRatio: Math.round(utilizationRatio * 10000) / 10000,
		status,
		isResponsive,
		responseTimeMs,
		lastError,
	};
}

export async function collectReadinessSnapshotProbe(
	signal?: AbortSignal | undefined,
): Promise<ReadinessSnapshot> {
	if (!pool) {
		return {
			ok: false,
			dbReady: false,
			migrationsOk: false,
			appliedMigrationsCount: 0,
			latestMigration: null,
			rlsGuardActive: false,
			activeFiscalSagasCount: null,
			activeKktPrintsCount: null,
			activeOfflineLeasesCount: null,
			error: "PostgreSQL pool is not initialized",
		};
	}
	try {
		return await raceProbeWithTimeout(
			async () => {
				await pool.query("SELECT 1 AS ready_ping;");
				const migRes = await pool.query<{
					applied_count: number;
					latest_name: string | null;
				}>(
					`SELECT COUNT(*)::int AS applied_count, MAX(name) AS latest_name FROM _dente_migrations`,
				);
				const row = migRes.rows[0];
				const appliedCount = row?.applied_count ?? 0;
				const latestMigration = row?.latest_name ?? null;
				cachedMigrationHead = latestMigration;
				const migrationsOk = appliedCount > 0;
				const rlsGuardActive = process.env.DENTE_STRICT_TENANT_DB_TRAP !== "0";

				let activeFiscalSagasCount: number | null = null;
				let activeKktPrintsCount: number | null = null;
				let activeOfflineLeasesCount: number | null = null;
				if (migrationsOk) {
					const blockerCounts = await withCrossTenantInfra(async (tx) => {
						const execRes = await tx.execute(sql`
							SELECT
								(SELECT COUNT(*)::int FROM fiscal_saga_jobs WHERE state IN ('KKT_DISPATCHING', 'KKT_UNKNOWN_TIMEOUT')) AS active_fiscal_sagas_count,
								(SELECT COUNT(*)::int FROM fiscal_receipt_queue WHERE status = 'printing') AS active_kkt_prints_count,
								(SELECT COUNT(*)::int FROM branch_offline_leases WHERE status = 'active' AND expires_at > NOW()) AS active_offline_leases_count
						`);
						const rows =
							isPlainRecord(execRes) && Array.isArray(execRes.rows)
								? execRes.rows
								: Array.isArray(execRes)
									? execRes
									: [];
						const first = rows[0];
						if (!isPlainRecord(first)) {
							return null;
						}
						return {
							activeFiscalSagasCount:
								parseStrictInteger(first.active_fiscal_sagas_count, 10) ?? null,
							activeKktPrintsCount:
								parseStrictInteger(first.active_kkt_prints_count, 10) ?? null,
							activeOfflineLeasesCount:
								parseStrictInteger(first.active_offline_leases_count, 10) ?? null,
						};
					});
					if (blockerCounts) {
						activeFiscalSagasCount = blockerCounts.activeFiscalSagasCount;
						activeKktPrintsCount = blockerCounts.activeKktPrintsCount;
						activeOfflineLeasesCount = blockerCounts.activeOfflineLeasesCount;
					}
				}

				return {
					ok: migrationsOk,
					dbReady: true,
					migrationsOk,
					appliedMigrationsCount: appliedCount,
					latestMigration,
					rlsGuardActive,
					activeFiscalSagasCount,
					activeKktPrintsCount,
					activeOfflineLeasesCount,
					error: null,
				};
			},
			DEFAULT_DB_PING_TIMEOUT_MS,
			`PostgreSQL readiness timeout after ${DEFAULT_DB_PING_TIMEOUT_MS}ms`,
			signal,
		);
	} catch (err: unknown) {
		return {
			ok: false,
			dbReady: false,
			migrationsOk: false,
			appliedMigrationsCount: 0,
			latestMigration: null,
			rlsGuardActive: false,
			activeFiscalSagasCount: null,
			activeKktPrintsCount: null,
			activeOfflineLeasesCount: null,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}

export async function collectDiskMetricsProbe(options?: {
	targetPath?: string | undefined;
	customStatfs?: ((targetPath: string) => Promise<StatfsSample>) | undefined;
	signal?: AbortSignal | undefined;
}): Promise<DiskMetrics> {
	const targetPath = options?.targetPath ?? process.cwd();
	try {
		const stat = await raceProbeWithTimeout(
			() =>
				options?.customStatfs
					? options.customStatfs(targetPath)
					: fsp.statfs(targetPath),
			DEFAULT_DISK_STAT_TIMEOUT_MS,
			`Filesystem statfs timeout after ${DEFAULT_DISK_STAT_TIMEOUT_MS}ms`,
			options?.signal,
		);
		return evaluateDiskStatSample(targetPath, stat);
	} catch (err) {
		const errMsg = err instanceof Error ? err.message : String(err);
		logger.debug(
			{ err: safeLogError(err), targetPath },
			"Не удалось получить статистику свободного места fs.statfs",
		);
		return {
			path: targetPath,
			totalBytes: 0,
			freeBytes: 0,
			availableBytes: 0,
			usedBytes: 0,
			usedPercent: 0,
			status: "warning",
			statusMessage: `Не удалось проверить диск: ${errMsg}`,
			lastError: errMsg,
		};
	}
}
