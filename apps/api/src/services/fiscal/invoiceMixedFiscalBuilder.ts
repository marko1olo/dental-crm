import { and, asc, eq, inArray } from "drizzle-orm";
import {
	allocateHamiltonBigInt,
	allocateMixedReceiptBigInt,
	allocateMonotonicRefundByItemsBigInt,
	isNonMedicalGood,
	normalizeTaxDeductionCode,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
	type FiscalCategory,
	type HamiltonItemInputBigInt,
} from "@dental/shared";
import {
	allocateHamiltonWeightsBigInt,
	type Ffd12MixedReceiptSummaryBigInt,
} from "@dental/shared/finance";
import type { TenantDb } from "../../db/client.js";
import {
	invoiceItems,
	patientInvoices,
} from "../../db/schema/billingModules/billingInvoicesSchema.js";
import { serviceCatalogItems } from "../../db/schema/clinical/treatmentPlans/treatmentPlanItemsTable.js";
import { paymentFiscalLineAllocations } from "../../db/schema/v3F1F2FiscalAndFleet.js";
import {
	FiscalReceiptFactory,
	type Ffd12ReceiptPayload,
} from "../kkt/FiscalReceiptFactory.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "./taxProfileResolver.js";

function mapTaxSystemToFfd12(taxSystem: string): Ffd12TaxationSystem {
	switch (taxSystem) {
		case "osn":
			return "osn";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "esxn";
		case "patent":
			return "psn";
		case "usn_income":
		default:
			return "usn_income";
	}
}

function asFiscalCategory(raw: string | null | undefined, name: string): FiscalCategory {
	if (
		raw === "medical_service" ||
		raw === "retail_goods" ||
		raw === "marked_goods" ||
		raw === "advance_deposit" ||
		raw === "lab_work"
	) {
		return raw;
	}
	return isNonMedicalGood(name) ? "retail_goods" : "medical_service";
}

function asVatRateOrNull(raw: string | null | undefined): Ffd12VatRate | null {
	switch (raw) {
		case "vat_none":
		case "vat_0":
		case "vat_5":
		case "vat_7":
		case "vat_10":
		case "vat_20":
		case "vat_22":
		case "vat_5_105":
		case "vat_7_107":
		case "vat_10_110":
		case "vat_20_120":
		case "vat_22_122":
			return raw;
		default:
			return null;
	}
}

export interface BuildMixedPaymentFiscalParams {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly paymentId: string;
	readonly invoiceId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly patientId: string;
	readonly clientMutationId?: string | undefined;
	readonly cashierFullName: string;
	readonly customerContact?: string | undefined;
	readonly customerName?: string | undefined;
	readonly totalKopecks: number;
	readonly cashKopecks: number;
	readonly cardKopecks: number;
	readonly sbpKopecks: number;
	readonly advanceKopecks: number;
	readonly creditKopecks?: number | undefined;
	readonly isAdvanceDeposit?: boolean | undefined;
	readonly fallbackTaxDeductionCode?: string | null | undefined;
	readonly fallbackItemName: string;
}

/**
 * Нормализация суммы из строки инвойса на границе драйвера (ROT-031/N-2):
 * mode:"bigint" колонки могут прийти числом/строкой — Hamilton-арифметика
 * ниже требует настоящий BigInt (`%`/`+` со строкой падает).
 */
function toKopecksBigInt(value: unknown): bigint {
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
	if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
	return 0n;
}

/**
 * Resolves ClinicTaxProfile + invoice items, runs BigInt Hamilton-Hare mixed allocation,
 * persists payment_fiscal_line_allocations, and returns an FFD 1.2 receipt payload.
 */
export async function buildAndPersistMixedPaymentFiscalPayloadInTx(
	tx: TenantDb,
	params: BuildMixedPaymentFiscalParams,
): Promise<{
	readonly ffdPayload: Ffd12ReceiptPayload;
	readonly ffd12Summary: Ffd12MixedReceiptSummaryBigInt;
	readonly knd1151156MedicalBaseKopecks: number;
	readonly excludedRetailKopecks: number;
}> {
	let effectiveClinicId = params.clinicId ?? null;
	if (!effectiveClinicId && params.invoiceId) {
		const invRows = await tx
			.select({ clinicId: patientInvoices.clinicId })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, params.invoiceId),
					eq(patientInvoices.organizationId, params.organizationId),
				),
			)
			.limit(1);
		effectiveClinicId = invRows[0]?.clinicId ?? null;
	}

	const profile = await resolveClinicTaxProfile(
		tx,
		params.organizationId,
		effectiveClinicId,
	);
	const taxationSystem = mapTaxSystemToFfd12(profile.taxSystem);

	const rawInvoiceRows = params.invoiceId
		? await tx
				.select({
					id: invoiceItems.id,
					priceListItemId: invoiceItems.priceListItemId,
					name: invoiceItems.name,
					quantity: invoiceItems.quantity,
					unitPriceKopecks: invoiceItems.unitPriceKopecks,
					totalPriceKopecks: invoiceItems.totalPriceKopecks,
					fiscalCategory: invoiceItems.fiscalCategory,
					allowCheckDiscount: invoiceItems.allowCheckDiscount,
					isMedicalTaxDeductible: invoiceItems.isMedicalTaxDeductible,
					taxDeductionCode: invoiceItems.taxDeductionCode,
					markingCode: invoiceItems.markingCode,
					catalogFiscalCategory: serviceCatalogItems.fiscalCategory,
					catalogVatOverride: serviceCatalogItems.vatRateOverride,
					catalogTaxDeductible: serviceCatalogItems.isMedicalTaxDeductible,
					catalogLegacyDeductible: serviceCatalogItems.taxDeductible,
					catalogDeductionCode: serviceCatalogItems.taxDeductionCode,
				})
				.from(invoiceItems)
				.leftJoin(
					serviceCatalogItems,
					and(
						eq(invoiceItems.priceListItemId, serviceCatalogItems.id),
						eq(serviceCatalogItems.organizationId, params.organizationId),
					),
				)
				.where(
					and(
						eq(invoiceItems.organizationId, params.organizationId),
						eq(invoiceItems.invoiceId, params.invoiceId),
					),
				)
				.orderBy(asc(invoiceItems.id))
		: [];

	const totalKopBigInt = BigInt(Math.max(0, Math.trunc(params.totalKopecks)));
	const cashKop = BigInt(Math.max(0, Math.trunc(params.cashKopecks)));
	const cardKop = BigInt(Math.max(0, Math.trunc(params.cardKopecks)));
	const sbpKop = BigInt(Math.max(0, Math.trunc(params.sbpKopecks)));
	const advKop = BigInt(Math.max(0, Math.trunc(params.advanceKopecks)));
	const credKop = BigInt(Math.max(0, Math.trunc(params.creditKopecks ?? 0)));

	// Reconcile tender sum cleanly if caller only passed totalKopecks
	const tenderSum = cashKop + cardKop + sbpKop + advKop + credKop;
	const reconciledTenders =
		tenderSum === totalKopBigInt
			? {
					cashKopecks: cashKop,
					cardKopecks: cardKop,
					sbpKopecks: sbpKop,
					advanceKopecks: advKop,
					creditKopecks: credKop,
				}
			: {
					cashKopecks: 0n,
					cardKopecks: 0n,
					sbpKopecks: sbpKop > 0n ? totalKopBigInt : 0n,
					advanceKopecks: 0n,
					creditKopecks: sbpKop > 0n ? 0n : totalKopBigInt,
				};

	let hamiltonInputs: HamiltonItemInputBigInt[] = [];

	if (rawInvoiceRows.length > 0 && !params.isAdvanceDeposit) {
		const rawWeights = rawInvoiceRows.map((row) => {
			const totalPriceKop = toKopecksBigInt(row.totalPriceKopecks);
			if (totalPriceKop > 0n) return totalPriceKop;
			const parsedQty = Number.parseInt(String(row.quantity ?? 1), 10);
			const qtyNum = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
			const unitPriceKop = toKopecksBigInt(row.unitPriceKopecks);
			return (unitPriceKop > 0n ? unitPriceKop : 0n) * BigInt(qtyNum);
		});
		const weightsSum = rawWeights.reduce((acc, w) => acc + w, 0n);

		const targetLineTotals =
			weightsSum > 0n && weightsSum !== totalKopBigInt
				? allocateHamiltonWeightsBigInt(totalKopBigInt, rawWeights, {
						capToWeights: totalKopBigInt <= weightsSum,
					})
				: rawWeights;

		hamiltonInputs = rawInvoiceRows.map((row, idx) => {
			const parsedQty = Number.parseInt(String(row.quantity ?? 1), 10);
			const qtyNum = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1;
			const resolvedCategory = asFiscalCategory(
				row.fiscalCategory !== "medical_service"
					? row.fiscalCategory
					: row.catalogFiscalCategory ?? row.fiscalCategory,
				row.name,
			);
			const isRetail =
				resolvedCategory === "retail_goods" ||
				resolvedCategory === "marked_goods" ||
				isNonMedicalGood(row.name);
			const rawDeductible = isRetail
				? false
				: row.isMedicalTaxDeductible &&
					(row.catalogTaxDeductible ?? true) &&
					(row.catalogLegacyDeductible ?? true);
			const rawCode =
				row.taxDeductionCode === "02" ||
				row.taxDeductionCode === "2" ||
				row.catalogDeductionCode === "2" ||
				row.catalogDeductionCode === "02"
					? "02"
					: "01";

			const resolvedTax = resolvePositionTaxation(profile, {
				fiscalCategory: isRetail ? resolvedCategory : resolvedCategory,
				vatRateOverride: asVatRateOrNull(row.catalogVatOverride),
				isMedicalTaxDeductible: rawDeductible,
				taxDeductionCode: rawDeductible ? rawCode : null,
				markingCode: row.markingCode,
			});

			const effectiveTarget = targetLineTotals[idx] ?? 0n;
			const adjustedUnit =
				qtyNum > 1 && effectiveTarget % BigInt(qtyNum) === 0n
					? effectiveTarget / BigInt(qtyNum)
					: effectiveTarget;
			const effectiveQty =
				qtyNum > 1 && effectiveTarget % BigInt(qtyNum) === 0n ? qtyNum : 1;

			return {
				lineId: row.id,
				invoiceItemId: row.id,
				...(row.priceListItemId ? { serviceCatalogItemId: row.priceListItemId } : {}),
				name: row.name,
				fiscalCategory: resolvedTax.fiscalCategory,
				paymentSubject: resolvedTax.paymentSubject,
				tag1212: resolvedTax.tag1212,
				vatRate: resolvedTax.vatRate,
				unitPriceKopecks: adjustedUnit,
				quantity: effectiveQty,
				lineDiscountKopecks: 0n,
				allowCheckDiscount: row.allowCheckDiscount,
				isMedicalTaxDeductible: resolvedTax.isMedicalTaxDeductible,
				taxDeductionCode: resolvedTax.taxDeductionCode,
				markingCode: row.markingCode,
			};
		});
	} else {
		const fallbackCategory: FiscalCategory = params.isAdvanceDeposit
			? "advance_deposit"
			: isNonMedicalGood(params.fallbackItemName)
				? "retail_goods"
				: "medical_service";
		const fallbackCode = normalizeTaxDeductionCode(params.fallbackTaxDeductionCode);
		const resolvedTax = resolvePositionTaxation(profile, {
			fiscalCategory: fallbackCategory,
			...(fallbackCode !== null ? { taxDeductionCode: fallbackCode } : {}),
		});
		hamiltonInputs = [
			{
				lineId: params.paymentId,
				name: params.fallbackItemName,
				fiscalCategory: resolvedTax.fiscalCategory,
				paymentSubject: resolvedTax.paymentSubject,
				tag1212: resolvedTax.tag1212,
				vatRate: resolvedTax.vatRate,
				unitPriceKopecks: totalKopBigInt,
				quantity: 1,
				lineDiscountKopecks: 0n,
				allowCheckDiscount: true,
				isMedicalTaxDeductible: resolvedTax.isMedicalTaxDeductible,
				taxDeductionCode: resolvedTax.taxDeductionCode,
			},
		];
	}

	const allocated = allocateMixedReceiptBigInt({
		items: hamiltonInputs,
		globalDiscountKopecks: 0n,
		loyaltyBonusKopecks: 0n,
		tenders: reconciledTenders,
	});

	if (allocated.lines.length > 0) {
		const existingAllocs = await tx
			.select({ id: paymentFiscalLineAllocations.id })
			.from(paymentFiscalLineAllocations)
			.where(
				and(
					eq(paymentFiscalLineAllocations.organizationId, params.organizationId),
					eq(paymentFiscalLineAllocations.paymentId, params.paymentId),
				),
			)
			.limit(1);

		if (existingAllocs.length === 0) {
			await tx.insert(paymentFiscalLineAllocations).values(
				allocated.lines.map((line) => ({
					organizationId: params.organizationId,
					paymentId: params.paymentId,
					invoiceId: params.invoiceId ?? null,
					invoiceItemId: line.invoiceItemId ?? null,
					fiscalReceiptQueueId: null,
					receiptRole: "sell",
					itemName: line.name,
					fiscalCategory: line.fiscalCategory,
					isMedicalTaxDeductible: line.isMedicalTaxDeductible,
					taxDeductionCode: line.taxDeductionCode,
					vatRate: line.vatRate,
					quantityMilli: line.quantityMilli,
					unitPriceKopecks: BigInt(line.unitPriceKopecks),
					lineGrossKopecks: BigInt(line.lineGrossKopecks),
					lineDiscountKopecks: BigInt(line.lineDiscountKopecks),
					lineBonusKopecks: BigInt(line.lineBonusKopecks),
					lineNetKopecks: BigInt(line.lineNetKopecks),
					vatAmountKopecks: BigInt(line.vatAmountKopecks),
					cashKopecks: BigInt(line.tenders.cashKopecks),
					cardKopecks: BigInt(line.tenders.cardKopecks),
					sbpKopecks: BigInt(line.tenders.sbpKopecks),
					advanceKopecks: BigInt(line.tenders.advanceKopecks),
					creditKopecks: BigInt(line.tenders.creditKopecks),
				})),
			);
		}
	}

	const ffdPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId: params.patientId,
		...(params.invoiceId ? { invoiceId: params.invoiceId } : {}),
		...(params.visitId ? { visitId: params.visitId } : {}),
		...(params.clientMutationId
			? { clientMutationId: params.clientMutationId }
			: {}),
		operationType: "income",
		taxationSystem,
		cashierFullName: params.cashierFullName,
		customerContact: params.customerContact ?? "",
		...(params.customerName ? { customerName: params.customerName } : {}),
		totalKopecks: Number(allocated.totalNetKopecks),
		cashKopecks: Number(reconciledTenders.cashKopecks),
		electronicCardKopecks: Number(reconciledTenders.cardKopecks),
		sbpKopecks: Number(reconciledTenders.sbpKopecks),
		prepaidKopecks: Number(reconciledTenders.advanceKopecks),
		creditKopecks: Number(reconciledTenders.creditKopecks),
		items: allocated.lines.map((line) => ({
			name: line.name,
			priceKopecks: line.unitPriceKopecks,
			quantity: line.quantity,
			amountKopecks: line.lineNetKopecks,
			subject: line.paymentSubject,
			method: params.isAdvanceDeposit ? "advance" : "full_payment",
			vatRate: line.vatRate,
			measure: "piece",
			...(line.markingCode ? { markingCode: line.markingCode } : {}),
		})),
	});

	// Attach per-item tax deductibility flags on emitted Ffd12ItemPayload so legacy payment snapshot consumers also know retail exclusion
	for (let i = 0; i < ffdPayload.items.length; i += 1) {
		const ffdItem = ffdPayload.items[i];
		const allocLine = allocated.lines[i];
		if (ffdItem && allocLine) {
			ffdItem.isMedicalTaxDeductible = allocLine.isMedicalTaxDeductible;
			ffdItem.taxDeductionCode = allocLine.taxDeductionCode;
		}
	}

	const excludedRetailKopecks = allocated.lines.reduce(
		(acc, line) =>
			!line.isMedicalTaxDeductible ? acc + line.lineNetKopecks : acc,
		0,
	);

	return {
		ffdPayload,
		ffd12Summary: allocated.ffd12Summary,
		knd1151156MedicalBaseKopecks: Number(
			allocated.knd1151156MedicalBaseKopecks,
		),
		excludedRetailKopecks,
	};
}

export interface BuildMixedRefundFiscalParams {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly refundPaymentId: string;
	readonly originalPaymentId?: string | null | undefined;
	readonly refundedItemIds?: readonly string[] | undefined;
	readonly patientId: string;
	readonly patientName: string;
	readonly cashierFullName: string;
	readonly totalRefundKopecks: number;
	readonly cashKopecks: number;
	readonly cardKopecks: number;
	readonly sbpKopecks: number;
	readonly advanceKopecks?: number | undefined;
	readonly creditKopecks?: number | undefined;
	readonly reasonText: string;
	readonly fallbackTaxationSystem?: Ffd12TaxationSystem | undefined;
}

/**
 * Builds an item-accurate FFD 1.2 income_return receipt and updates monotonic
 * refund balances on payment_fiscal_line_allocations when present.
 */
export async function buildAndPersistMixedRefundFiscalPayloadInTx(
	tx: TenantDb,
	params: BuildMixedRefundFiscalParams,
): Promise<{
	readonly ffdPayload: Ffd12ReceiptPayload;
	readonly medicalRefundDeltaKopecks: number;
}> {
	const profile = await resolveClinicTaxProfile(
		tx,
		params.organizationId,
		params.clinicId ?? null,
	);
	const taxationSystem =
		mapTaxSystemToFfd12(profile.taxSystem);

	const sourceAllocs = params.originalPaymentId
		? await tx
				.select()
				.from(paymentFiscalLineAllocations)
				.where(
					and(
						eq(paymentFiscalLineAllocations.organizationId, params.organizationId),
						eq(paymentFiscalLineAllocations.paymentId, params.originalPaymentId),
						eq(paymentFiscalLineAllocations.receiptRole, "sell"),
					),
				)
				.orderBy(asc(paymentFiscalLineAllocations.id))
				.for("update")
		: [];

	const hasItemLevelAllocations = sourceAllocs.some((row) => row.invoiceItemId !== null);
	const refundableCandidates = sourceAllocs.filter((row) => {
		const rem =
			BigInt(row.lineNetKopecks) -
			(BigInt(row.refundedCashKopecks) +
				BigInt(row.refundedCardKopecks) +
				BigInt(row.refundedSbpKopecks) +
				BigInt(row.refundedAdvanceKopecks) +
				BigInt(row.refundedCreditKopecks));
		if (rem <= 0n) return false;
		if (
			hasItemLevelAllocations &&
			params.refundedItemIds &&
			params.refundedItemIds.length > 0
		) {
			return row.invoiceItemId !== null && params.refundedItemIds.includes(row.invoiceItemId);
		}
		return true;
	});

	if (
		sourceAllocs.length > 0 &&
		params.refundedItemIds &&
		params.refundedItemIds.length > 0 &&
		refundableCandidates.length === 0
	) {
		throw new RangeError(
			`REFUND_ITEMS_ALREADY_REFUNDED_OR_NOT_FOUND: none of requested items [${params.refundedItemIds.join(", ")}] remain refundable`,
		);
	}

	const effectiveCandidates =
		refundableCandidates.length > 0 ? refundableCandidates : sourceAllocs;

	const linkedInvoiceItemIds = effectiveCandidates
		.map((r) => r.invoiceItemId)
		.filter((id): id is string => typeof id === "string" && id.length > 0);
	const markingByInvoiceItemId = new Map<string, string>();
	if (linkedInvoiceItemIds.length > 0) {
		const invItemRows = await tx
			.select({
				id: invoiceItems.id,
				markingCode: invoiceItems.markingCode,
			})
			.from(invoiceItems)
			.where(
				and(
					eq(invoiceItems.organizationId, params.organizationId),
					inArray(invoiceItems.id, linkedInvoiceItemIds),
				),
			);
		for (const invRow of invItemRows) {
			if (invRow.markingCode) {
				markingByInvoiceItemId.set(invRow.id, invRow.markingCode);
			}
		}
	}

	const remainingByRow = effectiveCandidates.map((row) => {
		const rem =
			BigInt(row.lineNetKopecks) -
			(BigInt(row.refundedCashKopecks) +
				BigInt(row.refundedCardKopecks) +
				BigInt(row.refundedSbpKopecks) +
				BigInt(row.refundedAdvanceKopecks) +
				BigInt(row.refundedCreditKopecks));
		return rem > 0n ? rem : 0n;
	});
	const totalRemaining = remainingByRow.reduce((acc, v) => acc + v, 0n);
	const targetRefundBigInt = BigInt(Math.max(0, Math.trunc(params.totalRefundKopecks)));

	if (
		effectiveCandidates.length > 0 &&
		targetRefundBigInt > 0n &&
		targetRefundBigInt <= totalRemaining
	) {
		const lineRefundTargets = allocateHamiltonBigInt(
			targetRefundBigInt,
			remainingByRow,
		);

		const requestedItems = effectiveCandidates
			.map((row, idx) => ({
				allocationId: row.id,
				refundAmountKopecks: lineRefundTargets[idx] ?? 0n,
			}))
			.filter((entry) => entry.refundAmountKopecks > 0n);

		const refundPlan = allocateMonotonicRefundByItemsBigInt({
			existingAllocations: effectiveCandidates.map((row) => ({
				id: row.id,
				itemName: row.itemName,
				fiscalCategory: asFiscalCategory(row.fiscalCategory, row.itemName),
				vatRate: asVatRateOrNull(row.vatRate) ?? "vat_none",
				isMedicalTaxDeductible: row.isMedicalTaxDeductible,
				cashKopecks: BigInt(row.cashKopecks),
				cardKopecks: BigInt(row.cardKopecks),
				sbpKopecks: BigInt(row.sbpKopecks),
				advanceKopecks: BigInt(row.advanceKopecks),
				creditKopecks: BigInt(row.creditKopecks),
				refundedCashKopecks: BigInt(row.refundedCashKopecks),
				refundedCardKopecks: BigInt(row.refundedCardKopecks),
				refundedSbpKopecks: BigInt(row.refundedSbpKopecks),
				refundedAdvanceKopecks: BigInt(row.refundedAdvanceKopecks),
				refundedCreditKopecks: BigInt(row.refundedCreditKopecks),
			})),
			requestedItems,
		});

		const sourceById = new Map(effectiveCandidates.map((r) => [r.id, r]));

		for (const line of refundPlan.lines) {
			const src = sourceById.get(line.allocationId);
			if (!src) continue;
			await tx
				.update(paymentFiscalLineAllocations)
				.set({
					refundedCashKopecks:
						src.refundedCashKopecks + line.refundTenders.cashKopecks,
					refundedCardKopecks:
						src.refundedCardKopecks + line.refundTenders.cardKopecks,
					refundedSbpKopecks:
						src.refundedSbpKopecks + line.refundTenders.sbpKopecks,
					refundedAdvanceKopecks:
						src.refundedAdvanceKopecks + line.refundTenders.advanceKopecks,
					refundedCreditKopecks:
						src.refundedCreditKopecks + line.refundTenders.creditKopecks,
				})
				.where(
					and(
						eq(paymentFiscalLineAllocations.id, src.id),
						eq(paymentFiscalLineAllocations.organizationId, params.organizationId),
					),
				);
		}

		await tx.insert(paymentFiscalLineAllocations).values(
			refundPlan.lines.map((line) => {
				const src = sourceById.get(line.allocationId);
				return {
					organizationId: params.organizationId,
					paymentId: params.refundPaymentId,
					invoiceId: src?.invoiceId ?? null,
					invoiceItemId: src?.invoiceItemId ?? null,
					fiscalReceiptQueueId: null,
					receiptRole: "sell_return",
					itemName: line.itemName,
					fiscalCategory: line.fiscalCategory,
					isMedicalTaxDeductible: line.isMedicalTaxDeductible,
					taxDeductionCode: src?.taxDeductionCode ?? null,
					vatRate: line.vatRate,
					quantityMilli: 1000,
					unitPriceKopecks: line.refundTotalKopecks,
					lineGrossKopecks: line.refundTotalKopecks,
					lineDiscountKopecks: 0n,
					lineBonusKopecks: 0n,
					lineNetKopecks: line.refundTotalKopecks,
					vatAmountKopecks: line.refundVatKopecks,
					cashKopecks: line.refundTenders.cashKopecks,
					cardKopecks: line.refundTenders.cardKopecks,
					sbpKopecks: line.refundTenders.sbpKopecks,
					advanceKopecks: line.refundTenders.advanceKopecks,
					creditKopecks: line.refundTenders.creditKopecks,
				};
			}),
		);

		const ffdPayload = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: params.patientId,
			operationType: "income_return",
			taxationSystem,
			cashierFullName: params.cashierFullName,
			customerContact: "",
			customerName: params.patientName,
			totalKopecks: Number(refundPlan.totalRefundKopecks),
			cashKopecks: Number(refundPlan.totalTenders.cashKopecks),
			electronicCardKopecks: Number(refundPlan.totalTenders.cardKopecks),
			sbpKopecks: Number(refundPlan.totalTenders.sbpKopecks),
			prepaidKopecks: Number(refundPlan.totalTenders.advanceKopecks),
			creditKopecks: Number(refundPlan.totalTenders.creditKopecks),
			items: refundPlan.lines.map((line) => {
				const src = sourceById.get(line.allocationId);
				const markingCode =
					src?.invoiceItemId ? markingByInvoiceItemId.get(src.invoiceItemId) : undefined;
				return {
					name: line.itemName,
					priceKopecks: Number(line.refundTotalKopecks),
					quantity: 1,
					amountKopecks: Number(line.refundTotalKopecks),
					subject:
						line.fiscalCategory === "retail_goods"
							? "commodity"
							: line.fiscalCategory === "marked_goods"
								? "goods_with_marking"
								: line.fiscalCategory === "advance_deposit"
									? "payment"
									: "service",
					method: "full_payment",
					vatRate: line.vatRate,
					measure: "piece",
					...(markingCode ? { markingCode } : {}),
				};
			}),
		});

		for (let i = 0; i < ffdPayload.items.length; i += 1) {
			const ffdItem = ffdPayload.items[i];
			const refundLine = refundPlan.lines[i];
			const src = refundLine ? sourceById.get(refundLine.allocationId) : undefined;
			if (ffdItem && refundLine) {
				ffdItem.isMedicalTaxDeductible = refundLine.isMedicalTaxDeductible;
				if (src?.taxDeductionCode) {
					ffdItem.taxDeductionCode = src.taxDeductionCode;
				}
			}
		}

		return {
			ffdPayload,
			medicalRefundDeltaKopecks: Number(
				refundPlan.medicalRefundDeductionDeltaKopecks,
			),
		};
	}

	const fallbackTax = resolvePositionTaxation(profile, {
		fiscalCategory: "medical_service",
	});
	const fallbackPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId: params.patientId,
		operationType: "income_return",
		taxationSystem,
		cashierFullName: params.cashierFullName,
		customerContact: "",
		customerName: params.patientName,
		totalKopecks: params.totalRefundKopecks,
		cashKopecks: params.cashKopecks,
		electronicCardKopecks: params.cardKopecks,
		sbpKopecks: params.sbpKopecks,
		prepaidKopecks: params.advanceKopecks ?? 0,
		creditKopecks: params.creditKopecks ?? 0,
		items: [
			{
				name: params.reasonText || "Возврат денежных средств покупателю",
				priceKopecks: params.totalRefundKopecks,
				quantity: 1,
				amountKopecks: params.totalRefundKopecks,
				subject: "service",
				method: "full_payment",
				vatRate: fallbackTax.vatRate,
				measure: "piece",
			},
		],
	});

	return {
		ffdPayload: fallbackPayload,
		medicalRefundDeltaKopecks: params.totalRefundKopecks,
	};
}

export { inArray };
