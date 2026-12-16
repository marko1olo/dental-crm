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
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import { patients } from "../../db/schema.js";
import {
	resolveClinicTaxProfile,
	resolvePositionTaxation,
} from "../../services/fiscal/taxProfileResolver.js";

export interface ResolvedAcquiringFiscalTaxation {
	readonly taxationSystem: Ffd12TaxationSystem;
	readonly vatRate: Ffd12VatRate;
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
