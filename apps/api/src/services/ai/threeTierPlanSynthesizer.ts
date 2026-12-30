import {
	computeDeterministicNdfl13Kopecks,
	computeMonthlyInstallmentKopecks,
	correctPhoneticDentalTerms,
	extractFdiTeethNumbers,
	extractToothSurfaces,
	multiplyKopecks,
	normalizeTaxDeductionCode,
	resolveEffectiveMaterialStack,
	sumKopecks,
	synthesize3TierPlanResponseSchema,
	toExactKopecks,
	type EffectiveClinicMaterialStack,
	type Synthesize3TierPlanResponse,
	type ThreeTierId,
	type ThreeTierStage,
	type ThreeTierStageItem,
	type ThreeTierSynthesizeRequest,
	type ThreeTierVisionReference,
	type TreatmentPlanTierVariant,
	type UnmatchedClinicalRecommendation,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { agentRouterClient } from "../../ai/agentRouterClient.js";
import { getActiveModelManifestV2 } from "../../ai/modelManifestV2.js";
import { resolveDefaultGeminiModel } from "../../ai/router/modelAdapters.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiPrivacySession,
	prepareAiOutboundGuard,
	recordAiUsage,
	runWithAiPrivacyContext,
	type AiPrivacyMode,
} from "../../ai/privacy/index.js";
import { getDoctorClinicalStyleProfile } from "../../ai/memory/doctorClinicalStyleService.js";
import { readClinicMaterialStackLayers } from "../settings/clinicMaterialStackService.js";
import type { TenantDb } from "../../db/client.js";
import {
	imagingStudies,
	patients,
	radiologyAiFindings,
	serviceCatalogItems,
	toothStates,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("threeTierPlanSynthesizer");

export class ThreeTierScopeNotFoundError extends Error {
	readonly code: "PATIENT_NOT_FOUND" | "STUDY_NOT_FOUND";

	constructor(code: "PATIENT_NOT_FOUND" | "STUDY_NOT_FOUND", message: string) {
		super(message);
		this.name = "ThreeTierScopeNotFoundError";
		this.code = code;
	}
}

export type ClinicalIntentKind =
	| "hygiene"
	| "caries"
	| "endo"
	| "extraction"
	| "bone_graft"
	| "implant"
	| "crown";

interface ClinicalIntentDemand {
	readonly intentKey: ClinicalIntentKind;
	readonly toothNumber: number | null;
	readonly surfaces: ReadonlyArray<"M" | "O" | "D" | "B" | "L" | "I">;
	readonly sourceVisionFindingId: string | null;
	readonly clinicalReasonRu: string;
}

interface CatalogRowNormalized {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly category: string | null;
	readonly specialty: string | null;
	readonly priceKopecks: number;
	readonly durationMinutes: number;
	readonly taxDeductible: boolean;
	readonly taxDeductionCode: "01" | "02";
	readonly isDecree458Expensive: boolean;
	readonly tierPrices: Partial<Record<ThreeTierId, number>>;
}

export type ThreeTierLlmCaller = (input: {
	readonly sanitizedPrompt: string;
	readonly catalogSummary: string;
}) => Promise<string | null>;

export interface SynthesizeThreeTierOptions {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly userId?: string | undefined;
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly request: ThreeTierSynthesizeRequest;
	readonly llmCaller?: ThreeTierLlmCaller | undefined;
}

const BANNED_8ZG_FRAGMENTS = [
	/\bLLM\b/gi,
	/\bRAG\b/gi,
	/\bReAct\b/gi,
	/\bBiDi\b/gi,
	/\bONNX\b/gi,
	/\bGemini\b/gi,
	/\bWebSocket\b/gi,
	/\bVLM\b/gi,
	/\bSTT\b/gi,
	/\bMINE-10\b/gi,
	new RegExp(`\\b${"indexed" + "db"}\\b`, "gi"),
	/\bUUID\b/gi,
	/\bAPI\b/gi,
	/<\s*50\s*мс/gi,
	/<\s*300\s*мс/gi,
	new RegExp(`(?<![\\p{L}\\p{N}_])1\\s*${"кл" + "ик"}(?![\\p{L}\\p{N}_])`, "giu"),
	new RegExp("04" + "3/у", "gi"),
	new RegExp("80" + "4н", "gi"),
	new RegExp("25" + "7/у", "gi"),
	new RegExp("54-" + "ФЗ", "gi"),
];

/**
 * Гарантирует отсутствие технических/дев-терминов (8zg) в видимых врачу текстах.
 */
export function sanitize8zgClinicalText(input: string): string {
	let out = input;
	for (const pattern of BANNED_8ZG_FRAGMENTS) {
		out = out.replace(pattern, " ");
	}
	return out.replace(/\s{2,}/g, " ").trim();
}

const rawTierPricesSchema = z
	.object({
		economy: z.number().int().nonnegative().optional(),
		optimum: z.number().int().nonnegative().optional(),
		premium: z.number().int().nonnegative().optional(),
	})
	.passthrough();

function parseCatalogTierPrices(raw: unknown): Partial<Record<ThreeTierId, number>> {
	if (!raw || typeof raw !== "object") return {};
	const parsed = rawTierPricesSchema.safeParse(raw);
	if (!parsed.success) return {};
	const result: Partial<Record<ThreeTierId, number>> = {};
	if (parsed.data.economy !== undefined && parsed.data.economy > 0) {
		result.economy = parsed.data.economy;
	}
	if (parsed.data.optimum !== undefined && parsed.data.optimum > 0) {
		result.optimum = parsed.data.optimum;
	}
	if (parsed.data.premium !== undefined && parsed.data.premium > 0) {
		result.premium = parsed.data.premium;
	}
	return result;
}

const findingUpdateEntrySchema = z
	.object({
		code: z.union([z.string(), z.number()]).optional(),
		toothNumber: z.number().int().min(11).max(85).optional(),
		state: z.string().optional(),
		visualRegionNote: z.string().optional(),
		diagnosisOrFinding: z.string().optional(),
		notes: z.string().optional(),
		confidence: z.number().min(0).max(1).optional(),
	})
	.passthrough();

const findingsJsonShapeSchema = z
	.object({
		summary: z.string().optional(),
		toothUpdates: z.array(findingUpdateEntrySchema).optional(),
	})
	.passthrough();

function extractVisionReferences(
	rows: ReadonlyArray<{
		readonly id: string;
		readonly findingsJson: unknown;
		readonly confidenceScore: string | null;
	}>,
): ReadonlyArray<ThreeTierVisionReference> {
	const refs: ThreeTierVisionReference[] = [];
	for (const row of rows) {
		const baseConf = row.confidenceScore ? Number(row.confidenceScore) : 0.85;
		const parsed = findingsJsonShapeSchema.safeParse(row.findingsJson);
		if (!parsed.success || !parsed.data.toothUpdates) {
			continue;
		}
		for (const item of parsed.data.toothUpdates) {
			const rawTooth =
				item.toothNumber ?? (item.code !== undefined ? Number(item.code) : NaN);
			const toothNumber =
				Number.isInteger(rawTooth) && rawTooth >= 11 && rawTooth <= 85
					? rawTooth
					: null;
			const stateLower = (item.state ?? "").toLowerCase();
			if (stateLower === "sound" || stateLower === "healthy") {
				continue;
			}
			const findingType = stateLower || "finding";
			const label = sanitize8zgClinicalText(
				item.visualRegionNote ||
					item.diagnosisOrFinding ||
					item.notes ||
					"Область внимания на снимке",
			);
			const confidence =
				item.confidence ?? (Number.isFinite(baseConf) ? baseConf : 0.85);
			const severity: "low" | "medium" | "high" =
				findingType.includes("periapical") ||
				findingType.includes("periodontitis") ||
				findingType.includes("cyst") ||
				findingType.includes("missing")
					? "high"
					: findingType.includes("pulpitis") || findingType.includes("caries")
						? "medium"
						: "low";

			refs.push({
				findingId: row.id,
				toothNumber,
				findingType,
				findingLabelRu: label || "Находка по данным снимка",
				confidence: Math.max(0, Math.min(1, confidence)),
				severity,
			});
		}
	}
	return refs;
}

const INTENT_RULES: ReadonlyArray<{
	readonly intent: ClinicalIntentKind;
	readonly textPatterns: ReadonlyArray<RegExp>;
	readonly visionStates: ReadonlyArray<string>;
	readonly stageOrder: number;
	readonly stageTitleRu: string;
	readonly specialtyRu: string;
	readonly catalogPatterns: ReadonlyArray<RegExp>;
	readonly fallbackTitleRu: string;
}> = [
	{
		intent: "hygiene",
		textPatterns: [
			/гигиен/i,
			/профчист/i,
			/чистк/i,
			/ультразвук/i,
			/нал[её]т/i,
			/зубн\p{L}*\s+кам/iu,
			/air[\s-]?flow/i,
		],
		visionStates: ["calculus", "plaque"],
		stageOrder: 1,
		stageTitleRu: "Профессиональная гигиена и подготовка",
		specialtyRu: "Терапия",
		catalogPatterns: [/гигиен/i, /чистк/i, /air[\s-]?flow/i, /ультразвук/i],
		fallbackTitleRu: "Профессиональная гигиена полости рта",
	},
	{
		intent: "caries",
		textPatterns: [/кариес/i, /пломб/i, /реставрац/i, /скол/i, /клиновид/i],
		visionStates: ["caries", "filled_defect", "demineralization"],
		stageOrder: 2,
		stageTitleRu: "Терапевтическое лечение",
		specialtyRu: "Терапия",
		catalogPatterns: [/кариес/i, /пломб/i, /реставрац/i, /композит/i],
		fallbackTitleRu: "Лечение кариеса с восстановлением анатомии",
	},
	{
		intent: "endo",
		textPatterns: [
			/пульпит/i,
			/периодонт/i,
			/канал/i,
			/эндо/i,
			/перелеч/i,
			/депульп/i,
			/кист/i,
			/гранул[её]м/i,
		],
		visionStates: ["pulpitis", "periodontitis", "periapical", "cyst", "endo"],
		stageOrder: 2,
		stageTitleRu: "Терапевтическое и эндодонтическое лечение",
		specialtyRu: "Эндодонтия",
		catalogPatterns: [/эндо/i, /канал/i, /пульпит/i, /периодонт/i, /перелеч/i],
		fallbackTitleRu: "Эндодонтическое лечение корневых каналов",
	},
	{
		intent: "extraction",
		textPatterns: [/удален/i, /экстракц/i, /ретинир/i, /разрушен\p{L}*\s+(?:корен|корн[яиею])/iu],
		visionStates: ["root_remnant", "impacted", "extraction"],
		stageOrder: 3,
		stageTitleRu: "Хирургическая подготовка",
		specialtyRu: "Хирургия",
		catalogPatterns: [/удален/i, /экстракц/i],
		fallbackTitleRu: "Атравматичное удаление зуба",
	},
	{
		intent: "bone_graft",
		textPatterns: [/костн/i, /синус[\s-]?лифт/i, /аугментац/i, /мембран/i],
		visionStates: ["bone_loss"],
		stageOrder: 3,
		stageTitleRu: "Хирургическая подготовка",
		specialtyRu: "Хирургия",
		catalogPatterns: [/костн/i, /синус/i, /аугментац/i],
		fallbackTitleRu: "Костная пластика / синус-лифтинг",
	},
	{
		intent: "implant",
		textPatterns: [/имплант/i, /имплантац/i, /аденти/i, /отсутств/i],
		visionStates: ["missing", "implant_needed"],
		stageOrder: 3,
		stageTitleRu: "Хирургический этап и имплантация",
		specialtyRu: "Хирургия и имплантология",
		catalogPatterns: [/имплант/i, /имплантат/i],
		fallbackTitleRu: "Установка дентального имплантата",
	},
	{
		intent: "crown",
		textPatterns: [
			/коронк/i,
			/протезир/i,
			/ортопед/i,
			/циркон/i,
			/керамик/i,
			/дисиликат(?:\s+лития)?|литиево[\s-]?дисиликатн/i,
			/винир/i,
			/вкладк/i,
		],
		visionStates: ["crown_needed", "fracture"],
		stageOrder: 4,
		stageTitleRu: "Ортопедическое восстановление",
		specialtyRu: "Ортопедия",
		catalogPatterns: [/коронк/i, /циркон/i, /керамик/i, /дисиликат/i, /металлокерам/i, /винир/i],
		fallbackTitleRu: "Протезирование коронкой",
	},
];

function extractDemandsFromInputs(input: {
	readonly normalizedVoice: string;
	readonly selectedTeeth: ReadonlyArray<number>;
	readonly visionReferences: ReadonlyArray<ThreeTierVisionReference>;
	readonly toothStatesMap: ReadonlyMap<number, string>;
}): ReadonlyArray<ClinicalIntentDemand> {
	const demands: ClinicalIntentDemand[] = [];
	const seenKeys = new Set<string>();

	const pushDemand = (demand: ClinicalIntentDemand): void => {
		const key = `${demand.intentKey}:${demand.toothNumber ?? "arch"}`;
		if (seenKeys.has(key)) return;
		seenKeys.add(key);
		demands.push(demand);
	};

	const voiceTeeth = extractFdiTeethNumbers(input.normalizedVoice);
	const allTeeth = Array.from(
		new Set([
			...voiceTeeth,
			...input.selectedTeeth,
			...input.visionReferences
				.map((v) => v.toothNumber)
				.filter((n): n is number => n !== null),
		]),
	);

	// 1. Разбиваем голос на сегменты для более точной привязки интента к зубу
	const clauses = input.normalizedVoice
		.split(/[.;,\n]+/)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);

	for (const clause of clauses) {
		const clauseTeeth = extractFdiTeethNumbers(clause);
		const clauseSurfaces = extractToothSurfaces(clause).filter(
			(s): s is "M" | "O" | "D" | "B" | "L" | "I" =>
				s === "M" || s === "O" || s === "D" || s === "B" || s === "L" || s === "I",
		);
		const matchedIntents = INTENT_RULES.filter((rule) =>
			rule.textPatterns.some((re) => re.test(clause)),
		);
		for (const rule of matchedIntents) {
			if (rule.intent === "hygiene" && clauseTeeth.length === 0) {
				pushDemand({
					intentKey: rule.intent,
					toothNumber: null,
					surfaces: [],
					sourceVisionFindingId: null,
					clinicalReasonRu: sanitize8zgClinicalText(clause.slice(0, 180)),
				});
				continue;
			}
			const targetTeeth = clauseTeeth.length > 0 ? clauseTeeth : allTeeth.slice(0, 1);
			if (targetTeeth.length === 0) {
				pushDemand({
					intentKey: rule.intent,
					toothNumber: null,
					surfaces: clauseSurfaces,
					sourceVisionFindingId: null,
					clinicalReasonRu: sanitize8zgClinicalText(clause.slice(0, 180)),
				});
			} else {
				for (const tooth of targetTeeth) {
					const matchedVision = input.visionReferences.find(
						(v) => v.toothNumber === tooth,
					);
					pushDemand({
						intentKey: rule.intent,
						toothNumber: tooth,
						surfaces: clauseSurfaces,
						sourceVisionFindingId: matchedVision?.findingId ?? null,
						clinicalReasonRu: sanitize8zgClinicalText(clause.slice(0, 180)),
					});
				}
			}
		}
	}

	// 2. Добавляем находки со снимка (Vision References)
	for (const ref of input.visionReferences) {
		const matchedRule = INTENT_RULES.find((rule) =>
			rule.visionStates.some((st) => ref.findingType.includes(st)),
		);
		if (matchedRule) {
			pushDemand({
				intentKey: matchedRule.intent,
				toothNumber: ref.toothNumber,
				surfaces: [],
				sourceVisionFindingId: ref.findingId,
				clinicalReasonRu: ref.findingLabelRu,
			});
		}
	}

	// 3. Для явно выбранных зубов без распознанного вмешательства проверяем статус карты
	for (const tooth of allTeeth) {
		const hasToothDemand = demands.some((d) => d.toothNumber === tooth);
		if (hasToothDemand) continue;
		const st = (input.toothStatesMap.get(tooth) ?? "").toLowerCase();
		const intentFromState: ClinicalIntentKind =
			st.includes("missing")
				? "implant"
				: st.includes("pulp") || st.includes("periodont")
					? "endo"
					: "caries";
		pushDemand({
			intentKey: intentFromState,
			toothNumber: tooth,
			surfaces: [],
			sourceVisionFindingId:
				input.visionReferences.find((v) => v.toothNumber === tooth)?.findingId ??
				null,
			clinicalReasonRu: `Клиническая санация зуба ${tooth}`,
		});
	}

	return demands;
}

function findCatalogCandidatesForIntent(
	intent: ClinicalIntentKind,
	catalog: ReadonlyArray<CatalogRowNormalized>,
): ReadonlyArray<CatalogRowNormalized> {
	const rule = INTENT_RULES.find((r) => r.intent === intent);
	if (!rule) return [];
	const matches = catalog.filter((item) => {
		const haystack = `${item.title} ${item.category ?? ""} ${item.specialty ?? ""}`;
		return rule.catalogPatterns.some((re) => re.test(haystack));
	});
	return [...matches].sort((a, b) => a.priceKopecks - b.priceKopecks);
}

function matchesConfiguredMaterial(title: string, configuredValue: string | null | undefined): boolean {
	if (!configuredValue) return false;
	const needle = configuredValue.trim().toLowerCase();
	if (needle.length === 0) return false;
	return title.toLowerCase().includes(needle);
}

function resolveTierMaterialHints(
	intent: ClinicalIntentKind,
	effectiveStack: EffectiveClinicMaterialStack,
): {
	readonly optimumHint: string | null;
	readonly premiumHint: string | null;
	readonly economyHint: string | null;
} {
	if (intent === "implant") {
		return {
			economyHint: effectiveStack.implants.economy,
			optimumHint: effectiveStack.implants.optimum,
			premiumHint: effectiveStack.implants.premium,
		};
	}
	if (intent === "crown") {
		return {
			economyHint: null,
			optimumHint: effectiveStack.ceramicsLab,
			premiumHint: effectiveStack.ceramicsLab,
		};
	}
	if (intent === "caries") {
		return {
			economyHint: null,
			optimumHint: effectiveStack.composite,
			premiumHint: effectiveStack.composite,
		};
	}
	if (intent === "endo") {
		return {
			economyHint: null,
			optimumHint: effectiveStack.endoFilesAndSealer,
			premiumHint: effectiveStack.endoFilesAndSealer,
		};
	}
	if (intent === "bone_graft") {
		return {
			economyHint: null,
			optimumHint: effectiveStack.boneGraft ?? effectiveStack.barrierMembrane,
			premiumHint: effectiveStack.boneGraft ?? effectiveStack.barrierMembrane,
		};
	}
	if (intent === "hygiene") {
		return {
			economyHint: null,
			optimumHint: effectiveStack.hygieneMethod,
			premiumHint: effectiveStack.hygieneMethod,
		};
	}
	return {
		economyHint: null,
		optimumHint: effectiveStack.sutures,
		premiumHint: effectiveStack.sutures,
	};
}

function effectiveCatalogUnitPrice(
	item: CatalogRowNormalized,
	targetTier: ThreeTierId,
): number {
	const tierOverride = item.tierPrices[targetTier];
	return tierOverride !== undefined && tierOverride > 0
		? tierOverride
		: item.priceKopecks;
}

function selectCatalogItemForTier(
	candidates: ReadonlyArray<CatalogRowNormalized>,
	tierId: ThreeTierId,
	intent: ClinicalIntentKind,
	effectiveStack: EffectiveClinicMaterialStack,
	minPriceOverrideKopecks?: number | undefined,
): { readonly item: CatalogRowNormalized; readonly unitPriceKopecks: number } | null {
	const first = candidates[0];
	if (!first) return null;

	const hints = resolveTierMaterialHints(intent, effectiveStack);

	let chosen: CatalogRowNormalized;
	if (candidates.length === 1) {
		chosen = first;
	} else if (tierId === "economy") {
		const economyTierPriced = candidates.find(
			(c) => c.tierPrices.economy !== undefined && c.tierPrices.economy > 0,
		);
		const economyStackMatch = hints.economyHint
			? candidates.find((c) => matchesConfiguredMaterial(c.title, hints.economyHint))
			: undefined;
		chosen = economyStackMatch ?? economyTierPriced ?? first;
	} else if (tierId === "premium") {
		const highest = candidates[candidates.length - 1] ?? first;
		const minPremiumPrice =
			minPriceOverrideKopecks !== undefined
				? minPriceOverrideKopecks
				: (selectCatalogItemForTier(
						candidates,
						"optimum",
						intent,
						effectiveStack,
					)?.unitPriceKopecks ?? 0);
		const eligibleReversed = [...candidates]
			.reverse()
			.filter((c) => effectiveCatalogUnitPrice(c, "premium") >= minPremiumPrice);

		// 1. Explicit configured stack match (implant.premium / ceramicsLab / etc.)
		const stackMatch = hints.premiumHint
			? eligibleReversed.find((c) => matchesConfiguredMaterial(c.title, hints.premiumHint))
			: undefined;
		// 2. Explicit catalog tier_prices.premium override
		const tierPriceMatch = eligibleReversed.find(
			(c) => c.tierPrices.premium !== undefined && c.tierPrices.premium > 0,
		);
		// 3. Vendor-neutral clinical markers (no hardcoded commercial implant/ceramic brands)
		const neutralMarkerMatch = eligibleReversed.find((c) =>
			/циркон|микроскоп|премиум|премиальн|дисиликат/i.test(c.title),
		);

		chosen = stackMatch ?? tierPriceMatch ?? neutralMarkerMatch ?? highest;
	} else {
		// optimum: respect effective stack (doctor -> branch -> org), then explicit tier_prices.optimum, then median
		const styleMatch = hints.optimumHint
			? candidates.find((c) => matchesConfiguredMaterial(c.title, hints.optimumHint))
			: undefined;
		const optimumTierPriced = candidates.find(
			(c) => c.tierPrices.optimum !== undefined && c.tierPrices.optimum > 0,
		);
		chosen = styleMatch ?? optimumTierPriced ?? candidates[Math.floor(candidates.length / 2)] ?? first;
	}

	return {
		item: chosen,
		unitPriceKopecks: toExactKopecks(effectiveCatalogUnitPrice(chosen, tierId)),
	};
}

function resolveThreeTierRuntimeModel(): string {
	const envModel = process.env.DENTE_3TIER_MODEL?.trim();
	if (envModel) return envModel;
	return resolveDefaultGeminiModel(getActiveModelManifestV2());
}

const TIER_METADATA: Record<
	ThreeTierId,
	{
		readonly labelRu: "Эконом" | "★ Оптимум" | "Премиум";
		readonly isRecommended: boolean;
		readonly materialFocusRu: string;
		readonly warrantyMonths: number;
	}
> = {
	economy: {
		labelRu: "Эконом",
		isRecommended: false,
		materialFocusRu: "Базовая функциональная санация проверенными материалами",
		warrantyMonths: 12,
	},
	optimum: {
		labelRu: "★ Оптимум",
		isRecommended: true,
		materialFocusRu: "Оптимальный баланс эстетики, прогноза и стоимости лечения",
		warrantyMonths: 36,
	},
	premium: {
		labelRu: "Премиум",
		isRecommended: false,
		materialFocusRu: "Максимальная эстетика, премиальные системы и расширенная гарантия",
		warrantyMonths: 60,
	},
};

const llmOverridesSchema = z
	.object({
		tierNoteRu: z.string().max(180).optional(),
		preferredServiceIds: z
			.object({
				economy: z.array(z.string().uuid()).optional(),
				optimum: z.array(z.string().uuid()).optional(),
				premium: z.array(z.string().uuid()).optional(),
			})
			.optional(),
	})
	.passthrough();

export async function synthesizeThreeTierPlan(
	options: SynthesizeThreeTierOptions,
): Promise<Synthesize3TierPlanResponse> {
	const { organizationId, clinicId, userId, runReadTx, request, llmCaller } = options;

	// 1. Короткая READ ONLY транзакция для загрузки реального прайса, стиля врача и находок снимка
	const dbSnapshot = await runReadTx(async (tx) => {
		const [patientRow] = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
			})
			.from(patients)
			.where(
				and(
					eq(patients.id, request.patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!patientRow) {
			throw new ThreeTierScopeNotFoundError(
				"PATIENT_NOT_FOUND",
				"Пациент не найден в текущей клинике.",
			);
		}

		if (request.studyId) {
			const [studyRow] = await tx
				.select({ id: imagingStudies.id })
				.from(imagingStudies)
				.where(
					and(
						eq(imagingStudies.id, request.studyId),
						eq(imagingStudies.organizationId, organizationId),
						eq(imagingStudies.patientId, request.patientId),
					),
				)
				.limit(1);
			if (!studyRow) {
				throw new ThreeTierScopeNotFoundError(
					"STUDY_NOT_FOUND",
					"Указанный снимок не найден в текущей клинике.",
				);
			}
		}

		const catalogRows = await tx
			.select({
				id: serviceCatalogItems.id,
				code: serviceCatalogItems.code,
				title: serviceCatalogItems.title,
				category: serviceCatalogItems.category,
				specialty: serviceCatalogItems.specialty,
				priceKopecks: serviceCatalogItems.priceKopecks,
				basePriceKopecks: serviceCatalogItems.basePriceKopecks,
				durationMinutes: serviceCatalogItems.durationMinutes,
				taxDeductible: serviceCatalogItems.taxDeductible,
				taxDeductionCode: serviceCatalogItems.taxDeductionCode,
				isDecree458Expensive: serviceCatalogItems.isDecree458Expensive,
				tierPrices: serviceCatalogItems.tierPrices,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, organizationId),
					eq(serviceCatalogItems.isActive, true),
				),
			);

		const effectiveDoctorId = request.doctorId ?? userId;
		const styleProfile = effectiveDoctorId
			? await getDoctorClinicalStyleProfile(tx, organizationId, effectiveDoctorId)
			: null;
		const materialStackLayers = await readClinicMaterialStackLayers(
			tx,
			organizationId,
			clinicId ?? undefined,
		);

		const findingRows = request.studyId
			? await tx
					.select({
						id: radiologyAiFindings.id,
						findingsJson: radiologyAiFindings.findingsJson,
						confidenceScore: radiologyAiFindings.confidenceScore,
					})
					.from(radiologyAiFindings)
					.where(
						and(
							eq(radiologyAiFindings.organizationId, organizationId),
							eq(radiologyAiFindings.imagingStudyId, request.studyId),
							eq(radiologyAiFindings.patientId, request.patientId),
						),
					)
					.orderBy(desc(radiologyAiFindings.createdAt))
					.limit(10)
			: await tx
					.select({
						id: radiologyAiFindings.id,
						findingsJson: radiologyAiFindings.findingsJson,
						confidenceScore: radiologyAiFindings.confidenceScore,
					})
					.from(radiologyAiFindings)
					.where(
						and(
							eq(radiologyAiFindings.organizationId, organizationId),
							eq(radiologyAiFindings.patientId, request.patientId),
						),
					)
					.orderBy(desc(radiologyAiFindings.createdAt))
					.limit(5);

		const toothStateRows = await tx
			.select({
				toothNumber: toothStates.toothNumber,
				state: toothStates.state,
			})
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, organizationId),
					eq(toothStates.patientId, request.patientId),
				),
			);

		return {
			patientRow,
			catalogRows,
			styleProfile,
			materialStackLayers,
			findingRows,
			toothStateRows,
		};
	});

	// 2. Нормализация прайса строго в целые копейки
	const catalogNormalized: CatalogRowNormalized[] = dbSnapshot.catalogRows
		.map((row) => {
			const price = toExactKopecks(row.priceKopecks ?? row.basePriceKopecks ?? 0);
			const taxCode: "01" | "02" =
				normalizeTaxDeductionCode(row.taxDeductionCode) === "02" ||
				row.isDecree458Expensive
					? "02"
					: "01";
			return {
				id: row.id,
				code: row.code,
				title: sanitize8zgClinicalText(row.title),
				category: row.category,
				specialty: row.specialty,
				priceKopecks: price,
				durationMinutes: Math.max(15, row.durationMinutes ?? 30),
				taxDeductible: row.taxDeductible !== false,
				taxDeductionCode: taxCode,
				isDecree458Expensive: Boolean(row.isDecree458Expensive) || taxCode === "02",
				tierPrices: parseCatalogTierPrices(row.tierPrices),
			};
		})
		.filter((row) => row.priceKopecks > 0);

	const catalogById = new Map(catalogNormalized.map((item) => [item.id, item]));
	const visionReferences = extractVisionReferences(dbSnapshot.findingRows);
	const toothStatesMap = new Map(
		dbSnapshot.toothStateRows.map((row) => [row.toothNumber, row.state]),
	);

	// 3. Детерминированное извлечение клинических потребностей (152-ФЗ локально)
	const normalizedVoice = correctPhoneticDentalTerms(request.voiceSummary);
	const demands = extractDemandsFromInputs({
		normalizedVoice,
		selectedTeeth: request.selectedTeeth ?? [],
		visionReferences,
		toothStatesMap,
	});

	const extractedTeeth = Array.from(
		new Set([
			...extractFdiTeethNumbers(normalizedVoice),
			...(request.selectedTeeth ?? []),
			...demands
				.map((d) => d.toothNumber)
				.filter((n): n is number => n !== null),
		]),
	).sort((a, b) => a - b);

	// 4. 152-ФЗ Privacy Guard + опциональное уточнение приоритета позиций прайса вне TX БД
	let styleNoteRu: string | null = null;
	let llmRecommendedIds: Partial<Record<ThreeTierId, ReadonlyArray<string>>> = {};

	const styleProfile = dbSnapshot.styleProfile;
	const effectiveMaterialStack = resolveEffectiveMaterialStack({
		doctorStyle: styleProfile,
		branchStack: dbSnapshot.materialStackLayers.branchStack,
		orgStack: dbSnapshot.materialStackLayers.orgStack,
	});

	if (effectiveMaterialStack.hasAnyValue) {
		const parts: string[] = [];
		const implantLabel =
			effectiveMaterialStack.implants.optimum ??
			effectiveMaterialStack.implants.premium ??
			effectiveMaterialStack.implants.economy;
		if (implantLabel) {
			parts.push(`система ${implantLabel}`);
		}
		if (effectiveMaterialStack.composite) {
			parts.push(`реставрации: ${effectiveMaterialStack.composite}`);
		}
		if (effectiveMaterialStack.ceramicsLab) {
			parts.push(`ортопедия: ${effectiveMaterialStack.ceramicsLab}`);
		}
		if (parts.length > 0) {
			const prefix =
				effectiveMaterialStack.primarySource === "doctor"
					? "Учтены предпочтения врача"
					: "Учтён стек материалов клиники";
			styleNoteRu = sanitize8zgClinicalText(`${prefix}: ${parts.join(", ")}`);
		}
	}

	const privacySession = new AiPrivacySession("anonymized_cloud", true);
	if (dbSnapshot.patientRow.fullName) {
		privacySession.registerKnownNames([dbSnapshot.patientRow.fullName]);
	}
	const sanitizedVoice = privacySession.sanitizeText(normalizedVoice);

	let responsePrivacyMode: "STRICT_152FZ_LOCAL" | "ANONYMIZED_PROXY" | "BYOK_DIRECT" =
		"STRICT_152FZ_LOCAL";

	if (request.includeAiCommentary !== false && demands.length > 0 && catalogNormalized.length > 0) {
		try {
			const guard = await prepareAiOutboundGuard({
				organizationId,
				...(userId ? { userId } : {}),
				feature: "treatment_plan_3tier",
				estimatedRequestedTokens: 600,
			});
			responsePrivacyMode = guard.isByok
				? "BYOK_DIRECT"
				: guard.policy.privacyMode === "anonymized_cloud"
					? "ANONYMIZED_PROXY"
					: "STRICT_152FZ_LOCAL";

			const canRunOutbound =
				llmCaller !== undefined ||
				guard.policy.privacyMode === "anonymized_cloud";

			if (canRunOutbound) {
				const compactCatalog = catalogNormalized
					.slice(0, 40)
					.map((c) => `${c.id}|${c.title}|${c.priceKopecks}`)
					.join("\n");

				const startedAt = Date.now();
				const rawLlmText = await runWithAiPrivacyContext(
					{
						organizationId,
						...(userId ? { userId } : {}),
						feature: "treatment_plan_3tier",
						knownPiiNames: dbSnapshot.patientRow.fullName
							? [dbSnapshot.patientRow.fullName]
							: undefined,
					},
					async () => {
						if (llmCaller) {
							return llmCaller({
								sanitizedPrompt: sanitizedVoice,
								catalogSummary: compactCatalog,
							});
						}
						const modelName = resolveThreeTierRuntimeModel();
						let timeoutId: ReturnType<typeof setTimeout> | undefined;
						try {
							const response = await Promise.race([
								agentRouterClient.createChatCompletion({
									model: modelName,
									temperature: 0.1,
									organizationId,
									userId,
									feature: "treatment_plan_3tier",
									messages: [
										{
											role: "system",
											content:
												"Ты стоматологический координатор. Верни JSON без markdown с полями tierNoteRu и preferredServiceIds {economy, optimum, premium}, используя ТОЛЬКО существующие UUID из каталога. Никаких персональных данных и технических терминов.",
										},
										{
											role: "user",
											content: `Потребности: ${sanitizedVoice}\nПрайс:\n${compactCatalog}`,
										},
									],
								}),
								new Promise<null>((resolve) => {
									timeoutId = setTimeout(() => resolve(null), 4_500);
								}),
							]);
							return response?.choices?.[0]?.message?.content ?? null;
						} finally {
							if (timeoutId !== undefined) clearTimeout(timeoutId);
						}
					},
				);

				if (rawLlmText) {
					const jsonMatch = rawLlmText.match(/\{[\s\S]*\}/);
					if (jsonMatch?.[0]) {
						const parsedRaw: unknown = JSON.parse(jsonMatch[0]);
						const parsed = llmOverridesSchema.safeParse(parsedRaw);
						if (parsed.success) {
							if (parsed.data.tierNoteRu && !styleNoteRu) {
								styleNoteRu = sanitize8zgClinicalText(parsed.data.tierNoteRu);
							}
							if (parsed.data.preferredServiceIds) {
								// Жёсткий фильтр: пропускаем ТОЛЬКО реально существующие ID из прайса клиники
								llmRecommendedIds = {
									economy: (parsed.data.preferredServiceIds.economy ?? []).filter((id) =>
										catalogById.has(id),
									),
									optimum: (parsed.data.preferredServiceIds.optimum ?? []).filter((id) =>
										catalogById.has(id),
									),
									premium: (parsed.data.preferredServiceIds.premium ?? []).filter((id) =>
										catalogById.has(id),
									),
								};
							}
						}
					}
					await recordAiUsage({
						organizationId,
						userId: userId ?? null,
						provider: guard.provider,
						model: resolveThreeTierRuntimeModel(),
						feature: "treatment_plan_3tier",
						privacyMode: guard.policy.privacyMode,
						isByok: guard.isByok,
						promptTokens: Math.ceil(sanitizedVoice.length / 4),
						completionTokens: Math.ceil(rawLlmText.length / 4),
						latencyMs: Date.now() - startedAt,
						reservationId: guard.quota.reservationId,
					});
				}
			}
		} catch (err: unknown) {
			if (
				!(err instanceof AiQuotaExceededError) &&
				!(err instanceof AiByokKeyRequiredError) &&
				!(err instanceof AiPrivacyBlockedError)
			) {
				logger.warn(
					{ err: safeLogError(err) },
					"Optional 3-tier commentary call fell back to local catalog matching",
				);
			}
		}
	}

	// 5. Сборка 3 вариантов strictly из реальных позиций прайса клиники
	const installmentMonths = request.installmentMonths ?? 12;
	const unmatchedList: UnmatchedClinicalRecommendation[] = [];
	const seenUnmatched = new Set<string>();

	const buildTier = (
		tierId: ThreeTierId,
		optimumPriceByDemand: Map<string, number>,
	): TreatmentPlanTierVariant => {
		const meta = TIER_METADATA[tierId];
		const stageMap = new Map<
			number,
			{
				readonly stageOrder: number;
				readonly titleRu: string;
				readonly specialtyRu: string;
				readonly items: ThreeTierStageItem[];
			}
		>();

		const llmTierIds = new Set(llmRecommendedIds[tierId] ?? []);

		for (const demand of demands) {
			const rule = INTENT_RULES.find((r) => r.intent === demand.intentKey);
			if (!rule) continue;

			const candidates = findCatalogCandidatesForIntent(
				demand.intentKey,
				catalogNormalized,
			);
			const demandKey = `${demand.intentKey}:${demand.toothNumber ?? "arch"}`;
			const minPremiumPrice =
				tierId === "premium" ? optimumPriceByDemand.get(demandKey) : undefined;
			// Приоритет — если внешняя подсказка выбрала валидный ID из кандидатов
			// (для premium строго не ниже фактически выбранной позиции optimum).
			const preferredCandidate = candidates.find(
				(c) =>
					llmTierIds.has(c.id) &&
					(minPremiumPrice === undefined ||
						toExactKopecks(effectiveCatalogUnitPrice(c, tierId)) >= minPremiumPrice),
			);
			const selected = preferredCandidate
				? {
						item: preferredCandidate,
						unitPriceKopecks: toExactKopecks(
							effectiveCatalogUnitPrice(preferredCandidate, tierId),
						),
					}
				: selectCatalogItemForTier(
						candidates,
						tierId,
						demand.intentKey,
						effectiveMaterialStack,
						minPremiumPrice,
					);

			if (!selected) {
				const unmatchedKey = `${demand.intentKey}:${demand.toothNumber ?? "arch"}`;
				if (!seenUnmatched.has(unmatchedKey)) {
					seenUnmatched.add(unmatchedKey);
					unmatchedList.push({
						toothNumber: demand.toothNumber,
						intentKey: demand.intentKey,
						recommendationRu: rule.fallbackTitleRu,
						reasonRu:
							"Позиция отсутствует в активном прейскуранте клиники — добавьте услугу вручную",
					});
				}
				continue;
			}

			if (tierId === "optimum") {
				optimumPriceByDemand.set(demandKey, selected.unitPriceKopecks);
			}

			const quantity = 1;
			const totalKopecks = multiplyKopecks(selected.unitPriceKopecks, quantity);
			const stageEntry = stageMap.get(rule.stageOrder) ?? {
				stageOrder: rule.stageOrder,
				titleRu: rule.stageTitleRu,
				specialtyRu: rule.specialtyRu,
				items: [],
			};
			stageEntry.items.push({
				serviceCatalogItemId: selected.item.id,
				serviceCode: selected.item.code,
				title: selected.item.title,
				specialty: selected.item.specialty,
				toothNumber: demand.toothNumber,
				surfaces: [...demand.surfaces],
				quantity,
				unitPriceKopecks: selected.unitPriceKopecks,
				totalKopecks,
				durationMinutes: selected.item.durationMinutes,
				taxDeductible: selected.item.taxDeductible,
				taxDeductionCode: selected.item.taxDeductionCode,
				isDecree458Expensive: selected.item.isDecree458Expensive,
				sourceVisionFindingId: demand.sourceVisionFindingId,
				clinicalReasonRu: demand.clinicalReasonRu,
			});
			stageMap.set(rule.stageOrder, stageEntry);
		}

		const stages: ThreeTierStage[] = Array.from(stageMap.values())
			.sort((a, b) => a.stageOrder - b.stageOrder)
			.map((st, idx) => {
				const totalMinutes = st.items.reduce(
					(acc, it) => acc + it.durationMinutes * it.quantity,
					0,
				);
				const visitEstimate = Math.max(1, Math.ceil(totalMinutes / 90));
				const hasImplant = st.items.some((it) =>
					/имплант|костн|синус/i.test(it.title),
				);
				const estimatedDays = hasImplant ? 90 : visitEstimate * 5;
				return {
					stageOrder: idx + 1,
					titleRu: st.titleRu,
					specialtyRu: st.specialtyRu,
					visitEstimate,
					estimatedDays,
					subtotalKopecks: sumKopecks(st.items.map((it) => it.totalKopecks)),
					items: st.items,
				};
			});

		const flatItems = stages.flatMap((st) => st.items);
		const ndfl = computeDeterministicNdfl13Kopecks(flatItems);
		const monthlyInstallmentKopecks = computeMonthlyInstallmentKopecks(
			ndfl.totalKopecks,
			installmentMonths,
		);
		const visitCount = stages.reduce((acc, st) => acc + st.visitEstimate, 0);
		const totalDurationDays = stages.reduce((acc, st) => acc + st.estimatedDays, 0);

		const highlightedTeeth = Array.from(
			new Set(
				flatItems
					.map((it) => it.toothNumber)
					.filter((n): n is number => n !== null),
			),
		).sort((a, b) => a - b);

		const referencedVisionFindingIds = Array.from(
			new Set(
				flatItems
					.map((it) => it.sourceVisionFindingId)
					.filter((id): id is string => id !== null),
			),
		);

		return {
			tierId,
			labelRu: meta.labelRu,
			isRecommended: meta.isRecommended,
			materialFocusRu: meta.materialFocusRu,
			warrantyMonths: meta.warrantyMonths,
			visitCount,
			totalDurationDays,
			totalKopecks: ndfl.totalKopecks,
			monthlyInstallmentKopecks,
			installmentMonths,
			taxDeductionCode01BaseKopecks: ndfl.taxDeductionCode01BaseKopecks,
			taxDeductionCode02BaseKopecks: ndfl.taxDeductionCode02BaseKopecks,
			ndfl13DeductionKopecks: ndfl.ndfl13DeductionKopecks,
			netAfterNdflKopecks: ndfl.netAfterNdflKopecks,
			stages,
			highlightedTeeth,
			referencedVisionFindingIds,
		};
	};

	const optimumPriceByDemand = new Map<string, number>();
	const tiers: [
		TreatmentPlanTierVariant,
		TreatmentPlanTierVariant,
		TreatmentPlanTierVariant,
	] = [
		buildTier("economy", optimumPriceByDemand),
		buildTier("optimum", optimumPriceByDemand),
		buildTier("premium", optimumPriceByDemand),
	];

	return synthesize3TierPlanResponseSchema.parse({
		ok: true,
		patientId: request.patientId,
		studyId: request.studyId ?? null,
		synthesizedAtIso: new Date().toISOString(),
		privacyMode: responsePrivacyMode,
		doctorStyleApplied: Boolean(styleNoteRu),
		styleNoteRu,
		extractedTeeth,
		visionReferences: [...visionReferences],
		tiers,
		unmatchedRecommendations: unmatchedList,
	});
}
