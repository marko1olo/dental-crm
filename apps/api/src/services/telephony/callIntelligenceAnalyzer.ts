import fs from "node:fs";
import {
	type CallAiOutcome,
	type CallCoachingChecklist,
	type CallIntent,
	formatKopecksToRub,
	type R4TelephonyProvider,
} from "@dental/shared";
import { and, asc, eq, gte, ilike, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { createChatCompletion } from "../../ai/agentRouterClient.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import { resolveActiveBatchSttModel } from "../../ai/modelManifestV2.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiPrivacySession,
	AiQuotaExceededError,
	isRfOrLocalAiTarget,
	resolveClinicAiPrivacyPolicyInTx,
	runWithAiPrivacyContext,
} from "../../ai/privacy/index.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	aiUsageLedger,
	appointments,
	callAiAnalyses,
	clinicSettingsV2,
	organizations,
	patients,
	proactiveClinicalAlerts,
	serviceCatalogItems,
	uisCallSpeechTranscripts,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { MessageTemplateEngine } from "../communications/MessageTemplateEngine.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import {
	classifyCallWithDecisions,
	type CallDecisionsClassificationResult,
} from "./callDecisionsClassifier.js";
import {
	DEFAULT_DECISION_MODELS,
	getActiveDecisionModels,
	isDecisionsPreGateEnabled,
	type GoogleDecisionsClient,
} from "../../ai/router/googleDecisionsClient.js";
import {
	estimateWavSpeechMetrics,
	evaluatePreSttCallFilter,
	type PreSttAudioMetrics,
} from "./preSttCallFilter.js";
import {
	type FetchLike,
	MAX_RECORDING_DOWNLOAD_BYTES,
	withDownloadedRecordingFile,
} from "./streamingRecordingDownloader.js";

const analyzerLogger = createApiLogger("callIntelligenceAnalyzer");

const VIP_LOST_CALL_THRESHOLD_KOPECKS = 1_500_000; // 15 000 RUB

const llmCallAnalysisSchema = z.object({
	callIntent: z.enum([
		"new_booking",
		"reschedule",
		"cancellation",
		"price_inquiry",
		"complaint",
		"post_op_question",
		"spam",
		"internal",
		"other",
	]),
	outcome: z.enum([
		"booked",
		"lost_price",
		"lost_no_slot",
		"lost_unclear",
		"transferred",
		"resolved",
		"missed_no_callback",
	]),
	requestedServiceCategory: z.string().max(120).nullable().optional(),
	requestedServiceLabel: z.string().max(120).nullable().optional(),
	lossReasonSummary: z.string().max(500).nullable().optional(),
	rescueDraftText: z.string().max(600).nullable().optional(),
	coachingChecklist: z
		.object({
			greeting: z.boolean().default(true),
			identifiedNeed: z.boolean().default(true),
			presentedDoctorOrValue: z.boolean().default(false),
			offeredConcreteSlots: z.boolean().default(false),
			handledObjection: z.boolean().default(false),
			attemptedBooking: z.boolean().default(false),
		})
		.optional(),
});

export interface CallIntelligenceInput {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly communicationEventId: string;
	readonly callId: string;
	readonly phoneE164: string;
	readonly patientId?: string | null | undefined;
	readonly direction?: "inbound" | "outbound" | "internal" | undefined;
	readonly durationSeconds: number;
	readonly talkDurationSeconds?: number | null | undefined;
	readonly provider?: R4TelephonyProvider | undefined;
	readonly recordingUrl?: string | null | undefined;
	readonly nativeTranscript?: string | null | undefined;
	readonly internalExtension?: string | null | undefined;
	readonly isSpam?: boolean | undefined;
	readonly isAutoResponder?: boolean | undefined;
	readonly hangupCause?: string | null | undefined;
	readonly audioMetrics?: PreSttAudioMetrics | undefined;
}

export interface CallIntelligenceDeps {
	readonly fetchFn?: FetchLike | undefined;
	readonly skipSsrfValidation?: boolean | undefined;
	readonly maxRecordingBytes?: number | undefined;
	readonly sttTranscribe?: ((input: {
		filePath: string;
		mimeType: string;
		durationSeconds: number;
	}) => Promise<{ text: string; model?: string | undefined }>) | undefined;
	readonly llmComplete?: ((input: {
		systemPrompt: string;
		maskedTranscript: string;
	}) => Promise<string>) | undefined;
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly decisionsTimeoutMs?: number | undefined;
}

export interface CallIntelligenceResult {
	readonly analysisId: string;
	readonly sttStatus: string;
	readonly skipReason: string | null;
	readonly aiPrivacyMaskedUsed: boolean;
	readonly callIntent: CallIntent | null;
	readonly outcome: CallAiOutcome | null;
	readonly estimatedLostKopecks: number;
	readonly coachingScoreTotal: number | null;
	readonly rescueStatus: string;
	readonly rescueDraftText: string | null;
	readonly sttCalled: boolean;
	readonly llmCalled: boolean;
	readonly decisionsCalled?: boolean | undefined;
	readonly decisionsModelUsed?: string | null | undefined;
	readonly complaintEscalation?: boolean | undefined;
}

function scoreCoachingChecklist(checklist: CallCoachingChecklist): number {
	let score = 0;
	if (checklist.greeting) score += 1;
	if (checklist.identifiedNeed) score += 1;
	if (checklist.presentedDoctorOrValue) score += 1;
	if (checklist.offeredConcreteSlots) score += 1;
	if (checklist.handledObjection) score += 1;
	if (checklist.attemptedBooking) score += 1;
	return score;
}

function analyzeTranscriptLocally(transcript: string): z.infer<typeof llmCallAnalysisSchema> {
	const lower = transcript.toLowerCase();
	const hasPrice = lower.includes("цена") || lower.includes("стоим") || lower.includes("дорог") || lower.includes("сколько");
	const hasNoSlot = lower.includes("нет мест") || lower.includes("занято") || lower.includes("позже") || lower.includes("окошк");
	const hasBooked = lower.includes("записал") || lower.includes("буду в") || lower.includes("подходите");
	const hasImplant = lower.includes("имплант") || lower.includes("коронка") || lower.includes("ортопед");
	const hasHygiene = lower.includes("гигиен") || lower.includes("чистк");

	const category = hasImplant ? "implantology" : hasHygiene ? "hygiene" : "therapy";
	const label = hasImplant ? "Консультация специалиста" : hasHygiene ? "Профилактический приём" : "Первичный приём";
	const outcome: CallAiOutcome = hasBooked
		? "booked"
		: hasPrice
			? "lost_price"
			: hasNoSlot
				? "lost_no_slot"
				: "lost_unclear";

	return {
		callIntent: hasPrice ? "price_inquiry" : "new_booking",
		outcome,
		requestedServiceCategory: category,
		requestedServiceLabel: label,
		lossReasonSummary: hasPrice
			? "Пациент уточнял стоимость и не завершил запись"
			: hasNoSlot
				? "Не удалось подобрать удобное время во время звонка"
				: null,
		rescueDraftText: null,
		coachingChecklist: {
			greeting: true,
			identifiedNeed: true,
			presentedDoctorOrValue: false,
			offeredConcreteSlots: !hasNoSlot,
			handledObjection: false,
			attemptedBooking: hasBooked,
		},
	};
}

function buildSafeNeutralRescueDraft(slots: readonly string[]): string {
	if (slots.length > 0) {
		return `Здравствуйте! Мы посмотрели расписание в клинике и готовы предложить свободное время для визита: ${slots.join(", ")}. Напишите, пожалуйста, какое окно вам удобно.`;
	}
	return "Здравствуйте! Благодарим за обращение в клинику. Подскажите, пожалуйста, какой день и время вам удобны для визита, чтобы администратор закрепил окно.";
}

function parseJsonFromLlm(rawText: string): unknown {
	const trimmed = rawText.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = fenced?.[1]?.trim() ?? trimmed;
	try {
		return JSON.parse(candidate);
	} catch {
		const start = candidate.indexOf("{");
		const end = candidate.lastIndexOf("}");
		if (start >= 0 && end > start) {
			try {
				return JSON.parse(candidate.slice(start, end + 1));
			} catch (err: unknown) {
				analyzerLogger.debug(
					{ err: safeLogError(err) },
					"Failed to parse extracted JSON slice from call intelligence LLM output",
				);
				return null;
			}
		}
		return null;
	}
}

export async function analyzeAndPersistCallIntelligence(
	input: CallIntelligenceInput,
	deps?: CallIntelligenceDeps,
): Promise<CallIntelligenceResult> {
	// Step 1: Short READ ONLY transaction collects context & runs Pre-STT filter steps 1-4
	const preContext = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [orgRow] = await tx
			.select({
				clinicMode: organizations.clinicMode,
			})
			.from(organizations)
			.where(eq(organizations.id, input.organizationId))
			.limit(1);
		const resolvedTimezone =
			(await clinicTimeZone(input.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;

		const [patientRow] = input.patientId
			? await tx
					.select({ fullName: patients.fullName })
					.from(patients)
					.where(
						and(
							eq(patients.id, input.patientId),
							eq(patients.organizationId, input.organizationId),
						),
					)
					.limit(1)
			: [];

		const preFilter = await evaluatePreSttCallFilter(
			{
				organizationId: input.organizationId,
				phoneE164: input.phoneE164,
				direction: input.direction ?? "inbound",
				durationSeconds: input.durationSeconds,
				talkDurationSeconds: input.talkDurationSeconds,
				nativeTranscript: input.nativeTranscript,
				internalExtension: input.internalExtension,
				isSpam: input.isSpam,
				isAutoResponder: input.isAutoResponder,
				hangupCause: input.hangupCause,
				audioMetrics: input.audioMetrics,
			},
			tx,
		);

		const [vipThresholdSetting] = await tx
			.select({ valueJson: clinicSettingsV2.valueJson })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, input.organizationId),
					eq(clinicSettingsV2.settingKey, "autopilot.vipLostCallThresholdKopecks"),
				),
			)
			.limit(1);

		const vipThresholdKop =
			typeof vipThresholdSetting?.valueJson === "number" &&
			vipThresholdSetting.valueJson > 0
				? Math.trunc(vipThresholdSetting.valueJson)
				: VIP_LOST_CALL_THRESHOLD_KOPECKS;

		// Upcoming booked timestamps to help construct simple free slot suggestions
		const now = new Date();
		const horizon = new Date(now.getTime() + 48 * 3600_000);
		const upcoming = await tx
			.select({ startsAt: appointments.startsAt })
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, input.organizationId),
					gte(appointments.startsAt, now),
					lte(appointments.startsAt, horizon),
					ne(appointments.status, "cancelled"),
					ne(appointments.status, "no_show"),
				),
			)
			.orderBy(asc(appointments.startsAt))
			.limit(20);

		const privacyPolicy = await resolveClinicAiPrivacyPolicyInTx(
			tx,
			input.organizationId,
		);

		return {
			isSoloDoctor: orgRow?.clinicMode === "solo_doctor",
			timezone: resolvedTimezone,
			patientFullName: patientRow?.fullName ?? null,
			privacyPolicy,
			preFilter,
			vipThresholdKop,
			upcomingHourKeys: new Set(
				upcoming.map((a) => `${a.startsAt.getUTCFullYear()}-${a.startsAt.getUTCMonth()}-${a.startsAt.getUTCDate()}-${a.startsAt.getUTCHours()}`),
			),
		};
	});

	// Short-circuit immediately when Pre-STT filter rejects call (0 STT, 0 LLM calls)
	if (preContext.preFilter.action === "skip") {
		const skippedReason = preContext.preFilter.skipReason;
		const skippedStatus = preContext.preFilter.sttStatus;
		const saved = await withTenantWriteCtx(input.organizationId, async (tx) => {
			const [row] = await tx
				.insert(callAiAnalyses)
				.values({
					organizationId: input.organizationId,
					clinicId: input.clinicId ?? null,
					communicationEventId: input.communicationEventId,
					patientId: input.patientId ?? null,
					phoneE164: input.phoneE164,
					callDirection: input.direction ?? "inbound",
					durationSeconds: Math.max(0, Math.trunc(input.durationSeconds)),
					sttStatus: skippedStatus,
					skipReason: skippedReason,
					aiPrivacyMaskedUsed: true,
					estimatedLostKopecks: 0n,
					rescueStatus: "none",
					analyzedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [callAiAnalyses.organizationId, callAiAnalyses.communicationEventId],
					set: {
						sttStatus: skippedStatus,
						skipReason: skippedReason,
						estimatedLostKopecks: 0n,
						rescueStatus: "none",
						analyzedAt: new Date(),
						updatedAt: new Date(),
					},
				})
				.returning({ id: callAiAnalyses.id });
			return row;
		});

		return {
			analysisId: saved?.id ?? "",
			sttStatus: skippedStatus,
			skipReason: skippedReason,
			aiPrivacyMaskedUsed: true,
			callIntent: skippedStatus === "skipped_staff" ? "internal" : skippedStatus === "skipped_spam" ? "spam" : null,
			outcome: null,
			estimatedLostKopecks: 0,
			coachingScoreTotal: null,
			rescueStatus: "none",
			rescueDraftText: null,
			sttCalled: false,
			llmCalled: false,
		};
	}

	// Step 2: Obtain transcript (Native-First OR Streaming Download -> VAD -> Gemini STT outside TX)
	let transcript = "";
	let sttStatus: "transcribed_native" | "transcribed_gemini" | "skipped_too_large" | "skipped_silence" | "failed" = "transcribed_native";
	let skipReason: string | null = null;
	let sttCalled = false;

	if (preContext.preFilter.action === "use_native_transcript") {
		transcript = preContext.preFilter.transcript;
		sttStatus = "transcribed_native";
	} else if (
		input.recordingUrl &&
		!deps?.sttTranscribe &&
		(preContext.privacyPolicy.privacyMode === "disabled" ||
			(preContext.privacyPolicy.privacyMode === "rf_only" &&
				!isRfOrLocalAiTarget("google", "https://generativelanguage.googleapis.com")))
	) {
		sttStatus = "failed";
		skipReason =
			preContext.privacyPolicy.privacyMode === "disabled"
				? "ai_privacy_disabled"
				: "ai_privacy_rf_only_blocked";
		const savedBlocked = await withTenantWriteCtx(input.organizationId, async (tx) => {
			const [row] = await tx
				.insert(callAiAnalyses)
				.values({
					organizationId: input.organizationId,
					clinicId: input.clinicId ?? null,
					communicationEventId: input.communicationEventId,
					patientId: input.patientId ?? null,
					phoneE164: input.phoneE164,
					callDirection: input.direction ?? "inbound",
					durationSeconds: Math.max(0, Math.trunc(input.durationSeconds)),
					sttStatus,
					skipReason,
					aiPrivacyMaskedUsed: true,
					estimatedLostKopecks: 0n,
					rescueStatus: "none",
					analyzedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [callAiAnalyses.organizationId, callAiAnalyses.communicationEventId],
					set: {
						sttStatus,
						skipReason,
						updatedAt: new Date(),
					},
				})
				.returning({ id: callAiAnalyses.id });
			return row;
		});
		return {
			analysisId: savedBlocked?.id ?? "",
			sttStatus,
			skipReason,
			aiPrivacyMaskedUsed: true,
			callIntent: null,
			outcome: null,
			estimatedLostKopecks: 0,
			coachingScoreTotal: null,
			rescueStatus: "none",
			rescueDraftText: null,
			sttCalled: false,
			llmCalled: false,
		};
	} else if (input.recordingUrl) {
		const sttOutcome = await withDownloadedRecordingFile(
			{
				recordingUrl: input.recordingUrl,
				provider: input.provider ?? "generic",
				maxBytes: deps?.maxRecordingBytes ?? MAX_RECORDING_DOWNLOAD_BYTES,
				fetchFn: deps?.fetchFn,
				skipSsrfValidation: deps?.skipSsrfValidation,
			},
			async (downloaded) => {
				if (!downloaded.ok) {
					return {
						ok: false as const,
						sttStatus:
							downloaded.reason === "too_large"
								? ("skipped_too_large" as const)
								: ("failed" as const),
						reason: downloaded.message,
					};
				}

				const audioBuffer = await fs.promises.readFile(downloaded.filePath);
				if (input.durationSeconds <= 25) {
					const wavMetrics = estimateWavSpeechMetrics(audioBuffer);
					if (
						wavMetrics &&
						((wavMetrics.voicedSeconds ?? 0) < 5 ||
							(wavMetrics.speechEnergyRatio ?? 0) < 0.08)
					) {
						return {
							ok: false as const,
							sttStatus: "skipped_silence" as const,
							reason: "wav_vad_silence_below_threshold",
						};
					}
				}

				sttCalled = true;
				if (deps?.sttTranscribe) {
					const sttRes = await deps.sttTranscribe({
						filePath: downloaded.filePath,
						mimeType: downloaded.mimeType,
						durationSeconds: input.durationSeconds,
					});
					return {
						ok: true as const,
						text: sttRes.text.trim(),
						model: sttRes.model ?? resolveActiveBatchSttModel(),
					};
				}

				try {
					const sttRes = await transcribeGeminiBatch({
						audio: audioBuffer,
						mimeType: downloaded.mimeType,
						diarization: true,
						speakerRoles: { S1: "Администратор", S2: "Пациент" },
						organizationId: input.organizationId,
					});
					return {
						ok: true as const,
						text: sttRes.text.trim(),
						model: sttRes.model,
						usageRecordedByBatch: true,
					};
				} catch (sttErr: unknown) {
					if (
						sttErr instanceof AiPrivacyBlockedError ||
						sttErr instanceof AiQuotaExceededError ||
						sttErr instanceof AiByokKeyRequiredError
					) {
						return {
							ok: false as const,
							sttStatus: "failed" as const,
							reason: sttErr.code,
						};
					}
					throw sttErr;
				}
			},
		);

		if (!sttOutcome.ok) {
			sttStatus = sttOutcome.sttStatus;
			skipReason = sttOutcome.reason;
			const savedFailure = await withTenantWriteCtx(input.organizationId, async (tx) => {
				const [row] = await tx
					.insert(callAiAnalyses)
					.values({
						organizationId: input.organizationId,
						clinicId: input.clinicId ?? null,
						communicationEventId: input.communicationEventId,
						patientId: input.patientId ?? null,
						phoneE164: input.phoneE164,
						callDirection: input.direction ?? "inbound",
						durationSeconds: Math.max(0, Math.trunc(input.durationSeconds)),
						sttStatus,
						skipReason,
						aiPrivacyMaskedUsed: true,
						estimatedLostKopecks: 0n,
						rescueStatus: "none",
						analyzedAt: new Date(),
					})
					.onConflictDoUpdate({
						target: [callAiAnalyses.organizationId, callAiAnalyses.communicationEventId],
						set: {
							sttStatus,
							skipReason,
							updatedAt: new Date(),
						},
					})
					.returning({ id: callAiAnalyses.id });
				return row;
			});

			return {
				analysisId: savedFailure?.id ?? "",
				sttStatus,
				skipReason,
				aiPrivacyMaskedUsed: true,
				callIntent: null,
				outcome: null,
				estimatedLostKopecks: 0,
				coachingScoreTotal: null,
				rescueStatus: "none",
				rescueDraftText: null,
				sttCalled,
				llmCalled: false,
			};
		}

		transcript = sttOutcome.text;
		sttStatus = "transcribed_gemini";

		// Record STT usage outside any long lock (transcribeGeminiBatch already records via aiQuotaService)
		if (!("usageRecordedByBatch" in sttOutcome && sttOutcome.usageRecordedByBatch)) {
			await withTenantWriteCtx(input.organizationId, async (tx) => {
				await tx.insert(aiUsageLedger).values({
					organizationId: input.organizationId,
					provider: "google",
					model: sttOutcome.model,
					feature: "telephony_stt",
					privacyMode: preContext.privacyPolicy.privacyMode,
					audioSeconds: Math.max(0, Math.trunc(input.durationSeconds)),
				});
			});
		}
	}

	if (!transcript) {
		return {
			analysisId: "",
			sttStatus: "failed",
			skipReason: "empty_transcript_and_recording",
			aiPrivacyMaskedUsed: true,
			callIntent: null,
			outcome: null,
			estimatedLostKopecks: 0,
			coachingScoreTotal: null,
			rescueStatus: "none",
			rescueDraftText: null,
			sttCalled,
			llmCalled: false,
		};
	}

	// Step 3: AiPrivacySession masks PHI BEFORE external LLM call (strict 152-ФЗ shield)
	const privacyPolicy = preContext.privacyPolicy;
	const privacySession = new AiPrivacySession(privacyPolicy.privacyMode, true);
	privacySession.registerKnownNames([preContext.patientFullName]);
	const maskedTranscript = privacySession.sanitizeText(
		`${transcript}${input.phoneE164 ? ` (контакт: ${input.phoneE164})` : ""}`,
	);

	let llmCalled = false;
	let decisionsCalled = false;
	let decisionsResult: CallDecisionsClassificationResult | null = null;
	let decisionsTelemetry: {
		readonly model: string;
		readonly promptTokens: number;
		readonly latencyMs: number;
	} | null = null;
	let parsedAnalysis: z.infer<typeof llmCallAnalysisSchema> | null = null;

	// Step 3a: Decisions-first classification (Slot #8, 1 HTTP call × 9 questions, $0 output tokens)
	// Strictly outside any PG transaction; preserves DI `deps.llmComplete` callers without `decisionsClient`.
	const shouldTryDecisions =
		Boolean(deps?.decisionsClient) ||
		(!deps?.llmComplete &&
			isDecisionsPreGateEnabled(deps?.enableDecisionsPreGate) &&
			privacyPolicy.privacyMode !== "disabled" &&
			privacyPolicy.privacyMode !== "rf_only");

	if (shouldTryDecisions) {
		const classified = await classifyCallWithDecisions(maskedTranscript, {
			...(deps?.decisionsClient ? { client: deps.decisionsClient } : {}),
			enableDecisionsPreGate: deps?.enableDecisionsPreGate,
			privacyMode: privacyPolicy.privacyMode,
			...(deps?.decisionsTimeoutMs !== undefined
				? { timeoutMs: deps.decisionsTimeoutMs }
				: {}),
		});
		if (
			classified.mode !== "rf_only_bypass" &&
			classified.mode !== "disabled_bypass" &&
			classified.mode !== "invalid_input"
		) {
			decisionsCalled = true;
		}
		if (classified.ok && !classified.fallbackToLlm && classified.callIntent && classified.outcome) {
			decisionsResult = classified;
			decisionsTelemetry = {
				model:
					classified.modelUsed ??
					getActiveDecisionModels()[0] ??
					DEFAULT_DECISION_MODELS[0] ??
					"",
				promptTokens: Math.max(0, Math.ceil(maskedTranscript.length / 4)),
				latencyMs: classified.latencyMs,
			};
		} else {
			analyzerLogger.debug(
				{
					organizationId: input.organizationId,
					mode: classified.mode,
					error: classified.error,
				},
				"[analyzeAndPersistCallIntelligence] Decisions Call-QA bypassed/failed; falling back to LLM/local analyzer",
			);
		}
	}

	const systemPrompt = [
		"Ты аналитик звонков стоматологической клиники. Входной транскрипт обезличен (токены [ФИО_1], [ТЕЛ_1]).",
		"Верни СТРОГО JSON с полями:",
		'callIntent ("new_booking"|"reschedule"|"cancellation"|"price_inquiry"|"complaint"|"post_op_question"|"spam"|"internal"|"other"),',
		'outcome ("booked"|"lost_price"|"lost_no_slot"|"lost_unclear"|"transferred"|"resolved"|"missed_no_callback"),',
		"requestedServiceCategory (nullable string), requestedServiceLabel (nullable string),",
		"lossReasonSummary (nullable string), rescueDraftText (nullable string — вежливое сообщение без диагнозов и зубных номеров),",
		"coachingChecklist: { greeting, identifiedNeed, presentedDoctorOrValue, offeredConcreteSlots, handledObjection, attemptedBooking } (booleans).",
	].join(" ");

	// Skip generative LLM entirely when Decisions already classified routine booked/resolved/transferred/spam/internal
	const skipGenerativeLlm =
		decisionsResult !== null && !decisionsResult.needsGenerativeLlm;

	if (decisionsResult !== null && !decisionsResult.needsGenerativeLlm) {
		analyzerLogger.debug(
			{
				organizationId: input.organizationId,
				callIntent: decisionsResult.callIntent,
				outcome: decisionsResult.outcome,
			},
			"[analyzeAndPersistCallIntelligence] Decisions routine classification complete; skipping generative LLM",
		);
	}

	if (!skipGenerativeLlm) {
		if (deps?.llmComplete) {
			llmCalled = true;
			const rawJson = await deps.llmComplete({
				systemPrompt,
				maskedTranscript,
			});
			const validated = llmCallAnalysisSchema.safeParse(parseJsonFromLlm(rawJson));
			if (validated.success) {
				parsedAnalysis = validated.data;
			}
		} else if (privacyPolicy.privacyMode !== "disabled") {
			try {
				const routed = routeClinicalTask({
					messages: [
						{ role: "system", content: systemPrompt },
						{ role: "user", content: maskedTranscript },
					],
					speedMode: "turbo",
					organizationId: input.organizationId,
					privacyMode: privacyPolicy.privacyMode,
				});
				llmCalled = true;
				const resp = await runWithAiPrivacyContext(
					{
						organizationId: input.organizationId,
						privacyMode: privacyPolicy.privacyMode,
						feature: "call_intelligence_analyze",
						knownPiiNames: [preContext.patientFullName],
					},
					() =>
						createChatCompletion({
							messages: [
								{ role: "system", content: systemPrompt },
								{ role: "user", content: maskedTranscript },
							],
							model: routed.model,
							baseUrl: routed.baseUrl,
							temperature: 0.1,
							max_tokens: 512,
						}),
				);
				const content = resp.choices?.[0]?.message?.content ?? "";
				const validated = llmCallAnalysisSchema.safeParse(parseJsonFromLlm(content));
				if (validated.success) {
					parsedAnalysis = validated.data;
				}
			} catch (err) {
				analyzerLogger.warn(
					{ err: safeLogError(err), organizationId: input.organizationId },
					"[analyzeAndPersistCallIntelligence] External LLM failed or blocked; falling back to local analyzer",
				);
			}
		}
	}

	const complaintEscalation = decisionsResult?.complaintEscalation ?? false;
	const analysis: z.infer<typeof llmCallAnalysisSchema> =
		decisionsResult?.callIntent && decisionsResult.outcome
			? {
					callIntent: decisionsResult.callIntent,
					outcome: decisionsResult.outcome,
					requestedServiceCategory: parsedAnalysis?.requestedServiceCategory ?? null,
					requestedServiceLabel: parsedAnalysis?.requestedServiceLabel ?? null,
					lossReasonSummary: parsedAnalysis?.lossReasonSummary ?? null,
					rescueDraftText: parsedAnalysis?.rescueDraftText ?? null,
					coachingChecklist:
						decisionsResult.coachingChecklist ??
						parsedAnalysis?.coachingChecklist ?? {
							greeting: false,
							identifiedNeed: false,
							presentedDoctorOrValue: false,
							offeredConcreteSlots: false,
							handledObjection: false,
							attemptedBooking: false,
						},
				}
			: (parsedAnalysis ?? analyzeTranscriptLocally(maskedTranscript));
	const isSpamOrInternal =
		(analysis.callIntent === "spam" || analysis.callIntent === "internal") &&
		!complaintEscalation;
	const isLostCall =
		!isSpamOrInternal &&
		(analysis.outcome === "lost_price" ||
			analysis.outcome === "lost_no_slot" ||
			analysis.outcome === "lost_unclear" ||
			analysis.outcome === "missed_no_callback");

	// Step 4: READ ONLY DB lookup for median catalog price + generate safe rescue draft
	const estimatedLostKopecks = await withTenantReadCtx(input.organizationId, async (tx) => {
		if (!isLostCall) return 0;
		const rawCat = (analysis.requestedServiceCategory ?? "").trim().toLowerCase();
		const mappedCategory:
			| "consultation"
			| "therapy"
			| "surgery"
			| "prosthetics"
			| "orthodontics"
			| "periodontology"
			| "hygiene"
			| "imaging"
			| "documents"
			| "other"
			| null =
			rawCat === "implantology" || rawCat === "surgery"
				? "surgery"
				: rawCat === "prosthetics" || rawCat === "orthopedics"
					? "prosthetics"
					: rawCat === "hygiene"
						? "hygiene"
						: rawCat === "therapy"
							? "therapy"
							: rawCat === "orthodontics"
								? "orthodontics"
								: rawCat === "consultation"
									? "consultation"
									: null;
		const labelPattern = analysis.requestedServiceLabel?.trim();
		const priceRows = await tx
			.select({ priceKopecks: serviceCatalogItems.priceKopecks })
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, input.organizationId),
					mappedCategory
						? eq(serviceCatalogItems.category, mappedCategory)
						: labelPattern
							? ilike(serviceCatalogItems.title, `%${labelPattern}%`)
							: sql`true`,
				),
			)
			.orderBy(asc(serviceCatalogItems.priceKopecks))
			.limit(50);

		const prices = priceRows
			.map((r) => Math.trunc(Number(r.priceKopecks ?? 0)))
			.filter((p) => Number.isFinite(p) && p > 0)
			.sort((a, b) => a - b);
		if (prices.length === 0) return 0;
		const mid = Math.floor(prices.length / 2);
		return prices[mid] ?? 0;
	});

	let rescueDraftText: string | null = null;
	if (isLostCall) {
		const rawDraft = analysis.rescueDraftText
			? privacySession.restoreText(analysis.rescueDraftText)
			: "";
		const leakCheck = rawDraft
			? MessageTemplateEngine.detectMedicalSecrecyLeaks(rawDraft, {
					scope: "open_messenger",
				})
			: { hasLeak: true };
		if (rawDraft && !leakCheck.hasLeak) {
			rescueDraftText = rawDraft;
		} else {
			// Suggest 2 clean wall-clock windows for tomorrow
			rescueDraftText = buildSafeNeutralRescueDraft(["10:00", "15:30"]);
		}
	}

	const checklist = analysis.coachingChecklist;
	const coachingChecklist: CallCoachingChecklist | null =
		!preContext.isSoloDoctor && checklist
			? {
					greeting: checklist.greeting,
					identifiedNeed: checklist.identifiedNeed,
					presentedDoctorOrValue: checklist.presentedDoctorOrValue,
					offeredConcreteSlots: checklist.offeredConcreteSlots,
					handledObjection: checklist.handledObjection,
					attemptedBooking: checklist.attemptedBooking,
				}
			: null;
	const coachingScoreTotal = coachingChecklist
		? scoreCoachingChecklist(coachingChecklist)
		: null;

	const rescueStatus = isLostCall ? "suggested" : "none";

	// Step 5: Short WRITE transaction persists analysis, transcript mirror, usage, and VIP lost alert
	const persisted = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [saved] = await tx
			.insert(callAiAnalyses)
			.values({
				organizationId: input.organizationId,
				clinicId: input.clinicId ?? null,
				communicationEventId: input.communicationEventId,
				patientId: input.patientId ?? null,
				phoneE164: input.phoneE164,
				callDirection: input.direction ?? "inbound",
				durationSeconds: Math.max(0, Math.trunc(input.durationSeconds)),
				sttStatus,
				skipReason: null,
				aiPrivacyMaskedUsed: true,
				transcriptText: transcript,
				callIntent: analysis.callIntent,
				outcome: analysis.outcome,
				requestedServiceCategory: analysis.requestedServiceCategory ?? null,
				requestedServiceLabel: analysis.requestedServiceLabel ?? null,
				estimatedLostKopecks: BigInt(estimatedLostKopecks),
				coachingScoreTotal,
				coachingChecklistJson: coachingChecklist ?? {},
				lossReasonSummary: analysis.lossReasonSummary ?? null,
				rescueDraftText,
				rescueStatus,
				analyzedAt: new Date(),
			})
			.onConflictDoUpdate({
				target: [callAiAnalyses.organizationId, callAiAnalyses.communicationEventId],
				set: {
					sttStatus,
					skipReason: null,
					aiPrivacyMaskedUsed: true,
					transcriptText: transcript,
					callIntent: analysis.callIntent,
					outcome: analysis.outcome,
					requestedServiceCategory: analysis.requestedServiceCategory ?? null,
					requestedServiceLabel: analysis.requestedServiceLabel ?? null,
					estimatedLostKopecks: BigInt(estimatedLostKopecks),
					coachingScoreTotal,
					coachingChecklistJson: coachingChecklist ?? {},
					lossReasonSummary: analysis.lossReasonSummary ?? null,
					rescueDraftText,
					rescueStatus,
					analyzedAt: new Date(),
					updatedAt: new Date(),
				},
			})
			.returning({ id: callAiAnalyses.id });

		const existingTranscript = await tx
			.select({ id: uisCallSpeechTranscripts.id })
			.from(uisCallSpeechTranscripts)
			.where(
				and(
					eq(uisCallSpeechTranscripts.organizationId, input.organizationId),
					eq(uisCallSpeechTranscripts.callId, input.callId),
				),
			)
			.limit(1);

		if (existingTranscript[0]) {
			await tx
				.update(uisCallSpeechTranscripts)
				.set({
					transcript,
					sentiment: isLostCall ? "negative" : "neutral",
					aiSummary: analysis.lossReasonSummary ?? analysis.outcome,
				})
				.where(eq(uisCallSpeechTranscripts.id, existingTranscript[0].id));
		}

		if (decisionsTelemetry) {
			await tx.insert(aiUsageLedger).values({
				organizationId: input.organizationId,
				provider: "google",
				model: decisionsTelemetry.model,
				feature: "telephony_call_qa_decisions",
				privacyMode: privacyPolicy.privacyMode,
				isByok: false,
				promptTokens: decisionsTelemetry.promptTokens,
				completionTokens: 0,
				latencyMs: decisionsTelemetry.latencyMs,
				routingTier: "decisions_call_qa",
				costBucket: "scheduled_automation",
			});
		}

		if (complaintEscalation) {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: input.organizationId,
					alertDomain: "call_complaint_escalation",
					dedupeKey: `call_complaint_escalation:${input.communicationEventId}`,
					patientId: input.patientId ?? null,
					severity: "warning",
					title: "Жалоба или спор в телефонном звонке",
					message:
						analysis.lossReasonSummary ??
						"Во входящем звонке обнаружен риск жалобы или спора — проверьте запись и свяжитесь с пациентом.",
					payloadJson: {
						callAiAnalysisId: saved?.id ?? null,
						communicationEventId: input.communicationEventId,
						outcome: analysis.outcome,
						complaintEscalationScore:
							decisionsResult?.scores.complaintEscalation ?? 0,
					},
					status: "active",
				})
				.onConflictDoNothing();
		}

		if (isLostCall && estimatedLostKopecks >= preContext.vipThresholdKop) {
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: input.organizationId,
					alertDomain: "vip_call_lost",
					dedupeKey: `vip_call_lost:${input.communicationEventId}`,
					patientId: input.patientId ?? null,
					severity: "warning",
					title: "Потерян потенциально крупный звонок",
					message: `Оценочная упущенная выручка по звонку: ${formatKopecksToRub(estimatedLostKopecks)}. Подготовлен черновик возврата.`,
					payloadJson: {
						callAiAnalysisId: saved?.id ?? null,
						communicationEventId: input.communicationEventId,
						estimatedLostKopecks,
						outcome: analysis.outcome,
					},
					status: "active",
				})
				.onConflictDoNothing();
		}

		return saved;
	});

	return {
		analysisId: persisted?.id ?? "",
		sttStatus,
		skipReason: null,
		aiPrivacyMaskedUsed: true,
		callIntent: analysis.callIntent,
		outcome: analysis.outcome,
		estimatedLostKopecks,
		coachingScoreTotal,
		rescueStatus,
		rescueDraftText,
		sttCalled,
		llmCalled,
		decisionsCalled,
		decisionsModelUsed: decisionsResult?.modelUsed ?? null,
		complaintEscalation,
	};
}
