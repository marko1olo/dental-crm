import { kopecksToRubles, parseStrictFiniteNumber, rublesToKopecks } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { onTenantTxCommit, type TenantDb } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	generatedDocuments,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	visits,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	AccountingPeriodClosedError,
	assertAccountingPeriodOpen,
} from "../../services/finance/accountingPeriodsService.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { resolveEffectiveCashierFullName } from "../../services/kkt/resolveCashierFullName.js";
import { resolveOriginalPaymentFiscalizationOwnerInTx } from "../../services/acquiring/acquiringGatewayService.js";
import { enqueueVisitUnitMarginRecompute } from "../../services/supplyEdo/unitEconomicsMaterializer.js";
import { TaskQueueService } from "../../services/tasks/TaskQueueService.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { applyAcquiringCashboxLedgerInTx } from "../cashbox/cashlessAcquiringLedger.js";
import { reconcileInvoiceBalanceInDb } from "../payments/sberWebhook/paymentStateTransition.js";
import type { ProcessSbpWebhookResult } from "./sbpWebhookTypes.js";
import type { SbpWebhookTargetContext } from "./types.js";

const webhookSuccessLogger = createApiLogger("sbpWebhookSuccess");

/** Handles successful SBP payment settlement */
export async function handleSbpWebhookSuccess(params: {
	tx: TenantDb;
	orgId: string;
	operationId: string;
	mutationId: string;
	targetContext: SbpWebhookTargetContext;
	payload: Record<string, unknown>;
	incomingAmountKopecks: number | null;
	lockedSberTx?: typeof sberbankTransactions.$inferSelect | undefined;
	lockedPayment?: typeof payments.$inferSelect | undefined;
}): Promise<ProcessSbpWebhookResult> {
	const {
		tx,
		orgId,
		operationId,
		mutationId,
		targetContext,
		payload,
		incomingAmountKopecks,
		lockedSberTx,
		lockedPayment,
	} = params;

	const txStatusUpper = lockedSberTx?.status?.toUpperCase();
	if (
		txStatusUpper === "REFUNDED" ||
		txStatusUpper === "REVERSED" ||
		lockedPayment?.status === "refunded"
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

	if (
		txStatusUpper === "FAILED" ||
		txStatusUpper === "CANCELED" ||
		txStatusUpper === "CANCELLED" ||
		txStatusUpper === "DISPUTE"
	) {
		return {
			statusCode: 200,
			body: {
				success: true,
				processed: false,
				reason: "already_canceled",
				status: "FAILED",
				paymentId: lockedPayment?.id ?? undefined,
			},
		};
	}

	if ((lockedSberTx && lockedSberTx.status === "success") || (lockedPayment && lockedPayment.status === "paid")) {
		return {
			statusCode: 200,
			body: { success: true, processed: false, reason: "already_processed", status: "PAID", paymentId: lockedPayment?.id ?? undefined },
		};
	}

	const effectivePatientId = targetContext.patientId || lockedSberTx?.patientId || (payload.patientId ? String(payload.patientId) : null);
	if (!effectivePatientId || !isValidUuid(effectivePatientId)) {
		return {
			statusCode: 400,
			body: { error: "MissingPatientId", message: "Не удалось определить пациента для разноски платежа СБП." },
		};
	}

	const [patientRow] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.id, effectivePatientId), eq(patients.organizationId, orgId)))
		.limit(1);
	if (!patientRow) {
		return {
			statusCode: 404,
			body: { error: "PatientNotFound", message: "Пациент не принадлежит клинике." },
		};
	}

	let targetInvoiceId =
		targetContext.invoiceId ||
		lockedSberTx?.invoiceId ||
		lockedPayment?.invoiceId ||
		null;
	if (!targetInvoiceId && lockedPayment?.documentId && isValidUuid(lockedPayment.documentId)) {
		const [docAsInvoice] = await tx
			.select({ id: patientInvoices.id })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, lockedPayment.documentId),
					eq(patientInvoices.organizationId, orgId),
				),
			)
			.limit(1);
		if (docAsInvoice) {
			targetInvoiceId = docAsInvoice.id;
		}
	}
	let resolvedInvoiceClinicId: string | null = null;
	if (targetInvoiceId && isValidUuid(targetInvoiceId)) {
		const [invRow] = await tx
			.select({
				id: patientInvoices.id,
				patientId: patientInvoices.patientId,
				clinicId: patientInvoices.clinicId,
			})
			.from(patientInvoices)
			.where(and(eq(patientInvoices.id, targetInvoiceId), eq(patientInvoices.organizationId, orgId)))
			.limit(1);
		if (!invRow || invRow.patientId !== effectivePatientId) {
			return {
				statusCode: 403,
				body: { error: "ForbiddenInvoice", message: "Счёт не найден или принадлежит другому пациенту клиники." },
			};
		}
		resolvedInvoiceClinicId = invRow.clinicId ?? null;
	}

	const settlementDate = new Date();
	try {
		await assertAccountingPeriodOpen(tx, orgId, settlementDate);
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

	let rawPayloadKop = 0;
	if (payload.amountKopecks !== undefined && payload.amountKopecks !== null) {
		if (typeof payload.amountKopecks === "string" && /^\d+$/.test(payload.amountKopecks.trim())) {
			rawPayloadKop = requireSafeKopecksNumber(
				BigInt(payload.amountKopecks.trim()),
				"sbpWebhookSuccess.payload.amountKopecks",
			);
		} else {
			const parsedKop = parseStrictFiniteNumber(payload.amountKopecks);
			if (parsedKop !== null && Number.isSafeInteger(parsedKop) && parsedKop > 0) {
				rawPayloadKop = parsedKop;
			}
		}
	}
	const effectiveAmountKopecks =
		targetContext.amountKopecks ??
		incomingAmountKopecks ??
		rawPayloadKop;
	const parsedAmountRub =
		payload.amountRub !== undefined && payload.amountRub !== null
			? parseStrictFiniteNumber(payload.amountRub)
			: null;
	const amountRub =
		effectiveAmountKopecks > 0
			? kopecksToRubles(effectiveAmountKopecks)
			: parsedAmountRub !== null && parsedAmountRub > 0
				? parsedAmountRub
				: 0;
	const targetAmountKopecks =
		effectiveAmountKopecks > 0 ? effectiveAmountKopecks : rublesToKopecks(amountRub);
	if (!Number.isSafeInteger(targetAmountKopecks) || targetAmountKopecks <= 0) {
		return {
			statusCode: 400,
			body: {
				error: "InvalidAmount",
				message: "Некорректная сумма платежа СБП в копейках",
			},
		};
	}

	const resolvedVisitIdForClinic = targetContext.visitId || lockedSberTx?.visitId || null;
	let resolvedClinicId: string | null = lockedPayment?.clinicId ?? resolvedInvoiceClinicId;
	if (!resolvedClinicId && resolvedVisitIdForClinic && isValidUuid(resolvedVisitIdForClinic)) {
		const [visitClinic] = await tx
			.select({ clinicId: visits.clinicId })
			.from(visits)
			.where(and(eq(visits.id, resolvedVisitIdForClinic), eq(visits.organizationId, orgId)))
			.limit(1);
		resolvedClinicId = visitClinic?.clinicId ?? null;
	}
	const preFiscalOwner = lockedPayment
		? await resolveOriginalPaymentFiscalizationOwnerInTx(
				tx,
				orgId,
				lockedPayment.id,
				lockedPayment.fiscalReceipt,
			)
		: undefined;

	const resolvedInvoiceId =
		targetInvoiceId && isValidUuid(targetInvoiceId) ? targetInvoiceId : null;
	const resolvedDocumentId =
		resolvedInvoiceId ||
		targetContext.documentId ||
		lockedSberTx?.documentId ||
		null;
	let settledPayment: typeof payments.$inferSelect | undefined;
	if (lockedPayment) {
		// P2-1 (S03): never overwrite an existing amount with a different webhook
		// figure. Fill only an empty (NULL) amount; on contradiction — log, flag
		// dispute on the bank transaction and refuse the settlement.
		const existingAmount = lockedPayment.amountKopecks;
		if (
			existingAmount !== null &&
			existingAmount !== undefined &&
			existingAmount !== BigInt(targetAmountKopecks)
		) {
			if (lockedSberTx) {
				await tx
					.update(sberbankTransactions)
					.set({ status: "dispute", updatedAt: settlementDate })
					.where(eq(sberbankTransactions.id, lockedSberTx.id));
			}
			return {
				statusCode: 400,
				body: {
					error: "AmountMismatch",
					message: "Сумма вебхука СБП не совпадает с суммой существующего платежа. Платёж помечен как dispute, перезапись суммы запрещена.",
				},
			};
		}
		const [updatedPayment] = await tx
			.update(payments)
			.set({
				status: "paid",
				paidAt: settlementDate,
				...(existingAmount === null || existingAmount === undefined
					? { amountKopecks: BigInt(targetAmountKopecks) }
					: {}),
				updatedAt: settlementDate,
			})
			.where(
				and(
					eq(payments.id, lockedPayment.id),
					eq(payments.organizationId, orgId),
				),
			)
			.returning();
		settledPayment = updatedPayment;
	} else {
		const [insertedPayment] = await tx
			.insert(payments)
			.values({
				organizationId: orgId,
				clinicId: resolvedClinicId,
				patientId: effectivePatientId,
				visitId: resolvedVisitIdForClinic,
				documentId: resolvedDocumentId,
				invoiceId: resolvedInvoiceId,
				method: "online",
				status: "paid",
				amountKopecks: BigInt(targetAmountKopecks),
				paidAt: settlementDate,
				clientMutationId: mutationId,
				fiscalReceipt: {
					operationType: "income",
					provider: "sbp",
					...(preFiscalOwner ? { fiscalizationOwner: preFiscalOwner } : {}),
				},
				note: `Оплата через СБП QR (операция ${operationId})`,
			})
			.onConflictDoNothing({ target: [payments.organizationId, payments.clientMutationId] })
			.returning();
		settledPayment = insertedPayment;
		if (!settledPayment) {
			const [existingPayment] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, orgId),
						eq(payments.clientMutationId, mutationId),
					),
				)
				.limit(1);
			return {
				statusCode: 200,
				body: {
					success: true,
					processed: false,
					reason: "already_processed",
					status: "PAID",
					paymentId: existingPayment?.id ?? undefined,
				},
			};
		}
	}

	if (lockedSberTx) {
		await tx
			.update(sberbankTransactions)
			.set({ status: "success", updatedAt: settlementDate })
			.where(and(eq(sberbankTransactions.id, lockedSberTx.id), eq(sberbankTransactions.organizationId, orgId)));
	}

	const targetDocId = targetContext.documentId || lockedSberTx?.documentId;
	if (targetDocId) {
		await tx
			.update(generatedDocuments)
			.set({ status: "issued", issuedAt: settlementDate })
			.where(and(eq(generatedDocuments.id, targetDocId), eq(generatedDocuments.organizationId, orgId), eq(generatedDocuments.status, "draft")));
	}

	const targetVisitId = targetContext.visitId || lockedSberTx?.visitId;
	if (targetVisitId) {
		await tx.update(visits).set({ updatedAt: settlementDate }).where(and(eq(visits.id, targetVisitId), eq(visits.organizationId, orgId)));
	}

	if (targetInvoiceId && isValidUuid(targetInvoiceId)) {
		await reconcileInvoiceBalanceInDb(tx, orgId, targetInvoiceId);
	}

	// Only enqueue 54-FZ receipt & update cashless shift ledger if payment row was genuinely settled
	const resolvedPaymentId = settledPayment?.id || lockedPayment?.id || null;
	if (settledPayment) {
		await applyAcquiringCashboxLedgerInTx(tx, {
			organizationId: orgId,
			direction: "income",
			amountKopecks: targetAmountKopecks,
			paymentMethod: "online",
			patientId: effectivePatientId,
			paymentId: settledPayment.id,
			invoiceId: targetInvoiceId,
			reasonText: `Оплата через СБП QR (операция ${operationId})`,
			sourceTag: mutationId,
		});

		const effectiveFiscalOwner = await resolveOriginalPaymentFiscalizationOwnerInTx(
			tx,
			orgId,
			settledPayment.id,
			settledPayment.fiscalReceipt,
		);
		const isAcquirerFiscalized = effectiveFiscalOwner === "acquirer_cloud_kkt";

		if (!isAcquirerFiscalized) {
			const serviceTitle =
				typeof payload.serviceTitle === "string" && payload.serviceTitle.trim().length > 0
					? payload.serviceTitle.trim()
					: "Оплата стоматологических услуг по СБП";
			// Resolve real staff cashier name for Tag 1021 (never invent a fake placeholder string).
			const cashierFullName = await resolveEffectiveCashierFullName(tx, orgId);
			const mixedFiscal = await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: orgId,
				clinicId: settledPayment.clinicId,
				paymentId: settledPayment.id,
				invoiceId: targetInvoiceId || null,
				visitId: targetVisitId || null,
				patientId: effectivePatientId,
				clientMutationId: mutationId,
				cashierFullName,
				totalKopecks: requireSafeKopecksNumber(targetAmountKopecks, "sbpWebhookSuccess.totalKopecks"),
				cashKopecks: 0,
				cardKopecks: 0,
				sbpKopecks: requireSafeKopecksNumber(targetAmountKopecks, "sbpWebhookSuccess.sbpKopecks"),
				advanceKopecks: 0,
				fallbackItemName: serviceTitle,
			});
			const ffdPayload = mixedFiscal.ffdPayload;

			await tx
				.insert(fiscalReceiptQueue)
				.values({
					organizationId: orgId,
					paymentId: settledPayment.id,
					visitId: targetVisitId ?? undefined,
					clientMutationId: mutationId,
					receiptType: "income",
					status: "pending_print",
					payloadJson: {
						...ffdPayload,
						clientMutationId: mutationId,
						invoiceId: targetInvoiceId || null,
						paymentId: settledPayment.id,
						operationId,
						amountRub,
						amountKopecks: targetAmountKopecks,
						source: "sbp_webhook",
					},
					retryCount: 0,
				})
				.onConflictDoNothing({
					target: [fiscalReceiptQueue.organizationId, fiscalReceiptQueue.clientMutationId],
				});
		}

		const attributedPaymentId = settledPayment.id;
		onTenantTxCommit(() => {
			void TaskQueueService.enqueue({
				organizationId: orgId,
				queueName: "revenue_autopilot",
				taskName: "revenue.attribute_payment",
				payload: {
					organizationId: orgId,
					paymentId: attributedPaymentId,
				},
				idempotencyKey: `revenue_attr:${orgId}:${attributedPaymentId}`,
			}).catch((err: unknown) => {
				webhookSuccessLogger.warn(
					{ err: safeLogError(err), organizationId: orgId, paymentId: attributedPaymentId },
					"Failed to enqueue revenue attribution after SBP webhook settlement",
				);
			});
		});
		if (targetVisitId) {
			const visitIdForMargin = targetVisitId;
			onTenantTxCommit(() => {
				void enqueueVisitUnitMarginRecompute(
					orgId,
					visitIdForMargin,
					`sbp_webhook:${attributedPaymentId}`,
				).catch((err: unknown) => {
					webhookSuccessLogger.warn(
						{ err: safeLogError(err), organizationId: orgId, visitId: visitIdForMargin },
						"Failed to enqueue unit margin recompute after SBP webhook settlement",
					);
				});
			});
		}
	}

	return {
		statusCode: 200,
		body: {
			success: true,
			processed: true,
			status: "PAID",
			paymentId: resolvedPaymentId ?? undefined,
			amount: targetAmountKopecks,
		},
	};
}
