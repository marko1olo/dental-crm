import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { fiscalReceiptQueue, patients, payments, sberbankTransactions } from "../../../db/schema.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import { requireResolvedOrganizationId } from "../../../security/tenantContext.js";
import { createSbpBankAdapter } from "../../../services/sbp/sbpBankAdapters.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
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
	const absFallbackKop = rawFallbackKop < 0n ? -rawFallbackKop : rawFallbackKop;
	const refundAmountKopecks =
		parsed.data.refundAmountKopecks ?? Number(absFallbackKop);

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

	const refundOutcome = await withTenantWriteCtx(orgId, async (tx) => {
		// P1-4 (S03): re-lock the payment inside the mutation TX — the pre-read
		// snapshot must never be trusted for a money mutation.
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

		// (1) Refunds are only allowed for settled payments — a pending/failed
		// payment must never be marked "refunded".
		if (lockedPay && lockedPay.status !== "paid") {
			return {
				error: {
					statusCode: 409 as const,
					code: "PaymentNotRefundable",
					message: `Платёж находится в статусе '${lockedPay.status}' — возврат возможен только для оплаченного платежа.`,
				},
			};
		}

		const paymentTotalKop =
			lockedPay?.amountKopecks !== null && lockedPay?.amountKopecks !== undefined && lockedPay.amountKopecks > 0n
				? lockedPay.amountKopecks
				: (lookup.sberTx?.amountKopecks ?? 0n);
		const requestedRefundKop = BigInt(refundAmountKopecks);

		// (1b) Over-refund guard: cumulative prior refund rows (negative payments
		// linked via parentPaymentId) plus this request must never exceed the total.
		let alreadyRefundedKop = 0n;
		if (lockedPay) {
			const [refundedRow] = await tx
				.select({ total: sql<string>`coalesce(sum(${payments.amountKopecks}), '0')` })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.parentPaymentId, lockedPay.id),
					),
				);
			const rawTotal = refundedRow?.total ? BigInt(refundedRow.total) : 0n;
			alreadyRefundedKop = rawTotal < 0n ? -rawTotal : rawTotal;
		}
		if (paymentTotalKop > 0n && alreadyRefundedKop + requestedRefundKop > paymentTotalKop) {
			return {
				error: {
					statusCode: 409 as const,
					code: "RefundExceedsPayment",
					message: `Сумма возврата превышает доступный остаток: платёж ${paymentTotalKop.toString()} коп., уже возвращено ${alreadyRefundedKop.toString()} коп.`,
				},
			};
		}
		const isFullRefund = paymentTotalKop > 0n && alreadyRefundedKop + requestedRefundKop >= paymentTotalKop;

		if (lookup.sberTx && isFullRefund) {
			await tx
				.update(sberbankTransactions)
				.set({
					status: "REFUNDED",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sberbankTransactions.id, lookup.sberTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
		}

		const resolvedRefundInvoiceId =
			lookup.sberTx?.invoiceId ??
			lockedPay?.invoiceId ??
			lockedPay?.documentId ??
			null;

		if (lockedPay) {
			// Full refund closes the payment; a partial refund keeps it "paid"
			// and is tracked through the negative refund row + ledger below.
			if (isFullRefund) {
				await tx
					.update(payments)
					.set({
						status: "refunded",
						fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
						updatedAt: new Date(),
					})
					.where(and(eq(payments.id, lockedPay.id), eq(payments.organizationId, orgId)));
			}

			// (2) Parity with the webhook path: cashless ledger refund + 54-FZ
			// return receipt. The manual route must never be a second door with a
			// different ledger.
			const ledgerRefund = await applyAcquiringCashboxLedgerInTx(tx, {
				organizationId: orgId,
				direction: "refund",
				amountKopecks: requestedRefundKop,
				paymentMethod: "online",
				patientId: lockedPay.patientId,
				paymentId: lockedPay.id,
				invoiceId: resolvedRefundInvoiceId,
				reasonText: `Ручной возврат оплаты через СБП QR (${operationId})${parsed.data.reason ? `: ${parsed.data.reason}` : ""}`,
				sourceTag: `sbp-manual-refund:${lockedPay.id}:${idempotencyKey}`,
			});

			// Negative refund payment row (canonical partial-refund tracking).
			await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: lockedPay.patientId,
					visitId: lockedPay.visitId,
					documentId: lockedPay.documentId,
					invoiceId: lockedPay.invoiceId,
					parentPaymentId: lockedPay.id,
					method: "online",
					status: "paid",
					amountKopecks: -requestedRefundKop,
					paidAt: new Date(),
					clientMutationId: `${lockedPay.clientMutationId ?? `sbp:${operationId}`}:refund:${idempotencyKey}`,
					note: `Ручной возврат СБП (${operationId})${parsed.data.reason ? `: ${parsed.data.reason}` : ""}`,
				})
				.onConflictDoNothing({ target: [payments.organizationId, payments.clientMutationId] });

			if (ledgerRefund || requestedRefundKop > 0n) {
				const [refundPatient] = await tx
					.select({ phone: patients.phone, email: patients.email })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, orgId),
							eq(patients.id, lockedPay.patientId),
						),
					)
					.limit(1);
				const resolvedContact =
					refundPatient?.phone?.trim() || refundPatient?.email?.trim() || null;

				// S04 P1-1: taxation from the clinic tax profile, never a hardcoded usn_income.
				const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId);
				const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);
				const ffdRefundPayload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: lockedPay.patientId,
					visitId: lockedPay.visitId ?? lookup.sberTx?.visitId ?? undefined,
					invoiceId: resolvedRefundInvoiceId ?? undefined,
					clientMutationId: `${lockedPay.clientMutationId ?? lockedPay.id}:return:${idempotencyKey}`,
					operationType: "income_return",
					taxationSystem: taxation.taxationSystem,
					cashierFullName,
					customerContact: resolvedContact,
					sbpKopecks: Number(requestedRefundKop),
					totalKopecks: Number(requestedRefundKop),
					items: [
						{
							name: "Возврат оплаты через СБП QR",
							priceKopecks: Number(requestedRefundKop),
							quantity: 1,
							amountKopecks: Number(requestedRefundKop),
							subject: "service",
							method: "full_payment",
							vatRate: taxation.vatRate,
							measure: "piece",
						},
					],
				});
				await tx.insert(fiscalReceiptQueue).values({
					organizationId: orgId,
					paymentId: lockedPay.id,
					visitId: lockedPay.visitId ?? lookup.sberTx?.visitId ?? null,
					receiptType: "income_return",
					status: "pending_print",
					payloadJson: {
						...ffdRefundPayload,
						clientMutationId: `${lockedPay.clientMutationId ?? lockedPay.id}:return:${idempotencyKey}`,
						originalPaymentId: lockedPay.id,
						invoiceId: resolvedRefundInvoiceId,
					},
					retryCount: 0,
				});
			}
		}

		const invoiceIdToReconcile = resolvedRefundInvoiceId;
		const visitIdToReconcile = lockedPay?.visitId ?? lookup.sberTx?.visitId ?? null;
		await reconcileAcquiringRefundInDb(tx, orgId, {
			invoiceId: invoiceIdToReconcile,
			visitId: visitIdToReconcile,
		});

		if (isFullRefund) {
			const resolvedOrderIds = [operationId];
			if (lookup.sberTx?.orderId) resolvedOrderIds.push(lookup.sberTx.orderId);
			if (lookup.sberTx?.id) resolvedOrderIds.push(lookup.sberTx.id);
			if (lockedPay?.clientMutationId) {
				const mutId = lockedPay.clientMutationId.trim();
				resolvedOrderIds.push(mutId.startsWith("sbp:") ? mutId.slice(4) : mutId);
			}
			await resolveDuplicatePaymentAlertInTx(tx, {
				organizationId: orgId,
				invoiceId: resolvedRefundInvoiceId,
				orderIds: resolvedOrderIds,
				resolutionNote: `Полный возврат СБП проведён — задача закрыта (${operationId})`,
			});
		}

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
