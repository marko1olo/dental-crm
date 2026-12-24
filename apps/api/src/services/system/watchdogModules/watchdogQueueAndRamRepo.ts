import { sql } from "drizzle-orm";
import { parseStrictInteger } from "@dental/shared";
import type { db } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import { systemBackgroundJobs, systemRamWatchdogs } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	DEFAULT_DB_PING_TIMEOUT_MS,
	hasExecuteMethod,
	type QueueAggRow,
	type QueueMetrics,
	type WatchdogQueueDbLike,
} from "./watchdog.types.js";
import { aggregateQueueMetrics } from "./watchdogMetrics.pure.js";
import { raceProbeWithTimeout } from "./watchdogProbes.js";

async function fetchAllEightQueues(
	executor:
		| WatchdogQueueDbLike
		| Parameters<Parameters<typeof withCrossTenantInfra>[0]>[0],
): Promise<QueueAggRow[]> {
	if (!hasExecuteMethod(executor)) {
		const legacyRows = await executor
			.select({
				queueName: systemBackgroundJobs.queueName,
				status: systemBackgroundJobs.status,
				count: sql<number>`count(*)::int`,
			})
			.from(systemBackgroundJobs)
			.groupBy(systemBackgroundJobs.queueName, systemBackgroundJobs.status);
		return legacyRows.map((row) => ({
			queueName: row.queueName || "default",
			subsystem: "system_background_jobs",
			status: row.status || "pending",
			count: parseStrictInteger(row.count, 10) ?? 0,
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

	const rawRows =
		isPlainRecord(execResult) && Array.isArray(execResult.rows)
			? execResult.rows
			: Array.isArray(execResult)
				? execResult
				: [];

	const parsed: QueueAggRow[] = [];
	for (const item of rawRows) {
		if (!isPlainRecord(item)) continue;
		parsed.push({
			queueName: typeof item.queue_name === "string" ? item.queue_name : "default",
			subsystem:
				typeof item.subsystem === "string"
					? item.subsystem
					: "system_background_jobs",
			status: typeof item.status === "string" ? item.status : "pending",
			count: parseStrictInteger(item.count, 10) ?? 0,
		});
	}
	return parsed;
}

export async function collectQueueMetricsFromDb(options?: {
	customDb?: WatchdogQueueDbLike | undefined;
	timeoutMs?: number | undefined;
	signal?: AbortSignal | undefined;
}): Promise<QueueMetrics> {
	const timeoutMs = options?.timeoutMs ?? DEFAULT_DB_PING_TIMEOUT_MS;
	try {
		const rawCounts = await raceProbeWithTimeout(
			() =>
				options?.customDb
					? fetchAllEightQueues(options.customDb)
					: withCrossTenantInfra(fetchAllEightQueues),
			timeoutMs,
			`Queue metrics query timeout after ${timeoutMs}ms`,
			options?.signal,
		);
		return aggregateQueueMetrics(rawCounts);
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

export async function recordRamSnapshotInDb(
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
