/**
 * apps/api/src/routes/cashbox/paymentStages/splitAllocationStage.ts
 *
 * Stage 7: Split Tender Allocation, Payment Records Insertion (with amountKopecks).
 * Governed by Mandate 8e, 8bm, 8bo (Strict Integer Kopeck Math & Split Balance).
 */

import { kopecksToRubles, normalizePaymentMethod, rublesToKopecks } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { payments } from "../../../db/schema.js";
import type { PaymentProcessingContext, StageStepResult, TenantTransaction } from "./types.js";

const isValidUuid = (val?: string | null): boolean =>
	Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));

export async function processSplitAllocationStage(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment) {
		return { success: true };
	}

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
		effectiveTaxCode,
		resolvedPatientId,
		effectiveVisitId,
	} = ctx;

	const receiptNumber =
		typeof body.fiscalReceiptNumber === "string" && body.fiscalReceiptNumber.trim()
			? body.fiscalReceiptNumber.trim()
			: null;
	const issuedAt =
		typeof body.fiscalReceiptIssuedAt === "string" && body.fiscalReceiptIssuedAt.trim()
			? body.fiscalReceiptIssuedAt.trim()
			: null;

	ctx.receiptNumber = receiptNumber;
	ctx.issuedAt = issuedAt;

	let resolvedCashKop = 0;
	let resolvedCardKop = 0;
	let resolvedSbpKop = 0;

	if (body.splitTenders && body.splitTenders.length > 0) {
		for (const tender of body.splitTenders) {
			const tk = tender.amountKopecks ?? rublesToKopecks(tender.amountRub ?? 0);
			const norm = normalizePaymentMethod(tender.method);
			const rawMethod = tender.method?.trim().toLowerCase();
			if (norm === "cash") {
				resolvedCashKop += tk;
			} else if (rawMethod === "sbp" || rawMethod === "sbp_qr" || norm === "online") {
				resolvedSbpKop += tk;
			} else if (norm === "card") {
				resolvedCardKop += tk;
			}
		}
	} else {
		const nonCashOffsetKop =
			requiredDepositKopecks +
			requiredBonusKopecks +
			requiredCertificateKopecks +
			requiredDmsKopecks;
		const defaultMethodRemainderKop =
			totalKopecks > nonCashOffsetKop
				? requireSafeKopecksNumber(
						totalKopecks - nonCashOffsetKop,
						"defaultMethodRemainderKop",
					)
				: 0;
		resolvedCashKop =
			body.cashAmountKopecks ??
			(body.cashAmountRub !== undefined ? rublesToKopecks(body.cashAmountRub) : undefined) ??
			(body.method === "cash" ? defaultMethodRemainderKop : 0);
		resolvedCardKop =
			body.electronicAmountKopecks ??
			(body.electronicAmountRub !== undefined
				? rublesToKopecks(body.electronicAmountRub)
				: undefined) ??
			(body.method === "card" ? defaultMethodRemainderKop : 0);
		resolvedSbpKop =
			body.sbpAmountKopecks ??
			(body.sbpAmountRub !== undefined
				? rublesToKopecks(body.sbpAmountRub)
				: undefined) ??
			(body.method === "sbp" || body.method === "online" ? defaultMethodRemainderKop : 0);
	}

	const resolvedElecKop = resolvedCardKop + resolvedSbpKop;
	ctx.resolvedCashKop = resolvedCashKop;
	ctx.resolvedCardKop = resolvedCardKop;
	ctx.resolvedSbpKop = resolvedSbpKop;
	ctx.resolvedElecKop = resolvedElecKop;

	const effectivePaidKopecks =
		ctx.patientCoPayKopecks && ctx.patientCoPayKopecks > 0n
			? totalKopecks > ctx.patientCoPayKopecks
				? totalKopecks - ctx.patientCoPayKopecks
				: 0n
			: totalKopecks;

	const splitTenderCount =
		(resolvedCashKop > 0 ? 1 : 0) +
		(resolvedCardKop > 0 ? 1 : 0) +
		(resolvedSbpKop > 0 ? 1 : 0) +
		(requiredDepositKopecks > 0n ? 1 : 0) +
		(requiredBonusKopecks > 0n ? 1 : 0) +
		(requiredCertificateKopecks > 0n ? 1 : 0) +
		(requiredDmsKopecks > 0n ? 1 : 0);
	ctx.splitTenderCount = splitTenderCount;

	const targetDocId = body.invoiceId || body.familyGroupId || null;
	const targetInvoiceId = isValidUuid(body.invoiceId) ? (body.invoiceId ?? null) : null;
	const parsedPaidAt = body.paidAt ? new Date(body.paidAt) : null;
	const effectivePaidAt =
		parsedPaidAt && !Number.isNaN(parsedPaidAt.getTime()) ? parsedPaidAt : new Date();

	let newPayment: typeof payments.$inferSelect;
	const recordCreatedPaymentId = (paymentRow: typeof payments.$inferSelect | undefined) => {
		if (paymentRow?.id && !ctx.createdPaymentIds.includes(paymentRow.id)) {
			ctx.createdPaymentIds.push(paymentRow.id);
		}
	};

	if (splitTenderCount > 1) {
		let elecPayment: typeof payments.$inferSelect | undefined;
		let sbpPayment: typeof payments.$inferSelect | undefined;
		let cashPayment: typeof payments.$inferSelect | undefined;
		let depositPayment: typeof payments.$inferSelect | undefined;
		let bonusPayment: typeof payments.$inferSelect | undefined;
		let certPayment: typeof payments.$inferSelect | undefined;
		let dmsPayment: typeof payments.$inferSelect | undefined;

		if (resolvedCardKop > 0) {
			const [ep] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:card` : null,
					amountKopecks: BigInt(resolvedCardKop),
					method: "card",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note ? `${body.note} (безналичные)` : "Сплит-оплата (безналичные)",
				})
				.returning();
			elecPayment = ep;
		}

		if (resolvedSbpKop > 0) {
			const [sp] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:sbp` : null,
					amountKopecks: BigInt(resolvedSbpKop),
					method: "online",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note ? `${body.note} (СБП)` : "Сплит-оплата (СБП)",
				})
				.returning();
			sbpPayment = sp;
		}

		if (resolvedCashKop > 0) {
			const [cp] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:cash` : null,
					amountKopecks: BigInt(resolvedCashKop),
					method: "cash",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note ? `${body.note} (наличные)` : "Сплит-оплата (наличные)",
				})
				.returning();
			cashPayment = cp;
		}

		if (requiredDepositKopecks > 0n) {
			const isPersonalAdvanceSpend =
				ctx.isPersonalDepositSpend || !ctx.lockedFamilyGroup;
			const requiredDepositKopNum = requireSafeKopecksNumber(
				requiredDepositKopecks,
				"requiredDepositKopecks",
			);
			const [dp] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:deposit` : null,
					amountKopecks: requiredDepositKopecks,
					method: isPersonalAdvanceSpend ? "other" : "family_wallet",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					fiscalReceipt: isPersonalAdvanceSpend
						? {
								operationType: "income" as const,
								calculationMethod: "advance_offset" as const,
								calculationSubject: "payment" as const,
								advancePaymentRub: kopecksToRubles(requiredDepositKopNum),
								advanceOffsetKopecks: requiredDepositKopNum,
								depositKopecks: requiredDepositKopNum,
								isPersonalAdvanceOffset: true,
							}
						: {
								operationType: "income" as const,
								calculationMethod: "full_payment" as const,
								calculationSubject: "payment" as const,
								advancePaymentRub: kopecksToRubles(requiredDepositKopNum),
								advanceOffsetKopecks: requiredDepositKopNum,
								depositKopecks: requiredDepositKopNum,
								isFamilyWallet: true,
							},
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note
						? `${body.note} (${isPersonalAdvanceSpend ? "личный аванс" : "депозит"})`
						: isPersonalAdvanceSpend
							? "Сплит-оплата (личный аванс)"
							: "Сплит-оплата (семейный депозит)",
				})
				.returning();
			depositPayment = dp;
		}

		if (requiredBonusKopecks > 0n) {
			const [bp] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:bonus` : null,
					amountKopecks: requiredBonusKopecks,
					method: "other",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note ? `${body.note} (бонусы)` : "Сплит-оплата (бонусы)",
				})
				.returning();
			bonusPayment = bp;
		}

		if (requiredCertificateKopecks > 0n) {
			const [certP] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: targetDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:certificate` : null,
					amountKopecks: requiredCertificateKopecks,
					method: "certificate",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note ? `${body.note} (сертификат)` : "Сплит-оплата (сертификат)",
				})
				.returning();
			certPayment = certP;
		}

		if (requiredDmsKopecks > 0n) {
			const effectiveDmsDocId =
				(isValidUuid(ctx.guaranteeLetterId) ? ctx.guaranteeLetterId : null) ||
				(ctx.lockedDmsLetter?.id && isValidUuid(ctx.lockedDmsLetter.id) ? ctx.lockedDmsLetter.id : null) ||
				body.invoiceId ||
				null;
			const letterRef = ctx.lockedDmsLetter?.letterNumber
				? ` (ГП №${ctx.lockedDmsLetter.letterNumber})`
				: ctx.guaranteeLetterId
					? ` (ГП: ${ctx.guaranteeLetterId})`
					: "";

			const [dmsp] = await tx
				.insert(payments)
				.values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					visitId: effectiveVisitId,
					documentId: effectiveDmsDocId,
					invoiceId: targetInvoiceId,
					clientMutationId: effectiveMutationId ? `${effectiveMutationId}:dms` : null,
					amountKopecks: requiredDmsKopecks,
					method: "insurance",
					status: "paid",
					paidAt: effectivePaidAt,
					fiscalReceiptNumber: receiptNumber,
					fiscalReceiptIssuedAt: issuedAt,
					payerFullName: body.payerFullName || null,
					payerInn: body.payerInn || body.buyerInn || null,
					payerBirthDate: body.payerBirthDate || null,
					payerIdentityDocument: body.payerIdentityDocument || null,
					payerRelationship: body.payerRelationship || null,
					taxDeductionCode: effectiveTaxCode,
					note: body.note
						? `${body.note} (ДМС${letterRef})`
						: `Сплит-оплата (ДМС${letterRef})`,
				})
				.returning();
			dmsPayment = dmsp;
		}

		for (const createdRow of [
			elecPayment,
			sbpPayment,
			cashPayment,
			depositPayment,
			bonusPayment,
			certPayment,
			dmsPayment,
		]) {
			recordCreatedPaymentId(createdRow);
		}

		const primaryCandidate =
			elecPayment ||
			sbpPayment ||
			cashPayment ||
			depositPayment ||
			bonusPayment ||
			certPayment ||
			dmsPayment;
		if (!primaryCandidate) {
			throw new Error("Не удалось создать запись платежа в базе данных.");
		}
		newPayment = primaryCandidate;
	} else {
		const isSingleInsurance = normalizePaymentMethod(body.method) === "insurance";
		const effectiveSingleAmountKop = isSingleInsurance ? requiredDmsKopecks : effectivePaidKopecks;
		const effectiveSingleAmountKopNum = requireSafeKopecksNumber(
			effectiveSingleAmountKop,
			"effectiveSingleAmountKop",
		);
		const effectiveSingleAmountRub =
			effectiveSingleAmountKop === totalKopecks
				? amountRubNumber
				: kopecksToRubles(effectiveSingleAmountKopNum);
		const effectiveSingleDocId = isSingleInsurance
			? (isValidUuid(ctx.guaranteeLetterId) ? ctx.guaranteeLetterId : null) ||
				(ctx.lockedDmsLetter?.id && isValidUuid(ctx.lockedDmsLetter.id) ? ctx.lockedDmsLetter.id : null) ||
				body.invoiceId ||
				body.familyGroupId ||
				null
			: body.invoiceId || body.familyGroupId || null;

		const singleLetterRef = isSingleInsurance
			? ctx.lockedDmsLetter?.letterNumber
				? ` (ГП №${ctx.lockedDmsLetter.letterNumber})`
				: ctx.guaranteeLetterId
					? ` (ГП: ${ctx.guaranteeLetterId})`
					: ""
			: "";

		const rawMethod = body.method?.trim().toLowerCase();
		const singleMethod = normalizePaymentMethod(body.method);
		const isSinglePersonalAdvanceOffset =
			(rawMethod === "deposit" || singleMethod === "family_wallet" || (requiredDepositKopecks > 0n && !ctx.lockedFamilyGroup)) &&
			Boolean(ctx.isPersonalDepositSpend);
		const effectiveSingleMethod = isSinglePersonalAdvanceOffset ? "other" : singleMethod;
		const singleRequiredDepositKopNum =
			ctx.lockedFamilyGroup && requiredDepositKopecks > 0n
				? requireSafeKopecksNumber(requiredDepositKopecks, "requiredDepositKopecks")
				: 0;
		const singleFiscalReceipt = isSinglePersonalAdvanceOffset
			? {
					operationType: "income" as const,
					calculationMethod: "advance_offset" as const,
					calculationSubject: "payment" as const,
					advancePaymentRub: effectiveSingleAmountRub,
					advanceOffsetKopecks: effectiveSingleAmountKopNum,
					depositKopecks: effectiveSingleAmountKopNum,
					isPersonalAdvanceOffset: true,
				}
			: body.isAdvanceDeposit && !body.familyGroupId
				? {
						operationType: "income" as const,
						calculationMethod: "advance" as const,
						calculationSubject: "payment" as const,
						isPersonalAdvanceTopup: true,
					}
				: ctx.lockedFamilyGroup && requiredDepositKopecks > 0n
					? {
							operationType: "income" as const,
							calculationMethod: "full_payment" as const,
							calculationSubject: "payment" as const,
							advancePaymentRub: kopecksToRubles(singleRequiredDepositKopNum),
							advanceOffsetKopecks: singleRequiredDepositKopNum,
							depositKopecks: singleRequiredDepositKopNum,
							isFamilyWallet: true,
						}
					: null;

		const [np] = await tx
			.insert(payments)
			.values({
				organizationId: orgId,
				patientId: resolvedPatientId,
				visitId: effectiveVisitId,
				documentId: effectiveSingleDocId,
				invoiceId: targetInvoiceId,
				clientMutationId: effectiveMutationId,
				amountKopecks: effectiveSingleAmountKop,
				method: effectiveSingleMethod,
				status: "paid",
				paidAt: effectivePaidAt,
				fiscalReceiptNumber: receiptNumber,
				fiscalReceiptIssuedAt: issuedAt,
				fiscalReceipt: singleFiscalReceipt,
				payerFullName: body.payerFullName || null,
				payerInn: body.payerInn || body.buyerInn || null,
				payerBirthDate: body.payerBirthDate || null,
				payerIdentityDocument: body.payerIdentityDocument || null,
				payerRelationship: body.payerRelationship || null,
				taxDeductionCode: effectiveTaxCode,
				note:
					body.note
						? isSingleInsurance && !body.note.includes("ДМС")
							? `${body.note} (ДМС${singleLetterRef})`
							: body.note
						: (body.isAdvanceDeposit
								? body.familyGroupId
									? "Внесение аванса (семейный депозит)"
									: "Внесение авансового депозита"
								: isSingleInsurance
									? `Оплата ДМС${singleLetterRef}`
									: `Оплата через кассу (${body.method || "card"})`),
			})
			.returning();

		if (!np) {
			throw new Error("Не удалось создать запись платежа в базе данных.");
		}
		newPayment = np;
	}

	ctx.newPayment = newPayment;
	recordCreatedPaymentId(newPayment);
	return { success: true };
}
