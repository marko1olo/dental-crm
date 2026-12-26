/**
 * apps/api/src/services/clinical/prescriptionValidationService.ts
 *
 * Лёгкий пассивный сервис проверки аллергий при оформлении рецептов.
 * Мандаты 8e (Автономия врача), 8y (0 фарм-паранойи и тяжёлых DDI-матриц, кнопки никогда не disabled).
 */

export type PrescriptionWarningSeverity = "critical" | "high" | "moderate" | "minor";

export interface ClinicalAllergyWarning {
	readonly allergenGroup: string;
	readonly proposedDrug: string;
	readonly severity: PrescriptionWarningSeverity;
	readonly manifestationsRu: string;
	readonly clinicalActionRu: string;
}

export interface ClinicalDdiInteraction {
	readonly primaryDrug: string;
	readonly interactingDrug: string;
	readonly severity: PrescriptionWarningSeverity;
	readonly effectDescriptionRu: string;
	readonly clinicalRecommendationRu: string;
}

export interface SafeAlternativeRecommendation {
	readonly originalDrug: string;
	readonly recommendedAlternatives: readonly string[];
	readonly rationaleRu: string;
}

export interface PrescriptionValidationParams {
	readonly proposedDrugs: readonly string[];
	readonly patientAllergies?: readonly string[] | string | null | undefined;
	readonly patientConditions?: readonly string[] | null | undefined;
	readonly existingMedications?: readonly string[] | null | undefined;
}

export interface PrescriptionValidationResult {
	readonly isValid: boolean;
	readonly safetyAuditPassed: boolean;
	readonly hasAllergyWarning: boolean;
	readonly hasDdiWarning: boolean;
	readonly passiveWarnings: readonly string[];
	readonly allergyWarnings: readonly ClinicalAllergyWarning[];
	readonly drugInteractions: readonly ClinicalDdiInteraction[];
	readonly safeAlternativeRecommendations: readonly SafeAlternativeRecommendation[];
	readonly isDoctorAutonomyPermitted: true; // Мандат 8e: Кнопка выписки НИКОГДА не блокируется
	readonly evaluatedAt: string;
}

const PENICILLIN_KEYWORDS = [
	"пенициллин",
	"пеницилин",
	"бета-лактам",
	"penicillin",
	"amoxicillin",
	"амоксициллин",
	"амоксиклав",
	"аугментин",
	"ампициллин",
	"флемоксин",
	"оксациллин",
	"ampicillin",
	"amoxiclav",
];

const NSAID_KEYWORDS = [
	"нпвс",
	"нпвп",
	"аспирин",
	"nsaid",
	"ибупрофен",
	"ibuprofen",
	"нимесулид",
	"nimesulid",
	"нимесил",
	"кеторолак",
	"ketorolac",
	"кетанов",
	"диклофенак",
	"diclofenac",
	"кетопрофен",
	"ketoprofen",
	"дексалгин",
	"мелоксикам",
	"meloxicam",
	"аспириновая триада",
	"триада самтера",
];

const ANESTHETIC_KEYWORDS = [
	"лидокаин",
	"lidocain",
	"артикаин",
	"articain",
	"ультракаин",
	"новокаин",
	"прокаин",
	"procain",
	"мепивакаин",
	"mepivacain",
	"скандонест",
	"анестетик",
	"anesthetic",
];

export function extractPatientAllergyTerms(raw: unknown): string[] {
	if (!raw) return [];
	if (Array.isArray(raw)) {
		return raw
			.map((item) => (typeof item === "string" ? item : String(item)))
			.map((s) => s.trim())
			.filter(Boolean);
	}
	if (typeof raw === "string") {
		return raw
			.split(/[,;\n\r]+/)
			.map((s) => s.trim())
			.filter(Boolean);
	}
	return [];
}

/**
 * Формирует лаконичное пассивное предупреждение в строгом соответствии с клиническим протоколом.
 * Требование Создателя (1:1 Verbatim):
 * «⚠️ Внимание: в карте отмечена непереносимость пенициллинов. Назначен: Амоксициллин. Альтернатива: Клиндамицин 300 мг»
 */
export function formatPassiveAllergyAlert(
	conflictType: "penicillin" | "nsaid" | "anesthetic" | string,
	drugName: string,
	recommendedAlternative?: string,
): string {
	if (conflictType === "penicillin") {
		const alt = recommendedAlternative || "Клиндамицин 300 мг (или Азитромицин 500 мг)";
		return `⚠️ Внимание: в карте отмечена непереносимость пенициллинов. Назначен: ${drugName}. Альтернатива: ${alt}`;
	}
	if (conflictType === "nsaid") {
		const alt = recommendedAlternative || "Парацетамол 500 мг";
		return `⚠️ Внимание: в карте отмечена непереносимость НПВП/аспирина. Назначен: ${drugName}. Альтернатива: ${alt}`;
	}
	if (conflictType === "anesthetic") {
		const alt = recommendedAlternative || "Мепивакаин 3% без вазоконстриктора";
		return `⚠️ Внимание: в карте отмечена непереносимость местных анестетиков. Назначен: ${drugName}. Альтернатива: ${alt}`;
	}
	const alt = recommendedAlternative ? `. Альтернатива: ${recommendedAlternative}` : "";
	return `⚠️ Внимание: в карте отмечена непереносимость группы препаратов. Назначен: ${drugName}${alt}`;
}

export function validatePrescriptionAllergiesAndSafety(
	params: PrescriptionValidationParams,
): PrescriptionValidationResult {
	const proposed = params.proposedDrugs.filter(Boolean);
	const allergies = extractPatientAllergyTerms(params.patientAllergies);

	const normalizedAllergiesText = allergies.join(" ").toLowerCase();

	const hasPenicillinAllergy = PENICILLIN_KEYWORDS.some((kw) =>
		normalizedAllergiesText.includes(kw),
	);
	const hasNsaidAllergy = NSAID_KEYWORDS.some((kw) =>
		normalizedAllergiesText.includes(kw),
	);
	const hasAnestheticAllergy = ANESTHETIC_KEYWORDS.some((kw) =>
		normalizedAllergiesText.includes(kw),
	);

	const passiveWarnings: string[] = [];
	const allergyWarnings: ClinicalAllergyWarning[] = [];
	const safeAlternativeRecommendations: SafeAlternativeRecommendation[] = [];

	// Лёгкая пассивная сверка назначаемого препарата с заполненным в карте аллергоанамнезом
	for (const drug of proposed) {
		const drugLower = drug.toLowerCase();

		if (hasPenicillinAllergy && PENICILLIN_KEYWORDS.some((kw) => drugLower.includes(kw))) {
			const alt = "Клиндамицин 300 мг (или Азитромицин 500 мг)";
			passiveWarnings.push(formatPassiveAllergyAlert("penicillin", drug, alt));
			allergyWarnings.push({
				allergenGroup: "Пенициллины и бета-лактамные антибиотики",
				proposedDrug: drug,
				severity: "critical",
				manifestationsRu:
					"Риск аллергической реакции при непереносимости бета-лактамов",
				clinicalActionRu:
					"Пассивная подсказка врачу. При необходимости рассмотрите Клиндамицин 300 мг или Азитромицин 500 мг.",
			});
			safeAlternativeRecommendations.push({
				originalDrug: drug,
				recommendedAlternatives: [
					"Клиндамицин 300 мг 3 раза/сут (5–7 дней)",
					"Азитромицин 500 мг 1 раз/сут (3 дня)",
				],
				rationaleRu:
					"Линкозамиды и макролиды не дают перекрёстной реакции с пенициллинами.",
			});
		}

		if (hasNsaidAllergy && NSAID_KEYWORDS.some((kw) => drugLower.includes(kw))) {
			const alt = "Парацетамол 500 мг";
			passiveWarnings.push(formatPassiveAllergyAlert("nsaid", drug, alt));
			allergyWarnings.push({
				allergenGroup: "НПВС / Аспирин / Салицилаты",
				proposedDrug: drug,
				severity: "critical",
				manifestationsRu:
					"Риск реакции гиперчувствительности при непереносимости НПВП",
				clinicalActionRu:
					"Пассивная подсказка врачу. При необходимости рассмотрите Парацетамол 500 мг.",
			});
			safeAlternativeRecommendations.push({
				originalDrug: drug,
				recommendedAlternatives: [
					"Парацетамол 500–1000 мг (до 4 раз/сут, макс 4000 мг/сут)",
				],
				rationaleRu:
					"Парацетамол обычно переносится при непереносимости НПВП.",
			});
		}

		if (hasAnestheticAllergy && ANESTHETIC_KEYWORDS.some((kw) => drugLower.includes(kw))) {
			const alt = "Мепивакаин 3% без вазоконстриктора";
			passiveWarnings.push(formatPassiveAllergyAlert("anesthetic", drug, alt));
			allergyWarnings.push({
				allergenGroup: "Местные анестетики",
				proposedDrug: drug,
				severity: "critical",
				manifestationsRu: "Непереносимость местных анестетиков в анамнезе",
				clinicalActionRu: "Уточнить препарат выбора (например, Мепивакаин 3% без вазоконстриктора).",
			});
			safeAlternativeRecommendations.push({
				originalDrug: drug,
				recommendedAlternatives: ["Мепивакаин 3% без вазоконстриктора"],
				rationaleRu: "Раствор без вазоконстриктора не содержит сульфитного стабилизатора.",
			});
		}
	}

	const hasAllergyWarning = allergyWarnings.length > 0;
	const hasDdiWarning = false;
	const safetyAuditPassed = !hasAllergyWarning;

	return {
		isValid: true,
		safetyAuditPassed,
		hasAllergyWarning,
		hasDdiWarning,
		passiveWarnings,
		allergyWarnings,
		drugInteractions: [],
		safeAlternativeRecommendations,
		isDoctorAutonomyPermitted: true,
		evaluatedAt: new Date().toISOString(),
	};
}
