import { createHash } from "node:crypto";
import { and, asc, eq, getTableColumns, gt, or, sql } from "drizzle-orm";
import type { TenantDb } from "./rls.js";
import { auditEvents, clinicalAuditLogs } from "./schema.js";

export const AUDIT_HASH_GENESIS = "GENESIS";

export interface AuditEventHashInput {
	prevHash: string | null;
	id: string;
	organizationId: string;
	actorUserId: string | null;
	entityType: string;
	entityId: string;
	action: string;
	reason: string | null;
	createdAt: Date | string;
}

export interface ClinicalAuditLogHashInput {
	prevHash: string | null;
	id: string;
	organizationId: string;
	actorUserId: string | null;
	userId: string | null;
	action: string | null;
	eventType: string | null;
	entityType: string | null;
	entityId: string | null;
	resourceType: string | null;
	resourceId: string | null;
	createdAt: Date | string;
}

function toUtcMsIso(value: Date | string): string {
	const date = value instanceof Date ? value : new Date(value);
	return date.toISOString();
}

function sha256Hex(payload: string): string {
	return createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * Computes canonical SHA-256 chain hash for `audit_events`.
 * Must stay 1:1 aligned with PG18 `compute_audit_events_entry_hash(...)`.
 */
export function computeAuditEventEntryHash(row: AuditEventHashInput): string {
	const payload = [
		row.prevHash ?? AUDIT_HASH_GENESIS,
		row.id,
		row.organizationId,
		row.actorUserId ?? "",
		row.entityType,
		row.entityId,
		row.action,
		row.reason ?? "",
		toUtcMsIso(row.createdAt),
	].join("|");
	return sha256Hex(payload);
}

/**
 * Computes canonical SHA-256 chain hash for `clinical_audit_logs`.
 * Intentionally excludes `patient_id` so patient merge reassignment in
 * `patientMergeExecutor.ts` (`clinical_audit_logs_merge_guard()`) stays valid
 * without mutating the cryptographic audit chain.
 */
export function computeClinicalAuditEntryHash(
	row: ClinicalAuditLogHashInput,
): string {
	const payload = [
		row.prevHash ?? AUDIT_HASH_GENESIS,
		row.id,
		row.organizationId,
		row.actorUserId ?? "",
		row.userId ?? "",
		row.action ?? "",
		row.eventType ?? "",
		row.entityType ?? "",
		row.entityId ?? "",
		row.resourceType ?? "",
		row.resourceId ?? "",
		toUtcMsIso(row.createdAt),
	].join("|");
	return sha256Hex(payload);
}

export interface AuditChainVerificationResult {
	valid: boolean;
	checkedCount: number;
	brokenRowId: string | null;
	reason: string | null;
}

const VERIFY_PAGE_SIZE = 500;

/**
 * Verifies the SHA-256 cryptographic hash chain for an organization's audit log
 * using keyset pagination (0 OFFSET).
 */
export async function verifyAuditHashChain(
	executor: TenantDb,
	options: {
		table: "audit_events" | "clinical_audit_logs";
		organizationId: string;
		maxRows?: number | undefined;
	},
): Promise<AuditChainVerificationResult> {
	let expectedPrevHash: string | null = null;
	let checkedCount = 0;
	let cursorCreatedAtUs: string | null = null;
	let cursorId: string | null = null;
	const maxRows = options.maxRows ?? 10_000;

	while (checkedCount < maxRows) {
		const pageLimit = Math.min(VERIFY_PAGE_SIZE, maxRows - checkedCount);
		if (options.table === "audit_events") {
			// Preserve PostgreSQL microsecond precision across keyset pages (JS Date truncates to ms and re-fetches row #500).
			const cursorTs =
				cursorCreatedAtUs !== null
					? sql<Date>`${cursorCreatedAtUs}::timestamptz`
					: null;
			const cursorCondition =
				cursorTs !== null && cursorId !== null
					? or(
							gt(auditEvents.createdAt, cursorTs),
							and(
								eq(auditEvents.createdAt, cursorTs),
								gt(auditEvents.id, cursorId),
							),
						)
					: undefined;
			const rows = await executor
				.select({
					...getTableColumns(auditEvents),
					cursorCreatedAtUs: sql<string>`to_char(${auditEvents.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
				})
				.from(auditEvents)
				.where(
					cursorCondition
						? and(
								eq(auditEvents.organizationId, options.organizationId),
								cursorCondition,
							)
						: eq(auditEvents.organizationId, options.organizationId),
				)
				.orderBy(asc(auditEvents.createdAt), asc(auditEvents.id))
				.limit(pageLimit);
			if (rows.length === 0) break;
			for (const row of rows) {
				checkedCount++;
				if (!row.entryHash) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: "Missing entry_hash",
					};
				}
				if ((row.prevHash ?? null) !== expectedPrevHash) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: `prev_hash mismatch: expected ${expectedPrevHash ?? "NULL"}, got ${row.prevHash ?? "NULL"}`,
					};
				}
				const expectedEntry = computeAuditEventEntryHash({
					prevHash: row.prevHash,
					id: row.id,
					organizationId: row.organizationId,
					actorUserId: row.actorUserId,
					entityType: row.entityType,
					entityId: row.entityId,
					action: row.action,
					reason: row.reason,
					createdAt: row.createdAt,
				});
				if (row.entryHash !== expectedEntry) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: "entry_hash digest mismatch",
					};
				}
				expectedPrevHash = row.entryHash;
				cursorCreatedAtUs = row.cursorCreatedAtUs;
				cursorId = row.id;
			}
			if (rows.length < pageLimit) break;
		} else {
			const cursorTs =
				cursorCreatedAtUs !== null
					? sql<Date>`${cursorCreatedAtUs}::timestamptz`
					: null;
			const cursorCondition =
				cursorTs !== null && cursorId !== null
					? or(
							gt(clinicalAuditLogs.createdAt, cursorTs),
							and(
								eq(clinicalAuditLogs.createdAt, cursorTs),
								gt(clinicalAuditLogs.id, cursorId),
							),
						)
					: undefined;
			const rows = await executor
				.select({
					...getTableColumns(clinicalAuditLogs),
					cursorCreatedAtUs: sql<string>`to_char(${clinicalAuditLogs.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
				})
				.from(clinicalAuditLogs)
				.where(
					cursorCondition
						? and(
								eq(clinicalAuditLogs.organizationId, options.organizationId),
								cursorCondition,
							)
						: eq(clinicalAuditLogs.organizationId, options.organizationId),
				)
				.orderBy(asc(clinicalAuditLogs.createdAt), asc(clinicalAuditLogs.id))
				.limit(pageLimit);
			if (rows.length === 0) break;
			for (const row of rows) {
				checkedCount++;
				if (!row.entryHash) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: "Missing entry_hash",
					};
				}
				if ((row.prevHash ?? null) !== expectedPrevHash) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: `prev_hash mismatch: expected ${expectedPrevHash ?? "NULL"}, got ${row.prevHash ?? "NULL"}`,
					};
				}
				const expectedEntry = computeClinicalAuditEntryHash({
					prevHash: row.prevHash,
					id: row.id,
					organizationId: row.organizationId,
					actorUserId: row.actorUserId,
					userId: row.userId,
					action: row.action,
					eventType: row.eventType,
					entityType: row.entityType,
					entityId: row.entityId,
					resourceType: row.resourceType,
					resourceId: row.resourceId,
					createdAt: row.createdAt,
				});
				if (row.entryHash !== expectedEntry) {
					return {
						valid: false,
						checkedCount,
						brokenRowId: row.id,
						reason: "entry_hash digest mismatch",
					};
				}
				expectedPrevHash = row.entryHash;
				cursorCreatedAtUs = row.cursorCreatedAtUs;
				cursorId = row.id;
			}
			if (rows.length < pageLimit) break;
		}
	}

	return {
		valid: true,
		checkedCount,
		brokenRowId: null,
		reason: null,
	};
}
