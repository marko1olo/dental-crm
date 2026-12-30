import {
	formatKopecksToRub,
	formatShortEntityCode,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyReply } from "fastify";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../../db/rls.js";
import {
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	payments,
	sberbankTransactions,
} from "../../../db/schema.js";
import { upsertProactiveClinicalAlertInTx } from "../../../services/daemons/proactiveAlertsRepository.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import {
	buildIdempotentSbpReply,
	isPortalSbpTxConfirmedStatus,
	resolveInvoiceTotalKopecks,
	resolveSbpPaidKopecksNow,
} from "../portalPaymentsHelpers.js";
import type { AuthenticatedPortalPatient } from "../types.js";
import {
	computeInvoiceNetPaidKopecks,
	findSberbankTxByOrderOrIdInTx,
} from "./portalPaymentQueries.js";

export interface SettleConfirmedSbpPaymentParams {
	readonly reply: FastifyReply;
	readonly logger: FastifyBaseLogger;
	readonly auth: AuthenticatedPortalPatient;
	readonly invoiceId: string;
	readonly stageId: string;
	readonly sbpTxId: string;
	readonly explicitAmount: number | undefined;
	readonly externalBankConfirmed: boolean;
	readonly externalBankAmountKopecks: number | undefined;
	readonly now: Date;
}

/**
 * Atomic PG18 write transaction for confirming a portal SBP payment:
 * locks invoice & SBP tx rows (`ORDER BY id ASC FOR UPDATE`), verifies idempotency,
 * integer kopeck amounts and bank confirmation, records payment + fiscal queue entry,
 * and schedules WS broadcasts strictly after commit.
 */
export async function settleConfirmedSbpPaymentTx(params: SettleConfirmedSbpPaymentParams) {
	const {
		reply,
		logger,
		auth,
		invoiceId,
		stageId,
		sbpTxId,
		explicitAmount,
		externalBankConfirmed,
		externalBankAmountKopecks,
		now,
	} = params;

	return withTenantWriteCtx(auth.organizationId, async (tx) => {
		// 1. Lock invoice row (FOR UPDATE)
		const [inv] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, invoiceId),
					eq(patientInvoices.organizationId, auth.organizationId),
					eq(patientInvoices.patientId, auth.patientId),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);

		if (!inv) {
			return reply.code(404).send({ error: "InvoiceNotFound", message: "Счёт на оплату не найден в клинике или не принадлежит пациенту." });
		}
		const invoiceTotalKop = resolveInvoiceTotalKopecks(inv);
		if (invoiceTotalKop <= 0) {
			return reply.code(400).send({ error: "InvalidInvoiceAmount", message: "Сумма счёта должна быть больше нуля." });
		}

		// 2. Lock SBP transaction row and verify patient ownership & invoice binding
		const sberTx = await findSberbankTxByOrderOrIdInTx(tx, auth.organizationId, sbpTxId, {
			forUpdate: true,
		});

		if (sberTx) {
			if (sberTx.patientId !== auth.patientId) {
				return reply.code(404).send({ error: "SbpTransactionNotFound", message: "Транзакция СБП не найдена." });
			}
			if (sberTx.invoiceId !== inv.id) {
				return reply.code(400).send({ error: "InvoiceMismatch", message: "Транзакция СБП не соответствует оплачиваемому счёту." });
			}
		}

		// 3. Idempotency check BEFORE any invoice mutation (match orderId or PK id alias of the same SBP tx)
		const clientMutationId = `sbp:${sbpTxId}`;
		const candidateMutationIds = sberTx
			? Array.from(new Set([clientMutationId, `sbp:${sberTx.orderId}`, `sbp:${sberTx.id}`]))
			: [clientMutationId];
		const [existingPayment] = await tx
			.select({
				id: payments.id,
				documentId: payments.documentId,
				amountKopecks: payments.amountKopecks,
			})
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, auth.organizationId),
					inArray(payments.clientMutationId, candidateMutationIds),
				),
			)
			.orderBy(asc(payments.id))
			.for("update")
			.limit(1);

		if (existingPayment) {
			if (existingPayment.documentId && existingPayment.documentId !== inv.id) {
				return reply.code(409).send({ error: "PaymentConflict", message: "Этот платёж СБП уже учтён по другому счёту." });
			}
			const recordedKop = toSafeKopecksNumber(existingPayment.amountKopecks);
			return reply.code(200).send(
				buildIdempotentSbpReply({
					paymentId: existingPayment.id,
					invoiceId: inv.id,
					stageId,
					status: inv.status,
					amountKopecks: recordedKop > 0 ? recordedKop : invoiceTotalKop,
					message: "Транзакция СБП уже обработана ранее.",
				}),
			);
		}

		const isDbBankConfirmed = isPortalSbpTxConfirmedStatus(sberTx?.status);
		const persistConfirmedAuditAndLogDuplicate = async (reason: string) => {
			// Preserve audit trail in sberbank_transactions if bank actually settled a duplicate transfer
			if (externalBankConfirmed && sberTx && !isDbBankConfirmed) {
				await tx
					.update(sberbankTransactions)
					.set({ status: "success", visitId: sberTx.visitId ?? inv.visitId ?? null, updatedAt: now })
					.where(
						and(
							eq(sberbankTransactions.id, sberTx.id),
							eq(sberbankTransactions.organizationId, auth.organizationId),
						),
					);
			}
			// Raise a critical alert ONLY for bank-confirmed duplicate money movements (no spam from unconfirmed retries)
			if (externalBankConfirmed || isDbBankConfirmed) {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, auth.organizationId))
					.limit(1);
				const isSoloDoctor = orgRow?.clinicMode === "solo_doctor";
				const targetRoles = isSoloDoctor
					? ["doctor"]
					: ["senior_admin", "registrar", "owner"];
				const shortInvoiceCode = formatShortEntityCode(inv.id, 8);
				const confirmedAmountKop =
					externalBankAmountKopecks !== undefined && externalBankAmountKopecks > 0
						? BigInt(externalBankAmountKopecks)
						: sberTx && sberTx.amountKopecks > 0n
							? sberTx.amountKopecks
							: null;
				const amountClause =
					confirmedAmountKop !== null
						? ` на сумму ${formatKopecksToRub(confirmedAmountKop)}`
						: "";
				await upsertProactiveClinicalAlertInTx(
					tx,
					{
						organizationId: auth.organizationId,
						alertDomain: "duplicate_payment_conflict",
						dedupeKey: `dup_sbp:${inv.id}:${sberTx?.orderId ?? sbpTxId}`,
						patientId: auth.patientId,
						visitId: inv.visitId ?? null,
						severity: "critical",
						title: `Повторная оплата по счёту № ${shortInvoiceCode}`,
						message: `По уже оплаченному счёту № ${shortInvoiceCode} подтверждена повторная оплата${amountClause}. Проверьте операцию в эквайринге и оформите возврат.`,
						payloadJson: {
							taskCode: "DUPLICATE_PAYMENT_CONFLICT",
							targetRoles,
							invoiceId: inv.id,
							sbpTransactionId: sbpTxId,
							sberTxId: sberTx?.id ?? null,
							sberTxOrderId: sberTx?.orderId ?? null,
							amountKopecks:
								confirmedAmountKop !== null ? confirmedAmountKop.toString() : null,
							reason,
							actionKind: "open_invoice_refund",
							actionLabel: "Проверить и вернуть",
							canCloseShiftWithoutBlocking: true,
						},
					},
					{ now, reactivateResolved: true },
				);
			}
			logger.error(
				{
					organizationId: auth.organizationId,
					patientId: auth.patientId,
					invoiceId: inv.id,
					sbpTxId,
					sberTxId: sberTx?.id ?? null,
					sberTxOrderId: sberTx?.orderId ?? null,
					amountKopecks: sberTx ? sberTx.amountKopecks.toString() : null,
					duplicatePaymentDetected: true,
					externalBankConfirmed,
					isDbBankConfirmed,
					reason,
				},
				"Duplicate SBP payment detected for already paid invoice",
			);
			return reply.code(409).send({
				error: "DuplicatePaymentConflict",
				duplicatePaymentDetected: true,
				invoiceId: inv.id,
				sbpTransactionId: sbpTxId,
				status: "paid",
				message:
					"Счёт уже оплачен другим платежом. Если с карты списалась повторная сумма, мы зафиксировали операцию — обратитесь к администратору клиники для оформления возврата.",
			});
		};

		if (inv.status === "paid") {
			return persistConfirmedAuditAndLogDuplicate("invoice_status_already_paid");
		}

		// 4. Compute existing net paid totals (paid - refunds) and verify exact integer kopeck integrity
		const alreadyPaidKop = await computeInvoiceNetPaidKopecks(tx, auth.organizationId, inv.id);
		const remainingInvoiceKop = Math.max(0, invoiceTotalKop - alreadyPaidKop);
		if (remainingInvoiceKop <= 0) {
			await tx
				.update(patientInvoices)
				.set({ status: "paid", paidAt: inv.paidAt ?? now, version: sql`${patientInvoices.version} + 1` })
				.where(and(eq(patientInvoices.id, inv.id), eq(patientInvoices.organizationId, auth.organizationId)));
			return persistConfirmedAuditAndLogDuplicate("invoice_net_paid_covers_total");
		}

		const explicitKopecks = explicitAmount !== undefined ? rublesToKopecks(explicitAmount) : undefined;
		const amountCheck = resolveSbpPaidKopecksNow({
			sberTx,
			explicitKopecks,
			externalBankAmountKopecks,
			remainingInvoiceKop,
		});
		if (!amountCheck.ok) {
			return reply.code(400).send({ error: amountCheck.error, message: amountCheck.message });
		}
		const { paidKopecksNow } = amountCheck;

		// 5. Verify acquiring bank confirmation (from locked DB state or pre-tx external call)
		if (!isDbBankConfirmed && !externalBankConfirmed) {
			return reply.code(402).send({ error: "PaymentNotConfirmed", message: "Транзакция СБП не подтверждена банком-эквайером или ожидает оплаты." });
		}

		if (externalBankConfirmed && sberTx && !isDbBankConfirmed) {
			await tx
				.update(sberbankTransactions)
				.set({ status: "success", visitId: sberTx.visitId ?? inv.visitId ?? null, updatedAt: now })
				.where(and(eq(sberbankTransactions.id, sberTx.id), eq(sberbankTransactions.organizationId, auth.organizationId)));
		}

		const paidRubNow = kopecksToRubles(paidKopecksNow);

		// 6. Insert payment record with composite idempotency key (clientMutationId = sbp:${sbpTxId})
		const [insertedPayment] = await tx
			.insert(payments)
			.values({
				organizationId: auth.organizationId,
				patientId: auth.patientId,
				visitId: inv.visitId ?? null,
				documentId: inv.id,
				invoiceId: inv.id,
				amountKopecks: BigInt(paidKopecksNow),
				method: "online",
				status: "paid",
				paidAt: now,
				clientMutationId,
				fiscalReceiptNumber: null,
				fiscalReceiptIssuedAt: null,
				fiscalReceiptUrl: null,
				fiscalReceipt: null,
				note: `Онлайн-оплата через СБП (${sbpTxId})${stageId ? ` по этапу ${stageId}` : ""}`,
			})
			.onConflictDoNothing({ target: [payments.organizationId, payments.clientMutationId] })
			.returning({ id: payments.id });

		if (!insertedPayment) {
			const [racedPayment] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.organizationId, auth.organizationId), eq(payments.clientMutationId, clientMutationId)))
				.limit(1);
			return reply.code(200).send(
				buildIdempotentSbpReply({
					paymentId: racedPayment?.id ?? sbpTxId,
					invoiceId: inv.id,
					stageId,
					status: inv.status,
					amountKopecks: paidKopecksNow,
					message: "Транзакция СБП уже обработана ранее.",
				}),
			);
		}

		// 7. Atomically update patientInvoices paid totals & status
		const newPaidTotalKop = alreadyPaidKop + paidKopecksNow;
		const isFullyPaid = newPaidTotalKop >= invoiceTotalKop;
		const nextInvoiceStatus = isFullyPaid ? "paid" : "partially_paid";
		await tx
			.update(patientInvoices)
			.set({ status: nextInvoiceStatus, paidAt: isFullyPaid ? now : null, version: sql`${patientInvoices.version} + 1` })
			.where(and(eq(patientInvoices.id, inv.id), eq(patientInvoices.organizationId, auth.organizationId)));

		// 8. Enqueue fiscal receipt into fiscalReceiptQueue within the same transaction
		const sbpTaxation = await resolveAcquiringFiscalTaxationInTx(
			tx,
			auth.organizationId,
			inv.clinicId ?? null,
		);

		const cashierFullName = await resolveEffectiveCashierFullName(tx, auth.organizationId);

		const ffdPayload = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: auth.patientId,
			invoiceId: inv.id,
			visitId: inv.visitId ?? null,
			clientMutationId,
			operationType: "income",
			taxationSystem: sbpTaxation.taxationSystem,
			cashierFullName,
			sbpKopecks: paidKopecksNow,
			totalKopecks: paidKopecksNow,
			items: [
				{
					name: `Оплата стоматологических услуг по счёту № ${formatShortEntityCode(inv.id, 8)}`.slice(0, 128),
					priceKopecks: paidKopecksNow,
					quantity: 1,
					amountKopecks: paidKopecksNow,
					subject: "service",
					method: "full_payment",
					vatRate: sbpTaxation.vatRate,
					measure: "piece",
				},
			],
		});

		const [queuedFiscal] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: auth.organizationId,
				paymentId: insertedPayment.id,
				visitId: inv.visitId ?? null,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					...ffdPayload,
					clientMutationId,
					invoiceId: inv.id,
					paymentId: insertedPayment.id,
					sbpTransactionId: sbpTxId,
					amountRub: paidRubNow,
					amountKopecks: paidKopecksNow,
					source: "patient_portal_sbp",
				},
				retryCount: 0,
				lastError: null,
				printedAt: null,
			})
			.returning({ id: fiscalReceiptQueue.id });

		// 9. Broadcast real-time UI updates strictly AFTER DB transaction commit
		onTenantTxCommit(() => {
			const wsPayload = {
				event: "portal_sbp_payment_confirmed",
				invoiceId: inv.id,
				paymentId: insertedPayment.id,
				patientId: auth.patientId,
				sbpTransactionId: sbpTxId,
				status: nextInvoiceStatus,
				amountRub: paidRubNow,
				amountKopecks: paidKopecksNow,
				paidAmountRub: kopecksToRubles(newPaidTotalKop),
				paidAmountKopecks: newPaidTotalKop,
				fiscalReceiptQueueId: queuedFiscal?.id ?? null,
				paidAt: now.toISOString(),
			};
			wsBroker.broadcastToOrganization(auth.organizationId, wsPayload);
			wsBroker.broadcastToPatient(auth.organizationId, auth.patientId, wsPayload);
		});

		return {
			success: true,
			paymentId: insertedPayment.id,
			invoiceId: inv.id,
			...(stageId ? { stageId } : {}),
			status: nextInvoiceStatus,
			amountRub: paidRubNow,
			amountKopecks: paidKopecksNow,
			paidAmountRub: kopecksToRubles(newPaidTotalKop),
			paidAmountKopecks: newPaidTotalKop,
			fiscalReceipt: null,
			fiscalReceiptQueueId: queuedFiscal?.id ?? null,
		};
	});
}
