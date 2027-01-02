function resolveDraftTextField(
	rawDraft: Record<string, unknown>,
	rawKeys: readonly string[],
	existingVisit: Record<string, unknown>,
	existingKey: string,
): string | null {
	for (const key of rawKeys) {
		if (!Object.prototype.hasOwnProperty.call(rawDraft, key)) continue;
		const val = Reflect.get(rawDraft, key);
		if (val === undefined) continue;
		if (val === null) return null;
		if (typeof val === "string") {
			const trimmed = val.trim();
			return trimmed.length > 0 ? trimmed : null;
		}
	}
	const existingVal = Reflect.get(existingVisit, existingKey);
	if (typeof existingVal === "string") {
		const trimmed = existingVal.trim();
		return trimmed.length > 0 ? trimmed : null;
	}
	return null;
}

export function buildEffectiveDraft(
	rawDraft: Record<string, unknown>,
	existingVisit: Record<string, unknown>,
) {
	return {
		complaint: resolveDraftTextField(rawDraft, ["complaint"], existingVisit, "complaint"),
		anamnesis: resolveDraftTextField(rawDraft, ["anamnesis"], existingVisit, "anamnesis"),
		objectiveStatus: resolveDraftTextField(
			rawDraft,
			["objectiveStatus", "statusLocalis"],
			existingVisit,
			"objectiveStatus",
		),
		diagnosis: resolveDraftTextField(
			rawDraft,
			["diagnosis", "diagnosisIcd10"],
			existingVisit,
			"diagnosis",
		),
		treatmentPlan: resolveDraftTextField(
			rawDraft,
			["treatmentPlan", "treatmentDescription"],
			existingVisit,
			"treatmentPlan",
		),
		warnings: Array.isArray(rawDraft.warnings)
			? rawDraft.warnings.filter((w): w is string => typeof w === "string")
			: [],
	};
}
