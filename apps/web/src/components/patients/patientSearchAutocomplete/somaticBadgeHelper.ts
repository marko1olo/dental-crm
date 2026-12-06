import type { Patient } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { evaluatePatientSafetyFlags, isNegativeAllergyStatement } from "../safetyMath";
import type { SomaticBadgeInfo } from "./types";

function extractPatientAllergies(p: Patient): string | null {
	if ("allergies" in p && typeof p.allergies === "string") {
		return p.allergies;
	}
	return null;
}

function extractClinicalSafetyProfile(p: Patient): Record<string, unknown> | null {
	if (isPlainRecord(p.administrativeProfile?.clinicalSafetyProfile)) {
		return p.administrativeProfile.clinicalSafetyProfile;
	}
	if ("clinicalSafetyProfile" in p && isPlainRecord(p.clinicalSafetyProfile)) {
		return p.clinicalSafetyProfile;
	}
	return null;
}

export function getSomaticBadge(p: Patient): SomaticBadgeInfo | null {
	const raw = extractPatientAllergies(p);
	if (raw && raw.trim() && !isNegativeAllergyStatement(raw)) {
		return { label: raw.trim(), isCritical: true };
	}
	const profile = extractClinicalSafetyProfile(p);
	if (profile) {
		const evaluated = evaluatePatientSafetyFlags(profile);
		const first = evaluated.activeFlags[0];
		if (evaluated.hasCriticalStopFlags && first) {
			return { label: first.shortBadge, isCritical: true };
		}
		if (evaluated.hasHighRiskFlags && first) {
			return { label: first.shortBadge, isCritical: false };
		}
	}
	return null;
}
