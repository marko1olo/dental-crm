/**
 * receiptSbpStatusHandlers.ts — SBP Dynamic QR Status & Manual Confirmation Handler.
 */

import { formatShortEntityCode, kopecksToRub } from "@dental/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	requireClinicalMutationContext,
	requireClinicalReadContext,
} from "../../../security/tenantContext.js";
import {
	type TenantDb,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../../db/rls.js";
import {
	fiscalReceiptQueue,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	users,
} from "../../../db/schema.js";
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
} from "../../../services/finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { isTrainingSandboxRecordInTx } from "../../../services/finance/trainingSandboxIsolation.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { reconcileInvoiceBalanceInDb } from "../../payments/sberWebhook/paymentStateTransition.js";
import { sbpStatusInputSchema } from "./types.js";

async function resolvePatientContactInTx(
	tx: TenantDb,
	orgId: string,
	patientId: string,
): Promise<string | null> {
	const [p] = await tx
		.select({ phone: patients.phone, email: patients.email })
		.from(patients)
		.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
		.limit(1);
	const phone = p?.phone?.trim();
	if (phone) return phone;
	const email = p?.email?.trim();
	return email || null;
}

async function settleManualSbpPaymentInTx(params: {
	tx: TenantDb;
	orgId: string;
	patientId: string;
	visitId: string | null;
	invoiceId: string | null;
	amountKopecks: number;
	clientMutationId: string | undefined;
	sourceTag: string;
	note: string;
	actorCashierName?: string | undefined;
	now: Date;
}): Promise<{
	paymentId: string | null;
	fiscalReceiptId: string | null;
	isPaid: boolean;
	paidAtIso: string | null;
}> {
	const {
		tx,
		orgId,
		patientId,
		visitId,
		invoiceId,
		amountKopecks,
		clientMutationId,
		sourceTag,
		note,
		actorCashierName,
		now,
	} = params;

	const [insertedPay] = await tx
		.insert(payments)
		.values({
			organizationId: orgId,
			patientId,
			visitId,
			documentId: invoiceId,
			invoiceId: invoiceId ?? null,
			amountKopecks: BigInt(amountKopecks),
			method: "online",
			status: "paid",
			clientMutationId: clientMutationId ?? null,
			paidAt: now,
			note,
		})
		.onConflictDoNothing({
			target: [payments.organizationId, payments.clientMutationId],
		})
		.returning({ id: payments.id });

	if (!insertedPay) {
		if (clientMutationId) {
			const [existingPay] = await tx
				.select({
					id: payments.id,
					status: payments.status,
					paidAt: payments.paidAt,
					createdAt: payments.createdAt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.clientMutationId, clientMutationId),
					),
				)
				.limit(1);
			if (existingPay) {
				if (existingPay.status === "paid" && invoiceId && isValidUuid(invoiceId)) {
					await reconcileInvoiceBalanceInDb(tx, orgId, invoiceId);
				}
				return {
					paymentId: existingPay.id,
					fiscalReceiptId: null,
					isPaid: existingPay.status === "paid",
					paidAtIso:
						existingPay.status === "paid"
							? (existingPay.paidAt || existingPay.createdAt).toISOString()
							: null,
				};
			}
		}
		return {
			paymentId: null,
			fiscalReceiptId: null,
			isPaid: false,
			paidAtIso: null,
		};
	}

	await applyAcquiringCashboxLedgerInTx(tx, {
		organizationId: orgId,
		direction: "income",
		amountKopecks,
		paymentMethod: "online",
		patientId,
		paymentId: insertedPay.id,
		invoiceId,
		reasonText: note,
		sourceTag,
	});

	if (invoiceId && isValidUuid(invoiceId)) {
		await reconcileInvoiceBalanceInDb(tx, orgId, invoiceId);
	}

	const customerContact = await resolvePatientContactInTx(tx, orgId, patientId);
	const itemName = invoiceId
		? `Оплата медицинских услуг по СБП (счёт ${formatShortEntityCode(invoiceId, 8)})`
		: "Оплата медицинских услуг по СБП";
	// S04 P1-1: taxation from the clinic tax profile — never a hardcoded usn_income/vat_none.
	const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId);
	const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId, actorCashierName ?? "");
	const sbpFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId,
		operationType: "income",
		taxationSystem: taxation.taxationSystem,
		cashierFullName,
		customerContact,
		totalKopecks: amountKopecks,
		cashKopecks: 0,
		electronicCardKopecks: 0,
		sbpKopecks: amountKopecks,
		prepaidKopecks: 0,
		items: [
			{
				name: itemName,
				priceKopecks: amountKopecks,
				quantity: 1,
				amountKopecks,
				subject: "service",
				method: "full_payment",
				vatRate: taxation.vatRate,
				measure: "piece",
			},
		],
	});

	const [queuedReceipt] = await tx
		.insert(fiscalReceiptQueue)
		.values({
			organizationId: orgId,
			paymentId: insertedPay.id,
			visitId,
			receiptType: "income",
			status: "pending_print",
			payloadJson: {
				...sbpFfdPayload,
				method: "online",
				patientId,
				...(invoiceId ? { invoiceId } : {}),
				...(clientMutationId ? { clientMutationId } : {}),
			},
			retryCount: 0,
		})
		.returning({ id: fiscalReceiptQueue.id });

	return {
		paymentId: insertedPay.id,
		fiscalReceiptId: queuedReceipt?.id ?? null,
		isPaid: true,
		paidAtIso: now.toISOString(),
	};
}

/**
 * GET /api/fiscal/sbp-status & POST /api/fiscal/sbp-status (also /api/payments/status)
 * Fast status verification for SBP dynamic QR payments & Tag 1081.
 */
export async function handleSbpStatus(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<void> {
	const parsedQuery = sbpStatusInputSchema.safeParse(request.query || {});
	const parsedBody = sbpStatusInputSchema.safeParse(request.body || {});
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные query-параметры статуса оплаты СБП.",
			details: parsedQuery.error.issues,
		});
	}
	if (!parsedBody.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры тела запроса статуса оплаты СБП.",
			details: parsedBody.error.issues,
		});
	}
	const query = parsedQuery.data;
	const body = parsedBody.data;

	const orderId = (body.orderId || query.orderId)?.trim();
	const qrId = (body.qrId || query.qrId)?.trim();
	const invoiceId = (body.invoiceId || query.invoiceId)?.trim();
	const paymentId = (body.paymentId || query.paymentId)?.trim();
	const isConfirmManual =
		body.action === "confirm_manual" ||
		query.action === "confirm_manual" ||
		query.confirm === "true";

	if (request.method.toUpperCase() === "GET" && isConfirmManual) {
		return reply.code(405).send({
			error: "MethodNotAllowed",
			message: "Для подтверждения оплаты СБП используйте POST /api/fiscal/sbp-status.",
		});
	}

	const isMutation = request.method.toUpperCase() === "POST";

	const ctx = isMutation
		? await requireClinicalMutationContext(request, reply, "sbp status confirm")
		: await requireClinicalReadContext(request, reply, "sbp status query");
	if (!ctx) return;
	const orgId = ctx.organizationId;

	const rawMutationId =
		extractIdempotencyKey(request) ||
		body.clientMutationId ||
		query.clientMutationId;
	const clientMutationId = rawMutationId?.trim();
	const baseMutationId = clientMutationId?.includes("#")
		? clientMutationId.split("#")[0]
		: clientMutationId;

	if (isMutation) {
		if (!clientMutationId || !isValidUuid(baseMutationId || "")) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message:
					"Для подтверждения оплаты СБП требуется валидный UUID/UUIDv7 в заголовке Idempotency-Key.",
			});
		}
	}

	const runSbpStatus = async (tx: TenantDb) => {
		let actorCashierName = "";
		if (isConfirmManual && ctx.userId && isValidUuid(ctx.userId)) {
			const [actorRow] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.id, ctx.userId), eq(users.organizationId, orgId)))
				.limit(1);
			actorCashierName = actorRow?.fullName?.trim() ?? "";
		}
		if (isConfirmManual) {
			try {
				await assertAccountingPeriodOpen(tx, orgId, new Date());
			} catch (err: unknown) {
				if (err instanceof AccountingPeriodClosedError) {
					return reply.code(409).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		}

		let isPaid = false;
		let resolvedOrderId = orderId || qrId || invoiceId || null;
		let resolvedPaymentId: string | null = paymentId || null;
		let resolvedFiscalReceiptId: string | null = null;
		let amountKopecks: number | null = null;
		let paidAtIso: string | null = null;

		let isRefundedTarget = false;
		// 1. Check sberbankTransactions by orderId or qrId
		if (orderId || qrId || clientMutationId) {
			const txConds = [
				orderId ? eq(sberbankTransactions.orderId, orderId) : undefined,
				qrId ? eq(sberbankTransactions.orderId, qrId) : undefined,
				clientMutationId ? eq(sberbankTransactions.orderId, clientMutationId) : undefined,
			].filter((c): c is NonNullable<typeof c> => Boolean(c));

			const txQuery = tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, orgId), or(...txConds)))
				.limit(1);
			const txRows =
				txConds.length > 0
					? await (isConfirmManual ? txQuery.for("update") : txQuery)
					: [];

			const sbTx = txRows[0];
			if (sbTx) {
				resolvedOrderId = sbTx.orderId;
				amountKopecks = Number(sbTx.amountKopecks);
				const sbStatusLower = sbTx.status.toLowerCase();
				if (sbStatusLower === "refunded" || sbStatusLower === "reversed") {
					isRefundedTarget = true;
					if (isConfirmManual) {
						return reply.code(409).send({
							error: "SbpTransactionAlreadyRefunded",
							message: "Операция СБП уже возвращена и не может быть подтверждена повторно.",
						});
					}
				} else if (
					sbStatusLower === "success" ||
					sbStatusLower === "paid" ||
					sbStatusLower === "completed"
				) {
					isPaid = true;
					paidAtIso = (sbTx.updatedAt || sbTx.createdAt).toISOString();
				} else if (isConfirmManual) {
					if (await isTrainingSandboxRecordInTx(tx, orgId, { patientId: sbTx.patientId, visitId: sbTx.visitId, invoiceId: sbTx.invoiceId })) {
						return reply.code(403).send({
							error: "TrainingSandboxBlocked",
							message: "Учебные счета песочницы нельзя подтверждать как реальную оплату СБП.",
						});
					}
					// Only credit/reject when invoice is open and remaining balance > 0
					if (sbTx.invoiceId && isValidUuid(sbTx.invoiceId)) {
						const [sbInv] = await tx
							.select({ id: patientInvoices.id, status: patientInvoices.status })
							.from(patientInvoices)
							.where(
								and(
									eq(patientInvoices.organizationId, orgId),
									eq(patientInvoices.id, sbTx.invoiceId),
								),
							)
							.orderBy(asc(patientInvoices.id))
							.for("update")
							.limit(1);
						if (sbInv) {
							if (
								sbInv.status === "voided" ||
								sbInv.status === "cancelled" ||
								sbInv.status === "refunded" ||
								sbInv.status === "paid_warranty"
							) {
								return reply.code(409).send({
									error: "InvoiceNotPayable",
									message: `Счёт со статусом «${sbInv.status}» нельзя подтвердить как оплаченный по СБП.`,
								});
							}
							const sbInvBal = await reconcileInvoiceBalanceInDb(tx, orgId, sbInv.id);
							if (sbInvBal.remainingKopecks <= 0) {
								return reply.code(409).send({
									error: "InvoiceAlreadyPaid",
									message: "Этот счёт уже полностью оплачен.",
								});
							}
						}
					}
					const now = new Date();
					await tx
						.update(sberbankTransactions)
						.set({ status: "success", updatedAt: now })
						.where(
							and(
								eq(sberbankTransactions.id, sbTx.id),
								eq(sberbankTransactions.organizationId, orgId),
							),
						);

					const sbAmountKop = requireSafeKopecksNumber(
						sbTx.amountKopecks,
						"receiptSbpStatus.sbTx.amountKopecks",
					);
					const settlement = await settleManualSbpPaymentInTx({
						tx,
						orgId,
						patientId: sbTx.patientId,
						visitId: sbTx.visitId ?? null,
						invoiceId:
							sbTx.invoiceId && isValidUuid(sbTx.invoiceId)
								? sbTx.invoiceId
								: null,
						amountKopecks: sbAmountKop,
						clientMutationId,
						sourceTag: clientMutationId || `sbp:${sbTx.orderId}`,
						note: sbTx.invoiceId
							? `Ручное подтверждение оплаты СБП по счёту ${sbTx.invoiceId} (${sbTx.orderId})`
							: `Ручное подтверждение оплаты СБП (${sbTx.orderId})`,
						actorCashierName,
						now,
					});
					if (settlement.paymentId) {
						resolvedPaymentId = settlement.paymentId;
					}
					if (settlement.fiscalReceiptId) {
						resolvedFiscalReceiptId = settlement.fiscalReceiptId;
					}
					isPaid = settlement.isPaid;
					paidAtIso = settlement.paidAtIso;
				}
			}
		}

		// 2. Check payments table using exact mutation keys (never loose substring strpos(note, orderId))
		if (!isPaid && (paymentId || orderId || clientMutationId)) {
			const isUuid = Boolean(paymentId && isValidUuid(paymentId));
			const paymentConds = [
				isUuid && paymentId ? eq(payments.id, paymentId) : undefined,
				clientMutationId ? eq(payments.clientMutationId, clientMutationId) : undefined,
				orderId ? eq(payments.clientMutationId, `sbp:${orderId}`) : undefined,
				orderId ? eq(payments.clientMutationId, orderId) : undefined,
				orderId ? sql`strpos(coalesce(${payments.note}, ''), ${`(${orderId})`}) > 0` : undefined,
			].filter((c): c is NonNullable<typeof c> => Boolean(c));

			const paymentRows =
				paymentConds.length > 0
					? await tx
							.select()
							.from(payments)
							.where(and(eq(payments.organizationId, orgId), or(...paymentConds)))
							.limit(1)
					: [];

			const p = paymentRows[0];
			if (p) {
				resolvedPaymentId = p.id;
				if (p.status === "paid") {
					isPaid = true;
					paidAtIso = p.paidAt ? p.paidAt.toISOString() : p.createdAt.toISOString();
					amountKopecks =
						p.amountKopecks !== null && p.amountKopecks !== undefined
							? requireSafeKopecksNumber(p.amountKopecks, "receiptSbpStatus.payment.amountKopecks")
							: null;
					if (p.fiscalReceiptNumber) {
						resolvedFiscalReceiptId = p.fiscalReceiptNumber;
					}
				}
			}
		}

		// 3. Check patientInvoices table (only with valid UUID to avoid 22P02 Postgres errors)
		if (!isPaid && (invoiceId || orderId)) {
			const invTarget = invoiceId || orderId;
			if (invTarget && isValidUuid(invTarget)) {
				const invRows = await tx
					.select()
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, orgId),
							eq(patientInvoices.id, invTarget),
						),
					)
					.limit(1);

				const inv = invRows[0];
				if (inv) {
					const invKop = requireSafeKopecksNumber(
						inv.totalPriceKopecks ?? 0n,
						"receiptSbpStatus.invoice.totalPriceKopecks",
					);
					amountKopecks = invKop;

					if (inv.status === "paid") {
						isPaid = true;
						paidAtIso = inv.paidAt ? inv.paidAt.toISOString() : new Date().toISOString();
					} else if (
						inv.status === "voided" ||
						inv.status === "cancelled" ||
						inv.status === "refunded" ||
						inv.status === "paid_warranty"
					) {
						if (inv.status === "refunded") {
							isRefundedTarget = true;
						}
						if (isConfirmManual) {
							return reply.code(409).send({
								error: "InvoiceNotPayable",
								message: `Счёт со статусом «${inv.status}» нельзя подтвердить как оплаченный по СБП.`,
							});
						}
					} else if (isConfirmManual) {
						if (await isTrainingSandboxRecordInTx(tx, orgId, { patientId: inv.patientId, visitId: inv.visitId, invoiceId: inv.id })) {
							return reply.code(403).send({
								error: "TrainingSandboxBlocked",
								message: "Учебные счета песочницы нельзя подтверждать как реальную оплату СБП.",
							});
						}
						// Compute exact remaining balance so partially_paid invoices are never double-charged.
						const invBal = await reconcileInvoiceBalanceInDb(tx, orgId, inv.id);
						if (invBal.remainingKopecks <= 0) {
							isPaid = true;
							paidAtIso = inv.paidAt ? inv.paidAt.toISOString() : new Date().toISOString();
						} else {
							amountKopecks = invBal.remainingKopecks;
							const now = new Date();
							const settlement = await settleManualSbpPaymentInTx({
								tx,
								orgId,
								patientId: inv.patientId,
								visitId: inv.visitId ?? null,
								invoiceId: inv.id,
								amountKopecks: invBal.remainingKopecks,
								clientMutationId,
								sourceTag: clientMutationId || `sbp-invoice:${inv.id}`,
								note: `Ручное подтверждение оплаты СБП по счёту ${inv.id}`,
								actorCashierName,
								now,
							});
							if (settlement.paymentId) {
								resolvedPaymentId = settlement.paymentId;
							}
							if (settlement.fiscalReceiptId) {
								resolvedFiscalReceiptId = settlement.fiscalReceiptId;
							}
							isPaid = settlement.isPaid;
							paidAtIso = settlement.paidAtIso;
						}
					}
				}
			}
		}

		// 4. Check fiscalReceiptQueue for emitted receipts
		if (resolvedPaymentId || resolvedOrderId) {
			const queueConds = [
				resolvedPaymentId ? eq(fiscalReceiptQueue.paymentId, resolvedPaymentId) : undefined,
				resolvedOrderId
					? sql`(${fiscalReceiptQueue.payloadJson}->>'orderId' = ${resolvedOrderId} OR ${fiscalReceiptQueue.payloadJson}->>'clientMutationId' = ${resolvedOrderId})`
					: undefined,
			].filter((c): c is NonNullable<typeof c> => Boolean(c));

			const queueRows =
				queueConds.length > 0
					? await tx
							.select()
							.from(fiscalReceiptQueue)
							.where(and(eq(fiscalReceiptQueue.organizationId, orgId), or(...queueConds)))
							.limit(1)
					: [];

			const q = queueRows[0];
			if (q) {
				resolvedFiscalReceiptId = q.id;
				if (!isRefundedTarget && (q.status === "printed" || String(q.status) === "completed")) {
					isPaid = true;
					paidAtIso = q.printedAt ? q.printedAt.toISOString() : q.createdAt.toISOString();
				}
			}
		}

		if (isConfirmManual && !isPaid) {
			return reply.code(404).send({
				error: "PaymentTargetNotFound",
				message: "Платёж или счёт СБП не найден в клинике для подтверждения.",
			});
		}

		const responseData: Record<string, unknown> = {
			success: true,
			paid: isPaid,
			status: isRefundedTarget ? "refunded" : isPaid ? "paid" : "pending",
			orderId: resolvedOrderId,
			qrId: qrId || null,
			paymentId: resolvedPaymentId,
			fiscalReceiptId: resolvedFiscalReceiptId,
			amountKopecks,
			amountRub: amountKopecks !== null ? kopecksToRub(amountKopecks) : null,
			paidAt: paidAtIso,
			method: "sbp_qr",
		};

		return reply.status(200).send(responseData);
	};

	return isMutation
		? await withTenantWriteCtx(orgId, runSbpStatus)
		: await withTenantReadCtx(orgId, runSbpStatus);
}
