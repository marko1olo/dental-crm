import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	formatShortEntityCode,
	type FiscalSagaOperationType,
	type FiscalSagaState,
	type IssueCorrectionReceiptRequest,
	type MixedReceiptAllocatedLineResult,
	type ProbeFnRequest,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../db/client.js";
import { fiscalReceiptQueue } from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { paymentExecutionSagas } from "../../db/schema/hardware.js";
import {
	fiscalSagaAttempts,
	paymentFiscalLineAllocations,
	type FiscalSagaAttemptRow,
} from "../../db/schema/v3F1F2FiscalAndFleet.js";
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("paymentFiscalSagaService");

const FISCAL_SAGA_UUID_NAMESPACE = Buffer.from(
	"9c56b7d42c1a4f789a1243b2e74c0333",
	"hex",
);

export interface ExternalFiscalSendResult {
	readonly status: "confirmed" | "rejected_pre_fiscal" | "unknown_timeout";
	readonly fnNumber?: string | undefined;
	readonly fdNumber?: number | undefined;
	readonly fpd?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly errorCode?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export interface ExternalFiscalProbeResult {
	readonly outcome:
		| "confirmed"
		| "not_written_safe_to_retry"
		| "still_pending_ambiguous";
	readonly matchedBy?:
		| "atol_uuid_get"
		| "fn_archive_0xff0a"
		| "manual_operator_correction"
		| undefined;
	readonly fnNumber?: string | undefined;
	readonly fdNumber?: number | undefined;
	readonly fpd?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export interface FiscalSagaTransport {
	sendReceipt(params: {
		readonly externalRequestId: string;
		readonly operationType: FiscalSagaOperationType;
		readonly totalKopecks: number;
		readonly payload: Record<string, unknown>;
		readonly signal: AbortSignal;
	}): Promise<ExternalFiscalSendResult>;
	probeUnknownReceipt(params: {
		readonly externalRequestId: string;
		readonly expectedFnSerial: string | null;
		readonly lastKnownFdBeforeSend: number | null;
		readonly payloadSha256: string;
		readonly receiptTotalKopecks: number;
		readonly signal: AbortSignal;
	}): Promise<ExternalFiscalProbeResult>;
}

/**
 * Deterministic RFC 4122 UUIDv5 derived from (organizationId, sagaAnchorId, attemptEpoch).
 * Guarantees identical external_request_id across worker crashes and retries.
 */
export function deriveDeterministicExternalRequestId(
	organizationId: string,
	sagaAnchorId: string,
	attemptEpoch: number,
): string {
	const nameBytes = Buffer.from(
		`${organizationId}:${sagaAnchorId}:${attemptEpoch}`,
		"utf8",
	);
	const hash = createHash("sha1")
		.update(FISCAL_SAGA_UUID_NAMESPACE)
		.update(nameBytes)
		.digest();

	const bytes = Buffer.from(hash.subarray(0, 16));
	const b6 = bytes[6] ?? 0;
	const b8 = bytes[8] ?? 0;
	bytes[6] = (b6 & 0x0f) | 0x50;
	bytes[8] = (b8 & 0x3f) | 0x80;

	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function computeCanonicalReceiptSha256(
	payload: Record<string, unknown>,
): string {
	const canonical = JSON.stringify(payload, (_key, val: unknown) => {
		if (val && typeof val === "object" && !Array.isArray(val)) {
			const sorted: Record<string, unknown> = {};
			for (const k of Object.keys(val).sort()) {
				sorted[k] = Object.getOwnPropertyDescriptor(val, k)?.value;
			}
			return sorted;
		}
		return val;
	});
	return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface ExecutePaymentFiscalSagaParams {
	readonly organizationId: string;
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly invoiceId?: string | null | undefined;
	readonly paymentId?: string | null | undefined;
	readonly paymentSagaId?: string | null | undefined;
	readonly fiscalReceiptQueueId?: string | null | undefined;
	readonly operationType: FiscalSagaOperationType;
	readonly idempotencyKey: string;
	readonly totalKopecks: number;
	readonly expectedFnSerial?: string | null | undefined;
	readonly lastKnownFdBeforeSend?: number | null | undefined;
	readonly receiptPayloadSnapshot: Record<string, unknown>;
	readonly allocatedLines?: readonly MixedReceiptAllocatedLineResult[] | undefined;
	readonly timeoutMs?: number | undefined;
	readonly transport: FiscalSagaTransport;
}

export interface ExecutePaymentFiscalSagaResult {
	readonly attempt: FiscalSagaAttemptRow;
	readonly idempotentReplay: boolean;
	readonly outcome:
		| "confirmed"
		| "rejected_pre_fiscal"
		| "unknown_timeout_probe_required"
		| "already_pending_blocked";
}

function isTerminalConfirmedState(state: string): boolean {
	return state === "FISCAL_CONFIRMED" || state === "SELF_CORRECTION_ISSUED";
}

export type FiscalSagaErrorContext = "send_receipt" | "probe_receipt" | "correction_receipt";

function classifyFiscalTransportError(err: unknown): "timeout" | "connection" | "other" {
	const name = err instanceof Error ? err.name : "";
	const raw = err instanceof Error ? err.message : String(err);
	const lower = raw.toLowerCase();

	if (
		name === "AbortError" ||
		name === "TimeoutError" ||
		/abort|timeout|timed out|etimedout/i.test(lower)
	) {
		return "timeout";
	}
	if (
		/econnrefused|ehostunreach|enetunreach|enotfound|econnreset|socket hang up|fetch failed/i.test(
			lower,
		)
	) {
		return "connection";
	}
	return "other";
}

export function mapFiscalTransportErrorToRussian(
	err: unknown,
	context: FiscalSagaErrorContext,
): string {
	const kind = classifyFiscalTransportError(err);

	if (context === "send_receipt") {
		if (kind === "timeout") {
			return "Касса не успела ответить вовремя — статус чека неизвестен. Не отправляйте чек повторно: сначала проверьте его в фискальном накопителе.";
		}
		if (kind === "connection") {
			return "Не удалось связаться с кассой при отправке чека — статус операции неизвестен. Проверьте питание и сеть, затем выполните проверку по накопителю.";
		}
		return "Сбой обмена с кассой при отправке чека — статус операции неизвестен. Не пробивайте чек повторно до проверки по накопителю.";
	}

	if (context === "probe_receipt") {
		if (kind === "timeout") {
			return "Касса не успела ответить на проверку чека. Подождите несколько секунд и повторите проверку.";
		}
		if (kind === "connection") {
			return "Нет связи с кассой при проверке статуса чека. Проверьте питание и сеть, затем повторите запрос.";
		}
		return "Не удалось получить статус чека с кассы. Повторите проверку чуть позже или сверьте документ на аппарате.";
	}

	if (kind === "timeout") {
		return "Касса не успела ответить при отправке чека коррекции — проверьте его статус в накопителе перед повтором.";
	}
	if (kind === "connection") {
		return "Нет связи с кассой при отправке чека коррекции. Проверьте питание и сеть, затем сверьте статус по накопителю.";
	}
	return "Сбой обмена с кассой при отправке чека коррекции. Сверьте статус документа на аппарате перед повтором.";
}

/**
 * 3-Phase PaymentFiscalSaga eliminating phantom receipts and long-held DB locks:
 * Phase 1 (short write TX): advisory lock + reserve saga + write line allocations
 * Phase 2 (NO TX held): KKT / OFD / SBP HTTP/TCP execution with AbortController
 * Phase 3 (short write TX): atomic state transition without double fiscalization
 */
export async function executePaymentFiscalSaga(
	params: ExecutePaymentFiscalSagaParams,
): Promise<ExecutePaymentFiscalSagaResult> {
	const timeoutMs = params.timeoutMs ?? 15_000;
	const anchorId =
		params.invoiceId ??
		params.paymentId ??
		params.paymentSagaId ??
		params.idempotencyKey;
	const payloadSha256 = computeCanonicalReceiptSha256(
		params.receiptPayloadSnapshot,
	);

	// ── PHASE 1: Short Write TX to reserve attempt & prevent concurrent double send ──
	const reservation = await params.runWriteTx(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal_saga:${params.organizationId}:${anchorId}:${params.operationType}`}, 0))`,
		);

		const anchorCondition = params.invoiceId
			? eq(fiscalSagaAttempts.invoiceId, params.invoiceId)
			: params.paymentId
				? eq(fiscalSagaAttempts.paymentId, params.paymentId)
				: params.paymentSagaId
					? eq(fiscalSagaAttempts.paymentSagaId, params.paymentSagaId)
					: eq(fiscalSagaAttempts.idempotencyKey, params.idempotencyKey);

		const existingRows = await tx
			.select()
			.from(fiscalSagaAttempts)
			.where(
				and(
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
					eq(fiscalSagaAttempts.operationType, params.operationType),
					anchorCondition,
				),
			)
			.orderBy(desc(fiscalSagaAttempts.attemptEpoch))
			.limit(1);

		const existing = existingRows[0];
		if (existing) {
			if (isTerminalConfirmedState(existing.state)) {
				return { kind: "already_confirmed" as const, attempt: existing };
			}
			if (
				existing.state === "KKT_UNKNOWN_TIMEOUT" ||
				existing.state === "FN_ARCHIVE_PROBED"
			) {
				return { kind: "needs_probe_first" as const, attempt: existing };
			}
			if (
				existing.state === "LOCAL_RESERVED" ||
				existing.state === "EXTERNAL_PENDING"
			) {
				return { kind: "already_in_flight" as const, attempt: existing };
			}
		}

		const nextEpoch = existing ? existing.attemptEpoch + 1 : 1;
		const externalRequestId = deriveDeterministicExternalRequestId(
			params.organizationId,
			anchorId,
			nextEpoch,
		);

		if (params.paymentId && params.allocatedLines && params.allocatedLines.length > 0) {
			const paymentIdForAlloc = params.paymentId;
			const existingAllocs = await tx
				.select({ id: paymentFiscalLineAllocations.id })
				.from(paymentFiscalLineAllocations)
				.where(
					and(
						eq(paymentFiscalLineAllocations.organizationId, params.organizationId),
						eq(paymentFiscalLineAllocations.paymentId, paymentIdForAlloc),
					),
				)
				.limit(1);

			if (existingAllocs.length === 0) {
				await tx.insert(paymentFiscalLineAllocations).values(
					params.allocatedLines.map((line) => ({
						organizationId: params.organizationId,
						paymentId: paymentIdForAlloc,
						invoiceId: params.invoiceId ?? null,
						invoiceItemId: line.invoiceItemId ?? null,
						fiscalReceiptQueueId: params.fiscalReceiptQueueId ?? null,
						receiptRole: params.operationType,
						itemName: line.name,
						fiscalCategory: line.fiscalCategory,
						isMedicalTaxDeductible: line.isMedicalTaxDeductible,
						taxDeductionCode: line.taxDeductionCode ?? null,
						vatRate: line.vatRate,
						quantityMilli: line.quantityMilli,
						unitPriceKopecks: BigInt(line.unitPriceKopecks),
						lineGrossKopecks: BigInt(line.lineGrossKopecks),
						lineDiscountKopecks: BigInt(line.lineDiscountKopecks),
						lineBonusKopecks: BigInt(line.lineBonusKopecks),
						lineNetKopecks: BigInt(line.lineNetKopecks),
						vatAmountKopecks: BigInt(line.vatAmountKopecks),
						cashKopecks: BigInt(line.tenders.cashKopecks),
						cardKopecks: BigInt(line.tenders.cardKopecks),
						sbpKopecks: BigInt(line.tenders.sbpKopecks),
						advanceKopecks: BigInt(line.tenders.advanceKopecks),
						creditKopecks: BigInt(line.tenders.creditKopecks),
					})),
				);
			}
		}

		const inserted = await tx
			.insert(fiscalSagaAttempts)
			.values({
				organizationId: params.organizationId,
				paymentSagaId: params.paymentSagaId ?? null,
				invoiceId: params.invoiceId ?? null,
				paymentId: params.paymentId ?? null,
				fiscalReceiptQueueId: params.fiscalReceiptQueueId ?? null,
				operationType: params.operationType,
				attemptEpoch: nextEpoch,
				externalRequestId,
				idempotencyKey: params.idempotencyKey,
				state: "EXTERNAL_PENDING",
				expectedFnSerial: params.expectedFnSerial ?? null,
				lastKnownFdBeforeSend: params.lastKnownFdBeforeSend ?? null,
				receiptTotalKopecks: BigInt(params.totalKopecks),
				payloadSha256,
				receiptPayloadSnapshot: params.receiptPayloadSnapshot,
			})
			.returning();

		const row = inserted[0];
		if (!row) {
			throw new Error("Failed to persist fiscal_saga_attempts Phase 1 row");
		}
		return { kind: "reserved" as const, attempt: row };
	});

	if (reservation.kind === "already_confirmed") {
		return {
			attempt: reservation.attempt,
			idempotentReplay: true,
			outcome: "confirmed",
		};
	}

	if (
		reservation.kind === "needs_probe_first" ||
		reservation.kind === "already_in_flight"
	) {
		return {
			attempt: reservation.attempt,
			idempotentReplay: true,
			outcome:
				reservation.kind === "needs_probe_first"
					? "unknown_timeout_probe_required"
					: "already_pending_blocked",
		};
	}

	// ── PHASE 2: Off-TX external KKT/OFD execution with strict AbortController ──
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort();
	}, timeoutMs);

	let sendResult: ExternalFiscalSendResult;
	try {
		sendResult = await params.transport.sendReceipt({
			externalRequestId: reservation.attempt.externalRequestId,
			operationType: params.operationType,
			totalKopecks: params.totalKopecks,
			payload: params.receiptPayloadSnapshot,
			signal: controller.signal,
		});
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				sagaAttemptId: reservation.attempt.id,
				externalRequestId: reservation.attempt.externalRequestId,
			},
			"Phase 2 KKT transport failed ambiguously",
		);
		sendResult = {
			status: "unknown_timeout",
			errorCode:
				classifyFiscalTransportError(err) === "timeout"
					? "KKT_ABORT_TIMEOUT"
					: "KKT_TRANSPORT_AMBIGUOUS",
			errorMessage: mapFiscalTransportErrorToRussian(err, "send_receipt"),
		};
	} finally {
		clearTimeout(timer);
	}

	// ── PHASE 3: Short Write TX to finalize confirmed / reversible / unknown_timeout ──
	const finalized = await params.runWriteTx(async (tx) => {
		let nextState: FiscalSagaState;
		let matchedBy: string | null = null;
		let outcome: ExecutePaymentFiscalSagaResult["outcome"];

		if (sendResult.status === "confirmed") {
			nextState = "FISCAL_CONFIRMED";
			matchedBy = "direct_sync_reply";
			outcome = "confirmed";
		} else if (sendResult.status === "rejected_pre_fiscal") {
			nextState = "FAILED_REVERSIBLE";
			outcome = "rejected_pre_fiscal";
		} else {
			nextState = "KKT_UNKNOWN_TIMEOUT";
			outcome = "unknown_timeout_probe_required";
		}

		const updated = await tx
			.update(fiscalSagaAttempts)
			.set({
				state: nextState,
				matchedBy,
				confirmedFnNumber: sendResult.fnNumber ?? null,
				confirmedFdNumber: sendResult.fdNumber ?? null,
				confirmedFpd: sendResult.fpd ?? null,
				confirmedFiscalSign: sendResult.fiscalSign ?? null,
				errorCode: sendResult.errorCode ?? null,
				errorMessage: sendResult.errorMessage ?? null,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(fiscalSagaAttempts.id, reservation.attempt.id),
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
				),
			)
			.returning();

		const attemptRow = updated[0] ?? reservation.attempt;

		if (
			sendResult.status === "confirmed" &&
			params.fiscalReceiptQueueId
		) {
			await tx
				.update(fiscalReceiptQueue)
				.set({
					status: "printed",
					externalRequestId: reservation.attempt.externalRequestId,
					printedAt: new Date(),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(fiscalReceiptQueue.id, params.fiscalReceiptQueueId),
						eq(fiscalReceiptQueue.organizationId, params.organizationId),
					),
				);
		}

		if (sendResult.status === "confirmed" && params.paymentSagaId) {
			await tx
				.update(paymentExecutionSagas)
				.set({
					state: "COMPLETED",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(paymentExecutionSagas.id, params.paymentSagaId),
						eq(paymentExecutionSagas.organizationId, params.organizationId),
					),
				);
		}

		return { attempt: attemptRow, outcome };
	});

	return {
		attempt: finalized.attempt,
		idempotentReplay: false,
		outcome: finalized.outcome,
	};
}

/**
 * Probes ATOL UUID endpoint and/or FN archive 0xFF0A outside any DB transaction
 * to resolve KKT_UNKNOWN_TIMEOUT without ever emitting duplicate receipts.
 */
export async function probeUnknownFiscalSaga(params: {
	readonly organizationId: string;
	readonly sagaAttemptId: string;
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly request?: ProbeFnRequest | undefined;
	readonly transport?: FiscalSagaTransport | undefined;
	readonly timeoutMs?: number | undefined;
}): Promise<FiscalSagaAttemptRow> {
	const existing = await params.runReadTx(async (tx) => {
		const rows = await tx
			.select()
			.from(fiscalSagaAttempts)
			.where(
				and(
					eq(fiscalSagaAttempts.id, params.sagaAttemptId),
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
				),
			)
			.limit(1);
		return rows[0] ?? null;
	});

	if (!existing) {
		throw new RangeError(`Fiscal saga attempt ${params.sagaAttemptId} not found`);
	}

	if (isTerminalConfirmedState(existing.state)) {
		return existing;
	}

	let probeOutcome: ExternalFiscalProbeResult;
	const manualFnMatch = params.request?.fnArchiveMatch;
	if (manualFnMatch) {
		const matchesDigest = manualFnMatch.payloadSha256 === existing.payloadSha256;
		const matchesTotal = BigInt(manualFnMatch.totalKopecks) === existing.receiptTotalKopecks;
		const fdAfter =
			existing.lastKnownFdBeforeSend === null ||
			manualFnMatch.fdNumber > existing.lastKnownFdBeforeSend;
		if (matchesDigest && matchesTotal && fdAfter) {
			probeOutcome = {
				outcome: "confirmed",
				matchedBy: "fn_archive_0xff0a",
				fnNumber: manualFnMatch.fnNumber,
				fdNumber: manualFnMatch.fdNumber,
				fpd: manualFnMatch.fpd,
				fiscalSign: manualFnMatch.fiscalSign,
			};
		} else {
			probeOutcome = {
				outcome: "not_written_safe_to_retry",
				errorMessage: "Запись в фискальном накопителе не совпала по сумме, контрольной сумме или номеру документа. Сверьте данные чека и повторите проверку.",
			};
		}
	} else if (params.request?.atolUuidProbeStatus === "not_found_404") {
		probeOutcome = {
			outcome: "not_written_safe_to_retry",
			errorMessage: "Чек не найден на кассе — операция не подтверждена, можно повторить отправку.",
		};
	} else if (params.transport) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 12_000);
		try {
			probeOutcome = await params.transport.probeUnknownReceipt({
				externalRequestId: existing.externalRequestId,
				expectedFnSerial: existing.expectedFnSerial,
				lastKnownFdBeforeSend: existing.lastKnownFdBeforeSend,
				payloadSha256: existing.payloadSha256,
				receiptTotalKopecks: toSafeKopecksNumber(existing.receiptTotalKopecks),
				signal: controller.signal,
			});
		} catch (err: unknown) {
			logger.warn(
				{
					err: safeLogError(err),
					sagaAttemptId: existing.id,
					externalRequestId: existing.externalRequestId,
				},
				"Phase 2 unknown receipt probe failed with transport error",
			);
			probeOutcome = {
				outcome: "still_pending_ambiguous",
				errorMessage: mapFiscalTransportErrorToRussian(err, "probe_receipt"),
			};
		} finally {
			clearTimeout(timer);
		}
	} else {
		probeOutcome = {
			outcome: "still_pending_ambiguous",
			errorMessage: "Не подключён обмен с кассой и не переданы данные проверки по накопителю. Проверьте связь с аппаратом и повторите запрос.",
		};
	}

	return await params.runWriteTx(async (tx) => {
		let nextState: FiscalSagaState = "FN_ARCHIVE_PROBED";
		if (probeOutcome.outcome === "confirmed") {
			nextState = "FISCAL_CONFIRMED";
		} else if (probeOutcome.outcome === "not_written_safe_to_retry") {
			nextState = "FAILED_REVERSIBLE";
		} else {
			nextState =
				existing.attemptEpoch >= 3
					? "DEAD_LETTER_NEEDS_OPERATOR"
					: "FN_ARCHIVE_PROBED";
		}

		const updated = await tx
			.update(fiscalSagaAttempts)
			.set({
				state: nextState,
				matchedBy: probeOutcome.matchedBy ?? null,
				confirmedFnNumber: probeOutcome.fnNumber ?? existing.confirmedFnNumber,
				confirmedFdNumber: probeOutcome.fdNumber ?? existing.confirmedFdNumber,
				confirmedFpd: probeOutcome.fpd ?? existing.confirmedFpd,
				confirmedFiscalSign:
					probeOutcome.fiscalSign ?? existing.confirmedFiscalSign,
				errorMessage: probeOutcome.errorMessage ?? null,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(fiscalSagaAttempts.id, existing.id),
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
				),
			)
			.returning();

		return updated[0] ?? existing;
	});
}

/**
 * Issues FFD 1.2 correction receipt (sell_correction / sell_return_correction)
 * with tags 1173, 1174, 1178, 1179, and optional 1192 for unresolved/operator sagas.
 */
export async function issueCorrectionReceiptForSaga(params: {
	readonly organizationId: string;
	readonly sagaAttemptId: string;
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly request: IssueCorrectionReceiptRequest;
	readonly transport: FiscalSagaTransport;
	readonly clinicTimezone?: string | undefined;
	readonly timeoutMs?: number | undefined;
}): Promise<FiscalSagaAttemptRow> {
	const baseAttempt = await params.runReadTx(async (tx) => {
		const rows = await tx
			.select()
			.from(fiscalSagaAttempts)
			.where(
				and(
					eq(fiscalSagaAttempts.id, params.sagaAttemptId),
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
				),
			)
			.limit(1);
		return rows[0] ?? null;
	});

	if (!baseAttempt) {
		throw new RangeError(`Fiscal saga attempt ${params.sagaAttemptId} not found`);
	}

	if (isTerminalConfirmedState(baseAttempt.state)) {
		throw new RangeError(
			`FISCAL_SAGA_ALREADY_CONFIRMED_NO_CORRECTION_NEEDED: saga ${baseAttempt.id} is already in terminal state ${baseAttempt.state}`,
		);
	}

	const correctionOp: FiscalSagaOperationType =
		baseAttempt.operationType === "sell_return" ||
		baseAttempt.operationType === "sell_return_correction"
			? "sell_return_correction"
			: "sell_correction";

	const maxCorrEpoch = await params.runReadTx(async (tx) => {
		const corrRows = await tx
			.select({ attemptEpoch: fiscalSagaAttempts.attemptEpoch })
			.from(fiscalSagaAttempts)
			.where(
				and(
					eq(fiscalSagaAttempts.organizationId, params.organizationId),
					eq(fiscalSagaAttempts.operationType, correctionOp),
					eq(fiscalSagaAttempts.idempotencyKey, `${baseAttempt.idempotencyKey}:correction`),
				),
			)
			.orderBy(desc(fiscalSagaAttempts.attemptEpoch))
			.limit(1);
		return corrRows[0]?.attemptEpoch ?? baseAttempt.attemptEpoch;
	});
	const nextCorrEpoch = maxCorrEpoch + 1;

	const correctionExternalId = deriveDeterministicExternalRequestId(
		params.organizationId,
		`${baseAttempt.id}:correction`,
		nextCorrEpoch,
	);

	const correctionPayload: Record<string, unknown> = {
		originalSagaAttemptId: baseAttempt.id,
		tag1173_correctionType:
			params.request.correctionBasis === "fns_prescription" ? 1 : 0,
		tag1174_correctionBasis: {
			tag1178_correctionDate:
				params.request.prescriptionDate ??
				todayDateKeyInTimeZone(
					resolveValidIanaTimeZone(params.clinicTimezone ?? DEFAULT_CLINIC_TIMEZONE),
				),
			tag1179_prescriptionNumber:
				params.request.prescriptionDocumentNumber ??
				`DENTE-CORR-${formatShortEntityCode(baseAttempt.id, 8)}`,
		},
		...(params.request.additionalAttribute1192
			? { tag1192_additionalAttribute: params.request.additionalAttribute1192 }
			: {}),
		totalKopecks: toSafeKopecksNumber(baseAttempt.receiptTotalKopecks),
		baseReceiptSnapshot: baseAttempt.receiptPayloadSnapshot,
	};

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 15_000);
	let sendResult: ExternalFiscalSendResult;
	try {
		sendResult = await params.transport.sendReceipt({
			externalRequestId: correctionExternalId,
			operationType: correctionOp,
			totalKopecks: toSafeKopecksNumber(baseAttempt.receiptTotalKopecks),
			payload: correctionPayload,
			signal: controller.signal,
		});
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				sagaAttemptId: baseAttempt.id,
			},
			"Correction receipt transport failed",
		);
		sendResult = {
			status: "unknown_timeout",
			errorCode:
				classifyFiscalTransportError(err) === "timeout"
					? "CORRECTION_TIMEOUT"
					: "CORRECTION_TRANSPORT_ERROR",
			errorMessage: mapFiscalTransportErrorToRussian(err, "correction_receipt"),
		};
	} finally {
		clearTimeout(timer);
	}

	return await params.runWriteTx(async (tx) => {
		const nextState: FiscalSagaState =
			sendResult.status === "confirmed"
				? "SELF_CORRECTION_ISSUED"
				: "DEAD_LETTER_NEEDS_OPERATOR";

		const inserted = await tx
			.insert(fiscalSagaAttempts)
			.values({
				organizationId: params.organizationId,
				paymentSagaId: baseAttempt.paymentSagaId,
				invoiceId: baseAttempt.invoiceId,
				paymentId: baseAttempt.paymentId,
				fiscalReceiptQueueId: baseAttempt.fiscalReceiptQueueId,
				operationType: correctionOp,
				attemptEpoch: nextCorrEpoch,
				externalRequestId: correctionExternalId,
				idempotencyKey: `${baseAttempt.idempotencyKey}:correction`,
				state: nextState,
				expectedFnSerial: baseAttempt.expectedFnSerial,
				lastKnownFdBeforeSend: baseAttempt.lastKnownFdBeforeSend,
				confirmedFnNumber: sendResult.fnNumber ?? null,
				confirmedFdNumber: sendResult.fdNumber ?? null,
				confirmedFpd: sendResult.fpd ?? null,
				confirmedFiscalSign: sendResult.fiscalSign ?? null,
				matchedBy:
					sendResult.status === "confirmed" ? "correction_receipt" : null,
				receiptTotalKopecks: baseAttempt.receiptTotalKopecks,
				payloadSha256: computeCanonicalReceiptSha256(correctionPayload),
				receiptPayloadSnapshot: correctionPayload,
				errorCode: sendResult.errorCode ?? null,
				errorMessage: sendResult.errorMessage ?? null,
			})
			.returning();

		if (sendResult.status === "confirmed") {
			await tx
				.update(fiscalSagaAttempts)
				.set({
					state: "SELF_CORRECTION_ISSUED",
					matchedBy: "correction_receipt",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(fiscalSagaAttempts.id, baseAttempt.id),
						eq(fiscalSagaAttempts.organizationId, params.organizationId),
					),
				);
		}

		const created = inserted[0];
		if (!created) {
			throw new Error("Failed to insert correction fiscal_saga_attempts record");
		}
		return created;
	});
}
