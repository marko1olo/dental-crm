/**
 * opgMultimodalBatchService.ts — Analyzes 4–6 shifted panoramic OPG reconstructions
 * stamped with a 0..1000 coordinate grid, widthPx × heightPx, and mmPerPx.
 * Zero PG TX held during VLM network calls; strictly advisory & PII-free.
 */

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
	DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	opgMultimodalBatchRequestSchema,
	panoNormToWorld3D,
	scoutDetectedToothSchema,
	scoutNormToWorldMm,
	triangulateNormalOffsetFromPairedViews,
	type CbctVlmSanityFlag,
	type CbctVlmSanityReport,
	type HuSamplerAtWorldMm,
	type OpgMultimodalBatchRequestV1,
	type ScoutDetectedTooth,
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
import {
	buildDeidentifiedOpgPrompt,
	buildEffectiveSanityPayload,
	resolveOpgConfidenceScore,
} from "./opgPassAPromptAndSanity.js";

const logger = createApiLogger("opgMultimodalBatchService");

export const cbctVlmSanityFlagSchema = z.enum([
	"CONTRADICTION_NEEDS_REVIEW",
	"LR_INVERSION_DETECTED",
	"COORD_SCALE_UNIT_FLOAT",
	"COORD_SCALE_MIXED_INVALID",
	"COORD_OUT_OF_RANGE",
	"INVALID_FDI_CODE",
	"QUADRANT_COUNT_MISMATCH",
	"ECHO_BANNER_MISMATCH",
]) satisfies z.ZodType<CbctVlmSanityFlag>;

export const opgMultimodalAnalysisResponseSchema = z.object({
	findingId: z.string().uuid().nullable(),
	studyId: z.string().uuid().nullable(),
	privacyMode: z.enum(["disabled", "rf_only", "anonymized_cloud"]),
	degradedFallback: z.boolean(),
	degradedReasonRu: z.string().nullable(),
	frameCount: z.number().int().min(4).max(6),
	detectedTeeth: z.array(scoutDetectedToothSchema).max(40),
	edentulousZonesRu: z.array(z.string()),
	clinicalSummaryRu: z.string(),
	sanityFlags: z.array(cbctVlmSanityFlagSchema).optional(),
	needsDoctorReview: z.boolean().optional(),
	requiresDoctor3dMeasurement: z.literal(true).optional(),
	sanityNotesRu: z.array(z.string()).optional(),
	isAdvisoryOnly: z.literal(true),
	clinicalDisclaimerRu: z.string(),
});
export type OpgMultimodalAnalysisResponseV1 = z.infer<
	typeof opgMultimodalAnalysisResponseSchema
>;

export interface OpgBatchExternalCallInput {
	readonly prompt: string;
	readonly frames: OpgMultimodalBatchRequestV1["frames"];
	readonly privacyMode: AiPrivacyMode;
	readonly organizationId: string;
}

export interface OpgBatchExternalCallResult {
	readonly rawJsonText: string;
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export interface OpgRouteResolverDecision {
	readonly provider: string;
	readonly model?: string | undefined;
	readonly models?: readonly string[] | undefined;
	readonly baseUrl: string | undefined;
	readonly usedSealedRelay: boolean;
	readonly isByok: boolean;
	readonly manifestSeq: number;
}

export interface OpgMultimodalBatchDeps {
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly externalVisionCall?: ((input: OpgBatchExternalCallInput) => Promise<OpgBatchExternalCallResult>) | undefined;
	readonly bypassOutboundGateForDi?: boolean | undefined;
	readonly routeResolver?: ((input: SealedAiGatewayRouteInput) => OpgRouteResolverDecision) | undefined;
	readonly cascadeRunner?: typeof runCascade | undefined;
	readonly huSampler?: HuSamplerAtWorldMm | undefined;
}

const AXIAL_SCOUT_VIEW_IDS = new Set(["V3_AXIAL_ZSTACK", "V3_ARCH_MAP"]);
const PANORAMIC_VIEW_IDS = new Set([
	"V1_CORE",
	"V2_ANT_PLUS",
	"V3_POST_MINUS",
	"V4_MAXILLA_OPT",
	"V5_MANDIBLE_OPT",
	"V6_SHARP_THIN",
	"V3_OPG_MULTIWINDOW",
	"V3_OPG_BUCC_LING",
]);

function projectOpgFindingsToWorld3D(
	teeth: readonly ScoutDetectedTooth[],
	req: OpgMultimodalBatchRequestV1,
	huSampler?: HuSamplerAtWorldMm,
): ScoutDetectedTooth[] {
	const frameByViewId = new Map(req.frames.map((frame) => [frame.viewId, frame]));
	const pairedByFdi = new Map<number, Array<{ offsetMm: number; confidence: number }>>();

	for (const tooth of teeth) {
		const frame = tooth.viewId ? frameByViewId.get(tooth.viewId) : undefined;
		const effOffset = tooth.normalOffsetMm ?? frame?.offsetMm ?? 0;
		const list = pairedByFdi.get(tooth.fdiCode) ?? [];
		list.push({ offsetMm: effOffset, confidence: tooth.confidence });
		pairedByFdi.set(tooth.fdiCode, list);
	}

	return teeth.map((tooth) => {
		const frame = tooth.viewId ? frameByViewId.get(tooth.viewId) : undefined;

		// Direct 2D->3D axial/scout sheet projection when physical panel bounds are supplied
		if (tooth.viewId && AXIAL_SCOUT_VIEW_IDS.has(tooth.viewId) && frame?.boundsMm) {
			const world2d = scoutNormToWorldMm(tooth.xNorm, tooth.yNorm, frame.boundsMm);
			return {
				...tooth,
				worldPointMm: {
					xMm: world2d.xMm,
					yMm: world2d.yMm,
					zMm: Number(frame.centerZMm.toFixed(3)),
				},
				snapConfidence: "exact_3d" as const,
			};
		}

		// Closed-form panoramic projection when arch geometry is supplied
		if (
			req.archGeometry &&
			(tooth.viewId === undefined || PANORAMIC_VIEW_IDS.has(tooth.viewId))
		) {
			const paired = triangulateNormalOffsetFromPairedViews(pairedByFdi.get(tooth.fdiCode) ?? []);
			const baseNormalOffset =
				paired?.normalOffsetMm ??
				tooth.normalOffsetMm ??
				frame?.offsetMm ??
				0;
			const hasExplicitOffset = paired !== null || tooth.normalOffsetMm !== undefined;
			const proj = panoNormToWorld3D({
				uNorm: tooth.xNorm,
				vNorm: tooth.yNorm,
				arch: req.archGeometry,
				normalOffsetMm: baseNormalOffset,
				...(tooth.viewId !== undefined ? { viewId: tooth.viewId } : {}),
				hasPairedDepth: paired !== null || (tooth.viewId === "V3_OPG_BUCC_LING" && hasExplicitOffset),
				...(huSampler !== undefined ? { sampleHuAtWorldMm: huSampler } : {}),
			});
			return {
				...tooth,
				normalOffsetMm: proj.normalOffsetMm,
				worldPointMm: proj.worldPointMm,
				snapConfidence: proj.snapConfidence,
			};
		}

		return tooth;
	});
}

function buildDeterministicOpgFallback(req: OpgMultimodalBatchRequestV1): {
	detectedTeeth: ScoutDetectedTooth[];
	edentulousZonesRu: string[];
	clinicalSummaryRu: string;
} {
	if (req.isEdentulousHint) {
		return {
			detectedTeeth: [],
			edentulousZonesRu: [
				"Признаки выраженной или полной адентии — требуется проверка высоты и ширины гребня на поперечных срезах.",
			],
			clinicalSummaryRu:
				"Выполнена серия из " +
				req.frames.length +
				" смещённых панорамных срезов без выраженных коронок зубов. Для планирования имплантации рекомендуются ортогональные поперечные срезы.",
		};
	}
	return {
		detectedTeeth: [],
		edentulousZonesRu: [],
		clinicalSummaryRu: `Сформирована серия из ${req.frames.length} смещённых панорамных реконструкций с координатной сеткой для визуальной оценки врачом.`,
	};
}

export async function runOpgMultimodalBatchAnalysis(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: OpgMultimodalBatchRequestV1;
	},
	deps?: OpgMultimodalBatchDeps,
): Promise<OpgMultimodalAnalysisResponseV1> {
	const parsed = opgMultimodalBatchRequestSchema.parse(input.request);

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
				throw new Error("STUDY_NOT_FOUND");
			}
		});
	}

	let degradedFallback = false;
	let degradedReasonRu: string | null = null;
	let usedProvider = "deterministic_opg";
	let usedModel = "deterministic_opg_batch";
	let isLocal = true;
	let parsedOutput = buildDeterministicOpgFallback(parsed);
	let sanityReport: CbctVlmSanityReport | null = null;
	let sanityFlags: CbctVlmSanityFlag[] | undefined;
	let sanityNotesRu: string[] | undefined;
	let needsDoctorReview: boolean | undefined;
	let hasSevereSanityFlag = false;

	if (policy.privacyMode === "disabled") {
		degradedFallback = true;
		degradedReasonRu =
			"Внешний разбор снимков отключён настройками приватности клиники — показана обзорная панорамная серия.";
	} else {
		const routeDecision: OpgRouteResolverDecision | SealedAiGatewaySlotChainDecision =
			deps?.routeResolver
				? deps.routeResolver({
						slot: "clinical_vision",
						privacyMode: policy.privacyMode,
						routingMode: policy.routingMode,
					})
				: resolveSealedAiGatewaySlotChain({
						slot: "clinical_vision",
						privacyMode: policy.privacyMode,
						routingMode: policy.routingMode,
					});
		const rawModels =
			routeDecision.models !== undefined
				? routeDecision.models
				: "model" in routeDecision && routeDecision.model && routeDecision.model.trim().length > 0
					? [routeDecision.model.trim()]
					: [];
		const candidateModels = rawModels
			.map((m) => m.trim())
			.filter((m) => m.length > 0);
		const primaryModel = candidateModels[0] ?? "";
		const providerName = routeDecision.provider.trim();

		if (!providerName || !primaryModel) {
			degradedFallback = true;
			degradedReasonRu =
				"Не выбрана доступная модель разбора снимков — показана обзорная панорамная серия.";
		} else {
			const guard = await prepareAiOutboundGuard({
				organizationId: input.organizationId,
				userId: input.doctorId,
				provider: providerName,
				model: primaryModel,
				...(routeDecision.baseUrl !== undefined ? { baseUrl: routeDecision.baseUrl } : {}),
				feature: "opg_multimodal_batch",
				...(deps?.privacyModeOverride !== undefined
					? { privacyModeOverride: deps.privacyModeOverride }
					: {}),
				estimatedRequestedTokens: 1600,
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
					"Включён локальный контур без активной локальной модели — показана обзорная панорамная серия.";
			} else {
				try {
					const prompt = buildDeidentifiedOpgPrompt(parsed);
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
							frames: parsed.frames,
							privacyMode: effectivePrivacyMode,
							organizationId: input.organizationId,
						});
						rawText = diRes.rawJsonText;
						usedProvider = diRes.provider;
						usedModel = diRes.model;
						isLocal = diRes.isLocal;
						await recordAiUsage({
							organizationId: input.organizationId,
							userId: input.doctorId,
							provider: usedProvider,
							model: usedModel,
							feature: "opg_multimodal_batch",
							privacyMode: effectivePrivacyMode,
							isByok: guard.isByok,
							promptTokens: diRes.promptTokens,
							completionTokens: diRes.completionTokens,
							costBucket: "vision_critic",
							isLocal,
						});
					} else {
						assertAiPrivacyAllowsOutbound(
							effectivePrivacyMode,
							providerName,
							routeDecision.baseUrl,
						);
						const frameDataUrls = parsed.frames.map((frame) =>
							ensureImageDataUrl(frame.imageBase64),
						);
						const frameLegend = parsed.frames
							.map(
								(frame, idx) =>
									`Image #${idx + 1}: ${frame.viewId} (${frame.jawFocus}, Z=${frame.centerZMm}mm, offset=${frame.offsetMm}mm, trough=${frame.troughThicknessMm}mm, ${frame.widthPx}x${frame.heightPx}px, ${frame.mmPerPx}mm/px)`,
							)
							.join("\n");

						if (effectivePrivacyMode === "rf_only" && !deps?.cascadeRunner) {
							const rfOut = await callRfVisionBatchCompletion({
								models: candidateModels,
								fallbackBaseUrl: routeDecision.baseUrl,
								prompt,
								imageDataUrls: frameDataUrls,
								extraUserText: frameLegend,
								timeoutMs: 25_000,
							});
							if (!rfOut) {
								degradedFallback = true;
								degradedReasonRu =
									"Локальная модель не вернула ответ для панорамной серии — показан обзорный режим.";
							} else {
								rawText = rfOut.text;
								usedProvider = rfOut.provider;
								usedModel = rfOut.model;
								isLocal = rfOut.isLocal;
								await recordAiUsage({
									organizationId: input.organizationId,
									userId: input.doctorId,
									provider: usedProvider,
									model: usedModel,
									feature: "opg_multimodal_batch",
									privacyMode: effectivePrivacyMode,
									isByok: guard.isByok,
									promptTokens: rfOut.promptTokens,
									completionTokens: rfOut.completionTokens,
									costBucket: "vision_critic",
									isLocal,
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
								imageCount: frameDataUrls.length,
								organizationId: input.organizationId,
								userId: input.doctorId,
							});
							if (candidateSlots.length === 0) {
								degradedFallback = true;
								degradedReasonRu =
									"Подходящая модель для серии снимков не найдена — показана обзорная панорамная серия.";
							} else {
								const runner = deps?.cascadeRunner ?? runCascade;
								const cascadeOut = await runner(
									candidateSlots,
									prompt,
									frameDataUrls,
									frameLegend,
									20,
								);
								if (!cascadeOut) {
									throw new Error("OPG_VISION_EMPTY");
								}
								const chosenSlot = candidateSlots[cascadeOut.slotIdx];
								if (!chosenSlot) {
									throw new Error("OPG_VISION_SLOT_MISSING");
								}
								rawText = cascadeOut.text;
								usedProvider = providerName;
								usedModel = chosenSlot.model;
								isLocal = false;
							}
						}
					}

					if (!degradedFallback) {
						const jsonObj = extractJson(rawText);
						const guarded =
							jsonObj && typeof jsonObj === "object" && !Array.isArray(jsonObj)
								? buildEffectiveSanityPayload(jsonObj, parsed)
								: null;
						if (guarded !== null) {
							sanityReport = guarded.sanityReport;
							sanityFlags = [...guarded.sanityReport.flags];
							sanityNotesRu = guarded.sanityNotesRu;
							needsDoctorReview = guarded.needsDoctorReview;
							hasSevereSanityFlag = guarded.hasSevereFlag;

							const projectedTeeth = guarded.invalidCoordScale
								? guarded.teeth
								: projectOpgFindingsToWorld3D(
										guarded.teeth,
										parsed,
										deps?.huSampler,
									);
							if (guarded.invalidCoordScale) {
								degradedFallback = true;
								degradedReasonRu =
									guarded.sanityReport.coordScaleDetected === "mixed_invalid"
										? "Обнаружены смешанные шкалы координат — 3D-проекция пропущена, требуется проверка врачом."
										: "Обнаружены координаты вне диапазона 0–1000 — 3D-проекция пропущена, требуется проверка врачом.";
							}

							parsedOutput = {
								detectedTeeth: projectedTeeth,
								edentulousZonesRu: guarded.envelope.edentulousZonesRu.map((s) =>
									sanitizeVisionClinicalText(s),
								),
								clinicalSummaryRu: sanitizeVisionClinicalText(
									guarded.envelope.clinicalSummaryRu,
								),
							};
						} else {
							degradedFallback = true;
							degradedReasonRu =
								"Ответ визуального разбора имел неполный формат — показана обзорная панорамная серия.";
						}
					}
				} catch (err: unknown) {
					logger.warn({ err, studyId: parsed.studyId }, "opg_multimodal_batch_fallback");
					degradedFallback = true;
					degradedReasonRu =
						"Не удалось выполнить визуальный разбор панорамной серии — сохранён обзорный режим.";
				}
			}
		}
	}

	const confidenceScore = resolveOpgConfidenceScore({
		degradedFallback,
		hasSevereSanityFlag,
		needsDoctorReview: Boolean(needsDoctorReview),
	});

	const findingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [row] = await tx
			.insert(radiologyAiFindings)
			.values({
				organizationId: input.organizationId,
				imagingStudyId: parsed.studyId ?? null,
				patientId: parsed.patientId ?? null,
				findingsJson: {
					kind: "opg_multimodal_batch_v1",
					frameCount: parsed.frames.length,
					...parsedOutput,
					degradedFallback,
					requiresDoctor3dMeasurement: true,
					...(sanityReport !== null
						? {
								sanityFlags: sanityFlags ?? [],
								needsDoctorReview: Boolean(needsDoctorReview),
								sanityNotesRu: sanityNotesRu ?? [],
								sanityReport,
							}
						: {}),
				},
				confidenceScore,
				source: isLocal ? "vlm_local_ollama" : "vlm_cloud",
				criticModality: "radiograph_2d",
				modelVersion: usedModel,
				reviewedBy: null,
				reviewedAt: null,
			})
			.returning({ id: radiologyAiFindings.id });
		return row?.id ?? null;
	});

	return opgMultimodalAnalysisResponseSchema.parse({
		findingId,
		studyId: parsed.studyId ?? null,
		privacyMode: policy.privacyMode,
		degradedFallback,
		degradedReasonRu,
		frameCount: parsed.frames.length,
		detectedTeeth: parsedOutput.detectedTeeth,
		edentulousZonesRu: parsedOutput.edentulousZonesRu,
		clinicalSummaryRu: parsedOutput.clinicalSummaryRu,
		...(sanityFlags !== undefined ? { sanityFlags } : {}),
		...(needsDoctorReview !== undefined ? { needsDoctorReview } : {}),
		requiresDoctor3dMeasurement: true,
		...(sanityNotesRu !== undefined ? { sanityNotesRu } : {}),
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	});
}
