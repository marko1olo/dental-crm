/**
 * cbctInitialScoutService.ts — Runs baseline 1-shot CBCT Scout collage VLM analysis
 * at START of work (arch points for both jaws + teeth + edentulous zones + draft plan),
 * AND optional background cross-section implant proposal (ImplantSlicerCollageV2).
 *
 * Strictly separate from cbctImplantCriticService (which critiques a placed implant on-demand).
 * Zero PG TX held during VLM fetch(); records usage BEFORE JSON parsing.
 */

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
	DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	cbctOneShotScoutCollageRequestSchema,
	cbctOneShotScoutVerdictSchema,
	implantSlicerCollageRequestSchema,
	implantSlicerProposalSchema,
	type CbctOneShotScoutCollageRequestV1,
	type CbctOneShotScoutVerdictV1,
	type ImplantSlicerCollageRequestV2,
	type ImplantSlicerProposalV1,
} from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { imagingStudies, radiologyAiFindings } from "../../db/schema/imaging.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	resolveSealedAiGatewaySlotChain,
	type SealedAiGatewayRouteInput,
	type SealedAiGatewaySlotChainDecision,
} from "../modelManifestV2.js";
import {
	assertAiPrivacyAllowsOutbound,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveClinicAiPrivacyPolicy,
	type AiPrivacyMode,
} from "../privacy/index.js";
import {
	buildVisionCascadeSlotsFromChain,
	callRfVisionBatchCompletion,
	ensureImageDataUrl,
	extractJson,
	runCascade,
} from "./visionCascadeClient.js";
import { sanitizeVisionClinicalText } from "./visionTypes.js";

const logger = createApiLogger("cbctInitialScoutService");

export class ScoutStudyNotFoundError extends Error {
	constructor(studyId: string) {
		super(`Исследование ${studyId} не найдено в текущей клинике.`);
		this.name = "ScoutStudyNotFoundError";
	}
}

export const cbctInitialScoutResponseSchema = z.object({
	findingId: z.string().uuid().nullable(),
	studyId: z.string().uuid().nullable(),
	privacyMode: z.enum(["disabled", "rf_only", "anonymized_cloud"]),
	degradedFallback: z.boolean(),
	degradedReasonRu: z.string().nullable(),
	verdict: cbctOneShotScoutVerdictSchema,
});
export type CbctInitialScoutResponseV1 = z.infer<typeof cbctInitialScoutResponseSchema>;

export const backgroundSlicerProposalResponseSchema = z.object({
	findingId: z.string().uuid().nullable(),
	studyId: z.string().uuid().nullable(),
	privacyMode: z.enum(["disabled", "rf_only", "anonymized_cloud"]),
	degradedFallback: z.boolean(),
	degradedReasonRu: z.string().nullable(),
	proposal: implantSlicerProposalSchema.nullable(),
});
export type BackgroundSlicerProposalResponseV1 = z.infer<
	typeof backgroundSlicerProposalResponseSchema
>;

export interface ScoutExternalCallInput {
	readonly prompt: string;
	readonly imageBase64: string;
	readonly privacyMode: AiPrivacyMode;
	readonly organizationId: string;
	readonly kind: "initial_scout" | "background_slicer";
}

export interface ScoutExternalCallResult {
	readonly rawJsonText: string;
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export interface ScoutRouteResolverDecision {
	readonly provider: string;
	readonly model?: string | undefined;
	readonly models?: readonly string[] | undefined;
	readonly baseUrl: string | undefined;
	readonly usedSealedRelay: boolean;
	readonly isByok: boolean;
	readonly manifestSeq: number;
}

export interface CbctInitialScoutDeps {
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly externalVisionCall?: ((input: ScoutExternalCallInput) => Promise<ScoutExternalCallResult>) | undefined;
	readonly bypassOutboundGateForDi?: boolean | undefined;
	readonly routeResolver?: ((input: SealedAiGatewayRouteInput) => ScoutRouteResolverDecision) | undefined;
	readonly cascadeRunner?: typeof runCascade | undefined;
}

function resolveScoutModelChain(
	privacyMode: AiPrivacyMode,
	routingMode: "server_managed" | "custom_byok",
	deps?: CbctInitialScoutDeps,
): {
	readonly decision: ScoutRouteResolverDecision | SealedAiGatewaySlotChainDecision;
	readonly providerName: string;
	readonly candidateModels: string[];
	readonly primaryModel: string;
} {
	const decision = deps?.routeResolver
		? deps.routeResolver({
				slot: "clinical_vision",
				privacyMode,
				routingMode,
			})
		: resolveSealedAiGatewaySlotChain({
				slot: "clinical_vision",
				privacyMode,
				routingMode,
			});
	const rawModels =
		decision.models !== undefined
			? decision.models
			: "model" in decision && decision.model && decision.model.trim().length > 0
				? [decision.model.trim()]
				: [];
	const candidateModels = rawModels.map((m) => m.trim()).filter((m) => m.length > 0);
	return {
		decision,
		providerName: decision.provider.trim(),
		candidateModels,
		primaryModel: candidateModels[0] ?? "",
	};
}

function buildDeidentifiedInitialScoutPrompt(req: CbctOneShotScoutCollageRequestV1): string {
	return [
		"You are an expert CBCT dental radiologist analyzing a 4-panel CBCT initial scout collage (AXIAL_MAXILLA, AXIAL_MANDIBLE, SAGITTAL_MIDLINE, ROUGH_OPG) with a dashed 0..1000 coordinate grid.",
		`Volume FOV: ${req.fovMm[0]}x${req.fovMm[1]}x${req.fovMm[2]} mm. Axial scale: ${req.mmPerPxAxial} mm/px, OPG scale: ${req.mmPerPxOpg} mm/px.`,
		`Deterministic geometry draft: topology=${req.analyticsDraft.jawTopology}, edentulousMaxilla=${req.analyticsDraft.isEdentulousMaxilla}, edentulousMandible=${req.analyticsDraft.isEdentulousMandible}.`,
		`Draft Maxilla 5-point arch (0..1000): ${JSON.stringify(req.analyticsDraft.archPointsMaxilla5Norm)}.`,
		`Draft Mandible 5-point arch (0..1000): ${JSON.stringify(req.analyticsDraft.archPointsMandible5Norm)}.`,
		"Tasks:",
		"1) Verify/refine the 5 arch control points (indices 0..4: right_molar, right_canine, incisal_midline, left_canine, left_molar) strictly along alveolar bone / dental arch in 0..1000 coords, plus optional zCorrectionMaxillaMm / zCorrectionMandibleMm in [-12..12].",
		"2) Detect all visible FDI teeth (11..48 / 51..85) with confidence 0..1 and brief Russian clinical findings. On edentulous arches or missing segments, DO NOT hallucinate teeth — list zones in edentulousSegments and propose implantTargetsFdi / backgroundSlicerTargets.",
		"3) Propose draftTreatmentPlanCandidates, uncertainQuestionsRu for doctor verification, and calm clinicalSummaryRu in Russian (ZERO technical/model/latency jargon).",
		"Return strictly valid JSON matching CbctOneShotScoutVerdictV1 with isAdvisoryOnly=true.",
	].join("\n");
}

function buildDeterministicInitialScoutFallback(
	req: CbctOneShotScoutCollageRequestV1,
): CbctOneShotScoutVerdictV1 {
	const topology = req.analyticsDraft.jawTopology;
	const edentBoth = req.analyticsDraft.isEdentulousMaxilla && req.analyticsDraft.isEdentulousMandible;
	const edentZonesMax =
		topology !== "mandible_only" && req.analyticsDraft.isEdentulousMaxilla
			? ["Верхняя челюсть: признаки адентии / низкая плотность коронок"]
			: [];
	const edentZonesMand =
		topology !== "maxilla_only" && req.analyticsDraft.isEdentulousMandible
			? ["Нижняя челюсть: признаки адентии / низкая плотность коронок"]
			: [];

	const scopeLabelRu =
		topology === "maxilla_only"
			? "верхней челюсти"
			: topology === "mandible_only"
				? "нижней челюсти"
				: topology === "hemi_jaw_left"
					? "левого сегмента челюсти"
					: topology === "hemi_jaw_right"
						? "правого сегмента челюсти"
						: "обеих челюстей";

	const summaryRu = edentBoth && topology === "full_both_jaws"
		? "Выполнен первичный анализ геометрии обеих челюстей: выраженные коронки не определяются (беззубые сегменты). Траектория дуг выстроена по альвеолярному гребню; для имплантации рекомендуется оценка поперечных срезов."
		: `Выполнен первичный разбор объёма КЛКТ и построены базовые ориентиры дуги для ${scopeLabelRu} по плотности костной ткани. Проверьте положение контрольных точек и целевых зон вручную.`;

	return cbctOneShotScoutVerdictSchema.parse({
		jawTopologyDetected: topology,
		isEdentulousMaxilla: req.analyticsDraft.isEdentulousMaxilla,
		isEdentulousMandible: req.analyticsDraft.isEdentulousMandible,
		archPointsMaxilla5: req.analyticsDraft.archPointsMaxilla5Norm,
		archPointsMandible5: req.analyticsDraft.archPointsMandible5Norm,
		zCorrectionMaxillaMm: 0,
		zCorrectionMandibleMm: 0,
		teeth: [],
		edentulousSegments: {
			maxillaZones: edentZonesMax,
			mandibleZones: edentZonesMand,
			implantTargetsFdi: [],
		},
		backgroundSlicerTargets: [],
		draftTreatmentPlanCandidates: [],
		uncertainQuestionsRu: [
			"Подтвердите положение зубной дуги и необходимость детальной нарезки поперечных срезов в зоне интереса.",
		],
		clinicalSummaryRu: summaryRu,
		verificationStatus: "deterministic_analytics_draft",
		requiresClientHuSnap: true,
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	});
}

function sanitizeVerdictTexts(v: CbctOneShotScoutVerdictV1): CbctOneShotScoutVerdictV1 {
	return {
		...v,
		teeth: v.teeth.map((t) => ({
			...t,
			findingsRu: t.findingsRu.map((s) => sanitizeVisionClinicalText(s)),
		})),
		edentulousSegments: {
			...v.edentulousSegments,
			maxillaZones: v.edentulousSegments.maxillaZones.map((s) => sanitizeVisionClinicalText(s)),
			mandibleZones: v.edentulousSegments.mandibleZones.map((s) => sanitizeVisionClinicalText(s)),
		},
		backgroundSlicerTargets: v.backgroundSlicerTargets.map((b) => ({
			...b,
			reasonRu: sanitizeVisionClinicalText(b.reasonRu),
		})),
		draftTreatmentPlanCandidates: v.draftTreatmentPlanCandidates.map((c) => ({
			...c,
			titleRu: sanitizeVisionClinicalText(c.titleRu),
			rationaleRu: sanitizeVisionClinicalText(c.rationaleRu),
		})),
		uncertainQuestionsRu: v.uncertainQuestionsRu.map((q) => sanitizeVisionClinicalText(q)),
		clinicalSummaryRu: sanitizeVisionClinicalText(v.clinicalSummaryRu),
		// Server has no CBCT voxel buffer; raw 2D VLM 0..1000 points are never HU-verified server-side.
		verificationStatus: "unverified_2d_vlm",
		requiresClientHuSnap: true,
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	};
}

export async function runCbctInitialScout(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: CbctOneShotScoutCollageRequestV1;
	},
	deps?: CbctInitialScoutDeps,
): Promise<CbctInitialScoutResponseV1> {
	const parsed = cbctOneShotScoutCollageRequestSchema.parse(input.request);

	const policy = await resolveClinicAiPrivacyPolicy(
		input.organizationId,
		deps?.privacyModeOverride,
	);

	const { studyPatientId } = await withTenantReadCtx(input.organizationId, async (tx) => {
		let patientId: string | null = null;
		if (parsed.studyId) {
			const [studyRow] = await tx
				.select({ id: imagingStudies.id, patientId: imagingStudies.patientId })
				.from(imagingStudies)
				.where(
					and(
						eq(imagingStudies.id, parsed.studyId),
						eq(imagingStudies.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!studyRow) {
				throw new ScoutStudyNotFoundError(parsed.studyId);
			}
			patientId = studyRow.patientId ?? null;
		}
		return { studyPatientId: patientId };
	});

	let degradedFallback = false;
	let degradedReasonRu: string | null = null;
	let usedModel = "deterministic_auto_arch_v2";
	let isLocal = true;
	let verdict = buildDeterministicInitialScoutFallback(parsed);

	if (policy.privacyMode === "disabled") {
		degradedFallback = true;
		degradedReasonRu =
			"Внешний анализ снимков отключён политикой приватности клиники — использовано построение дуг по плотности кости.";
	} else {
		const {
			decision: routeDecision,
			providerName,
			candidateModels,
			primaryModel,
		} = resolveScoutModelChain(policy.privacyMode, policy.routingMode, deps);

		if (!providerName || !primaryModel) {
			degradedFallback = true;
			degradedReasonRu =
				"Не выбрана доступная модель разбора снимков — построены дуги по плотности кости.";
		} else {
			const guard = await prepareAiOutboundGuard({
				organizationId: input.organizationId,
				userId: input.doctorId,
				provider: providerName,
				model: primaryModel,
				...(routeDecision.baseUrl !== undefined ? { baseUrl: routeDecision.baseUrl } : {}),
				feature: "cbct_initial_scout",
				...(deps?.privacyModeOverride !== undefined
					? { privacyModeOverride: deps.privacyModeOverride }
					: {}),
				estimatedRequestedTokens: 1800,
			});
			const effectivePrivacyMode = guard.policy.privacyMode;
			const hasLocal =
				Boolean(process.env.OLLAMA_BASE_URL?.trim()) ||
				Boolean(process.env.DENTE_RF_AI_GATEWAY_URL?.trim());

			if (
				effectivePrivacyMode === "rf_only" &&
				!hasLocal &&
				!deps?.externalVisionCall &&
				!deps?.cascadeRunner
			) {
				degradedFallback = true;
				degradedReasonRu =
					"Включён локальный контур приватности без локальной модели — использовано построение дуг по плотности кости.";
			} else {
				try {
					const prompt = buildDeidentifiedInitialScoutPrompt(parsed);
					let rawText = "";
					if (deps?.externalVisionCall) {
						if (!deps.bypassOutboundGateForDi) {
							assertAiPrivacyAllowsOutbound(
								effectivePrivacyMode,
								providerName,
								routeDecision.baseUrl,
							);
						}
						const diRes = await deps.externalVisionCall({
							prompt,
							imageBase64: parsed.collageImageBase64,
							privacyMode: effectivePrivacyMode,
							organizationId: input.organizationId,
							kind: "initial_scout",
						});
						rawText = diRes.rawJsonText;
						usedModel = diRes.model;
						isLocal = diRes.isLocal;
						await recordAiUsage({
							organizationId: input.organizationId,
							userId: input.doctorId,
							provider: diRes.provider,
							model: diRes.model,
							feature: "cbct_initial_scout",
							privacyMode: effectivePrivacyMode,
							isByok: guard.isByok,
							promptTokens: diRes.promptTokens,
							completionTokens: diRes.completionTokens,
							costBucket: "vision_critic",
							isLocal: diRes.isLocal,
						});
					} else {
						assertAiPrivacyAllowsOutbound(
							effectivePrivacyMode,
							providerName,
							routeDecision.baseUrl,
						);
						const dataUrl = ensureImageDataUrl(parsed.collageImageBase64);
						if (effectivePrivacyMode === "rf_only" && !deps?.cascadeRunner) {
							const rfOut = await callRfVisionBatchCompletion({
								models: candidateModels,
								fallbackBaseUrl: routeDecision.baseUrl,
								prompt,
								imageDataUrls: [dataUrl],
								timeoutMs: 25_000,
							});
							if (!rfOut) {
								degradedFallback = true;
								degradedReasonRu =
									"Локальная модель не вернула ответ — оставлены дуги, рассчитанные по плотности кости.";
							} else {
								rawText = rfOut.text;
								usedModel = rfOut.model;
								isLocal = rfOut.isLocal;
								await recordAiUsage({
									organizationId: input.organizationId,
									userId: input.doctorId,
									provider: rfOut.provider,
									model: rfOut.model,
									feature: "cbct_initial_scout",
									privacyMode: effectivePrivacyMode,
									isByok: guard.isByok,
									promptTokens: rfOut.promptTokens,
									completionTokens: rfOut.completionTokens,
									costBucket: "vision_critic",
									isLocal: rfOut.isLocal,
								});
							}
						} else {
							const candidateSlots = buildVisionCascadeSlotsFromChain({
								chain: {
									provider: providerName,
									models: candidateModels,
									baseUrl: routeDecision.baseUrl,
									usedSealedRelay: routeDecision.usedSealedRelay,
									isByok: routeDecision.isByok,
									manifestSeq: routeDecision.manifestSeq,
								},
								privacyMode: effectivePrivacyMode,
								imageCount: 1,
								organizationId: input.organizationId,
								userId: input.doctorId,
							});
							if (candidateSlots.length === 0) {
								degradedFallback = true;
								degradedReasonRu =
									"Подходящая модель разбора снимков не найдена — построены дуги по плотности кости.";
							} else {
								const runner = deps?.cascadeRunner ?? runCascade;
								const cascadeOut = await runner(
									candidateSlots,
									prompt,
									dataUrl,
									undefined,
									20,
								);
								if (!cascadeOut) {
									throw new Error("INITIAL_SCOUT_VISION_EMPTY");
								}
								const chosenSlot = candidateSlots[cascadeOut.slotIdx];
								if (!chosenSlot) {
									throw new Error("INITIAL_SCOUT_SLOT_MISSING");
								}
								rawText = cascadeOut.text;
								usedModel = chosenSlot.model;
								isLocal = false;
							}
						}
					}

					if (!degradedFallback) {
						const jsonObj = extractJson(rawText);
						const checked = cbctOneShotScoutVerdictSchema.safeParse({
							...jsonObj,
							verificationStatus: "unverified_2d_vlm",
							requiresClientHuSnap: true,
							isAdvisoryOnly: true,
							clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
						});
						if (checked.success) {
							verdict = sanitizeVerdictTexts(checked.data);
						} else {
							logger.warn(
								{ studyId: parsed.studyId, issues: checked.error.issues.slice(0, 3) },
								"cbct_initial_scout_zod_parse_failed",
							);
							degradedFallback = true;
							degradedReasonRu =
								"Получен неполный формат разбора — оставлены дуги, рассчитанные по плотности кости.";
						}
					}
				} catch (err: unknown) {
					logger.warn({ err, studyId: parsed.studyId }, "cbct_initial_scout_fallback");
					degradedFallback = true;
					degradedReasonRu =
						"Не удалось выполнить визуальный разбор — применено детерминированное построение дуг.";
				}
			}
		}
	}

	const scoutVerificationStatus = degradedFallback
		? "deterministic_analytics_draft"
		: "unverified_2d_vlm";
	const requiresClientHuSnap = true;
	const persistedVerdict: CbctOneShotScoutVerdictV1 = {
		...verdict,
		verificationStatus: scoutVerificationStatus,
		requiresClientHuSnap,
	};

	const findingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [row] = await tx
			.insert(radiologyAiFindings)
			.values({
				organizationId: input.organizationId,
				imagingStudyId: parsed.studyId ?? null,
				patientId: parsed.patientId ?? studyPatientId,
				findingsJson: {
					kind: "cbct_initial_scout_v1",
					verificationStatus: scoutVerificationStatus,
					requiresClientHuSnap,
					verdict: persistedVerdict,
					degradedFallback,
				},
				confidenceScore: degradedFallback ? "0.620" : "0.880",
				source: isLocal ? "vlm_local_ollama" : "vlm_cloud",
				criticModality: null,
				modelVersion: usedModel,
				reviewedBy: null,
				reviewedAt: null,
			})
			.returning({ id: radiologyAiFindings.id });
		return row?.id ?? null;
	});

	return cbctInitialScoutResponseSchema.parse({
		findingId,
		studyId: parsed.studyId ?? null,
		privacyMode: policy.privacyMode,
		degradedFallback,
		degradedReasonRu,
		verdict: persistedVerdict,
	});
}

function readPositiveFiniteMeasurement(value: number | null | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

interface DeterministicSlicerFallbackResult {
	readonly proposal: ImplantSlicerProposalV1 | null;
	readonly missingMetricsRu: string[];
}

function buildDeterministicSlicerProposal(
	req: ImplantSlicerCollageRequestV2,
): DeterministicSlicerFallbackResult {
	const mid = req.slices[Math.floor(req.slices.length / 2)] ?? req.slices[0];
	if (!mid) {
		throw new Error("IMPLANT_SLICER_EMPTY_SLICES");
	}
	const measuredW4 = readPositiveFiniteMeasurement(mid.ridgeWidthW4Mm);
	const measuredW2 = readPositiveFiniteMeasurement(mid.ridgeWidthW2Mm);
	const ridgeWidthMm = measuredW4 ?? measuredW2;
	const widthLevelLabel = measuredW4 !== null ? "W4" : "W2";
	const h = readPositiveFiniteMeasurement(mid.availableHeightMm);
	const hu = readPositiveFiniteMeasurement(mid.meanBoneHu);

	const missingMetricsRu: string[] = [];
	if (ridgeWidthMm === null) missingMetricsRu.push("ширина гребня");
	if (h === null) missingMetricsRu.push("высота гребня");
	if (hu === null) missingMetricsRu.push("плотность кости");

	if (ridgeWidthMm === null || h === null || hu === null) {
		return {
			proposal: null,
			missingMetricsRu,
		};
	}

	const diam = ridgeWidthMm >= 7.0 ? 4.5 : ridgeWidthMm >= 6.0 ? 4.0 : 3.5;
	const len = h >= 13.5 ? 11.5 : h >= 12.0 ? 10.0 : 8.5;
	const boneClass: ImplantSlicerProposalV1["estimatedBoneClass"] =
		hu >= 950 ? "D1" : hu >= 600 ? "D2" : hu >= 320 ? "D3" : "D4";
	const requiresAug = (measuredW2 ?? ridgeWidthMm) < diam + 2.0;

	return {
		proposal: implantSlicerProposalSchema.parse({
			toothFdi: req.toothFdi,
			recommendedDiameterMm: diam,
			recommendedLengthMm: len,
			buccoLingualOffsetMm: 0,
			buccoLingualTiltDeg: 0,
			estimatedBoneClass: boneClass,
			requiresAugmentation: requiresAug,
			clinicalRationaleRu: `По данным ${req.slices.length} поперечных срезов (шаг ${req.stepMm} мм) ориентировочная ширина гребня (${widthLevelLabel}) ${ridgeWidthMm.toFixed(1)} мм, высота ${h.toFixed(1)} мм, плотность ${boneClass} (~${Math.round(hu)} HU).`,
			confidence: 0.72,
			isAdvisoryOnly: true,
		}),
		missingMetricsRu: [],
	};
}

export async function runBackgroundSlicerProposal(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: ImplantSlicerCollageRequestV2;
	},
	deps?: CbctInitialScoutDeps,
): Promise<BackgroundSlicerProposalResponseV1> {
	const parsed = implantSlicerCollageRequestSchema.parse(input.request);

	const policy = await resolveClinicAiPrivacyPolicy(
		input.organizationId,
		deps?.privacyModeOverride,
	);

	if (parsed.studyId) {
		const studyId = parsed.studyId;
		await withTenantReadCtx(input.organizationId, async (tx) => {
			const [studyRow] = await tx
				.select({ id: imagingStudies.id })
				.from(imagingStudies)
				.where(
					and(
						eq(imagingStudies.id, studyId),
						eq(imagingStudies.organizationId, input.organizationId),
					),
				)
				.limit(1);
			if (!studyRow) {
				throw new ScoutStudyNotFoundError(studyId);
			}
		});
	}

	let degradedFallback = false;
	let fallbackContextRu: string | null = null;
	let degradedReasonRu: string | null = null;
	let usedModel = "deterministic_slicer_geometry";
	let isLocal = true;
	let proposal: ImplantSlicerProposalV1 | null = null;

	if (policy.privacyMode === "disabled") {
		degradedFallback = true;
		fallbackContextRu = "Внешний анализ отключён политикой приватности";
	} else {
		const {
			decision: routeDecision,
			providerName,
			candidateModels,
			primaryModel,
		} = resolveScoutModelChain(policy.privacyMode, policy.routingMode, deps);

		if (!providerName || !primaryModel) {
			degradedFallback = true;
			fallbackContextRu = "Не выбрана доступная модель разбора снимков";
		} else {
			const guard = await prepareAiOutboundGuard({
				organizationId: input.organizationId,
				userId: input.doctorId,
				provider: providerName,
				model: primaryModel,
				...(routeDecision.baseUrl !== undefined ? { baseUrl: routeDecision.baseUrl } : {}),
				feature: "cbct_background_slicer_propose",
				...(deps?.privacyModeOverride !== undefined
					? { privacyModeOverride: deps.privacyModeOverride }
					: {}),
				estimatedRequestedTokens: 1100,
			});
			const effectivePrivacyMode = guard.policy.privacyMode;
			const hasLocal =
				Boolean(process.env.OLLAMA_BASE_URL?.trim()) ||
				Boolean(process.env.DENTE_RF_AI_GATEWAY_URL?.trim());

			if (
				effectivePrivacyMode === "rf_only" &&
				!hasLocal &&
				!deps?.externalVisionCall &&
				!deps?.cascadeRunner
			) {
				degradedFallback = true;
				fallbackContextRu = "Включён локальный контур приватности без локальной модели";
			} else {
				const prompt = [
					`Evaluate this ${parsed.sliceCount}-slice cross-section collage (step ${parsed.stepMm} mm, B=Buccal left, L=Lingual right) for implant site FDI #${parsed.toothFdi} (${parsed.jaw}).`,
					`Measured morphometry summary: ${JSON.stringify(parsed.slices.map((s) => ({ off: s.offsetFromCenterMm, w2: s.ridgeWidthW2Mm, w4: s.ridgeWidthW4Mm, h: s.availableHeightMm, hu: s.meanBoneHu })))}.`,
					"Return strictly valid JSON with keys: toothFdi, recommendedDiameterMm, recommendedLengthMm, buccoLingualOffsetMm, buccoLingualTiltDeg, estimatedBoneClass (D1|D2|D3|D4), requiresAugmentation, clinicalRationaleRu (calm clinical Russian), confidence (0..1), isAdvisoryOnly (true).",
				].join("\n");

				try {
					let rawText = "";
					if (deps?.externalVisionCall) {
						if (!deps.bypassOutboundGateForDi) {
							assertAiPrivacyAllowsOutbound(
								effectivePrivacyMode,
								providerName,
								routeDecision.baseUrl,
							);
						}
						const diRes = await deps.externalVisionCall({
							prompt,
							imageBase64: parsed.collageImageBase64,
							privacyMode: effectivePrivacyMode,
							organizationId: input.organizationId,
							kind: "background_slicer",
						});
						rawText = diRes.rawJsonText;
						usedModel = diRes.model;
						isLocal = diRes.isLocal;
						await recordAiUsage({
							organizationId: input.organizationId,
							userId: input.doctorId,
							provider: diRes.provider,
							model: diRes.model,
							feature: "cbct_background_slicer_propose",
							privacyMode: effectivePrivacyMode,
							isByok: guard.isByok,
							promptTokens: diRes.promptTokens,
							completionTokens: diRes.completionTokens,
							costBucket: "vision_critic",
							isLocal: diRes.isLocal,
						});
					} else {
						assertAiPrivacyAllowsOutbound(
							effectivePrivacyMode,
							providerName,
							routeDecision.baseUrl,
						);
						const dataUrl = ensureImageDataUrl(parsed.collageImageBase64);
						if (effectivePrivacyMode === "rf_only" && !deps?.cascadeRunner) {
							const rfOut = await callRfVisionBatchCompletion({
								models: candidateModels,
								fallbackBaseUrl: routeDecision.baseUrl,
								prompt,
								imageDataUrls: [dataUrl],
								timeoutMs: 25_000,
							});
							if (!rfOut) {
								degradedFallback = true;
								fallbackContextRu = "Локальная модель не вернула ответ";
							} else {
								rawText = rfOut.text;
								usedModel = rfOut.model;
								isLocal = rfOut.isLocal;
								await recordAiUsage({
									organizationId: input.organizationId,
									userId: input.doctorId,
									provider: rfOut.provider,
									model: rfOut.model,
									feature: "cbct_background_slicer_propose",
									privacyMode: effectivePrivacyMode,
									isByok: guard.isByok,
									promptTokens: rfOut.promptTokens,
									completionTokens: rfOut.completionTokens,
									costBucket: "vision_critic",
									isLocal: rfOut.isLocal,
								});
							}
						} else {
							const candidateSlots = buildVisionCascadeSlotsFromChain({
								chain: {
									provider: providerName,
									models: candidateModels,
									baseUrl: routeDecision.baseUrl,
									usedSealedRelay: routeDecision.usedSealedRelay,
									isByok: routeDecision.isByok,
									manifestSeq: routeDecision.manifestSeq,
								},
								privacyMode: effectivePrivacyMode,
								imageCount: 1,
								organizationId: input.organizationId,
								userId: input.doctorId,
							});
							if (candidateSlots.length === 0) {
								degradedFallback = true;
								fallbackContextRu = "Подходящая модель разбора снимков не найдена";
							} else {
								const runner = deps?.cascadeRunner ?? runCascade;
								const cascadeOut = await runner(
									candidateSlots,
									prompt,
									dataUrl,
									undefined,
									20,
								);
								if (!cascadeOut) throw new Error("SLICER_PROPOSAL_EMPTY");
								const chosenSlot = candidateSlots[cascadeOut.slotIdx];
								if (!chosenSlot) throw new Error("SLICER_PROPOSAL_SLOT_MISSING");
								rawText = cascadeOut.text;
								usedModel = chosenSlot.model;
								isLocal = false;
							}
						}
					}

					if (!degradedFallback) {
						const jsonObj = extractJson(rawText);
						const checked = implantSlicerProposalSchema.safeParse({
							...jsonObj,
							toothFdi: parsed.toothFdi,
							isAdvisoryOnly: true,
						});
						if (checked.success) {
							proposal = {
								...checked.data,
								clinicalRationaleRu: sanitizeVisionClinicalText(
									checked.data.clinicalRationaleRu,
								),
							};
						} else {
							degradedFallback = true;
							fallbackContextRu = "Получен неполный формат разбора срезов";
						}
					}
				} catch (err: unknown) {
					logger.warn(
						{ err, toothFdi: parsed.toothFdi },
						"cbct_background_slicer_proposal_fallback",
					);
					degradedFallback = true;
					fallbackContextRu = "Не удалось выполнить визуальный разбор срезов";
				}
			}
		}
	}

	if (degradedFallback && proposal === null) {
		const fallback = buildDeterministicSlicerProposal(parsed);
		proposal = fallback.proposal;
		const contextPrefix = fallbackContextRu ?? "Автоматический разбор срезов недоступен";
		if (proposal !== null) {
			degradedReasonRu = `${contextPrefix} — выполнен расчёт размеров по морфометрии срезов.`;
		} else {
			const missingText = fallback.missingMetricsRu.join(", ");
			degradedReasonRu = `${contextPrefix}, а в срезах недостаточно замеров (нет: ${missingText}) — уточните размеры и плотность кости вручную по 3D-срезам.`;
		}
	}

	const finalProposal = proposal;
	const findingId = finalProposal !== null
		? await withTenantWriteCtx(input.organizationId, async (tx) => {
				const [row] = await tx
					.insert(radiologyAiFindings)
					.values({
						organizationId: input.organizationId,
						imagingStudyId: parsed.studyId ?? null,
						patientId: null,
						findingsJson: {
							kind: "implant_slicer_proposal_v1",
							proposal: finalProposal,
							degradedFallback,
						},
						confidenceScore: finalProposal.confidence.toFixed(3),
						source: isLocal ? "vlm_local_ollama" : "vlm_cloud",
						criticModality: "cbct_implant",
						modelVersion: usedModel,
						reviewedBy: null,
						reviewedAt: null,
					})
					.returning({ id: radiologyAiFindings.id });
				return row?.id ?? null;
			})
		: null;

	return backgroundSlicerProposalResponseSchema.parse({
		findingId,
		studyId: parsed.studyId ?? null,
		privacyMode: policy.privacyMode,
		degradedFallback,
		degradedReasonRu,
		proposal: finalProposal,
	});
}
