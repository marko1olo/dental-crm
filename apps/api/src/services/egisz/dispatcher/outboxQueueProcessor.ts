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
import type { N3HealthVipnetConfig } from "@dental/shared";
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

/**
 * FAIL-CLOSED (R26 E4): бросается, когда ViPNet-конфиг клиники не резолвится
 * (нет ни в БД, ни в environment, либо чтение упало). До фикса на этом месте
 * был молчаливый фолбэк на дефолтный OiisGatewayClient — документ медданных
 * уходил по чужому маршруту. Теперь отправка запрещена: строка outbox
 * переводится в failed с lastErrorClass "VipnetConfigUnresolved".
 */
export class EgiszVipnetConfigUnresolvedError extends Error {
	readonly organizationId: string;
	readonly source: string;

	constructor(organizationId: string, source: string) {
		super(
			`ViPNet-конфиг ЕГИСЗ для клиники ${organizationId} не резолвится (источник: ${source}). ` +
				`Отправка меддокумента по дефолтному маршруту запрещена (fail-closed, R26 E4). ` +
				`Настройте канал клиники (Настройки → ЕГИСЗ / N3.Health ViPNet) и повторите отправку.`,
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
	 *
	 * FAIL-CLOSED (R26 E4): без резолвнутого ViPNet-конфига клиники клиент НЕ
	 * подменяется дефолтным — документ медданных не имеет права уходить по
	 * чужому маршруту. Раньше здесь был logger.warn + молчаливый возврат
	 * this.client: warn в логе оставался единственным следом отправки по
	 * дефолтному каналу. Теперь бросается EgiszVipnetConfigUnresolvedError —
	 * processPendingQueue переводит строку в failed с lastErrorClass
	 * (паттерн честного отказа — outboxRowSender.ts, DLQ+audit).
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
			throw new EgiszVipnetConfigUnresolvedError(organizationId, "resolve error");
		}
		if (n3Res?.config) {
			const restBaseUrl = (process.env.EGISZ_N3_BASE_URL || "https://api.n3health.ru/egisz/v1").replace(/\/+$/, "");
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
			{ organizationId, source: n3Res?.source ?? "none" },
			"N3Health ViPNet config not found for org — failing closed, no default gateway fallback",
		);
		throw new EgiszVipnetConfigUnresolvedError(organizationId, n3Res?.source ?? "none");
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

		const doctorSignedAt = input.pkg.doctorSignature.signedAt
			? new Date(input.pkg.doctorSignature.signedAt)
			: new Date();
		const moSignedAt = input.pkg.moSignature?.signedAt
			? new Date(input.pkg.moSignature.signedAt)
			: null;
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
			// Lightweight 1-query DISTINCT peek so idle workers never open O(N_orgs) RW transactions.
			const staleOrgIds = await withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.selectDistinct({ organizationId: egiszOutbox.organizationId })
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
					.limit(50);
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
			// Lightweight 1-query DISTINCT peek over (status, next_attempt_at) index.
			const candidateOrgIds = await withCrossTenantInfra(async (tx) => {
				const rows = await tx
					.selectDistinct({ organizationId: egiszOutbox.organizationId })
					.from(egiszOutbox)
					.where(
						and(
							inArray(egiszOutbox.status, ["queued", "ready_for_dispatch", "failed"]),
							or(isNull(egiszOutbox.nextAttemptAt), lte(egiszOutbox.nextAttemptAt, claimNow)),
							sql`${egiszOutbox.attempts} < ${egiszOutbox.maxAttempts}`,
							isNotSandboxEgiszOutboxSql(),
						),
					)
					.limit(50);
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
				// FAIL-CLOSED (R26 E4): без резолвнутого ViPNet-конфига клиники строка
				// НЕ отправляется ни по какому маршруту — честный failed-путь по образцу
				// outboxRowSender.ts:551-585 (lastErrorClass + ретрай + DLQ + audit).
				const nextAttempt = row.attempts + 1;
				const delayMs = calculateEgiszRetryDelayMs(nextAttempt);
				const isExhausted = nextAttempt >= row.maxAttempts;
				const errorClass = isExhausted ? "DeadLetterQueueExhausted" : "VipnetConfigUnresolved";
				const reasonText = err instanceof Error ? err.message : String(err);
				const errorText = isExhausted
					? `[DLQ] Исчерпан лимит ${row.maxAttempts} попыток (ViPNet-конфиг клиники не резолвится): ${reasonText}`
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
				result.failedCount++;
				result.results.push({
					outboxId: row.id,
					visitId: row.visitId,
					status: "failed",
					error: errorText,
				});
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

	/**
	 * Polls and synchronizes status of in-flight "Sent" / "sending" transactions from РЭМД Минздрава РФ.
	 */
	public async syncPendingStatuses(organizationId?: string): Promise<number> {
		if (organizationId) {
			const activeClient = await this.resolveClientForOrg(organizationId);
			return syncPendingStatuses(activeClient, organizationId);
		}
		return syncPendingStatuses(
			(orgId) => this.resolveClientForOrg(orgId),
			undefined,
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
		const activeClient = await this.resolveClientForOrg(organizationId);
		return getReceiptByOutboxId(activeClient, organizationId, outboxId);
	}

	/**
	 * Retrieves the formal REMD Registration Receipt by clinical visit ID.
	 */
	public async getReceiptByVisitId(
		organizationId: string,
		visitId: string,
	): Promise<EgiszRemdRegistrationReceipt | null> {
		const activeClient = await this.resolveClientForOrg(organizationId);
		return getReceiptByVisitId(activeClient, organizationId, visitId);
	}
}

export const OutboxQueueProcessor = EgiszOutboxDispatcher;
export type OutboxQueueProcessor = EgiszOutboxDispatcher;
