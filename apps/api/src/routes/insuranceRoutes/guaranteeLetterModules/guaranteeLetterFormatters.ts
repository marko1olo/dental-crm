import {
	type DmsGuaranteeLetter,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import {
	isExpiredInClinicTimeZone,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type { dmsGuaranteeLetters, insuranceContracts } from "../../../db/schema.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../../services/reports/managerReports/timezone.js";

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isValidUuid(id: unknown): id is string {
	return typeof id === "string" && UUID_REGEX.test(id);
}

/**
 * Resolves BIGINT kopecks column as SSOT, falling back to legacy numeric rubles column
 * only when kopecks is null or still 0 while rubles holds a non-zero legacy value.
 */
export function resolveDbKopecks(
	kopecksCol: bigint | number | null | undefined,
	rubCol: string | number | null | undefined,
): number {
	const kop = kopecksCol != null ? Number(kopecksCol) : 0;
	if (kop !== 0) return kop;
	return rubCol != null ? rublesToKopecks(Number(rubCol)) : 0;
}

export type DbInsuranceContractRow = typeof insuranceContracts.$inferSelect;

export function formatInsuranceContractResponse(c: DbInsuranceContractRow) {
	const annualLimitKop = c.annualLimitKopecks != null ? Number(c.annualLimitKopecks) : null;
	const resolvedAnnualLimitRub =
		annualLimitKop != null ? kopecksToRubles(annualLimitKop) : null;

	return {
		...c,
		coverageTherapyPct: Number(c.coverageTherapyPct),
		coverageSurgeryPct: Number(c.coverageSurgeryPct),
		coverageOrthoPct: Number(c.coverageOrthoPct),
		coverageHygienePct: Number(c.coverageHygienePct),
		patientFranchisePct: Number(c.patientFranchisePct),
		annualLimitKopecks: annualLimitKop ?? 0,
		annualLimitRub: resolvedAnnualLimitRub,
	};
}

export function safeToIsoString(date: unknown, fallback?: string): string {
	if (date instanceof Date && !Number.isNaN(date.getTime())) {
		return date.toISOString();
	}
	if (typeof date === "string" || typeof date === "number") {
		const parsed = new Date(date);
		if (!Number.isNaN(parsed.getTime())) {
			return parsed.toISOString();
		}
	}
	return fallback ?? new Date().toISOString();
}

export type DbGuaranteeLetterRow = typeof dmsGuaranteeLetters.$inferSelect;

const DMS_GUARANTEE_STATUSES: readonly DmsGuaranteeLetter["status"][] = [
	"active",
	"approved",
	"exhausted",
	"expired",
	"cancelled",
	"pending_letter",
	"pending_approval",
	"billed",
	"paid",
	"draft",
];

function narrowGuaranteeStatus(raw: string): DmsGuaranteeLetter["status"] {
	const found = DMS_GUARANTEE_STATUSES.find((s) => s === raw);
	return found ?? "active";
}

function toStringArray(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((item): item is string => typeof item === "string");
}

export function formatGuaranteeLetterResponse(
	l: DbGuaranteeLetterRow,
	clinicTzOrTodayIso: string = DEFAULT_CLINIC_TIME_ZONE,
) {
	const limitKop = resolveDbKopecks(l.maxCoverageKopecks, null);
	const usedKop = resolveDbKopecks(l.usedAmountKopecks, null);
	const remainingLimitKop = Math.max(0, limitKop - usedKop);
	const franchiseFixedKop = resolveDbKopecks(l.franchiseFixedKopecks, null);
	const maxRub = kopecksToRubles(limitKop);
	const usedRub = kopecksToRubles(usedKop);

	const isYmdDate = /^\d{4}-\d{2}-\d{2}$/.test(clinicTzOrTodayIso);
	const isExpired = Boolean(
		l.validUntil &&
			(isYmdDate
				? l.validUntil < clinicTzOrTodayIso
				: isExpiredInClinicTimeZone(
						l.validUntil,
						resolveClinicTimeZone(clinicTzOrTodayIso),
					)),
	);

	let computedStatus = l.status;
	if ((l.status === "active" || l.status === "approved") && isExpired) {
		computedStatus = "expired";
	} else if ((l.status === "active" || l.status === "approved") && limitKop > 0 && usedKop >= limitKop) {
		computedStatus = "exhausted";
	}

	const franchiseType: "percent" | "fixed_rub" =
		l.franchiseType === "fixed_rub" ? "fixed_rub" : "percent";

	return {
		...l,
		validTo: l.validUntil,
		limitKopecks: limitKop,
		usedKopecks: usedKop,
		remainingLimitKopecks: remainingLimitKop,
		maxCoverageKopecks: limitKop,
		usedAmountKopecks: usedKop,
		franchiseFixedKopecks: franchiseFixedKop,
		status: narrowGuaranteeStatus(computedStatus),
		maxCoverageRub: maxRub,
		usedAmountRub: usedRub,
		franchisePct: Number(l.franchisePct),
		franchiseType,
		franchiseFixedRub: kopecksToRubles(franchiseFixedKop),
		programExclusions: toStringArray(l.programExclusions),
		approvedServiceCodes: toStringArray(l.approvedServiceCodes),
		approvedTeethFdi: toStringArray(l.approvedTeethFdi),
		approvedDiagnosisCodes: toStringArray(l.approvedDiagnosisCodes),
		createdAt: safeToIsoString(l.createdAt),
		updatedAt: safeToIsoString(l.updatedAt),
	};
}
