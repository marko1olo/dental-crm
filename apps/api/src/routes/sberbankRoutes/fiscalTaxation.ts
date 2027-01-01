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
import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	invoiceItems,
	organizations,
	patients,
	serviceCatalogItems,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { parseStrictKopecksBigInt } from "../../lib/moneyBigint.js";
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
function parsePositiveQuantityMilliBigInt(raw: string | number | null | undefined): bigint {
	if (raw === null || raw === undefined) return 1000n;
	const text =
		typeof raw === "number"
			? Number.isFinite(raw)
				? raw.toString()
				: ""
			: String(raw).trim();
	const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
	if (!match || !match[1]) {
		throw new RangeError(`Некорректное количество позиции счёта: ${String(raw)}`);
	}
	const whole = BigInt(match[1]);
	const fracPadded = (match[2] ?? "").padEnd(4, "0");
	let milli = whole * 1000n + BigInt(fracPadded.slice(0, 3));
	if (Number(fracPadded[3] ?? "0") >= 5) {
		milli += 1n;
	}
	if (milli <= 0n) {
		throw new RangeError(`Количество позиции счёта должно быть больше нуля: ${String(raw)}`);
	}
	return milli;
}

function formatMilliQuantityLabel(qtyMilli: bigint): string {
	const whole = qtyMilli / 1000n;
	const frac = (qtyMilli % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
	return frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
}

function buildReceiptLineNameWithQuantity(baseName: string, qtyMilli: bigint): string {
	const suffix = ` (×${formatMilliQuantityLabel(qtyMilli)})`;
	const maxBaseLen = Math.max(0, 128 - suffix.length);
	return `${baseName.slice(0, maxBaseLen)}${suffix}`;
}

export async function resolveAcquiringOrderFiscalContextInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly clinicId?: string | null | undefined;
		readonly workstationId?: string | null | undefined;
		readonly userId?: string | null | undefined;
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

	const scopePredicates = [
		and(
			eq(clinicSettingsV2.scopeType, "org"),
			eq(clinicSettingsV2.scopeId, params.organizationId),
		),
		...(params.clinicId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "branch"),
						eq(clinicSettingsV2.scopeId, params.clinicId),
					),
				]
			: []),
		...(params.workstationId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "workstation"),
						eq(clinicSettingsV2.scopeId, params.workstationId),
					),
				]
			: []),
		...(params.userId
			? [
					and(
						eq(clinicSettingsV2.scopeType, "user"),
						eq(clinicSettingsV2.scopeId, params.userId),
					),
				]
			: []),
	];

	const settingRows = await tx
		.select({
			scopeType: clinicSettingsV2.scopeType,
			scopeId: clinicSettingsV2.scopeId,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, params.organizationId),
				inArray(clinicSettingsV2.settingKey, ["finance.acquiring.fiscalization_owner"]),
				or(...scopePredicates),
			),
		);

	const expectedScopeIds: Readonly<Record<"org" | "branch" | "workstation" | "user", string | null | undefined>> = {
		org: params.organizationId,
		branch: params.clinicId,
		workstation: params.workstationId,
		user: params.userId,
	};

	let configuredOwner: string | undefined;
	for (const scope of ["org", "branch", "workstation", "user"] as const) {
		const targetScopeId = expectedScopeIds[scope];
		if (!targetScopeId) continue;
		for (const row of settingRows) {
			if (
				row.scopeType === scope &&
				row.scopeId === targetScopeId &&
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
			const qtyMilli = parsePositiveQuantityMilliBigInt(row.quantity);
			const isFractionalQty = qtyMilli % 1000n !== 0n;
			const wholeQty = isFractionalQty ? 1n : qtyMilli / 1000n;
			const totalPriceKop = parseStrictKopecksBigInt(
				row.totalPriceKopecks,
				"invoiceItems.totalPriceKopecks",
				{ allowNegative: false },
			);
			const unitPriceKop = parseStrictKopecksBigInt(
				row.unitPriceKopecks,
				"invoiceItems.unitPriceKopecks",
				{ allowNegative: false },
			);
			// `splitMixedVatReceiptBigInt` requires positive integer quantities, so
			// fractional quantities (e.g. 0.5, 1.5) are folded into `qty=1n` with exact
			// BigInt line total and an explicit `(×qty)` suffix on the line name.
			let effectiveQty: bigint;
			let effectiveUnit: bigint;
			if (isFractionalQty) {
				effectiveQty = 1n;
				effectiveUnit =
					totalPriceKop > 0n
						? totalPriceKop
						: unitPriceKop > 0n
							? (unitPriceKop * qtyMilli + 500n) / 1000n
							: 0n;
			} else if (totalPriceKop > 0n && totalPriceKop % wholeQty === 0n) {
				effectiveQty = wholeQty;
				effectiveUnit = totalPriceKop / wholeQty;
			} else if (totalPriceKop > 0n) {
				effectiveQty = 1n;
				effectiveUnit = totalPriceKop;
			} else {
				effectiveQty = wholeQty;
				effectiveUnit = unitPriceKop;
			}
			const lineName = isFractionalQty
				? buildReceiptLineNameWithQuantity(row.name, qtyMilli)
				: row.name;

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
				name: lineName,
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
