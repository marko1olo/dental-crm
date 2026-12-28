/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CANONICAL CLINICAL PATHWAY RULEBOOK (Server SSOT for Treatment Plan Drafts)
 * ═══════════════════════════════════════════════════════════════════════════
 * Prevents lightweight VLMs from hallucinating illogical treatment sequences:
 *  - Defines canonical clinical pathways for 10 core findings across stages 1..4
 *  - Formats a compact vendor-neutral, model-neutral, price-free prompt cheat sheet
 *  - Deterministically validates drafted plans against:
 *      * invalid FDI numbers & adult/deciduous mixed-dentition checks
 *      * mutual exclusions (e.g. caries/endo + extraction on the same tooth within
 *        the same scenarioBranch, while permitting explicit alternative branches)
 *      * missing prerequisites (crown on intercalated_gap without implant/bridge)
 *      * thin-bone implant safety (height < 5 mm or width < 4.5 mm requires
 *        closed_sinus | open_sinus | gbr | ridge_split; null height requires
 *        cs3d_targeted_measurement rather than fabricating a safe height)
 *      * stage-order sanity & non-empty clinical sanitization
 *
 * Strictly advisory (MINE-10). Zero commercial brands, zero prices, zero DOM/I/O.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { isDeciduousTooth, isValidFdiToothNumber } from "./dentalFormulaFdi.js";
import type {
	CbctClinicalFindingCode,
	CbctScenarioBranch,
	CbctServiceIntent,
	CbctServiceIntentCode,
	CbctTreatmentPlanStage,
	CbctTreatmentStageCode,
	CbctTreatmentStageOrder,
	TreatmentPlanDraftModule,
} from "../radiology/cbctModularAnalysisContracts.js";

export type RequiredImagingKind =
	| "periapical_or_cs3d"
	| "cs3d_volume"
	| "opg_or_cs3d"
	| "clinical_exam";

export interface ClinicalPathwayRule {
	readonly findingCode: CbctClinicalFindingCode;
	readonly titleRu: string;
	readonly stageOrder: CbctTreatmentStageOrder;
	readonly stageCode: CbctTreatmentStageCode;
	readonly allowedIntents: readonly CbctServiceIntentCode[];
	readonly requiredImaging: RequiredImagingKind;
	readonly prerequisitesRu: readonly string[];
	readonly mutualExclusions: readonly CbctServiceIntentCode[];
	readonly compactPromptLine: string;
}

export const IMPLANT_MIN_HEIGHT_WITHOUT_AUGMENTATION_MM = 5.0;
export const IMPLANT_MIN_WIDTH_WITHOUT_AUGMENTATION_MM = 4.5;

const STAGE_CODE_BY_ORDER: Readonly<Record<CbctTreatmentStageOrder, CbctTreatmentStageCode>> =
	Object.freeze({
		1: "urgent_sanation",
		2: "endo_and_surgery",
		3: "healing_or_osseointegration",
		4: "prosthetics_and_maintenance",
	});

const AUGMENTATION_INTENTS: ReadonlySet<CbctServiceIntentCode> = new Set([
	"sinus_lift_closed",
	"sinus_lift_open",
	"gbr_bone_augmentation",
	"ridge_split_augmentation",
]);

const PRESERVATION_INTENTS: ReadonlySet<CbctServiceIntentCode> = new Set([
	"caries_restoration",
	"endodontic_treatment",
	"endodontic_retreatment",
]);

const EXTRACTION_INTENTS: ReadonlySet<CbctServiceIntentCode> = new Set([
	"tooth_extraction",
	"complex_impaction_extraction",
]);

const MIN_EXPECTED_STAGE_BY_INTENT: Readonly<Record<CbctServiceIntentCode, CbctTreatmentStageOrder>> =
	Object.freeze({
		professional_hygiene: 1,
		cs3d_targeted_measurement: 1,
		caries_restoration: 1,
		tooth_extraction: 1,
		complex_impaction_extraction: 2,
		endodontic_treatment: 2,
		endodontic_retreatment: 2,
		sinus_lift_closed: 2,
		sinus_lift_open: 2,
		gbr_bone_augmentation: 2,
		ridge_split_augmentation: 2,
		implant_placement: 2,
		healing_abutment: 3,
		prosthetic_crown: 4,
		bridge_prosthesis: 4,
		observation_and_recall: 4,
	});

export const CANONICAL_CLINICAL_PATHWAY_RULES: Readonly<
	Record<CbctClinicalFindingCode, ClinicalPathwayRule>
> = Object.freeze({
	hygiene_calculus: {
		findingCode: "hygiene_calculus",
		titleRu: "Зубные отложения и налёт",
		stageOrder: 1,
		stageCode: "urgent_sanation",
		allowedIntents: ["professional_hygiene", "observation_and_recall"],
		requiredImaging: "clinical_exam",
		prerequisitesRu: ["Осмотр десны и глубины карманов перед чисткой."],
		mutualExclusions: [],
		compactPromptLine: "hygiene_calculus→S1:professional_hygiene",
	},
	caries: {
		findingCode: "caries",
		titleRu: "Кариес зуба",
		stageOrder: 1,
		stageCode: "urgent_sanation",
		allowedIntents: ["caries_restoration", "observation_and_recall"],
		requiredImaging: "periapical_or_cs3d",
		prerequisitesRu: ["Очный осмотр и зондирование полости; исключить вскрытие пульпы."],
		mutualExclusions: ["tooth_extraction", "complex_impaction_extraction", "implant_placement"],
		compactPromptLine: "caries→S1:caries_restoration(no extraction same branch)",
	},
	pulpitis: {
		findingCode: "pulpitis",
		titleRu: "Пульпит",
		stageOrder: 2,
		stageCode: "endo_and_surgery",
		allowedIntents: ["endodontic_treatment", "prosthetic_crown", "caries_restoration"],
		requiredImaging: "periapical_or_cs3d",
		prerequisitesRu: ["Оценка сохранности стенок зуба и жизнеспособности пульпы."],
		mutualExclusions: ["tooth_extraction", "complex_impaction_extraction", "implant_placement"],
		compactPromptLine: "pulpitis→S2:endodontic_treatment→S4:crown/restoration(no extraction same branch)",
	},
	apical_periodontitis: {
		findingCode: "apical_periodontitis",
		titleRu: "Апикальный периодонтит",
		stageOrder: 2,
		stageCode: "endo_and_surgery",
		allowedIntents: [
			"endodontic_treatment",
			"endodontic_retreatment",
			"tooth_extraction",
			"implant_placement",
			"observation_and_recall",
			"cs3d_targeted_measurement",
		],
		requiredImaging: "periapical_or_cs3d",
		prerequisitesRu: ["Прицельный снимок или прицельные 3D-срезы для оценки прогноза корня."],
		mutualExclusions: ["caries_restoration", "tooth_extraction"],
		compactPromptLine:
			"apical_periodontitis→S2:endo/retreatment OR branch(extraction_and_implant)",
	},
	root_remnant: {
		findingCode: "root_remnant",
		titleRu: "Разрушенный корень",
		stageOrder: 1,
		stageCode: "urgent_sanation",
		allowedIntents: ["tooth_extraction", "implant_placement", "gbr_bone_augmentation", "healing_abutment", "prosthetic_crown"],
		requiredImaging: "periapical_or_cs3d",
		prerequisitesRu: ["Оценить толщину стенок лунки и близость анатомических структур."],
		mutualExclusions: ["caries_restoration", "endodontic_treatment", "endodontic_retreatment"],
		compactPromptLine: "root_remnant→S1:tooth_extraction→S2/3:implant/healing→S4:crown",
	},
	impacted_third_molar: {
		findingCode: "impacted_third_molar",
		titleRu: "Ретинированный третий моляр",
		stageOrder: 2,
		stageCode: "endo_and_surgery",
		allowedIntents: ["complex_impaction_extraction", "cs3d_targeted_measurement", "observation_and_recall"],
		requiredImaging: "cs3d_volume",
		prerequisitesRu: ["Проверить 3D-ход нижнечелюстного канала или дно пазухи до операции."],
		mutualExclusions: ["caries_restoration", "endodontic_treatment", "implant_placement"],
		compactPromptLine: "impacted_third_molar→S2:cs3d_check+complex_impaction_extraction|observe",
	},
	intercalated_gap: {
		findingCode: "intercalated_gap",
		titleRu: "Включённый дефект зубного ряда",
		stageOrder: 2,
		stageCode: "endo_and_surgery",
		allowedIntents: [
			"cs3d_targeted_measurement",
			"implant_placement",
			"sinus_lift_closed",
			"sinus_lift_open",
			"gbr_bone_augmentation",
			"ridge_split_augmentation",
			"healing_abutment",
			"prosthetic_crown",
			"bridge_prosthesis",
		],
		requiredImaging: "cs3d_volume",
		prerequisitesRu: ["Точный 3D-замер высоты и ширины гребня перед выбором пластики и имплантата."],
		mutualExclusions: ["caries_restoration", "endodontic_treatment", "endodontic_retreatment"],
		compactPromptLine:
			"intercalated_gap→S1:cs3d_measure→S2:(sinus/gbr if h<5|w<4.5)+implant→S3:healing→S4:crown|bridge",
	},
	sinus_mucosal_thickening: {
		findingCode: "sinus_mucosal_thickening",
		titleRu: "Утолщение слизистой верхнечелюстной пазухи",
		stageOrder: 1,
		stageCode: "urgent_sanation",
		allowedIntents: ["cs3d_targeted_measurement", "observation_and_recall", "sinus_lift_closed", "sinus_lift_open"],
		requiredImaging: "cs3d_volume",
		prerequisitesRu: ["Уточнить проходимость соустья и причинный зуб до субантральной пластики."],
		mutualExclusions: [],
		compactPromptLine: "sinus_mucosal_thickening→S1:cs3d_check+observe before sinus_lift",
	},
	bone_loss_vertical: {
		findingCode: "bone_loss_vertical",
		titleRu: "Вертикальный дефицит кости",
		stageOrder: 2,
		stageCode: "endo_and_surgery",
		allowedIntents: [
			"cs3d_targeted_measurement",
			"gbr_bone_augmentation",
			"ridge_split_augmentation",
			"sinus_lift_closed",
			"sinus_lift_open",
			"observation_and_recall",
		],
		requiredImaging: "cs3d_volume",
		prerequisitesRu: ["Оценить объём костного дефекта и риск рецессии по 3D-срезам."],
		mutualExclusions: [],
		compactPromptLine: "bone_loss_vertical→S2:cs3d_check+gbr|ridge_split|sinus_lift",
	},
	crown_needed: {
		findingCode: "crown_needed",
		titleRu: "Потребность в коронке",
		stageOrder: 4,
		stageCode: "prosthetics_and_maintenance",
		allowedIntents: ["prosthetic_crown", "bridge_prosthesis", "endodontic_retreatment"],
		requiredImaging: "periapical_or_cs3d",
		prerequisitesRu: ["Убедиться в герметичности каналов и состоятельности опоры зуба."],
		mutualExclusions: ["tooth_extraction", "complex_impaction_extraction"],
		compactPromptLine: "crown_needed→S4:prosthetic_crown(only on intact root or implant)",
	},
});

export interface PathwayFindingInput {
	readonly fdiCode: number;
	readonly findingCode: CbctClinicalFindingCode;
}

export interface SiteBoneMetricInput {
	readonly availableHeightMm: number | null;
	readonly availableBuccolingualWidthMm: number | null;
}

export type PathwayValidationSeverity = "error" | "warning";

export type PathwayValidationIssueCode =
	| "INVALID_FDI_CODE"
	| "DECIDUOUS_TOOTH_IN_ADULT"
	| "MUTUAL_EXCLUSION_CONFLICT"
	| "CROWN_WITHOUT_IMPLANT_OR_BRIDGE"
	| "IMPLANT_THIN_BONE_NO_AUGMENTATION"
	| "IMPLANT_HEIGHT_UNMEASURED"
	| "STAGE_ORDER_MISMATCH"
	| "MISSING_PREREQUISITE_MEASUREMENT"
	| "CROSS_BRANCH_NOTICE";

export interface PathwayValidationIssue {
	readonly code: PathwayValidationIssueCode;
	readonly severity: PathwayValidationSeverity;
	readonly fdiCode: number | null;
	readonly scenarioBranch: CbctScenarioBranch;
	readonly messageRu: string;
}

export interface PathwayValidationOptions {
	readonly patientAgeYears?: number | undefined;
}

export interface PathwayValidationResult {
	readonly valid: boolean;
	readonly issues: readonly PathwayValidationIssue[];
	readonly sanitizedStages: readonly CbctTreatmentPlanStage[];
}

/**
 * Formats a compact, vendor-neutral, model-neutral, price-free rulebook summary
 * for VLM prompts. Strictly bounded to `maxChars` characters.
 */
export function formatCompactPathwayRulebookForPrompt(maxChars = 1400): string {
	const budget = Math.max(200, Math.floor(maxChars));
	const header = "Canonical pathway rules (stages 1..4, zero prices, zero brands, branch alternatives explicitly):";
	const footer =
		"Rules: never pair caries/endo with extraction on same FDI in same branch; use scenarioBranch to separate alternatives. Never place crown on intercalated_gap without implant or bridge_prosthesis. Never propose implant when height<5mm or width<4.5mm without sinus_lift/gbr/ridge_split; if unmeasured add cs3d_targeted_measurement.";

	const bodyLines = Object.values(CANONICAL_CLINICAL_PATHWAY_RULES).map(
		(rule) => `- ${rule.compactPromptLine}`,
	);
	const full = [header, ...bodyLines, footer].join("\n");
	if (full.length <= budget) return full;

	const lines: string[] = [header];
	const reserve = footer.length + 1;
	let used = header.length;
	for (const line of bodyLines) {
		if (used + line.length + 1 + reserve > budget) break;
		lines.push(line);
		used += line.length + 1;
	}
	const combined = [...lines, footer].join("\n");
	return combined.length <= budget ? combined : combined.slice(0, budget);
}

interface IndexedIntent {
	readonly stageOrder: CbctTreatmentStageOrder;
	readonly intent: CbctServiceIntent;
}

function collectToothIntentsByBranch(
	stages: readonly CbctTreatmentPlanStage[],
): Map<string, IndexedIntent[]> {
	const map = new Map<string, IndexedIntent[]>();
	for (const stage of stages) {
		for (const intent of stage.serviceIntents) {
			for (const fdi of intent.targetFdi) {
				const key = `${fdi}::${intent.scenarioBranch}`;
				const list = map.get(key) ?? [];
				list.push({ stageOrder: stage.stageOrder, intent });
				map.set(key, list);
			}
		}
	}
	return map;
}

function addSyntheticMeasurementIntent(
	stageMap: Map<CbctTreatmentStageOrder, CbctServiceIntent[]>,
	fdiCode: number,
	scenarioBranch: CbctScenarioBranch,
): void {
	const list = stageMap.get(1) ?? [];
	const alreadyExists = list.some(
		(item) =>
			item.intentCode === "cs3d_targeted_measurement" &&
			item.scenarioBranch === scenarioBranch &&
			item.targetFdi.includes(fdiCode),
	);
	if (alreadyExists) return;
	list.push({
		intentCode: "cs3d_targeted_measurement",
		targetFdi: [fdiCode],
		tierHint: "all",
		scenarioBranch,
		linkedFindingRefs: [],
		clinicalCheckBeforeTreatmentRu:
			"Выполнить прицельный 3D-замер высоты и ширины кости по срезам перед выбором тактики.",
	});
	stageMap.set(1, list);
}

/**
 * Deterministically validates a treatment_plan_draft module against canonical
 * clinical pathway rules and optional 3D bone metrics per FDI tooth.
 * Returns structured issues and sanitized stages without throwing.
 */
export function validateTreatmentPlanDraftAgainstRulebook(
	draft: TreatmentPlanDraftModule,
	findings: readonly PathwayFindingInput[],
	boneMetricsByFdi?: Readonly<Partial<Record<number, SiteBoneMetricInput>>>,
	options?: PathwayValidationOptions,
): PathwayValidationResult {
	const issues: PathwayValidationIssue[] = [];
	const findingByFdi = new Map<number, Set<CbctClinicalFindingCode>>();
	const patientAgeYears = options?.patientAgeYears;

	for (const finding of findings) {
		if (!isValidFdiToothNumber(finding.fdiCode)) {
			issues.push({
				code: "INVALID_FDI_CODE",
				severity: "error",
				fdiCode: finding.fdiCode,
				scenarioBranch: "default",
				messageRu: `Недопустимый номер зуба FDI (${finding.fdiCode}) во входных находках.`,
			});
			continue;
		}
		if (
			patientAgeYears !== undefined &&
			patientAgeYears >= 18 &&
			isDeciduousTooth(finding.fdiCode)
		) {
			issues.push({
				code: "DECIDUOUS_TOOTH_IN_ADULT",
				severity: "warning",
				fdiCode: finding.fdiCode,
				scenarioBranch: "default",
				messageRu: `Указан молочный зуб ${finding.fdiCode} при возрасте пациента ${patientAgeYears} лет — проверьте персистенцию или код FDI.`,
			});
		}
		const set = findingByFdi.get(finding.fdiCode) ?? new Set<CbctClinicalFindingCode>();
		set.add(finding.findingCode);
		findingByFdi.set(finding.fdiCode, set);
	}

	// Sanitize stage intents: filter invalid FDI codes and track stage buckets.
	const sanitizedBuckets = new Map<CbctTreatmentStageOrder, CbctServiceIntent[]>();
	const invalidFdiReported = new Set<string>();
	const deciduousReported = new Set<number>();

	for (const stage of draft.stages) {
		for (const intent of stage.serviceIntents) {
			const cleanFdi: number[] = [];
			for (const fdi of intent.targetFdi) {
				if (!isValidFdiToothNumber(fdi)) {
					const dedupeKey = `${fdi}:${intent.scenarioBranch}`;
					if (!invalidFdiReported.has(dedupeKey)) {
						invalidFdiReported.add(dedupeKey);
						issues.push({
							code: "INVALID_FDI_CODE",
							severity: "error",
							fdiCode: fdi,
							scenarioBranch: intent.scenarioBranch,
							messageRu: `Исключён недопустимый номер зуба FDI (${fdi}) из позиции «${intent.intentCode}».`,
						});
					}
					continue;
				}
				if (
					patientAgeYears !== undefined &&
					patientAgeYears >= 18 &&
					isDeciduousTooth(fdi) &&
					!deciduousReported.has(fdi)
				) {
					deciduousReported.add(fdi);
					issues.push({
						code: "DECIDUOUS_TOOTH_IN_ADULT",
						severity: "warning",
						fdiCode: fdi,
						scenarioBranch: intent.scenarioBranch,
						messageRu: `Указан временный зуб ${fdi} у взрослого пациента (${patientAgeYears} лет) — подтвердите клинически.`,
					});
				}
				cleanFdi.push(fdi);
			}

			if (intent.targetFdi.length > 0 && cleanFdi.length === 0) {
				continue;
			}

			const expectedStage = MIN_EXPECTED_STAGE_BY_INTENT[intent.intentCode];
			let targetStageOrder = stage.stageOrder;
			if (intent.intentCode === "prosthetic_crown" && stage.stageOrder < 3) {
				issues.push({
					code: "STAGE_ORDER_MISMATCH",
					severity: "warning",
					fdiCode: cleanFdi[0] ?? null,
					scenarioBranch: intent.scenarioBranch,
					messageRu: "Коронка запланирована раньше этапа протезирования — перенесена на этап 4.",
				});
				targetStageOrder = expectedStage;
			} else if (
				intent.intentCode === "healing_abutment" &&
				stage.stageOrder < 3
			) {
				issues.push({
					code: "STAGE_ORDER_MISMATCH",
					severity: "warning",
					fdiCode: cleanFdi[0] ?? null,
					scenarioBranch: intent.scenarioBranch,
					messageRu: "Формирователь десны перенесён на этап 3 (после остеоинтеграции).",
				});
				targetStageOrder = 3;
			}

			const bucket = sanitizedBuckets.get(targetStageOrder) ?? [];
			bucket.push({
				...intent,
				targetFdi: cleanFdi,
			});
			sanitizedBuckets.set(targetStageOrder, bucket);
		}
	}

	const sanitizedBeforeChecks = Array.from(sanitizedBuckets.entries())
		.sort(([a], [b]) => a - b)
		.map(([stageOrder, serviceIntents]) => ({
			stageOrder,
			stageCode: STAGE_CODE_BY_ORDER[stageOrder],
			serviceIntents,
		}));

	// Check mutual exclusions strictly inside the same (fdiCode, scenarioBranch).
	const byToothAndBranch = collectToothIntentsByBranch(sanitizedBeforeChecks);
	const branchesByFdi = new Map<number, Set<CbctScenarioBranch>>();

	for (const [key, entries] of byToothAndBranch.entries()) {
		const sepIdx = key.indexOf("::");
		const fdi = Number.parseInt(key.slice(0, sepIdx), 10);
		const branch = key.slice(sepIdx + 2) as CbctScenarioBranch;

		const bSet = branchesByFdi.get(fdi) ?? new Set<CbctScenarioBranch>();
		bSet.add(branch);
		branchesByFdi.set(fdi, bSet);

		const intentCodes = new Set<CbctServiceIntentCode>(entries.map((e) => e.intent.intentCode));
		const hasPreservation = Array.from(intentCodes).some((code) => PRESERVATION_INTENTS.has(code));
		const hasExtraction = Array.from(intentCodes).some((code) => EXTRACTION_INTENTS.has(code));
		const hasAugmentation = Array.from(intentCodes).some((code) => AUGMENTATION_INTENTS.has(code));
		const hasImplant = intentCodes.has("implant_placement");
		const hasBridge = intentCodes.has("bridge_prosthesis");
		const hasCrown = intentCodes.has("prosthetic_crown");
		const hasCs3dCheck = intentCodes.has("cs3d_targeted_measurement");

		// 1. Mutual exclusion: caries/endo ∩ extraction in same branch.
		if (hasPreservation && hasExtraction) {
			issues.push({
				code: "MUTUAL_EXCLUSION_CONFLICT",
				severity: "error",
				fdiCode: fdi,
				scenarioBranch: branch,
				messageRu: `Конфликт на зубе ${fdi}: одновременно запланированы сохранение (терапия или эндодонтия) и удаление в одном сценарии. Разнесите варианты по разным сценариям.`,
			});
		}

		// 2. Crown on intercalated_gap without implant or bridge_prosthesis.
		const toothFindings = findingByFdi.get(fdi);
		const isGap = toothFindings?.has("intercalated_gap") === true;
		if (isGap && hasCrown && !hasImplant && !hasBridge) {
			issues.push({
				code: "CROWN_WITHOUT_IMPLANT_OR_BRIDGE",
				severity: "error",
				fdiCode: fdi,
				scenarioBranch: branch,
				messageRu: `Ошибка этапа на позиции ${fdi}: коронка на беззубом промежутке без имплантата или мостовидной конструкции.`,
			});
		}

		// 3. Implant safety against measured/unmeasured 3D bone volume.
		if (hasImplant) {
			const metric = boneMetricsByFdi?.[fdi];
			const height = metric?.availableHeightMm ?? null;
			const width = metric?.availableBuccolingualWidthMm ?? null;

			if (height === null) {
				issues.push({
					code: "IMPLANT_HEIGHT_UNMEASURED",
					severity: "warning",
					fdiCode: fdi,
					scenarioBranch: branch,
					messageRu: `Для позиции ${fdi} отсутствует 3D-замер высоты кости — добавлен прицельный замер перед планированием имплантации.`,
				});
				if (!hasCs3dCheck) {
					addSyntheticMeasurementIntent(sanitizedBuckets, fdi, branch);
				}
			} else if (height < IMPLANT_MIN_HEIGHT_WITHOUT_AUGMENTATION_MM && !hasAugmentation) {
				issues.push({
					code: "IMPLANT_THIN_BONE_NO_AUGMENTATION",
					severity: "error",
					fdiCode: fdi,
					scenarioBranch: branch,
					messageRu: `Критическое предупреждение для позиции ${fdi}: доступная высота кости ${height.toFixed(1)} мм (< ${IMPLANT_MIN_HEIGHT_WITHOUT_AUGMENTATION_MM.toFixed(1)} мм) без синус-лифтинга или костной пластики.`,
				});
			}

			if (
				width !== null &&
				width < IMPLANT_MIN_WIDTH_WITHOUT_AUGMENTATION_MM &&
				!hasAugmentation
			) {
				issues.push({
					code: "IMPLANT_THIN_BONE_NO_AUGMENTATION",
					severity: "error",
					fdiCode: fdi,
					scenarioBranch: branch,
					messageRu: `Критическое предупреждение для позиции ${fdi}: доступная ширина гребня ${width.toFixed(1)} мм (< ${IMPLANT_MIN_WIDTH_WITHOUT_AUGMENTATION_MM.toFixed(1)} мм) без направленной регенерации или расщепления гребня.`,
				});
			}
		}

		// 4. Required cs3d measurement prerequisite for impacted third molars.
		if (
			toothFindings?.has("impacted_third_molar") === true &&
			intentCodes.has("complex_impaction_extraction") &&
			!hasCs3dCheck
		) {
			issues.push({
				code: "MISSING_PREREQUISITE_MEASUREMENT",
				severity: "warning",
				fdiCode: fdi,
				scenarioBranch: branch,
				messageRu: `Перед сложным удалением ретинированного зуба ${fdi} проверьте близость к нижнечелюстному каналу или дну пазухи на 3D-срезах.`,
			});
		}
	}

	// Note alternative branches without treating them as errors.
	for (const [fdi, branches] of branchesByFdi.entries()) {
		if (branches.size > 1) {
			issues.push({
				code: "CROSS_BRANCH_NOTICE",
				severity: "warning",
				fdiCode: fdi,
				scenarioBranch: "default",
				messageRu: `Для зуба ${fdi} заданы альтернативные сценарии (${Array.from(branches).join(", ")}) — выберите итоговый вариант с пациентом.`,
			});
		}
	}

	const sanitizedStages: CbctTreatmentPlanStage[] = Array.from(sanitizedBuckets.entries())
		.sort(([a], [b]) => a - b)
		.map(([stageOrder, serviceIntents]) => ({
			stageOrder,
			stageCode: STAGE_CODE_BY_ORDER[stageOrder],
			serviceIntents,
		}));

	const hasError = issues.some((issue) => issue.severity === "error");
	return {
		valid: !hasError,
		issues,
		sanitizedStages,
	};
}
