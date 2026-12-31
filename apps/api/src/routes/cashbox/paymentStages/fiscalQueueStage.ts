/**
 * apps/api/src/routes/cashbox/paymentStages/fiscalQueueStage.ts
 *
 * Stage 10: Fiscal Receipt Queue Spooling (54-FZ) & Final Response Assembly.
 * Governed by Mandate 8e, 8n, 8bm, 8bo (54-FZ Physical/Cloud KKT Queue & Response Contract).
 */

import {
	kopecksToRub,
	kopecksToRubles,
	normalizePaymentMethod,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { fiscalReceiptQueue, paymentFiscalLineAllocations } from "../../../db/schema.js";
import { and, eq } from "drizzle-orm";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import type { CashboxPaymentOutcome, PaymentProcessingContext, TenantTransaction } from "./types.js";

export async function processFiscalQueueStage(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<CashboxPaymentOutcome> {
	const {
		orgId,
		body,
		effectiveMutationId,
		totalKopecks,
		amountRubNumber,
		requiredDepositKopecks,
		requiredBonusKopecks,
		requiredCertificateKopecks,
		requiredDmsKopecks,
		certificateNumber,
		guaranteeLetterId,
		lockedDmsLetter,
		isEmergencyLetterAlias,
		resolvedPatientId,
		patientName,
		patientRow,
		effectiveVisitId,
		newPayment,
		resolvedCashKop,
		resolvedCardKop,
		resolvedSbpKop,
		resolvedElecKop,
		patientCoPayKopecks,
		splitTenderCount,
		receiptNumber,
		issuedAt,
		lockedTopupFamilyGroup,
		topupPrevBalKop,
		topupNewBalKop,
	} = ctx;

	if (!newPayment) {
		throw new Error("Не удалось сформировать фискальный чек: платеж не был создан.");
	}

	const effectiveTotalKopecks =
		patientCoPayKopecks && patientCoPayKopecks > 0n
			? totalKopecks > patientCoPayKopecks
				? totalKopecks - patientCoPayKopecks
				: 0n
			: totalKopecks;
	const effectiveTotalKopNum = requireSafeKopecksNumber(
		effectiveTotalKopecks,
		"effectiveTotalKopecks",
	);
	const effectiveAmountRub = kopecksToRub(effectiveTotalKopNum);
	const requiredDepositKopNum = requireSafeKopecksNumber(
		requiredDepositKopecks,
		"requiredDepositKopecks",
	);
	const requiredBonusKopNum = requireSafeKopecksNumber(
		requiredBonusKopecks,
		"requiredBonusKopecks",
	);
	const requiredCertificateKopNum = requireSafeKopecksNumber(
		requiredCertificateKopecks,
		"requiredCertificateKopecks",
	);
	const requiredDmsKopNum = requireSafeKopecksNumber(
		requiredDmsKopecks,
		"requiredDmsKopecks",
	);

	let enqueuedReceiptId: string | null = null;

	if (effectiveTotalKopecks > 0n) {
		const totalAdvanceOffsetKop = requiredDepositKopecks + requiredCertificateKopecks;
		const totalAdvanceOffsetKopNum = requireSafeKopecksNumber(
			totalAdvanceOffsetKop,
			"totalAdvanceOffsetKop",
		);
		const totalKopNum = effectiveTotalKopNum;
		if (ctx.resolvedCashierFullName === undefined) {
			ctx.resolvedCashierFullName = await resolveEffectiveCashierFullName(
				tx,
				orgId,
				body.cashierFullName,
			);
		}
		const cashierFullName = ctx.resolvedCashierFullName;
		const mixedFiscal = await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
			organizationId: orgId,
			clinicId: newPayment.clinicId,
			paymentId: newPayment.id,
			invoiceId: body.invoiceId || newPayment.invoiceId || null,
			visitId: effectiveVisitId,
			patientId: resolvedPatientId,
			clientMutationId: effectiveMutationId,
			cashierFullName,
			customerContact: body.customerContact || "",
			customerName: patientRow?.fullName || patientName,
			totalKopecks: totalKopNum,
			cashKopecks: resolvedCashKop,
			cardKopecks: resolvedCardKop,
			sbpKopecks: resolvedSbpKop,
			advanceKopecks: totalAdvanceOffsetKopNum,
			isAdvanceDeposit: body.isAdvanceDeposit ?? false,
			fallbackTaxDeductionCode: newPayment.taxDeductionCode,
			fallbackItemName:
				body.note?.trim() ||
				(body.isAdvanceDeposit
					? "Авансовый платёж (пополнение депозита)"
					: "Стоматологические услуги"),
		});
		const ffdPayload = mixedFiscal.ffdPayload;

		const [enqueued] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId: orgId,
				paymentId: newPayment.id,
				visitId: effectiveVisitId,
				clientMutationId: effectiveMutationId,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					...ffdPayload,
					amountRub: effectiveAmountRub,
					amountKopecks: totalKopNum,
					cashKopecks: resolvedCashKop,
					cashRub: kopecksToRub(resolvedCashKop),
					cardKopecks: resolvedCardKop,
					sbpKopecks: resolvedSbpKop,
					electronicKopecks: resolvedElecKop,
					electronicRub: kopecksToRub(resolvedElecKop),
					advanceOffsetKopecks: totalAdvanceOffsetKopNum,
					advanceOffsetRub: kopecksToRub(totalAdvanceOffsetKopNum),
					bonusOffsetKopecks: requiredBonusKopNum,
					bonusOffsetRub: kopecksToRub(requiredBonusKopNum),
					clientMutationId: effectiveMutationId,
					method: normalizePaymentMethod(body.method),
					isAdvanceDeposit: body.isAdvanceDeposit ?? false,
					advanceDepositTarget:
						body.advanceDepositTarget ||
						(body.familyGroupId ? "family" : "patient"),
					...(body.isAdvanceDeposit
						? {
								advancePaymentRub: effectiveAmountRub,
								advancePaymentKopecks: totalKopNum,
							}
						: {}),
					depositKopecks: requiredDepositKopNum,
					certificateKopecks: requiredCertificateKopNum,
					certificateNumber: certificateNumber || null,
					bonusKopecks: requiredBonusKopNum,
					dmsKopecks: requiredDmsKopNum,
					guaranteeLetterNumber:
						lockedDmsLetter?.letterNumber ||
						(isEmergencyLetterAlias ? "ЭКСТРЕННО (досылка)" : null),
					guaranteeLetterId:
						lockedDmsLetter?.id || (isEmergencyLetterAlias ? guaranteeLetterId : null),
					fiscalReceiptNumber: receiptNumber,
					patientId: resolvedPatientId,
					patientName: patientRow?.fullName || patientName,
					invoiceId: body.invoiceId || null,
					note: newPayment.note,
					splitTenders: body.splitTenders ?? null,
					createdPaymentIds: ctx.createdPaymentIds,
				},
				retryCount: 0,
			})
			.returning({ id: fiscalReceiptQueue.id });

		if (enqueued) {
			enqueuedReceiptId = enqueued.id;
			await tx
				.update(paymentFiscalLineAllocations)
				.set({ fiscalReceiptQueueId: enqueued.id })
				.where(
					and(
						eq(paymentFiscalLineAllocations.organizationId, orgId),
						eq(paymentFiscalLineAllocations.paymentId, newPayment.id),
					),
				);
		}
	}

	const patientCoPayKopNum =
		patientCoPayKopecks && patientCoPayKopecks > 0n
			? requireSafeKopecksNumber(patientCoPayKopecks, "patientCoPayKopecks")
			: undefined;
	const topupPrevBalKopNum = lockedTopupFamilyGroup
		? requireSafeKopecksNumber(topupPrevBalKop, "topupPrevBalKop")
		: undefined;
	const topupNewBalKopNum = lockedTopupFamilyGroup
		? requireSafeKopecksNumber(topupNewBalKop, "topupNewBalKop")
		: undefined;
	const creditedKopNum = lockedTopupFamilyGroup
		? requireSafeKopecksNumber(totalKopecks, "totalKopecks")
		: undefined;

	return {
		statusCode: 200,
		body: {
			success: true,
			data: {
				id: newPayment.id,
				organizationId: newPayment.organizationId,
				patientId: newPayment.patientId,
				visitId: newPayment.visitId,
				documentId: newPayment.documentId,
				amountKopecks: effectiveTotalKopNum,
				amountRub: effectiveAmountRub,
				patientCoPayKopecks: patientCoPayKopNum,
				patientCoPayRub:
					patientCoPayKopNum !== undefined
						? kopecksToRub(patientCoPayKopNum)
						: undefined,
				bonusAmountKopecks: requiredBonusKopNum,
				certificateAmountKopecks: requiredCertificateKopNum,
				dmsAmountKopecks: requiredDmsKopNum,
				guaranteeLetterId:
					lockedDmsLetter?.id || (isEmergencyLetterAlias ? guaranteeLetterId : null),
				method:
					splitTenderCount > 1 || body.method === "split"
						? "split"
						: newPayment.method,
				status: newPayment.status,
				paidAt: newPayment.paidAt
					? newPayment.paidAt.toISOString()
					: new Date().toISOString(),
				createdAt: newPayment.createdAt
					? newPayment.createdAt.toISOString()
					: new Date().toISOString(),
				fiscalReceiptNumber: receiptNumber,
				fiscalReceiptIssuedAt: issuedAt,
				fiscalReceiptUrl: newPayment.fiscalReceiptUrl,
				fiscalReceipt: newPayment.fiscalReceipt,
				payerFullName: newPayment.payerFullName,
				payerInn: newPayment.payerInn,
				payerBirthDate: newPayment.payerBirthDate,
				payerIdentityDocument: newPayment.payerIdentityDocument,
				payerRelationship: newPayment.payerRelationship,
				taxDeductionCode: newPayment.taxDeductionCode,
				note: newPayment.note,
				fiscalReceiptQueueId: enqueuedReceiptId,
				clientMutationId: effectiveMutationId,
				isAdvanceDeposit: body.isAdvanceDeposit ?? false,
				previousFamilyBalanceRub:
					topupPrevBalKopNum !== undefined
						? kopecksToRubles(topupPrevBalKopNum)
						: undefined,
				newFamilyBalanceRub:
					topupNewBalKopNum !== undefined
						? kopecksToRubles(topupNewBalKopNum)
						: undefined,
				previousFamilyBalanceKopecks: topupPrevBalKopNum,
				newFamilyBalanceKopecks: topupNewBalKopNum,
				creditedRub: lockedTopupFamilyGroup ? amountRubNumber : undefined,
				creditedKopecks: creditedKopNum,
			},
		},
	};
}
