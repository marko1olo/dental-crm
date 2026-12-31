import { and, eq } from "drizzle-orm";
import {
	DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
	cbctImplantCriticRequestSchema,
	implantCriticVerdictSchema,
	type CbctImplantCriticRequest,
	type CbctImplantCriticResponse,
	type ImplantCriticRiskLevel,
	type ImplantCriticVerdict,
} from "@dental/shared";
import { SAFETY_HALO_NERVE_CLEARANCE_MM } from "@dental/shared/radiology";
import {
	imagingStudies,
	radiologyAiFindings,
} from "../../db/schema/imaging.js";
import { patients } from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { createApiLogger } from "../../observability/logger.js";
import { createChatCompletion } from "../agentRouterClient.js";
import { resolveSealedAiGatewaySlotChain } from "../modelManifestV2.js";
import {
	AiPrivacyBlockedError,
	AiPrivacySession,
	AiQuotaExceededError,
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
} from "../vision/visionCascadeClient.js";
import { sanitizeVisionClinicalText } from "../vision/visionTypes.js";

const logger = createApiLogger("cbctImplantCriticService");
const CRITIC_TIMEOUT_MS = 18_000;
const CRITIC_BARE_ISO_DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const CRITIC_BARE_RU_DATE_RE = /\b\d{2}\.\d{2}\.\d{4}\b/g;
const CRITIC_BARE_PHONE_RE =
	/(?<![\dA-Za-z.,])(?:\+?\d[\s().-]*){10,14}\d(?![\dA-Za-zА-ЯЁа-яё])/g;
const CRITIC_LOCAL_PHONE_RE = /(?<![\d.,])\d{3}[\s-]\d{2}[\s-]\d{2}(?!\d)/g;

/**
 * CBCT numeric implant critic never needs patient identity, phones, or birth dates,
 * even when clinic-wide Copilot `maskPatientPhi` remains opt-in `false`.
 */
function scrubCriticClinicalQuestion(
	rawQuestion: string,
	privacyMode: AiPrivacyMode,
	knownPatientNames: readonly string[],
): string {
	const criticSession = new AiPrivacySession(privacyMode, true);
	if (knownPatientNames.length > 0) {
		criticSession.registerKnownNames(knownPatientNames);
	}
	return criticSession
		.sanitizeText(rawQuestion)
		.replace(CRITIC_BARE_ISO_DATE_RE, "[ДР]")
		.replace(CRITIC_BARE_RU_DATE_RE, "[ДР]")
		.replace(CRITIC_BARE_PHONE_RE, "[ТЕЛ]")
		.replace(CRITIC_LOCAL_PHONE_RE, "[ТЕЛ]");
}

export interface CbctCriticExternalCallInput {
	readonly prompt: string;
	readonly modality: CbctImplantCriticRequest["modality"];
	readonly sliceCollageBase64?: string | undefined;
	readonly sliceMimeType?: "image/png" | "image/jpeg" | "image/webp" | undefined;
	readonly privacyMode: AiPrivacyMode;
	readonly organizationId: string;
}

export interface CbctCriticExternalCallResult {
	readonly rawJsonText: string;
	readonly provider: string;
	readonly model: string;
	readonly promptTokens: number;
	readonly completionTokens: number;
	readonly isLocal: boolean;
}

export interface CbctImplantCriticDeps {
	readonly externalCriticCall?:
		| ((input: CbctCriticExternalCallInput) => Promise<CbctCriticExternalCallResult>)
		| undefined;
	readonly privacyModeOverride?: AiPrivacyMode | undefined;
	readonly bypassOutboundGateForDi?: boolean | undefined;
	readonly cascadeRunner?: typeof runCascade | undefined;
	readonly prepareGuardFn?: typeof prepareAiOutboundGuard | undefined;
	readonly recordUsageFn?: typeof recordAiUsage | undefined;
}

export class CriticStudyNotFoundError extends Error {
	readonly statusCode = 404;
	constructor(message: string) {
		super(message);
		this.name = "CriticStudyNotFoundError";
	}
}

export class CriticPatientMismatchError extends Error {
	readonly statusCode = 403;
	constructor(message: string) {
		super(message);
		this.name = "CriticPatientMismatchError";
	}
}

export function buildDeterministicGeometricVerdict(
	req: CbctImplantCriticRequest,
	confidenceScore = 0.68,
): ImplantCriticVerdict {
	const cautionPoints: string[] = [];
	let verdict: ImplantCriticRiskLevel = "safe_zone";

	const canalDist = req.measuredDistanceToCanalMm ?? null;
	const sinusDist = req.measuredSinusFloorMm ?? null;
	const buccal = req.measuredBuccalPlateMm ?? null;
	const lingual = req.measuredLingualPlateMm ?? null;

	if (canalDist !== null && canalDist < SAFETY_HALO_NERVE_CLEARANCE_MM) {
		verdict = "critical_proximity";
		cautionPoints.push(
			`Расстояние до нижнечелюстного канала составляет ${canalDist.toFixed(1)} мм (меньше безопасного отступа ${SAFETY_HALO_NERVE_CLEARANCE_MM.toFixed(1)} мм).`,
		);
	} else if (canalDist !== null && canalDist < 3.0) {
		if (verdict === "safe_zone") verdict = "caution";
		cautionPoints.push(
			`Умеренная близость к каналу: ${canalDist.toFixed(1)} мм — требуется контроль глубины препарирования.`,
		);
	}

	// Intentionally conservative advisory warning threshold (< 1.5 mm) for the
	// navigation critic to flag sinus-lift evaluation earlier than the hard
	// geometric Safety Halo clearance (SAFETY_HALO_SINUS_CLEARANCE_MM = 1.0 mm).
	if (sinusDist !== null && sinusDist < 1.5) {
		verdict = "critical_proximity";
		cautionPoints.push(
			`Дистанция до дна верхнечелюстной пазухи ${sinusDist.toFixed(1)} мм — оцените необходимость синус-лифтинга.`,
		);
	}

	if (buccal !== null && buccal < 1.5) {
		if (verdict === "safe_zone") verdict = "caution";
		cautionPoints.push(
			`Вестибулярная кортикальная пластинка истончена (${buccal.toFixed(1)} мм, рекомендуется ≥1.5 мм).`,
		);
	}

	if (lingual !== null && lingual < 1.0) {
		if (verdict === "safe_zone") verdict = "caution";
		cautionPoints.push(
			`Язычная/нёбная стенка составляет ${lingual.toFixed(1)} мм — повышена чувствительность к углу наклона.`,
		);
	}

	const summaryRu =
		verdict === "critical_proximity"
			? `Зуб ${req.toothFdi}: выявлена зона повышенного анатомического риска по геометрии КЛКТ. Рекомендуется скорректировать позицию перед фиксацией плана.`
			: verdict === "caution"
				? `Зуб ${req.toothFdi}: планирование в допустимой зоне с учётом пограничной толщины костной ткани.`
				: `Зуб ${req.toothFdi}: измеренные геометрические отступы соответствуют безопасной навигационной зоне.`;

	const ghostCorrection =
		verdict === "critical_proximity" || verdict === "caution"
			? {
					deltaMesioDistalMm: 0,
					deltaBuccoLingualMm: buccal !== null && buccal < 1.5 ? -0.4 : 0,
					deltaCoronoApicalMm: canalDist !== null && canalDist < SAFETY_HALO_NERVE_CLEARANCE_MM ? 1.5 : 0,
					deltaTiltDeg: 0,
					recommendedDiameterMm: req.implantDiameterMm ?? null,
					recommendedLengthMm:
						canalDist !== null && canalDist < SAFETY_HALO_NERVE_CLEARANCE_MM && req.implantLengthMm
							? Math.max(6, Number((req.implantLengthMm - 1.5).toFixed(1)))
							: (req.implantLengthMm ?? null),
				}
			: null;

	return {
		modality: req.modality,
		toothFdi: req.toothFdi,
		verdict,
		minDistanceToCanalMm: canalDist,
		buccalPlateThicknessMm: buccal,
		lingualPlateThicknessMm: lingual,
		sinusFloorDistanceMm: sinusDist,
		estimatedHuMean: req.estimatedHuMean ?? null,
		// Sleeve profile is not passed in this request contract — never invent 4.0 / 9.0 mm defaults.
		recommendedSleeveHeightMm: null,
		recommendedOffsetMm: null,
		detectedExtraCanalsCount: req.modality === "cbct_endo" ? 0 : null,
		periapicalLesionMm: null,
		sinusMembraneThickeningMm: null,
		ghostCorrection,
		summaryRu,
		cautionPointsRu: cautionPoints,
		confidenceScore,
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
	};
}

function buildDeidentifiedCriticPrompt(
	req: CbctImplantCriticRequest,
	sanitizedQuestion?: string,
): string {
	const geometryLines = [
		`Модальность разбора: ${req.modality}`,
		`Зуб (FDI): ${req.toothFdi}`,
		req.implantDiameterMm !== undefined ? `Диаметр имплантата: ${req.implantDiameterMm} мм` : null,
		req.implantLengthMm !== undefined ? `Длина имплантата: ${req.implantLengthMm} мм` : null,
		req.plannedTiltDeg !== undefined ? `Планируемый угол: ${req.plannedTiltDeg}°` : null,
		req.measuredBoneWidthMm !== undefined ? `Ширина альвеолярного гребня: ${req.measuredBoneWidthMm} мм` : null,
		req.measuredBoneHeightMm !== undefined ? `Высота кости: ${req.measuredBoneHeightMm} мм` : null,
		req.measuredDistanceToCanalMm !== undefined ? `До нижнечелюстного канала: ${req.measuredDistanceToCanalMm} мм` : null,
		req.measuredSinusFloorMm !== undefined ? `До дна пазухи: ${req.measuredSinusFloorMm} мм` : null,
		req.measuredBuccalPlateMm !== undefined ? `Вестибулярная стенка: ${req.measuredBuccalPlateMm} мм` : null,
		req.measuredLingualPlateMm !== undefined ? `Оральная стенка: ${req.measuredLingualPlateMm} мм` : null,
		req.estimatedHuMean !== undefined ? `Средняя плотность (HU): ${req.estimatedHuMean}` : null,
		sanitizedQuestion ? `Фокус вопроса врача: ${sanitizedQuestion}` : null,
	]
		.filter((v): v is string => v !== null)
		.join("\n");

	return [
		"Ты — навигационный клинический критик КЛКТ для стоматолога-хирурга/эндодонтиста.",
		"КРИТИЧЕСКОЕ ТРЕБОВАНИЕ: Никаких персональных данных, никаких медицинских предписаний от имени прибора, только справочная геометрическая оценка для врача.",
		"Если профиль втулок хирургического шаблона не передан, возвращай null для recommendedSleeveHeightMm и recommendedOffsetMm.",
		"Ответь СТРОГО валидным JSON без markdown-обёрток со структурой:",
		"{",
		'  "modality": "cbct_implant" | "cbct_endo" | "cbct_sinus_gbr",',
		'  "toothFdi": string,',
		'  "verdict": "safe_zone" | "caution" | "critical_proximity",',
		'  "minDistanceToCanalMm": number | null,',
		'  "buccalPlateThicknessMm": number | null,',
		'  "lingualPlateThicknessMm": number | null,',
		'  "sinusFloorDistanceMm": number | null,',
		'  "estimatedHuMean": number | null,',
		'  "recommendedSleeveHeightMm": number | null,',
		'  "recommendedOffsetMm": number | null,',
		'  "detectedExtraCanalsCount": number | null,',
		'  "periapicalLesionMm": number | null,',
		'  "sinusMembraneThickeningMm": number | null,',
		'  "ghostCorrection": { "deltaMesioDistalMm": number, "deltaBuccoLingualMm": number, "deltaCoronoApicalMm": number, "deltaTiltDeg": number, "recommendedDiameterMm": number | null, "recommendedLengthMm": number | null } | null,',
		'  "summaryRu": string (спокойный клинический русский без англицизмов и жаргона),',
		'  "cautionPointsRu": string[],',
		'  "confidenceScore": number (0..1),',
		'  "isAdvisoryOnly": true,',
		`  "clinicalDisclaimerRu": "${DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU}"`,
		"}",
		"",
		"Обезличенные геометрические данные планирования:",
		geometryLines,
	].join("\n");
}

function sanitizeCriticVerdict(
	raw: ImplantCriticVerdict,
	req: CbctImplantCriticRequest,
): ImplantCriticVerdict {
	return {
		...raw,
		modality: req.modality,
		toothFdi: req.toothFdi,
		summaryRu: sanitizeVisionClinicalText(raw.summaryRu),
		cautionPointsRu: raw.cautionPointsRu.map((p) => sanitizeVisionClinicalText(p)),
		isAdvisoryOnly: true,
		clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
	};
}

export async function runCbctImplantCritic(
	input: {
		organizationId: string;
		doctorId: string;
		request: CbctImplantCriticRequest;
	},
	deps?: CbctImplantCriticDeps,
): Promise<CbctImplantCriticResponse> {
	const startedAt = Date.now();
	const parsedReq = cbctImplantCriticRequestSchema.parse(input.request);

	// 1. Short READ ONLY TX: verify study ownership and load patient name solely in RAM
	// for mandatory local de-identification before any outbound critic call.
	const studyMeta = await withTenantReadCtx(input.organizationId, async (tx) => {
		const rows = await tx
			.select({
				id: imagingStudies.id,
				patientId: imagingStudies.patientId,
				patientFullName: patients.fullName,
			})
			.from(imagingStudies)
			.leftJoin(
				patients,
				and(
					eq(patients.id, imagingStudies.patientId),
					eq(patients.organizationId, input.organizationId),
				),
			)
			.where(
				and(
					eq(imagingStudies.organizationId, input.organizationId),
					eq(imagingStudies.id, parsedReq.studyId),
				),
			)
			.limit(1);
		return rows[0] ?? null;
	});

	if (!studyMeta) {
		throw new CriticStudyNotFoundError("Исследование КЛКТ не найдено в текущей клинике.");
	}

	if (
		parsedReq.patientId !== undefined &&
		parsedReq.patientId !== null &&
		studyMeta.patientId !== null &&
		parsedReq.patientId !== studyMeta.patientId
	) {
		throw new CriticPatientMismatchError(
			"Указанный пациент не совпадает с владельцем исследования КЛКТ.",
		);
	}

	const resolvedPatientId = studyMeta.patientId ?? parsedReq.patientId ?? null;
	const knownPatientNames: string[] = [];
	if (studyMeta.patientFullName) {
		knownPatientNames.push(studyMeta.patientFullName);
	} else if (resolvedPatientId && parsedReq.clinicalQuestion) {
		const patientName = await withTenantReadCtx(input.organizationId, async (tx) => {
			const [pat] = await tx
				.select({ fullName: patients.fullName })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, input.organizationId),
						eq(patients.id, resolvedPatientId),
					),
				)
				.limit(1);
			return pat?.fullName ?? null;
		});
		if (patientName) {
			knownPatientNames.push(patientName);
		}
	}

	const policy = await resolveClinicAiPrivacyPolicy(
		input.organizationId,
		deps?.privacyModeOverride,
	);

	if (policy.privacyMode === "disabled") {
		const fallbackVerdict = buildDeterministicGeometricVerdict(parsedReq);
		const savedFindingId = await withTenantWriteCtx(
			input.organizationId,
			async (tx) => {
				const [inserted] = await tx
					.insert(radiologyAiFindings)
					.values({
						organizationId: input.organizationId,
						imagingStudyId: parsedReq.studyId,
						patientId: resolvedPatientId,
						findingsJson: fallbackVerdict,
						confidenceScore: fallbackVerdict.confidenceScore.toFixed(3),
						source: "cbct_implant_critic",
						criticModality: parsedReq.modality,
						modelVersion: "deterministic_geometric_guard",
						reviewedBy: null,
						reviewedAt: null,
					})
					.returning({ id: radiologyAiFindings.id });
				return inserted?.id ?? null;
			},
		);

		return {
			findingId: savedFindingId,
			studyId: parsedReq.studyId,
			privacyMode: "disabled",
			degradedFallback: true,
			degradedReasonRu:
				"Внешняя оценка снимков отключена политикой приватности клиники — показана геометрическая проверка отступов.",
			verdict: fallbackVerdict,
		};
	}

	const slotChain = resolveSealedAiGatewaySlotChain({
		slot: "flagship_vision_critic",
		privacyMode: policy.privacyMode,
		routingMode: policy.routingMode,
	});
	const primaryModel = slotChain.models[0] ?? "";

	if (!primaryModel && !deps?.externalCriticCall) {
		const fallbackVerdict = buildDeterministicGeometricVerdict(parsedReq);
		const savedFindingId = await withTenantWriteCtx(
			input.organizationId,
			async (tx) => {
				const [inserted] = await tx
					.insert(radiologyAiFindings)
					.values({
						organizationId: input.organizationId,
						imagingStudyId: parsedReq.studyId,
						patientId: resolvedPatientId,
						findingsJson: fallbackVerdict,
						confidenceScore: fallbackVerdict.confidenceScore.toFixed(3),
						source: "cbct_implant_critic",
						criticModality: parsedReq.modality,
						modelVersion: "deterministic_geometric_guard",
						reviewedBy: null,
						reviewedAt: null,
					})
					.returning({ id: radiologyAiFindings.id });
				return inserted?.id ?? null;
			},
		);

		return {
			findingId: savedFindingId,
			studyId: parsedReq.studyId,
			privacyMode: policy.privacyMode,
			degradedFallback: true,
			degradedReasonRu:
				"Активная модель разбора КЛКТ не задана или временно недоступна в серверном реестре — выполнен базовый расчёт безопасных отступов.",
			verdict: fallbackVerdict,
		};
	}

	const prepareGuardFn = deps?.prepareGuardFn ?? prepareAiOutboundGuard;
	const recordUsageFn = deps?.recordUsageFn ?? recordAiUsage;
	const guard = await prepareGuardFn({
		organizationId: input.organizationId,
		userId: input.doctorId,
		provider: slotChain.provider || "manifest_unset",
		model: primaryModel || "external_di",
		...(slotChain.baseUrl !== undefined
			? { baseUrl: slotChain.baseUrl }
			: {}),
		feature: "vision_implant_critic",
		...(deps?.privacyModeOverride !== undefined
			? { privacyModeOverride: deps.privacyModeOverride }
			: {}),
		estimatedRequestedTokens: 1200,
	});

	const sanitizedQuestion = parsedReq.clinicalQuestion
		? scrubCriticClinicalQuestion(
				parsedReq.clinicalQuestion,
				guard.policy.privacyMode,
				knownPatientNames,
			)
		: undefined;
	const prompt = buildDeidentifiedCriticPrompt(parsedReq, sanitizedQuestion);

	let verdict: ImplantCriticVerdict | null = null;
	let degradedFallback = false;
	let degradedReasonRu: string | null = null;
	let usedProvider = slotChain.provider || "manifest_unset";
	let usedModel = primaryModel || "deterministic_geometric_guard";
	let promptTokens = 0;
	let completionTokens = 0;
	let isLocal = false;
	let usageRecordedCount = 0;
	let reservationReleased = false;
	const releaseGuardReservationOnce = async (): Promise<void> => {
		if (reservationReleased || !guard.quota.reservationId) return;
		reservationReleased = true;
		await guard.releaseReservation();
	};
	let externalCallAttempted = false;

	const effectivePrivacyMode = guard.policy.privacyMode;
	const hasLocalOllama = Boolean(process.env.OLLAMA_BASE_URL?.trim());
	const hasRfGatewayEnv = Boolean(process.env.DENTE_RF_AI_GATEWAY_URL?.trim());

	try {
		if (
			effectivePrivacyMode === "rf_only" &&
			!hasLocalOllama &&
			!hasRfGatewayEnv &&
			!deps?.externalCriticCall
		) {
			degradedFallback = true;
			degradedReasonRu =
				"Включён локальный контур приватности без локальной модели — выполнен базовый расчёт безопасных отступов.";
			verdict = buildDeterministicGeometricVerdict(parsedReq);
		} else {
			try {
				let rawText = "";
				if (deps?.externalCriticCall) {
					if (!deps.bypassOutboundGateForDi) {
						assertAiPrivacyAllowsOutbound(effectivePrivacyMode, usedProvider);
					}
					externalCallAttempted = true;
					const diRes = await deps.externalCriticCall({
						prompt,
						modality: parsedReq.modality,
						sliceCollageBase64: parsedReq.sliceCollageBase64,
						sliceMimeType: parsedReq.sliceMimeType,
						privacyMode: effectivePrivacyMode,
						organizationId: input.organizationId,
					});
					rawText = diRes.rawJsonText;
					usedProvider = diRes.provider;
					usedModel = diRes.model;
					promptTokens = diRes.promptTokens;
					completionTokens = diRes.completionTokens;
					isLocal = diRes.isLocal;
				} else if (parsedReq.sliceCollageBase64) {
					const dataUrl = ensureImageDataUrl(
						parsedReq.sliceCollageBase64.startsWith("data:")
							? parsedReq.sliceCollageBase64
							: `data:${parsedReq.sliceMimeType ?? "image/png"};base64,${parsedReq.sliceCollageBase64}`,
					);
					if (effectivePrivacyMode === "rf_only") {
						externalCallAttempted = true;
						const rfOut = await callRfVisionBatchCompletion({
							models: slotChain.models,
							fallbackBaseUrl: slotChain.baseUrl,
							prompt,
							imageDataUrls: [dataUrl],
							timeoutMs: CRITIC_TIMEOUT_MS,
						});
						if (!rfOut) {
							throw new Error("RF_VISION_CASCADE_EMPTY");
						}
						rawText = rfOut.text;
						usedProvider = rfOut.provider;
						usedModel = rfOut.model;
						promptTokens = rfOut.promptTokens;
						completionTokens = rfOut.completionTokens;
						isLocal = rfOut.isLocal;
					} else {
						assertAiPrivacyAllowsOutbound(
							effectivePrivacyMode,
							usedProvider,
							slotChain.baseUrl,
						);
						const cascadeSlots = buildVisionCascadeSlotsFromChain({
							chain: slotChain,
							privacyMode: effectivePrivacyMode,
							imageCount: 1,
						});
						if (cascadeSlots.length === 0) {
							throw new Error("VISION_CASCADE_EMPTY");
						}
						const instrumentedSlots = cascadeSlots.map((slot) => ({
							...slot,
							prepareGuardFn: (gInput: Parameters<typeof prepareAiOutboundGuard>[0]) =>
								prepareGuardFn({
									...gInput,
									organizationId: input.organizationId,
									userId: input.doctorId,
								}),
							recordUsageFn: async (usageInput: Parameters<typeof recordAiUsage>[0]) => {
								const isFirstUsage = usageRecordedCount === 0;
								usageRecordedCount += 1;
								await recordUsageFn({
									...usageInput,
									organizationId: input.organizationId,
									userId: input.doctorId,
									feature: "vision_implant_critic",
									latencyMs: Math.max(1, Date.now() - startedAt),
									routingTier: "vision_critic",
									costBucket: "vision_implant_critic",
									isLocal: false,
									visitId: parsedReq.visitId ?? null,
									...(isFirstUsage && guard.quota.reservationId
										? { reservationId: guard.quota.reservationId }
										: {}),
								});
							},
						}));
						const cascadeRunner = deps?.cascadeRunner ?? runCascade;
						const cascadeOut = await cascadeRunner(
							instrumentedSlots,
							prompt,
							dataUrl,
							undefined,
							20,
						);
						if (!cascadeOut) {
							throw new Error("VISION_CASCADE_EMPTY");
						}
						const chosenSlot = instrumentedSlots[cascadeOut.slotIdx];
						rawText = cascadeOut.text;
						usedProvider = chosenSlot?.provider ?? usedProvider;
						usedModel = chosenSlot?.model ?? usedModel;
					}
				} else {
					assertAiPrivacyAllowsOutbound(
						effectivePrivacyMode,
						usedProvider,
						slotChain.baseUrl,
					);
					let lastCompletionErr: unknown = null;
					let completionOk = false;
					for (const candidateModel of slotChain.models) {
						try {
							externalCallAttempted = true;
							const completion = await createChatCompletion({
								model: candidateModel,
								...(slotChain.baseUrl !== undefined
									? { baseUrl: slotChain.baseUrl }
									: {}),
								messages: [{ role: "user", content: prompt }],
								temperature: 0.1,
								max_tokens: 1400,
								timeoutMs: CRITIC_TIMEOUT_MS,
							});
							rawText = completion.choices[0]?.message?.content ?? "";
							usedModel = candidateModel;
							promptTokens = completion.usage?.prompt_tokens ?? 0;
							completionTokens = completion.usage?.completion_tokens ?? 0;
							completionOk = true;
							break;
						} catch (modelErr: unknown) {
							if (
								modelErr instanceof AiPrivacyBlockedError ||
								modelErr instanceof AiQuotaExceededError
							) {
								throw modelErr;
							}
							lastCompletionErr = modelErr;
						}
					}
					if (!completionOk) {
						throw lastCompletionErr instanceof Error
							? lastCompletionErr
							: new Error("CRITIC_CHAT_CASCADE_EMPTY");
					}
				}

				const parsedObj = extractJson(rawText);
				const checked = implantCriticVerdictSchema.safeParse({
					...parsedObj,
					modality: parsedReq.modality,
					toothFdi: parsedReq.toothFdi,
					isAdvisoryOnly: true,
					clinicalDisclaimerRu: DEFAULT_CLINICAL_CRITIC_DISCLAIMER_RU,
				});

				if (checked.success) {
					verdict = sanitizeCriticVerdict(checked.data, parsedReq);
				} else {
					logger.warn(
						{
							studyId: parsedReq.studyId,
							issues: checked.error.issues.slice(0, 3),
						},
						"cbct_implant_critic_zod_parse_failed",
					);
					degradedFallback = true;
					degradedReasonRu =
						"Модель вернула неполный формат ответа — показана базовая геометрическая оценка отступов.";
					verdict = buildDeterministicGeometricVerdict(parsedReq, 0.55);
				}
			} catch (err: unknown) {
				logger.warn(
					{ err, studyId: parsedReq.studyId, modality: parsedReq.modality },
					"cbct_implant_critic_fallback",
				);
				degradedFallback = true;
				degradedReasonRu =
					"Не удалось получить ответ навигационного разбора — применён резервный расчёт безопасных отступов.";
				verdict = buildDeterministicGeometricVerdict(parsedReq, 0.58);
			}
		}

		const finalVerdict = verdict ?? buildDeterministicGeometricVerdict(parsedReq);
		const latencyMs = Math.max(1, Date.now() - startedAt);

		if (usageRecordedCount === 0) {
			const hasReportedTokens = promptTokens > 0 || completionTokens > 0;
			if (!externalCallAttempted || (degradedFallback && !hasReportedTokens)) {
				await releaseGuardReservationOnce();
			} else {
				usageRecordedCount += 1;
				await recordUsageFn({
					organizationId: input.organizationId,
					userId: input.doctorId,
					provider: usedProvider,
					model: usedModel,
					feature: "vision_implant_critic",
					privacyMode: effectivePrivacyMode,
					isByok: guard.isByok,
					promptTokens,
					completionTokens,
					latencyMs,
					routingTier: isLocal ? "local_vision" : "vision_critic",
					costBucket: "vision_implant_critic",
					isLocal,
					visitId: parsedReq.visitId ?? null,
					reservationId: guard.quota.reservationId,
				});
			}
		}

		// 2. Short WRITE TX: persist advisory finding cleanly without deleting unrelated 2D findings
		const savedFindingId = await withTenantWriteCtx(input.organizationId, async (tx) => {
			const [inserted] = await tx
				.insert(radiologyAiFindings)
				.values({
					organizationId: input.organizationId,
					imagingStudyId: parsedReq.studyId,
					patientId: resolvedPatientId,
					findingsJson: finalVerdict,
					confidenceScore: finalVerdict.confidenceScore.toFixed(3),
					source: "cbct_implant_critic",
					criticModality: parsedReq.modality,
					modelVersion: usedModel,
					reviewedBy: null,
					reviewedAt: null,
				})
				.returning({ id: radiologyAiFindings.id });
			return inserted?.id ?? null;
		});

		return {
			findingId: savedFindingId,
			studyId: parsedReq.studyId,
			privacyMode: effectivePrivacyMode,
			degradedFallback,
			degradedReasonRu,
			verdict: finalVerdict,
		};
	} finally {
		if (usageRecordedCount === 0) {
			await releaseGuardReservationOnce();
		}
	}
}
