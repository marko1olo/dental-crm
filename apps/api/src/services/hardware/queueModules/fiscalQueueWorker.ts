/**
 * fiscalQueueWorker.ts — 54-FZ Fiscal Receipt Queue Buffer & Auto-Retry Worker.
 * Decouples KKT LAN I/O from PostgreSQL transactions using Outbox Claim -> Print -> Commit.
 */

import { randomInt, randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { withSavepoint, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { clinics, fiscalReceiptQueue, payments } from "../../../db/schema.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { isNotSandboxFiscalQueueSql } from "../../finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";

const fallbackFiscalQueueLogger = createApiLogger("fiscalQueueWorker");
import { LanKktDriverService } from "../lanKktDriverService.js";
import type { KktDeviceStatus, KktLanConfig, KktPrintResult } from "../types.js";
import {
	buildFiscalReceiptDetails,
	extractTargetPaymentIds,
	isFreshPrinting,
	parseFfd12Payload,
	safeCheckDeviceStatus,
} from "./queuePayloadUtils.js";

export const MAX_FISCAL_RETRIES = 10;
export const FISCAL_FLUSH_BATCH_LIMIT = 50;

function isNextRetryDue(payloadJson: unknown, nowMs: number): boolean {
	if (!payloadJson || typeof payloadJson !== "object" || !("nextRetryAt" in payloadJson)) {
		return true;
	}
	const raw = payloadJson.nextRetryAt;
	if (typeof raw !== "string" || !raw) return true;
	const ts = Date.parse(raw);
	if (Number.isNaN(ts)) return true;
	return ts <= nowMs;
}

function toPlainPayloadRecord(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return {};
	}
	return Object.fromEntries(Object.entries(raw));
}

async function resolveTimeZoneForPaymentInTx(
	tx: TenantDb,
	organizationId: string,
	paymentId: string | null | undefined,
): Promise<string | null> {
	if (paymentId) {
		const [row] = await tx
			.select({ timezone: clinics.timezone })
			.from(payments)
			.innerJoin(
				clinics,
				and(
					eq(clinics.id, payments.clinicId),
					eq(clinics.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(payments.id, paymentId),
					eq(payments.organizationId, organizationId),
				),
			)
			.limit(1);
		if (row?.timezone) return row.timezone;
	}
	return await clinicTimeZone(organizationId, tx);
}

async function loadPaymentTimeZonesInTx(
	tx: TenantDb,
	organizationId: string,
	paymentIds: readonly string[],
): Promise<Map<string, string>> {
	const map = new Map<string, string>();
	if (paymentIds.length === 0) return map;
	const rows = await tx
		.select({ paymentId: payments.id, timezone: clinics.timezone })
		.from(payments)
		.innerJoin(
			clinics,
			and(
				eq(clinics.id, payments.clinicId),
				eq(clinics.organizationId, organizationId),
			),
		)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				inArray(payments.id, [...paymentIds]),
			),
		)
		.limit(paymentIds.length);
	for (const row of rows) {
		if (row.timezone) {
			map.set(row.paymentId, row.timezone);
		}
	}
	return map;
}

function buildRetryFailurePatch(
	payloadJson: unknown,
	currentRetryCount: number,
	now: Date,
): {
	status: "hardware_offline" | "dead_letter";
	payloadJson: Record<string, unknown>;
} {
	const nextRetryCount = currentRetryCount + 1;
	const isDeadLetter = nextRetryCount >= MAX_FISCAL_RETRIES;
	const nextRetryAt = isDeadLetter
		? null
		: new Date(
				now.getTime() +
					FiscalQueueRetryWorker.calculateNextAttemptDelayMs(
						nextRetryCount,
						5000,
						300000,
						true,
					),
			).toISOString();
	const basePayload = toPlainPayloadRecord(payloadJson);
	return {
		status: isDeadLetter ? "dead_letter" : "hardware_offline",
		payloadJson: {
			...basePayload,
			nextRetryAt,
		},
	};
}

export function buildTransientOfflinePatch(
	payloadJson: unknown,
	now: Date,
): {
	status: "hardware_offline";
	payloadJson: Record<string, unknown>;
	offlineAttempts: number;
} {
	const basePayload = toPlainPayloadRecord(payloadJson);
	const rawPrevAttempts = basePayload.offlineAttempts;
	const prevAttempts =
		typeof rawPrevAttempts === "number" && Number.isFinite(rawPrevAttempts) && rawPrevAttempts >= 0
			? Math.floor(rawPrevAttempts)
			: 0;
	const offlineAttempts = prevAttempts + 1;
	const nextRetryAt = new Date(
		now.getTime() +
			FiscalQueueRetryWorker.calculateNextAttemptDelayMs(
				offlineAttempts,
				15_000,
				300_000,
				true,
			),
	).toISOString();
	return {
		status: "hardware_offline",
		offlineAttempts,
		payloadJson: {
			...basePayload,
			offlineAttempts,
			nextRetryAt,
		},
	};
}

function getActiveFiscalLogger() {
	return FiscalQueueRetryWorker.logger ?? fallbackFiscalQueueLogger;
}

export class FiscalQueueRetryWorker {
	public static readonly DEFAULT_MAX_IDLE_TICKS = 20;
	private static orgTimers = new BoundedTtlMap<string, NodeJS.Timeout>({
		maxEntries: 1000,
		touchOnGet: false,
		onEvict: (_orgId, timer) => {
			clearInterval(timer);
		},
	});
	private static orgIdleTicks = new BoundedTtlMap<string, number>({
		maxEntries: 1000,
		touchOnGet: false,
	});
	private static inFlightOrgs = new BoundedTtlMap<string, true>({
		maxEntries: 1000,
		ttlMs: 10 * 60_000,
		touchOnGet: false,
	});
	public static logger?: {
		warn: (obj: unknown, msg?: string) => void;
		error: (obj: unknown, msg?: string) => void;
		info?: (obj: unknown, msg?: string) => void;
	} = fallbackFiscalQueueLogger;

	public static calculateNextAttemptDelayMs(
		retryCount: number,
		initialBackoffMs = 1000,
		maxBackoffMs = 60000,
		jitter = true,
	): number {
		const exp = Math.min(Math.max(0, retryCount), 10);
		const rawBackoff = Math.min(maxBackoffMs, initialBackoffMs * Math.pow(2, exp));
		if (!jitter) return Math.round(rawBackoff);
		const factor = 0.5 + randomInt(0, 1000) / 2000;
		return Math.max(100, Math.round(rawBackoff * factor));
	}

	public static calculateExponentialBackoff(
		retryCount: number,
		initialBackoffMs = 1000,
		maxBackoffMs = 60000,
		jitter = true,
	): number {
		return this.calculateNextAttemptDelayMs(
			retryCount,
			initialBackoffMs,
			maxBackoffMs,
			jitter,
		);
	}

	public static async retrySingleReceipt(
		organizationId: string,
		queueItemId: string,
		config?: Partial<KktLanConfig>,
	): Promise<{
		success: boolean;
		status: "printed" | "hardware_offline" | "dead_letter";
		item: typeof fiscalReceiptQueue.$inferSelect | null;
		retryCount: number;
		error?: string | null | undefined;
	}> {
		const claimTime = new Date();
		const claimResult = await withTenantWriteCtx(organizationId, async (tx) => {
			const targetDb = tx ?? db;
			const selectQuery = targetDb
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.id, queueItemId),
						eq(fiscalReceiptQueue.organizationId, organizationId),
						isNotSandboxFiscalQueueSql(),
					),
				)
				.limit(1);
			const rows = await (
				typeof selectQuery === "object" &&
				selectQuery !== null &&
				"for" in selectQuery &&
				typeof selectQuery.for === "function"
					? selectQuery.for("update", { skipLocked: true })
					: selectQuery
			);
			const item = rows[0] ?? null;

			if (!item) {
				return { kind: "not_found" as const };
			}
			if (item.status === "printed") {
				return { kind: "already_printed" as const, item };
			}
			if (isFreshPrinting(item, claimTime.getTime())) {
				return { kind: "already_printing" as const, item };
			}

			const deterministicExternalRequestId =
				item.externalRequestId?.trim() || randomUUID();
			const [claimed] = await targetDb
				.update(fiscalReceiptQueue)
				.set({
					status: "printing",
					externalRequestId: deterministicExternalRequestId,
					updatedAt: claimTime,
				})
				.where(
					and(
						eq(fiscalReceiptQueue.id, queueItemId),
						eq(fiscalReceiptQueue.organizationId, organizationId),
					),
				)
				.returning();

			const claimedItem = claimed ?? item;
			const timeZone = config?.timeZone
				? config.timeZone
				: await resolveTimeZoneForPaymentInTx(targetDb, organizationId, claimedItem.paymentId);
			return { kind: "claimed" as const, item: claimedItem, timeZone };
		});

		if (claimResult.kind === "not_found") {
			return {
				success: false,
				status: "hardware_offline",
				item: null,
				retryCount: 0,
				error: "QueueItemNotFound",
			};
		}

		if (claimResult.kind === "already_printed") {
			return {
				success: true,
				status: "printed",
				item: claimResult.item,
				retryCount: claimResult.item.retryCount,
				error: null,
			};
		}

		if (claimResult.kind === "already_printing") {
			return {
				success: false,
				status: "hardware_offline",
				item: claimResult.item,
				retryCount: claimResult.item.retryCount,
				error: "PrintAlreadyInProgress",
			};
		}

		const queueItem = claimResult.item;
		const now = new Date();
		const deviceStatus = await safeCheckDeviceStatus(config);

		if (!deviceStatus.online || !deviceStatus.paperOk) {
			const errorMessage =
				deviceStatus.error ||
				(!deviceStatus.online
					? "KKT connection timed out or printer offline in clinic LAN"
					: "Отсутствует чековая лента (Out of Paper)");

			// Temporary device outage / out-of-paper must NOT consume retry budget toward dead_letter.
			const offlinePatch = buildTransientOfflinePatch(
				queueItem.payloadJson,
				now,
			);
			const updated = await withTenantWriteCtx(organizationId, async (tx) => {
				const targetDb = tx ?? db;
				const [row] = await targetDb
					.update(fiscalReceiptQueue)
					.set({
						status: offlinePatch.status,
						lastError: errorMessage,
						payloadJson: offlinePatch.payloadJson,
						updatedAt: now,
					})
					.where(
						and(
							eq(fiscalReceiptQueue.id, queueItemId),
							eq(fiscalReceiptQueue.organizationId, organizationId),
							eq(fiscalReceiptQueue.status, "printing"),
						),
					)
					.returning();
				return row || null;
			});

			return {
				success: false,
				status: offlinePatch.status,
				item: updated,
				retryCount: updated?.retryCount ?? queueItem.retryCount ?? 0,
				error: errorMessage,
			};
		}

		const payload = parseFfd12Payload(queueItem.payloadJson);
		const effectiveConfig: Partial<KktLanConfig> | undefined =
			config?.timeZone || !claimResult.timeZone
				? config
				: { ...config, timeZone: claimResult.timeZone };
		let printResult: KktPrintResult;
		try {
			printResult = await LanKktDriverService.printFiscalReceipt(payload, {
				...effectiveConfig,
				...(queueItem.externalRequestId
					? { externalRequestId: queueItem.externalRequestId }
					: {}),
			});
		} catch (err: unknown) {
			const printErrorMsg = err instanceof Error ? err.message : "LanKktDriver print error";
			printResult = {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: now.toISOString(),
				errorCode: "PRINT_EXCEPTION",
				errorMessage: printErrorMsg,
			};
		}

		return await withTenantWriteCtx(organizationId, async (tx) => {
			const targetDb = tx ?? db;

			if (!printResult.success || printResult.status === "hardware_offline") {
				const errorText = printResult.errorMessage || "KKT print execution failed";
				const failurePatch = buildRetryFailurePatch(
					queueItem.payloadJson,
					queueItem.retryCount ?? 0,
					now,
				);
				const [updated] = await targetDb
					.update(fiscalReceiptQueue)
					.set({
						status: failurePatch.status,
						lastError: errorText,
						payloadJson: failurePatch.payloadJson,
						retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
						updatedAt: now,
					})
					.where(
						and(
							eq(fiscalReceiptQueue.id, queueItemId),
							eq(fiscalReceiptQueue.organizationId, organizationId),
						),
					)
					.returning();

				return {
					success: false,
					status: failurePatch.status,
					item: updated || null,
					retryCount: updated?.retryCount ?? queueItem.retryCount + 1,
					error: errorText,
				};
			}

			const updatedPayload = {
				...(typeof queueItem.payloadJson === "object" && queueItem.payloadJson !== null
					? queueItem.payloadJson
					: {}),
				fnSerial: printResult.fnSerial,
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				qrString: printResult.qrString ?? null,
				receiptIssuedAt: printResult.receiptIssuedAt,
				offlineAttempts: 0,
				nextRetryAt: null,
			};

			const [updated] = await targetDb
				.update(fiscalReceiptQueue)
				.set({
					status: "printed",
					printedAt: now,
					lastError: null,
					payloadJson: updatedPayload,
					retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
					updatedAt: now,
				})
				.where(
					and(
						eq(fiscalReceiptQueue.id, queueItemId),
						eq(fiscalReceiptQueue.organizationId, organizationId),
					),
				)
				.returning();

			const targetPaymentIds = extractTargetPaymentIds(
				queueItem.paymentId,
				queueItem.payloadJson,
			);
			if (targetPaymentIds.length > 0) {
				try {
					const runPaySync = async (syncTx: typeof targetDb) => {
						await syncTx
							.update(payments)
							.set({
								fiscalReceiptNumber: printResult.fiscalDocumentNumber ?? null,
								fiscalReceiptIssuedAt: printResult.receiptIssuedAt,
								fiscalReceiptUrl: printResult.ofdVerificationUrl?.trim() || null,
								fiscalReceipt: buildFiscalReceiptDetails(payload, printResult),
								updatedAt: now,
							})
							.where(
								and(
									inArray(payments.id, targetPaymentIds),
									eq(payments.organizationId, organizationId),
								),
							);
					};
					if (tx) {
						await withSavepoint(tx, runPaySync);
					} else {
						await runPaySync(targetDb);
					}
				} catch (paySyncErr) {
					getActiveFiscalLogger().warn(
						{ err: safeLogError(paySyncErr), paymentIds: targetPaymentIds, queueItemId },
						`[FiscalQueueRetryWorker] Failed to sync fiscal receipt to payments ${targetPaymentIds.join(", ")}`,
					);
				}
			}

			return {
				success: true,
				status: "printed",
				item: updated || null,
				retryCount: updated?.retryCount ?? queueItem.retryCount + 1,
				error: null,
			};
		});
	}

	public static async flushOrganizationQueue(
		organizationId: string,
		config?: Partial<KktLanConfig>,
		options?: { ignoreBackoff?: boolean | undefined },
	): Promise<{
		totalProcessed: number;
		printedCount: number;
		failedCount: number;
		deviceStatus: KktDeviceStatus;
	}> {
		const claimTime = new Date();
		const claimedBatch = await withTenantWriteCtx(organizationId, async (tx) => {
			const targetDb = tx ?? db;
			const selectQuery = targetDb
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, organizationId),
						isNotSandboxFiscalQueueSql(),
						inArray(fiscalReceiptQueue.status, [
							"pending_print",
							"hardware_offline",
							"offline_pending",
							"printing",
						]),
					),
				)
				.orderBy(asc(fiscalReceiptQueue.createdAt), asc(fiscalReceiptQueue.id))
				.limit(FISCAL_FLUSH_BATCH_LIMIT);

			const rows = await (
				typeof selectQuery === "object" &&
				selectQuery !== null &&
				"for" in selectQuery &&
				typeof selectQuery.for === "function"
					? selectQuery.for("update", { skipLocked: true })
					: selectQuery
			);

			const exceededRows = rows.filter(
				(row) => (row.retryCount ?? 0) >= MAX_FISCAL_RETRIES,
			);
			if (exceededRows.length > 0) {
				await targetDb
					.update(fiscalReceiptQueue)
					.set({
						status: "dead_letter",
						lastError: "Превышен лимит попыток фискализации (dead_letter)",
						updatedAt: claimTime,
					})
					.where(
						and(
							inArray(
								fiscalReceiptQueue.id,
								exceededRows.map((row) => row.id),
							),
							eq(fiscalReceiptQueue.organizationId, organizationId),
						),
					);
			}

			const eligible = rows.filter(
				(row) =>
					(row.retryCount ?? 0) < MAX_FISCAL_RETRIES &&
					!isFreshPrinting(row, claimTime.getTime()) &&
					(options?.ignoreBackoff || isNextRetryDue(row.payloadJson, claimTime.getTime())),
			);
			if (eligible.length === 0) {
				return {
					pendingItems: [] as typeof rows,
					fallbackTimeZone: null as string | null,
					paymentTimeZoneById: new Map<string, string>(),
				};
			}

			for (const row of eligible) {
				if (!row.externalRequestId) {
					const extId = randomUUID();
					row.externalRequestId = extId;
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: "printing",
							externalRequestId: extId,
							updatedAt: claimTime,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, row.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);
				} else {
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: "printing",
							updatedAt: claimTime,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, row.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);
				}
			}

			let fallbackTimeZone: string | null = config?.timeZone ?? null;
			let paymentTimeZoneById = new Map<string, string>();
			if (!config?.timeZone) {
				const uniquePaymentIds = [
					...new Set(
						eligible
							.map((row) => row.paymentId)
							.filter((id): id is string => typeof id === "string" && id.length > 0),
					),
				];
				paymentTimeZoneById = await loadPaymentTimeZonesInTx(
					targetDb,
					organizationId,
					uniquePaymentIds,
				);
				fallbackTimeZone = await clinicTimeZone(organizationId, targetDb);
			}

			return {
				pendingItems: eligible,
				fallbackTimeZone,
				paymentTimeZoneById,
			};
		});
		const { pendingItems, fallbackTimeZone, paymentTimeZoneById } = claimedBatch;

		const deviceStatus = await safeCheckDeviceStatus(config);

		if (pendingItems.length === 0) {
			return {
				totalProcessed: 0,
				printedCount: 0,
				failedCount: 0,
				deviceStatus,
			};
		}

		let printedCount = 0;
		let failedCount = 0;
		let currentDeviceStatus: KktDeviceStatus = deviceStatus;

		for (const item of pendingItems) {
			const attemptNow = new Date();
			// Re-check device status before each receipt attempt in multi-item batches.
			if (currentDeviceStatus.online && currentDeviceStatus.paperOk && (printedCount > 0 || failedCount > 0)) {
				currentDeviceStatus = await safeCheckDeviceStatus(config);
			}

			// Re-verify claim ownership / lease before printing.
			const leaseValid = await withTenantWriteCtx(organizationId, async (tx) => {
				const targetDb = tx ?? db;
				const [row] = await targetDb
					.select({
						status: fiscalReceiptQueue.status,
						externalRequestId: fiscalReceiptQueue.externalRequestId,
					})
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.id, item.id),
							eq(fiscalReceiptQueue.organizationId, organizationId),
						),
					)
					.limit(1);
				if (!row || row.status !== "printing") return false;
				if (item.externalRequestId && row.externalRequestId !== item.externalRequestId) return false;
				await targetDb
					.update(fiscalReceiptQueue)
					.set({ updatedAt: attemptNow })
					.where(
						and(
							eq(fiscalReceiptQueue.id, item.id),
							eq(fiscalReceiptQueue.organizationId, organizationId),
							eq(fiscalReceiptQueue.status, "printing"),
						),
					);
				return true;
			});
			if (!leaseValid) {
				getActiveFiscalLogger().warn(
					{ organizationId, queueItemId: item.id },
					"[FiscalQueueRetryWorker] Skipping receipt because claim lease is no longer held",
				);
				continue;
			}

			if (!currentDeviceStatus.online || !currentDeviceStatus.paperOk) {
				const offlineError =
					currentDeviceStatus.error ||
					(!currentDeviceStatus.online
						? "KKT hardware offline or connection timed out"
						: "Отсутствует чековая лента (Out of Paper)");
				// Do not burn retry budget into dead_letter while device is offline or out of paper.
				const offlinePatch = buildTransientOfflinePatch(
					item.payloadJson,
					attemptNow,
				);

				await withTenantWriteCtx(organizationId, async (tx) => {
					const targetDb = tx ?? db;
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: offlinePatch.status,
							lastError: offlineError,
							payloadJson: offlinePatch.payloadJson,
							updatedAt: attemptNow,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, item.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
								eq(fiscalReceiptQueue.status, "printing"),
							),
						);
				});
				failedCount++;
				continue;
			}

			let printResult: KktPrintResult;
			const payload = parseFfd12Payload(item.payloadJson);
			const resolvedItemTimeZone =
				config?.timeZone ??
				(item.paymentId ? paymentTimeZoneById.get(item.paymentId) : undefined) ??
				fallbackTimeZone;
			try {
				printResult = await LanKktDriverService.printFiscalReceipt(payload, {
					...config,
					...(resolvedItemTimeZone ? { timeZone: resolvedItemTimeZone } : {}),
					...(item.externalRequestId
						? { externalRequestId: item.externalRequestId }
						: {}),
				});
			} catch (err: unknown) {
				const printErrorMsg = err instanceof Error ? err.message : "LAN print error";
				printResult = {
					success: false,
					status: "hardware_offline",
					receiptIssuedAt: attemptNow.toISOString(),
					errorCode: "PRINT_ERROR",
					errorMessage: printErrorMsg,
				};
			}

			await withTenantWriteCtx(organizationId, async (tx) => {
				const targetDb = tx ?? db;
				if (!printResult.success || printResult.status === "hardware_offline") {
					const failurePatch = buildRetryFailurePatch(
						item.payloadJson,
						item.retryCount ?? 0,
						attemptNow,
					);
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: failurePatch.status,
							lastError: printResult.errorMessage || "KKT print execution failed",
							payloadJson: failurePatch.payloadJson,
							retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
							updatedAt: attemptNow,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, item.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);
					failedCount++;
				} else {
					const updatedPayload = {
						...(typeof item.payloadJson === "object" && item.payloadJson !== null
							? item.payloadJson
							: {}),
						fnSerial: printResult.fnSerial,
						fiscalDocumentNumber: printResult.fiscalDocumentNumber,
						fiscalSign: printResult.fiscalSign,
						ofdVerificationUrl: printResult.ofdVerificationUrl,
						qrString: printResult.qrString ?? null,
						receiptIssuedAt: printResult.receiptIssuedAt,
						offlineAttempts: 0,
						nextRetryAt: null,
					};

					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: "printed",
							printedAt: attemptNow,
							lastError: null,
							payloadJson: updatedPayload,
							retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
							updatedAt: attemptNow,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, item.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);

					const targetPaymentIds = extractTargetPaymentIds(
						item.paymentId,
						item.payloadJson,
					);
					if (targetPaymentIds.length > 0) {
						try {
							const runBatchPaySync = async (syncTx: typeof targetDb) => {
								await syncTx
									.update(payments)
									.set({
										fiscalReceiptNumber: printResult.fiscalDocumentNumber ?? null,
										fiscalReceiptIssuedAt: printResult.receiptIssuedAt,
										fiscalReceiptUrl: printResult.ofdVerificationUrl?.trim() || null,
										fiscalReceipt: buildFiscalReceiptDetails(payload, printResult),
										updatedAt: attemptNow,
									})
									.where(
										and(
											inArray(payments.id, targetPaymentIds),
											eq(payments.organizationId, organizationId),
										),
									);
							};
							if (tx) {
								await withSavepoint(tx, runBatchPaySync);
							} else {
								await runBatchPaySync(targetDb);
							}
						} catch (paySyncErr) {
							getActiveFiscalLogger().warn(
								{ err: safeLogError(paySyncErr), paymentIds: targetPaymentIds, queueItemId: item.id },
								`[FiscalQueueRetryWorker] Failed to sync payments ${targetPaymentIds.join(", ")}`,
							);
						}
					}

					printedCount++;
				}
			});
		}

		return {
			totalProcessed: pendingItems.length,
			printedCount,
			failedCount,
			deviceStatus: currentDeviceStatus,
		};
	}

	public static startAutoRetryLoop(
		organizationId: string,
		intervalMs = 30000,
		logger?: {
			warn: (obj: unknown, msg?: string) => void;
			error: (obj: unknown, msg?: string) => void;
			info?: (obj: unknown, msg?: string) => void;
		},
		options?: {
			readonly kktConfig?: Partial<KktLanConfig> | undefined;
			readonly maxIdleTicks?: number | undefined;
			readonly flushFn?:
				| ((
						organizationId: string,
						config?: Partial<KktLanConfig>,
				  ) => Promise<{ totalProcessed: number; deviceStatus: KktDeviceStatus }>)
				| undefined;
		},
	): void {
		if (logger) {
			this.logger = logger;
		}
		if (this.orgTimers.has(organizationId)) return;
		const maxIdleTicks =
			options?.maxIdleTicks !== undefined && Number.isFinite(options.maxIdleTicks) && options.maxIdleTicks > 0
				? Math.floor(options.maxIdleTicks)
				: this.DEFAULT_MAX_IDLE_TICKS;
		const flushFn = options?.flushFn;
		const kktConfig = options?.kktConfig;
		this.orgIdleTicks.set(organizationId, 0);
		const timer = setInterval(() => {
			if (this.inFlightOrgs.has(organizationId)) return;
			this.inFlightOrgs.set(organizationId, true);
			void (async () => {
				try {
					const result = flushFn
						? await flushFn(organizationId, kktConfig)
						: await this.flushOrganizationQueue(organizationId, kktConfig);
					if (result.deviceStatus.online && result.deviceStatus.paperOk && result.totalProcessed === 0) {
						const nextIdleTicks = (this.orgIdleTicks.get(organizationId) ?? 0) + 1;
						if (nextIdleTicks >= maxIdleTicks) {
							this.stopAutoRetryLoop(organizationId);
						} else {
							this.orgIdleTicks.set(organizationId, nextIdleTicks);
						}
					} else {
						this.orgIdleTicks.set(organizationId, 0);
					}
				} catch (err) {
					(FiscalQueueRetryWorker.logger ?? fallbackFiscalQueueLogger).error(
						{ err: safeLogError(err), organizationId },
						"[FiscalQueueRetryWorker] Auto-retry tick error",
					);
				} finally {
					this.inFlightOrgs.delete(organizationId);
				}
			})();
		}, intervalMs);
		timer.unref();
		this.orgTimers.set(organizationId, timer);
	}

	public static stopAutoRetryLoop(organizationId?: string): void {
		if (organizationId !== undefined) {
			const timer = this.orgTimers.get(organizationId);
			if (timer) {
				clearInterval(timer);
				this.orgTimers.delete(organizationId);
			}
			this.orgIdleTicks.delete(organizationId);
			this.inFlightOrgs.delete(organizationId);
			return;
		}
		for (const timer of this.orgTimers.values()) {
			clearInterval(timer);
		}
		this.orgTimers.clear();
		this.orgIdleTicks.clear();
		this.inFlightOrgs.clear();
	}

	public static isAutoRetryRunning(organizationId?: string): boolean {
		if (organizationId !== undefined) {
			return this.orgTimers.has(organizationId);
		}
		return this.orgTimers.size > 0;
	}
}
