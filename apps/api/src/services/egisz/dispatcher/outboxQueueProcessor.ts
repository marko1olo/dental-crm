/**
 * Layer 2: EGISZ REMD Outbox Queue Processor & Worker Dispatcher.
 * Manages background outbox queue processing, concurrency locks, retry backoff,
 * cryptographic audit trails, and submission status transitions.
 * Zero mocks: strictly dispatches genuine signed packages with doctor UKEP (FZ-63 / Order 911n).
 */

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	egiszOutbox,
	type EgiszOutboxItem,
} from "../../../db/schema.js";
import { appendEgiszAuditLog, computePayloadSha256 } from "../EgiszAuditService.js";
import {
	OiisGatewayClient,
} from "../OiisGatewayClient.js";
import { canonicalizeCdaXml } from "../../cda/signature.js";
import type {
	EgiszQueueHealthSummary,
	EgiszRemdRegistrationReceipt,
	EnqueueSignedPackageInput,
	EnqueueSignedPackageResult,
	OutboxProcessResult,
} from "./types.js";
import { getReceiptByOutboxId, getReceiptByVisitId } from "./receiptManager.js";
import { syncPendingStatuses } from "./statusSyncer.js";
import { processOutboxRow } from "./outboxRowSender.js";
import { resolveN3HealthConfig } from "../../../routes/egisz/n3/n3Config.js";
import { isValidUuid, type N3HealthVipnetConfig } from "@dental/shared";
import { calculateEgiszRetryDelayMs } from "./egiszGatewayClient.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { isNotSandboxEgiszOutboxSql } from "../../finance/trainingSandboxIsolation.js";
import { addRussianBusinessDays } from "../../medlegal/egiszSlaAndBatchService.js";

const logger = createApiLogger("egiszOutboxDispatcher");

export interface StaleLockRecoveryState {
	nextAttempt: number;
	delayMs: number;
	isTerminal: boolean;
	nextStatus: "failed" | "ready_for_dispatch";
}

export type RetrySingleOutboxItemResult =
	| { readonly kind: "not_found" }
	| {
			readonly kind: "conflict";
			readonly reason: "already_registered" | "in_progress";
			readonly status: string;
	  }
	| {
			readonly kind: "vipnet_unconfigured";
			readonly success: false;
			readonly resultItem: OutboxProcessResult["results"][number];
			readonly errorMessage: string;
	  }
	| {
			readonly kind: "processed";
			readonly success: boolean;
			readonly resultItem: OutboxProcessResult["results"][number];
	  };

export class EgiszVipnetConfigUnresolvedError extends Error {
	readonly organizationId: string;
	readonly source: string;

	constructor(organizationId: string, source: string) {
		super(
			`Канал ЕГИСЗ / ViPNet для клиники ${organizationId} не настроен (источник: ${source}). Отправка по маршруту по умолчанию запрещена. Заполните настройки канала клиники и повторите отправку.`,
		);
		this.name = "EgiszVipnetConfigUnresolvedError";
		this.organizationId = organizationId;
		this.source = source;
	}
}

/**
 * Computes the next outbox state when recovering an item from a stale sending lock.
 */
export function resolveStaleLockRecoveryState(
	attempts: number,
	maxAttempts: number,
): StaleLockRecoveryState {
	const nextAttempt = attempts + 1;
	const delayMs = calculateEgiszRetryDelayMs(nextAttempt);
	const isTerminal = nextAttempt >= maxAttempts;
	const nextStatus = isTerminal ? "failed" : "ready_for_dispatch";
	return { nextAttempt, delayMs, isTerminal, nextStatus };
}

function clampMaxOrgs(value: number | undefined, fallback = 50): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.min(200, Math.trunc(value)));
}

export class EgiszOutboxDispatcher {
	private readonly client: OiisGatewayClient;

	constructor(client?: OiisGatewayClient) {
		this.client = client ?? new OiisGatewayClient();
	}

	public getClient(): OiisGatewayClient {
		return this.client;
	}

	/**
	 * Резолвит OiisGatewayClient с учетом настроек клиники из БД (workspaceFeatureFlags.n3HealthVipnetConfig)
	 * DEF-EG-02: считывание настроек ViPNet конкретной организации.
	 */
	public async resolveClientForOrg(organizationId?: string): Promise<OiisGatewayClient> {
		if (!organizationId) return this.client;
		let n3Res: { config: N3HealthVipnetConfig | null; source: string };
		try {
			n3Res = await resolveN3HealthConfig(organizationId);
		} catch (err: unknown) {
			logger.error(
				{ err: safeLogError(err), organizationId },
				"Failed to resolve N3Health ViPNet config for org — failing closed, no default gateway fallback",
			);
			throw new EgiszVipnetConfigUnresolvedError(organizationId, "resolve_error");
		}
		if (n3Res.config) {
			const restBaseUrl = (process.env.EGISZ_N3_BASE_URL || "").replace(/\/+$/, "");
			return new OiisGatewayClient({
				baseUrl: restBaseUrl,
				guid: n3Res.config.authGuid,
				lpuId: n3Res.config.idLpu,
				clinicOid: n3Res.config.clinicOid,
				apiKey: n3Res.config.eventLogToken,
				timeoutMs: n3Res.config.timeoutMs,
			});
		}
		logger.error(
			{ organizationId, source: n3Res.source },
			"N3Health ViPNet config not found for org — failing closed, no default gateway fallback",
		);
		throw new EgiszVipnetConfigUnresolvedError(organizationId, n3Res.source);
	}

	/**
	 * Enqueues a pre-signed SEMD package with UKEP into the EGISZ REMD Outbox Queue.
	 * Guarantees zero-blocking UI operation: writes to egisz_outbox & egisz_logs,
	 * appends cryptographic audit record, and returns immediately.
	 */
	public async enqueueSignedPackage(
		input: EnqueueSignedPackageInput,
	): Promise<EnqueueSignedPackageResult> {
		const canonicalXml = canonicalizeCdaXml(input.pkg.xmlCanonicalPayload);
		const payloadHashSha256 = computePayloadSha256(canonicalXml);
		const dedupeKey = `${input.pkg.documentId}-v${input.pkg.documentVersion}`;

		const rawDoctorSignedAt = input.pkg.doctorSignature.signedAt?.trim() ?? "";
		const doctorSignedAt = rawDoctorSignedAt ? new Date(rawDoctorSignedAt) : null;
		if (!doctorSignedAt || Number.isNaN(doctorSignedAt.getTime())) {
			throw new Error("Не указана корректная дата подписания УКЭП врача (doctorSignature.signedAt).");
		}
		const rawMoSignedAt = input.pkg.moSignature?.signedAt?.trim() ?? "";
		const moSignedAt = rawMoSignedAt ? new Date(rawMoSignedAt) : null;
		if (input.pkg.moSignature && (!moSignedAt || Number.isNaN(moSignedAt.getTime()))) {
			throw new Error("Не указана корректная дата подписания УКЭП медицинской организации (moSignature.signedAt).");
		}
		const remdSlaDeadlineAt = addRussianBusinessDays(doctorSignedAt, 1).deadlineAt;

		const outboxRow = await withTenantWriteCtx(input.organizationId, async (tx) => {
			const [row] = await tx
				.insert(egiszOutbox)
				.values({
					organizationId: input.organizationId,
					visitId: input.visitId,
					patientId: input.patientId,
					doctorId: input.doctorId,
					documentId: input.documentId ?? null,
					docTypeNsiCode: input.pkg.metadata.docTypeNsiCode || "108",
					status: "ready_for_dispatch",
					payloadXml: canonicalXml,
					payloadHashSha256,
					doctorSignaturePkcs7: input.pkg.doctorSignature.signatureBase64,
					doctorCertSerial: input.pkg.doctorSignature.certificateSerialNumber,
					doctorCertSubject: input.pkg.doctorSignature.certificateSubject,
					doctorSignedAt,
					remdSlaDeadlineAt,
					moSignaturePkcs7: input.pkg.moSignature?.signatureBase64 ?? null,
					moCertSerial: input.pkg.moSignature?.certificateSerialNumber ?? null,
					moCertSubject: input.pkg.moSignature?.certificateSubject ?? null,
					moSignedAt,
					attempts: 0,
					maxAttempts: 5,
					scheduledAt: new Date(),
					nextAttemptAt: new Date(),
					dedupeKey,
				})
				.onConflictDoUpdate({
					target: [egiszOutbox.organizationId, egiszOutbox.dedupeKey],
					set: {
						status: "ready_for_dispatch",
						payloadXml: canonicalXml,
						payloadHashSha256,
						doctorSignaturePkcs7: input.pkg.doctorSignature.signatureBase64,
						doctorCertSerial: input.pkg.doctorSignature.certificateSerialNumber,
						doctorCertSubject: input.pkg.doctorSignature.certificateSubject,
						doctorSignedAt,
						remdSlaDeadlineAt,
						moSignaturePkcs7: input.pkg.moSignature?.signatureBase64 ?? null,
						moCertSerial: input.pkg.moSignature?.certificateSerialNumber ?? null,
						moCertSubject: input.pkg.moSignature?.certificateSubject ?? null,
						moSignedAt,
						attempts: 0,
						nextAttemptAt: new Date(),
						updatedAt: new Date(),
					},
				})
				.returning();

			if (!row) {
				throw new Error("Не удалось сохранить запись пакета в egisz_outbox.");
			}

			// Append cryptographic audit trail for immutable legal record
			await appendEgiszAuditLog(tx, {
				organizationId: input.organizationId,
				eventType: "REMD_SEMD_QUEUED",
				entityType: "egisz_outbox",
				entityId: row.id,
				patientId: input.patientId,
				actorUserId: input.actorUserId ?? null,
				payload: {
					outboxId: row.id,
					logId: row.id,
					visitId: input.visitId,
					documentId: input.documentId ?? null,
					docTypeNsiCode: input.pkg.metadata.docTypeNsiCode,
					doctorCertSubject: input.pkg.doctorSignature.certificateSubject,
					dedupeKey,
				},
			});

			return row;
		});

		return {
			success: true,
			outboxId: outboxRow.id,
			logId: outboxRow.id,
			dedupeKey,
			status: "ready_for_dispatch",
			canonicalXmlLength: canonicalXml.length,
		};
	}

	/**
	 * Processes pending EGISZ REMD submissions for an organization (or all organizations).
	 * Uses atomic PostgreSQL SELECT ... FOR UPDATE SKIP LOCKED + UPDATE inside a single
	 * ACID transaction for both stale lock recovery and batch claiming.
	 */
	public async processPendingQueue(
		organizationId?: string,
		limit = 50,
		maxOrgs = 50,
	): Promise<OutboxProcessResult> {
		const result: OutboxProcessResult = {
			processedCount: 0,
			successCount: 0,
			failedCount: 0,
			results: [],
		};

		if (limit <= 0) {
			return result;
		}
		const effectiveMaxOrgs = clampMaxOrgs(maxOrgs, 50);

		// 1. Atomic stale lock recovery: recover items stuck in 'sending' without transaction ID for > 5 minutes
		const staleThreshold = new Date(Date.now() - 5 * 60_000);
		const recoverStaleForOrg = async (
			tx: TenantDb,
			scopeOrgId: string,
		): Promise<void> => {
			const staleWhere = and(
				eq(egiszOutbox.organizationId, scopeOrgId),
				eq(egiszOutbox.status, "sending"),
				sql`${egiszOutbox.remdTransactionId} IS NULL`,
				or(
					lte(egiszOutbox.lockedAt, staleThreshold),
					sql`${egiszOutbox.lockedAt} IS NULL`,
				),
			);

			const lockedStaleRows = await tx
				.select({
					id: egiszOutbox.id,
					attempts: egiszOutbox.attempts,
					maxAttempts: egiszOutbox.maxAttempts,
					organizationId: egiszOutbox.organizationId,
					visitId: egiszOutbox.visitId,
					patientId: egiszOutbox.patientId,
				})
				.from(egiszOutbox)
				.where(staleWhere)
				.orderBy(asc(egiszOutbox.lockedAt), asc(egiszOutbox.id))
				.limit(limit)
				.for("update", { skipLocked: true });

			for (const staleRow of lockedStaleRows) {
				const { nextAttempt, delayMs, isTerminal, nextStatus } = resolveStaleLockRecoveryState(
					staleRow.attempts,
					staleRow.maxAttempts,
				);
				const recoveredAt = new Date();

				await tx
					.update(egiszOutbox)
					.set({
						status: nextStatus,
						attempts: nextAttempt,
						nextAttemptAt: new Date(recoveredAt.getTime() + (isTerminal ? 0 : delayMs)),
						lastErrorClass: "StaleLockTimeout",
						lastErrorMessage: "Сброс зависшей блокировки воркера (таймаут отправки > 5 мин)",
						lockedAt: null,
						lockedBy: null,
						updatedAt: recoveredAt,
					})
					.where(
						and(
							eq(egiszOutbox.id, staleRow.id),
							eq(egiszOutbox.organizationId, scopeOrgId),
							eq(egiszOutbox.status, "sending"),
						),
					);

				await appendEgiszAuditLog(tx, {
					organizationId: scopeOrgId,
					eventType: isTerminal ? "REMD_STALE_LOCK_EXHAUSTED" : "REMD_STALE_LOCK_RECOVERED",
					entityType: "egisz_outbox",
					entityId: staleRow.id,
					patientId: staleRow.patientId,
					payload: {
						outboxId: staleRow.id,
						visitId: staleRow.visitId,
						previousAttempts: staleRow.attempts,
						newAttempts: nextAttempt,
						status: nextStatus,
						retryScheduledInMs: isTerminal ? null : delayMs,
					},
				});
			}
		};

		if (organizationId) {
			await withTenantWriteCtx(organizationId, (tx) =>
				recoverStaleForOrg(tx, organizationId),
			);
		} else {
			// Fair 1-query grouped peek: oldest stuck lock first (tie-break organization_id ASC)
			// so tail clinics never starve when more than maxOrgs organizations hold stale rows.
			const staleOrgIds = await withCrossTenantInfra(async (tx) => {
				const minStaleAgeExpr = sql`MIN(COALESCE(${egiszOutbox.lockedAt}, ${egiszOutbox.updatedAt}))`;
				const rows = await tx
					.select({ organizationId: egiszOutbox.organizationId })
					.from(egiszOutbox)
					.where(
						and(
							eq(egiszOutbox.status, "sending"),
							sql`${egiszOutbox.remdTransactionId} IS NULL`,
							or(
								lte(egiszOutbox.lockedAt, staleThreshold),
								sql`${egiszOutbox.lockedAt} IS NULL`,
							),
						),
					)
					.groupBy(egiszOutbox.organizationId)
					.orderBy(asc(minStaleAgeExpr), asc(egiszOutbox.organizationId))
					.limit(effectiveMaxOrgs);
				return rows.map((r) => r.organizationId);
			});
			for (const orgId of staleOrgIds) {
				await withTenantWriteCtx(orgId, (tx) => recoverStaleForOrg(tx, orgId));
			}
		}

		// 2. Atomic batch claim: SELECT ... FOR UPDATE SKIP LOCKED + UPDATE status='sending' in one ACID transaction
		const claimNow = new Date();
		const workerLock = `worker-${process.pid}-${claimNow.getTime()}-${randomUUID().slice(0, 8)}`;

		const claimBatchForOrg = async (
			tx: TenantDb,
			scopeOrgId: string,
			remainingLimit: number,
		): Promise<EgiszOutboxItem[]> => {
			if (remainingLimit <= 0) return [];
			const candidates = await tx
				.select({
					id: egiszOutbox.id,
					organizationId: egiszOutbox.organizationId,
				})
				.from(egiszOutbox)
				.where(
					and(
						eq(egiszOutbox.organizationId, scopeOrgId),
						inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]),
						or(isNull(egiszOutbox.nextAttemptAt), lte(egiszOutbox.nextAttemptAt, claimNow)),
						sql`${egiszOutbox.attempts} < ${egiszOutbox.maxAttempts}`,
						isNotSandboxEgiszOutboxSql(),
					),
				)
				.orderBy(asc(egiszOutbox.nextAttemptAt), asc(egiszOutbox.createdAt))
				.limit(remainingLimit)
				.for("update", { skipLocked: true });

			if (candidates.length === 0) {
				return [];
			}

			const ids = candidates.map((c) => c.id);
			return tx
				.update(egiszOutbox)
				.set({
					status: "sending",
					lockedAt: claimNow,
					lockedBy: workerLock,
					updatedAt: claimNow,
				})
				.where(
					and(
						eq(egiszOutbox.organizationId, scopeOrgId),
						inArray(egiszOutbox.id, ids),
						inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]),
					),
				)
				.returning();
		};

		let claimedOutboxRows: EgiszOutboxItem[];
		if (organizationId) {
			claimedOutboxRows = await withTenantWriteCtx(organizationId, (tx) =>
				claimBatchForOrg(tx, organizationId, limit),
			);
		} else {
			// Fair 1-query grouped peek over (status, next_attempt_at): oldest due row first
			// (tie-break organization_id ASC) so tail clinics never starve.
			const candidateOrgIds = await withCrossTenantInfra(async (tx) => {
				const minAttemptAtExpr = sql`MIN(COALESCE(${egiszOutbox.nextAttemptAt}, ${egiszOutbox.createdAt}))`;
				const rows = await tx
					.select({ organizationId: egiszOutbox.organizationId })
					.from(egiszOutbox)
					.where(
						and(
							inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]),
							or(isNull(egiszOutbox.nextAttemptAt), lte(egiszOutbox.nextAttemptAt, claimNow)),
							sql`${egiszOutbox.attempts} < ${egiszOutbox.maxAttempts}`,
							isNotSandboxEgiszOutboxSql(),
						),
					)
					.groupBy(egiszOutbox.organizationId)
					.orderBy(asc(minAttemptAtExpr), asc(egiszOutbox.organizationId))
					.limit(effectiveMaxOrgs);
				return rows.map((r) => r.organizationId);
			});
			const collected: EgiszOutboxItem[] = [];
			for (const orgId of candidateOrgIds) {
				if (collected.length >= limit) break;
				const rows = await withTenantWriteCtx(orgId, (tx) =>
					claimBatchForOrg(tx, orgId, limit - collected.length),
				);
				collected.push(...rows);
			}
			claimedOutboxRows = collected;
		}

		// 3. Dispatch claimed rows outside the claim transaction (no DB locks held during network I/O)
		for (const row of claimedOutboxRows) {
			result.processedCount++;
			let activeClient: OiisGatewayClient;
			try {
				activeClient = await this.resolveClientForOrg(row.organizationId);
			} catch (err: unknown) {
				const resultItem = await this.markVipnetConfigUnresolved(row, err);
				result.failedCount++;
				result.results.push(resultItem);
				continue;
			}
			const rowRes = await processOutboxRow(row, activeClient);
			if (rowRes.success) {
				result.successCount++;
			} else {
				result.failedCount++;
			}
			result.results.push(rowRes.resultItem);
		}

		return result;
	}

	private async markVipnetConfigUnresolved(
		row: typeof egiszOutbox.$inferSelect,
		err: unknown,
	): Promise<OutboxProcessResult["results"][number]> {
		const nextAttempt = row.attempts + 1;
		const delayMs = calculateEgiszRetryDelayMs(nextAttempt);
		const isExhausted = nextAttempt >= row.maxAttempts;
		const errorClass = isExhausted ? "DeadLetterQueueExhausted" : "VipnetConfigUnresolved";
		const reasonText = err instanceof Error ? err.message : String(err);
		const errorText = isExhausted
			? `[DLQ] Исчерпан лимит ${row.maxAttempts} попыток (канал ЕГИСЗ / ViPNet не настроен): ${reasonText}`
			: reasonText;
		await withTenantWriteCtx(row.organizationId, async (tx) => {
			await tx
				.update(egiszOutbox)
				.set({
					status: "failed",
					attempts: nextAttempt,
					nextAttemptAt: new Date(Date.now() + (isExhausted ? 0 : delayMs)),
					lastErrorClass: errorClass,
					lastErrorMessage: errorText,
					lockedAt: null,
					lockedBy: null,
					updatedAt: new Date(),
				})
				.where(and(eq(egiszOutbox.id, row.id), eq(egiszOutbox.organizationId, row.organizationId)));

			await appendEgiszAuditLog(tx, {
				organizationId: row.organizationId,
				eventType: isExhausted ? "REMD_DLQ_EXHAUSTED" : "REMD_VIPNET_CONFIG_UNRESOLVED",
				entityType: "egisz_outbox",
				entityId: row.id,
				patientId: row.patientId,
				payload: {
					outboxId: row.id,
					visitId: row.visitId,
					attempts: nextAttempt,
					maxAttempts: row.maxAttempts,
					errorMessage: errorText,
					isDeadLetterQueue: isExhausted,
					retryScheduledInMs: isExhausted ? null : delayMs,
				},
			});
		});
		return {
			outboxId: row.id,
			visitId: row.visitId,
			status: "failed",
			error: errorText,
		};
	}

	/**
	 * Retries strictly a single outbox item within the tenant without touching neighboring rows.
	 * External gateway HTTP I/O always runs outside open PostgreSQL transactions.
	 */
	public async retrySingleItem(
		organizationId: string,
		outboxId: string,
	): Promise<RetrySingleOutboxItemResult> {
		if (!isValidUuid(organizationId) || !isValidUuid(outboxId)) {
			return { kind: "not_found" };
		}

		const claimNow = new Date();
		const workerLock = `manual-retry-${process.pid}-${claimNow.getTime()}-${randomUUID().slice(0, 8)}`;

		const claimOutcome = await withTenantWriteCtx(organizationId, async (tx) => {
			const [existing] = await tx
				.select()
				.from(egiszOutbox)
				.where(
					and(
						eq(egiszOutbox.id, outboxId),
						eq(egiszOutbox.organizationId, organizationId),
						isNotSandboxEgiszOutboxSql(),
					),
				)
				.orderBy(asc(egiszOutbox.id))
				.limit(1)
				.for("update");

			if (!existing) {
				return { kind: "not_found" as const };
			}

			if (
				existing.status === "registered_in_remd" ||
				existing.status === "delivered_to_epgu"
			) {
				return {
					kind: "conflict" as const,
					reason: "already_registered" as const,
					status: existing.status,
				};
			}

			if (
				existing.status === "sending" ||
				existing.status === "validating" ||
				existing.status === "signing_pending"
			) {
				return {
					kind: "conflict" as const,
					reason: "in_progress" as const,
					status: existing.status,
				};
			}

			const nextAttemptFloor =
				existing.attempts >= existing.maxAttempts
					? Math.max(0, existing.maxAttempts - 1)
					: existing.attempts;

			const [claimed] = await tx
				.update(egiszOutbox)
				.set({
					status: "sending",
					attempts: nextAttemptFloor,
					nextAttemptAt: claimNow,
					lockedAt: claimNow,
					lockedBy: workerLock,
					updatedAt: claimNow,
				})
				.where(
					and(
						eq(egiszOutbox.id, existing.id),
						eq(egiszOutbox.organizationId, organizationId),
					),
				)
				.returning();

			if (!claimed) {
				return { kind: "not_found" as const };
			}
			return { kind: "claimed" as const, row: claimed };
		});

		if (claimOutcome.kind !== "claimed") {
			return claimOutcome;
		}

		let activeClient: OiisGatewayClient;
		try {
			activeClient = await this.resolveClientForOrg(claimOutcome.row.organizationId);
		} catch (err: unknown) {
			const resultItem = await this.markVipnetConfigUnresolved(claimOutcome.row, err);
			return {
				kind: "vipnet_unconfigured",
				success: false,
				resultItem,
				errorMessage:
					resultItem.error ??
					"Канал отправки в ЕГИСЗ не настроен. Настройте подключение в параметрах клиники и повторите попытку.",
			};
		}

		const rowRes = await processOutboxRow(claimOutcome.row, activeClient);
		return {
			kind: "processed",
			success: rowRes.success,
			resultItem: rowRes.resultItem,
		};
	}

	/**
	 * Polls and synchronizes status of in-flight "Sent" / "sending" transactions from РЭМД Минздрава РФ.
	 */
	public async syncPendingStatuses(
		organizationId?: string,
		options?: { readonly maxOrgs?: number | undefined; readonly limit?: number | undefined },
	): Promise<number> {
		if (organizationId) {
			const activeClient = await this.resolveClientForOrg(organizationId);
			return syncPendingStatuses(activeClient, organizationId, options);
		}
		return syncPendingStatuses(
			(orgId) => this.resolveClientForOrg(orgId),
			undefined,
			options,
		);
	}

	/**
	 * Returns queue telemetry and health metrics for the clinic.
	 */
	public async getQueueStatus(organizationId: string): Promise<EgiszQueueHealthSummary> {
		const { outboxCounts, nextItem } = await withTenantReadCtx(organizationId, async (tx) => {
			const counts = await tx
				.select({
					status: egiszOutbox.status,
					count: sql<number>`count(*)::int`,
				})
				.from(egiszOutbox)
				.where(eq(egiszOutbox.organizationId, organizationId))
				.groupBy(egiszOutbox.status);

			const [next] = await tx
				.select({ nextAttemptAt: egiszOutbox.nextAttemptAt })
				.from(egiszOutbox)
				.where(
					and(
						eq(egiszOutbox.organizationId, organizationId),
						inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]),
					),
				)
				.orderBy(egiszOutbox.nextAttemptAt)
				.limit(1);

			return { outboxCounts: counts, nextItem: next };
		});

		const countsMap: Record<string, number> = {};
		for (const item of outboxCounts) {
			countsMap[item.status] = item.count;
		}

		return {
			organizationId,
			queuedCount: countsMap.queued ?? 0,
			readyCount: countsMap.ready_for_dispatch ?? 0,
			sendingCount: countsMap.sending ?? 0,
			registeredCount: (countsMap.registered_in_remd ?? 0) + (countsMap.delivered_to_epgu ?? 0),
			failedCount: countsMap.failed ?? 0,
			rejectedCount: countsMap.rejected_by_remd ?? 0,
			nextAttemptAt: nextItem?.nextAttemptAt ? nextItem.nextAttemptAt.toISOString() : null,
			checkedAt: new Date().toISOString(),
		};
	}

	/**
	 * Retrieves the formal REMD Registration Receipt by outbox package ID.
	 */
	public async getReceiptByOutboxId(
		organizationId: string,
		outboxId: string,
	): Promise<EgiszRemdRegistrationReceipt | null> {
		if (!isValidUuid(organizationId) || !isValidUuid(outboxId)) {
			return null;
		}
		return getReceiptByOutboxId(
			() => this.resolveClientForOrg(organizationId),
			organizationId,
			outboxId,
		);
	}

	/**
	 * Retrieves the formal REMD Registration Receipt by clinical visit ID.
	 */
	public async getReceiptByVisitId(
		organizationId: string,
		visitId: string,
	): Promise<EgiszRemdRegistrationReceipt | null> {
		if (!isValidUuid(organizationId) || !isValidUuid(visitId)) {
			return null;
		}
		return getReceiptByVisitId(
			() => this.resolveClientForOrg(organizationId),
			organizationId,
			visitId,
		);
	}
}

export const OutboxQueueProcessor = EgiszOutboxDispatcher;
export type OutboxQueueProcessor = EgiszOutboxDispatcher;
