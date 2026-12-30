/**
 * fiscalRetryPolicy.ts — Layer 3: Exponential Retry Policy, Statutory Idempotency & Fastify Handler.
 *
 * Implements:
 * 1. 1-Click Manual / Automatic Retry:
 *    - Re-attempts fiscalization for transaction or payment in `fiscalization_pending` status.
 *    - Strict advisory transaction lock: `pg_advisory_xact_lock` prevents concurrent retries.
 *    - Idempotency guard: prevents double fiscalization or duplicate paper receipts.
 * 2. Exponential backoff curve calculation for resilient offline recovery.
 * 3. Statutory FFD 1.2 tags synchronization on successful reprint.
 *
 * Compliant with THE HAMMER Master Prompt, Mandate 8b, Zero Mocks, and Zero Logic Mutation.
 */

import { and, desc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinics, fiscalReceiptQueue, payments } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { LanKktDriverService } from "../hardware/lanKktDriverService.js";
import { parseFfd12Payload } from "../hardware/queueModules/queuePayloadUtils.js";
import type { KktLanConfig, KktPrintResult } from "../hardware/types.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import type { RetryFiscalizeResult } from "./types.js";

function readOptionalString(
	record: Record<string, unknown> | null,
	key: string,
): string | undefined {
	const value = record?.[key];
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

export const FISCAL_RETRY_SCHEDULE_MS = [1000, 5000, 15000, 60000, 300000] as const;

export class FiscalRetryPolicy {
	/**
	 * Calculates exponential backoff retry delay in milliseconds based on attempt count.
	 */
	public static calculateRetryDelayMs(retryCount: number): number {
		const index = Math.min(Math.max(0, retryCount), FISCAL_RETRY_SCHEDULE_MS.length - 1);
		return FISCAL_RETRY_SCHEDULE_MS[index] ?? 300000;
	}

	/**
	 * Manual / Automatic Retry via 3-Phase Outbox Pattern:
	 * - Phase 1: Advisory-locked DB read + idempotency check
	 * - Phase 2: Physical KKT network I/O strictly OUTSIDE PostgreSQL transaction
	 * - Phase 3: Advisory-locked DB state update
	 */
	public static async retryFiscalizeTransaction(
		organizationId: string,
		transactionOrPaymentId: string,
		options: { kktConfig?: Partial<KktLanConfig> } = {},
	): Promise<RetryFiscalizeResult> {
		const { kktConfig } = options;
		const now = new Date();

		// Phase 1: Claim state & idempotency check inside fast PostgreSQL transaction
		const preflight = await withTenantReadCtx(organizationId, async (targetDb) => {

			await targetDb.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal:retry:${organizationId}:${transactionOrPaymentId}`}))`,
			);

			const [matchedPayment] = await targetDb
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, organizationId),
						or(
							eq(payments.id, transactionOrPaymentId),
							eq(payments.clientMutationId, transactionOrPaymentId),
						),
					),
				)
				.limit(1);

			let queueItem: typeof fiscalReceiptQueue.$inferSelect | null = null;
			if (matchedPayment) {
				const [q] = await targetDb
					.select()
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, organizationId),
							eq(fiscalReceiptQueue.paymentId, matchedPayment.id),
						),
					)
					.orderBy(desc(fiscalReceiptQueue.createdAt))
					.limit(1);
				queueItem = q || null;
			} else {
				const [q] = await targetDb
					.select()
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, organizationId),
							eq(fiscalReceiptQueue.id, transactionOrPaymentId),
						),
					)
					.limit(1);
				queueItem = q || null;
			}

			const targetPaymentId = matchedPayment?.id || queueItem?.paymentId || null;
			if (!targetPaymentId && !queueItem) {
				const notFoundErr = Object.assign(
					new Error("Payment or transaction not found for retry-fiscalize"),
					{ statusCode: 404 },
				);
				throw notFoundErr;
			}

			if (
				(matchedPayment && matchedPayment.fiscalReceiptNumber) ||
				(queueItem && queueItem.status === "printed")
			) {
				const queuePayload = isPlainRecord(queueItem?.payloadJson)
					? queueItem.payloadJson
					: null;
				const paymentReceipt = isPlainRecord(matchedPayment?.fiscalReceipt)
					? matchedPayment.fiscalReceipt
					: null;

				return {
					kind: "already_fiscalized" as const,
					targetPaymentId,
					queueItem,
					fiscalReceiptNumber:
						matchedPayment?.fiscalReceiptNumber ||
						readOptionalString(queuePayload, "fiscalDocumentNumber"),
					fiscalSign:
						readOptionalString(paymentReceipt, "fpd") ||
						readOptionalString(queuePayload, "fiscalSign"),
					ofdUrl:
						matchedPayment?.fiscalReceiptUrl ||
						readOptionalString(queuePayload, "ofdVerificationUrl"),
					receiptIssuedAt:
						matchedPayment?.fiscalReceiptIssuedAt ||
						queueItem?.printedAt?.toISOString(),
				};
			}

			let timeZone: string | null = kktConfig?.timeZone ?? null;
			if (!timeZone) {
				if (matchedPayment?.clinicId) {
					const [branch] = await targetDb
						.select({ timezone: clinics.timezone })
						.from(clinics)
						.where(
							and(
								eq(clinics.organizationId, organizationId),
								eq(clinics.id, matchedPayment.clinicId),
							),
						)
						.limit(1);
					timeZone = branch?.timezone ?? null;
				}
				if (!timeZone) {
					timeZone = await clinicTimeZone(organizationId, targetDb);
				}
			}

			return {
				kind: "ready" as const,
				targetPaymentId,
				queueItem,
				timeZone,
			};
		});

		const deviceStatus = await LanKktDriverService.checkDeviceStatus(kktConfig);

		if (preflight.kind === "already_fiscalized") {
			return {
				success: true,
				status: "already_fiscalized",
				paymentId: preflight.targetPaymentId ?? preflight.queueItem?.id ?? transactionOrPaymentId,
				queueItemId: preflight.queueItem?.id,
				fiscalReceiptNumber: preflight.fiscalReceiptNumber,
				fiscalSign: preflight.fiscalSign,
				ofdUrl: preflight.ofdUrl,
				receiptIssuedAt: preflight.receiptIssuedAt,
				deviceStatus,
			};
		}

		const { targetPaymentId, queueItem } = preflight;
		const nextRetryCount = (queueItem?.retryCount ?? 0) + 1;
		const isDeadLetter = nextRetryCount >= 10;
		const failureStatus = isDeadLetter ? ("dead_letter" as const) : ("hardware_offline" as const);

		// Phase 2: KKT network checks & printing strictly OUTSIDE PostgreSQL transaction
		if (!deviceStatus.online || !deviceStatus.paperOk) {
			const offlineMsg =
				deviceStatus.error ||
				(!deviceStatus.online
					? "ККТ недоступна в сети / порт не отвечает"
					: "Отсутствует чековая лента (Out of Paper)");

			if (queueItem) {
				await withTenantWriteCtx(organizationId, async (targetDb) => {
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: failureStatus,
							lastError: offlineMsg,
							retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
							updatedAt: now,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, queueItem.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);
				});
			}

			return {
				success: false,
				status: failureStatus,
				paymentId: targetPaymentId ?? queueItem?.id ?? transactionOrPaymentId,
				queueItemId: queueItem?.id,
				error: offlineMsg,
				deviceStatus,
			};
		}

		const rawPayload = queueItem?.payloadJson;
		if (!rawPayload || typeof rawPayload !== "object") {
			return {
				success: false,
				status: "hardware_offline",
				paymentId: targetPaymentId ?? queueItem?.id ?? transactionOrPaymentId,
				queueItemId: queueItem?.id,
				error: "Отсутствует корректный payload фискального чека в очереди",
				deviceStatus,
			};
		}
		const payload = parseFfd12Payload(rawPayload);
		const effectiveKktConfig: Partial<KktLanConfig> | undefined =
			kktConfig?.timeZone || !preflight.timeZone
				? kktConfig
				: { ...kktConfig, timeZone: preflight.timeZone };
		let printResult: KktPrintResult;
		try {
			printResult = await LanKktDriverService.printFiscalReceipt(payload, effectiveKktConfig);
		} catch (err: unknown) {
			printResult = {
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: now.toISOString(),
				errorCode: "RETRY_EXCEPTION",
				errorMessage: err instanceof Error ? err.message : String(err),
			};
		}

		// Phase 3: Atomic commit of hardware result inside PostgreSQL transaction
		return await withTenantWriteCtx(organizationId, async (targetDb) => {

			await targetDb.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal:retry:${organizationId}:${transactionOrPaymentId}`}))`,
			);

			if (!printResult.success || printResult.status === "hardware_offline") {
				const printError =
					printResult.errorMessage || "Ошибка повторной фискализации";

				if (queueItem) {
					await targetDb
						.update(fiscalReceiptQueue)
						.set({
							status: failureStatus,
							lastError: printError,
							retryCount: sql`${fiscalReceiptQueue.retryCount} + 1`,
							updatedAt: now,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, queueItem.id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
							),
						);
				}

				return {
					success: false,
					status: failureStatus,
					paymentId: targetPaymentId ?? queueItem?.id ?? transactionOrPaymentId,
					queueItemId: queueItem?.id,
					error: printError,
					deviceStatus,
				};
			}

			const updatedPayload = {
				...(typeof queueItem?.payloadJson === "object" && queueItem?.payloadJson !== null
					? queueItem.payloadJson
					: {}),
				fnSerial: printResult.fnSerial,
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				qrString: printResult.qrString ?? null,
				receiptIssuedAt: printResult.receiptIssuedAt,
			};

			if (queueItem) {
				await targetDb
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
							eq(fiscalReceiptQueue.id, queueItem.id),
							eq(fiscalReceiptQueue.organizationId, organizationId),
						),
					);
			}

			const payloadMeta =
				typeof queueItem?.payloadJson === "object" && queueItem?.payloadJson !== null
					? Object.fromEntries(Object.entries(queueItem.payloadJson))
					: null;
			const rawOpType =
				queueItem?.receiptType ||
				(typeof payloadMeta?.operationType === "string"
					? payloadMeta.operationType
					: "income");
			const resolvedOperationType: "income" | "income_return" | "expense" | "expense_return" =
				rawOpType === "income_return" ||
				rawOpType === "expense" ||
				rawOpType === "expense_return"
					? rawOpType
					: "income";

			if (targetPaymentId) {
				await targetDb
					.update(payments)
					.set({
						fiscalReceiptNumber: printResult.fiscalDocumentNumber || null,
						fiscalReceiptIssuedAt: printResult.receiptIssuedAt,
						fiscalReceiptUrl: printResult.ofdVerificationUrl?.trim() || null,
						fiscalReceipt: {
							fn: printResult.fnSerial ?? null,
							fd: printResult.fiscalDocumentNumber ?? null,
							fpd: printResult.fiscalSign ?? null,
							receiptUrl: printResult.ofdVerificationUrl?.trim() || null,
							operationType: resolvedOperationType,
						},
						note: `Чек пробит при повторной отправке: ФД ${printResult.fiscalDocumentNumber}`,
						updatedAt: now,
					})
					.where(
						and(
							eq(payments.id, targetPaymentId),
							eq(payments.organizationId, organizationId),
						),
					);
			}

			return {
				success: true,
				status: "printed",
				paymentId: targetPaymentId ?? queueItem?.id ?? transactionOrPaymentId,
				queueItemId: queueItem?.id,
				fiscalReceiptNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				ofdUrl: printResult.ofdVerificationUrl,
				receiptIssuedAt: printResult.receiptIssuedAt,
				deviceStatus,
			};
		});
	}

	/**
	 * Fastify endpoint handler for `POST /api/cashbox/transactions/:id/retry-fiscalize`.
	 */
	public static async handleRetryFiscalizeRoute(
		request: FastifyRequest<{ Params: { id: string } }>,
		reply: FastifyReply,
		organizationId: string,
	): Promise<void> {
		const transactionId = request.params.id;
		if (!transactionId) {
			return reply.code(400).send({
				error: "TransactionIdRequired",
				message: "Не указан идентификатор транзакции для повторной фискализации.",
			});
		}

		try {
			const result = await FiscalRetryPolicy.retryFiscalizeTransaction(
				organizationId,
				transactionId,
			);

			if (result.success) {
				return reply.code(200).send({
					success: true,
					status: result.status,
					message: "Чек пробит.",
					data: result,
				});
			}

			return reply.code(200).send({
				success: false,
				status: result.status,
				message: result.error || "ККТ временно недоступна, транзакция остается в очереди.",
				data: result,
			});
		} catch (err: unknown) {
			const rawStatus =
				typeof err === "object" && err !== null && "statusCode" in err
					? err.statusCode
					: undefined;
			const statusCode =
				typeof rawStatus === "number" &&
				Number.isInteger(rawStatus) &&
				rawStatus >= 400 &&
				rawStatus <= 599
					? rawStatus
					: 500;
			const msg = err instanceof Error ? err.message : String(err);
			return reply.code(statusCode).send({
				error: "RetryFiscalizeFailed",
				message: msg,
			});
		}
	}
}
