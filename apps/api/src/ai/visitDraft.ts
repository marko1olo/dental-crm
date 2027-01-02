import type {
	DentalSpecialty,
	SpeechGatewayProvider,
	VisitNoteDraft,
} from "@dental/shared";
import { buildRuleBasedVisitDraftFromTranscript } from "@dental/shared";
import {
	getProviderKeyPoolSummary,
	keyRetryLimit,
	numberFromEnv,
	providerHttpError,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	shouldTryNextProviderKey,
	type SpeechProviderKeyCandidate,
} from "../speech/keyPool.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	getActiveAiPrivacyContext,
	resolveCurrentOrganizationId,
} from "./privacy/index.js";
import { agentRouterClient } from "./agentRouterClient.js";
import { SEED_MODEL_MANIFEST_V2 } from "./modelManifestV2.js";
import {
	resolveActivePreferredModelForProvider,
	resolveGeminiGroqManifestCascade,
	resolvePreferredManifestModel,
} from "./router/manifestCascadeHelper.js";
import {
	extractHttpStatusFromError,
	resolveConfiguredRfFallbackTarget,
} from "./router/rfProviderAdapters.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { isPlainRecord, parseJsonStringSafe } from "../lib/safeHttpJson.js";
import {
	isDirectProviderFallbackAllowed,
	resolveSealedGatewayBaseUrl,
} from "./sealedGatewayTransport.js";

const logger = createApiLogger("aiVisitDraft");

type SpeechPolishProvider =
	| "none"
	| "openai"
	| "groq"
	| "gemini"
	| "custom"
	| "yandexgpt"
	| "gigachat"
	| "ollama";

type VisitDraftNeuralConfig = {
	neuralEnabled: boolean;
	provider: SpeechPolishProvider;
	baseUrl: string | null;
	explicitApiKey: string | null;
	keyProviderId: SpeechGatewayProvider | null;
	modelName: string | null;
	maxTranscriptChars: number;
};
type ToothState =
	| "idle"
	| "watch"
	| "planned"
	| "done"
	| "missing"
	| "treatment";

interface ParsedDraft {
	complaint?: unknown;
	anamnesis?: unknown;
	objectiveStatus?: unknown;
	diagnosis?: unknown;
	treatmentPlan?: unknown;
	toothStates?: unknown;
}

function booleanFromEnv(value: string | undefined): boolean {
	return ["1", "true", "yes", "on"].includes(
		(value ?? "").trim().toLowerCase(),
	);
}

function selectedPolishProvider(): SpeechPolishProvider {
	const rawProvider = (process.env.DENTAL_SPEECH_POLISH_PROVIDER ?? "")
		.trim()
		.toLowerCase();
	if (
		rawProvider === "openai" ||
		rawProvider === "groq" ||
		rawProvider === "gemini" ||
		rawProvider === "custom"
	)
		return rawProvider;
	if (process.env.DENTAL_SPEECH_POLISH_BASE_URL?.trim()) return "custom";
	return "none";
}

function baseUrlForProvider(
	provider: SpeechPolishProvider,
	options?: { readonly useExplicitBaseUrl?: boolean | undefined },
): string | null {
	const explicitBaseUrl =
		options?.useExplicitBaseUrl === false
			? undefined
			: process.env.DENTAL_SPEECH_POLISH_BASE_URL?.trim().replace(/\/+$/, "");
	if (explicitBaseUrl) return explicitBaseUrl;
	const privacyMode = getActiveAiPrivacyContext()?.privacyMode;
	if (!isDirectProviderFallbackAllowed() && privacyMode !== "disabled") {
		if (provider === "yandexgpt" || provider === "gigachat") {
			return resolveSealedGatewayBaseUrl({ privacyMode: "rf_only" });
		}
		if (provider === "openai" || provider === "groq" || provider === "gemini") {
			return resolveSealedGatewayBaseUrl({
				privacyMode: privacyMode === "rf_only" ? "rf_only" : undefined,
			});
		}
	}
	if (provider === "openai") return "https://api.openai.com/v1";
	if (provider === "groq") return "https://api.groq.com/openai/v1";
	if (provider === "gemini")
		return "https://generativelanguage.googleapis.com/v1beta/openai";
	return null;
}

function apiKeyForProvider(_provider: SpeechPolishProvider): string | null {
	const explicitKey = process.env.DENTAL_SPEECH_POLISH_API_KEY?.trim();
	return explicitKey || null;
}

function keyProviderForPolishProvider(
	provider: SpeechPolishProvider,
): SpeechGatewayProvider | null {
	if (provider === "openai") return "openai_transcribe";
	if (provider === "groq") return "groq_whisper";
	if (provider === "gemini") return "google_speech";
	return null;
}

function modelForProvider(provider: SpeechPolishProvider): string | null {
	if (provider === "gemini") {
		return (
			process.env.DENTAL_SPEECH_POLISH_GEMINI_MODEL?.trim() ||
			process.env.DENTAL_SPEECH_POLISH_MODEL?.trim() ||
			resolvePreferredManifestModel(
				["chairside_fast", "clinical_reasoning", "clinical_vision"],
				"gemini",
			) ||
			resolveActivePreferredModelForProvider("gemini") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.gemini ||
			null
		);
	}
	if (provider === "groq") {
		return (
			process.env.DENTAL_SPEECH_POLISH_GROQ_MODEL?.trim() ||
			resolveActivePreferredModelForProvider("groq") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.groq ||
			null
		);
	}
	if (provider === "openai") {
		return (
			process.env.DENTAL_SPEECH_POLISH_OPENAI_MODEL?.trim() ||
			resolveActivePreferredModelForProvider("openai") ||
			SEED_MODEL_MANIFEST_V2.providerDefaults?.openai ||
			null
		);
	}
	const explicitModel = process.env.DENTAL_SPEECH_POLISH_MODEL?.trim();
	if (explicitModel) return explicitModel;
	return null;
}

function createVisitDraftNeuralConfig(): VisitDraftNeuralConfig {
	// Check either DENTAL_AI_NEURAL_DRAFT or DENTAL_SPEECH_NEURAL_POLISH (default to speech polish setting if ai draft not explicitly set)
	const requested = booleanFromEnv(
		process.env.DENTAL_AI_NEURAL_DRAFT ??
			process.env.DENTAL_SPEECH_NEURAL_POLISH,
	);
	const provider = selectedPolishProvider();
	const baseUrl = baseUrlForProvider(provider);
	const explicitApiKey = apiKeyForProvider(provider);
	const keyProviderId = keyProviderForPolishProvider(provider);
	const modelName = modelForProvider(provider);
	const maxTranscriptChars = numberFromEnv(
		"DENTAL_SPEECH_POLISH_MAX_CHARS",
		8_000,
	);
	const keyPool = keyProviderId
		? getProviderKeyPoolSummary(keyProviderId)
		: null;
	const useSealedDefault = !explicitApiKey && !isDirectProviderFallbackAllowed();
	const hasKey = Boolean(
		useSealedDefault || explicitApiKey || (keyPool && keyPool.availableKeyCount > 0),
	);

	return {
		neuralEnabled:
			requested &&
			provider !== "none" &&
			Boolean(baseUrl && modelName && hasKey),
		provider,
		baseUrl,
		explicitApiKey,
		keyProviderId,
		modelName,
		maxTranscriptChars,
	};
}

async function callOpenAiCompatibleVisitDraft(input: {
	config: VisitDraftNeuralConfig;
	transcript: string;
	specialty: DentalSpecialty;
	apiKey: string;
}): Promise<
	Partial<VisitNoteDraft> & { _rawToothStates?: Record<string, unknown> | null }
> {
	if (!input.config.baseUrl || !input.config.modelName) {
		throw new Error("ИИ-генератор черновика не настроен.");
	}

	const specialtyLabels: Record<DentalSpecialty, string> = {
		therapist: "Терапевт (лечение кариеса, пульпита, периодонтита)",
		orthopedist: "Ортопед (коронки, мостовидные протезы, виниры)",
		surgeon: "Хирург (удаление зубов, разрезы, костная пластика)",
		orthodontist: "Ортодонт (брекеты, элайнеры, прикус)",
		periodontist: "Пародонтолог (лечение десен, кюретаж)",
		hygienist: "Гигиенист (профгигиена, чистка, фторирование)",
		pediatric: "Детский стоматолог",
		implantologist: "Имплантолог (имплантация, синус-лифтинг)",
		radiologist: "Рентгенолог (снимки, КТ)",
		universal: "Общий осмотр",
	};

	let content = "";
	try {
		const completion = await agentRouterClient.createChatCompletion({
			model: input.config.modelName,
			provider: input.config.provider,
			baseUrl: input.config.baseUrl ?? undefined,
			...(input.apiKey ? { apiKey: input.apiKey } : {}),
			temperature: 0.1,
			response_format: { type: "json_object" },
			feature: "visit_draft",
			isByok: Boolean(input.config.explicitApiKey),
			timeoutMs: numberFromEnv("DENTAL_SPEECH_POLISH_TIMEOUT_MS", 30_000),
			messages: [
				{
					role: "system",
					content: `Вы — профессиональный стоматолог-ассистент клиники DENTE.
Ваша задача — преобразовать разговорную диктовку врача по результатам приема в структурированную запись медицинской карты приёма пациента (дневник приёма).

Верните ответ строго в формате JSON со следующими строковыми ключами:
- "complaint": Жалобы пациента простым, но клинически грамотным языком (например, "Жалобы на боли в области 36 зуба...").
- "anamnesis": Анамнез заболевания (когда заболел, динамика, аллергоанамнез, соматический статус). Если информации нет, напишите стандартный опрос для уточнения.
- "objectiveStatus": Объективный статус полости рта и целевого зуба (состояние слизистой, перкуссия, зондирование, состояние твердых тканей зуба).
- "diagnosis": Установленный диагноз с указанием кода МКБ-10 и пораженного зуба (например, "K02.1 Кариес дентина 36 зуба").
- "treatmentPlan": Протокол проведенного лечения (анестезия, коффердам, обработка, пломба/реставрация, полировка, рекомендации).
- "toothStates": Объект, где ключи — номера упомянутых зубов (например, "46", "31"), а значения — строго одно из следующих состояний: "treatment" (лечение прямо сейчас), "planned" (в плане на будущее), "watch" (наблюдение/кариес в пятне), "done" (ранее вылечен, здоров), "missing" (зуб отсутствует/имплант). Верните {} если зубы не упоминались.

Правила:
1. Пишите на грамотном медицинском русском языке.
2. Не придумывайте процедуры, зубы или диагнозы, которых не было в диктовке врача.
3. Сохраняйте все номера зубов (FDI), дозировки анестетиков и названия материалов.`,
				},
				{
					role: "user",
					content: [
						`Специальность врача: ${specialtyLabels[input.specialty] || input.specialty}.`,
						"Преобразуй диктовку приема ниже:",
						input.transcript,
					].join("\n\n"),
				},
			],
		});
		content = completion.choices[0]?.message?.content ?? "";
	} catch (err: unknown) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiQuotaExceededError
		) {
			throw err;
		}
		const httpStatus = extractHttpStatusFromError(err);
		if (httpStatus !== undefined) {
			throw providerHttpError(
				httpStatus,
				"Provider Error",
				err instanceof Error ? err.message : String(err),
			);
		}
		throw err;
	}

	if (typeof content !== "string" || !content.trim()) {
		throw new Error(
			"ИИ-генератор черновика вернул пустой или некорректный ответ.",
		);
	}

	let parsedUnknown: unknown;
	const direct = parseJsonStringSafe(content.trim(), {
		logger,
		provider: input.config.provider,
		model: input.config.modelName,
		operation: "visitDraft:directContent",
	});
	if (direct.ok) {
		parsedUnknown = direct.data;
	} else {
		const match = content.match(/\{[\s\S]*\}/);
		if (!match?.[0]) {
			throw new Error("ИИ-генератор черновика вернул ответ не в формате JSON.");
		}
		const extracted = parseJsonStringSafe(match[0], {
			logger,
			provider: input.config.provider,
			model: input.config.modelName,
			operation: "visitDraft:extractedContent",
		});
		if (!extracted.ok) {
			throw new Error("ИИ-генератор черновика вернул ответ не в формате JSON.");
		}
		parsedUnknown = extracted.data;
	}

	const parsed: ParsedDraft = isPlainRecord(parsedUnknown) ? parsedUnknown : {};

	const restoreOpt = (v: unknown): string | null =>
		typeof v === "string" ? v.trim() : null;

	return {
		complaint: restoreOpt(parsed.complaint),
		anamnesis: restoreOpt(parsed.anamnesis),
		objectiveStatus: restoreOpt(parsed.objectiveStatus),
		diagnosis: restoreOpt(parsed.diagnosis),
		treatmentPlan: restoreOpt(parsed.treatmentPlan),
		_rawToothStates: isPlainRecord(parsed.toothStates)
			? parsed.toothStates
			: null,
	};
}

function getVisitDraftCascadeModels(): Array<{
	provider: SpeechPolishProvider;
	model: string;
}> {
	return resolveGeminiGroqManifestCascade([
		"chairside_fast",
		"clinical_reasoning",
		"clinical_vision",
	]);
}

async function callOpenAiCompatibleVisitDraftWithKeyRotation(input: {
	config: VisitDraftNeuralConfig;
	transcript: string;
	specialty: DentalSpecialty;
}): Promise<
	Partial<VisitNoteDraft> & { _rawToothStates?: Record<string, unknown> | null }
> {
	const activePrivacy = getActiveAiPrivacyContext()?.privacyMode;
	if (activePrivacy === "disabled") {
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_DISABLED",
			"ИИ-генерация черновика отключена политикой клиники.",
			"disabled",
		);
	}
	if (activePrivacy === "rf_only") {
		const rfTarget = resolveConfiguredRfFallbackTarget();
		if (rfTarget) {
			return await callOpenAiCompatibleVisitDraft({
				config: {
					neuralEnabled: true,
					provider: rfTarget.provider,
					baseUrl: rfTarget.baseUrl,
					explicitApiKey: rfTarget.apiKey,
					keyProviderId: null,
					modelName: rfTarget.model,
					maxTranscriptChars: input.config.maxTranscriptChars,
				},
				transcript: input.transcript,
				specialty: input.specialty,
				apiKey: rfTarget.apiKey,
			});
		}
		throw new AiPrivacyBlockedError(
			"AI_PRIVACY_RF_ONLY_BLOCKED",
			"В режиме 152-ФЗ rf_only отсутствует настроенный российский провайдер для ИИ-черновика.",
			"rf_only",
		);
	}

	// Попытка 1: Используем основную настроенную конфигурацию
	const orgScope = resolveCurrentOrganizationId();
	const primaryScope = {
		model: input.config.modelName,
		orgScope,
	};
	const useSealedDefault =
		!input.config.explicitApiKey && !isDirectProviderFallbackAllowed();
	try {
		if (input.config.neuralEnabled) {
			if (useSealedDefault) {
				return await callOpenAiCompatibleVisitDraft({
					...input,
					apiKey: "",
				});
			}
			if (input.config.explicitApiKey) {
				return await callOpenAiCompatibleVisitDraft({
					...input,
					apiKey: input.config.explicitApiKey,
				});
			}
			const keyProviderId = input.config.keyProviderId;
			if (keyProviderId) {
				const triedFingerprints = new Set<string>();
				const maxAttempts = keyRetryLimit(keyProviderId);
				for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
					const keyCandidate = selectProviderKey(
						keyProviderId,
						triedFingerprints,
						"round_robin",
						primaryScope,
					);
					if (!keyCandidate) break;
					triedFingerprints.add(keyCandidate.fingerprint);
					try {
						const result = await callOpenAiCompatibleVisitDraft({
							...input,
							apiKey: keyCandidate.value,
						});
						recordProviderKeySuccess(keyProviderId, keyCandidate, primaryScope);
						return result;
					} catch (error) {
						if (
							error instanceof AiPrivacyBlockedError ||
							error instanceof AiQuotaExceededError
						) {
							throw error;
						}
						recordProviderKeyFailure(keyProviderId, keyCandidate, error, primaryScope);
						if (!shouldTryNextProviderKey(error)) break;
					}
				}
			}
		}
	} catch (primaryError) {
		if (
			primaryError instanceof AiPrivacyBlockedError ||
			primaryError instanceof AiQuotaExceededError ||
			(useSealedDefault && extractHttpStatusFromError(primaryError) === 429)
		) {
			throw primaryError;
		}
		logger.warn(
			{ err: safeLogError(primaryError), provider: input.config.provider, model: input.config.modelName },
			"Сбой основного провайдера ИИ-черновика",
		);
	}

	// Попытка 2: Идем по каскаду моделей
	const directAllowed = isDirectProviderFallbackAllowed();
	for (const fallback of getVisitDraftCascadeModels()) {
		// Пропускаем, если эта же модель только что упала в Попытке 1
		if (
			fallback.provider === input.config.provider &&
			fallback.model === input.config.modelName
		) {
			continue;
		}

		let fallbackKeyProviderId: SpeechGatewayProvider | null = null;
		let fallbackKeyCandidate: SpeechProviderKeyCandidate | null = null;
		const fallbackScope = {
			model: fallback.model,
			orgScope,
		};
		try {
			const fallbackBaseUrl = baseUrlForProvider(fallback.provider, {
				useExplicitBaseUrl: fallback.provider === input.config.provider,
			});
			fallbackKeyProviderId = keyProviderForPolishProvider(
				fallback.provider,
			);
			if (!fallbackBaseUrl) continue;

			if (!directAllowed) {
				const fallbackConfig: VisitDraftNeuralConfig = {
					neuralEnabled: true,
					provider: fallback.provider,
					baseUrl: fallbackBaseUrl,
					explicitApiKey: null,
					keyProviderId: fallbackKeyProviderId,
					modelName: fallback.model,
					maxTranscriptChars: input.config.maxTranscriptChars,
				};
				return await callOpenAiCompatibleVisitDraft({
					config: fallbackConfig,
					transcript: input.transcript,
					specialty: input.specialty,
					apiKey: "",
				});
			}

			if (!fallbackKeyProviderId) continue;
			const triedFingerprints = new Set<string>();
			fallbackKeyCandidate = selectProviderKey(
				fallbackKeyProviderId,
				triedFingerprints,
				"round_robin",
				fallbackScope,
			);
			if (!fallbackKeyCandidate) {
				logger.warn(
					{ provider: fallback.provider },
					"Нет доступных ключей для провайдера в каскаде ИИ-черновика",
				);
				continue;
			}

			const fallbackConfig: VisitDraftNeuralConfig = {
				neuralEnabled: true,
				provider: fallback.provider,
				baseUrl: fallbackBaseUrl,
				explicitApiKey: null,
				keyProviderId: fallbackKeyProviderId,
				modelName: fallback.model,
				maxTranscriptChars: input.config.maxTranscriptChars,
			};

			const result = await callOpenAiCompatibleVisitDraft({
				config: fallbackConfig,
				transcript: input.transcript,
				specialty: input.specialty,
				apiKey: fallbackKeyCandidate.value,
			});

			recordProviderKeySuccess(fallbackKeyProviderId, fallbackKeyCandidate, fallbackScope);
			return result;
		} catch (fallbackError) {
			if (
				fallbackError instanceof AiPrivacyBlockedError ||
				fallbackError instanceof AiQuotaExceededError
			) {
				throw fallbackError;
			}
			if (fallbackKeyProviderId && fallbackKeyCandidate) {
				recordProviderKeyFailure(
					fallbackKeyProviderId,
					fallbackKeyCandidate,
					fallbackError,
					fallbackScope,
				);
			}
			logger.warn(
				{ err: safeLogError(fallbackError), model: fallback.model, provider: fallback.provider },
				"Модель из каскада ИИ-черновика завершилась ошибкой",
			);
		}
	}

	throw new Error(
		"Сбой ИИ-генератора черновика: все модели из каскада фоллбеков завершились ошибкой или лимиты исчерпаны.",
	);
}

function isToothState(state: unknown): state is ToothState {
	return (
		typeof state === "string" &&
		["idle", "watch", "planned", "done", "missing", "treatment"].includes(state)
	);
}

export async function buildVisitDraftFromTranscript(
	transcript: string,
	specialty: DentalSpecialty = "universal",
): Promise<VisitNoteDraft> {
	// 1. Run baseline rule-based parser first (ensures we always have valid quality metrics and fallback texts)
	const baseline = buildRuleBasedVisitDraftFromTranscript(
		transcript,
		specialty,
		{
			sourceLabel: "Серверный локальный парсер правил",
		},
	);

	const config = createVisitDraftNeuralConfig();
	if (!config.neuralEnabled) {
		return baseline;
	}

	if (transcript.trim().length > config.maxTranscriptChars) {
		baseline.warnings.push(
			"ИИ-генерация черновика пропущена: текст длиннее настроенного лимита.",
		);
		return baseline;
	}

	try {
		const neural = await callOpenAiCompatibleVisitDraftWithKeyRotation({
			config,
			transcript,
			specialty,
		});

		// Inject structured AI tooth states into quality object if present
		const finalQuality = baseline.quality ? { ...baseline.quality } : undefined;
		if (neural._rawToothStates && finalQuality) {
			const parsedStates: Record<string, ToothState> = {};
			for (const [code, state] of Object.entries(neural._rawToothStates)) {
				if (isToothState(state)) {
					parsedStates[code] = state;
				}
			}
			if (Object.keys(parsedStates).length > 0) {
				finalQuality.detectedToothStates = parsedStates;
				// Also sync detectedToothCodes to be a superset of the explicit AI states
				finalQuality.detectedToothCodes = Array.from(
					new Set([
						...(finalQuality.detectedToothCodes || []),
						...Object.keys(parsedStates),
					]),
				);
			}
		}

		// Merge neural outputs with baseline fallbacks if any field is empty or missing
		return {
			complaint: neural.complaint || baseline.complaint,
			anamnesis: neural.anamnesis || baseline.anamnesis,
			objectiveStatus: neural.objectiveStatus || baseline.objectiveStatus,
			diagnosis: neural.diagnosis || baseline.diagnosis,
			treatmentPlan: neural.treatmentPlan || baseline.treatmentPlan,
			quality: finalQuality,
			warnings: [
				`Черновик дневника приёма сформирован ИИ (${config.modelName}). Требуется обязательная проверка врачом.`,
				...(baseline.warnings || []).filter(
					(w) => !w.includes("черновик собран по профилю специальности"),
				),
			],
		};
	} catch (error) {
		const message =
			error instanceof Error ? error.message : String(error ?? "");
		baseline.warnings.push(
			`ИИ-генерация черновика не выполнена, применен локальный разбор: ${message}`,
		);
		return baseline;
	}
}
