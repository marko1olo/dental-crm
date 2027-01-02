import type { FastifyRequest, FastifyReply } from "fastify";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { kopecksToRubles } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { resolveSberOrderOrganizationId } from "../../../security/publicTokenResolver.js";
import {
	fiscalReceiptQueue,
	generatedDocuments,
	organizations,
	patientInvoices,
	payments,
	paymentExecutionSagas,
	sberbankTransactions,
	users,
	visits,
} from "../../../db/schema.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { parseStrictKopecksBigInt } from "../../../lib/moneyBigint.js";
import { PENDING_REFUND_SAGA_STATES } from "../../../services/acquiring/acquiringGatewayService.js";
import { resolveDuplicatePaymentAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
} from "../../../services/finance/accountingPeriodsService.js";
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

export async function ensureSberAccountingPeriodOpenInTx(
	tx: TenantDb,
	orgId: string,
	operationDate: Date,
): Promise<
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly statusCode: 409;
			readonly body: { readonly error: "AccountingPeriodClosed"; readonly message: string };
	  }
> {
	try {
		await assertAccountingPeriodOpen(tx, orgId, operationDate);
		return { ok: true };
	} catch (err: unknown) {
		if (err instanceof AccountingPeriodClosedError) {
			return {
				ok: false,
				statusCode: 409,
				body: {
					error: "AccountingPeriodClosed",
					message: err.message,
				},
			};
		}
		throw err;
	}
}

/** SSOT lookup matching Sberbank POS, legacy Sberbank, and acquiring gateway payment rows. */
export function buildSberPaymentLookupPredicates(orderId: string) {
	return or(
		eq(payments.clientMutationId, `sberpos:${orderId}`),
		eq(payments.clientMutationId, `sberbank:${orderId}`),
		eq(payments.clientMutationId, `acquiring:sberbank:${orderId}`),
	);
}

export async function hasPendingSberRefundSagaInTx(
	tx: TenantDb,
	orgId: string,
	orderId: string,
	origPaymentId: string | null | undefined,
): Promise<boolean> {
	const pendingStates = Array.from(PENDING_REFUND_SAGA_STATES);
	const predicates = [
		eq(paymentExecutionSagas.providerOrderId, orderId),
		sql`${paymentExecutionSagas.clientMutationId} LIKE ${`sberpos:${orderId}:refund%`}`,
		sql`${paymentExecutionSagas.clientMutationId} LIKE ${`sberbank:${orderId}:refund%`}`,
		sql`${paymentExecutionSagas.clientMutationId} LIKE ${`acquiring:sberbank:${orderId}:refund:%`}`,
	];
	if (origPaymentId) {
		predicates.push(eq(paymentExecutionSagas.paymentId, origPaymentId));
	}
	const [row] = await tx
		.select({ id: paymentExecutionSagas.id })
		.from(paymentExecutionSagas)
		.where(
			and(
				eq(paymentExecutionSagas.organizationId, orgId),
				eq(paymentExecutionSagas.operationKind, "refund"),
				inArray(paymentExecutionSagas.state, pendingStates),
				or(...predicates),
			),
		)
		.limit(1);
	return Boolean(row);
}

export async function sumSberPriorRefundsKopecksInTx(
	tx: TenantDb,
	orgId: string,
	orderId: string,
	origPaymentId: string | null | undefined,
): Promise<bigint> {
	const matchPredicates = [
		sql`${payments.clientMutationId} LIKE ${`sberpos:${orderId}:refund%`}`,
		sql`${payments.clientMutationId} LIKE ${`sberbank:${orderId}:refund%`}`,
		sql`${payments.clientMutationId} LIKE ${`acquiring:sberbank:${orderId}:refund:%`}`,
	];
	if (origPaymentId) {
		matchPredicates.unshift(eq(payments.parentPaymentId, origPaymentId));
	}
	const [sumRow] = await tx
		.select({
			totalRefundedKop: sql<string>`coalesce(sum(-${payments.amountKopecks}), 0)::text`,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, orgId),
				sql`${payments.amountKopecks} < 0`,
				inArray(payments.status, ["refunded", "paid"]),
				or(...matchPredicates),
			),
		);
	return parseStrictKopecksBigInt(
		sumRow?.totalRefundedKop ?? "0",
		"sberWebhook.priorRefundsKopecks",
		{ allowNegative: false },
	);
}

export async function validateSberInvoiceInTx(
	tx: TenantDb,
	orgId: string,
	invoiceId: string | null | undefined,
	patientId: string,
	options: { readonly requireOpenForSale: boolean; readonly allowAlreadyPaid?: boolean | undefined },
): Promise<
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly statusCode: 400 | 404 | 409;
			readonly body: { readonly error: string; readonly message: string };
	  }
> {
	const trimmed = invoiceId?.trim();
	if (!trimmed) {
		return { ok: true };
	}
	if (!isValidUuid(trimmed)) {
		return {
			ok: false,
			statusCode: 400,
			body: {
				error: "InvalidInvoiceId",
				message: `Некорректный формат идентификатора счёта '${trimmed}'. Ожидается UUID.`,
			},
		};
	}
	const [invoice] = await tx
		.select({
			id: patientInvoices.id,
			patientId: patientInvoices.patientId,
			status: patientInvoices.status,
		})
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, orgId),
				eq(patientInvoices.id, trimmed),
			),
		)
		.limit(1);
	if (!invoice) {
		return {
			ok: false,
			statusCode: 404,
			body: {
				error: "InvoiceNotFound",
				message: `Счёт с ID '${trimmed}' не найден в клинике.`,
			},
		};
	}
	if (invoice.patientId !== patientId) {
		return {
			ok: false,
			statusCode: 409,
			body: {
				error: "InvoicePatientMismatch",
				message: "Указанный счёт принадлежит другому пациенту.",
			},
		};
	}
	if (options.requireOpenForSale) {
		const st = (invoice.status ?? "").trim().toLowerCase();
		const blocked =
			st === "voided" ||
			st === "cancelled" ||
			st === "refunded" ||
			(st === "paid" && !options.allowAlreadyPaid);
		if (blocked) {
			return {
				ok: false,
				statusCode: 409,
				body: {
					error: "InvoiceNotPayable",
					message: `Счёт находится в статусе '${invoice.status}' и не может быть оплачен.`,
				},
			};
		}
	}
	return { ok: true };
}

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
		.select({ signatoryName: organizations.signatoryName })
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

	// Never leak the clinic's own email into FFD tag 1008 (buyer contact).
	const customerContact = params.payloadContact?.trim() || patientContact || "";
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

		// Pessimistically lock payments row for this order (sberpos:, sberbank:, acquiring:sberbank:)
		const clientMutationId = `sberpos:${lockedTx.orderId}`;
		const [lockedPayment] = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orderOrgResolution.organizationId),
					buildSberPaymentLookupPredicates(lockedTx.orderId),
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

			const periodCheck = await ensureSberAccountingPeriodOpenInTx(
				tx,
				lockedTx.organizationId,
				new Date(),
			);
			if (!periodCheck.ok) {
				return { statusCode: periodCheck.statusCode, body: periodCheck.body };
			}

			const hasPendingSaga = await hasPendingSberRefundSagaInTx(
				tx,
				lockedTx.organizationId,
				lockedTx.orderId,
				lockedPayment?.id,
			);
			if (hasPendingSaga) {
				return {
					statusCode: 409,
					body: {
						error: "RefundInProgress",
						message: "Возврат по этому заказу уже выполняется или ожидает сверки с банком.",
					},
				};
			}

			const alreadyRefundedKop = await sumSberPriorRefundsKopecksInTx(
				tx,
				lockedTx.organizationId,
				lockedTx.orderId,
				lockedPayment?.id,
			);
			const origAmountKop =
				lockedPayment?.amountKopecks !== null &&
				lockedPayment?.amountKopecks !== undefined &&
				lockedPayment.amountKopecks > 0n
					? lockedPayment.amountKopecks
					: lockedTx.amountKopecks;
			const remainingRefundKop =
				origAmountKop > alreadyRefundedKop ? origAmountKop - alreadyRefundedKop : 0n;

			if (remainingRefundKop <= 0n) {
				await tx
					.update(sberbankTransactions)
					.set({ status: rawStatus === "REFUNDED" ? "REFUNDED" : "REVERSED", updatedAt: new Date() })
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
						processed: false,
						reason: "already_refunded",
						status: rawStatus === "REFUNDED" ? "REFUNDED" : "REVERSED",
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
				const refundPaymentMethod: "card" | "online" =
					refundTargetPayment?.method === "online" ? "online" : "card";
				const refundKopecks = requireSafeKopecksNumber(
					remainingRefundKop,
					"sberWebhook.remainingRefundKopecks",
				);
				let refundLedgerPaymentId = refundTargetPayment?.id ?? null;
				let insertedNewCounterRow = true;
				const returnReceiptMutationId =
					alreadyRefundedKop > 0n
						? `${clientMutationId}:return:final`
						: `${clientMutationId}:return`;

				if (refundTargetPayment) {
					if (alreadyRefundedKop > 0n && refundTargetPayment.status === "paid") {
						const [counterRow] = await tx
							.insert(payments)
							.values({
								organizationId: lockedTx.organizationId,
								patientId: lockedTx.patientId,
								visitId: lockedTx.visitId || null,
								documentId: lockedTx.documentId || null,
								parentPaymentId: refundTargetPayment.id,
								invoiceId:
									lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId)
										? lockedTx.invoiceId
										: null,
								method: refundPaymentMethod,
								status: "refunded",
								amountKopecks: -remainingRefundKop,
								paidAt: new Date(),
								clientMutationId: `${clientMutationId}:refund:webhook`,
								fiscalReceipt: {
									operationType: "income_return",
									provider: "sber_pos",
								},
								note: `Окончательный возврат Sberbank POS (${lockedTx.orderId}) с учётом прошлых частичных возвратов`,
							})
							.onConflictDoNothing({
								target: [payments.organizationId, payments.clientMutationId],
							})
							.returning({ id: payments.id });
						if (counterRow) {
							refundLedgerPaymentId = counterRow.id;
						} else {
							insertedNewCounterRow = false;
						}
					}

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

				if (
					refundTargetPayment &&
					refundTargetPayment.status === "paid" &&
					insertedNewCounterRow
				) {
					await applyAcquiringCashboxLedgerInTx(tx, {
						organizationId: lockedTx.organizationId,
						direction: "refund",
						amountKopecks: refundKopecks,
						paymentMethod: refundPaymentMethod,
						patientId: lockedTx.patientId,
						paymentId: refundLedgerPaymentId ?? refundTargetPayment.id,
						invoiceId: lockedTx.invoiceId,
						reasonText: `Возврат оплаты Sberbank POS (${lockedTx.orderId})`,
						sourceTag:
							alreadyRefundedKop > 0n
								? `${clientMutationId}:refund:webhook`
								: clientMutationId,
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
						clientMutationId: returnReceiptMutationId,
						customerContact: fiscalMeta.customerContact,
						cashierFullName: fiscalMeta.cashierFullName,
						operationType: "income_return",
						taxationSystem: fiscalMeta.taxationSystem,
						electronicCardKopecks: refundPaymentMethod === "card" ? refundKopecks : 0,
						sbpKopecks: refundPaymentMethod === "online" ? refundKopecks : 0,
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
							paymentId: refundLedgerPaymentId ?? refundTargetPayment.id,
							visitId: lockedTx.visitId || null,
							clientMutationId: returnReceiptMutationId,
							receiptType: "income_return",
							status: "pending_print",
							payloadJson: {
								...refundFfdPayload,
								clientMutationId: returnReceiptMutationId,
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

			const periodCheck = await ensureSberAccountingPeriodOpenInTx(
				tx,
				lockedTx.organizationId,
				new Date(),
			);
			if (!periodCheck.ok) {
				return { statusCode: periodCheck.statusCode, body: periodCheck.body };
			}

			const resolvedInvoiceId =
				lockedTx.invoiceId && isValidUuid(lockedTx.invoiceId) ? lockedTx.invoiceId : null;
			const invoiceCheck = await validateSberInvoiceInTx(
				tx,
				lockedTx.organizationId,
				resolvedInvoiceId,
				lockedTx.patientId,
				{ requireOpenForSale: true, allowAlreadyPaid: true },
			);
			if (!invoiceCheck.ok) {
				return { statusCode: invoiceCheck.statusCode, body: invoiceCheck.body };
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
