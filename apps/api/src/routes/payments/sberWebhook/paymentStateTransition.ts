import type { FastifyRequest, FastifyReply } from "fastify";
import { and, asc, eq, or } from "drizzle-orm";
import { kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { resolveSberOrderOrganizationId } from "../../../security/publicTokenResolver.js";
import {
	fiscalReceiptQueue,
	generatedDocuments,
	organizations,
	payments,
	sberbankTransactions,
	users,
	visits,
} from "../../../db/schema.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { applyAcquiringCashboxLedgerInTx } from "../../cashbox/cashlessAcquiringLedger.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import { verifyAndResolveAcquiringWebhook } from "../../sberbankRoutes/acquiringWebhookSecurity.js";
import {
	resolveAcquiringFiscalTaxationInTx,
	resolvePatientFiscalContactInTx,
} from "../../sberbankRoutes/fiscalTaxation.js";
import {
	acquireSberTxAdvisoryLock,
	findUniqueSberbankTxInTenant,
	isSberSettledOrPaid,
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "../../sberbankRoutes/sberbankUtils.js";
import type { SberPosTransactionStatus } from "./types.js";

export { reconcileInvoiceBalanceInDb };

export async function resolveSberFiscalMetaInTx(
	tx: TenantDb,
	orgId: string,
	params: {
		readonly patientId: string;
		readonly visitId?: string | null | undefined;
		readonly operatorUserId?: string | null | undefined;
		readonly payloadContact?: string | null | undefined;
		readonly payloadCashier?: string | null | undefined;
	},
) {
	const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId, null);
	const patientContact = await resolvePatientFiscalContactInTx(tx, orgId, params.patientId);
	const [orgRow] = await tx
		.select({ email: organizations.email, signatoryName: organizations.signatoryName })
		.from(organizations)
		.where(eq(organizations.id, orgId))
		.limit(1);

	let operatorName = "";
	if (params.operatorUserId && isValidUuid(params.operatorUserId)) {
		const [userRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(and(eq(users.organizationId, orgId), eq(users.id, params.operatorUserId)))
			.limit(1);
		operatorName = userRow?.fullName?.trim() ?? "";
	}

	const customerContact =
		params.payloadContact?.trim() || patientContact || orgRow?.email?.trim() || "";
	const cashierFullName =
		params.payloadCashier?.trim() || operatorName || orgRow?.signatoryName?.trim() || "";

	return {
		customerContact,
		cashierFullName,
		taxationSystem: taxation.taxationSystem,
		vatRate: taxation.vatRate,
	};
}

export const webhookHandler = async (request: FastifyRequest, reply: FastifyReply) => {
	const verified = await verifyAndResolveAcquiringWebhook(
		request,
		reply,
		"sber_pos",
	);
	if (!verified.ok) return;
	const { orderId, payload } = verified;

	// 2-шаговый tenant resolution по внешнему orderId
	const orderOrgResolution = await resolveSberOrderOrganizationId(
		String(orderId),
	);

	if (orderOrgResolution.status === "ambiguous") {
		return reply.status(409).send({
			error: "AmbiguousOrderId",
			message: "Обнаружено несколько транзакций с одинаковым orderId.",
		});
	}

	if (orderOrgResolution.status === "not_found") {
		return reply.status(404).send({
			error: "TransactionNotFound",
			message: `Транзакция с orderId '${orderId}' не найдена.`,
		});
	}

	const result = await withTenantWriteCtx(orderOrgResolution.organizationId, async (tx) => {
		await acquireSberTxAdvisoryLock(tx, orderOrgResolution.organizationId, String(orderId));
		const lockedLookup = await findUniqueSberbankTxInTenant(
			tx,
			orderOrgResolution.organizationId,
			String(orderId),
			true,
		);
		if (lockedLookup.kind === "ambiguous") {
			return {
				statusCode: 409,
				body: {
					error: "AmbiguousOrderId",
					message: "Обнаружено несколько транзакций с одинаковым orderId.",
				},
			};
		}
		if (lockedLookup.kind === "not_found") {
			return {
				statusCode: 404,
				body: {
					error: "TransactionNotFound",
					message: "Транзакция не найдена в контексте организации.",
				},
			};
		}
		const lockedTx = lockedLookup.txRow;

		// Validate incoming amount in kopecks if provided
		if (payload.amount !== undefined && payload.amount !== null) {
			const incomingKopecks = Number(payload.amount);
			if (!Number.isFinite(incomingKopecks) || !Number.isInteger(incomingKopecks) || incomingKopecks <= 0) {
				return {
					statusCode: 400,
					body: {
						error: "InvalidAmount",
						message: "Сумма в уведомлении должна быть положительным целым числом копеек.",
					},
				};
			}
			if (incomingKopecks !== Number(lockedTx.amountKopecks)) {
				request.log.warn(
					{ orderId, expected: Number(lockedTx.amountKopecks), received: incomingKopecks },
					"[SberPosWebhook] Amount mismatch detected",
				);
				return {
					statusCode: 400,
					body: {
						error: "AmountMismatch",
						message: "Сумма в уведомлении не совпадает с суммой зарегистрированной транзакции.",
					},
				};
			}
		}

		// Pessimistically lock payments row for this order (both sberpos: and sberbank: prefixes)
		const clientMutationId = `sberpos:${lockedTx.orderId}`;
		const [lockedPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orderOrgResolution.organizationId),
					or(
						eq(payments.clientMutationId, clientMutationId),
						eq(payments.clientMutationId, `sberbank:${lockedTx.orderId}`),
					),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		const rawStatus = String(
			payload.status ?? payload.operation ?? payload.actionCode ?? "SETTLED",
		).toUpperCase();

		// 1. REFUND / REVERSAL HANDLING
		if (
			rawStatus === "REFUNDED" ||
			rawStatus === "REVERSED" ||
			rawStatus === "4" ||
			rawStatus === "UNHOLD"
		) {
			if (
				(isSberTerminalRefundedOrReversed(lockedTx.status) ||
					lockedPayment?.status === "refunded") &&
				lockedPayment?.status !== "paid"
			) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: lockedTx.status,
						orderId: lockedTx.orderId,
					},
				};
			}

			const nextStatus: SberPosTransactionStatus =
				rawStatus === "REFUNDED" ? "REFUNDED" : "REVERSED";

			await tx
				.update(sberbankTransactions)
				.set({ status: nextStatus, updatedAt: new Date() })
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, lockedTx.organizationId),
					),
				);

			if (nextStatus === "REFUNDED" || nextStatus === "REVERSED") {
				const refundTargetPayment = lockedPayment;
				if (refundTargetPayment) {
					const existingFiscalReceipt =
						refundTargetPayment.fiscalReceipt &&
						typeof refundTargetPayment.fiscalReceipt === "object"
							? refundTargetPayment.fiscalReceipt
							: {};

					await tx
						.update(payments)
						.set({
							status: "refunded",
							fiscalReceipt: {
								...existingFiscalReceipt,
								refundedInPlace: true,
							},
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(payments.organizationId, lockedTx.organizationId),
								eq(payments.id, refundTargetPayment.id),
							),
						);
				}

				await reconcileAcquiringRefundInDb(tx, lockedTx.organizationId, {
					invoiceId: lockedTx.invoiceId,
					visitId: lockedTx.visitId,
				});

				await resolveDuplicatePaymentAlertInTx(tx, {
					organizationId: lockedTx.organizationId,
					invoiceId: lockedTx.invoiceId,
					orderIds: [lockedTx.orderId, lockedTx.id],
					resolutionNote:
						nextStatus === "REFUNDED"
							? `Возврат POS подтверждён уведомлением терминала — задача закрыта (${lockedTx.orderId})`
							: `Отмена POS подтверждена уведомлением терминала — задача закрыта (${lockedTx.orderId})`,
				});

				if (refundTargetPayment && refundTargetPayment.status === "paid") {
					const refundKopecks =
						refundTargetPayment.amountKopecks !== null && refundTargetPayment.amountKopecks > 0n
							? Number(refundTargetPayment.amountKopecks)
							: Number(lockedTx.amountKopecks);

					await applyAcquiringCashboxLedgerInTx(tx, {
						organizationId: lockedTx.organizationId,
						direction: "refund",
						amountKopecks: refundKopecks,
						paymentMethod: "card",
						patientId: lockedTx.patientId,
						paymentId: refundTargetPayment.id,
						invoiceId: lockedTx.invoiceId,
						reasonText: `Возврат оплаты Sberbank POS (${lockedTx.orderId})`,
						sourceTag: clientMutationId,
					});

					const fiscalMeta = await resolveSberFiscalMetaInTx(tx, lockedTx.organizationId, {
						patientId: lockedTx.patientId,
						visitId: lockedTx.visitId,
						payloadContact:
							typeof payload.customerContact === "string" ? payload.customerContact : null,
					});
					const refundFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
						patientId: lockedTx.patientId,
						visitId: lockedTx.visitId || undefined,
						documentId: lockedTx.documentId || undefined,
						invoiceId: lockedTx.invoiceId || undefined,
						clientMutationId: `${clientMutationId}:return`,
						customerContact: fiscalMeta.customerContact,
						cashierFullName: fiscalMeta.cashierFullName,
						operationType: "income_return",
						taxationSystem: fiscalMeta.taxationSystem,
						electronicCardKopecks: refundKopecks,
						totalKopecks: refundKopecks,
						items: [
							{
								name: "Возврат оплаты медицинских стоматологических услуг",
								priceKopecks: refundKopecks,
								quantity: 1,
								amountKopecks: refundKopecks,
								subject: "service",
								method: "full_payment",
								vatRate: fiscalMeta.vatRate,
								measure: "piece",
							},
						],
					});
					await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId: lockedTx.organizationId,
							paymentId: refundTargetPayment.id,
							visitId: lockedTx.visitId || null,
							clientMutationId: `${clientMutationId}:return`,
							receiptType: "income_return",
							status: "pending_print",
							payloadJson: {
								...refundFfdPayload,
								clientMutationId: `${clientMutationId}:return`,
								orderId: lockedTx.orderId,
								invoiceId: lockedTx.invoiceId,
							},
							retryCount: 0,
						})
						.onConflictDoNothing({
							target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
						});
				}
			}

			return {
				statusCode: 200,
				body: {
					success: true,
					processed: true,
					status: nextStatus,
					orderId: lockedTx.orderId,
				},
			};
		}

		// 2. AUTHORIZATION (HOLD) HANDLING
		if (rawStatus === "AUTHORIZED" || rawStatus === "APPROVED" || rawStatus === "1") {
			if (isSberTerminalRefundedOrReversed(lockedTx.status) || lockedPayment?.status === "refunded") {
				const txUpper = lockedTx.status.toUpperCase();
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: txUpper === "REVERSED" ? "REVERSED" : "REFUNDED",
						orderId: lockedTx.orderId,
					},
				};
			}

			if (isSberSettledOrPaid(lockedTx.status) || lockedPayment?.status === "paid") {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_processed",
						status: lockedTx.status,
						paymentId: lockedPayment?.id,
						orderId: lockedTx.orderId,
					},
				};
			}

			await tx
				.update(sberbankTransactions)
				.set({ status: "AUTHORIZED", updatedAt: new Date() })
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, lockedTx.organizationId),
					),
				);

			return {
				statusCode: 200,
				body: {
					success: true,
					processed: true,
					status: "AUTHORIZED",
					orderId: lockedTx.orderId,
				},
			};
		}

		// 3. SETTLED / SUCCESS / DEPOSITED (FINAL CHARGE)
		const isSettled =
			rawStatus === "SETTLED" ||
			rawStatus === "SUCCESS" ||
			rawStatus === "DEPOSITED" ||
			rawStatus === "PAID" ||
			rawStatus === "2" ||
			rawStatus === "0";

		if (isSettled) {
			if (
				isSberTerminalRefundedOrReversed(lockedTx.status) ||
				lockedPayment?.status === "refunded"
			) {
				const currentUpper = lockedTx.status.toUpperCase();
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: currentUpper === "REVERSED" ? "REVERSED" : "REFUNDED",
						paymentId: lockedPayment?.id,
						orderId: lockedTx.orderId,
					},
				};
			}

			const isAlreadyProcessed =
				isSberSettledOrPaid(lockedTx.status) ||
				(lockedPayment !== undefined && lockedPayment.status === "paid");

			if (isAlreadyProcessed) {
				return {
					statusCode: 200,
					body: {
						success: true,
						processed: false,
						reason: "already_processed",
						status: "SETTLED",
						paymentId: lockedPayment?.id,
						orderId: lockedTx.orderId,
					},
				};
			}

			await tx
				.update(sberbankTransactions)
				.set({ status: "SETTLED", updatedAt: new Date() })
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, lockedTx.organizationId),
					),
				);

			const resolvedInvoiceId =
				lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId) ? lockedTx.invoiceId : null;

			// Insert ledger payment with explicit amountKopecks
			const [newPayment] = await tx
				.insert(payments)
				.values({
					organizationId: lockedTx.organizationId,
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId ? lockedTx.visitId : null,
					documentId: resolvedInvoiceId || lockedTx.documentId || null,
					invoiceId: resolvedInvoiceId,
					method: "card",
					status: "paid",
					amountKopecks: lockedTx.amountKopecks,
					paidAt: new Date(),
					clientMutationId,
					note: `Оплата через Sberbank POS / SberPay (транзакция ${lockedTx.orderId})`,
				})
				.onConflictDoNothing({
					target: [payments.organizationId, payments.clientMutationId],
				})
				.returning();

			// Automatically mark generated document as issued
			if (lockedTx.documentId) {
				await tx
					.update(generatedDocuments)
					.set({ status: "issued", issuedAt: new Date() })
					.where(
						and(
							eq(generatedDocuments.id, lockedTx.documentId),
							eq(generatedDocuments.organizationId, lockedTx.organizationId),
							eq(generatedDocuments.status, "draft"),
						),
					);
			}

			// Touch visit timestamp
			if (lockedTx.visitId) {
				await tx
					.update(visits)
					.set({ updatedAt: new Date() })
					.where(
						and(
							eq(visits.id, lockedTx.visitId),
							eq(visits.organizationId, lockedTx.organizationId),
						),
					);
			}

			// Reconcile patient invoice balance if invoiceId is attached
			if (lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)) {
				await reconcileInvoiceBalanceInDb(
					tx,
					lockedTx.organizationId,
					lockedTx.invoiceId,
				);
			}

			// Only enqueue 54-FZ receipt & sync cashless shift ledger if payment row was genuinely created
			if (newPayment) {
				const amountKopNum = Number(lockedTx.amountKopecks);
				await applyAcquiringCashboxLedgerInTx(tx, {
					organizationId: lockedTx.organizationId,
					direction: "income",
					amountKopecks: amountKopNum,
					paymentMethod: "card",
					patientId: lockedTx.patientId,
					paymentId: newPayment.id,
					invoiceId: lockedTx.invoiceId,
					reasonText: `Оплата через Sberbank POS / SberPay (${lockedTx.orderId})`,
					sourceTag: clientMutationId,
				});

				const fiscalMeta = await resolveSberFiscalMetaInTx(tx, lockedTx.organizationId, {
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId,
					payloadContact:
						typeof payload.customerContact === "string" ? payload.customerContact : null,
				});
				const ffdPayload = FiscalReceiptFactory.buildFfd12Receipt({
					patientId: lockedTx.patientId,
					visitId: lockedTx.visitId || undefined,
					documentId: lockedTx.documentId || undefined,
					invoiceId: lockedTx.invoiceId || undefined,
					clientMutationId,
					customerContact: fiscalMeta.customerContact,
					cashierFullName: fiscalMeta.cashierFullName,
					operationType: "income",
					taxationSystem: fiscalMeta.taxationSystem,
					electronicCardKopecks: amountKopNum,
					totalKopecks: amountKopNum,
					items: [
						{
							name:
								(typeof payload.serviceTitle === "string" ? payload.serviceTitle : undefined) ||
								"Медицинские стоматологические услуги",
							priceKopecks: amountKopNum,
							quantity: 1,
							amountKopecks: amountKopNum,
							medicalServiceCode804n:
								(typeof payload.medicalServiceCode804n === "string"
									? payload.medicalServiceCode804n
									: undefined) || null,
							subject: "service",
							method: "full_payment",
							vatRate: fiscalMeta.vatRate,
							measure: "piece",
						},
					],
				});

				await tx
					.insert(fiscalReceiptQueue)
					.values({
						organizationId: lockedTx.organizationId,
						paymentId: newPayment.id,
						visitId: lockedTx.visitId || null,
						clientMutationId,
						receiptType: "income",
						status: "pending_print",
						payloadJson: {
							...ffdPayload,
							clientMutationId,
							orderId: lockedTx.orderId,
							invoiceId: lockedTx.invoiceId,
						},
						retryCount: 0,
					})
					.onConflictDoNothing({
						target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
					});
			}

			return {
				statusCode: 200,
				body: {
					success: true,
					processed: true,
					status: "SETTLED",
					paymentId: newPayment?.id || lockedPayment?.id,
					amountKopecks: requireSafeKopecksNumber(lockedTx.amountKopecks, "sberbank_transactions.amount_kopecks"),
					amountRub: kopecksToRubles(lockedTx.amountKopecks),
					orderId: lockedTx.orderId,
				},
			};
		}

		// 4. FAILED / DECLINED — never overwrite terminal refunded/reversed or already settled/paid state
		if (isSberTerminalRefundedOrReversed(lockedTx.status) || lockedPayment?.status === "refunded") {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_refunded",
					status: lockedTx.status,
					orderId: lockedTx.orderId,
				},
			};
		}
		if (isSberSettledOrPaid(lockedTx.status) || lockedPayment?.status === "paid") {
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_processed",
					status: lockedTx.status,
					paymentId: lockedPayment?.id,
					orderId: lockedTx.orderId,
				},
			};
		}

		await tx
			.update(sberbankTransactions)
			.set({ status: "FAILED", updatedAt: new Date() })
			.where(
				and(
					eq(sberbankTransactions.id, lockedTx.id),
					eq(sberbankTransactions.organizationId, lockedTx.organizationId),
				),
			);

		return {
			statusCode: 200,
			body: {
				success: true,
				processed: true,
				status: "FAILED",
				orderId: lockedTx.orderId,
			},
		};
	});

	return reply.status(result.statusCode).send(result.body);
};
