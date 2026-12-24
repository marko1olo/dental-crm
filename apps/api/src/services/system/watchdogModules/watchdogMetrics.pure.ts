import { parseStrictFiniteNumber, parseStrictInteger } from "@dental/shared";
import {
	type DatabasePoolMetrics,
	DEFAULT_CRITICAL_THRESHOLD_RATIO,
	DEFAULT_WARNING_THRESHOLD_RATIO,
	DISK_CRITICAL_AVAILABLE_BYTES,
	DISK_WARNING_AVAILABLE_BYTES,
	type DiskMetrics,
	type HealthStatus,
	type MemoryMetrics,
	MONITORED_PG_QUEUE_TABLES,
	type QueueAggRow,
	type QueueBreakdown,
	type QueueMetrics,
	type StatfsSample,
	type SystemMetrics,
} from "./watchdog.types.js";

export function evaluateMemoryStatus(
	heapUsed: number,
	heapSizeLimit: number,
	warningThresholdRatio = DEFAULT_WARNING_THRESHOLD_RATIO,
	criticalThresholdRatio = DEFAULT_CRITICAL_THRESHOLD_RATIO,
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

export function buildMemoryMetrics(params: {
	mem: NodeJS.MemoryUsage;
	heapSizeLimit: number;
	totalSystemMem: number;
	freeSystemMem: number;
	warningThresholdRatio?: number | undefined;
	criticalThresholdRatio?: number | undefined;
}): MemoryMetrics {
	const warningThresholdRatio =
		params.warningThresholdRatio ?? DEFAULT_WARNING_THRESHOLD_RATIO;
	const criticalThresholdRatio =
		params.criticalThresholdRatio ?? DEFAULT_CRITICAL_THRESHOLD_RATIO;

	const evalResult = evaluateMemoryStatus(
		params.mem.heapUsed,
		params.heapSizeLimit,
		warningThresholdRatio,
		criticalThresholdRatio,
	);
	const rssRatio = params.totalSystemMem > 0 ? params.mem.rss / params.totalSystemMem : 0;

	return {
		heapUsed: params.mem.heapUsed,
		heapTotal: params.mem.heapTotal,
		rss: params.mem.rss,
		external: params.mem.external,
		arrayBuffers: params.mem.arrayBuffers ?? 0,
		heapSizeLimit: params.heapSizeLimit,
		heapUsageRatio: evalResult.ratio,
		heapUsagePercent: evalResult.percent,
		rssUsagePercentOfTotalMem: Math.round(rssRatio * 10000) / 100,
		totalSystemMemory: params.totalSystemMem,
		freeSystemMemory: params.freeSystemMem,
		status: evalResult.status,
		warningThresholdPercent: warningThresholdRatio * 100,
		criticalThresholdPercent: criticalThresholdRatio * 100,
		statusMessage: evalResult.message,
	};
}

export function evaluateDiskStatSample(
	targetPath: string,
	stat: StatfsSample,
): DiskMetrics {
	const bsize = parseStrictFiniteNumber(stat.bsize) ?? 0;
	const totalBytes = Math.max(0, Number(stat.blocks) * bsize);
	const freeBytes = Math.max(0, Number(stat.bfree) * bsize);
	const availableBytes = Math.max(0, Number(stat.bavail) * bsize);
	const usedBytes = Math.max(0, totalBytes - freeBytes);
	const usedPercent =
		totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 10000) / 100 : 0;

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
}

export function emptyQueueBreakdown(): QueueBreakdown {
	return {
		pending: 0,
		processing: 0,
		deadLetter: 0,
		failed: 0,
		completed: 0,
		cancelled: 0,
	};
}

export function bucketQueueStatus(rawStatus: string): keyof QueueBreakdown {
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

export function aggregateQueueMetrics(rawCounts: readonly QueueAggRow[]): QueueMetrics {
	const queues: Record<string, QueueBreakdown> = {};
	const queueSubsystems: Record<string, QueueBreakdown> = {};
	for (const tableName of MONITORED_PG_QUEUE_TABLES) {
		queueSubsystems[tableName] = emptyQueueBreakdown();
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
		const count = parseStrictInteger(row.count, 10) ?? 0;
		const bucket = bucketQueueStatus(row.status || "pending");

		if (!queues[qName]) {
			queues[qName] = emptyQueueBreakdown();
		}
		if (!queueSubsystems[subsystemName]) {
			queueSubsystems[subsystemName] = emptyQueueBreakdown();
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
}

export function composeOverallHealthSummary(params: {
	memory: MemoryMetrics;
	database: DatabasePoolMetrics;
	queues: QueueMetrics;
	disk: DiskMetrics;
}): { status: HealthStatus; statusReason: string } {
	const { memory, database, queues, disk } = params;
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

	return { status, statusReason };
}
