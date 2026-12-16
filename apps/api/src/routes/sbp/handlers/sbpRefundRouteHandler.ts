import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import { fiscalReceiptQueue, payments, sberbankTransactions } from "../../../db/schema.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { createSbpBankAdapter } from "../../../services/sbp/sbpBankAdapters.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import {
	resolveAcquiringFiscalTaxationInTx,
	resolvePatientFiscalContactInTx,
} from "../../sberbankRoutes/fiscalTaxation.js";
import { reconcileAcquiringRefundInDb } from "../../sberbankRoutes/sberbankUtils.js";

const sbpRefundBodySchema = z
	.object({
		provider: z.enum(["tbank", "sber", "tochka"]).optional(),
		baseUrl: z.string().url().optional(),
		refundAmountKopecks: z.number().int().positive().optional(),
		reason: z.string().max(240).optional(),
		originalTrxId: z.string().max(128).optional(),
	})
	.strict();

export interface SbpRefundRejection {
	readonly statusCode: 409;
	readonly code: "PaymentNotRefundable" | "RefundExceedsPayment";
	readonly message: string;
}

function absKop(value: bigint): bigint {
	return value < 0n ? -value : value;
}

/**
 * P0-1 (S19): Refunds are only allowed for settled money. A CRM payment must be
 * "paid"; an sberbank_transactions-only operation must be "success". The check
 * is pure so the red→green regression test can drive it without a database.
 */
export function classifySbpRefundRejection(input: {
	readonly hasPaymentRow: boolean;
	readonly paymentStatus?: string | null | undefined;
	readonly sberTxStatus?: string | null | undefined;
}): SbpRefundRejection | null {
	const payStatus = input.paymentStatus?.trim();
	if (input.hasPaymentRow) {
		if (payStatus !== "paid") {
			return {
				statusCode: 409,
				code: "PaymentNotRefundable",
				message: `Платёж находится в статусе '${payStatus ?? "unknown"}' — возврат возможен только для оплаченного платежа.`,
			};
		}
		return null;
	}
	const txStatus = input.sberTxStatus?.trim().toLowerCase();
	if (txStatus !== "success") {
		return {
			statusCode: 409,
			code: "PaymentNotRefundable",
			message: `Банковская операция находится в статусе '${txStatus ?? "unknown"}' — возврат возможен только для успешно оплаченной операции.`,
		};
	}
	return null;
}

/**
 * P0-1 (S19): over-refund guard — cumulative prior refunds plus this request
 * must never exceed the payment total. Pure, so the cap can be evaluated both
 * pre-flight (BEFORE the money leave for the bank) and again inside the
 * mutation transaction.
 */
export function checkCumulativeRefundCap(input: {
	readonly paymentTotalKop: bigint;
	readonly alreadyRefundedKop: bigint;
	readonly requestedRefundKop: bigint;
}): SbpRefundRejection | null {
	if (
		input.paymentTotalKop > 0n &&
		input.alreadyRefundedKop + input.requestedRefundKop > input.paymentTotalKop
	) {
		return {
			statusCode: 409,
			code: "RefundExceedsPayment",
			message: `Сумма возврата превышает доступный остаток: платёж ${input.paymentTotalKop.toString()} коп., уже возвращено ${input.alreadyRefundedKop.toString()} коп.`,
		};
	}
	return null;
}

export interface SbpRefundPreflight {
	readonly error: SbpRefundRejection | null;
	readonly paymentTotalKop: bigint;
	readonly requestedRefundKop: bigint;
	readonly alreadyRefundedKop: bigint;
}

/**
 * Shared validation (status + cumulative cap) used by the pre-flight phase
 * (before the bank HTTP call) and re-run inside the mutation transaction.
 */
export async function validateSbpRefundInTx(
	tx: TenantDb,
	organizationId: string,
	input: {
		readonly operationId: string;
		readonly lockedPay: typeof payments.$inferSelect | undefined;
		readonly sberTx: typeof sberbankTransactions.$inferSelect | null | undefined;
		readonly requestedRefundKop: bigint;
	},
): Promise<SbpRefundPreflight> {
	const statusRejection = classifySbpRefundRejection({
		hasPaymentRow: Boolean(input.lockedPay),
		paymentStatus: input.lockedPay?.status,
		sberTxStatus: input.sberTx?.status,
	});
	if (statusRejection) {
		return { error: statusRejection, paymentTotalKop: 0n, requestedRefundKop: 0n, alreadyRefundedKop: 0n };
	}

	const paymentTotalKop =
		input.lockedPay?.amountKopecks !== null &&
		input.lockedPay?.amountKopecks !== undefined &&
		input.lockedPay.amountKopecks > 0n
			? input.lockedPay.amountKopecks
			: (input.sberTx?.amountKopecks ?? 0n);

	// Cumulative prior refunds: negative payments linked via parentPaymentId
	// (CRM-payment path) or via the shared `sbp:<operationId>:refund:` mutation
	// id family (sberTx-only path, which has no parent row).
	const parentFilter = input.lockedPay
		? eq(payments.parentPaymentId, input.lockedPay.id)
		: undefined;
	const mutationFamilyFilter = sql`${payments.clientMutationId} like ${`sbp:${input.operationId}:refund:%`}`;
	const [refundedRow] = await tx
		.select({ total: sql<string>`coalesce(sum(${payments.amountKopecks}), '0')` })
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				parentFilter ? or(parentFilter, mutationFamilyFilter) : mutationFamilyFilter,
			),
		);
	const alreadyRefundedKop = absKop(
		refundedRow?.total ? BigInt(refundedRow.total) : 0n,
	);

	const capRejection = checkCumulativeRefundCap({
		paymentTotalKop,
		alreadyRefundedKop,
		requestedRefundKop: input.requestedRefundKop,
	});
	if (capRejection) {
		return { error: capRejection, paymentTotalKop, requestedRefundKop: input.requestedRefundKop, alreadyRefundedKop };
	}

	return { error: null, paymentTotalKop, requestedRefundKop: input.requestedRefundKop, alreadyRefundedKop };
}

/**
 * P0-1 (S19): records the full refund footprint — negative payment row,
 * cashless/SBP ledger movement, 54-FZ return receipt, and sberbank transaction
 * status — for BOTH the CRM-payment path and the sberbank_transactions-only
 * path. Previously the sberTx-only path answered 200 while silently recording
 * nothing.
 */
async function recordSbpRefundInTx(
	tx: TenantDb,
	organizationId: string,
	input: {
		readonly operationId: string;
		readonly idempotencyKey: string;
		readonly requestedRefundKop: bigint;
		readonly isFullRefund: boolean;
		readonly reasonText: string;
		readonly lockedPay: typeof payments.$inferSelect | undefined;
		readonly sberTx: typeof sberbankTransactions.$inferSelect | null | undefined;
	},
): Promise<void> {
	const patientId = input.lockedPay?.patientId ?? input.sberTx?.patientId;
	if (!patientId) {
		throw new Error("SBP refund requires a patient id from the payment or bank transaction.");
	}
	// sberbank_transactions id columns are text while payments columns are uuid —
	// only carry values that are genuine UUIDs into the payment row.
	const uuidOrNull = (raw: string | null | undefined): string | null =>
		raw && isValidUuid(raw) ? raw : null;
	const visitId = input.lockedPay?.visitId ?? uuidOrNull(input.sberTx?.visitId);
	const documentId = input.lockedPay?.documentId ?? uuidOrNull(input.sberTx?.documentId);
	const invoiceId = input.lockedPay?.invoiceId ?? uuidOrNull(input.sberTx?.invoiceId);
	const baseMutationId = input.lockedPay?.clientMutationId ?? `sbp:${input.operationId}`;
	const refundMutationId = `${baseMutationId}:refund:${input.idempotencyKey}`;

	if (input.sberTx && input.isFullRefund) {
		await tx
			.update(sberbankTransactions)
			.set({
				status: "REFUNDED",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(sberbankTransactions.id, input.sberTx.id),
					eq(sberbankTransactions.organizationId, organizationId),
				),
			);
	}

	if (input.lockedPay && input.isFullRefund) {
		await tx
			.update(payments)
			.set({ status: "refunded", updatedAt: new Date() })
			.where(and(eq(payments.id, input.lockedPay.id), eq(payments.organizationId, organizationId)));
	}

	// Negative refund payment row (canonical partial-refund tracking).
	const [insertedRefund] = await tx
		.insert(payments)
		.values({
			organizationId,
			patientId,
			visitId,
			documentId,
			invoiceId,
			parentPaymentId: input.lockedPay?.id ?? null,
			method: "online",
			status: "paid",
			amountKopecks: -input.requestedRefundKop,
			paidAt: new Date(),
			clientMutationId: refundMutationId,
			note: `Ручной возврат СБП (${input.operationId})${input.reasonText ? `: ${input.reasonText}` : ""}`,
		})
		.onConflictDoNothing({ target: [payments.organizationId, payments.clientMutationId] })
		.returning({ id: payments.id });

	const ledgerRefund = await applyAcquiringCashboxLedgerInTx(tx, {
		organizationId,
		direction: "refund",
		amountKopecks: input.requestedRefundKop,
		paymentMethod: "online",
		patientId,
		paymentId: insertedRefund?.id ?? null,
		invoiceId: invoiceId ?? null,
		reasonText: `Ручной возврат оплаты через СБП QR (${input.operationId})${input.reasonText ? `: ${input.reasonText}` : ""}`,
		sourceTag: `sbp-manual-refund:${input.lockedPay?.id ?? input.operationId}:${input.idempotencyKey}`,
	});

	if (ledgerRefund || input.requestedRefundKop > 0n) {
		const resolvedContact = await resolvePatientFiscalContactInTx(tx, organizationId, patientId);

		// S04 P1-1: taxation from the clinic tax profile, never a hardcoded usn_income.
		const taxation = await resolveAcquiringFiscalTaxationInTx(tx, organizationId);
		const ffdRefundPayload = FiscalReceiptFactory.buildFfd12Receipt({
			patientId,
			visitId: visitId ?? undefined,
			invoiceId: invoiceId ?? undefined,
			clientMutationId: `${baseMutationId}:return:${input.idempotencyKey}`,
			operationType: "income_return",
			taxationSystem: taxation.taxationSystem,
			cashierFullName: null,
			customerContact: resolvedContact,
			sbpKopecks: Number(input.requestedRefundKop),
			totalKopecks: Number(input.requestedRefundKop),
			items: [
				{
					name: "Возврат оплаты через СБП QR",
					priceKopecks: Number(input.requestedRefundKop),
					quantity: 1,
					amountKopecks: Number(input.requestedRefundKop),
					subject: "service",
					method: "full_payment",
					vatRate: taxation.vatRate,
					measure: "piece",
				},
			],
		});
		await tx.insert(fiscalReceiptQueue).values({
			organizationId,
			paymentId: input.lockedPay?.id ?? insertedRefund?.id ?? null,
			visitId,
			receiptType: "income_return",
			status: "pending_print",
			payloadJson: {
				...ffdRefundPayload,
				clientMutationId: `${baseMutationId}:return:${input.idempotencyKey}`,
				originalPaymentId: input.lockedPay?.id ?? null,
				invoiceId: invoiceId ?? documentId ?? null,
			},
			retryCount: 0,
		});
	}

	const invoiceIdToReconcile = input.sberTx?.invoiceId || input.lockedPay?.documentId || null;
	const visitIdToReconcile = input.lockedPay?.visitId ?? input.sberTx?.visitId ?? null;
	await reconcileAcquiringRefundInDb(tx, organizationId, {
		invoiceId: invoiceIdToReconcile,
		visitId: visitIdToReconcile,
	});
}

export async function handleRefundSbpQr(
	request: FastifyRequest<{ Params: { id: string } }>,
	reply: FastifyReply,
): Promise<void> {
	const orgId = await requireResolvedOrganizationId(
		request,
		reply,
		"refund SBP payment",
	);
	if (reply.sent || !orgId) return;

	const idempotencyKey = extractIdempotencyKey(request);
	if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message: "Для возврата СБП обязателен заголовок Idempotency-Key (UUID).",
		});
	}

	const operationId = request.params?.id?.trim();
	if (!operationId) {
		return reply.code(400).send({
			error: "MissingOperationId",
			message: "Идентификатор операции СБП не указан.",
		});
	}

	const parsed = sbpRefundBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры возврата СБП.",
			issues: parsed.error.issues,
		});
	}

	const lookup = await withTenantReadCtx(orgId, async (tx) => {
		const [pay] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					or(
						eq(payments.clientMutationId, `sbp:${operationId}`),
						eq(payments.clientMutationId, operationId),
					),
				),
			)
			.limit(1);
		const [sberTx] = await tx
			.select()
			.from(sberbankTransactions)
			.where(
				and(
					eq(sberbankTransactions.organizationId, orgId),
					eq(sberbankTransactions.orderId, operationId),
				),
			)
			.limit(1);
		return { pay: pay ?? null, sberTx: sberTx ?? null };
	});

	if (!lookup.pay && !lookup.sberTx) {
		return reply.code(404).send({
			error: "PaymentNotFound",
			message: `Операция СБП '${operationId}' не найдена.`,
		});
	}

	const rawFallbackKop = BigInt(lookup.pay?.amountKopecks ?? lookup.sberTx?.amountKopecks ?? 0n);
	const absFallbackKop = absKop(rawFallbackKop);
	const refundAmountKopecks =
		parsed.data.refundAmountKopecks ?? Number(absFallbackKop);
	const requestedRefundKop = BigInt(refundAmountKopecks);

	// P0-1 (S19): pre-flight validation BEFORE any bank call — a rejected
	// refund must never have already moved money at the bank.
	const preflight = await withTenantWriteCtx(orgId, async (tx) => {
		let lockedPay: typeof payments.$inferSelect | undefined;
		if (lookup.pay) {
			const [locked] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.id, lookup.pay.id), eq(payments.organizationId, orgId)))
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);
			lockedPay = locked;
		}
		return validateSbpRefundInTx(tx, orgId, {
			operationId,
			lockedPay,
			sberTx: lookup.sberTx,
			requestedRefundKop,
		});
	});

	if (preflight.error) {
		return reply.code(preflight.error.statusCode).send({
			success: false,
			error: preflight.error.code,
			message: preflight.error.message,
		});
	}

	let providerResult: {
		provider: string;
		refundId: string;
		status: string;
		refundAmountKopecks: number;
		message: string;
	} = {
		provider: parsed.data.provider ?? "stub_manual",
		refundId: idempotencyKey,
		status: "completed",
		refundAmountKopecks,
		message: "Возврат СБП проведён",
	};

	const bankEndpoint = parsed.data.baseUrl || process.env.SBP_BANK_BASE_URL;
	if (parsed.data.provider && bankEndpoint) {
		const adapter = createSbpBankAdapter({
			provider: parsed.data.provider,
			baseUrl: bankEndpoint,
			terminalKey: process.env.TBANK_TERMINAL_KEY,
			secretPassword: process.env.TBANK_TERMINAL_PASSWORD,
			bearerToken: process.env.SBP_API_TOKEN,
		});
		// Bank HTTP strictly OUTSIDE any PG transaction (TX-split pattern).
		providerResult = await adapter.createRefund({
			organizationId: orgId,
			qrcId: operationId,
			providerOrderId: operationId,
			originalTrxId: parsed.data.originalTrxId || operationId,
			refundAmountKopecks,
			reason: parsed.data.reason,
			idempotencyKey,
		});
	}

	// Mutation transaction: re-lock and re-validate both guards before writing —
	// the pre-flight snapshot is never trusted for a money mutation.
	const refundOutcome = await withTenantWriteCtx(orgId, async (tx) => {
		let lockedPay: typeof payments.$inferSelect | undefined;
		if (lookup.pay) {
			const [locked] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.id, lookup.pay.id), eq(payments.organizationId, orgId)))
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);
			lockedPay = locked;
		}

		const revalidated = await validateSbpRefundInTx(tx, orgId, {
			operationId,
			lockedPay,
			sberTx: lookup.sberTx,
			requestedRefundKop,
		});
		if (revalidated.error) {
			return { error: revalidated.error };
		}

		const isFullRefund =
			revalidated.paymentTotalKop > 0n &&
			revalidated.alreadyRefundedKop + requestedRefundKop >= revalidated.paymentTotalKop;

		await recordSbpRefundInTx(tx, orgId, {
			operationId,
			idempotencyKey,
			requestedRefundKop,
			isFullRefund,
			reasonText: parsed.data.reason ?? "",
			lockedPay,
			sberTx: lookup.sberTx,
		});

		return { error: null };
	});

	if (refundOutcome.error) {
		return reply.code(refundOutcome.error.statusCode).send({
			success: false,
			error: refundOutcome.error.code,
			message: refundOutcome.error.message,
		});
	}

	return reply.code(200).send({
		success: true,
		operationId,
		...providerResult,
	});
}
