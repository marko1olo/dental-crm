import {
	cbctEndoCriticRequestSchema,
	cbctMultiImplantCriticRequestSchema,
	cbctSinusGbrCriticRequestSchema,
	V3_3D_ADVISORY_DISCLAIMER_RU,
	type CbctEndoCriticRequestInput,
	type CbctMultiImplantCriticRequestInput,
	type CbctSinusGbrCriticRequestInput,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { imagingStudies, radiologyAiFindings } from "../../db/schema.js";
import { resolveSealedAiGatewaySlotChain } from "../../ai/modelManifestV2.js";
import {
	assertAiPrivacyAllowsOutbound,
	prepareAiOutboundGuard,
	recordAiUsage,
	resolveClinicAiPrivacyPolicy,
	type AiPrivacyMode,
} from "../../ai/privacy/index.js";
import {
	buildVisionCascadeSlotsFromChain,
	extractJson,
	runCascade,
} from "../../ai/vision/visionCascadeClient.js";
import { sanitizeVisionClinicalText } from "../../ai/vision/visionTypes.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { Radiology3dDomainError } from "./radiology3dErrors.js";

const logger = createApiLogger("radiology3dCriticService");

export interface Radiology3dExternalCallInput {
	readonly kind: "cbct_endo" | "cbct_sinus_gbr" | "cbct_multi_implant";
	readonly prompt: string;
	readonly imageBase64: string;
	readonly privacyMode: AiPrivacyMode;
	readonly organizationId: string;
}

export interface Radiology3dExternalCallResult {
	readonly rawJsonText: string;
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export interface Radiology3dCriticDeps {
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly externalVisionCall?:
		| ((input: Radiology3dExternalCallInput) => Promise<Radiology3dExternalCallResult>)
		| undefined;
	readonly bypassOutboundGateForDi?: boolean | undefined;
	readonly cascadeRunner?: typeof runCascade | undefined;
	readonly prepareGuardFn?: typeof prepareAiOutboundGuard | undefined;
	readonly recordUsageFn?: typeof recordAiUsage | undefined;
}

const v33dCriticVerdictSchema = z.object({
	overallStatus: z.enum(["clear", "attention", "caution"]),
	summaryRu: z.string().min(4).max(1000),
	observations: z
		.array(
			z.object({
				regionLabel: z.string().min(1).max(80),
				severity: z.enum(["info", "attention", "caution"]),
				findingRu: z.string().min(2).max(400),
				confidencePct: z.number().int().min(10).max(100),
			}),
		)
		.max(12)
		.default([]),
	nextChecksRu: z.array(z.string().max(300)).max(8).default([]),
	uncertainQuestionsRu: z.array(z.string().max(300)).max(6).default([]),
});

export type V33dCriticVerdict = z.infer<typeof v33dCriticVerdictSchema>;

async function verifyStudyForCritic(
	organizationId: string,
	studyId: string,
): Promise<string | null> {
	return withTenantReadCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select({ id: imagingStudies.id, patientId: imagingStudies.patientId })
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.id, studyId),
					eq(imagingStudies.organizationId, organizationId),
				),
			)
			.limit(1);
		if (!row) {
			throw new Radiology3dDomainError(
				404,
				"ImagingStudyNotFound",
				"КЛКТ-исследование не найдено в текущей клинике.",
			);
		}
		return row.patientId ?? null;
	});
}

async function executeVlmWithPrivacyAndFallback(params: {
	readonly organizationId: string;
	readonly userId: string;
	readonly feature: string;
	readonly kind: "cbct_endo" | "cbct_sinus_gbr" | "cbct_multi_implant";
	readonly prompt: string;
	readonly imageBase64: string;
	readonly imageMimeType: "image/png" | "image/jpeg";
	readonly fallbackVerdict: V33dCriticVerdict;
	readonly deps?: Radiology3dCriticDeps | undefined;
}): Promise<{
	readonly verdict: V33dCriticVerdict;
	readonly privacyMode: AiPrivacyMode;
	readonly degradedFallback: boolean;
	readonly degradedReasonRu: string | null;
	readonly modelName: string;
}> {
	const policy = await resolveClinicAiPrivacyPolicy(
		params.organizationId,
		params.deps?.privacyModeOverride,
	);
	let verdict = params.fallbackVerdict;
	let degradedFallback = false;
	let degradedReasonRu: string | null = null;
	let modelName = "deterministic_3d_geometry";

	if (policy.privacyMode === "disabled") {
		degradedFallback = true;
		degradedReasonRu =
			"Режим ассистента отключён настройками приватности клиники — показан геометрический разбор.";
	} else {
		const slotChain = resolveSealedAiGatewaySlotChain({
			slot: "clinical_vision",
			privacyMode: policy.privacyMode,
			routingMode: policy.routingMode,
		});
		const primaryModel = slotChain.models[0] ?? "";
		if (!primaryModel && !params.deps?.externalVisionCall) {
			degradedFallback = true;
			degradedReasonRu =
				"Активная модель разбора снимков не задана в серверном реестре — показан геометрический разбор.";
		} else {
			const prepareGuardFn = params.deps?.prepareGuardFn ?? prepareAiOutboundGuard;
			const recordUsageFn = params.deps?.recordUsageFn ?? recordAiUsage;
			const guard = await prepareGuardFn({
				organizationId: params.organizationId,
				userId: params.userId,
				provider: slotChain.provider || "manifest_unset",
				model: primaryModel || "external_di",
				...(slotChain.baseUrl !== undefined
					? { baseUrl: slotChain.baseUrl }
					: {}),
				feature: params.feature,
				...(params.deps?.privacyModeOverride !== undefined
					? { privacyModeOverride: params.deps.privacyModeOverride }
					: {}),
				estimatedRequestedTokens: 1600,
			});
			const effectiveMode = guard.policy.privacyMode;
			const hasLocal =
				Boolean(process.env.OLLAMA_BASE_URL?.trim()) ||
				Boolean(process.env.DENTE_RF_AI_GATEWAY_URL?.trim());
			let usageRecordedCount = 0;
			let reservationReleased = false;
			const releaseGuardReservationOnce = async (): Promise<void> => {
				if (reservationReleased || !guard.quota.reservationId) return;
				reservationReleased = true;
				await guard.releaseReservation();
			};

			try {
				if (
					effectiveMode === "rf_only" &&
					!hasLocal &&
					!params.deps?.externalVisionCall
				) {
					await releaseGuardReservationOnce();
					degradedFallback = true;
					degradedReasonRu =
						"Локальный контур приватности без локальной модели — показан геометрический разбор.";
				} else {
					try {
						let rawText = "";
						if (params.deps?.externalVisionCall) {
							if (!params.deps.bypassOutboundGateForDi) {
								assertAiPrivacyAllowsOutbound(effectiveMode, slotChain.provider, slotChain.baseUrl);
							}
							const out = await params.deps.externalVisionCall({
								kind: params.kind,
								prompt: params.prompt,
								imageBase64: params.imageBase64,
								privacyMode: effectiveMode,
								organizationId: params.organizationId,
							});
							rawText = out.rawJsonText;
							modelName = out.model;
							usageRecordedCount += 1;
							await recordUsageFn({
								organizationId: params.organizationId,
								userId: params.userId,
								provider: out.provider,
								model: out.model,
								feature: params.feature,
								privacyMode: effectiveMode,
								isByok: guard.isByok,
								promptTokens: out.promptTokens,
								completionTokens: out.completionTokens,
								costBucket: "vision_critic",
								isLocal: out.isLocal,
								...(guard.quota.reservationId
									? { reservationId: guard.quota.reservationId }
									: {}),
							});
						} else {
							assertAiPrivacyAllowsOutbound(effectiveMode, slotChain.provider, slotChain.baseUrl);
							const dataUrl = params.imageBase64.startsWith("data:")
								? params.imageBase64
								: `data:${params.imageMimeType};base64,${params.imageBase64}`;
							const cascadeSlots = buildVisionCascadeSlotsFromChain({
								chain: slotChain,
								privacyMode: effectiveMode,
								imageCount: 1,
							});
							if (cascadeSlots.length === 0) {
								throw new Error("V3_3D_CRITIC_SLOTS_EMPTY");
							}
							const instrumentedSlots = cascadeSlots.map((slot) => ({
								...slot,
								prepareGuardFn: (gInput: Parameters<typeof prepareAiOutboundGuard>[0]) =>
									prepareGuardFn({
										...gInput,
										organizationId: params.organizationId,
										userId: params.userId,
									}),
								recordUsageFn: async (usageInput: Parameters<typeof recordAiUsage>[0]) => {
									const isFirstUsage = usageRecordedCount === 0;
									usageRecordedCount += 1;
									await recordUsageFn({
										...usageInput,
										organizationId: params.organizationId,
										userId: params.userId,
										feature: params.feature,
										costBucket: "vision_critic",
										...(isFirstUsage && guard.quota.reservationId
											? { reservationId: guard.quota.reservationId }
											: {}),
									});
								},
							}));
							const cascadeRunner = params.deps?.cascadeRunner ?? runCascade;
							const cascadeOut = await cascadeRunner(
								instrumentedSlots,
								params.prompt,
								dataUrl,
								undefined,
								20,
							);
							if (!cascadeOut) {
								throw new Error("V3_3D_CRITIC_EMPTY");
							}
							const chosenSlot = instrumentedSlots[cascadeOut.slotIdx];
							rawText = cascadeOut.text;
							modelName = chosenSlot?.model ?? primaryModel;
						}
						const jsonObj = extractJson(rawText);
						const parsedVerdict = v33dCriticVerdictSchema.safeParse(jsonObj);
						if (parsedVerdict.success) {
							verdict = {
								overallStatus: parsedVerdict.data.overallStatus,
								summaryRu: sanitizeVisionClinicalText(parsedVerdict.data.summaryRu),
								observations: parsedVerdict.data.observations.map((o) => ({
									regionLabel: sanitizeVisionClinicalText(o.regionLabel),
									severity: o.severity,
									findingRu: sanitizeVisionClinicalText(o.findingRu),
									confidencePct: o.confidencePct,
								})),
								nextChecksRu: parsedVerdict.data.nextChecksRu.map((s) =>
									sanitizeVisionClinicalText(s),
								),
								uncertainQuestionsRu: parsedVerdict.data.uncertainQuestionsRu.map(
									(s) => sanitizeVisionClinicalText(s),
								),
							};
						} else {
							degradedFallback = true;
							degradedReasonRu =
								"Ответ модели не прошёл проверку структуры — показан геометрический разбор.";
						}
					} catch (err: unknown) {
						logger.warn(
							{
								err: safeLogError(err),
								organizationId: params.organizationId,
								feature: params.feature,
								kind: params.kind,
							},
							"3D radiology VLM critic failed; falling back to geometric analysis",
						);
						degradedFallback = true;
						degradedReasonRu =
							"Внешний сервис анализа временно недоступен — показан геометрический разбор.";
					}
				}
			} finally {
				if (usageRecordedCount === 0) {
					await releaseGuardReservationOnce();
				}
			}
		}
	}

	return {
		verdict,
		privacyMode: policy.privacyMode,
		degradedFallback,
		degradedReasonRu,
		modelName,
	};
}

export async function runEndoCbctCritic(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: CbctEndoCriticRequestInput;
	},
	deps?: Radiology3dCriticDeps,
) {
	const req = cbctEndoCriticRequestSchema.parse(input.request);
	const patientId = await verifyStudyForCritic(
		input.organizationId,
		req.imagingStudyId,
	);

	const fallback: V33dCriticVerdict = {
		overallStatus: req.beamHardeningFlag ? "attention" : "clear",
		summaryRu: req.beamHardeningFlag
			? `Разбор зуба ${req.toothFdi} (${req.rootLabel}): выявлены артефакты плотного материала в канале. Оцените аксиальные срезы по ходу корня на наличие пропущенных каналов и вертикальных линий.`
			: `Разбор зуба ${req.toothFdi} (${req.rootLabel}): подготовлено ${req.axialSliceOffsetsMm.length || 6} аксиальных и продольных срезов. Проверьте бифуркацию, форму канала и периапикальную область.`,
		observations: [
			{
				regionLabel: `Корень ${req.rootLabel}`,
				severity: req.beamHardeningFlag ? "attention" : "info",
				findingRu: req.beamHardeningFlag
					? "Высокоплотный пломбировочный материал или штифт даёт лучевые артефакты — сопоставьте несколько срезов."
					: "Продольные и аксиальные проекции построены строго вдоль оси корня.",
				confidencePct: 82,
			},
		],
		nextChecksRu: [
			"Пролистайте аксиальные срезы E3–E8 от устья к апексу для исключения второго мезио-щёчного канала.",
		],
		uncertainQuestionsRu: req.beamHardeningFlag
			? ["Имеются ли жалобы на перкуссию или свищевой ход в области исследуемого корня?"]
			: [],
	};

	const prompt = [
		"You are an endodontic CBCT navigation reviewer inspecting an anonymized multi-panel root collage (E1 buccolingual long axis, E2 mesiodistal long axis, E3..E8 axial root slices).",
		`Tooth FDI: ${req.toothFdi}, Root: ${req.rootLabel}, ROI: ${req.roiSizeMm}mm, beamHardeningArtifactFlag=${req.beamHardeningFlag}.`,
		"Never make a definitive diagnosis (advisory support only). Check missed canals (MB2/radix), apical radiolucency, furcation defect, root crack artifacts, sinus floor continuity.",
		"Respond ONLY with JSON matching { overallStatus: 'clear'|'attention'|'caution', summaryRu, observations: [{regionLabel, severity, findingRu, confidencePct}], nextChecksRu, uncertainQuestionsRu } in clean Russian clinical language without dev jargon.",
	].join("\n");

	const exec = await executeVlmWithPrivacyAndFallback({
		organizationId: input.organizationId,
		userId: input.doctorId,
		feature: "cbct_endo_critic",
		kind: "cbct_endo",
		prompt,
		imageBase64: req.collageImageBase64,
		imageMimeType: req.collageMimeType,
		fallbackVerdict: fallback,
		deps,
	});

	const findingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [inserted] = await tx
			.insert(radiologyAiFindings)
			.values({
				organizationId: input.organizationId,
				imagingStudyId: req.imagingStudyId,
				patientId,
				source:
					exec.privacyMode === "rf_only" ? "vlm_local_ollama" : "vlm_cloud",
				criticModality: "cbct_endo",
				modelVersion: exec.modelName,
				confidenceScore: "0.850",
				reviewedBy: input.doctorId,
				findingsJson: {
					criticDomain: "cbct_endo",
					doctorId: input.doctorId,
					targetToothFdi: req.toothFdi,
					rootLabel: req.rootLabel,
					privacyMode: exec.privacyMode,
					beamHardeningFlag: req.beamHardeningFlag,
					degradedFallback: exec.degradedFallback,
					clinicalSummary: exec.verdict.summaryRu,
					warnings: exec.verdict.observations
						.filter((o) => o.severity !== "info")
						.map((o) => o.findingRu),
					disclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
					verdict: exec.verdict,
				},
			})
			.returning({ id: radiologyAiFindings.id });
		return inserted?.id ?? null;
	});

	return {
		findingId,
		studyId: req.imagingStudyId,
		privacyMode: exec.privacyMode,
		degradedFallback: exec.degradedFallback,
		degradedReasonRu: exec.degradedReasonRu,
		isAdvisoryOnly: true as const,
		advisoryDisclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
		verdict: exec.verdict,
	};
}

export async function runSinusGbrCritic(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: CbctSinusGbrCriticRequestInput;
	},
	deps?: Radiology3dCriticDeps,
) {
	const req = cbctSinusGbrCriticRequestSchema.parse(input.request);
	const patientId = await verifyStudyForCritic(
		input.organizationId,
		req.imagingStudyId,
	);

	const needsCaution =
		req.psaArteryDetected ||
		req.septaDetected ||
		(req.schneiderianMembraneMm ?? 0) > 5;
	const fallback: V33dCriticVerdict = {
		overallStatus: needsCaution ? "caution" : "clear",
		summaryRu: `Расчёт пазухи (${req.side}): остаточная кость ${req.residualBoneHeightMm.toFixed(1)} мм, подъём ${req.plannedLiftHeightMm.toFixed(1)} мм, объём графта ${req.estimatedGraftVolumeCm3.toFixed(2)} см³.`,
		observations: [
			...(req.septaDetected
				? [
						{
							regionLabel: "Дно пазухи",
							severity: "attention" as const,
							findingRu:
								"Обнаружена костная перегородка Андервуда — учтите разделение мембраны при формировании окна.",
							confidencePct: 86,
						},
					]
				: []),
			...(req.psaArteryDetected
				? [
						{
							regionLabel: "Латеральная стенка",
							severity: "caution" as const,
							findingRu:
								"В латеральной стенке пазухи прослеживается сосудистый канал — запланируйте безопасный контур остеотомии.",
							confidencePct: 84,
						},
					]
				: []),
		],
		nextChecksRu: [
			"Проверьте проходимость соустья и толщину слизистой пазухи перед планированием латерального окна.",
		],
		uncertainQuestionsRu: [],
	};

	const prompt = [
		"You are an oral maxillofacial CBCT reviewer inspecting an anonymized Sinus/GBR collage (sagittal, coronal, axial floor slices).",
		`Side: ${req.side}, Procedure: ${req.procedureType}, Residual bone: ${req.residualBoneHeightMm}mm, Planned lift: ${req.plannedLiftHeightMm}mm, Estimated volume: ${req.estimatedGraftVolumeCm3}cm3, Septa=${req.septaDetected}, PSA=${req.psaArteryDetected}.`,
		"Advisory geometric verification only. Respond ONLY with JSON { overallStatus, summaryRu, observations, nextChecksRu, uncertainQuestionsRu } in clean Russian.",
	].join("\n");

	const exec = await executeVlmWithPrivacyAndFallback({
		organizationId: input.organizationId,
		userId: input.doctorId,
		feature: "cbct_sinus_gbr_critic",
		kind: "cbct_sinus_gbr",
		prompt,
		imageBase64: req.collageImageBase64,
		imageMimeType: req.collageMimeType,
		fallbackVerdict: fallback,
		deps,
	});

	const findingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [inserted] = await tx
			.insert(radiologyAiFindings)
			.values({
				organizationId: input.organizationId,
				imagingStudyId: req.imagingStudyId,
				patientId,
				source:
					exec.privacyMode === "rf_only" ? "vlm_local_ollama" : "vlm_cloud",
				criticModality: "cbct_sinus_gbr",
				modelVersion: exec.modelName,
				confidenceScore: "0.850",
				reviewedBy: input.doctorId,
				findingsJson: {
					criticDomain: "cbct_sinus_gbr",
					doctorId: input.doctorId,
					side: req.side,
					procedureType: req.procedureType,
					privacyMode: exec.privacyMode,
					degradedFallback: exec.degradedFallback,
					clinicalSummary: exec.verdict.summaryRu,
					warnings: exec.verdict.observations
						.filter((o) => o.severity !== "info")
						.map((o) => o.findingRu),
					disclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
					verdict: exec.verdict,
				},
			})
			.returning({ id: radiologyAiFindings.id });
		return inserted?.id ?? null;
	});

	return {
		findingId,
		studyId: req.imagingStudyId,
		privacyMode: exec.privacyMode,
		degradedFallback: exec.degradedFallback,
		degradedReasonRu: exec.degradedReasonRu,
		isAdvisoryOnly: true as const,
		advisoryDisclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
		verdict: exec.verdict,
	};
}

export async function runMultiImplantCritic(
	input: {
		readonly organizationId: string;
		readonly doctorId: string;
		readonly request: CbctMultiImplantCriticRequestInput;
	},
	deps?: Radiology3dCriticDeps,
) {
	const req = cbctMultiImplantCriticRequestSchema.parse(input.request);
	const patientId = await verifyStudyForCritic(
		input.organizationId,
		req.imagingStudyId,
	);

	const fallback: V33dCriticVerdict = {
		overallStatus: req.hasCollisionRisk
			? "caution"
			: req.maxDivergenceDeg > 20
				? "attention"
				: "clear",
		summaryRu: `Проверка комплексного плана (${req.protocolType}, ${req.implantCount} опоры): AP-Spread ${req.apSpreadMm.toFixed(1)} мм, макс. консоль ${req.maxCantileverMm.toFixed(1)} мм, макс. угол ${req.maxDivergenceDeg.toFixed(1)}°.`,
		observations: [
			...(req.hasCollisionRisk
				? [
						{
							regionLabel: "Межимплантатные зазоры",
							severity: "caution" as const,
							findingRu:
								"Обнаружено критическое сближение имплантатов или направляющих втулок — скорректируйте позиции.",
							confidencePct: 92,
						},
					]
				: []),
		],
		nextChecksRu: [
			"Подтвердите достаточность высоты коронального прикрепления угловых мультиюнитов и зазор под втулки шаблона.",
		],
		uncertainQuestionsRu: [],
	};

	const prompt = [
		"You are an implant prosthodontics CBCT reviewer inspecting an anonymized M1..M8 multi-implant collage (occlusal arch overview + cross-sections per fixture).",
		`Protocol: ${req.protocolType}, Jaw: ${req.jaw}, Implants: ${req.implantCount}, AP-Spread: ${req.apSpreadMm}mm, Max cantilever: ${req.maxCantileverMm}mm, Max divergence: ${req.maxDivergenceDeg} deg, CollisionRisk=${req.hasCollisionRisk}.`,
		"Advisory geometric verification only. Respond ONLY with JSON { overallStatus, summaryRu, observations, nextChecksRu, uncertainQuestionsRu } in clean Russian.",
	].join("\n");

	const exec = await executeVlmWithPrivacyAndFallback({
		organizationId: input.organizationId,
		userId: input.doctorId,
		feature: "cbct_multi_implant_critic",
		kind: "cbct_multi_implant",
		prompt,
		imageBase64: req.collageImageBase64,
		imageMimeType: req.collageMimeType,
		fallbackVerdict: fallback,
		deps,
	});

	const findingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [inserted] = await tx
			.insert(radiologyAiFindings)
			.values({
				organizationId: input.organizationId,
				imagingStudyId: req.imagingStudyId,
				patientId,
				source: "cbct_implant_critic",
				criticModality: "cbct_implant",
				modelVersion: exec.modelName,
				confidenceScore: "0.850",
				reviewedBy: input.doctorId,
				findingsJson: {
					criticDomain: "cbct_multi_implant",
					doctorId: input.doctorId,
					multiImplantPlanId: req.multiImplantPlanId ?? null,
					protocolType: req.protocolType,
					privacyMode: exec.privacyMode,
					degradedFallback: exec.degradedFallback,
					clinicalSummary: exec.verdict.summaryRu,
					warnings: exec.verdict.observations
						.filter((o) => o.severity !== "info")
						.map((o) => o.findingRu),
					disclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
					verdict: exec.verdict,
				},
			})
			.returning({ id: radiologyAiFindings.id });
		return inserted?.id ?? null;
	});

	return {
		findingId,
		studyId: req.imagingStudyId,
		privacyMode: exec.privacyMode,
		degradedFallback: exec.degradedFallback,
		degradedReasonRu: exec.degradedReasonRu,
		isAdvisoryOnly: true as const,
		advisoryDisclaimer: V3_3D_ADVISORY_DISCLAIMER_RU,
		verdict: exec.verdict,
	};
}
