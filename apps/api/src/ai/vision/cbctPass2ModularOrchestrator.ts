/**
 * cbctPass2ModularOrchestrator.ts — Pure DI Pass 2 modular orchestrator over a
 * verified Pass 1 OPG/CBCT grounding result. Connects all 3 shared modules:
 *  - `cbctModularAnalysisContracts` (strict `.strict()` validation, fail-closed
 *    no-VLM-mm guard, safe `CBCT_*_LABELS_RU` enum resolvers)
 *  - `canonicalClinicalPathwayRulebook` (`validateTreatmentPlanDraftAgainstRulebook`
 *    + `formatCompactPathwayRulebookForPrompt` via `./cbctPass2ModularContracts.js`)
 *  - `cbctDeterministicImplantSiteEngine` (`evaluateDeterministicImplantSite`
 *    over optional `VoxelGridVolume3D`, zero `"D2"`, SSOT `SAFETY_HALO_*` reserves)
 *
 * Strictly advisory (MINE-10), zero singletons, zero `NODE_ENV`, zero hardcoded
 * model/brand/price values, zero auto-commit to patient charts.
 */

import type { z } from "zod";
import {
	CBCT_MODULAR_SCHEMA_VERSION,
	CBCT_MODULE_LABELS_RU,
	DETERMINISTIC_APICAL_RESERVE_MM,
	DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
	DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM,
	DETERMINISTIC_ROOT_CLEARANCE_MM,
	cbctModularAnalysisBundleSchema,
	coreAnatomyGroundingSchema,
	endoPerioReviewModuleSchema,
	evaluateDeterministicImplantSite,
	expandEdentulousZoneFdi,
	getCbctAugmentationLabelRu,
	getCbctOdontogramStatusLabelRu,
	getCbctPresenceLabelRu,
	getCbctServiceIntentLabelRu,
	getCbctSiteQualityLabelRu,
	getCbctStageLabelRu,
	implantPlanningDraftModuleSchema,
	isValidFdiToothNumber,
	odontogramDraftModuleSchema,
	treatmentPlanDraftModuleSchema,
	validateTreatmentPlanDraftAgainstRulebook,
	type CbctClinicalFindingCode,
	type CbctJawSide,
	type CbctModularAnalysisBundle,
	type CbctPass2OptionalModuleId,
	type CbctServiceIntent,
	type CbctTreatmentPlanStage,
	type CoreAnatomyGroundingModule,
	type DeterministicImplantSiteResult,
	type OpgMultimodalViewId,
	type PathwayFindingInput,
	type PathwayValidationIssue,
	type SiteBoneMetricInput,
	type TreatmentPlanDraftModule,
} from "@dental/shared";
import {
	CBCT_PRIORITY_LABELS_RU,
	PASS2_OPTIONAL_MODULE_IDS,
	buildCbctPass2Prompt,
	buildEffectiveMaterialStackContext,
	cbctClinicalReviewPrioritySchema,
	cbctPass2DraftCareStepSchema,
	cbctPass2ImplantSiteEvaluationSchema,
	cbctPass2ModularDraftSchema,
	cbctPass2ServiceIntentDraftSchema,
	detectMixedCoordRefFrames,
	inferJawFromFdi,
	mapScoutPresenceToCore,
	mapScoutPresenceToOdontogram,
	rawPass2EnvelopeSchema,
	resolveCareStepPriority,
	resolveCoordRefFrameMap,
	resolveMaterialSlotHint,
	type CbctClinicalReviewPriority,
	type CbctPass2DraftCareStep,
	type CbctPass2EdentulousZoneInput,
	type CbctPass2ImplantSiteEvaluation,
	type CbctPass2ModularDraft,
	type CbctPass2OrchestratorInput,
	type CbctPass2Pass1Input,
	type CbctPass2ServiceIntentDraft,
	type CbctPass2SiteGeometryInput,
	type CbctPass2ToothRefFrameEntry,
} from "./cbctPass2ModularContracts.js";

export {
	CBCT_PRIORITY_LABELS_RU,
	PASS2_OPTIONAL_MODULE_IDS,
	buildCbctPass2Prompt,
	cbctClinicalReviewPrioritySchema,
	cbctPass2DraftCareStepSchema,
	cbctPass2ImplantSiteEvaluationSchema,
	cbctPass2ModularDraftSchema,
	cbctPass2ServiceIntentDraftSchema,
	type CbctClinicalReviewPriority,
	type CbctPass2DraftCareStep,
	type CbctPass2EdentulousZoneInput,
	type CbctPass2ImplantSiteEvaluation,
	type CbctPass2ModularDraft,
	type CbctPass2OrchestratorInput,
	type CbctPass2Pass1Input,
	type CbctPass2ServiceIntentDraft,
	type CbctPass2SiteGeometryInput,
	type CbctPass2ToothRefFrameEntry,
};

const THIRD_MOLARS: ReadonlySet<number> = new Set([18, 28, 38, 48]);
const PRIORITY_RANK: Readonly<Record<CbctClinicalReviewPriority, number>> = {
	P0: 0,
	P1: 1,
	P2: 2,
	P3: 3,
};

function buildCoreGroundingModule(
	input: CbctPass2OrchestratorInput,
	defaultViewId: OpgMultimodalViewId,
	reviewNotesRu: string[],
	rawCore: unknown,
): CoreAnatomyGroundingModule {
	let parsedRawCore: CoreAnatomyGroundingModule | null = null;
	if (rawCore !== undefined) {
		const check = coreAnatomyGroundingSchema.safeParse(rawCore);
		if (check.success) parsedRawCore = check.data;
		else reviewNotesRu.push("Черновик анатомической разметки второго прохода не прошёл проверку — использована проверенная разметка первого прохода.");
	}

	const teeth = input.pass1.detectedTeeth
		.filter((t) => isValidFdiToothNumber(t.fdiCode))
		.map((t) => {
			const viewId = t.viewId ?? defaultViewId;
			return {
				fdiCode: t.fdiCode,
				jaw: t.jaw,
				presenceStatus: mapScoutPresenceToCore(t.presenceStatus),
				restorationType: "unknown" as const,
				artifactFlags: t.needsHighResSlicer ? (["partial_volume"] as const) : ([] as const),
				anchor: {
					viewId,
					panelId: viewId,
					coordSpace: "panel_local_0_1000" as const,
					xNorm: t.xNorm,
					yNorm: t.yNorm,
					...(t.bboxNorm !== undefined ? { bboxNorm: t.bboxNorm } : {}),
					...(t.normalOffsetMm !== undefined ? { normalOffsetMm: t.normalOffsetMm } : {}),
				},
				evidencePanels: [viewId],
				confidence: t.confidence,
				uncertaintyReason: t.needsHighResSlicer ? ("needs_3d_cross_section" as const) : ("none" as const),
			};
		});

	const zones = (input.pass1.edentulousZonesStructured ?? []).map((zone) => {
		const viewId = zone.viewId ?? defaultViewId;
		return {
			zoneFdiRange: zone.zoneFdiRange,
			jaw: zone.jaw,
			anchor: { viewId, panelId: zone.panelId ?? viewId, coordSpace: "panel_local_0_1000" as const, xNorm: zone.xNorm ?? 500, yNorm: zone.yNorm ?? 500 },
			sinusFloorProximity: "unmeasurable" as const,
			canalProximity: "unmeasurable" as const,
		};
	});

	return coreAnatomyGroundingSchema.parse({
		moduleId: "core_anatomy_grounding",
		schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
		requiresDoctor3dMeasurement: true,
		advisoryOnly: true,
		orientationCheck: parsedRawCore?.orientationCheck ?? {
			patientRightIsImageLeft: true,
			midlineXNorm: null,
			occlusalYNorm: null,
			maxillaPresent: input.request.jawTopologyHint !== "mandible_only",
			mandiblePresent: input.request.jawTopologyHint !== "maxilla_only",
			isEdentulousUpper: input.request.isEdentulousHint && input.request.jawTopologyHint !== "mandible_only",
			isEdentulousLower: input.request.isEdentulousHint && input.request.jawTopologyHint !== "maxilla_only",
		},
		teeth,
		edentulousZones: zones,
		anatomicalLandmarks: parsedRawCore?.anatomicalLandmarks ?? [],
	});
}

function collectCandidateImplantFdis(
	core: CoreAnatomyGroundingModule,
	zonesStructured: readonly CbctPass2EdentulousZoneInput[],
	geometries: Readonly<Partial<Record<number, CbctPass2SiteGeometryInput>>> | undefined,
): number[] {
	const set = new Set<number>();
	for (const z of zonesStructured) {
		for (const fdi of z.fdiCodes) if (isValidFdiToothNumber(fdi)) set.add(fdi);
	}
	for (const z of core.edentulousZones) {
		for (const fdi of expandEdentulousZoneFdi(z.zoneFdiRange).fdiCodes) set.add(fdi);
	}
	for (const tooth of core.teeth) if (tooth.presenceStatus === "missing") set.add(tooth.fdiCode);
	if (geometries) {
		for (const key of Object.keys(geometries)) {
			const fdi = Number.parseInt(key, 10);
			if (isValidFdiToothNumber(fdi)) set.add(fdi);
		}
	}
	return Array.from(set).sort((a, b) => a - b).slice(0, 20);
}

function toUnmeasurableEvaluation(
	targetFdi: number,
	reason: string,
	warningRu: string,
): CbctPass2ImplantSiteEvaluation {
	return {
		targetFdi,
		siteQuality: "unmeasurable",
		measurementSource: "unmeasured",
		availableHeightMm: null,
		availableBuccolingualWidthMm: null,
		rawHeightToBoundaryMm: null,
		rawBuccolingualWidthMm: null,
		mesiodistalClearanceMm: null,
		minRootClearanceMm: null,
		minInterImplantClearanceMm: null,
		measuredMeanHu: null,
		corticalThicknessMm: null,
		proposedTiltDeg: null,
		augmentationConsideration: "none",
		unmeasurableReasons: [reason],
		warningsRu: [warningRu],
		advisoryOnly: true,
		requiresDoctorConfirmation: true,
	};
}

function toMeasuredEvaluation(
	targetFdi: number,
	result: DeterministicImplantSiteResult,
): CbctPass2ImplantSiteEvaluation {
	return {
		targetFdi,
		siteQuality: result.siteQuality,
		measurementSource: result.siteQuality === "unmeasurable" ? "unmeasured" : "deterministic_3d_dicom_only",
		availableHeightMm: result.availableHeightMm,
		availableBuccolingualWidthMm: result.availableBuccolingualWidthMm,
		rawHeightToBoundaryMm: result.rawHeightToBoundaryMm,
		rawBuccolingualWidthMm: result.rawBuccolingualWidthMm,
		mesiodistalClearanceMm: result.mesiodistalClearanceMm,
		minRootClearanceMm: result.minRootClearanceMm,
		minInterImplantClearanceMm: result.minInterImplantClearanceMm,
		measuredMeanHu: result.measuredMeanHu,
		corticalThicknessMm: result.corticalThicknessMm,
		proposedTiltDeg: result.proposedAxis?.tiltDegFromOcclusalNormal ?? null,
		augmentationConsideration: result.augmentationConsideration,
		unmeasurableReasons: [...result.unmeasurableReasons],
		warningsRu: [...result.warningsRu],
		advisoryOnly: true,
		requiresDoctorConfirmation: true,
	};
}

function buildImplantModuleAndEvaluations(params: {
	readonly input: CbctPass2OrchestratorInput;
	readonly core: CoreAnatomyGroundingModule;
	readonly rawImplantModule: unknown;
	readonly reviewNotesRu: string[];
}) {
	const { input, core, rawImplantModule, reviewNotesRu } = params;
	let rejectedRawVlmMeasurements = false;
	const rawSitesByFdi = new Map<number, z.infer<typeof implantPlanningDraftModuleSchema>["sites"][number]>();

	if (rawImplantModule !== undefined) {
		const check = implantPlanningDraftModuleSchema.safeParse(rawImplantModule);
		if (!check.success) {
			rejectedRawVlmMeasurements = true;
			reviewNotesRu.push("Замеры расстояний, ширины или углов из плоских изображений отклонены — значения допускаются только из 3D-расчёта по объёму снимка.");
		} else {
			for (const site of check.data.sites) {
				if (site.measurementSource === "deterministic_3d_dicom_only") {
					rejectedRawVlmMeasurements = true;
					reviewNotesRu.push(`Заявленный внешний 3D-замер для позиции ${site.targetFdi} проигнорирован — расчёт выполняется только серверным движком по 3D-объёму.`);
					continue;
				}
				rawSitesByFdi.set(site.targetFdi, site);
			}
		}
	}

	const candidateFdis = Array.from(new Set([
		...collectCandidateImplantFdis(core, input.pass1.edentulousZonesStructured ?? [], input.implantSiteGeometries),
		...Array.from(rawSitesByFdi.keys()),
	])).sort((a, b) => a - b).slice(0, 20);

	const evaluations: CbctPass2ImplantSiteEvaluation[] = [];
	const boneMetricsByFdi: Partial<Record<number, SiteBoneMetricInput>> = {};
	const draftSites: z.infer<typeof implantPlanningDraftModuleSchema>["sites"] = [];

	for (const targetFdi of candidateFdis) {
		const geom = input.implantSiteGeometries?.[targetFdi];
		if (input.volume3D && geom) {
			const siteRes = evaluateDeterministicImplantSite({
				jaw: geom.jaw,
				siteCenterMm: geom.siteCenterMm,
				basis: geom.basis,
				volume: input.volume3D,
				...(geom.iacOrSinusBoundaryMm !== undefined ? { iacOrSinusBoundaryMm: geom.iacOrSinusBoundaryMm } : {}),
				...(geom.adjacentRootPointsMm !== undefined ? { adjacentRootPointsMm: geom.adjacentRootPointsMm } : {}),
				...(geom.adjacentRootRadiusMm !== undefined ? { adjacentRootRadiusMm: geom.adjacentRootRadiusMm } : {}),
				...(geom.adjacentImplantsMm !== undefined ? { adjacentImplantsMm: geom.adjacentImplantsMm } : {}),
				...(geom.antagonistTargetMm !== undefined ? { antagonistTargetMm: geom.antagonistTargetMm } : {}),
				...(geom.plannedImplantDiameterMm !== undefined ? { plannedImplantDiameterMm: geom.plannedImplantDiameterMm } : {}),
			});
			evaluations.push(toMeasuredEvaluation(targetFdi, siteRes));
			boneMetricsByFdi[targetFdi] = { availableHeightMm: siteRes.availableHeightMm, availableBuccolingualWidthMm: siteRes.availableBuccolingualWidthMm };

			const heightPos = siteRes.availableHeightMm !== null && siteRes.availableHeightMm > 0 && siteRes.availableHeightMm <= 40 ? siteRes.availableHeightMm : null;
			const widthPos = siteRes.availableBuccolingualWidthMm !== null && siteRes.availableBuccolingualWidthMm > 0 && siteRes.availableBuccolingualWidthMm <= 25 ? siteRes.availableBuccolingualWidthMm : null;
			const tiltBounded = siteRes.proposedAxis !== null && Math.abs(siteRes.proposedAxis.tiltDegFromOcclusalNormal) <= 45 ? siteRes.proposedAxis.tiltDegFromOcclusalNormal : null;
			const canEmitMeasured = siteRes.siteQuality !== "unmeasurable" && (heightPos !== null || widthPos !== null);

			draftSites.push({
				targetFdi,
				siteQuality: canEmitMeasured ? siteRes.siteQuality : "unmeasurable",
				measurementSource: canEmitMeasured ? "deterministic_3d_dicom_only" : "unmeasured",
				estimatedBoneHeightMm: canEmitMeasured ? heightPos : null,
				estimatedBoneWidthMm: canEmitMeasured ? widthPos : null,
				safetyMarginToStructureMm: canEmitMeasured && heightPos !== null ? DETERMINISTIC_APICAL_RESERVE_MM : null,
				proposedTiltDeg: canEmitMeasured ? tiltBounded : null,
				augmentationConsideration: siteRes.augmentationConsideration,
				supportingCrossSections: [...(geom.supportingCrossSections ?? [])],
			});
			if (siteRes.availableHeightMm === 0) {
				reviewNotesRu.push(`Позиция ${targetFdi}: нулевой безопасный запас высоты над анатомической границей — требуется очное 3D-планирование.`);
			}
		} else {
			evaluations.push(toUnmeasurableEvaluation(
				targetFdi,
				!input.volume3D ? "missing_3d_volume" : "missing_site_geometry",
				!input.volume3D
					? "3D-объём снимка не передан — выполните прицельный 3D-замер на срезах."
					: "Не задана локальная геометрия дуги для позиции — выполните ручной 3D-замер.",
			));
			boneMetricsByFdi[targetFdi] = { availableHeightMm: null, availableBuccolingualWidthMm: null };
			draftSites.push({
				targetFdi,
				siteQuality: "unmeasurable",
				measurementSource: "unmeasured",
				estimatedBoneHeightMm: null,
				estimatedBoneWidthMm: null,
				safetyMarginToStructureMm: null,
				proposedTiltDeg: null,
				augmentationConsideration: "none",
				supportingCrossSections: [...(rawSitesByFdi.get(targetFdi)?.supportingCrossSections ?? [])],
			});
		}
	}

	const module = implantPlanningDraftModuleSchema.parse({
		moduleId: "implant_planning_draft",
		schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
		requiresDoctor3dMeasurement: true,
		advisoryOnly: true,
		sites: draftSites,
	});
	return { module, evaluations, boneMetricsByFdi, rejectedRawVlmMeasurements };
}

function derivePathwayFindings(
	core: CoreAnatomyGroundingModule,
	zonesStructured: readonly CbctPass2EdentulousZoneInput[],
	candidateImplantFdis: readonly number[],
): PathwayFindingInput[] {
	const findings: PathwayFindingInput[] = [];
	const seen = new Set<string>();
	const push = (fdiCode: number, findingCode: CbctClinicalFindingCode) => {
		if (!isValidFdiToothNumber(fdiCode)) return;
		const key = `${fdiCode}:${findingCode}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({ fdiCode, findingCode });
	};
	for (const zone of zonesStructured) for (const fdi of zone.fdiCodes) push(fdi, "intercalated_gap");
	for (const fdi of candidateImplantFdis) push(fdi, "intercalated_gap");
	for (const tooth of core.teeth) {
		if (tooth.presenceStatus === "impacted" && THIRD_MOLARS.has(tooth.fdiCode)) push(tooth.fdiCode, "impacted_third_molar");
		if (tooth.presenceStatus === "root_fragment") push(tooth.fdiCode, "root_remnant");
	}
	return findings;
}

function buildFallbackTreatmentPlanDraft(findings: readonly PathwayFindingInput[]): TreatmentPlanDraftModule {
	const measurementFdis = Array.from(new Set(
		findings.filter((f) => f.findingCode === "intercalated_gap" || f.findingCode === "impacted_third_molar" || f.findingCode === "root_remnant").map((f) => f.fdiCode),
	)).sort((a, b) => a - b);
	const stage1Intents: CbctServiceIntent[] = measurementFdis.map((fdi) => ({
		intentCode: "cs3d_targeted_measurement",
		targetFdi: [fdi],
		tierHint: "all",
		scenarioBranch: "default",
		linkedFindingRefs: [`fdi:${fdi}`],
		clinicalCheckBeforeTreatmentRu: "Выполнить прицельный 3D-замер и очный осмотр перед выбором тактики лечения.",
	}));
	const stages: CbctTreatmentPlanStage[] = stage1Intents.length > 0 ? [{ stageOrder: 1, stageCode: "urgent_sanation", serviceIntents: stage1Intents }] : [];
	return treatmentPlanDraftModuleSchema.parse({ moduleId: "treatment_plan_draft", schemaVersion: CBCT_MODULAR_SCHEMA_VERSION, requiresDoctor3dMeasurement: true, advisoryOnly: true, stages });
}

/**
 * Pure synchronous Pass 2 modular orchestrator over verified Pass 1 grounding.
 * Always advisory-only (`requiresDoctor3dMeasurement: true`); never fabricates mm,
 * prices, commercial brands, or clinical defaults.
 */
export function orchestrateCbctPass2ModularDraft(input: CbctPass2OrchestratorInput): CbctPass2ModularDraft {
	const enabledModules = Array.from(new Set(input.enabledModules ?? PASS2_OPTIONAL_MODULE_IDS));
	const enabledSet = new Set<CbctPass2OptionalModuleId>(enabledModules);
	const reviewNotesRu: string[] = [];
	const coordRefFrameByViewId = resolveCoordRefFrameMap(input.request, input.pass1.coordRefFrameByViewId);
	const coordRefFrameWarningsRu = [
		...(input.pass1.coordRefFrameWarningsRu ?? []),
		...detectMixedCoordRefFrames(input.pass1.coordRefFramesByTooth ?? [], input.pass1.edentulousZonesStructured ?? []),
	];

	let rawEnvelope: z.infer<typeof rawPass2EnvelopeSchema> = {};
	if (input.rawPass2Modules !== undefined) {
		const envCheck = rawPass2EnvelopeSchema.safeParse(input.rawPass2Modules);
		if (envCheck.success) rawEnvelope = envCheck.data;
		else reviewNotesRu.push("Пакет дополнительных модулей второго прохода содержал неизвестные поля и был отклонён.");
	}

	const defaultViewId: OpgMultimodalViewId = input.request.frames[0]?.viewId ?? "V1_CORE";
	const core = buildCoreGroundingModule(input, defaultViewId, reviewNotesRu, rawEnvelope.coreAnatomyGrounding);

	let odontogramDraft: z.infer<typeof odontogramDraftModuleSchema> | undefined;
	if (enabledSet.has("odontogram_draft")) {
		if (rawEnvelope.odontogramDraft !== undefined) {
			const parsed = odontogramDraftModuleSchema.safeParse(rawEnvelope.odontogramDraft);
			if (parsed.success) odontogramDraft = parsed.data;
			else reviewNotesRu.push("Черновик зубной формулы второго прохода отклонён при проверке схемы — построен базовый черновик по первому проходу.");
		}
		if (!odontogramDraft) {
			odontogramDraft = odontogramDraftModuleSchema.parse({
				moduleId: "odontogram_draft",
				schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
				requiresDoctor3dMeasurement: true,
				advisoryOnly: true,
				items: input.pass1.detectedTeeth.filter((t) => isValidFdiToothNumber(t.fdiCode)).map((t) => ({
					fdiCode: t.fdiCode,
					preliminaryStatus: mapScoutPresenceToOdontogram(t.presenceStatus, t.needsHighResSlicer),
					surfaces: [],
					evidencePanels: [t.viewId ?? defaultViewId],
					artifactRisk: t.needsHighResSlicer ? "medium" : "low",
					confidence: t.confidence,
				})),
			});
		}
	}

	let endoPerioReview: z.infer<typeof endoPerioReviewModuleSchema> | undefined;
	if (enabledSet.has("endo_perio_review")) {
		if (rawEnvelope.endoPerioReview !== undefined) {
			const parsed = endoPerioReviewModuleSchema.safeParse(rawEnvelope.endoPerioReview);
			if (parsed.success) endoPerioReview = parsed.data;
			else reviewNotesRu.push("Обзор каналов и пародонта не прошёл проверку обязательного риска артефактов — сформирован пустой черновик для ручного осмотра.");
		}
		if (!endoPerioReview) {
			endoPerioReview = endoPerioReviewModuleSchema.parse({
				moduleId: "endo_perio_review",
				schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
				requiresDoctor3dMeasurement: true,
				advisoryOnly: true,
				endodonticSignals: [],
				periodontalSignals: [],
			});
		}
	}

	let implantPlanningDraft: z.infer<typeof implantPlanningDraftModuleSchema> | undefined;
	let implantSiteEvaluations: CbctPass2ImplantSiteEvaluation[] = [];
	let boneMetricsByFdi: Partial<Record<number, SiteBoneMetricInput>> = {};
	let rejectedRawVlmMeasurements = false;
	if (enabledSet.has("implant_planning_draft")) {
		const built = buildImplantModuleAndEvaluations({ input, core, rawImplantModule: rawEnvelope.implantPlanningDraft, reviewNotesRu });
		implantPlanningDraft = built.module;
		implantSiteEvaluations = built.evaluations;
		boneMetricsByFdi = built.boneMetricsByFdi;
		rejectedRawVlmMeasurements = built.rejectedRawVlmMeasurements;
	}

	const materialStackContext = buildEffectiveMaterialStackContext(input);
	let treatmentPlanDraft: TreatmentPlanDraftModule | undefined;
	let pathwayValid = true;
	let pathwayIssues: PathwayValidationIssue[] = [];
	let serviceIntentDrafts: CbctPass2ServiceIntentDraft[] = [];
	if (enabledSet.has("treatment_plan_draft")) {
		const findings = derivePathwayFindings(core, input.pass1.edentulousZonesStructured ?? [], implantSiteEvaluations.map((s) => s.targetFdi));
		let rawPlanValid: TreatmentPlanDraftModule | null = null;
		if (rawEnvelope.treatmentPlanDraft !== undefined) {
			const checked = treatmentPlanDraftModuleSchema.safeParse(rawEnvelope.treatmentPlanDraft);
			if (checked.success) rawPlanValid = checked.data;
			else reviewNotesRu.push("Черновик плана второго прохода отклонён (недопустимые поля, бренды или цены) — сформирован нейтральный черновик проверок.");
		}
		const validation = validateTreatmentPlanDraftAgainstRulebook(
			rawPlanValid ?? buildFallbackTreatmentPlanDraft(findings),
			findings,
			boneMetricsByFdi,
			input.patientAgeYears !== undefined ? { patientAgeYears: input.patientAgeYears } : undefined,
		);
		pathwayValid = validation.valid;
		pathwayIssues = [...validation.issues];
		for (const issue of pathwayIssues) if (issue.severity === "error") reviewNotesRu.push(issue.messageRu);
		treatmentPlanDraft = treatmentPlanDraftModuleSchema.parse({
			moduleId: "treatment_plan_draft",
			schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
			requiresDoctor3dMeasurement: true,
			advisoryOnly: true,
			stages: validation.sanitizedStages,
		});
		serviceIntentDrafts = treatmentPlanDraft.stages.flatMap((stage) =>
			stage.serviceIntents.map((intent) => ({
				stageOrder: stage.stageOrder,
				stageLabelRu: getCbctStageLabelRu(stage.stageCode),
				intentCode: intent.intentCode,
				intentLabelRu: getCbctServiceIntentLabelRu(intent.intentCode),
				targetFdi: [...intent.targetFdi],
				tierHint: intent.tierHint,
				scenarioBranch: intent.scenarioBranch,
				priceKopecks: null,
				clinicalCheckBeforeTreatmentRu: intent.clinicalCheckBeforeTreatmentRu,
				clinicMaterialSlotHint: resolveMaterialSlotHint(intent.intentCode, materialStackContext.configuredCategories),
			})),
		);
	}

	const bundle: CbctModularAnalysisBundle = cbctModularAnalysisBundleSchema.parse({
		coreAnatomyGrounding: core,
		...(odontogramDraft !== undefined ? { odontogramDraft } : {}),
		...(implantPlanningDraft !== undefined ? { implantPlanningDraft } : {}),
		...(endoPerioReview !== undefined ? { endoPerioReview } : {}),
		...(treatmentPlanDraft !== undefined ? { treatmentPlanDraft } : {}),
	});

	const presenceByFdi: Record<string, string> = {};
	for (const t of core.teeth) presenceByFdi[String(t.fdiCode)] = getCbctPresenceLabelRu(t.presenceStatus);
	const odontogramStatusByFdi: Record<string, string> = {};
	for (const item of odontogramDraft?.items ?? []) odontogramStatusByFdi[String(item.fdiCode)] = getCbctOdontogramStatusLabelRu(item.preliminaryStatus);
	const siteQualityByFdi: Record<string, string> = {};
	const augmentationByFdi: Record<string, string> = {};
	for (const site of implantPlanningDraft?.sites ?? []) {
		siteQualityByFdi[String(site.targetFdi)] = getCbctSiteQualityLabelRu(site.siteQuality);
		augmentationByFdi[String(site.targetFdi)] = getCbctAugmentationLabelRu(site.augmentationConsideration);
	}

	const p1OdontoCount = (odontogramDraft?.items ?? []).filter((i) =>
		i.preliminaryStatus === "caries_suspected" ||
		i.preliminaryStatus === "pulpitis_suspected" ||
		i.preliminaryStatus === "apical_periodontitis_suspected",
	).length;
	const p3Count = core.anatomicalLandmarks.filter((lm) => lm.landmarkKind === "left_sinus" || lm.landmarkKind === "right_sinus").length;
	const clinicalPriorityHierarchy = [
		{ level: "P0" as const, scopeRu: CBCT_PRIORITY_LABELS_RU.P0, itemCount: core.teeth.length + core.edentulousZones.length },
		{ level: "P1" as const, scopeRu: CBCT_PRIORITY_LABELS_RU.P1, itemCount: p1OdontoCount + (endoPerioReview?.endodonticSignals.length ?? 0) + (endoPerioReview?.periodontalSignals.length ?? 0) + implantSiteEvaluations.length },
		{ level: "P2" as const, scopeRu: CBCT_PRIORITY_LABELS_RU.P2, itemCount: (core.anatomicalLandmarks.length - p3Count) + serviceIntentDrafts.length },
		{ level: "P3" as const, scopeRu: CBCT_PRIORITY_LABELS_RU.P3, itemCount: p3Count },
	];

	const draftCareSteps: CbctPass2DraftCareStep[] = serviceIntentDrafts
		.map((draft) => ({
			reviewPriority: resolveCareStepPriority(draft.intentCode),
			stageOrder: draft.stageOrder,
			intentCode: draft.intentCode,
			intentLabelRu: draft.intentLabelRu,
			targetFdi: [...draft.targetFdi],
			scenarioBranch: draft.scenarioBranch,
			requiresDoctor3dMeasurement: true as const,
			priceKopecks: null,
		}))
		.sort((a, b) => (PRIORITY_RANK[a.reviewPriority] - PRIORITY_RANK[b.reviewPriority]) || (a.stageOrder - b.stageOrder))
		.map((step, idx) => ({ stepOrder: idx + 1, ...step }));

	const needsDoctorReview =
		Boolean(input.pass1.needsDoctorReview) ||
		Boolean(input.pass1.hasCoordRefFrameMismatch) ||
		coordRefFrameWarningsRu.length > 0 ||
		rejectedRawVlmMeasurements ||
		!pathwayValid ||
		pathwayIssues.some((i) => i.severity === "error") ||
		reviewNotesRu.length > 0;

	return cbctPass2ModularDraftSchema.parse({
		schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
		advisoryOnly: true,
		requiresDoctor3dMeasurement: true,
		needsDoctorReview,
		hasDeterministic3dVolume: Boolean(input.volume3D),
		enabledModules,
		clinicalPriorityHierarchy,
		safetyReservesMm: {
			apicalReserveMm: DETERMINISTIC_APICAL_RESERVE_MM,
			corticalWallReserveMm: DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
			rootClearanceMm: DETERMINISTIC_ROOT_CLEARANCE_MM,
			interImplantClearanceMm: DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM,
		},
		coordRefFrameByViewId,
		coordRefFrameWarningsRu,
		bundle,
		implantSiteEvaluations,
		pathwayValidation: { valid: pathwayValid, issues: pathwayIssues, sanitizedStageCount: treatmentPlanDraft?.stages.length ?? 0 },
		serviceIntentDrafts,
		draftCareSteps,
		uiLabelsRu: { modules: { ...CBCT_MODULE_LABELS_RU }, presenceByFdi, odontogramStatusByFdi, siteQualityByFdi, augmentationByFdi },
		materialStackContext,
		reviewNotesRu,
	});
}

export function resolveCbctPass2JawSideFromFdi(fdiCode: number): CbctJawSide {
	return inferJawFromFdi(fdiCode);
}
