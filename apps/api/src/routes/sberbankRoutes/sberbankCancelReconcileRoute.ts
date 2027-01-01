import { kopecksToRubles } from "@dental/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { CASHBOX_WRITE_PERMISSION } from "../../security/cashboxAccessGuard.js";
import {
	generatedDocuments,
	payments,
	sberbankTransactions,
	visits,
} from "../../db/schema.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { resolveDuplicatePaymentAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import {
	AcquiringConfigError,
	type AcquiringPaymentStatusResult,
	loadSberbankEcomAdapterForOrganization,
	SberbankEcomAdapter,
	SberbankEcomConfigError,
} from "../../services/acquiring/index.js";
import { applyAcquiringCashboxLedgerInTx } from "../cashbox/cashlessAcquiringLedger.js";
import { reconcileInvoiceBalanceInDb } from "../billingRoutes/invoiceBalanceReconciler.js";
import {
	acquireSberTxAdvisoryLock,
	enqueueSberbankFiscalReceiptInTx,
	findUniqueSberbankTxInTenant,
	isSberSettledOrPaid,
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "./sberbankUtils.js";
import {
	sberbankCancelReconcileBodySchema,
	sberbankCancelReconcileFastifySchema,
} from "./types.js";

function resolveNormalizedSberReconcileCode(
	sberStatus: Pick<AcquiringPaymentStatusResult, "status" | "rawStatus">,
): number | undefined {
	const rawTrimmed = (sberStatus.rawStatus ?? "").trim();
	if (/^[0-6]$/.test(rawTrimmed)) {
		const numericCode = Number(rawTrimmed);
		if (numericCode === 2 && sberStatus.status === "refunded") {
			return 4;
		}
		return numericCode;
	}

	const rawUpper = rawTrimmed.toUpperCase();
	switch (rawUpper) {
		case "DEPOSITED":
		case "PAID":
		case "SETTLED":
		case "SUCCESS":
		case "SUCCEEDED":
			return sberStatus.status === "refunded" ? 4 : 2;
		case "APPROVED":
		case "AUTHORIZED":
		case "HOLD":
		case "WAITING_FOR_CAPTURE":
			return 1;
		case "REFUNDED":
		case "PARTIAL_REFUNDED":
		case "PARTIALLY_REFUNDED":
			return 4;
		case "DECLINED":
		case "FAILED":
		case "CANCELED":
		case "CANCELLED":
		case "REVERSED":
			return 3;
		case "PENDING":
		case "CREATED":
			return 0;
		default:
			break;
	}

	if (rawTrimmed.length > 0) {
		// Unrecognized non-numeric rawStatus: do not silently coerce to pending (0) or failed (3).
		switch (sberStatus.status) {
			case "succeeded":
				return 2;
			case "waiting_for_capture":
				return 1;
			case "refunded":
			case "partial_refunded":
				return 4;
			case "canceled":
				return 3;
			case "pending":
				return undefined;
		}
	}

	switch (sberStatus.status) {
		case "succeeded":
			return 2;
		case "waiting_for_capture":
			return 1;
		case "refunded":
		case "partial_refunded":
			return 4;
		case "canceled":
			return 3;
		case "pending":
			return 0;
	}
}

/**
 * POST /api/sberbank/cancel-or-reconcile
 * Prevents Double-Charge vulnerability on timeout / modal close:
 * 1. Reads preflight state in short DB tx, then performs Sberbank HTTP outside PG tx (DEF-03).
 * 2. If paid (Code 2) and not already refunded, settles payment atomically.
 * 3. If already refunded at bank (Code 4), reconciles full refund idempotently BEFORE any forceReverse branch.
 * 4. If pending/authorized (Code 0, 1) or forceReverse, reverses at gateway OUTSIDE PG tx, then persists reversal.
 */
export async function registerSberbankCancelReconcileRoute(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/sberbank/cancel-or-reconcile",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		schema: sberbankCancelReconcileFastifySchema.schema,
		handler: async ({ organizationId, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
			}
			const orgId = organizationId;
			const parsed = sberbankCancelReconcileBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры для отмены/сверки заказа.",
					details: parsed.error.issues,
				});
			}

			const { orderId, forceReverse } = parsed.data;

			const preflightLookup = await runReadTx(async (tx) => {
				return findUniqueSberbankTxInTenant(tx, orgId, orderId, false);
			});

			if (preflightLookup.kind === "ambiguous") {
				return reply.status(409).send({
					error: "AmbiguousOrderId",
					message: "Обнаружено несколько транзакций с одинаковым orderId.",
				});
			}
			if (preflightLookup.kind === "not_found") {
				return reply.status(404).send({
					error: "TransactionNotFound",
					message: "Транзакция оплаты Сбербанк не найдена.",
				});
			}

			let client: SberbankEcomAdapter;
			try {
				client = await loadSberbankEcomAdapterForOrganization(orgId);
			} catch (error) {
				if (
					error instanceof AcquiringConfigError ||
					error instanceof SberbankEcomConfigError
				) {
					request.log.warn(
						{ organizationId: orgId, orderId },
						"Sberbank gateway credentials are not configured for organization",
					);
					return reply.status(501).send({
						error: "PaymentGatewayNotConfigured",
						message:
							"Платёжный шлюз Сбербанка не настроен в настройках клиники.",
					});
				}
				throw error;
			}

			try {
				const sberStatus = await client.checkPaymentStatus({
					organizationId: orgId,
					providerPaymentId: orderId,
				});
				const code = resolveNormalizedSberReconcileCode(sberStatus);

				if (code === undefined && !forceReverse) {
					request.log.warn(
						{ organizationId: orgId, orderId, rawStatus: sberStatus.rawStatus, normalizedStatus: sberStatus.status },
						"[Sberbank] Unrecognized gateway order status during cancel-or-reconcile",
					);
					return reply.status(502).send({
						success: false,
						status: "unknown_status",
						message:
							"Банк вернул нераспознанный статус заказа. Данные в CRM не изменены — проверьте операцию в кабинете банка.",
					});
				}

				const shouldReverseExternally =
					code === 0 || code === 1 || (code !== 2 && code !== 4 && Boolean(forceReverse));
				let externalReversalConfirmed = false;
				if (shouldReverseExternally) {
					try {
						await client.reversePayment({
							organizationId: orgId,
							providerPaymentId: orderId,
						});
						externalReversalConfirmed = true;
					} catch (reverseErr) {
						// P1-3 (S03): a failed bank reversal must NOT be persisted as
						// "reversed" — that would write off money the bank still holds.
						request.log.error(
							{ orderId, err: reverseErr },
							"[Sberbank] External reversal failed; refusing to persist reversal",
						);
					}
				}

				const outcome = await runWriteTx(async (tx) => {
					await acquireSberTxAdvisoryLock(tx, orgId, orderId);
					const lockedLookup = await findUniqueSberbankTxInTenant(tx, orgId, orderId, true);
					if (lockedLookup.kind === "ambiguous") {
						return reply.status(409).send({
							error: "AmbiguousOrderId",
							message: "Обнаружено несколько транзакций с одинаковым orderId.",
						});
					}
					if (lockedLookup.kind === "not_found") {
						return reply.status(404).send({
							error: "TransactionNotFound",
							message: `Транзакция Сбербанк с orderId '${orderId}' не найдена.`,
						});
					}
					const lockedTx = lockedLookup.txRow;

					const [lockedPayment] = await tx
						.select()
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								or(
									eq(payments.clientMutationId, `sberbank:${orderId}`),
									eq(payments.clientMutationId, `sberpos:${orderId}`),
								),
							),
						)
						.orderBy(asc(payments.id))
						.for("update")
						.limit(1);

					// 1. Transaction was actually PAID by card right before/during timeout (Code 2)
					if (code === 2) {
						if (
							isSberTerminalRefundedOrReversed(lockedTx.status) ||
							lockedPayment?.status === "refunded"
						) {
							return {
								success: true,
								processed: false,
								reason: "already_refunded",
								status: lockedTx.status,
								message: "Транзакция уже возвращена/отменена.",
							};
						}

						await tx
							.update(sberbankTransactions)
							.set({ status: "success", updatedAt: new Date() })
							.where(
								and(
									eq(sberbankTransactions.id, lockedTx.id),
									eq(sberbankTransactions.organizationId, orgId),
								),
							);

						const resolvedInvoiceId =
							lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId) ? lockedTx.invoiceId : null;
						let insertedPayment: typeof payments.$inferSelect | undefined;
						if (!lockedPayment) {
							const [inserted] = await tx
								.insert(payments)
								.values({
									organizationId: orgId,
									patientId: lockedTx.patientId,
									visitId: lockedTx.visitId ? lockedTx.visitId : null,
									documentId: resolvedInvoiceId || lockedTx.documentId || null,
									invoiceId: resolvedInvoiceId,
									method: "card",
									status: "paid",
									amountKopecks: lockedTx.amountKopecks,
									paidAt: new Date(),
									clientMutationId: `sberbank:${orderId}`,
									note: `Оплата через Сбербанк Эквайринг (заказ ${orderId})`,
								})
								.onConflictDoNothing({
									target: [payments.organizationId, payments.clientMutationId],
								})
								.returning();
							insertedPayment = inserted;
						}

						if (lockedTx.documentId) {
							await tx
								.update(generatedDocuments)
								.set({ status: "issued", issuedAt: new Date() })
								.where(
									and(
										eq(generatedDocuments.id, lockedTx.documentId),
										eq(generatedDocuments.organizationId, orgId),
										eq(generatedDocuments.status, "draft"),
									),
								);
						}

						if (lockedTx.visitId) {
							await tx
								.update(visits)
								.set({ updatedAt: new Date() })
								.where(
									and(
										eq(visits.id, lockedTx.visitId),
										eq(visits.organizationId, orgId),
									),
								);
						}

						if (lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)) {
							await reconcileInvoiceBalanceInDb(tx, orgId, lockedTx.invoiceId);
						}

						if (insertedPayment) {
							await applyAcquiringCashboxLedgerInTx(tx, {
								organizationId: orgId,
								direction: "income",
								amountKopecks: lockedTx.amountKopecks,
								paymentMethod: "card",
								patientId: lockedTx.patientId,
								paymentId: insertedPayment.id,
								invoiceId: lockedTx.invoiceId,
								reasonText: `Оплата через Сбербанк Эквайринг (заказ ${orderId})`,
								sourceTag: `sberbank:${orderId}`,
							});

							await enqueueSberbankFiscalReceiptInTx(tx, {
								organizationId: orgId,
								patientId: lockedTx.patientId,
								orderId: lockedTx.orderId,
								paymentId: insertedPayment.id,
								visitId: lockedTx.visitId,
								documentId: lockedTx.documentId,
								invoiceId: lockedTx.invoiceId,
								amountKopecks: lockedTx.amountKopecks,
								operationType: "income",
							});
						}

						return {
							success: true,
							status: "paid",
							amountKopecks: lockedTx.amountKopecks.toString(),
							amountRub: kopecksToRubles(lockedTx.amountKopecks),
							message: "Оплата картой списана банком. Альтернативный приём средств отменён.",
						};
					}

					// 2. Transaction was ALREADY REFUNDED at the bank (Code 4) — MUST run strictly BEFORE forceReverse
					if (code === 4) {
						const isFullBankRefund =
							sberStatus.status !== "partial_refunded" &&
							(sberStatus.refundedKopecks === undefined ||
								(lockedTx.amountKopecks > 0n &&
									sberStatus.refundedKopecks >= lockedTx.amountKopecks));

						const lockedTxStatusLower = lockedTx.status.toLowerCase();
						const alreadyRefundedInCrm =
							(lockedTxStatusLower === "refunded" || lockedTxStatusLower === "reversed") &&
							(!lockedPayment || lockedPayment.status === "refunded");

						if (!isFullBankRefund) {
							if (!alreadyRefundedInCrm && lockedTxStatusLower !== "reversed") {
								await tx
									.update(sberbankTransactions)
									.set({ status: "refunded", updatedAt: new Date() })
									.where(
										and(
											eq(sberbankTransactions.id, lockedTx.id),
											eq(sberbankTransactions.organizationId, orgId),
										),
									);
							}
							return {
								success: true,
								status: "refunded",
								partial: true,
								...(sberStatus.refundedKopecks !== undefined
									? { refundedKopecks: sberStatus.refundedKopecks.toString() }
									: {}),
								message: "Банк подтвердил частичный возврат по заказу.",
							};
						}

						if (alreadyRefundedInCrm) {
							await resolveDuplicatePaymentAlertInTx(tx, {
								organizationId: orgId,
								invoiceId: lockedTx.invoiceId,
								orderIds: [lockedTx.orderId, lockedTx.id],
								resolutionNote: `Возврат подтверждён банком — задача закрыта (${lockedTx.orderId})`,
							});
							return {
								success: true,
								processed: false,
								reason: "already_refunded",
								status: lockedTxStatusLower === "reversed" ? "reversed" : "refunded",
								message: "Транзакция уже возвращена/отменена.",
							};
						}

						await tx
							.update(sberbankTransactions)
							.set({ status: "refunded", updatedAt: new Date() })
							.where(
								and(
									eq(sberbankTransactions.id, lockedTx.id),
									eq(sberbankTransactions.organizationId, orgId),
								),
							);

						if (lockedPayment && lockedPayment.status !== "refunded") {
							const wasPaidPayment = lockedPayment.status === "paid";
							await tx
								.update(payments)
								.set({
									status: "refunded",
									fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(payments.organizationId, orgId),
										eq(payments.id, lockedPayment.id),
									),
								);

							if (wasPaidPayment) {
								const refundKopecks =
									lockedPayment.amountKopecks !== null && lockedPayment.amountKopecks > 0n
										? lockedPayment.amountKopecks
										: lockedTx.amountKopecks;

								await applyAcquiringCashboxLedgerInTx(tx, {
									organizationId: orgId,
									direction: "refund",
									amountKopecks: refundKopecks,
									paymentMethod: "card",
									patientId: lockedTx.patientId,
									paymentId: lockedPayment.id,
									invoiceId: lockedTx.invoiceId,
									reasonText: `Возврат оплаты заказа №${lockedTx.orderId} (Сбербанк Эквайринг)`,
									sourceTag: `sberbank:${lockedTx.orderId}:refund`,
								});

								await enqueueSberbankFiscalReceiptInTx(tx, {
									organizationId: orgId,
									patientId: lockedTx.patientId,
									orderId: lockedTx.orderId,
									paymentId: lockedPayment.id,
									visitId: lockedTx.visitId,
									documentId: lockedTx.documentId,
									invoiceId: lockedTx.invoiceId,
									amountKopecks: refundKopecks,
									operationType: "income_return",
								});
							}
						}

						await reconcileAcquiringRefundInDb(tx, orgId, {
							invoiceId: lockedTx.invoiceId,
							visitId: lockedTx.visitId,
						});

						await resolveDuplicatePaymentAlertInTx(tx, {
							organizationId: orgId,
							invoiceId: lockedTx.invoiceId,
							orderIds: [lockedTx.orderId, lockedTx.id],
							resolutionNote: `Возврат подтверждён банком — задача закрыта (${lockedTx.orderId})`,
						});

						return {
							success: true,
							status: "refunded",
							message: "Возврат подтверждён банком и отражён в учёте.",
						};
					}

					// 3. Transaction is Pending (Code 0) or Approved / Held (Code 1) -> Persist Reversal
					if (code === 0 || code === 1 || forceReverse) {
						// P1-3 (S03): the external reversal at the bank failed — the money
						// is still held by the gateway. Honest 502, no "reversed" write,
						// no ledger write-off, no return receipt.
						if (shouldReverseExternally && !externalReversalConfirmed) {
							// Outer handler maps this marker to an honest HTTP 502.
							return {
								__reversalFailed: true as const,
								success: false,
								status: "reversal_failed",
								message:
									"Реверс в банке не подтверждён: отмена не записана, деньги остались в шлюзе. Повторите операцию или проверьте статус заказа в банке.",
							};
						}

						if (
							isSberTerminalRefundedOrReversed(lockedTx.status) &&
							lockedPayment?.status !== "paid"
						) {
							return {
								success: true,
								processed: false,
								reason: "already_refunded",
								status: lockedTx.status,
								message: "Транзакция уже возвращена/отменена.",
							};
						}

						await tx
							.update(sberbankTransactions)
							.set({ status: "reversed", updatedAt: new Date() })
							.where(
								and(
									eq(sberbankTransactions.id, lockedTx.id),
									eq(sberbankTransactions.organizationId, orgId),
								),
							);

						if (lockedPayment) {
							const wasPaidPayment = lockedPayment.status === "paid";
							await tx
								.update(payments)
								.set({
									status: "refunded",
									fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
									updatedAt: new Date(),
								})
								.where(
									and(
										eq(payments.organizationId, orgId),
										eq(payments.id, lockedPayment.id),
									),
								);

							if (wasPaidPayment) {
								const revKopecks =
									lockedPayment.amountKopecks !== null && lockedPayment.amountKopecks > 0n
										? lockedPayment.amountKopecks
										: lockedTx.amountKopecks;

								await applyAcquiringCashboxLedgerInTx(tx, {
									organizationId: orgId,
									direction: "refund",
									amountKopecks: revKopecks,
									paymentMethod: "card",
									patientId: lockedTx.patientId,
									paymentId: lockedPayment.id,
									invoiceId: lockedTx.invoiceId,
									reasonText: `Реверс заказа Сбербанк (${lockedTx.orderId})`,
									sourceTag: `sberbank:${lockedTx.orderId}:reverse`,
								});

								await enqueueSberbankFiscalReceiptInTx(tx, {
									organizationId: orgId,
									patientId: lockedTx.patientId,
									orderId: lockedTx.orderId,
									paymentId: lockedPayment.id,
									visitId: lockedTx.visitId,
									documentId: lockedTx.documentId,
									invoiceId: lockedTx.invoiceId,
									amountKopecks: revKopecks,
									operationType: "income_return",
								});
							}
						}

						await reconcileAcquiringRefundInDb(tx, orgId, {
							invoiceId: lockedTx.invoiceId,
							visitId: lockedTx.visitId,
						});

						await resolveDuplicatePaymentAlertInTx(tx, {
							organizationId: orgId,
							invoiceId: lockedTx.invoiceId,
							orderIds: [lockedTx.orderId, lockedTx.id],
							resolutionNote: `Отмена подтверждена банком — задача закрыта (${lockedTx.orderId})`,
						});

						return {
							success: true,
							status: "reversed",
							message: "Транзакция в банке отменена (реверс). Двойное списание предотвращено.",
						};
					}

					// 4. Declined / Canceled (Code 3, 6)
					if (
						isSberTerminalRefundedOrReversed(lockedTx.status) ||
						isSberSettledOrPaid(lockedTx.status) ||
						lockedPayment?.status === "paid" ||
						lockedPayment?.status === "refunded"
					) {
						return {
							success: true,
							processed: false,
							reason: isSberTerminalRefundedOrReversed(lockedTx.status)
								? "already_refunded"
								: "already_processed",
							status: lockedTx.status,
							message: "Транзакция уже проведена или возвращена.",
						};
					}

					await tx
						.update(sberbankTransactions)
						.set({ status: "failed", updatedAt: new Date() })
						.where(
							and(
								eq(sberbankTransactions.id, lockedTx.id),
								eq(sberbankTransactions.organizationId, orgId),
							),
						);

					return {
						success: true,
						status: "failed",
						message: "Транзакция не проведена банком.",
					};
				});

				// P1-3 (S03): map the in-tx reversal-failure marker to an honest 502.
				if (
					outcome &&
					typeof outcome === "object" &&
					"__reversalFailed" in outcome &&
					outcome.__reversalFailed === true
				) {
					return reply.status(502).send(outcome);
				}
				return outcome;
			} catch (error) {
				request.log.error(
					{ err: error, organizationId: orgId, orderId },
					"Sberbank cancel-or-reconcile failed",
				);
				return reply.status(500).send({
					error: "SberbankError",
					message:
						"Не удалось выполнить отмену или сверку заказа в платёжном шлюзе Сбербанка.",
				});
			}
		},
	});
}
