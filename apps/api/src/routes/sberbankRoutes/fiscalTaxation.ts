/**
 * fiscalTaxation.ts — единый резолв налогообложения для фискальных чеков
 * эквайринга / СБП (S03/S04 P1-1).
 *
 * Раньше чеки 54-ФЗ эквайринга печатались с захардкоженными
 * `taxationSystem: "usn_income"` и `vatRate: "vat_none"` — клиника на ОСН
 * получала фискальные документы с чужой системой налогообложения. Теперь
 * taxation резолвится из налогового профиля организации
 * (`resolveClinicTaxProfile`) через канонический `resolvePositionTaxation`
 * для медицинской услуги.
 */
import type { Ffd12TaxationSystem, Ffd12VatRate, MixedVatTaxSystem } from "@dental/shared";
import { splitMixedVatReceiptBigInt } from "@dental/shared/finance";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	invoiceItems,
	organizations,
	patients,
	serviceCatalogItems,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import {
	acquiringCurrencyCodeSchema,
	fromHamiltonMixedLines,
	isAcquirerFiscalizing,
	normalizeFiscalizationOwner,
	type AcquiringCurrencyCode,
	type AcquiringReceiptLineInput,
	type AcquiringTaxSystem,
	type FiscalizationOwner,
} from "../../services/acquiring/acquiringProviderAdapter.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "../../services/fiscal/taxProfileResolver.js";

export interface ResolvedAcquiringFiscalTaxation {
	readonly taxationSystem: Ffd12TaxationSystem;
	readonly vatRate: Ffd12VatRate;
	/** Расчётная ставка НДС для аванса/предоплаты (advance_deposit) из профиля клиники. */
	readonly advanceVatRate: Ffd12VatRate;
	/** НДС-сумма (копейки) для ставки профиля — 0 при vat_none. */
	readonly vatLabelRu: string;
}

function mapMixedToFFd12TaxationSystem(raw: MixedVatTaxSystem): Ffd12TaxationSystem {
	switch (raw) {
		case "osn":
			return "osn";
		case "usn_income":
			return "usn_income";
		case "usn_income_expense":
			return "usn_income_expense";
		case "eshn":
			return "esxn";
		case "patent":
			return "psn";
		default: {
			const exhaustive: never = raw;
			return exhaustive;
		}
	}
}

/**
 * Резолвит taxationSystem + vatRate для фискального чека эквайрингового
 * платежа/возврата из налогового профиля клиники. Никаких констант
 * «usn_income»/«vat_none» в местах вызова.
 */
export async function resolveAcquiringFiscalTaxationInTx(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | null | undefined,
): Promise<ResolvedAcquiringFiscalTaxation> {
	const profile = await resolveClinicTaxProfile(tx, organizationId, clinicId ?? null);
	// Эквайринговый чек — оплата медицинской услуги (subject "service").
	const resolved = resolvePositionTaxation(profile, { fiscalCategory: "medical_service" });
	const resolvedAdvance = resolvePositionTaxation(profile, { fiscalCategory: "advance_deposit" });
	const vatLabels: Record<Ffd12VatRate, string> = {
		vat_none: "Без НДС",
		vat_0: "НДС 0%",
		vat_5: "НДС 5%",
		vat_7: "НДС 7%",
		vat_10: "НДС 10%",
		vat_20: "НДС 20%",
		vat_22: "НДС 22%",
		vat_5_105: "НДС 5/105",
		vat_7_107: "НДС 7/107",
		vat_10_110: "НДС 10/110",
		vat_20_120: "НДС 20/120",
		vat_22_122: "НДС 22/122",
	};
	return {
		taxationSystem: mapMixedToFFd12TaxationSystem(profile.taxSystem),
		vatRate: resolved.vatRate,
		advanceVatRate: resolvedAdvance.vatRate,
		vatLabelRu: vatLabels[resolved.vatRate],
	};
}

/**
 * Честный контакт плательщика (тег 1008) для фискального чека: реальный
 * телефон/email пациента или null — никаких выдуманных
 * «cardholder@clinic.ru» (S03 якорь 2).
 */
export async function resolvePatientFiscalContactInTx(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
): Promise<string | null> {
	const [row] = await tx
		.select({ phone: patients.phone, email: patients.email })
		.from(patients)
		.where(and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)))
		.limit(1);
	const phone = row?.phone?.trim();
	if (phone) return phone;
	const email = row?.email?.trim();
	return email || null;
}

export function mapFfd12ToAcquiringTaxSystem(
	raw: Ffd12TaxationSystem,
): AcquiringTaxSystem {
	switch (raw) {
		case "osn":
			return "osn";
		case "usn_income":
			return "usn_income";
		case "usn_income_expense":
			return "usn_income_expense";
		case "esxn":
			return "eshn";
		case "psn":
			return "patent";
		default: {
			const exhaustive: never = raw;
			return exhaustive;
		}
	}
}

function toKopecksBigInt(value: unknown): bigint {
	if (typeof value === "bigint") return value;
	if (typeof value === "number" && Number.isFinite(value)) {
		return BigInt(Math.trunc(value));
	}
	if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
		return BigInt(value.trim());
	}
	return 0n;
}

function narrowAcquiringVatOverride(
	raw: string | null | undefined,
):
	| "vat_none"
	| "vat_0"
	| "vat_5"
	| "vat_7"
	| "vat_10"
	| "vat_20"
	| "vat_22"
	| null {
	switch (raw) {
		case "vat_none":
		case "vat_0":
		case "vat_5":
		case "vat_7":
		case "vat_10":
		case "vat_20":
		case "vat_22":
			return raw;
		default:
			return null;
	}
}

export type ResolvedAcquiringOrderFiscalContext =
	| {
			readonly ok: true;
			readonly currencyCode: AcquiringCurrencyCode;
			readonly fiscalizationOwner: FiscalizationOwner;
			readonly taxSystem: AcquiringTaxSystem;
			readonly taxationSystem: Ffd12TaxationSystem;
			readonly vatRate: Ffd12VatRate;
			readonly receiptLines: readonly AcquiringReceiptLineInput[];
			readonly customerEmail?: string | undefined;
			readonly customerPhone?: string | undefined;
	  }
	| {
			readonly ok: false;
			readonly status: 422;
			readonly error: "FiscalReceiptLinesRequired" | "UnsupportedAcquiringCurrency";
			readonly message: string;
	  };

/**
 * Resolves real acquiring fiscal context inside a short READ TX (never during
 * external gateway HTTP calls): taxSystem via `resolveAcquiringFiscalTaxationInTx`,
 * `finance.acquiring.fiscalization_owner` from `clinic_settings_v2` (defaulting to
 * `"local_kkt"` only when unset), `organizations.currency_code`, and real invoice
 * receipt lines when `fiscalizationOwner === "acquirer_cloud_kkt"`.
 */
export async function resolveAcquiringOrderFiscalContextInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly clinicId?: string | null | undefined;
		readonly invoiceId?: string | null | undefined;
		readonly patientId?: string | null | undefined;
		readonly amountKopecks: bigint;
	},
): Promise<ResolvedAcquiringOrderFiscalContext> {
	const taxation = await resolveAcquiringFiscalTaxationInTx(
		tx,
		params.organizationId,
		params.clinicId ?? null,
	);
	const taxSystem = mapFfd12ToAcquiringTaxSystem(taxation.taxationSystem);

	const settingRows = await tx
		.select({
			scopeType: clinicSettingsV2.scopeType,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, params.organizationId),
				inArray(clinicSettingsV2.settingKey, ["finance.acquiring.fiscalization_owner"]),
			),
		);

	let configuredOwner: string | undefined;
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		for (const row of settingRows) {
			if (
				row.scopeType === scope &&
				typeof row.valueJson === "string" &&
				row.valueJson.trim().length > 0
			) {
				configuredOwner = row.valueJson.trim();
			}
		}
	}
	const fiscalizationOwner = normalizeFiscalizationOwner(configuredOwner);

	const [orgRow] = await tx
		.select({ currencyCode: organizations.currencyCode })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);
	const rawCurrency = orgRow?.currencyCode?.trim().toUpperCase();
	let currencyCode: AcquiringCurrencyCode = "RUB";
	if (rawCurrency) {
		const parsedCurrency = acquiringCurrencyCodeSchema.safeParse(rawCurrency);
		if (!parsedCurrency.success) {
			return {
				ok: false,
				status: 422,
				error: "UnsupportedAcquiringCurrency",
				message: `Валюта клиники «${rawCurrency}» не поддерживается для онлайн-оплаты через эквайринг.`,
			};
		}
		currencyCode = parsedCurrency.data;
	}

	let customerEmail: string | undefined;
	let customerPhone: string | undefined;
	if (params.patientId) {
		const [patientRow] = await tx
			.select({ email: patients.email, phone: patients.phone })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, params.organizationId),
					eq(patients.id, params.patientId),
				),
			)
			.limit(1);
		customerEmail = patientRow?.email?.trim() || undefined;
		customerPhone = patientRow?.phone?.trim() || undefined;
	}

	let receiptLines: readonly AcquiringReceiptLineInput[] = [];
	if (isAcquirerFiscalizing(fiscalizationOwner)) {
		if (!params.invoiceId) {
			return {
				ok: false,
				status: 422,
				error: "FiscalReceiptLinesRequired",
				message:
					"Для облачной фискализации на стороне эквайера укажите счёт с позициями услуг — пустой чек отправить нельзя.",
			};
		}

		const rawInvoiceRows = await tx
			.select({
				id: invoiceItems.id,
				name: invoiceItems.name,
				quantity: invoiceItems.quantity,
				unitPriceKopecks: invoiceItems.unitPriceKopecks,
				totalPriceKopecks: invoiceItems.totalPriceKopecks,
				fiscalCategory: invoiceItems.fiscalCategory,
				allowCheckDiscount: invoiceItems.allowCheckDiscount,
				catalogFiscalCategory: serviceCatalogItems.fiscalCategory,
				catalogVatOverride: serviceCatalogItems.vatRateOverride,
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
			.orderBy(asc(invoiceItems.id));

		if (rawInvoiceRows.length === 0) {
			return {
				ok: false,
				status: 422,
				error: "FiscalReceiptLinesRequired",
				message:
					"В счёте нет позиций услуг для формирования чека эквайера — добавьте позиции или переключите фискализацию на кассу клиники.",
			};
		}

		const profile = await resolveClinicTaxProfile(
			tx,
			params.organizationId,
			params.clinicId ?? null,
		);
		const mixedItems = rawInvoiceRows.map((row) => {
			const qtyNum = Number.parseInt(String(row.quantity ?? 1), 10);
			const safeQty =
				Number.isFinite(qtyNum) && qtyNum > 0 ? BigInt(qtyNum) : 1n;
			const totalPriceKop = toKopecksBigInt(row.totalPriceKopecks);
			const unitPriceKop = toKopecksBigInt(row.unitPriceKopecks);
			const unitKop =
				totalPriceKop > 0n && totalPriceKop % safeQty === 0n
					? totalPriceKop / safeQty
					: unitPriceKop > 0n
						? unitPriceKop
						: 0n;
			const effectiveQty =
				totalPriceKop > 0n && totalPriceKop % safeQty === 0n ? safeQty : 1n;
			const effectiveUnit =
				totalPriceKop > 0n && effectiveQty === 1n ? totalPriceKop : unitKop;

			const categoryRaw =
				row.fiscalCategory !== "medical_service"
					? row.fiscalCategory
					: (row.catalogFiscalCategory ?? row.fiscalCategory);
			const resolvedTax = resolvePositionTaxation(profile, {
				fiscalCategory:
					categoryRaw === "retail_goods" ||
					categoryRaw === "marked_goods" ||
					categoryRaw === "advance_deposit" ||
					categoryRaw === "lab_work"
						? categoryRaw
						: "medical_service",
				vatRateOverride: narrowAcquiringVatOverride(row.catalogVatOverride),
			});

			return {
				lineId: row.id,
				name: row.name,
				unitPriceKopecks: effectiveUnit,
				quantity: effectiveQty,
				allowCheckDiscount: row.allowCheckDiscount,
				vatRate: resolvedTax.vatRate,
				isMedicalArt149: resolvedTax.isMedicalTaxDeductible && resolvedTax.vatRate === "vat_none",
			};
		});

		const mixedSplit = splitMixedVatReceiptBigInt({
			items: mixedItems,
			partialPaymentTargetKopecks: params.amountKopecks,
			tenders: {
				cashKopecks: 0n,
				cardKopecks: params.amountKopecks,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});
		const allocatedLines = fromHamiltonMixedLines(mixedSplit.lines, {
			paymentMethod: "full_payment",
			paymentSubject: "service",
		});
		const allocatedSum = allocatedLines.reduce(
			(acc, line) => acc + line.netKopecks,
			0n,
		);
		if (allocatedLines.length === 0 || allocatedSum !== params.amountKopecks) {
			return {
				ok: false,
				status: 422,
				error: "FiscalReceiptLinesRequired",
				message:
					"Не удалось распределить позиции счёта на сумму оплаты для чека эквайера — проверьте цены позиций или переключите фискализацию на кассу клиники.",
			};
		}
		receiptLines = allocatedLines;
	}

	return {
		ok: true,
		currencyCode,
		fiscalizationOwner,
		taxSystem,
		taxationSystem: taxation.taxationSystem,
		vatRate: taxation.vatRate,
		receiptLines,
		...(customerEmail ? { customerEmail } : {}),
		...(customerPhone ? { customerPhone } : {}),
	};
}
