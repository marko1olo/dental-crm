import { isNegativeAllergyStatement } from "../../../utils/somaticNorm";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "./somaticDefaults";
import type { PatientClinicalSafetyProfile, PregnancyTrimester } from "./types";

const KNOWN_ALLERGEN_SOURCE =
	"(?:лидокаин\\p{L}*|ксилокаин\\p{L}*|артикаин\\p{L}*|ультракаин\\p{L}*|септанест\\p{L}*|мепивакаин\\p{L}*|скандонест\\p{L}*|новокаин\\p{L}*|прокаин\\p{L}*|анестезин\\p{L}*|сульфит\\p{L}*|метабисульфит\\p{L}*|пенициллин\\p{L}*|амоксициллин\\p{L}*|амоксиклав\\p{L}*|аугментин\\p{L}*|латекс\\p{L}*|нпвп|нпвс|аспирин\\p{L}*|кеторол\\p{L}*|ибупрофен\\p{L}*|диклофенак\\p{L}*|йод\\p{L}*|йодоформ\\p{L}*|бетадин\\p{L}*)";

const KNOWN_ALLERGEN_CLAUSE_RE = new RegExp(
	`(?<![\\p{L}\\p{N}_])${KNOWN_ALLERGEN_SOURCE}(?![\\p{L}\\p{N}_])`,
	"iu",
);

const KNOWN_ALLERGEN_STRIP_RE = new RegExp(
	`(?<![\\p{L}\\p{N}_])(?:на|и|к|аллергия|внимание|препараты?|анестетики?|${KNOWN_ALLERGEN_SOURCE})(?![\\p{L}\\p{N}_])`,
	"giu",
);

const ALLERGY_SENTENCE_RE = /(?:аллерги\S*|непереносимост\S*)/i;

const ALLERGY_CLAUSE_TRIGGER_RE =
	/(?<![\p{L}\p{N}_])(?:аллерги(?:я|и|ю|ей)|аллергическ(?:ая|ий|ое|ие)\s+(?:реакци(?:я|и)|шок)|непереносимост(?:ь|и))(?:\s+(?:на|к)|\s*[:—–-]|(?=\s+[\p{L}]))\s*(.+)$/iu;

const PRE_TRIGGER_NEGATION_RE =
	/(?<![\p{L}\p{N}_])(?:без|нет|отрицает|отсутствует|отсутствуют|не\s+было|не\s+выявлен\p{L}*|не\s+отмечен\p{L}*)\s*$/iu;

const VALUE_NEGATION_RE =
	/(?<![\p{L}\p{N}_])(?:отрицает|отсутствует|отсутствуют|не\s+отягощ[её]н\p{L}*|не\s+выявлен\p{L}*|не\s+отмечен\p{L}*|без\s+особенностей|нет)(?![\p{L}\p{N}_])/iu;

const NESTED_ALLERGY_PREFIX_RE =
	/^(?:(?:аллерги(?:я|и|ю|ей)|аллергическ(?:ая|ий|ое|ие)\s+(?:реакци(?:я|и)|шок)|непереносимост(?:ь|и))(?:\s+(?:на|к)|\s*[:—–-]|(?=\s+[\p{L}]))\s*|(?:на|к|препараты?|анестетики?)\s+)/iu;

const ITEM_SPLIT_RE = /,|(?<![\p{L}\p{N}_])и(?![\p{L}\p{N}_])/iu;

const PACEMAKER_EXS_RE = /(?<![\p{L}\p{N}_])экс(?![\p{L}\p{N}_])/iu;
const PACEMAKER_NEGATION_RE =
	/(?<![\p{L}\p{N}_])(?:нет|отрицает|без|не\s+установлен\p{L}*)\s*(?:кардиостимулятор\p{L}*|экс|пейсмейкер\p{L}*)(?![\p{L}\p{N}_])/iu;

function trimPunctuation(value: string): string {
	return value.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
}

function isAllergenOnlySegment(segment: string): boolean {
	const cleaned = trimPunctuation(segment.replace(/^(?:внимание\s*:\s*)+/i, ""));
	if (!cleaned) return true;
	if (ALLERGY_SENTENCE_RE.test(cleaned)) return true;
	const withoutAllergens = trimPunctuation(cleaned.replace(KNOWN_ALLERGEN_STRIP_RE, " "));
	return withoutAllergens.length === 0 && KNOWN_ALLERGEN_CLAUSE_RE.test(cleaned);
}

export function extractCustomAllergyNotes(text?: string | null): string | undefined {
	if (!text || !text.trim()) return undefined;
	const sentences = text.split(/[.;!\n]+/);
	const customItems: string[] = [];
	const seen = new Set<string>();

	for (const sentence of sentences) {
		const trimmed = trimPunctuation(sentence.replace(/^(?:внимание\s*:\s*)+/i, ""));
		if (!trimmed) continue;
		const match = ALLERGY_CLAUSE_TRIGGER_RE.exec(trimmed);
		if (!match || match.index === undefined) continue;

		const beforeTrigger = trimmed.slice(0, match.index);
		if (PRE_TRIGGER_NEGATION_RE.test(beforeTrigger)) continue;

		const rawPayload = trimPunctuation(match[1] ?? "");
		if (!rawPayload || VALUE_NEGATION_RE.test(rawPayload)) continue;

		for (const rawPart of rawPayload.split(ITEM_SPLIT_RE)) {
			let part = trimPunctuation(rawPart);
			while (NESTED_ALLERGY_PREFIX_RE.test(part)) {
				part = trimPunctuation(part.replace(NESTED_ALLERGY_PREFIX_RE, ""));
			}
			if (!part || VALUE_NEGATION_RE.test(part)) continue;
			if (KNOWN_ALLERGEN_CLAUSE_RE.test(part)) continue;

			const key = part.toLowerCase();
			if (!seen.has(key)) {
				seen.add(key);
				customItems.push(part);
			}
		}
	}

	return customItems.length > 0 ? customItems.join(", ") : undefined;
}

export function stripAllergyClausesFromChronicText(text?: string | null): string | undefined {
	if (!text || !text.trim()) return undefined;
	const sentences = text.split(/[.;!\n]+/);
	const somaticParts: string[] = [];
	for (const sentence of sentences) {
		const trimmed = sentence.replace(/^(?:внимание\s*:\s*)+/i, "").trim();
		if (!trimmed) continue;
		if (ALLERGY_SENTENCE_RE.test(trimmed)) {
			const subItems = trimmed.split(/,/);
			for (const sub of subItems) {
				if (!isAllergenOnlySegment(sub)) {
					const cleanSub = sub.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
					if (cleanSub) somaticParts.push(cleanSub);
				}
			}
			continue;
		}
		if (isAllergenOnlySegment(trimmed)) continue;
		const cleanSentence = trimmed.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
		if (cleanSentence) somaticParts.push(cleanSentence);
	}
	const result = somaticParts.join(". ").trim();
	return result.length > 0 ? result : undefined;
}

export function parseSafetyProfileFromText(text?: string | null | undefined): PatientClinicalSafetyProfile {
	const raw = (text ?? "").toLowerCase();
	if (!raw.trim() || isNegativeAllergyStatement(raw)) {
		return { ...DEFAULT_SOMATIC_HEALTHY_NORM, customAllergyNotes: undefined, pregnancyTrimester: "none" };
	}

	let pregnancyTrimester: PregnancyTrimester = "none";
	if (raw.includes("беременн") || raw.includes("лактац") || raw.includes("триместр") || raw.includes("гв")) {
		if (raw.includes("1 триместр") || raw.includes("1-й триместр")) pregnancyTrimester = "trimester_1";
		else if (raw.includes("3 триместр") || raw.includes("3-й триместр")) pregnancyTrimester = "trimester_3";
		else if (raw.includes("лактац") || raw.includes("гв")) pregnancyTrimester = "lactation";
		else pregnancyTrimester = "trimester_2";
	}

	const hasSevereHypertension = raw.includes("аг 3") || raw.includes("гб 3") || raw.includes("3 стад") || raw.includes("криз") || raw.includes("180/") || raw.includes("190/");
	const hasHypertension = hasSevereHypertension || raw.includes("гипертон") || raw.includes("гипертенз") || raw.includes("давлен") || raw.includes(" гб") || raw.includes(" аг");
	const hasThyrotoxicosis = raw.includes("тиреотоксикоз") || raw.includes("гипертиреоз") || raw.includes("токсический зоб");
	const takesBetaBlockers = raw.includes("бета-блокатор") || raw.includes("бисопролол") || raw.includes("конкор") || raw.includes("анаприлин") || raw.includes("метопролол");
	const hasIhd = raw.includes("ибс") || raw.includes("стенокард") || raw.includes("инфаркт");
	const hasArrhythmia = raw.includes("аритми") || raw.includes("тахикарди");
	const hasCardio = hasHypertension || hasSevereHypertension || hasThyrotoxicosis || takesBetaBlockers || hasIhd || hasArrhythmia;

	return {
		hasArticaineAllergy: raw.includes("артикаин") || raw.includes("ультракаин") || raw.includes("септанест"),
		hasLidocaineAllergy: raw.includes("лидокаин") || raw.includes("ксилокаин"),
		hasMepivacaineAllergy: raw.includes("мепивакаин") || raw.includes("скандонест"),
		hasEsterAnestheticsAllergy: raw.includes("новокаин") || raw.includes("прокаин") || raw.includes("анестезин"),
		hasSulfiteAllergy: raw.includes("сульфит") || raw.includes("метабисульфит"),
		hasPacemakerExs:
			(raw.includes("кардиостимулятор") ||
				raw.includes("электрокардиостимулятор") ||
				PACEMAKER_EXS_RE.test(raw) ||
				raw.includes("пейсмейкер")) &&
			!PACEMAKER_NEGATION_RE.test(raw),
		takesBisphosphonates: raw.includes("бисфосфонат") || raw.includes("акласта") || raw.includes("зомета") || raw.includes("бонвива") || raw.includes("пролиа") || raw.includes("mronj") || raw.includes("бонч"),
		takesAnticoagulants: raw.includes("варфарин") || raw.includes("ксарелто") || raw.includes("эликвис") || raw.includes("прадакса") || raw.includes("плавикс") || raw.includes("тромбо асс") || raw.includes("антикоагулянт"),
		pregnancyTrimester,
		hasCardiovascularDisease: hasCardio,
		hasHypertension,
		hasSevereHypertensionStage3: hasSevereHypertension,
		hasThyrotoxicosis,
		takesBetaBlockers,
		hasIhd,
		hasArrhythmia,
		hasDiabetesMellitus: raw.includes("диабет") || raw.includes("инсулин"),
		hasBronchialAsthma: raw.includes("астма") || raw.includes("бронхиальн"),
		hasEpilepsy: raw.includes("эпилепс") || raw.includes("судорог"),
		hasHepatitis: raw.includes("гепатит"),
		hasHiv: raw.includes("вич") || raw.includes("спид"),
		hasPenicillinAllergy: raw.includes("пенициллин") || raw.includes("амоксициллин") || raw.includes("амоксиклав") || raw.includes("аугментин"),
		hasLatexAllergy: raw.includes("латекс"),
		hasNsaidAllergy: raw.includes("нпвп") || raw.includes("нпвс") || raw.includes("аспирин") || raw.includes("кеторол") || raw.includes("ибупрофен") || raw.includes("диклофенак") || raw.includes("аспириновая астма"),
		hasIodineAllergy: raw.includes("йод") || raw.includes("йодоформ") || raw.includes("бетадин"),
		customAllergyNotes: extractCustomAllergyNotes(text),
		customChronicNotes: stripAllergyClausesFromChronicText(text),
	};
}
