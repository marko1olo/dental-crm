/**
 * ephemeralRecordsRetentionService.ts — Bounded TTL Retention для эфемерных таблиц (08X Зона #18).
 *
 * Предотвращает неограниченный рост БД на 4 ГБ / HDD узлах клиник за 1–2 года работы:
 * - `portal_otp_codes` (истёкшие > 7 дней)
 * - `portal_revoked_tokens` (истёкшие > 7 дней)
 * - `schedule_slot_leases` (истёкшие > 1 дня)
 * - `staff_sessions` (истёкшие или отозванные > 30 дней)
 *
 * Все удаления идут строго батчами (`LIMIT <= 500`, `FOR UPDATE SKIP LOCKED`)
 * внутри `FORCE RLS` транзакций (`withTenantWriteCtx`) под `pg_try_advisory_xact_lock`.
 */

import { and, asc, isNotNull, lt, or, sql } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../db/rls.js";
import {
	portalOtpCodes,
	portalRevokedTokens,
	scheduleSlotLeases,
	staffSessions,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";

const logger = createApiLogger("ephemeralRecordsRetention");

const MS_PER_DAY = 86_400_000;
const DEFAULT_BATCH_SIZE = 500;
const DEFAULT_MAX_ORGS = 200;

export const DEFAULT_OTP_RETENTION_DAYS = 7;
export const DEFAULT_REVOKED_TOKEN_RETENTION_DAYS = 7;
export const DEFAULT_SLOT_LEASE_RETENTION_DAYS = 1;
export const DEFAULT_STAFF_SESSION_RETENTION_DAYS = 30;

export interface EphemeralRetentionOptions {
	readonly organizationId?: string | undefined;
	readonly now?: Date | undefined;
	readonly batchSize?: number | undefined;
	readonly maxOrgs?: number | undefined;
	readonly otpRetentionDays?: number | undefined;
	readonly revokedTokenRetentionDays?: number | undefined;
	readonly slotLeaseRetentionDays?: number | undefined;
	readonly staffSessionRetentionDays?: number | undefined;
}

export interface EphemeralRetentionReport {
	readonly organizationsProcessed: number;
	readonly deletedPortalOtpCodes: number;
	readonly deletedPortalRevokedTokens: number;
	readonly deletedScheduleSlotLeases: number;
	readonly deletedStaffSessions: number;
	readonly totalDeleted: number;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
	if (value === undefined || !Number.isFinite(value)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(value)));
}

function extractRowCount(res: { rowCount?: number | null }): number {
	return typeof res.rowCount === "number" && Number.isFinite(res.rowCount) ? res.rowCount : 0;
}

async function pruneOrgEphemeralRecordsInTx(
	tx: TenantDb,
	organizationId: string,
	cutoffs: {
		readonly otpCutoff: Date;
		readonly revokedTokenCutoff: Date;
		readonly slotLeaseCutoff: Date;
		readonly staffSessionCutoff: Date;
	},
	batchSize: number,
): Promise<{
	readonly skippedLocked: boolean;
	readonly otp: number;
	readonly revokedTokens: number;
	readonly slotLeases: number;
	readonly staffSessions: number;
}> {
	const lockRes = await tx.execute<{ acquired?: boolean }>(
		sql`SELECT pg_try_advisory_xact_lock(hashtext(${organizationId}), hashtext('ephemeral_retention')) AS acquired`,
	);
	if (lockRes.rows[0]?.acquired !== true) {
		return { skippedLocked: true, otp: 0, revokedTokens: 0, slotLeases: 0, staffSessions: 0 };
	}

	const otpRes = await tx.execute(sql`
		WITH stale AS (
			SELECT id
			FROM portal_otp_codes
			WHERE organization_id = ${organizationId}::uuid
				AND expires_at < ${cutoffs.otpCutoff}
			ORDER BY expires_at ASC
			LIMIT ${batchSize}
			FOR UPDATE SKIP LOCKED
		)
		DELETE FROM portal_otp_codes AS target
		USING stale
		WHERE target.id = stale.id
			AND target.organization_id = ${organizationId}::uuid
	`);

	const revokedRes = await tx.execute(sql`
		WITH stale AS (
			SELECT id
			FROM portal_revoked_tokens
			WHERE organization_id = ${organizationId}::uuid
				AND expires_at < ${cutoffs.revokedTokenCutoff}
			ORDER BY expires_at ASC
			LIMIT ${batchSize}
			FOR UPDATE SKIP LOCKED
		)
		DELETE FROM portal_revoked_tokens AS target
		USING stale
		WHERE target.id = stale.id
			AND target.organization_id = ${organizationId}::uuid
	`);

	const leaseRes = await tx.execute(sql`
		WITH stale AS (
			SELECT id
			FROM schedule_slot_leases
			WHERE organization_id = ${organizationId}::uuid
				AND expires_at < ${cutoffs.slotLeaseCutoff}
			ORDER BY expires_at ASC
			LIMIT ${batchSize}
			FOR UPDATE SKIP LOCKED
		)
		DELETE FROM schedule_slot_leases AS target
		USING stale
		WHERE target.id = stale.id
			AND target.organization_id = ${organizationId}::uuid
	`);

	const sessionRes = await tx.execute(sql`
		WITH stale AS (
			SELECT id
			FROM staff_sessions
			WHERE organization_id = ${organizationId}::uuid
				AND (
					expires_at < ${cutoffs.staffSessionCutoff}
					OR (revoked_at IS NOT NULL AND revoked_at < ${cutoffs.staffSessionCutoff})
				)
			ORDER BY LEAST(expires_at, COALESCE(revoked_at, expires_at)) ASC, id ASC
			LIMIT ${batchSize}
			FOR UPDATE SKIP LOCKED
		)
		DELETE FROM staff_sessions AS target
		USING stale
		WHERE target.id = stale.id
			AND target.organization_id = ${organizationId}::uuid
	`);

	return {
		skippedLocked: false,
		otp: extractRowCount(otpRes),
		revokedTokens: extractRowCount(revokedRes),
		slotLeases: extractRowCount(leaseRes),
		staffSessions: extractRowCount(sessionRes),
	};
}

/**
 * Выполняет один ограниченный по времени и памяти проход ретеншна эфемерных таблиц.
 */
export async function runEphemeralRecordsRetentionBatch(
	options: EphemeralRetentionOptions = {},
): Promise<EphemeralRetentionReport> {
	const now = options.now ?? new Date();
	const batchSize = clampInt(options.batchSize, DEFAULT_BATCH_SIZE, 1, 2000);
	const maxOrgs = clampInt(options.maxOrgs, DEFAULT_MAX_ORGS, 1, 1000);
	const otpDays = clampInt(options.otpRetentionDays, DEFAULT_OTP_RETENTION_DAYS, 1, 365);
	const revokedDays = clampInt(
		options.revokedTokenRetentionDays,
		DEFAULT_REVOKED_TOKEN_RETENTION_DAYS,
		1,
		365,
	);
	const leaseDays = clampInt(options.slotLeaseRetentionDays, DEFAULT_SLOT_LEASE_RETENTION_DAYS, 1, 90);
	const sessionDays = clampInt(
		options.staffSessionRetentionDays,
		DEFAULT_STAFF_SESSION_RETENTION_DAYS,
		1,
		365,
	);

	const cutoffs = {
		otpCutoff: new Date(now.getTime() - otpDays * MS_PER_DAY),
		revokedTokenCutoff: new Date(now.getTime() - revokedDays * MS_PER_DAY),
		slotLeaseCutoff: new Date(now.getTime() - leaseDays * MS_PER_DAY),
		staffSessionCutoff: new Date(now.getTime() - sessionDays * MS_PER_DAY),
	};

	const targetOrgIds: string[] = options.organizationId
		? [options.organizationId]
		: await withCrossTenantInfra(async (tx) => {
				const minOtpAgeExpr = sql`MIN(${portalOtpCodes.expiresAt})`;
				const minRevokedAgeExpr = sql`MIN(${portalRevokedTokens.expiresAt})`;
				const minLeaseAgeExpr = sql`MIN(${scheduleSlotLeases.expiresAt})`;
				const minSessionAgeExpr = sql`MIN(LEAST(${staffSessions.expiresAt}, COALESCE(${staffSessions.revokedAt}, ${staffSessions.expiresAt})))`;

				const otpOrgs = await tx
					.select({
						organizationId: portalOtpCodes.organizationId,
						oldestIso: sql<string>`to_char(${minOtpAgeExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(portalOtpCodes)
					.where(lt(portalOtpCodes.expiresAt, cutoffs.otpCutoff))
					.groupBy(portalOtpCodes.organizationId)
					.orderBy(asc(minOtpAgeExpr), asc(portalOtpCodes.organizationId))
					.limit(maxOrgs);
				const revokedOrgs = await tx
					.select({
						organizationId: portalRevokedTokens.organizationId,
						oldestIso: sql<string>`to_char(${minRevokedAgeExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(portalRevokedTokens)
					.where(lt(portalRevokedTokens.expiresAt, cutoffs.revokedTokenCutoff))
					.groupBy(portalRevokedTokens.organizationId)
					.orderBy(asc(minRevokedAgeExpr), asc(portalRevokedTokens.organizationId))
					.limit(maxOrgs);
				const leaseOrgs = await tx
					.select({
						organizationId: scheduleSlotLeases.organizationId,
						oldestIso: sql<string>`to_char(${minLeaseAgeExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(scheduleSlotLeases)
					.where(lt(scheduleSlotLeases.expiresAt, cutoffs.slotLeaseCutoff))
					.groupBy(scheduleSlotLeases.organizationId)
					.orderBy(asc(minLeaseAgeExpr), asc(scheduleSlotLeases.organizationId))
					.limit(maxOrgs);
				const sessionOrgs = await tx
					.select({
						organizationId: staffSessions.organizationId,
						oldestIso: sql<string>`to_char(${minSessionAgeExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(staffSessions)
					.where(
						or(
							lt(staffSessions.expiresAt, cutoffs.staffSessionCutoff),
							and(
								isNotNull(staffSessions.revokedAt),
								lt(staffSessions.revokedAt, cutoffs.staffSessionCutoff),
							),
						),
					)
					.groupBy(staffSessions.organizationId)
					.orderBy(asc(minSessionAgeExpr), asc(staffSessions.organizationId))
					.limit(maxOrgs);

				// Merge across all 4 tables by earliest expiry timestamp (microsecond UTC text)
				// so a flooded portal_otp_codes queue cannot starve older revoked tokens, leases, or sessions.
				const earliestByOrg = new Map<string, string>();
				for (const list of [otpOrgs, revokedOrgs, leaseOrgs, sessionOrgs]) {
					for (const row of list) {
						const prev = earliestByOrg.get(row.organizationId);
						if (prev === undefined || row.oldestIso < prev) {
							earliestByOrg.set(row.organizationId, row.oldestIso);
						}
					}
				}
				return Array.from(earliestByOrg.entries())
					.sort((a, b) => {
						if (a[1] < b[1]) return -1;
						if (a[1] > b[1]) return 1;
						if (a[0] < b[0]) return -1;
						if (a[0] > b[0]) return 1;
						return 0;
					})
					.slice(0, maxOrgs)
					.map(([organizationId]) => organizationId);
			});

	let organizationsProcessed = 0;
	let deletedPortalOtpCodes = 0;
	let deletedPortalRevokedTokens = 0;
	let deletedScheduleSlotLeases = 0;
	let deletedStaffSessions = 0;

	for (const orgId of targetOrgIds) {
		try {
			const res = await withTenantWriteCtx(orgId, (tx) =>
				pruneOrgEphemeralRecordsInTx(tx, orgId, cutoffs, batchSize),
			);
			if (!res.skippedLocked) {
				organizationsProcessed += 1;
				deletedPortalOtpCodes += res.otp;
				deletedPortalRevokedTokens += res.revokedTokens;
				deletedScheduleSlotLeases += res.slotLeases;
				deletedStaffSessions += res.staffSessions;
			}
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), organizationId: orgId },
				"[EphemeralRetention] Failed to prune stale records for organization",
			);
		}
	}

	const totalDeleted =
		deletedPortalOtpCodes +
		deletedPortalRevokedTokens +
		deletedScheduleSlotLeases +
		deletedStaffSessions;

	if (totalDeleted > 0) {
		logger.info(
			{
				organizationsProcessed,
				deletedPortalOtpCodes,
				deletedPortalRevokedTokens,
				deletedScheduleSlotLeases,
				deletedStaffSessions,
				totalDeleted,
			},
			"[EphemeralRetention] Pruned stale ephemeral records",
		);
	}

	return {
		organizationsProcessed,
		deletedPortalOtpCodes,
		deletedPortalRevokedTokens,
		deletedScheduleSlotLeases,
		deletedStaffSessions,
		totalDeleted,
	};
}
