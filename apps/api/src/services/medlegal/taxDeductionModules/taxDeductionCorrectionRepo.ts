import { normalizeTaxDeductionCode } from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	paymentFiscalLineAllocations,
	payments,
	serviceCatalogItems,
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	treatmentItems,
	type TaxDeductionSubmissionRow,
} from "../../../db/schema.js";
import { MedLegalDomainError } from "../signingEngine/types.js";
import type { TaxSubmissionLinkInput } from "./taxDeductionTypes.js";

export async function lockSubmissionForUpdateInTx(
	tx: TenantDb,
	organizationId: string,
	submissionId: string,
): Promise<TaxDeductionSubmissionRow | null> {
	const [row] = await tx
		.select()
		.from(taxDeductionSubmissions)
		.where(
			and(
				eq(taxDeductionSubmissions.organizationId, organizationId),
				eq(taxDeductionSubmissions.id, submissionId),
			),
		)
		.orderBy(asc(taxDeductionSubmissions.id))
		.for("update");
	return row ?? null;
}

export async function lockActiveLinksForSubmissionInTx(
	tx: TenantDb,
	organizationId: string,
	submissionId: string,
) {
	return tx
		.select()
		.from(taxSubmissionPaymentLinks)
		.where(
			and(
				eq(taxSubmissionPaymentLinks.organizationId, organizationId),
				eq(taxSubmissionPaymentLinks.submissionId, submissionId),
				eq(taxSubmissionPaymentLinks.isActive, true),
			),
		)
		.orderBy(asc(taxSubmissionPaymentLinks.id))
		.for("update");
}

export async function deactivateAndSupersedeSubmissionInTx(params: {
	tx: TenantDb;
	organizationId: string;
	originalSubmissionId: string;
	refundTriggerPaymentId: string | null;
}) {
	const { tx, organizationId, originalSubmissionId } = params;
	await tx
		.update(taxSubmissionPaymentLinks)
		.set({ isActive: false })
		.where(
			and(
				eq(taxSubmissionPaymentLinks.organizationId, organizationId),
				eq(taxSubmissionPaymentLinks.submissionId, originalSubmissionId),
				eq(taxSubmissionPaymentLinks.isActive, true),
			),
		);

	await tx
		.update(taxDeductionSubmissions)
		.set({
			submissionStatus: "superseded_by_correction",
			refundTriggerPaymentId: params.refundTriggerPaymentId,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(taxDeductionSubmissions.organizationId, organizationId),
				eq(taxDeductionSubmissions.id, originalSubmissionId),
			),
		);
}

export async function insertCorrectionSubmissionAndLinksInTx(params: {
	tx: TenantDb;
	organizationId: string;
	taxYear: number;
	values: typeof taxDeductionSubmissions.$inferInsert;
	activeLinks: readonly TaxSubmissionLinkInput[];
}): Promise<TaxDeductionSubmissionRow> {
	const { tx, organizationId, taxYear, values, activeLinks } = params;
	const [correctionRow] = await tx
		.insert(taxDeductionSubmissions)
		.values(values)
		.returning();
	if (!correctionRow) {
		throw new MedLegalDomainError(
			500,
			"TaxCorrectionInsertFailed",
			"Не удалось создать корректирующую справку ФНС.",
		);
	}

	if (activeLinks.length > 0) {
		await tx.insert(taxSubmissionPaymentLinks).values(
			activeLinks.map((l) => ({
				organizationId,
				submissionId: correctionRow.id,
				paymentId: l.paymentId,
				taxYear,
				financingKind: l.financingKind,
				allocatedCode1Kopecks: BigInt(l.allocatedCode1Kopecks),
				allocatedCode2Kopecks: BigInt(l.allocatedCode2Kopecks),
				isActive: true,
			})),
		);
	}
	return correctionRow;
}

export async function loadItemScopedRefundBreakdownInTx(
	tx: TenantDb,
	organizationId: string,
	originalPaymentId: string,
	refundPaymentId: string,
	refundAmountKopecks: number,
	refundedItemIds: readonly string[],
): Promise<{
	hasExplicitItemBreakdown: boolean;
	itemCode1RefundKop: number | null;
	itemCode2RefundKop: number | null;
}> {
	const targetItemIds = [...new Set(refundedItemIds)];
	const sellReturnRows = await tx
		.select()
		.from(paymentFiscalLineAllocations)
		.where(
			and(
				eq(paymentFiscalLineAllocations.organizationId, organizationId),
				eq(paymentFiscalLineAllocations.paymentId, refundPaymentId),
				eq(paymentFiscalLineAllocations.receiptRole, "sell_return"),
			),
		);

	const pflaRefundRows =
		sellReturnRows.length > 0
			? sellReturnRows
			: await tx
					.select()
					.from(paymentFiscalLineAllocations)
					.where(
						and(
							eq(paymentFiscalLineAllocations.organizationId, organizationId),
							eq(paymentFiscalLineAllocations.paymentId, originalPaymentId),
							inArray(paymentFiscalLineAllocations.invoiceItemId, targetItemIds),
						),
					);

	if (pflaRefundRows.length > 0) {
		let c1 = 0n;
		let c2 = 0n;
		let nonMed = 0n;
		for (const row of pflaRefundRows) {
			const cumulativeRefunded =
				BigInt(row.refundedCashKopecks) +
				BigInt(row.refundedCardKopecks) +
				BigInt(row.refundedSbpKopecks) +
				BigInt(row.refundedAdvanceKopecks) +
				BigInt(row.refundedCreditKopecks);
			const lineNet = BigInt(row.lineNetKopecks);
			const rawLineKop =
				row.receiptRole === "sell_return"
					? lineNet
					: cumulativeRefunded > 0n
						? cumulativeRefunded
						: lineNet;
			const lineKop = rawLineKop > 0n ? rawLineKop : 0n;
			if (
				!row.isMedicalTaxDeductible ||
				row.fiscalCategory === "retail_goods" ||
				row.fiscalCategory === "marked_goods" ||
				row.fiscalCategory === "advance_deposit"
			) {
				nonMed += lineKop;
			} else if (normalizeTaxDeductionCode(row.taxDeductionCode) === "02") {
				c2 += lineKop;
			} else {
				c1 += lineKop;
			}
		}
		if (c1 + c2 + nonMed > 0n) {
			return {
				hasExplicitItemBreakdown: true,
				itemCode1RefundKop: Number(c1),
				itemCode2RefundKop: Number(c2),
			};
		}
	}

	const [origPayment] = await tx
		.select({
			fiscalReceipt: payments.fiscalReceipt,
			taxDeductionCode: payments.taxDeductionCode,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.id, originalPaymentId),
			),
		)
		.limit(1);

	let c1 = 0n;
	let c2 = 0n;
	let nonMed = 0n;

	const tiRows = await tx
		.select({
			id: treatmentItems.id,
			priceKopecks: treatmentItems.priceKopecks,
			unitPriceKopecks: treatmentItems.unitPriceKopecks,
			discountKopecks: treatmentItems.discountKopecks,
			quantity: treatmentItems.quantity,
			taxDeductible: serviceCatalogItems.taxDeductible,
			isMedicalTaxDeductible: serviceCatalogItems.isMedicalTaxDeductible,
			taxDeductionCode: serviceCatalogItems.taxDeductionCode,
			isDecree458Expensive: serviceCatalogItems.isDecree458Expensive,
		})
		.from(treatmentItems)
		.leftJoin(
			serviceCatalogItems,
			eq(treatmentItems.serviceId, serviceCatalogItems.id),
		)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				inArray(treatmentItems.id, targetItemIds),
			),
		);

	for (const row of tiRows) {
		const qtyNum = Number(row.quantity ?? 1);
		const qtySafe = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
		const qtyMilli = BigInt(Math.max(1, Math.round(qtySafe * 1000)));
		const computedLine =
			(row.unitPriceKopecks * qtyMilli + 500n) / 1000n -
			row.discountKopecks;
		const lineKop =
			row.priceKopecks > 0n
				? row.priceKopecks
				: computedLine > 0n
					? computedLine
					: 0n;
		if (lineKop <= 0n) continue;
		const itemTaxCode = normalizeTaxDeductionCode(row.taxDeductionCode);
		const origPaymentTaxCode = normalizeTaxDeductionCode(origPayment?.taxDeductionCode);
		if (row.taxDeductible === false || row.isMedicalTaxDeductible === false) {
			nonMed += lineKop;
		} else if (itemTaxCode === "02" || row.isDecree458Expensive) {
			c2 += lineKop;
		} else if (itemTaxCode === "01" || origPaymentTaxCode !== "02") {
			c1 += lineKop;
		} else {
			c2 += lineKop;
		}
	}

	if (
		c1 + c2 + nonMed === 0n &&
		origPayment?.fiscalReceipt?.calculationSubject === "commodity"
	) {
		nonMed = BigInt(Math.max(0, Math.trunc(refundAmountKopecks)));
	}

	if (c1 + c2 + nonMed > 0n) {
		return {
			hasExplicitItemBreakdown: true,
			itemCode1RefundKop: Number(c1),
			itemCode2RefundKop: Number(c2),
		};
	}

	return {
		hasExplicitItemBreakdown: false,
		itemCode1RefundKop: null,
		itemCode2RefundKop: null,
	};
}
