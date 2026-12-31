import { buildCanonicalRefundPaymentAmounts } from "@dental/shared";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { recordAuditWithMetaInTx, serializeAuditMetaKopecks } from "../../db/auditQuery.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	fiscalReceiptQueue,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	treatmentItems,
	visits,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	mergeSagaLastErrorPreservingOwner,
	PENDING_REFUND_SAGA_STATES,
	resolveOriginalPaymentFiscalizationOwnerInTx,
} from "../../services/acquiring/acquiringGatewayService.js";
import { resolveDuplicatePaymentAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
	createPayrollClawbackAdjustmentForClosedPeriodRefund,
} from "../../services/finance/accountingPeriodsService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../services/kkt/resolveCashierFullName.js";
import { onPaymentRefundedForTaxInTx } from "../../services/medlegal/taxDeductionModules/taxDeductionCorrectionService.js";
import { syncRefundToAttributionInTx } from "../../services/revenue/attribution/revenueAttributionEngine.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { applyAcquiringCashboxLedgerInTx } from "../cashbox/cashlessAcquiringLedger.js";
import {
	resolveAcquiringFiscalTaxationInTx,
} from "../sberbankRoutes/fiscalTaxation.js";
import {
	isSberTerminalRefundedOrReversed,
	reconcileAcquiringRefundInDb,
} from "../sberbankRoutes/sberbankUtils.js";
import type { ProcessSbpWebhookResult } from "./sbpWebhookTypes.js";

const webhookRefundLogger = createApiLogger("sbpWebhookRefund");

/** Handles full or partial refund operation in SBP webhook */
export async function handleSbpWebhookRefund(params: {
	tx: TenantDb;
	orgId: string;
	lockedSberTx?: typeof sberbankTransactions.$inferSelect | undefined;
	lockedPayment?: typeof payments.$inferSelect | undefined;
	incomingAmountKopecks?: number | null | undefined;
	providerRefundId?: string | undefined;
}): Promise<ProcessSbpWebhookResult> {
	const {
		tx,
		orgId,
		lockedSberTx,
		lockedPayment,
		incomingAmountKopecks,
		providerRefundId,
	} = params;
	const refundDate = new Date();
	const cleanProviderRefundId = providerRefundId?.trim() || undefined;

	const txAlreadyRefunded = Boolean(
		lockedSberTx && isSberTerminalRefundedOrReversed(lockedSberTx.status),
	);
	const paymentAlreadyRefunded = lockedPayment?.status === "refunded";

	// Sync sberbankTransactions if payment was already refunded manually while bank TX stayed "paid"/"success".
	if (paymentAlreadyRefunded && lockedSberTx && !txAlreadyRefunded) {
		await tx
			.update(sberbankTransactions)
			.set({ status: "refunded", updatedAt: refundDate })
			.where(
				and(
					eq(sberbankTransactions.id, lockedSberTx.id),
					eq(sberbankTransactions.organizationId, orgId),
				),
			);
		return {
			statusCode: 200,
			body: {
				success: true,
				processed: true,
				reason: "sber_tx_synced",
				status: "REFUNDED",
				paymentId: lockedPayment.id,
			},
		};
	}

	if (
		(txAlreadyRefunded || paymentAlreadyRefunded) &&
		lockedPayment?.status !== "paid"
	) {
		return {
			statusCode: 200,
			body: {
				success: true,
				processed: false,
				reason: "already_refunded",
				status: "REFUNDED",
				paymentId: lockedPayment?.id ?? undefined,
			},
		};
	}

	if (lockedPayment?.status === "paid") {
		try {
			await assertAccountingPeriodOpen(tx, orgId, refundDate);
		} catch (err: unknown) {
			if (err instanceof AccountingPeriodClosedError) {
				return {
					statusCode: 409,
					body: {
						error: err.code,
						message: err.message,
					},
				};
			}
			throw err;
		}
	}

	const resolvedRefundInvoiceId =
		lockedSberTx?.invoiceId ??
		lockedPayment?.invoiceId ??
		lockedPayment?.documentId ??
		null;
	const visitIdToReconcile = lockedPayment?.visitId ?? lockedSberTx?.visitId ?? null;
	let isFullRefund = true;
	let effectiveRefundPaymentId: string | undefined;

	const closeMatchingSbpPendingRefundSaga = async (
		matchedRefundPaymentId: string | undefined,
		refundKopForMatch: bigint,
	): Promise<void> => {
		const orderIdsToMatch: string[] = [];
		if (lockedSberTx?.orderId) orderIdsToMatch.push(lockedSberTx.orderId);
		if (lockedPayment?.clientMutationId) {
			const mut = lockedPayment.clientMutationId.trim();
			orderIdsToMatch.push(mut.startsWith("sbp:") ? mut.slice(4) : mut);
		}
		const targetConds = [];
		if (lockedPayment?.id) targetConds.push(eq(paymentExecutionSagas.paymentId, lockedPayment.id));
		if (orderIdsToMatch.length > 0) {
			targetConds.push(inArray(paymentExecutionSagas.providerOrderId, orderIdsToMatch));
		}
		if (targetConds.length === 0) return;

		const pendingSagas = await tx
			.select()
			.from(paymentExecutionSagas)
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, orgId),
					eq(paymentExecutionSagas.operationKind, "refund"),
					inArray(paymentExecutionSagas.state, Array.from(PENDING_REFUND_SAGA_STATES)),
					targetConds.length === 1 ? targetConds[0] : or(...targetConds),
				),
			)
			.orderBy(asc(paymentExecutionSagas.createdAt), asc(paymentExecutionSagas.id));
		const matchedSaga = cleanProviderRefundId
			? pendingSagas.find((s) => s.providerTrxId === cleanProviderRefundId) ??
				pendingSagas.find((s) => !s.providerTrxId && s.amountKopecks === refundKopForMatch)
			: pendingSagas.find((s) => s.amountKopecks === refundKopForMatch);
		if (!matchedSaga) return;
		await tx
			.update(paymentExecutionSagas)
			.set({
				state: "COMPLETED",
				...(cleanProviderRefundId ? { providerTrxId: cleanProviderRefundId } : {}),
				...(matchedRefundPaymentId ? { paymentId: matchedRefundPaymentId } : {}),
				lastError: mergeSagaLastErrorPreservingOwner(matchedSaga.lastError, null),
				updatedAt: refundDate,
			})
			.where(
				and(
					eq(paymentExecutionSagas.organizationId, orgId),
					eq(paymentExecutionSagas.id, matchedSaga.id),
				),
			);
	};

	if (lockedPayment?.status === "paid") {
		const origKopBig =
			lockedPayment.amountKopecks !== null && lockedPayment.amountKopecks > 0n
				? lockedPayment.amountKopecks
				: (lockedSberTx?.amountKopecks ?? 0n);
		const refTag = `[ref:${lockedPayment.id}]`;
		const [priorRefundAgg] = await tx
			.select({
				total: sql<string>`coalesce(sum(abs(${payments.amountKopecks})), 0)::text`,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					sql`${payments.amountKopecks} < 0`,
					or(
						eq(payments.parentPaymentId, lockedPayment.id),
						sql`${payments.note} like ${`%${refTag}%`}`,
					),
				),
			);
		const alreadyRefundedKop = priorRefundAgg?.total ? BigInt(priorRefundAgg.total) : 0n;
		const remainingKop = origKopBig > alreadyRefundedKop ? origKopBig - alreadyRefundedKop : 0n;

		const requestedRefundKop =
			incomingAmountKopecks !== null && incomingAmountKopecks !== undefined
				? BigInt(incomingAmountKopecks)
				: remainingKop > 0n
					? remainingKop
					: origKopBig;

		if (
			requestedRefundKop <= 0n ||
			(origKopBig > 0n && alreadyRefundedKop + requestedRefundKop > origKopBig)
		) {
			webhookRefundLogger.warn(
				{
					organizationId: orgId,
					paymentId: lockedPayment.id,
					origKop: origKopBig.toString(),
					alreadyRefundedKop: alreadyRefundedKop.toString(),
					requestedRefundKop: requestedRefundKop.toString(),
				},
				"Rejected SBP webhook refund: amount out of bounds",
			);
			return {
				statusCode: 400,
				body: {
					error: "AmountMismatch",
					message: "Сумма возврата в уведомлении СБП превышает доступный остаток платежа или некорректна.",
				},
			};
		}

		isFullRefund = origKopBig <= 0n || alreadyRefundedKop + requestedRefundKop >= origKopBig;
		const baseMutationId = lockedPayment.clientMutationId ?? `sbp:${lockedPayment.id}`;
		const refundMutationId = cleanProviderRefundId
			? `${baseMutationId}:refund:wh:${cleanProviderRefundId}`
			: `${baseMutationId}:refund:wh:${requestedRefundKop.toString()}`;

		// Deduplicate repeat webhook deliveries by providerRefundId or deterministic clientMutationId.
		const [existingByMut] = await tx
			.select({ id: payments.id })
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, orgId),
					eq(payments.clientMutationId, refundMutationId),
				),
			)
			.limit(1);
		const existingByProviderId = cleanProviderRefundId
			? (
					await tx
						.select({ id: payments.id })
						.from(payments)
						.where(
							and(
								eq(payments.organizationId, orgId),
								eq(payments.parentPaymentId, lockedPayment.id),
								sql`${payments.fiscalReceipt}->>'providerRefundId' = ${cleanProviderRefundId}`,
							),
						)
						.limit(1)
				)[0]
			: undefined;
		const duplicateRefund = existingByMut ?? existingByProviderId;
		if (duplicateRefund) {
			await closeMatchingSbpPendingRefundSaga(duplicateRefund.id, requestedRefundKop);
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_refunded",
					status: isFullRefund ? "REFUNDED" : "PAID",
					paymentId: duplicateRefund.id,
				},
			};
		}

		const canonicalRefundAmounts = buildCanonicalRefundPaymentAmounts(requestedRefundKop);
		const [insertedRefundRow] = await tx
			.insert(payments)
			.values({
				organizationId: orgId,
				clinicId: lockedPayment.clinicId,
				patientId: lockedPayment.patientId,
				visitId: lockedPayment.visitId,
				documentId: lockedPayment.documentId,
				invoiceId: lockedPayment.invoiceId,
				parentPaymentId: lockedPayment.id,
				method: "online",
				status: canonicalRefundAmounts.status,
				amountKopecks: canonicalRefundAmounts.amountKopecks,
				paidAt: refundDate,
				clientMutationId: refundMutationId,
				fiscalReceipt: {
					operationType: "income_return",
					provider: "sbp",
					...(cleanProviderRefundId ? { providerRefundId: cleanProviderRefundId } : {}),
				},
				note: `Возврат оплаты через СБП QR (${lockedSberTx?.orderId ?? lockedPayment.id}) [ref:${lockedPayment.id}]`,
			})
			.onConflictDoNothing({
				target: [payments.organizationId, payments.clientMutationId],
			})
			.returning({ id: payments.id });

		if (!insertedRefundRow) {
			await closeMatchingSbpPendingRefundSaga(undefined, requestedRefundKop);
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_refunded",
					status: isFullRefund ? "REFUNDED" : "PAID",
					paymentId: lockedPayment.id,
				},
			};
		}

		effectiveRefundPaymentId = insertedRefundRow.id;
		const refundKopecks = requireSafeKopecksNumber(
			requestedRefundKop,
			"sbpWebhookRefund.refundKopecks",
		);

		if (isFullRefund) {
			await tx
				.update(payments)
				.set({
					status: "refunded",
					fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.id, lockedPayment.id),
					),
				);
		}

		if (lockedSberTx && isFullRefund) {
			await tx
				.update(sberbankTransactions)
				.set({ status: "refunded", updatedAt: refundDate })
				.where(
					and(
						eq(sberbankTransactions.id, lockedSberTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
		}

		await applyAcquiringCashboxLedgerInTx(tx, {
			organizationId: orgId,
			direction: "refund",
			amountKopecks: requestedRefundKop,
			paymentMethod: "online",
			patientId: lockedPayment.patientId,
			paymentId: insertedRefundRow.id,
			invoiceId: resolvedRefundInvoiceId,
			reasonText: `Возврат оплаты через СБП QR (${lockedSberTx?.orderId ?? lockedPayment.id})`,
			sourceTag: refundMutationId,
		});

		const fiscalOwner = await resolveOriginalPaymentFiscalizationOwnerInTx(
			tx,
			orgId,
			lockedPayment.id,
			lockedPayment.fiscalReceipt,
		);
		const isAcquirerFiscalized = fiscalOwner === "acquirer_cloud_kkt";

		if (!isAcquirerFiscalized) {
			const refundReceiptMutId = `${refundMutationId}:return`;
			const taxation = await resolveAcquiringFiscalTaxationInTx(tx, orgId);
			const [refundPatient] = await tx
				.select({ phone: patients.phone, email: patients.email })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						eq(patients.id, lockedPayment.patientId),
					),
				)
				.limit(1);
			const resolvedContact =
				refundPatient?.phone?.trim() || refundPatient?.email?.trim() || null;
			const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);

			const ffdRefundPayload = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: lockedPayment.patientId,
				visitId: lockedPayment.visitId ?? lockedSberTx?.visitId ?? undefined,
				invoiceId: resolvedRefundInvoiceId ?? undefined,
				clientMutationId: refundReceiptMutId,
				operationType: "income_return",
				taxationSystem: taxation.taxationSystem,
				cashierFullName,
				customerContact: resolvedContact,
				sbpKopecks: refundKopecks,
				totalKopecks: refundKopecks,
				items: [
					{
						name: "Возврат оплаты через СБП QR",
						priceKopecks: refundKopecks,
						quantity: 1,
						amountKopecks: refundKopecks,
						subject: "service",
						method: "full_payment",
						vatRate: taxation.vatRate,
						measure: "piece",
					},
				],
			});
			await tx
				.insert(fiscalReceiptQueue)
				.values({
					organizationId: orgId,
					paymentId: insertedRefundRow.id,
					visitId: lockedPayment.visitId ?? lockedSberTx?.visitId ?? null,
					clientMutationId: refundReceiptMutId,
					receiptType: "income_return",
					status: "pending_print",
					payloadJson: {
						...ffdRefundPayload,
						clientMutationId: refundReceiptMutId,
						originalPaymentId: lockedPayment.id,
						invoiceId: resolvedRefundInvoiceId,
						...(cleanProviderRefundId ? { providerRefundId: cleanProviderRefundId } : {}),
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

		await syncRefundToAttributionInTx(tx, orgId, {
			originalPaymentId: lockedPayment.id,
			refundAmountKopecks: refundKopecks,
		});
		await onPaymentRefundedForTaxInTx(tx, {
			organizationId: orgId,
			originalPaymentId: lockedPayment.id,
			refundPaymentId: insertedRefundRow.id,
			refundAmountKopecks: refundKopecks,
			actorUserId: null,
			reason: `Автоматическая корректировка при возврате СБП (${lockedSberTx?.orderId ?? lockedPayment.id})`,
		});

		if (lockedPayment.paidAt) {
			let resolvedDoctorId: string | null = null;
			if (visitIdToReconcile) {
				const [visitRow] = await tx
					.select({ appointmentId: visits.appointmentId })
					.from(visits)
					.where(and(eq(visits.id, visitIdToReconcile), eq(visits.organizationId, orgId)))
					.limit(1);
				if (visitRow?.appointmentId) {
					const [apptRow] = await tx
						.select({ doctorUserId: appointments.doctorUserId })
						.from(appointments)
						.where(
							and(
								eq(appointments.id, visitRow.appointmentId),
								eq(appointments.organizationId, orgId),
							),
						)
						.limit(1);
					resolvedDoctorId = apptRow?.doctorUserId ?? null;
				}
			}
			if (!resolvedDoctorId && resolvedRefundInvoiceId) {
				const [tiRow] = await tx
					.select({ doctorId: treatmentItems.plannedDoctorUserId })
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							eq(treatmentItems.invoiceId, resolvedRefundInvoiceId),
						),
					)
					.limit(1);
				resolvedDoctorId = tiRow?.doctorId ?? null;
			}
			await createPayrollClawbackAdjustmentForClosedPeriodRefund(tx, {
				organizationId: orgId,
				originalPaymentId: lockedPayment.id,
				refundPaymentId: insertedRefundRow.id,
				invoiceId: resolvedRefundInvoiceId,
				doctorId: resolvedDoctorId,
				originalPaidAt: new Date(lockedPayment.paidAt),
				refundDate,
				refundAmountKopecks: refundKopecks,
				reason: `Корректировка удержания комиссии при возврате СБП (${lockedSberTx?.orderId ?? lockedPayment.id})`,
			});
		}

		await closeMatchingSbpPendingRefundSaga(insertedRefundRow.id, requestedRefundKop);

		await recordAuditWithMetaInTx(tx, orgId, {
			entityType: "payment",
			entityId: insertedRefundRow.id,
			action: "payment_refund",
			reason: `sbp_webhook_refund; amountKopecks=${refundKopecks}; isFullRefund=${isFullRefund}`,
			actorUserId: null,
			patientId: lockedPayment.patientId,
			meta: {
				source: "sbp_webhook",
				amountKopecks: refundKopecks,
				originalPaymentId: lockedPayment.id,
				...(cleanProviderRefundId ? { providerRefundId: cleanProviderRefundId } : {}),
				oldState: {
					paymentId: lockedPayment.id,
					status: lockedPayment.status,
					amountKopecks: serializeAuditMetaKopecks(lockedPayment.amountKopecks),
				},
				newState: {
					refundPaymentId: insertedRefundRow.id,
					status: "refunded",
					amountKopecks: -refundKopecks,
					isFullRefund,
					sberTxStatus: lockedSberTx && isFullRefund ? "refunded" : lockedSberTx?.status ?? null,
					acquirerFiscalizedSkippedLocalKkt: isAcquirerFiscalized,
				},
			},
		});

		if (visitIdToReconcile) {
			const visitIdForMargin = visitIdToReconcile;
			onTenantTxCommit(() => {
				void enqueueVisitUnitMarginRecompute(
					orgId,
					visitIdForMargin,
					`sbp_webhook_refund:${insertedRefundRow.id}`,
				).catch((err: unknown) => {
					webhookRefundLogger.warn(
						{ err: safeLogError(err), organizationId: orgId, visitId: visitIdForMargin },
						"Failed to enqueue unit margin recompute after SBP webhook refund",
					);
				});
			});
		}
	} else {
		// No paid payment row exists (e.g. bank tx only or already non-paid state).
		if (lockedSberTx) {
			await tx
				.update(sberbankTransactions)
				.set({ status: "refunded", updatedAt: refundDate })
				.where(
					and(
						eq(sberbankTransactions.id, lockedSberTx.id),
						eq(sberbankTransactions.organizationId, orgId),
					),
				);
		}
		if (lockedPayment && lockedPayment.status !== "refunded") {
			await tx
				.update(payments)
				.set({
					status: "refunded",
					fiscalReceipt: sql`jsonb_set(coalesce(${payments.fiscalReceipt}, '{}'::jsonb), '{refundedInPlace}', 'true'::jsonb)`,
					updatedAt: refundDate,
				})
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.id, lockedPayment.id),
					),
				);
		}
		const fallbackKop =
			incomingAmountKopecks !== null && incomingAmountKopecks !== undefined
				? BigInt(incomingAmountKopecks)
				: (lockedSberTx?.amountKopecks ?? 0n);
		await closeMatchingSbpPendingRefundSaga(undefined, fallbackKop);
	}

	await reconcileAcquiringRefundInDb(tx, orgId, {
		invoiceId: resolvedRefundInvoiceId,
		visitId: visitIdToReconcile,
	});

	if (isFullRefund) {
		const resolvedOrderIds: string[] = [];
		if (lockedSberTx?.orderId) resolvedOrderIds.push(lockedSberTx.orderId);
		if (lockedSberTx?.id) resolvedOrderIds.push(lockedSberTx.id);
		let strippedMutationOrderId: string | undefined;
		if (lockedPayment?.clientMutationId) {
			const mutId = lockedPayment.clientMutationId.trim();
			strippedMutationOrderId = mutId.startsWith("sbp:") ? mutId.slice(4) : mutId;
			if (strippedMutationOrderId.length > 0) {
				resolvedOrderIds.push(strippedMutationOrderId);
			}
		}
		const refLabel =
			lockedSberTx?.orderId ?? strippedMutationOrderId ?? lockedPayment?.id ?? "операция";
		await resolveDuplicatePaymentAlertInTx(tx, {
			organizationId: orgId,
			invoiceId: resolvedRefundInvoiceId,
			orderIds: resolvedOrderIds,
			resolutionNote: `Возврат СБП подтверждён — задача закрыта (${refLabel})`,
		});
	}

	return {
		statusCode: 200,
		body: {
			success: true,
			processed: true,
			status: isFullRefund ? "REFUNDED" : "PAID",
			...(effectiveRefundPaymentId ? { paymentId: effectiveRefundPaymentId } : {}),
		},
	};
}
