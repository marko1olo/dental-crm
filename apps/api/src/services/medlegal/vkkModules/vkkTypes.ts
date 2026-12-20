import {
	formatFdiToothDisplay,
	normalizeFdiToothCode,
	type ClinicalGuidelineEntry,
	type DisputeBasisCode,
	type DisputeDomainId,
	type EvidenceCheckRuleCode,
	type ReclamationTripleDeadlines,
	type VkkCommissionMemberInput,
} from "@dental/shared";

export interface VkkVulnerableDefect {
	readonly code: string;
	readonly severity: "high" | "medium";
	readonly titleRu: string;
	readonly recommendationRu: string;
}

export interface VkkChronologyVisitItem {
	readonly visitId: string;
	readonly visitDateIso: string;
	readonly status: string;
	readonly matchesTargetTeeth: boolean;
	readonly complaint: string | null;
	readonly anamnesis: string | null;
	readonly objectiveStatus: string | null;
	readonly diagnosis: string | null;
	readonly diagnosisIcd10: string | null;
	readonly treatmentDescription: string | null;
	readonly procedures: readonly {
		readonly id: string;
		readonly title: string;
		readonly toothCode: string | null;
		readonly priceKopecks: number;
		readonly status: string;
	}[];
	readonly imagingCount: number;
	readonly photosCount: number;
}

export interface VkkPaymentMethodBreakdown {
	readonly cashKopecks: number;
	readonly cardKopecks: number;
	readonly bankOrOnlineKopecks: number;
	readonly dmsInsuranceKopecks: number;
	readonly installmentKopecks: number;
	readonly otherKopecks: number;
}

export interface VkkFinancialComparison {
	readonly claimedAmountKopecks: number;
	readonly billedForTargetTeethKopecks: number;
	readonly paidForTargetTeethKopecks: number;
	readonly otherTeethPaidKopecks: number;
	readonly dmsPaidKopecks: number;
	readonly patientDirectPaidKopecks: number;
	readonly totalPatientPaidKopecks: number;
	readonly overclaimKopecks: number;
	readonly hasOverclaim: boolean;
	readonly cashRefundProhibitedForCashless: boolean;
	readonly byMethodKopecks: VkkPaymentMethodBreakdown;
	readonly warningsRu: readonly string[];
}

export interface VkkRiskPreflightSummary {
	readonly domainId: DisputeDomainId;
	readonly disputeBasis: DisputeBasisCode;
	readonly recommendedStrategy:
		| "defensible_position"
		| "settlement_or_rework"
		| "art32_incurred_settlement"
		| "extract_only_compliance";
	readonly summaryRu: string;
	readonly checkedRules: readonly EvidenceCheckRuleCode[];
	readonly vulnerableDefects: readonly VkkVulnerableDefect[];
	readonly missingEvidenceGaps: readonly VkkVulnerableDefect[];
}

export interface VkkProtocolAssemblyResult {
	readonly reclamationId: string;
	readonly patientId: string;
	readonly domainId: DisputeDomainId;
	readonly disputeBasis: DisputeBasisCode;
	readonly patientNameMaskedForAi: string;
	readonly targetTeeth: readonly string[];
	readonly icd10Codes: readonly string[];
	readonly speakerDoctorId: string | null;
	readonly speakerDoctorName: string;
	readonly votingCommissionMembers: readonly VkkCommissionMemberInput[];
	readonly votingQuorumCount: number;
	readonly chronology: readonly VkkChronologyVisitItem[];
	readonly financialComparison: VkkFinancialComparison;
	readonly riskPreflight: VkkRiskPreflightSummary;
	readonly guidelines: readonly ClinicalGuidelineEntry[];
	readonly citationsValid: boolean;
	readonly citationWarnings: readonly string[];
	readonly dlpMaskedCount: number;
	readonly dlpMaskedCategories: readonly string[];
	readonly scrubbedAiSummary: string;
	readonly protocolText: string;
	readonly tripleDeadlines: ReclamationTripleDeadlines;
}

export function normalizePersonName(raw: string | null | undefined): string {
	return (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function parseNumericQuantity(raw: string | null | undefined): number {
	const parsed = Number(raw ?? "1");
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function computeTreatmentItemTotalKopecks(row: {
	priceKopecks: bigint;
	unitPriceKopecks: bigint;
	discountKopecks: bigint;
	quantity: string;
}): bigint {
	if (row.priceKopecks > 0n) {
		return row.priceKopecks;
	}
	const qtyScaled = BigInt(Math.round(parseNumericQuantity(row.quantity) * 100));
	// Half-up rounding in integer BigInt arithmetic (0 float drift)
	const gross = (row.unitPriceKopecks * qtyScaled + 50n) / 100n;
	return gross > row.discountKopecks ? gross - row.discountKopecks : 0n;
}

export function extractMaxIropzFromText(text: string): number | null {
	const regex = /(?:ИРОПЗ|IROPZ)\s*(?:[>=≈:]|более|свыше)?\s*(0[.,]\d+|1(?:[.,]0+)?)/gi;
	let maxVal: number | null = null;
	for (const match of text.matchAll(regex)) {
		const rawNum = (match[1] ?? "").replace(",", ".");
		const val = Number.parseFloat(rawNum);
		if (Number.isFinite(val)) {
			maxVal = maxVal === null ? val : Math.max(maxVal, val);
		}
	}
	return maxVal;
}

export function computeRoleLabelRu(
	role: VkkCommissionMemberInput["roleInCommission"],
): string {
	switch (role) {
		case "chair":
			return "Председатель комиссии";
		case "deputy":
			return "Заместитель председателя";
		case "secretary":
			return "Секретарь комиссии";
		default:
			return "Член комиссии";
	}
}

export function buildTargetToothMatcher(normalizedTeeth: readonly string[]) {
	const targetToothSet = new Set<string>();
	const targetToothNumbersInt: number[] = [];
	for (const code of normalizedTeeth) {
		targetToothSet.add(code);
		targetToothSet.add(formatFdiToothDisplay(code));
		targetToothNumbersInt.push(Number(code));
	}
	const matchesTargetTooth = (rawToothCode: string | null | undefined): boolean => {
		if (normalizedTeeth.length === 0) return true;
		if (!rawToothCode) return false;
		const norm = normalizeFdiToothCode(rawToothCode);
		if (norm && targetToothSet.has(norm)) return true;
		return targetToothSet.has(rawToothCode.trim());
	};
	return { targetToothNumbersInt, matchesTargetTooth };
}
