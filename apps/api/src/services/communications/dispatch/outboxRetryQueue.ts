/**
 * @file outboxRetryQueue.ts
 * @description Layer 2: Outbox queue locking, transaction isolation,
 * stuck lock release, remainder counting, and patient rate limit accounting.
 */

import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	notInArray,
	or,
	sql,
} from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	communicationOutbox,
	communicationTasks,
	patientCommunicationConsents,
} from "../../../db/schema.js";
import type {
	CommunicationChannelCode,
	CommunicationConsentScope,
} from "../channelRouter.js";
import type { ConsentRecord } from "../deliveryPolicy.js";
import type { OutboxRow } from "./types.js";

export const DEFAULT_MAX_OUTBOX_SWEEP_ORGS = 200;

function clampMaxOutboxSweepOrgs(
	value: number | undefined,
	fallback = DEFAULT_MAX_OUTBOX_SWEEP_ORGS,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.min(1000, Math.trunc(value)));
}

/**
 * Возврат зависших захватов. Процесс мог упасть между «пометил sending» и
 * «записал результат»; без этого такие строки не отправятся никогда.
 */
export async function releaseStuckLocks(
	now: Date,
	stuckLockMinutes: number,
	organizationId: string | null,
	maxOrgs?: number | undefined,
): Promise<number> {
	const threshold = new Date(now.getTime() - stuckLockMinutes * 60_000);
	const stuckFilter = and(
		eq(communicationOutbox.status, "sending" as const),
		or(
			lt(communicationOutbox.lockedAt, threshold),
			isNull(communicationOutbox.lockedAt),
		),
	);

	const run = async (tx: TenantDb, scopeOrgId: string) => {
		const released = await tx
			.update(communicationOutbox)
			.set({
				status: "queued",
				lockedAt: null,
				lockedBy: null,
				nextAttemptAt: now,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, scopeOrgId),
					stuckFilter,
				),
			)
			.returning({ id: communicationOutbox.id });
		return released.length;
	};

	if (organizationId) {
		return withTenantWriteCtx(organizationId, (tx) => run(tx, organizationId));
	}
	const effectiveMaxOrgs = clampMaxOutboxSweepOrgs(maxOrgs);
	const minStuckAtExpr = sql`MIN(COALESCE(${communicationOutbox.lockedAt}, ${communicationOutbox.updatedAt}))`;
	const orgRows = await withCrossTenantInfra((tx) =>
		tx
			.select({ organizationId: communicationOutbox.organizationId })
			.from(communicationOutbox)
			.where(stuckFilter)
			.groupBy(communicationOutbox.organizationId)
			.orderBy(
				sql`${minStuckAtExpr} ASC NULLS FIRST`,
				asc(communicationOutbox.organizationId),
			)
			.limit(effectiveMaxOrgs),
	);
	let releasedTotal = 0;
	for (const entry of orgRows) {
		releasedTotal += await withTenantWriteCtx(entry.organizationId, (tx) =>
			run(tx, entry.organizationId),
		);
	}
	return releasedTotal;
}

/**
 * Захват пачки. SKIP LOCKED пропускает строки, которые уже держит другой
 * процесс: две копии сервера не отправят одно напоминание дважды.
 */
export async function claimBatch(
	now: Date,
	batchSize: number,
	workerId: string,
	organizationId: string | null,
	maxOrgs?: number | undefined,
): Promise<OutboxRow[]> {
	const runForOrg = async (tx: TenantDb, scopeOrgId: string, limit: number) => {
		const scope = [
			eq(communicationOutbox.organizationId, scopeOrgId),
			eq(communicationOutbox.status, "queued" as const),
			lte(communicationOutbox.nextAttemptAt, now),
		];

		const candidates = await tx
			.select({ id: communicationOutbox.id })
			.from(communicationOutbox)
			.where(and(...scope))
			.orderBy(
				asc(communicationOutbox.priorityTier),
				asc(communicationOutbox.nextAttemptAt),
			)
			.limit(limit)
			.for("update", { skipLocked: true });

		if (candidates.length === 0) return [];

		return tx
			.update(communicationOutbox)
			.set({
				status: "sending",
				lockedAt: now,
				lockedBy: workerId,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, scopeOrgId),
					inArray(
						communicationOutbox.id,
						candidates.map((row) => row.id),
					),
				),
			)
			.returning();
	};

	if (batchSize <= 0) return [];

	if (organizationId) {
		return withTenantWriteCtx(organizationId, (tx) => runForOrg(tx, organizationId, batchSize));
	}

	const effectiveMaxOrgs = clampMaxOutboxSweepOrgs(maxOrgs);
	const orgRows = await withCrossTenantInfra((tx) =>
		tx
			.select({
				organizationId: communicationOutbox.organizationId,
				earliestAttemptAt: sql<Date | string | null>`min(${communicationOutbox.nextAttemptAt})`,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.status, "queued" as const),
					lte(communicationOutbox.nextAttemptAt, now),
				),
			)
			.groupBy(communicationOutbox.organizationId)
			.orderBy(
				sql`min(${communicationOutbox.nextAttemptAt}) ASC NULLS FIRST`,
				asc(communicationOutbox.organizationId),
			)
			.limit(effectiveMaxOrgs),
	);

	const collected: OutboxRow[] = [];
	for (const entry of orgRows) {
		if (collected.length >= batchSize) break;
		const remaining = batchSize - collected.length;
		const rows = await withTenantWriteCtx(entry.organizationId, (tx) =>
			runForOrg(tx, entry.organizationId, remaining),
		);
		collected.push(...rows);
	}
	return collected;
}

/**
 * Что осталось лежать в очереди со сроком в будущем. `handledIds` — строки этого
 * прохода: они уже названы своими счётчиками (`retried`, `deferred`), и считать их
 * второй раз значило бы показать администратору удвоенное число.
 */
export async function countQueueRemainder(
	now: Date,
	organizationId: string | null,
	handledIds: readonly string[],
): Promise<{ awaitingRetry: number; awaitingSchedule: number }> {
	const baseFilter = [
		eq(communicationOutbox.status, "queued" as const),
		gt(communicationOutbox.nextAttemptAt, now),
	];
	if (handledIds.length > 0)
		baseFilter.push(notInArray(communicationOutbox.id, [...handledIds]));

	const run = async (tx: TenantDb, scopeOrgId: string) => {
		const [row] = await tx
			.select({
				awaitingRetry: sql<number>`(count(*) filter (where ${communicationOutbox.attempts} > 0))::int`,
				awaitingSchedule: sql<number>`(count(*) filter (where ${communicationOutbox.attempts} = 0))::int`,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, scopeOrgId),
					...baseFilter,
				),
			);

		return {
			awaitingRetry: Number(row?.awaitingRetry ?? 0),
			awaitingSchedule: Number(row?.awaitingSchedule ?? 0),
		};
	};

	if (organizationId) {
		return withTenantReadCtx(organizationId, (tx) => run(tx, organizationId));
	}
	// Single cross-tenant aggregate query (only two integer counters, zero PII):
	// avoids N+1 tenant transactions and avoids silently truncating totals behind a LIMIT.
	return withCrossTenantInfra(async (tx) => {
		const [row] = await tx
			.select({
				awaitingRetry: sql<number>`(count(*) filter (where ${communicationOutbox.attempts} > 0))::int`,
				awaitingSchedule: sql<number>`(count(*) filter (where ${communicationOutbox.attempts} = 0))::int`,
			})
			.from(communicationOutbox)
			.where(and(...baseFilter));
		return {
			awaitingRetry: Number(row?.awaitingRetry ?? 0),
			awaitingSchedule: Number(row?.awaitingSchedule ?? 0),
		};
	});
}

export async function loadConsents(
	organizationId: string,
	patientIds: string[],
): Promise<Map<string, ConsentRecord[]>> {
	const byPatient = new Map<string, ConsentRecord[]>();
	if (patientIds.length === 0) return byPatient;

	return withTenantReadCtx(organizationId, async (tx: TenantDb) => {
		const rows = await tx
			.select({
				patientId: patientCommunicationConsents.patientId,
				channel: patientCommunicationConsents.channel,
				scope: patientCommunicationConsents.scope,
				state: patientCommunicationConsents.state,
			})
			.from(patientCommunicationConsents)
			.where(
				and(
					eq(patientCommunicationConsents.organizationId, organizationId),
					inArray(patientCommunicationConsents.patientId, patientIds),
				),
			);

		for (const row of rows) {
			const list = byPatient.get(row.patientId) ?? [];
			list.push({
				channel: row.channel,
				scope: row.scope,
				state: row.state,
			});
			byPatient.set(row.patientId, list);
		}
		return byPatient;
	});
}

/** Сколько сообщений уже ушло пациенту за сегодня — против навязчивости. */
export async function countSentToday(
	organizationId: string,
	patientIds: string[],
	now: Date,
): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	if (patientIds.length === 0) return counts;

	const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
	return withTenantReadCtx(organizationId, async (tx: TenantDb) => {
		const rows = await tx
			.select({
				patientId: communicationOutbox.patientId,
				total: sql<number>`count(*)::int`,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					inArray(communicationOutbox.patientId, patientIds),
					inArray(communicationOutbox.status, ["sent", "delivered"]),
					isNotNull(communicationOutbox.sentAt),
					sql`${communicationOutbox.sentAt} >= ${dayStart.toISOString()}`,
				),
			)
			.groupBy(communicationOutbox.patientId);

		for (const row of rows) {
			if (row.patientId) counts.set(row.patientId, Number(row.total));
		}
		return counts;
	});
}

export async function markSuppressed(
	row: OutboxRow,
	reason: string,
	now: Date,
): Promise<void> {
	const organizationId = row.organizationId?.trim();
	if (!organizationId) {
		throw new Error("markSuppressed: organizationId is required");
	}
	await withTenantWriteCtx(organizationId, async (tx: TenantDb) => {
		const updated = await tx
			.update(communicationOutbox)
			.set({
				status: "suppressed",
				lockedAt: null,
				lockedBy: null,
				lastErrorClass: "suppressed",
				lastErrorMessage: reason,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.id, row.id),
					eq(communicationOutbox.status, "sending"),
					...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
				),
			)
			.returning({ id: communicationOutbox.id });

		if (updated.length > 0 && row.taskId) {
			await tx
				.update(communicationTasks)
				.set({
					status: "failed",
					lastErrorMessage: reason,
					lastEventAt: now,
				})
				.where(
					and(
						eq(communicationTasks.organizationId, organizationId),
						eq(communicationTasks.id, row.taskId),
					),
				);
		}
	});
}

export async function markDeferred(
	row: OutboxRow,
	notBefore: Date,
	reason: string,
	now: Date,
): Promise<void> {
	const organizationId = row.organizationId?.trim();
	if (!organizationId) {
		throw new Error("markDeferred: organizationId is required");
	}
	await withTenantWriteCtx(organizationId, async (tx: TenantDb) => {
		await tx
			.update(communicationOutbox)
			.set({
				status: "queued",
				lockedAt: null,
				lockedBy: null,
				nextAttemptAt: notBefore,
				lastErrorClass: "deferred",
				lastErrorMessage: reason,
				updatedAt: now,
			})
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.id, row.id),
					eq(communicationOutbox.status, "sending"),
					...(row.lockedBy ? [eq(communicationOutbox.lockedBy, row.lockedBy)] : []),
				),
			);
	});
}
