import type { GetSystemMetricsOptions, SystemMetrics } from "./watchdog.types.js";
import { composeOverallHealthSummary } from "./watchdogMetrics.pure.js";
import {
	collectDatabaseMetricsProbe,
	collectDiskMetricsProbe,
	collectMemoryMetricsProbe,
} from "./watchdogProbes.js";
import { collectQueueMetricsFromDb } from "./watchdogQueueAndRamRepo.js";
import { getUnhandledRejectionCount } from "../../../observability/unhandledRejectionMetrics.js";

export async function getSystemMetricsSnapshot(
	options: GetSystemMetricsOptions = {},
): Promise<SystemMetrics> {
	const memory = collectMemoryMetricsProbe({
		customMemoryUsage: options.customMemoryUsage,
		customHeapLimit: options.customHeapLimit,
		warningThresholdRatio: options.warningThresholdRatio,
		criticalThresholdRatio: options.criticalThresholdRatio,
	});

	const database = await collectDatabaseMetricsProbe({
		customPool: options.customPool,
		checkDbPing: options.checkDbPing,
		dbPingTimeoutMs: options.dbPingTimeoutMs,
		signal: options.signal,
	});

	const queues = await collectQueueMetricsFromDb({
		customDb: options.customDb,
	});

	const disk = await collectDiskMetricsProbe({
		targetPath: options.diskPath,
		customStatfs: options.customStatfs,
		signal: options.signal,
	});

	const { status, statusReason } = composeOverallHealthSummary({
		memory,
		database,
		queues,
		disk,
	});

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
		unhandledRejections: getUnhandledRejectionCount(),
		disk,
	};
}
