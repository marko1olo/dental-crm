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

const logger = createApiLogger("opgMultimodalBatchService");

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

const vlmOpgPayloadSchema = z.object({
	detectedTeeth: z.array(scoutDetectedToothSchema).max(40).default([]),
	edentulousZonesRu: z.array(z.string()).max(12).default([]),
	clinicalSummaryRu: z.string().min(1).max(1000),
}).strict();

function buildDeidentifiedOpgPrompt(req: OpgMultimodalBatchRequestV1): string {
	const frameMeta = req.frames
		.map(
			(f, idx) =>
				`0${idx + 1}:${f.viewId} (${f.jawFocus}, ${f.widthPx}x${f.heightPx}px, ${f.mmPerPx}mm/px, Z=${f.centerZMm}mm, offset=${f.offsetMm}mm, trough=${f.troughThicknessMm}mm, grid=0..1000)`,
		)
		.join("; ");
	const v3Guide = [
		"V3.1 diagnostic sheets guide (fast_4 = 01..04, deep_6 = 01..06):",
		"- 01 V3_OPG_MULTIWINDOW: 2x2 aligned OPG windows (STD 16mm, METAL/ENDO MIP, HIGH_BONE, INVERT_NEG) sharing one 0..1000 grid.",
		"- 02 V3_OPG_BUCC_LING: 2x2 aligned OPG slices (V2+BUCC +3.5mm, V3-LING -3.5mm, V1 MIP, SOFT_SINUS_14MM).",
		"- 03 V3_AXIAL_ZSTACK: 4x2 axial slab stack (3.2mm) cropped to dental arch ROI.",
		"- 04 V3_CORONAL_STACK: 2x2 isotropic coronal stack (front, premolars, molars/sinuses, distal).",
		"- 05 V3_CROSS_SECTIONS (deep_6 only): 4x4 (16) orthogonal arch cross-sections CS#01..16 (B=buccal left, L=lingual right).",
		"- 06 V3_ARCH_MAP (deep_6 only): 1x1 axial arch map with numbered ticks #01..16 matching sheet 05.",
	].join("\n");
	const extraLines: string[] = [];
	if (req.axialLevelsMm && req.axialLevelsMm.length > 0) {
		extraLines.push(`Axial Z levels (mm): ${req.axialLevelsMm.join(", ")}.`);
	}
	if (req.coronalLevelsMm && req.coronalLevelsMm.length > 0) {
		extraLines.push(`Coronal Y levels (mm): ${req.coronalLevelsMm.join(", ")}.`);
	}
	if (req.crossSectionStations && req.crossSectionStations.length > 0) {
		const stationText = req.crossSectionStations
			.map((s) => `#${String(s.idx).padStart(2, "0")}(s=${s.sMm}mm${s.toothFdiHint ? `,~${s.toothFdiHint}` : ""})`)
			.join(", ");
		extraLines.push(`Cross-section stations: ${stationText}.`);
	}
	return [
		"You are an expert dental radiologist analyzing a shifted CBCT panoramic (OPG) or V3.1 diagnostic sheet batch with a 0..1000 dashed coordinate grid.",
		`Jaw topology hint: ${req.jawTopologyHint}. Edentulous hint: ${req.isEdentulousHint}.`,
		`Frames (${req.frames.length}): ${frameMeta}.`,
		v3Guide,
		...extraLines,
		"Rules:",
		"1) Return strictly valid JSON with keys: detectedTeeth (array of {fdiCode, jaw, presenceStatus, confidence, xNorm, yNorm, viewId, bboxNorm, normalOffsetMm, findingsRu, needsHighResSlicer}), edentulousZonesRu (string[]), clinicalSummaryRu (calm clinical Russian, zero technical/model jargon).",
		"2) Always include viewId (exact frame ID where coordinates were measured), bboxNorm as [x1, y1, x2, y2] in 0..1000 around the tooth or lesion, and normalOffsetMm (+buccal / -lingual mm, 0 if centered or uncertain).",
		"3) If an arch or zone is edentulous (no crowns/roots visible), DO NOT hallucinate teeth there — mark missing or put zone in edentulousZonesRu.",
		"4) Set needsHighResSlicer=true only on teeth/sites needing orthogonal 1-2mm cross-sections (bone defects, implants, root lesions).",
	].join("\n");
}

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
						const pickedPayload =
							jsonObj && typeof jsonObj === "object"
								? {
										...("detectedTeeth" in jsonObj ? { detectedTeeth: jsonObj.detectedTeeth } : {}),
										...("edentulousZonesRu" in jsonObj ? { edentulousZonesRu: jsonObj.edentulousZonesRu } : {}),
										...("clinicalSummaryRu" in jsonObj ? { clinicalSummaryRu: jsonObj.clinicalSummaryRu } : {}),
								  }
								: jsonObj;
						const validated = vlmOpgPayloadSchema.safeParse(pickedPayload);
						if (validated.success) {
							const sanitizedTeeth = validated.data.detectedTeeth.map((t) => ({
								...t,
								findingsRu: t.findingsRu.map((s) => sanitizeVisionClinicalText(s)),
							}));
							parsedOutput = {
								detectedTeeth: projectOpgFindingsToWorld3D(
									sanitizedTeeth,
									parsed,
									deps?.huSampler,
								),
								edentulousZonesRu: validated.data.edentulousZonesRu.map((s) =>
									sanitizeVisionClinicalText(s),
								),
								clinicalSummaryRu: sanitizeVisionClinicalText(validated.data.clinicalSummaryRu),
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
				},
				confidenceScore: degradedFallback ? "0.550" : "0.860",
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
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	});
}
