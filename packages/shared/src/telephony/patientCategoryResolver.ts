import type {
	PatientLastVisitSummary,
	TelephonyPatientCategory,
} from "./types.js";
import type {
	TelephonyPatientInsightLike,
	TelephonyPatientLike,
} from "./resolverTypes.js";

export interface TelephonyVipCheckablePatient extends TelephonyPatientLike {
	isVip?: boolean | null | undefined;
	category?: string | null | undefined;
	loyaltyTier?: string | null | undefined;
	tags?: readonly string[] | null | undefined;
	administrativeProfile?: {
		legalRepresentativePhone?: string | null | undefined;
		insurancePolicyNumber?: string | null | undefined;
		loyaltyTier?: string | null | undefined;
	} | null | undefined;
}

/**
 * Resolves patient category ("VIP" | "Постоянный" | "Первичный")
 */
export function resolvePatientCategory(
	patient: TelephonyVipCheckablePatient | TelephonyPatientLike | null | undefined,
	lastVisitSummary?: PatientLastVisitSummary | null | undefined,
	insight?: TelephonyPatientInsightLike | null | undefined,
): TelephonyPatientCategory {
	if (!patient) return "Первичный";

	if ("isVip" in patient && patient.isVip === true) return "VIP";
	if ("category" in patient && patient.category === "VIP") return "VIP";
	const adminLoyaltyTier =
		patient.administrativeProfile && "loyaltyTier" in patient.administrativeProfile
			? patient.administrativeProfile.loyaltyTier
			: undefined;
	const directLoyaltyTier = "loyaltyTier" in patient ? patient.loyaltyTier : undefined;
	if (adminLoyaltyTier === "vip" || directLoyaltyTier === "vip") return "VIP";
	if (
		"tags" in patient &&
		Array.isArray(patient.tags) &&
		patient.tags.some((t: unknown) => typeof t === "string" && t.trim().toLowerCase() === "vip")
	) {
		return "VIP";
	}
	if (patient.notes && /(^|[^a-zA-Zа-яА-ЯёЁ0-9])(vip|вип)($|[^a-zA-Zа-яА-ЯёЁ0-9])/iu.test(patient.notes)) return "VIP";
	if (insight?.clinicalFlags?.some((f) => /(^|[^a-zA-Zа-яА-ЯёЁ0-9])(vip|вип)($|[^a-zA-Zа-яА-ЯёЁ0-9])/iu.test(f))) return "VIP";
	if (insight?.riskReasons?.some((r) => /(^|[^a-zA-Zа-яА-ЯёЁ0-9])(vip|вип)($|[^a-zA-Zа-яА-ЯёЁ0-9])/iu.test(r))) return "VIP";

	if (lastVisitSummary) {
		if (lastVisitSummary.isNewPatient || !lastVisitSummary.lastVisitDate) return "Первичный";
		return "Постоянный";
	}

	if (patient.notes && /первичн/iu.test(patient.notes)) return "Первичный";
	return "Постоянный";
}
