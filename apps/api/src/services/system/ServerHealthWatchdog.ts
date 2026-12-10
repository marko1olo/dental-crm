/**
 * ServerHealthWatchdog.ts — сервис мониторинга ресурсов, RAM watchdog и состояния сервера (Feature #44).
 *
 * ФУНКЦИОНАЛ:
 * 1. Сбор системных метрик памяти процесса V8 (heapUsed, heapTotal, rss, external, arrayBuffers).
 * 2. Расчет системных порогов RAM (warning >80%, critical >90% от max_old_space_size / heap_size_limit).
 * 3. Мониторинг состояния пула PostgreSQL (total, idle, active, waiting, utilization, response time).
 * 4. Мониторинг состояния очередей фоновых задач system_background_jobs (pending, processing, dead_letter).
 * 5. Форматирование метрик в Prometheus-совместимый текстовый формат (OpenMetrics / Prometheus exposition).
 * 6. Запись срезов RAM в таблицу system_ram_watchdogs для аудита и ретроспективного анализа.
 */

import fsp from "node:fs/promises";
import os from "node:os";
import v8 from "node:v8";
import { sql } from "drizzle-orm";
import type pg from "pg";
import { db, pool } from "../../db/client.js";
import { withSuperuserBypass, withTenantWriteCtx } from "../../db/rls.js";
import { systemBackgroundJobs, systemRamWatchdogs } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";

const logger = createApiLogger("ServerHealthWatchdog");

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

export type WatchdogQueueDbLike = typeof db | WatchdogLegacyQueueSelectDb;

function hasExecuteMethod(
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
	customStatfs?:
		| ((targetPath: string) => Promise<{
				bsize: number;
				blocks: number;
				bfree: number;
				bavail: number;
		  }>)
		| undefined;
}

export class ServerHealthWatchdog {
	public static readonly DEFAULT_WARNING_THRESHOLD_RATIO = 0.8;
	public static readonly DEFAULT_CRITICAL_THRESHOLD_RATIO = 0.9;
	public static readonly DEFAULT_DB_PING_TIMEOUT_MS = 2000;

	/**
	 * Определение предела кучи V8 в байтах (heap_size_limit / max-old-space-size).
	 */
	public static getHeapLimit(): number {
		try {
			const heapStats = v8.getHeapStatistics();
			if (heapStats.heap_size_limit && heapStats.heap_size_limit > 0) {
				return heapStats.heap_size_limit;
			}
		} catch (err: unknown) {
			logger.debug({ err: safeLogError(err) }, "v8.getHeapStatistics unavailable, falling back to totalmem");
		}

		// Fallback к расчету по системной памяти или 4 ГБ
		const totalMem = os.totalmem();
		return Math.min(totalMem, 4 * 1024 * 1024 * 1024);
	}

	/**
	 * Оценка статуса использования ОЗУ по заданным порогам (80% warning, 90% critical).
	 */
	public static evaluateMemoryStatus(
		heapUsed: number,
		heapSizeLimit: number,
		warningThresholdRatio = ServerHealthWatchdog.DEFAULT_WARNING_THRESHOLD_RATIO,
		criticalThresholdRatio = ServerHealthWatchdog.DEFAULT_CRITICAL_THRESHOLD_RATIO,
	): { status: HealthStatus; ratio: number; percent: number; message: string } {
		const ratio = heapSizeLimit > 0 ? heapUsed / heapSizeLimit : 0;
		const percent = Math.round(ratio * 10000) / 100;

		if (ratio >= criticalThresholdRatio) {
			return {
				status: "critical",
				ratio,
				percent,
				message: `Критическое использование памяти: ${percent}% (порог: ${criticalThresholdRatio * 100}%). Высокий риск OOM.`,
			};
		}

		if (ratio >= warningThresholdRatio) {
			return {
				status: "warning",
				ratio,
				percent,
				message: `Предупреждение по памяти: ${percent}% (порог: ${warningThresholdRatio * 100}%). Возможна утечка или пиковая нагрузка.`,
			};
		}

		return {
			status: "healthy",
			ratio,
			percent,
			message: `Использование памяти в норме: ${percent}% от допустимого лимита V8.`,
		};
	}

	/**
	 * Сбор детальных метрик оперативной памяти процесса.
	 */
	public static collectMemoryMetrics(options?: {
		customMemoryUsage?: NodeJS.MemoryUsage | undefined;
		customHeapLimit?: number | undefined;
		warningThresholdRatio?: number | undefined;
		criticalThresholdRatio?: number | undefined;
	}): MemoryMetrics {
		const mem = options?.customMemoryUsage ?? process.memoryUsage();
		const heapSizeLimit = options?.customHeapLimit ?? ServerHealthWatchdog.getHeapLimit();
		const warningThresholdRatio =
			options?.warningThresholdRatio ??
			ServerHealthWatchdog.DEFAULT_WARNING_THRESHOLD_RATIO;
		const criticalThresholdRatio =
			options?.criticalThresholdRatio ??
			ServerHealthWatchdog.DEFAULT_CRITICAL_THRESHOLD_RATIO;

		const evalResult = ServerHealthWatchdog.evaluateMemoryStatus(
			mem.heapUsed,
			heapSizeLimit,
			warningThresholdRatio,
			criticalThresholdRatio,
		);

		const totalSystemMem = os.totalmem();
		const freeSystemMem = os.freemem();
		const rssRatio = totalSystemMem > 0 ? mem.rss / totalSystemMem : 0;

		return {
			heapUsed: mem.heapUsed,
			heapTotal: mem.heapTotal,
			rss: mem.rss,
			external: mem.external,
			arrayBuffers: mem.arrayBuffers ?? 0,
			heapSizeLimit,
			heapUsageRatio: evalResult.ratio,
			heapUsagePercent: evalResult.percent,
			rssUsagePercentOfTotalMem: Math.round(rssRatio * 10000) / 100,
			totalSystemMemory: totalSystemMem,
			freeSystemMemory: freeSystemMem,
			status: evalResult.status,
			warningThresholdPercent: warningThresholdRatio * 100,
			criticalThresholdPercent: criticalThresholdRatio * 100,
			statusMessage: evalResult.message,
		};
	}

	/**
	 * Сбор метрик пула соединений PostgreSQL.
	 */
	public static async collectDatabaseMetrics(options?: {
		customPool?: WatchdogPoolLike | undefined;
		checkDbPing?: boolean | undefined;
		dbPingTimeoutMs?: number | undefined;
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
			const timeoutMs =
				options?.dbPingTimeoutMs ?? ServerHealthWatchdog.DEFAULT_DB_PING_TIMEOUT_MS;
			const startTime = Date.now();

			let timeoutId: ReturnType<typeof setTimeout> | undefined;
			try {
				const queryPromise = targetPool.query("SELECT 1 AS health_check;");
				const timeoutPromise = new Promise<never>((_, reject) => {
					timeoutId = setTimeout(
						() => reject(new Error(`PostgreSQL ping timeout after ${timeoutMs}ms`)),
						timeoutMs,
					);
				});

				await Promise.race([queryPromise, timeoutPromise]);
				responseTimeMs = Date.now() - startTime;
			} catch (err) {
				isResponsive = false;
				status = "critical";
				lastError = err instanceof Error ? err.message : String(err);
			} finally {
				if (timeoutId !== undefined) {
					clearTimeout(timeoutId);
				}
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

	public static async collectReadinessSnapshot(): Promise<{
		readonly ok: boolean;
		readonly dbReady: boolean;
		readonly migrationsOk: boolean;
		readonly appliedMigrationsCount: number;
		readonly latestMigration: string | null;
		readonly rlsGuardActive: boolean;
		readonly error: string | null;
	}> {
		if (!pool) {
			return {
				ok: false,
				dbReady: false,
				migrationsOk: false,
				appliedMigrationsCount: 0,
				latestMigration: null,
				rlsGuardActive: false,
				error: "PostgreSQL pool is not initialized",
			};
		}
		try {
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
			const migrationsOk = appliedCount > 0;
			const rlsGuardActive = process.env.DENTE_STRICT_TENANT_DB_TRAP !== "0";
			return {
				ok: migrationsOk,
				dbReady: true,
				migrationsOk,
				appliedMigrationsCount: appliedCount,
				latestMigration,
				rlsGuardActive,
				error: null,
			};
		} catch (err: unknown) {
			return {
				ok: false,
				dbReady: false,
				migrationsOk: false,
				appliedMigrationsCount: 0,
				latestMigration: null,
				rlsGuardActive: false,
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	public static async collectDiskMetrics(options?: {
		targetPath?: string | undefined;
		customStatfs?:
			| ((targetPath: string) => Promise<{
					bsize: number;
					blocks: number;
					bfree: number;
					bavail: number;
			  }>)
			| undefined;
	}): Promise<DiskMetrics> {
		const targetPath = options?.targetPath ?? process.cwd();
		try {
			const stat = options?.customStatfs
				? await options.customStatfs(targetPath)
				: await fsp.statfs(targetPath);
			const bsize = Number(stat.bsize) || 0;
			const totalBytes = Math.max(0, Number(stat.blocks) * bsize);
			const freeBytes = Math.max(0, Number(stat.bfree) * bsize);
			const availableBytes = Math.max(0, Number(stat.bavail) * bsize);
			const usedBytes = Math.max(0, totalBytes - freeBytes);
			const usedPercent =
				totalBytes > 0
					? Math.round((usedBytes / totalBytes) * 10000) / 100
					: 0;

			let status: HealthStatus = "healthy";
			let statusMessage = "Достаточно свободного места на диске.";
			if (availableBytes < DISK_CRITICAL_AVAILABLE_BYTES) {
				status = "critical";
				statusMessage = `Критически мало места на диске (< 512 МБ): доступно ${Math.round(availableBytes / (1024 * 1024))} МБ.`;
			} else if (availableBytes < DISK_WARNING_AVAILABLE_BYTES) {
				status = "warning";
				statusMessage = `Мало свободного места на диске (< 2 ГБ): доступно ${Math.round(availableBytes / (1024 * 1024))} МБ.`;
			}

			return {
				path: targetPath,
				totalBytes,
				freeBytes,
				availableBytes,
				usedBytes,
				usedPercent,
				status,
				statusMessage,
				lastError: null,
			};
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

	private static emptyBreakdown(): QueueBreakdown {
		return {
			pending: 0,
			processing: 0,
			deadLetter: 0,
			failed: 0,
			completed: 0,
			cancelled: 0,
		};
	}

	private static bucketQueueStatus(rawStatus: string): keyof QueueBreakdown {
		switch (rawStatus) {
			case "pending":
			case "queued":
			case "validating":
			case "signing_pending":
			case "ready_for_dispatch":
			case "registered_in_remd":
			case "needs_review":
			case "pending_print":
			case "offline_pending":
				return "pending";
			case "processing":
			case "running":
			case "sending":
			case "printing":
			case "in_flight":
				return "processing";
			case "dead_letter":
			case "dlq":
			case "blocked":
				return "deadLetter";
			case "failed":
			case "rejected_by_remd":
			case "hardware_offline":
				return "failed";
			case "completed":
			case "accepted":
			case "sent":
			case "delivered":
			case "dry_run":
			case "delivered_to_epgu":
			case "printed":
			case "merged":
			case "resolved":
				return "completed";
			case "cancelled":
			case "rejected":
			case "suppressed":
			case "ignored":
				return "cancelled";
			default:
				return "pending";
		}
	}

	/**
	 * Сбор метрик всех 8 очередей PG18 (system_background_jobs, ai_jobs,
	 * communication_outbox, dente_telegram_outbox_delivery_receipts, egisz_outbox,
	 * fiscal_receipt_queue, mdlp_outbox, patient_duplicate_merge_queues).
	 */
	public static async collectQueueMetrics(options?: {
		customDb?: WatchdogQueueDbLike | undefined;
	}): Promise<QueueMetrics> {
		try {
			type QueueAggRow = {
				queueName: string;
				subsystem: string;
				status: string;
				count: number;
			};

			const fetchAllEightQueues = async (
				executor:
					| WatchdogQueueDbLike
					| Parameters<Parameters<typeof withSuperuserBypass>[0]>[0],
			): Promise<QueueAggRow[]> => {
				if (!hasExecuteMethod(executor)) {
					const legacyRows = await executor
						.select({
							queueName: systemBackgroundJobs.queueName,
							status: systemBackgroundJobs.status,
							count: sql<number>`count(*)::int`,
						})
						.from(systemBackgroundJobs)
						.groupBy(
							systemBackgroundJobs.queueName,
							systemBackgroundJobs.status,
						);
					return legacyRows.map((row) => ({
						queueName: row.queueName || "default",
						subsystem: "system_background_jobs",
						status: row.status || "pending",
						count: Number(row.count) || 0,
					}));
				}

				const execResult = await executor.execute(sql`
					SELECT coalesce(queue_name, 'default') AS queue_name,
						'system_background_jobs' AS subsystem,
						status::text AS status,
						count(*)::int AS count
					FROM system_background_jobs
					GROUP BY 1, 3
					UNION ALL
					SELECT 'ai_jobs' AS queue_name, 'ai_jobs' AS subsystem, status::text AS status, count(*)::int AS count
					FROM ai_jobs
					GROUP BY 3
					UNION ALL
					SELECT 'communication_outbox' AS queue_name, 'communication_outbox' AS subsystem, status::text AS status, count(*)::int AS count
					FROM communication_outbox
					GROUP BY 3
					UNION ALL
					SELECT 'dente_telegram_outbox_delivery_receipts' AS queue_name, 'dente_telegram_outbox_delivery_receipts' AS subsystem, status::text AS status, count(*)::int AS count
					FROM dente_telegram_outbox_delivery_receipts
					GROUP BY 3
					UNION ALL
					SELECT 'egisz_outbox' AS queue_name, 'egisz_outbox' AS subsystem, status::text AS status, count(*)::int AS count
					FROM egisz_outbox
					GROUP BY 3
					UNION ALL
					SELECT 'fiscal_receipt_queue' AS queue_name, 'fiscal_receipt_queue' AS subsystem, status::text AS status, count(*)::int AS count
					FROM fiscal_receipt_queue
					GROUP BY 3
					UNION ALL
					SELECT 'mdlp_outbox' AS queue_name, 'mdlp_outbox' AS subsystem, status::text AS status, count(*)::int AS count
					FROM mdlp_outbox
					GROUP BY 3
					UNION ALL
					SELECT 'patient_duplicate_merge_queues' AS queue_name, 'patient_duplicate_merge_queues' AS subsystem, status::text AS status, count(*)::int AS count
					FROM patient_duplicate_merge_queues
					GROUP BY 3
				`);

				const rawRows = isPlainRecord(execResult) && Array.isArray(execResult.rows)
					? execResult.rows
					: Array.isArray(execResult)
						? execResult
						: [];

				const parsed: QueueAggRow[] = [];
				for (const item of rawRows) {
					if (!isPlainRecord(item)) continue;
					parsed.push({
						queueName:
							typeof item.queue_name === "string"
								? item.queue_name
								: "default",
						subsystem:
							typeof item.subsystem === "string"
								? item.subsystem
								: "system_background_jobs",
						status: typeof item.status === "string" ? item.status : "pending",
						count: Number(item.count) || 0,
					});
				}
				return parsed;
			};

			const rawCounts = options?.customDb
				? await fetchAllEightQueues(options.customDb)
				: await withSuperuserBypass(fetchAllEightQueues);

			const queues: Record<string, QueueBreakdown> = {};
			const queueSubsystems: Record<string, QueueBreakdown> = {};
			for (const tableName of MONITORED_PG_QUEUE_TABLES) {
				queueSubsystems[tableName] = ServerHealthWatchdog.emptyBreakdown();
			}

			let totalJobs = 0;
			let pending = 0;
			let processing = 0;
			let deadLetter = 0;
			let failed = 0;
			let completed = 0;
			let cancelled = 0;

			for (const row of rawCounts) {
				const qName = row.queueName || "default";
				const subsystemName = row.subsystem || "system_background_jobs";
				const count = Number(row.count) || 0;
				const bucket = ServerHealthWatchdog.bucketQueueStatus(
					row.status || "pending",
				);

				if (!queues[qName]) {
					queues[qName] = ServerHealthWatchdog.emptyBreakdown();
				}
				if (!queueSubsystems[subsystemName]) {
					queueSubsystems[subsystemName] =
						ServerHealthWatchdog.emptyBreakdown();
				}

				totalJobs += count;
				queues[qName][bucket] += count;
				queueSubsystems[subsystemName][bucket] += count;

				if (bucket === "pending") pending += count;
				else if (bucket === "processing") processing += count;
				else if (bucket === "deadLetter") deadLetter += count;
				else if (bucket === "failed") failed += count;
				else if (bucket === "completed") completed += count;
				else if (bucket === "cancelled") cancelled += count;
			}

			let status: HealthStatus = "healthy";
			if (deadLetter >= 10 || processing > 100) {
				status = "critical";
			} else if (deadLetter > 0 || pending > 500) {
				status = "warning";
			}

			return {
				totalJobs,
				pending,
				processing,
				deadLetter,
				failed,
				completed,
				cancelled,
				queues,
				queueSubsystems,
				monitoredQueues: [...MONITORED_PG_QUEUE_TABLES],
				status,
				lastError: null,
			};
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			return {
				totalJobs: 0,
				pending: 0,
				processing: 0,
				deadLetter: 0,
				failed: 0,
				completed: 0,
				cancelled: 0,
				queues: {},
				status: "warning",
				lastError: `Не удалось получить метрики очередей: ${errorMsg}`,
			};
		}
	}

	/**
	 * Получение комплексных системных метрик сервера (ОЗУ, БД, очереди, диск).
	 */
	public static async getSystemMetrics(
		options: GetSystemMetricsOptions = {},
	): Promise<SystemMetrics> {
		const memory = ServerHealthWatchdog.collectMemoryMetrics({
			customMemoryUsage: options.customMemoryUsage,
			customHeapLimit: options.customHeapLimit,
			warningThresholdRatio: options.warningThresholdRatio,
			criticalThresholdRatio: options.criticalThresholdRatio,
		});

		const database = await ServerHealthWatchdog.collectDatabaseMetrics({
			customPool: options.customPool,
			checkDbPing: options.checkDbPing,
			dbPingTimeoutMs: options.dbPingTimeoutMs,
		});

		const queues = await ServerHealthWatchdog.collectQueueMetrics({
			customDb: options.customDb,
		});

		const disk = await ServerHealthWatchdog.collectDiskMetrics({
			targetPath: options.diskPath,
			customStatfs: options.customStatfs,
		});

		let status: HealthStatus = "healthy";
		const reasons: string[] = [];

		if (
			memory.status === "critical" ||
			database.status === "critical" ||
			queues.status === "critical" ||
			disk.status === "critical"
		) {
			status = "critical";
		} else if (
			memory.status === "warning" ||
			database.status === "warning" ||
			queues.status === "warning" ||
			disk.status === "warning"
		) {
			status = "warning";
		}

		if (memory.status !== "healthy") {
			reasons.push(memory.statusMessage);
		}
		if (database.status !== "healthy") {
			reasons.push(
				`PostgreSQL: status=${database.status}, waiting=${database.waitingCount}, active=${database.activeCount}/${database.maxConnections}${database.lastError ? ` (${database.lastError})` : ""}`,
			);
		}
		if (queues.status !== "healthy") {
			reasons.push(
				`Очереди: dead_letter=${queues.deadLetter}, pending=${queues.pending}${queues.lastError ? ` (${queues.lastError})` : ""}`,
			);
		}
		if (disk.status !== "healthy") {
			reasons.push(disk.statusMessage);
		}

		const statusReason =
			reasons.length > 0 ? reasons.join("; ") : "Все системы работают в штатном режиме.";

		return {
			timestamp: new Date().toISOString(),
			uptimeSeconds: Math.floor(process.uptime()),
			status,
			statusReason,
			environment: process.env.NODE_ENV ?? "development",
			nodeVersion: process.version,
			pid: process.pid,
			memory,
			database,
			queues,
			disk,
		};
	}

	/**
	 * Преобразование метрик в формат Prometheus Exposition (OpenMetrics).
	 */
	public static toPrometheusMetrics(metrics: SystemMetrics): string {
		const statusNum = metrics.status === "healthy" ? 0 : metrics.status === "warning" ? 1 : 2;
		const memStatusNum =
			metrics.memory.status === "healthy" ? 0 : metrics.memory.status === "warning" ? 1 : 2;
		const dbStatusNum =
			metrics.database.status === "healthy" ? 0 : metrics.database.status === "warning" ? 1 : 2;
		const queueStatusNum =
			metrics.queues.status === "healthy" ? 0 : metrics.queues.status === "warning" ? 1 : 2;

		const lines: string[] = [
			"# HELP process_uptime_seconds Process uptime in seconds",
			"# TYPE process_uptime_seconds gauge",
			`process_uptime_seconds ${metrics.uptimeSeconds}`,
			"",
			"# HELP dente_health_status Overall server health status (0=healthy, 1=warning, 2=critical)",
			"# TYPE dente_health_status gauge",
			`dente_health_status ${statusNum}`,
			"",
			"# HELP nodejs_memory_heap_used_bytes Process heap memory used in bytes",
			"# TYPE nodejs_memory_heap_used_bytes gauge",
			`nodejs_memory_heap_used_bytes ${metrics.memory.heapUsed}`,
			"",
			"# HELP nodejs_memory_heap_total_bytes Process heap memory total in bytes",
			"# TYPE nodejs_memory_heap_total_bytes gauge",
			`nodejs_memory_heap_total_bytes ${metrics.memory.heapTotal}`,
			"",
			"# HELP nodejs_memory_rss_bytes Process resident set size in bytes",
			"# TYPE nodejs_memory_rss_bytes gauge",
			`nodejs_memory_rss_bytes ${metrics.memory.rss}`,
			"",
			"# HELP nodejs_memory_external_bytes Process external memory in bytes",
			"# TYPE nodejs_memory_external_bytes gauge",
			`nodejs_memory_external_bytes ${metrics.memory.external}`,
			"",
			"# HELP nodejs_memory_heap_size_limit_bytes V8 heap size limit in bytes",
			"# TYPE nodejs_memory_heap_size_limit_bytes gauge",
			`nodejs_memory_heap_size_limit_bytes ${metrics.memory.heapSizeLimit}`,
			"",
			"# HELP nodejs_memory_heap_usage_ratio Ratio of heap used to heap size limit",
			"# TYPE nodejs_memory_heap_usage_ratio gauge",
			`nodejs_memory_heap_usage_ratio ${metrics.memory.heapUsageRatio.toFixed(4)}`,
			"",
			"# HELP nodejs_memory_status Memory health status (0=healthy, 1=warning, 2=critical)",
			"# TYPE nodejs_memory_status gauge",
			`nodejs_memory_status ${memStatusNum}`,
			"",
			"# HELP pg_pool_connections_total Total connections in PostgreSQL pool",
			"# TYPE pg_pool_connections_total gauge",
			`pg_pool_connections_total ${metrics.database.totalCount}`,
			"",
			"# HELP pg_pool_connections_idle Idle connections in PostgreSQL pool",
			"# TYPE pg_pool_connections_idle gauge",
			`pg_pool_connections_idle ${metrics.database.idleCount}`,
			"",
			"# HELP pg_pool_connections_active Active connections currently checked out",
			"# TYPE pg_pool_connections_active gauge",
			`pg_pool_connections_active ${metrics.database.activeCount}`,
			"",
			"# HELP pg_pool_connections_max Maximum connections configured for pool",
			"# TYPE pg_pool_connections_max gauge",
			`pg_pool_connections_max ${metrics.database.maxConnections}`,
			"",
			"# HELP pg_pool_waiting_requests Total requests queued waiting for a client",
			"# TYPE pg_pool_waiting_requests gauge",
			`pg_pool_waiting_requests ${metrics.database.waitingCount}`,
			"",
			"# HELP pg_pool_is_responsive PostgreSQL responsive check (1=responsive, 0=unresponsive)",
			"# TYPE pg_pool_is_responsive gauge",
			`pg_pool_is_responsive ${metrics.database.isResponsive ? 1 : 0}`,
			"",
			"# HELP pg_pool_status Database pool health status (0=healthy, 1=warning, 2=critical)",
			"# TYPE pg_pool_status gauge",
			`pg_pool_status ${dbStatusNum}`,
		];

		if (metrics.database.responseTimeMs !== null) {
			lines.push(
				"",
				"# HELP pg_ping_response_time_ms PostgreSQL ping round-trip time in milliseconds",
				"# TYPE pg_ping_response_time_ms gauge",
				`pg_ping_response_time_ms ${metrics.database.responseTimeMs}`,
			);
		}

		lines.push(
			"",
			"# HELP dente_queue_status Background queue health status (0=healthy, 1=warning, 2=critical)",
			"# TYPE dente_queue_status gauge",
			`dente_queue_status ${queueStatusNum}`,
			"",
			"# HELP dente_queue_jobs_total Total background jobs by status",
			"# TYPE dente_queue_jobs_total gauge",
			`dente_queue_jobs_total{status="pending"} ${metrics.queues.pending}`,
			`dente_queue_jobs_total{status="processing"} ${metrics.queues.processing}`,
			`dente_queue_jobs_total{status="dead_letter"} ${metrics.queues.deadLetter}`,
			`dente_queue_jobs_total{status="failed"} ${metrics.queues.failed}`,
			`dente_queue_jobs_total{status="completed"} ${metrics.queues.completed}`,
			`dente_queue_jobs_total{status="cancelled"} ${metrics.queues.cancelled}`,
		);

		for (const [qName, qStats] of Object.entries(metrics.queues.queues)) {
			const escapedQName = qName
				.replace(/\\/g, "\\\\")
				.replace(/"/g, '\\"')
				.replace(/\n/g, "\\n");
			lines.push(
				`dente_queue_jobs{queue="${escapedQName}",status="pending"} ${qStats.pending}`,
				`dente_queue_jobs{queue="${escapedQName}",status="processing"} ${qStats.processing}`,
				`dente_queue_jobs{queue="${escapedQName}",status="dead_letter"} ${qStats.deadLetter}`,
				`dente_queue_jobs{queue="${escapedQName}",status="failed"} ${qStats.failed}`,
			);
		}

		if (metrics.disk) {
			const diskStatusNum =
				metrics.disk.status === "healthy"
					? 0
					: metrics.disk.status === "warning"
						? 1
						: 2;
			lines.push(
				"",
				"# HELP dente_disk_available_bytes Available filesystem bytes for clinic storage",
				"# TYPE dente_disk_available_bytes gauge",
				`dente_disk_available_bytes ${metrics.disk.availableBytes}`,
				"",
				"# HELP dente_disk_total_bytes Total filesystem bytes for clinic storage",
				"# TYPE dente_disk_total_bytes gauge",
				`dente_disk_total_bytes ${metrics.disk.totalBytes}`,
				"",
				"# HELP dente_disk_status Disk space health status (0=healthy, 1=warning, 2=critical)",
				"# TYPE dente_disk_status gauge",
				`dente_disk_status ${diskStatusNum}`,
			);
		}

		lines.push("");
		return lines.join("\n");
	}

	/**
	 * Сохранение моментального снимка RAM в таблицу system_ram_watchdogs.
	 */
	public static async recordRamSnapshot(
		organizationId: string,
		customDb?: typeof db,
	): Promise<void> {
		if (!organizationId) {
			throw new Error("organizationId is required to record RAM snapshot");
		}

		const mem = process.memoryUsage();
		const toMb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(2);
		const values = {
			organizationId,
			heapUsedMb: toMb(mem.heapUsed),
			heapTotalMb: toMb(mem.heapTotal),
			rssMb: toMb(mem.rss),
			externalMb: toMb(mem.external),
			gcCount: 0,
		};

		if (customDb) {
			await customDb.insert(systemRamWatchdogs).values(values);
			return;
		}

		await withTenantWriteCtx(organizationId, async (tx) => {
			await tx.insert(systemRamWatchdogs).values(values);
		});
	}
}
