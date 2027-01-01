import { kopecksToNumericString, kopecksToRubles } from "@dental/shared";
import { and, asc, eq, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineWebhookRoute } from "../../core/routeFactories.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { resolveSberOrderOrganizationId } from "../../security/publicTokenResolver.js";
import {
	fiscalReceiptQueue,
	generatedDocuments,
	patientInvoices,
	payments,
	sberbankTransactions,
	visits,
} from "../../db/schema.js";
import { resolveDuplicatePaymentAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../services/kkt/resolveCashierFullName.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { applyAcquiringCashboxLedgerInTx } from "../cashbox/cashlessAcquiringLedger.js";
import { reconcileInvoiceBalanceInDb } from "../billingRoutes/invoiceBalanceReconciler.js";
import { verifyAndResolveAcquiringWebhook } from "./acquiringWebhookSecurity.js";
import {
	resolveAcquiringFiscalTaxationInTx,
	resolvePatientFiscalContactInTx,
} from "./fiscalTaxation.js";
import {
	acquireSberTxAdvisoryLock,
	findUniqueSberbankTxInTenant,
	isSberSettledOrPaid,
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "./sberbankUtils.js";

/**
 * Registers Sberbank acquiring asynchronous callback webhook endpoints:
 * - POST /api/sberbank/webhook: Gateway notification handling with checksum verification,
 *   idempotent processing, double-charge protection, and atomic payment registration.
 */
export async function registerSberbankWebhookRoutes(app: FastifyInstance): Promise<void> {
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/sberbank/webhook",
		handler: async ({ request, reply }) => {
		const verified = await verifyAndResolveAcquiringWebhook(
			request,
			reply,
			"sberbank",
		);
		if (!verified.ok) return;
		const { orderId, payload } = verified;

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

		const outcome = await withTenantWriteCtx(orderOrgResolution.organizationId, async (tx) => {
			await acquireSberTxAdvisoryLock(tx, orderOrgResolution.organizationId, String(orderId));
			const lockedLookup = await findUniqueSberbankTxInTenant(
				tx,
				orderOrgResolution.organizationId,
				String(orderId),
				true,
			);
			if (lockedLookup.kind === "ambiguous") {
				return {
					statusCode: 409 as const,
					body: {
						error: "AmbiguousOrderId",
						message: "Обнаружено несколько транзакций с одинаковым orderId.",
					},
				};
			}
			if (lockedLookup.kind === "not_found") {
				return {
					statusCode: 404 as const,
					body: {
						error: "TransactionNotFound",
						message: "Транзакция не найдена в контексте организации.",
					},
				};
			}
			const lockedTx = lockedLookup.txRow;

			// Pessimistically lock payments row for this order (support both sberbank: and sberpos: mutations)
			const [lockedPayment] = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orderOrgResolution.organizationId),
						or(
							eq(payments.clientMutationId, `sberbank:${lockedTx.orderId}`),
							eq(payments.clientMutationId, `sberpos:${lockedTx.orderId}`),
						),
					),
				)
				.orderBy(asc(payments.id))
				.for("update")
				.limit(1);

			// Validate incoming amount in kopecks if provided by gateway
			if (payload.amount !== undefined && payload.amount !== null) {
				const incomingKopecks = Number(payload.amount);
				if (
					!Number.isFinite(incomingKopecks) ||
					!Number.isInteger(incomingKopecks) ||
					incomingKopecks <= 0
				) {
					return {
						statusCode: 400 as const,
						body: {
							error: "InvalidAmount",
							message: "Сумма в уведомлении должна быть положительным целым числом копеек.",
						},
					};
				}
				if (incomingKopecks !== Number(lockedTx.amountKopecks)) {
					request.log.warn(
						{ orderId, expected: Number(lockedTx.amountKopecks), received: incomingKopecks },
						"[SberbankWebhook] Amount mismatch detected",
					);
					return {
						statusCode: 400 as const,
						body: {
							error: "AmountMismatch",
							message: "Сумма в уведомлении не совпадает с суммой зарегистрированного заказа.",
						},
					};
				}
			}

			const operation = String(payload.operation ?? "").toLowerCase();
			// P1-2 (S03): no default-to-success on an unrecognized/truncated payload;
			// code 0 is PENDING per mapSberbankOrderStatus — never a success marker.
			const rawStatus = String(
				payload.status ?? payload.operation ?? payload.actionCode ?? "",
			).toLowerCase();

			// 1 & 2. Refund or Reversal handling
			if (
				operation === "refunded" ||
				rawStatus === "refunded" ||
				operation === "reversed" ||
				rawStatus === "reversed"
			) {
				if (
					(isSberTerminalRefundedOrReversed(lockedTx.status) ||
						lockedPayment?.status === "refunded") &&
					lockedPayment?.status !== "paid"
				) {
					const lockedStatusLower = lockedTx.status.toLowerCase();
					return {
						statusCode: 200 as const,
						body: {
							success: true,
							processed: false,
							reason: "already_refunded",
							status: lockedStatusLower === "reversed" ? "reversed" : "refunded",
						},
					};
				}

				const terminalStatus =
					operation === "refunded" || rawStatus === "refunded"
						? ("refunded" as const)
						: ("reversed" as const);

				await tx
					.update(sberbankTransactions)
					.set({
						status: terminalStatus,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(sberbankTransactions.id, lockedTx.id),
							eq(sberbankTransactions.organizationId, lockedTx.organizationId),
						),
					);

				const wasPaidPayment = lockedPayment?.status === "paid";
				if (lockedPayment) {
					const existingFiscalReceipt =
						lockedPayment.fiscalReceipt && typeof lockedPayment.fiscalReceipt === "object"
							? lockedPayment.fiscalReceipt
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
								eq(payments.id, lockedPayment.id),
							),
						);

					if (wasPaidPayment) {
						const refundKopecks =
							lockedPayment.amountKopecks !== null && lockedPayment.amountKopecks > 0n
								? Number(lockedPayment.amountKopecks)
								: Number(lockedTx.amountKopecks);

						const refundTaxation = await resolveAcquiringFiscalTaxationInTx(
							tx,
							lockedTx.organizationId,
						);

						await applyAcquiringCashboxLedgerInTx(tx, {
							organizationId: lockedTx.organizationId,
							direction: "refund",
							amountKopecks: refundKopecks,
							paymentMethod: "card",
							patientId: lockedTx.patientId,
							paymentId: lockedPayment.id,
							invoiceId: lockedTx.invoiceId,
							reasonText: `Возврат оплаты заказа №${lockedTx.orderId} (Сбербанк Эквайринг)`,
							sourceTag: `sberbank:${lockedTx.orderId}:refund`,
						});

						const refundFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
							patientId: lockedTx.patientId,
							visitId: lockedTx.visitId || undefined,
							documentId: lockedTx.documentId || undefined,
							invoiceId: lockedTx.invoiceId || undefined,
							clientMutationId: `sberbank:${lockedTx.orderId}:return`,
							// S03 якорь 2: честный контакт — из payload или из карты пациента, никаких выдуманных
							customerContact:
								(typeof payload.customerContact === "string" && payload.customerContact.trim().length > 0
									? payload.customerContact.trim()
									: null) ??
								(await resolvePatientFiscalContactInTx(tx, lockedTx.organizationId, lockedTx.patientId)),
							cashierFullName: (await resolveEffectiveCashierFullName(tx, lockedTx.organizationId)) || "Автоматическая оплата (банк)",
							operationType: "income_return",
							taxationSystem: refundTaxation.taxationSystem,
							electronicCardKopecks: refundKopecks,
							totalKopecks: refundKopecks,
							items: [
								{
									name: `Возврат оплаты заказа №${lockedTx.orderId} (Сбербанк Эквайринг)`,
									priceKopecks: refundKopecks,
									quantity: 1,
									amountKopecks: refundKopecks,
									subject: "service",
									method: "full_payment",
									vatRate: refundTaxation.vatRate,
									measure: "piece",
								},
							],
						});
						await tx
							.insert(fiscalReceiptQueue)
							.values({
								organizationId: lockedTx.organizationId,
								paymentId: lockedPayment.id,
								visitId: lockedTx.visitId || null,
								clientMutationId: `sberbank:${lockedTx.orderId}:return`,
								receiptType: "income_return",
								status: "pending_print",
								payloadJson: {
									...refundFfdPayload,
									clientMutationId: `sberbank:${lockedTx.orderId}:return`,
									orderId: lockedTx.orderId,
									invoiceId: lockedTx.invoiceId,
								},
								retryCount: 0,
							})
							.onConflictDoNothing({
								target: [
									fiscalReceiptQueue.organizationId,
									fiscalReceiptQueue.clientMutationId,
								],
							});
					}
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
						terminalStatus === "refunded"
							? `Возврат подтверждён банком — задача закрыта (${lockedTx.orderId})`
							: `Отмена подтверждена банком — задача закрыта (${lockedTx.orderId})`,
				});

				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: true,
						status: terminalStatus,
					},
				};
			}

			// Prevent state machine inversion on terminal states (case-insensitive + payment status check)
			if (
				isSberTerminalRefundedOrReversed(lockedTx.status) ||
				lockedPayment?.status === "refunded"
			) {
				const lockedStatusLower = lockedTx.status.toLowerCase();
				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: false,
						reason: "already_refunded",
						status: lockedStatusLower === "reversed" ? "reversed" : "refunded",
					},
				};
			}

			const lockedStatusLower = lockedTx.status.toLowerCase();
			if (
				lockedStatusLower === "failed" ||
				lockedStatusLower === "canceled" ||
				lockedStatusLower === "cancelled"
			) {
				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: false,
						reason: "already_canceled",
						status: lockedTx.status,
					},
				};
			}

			// 3. Approved (Hold) handling — forbid downgrading already-settled/paid transaction
			if (operation === "approved" || rawStatus === "approved") {
				if (isSberSettledOrPaid(lockedTx.status) || lockedPayment?.status === "paid") {
					return {
						statusCode: 200 as const,
						body: {
							success: true,
							processed: false,
							reason: "already_processed",
							status: lockedTx.status,
							paymentId: lockedPayment?.id,
						},
					};
				}

				await tx
					.update(sberbankTransactions)
					.set({
						status: "approved",
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(sberbankTransactions.id, lockedTx.id),
							eq(sberbankTransactions.organizationId, lockedTx.organizationId),
						),
					);

				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: true,
						status: "approved",
					},
				};
			}

			// 4. Success / Deposited / Paid (Final Charge / Code 2)
			const isSuccess =
				operation === "deposited" ||
				operation === "paid" ||
				rawStatus === "success" ||
				rawStatus === "deposited" ||
				rawStatus === "paid" ||
				rawStatus === "2";

			if (isSuccess) {
				const isAlreadyProcessed =
					isSberSettledOrPaid(lockedTx.status) ||
					(lockedPayment !== undefined && lockedPayment.status === "paid");

				if (isAlreadyProcessed) {
					return {
						statusCode: 200 as const,
						body: {
							success: true,
							processed: false,
							reason: "already_processed",
							status: "success",
							paymentId: lockedPayment?.id,
						},
					};
				}

				await tx
					.update(sberbankTransactions)
					.set({
						status: "success",
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(sberbankTransactions.id, lockedTx.id),
							eq(sberbankTransactions.organizationId, lockedTx.organizationId),
						),
					);

				const resolvedInvoiceId =
					lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId) ? lockedTx.invoiceId : null;
				const [insertedPayment] = await tx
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
						clientMutationId: `sberbank:${lockedTx.orderId}`,
						note: `Оплата через Сбербанк Эквайринг (заказ ${lockedTx.orderId})`,
					})
					.onConflictDoNothing({
						target: [payments.organizationId, payments.clientMutationId],
					})
					.returning();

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

				if (insertedPayment) {
					const amountKopNum = Number(lockedTx.amountKopecks);
					const incomeTaxation = await resolveAcquiringFiscalTaxationInTx(
						tx,
						lockedTx.organizationId,
					);
					await applyAcquiringCashboxLedgerInTx(tx, {
						organizationId: lockedTx.organizationId,
						direction: "income",
						amountKopecks: amountKopNum,
						paymentMethod: "card",
						patientId: lockedTx.patientId,
						paymentId: insertedPayment.id,
						invoiceId: lockedTx.invoiceId,
						reasonText: `Оплата через Сбербанк Эквайринг (заказ ${lockedTx.orderId})`,
						sourceTag: `sberbank:${lockedTx.orderId}`,
					});

					const customerContact =
						(typeof payload.customerContact === "string" && payload.customerContact.trim().length > 0
							? payload.customerContact.trim()
							: undefined) ||
						(typeof payload.email === "string" && payload.email.trim().length > 0
							? payload.email.trim()
							: undefined) ||
						(typeof payload.phone === "string" && payload.phone.trim().length > 0
							? payload.phone.trim()
							: undefined) ||
						(await resolvePatientFiscalContactInTx(tx, lockedTx.organizationId, lockedTx.patientId));

					const ffdPayload = FiscalReceiptFactory.buildFfd12Receipt({
						patientId: lockedTx.patientId,
						visitId: lockedTx.visitId || undefined,
						documentId: lockedTx.documentId || undefined,
						invoiceId: lockedTx.invoiceId || undefined,
						clientMutationId: `sberbank:${lockedTx.orderId}`,
						customerContact,
						cashierFullName: (await resolveEffectiveCashierFullName(tx, lockedTx.organizationId)) || "Автоматическая оплата (банк)",
						operationType: "income",
						taxationSystem: incomeTaxation.taxationSystem,
						electronicCardKopecks: amountKopNum,
						totalKopecks: amountKopNum,
						items: [
							{
								name:
									(typeof payload.serviceTitle === "string"
										? payload.serviceTitle
										: undefined) ||
									`Оплата заказа №${lockedTx.orderId} (Сбербанк Эквайринг)`,
								priceKopecks: amountKopNum,
								quantity: 1,
								amountKopecks: amountKopNum,
								subject: "service",
								method: "full_payment",
								vatRate: incomeTaxation.vatRate,
								measure: "piece",
							},
						],
					});

					await tx
						.insert(fiscalReceiptQueue)
						.values({
							organizationId: lockedTx.organizationId,
							paymentId: insertedPayment.id,
							visitId: lockedTx.visitId || null,
							clientMutationId: `sberbank:${lockedTx.orderId}`,
							receiptType: "income",
							status: "pending_print",
							payloadJson: {
								...ffdPayload,
								clientMutationId: `sberbank:${lockedTx.orderId}`,
								orderId: lockedTx.orderId,
								invoiceId: lockedTx.invoiceId,
							},
							retryCount: 0,
						})
						.onConflictDoNothing({
							target: [
								fiscalReceiptQueue.organizationId,
								fiscalReceiptQueue.clientMutationId,
							],
						});
				}

				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: true,
						status: "success",
						paymentId: insertedPayment?.id || lockedPayment?.id,
						amount: Number(lockedTx.amountKopecks),
					},
				};
			}

			// 5. Failed / Declined — never roll back already settled/paid transaction
			if (isSberSettledOrPaid(lockedTx.status) || lockedPayment?.status === "paid") {
				return {
					statusCode: 200 as const,
					body: {
						success: true,
						processed: false,
						reason: "already_processed",
						status: lockedTx.status,
						paymentId: lockedPayment?.id,
					},
				};
			}

			await tx
				.update(sberbankTransactions)
				.set({
					status: "failed",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(sberbankTransactions.id, lockedTx.id),
						eq(sberbankTransactions.organizationId, lockedTx.organizationId),
					),
				);

			return {
				statusCode: 200 as const,
				body: {
					success: true,
					processed: true,
					status: "failed",
				},
			};
		});

		return reply.status(outcome.statusCode).send(outcome.body);
		},
	});
}
