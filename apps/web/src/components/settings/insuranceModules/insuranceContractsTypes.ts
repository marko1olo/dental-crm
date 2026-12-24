/**
 * apps/web/src/components/settings/insuranceModules/insuranceContractsTypes.ts
 *
 * Types and helper functions for Clinic DMS / VHI Insurance Contracts.
 * Governed by Mandates 8b (<= 500 lines), 8d (zero cartoon emojis), 8e (doctor autonomy).
 */

import { clientLogger } from "../../../services/logging/clientLogger";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import type { ContractFormData } from "../insurance/InsuranceContractModal";
import type { InsuranceContract } from "../insuranceContractsPanelData";

export interface GuaranteeLetterSummary {
	id: string;
	contractId: string | null;
	patientId: string;
	patientFullName: string;
	policyNumber: string;
	insurerName: string;
	letterNumber: string;
	validFrom: string;
	validUntil: string;
	maxCoverageRub: number;
	usedAmountRub: number;
	franchisePct: number;
	curatorFullName: string | null;
	curatorPhone: string | null;
	status: string;
}

export const defaultContractFormData = (): ContractFormData => ({
	companyName: "",
	policyNumberMask: "",
	coverageTherapyPct: "0",
	coverageSurgeryPct: "0",
	coverageOrthoPct: "0",
	coverageHygienePct: "0",
	annualLimitRub: "",
	patientFranchisePct: "0",
	requiresGuaranteeLetter: false,
});

export type StrictPercentInputOutcome =
	| { readonly kind: "empty" }
	| { readonly kind: "valid"; readonly value: number }
	| { readonly kind: "invalid" };

export function parseStrictContractPercent(raw: string): StrictPercentInputOutcome {
	if (raw.trim() === "") return { kind: "empty" };
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0 || parsed > 100) {
		return { kind: "invalid" };
	}
	return { kind: "valid", value: parsed };
}

export const clampPct = (v: string): number => {
	if (v.trim() === "") return 0;
	const parsed = parseStrictFiniteNumber(v);
	if (parsed === null) {
		clientLogger.warn("[insuranceContractsTypes] Некорректное процентное значение ДМС", {
			rawValue: v,
		});
		return 0;
	}
	return Math.min(100, Math.max(0, parsed));
};

export type { ContractFormData, InsuranceContract };
