/**
 * neuralCommentaryCascade.ts — Omni-Gateway Multi-Provider Neural Commentary Cascade
 */

import type {
	SpeechGatewayProvider,
	TreatmentPlanValidateAndCommentRequest,
} from "@dental/shared";
import {
	numberFromEnv,
	providerHttpError,
	selectProviderKey,
} from "../../speech/keyPool.js";
import type { DeterministicClinicalValidationResult } from "./clinicalValidator.js";
import type { calculateDeterministicFinancialArgumentation } from "./financialArgumentation.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	getActiveAiPrivacyContext,
	type AiPrivacyMode,
} from "../privacy/index.js";
import { agentRouterClient } from "../agentRouterClient.js";
import { extractHttpStatusFromError } from "../router/rfProviderAdapters.js";
import {
	isCircuitBreakerOpenError,
	outboundCircuitBreakerRegistry,
	type OutboundCircuitBreakerRegistry,
} from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	isPlainRecord,
	parseJsonStringSafe,
} from "../../lib/safeHttpJson.js";
import {
	isDirectProviderFallbackAllowed,
	isLocalOnlyTarget,
	resolveSealedGatewayBaseUrl,
} from "../sealedGatewayTransport.js";

const logger = createApiLogger("neuralCommentaryCascade");

export type NeuralCommentaryProvider =
	| "groq"
	| "gemini"
	| "gigachat"
	| "yandexgpt"
	| "ollama";

export interface NeuralCommentaryCascadeEntry {
	provider: NeuralCommentaryProvider;
	model: string;
	keyProviderId?: SpeechGatewayProvider | undefined;
	baseUrl: string;
	isRfCompliant: boolean;
	circuitKey: string;
}

export const GLOBAL_AI_MODEL_CASCADE: readonly NeuralCommentaryCascadeEntry[] = [
	// 1. High-speed Primary: Gemini 3.5 Flash-Lite
	{
		provider: "gemini",
		model: "gemini-3.5-flash-lite",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 2. High-speed Fallback 1: Gemini 3.1 Flash-Lite
	{
		provider: "gemini",
		model: "gemini-3.1-flash-lite",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 3. Gemini 3.6 Flash
	{
		provider: "gemini",
		model: "gemini-3.6-flash",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 4. Gemini 3.8 Flash
	{
		provider: "gemini",
		model: "gemini-3.8-flash",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 5. Gemini 3.7 Flash
	{
		provider: "gemini",
		model: "gemini-3.7-flash",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 6. Gemini 3.5 Flash
	{
		provider: "gemini",
		model: "gemini-3.5-flash",
		keyProviderId: "google_speech",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
		isRfCompliant: false,
		circuitKey: "ai_commentary:gemini",
	},
	// 7. Live Groq Fallback 1: openai/gpt-oss-120b
	{
		provider: "groq",
		model: "openai/gpt-oss-120b",
		keyProviderId: "groq_whisper",
		baseUrl: "https://api.groq.com/openai/v1",
		isRfCompliant: false,
		circuitKey: "ai_commentary:groq",
	},
	// 8. Live Groq Fallback 2: qwen/qwen3.8-27b
	{
		provider: "groq",
		model: "qwen/qwen3.8-27b",
		keyProviderId: "groq_whisper",
		baseUrl: "https://api.groq.com/openai/v1",
		isRfCompliant: false,
		circuitKey: "ai_commentary:groq",
	},
];

export const RF_MODEL_CASCADE: readonly NeuralCommentaryCascadeEntry[] = [
	{
		provider: "gigachat",
		model: "GigaChat-Pro",
		baseUrl: "https://gigachat.devices.sberbank.ru/api/v1",
		isRfCompliant: true,
		circuitKey: "ai_commentary:gigachat",
	},
	{
		provider: "yandexgpt",
		model: "yandexgpt",
		baseUrl: "https://llm.api.cloud.yandex.net/foundationModels/v1",
		isRfCompliant: true,
		circuitKey: "ai_commentary:yandexgpt",
	},
];

export const AI_MODEL_CASCADE: NeuralCommentaryCascadeEntry[] = [
	...GLOBAL_AI_MODEL_CASCADE,
	...RF_MODEL_CASCADE,
];

export function buildRfCommentaryEntries(
	env: NodeJS.ProcessEnv = process.env,
): NeuralCommentaryCascadeEntry[] {
	const entries: NeuralCommentaryCascadeEntry[] = [];
	const localUrl = env.LOCAL_LLM_BASE_URL?.trim();
	if (localUrl) {
		entries.push({
			provider: "ollama",
			model: env.LOCAL_LLM_MODEL?.trim() || "llama3.1:8b",
			baseUrl: localUrl,
			isRfCompliant: true,
			circuitKey: "ai_commentary:ollama",
		});
	}
	entries.push(
		{
			provider: "gigachat",
			model: env.GIGACHAT_MODEL?.trim() || "GigaChat-Pro",
			baseUrl:
				env.GIGACHAT_BASE_URL?.trim() ||
				"https://gigachat.devices.sberbank.ru/api/v1",
			isRfCompliant: true,
			circuitKey: "ai_commentary:gigachat",
		},
		{
			provider: "yandexgpt",
			model: env.YANDEX_GPT_MODEL?.trim() || "yandexgpt",
			baseUrl:
				env.YANDEX_GPT_BASE_URL?.trim() ||
				"https://llm.api.cloud.yandex.net/foundationModels/v1",
			isRfCompliant: true,
			circuitKey: "ai_commentary:yandexgpt",
		},
	);
	return entries;
}

/**
 * Resolves the effective commentary provider cascade respecting 152-ФЗ `rf_only`
 * and RKN/TSPU resilience (global Groq/Gemini -> RF GigaChat/YandexGPT/Ollama).
 */
export function resolveNeuralCommentaryCascade(options?: {
	privacyMode?: AiPrivacyMode | undefined;
	env?: NodeJS.ProcessEnv | undefined;
}): NeuralCommentaryCascadeEntry[] {
	const env = options?.env ?? process.env;
	const privacyMode =
		options?.privacyMode ?? getActiveAiPrivacyContext()?.privacyMode;
	const rfEntries = buildRfCommentaryEntries(env);
	if (privacyMode === "rf_only") {
		return rfEntries.map((entry) => {
			if (
				entry.provider === "ollama" ||
				isLocalOnlyTarget(entry.provider, entry.baseUrl) ||
				isDirectProviderFallbackAllowed(env)
			) {
				return entry;
			}
			return {
				...entry,
				baseUrl: resolveSealedGatewayBaseUrl({ privacyMode: "rf_only", env }),
			};
		});
	}
	const directAllowed = isDirectProviderFallbackAllowed(env);
	const globalEntries = directAllowed
		? GLOBAL_AI_MODEL_CASCADE
		: GLOBAL_AI_MODEL_CASCADE.map((entry) => ({
				...entry,
				baseUrl: resolveSealedGatewayBaseUrl({ privacyMode: "anonymized_cloud", env }),
			}));
	const mappedRfEntries = directAllowed
		? rfEntries
		: rfEntries.map((entry) => {
				if (entry.provider === "ollama" || isLocalOnlyTarget(entry.provider, entry.baseUrl)) {
					return entry;
				}
				return {
					...entry,
					baseUrl: resolveSealedGatewayBaseUrl({ privacyMode: "rf_only", env }),
				};
			});
	return [...globalEntries, ...mappedRfEntries];
}

export function resolveCascadeEntryApiKey(
	entry: NeuralCommentaryCascadeEntry,
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	if (entry.provider === "ollama") {
		if (!env.LOCAL_LLM_BASE_URL?.trim()) return null;
		return env.LOCAL_LLM_API_KEY?.trim() || "ollama";
	}
	if (entry.provider === "gigachat") {
		return env.GIGACHAT_API_KEY?.trim() || null;
	}
	if (entry.provider === "yandexgpt") {
		return env.YANDEX_GPT_API_KEY?.trim() || null;
	}
	if (entry.provider === "groq") {
		const direct = env.GROQ_API_KEY?.trim();
		if (direct) return direct;
	} else if (entry.provider === "gemini") {
		const direct = env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim();
		if (direct) return direct;
	}
	if (entry.keyProviderId) {
		const pooled = selectProviderKey(entry.keyProviderId, new Set());
		if (pooled?.value) return pooled.value;
	}
	return null;
}

export function buildTreatmentPlanPrompt(
	request: TreatmentPlanValidateAndCommentRequest,
	deterministicValidation: DeterministicClinicalValidationResult,
	deterministicFinance: ReturnType<
		typeof calculateDeterministicFinancialArgumentation
	>,
): { system: string; user: string } {
	const system = `Вы — главный клинический эксперт, челюстно-лицевой хирург и ведущий врач-стоматолог клиники DENTE.
Ваша цель — провести глубокий клинический аудит плана лечения по стандартам СтАР и составить понятный, заботливый, аргументированный комментарий для презентации пациенту у кресла.

СТРОГИЕ ПРАВИЛА:
1. КЛИНИЧЕСКАЯ ВАЛИДАЦИЯ:
   - Проверьте соответствие анатомии зубов по стандарту FDI (11..48): резцы/клыки (1 канал), премоляры (1-2 канала), моляры (3-4 канала).
   - Обязательно выделите депульпированные жевательные зубы без коронок (риск раскола корня).
   - Проверьте последовательность: Санация и Гигиена -> Хирургия и Имплантация -> Ортопедия и Протезирование.
2. ПРЕЗЕНТАЦИЯ ПАЦИЕНТУ («МАТЕМАТИКА ЗДОРОВЬЯ»):
   - Используйте яркие, понятные метафоры:
     * Кариес = "скрытая полость под прочной эмалью, как подгнившая балка внутри стены".
     * Пульпит = "воспаление нерва — пожар внутри зуба, требующий бережного тушения и пломбирования под микроскопом".
     * Имплантация = "создание нового титанового корня взамен утраченного — сохраняет кость и предотвращает смещение соседних зубов".
     * Коронка на депульпированный зуб = "защитный шлем для хрупкого зуба, предохраняющий от раскола".
   - Экономический аргумент: лечить кариес сейчас (~6 000 ₽) в 6 раз дешевле эндодонтии с коронкой (~35 000 ₽) и в 10 раз дешевле имплантации (~70 000+ ₽).
3. ФИНАНСОВАЯ АРГУМЕНТАЦИЯ:
   - Налоговый вычет 13% (Код 01 до 150к, Код 02 без ограничений).
   - Рассрочка 0% без переплат.
   - Поэтапная оплата 30/40/30.
4. ФОРМАТ ОТВЕТА:
   - СТРОГО валидный JSON в соответствии со структурой Response! Без markdown разметки вокруг JSON.`;

	const user = `Данные плана лечения:
Врач: ${request.doctorFullName || "Врач-стоматолог DENTE"} (${request.doctorSpecialty || "Стоматолог общей практики"})
Пациент: ${request.patientContext?.patientName?.trim() || "—"} (Диагноз: ${request.patientContext?.diagnosisSummary || "Санация полости рта"})
Общая стоимость: ${deterministicFinance.totalRub.toLocaleString("ru-RU")} ₽
Целевой бюджет: ${request.targetBudgetRub ? `${request.targetBudgetRub.toLocaleString("ru-RU")} ₽` : "Не ограничен"}
Пользовательский запрос: ${request.userPrompt || "Комплексный аудит и комментарий для пациента"}

Этапы лечения:
${request.stages.map((s) => `Этап ${s.stageNumber}: ${s.title} (${s.totalRub} ₽, ${s.estimatedWeeks || 2} нед.)
  Услуги:
${s.items.map((it) => `    * [Зуб ${it.toothNumber || "—"}] ${it.code804n ? `${it.code804n} ` : ""}${it.name} — ${it.priceRub} ₽ (${it.materials || "стандарт"})`).join("\n")}`).join("\n\n")}

Предварительные детерминированные проверки:
- Статус соответствия: ${deterministicValidation.overallStatus} (${deterministicValidation.complianceScorePercent}%)
- Критические предупреждения: ${deterministicValidation.criticalWarnings.join("; ") || "нет"}
- Рекомендации: ${deterministicValidation.clinicalRecommendations.join("; ") || "нет"}
- Налоговый вычет: ${deterministicFinance.ndflDeduction.totalRefundRub} ₽ (чистая цена: ${deterministicFinance.ndflDeduction.netPriceWithRefundRub} ₽)

Сформируйте полный JSON ответ.`;

	return { system, user };
}

export interface NeuralTreatmentPlanLlmResponse {
	clinicalValidation?: {
		criticalWarnings?: string[];
		clinicalRecommendations?: string[];
	};
	chairsideCommentary?: {
		patientFriendlySummary?: string;
		urgencyArgument?: string;
		hygieneAndCareAdvice?: string;
		stageByStageExplanation?: Array<{
			stageNumber: number;
			stageTitle: string;
			plainRussianDescription: string;
			patientBenefit: string;
		}>;
	};
	copilotSuggestions?: {
		budgetOptimizationAdvice?: string;
		suggestedModifications?: Array<{
			type: string;
			title: string;
			description: string;
			estimatedDeltaRub: number;
		}>;
	};
	[key: string]: unknown;
}

function toStringArray(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	return value.filter((item): item is string => typeof item === "string");
}

function toNeuralTreatmentPlanLlmResponse(
	raw: Record<string, unknown>,
): NeuralTreatmentPlanLlmResponse {
	const result: NeuralTreatmentPlanLlmResponse = {};
	for (const [key, value] of Object.entries(raw)) {
		if (
			key !== "clinicalValidation" &&
			key !== "chairsideCommentary" &&
			key !== "copilotSuggestions"
		) {
			result[key] = value;
		}
	}

	if (isPlainRecord(raw.clinicalValidation)) {
		const criticalWarnings = toStringArray(
			raw.clinicalValidation.criticalWarnings,
		);
		const clinicalRecommendations = toStringArray(
			raw.clinicalValidation.clinicalRecommendations,
		);
		result.clinicalValidation = {
			...(criticalWarnings ? { criticalWarnings } : {}),
			...(clinicalRecommendations ? { clinicalRecommendations } : {}),
		};
	}

	if (isPlainRecord(raw.chairsideCommentary)) {
		const rawStages = Array.isArray(
			raw.chairsideCommentary.stageByStageExplanation,
		)
			? raw.chairsideCommentary.stageByStageExplanation
					.filter(isPlainRecord)
					.map((stage) => ({
						stageNumber:
							typeof stage.stageNumber === "number" ? stage.stageNumber : 0,
						stageTitle:
							typeof stage.stageTitle === "string" ? stage.stageTitle : "",
						plainRussianDescription:
							typeof stage.plainRussianDescription === "string"
								? stage.plainRussianDescription
								: "",
						patientBenefit:
							typeof stage.patientBenefit === "string"
								? stage.patientBenefit
								: "",
					}))
			: undefined;

		result.chairsideCommentary = {
			...(typeof raw.chairsideCommentary.patientFriendlySummary === "string"
				? {
						patientFriendlySummary:
							raw.chairsideCommentary.patientFriendlySummary,
					}
				: {}),
			...(typeof raw.chairsideCommentary.urgencyArgument === "string"
				? { urgencyArgument: raw.chairsideCommentary.urgencyArgument }
				: {}),
			...(typeof raw.chairsideCommentary.hygieneAndCareAdvice === "string"
				? {
						hygieneAndCareAdvice:
							raw.chairsideCommentary.hygieneAndCareAdvice,
					}
				: {}),
			...(rawStages ? { stageByStageExplanation: rawStages } : {}),
		};
	}

	if (isPlainRecord(raw.copilotSuggestions)) {
		const rawMods = Array.isArray(raw.copilotSuggestions.suggestedModifications)
			? raw.copilotSuggestions.suggestedModifications
					.filter(isPlainRecord)
					.map((mod) => ({
						type: typeof mod.type === "string" ? mod.type : "",
						title: typeof mod.title === "string" ? mod.title : "",
						description:
							typeof mod.description === "string" ? mod.description : "",
						estimatedDeltaRub:
							typeof mod.estimatedDeltaRub === "number"
								? mod.estimatedDeltaRub
								: 0,
					}))
			: undefined;

		result.copilotSuggestions = {
			...(typeof raw.copilotSuggestions.budgetOptimizationAdvice === "string"
				? {
						budgetOptimizationAdvice:
							raw.copilotSuggestions.budgetOptimizationAdvice,
					}
				: {}),
			...(rawMods ? { suggestedModifications: rawMods } : {}),
		};
	}

	return result;
}

export interface CallLlmJsonOptions {
	circuitBreaker?: OutboundCircuitBreakerRegistry | undefined;
	circuitKey?: string | undefined;
	completionExecutor?: typeof agentRouterClient.createChatCompletion | undefined;
}

export async function callLlmJson(
	systemPrompt: string,
	userPrompt: string,
	providerInfo: {
		provider: string;
		model: string;
		baseUrl?: string | undefined;
		keyProviderId?: SpeechGatewayProvider | undefined;
		circuitKey?: string | undefined;
	},
	apiKey: string,
	knownPiiNames?: readonly (string | null | undefined)[] | undefined,
	options?: CallLlmJsonOptions | undefined,
): Promise<NeuralTreatmentPlanLlmResponse> {
	const breaker = options?.circuitBreaker ?? outboundCircuitBreakerRegistry;
	const circuitKey =
		options?.circuitKey ??
		providerInfo.circuitKey ??
		`ai_commentary:${providerInfo.provider}`;
	const executeCompletion =
		options?.completionExecutor ??
		agentRouterClient.createChatCompletion.bind(agentRouterClient);
	const timeoutMs = numberFromEnv("DENTAL_SPEECH_POLISH_TIMEOUT_MS", 45_000);

	let content = "";
	try {
		const outcome = await breaker.execute<
			| { kind: "ok"; content: string }
			| { kind: "policy_error"; error: AiPrivacyBlockedError | AiQuotaExceededError }
		>(
			circuitKey,
			async () => {
				try {
					const completion = await executeCompletion({
						model: providerInfo.model,
						provider: providerInfo.provider,
						baseUrl: providerInfo.baseUrl,
						...(apiKey ? { apiKey } : {}),
						temperature: 0.2,
						response_format: { type: "json_object" },
						feature: "treatment_plan_commentary",
						knownPiiNames,
						timeoutMs,
						messages: [
							{ role: "system", content: systemPrompt },
							{ role: "user", content: userPrompt },
						],
					});
					return {
						kind: "ok",
						content: completion.choices[0]?.message?.content ?? "",
					};
				} catch (innerErr: unknown) {
					if (
						innerErr instanceof AiPrivacyBlockedError ||
						innerErr instanceof AiQuotaExceededError
					) {
						return { kind: "policy_error", error: innerErr };
					}
					throw innerErr;
				}
			},
			{
				failureThreshold: 2,
				resetTimeoutMs: 30_000,
				requestTimeoutMs: timeoutMs,
			},
		);

		if (outcome.kind === "policy_error") {
			throw outcome.error;
		}
		content = outcome.content;
	} catch (err: unknown) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiQuotaExceededError ||
			isCircuitBreakerOpenError(err)
		) {
			throw err;
		}
		const httpStatus = extractHttpStatusFromError(err);
		if (httpStatus !== undefined) {
			logger.warn(
				{
					statusCode: httpStatus,
					provider: providerInfo.provider,
					model: providerInfo.model,
					operation: "callLlmJson:httpError",
				},
				"Failed to parse HTTP response JSON",
			);
			throw providerHttpError(
				httpStatus,
				"Provider Error",
				err instanceof Error ? err.message : String(err),
			);
		}
		if (
			err instanceof Error &&
			err.message.toLowerCase().includes("invalid json chat completion payload")
		) {
			logger.warn(
				{
					err,
					provider: providerInfo.provider,
					model: providerInfo.model,
					operation: "callLlmJson:responseJson",
				},
				"Malformed JSON chat completion payload from AI provider",
			);
			throw new Error("ИИ вернул пустой или некорректный ответ.");
		}
		throw err;
	}

	if (typeof content !== "string" || !content.trim()) {
		throw new Error("ИИ вернул пустой или некорректный ответ.");
	}

	let parsedValue: unknown;
	const direct = parseJsonStringSafe(content.trim(), {
		logger,
		provider: providerInfo.provider,
		model: providerInfo.model,
		operation: "callLlmJson:directContent",
	});
	if (direct.ok) {
		parsedValue = direct.data;
	} else {
		const match = content.match(/\{[\s\S]*\}/);
		if (!match?.[0]) {
			throw new Error("Ответ модели не содержит валидного JSON.");
		}
		const extracted = parseJsonStringSafe(match[0], {
			logger,
			provider: providerInfo.provider,
			model: providerInfo.model,
			operation: "callLlmJson:extractedContent",
		});
		if (!extracted.ok) {
			throw new Error("Ответ модели не содержит валидного JSON.");
		}
		parsedValue = extracted.data;
	}

	if (!isPlainRecord(parsedValue)) {
		throw new Error("Ответ модели не содержит валидного JSON.");
	}

	return toNeuralTreatmentPlanLlmResponse(parsedValue);
}

export interface RunNeuralCommentaryCascadeResult {
	response: NeuralTreatmentPlanLlmResponse;
	modelUsed: string;
	providerUsed: NeuralCommentaryProvider;
	isRfCompliant: boolean;
	attemptedProviders: NeuralCommentaryProvider[];
}

/**
 * Executes the multi-provider commentary cascade with OutboundCircuitBreaker protection
 * and automatic failover to RF providers (GigaChat / YandexGPT / Ollama).
 * In `rf_only` mode, foreign providers (Groq / Gemini) are never attempted.
 */
export async function runNeuralCommentaryCascade(input: {
	systemPrompt: string;
	userPrompt: string;
	knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	privacyMode?: AiPrivacyMode | undefined;
	env?: NodeJS.ProcessEnv | undefined;
	circuitBreaker?: OutboundCircuitBreakerRegistry | undefined;
	completionExecutor?: typeof agentRouterClient.createChatCompletion | undefined;
}): Promise<RunNeuralCommentaryCascadeResult | null> {
	const env = input.env ?? process.env;
	const cascade = resolveNeuralCommentaryCascade({
		privacyMode: input.privacyMode,
		env,
	});
	const attemptedProviders: NeuralCommentaryProvider[] = [];
	const breaker = input.circuitBreaker ?? outboundCircuitBreakerRegistry;

	const directAllowed = isDirectProviderFallbackAllowed(env);
	for (const entry of cascade) {
		const isLocalEntry =
			entry.provider === "ollama" || isLocalOnlyTarget(entry.provider, entry.baseUrl);
		const useSealedDefault = !directAllowed && !isLocalEntry;
		const candidateApiKey = useSealedDefault
			? ""
			: resolveCascadeEntryApiKey(entry, env);
		if (!useSealedDefault && !candidateApiKey) continue;

		if (breaker.getState(entry.circuitKey) === "OPEN") {
			logger.warn(
				{
					provider: entry.provider,
					model: entry.model,
					circuitKey: entry.circuitKey,
				},
				"Skipping commentary provider because OutboundCircuitBreaker is OPEN",
			);
			continue;
		}

		attemptedProviders.push(entry.provider);
		try {
			const parsedJson = await callLlmJson(
				input.systemPrompt,
				input.userPrompt,
				entry,
				candidateApiKey ?? "",
				input.knownPiiNames,
				{
					circuitBreaker: breaker,
					circuitKey: entry.circuitKey,
					completionExecutor: input.completionExecutor,
				},
			);
			return {
				response: parsedJson,
				modelUsed: entry.model,
				providerUsed: entry.provider,
				isRfCompliant: entry.isRfCompliant,
				attemptedProviders,
			};
		} catch (llmError: unknown) {
			const status = extractHttpStatusFromError(llmError);
			if (
				llmError instanceof AiPrivacyBlockedError ||
				llmError instanceof AiQuotaExceededError ||
				(useSealedDefault && status === 429)
			) {
				throw llmError;
			}
			logger.warn(
				{
					err: safeLogError(llmError),
					provider: entry.provider,
					model: entry.model,
					circuitKey: entry.circuitKey,
				},
				"TreatmentPlan AI Validator Cascade Error — failing over to next provider",
			);
		}
	}

	return null;
}
