import {
	cephAttentionRegionSchema,
	cephCriticAdvisorySchema,
	computeSnSuperpositionTransform,
	sanitizeCephAdvisoryNote,
	type CephCollageCriticRequest,
	type CephCriticAdvisory,
	type CephLandmarkCoord,
	type SaveCephAnalysisInput,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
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
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { cephAnalyses, patients, radiologyAiFindings } from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { AestheticPerioServiceError } from "./perioTimelineAndRecallService.js";

const logger = createApiLogger("cephAnalysisAndCriticService");

const MINE10_ADVISORY_NOTICE_RU =
	"Вспомогательная оценка качества разметки. Не является диагнозом и требует обязательной проверки лечащим врачом.";

function isCoordRecord(val: unknown): val is Record<string, CephLandmarkCoord> {
	if (typeof val !== "object" || val === null || Array.isArray(val)) return false;
	for (const entry of Object.values(val)) {
		if (
			typeof entry !== "object" ||
			entry === null ||
			typeof Reflect.get(entry, "xRatio") !== "number" ||
			typeof Reflect.get(entry, "yRatio") !== "number"
		) {
			return false;
		}
	}
	return true;
}

export async function listPatientCephAnalyses(
	tx: TenantDb,
	organizationId: string,
	patientId: string,
) {
	const [pat] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
		.limit(1);
	if (!pat) {
		throw new AestheticPerioServiceError(
			404,
			"PatientNotFound",
			"Пациент не найден.",
		);
	}

	return tx
		.select()
		.from(cephAnalyses)
		.where(
			and(
				eq(cephAnalyses.organizationId, organizationId),
				eq(cephAnalyses.patientId, patientId),
			),
		)
		.orderBy(desc(cephAnalyses.createdAt))
		.limit(20);
}

export async function saveCephAnalysis(
	tx: TenantDb,
	organizationId: string,
	userId: string | null,
	input: SaveCephAnalysisInput,
) {
	const [pat] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(
			and(
				eq(patients.id, input.patientId),
				eq(patients.organizationId, organizationId),
			),
		)
		.limit(1);
	if (!pat) {
		throw new AestheticPerioServiceError(
			404,
			"PatientNotFound",
			"Пациент не найден.",
		);
	}

	let superposition: ReturnType<typeof computeSnSuperpositionTransform> | null = null;
	if (input.superpositionBaselineId) {
		const [baseline] = await tx
			.select()
			.from(cephAnalyses)
			.where(
				and(
					eq(cephAnalyses.id, input.superpositionBaselineId),
					eq(cephAnalyses.organizationId, organizationId),
					eq(cephAnalyses.patientId, input.patientId),
				),
			)
			.limit(1);
		if (baseline && isCoordRecord(baseline.landmarksJson)) {
			const baseScale = baseline.rulerMmPerPx
				? Number.parseFloat(baseline.rulerMmPerPx)
				: null;
			superposition = computeSnSuperpositionTransform(
				baseline.landmarksJson,
				input.landmarksJson,
				1000,
				1000,
				baseScale,
				input.rulerMmPerPx ?? null,
			);
		}
	}

	const now = new Date();
	const values = {
		visitId: input.visitId ?? null,
		studyId: input.studyId ?? null,
		method: input.method,
		stage: input.stage,
		rulerMmPerPx:
			input.rulerMmPerPx !== undefined && input.rulerMmPerPx !== null
				? input.rulerMmPerPx.toFixed(6)
				: null,
		landmarksJson: input.landmarksJson,
		measurementsJson: {
			...input.measurementsJson,
			...(superposition ? { snSuperposition: superposition } : {}),
		},
		superpositionBaselineId: input.superpositionBaselineId ?? null,
		notes: input.notes ?? null,
		...(input.verifyNow
			? { doctorVerifiedAt: now, doctorVerifiedBy: userId }
			: {}),
		updatedAt: now,
	};

	if (input.id) {
		const [updated] = await tx
			.update(cephAnalyses)
			.set(values)
			.where(
				and(
					eq(cephAnalyses.id, input.id),
					eq(cephAnalyses.organizationId, organizationId),
					eq(cephAnalyses.patientId, input.patientId),
				),
			)
			.returning();
		if (!updated) {
			throw new AestheticPerioServiceError(
				404,
				"CephAnalysisNotFound",
				"Цефалометрический анализ не найден в карте этого пациента.",
			);
		}
		return { analysis: updated, superposition };
	}

	const [created] = await tx
		.insert(cephAnalyses)
		.values({
			organizationId,
			patientId: input.patientId,
			createdBy: userId,
			...values,
		})
		.returning();
	if (!created) {
		throw new AestheticPerioServiceError(
			500,
			"CephSaveFailed",
			"Не удалось сохранить цефалометрический анализ.",
		);
	}
	return { analysis: created, superposition };
}

function buildDeterministicAdvisoryCritic(
	req: CephCollageCriticRequest,
): CephCriticAdvisory {
	const landmarks = req.landmarksJson;
	const requiredKeys: Array<{ key: string; labelRu: string }> = [
		{ key: "S", labelRu: "Турецкое седло (S)" },
		{ key: "N", labelRu: "Назион (N)" },
		{ key: "A", labelRu: "Точка A (Subspinale)" },
		{ key: "B", labelRu: "Точка B (Supramentale)" },
		{ key: "Pg", labelRu: "Погонион (Pg)" },
		{ key: "Me", labelRu: "Ментон (Me)" },
		{ key: "Go", labelRu: "Гонион (Go)" },
	];

	const attentionRegions: CephCriticAdvisory["attentionRegions"] = [];
	const qualityNotes: string[] = [];

	for (const item of requiredKeys) {
		if (!landmarks[item.key]) {
			attentionRegions.push({
				landmarkKey: item.key,
				regionLabelRu: item.labelRu,
				reasonRu: "Точка не расставлена — рекомендуется отметить вручную на коллаже.",
			});
		}
	}

	if (!req.rulerMmPerPx) {
		qualityNotes.push(
			"Калибровка по линейке не задана: линейные параметры (Wits, длина челюстей) требуют масштаба в мм.",
		);
	} else {
		qualityNotes.push(
			`Калибровка линейки подтверждена (${req.rulerMmPerPx.toFixed(4)} мм/пикс).`,
		);
	}

	if (attentionRegions.length === 0) {
		qualityNotes.push("Ключевые ориентиры для базового анализа присутствуют.");
	} else {
		qualityNotes.push(
			`Необходимо уточнить положение ${attentionRegions.length} ориентир(ов) перед врачебной фиксацией расчёта.`,
		);
	}

	const summary =
		attentionRegions.length === 0
			? `Разметка по методу ${req.method.toUpperCase()} полная. Перепроверьте положение передних резцов и контур мягких тканей по ТРГ.`
			: `Черновик разметки ${req.method.toUpperCase()} требует доразметки ${attentionRegions.map((r) => r.landmarkKey).join(", ")}.`;

	return {
		landmarkQualityNotes: qualityNotes.map(sanitizeCephAdvisoryNote),
		attentionRegions,
		measurementSummaryDraftRu: sanitizeCephAdvisoryNote(summary),
		requiresDoctorVerification: true,
		advisoryOnlyNoticeRu: MINE10_ADVISORY_NOTICE_RU,
	};
}

export interface CephExternalCriticFn {
	(params: {
		prompt: string;
		imageBase64?: string | undefined;
		privacyMode: AiPrivacyMode;
	}): Promise<{ rawText: string; model: string; provider: string }>;
}

/**
 * Runs 3-phase strict MINE-10 advisory Collage Critic:
 * Phase 1 (short READ ONLY TX): tenant verification & privacy policy lookup.
 * Phase 2 (no PG TX held): VLM collage evaluation or local deterministic fallback.
 * Phase 3 (short READ WRITE TX): persist advisory finding into radiology_ai_findings
 * (`critic_modality = 'ceph_lateral_v1'`) and link it to `ceph_analyses`.
 */
export async function runCephCollageCritic(params: {
	organizationId: string;
	patientId: string;
	userId: string | null;
	request: CephCollageCriticRequest;
	externalCall?: CephExternalCriticFn | undefined;
	privacyModeOverride?: AiPrivacyMode | undefined;
	cascadeRunner?: typeof runCascade | undefined;
	prepareGuardFn?: typeof prepareAiOutboundGuard | undefined;
	recordUsageFn?: typeof recordAiUsage | undefined;
}) {
	const { organizationId, patientId, userId, request } = params;
	const prepareGuardFn = params.prepareGuardFn ?? prepareAiOutboundGuard;
	const recordUsageFn = params.recordUsageFn ?? recordAiUsage;

	// Phase 1: Short READ ONLY PG transaction
	const policy = await withTenantReadCtx(organizationId, async (tx) => {
		const [pat] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, organizationId)))
			.limit(1);
		if (!pat) {
			throw new AestheticPerioServiceError(
				404,
				"PatientNotFound",
				"Пациент не найден.",
			);
		}
		return resolveClinicAiPrivacyPolicy(organizationId, params.privacyModeOverride);
	});

	// Phase 2: External VLM I/O strictly OUTSIDE PG transaction
	const slotChain = resolveSealedAiGatewaySlotChain({
		slot: "flagship_vision_critic",
		privacyMode: policy.privacyMode,
		routingMode: policy.routingMode,
	});
	const primaryModel = slotChain.models[0] ?? "";

	const guard = await prepareGuardFn({
		organizationId,
		userId: userId ?? undefined,
		provider: slotChain.provider || "manifest_unset",
		model: primaryModel || "deterministic_ceph_guard",
		...(slotChain.baseUrl !== undefined ? { baseUrl: slotChain.baseUrl } : {}),
		feature: "vision_ceph_critic",
		...(params.privacyModeOverride !== undefined
			? { privacyModeOverride: params.privacyModeOverride }
			: {}),
		estimatedRequestedTokens: 900,
	});

	const effectivePrivacyMode = guard.policy.privacyMode;
	const hasLocalOllama = Boolean(process.env.OLLAMA_BASE_URL?.trim());
	const hasRfGateway = Boolean(process.env.DENTE_RF_AI_GATEWAY_URL?.trim());

	let advisory = buildDeterministicAdvisoryCritic(request);
	let usedModel = primaryModel || "deterministic_ceph_guard";
	let usedSource: "vlm_cloud" | "vlm_local_ollama" | "local_onnx" = "local_onnx";
	let usageRecordedCount = 0;
	let reservationReleased = false;
	const releaseGuardReservationOnce = async (): Promise<void> => {
		if (reservationReleased || !guard.quota.reservationId) return;
		reservationReleased = true;
		await guard.releaseReservation();
	};
	let externalCallSucceeded = false;

	const prompt = [
		"Ты — вспомогательный критик качества расстановки точек на боковой ТРГ (STRICTLY ADVISORY, БЕЗ ПОСТАНОВКИ ДИАГНОЗОВ И НАЗНАЧЕНИЙ).",
		`Метод: ${request.method}. Расставленные точки (0..1): ${JSON.stringify(request.landmarksJson)}.`,
		"Верни строгий JSON: { landmarkQualityNotes: string[], attentionRegions: [{ landmarkKey, regionLabelRu, reasonRu }], measurementSummaryDraftRu: string }.",
	].join("\n");

	try {
		if (
			(params.externalCall || (request.collageImageBase64 && primaryModel)) &&
			(effectivePrivacyMode !== "rf_only" || hasLocalOllama || hasRfGateway || Boolean(params.externalCall))
		) {
			try {
				let rawText = "";
				if (params.externalCall) {
					const out = await params.externalCall({
						prompt,
						imageBase64: request.collageImageBase64,
						privacyMode: effectivePrivacyMode,
					});
					rawText = out.rawText;
					usedModel = out.model;
					usedSource = out.provider === "ollama" ? "vlm_local_ollama" : "vlm_cloud";
					externalCallSucceeded = true;
				} else if (request.collageImageBase64) {
					assertAiPrivacyAllowsOutbound(
						effectivePrivacyMode,
						slotChain.provider,
						slotChain.baseUrl,
					);
					const dataUrl = request.collageImageBase64.startsWith("data:")
						? request.collageImageBase64
						: `data:image/png;base64,${request.collageImageBase64}`;
					const cascadeSlots = buildVisionCascadeSlotsFromChain({
						chain: slotChain,
						privacyMode: effectivePrivacyMode,
						imageCount: 1,
					});
					if (cascadeSlots.length === 0) {
						throw new Error("CEPH_VISION_CASCADE_EMPTY");
					}
					const instrumentedSlots = cascadeSlots.map((slot) => ({
						...slot,
						prepareGuardFn: (gInput: Parameters<typeof prepareAiOutboundGuard>[0]) =>
							prepareGuardFn({
								...gInput,
								organizationId,
								userId: userId ?? undefined,
							}),
						recordUsageFn: async (usageInput: Parameters<typeof recordAiUsage>[0]) => {
							const isFirstUsage = usageRecordedCount === 0;
							usageRecordedCount += 1;
							await recordUsageFn({
								...usageInput,
								organizationId,
								userId: userId ?? undefined,
								feature: "vision_ceph_critic",
								costBucket: "vision_critic",
								...(isFirstUsage && guard.quota.reservationId
									? { reservationId: guard.quota.reservationId }
									: {}),
							});
						},
					}));
					const cascadeRunner = params.cascadeRunner ?? runCascade;
					const cascadeOut = await cascadeRunner(
						instrumentedSlots,
						prompt,
						dataUrl,
						undefined,
						20,
					);
					if (cascadeOut) {
						const chosenSlot = instrumentedSlots[cascadeOut.slotIdx];
						rawText = cascadeOut.text;
						usedModel = chosenSlot?.model ?? usedModel;
						usedSource = "vlm_cloud";
					}
				}

				if (rawText) {
					const parsedJson = extractJson(rawText);
					const sanitizedCandidate = {
						landmarkQualityNotes: Array.isArray(parsedJson.landmarkQualityNotes)
							? parsedJson.landmarkQualityNotes
									.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
									.map(sanitizeCephAdvisoryNote)
							: advisory.landmarkQualityNotes,
						attentionRegions: Array.isArray(parsedJson.attentionRegions)
							? parsedJson.attentionRegions.flatMap((rawRegion) => {
									const parsedRegion = cephAttentionRegionSchema.safeParse(rawRegion);
									if (!parsedRegion.success) return [];
									return [
										{
											landmarkKey: parsedRegion.data.landmarkKey,
											regionLabelRu: parsedRegion.data.regionLabelRu,
											reasonRu: sanitizeCephAdvisoryNote(parsedRegion.data.reasonRu),
										},
									];
								})
							: advisory.attentionRegions,
						measurementSummaryDraftRu:
							typeof parsedJson.measurementSummaryDraftRu === "string" &&
							parsedJson.measurementSummaryDraftRu.trim().length > 0
								? sanitizeCephAdvisoryNote(parsedJson.measurementSummaryDraftRu)
								: advisory.measurementSummaryDraftRu,
						requiresDoctorVerification: true as const,
						advisoryOnlyNoticeRu: MINE10_ADVISORY_NOTICE_RU,
					};
					const checked = cephCriticAdvisorySchema.safeParse(sanitizedCandidate);
					if (checked.success) {
						advisory = checked.data;
					}
				}
			} catch (err) {
				logger.warn(
					{ err: safeLogError(err), organizationId, patientId },
					"External vision check failed; falling back to local landmark validation",
				);
				advisory = {
					...advisory,
					landmarkQualityNotes: [
						...advisory.landmarkQualityNotes,
						"Внешняя оценка изображения недоступна; выполнена локальная проверка полноты ориентиров.",
					],
				};
			}
		}

		if (usageRecordedCount === 0) {
			if (!externalCallSucceeded) {
				await releaseGuardReservationOnce();
			} else {
				try {
					usageRecordedCount += 1;
					await recordUsageFn({
						organizationId,
						userId: userId ?? undefined,
						provider: slotChain.provider || "manifest_unset",
						model: usedModel,
						feature: "vision_ceph_critic",
						privacyMode: effectivePrivacyMode,
						isByok: guard.isByok,
						promptTokens: 350,
						completionTokens: 250,
						costBucket: "vision_critic",
						...(guard.quota.reservationId
							? { reservationId: guard.quota.reservationId }
							: {}),
					});
				} catch (usageErr) {
					logger.warn({ err: safeLogError(usageErr), organizationId }, "Failed to record CEPH AI usage");
				}
			}
		}

		// Phase 3: Short WRITE PG transaction
		const persisted = await withTenantWriteCtx(organizationId, async (tx) => {
			const [finding] = await tx
				.insert(radiologyAiFindings)
				.values({
					organizationId,
					patientId,
					imagingStudyId: request.studyId ?? null,
					findingsJson: advisory,
					confidenceScore: "0.850",
					source: usedSource,
					criticModality: "ceph_lateral_v1",
					modelVersion: usedModel,
				})
				.returning({ id: radiologyAiFindings.id });

			if (request.analysisId && finding) {
				await tx
					.update(cephAnalyses)
					.set({
						aiCriticFindingId: finding.id,
						advisoryNotesJson: advisory.attentionRegions,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(cephAnalyses.id, request.analysisId),
							eq(cephAnalyses.organizationId, organizationId),
							eq(cephAnalyses.patientId, patientId),
						),
					);
			}

			return { findingId: finding?.id ?? null };
		});

		return {
			findingId: persisted.findingId,
			criticModality: "ceph_lateral_v1" as const,
			advisory,
		};
	} finally {
		if (usageRecordedCount === 0) {
			await releaseGuardReservationOnce();
		}
	}
}
