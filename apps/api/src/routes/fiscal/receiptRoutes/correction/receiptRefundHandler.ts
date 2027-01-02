/**
 * receiptRefundHandler.ts — 54-FZ Fiscal Return (Tag 1054 = 2) & Cashbox Reversal Engine.
 *
 * Implements 3-Phase Outbox Pattern for LAN KKT physical printing:
 * - Phase 1: withTenantWriteCtx advisory lock + composite SHA-256 idempotency check + pending buffer
 * - Phase 2: LanKktDriverService.printFiscalReceipt strictly OUTSIDE PostgreSQL transaction
 * - Phase 3: withTenantWriteCtx payment reversal + queue finalization + cashbox/shift expense ledger
 */

import {
	buildCanonicalRefundPaymentAmounts,
	buildFiscalRefundPayloadSignature,
	type CreateFiscalReceiptPayloadInput,
	createFiscalReceiptPayloadSchema,
	fiscalRefundPayloadSchema,
	kopecksToNumericString,
	kopecksToRub,
	parseKopecks,
	verifyFiscalCompositeIdempotencyKey,
} from "@dental/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireClinicalMutationContext } from "../../../../security/tenantContext.js";
import { withTenantWriteCtx } from "../../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	patients,
	payments,
} from "../../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../../db/seeds/seed_cash_and_reasons.js";
import { LanKktDriverService } from "../../../../services/hardware/index.js";
import { FiscalReceiptFactory } from "../../../../services/kkt/FiscalReceiptFactory.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { isValidUuid } from "../../../../utils/httpIdempotency.js";
import { revertTreatmentItemsOnFullRefundTx } from "../../../billingRoutes/invoiceBalanceReconciler.js";
import { reconcileInvoiceBalanceInDb } from "../../../payments/sberWebhook/paymentStateTransition.js";
import type { ApplyCashBoxRefundParams, DbClientOrTransaction, PrintResultMetadata } from "../types.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
} from "../../../../services/finance/accountingPeriodsService.js";
import { buildTransientOfflinePatch } from "../../../../services/hardware/queueModules/fiscalQueueWorker.js";
import { resolvePatientCustomerContact } from "./receiptCorrectionValidation.js";
import { isTrainingSandboxRecordInTx } from "../../../../services/finance/trainingSandboxIsolation.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../../sberbankRoutes/fiscalTaxation.js";

export class InsufficientCashBoxBalanceError extends Error {
	readonly statusCode = 400;
	readonly code = "InsufficientCashBoxBalance";

	constructor(message: string) {
		super(message);
		this.name = "InsufficientCashBoxBalanceError";
	}
}

function resolveSafeBoxBalanceKop(box: {
	balanceKopecks: number | bigint | null | undefined;
}): bigint {
	return box.balanceKopecks != null ? BigInt(box.balanceKopecks) : 0n;
}

/**
 * Updates cash box balances, shift expense counters (both rub & kopecks),
 * and records cashOperations on fiscal reversal.
 */
export async function applyCashBoxFiscalRefund(
	tx: DbClientOrTransaction,
	orgId: string,
	data: ApplyCashBoxRefundParams,
	printResult: PrintResultMetadata,
): Promise<void> {
	// Verify accounting period is open before calling external/offline KKT or cashbox mutations
	await assertAccountingPeriodOpen(tx, orgId, new Date());
	await ensureOrganizationCashBoxes(tx, orgId);
	const allBoxes = await tx
		.select()
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, orgId))
		.orderBy(asc(cashBoxes.id))
		.for("update");

	if (!allBoxes || allBoxes.length === 0) return;

	let validPatientId: string | null = null;
	if (data.patientId && isValidUuid(data.patientId)) {
		const [p] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, orgId)))
			.limit(1);
		if (p) validPatientId = p.id;
	}

	const firstBox = allBoxes[0];
	if (!firstBox) return;

	const mainBox = allBoxes.find((b) => b.isMain || b.type === "main") ?? firstBox;
	const sbpBox = allBoxes.find((b) => b.type === "sbp");
	const cashlessBox =
		allBoxes.find((b) => b.type === "cashless") ??
		allBoxes.find((b) => b.isCashless && b.type !== "sbp" && b.type !== "account") ??
		allBoxes.find((b) => b.isCashless) ??
		sbpBox;
	const electronicTargetBox =
		data.refundMethod === "online" ? (sbpBox ?? cashlessBox) : cashlessBox;

	const cashKop = data.refundCashKopecks || 0;
	const cashKopBig = BigInt(cashKop);
	if (cashKop > 0) {
		const balanceBeforeKop = resolveSafeBoxBalanceKop(mainBox);
		const balanceAfterKop = balanceBeforeKop - cashKopBig;
		if (balanceAfterKop < 0n) {
			throw new InsufficientCashBoxBalanceError(
				"Недостаточно наличных средств в кассовом ящике для проведения возврата.",
			);
		}

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: balanceAfterKop,
				updatedAt: new Date(),
			})
			.where(and(eq(cashBoxes.id, mainBox.id), eq(cashBoxes.organizationId, orgId)));

		const [activeShift] = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.cashBoxId, mainBox.id),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update")
			.limit(1);

		if (activeShift) {
			const prevExpenseKop = activeShift.expenseTotalKopecks ?? 0n;
			const nextExpenseKop = prevExpenseKop + cashKopBig;
			await tx
				.update(cashBoxShifts)
				.set({
					expenseTotalKopecks: nextExpenseKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
		}

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: mainBox.id,
			shiftId: activeShift?.id ?? null,
			operationType: "expense",
			amountKopecks: cashKopBig,
			balanceBeforeKopecks: balanceBeforeKop,
			balanceAfterKopecks: balanceAfterKop,
			reasonText: `Возврат по кассовому чеку №${printResult.fiscalDocumentNumber || data.originalReceiptNumber || "б/н"}`,
			operatorName: data.cashierFullName?.trim() || null,
			patientId: validPatientId,
			kkmDocNumber: printResult.fiscalDocumentNumber ? String(printResult.fiscalDocumentNumber) : null,
			kkmReceiptUrl: printResult.ofdVerificationUrl?.trim() || null,
			metadata: {
				refundCashKopecks: cashKop,
				totalRefundKopecks: data.totalRefundKopecks,
				isDepositRefund: false,
			},
		});
	}

	const electronicKop = data.refundElectronicKopecks || 0;
	const electronicKopBig = BigInt(electronicKop);
	if (electronicKop > 0) {
		if (!electronicTargetBox) {
			throw new InsufficientCashBoxBalanceError(
				"Не найден безналичный счёт кассы для проведения безналичного возврата (наличный ящик не затрагивается).",
			);
		}
		const balanceBeforeKop = resolveSafeBoxBalanceKop(electronicTargetBox);
		const balanceAfterKop = balanceBeforeKop - electronicKopBig;
		if (balanceAfterKop < 0n) {
			throw new InsufficientCashBoxBalanceError(
				"Недостаточно средств на безналичном счёте кассы для проведения возврата.",
			);
		}

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: balanceAfterKop,
				updatedAt: new Date(),
			})
			.where(and(eq(cashBoxes.id, electronicTargetBox.id), eq(cashBoxes.organizationId, orgId)));

		const [activeShift] = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.cashBoxId, electronicTargetBox.id),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update")
			.limit(1);

		if (activeShift) {
			const prevExpenseKop = activeShift.expenseTotalKopecks ?? 0n;
			const nextExpenseKop = prevExpenseKop + electronicKopBig;
			await tx
				.update(cashBoxShifts)
				.set({
					expenseTotalKopecks: nextExpenseKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
		}

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			cashBoxId: electronicTargetBox.id,
			shiftId: activeShift?.id ?? null,
			operationType: "expense",
			amountKopecks: electronicKopBig,
			balanceBeforeKopecks: balanceBeforeKop,
			balanceAfterKopecks: balanceAfterKop,
			reasonText: `Возврат по кассовому чеку (безналичные) №${printResult.fiscalDocumentNumber || data.originalReceiptNumber || "б/н"}`,
			operatorName: data.cashierFullName?.trim() || null,
			patientId: validPatientId,
			kkmDocNumber: printResult.fiscalDocumentNumber ? String(printResult.fiscalDocumentNumber) : null,
			kkmReceiptUrl: printResult.ofdVerificationUrl?.trim() || null,
			metadata: {
				refundElectronicKopecks: electronicKop,
				totalRefundKopecks: data.totalRefundKopecks,
				isDepositRefund: false,
			},
		});
	}
}

function allocateClampedRefundTenders(
	requestedCashKop: number,
	requestedElectronicKop: number,
	effectiveRefundKop: bigint,
): { cashKop: number; electronicKop: number } {
	const reqCashBig = BigInt(Math.max(0, requestedCashKop));
	const reqElecBig = BigInt(Math.max(0, requestedElectronicKop));
	if (reqCashBig + reqElecBig <= effectiveRefundKop) {
		return { cashKop: Number(reqCashBig), electronicKop: Number(reqElecBig) };
	}
	const clampedCash = reqCashBig < effectiveRefundKop ? reqCashBig : effectiveRefundKop;
	const remainingAfterCash = effectiveRefundKop - clampedCash;
	const clampedElec =
		reqElecBig < remainingAfterCash ? reqElecBig : remainingAfterCash;
	return {
		cashKop: Number(clampedCash),
		electronicKop: Number(clampedElec),
	};
}

async function sumPriorRefundsForPaymentTx(
	tx: DbClientOrTransaction,
	orgId: string,
	paymentId: string,
): Promise<bigint> {
	const paymentRefTag = `[ref:${paymentId}]`;
	const [agg] = await tx
		.select({
			totalRefundKop: sql<string>`coalesce(sum(abs(coalesce(${payments.amountKopecks}, 0))::bigint), 0)::text`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				sql`${payments.amountKopecks} < 0`,
				or(
					eq(payments.parentPaymentId, paymentId),
					sql`strpos(coalesce(${payments.note}, ''), ${paymentRefTag}) > 0`,
					sql`exists (
						select 1 from ${fiscalReceiptQueue}
						where ${fiscalReceiptQueue.organizationId} = ${orgId}
							and ${fiscalReceiptQueue.paymentId} = ${payments.id}
							and ${fiscalReceiptQueue.payloadJson}->>'originalPaymentId' = ${paymentId}
					)`,
				),
			),
		);
	return BigInt(agg?.totalRefundKop ?? "0");
}

async function updateRefundedPaymentRecord(
	tx: DbClientOrTransaction,
	orgId: string,
	originalPaymentId: string,
	refundKopecks: number,
	details: {
		readonly mutationId: string;
		readonly reason: string;
		readonly refundCashKopecks: number;
		readonly refundElectronicKopecks: number;
		readonly refundPrepaidKopecks: number;
		readonly fiscalDocumentNumber?: string | undefined;
		readonly ofdVerificationUrl?: string | undefined;
	},
): Promise<{
	id: string;
	invoiceId: string | null;
	documentId: string | null;
	visitId: string | null;
	alreadyRefunded: boolean;
	effectiveRefundKop: bigint;
	isFullRefund: boolean;
} | null> {
	const [existingPayment] = await tx
		.select({
			id: payments.id,
			patientId: payments.patientId,
			visitId: payments.visitId,
			documentId: payments.documentId,
			invoiceId: payments.invoiceId,
			method: payments.method,
			status: payments.status,
			amountKopecks: payments.amountKopecks,
		})
		.from(payments)
		.where(and(eq(payments.id, originalPaymentId), eq(payments.organizationId, orgId)))
		.orderBy(asc(payments.id))
		.for("update")
		.limit(1);

	if (!existingPayment) return null;

	const origKop = existingPayment.amountKopecks ?? 0n;

	if (existingPayment.status === "refunded" || origKop <= 0n) {
		return {
			id: existingPayment.id,
			invoiceId: existingPayment.invoiceId,
			documentId: existingPayment.documentId,
			visitId: existingPayment.visitId,
			alreadyRefunded: true,
			effectiveRefundKop: 0n,
			isFullRefund: true,
		};
	}

	const alreadyRefundedKop = await sumPriorRefundsForPaymentTx(tx, orgId, existingPayment.id);

	const rawRemainingKop = origKop - alreadyRefundedKop;
	const remainingRefundableKop = rawRemainingKop > 0n ? rawRemainingKop : 0n;
	const requestedRefundKop = BigInt(refundKopecks);
	const effectiveRefundKop =
		requestedRefundKop < remainingRefundableKop
			? requestedRefundKop
			: remainingRefundableKop;
	if (effectiveRefundKop <= 0n) {
		return {
			id: existingPayment.id,
			invoiceId: existingPayment.invoiceId,
			documentId: existingPayment.documentId,
			visitId: existingPayment.visitId,
			alreadyRefunded: true,
			effectiveRefundKop: 0n,
			isFullRefund: true,
		};
	}

	const clampedTenders = allocateClampedRefundTenders(
		details.refundCashKopecks,
		details.refundElectronicKopecks,
		effectiveRefundKop,
	);
	const isFullRefund = alreadyRefundedKop + effectiveRefundKop >= origKop;

	const canonical = buildCanonicalRefundPaymentAmounts(effectiveRefundKop);
	const now = new Date();
	await tx.insert(payments).values({
		organizationId: orgId,
		patientId: existingPayment.patientId,
		visitId: existingPayment.visitId,
		documentId: existingPayment.documentId,
		invoiceId: existingPayment.invoiceId,
		parentPaymentId: existingPayment.id,
		clientMutationId: `${details.mutationId}:return`,
		amountKopecks: canonical.amountKopecks,
		method: existingPayment.method,
		status: canonical.status,
		paidAt: now,
		fiscalReceiptNumber: details.fiscalDocumentNumber ?? null,
		fiscalReceiptIssuedAt: details.fiscalDocumentNumber ? now.toISOString() : null,
		fiscalReceiptUrl: details.ofdVerificationUrl?.trim() || null,
		fiscalReceipt: {
			operationType: "income_return",
			cashKopecks: clampedTenders.cashKop,
			cardKopecks: existingPayment.method === "online" ? 0 : clampedTenders.electronicKop,
			sbpKopecks: existingPayment.method === "online" ? clampedTenders.electronicKop : 0,
			advanceOffsetKopecks: details.refundPrepaidKopecks,
		},
		note: `Возврат по чеку (${details.reason}) [ref:${existingPayment.id}]`,
	});

	if (isFullRefund) {
		await tx
			.update(payments)
			.set({
				status: "refunded",
				fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
				updatedAt: now,
			})
			.where(and(eq(payments.id, existingPayment.id), eq(payments.organizationId, orgId)));
	}

	return {
		id: existingPayment.id,
		invoiceId: existingPayment.invoiceId,
		documentId: existingPayment.documentId,
		visitId: existingPayment.visitId,
		alreadyRefunded: false,
		effectiveRefundKop,
		isFullRefund,
	};
}

/**
 * POST /api/fiscal/refund & POST /api/finance/refund
 * Issues 54-FZ Return Receipt (Tag 1054 = 2, income_return) using Outbox Pattern.
 */
export async function handleFiscalRefund(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const ctx = await requireClinicalMutationContext(request, reply, "fiscal refund create");
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const parsed = fiscalRefundPayloadSchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры возврата чека",
			details: parsed.error.issues,
		});
	}

	const rawData = parsed.data;
	const rawIdemHeader =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const headerIdempotencyKey = Array.isArray(rawIdemHeader)
		? rawIdemHeader[0]
		: typeof rawIdemHeader === "string"
			? rawIdemHeader
			: undefined;
	const effectiveMutationId =
		rawData.clientMutationId?.trim() || headerIdempotencyKey?.trim() || undefined;

	if (!effectiveMutationId) {
		return reply.status(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Для проведения возврата чека обязателен заголовок Idempotency-Key (UUIDv7).",
		});
	}

	const baseKey = effectiveMutationId.includes("#")
		? effectiveMutationId.split("#")[0]
		: effectiveMutationId;
	if (!isValidUuid(baseKey || "")) {
		return reply.status(400).send({
			error: "ValidationError",
			message:
				"Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
	}

	reply.header("Idempotency-Key", effectiveMutationId);
	reply.header("X-Idempotency-Key", effectiveMutationId);

	const data = {
		...rawData,
		clientMutationId: effectiveMutationId,
	};

	const patientContact = await resolvePatientCustomerContact(orgId, data.patientId);

	// Phase 1: Advisory lock + idempotency + already-refunded guard + pending buffer inside PostgreSQL TX
	const preflight = await withTenantWriteCtx(orgId, async (tx) => {
		if (
			await isTrainingSandboxRecordInTx(tx, orgId, {
				patientId: data.patientId,
				paymentId: data.originalPaymentId,
			})
		) {
			return { kind: "sandbox_blocked" as const };
		}
		const mutationId = effectiveMutationId;
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':' || ${mutationId}))`,
		);

		try {
			await assertAccountingPeriodOpen(tx, orgId, new Date());
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				return { kind: "period_closed" as const, message: err.message };
			}
			throw err;
		}

		let originalPaymentMethod: string | null = null;
		if (data.originalPaymentId && isValidUuid(data.originalPaymentId)) {
			const [orig] = await tx
				.select({
					id: payments.id,
					patientId: payments.patientId,
					status: payments.status,
					invoiceId: payments.invoiceId,
					documentId: payments.documentId,
					method: payments.method,
					amountKopecks: payments.amountKopecks,
				})
				.from(payments)
				.where(
					and(
						eq(payments.id, data.originalPaymentId),
						eq(payments.organizationId, orgId),
					),
				)
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);
			if (orig) {
				if (data.patientId && orig.patientId !== data.patientId) {
					return { kind: "patient_mismatch" as const };
				}
				if (orig.status === "refunded") {
					return {
						kind: "already_refunded" as const,
						paymentId: orig.id,
						invoiceId: orig.invoiceId ?? orig.documentId,
						documentId: orig.documentId,
					};
				}
				const origKop = orig.amountKopecks ?? 0n;
				const alreadyRefundedKop = await sumPriorRefundsForPaymentTx(tx, orgId, orig.id);
				const remainingRefundableKop = origKop > alreadyRefundedKop ? origKop - alreadyRefundedKop : 0n;
				if (origKop > 0n && BigInt(data.totalRefundKopecks) > remainingRefundableKop) {
					return {
						kind: "over_refund_forbidden" as const,
						availableRub: kopecksToNumericString(remainingRefundableKop),
						requestedRub: kopecksToNumericString(data.totalRefundKopecks),
					};
				}
				originalPaymentMethod = orig.method;
			}
		}

		// Pre-check cashbox balances strictly BEFORE Phase 2 prints a physical KKT receipt (no row locks held across I/O)
		if (data.refundCashKopecks > 0 || data.refundElectronicKopecks > 0) {
			const allBoxes = await tx
				.select({
					id: cashBoxes.id,
					type: cashBoxes.type,
					isMain: cashBoxes.isMain,
					isCashless: cashBoxes.isCashless,
					balanceKopecks: cashBoxes.balanceKopecks,
				})
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, orgId))
				.orderBy(asc(cashBoxes.id));

			if (allBoxes.length === 0) {
				return {
					kind: "insufficient_cashbox_balance" as const,
					message:
						data.refundCashKopecks > 0
							? "Недостаточно наличных средств в кассовом ящике для проведения возврата."
							: "Недостаточно средств на безналичном счёте кассы для проведения возврата.",
				};
			}

			const firstBox = allBoxes[0];
			if (firstBox) {
				const mainBox = allBoxes.find((b) => b.isMain || b.type === "main") ?? firstBox;
				const sbpBox = allBoxes.find((b) => b.type === "sbp");
				const cashlessBox =
					allBoxes.find((b) => b.type === "cashless") ??
					allBoxes.find((b) => b.isCashless && b.type !== "sbp" && b.type !== "account") ??
					allBoxes.find((b) => b.isCashless) ??
					sbpBox;
				const electronicTargetBox =
					originalPaymentMethod === "online" ? (sbpBox ?? cashlessBox) : cashlessBox;

				if (
					data.refundCashKopecks > 0 &&
					resolveSafeBoxBalanceKop(mainBox) < BigInt(data.refundCashKopecks)
				) {
					return {
						kind: "insufficient_cashbox_balance" as const,
						message: "Недостаточно наличных средств в кассовом ящике для проведения возврата.",
					};
				}
				if (data.refundElectronicKopecks > 0 && !electronicTargetBox) {
					return {
						kind: "insufficient_cashbox_balance" as const,
						message:
							"Не найден безналичный счёт кассы для проведения безналичного возврата.",
					};
				}
				if (
					data.refundElectronicKopecks > 0 &&
					electronicTargetBox &&
					resolveSafeBoxBalanceKop(electronicTargetBox) < BigInt(data.refundElectronicKopecks)
				) {
					return {
						kind: "insufficient_cashbox_balance" as const,
						message: "Недостаточно средств на безналичном счёте кассы для проведения возврата.",
					};
				}
			}
		}

		// S04 P1-1: taxation from the clinic tax profile — never a hardcoded usn_income.
		const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId);

		const isSbpOriginal = originalPaymentMethod === "online";
		const refundReceiptParsed = createFiscalReceiptPayloadSchema.safeParse({
			clientMutationId: data.clientMutationId,
			patientId: data.patientId,
			operationType: "income_return",
			customerContact: patientContact || null,
			cashierFullName: data.cashierFullName,
			items: data.items,
			cashKopecks: data.refundCashKopecks,
			electronicCardKopecks: isSbpOriginal ? 0 : data.refundElectronicKopecks,
			sbpKopecks: isSbpOriginal ? data.refundElectronicKopecks : 0,
			prepaidKopecks: data.refundPrepaidKopecks,
			creditKopecks: 0,
			totalKopecks: data.totalRefundKopecks,
			taxationSystem: taxation.taxationSystem,
			taxDeductionSummaryCode: "code_1_standard",
			isCorrection: false,
		});
		if (!refundReceiptParsed.success) {
			return {
				kind: "validation_error" as const,
				issues: refundReceiptParsed.error.issues,
			};
		}
		const refundReceiptInput: CreateFiscalReceiptPayloadInput = refundReceiptParsed.data;
		const compiled = FiscalReceiptFactory.buildFfd12Receipt(refundReceiptInput);

		const [existingRow] = await tx
			.select()
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, orgId),
					or(
						eq(fiscalReceiptQueue.clientMutationId, mutationId),
						sql`${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${mutationId}`,
					),
				),
			)
			.limit(1);

		if (existingRow) {
			const rawStored: unknown = existingRow.payloadJson;
			const storedPayload: Record<string, unknown> =
				rawStored !== null && typeof rawStored === "object" && !Array.isArray(rawStored)
					? Object.fromEntries(Object.entries(rawStored))
					: {};
			const readPayloadStr = (key: string): string | undefined => {
				const value = storedPayload[key];
				return typeof value === "string" && value.length > 0 ? value : undefined;
			};
			const signature = buildFiscalRefundPayloadSignature(data);
			const verification = verifyFiscalCompositeIdempotencyKey(mutationId, signature);

			const refundKopecksMatch = Number(storedPayload["totalKopecks"]) === data.totalRefundKopecks;
			if (verification.isValid && refundKopecksMatch) {
				return {
					kind: "replay" as const,
					responseData: {
						success: true,
						replayed: true,
						refundQueueId: existingRow.id,
						status: existingRow.status === "hardware_offline" ? "hardware_offline" : "completed",
						originalReceiptNumber: data.originalReceiptNumber,
						fnSerial: readPayloadStr("fnSerial"),
						fiscalDocumentNumber: readPayloadStr("fiscalDocumentNumber"),
						fiscalSign: readPayloadStr("fiscalSign"),
						ofdVerificationUrl: readPayloadStr("ofdVerificationUrl"),
						totalRefundRub: kopecksToNumericString(data.totalRefundKopecks),
					},
				};
			}
			return { kind: "conflict" as const };
		}

		const [queueRow] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: orgId,
				paymentId: null,
				clientMutationId: effectiveMutationId,
				receiptType: "income_return",
				status: "pending_print",
				payloadJson: {
					...compiled,
					clientMutationId: effectiveMutationId,
					originalReceiptNumber: data.originalReceiptNumber ?? null,
				},
				lastError: null,
				retryCount: 0,
				printedAt: null,
			})
			.returning();

		const timeZone = await clinicTimeZone(orgId, tx);

		return {
			kind: "buffered" as const,
			queueRow,
			compiled,
			originalPaymentMethod,
			timeZone,
		};
	});

	if (preflight.kind === "sandbox_blocked") {
		return reply.status(403).send({
			error: "TrainingSandboxBlocked",
			message: "Учебные платежи и пациенты песочницы не подлежат фискальному возврату на ККТ.",
		});
	}

	if (preflight.kind === "period_closed") {
		return reply.status(409).send({
			error: "AccountingPeriodClosed",
			message: preflight.message,
		});
	}

	if (preflight.kind === "patient_mismatch") {
		return reply.status(409).send({
			error: "PaymentPatientMismatch",
			message: "Исходный платёж принадлежит другому пациенту.",
		});
	}

	if (preflight.kind === "validation_error") {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Сумма возврата по способам оплаты не совпадает с позициями чека",
			details: preflight.issues,
		});
	}

	if (preflight.kind === "already_refunded") {
		return reply.status(200).send({
			success: true,
			replayed: true,
			alreadyRefunded: true,
			paymentId: preflight.paymentId,
			status: "already_refunded",
			originalReceiptNumber: data.originalReceiptNumber,
			totalRefundRub: kopecksToNumericString(data.totalRefundKopecks),
		});
	}

	if (preflight.kind === "over_refund_forbidden") {
		return reply.status(400).send({
			error: "OverRefundForbidden",
			message: `Сумма возврата превышает фактически оплаченный остаток. Доступно к возврату: ${preflight.availableRub} ₽, запрошено: ${preflight.requestedRub} ₽.`,
			availableRub: preflight.availableRub,
			requestedRub: preflight.requestedRub,
		});
	}

	if (preflight.kind === "insufficient_cashbox_balance") {
		return reply.status(400).send({
			error: "InsufficientCashBoxBalance",
			message: preflight.message,
		});
	}

	if (preflight.kind === "conflict") {
		return reply.status(409).send({
			error: "FiscalReceiptConflictError",
			message: "Возврат с таким ключом операции уже был зарегистрирован с другими параметрами.",
		});
	}

	if (preflight.kind === "replay") {
		reply.header("idempotency-replayed", "true");
		reply.header("x-idempotency-replayed", "true");
		return reply.status(200).send(preflight.responseData);
	}

	if (preflight.kind === "buffered" && !preflight.queueRow) {
		return reply.status(500).send({
			error: "FiscalBufferError",
			message: "Не удалось буферизовать возвратный чек в очереди фискализации.",
		});
	}

	const queueRow = preflight.queueRow;
	const compiled = preflight.compiled;

	// Phase 2: Physical KKT network I/O strictly OUTSIDE database transaction
	let printResult: Awaited<ReturnType<typeof LanKktDriverService.printFiscalReceipt>>;
	try {
		printResult = await LanKktDriverService.printFiscalReceipt(
			compiled,
			preflight.timeZone ? { timeZone: preflight.timeZone } : undefined,
		);
	} catch (kktErr: unknown) {
		const errMsg = kktErr instanceof Error ? kktErr.message : String(kktErr);
		request.log.warn(
			{ err: kktErr, orgId, queueId: queueRow.id },
			"LanKktDriverService.printFiscalReceipt threw during fiscal refund; persisting hardware_offline",
		);
		const failNow = new Date();
		const offlinePatch = buildTransientOfflinePatch(
			{
				...compiled,
				clientMutationId: effectiveMutationId,
				originalReceiptNumber: data.originalReceiptNumber ?? null,
			},
			failNow,
		);
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({
					status: "hardware_offline",
					payloadJson: offlinePatch.payloadJson,
					lastError: errMsg || "Ошибка связи с кассовым аппаратом при возврате",
					retryCount: 0,
					printedAt: null,
					updatedAt: failNow,
				})
				.where(
					and(
						eq(fiscalReceiptQueue.id, queueRow.id),
						eq(fiscalReceiptQueue.organizationId, orgId),
					),
				);
		});
		printResult = {
			success: false,
			status: "hardware_offline",
			fnSerial: null,
			fiscalDocumentNumber: null,
			fiscalSign: null,
			ofdVerificationUrl: null,
			receiptIssuedAt: null,
			errorMessage: errMsg || "Ошибка связи с кассовым аппаратом при возврате",
		};
	}
	const isOffline = printResult.status === "hardware_offline";
	const now = new Date();

	// Phase 3: Atomic payment status reversal, queue finalization, invoice sync & cashbox/shift ledger
	let phase3Result: { alreadyRefunded: boolean; effectiveRefundKop: bigint };
	try {
		phase3Result = await withTenantWriteCtx(orgId, async (tx) => {
			let validPaymentId: string | null = null;
			let alreadyRefunded = false;
			let effectiveRefundKop = BigInt(data.totalRefundKopecks);
			let cashBoxRefundCashKop = data.refundCashKopecks;
			let cashBoxRefundElectronicKop = data.refundElectronicKopecks;
			let cashBoxRefundTotalKop = data.totalRefundKopecks;
			if (data.originalPaymentId) {
				const updatedPayment = await updateRefundedPaymentRecord(
					tx,
					orgId,
					data.originalPaymentId,
					data.totalRefundKopecks,
					{
						mutationId: effectiveMutationId,
						reason: data.reason,
						refundCashKopecks: data.refundCashKopecks,
						refundElectronicKopecks: data.refundElectronicKopecks,
						refundPrepaidKopecks: data.refundPrepaidKopecks,
						fiscalDocumentNumber: printResult.fiscalDocumentNumber ?? undefined,
						ofdVerificationUrl: printResult.ofdVerificationUrl?.trim() || undefined,
					},
				);
				validPaymentId = updatedPayment?.id ?? null;
				alreadyRefunded = updatedPayment?.alreadyRefunded ?? false;
				if (updatedPayment && !alreadyRefunded) {
					effectiveRefundKop = updatedPayment.effectiveRefundKop;
					const clamped = allocateClampedRefundTenders(
						data.refundCashKopecks,
						data.refundElectronicKopecks,
						updatedPayment.effectiveRefundKop,
					);
					cashBoxRefundCashKop = clamped.cashKop;
					cashBoxRefundElectronicKop = clamped.electronicKop;
					cashBoxRefundTotalKop = Number(updatedPayment.effectiveRefundKop);
				}
				const invoiceIdToReconcile =
					updatedPayment?.invoiceId ?? updatedPayment?.documentId;
				if (invoiceIdToReconcile && isValidUuid(invoiceIdToReconcile)) {
					await reconcileInvoiceBalanceInDb(tx, orgId, invoiceIdToReconcile);
				} else if (updatedPayment?.visitId && updatedPayment.isFullRefund) {
					await revertTreatmentItemsOnFullRefundTx(tx, orgId, {
						visitId: updatedPayment.visitId,
					});
				}
			}

			const basePayloadToStore: Record<string, unknown> = {
				...compiled,
				clientMutationId: effectiveMutationId,
				originalReceiptNumber: data.originalReceiptNumber ?? null,
				fnSerial: printResult.fnSerial,
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				receiptIssuedAt: printResult.receiptIssuedAt,
			};
			const offlinePatch = isOffline ? buildTransientOfflinePatch(basePayloadToStore, now) : null;
			const payloadToStore: Record<string, unknown> = offlinePatch
				? offlinePatch.payloadJson
				: { ...basePayloadToStore, offlineAttempts: 0, nextRetryAt: null };

			await tx
				.update(fiscalReceiptQueue)
				.set({
					paymentId: validPaymentId,
					status: printResult.status,
					payloadJson: payloadToStore,
					lastError: isOffline ? printResult.errorMessage || "Касса оффлайн при возврате" : null,
					retryCount: 0,
					printedAt: isOffline ? null : now,
					updatedAt: now,
				})
				.where(
					and(
						eq(fiscalReceiptQueue.id, queueRow.id),
						eq(fiscalReceiptQueue.organizationId, orgId),
					),
				);

			if (!alreadyRefunded) {
				await applyCashBoxFiscalRefund(
					tx,
					orgId,
					{
						...data,
						refundCashKopecks: cashBoxRefundCashKop,
						refundElectronicKopecks: cashBoxRefundElectronicKop,
						totalRefundKopecks: cashBoxRefundTotalKop,
						...(preflight.originalPaymentMethod
							? { refundMethod: preflight.originalPaymentMethod }
							: {}),
					},
					printResult,
				);
			}

			return { alreadyRefunded, effectiveRefundKop };
		});
	} catch (err) {
		if (err instanceof InsufficientCashBoxBalanceError) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.update(fiscalReceiptQueue)
					.set({
						status: "failed",
						lastError: err.message,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(fiscalReceiptQueue.id, queueRow.id),
							eq(fiscalReceiptQueue.organizationId, orgId),
						),
					);
			});
			return reply.status(err.statusCode).send({
				error: err.code,
				message: err.message,
			});
		}
		// Persist physical KKT FD/FP in an isolated micro-commit so retry never prints a duplicate 54-FZ return receipt.
		const hasFiscalDoc = Boolean(printResult.fiscalDocumentNumber && printResult.fiscalSign);
		let microCommitSucceeded = false;
		if (hasFiscalDoc || isOffline) {
			try {
				await withTenantWriteCtx(orgId, async (tx) => {
					const fallbackBase: Record<string, unknown> = {
						...compiled,
						clientMutationId: effectiveMutationId,
						originalReceiptNumber: data.originalReceiptNumber ?? null,
						fnSerial: printResult.fnSerial,
						fiscalDocumentNumber: printResult.fiscalDocumentNumber,
						fiscalSign: printResult.fiscalSign,
						ofdVerificationUrl: printResult.ofdVerificationUrl,
						receiptIssuedAt: printResult.receiptIssuedAt,
						needsLedgerReconciliation: true,
					};
					const fallbackOffline = isOffline ? buildTransientOfflinePatch(fallbackBase, now) : null;
					await tx
						.update(fiscalReceiptQueue)
						.set({
							status: hasFiscalDoc ? "printed" : "hardware_offline",
							payloadJson: fallbackOffline ? fallbackOffline.payloadJson : fallbackBase,
							lastError: err instanceof Error ? err.message : String(err),
							retryCount: isOffline ? 0 : 1,
							printedAt: hasFiscalDoc ? now : null,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, queueRow.id),
								eq(fiscalReceiptQueue.organizationId, orgId),
							),
						);
				});
				microCommitSucceeded = true;
			} catch (persistErr: unknown) {
				request.log.error(
					{ err: persistErr, orgId, queueId: queueRow.id, originalErr: err },
					"Failed to micro-commit fiscal refund receipt metadata after Phase 3 error",
				);
			}
		}
		if (hasFiscalDoc) {
			const fiscalWarning = microCommitSucceeded
				? "Возвратный чек уже пробит на кассе, но обновление учёта требует сверки. Не пробивайте чек повторно — проверьте остаток кассы и статус оплаты."
				: "Возвратный чек уже пробит на кассе, но данные чека и учёт не сохранились. Не пробивайте чек повторно — сверьте операцию вручную по номеру чека.";
			request.log.error(
				{
					err,
					orgId,
					queueId: queueRow.id,
					fiscalDocumentNumber: printResult.fiscalDocumentNumber,
					fiscalSign: printResult.fiscalSign,
					microCommitSucceeded,
				},
				"Fiscal refund receipt printed on KKT, but Phase 3 ledger update failed; returning 200 with needsLedgerReconciliation",
			);
			return reply.status(200).send({
				success: true,
				replayed: false,
				alreadyRefunded: false,
				refundQueueId: queueRow.id,
				status: "completed",
				originalReceiptNumber: data.originalReceiptNumber,
				fnSerial: printResult.fnSerial,
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				totalRefundRub: kopecksToNumericString(data.totalRefundKopecks),
				needsLedgerReconciliation: true,
				fiscalWarning,
			});
		}
		throw err;
	}

	return reply.status(200).send({
		success: true,
		replayed: phase3Result.alreadyRefunded,
		alreadyRefunded: phase3Result.alreadyRefunded,
		refundQueueId: queueRow.id,
		status: phase3Result.alreadyRefunded
			? "already_refunded"
			: isOffline
				? "hardware_offline"
				: "completed",
		originalReceiptNumber: data.originalReceiptNumber,
		fnSerial: printResult.fnSerial,
		fiscalDocumentNumber: printResult.fiscalDocumentNumber,
		fiscalSign: printResult.fiscalSign,
		ofdVerificationUrl: printResult.ofdVerificationUrl,
		totalRefundRub: kopecksToNumericString(phase3Result.effectiveRefundKop),
	});
}
