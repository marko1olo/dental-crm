import {
	explicitProductionModeActive,
	namedDevelopmentModeActive,
} from "../../../security/bypass.js";
import {
	DEFAULT_DB_PING_TIMEOUT_MS,
	type GetSystemMetricsOptions,
	type QueueMetrics,
	type SystemMetrics,
} from "./watchdog.types.js";
import { composeOverallHealthSummary } from "./watchdogMetrics.pure.js";
import {
	collectDatabaseMetricsProbe,
	collectDiskMetricsProbe,
	collectMemoryMetricsProbe,
} from "./watchdogProbes.js";
import { collectQueueMetricsFromDb } from "./watchdogQueueAndRamRepo.js";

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

	const queues: QueueMetrics =
		!database.isResponsive && !options.customDb
			? {
					totalJobs: 0,
					pending: 0,
					processing: 0,
					deadLetter: 0,
					failed: 0,
					completed: 0,
					cancelled: 0,
					queues: {},
					status: "warning",
					lastError:
						"Пропущено: PostgreSQL не отвечает на health ping (защита пула от перегрузки)",
				}
			: await collectQueueMetricsFromDb({
					customDb: options.customDb,
					timeoutMs: options.dbPingTimeoutMs ?? DEFAULT_DB_PING_TIMEOUT_MS,
					signal: options.signal,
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

	const rawEnvironment = process.env.NODE_ENV?.trim();
	const environment = explicitProductionModeActive()
		? "production"
		: namedDevelopmentModeActive() && rawEnvironment
			? rawEnvironment.toLowerCase()
			: rawEnvironment || "unspecified";

	return {
		timestamp: new Date().toISOString(),
		uptimeSeconds: Math.floor(process.uptime()),
		status,
		statusReason,
		environment,
		nodeVersion: process.version,
		pid: process.pid,
		memory,
		database,
		queues,
		disk,
	};
}
