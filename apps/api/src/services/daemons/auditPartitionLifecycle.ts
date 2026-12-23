import { getDirectPool } from "../../db/client.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const partitionLogger = createApiLogger("auditPartitionLifecycle");

export interface PartitionQueryRunner {
	query: <T extends Record<string, unknown> = Record<string, unknown>>(
		sqlText: string,
		values?: readonly unknown[],
	) => Promise<{ rows: T[] }>;
}

interface PartitionLockPool extends PartitionQueryRunner {
	connect?: () => Promise<PartitionQueryRunner & { release: (destroy?: boolean) => void }>;
}

export interface EnsureAuditPartitionsOptions {
	readonly now?: Date | undefined;
	readonly quartersAhead?: number | undefined;
	readonly queryRunner?: PartitionQueryRunner | undefined;
	readonly logger?: {
		readonly info?: (obj: unknown, msg?: string) => void;
		readonly warn?: (obj: unknown, msg?: string) => void;
	} | undefined;
}

export interface AuditPartitionLifecycleResult {
	readonly checkedQuarters: string[];
	readonly createdPartitions: string[];
	readonly totalPartitionsAfter: number;
}

const PARTITIONED_AUDIT_PARENTS = ["audit_events", "clinical_audit_logs"] as const;

function quarterStartUtc(date: Date, addQuarters: number): Date {
	const baseYear = date.getUTCFullYear();
	const baseQuarterIdx = Math.floor(date.getUTCMonth() / 3) + addQuarters;
	const targetYear = baseYear + Math.floor(baseQuarterIdx / 4);
	const normalizedQuarterIdx = ((baseQuarterIdx % 4) + 4) % 4;
	return new Date(Date.UTC(targetYear, normalizedQuarterIdx * 3, 1, 0, 0, 0, 0));
}

function quarterLabel(qStart: Date): string {
	const year = qStart.getUTCFullYear();
	const quarter = Math.floor(qStart.getUTCMonth() / 3) + 1;
	return `y${year}q${quarter}`;
}

async function listExistingAuditPartitions(
	runner: PartitionQueryRunner,
): Promise<Set<string>> {
	const res = await runner.query<{ relname: string }>(
		`
		SELECT c.relname
		FROM pg_inherits i
		JOIN pg_class c ON c.oid = i.inhrelid
		JOIN pg_class p ON p.oid = i.inhparent
		JOIN pg_namespace n ON n.oid = p.relnamespace
		WHERE n.nspname = 'public'
		  AND p.relname = ANY($1)
		ORDER BY c.relname
		`,
		[PARTITIONED_AUDIT_PARENTS],
	);
	return new Set(res.rows.map((row) => row.relname));
}

/**
 * Идемпотентно создаёт квартальные партиции `audit_events` и `clinical_audit_logs`
 * на `quartersAhead` кварталов вперёд (по умолчанию 6 кварталов вперёд от `now`),
 * чтобы аудит-записи 2028+ годов не оседали в `_default`.
 *
 * Выполняется строго вне READ ONLY транзакций (прямой `pool.query`).
 */
export async function ensureAuditQuarterPartitions(
	options: EnsureAuditPartitionsOptions = {},
): Promise<AuditPartitionLifecycleResult> {
	const customRunner = options.queryRunner;
	const lockPool: PartitionLockPool = customRunner ?? getDirectPool();
	const now = options.now ?? new Date();
	const quartersAhead = Math.max(2, Math.min(16, Math.trunc(options.quartersAhead ?? 6)));

	const checkedQuarters: string[] = [];
	let client: (PartitionQueryRunner & { release: (destroy?: boolean) => void }) | null = null;
	let lockAcquired = false;
	const runner: PartitionQueryRunner =
		!customRunner && typeof lockPool.connect === "function"
			? (client = await lockPool.connect())
			: lockPool;

	try {
		if (client) {
			const lockRes = await client.query<{ acquired?: boolean }>(
				"SELECT pg_try_advisory_lock(hashtext('audit_partition_lifecycle')) AS acquired",
			);
			lockAcquired = lockRes.rows[0]?.acquired === true;
			if (!lockAcquired) {
				const currentParts = await listExistingAuditPartitions(runner);
				return {
					checkedQuarters,
					createdPartitions: [],
					totalPartitionsAfter: currentParts.size,
				};
			}
		}

		const beforePartitions = await listExistingAuditPartitions(runner);

		for (let offset = 0; offset <= quartersAhead; offset += 1) {
			const targetDate = quarterStartUtc(now, offset);
			checkedQuarters.push(quarterLabel(targetDate));
			await runner.query("SELECT public.ensure_audit_quarter_partitions($1::timestamptz)", [
				targetDate.toISOString(),
			]);
		}

		const afterPartitions = await listExistingAuditPartitions(runner);
		const createdPartitions: string[] = [];
		for (const partName of afterPartitions) {
			if (!beforePartitions.has(partName)) {
				createdPartitions.push(partName);
			}
		}

		if (createdPartitions.length > 0) {
			const infoLog =
				options.logger?.info ??
				((obj: unknown, msg?: string) => partitionLogger.info(obj, msg ?? ""));
			infoLog(
				{ createdPartitions, checkedQuarters },
				"[AuditPartitionLifecycle] Created upcoming quarterly audit partitions",
			);
		}

		return {
			checkedQuarters,
			createdPartitions,
			totalPartitionsAfter: afterPartitions.size,
		};
	} finally {
		if (client) {
			if (lockAcquired) {
				try {
					await client.query(
						"SELECT pg_advisory_unlock(hashtext('audit_partition_lifecycle'))",
					);
				} catch (unlockErr: unknown) {
					partitionLogger.warn(
						{ err: safeLogError(unlockErr) },
						"[AuditPartitionLifecycle] Failed to release advisory lock",
					);
					client.release(true);
					client = null;
				}
			}
			if (client) {
				client.release();
			}
		}
	}
}

export async function runAuditPartitionLifecycleSafe(
	options: EnsureAuditPartitionsOptions = {},
): Promise<AuditPartitionLifecycleResult | null> {
	try {
		return await ensureAuditQuarterPartitions(options);
	} catch (err: unknown) {
		const warnLog = options.logger?.warn ?? ((obj: unknown, msg?: string) => partitionLogger.warn(obj, msg ?? ""));
		warnLog(
			{ err: safeLogError(err) },
			"[AuditPartitionLifecycle] Failed to ensure upcoming audit partitions",
		);
		return null;
	}
}
