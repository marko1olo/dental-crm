import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import {
	allocateMixedReceiptBigInt,
	allocateMonotonicRefundByItemsBigInt,
	FFD12_TAG_1199_VAT_CODES,
	FFD12_TAG_1212_SUBJECT_CODES,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type ClinicTaxProfile,
	type Ffd12PaymentSubject,
	type Ffd12VatRate,
	type FiscalCategory,
	type HamiltonItemInputBigInt,
	type MixedReceiptPreviewRequest,
	type MixedVatTaxSystem,
	type RefundByItemsPreviewRequest,
	type ResolvedPositionTaxation,
	type UsnVatRegime,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../db/client.js";
import { clinics } from "../../db/schema/auth.js";
import { clinicTimeZone as getOrgClinicTimeZone } from "../reports/managerReports/timezone.js";
import { getClinicFiscalSettingsFromDb } from "../../db/settings/clinicFiscalQueries.js";
import {
	clinicTaxProfiles,
	paymentFiscalLineAllocations,
} from "../../db/schema/v3F1F2FiscalAndFleet.js";

export interface UpsertClinicTaxProfileParams {
	readonly clinicId?: string | null | undefined;
	readonly taxSystem: MixedVatTaxSystem;
	readonly usnVatRegime: UsnVatRegime;
	readonly medicalVatExempt: boolean;
	readonly retailDefaultVatRate: Ffd12VatRate;
	readonly effectiveFrom: string;
	readonly effectiveTo?: string | null | undefined;
}

function normalizeTaxSystemFromLegacy(raw: string | null | undefined): MixedVatTaxSystem {
	if (raw === null || raw === undefined || raw.trim().length === 0) {
		return "usn_income";
	}
	switch (raw.trim().toLowerCase()) {
		case "osn":
		case "osno":
			return "osn";
		case "usn_income_expense":
		case "usn15":
			return "usn_income_expense";
		case "eshn":
		case "esxn":
			return "eshn";
		case "patent":
		case "psn":
			return "patent";
		case "usn_income":
		case "usn6":
			return "usn_income";
		default:
			throw new RangeError(
				`Неизвестная система налогообложения организации: «${raw}».`,
			);
	}
}

function isFfd12VatRate(value: string | null | undefined): value is Ffd12VatRate {
	return (
		value === "vat_none" ||
		value === "vat_0" ||
		value === "vat_5" ||
		value === "vat_7" ||
		value === "vat_10" ||
		value === "vat_20" ||
		value === "vat_22" ||
		value === "vat_5_105" ||
		value === "vat_7_107" ||
		value === "vat_10_110" ||
		value === "vat_20_120" ||
		value === "vat_22_122"
	);
}

function isFiscalCategory(value: string | null | undefined): value is FiscalCategory {
	return (
		value === "medical_service" ||
		value === "retail_goods" ||
		value === "marked_goods" ||
		value === "advance_deposit" ||
		value === "lab_work"
	);
}

export function normalizeTaxSystem(value: string): MixedVatTaxSystem {
	switch (value) {
		case "osn":
		case "osno":
			return "osn";
		case "usn_income":
			return "usn_income";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
		case "esxn":
			return "eshn";
		case "patent":
		case "psn":
			return "patent";
		default:
			throw new RangeError(
				`Неизвестная система налогообложения в профиле клиники: «${value}».`,
			);
	}
}

function normalizeUsnVatRegime(value: string): UsnVatRegime {
	switch (value) {
		case "exempt":
		case "usn_5":
		case "usn_7":
		case "standard_10_22":
		case "standard_10_20":
			return value;
		default:
			throw new RangeError(
				`Неизвестный режим НДС в профиле клиники: «${value}».`,
			);
	}
}

/**
 * Resolves the active ClinicTaxProfile for (organizationId, clinicId, operationDate)
 * preferring clinic-specific overrides before organization-level fallback.
 */
export async function resolveClinicTaxProfile(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | null | undefined,
	operationDate?: string | undefined,
): Promise<ClinicTaxProfile> {
	let resolvedClinicTimeZone: string | null = null;
	if (clinicId) {
		const clinicRows = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(
				and(
					eq(clinics.id, clinicId),
					eq(clinics.organizationId, organizationId),
				),
			)
			.limit(1);
		if (clinicRows[0]?.timezone) {
			resolvedClinicTimeZone = clinicRows[0].timezone;
		}
	}
	if (!resolvedClinicTimeZone) {
		resolvedClinicTimeZone = await getOrgClinicTimeZone(organizationId, tx);
	}
	const targetDate =
		operationDate ??
		todayDateKeyInTimeZone(
			resolveValidIanaTimeZone(resolvedClinicTimeZone, DEFAULT_CLINIC_TIMEZONE),
		);

	const clinicScopeCondition = clinicId
		? or(
				eq(clinicTaxProfiles.clinicId, clinicId),
				isNull(clinicTaxProfiles.clinicId),
			)
		: isNull(clinicTaxProfiles.clinicId);

	const rows = await tx
		.select()
		.from(clinicTaxProfiles)
		.where(
			and(
				eq(clinicTaxProfiles.organizationId, organizationId),
				clinicScopeCondition,
				lte(clinicTaxProfiles.effectiveFrom, targetDate),
				or(
					isNull(clinicTaxProfiles.effectiveTo),
					gte(clinicTaxProfiles.effectiveTo, targetDate),
				),
			),
		)
		.orderBy(
			sql`(${clinicTaxProfiles.clinicId} IS NOT NULL) DESC`,
			desc(clinicTaxProfiles.effectiveFrom),
			desc(clinicTaxProfiles.createdAt),
		)
		.limit(1);

	const found = rows[0];
	if (found) {
		return {
			id: found.id,
			organizationId: found.organizationId,
			clinicId: found.clinicId ?? null,
			taxSystem: normalizeTaxSystem(found.taxSystem),
			usnVatRegime: normalizeUsnVatRegime(found.usnVatRegime),
			medicalVatExempt: found.medicalVatExempt,
			retailDefaultVatRate: isFfd12VatRate(found.retailDefaultVatRate)
				? found.retailDefaultVatRate
				: "vat_none",
			roundingPolicy: found.roundingPolicy,
			effectiveFrom: found.effectiveFrom,
			effectiveTo: found.effectiveTo ?? null,
		};
	}

	const legacy = await getClinicFiscalSettingsFromDb(organizationId, tx);
	const resolvedTaxSystem = normalizeTaxSystemFromLegacy(legacy.taxationSystem);
	const retailVat: Ffd12VatRate =
		resolvedTaxSystem === "osn" ? "vat_22" : "vat_none";

	return {
		id: "00000000-0000-0000-0000-000000000000",
		organizationId,
		clinicId: clinicId ?? null,
		taxSystem: resolvedTaxSystem,
		usnVatRegime:
			resolvedTaxSystem === "osn" ? "standard_10_22" : "exempt",
		medicalVatExempt: true,
		retailDefaultVatRate: retailVat,
		roundingPolicy: "hamilton_hare_kopecks",
		effectiveFrom: targetDate,
		effectiveTo: null,
	};
}

export async function upsertClinicTaxProfileInTx(
	tx: TenantDb,
	organizationId: string,
	input: UpsertClinicTaxProfileParams,
): Promise<ClinicTaxProfile> {
	if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) {
		throw new RangeError(
			`effectiveTo (${input.effectiveTo}) must be >= effectiveFrom (${input.effectiveFrom})`,
		);
	}

	const inserted = await tx
		.insert(clinicTaxProfiles)
		.values({
			organizationId,
			clinicId: input.clinicId ?? null,
			taxSystem: input.taxSystem,
			usnVatRegime: input.usnVatRegime,
			medicalVatExempt: input.medicalVatExempt,
			retailDefaultVatRate: input.retailDefaultVatRate,
			roundingPolicy: "hamilton_hare_kopecks",
			effectiveFrom: input.effectiveFrom,
			effectiveTo: input.effectiveTo ?? null,
		})
		.returning();

	const row = inserted[0];
	if (!row) {
		throw new Error("Failed to insert clinic_tax_profiles record");
	}

	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId ?? null,
		taxSystem: normalizeTaxSystem(row.taxSystem),
		usnVatRegime: normalizeUsnVatRegime(row.usnVatRegime),
		medicalVatExempt: row.medicalVatExempt,
		retailDefaultVatRate: isFfd12VatRate(row.retailDefaultVatRate)
			? row.retailDefaultVatRate
			: "vat_none",
		roundingPolicy: row.roundingPolicy,
		effectiveFrom: row.effectiveFrom,
		effectiveTo: row.effectiveTo ?? null,
	};
}

function resolveRetailVatFromProfile(profile: ClinicTaxProfile): Ffd12VatRate {
	switch (profile.usnVatRegime) {
		case "usn_5":
			return "vat_5";
		case "usn_7":
			return "vat_7";
		case "standard_10_22":
			return profile.retailDefaultVatRate === "vat_10" ? "vat_10" : "vat_22";
		case "standard_10_20":
			return profile.retailDefaultVatRate === "vat_10" ? "vat_10" : "vat_20";
		case "exempt":
		default:
			return profile.retailDefaultVatRate;
	}
}

function resolveAdvanceVatFromProfile(profile: ClinicTaxProfile): Ffd12VatRate {
	switch (profile.usnVatRegime) {
		case "usn_5":
			return "vat_5_105";
		case "usn_7":
			return "vat_7_107";
		case "standard_10_22":
			return "vat_22_122";
		case "standard_10_20":
			return "vat_20_120";
		case "exempt":
		default:
			return "vat_none";
	}
}

/**
 * Resolves exact FFD 1.2 subject (tag 1212), VAT rate (tag 1199), and medical tax
 * deductibility strictly per RF Tax Code Art. 149 & 2025-2026 USN VAT 5%/7%/22%.
 */
export function resolvePositionTaxation(
	profile: ClinicTaxProfile,
	item: {
		readonly fiscalCategory: FiscalCategory;
		readonly paymentSubject?: Ffd12PaymentSubject | undefined;
		readonly vatRateOverride?: Ffd12VatRate | null | undefined;
		readonly isMedicalTaxDeductible?: boolean | undefined;
		readonly taxDeductionCode?: "01" | "02" | null | undefined;
		readonly markingCode?: string | null | undefined;
	},
): ResolvedPositionTaxation {
	const category = item.fiscalCategory;

	if (category === "medical_service" || category === "lab_work") {
		const paymentSubject: Ffd12PaymentSubject = item.paymentSubject ?? "service";
		const tag1212 = FFD12_TAG_1212_SUBJECT_CODES[paymentSubject];
		const vatRate: Ffd12VatRate = profile.medicalVatExempt
			? "vat_none"
			: item.vatRateOverride ?? resolveRetailVatFromProfile(profile);
		const tag1199 = FFD12_TAG_1199_VAT_CODES[vatRate];
		const deductible = item.isMedicalTaxDeductible ?? true;

		return {
			fiscalCategory: category,
			paymentSubject,
			tag1212,
			vatRate,
			tag1199,
			isMedicalTaxDeductible: deductible,
			taxDeductionCode: deductible ? (item.taxDeductionCode ?? "01") : null,
		};
	}

	if (category === "advance_deposit") {
		const paymentSubject: Ffd12PaymentSubject = item.paymentSubject ?? "payment";
		const tag1212 = FFD12_TAG_1212_SUBJECT_CODES[paymentSubject];
		const vatRate: Ffd12VatRate =
			item.vatRateOverride ?? resolveAdvanceVatFromProfile(profile);
		const tag1199 = FFD12_TAG_1199_VAT_CODES[vatRate];

		return {
			fiscalCategory: category,
			paymentSubject,
			tag1212,
			vatRate,
			tag1199,
			isMedicalTaxDeductible: false,
			taxDeductionCode: null,
		};
	}

	// retail_goods | marked_goods — NEVER exempt under medical Art. 149 unless explicitly VAT-exempt regime, and NEVER deductible in KND 1151156
	const paymentSubject: Ffd12PaymentSubject =
		item.paymentSubject ??
		(category === "marked_goods"
			? item.markingCode
				? "goods_with_marking"
				: "goods_without_marking"
			: "commodity");
	const tag1212 = FFD12_TAG_1212_SUBJECT_CODES[paymentSubject];
	const vatRate: Ffd12VatRate =
		item.vatRateOverride ?? resolveRetailVatFromProfile(profile);
	const tag1199 = FFD12_TAG_1199_VAT_CODES[vatRate];

	return {
		fiscalCategory: category,
		paymentSubject,
		tag1212,
		vatRate,
		tag1199,
		isMedicalTaxDeductible: false,
		taxDeductionCode: null,
	};
}

export async function previewMixedReceiptInTx(
	tx: TenantDb,
	organizationId: string,
	request: MixedReceiptPreviewRequest,
) {
	const profile = await resolveClinicTaxProfile(
		tx,
		organizationId,
		request.clinicId ?? null,
		request.operationDate,
	);

	const hamiltonItems: HamiltonItemInputBigInt[] = request.items.map((item) => {
		const resolved = resolvePositionTaxation(profile, {
			fiscalCategory: item.fiscalCategory,
			paymentSubject: item.paymentSubject,
			vatRateOverride: item.vatRateOverride,
			isMedicalTaxDeductible: item.isMedicalTaxDeductible,
			taxDeductionCode: item.taxDeductionCode,
			markingCode: item.markingCode,
		});

		return {
			lineId: item.lineId,
			...(item.invoiceItemId !== undefined
				? { invoiceItemId: item.invoiceItemId }
				: {}),
			...(item.serviceCatalogItemId !== undefined
				? { serviceCatalogItemId: item.serviceCatalogItemId }
				: {}),
			name: item.name,
			fiscalCategory: resolved.fiscalCategory,
			paymentSubject: resolved.paymentSubject,
			tag1212: resolved.tag1212,
			vatRate: resolved.vatRate,
			unitPriceKopecks: BigInt(item.unitPriceKopecks),
			quantity: item.quantity,
			lineDiscountKopecks: BigInt(item.lineDiscountKopecks),
			allowCheckDiscount: item.allowCheckDiscount,
			isMedicalTaxDeductible: resolved.isMedicalTaxDeductible,
			taxDeductionCode: resolved.taxDeductionCode,
			markingCode: item.markingCode ?? null,
		};
	});

	const allocation = allocateMixedReceiptBigInt({
		items: hamiltonItems,
		globalDiscountKopecks: BigInt(request.globalDiscountKopecks),
		loyaltyBonusKopecks: BigInt(request.loyaltyBonusKopecks),
		tenders: {
			cashKopecks: BigInt(request.tenders.cashKopecks),
			cardKopecks: BigInt(request.tenders.cardKopecks),
			sbpKopecks: BigInt(request.tenders.sbpKopecks),
			advanceKopecks: BigInt(request.tenders.advanceKopecks),
			creditKopecks: BigInt(request.tenders.creditKopecks),
		},
	});

	return {
		profile,
		lines: allocation.lines,
		totals: {
			totalGrossKopecks: Number(allocation.totalGrossKopecks),
			totalDiscountKopecks: Number(allocation.totalDiscountKopecks),
			totalBonusKopecks: Number(allocation.totalBonusKopecks),
			totalNetKopecks: Number(allocation.totalNetKopecks),
			totalVatKopecks: Number(allocation.totalVatKopecks),
			knd1151156MedicalBaseKopecks: Number(
				allocation.knd1151156MedicalBaseKopecks,
			),
			tenders: {
				cashKopecks: Number(allocation.tenders.cashKopecks),
				cardKopecks: Number(allocation.tenders.cardKopecks),
				sbpKopecks: Number(allocation.tenders.sbpKopecks),
				advanceKopecks: Number(allocation.tenders.advanceKopecks),
				creditKopecks: Number(allocation.tenders.creditKopecks),
			},
		},
	};
}

export async function previewRefundByItemsInTx(
	tx: TenantDb,
	organizationId: string,
	request: RefundByItemsPreviewRequest,
) {
	const existing = await tx
		.select()
		.from(paymentFiscalLineAllocations)
		.where(
			and(
				eq(paymentFiscalLineAllocations.organizationId, organizationId),
				eq(paymentFiscalLineAllocations.paymentId, request.paymentId),
			),
		);

	if (existing.length === 0) {
		throw new RangeError(
			`No payment_fiscal_line_allocations found for payment ${request.paymentId}`,
		);
	}

	const allocationResult = allocateMonotonicRefundByItemsBigInt({
		existingAllocations: existing.map((row) => ({
			id: row.id,
			itemName: row.itemName,
			fiscalCategory: isFiscalCategory(row.fiscalCategory)
				? row.fiscalCategory
				: "medical_service",
			vatRate: isFfd12VatRate(row.vatRate) ? row.vatRate : "vat_none",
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
		requestedItems: request.items.map((item) => ({
			allocationId: item.allocationId,
			refundAmountKopecks: BigInt(item.refundAmountKopecks),
		})),
	});

	return {
		paymentId: request.paymentId,
		lines: allocationResult.lines.map((line) => ({
			allocationId: line.allocationId,
			itemName: line.itemName,
			fiscalCategory: line.fiscalCategory,
			vatRate: line.vatRate,
			isMedicalTaxDeductible: line.isMedicalTaxDeductible,
			refundTotalKopecks: Number(line.refundTotalKopecks),
			refundVatKopecks: Number(line.refundVatKopecks),
			refundTenders: {
				cashKopecks: Number(line.refundTenders.cashKopecks),
				cardKopecks: Number(line.refundTenders.cardKopecks),
				sbpKopecks: Number(line.refundTenders.sbpKopecks),
				advanceKopecks: Number(line.refundTenders.advanceKopecks),
				creditKopecks: Number(line.refundTenders.creditKopecks),
			},
		})),
		totals: {
			totalRefundKopecks: Number(allocationResult.totalRefundKopecks),
			totalRefundVatKopecks: Number(allocationResult.totalRefundVatKopecks),
			medicalRefundDeductionDeltaKopecks: Number(
				allocationResult.medicalRefundDeductionDeltaKopecks,
			),
			tenders: {
				cashKopecks: Number(allocationResult.totalTenders.cashKopecks),
				cardKopecks: Number(allocationResult.totalTenders.cardKopecks),
				sbpKopecks: Number(allocationResult.totalTenders.sbpKopecks),
				advanceKopecks: Number(allocationResult.totalTenders.advanceKopecks),
				creditKopecks: Number(allocationResult.totalTenders.creditKopecks),
			},
		},
	};
}
