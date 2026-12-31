import {
	buildRuleBasedVisitDraftFromTranscript,
	type DentalSpecialty,
	normalizeDentalSpeechTranscript,
	type SpeechGatewayProvider,
	type SpeechTranscriptPolishRequest,
	type SpeechTranscriptPolishResponse,
} from "@dental/shared";
import {
	getProviderKeyPoolSummary,
	keyRetryLimit,
	providerHttpError,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	SpeechProviderRequestError,
	sanitizeProviderErrorMessage,
	selectProviderKey,
	shouldTryNextProviderKey,
} from "./keyPool.js";
import {
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	isRfOrLocalAiTarget,
	resolveClinicAiPrivacyPolicy,
	resolveCurrentOrganizationId,
	type AiPrivacyMode,
} from "../ai/privacy/index.js";
import { agentRouterClient } from "../ai/agentRouterClient.js";
import {
	extractHttpStatusFromError,
	resolveConfiguredRfFallbackTarget,
} from "../ai/router/rfProviderAdapters.js";
import {
	resolveActivePreferredModelForProvider,
	resolveGeminiGroqManifestCascade,
	resolvePreferredManifestModel,
} from "../ai/router/manifestCascadeHelper.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import {
	isDirectSpeechFallbackAllowed,
	resolveSpeechPolishBaseUrl,
} from "./speechGatewayResolver.js";

const logger = createApiLogger("speechPolish");

type SpeechPolishProvider =
	| "none"
	| "openai"
	| "groq"
	| "gemini"
	| "custom"
	| "yandexgpt"
	| "gigachat"
	| "ollama";

type SpeechPolishConfig = {
	deterministicEnabled: true;
	neuralEnabled: boolean;
	provider: SpeechPolishProvider;
	providerLabel: string;
	baseUrl: string | null;
	usesSealedGateway: boolean;
	explicitApiKey: string | null;
	keyProviderId: SpeechGatewayProvider | null;
	modelName: string | null;
	maxTranscriptChars: number;
	warnings: string[];
};

const polishProviderLabels: Record<SpeechPolishProvider, string> = {
	none: "Только локальный парсер правил",
	openai: "серверная очистка диктовки",
	groq: "быстрая серверная очистка диктовки",
	gemini: "очистка диктовки",
	custom: "очистка диктовки через сервер клиники",
	yandexgpt: "очистка диктовки (РФ контур)",
	gigachat: "очистка диктовки (РФ контур)",
	ollama: "локальная очистка диктовки",
};

function booleanFromEnv(value: string | undefined): boolean {
	return ["1", "true", "yes", "on"].includes(
		(value ?? "").trim().toLowerCase(),
	);
}

function numberFromEnv(name: string, fallback: number): number {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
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
	options?: {
		readonly isByok?: boolean | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
	},
): { readonly url: string; readonly usesSealedGateway: boolean } | null {
	const resolved = resolveSpeechPolishBaseUrl({
		provider,
		explicitBaseUrl: process.env.DENTAL_SPEECH_POLISH_BASE_URL,
		isByok: options?.isByok,
		privacyMode: options?.privacyMode,
	});
	return resolved
		? { url: resolved.url, usesSealedGateway: resolved.usesSealedGateway }
		: null;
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
		const resolved =
			process.env.DENTAL_SPEECH_POLISH_GEMINI_MODEL?.trim() ||
			process.env.DENTAL_SPEECH_POLISH_MODEL?.trim() ||
			resolvePreferredManifestModel([
				"chairside_fast",
				"clinical_reasoning",
				"clinical_vision",
			], "gemini");
		if (!resolved) {
			logger.warn(
				{ provider },
				"Active ModelManifestV2 has no eligible Gemini model for speech polish",
			);
		}
		return resolved;
	}
	if (provider === "groq") {
		const resolved =
			process.env.DENTAL_SPEECH_POLISH_GROQ_MODEL?.trim() ||
			resolvePreferredManifestModel(["chairside_fast", "clinical_reasoning"], "groq");
		if (!resolved) {
			logger.warn(
				{ provider },
				"Active ModelManifestV2 has no eligible Groq model for speech polish",
			);
		}
		return resolved;
	}
	if (provider === "openai") {
		const resolved =
			process.env.DENTAL_SPEECH_POLISH_OPENAI_MODEL?.trim() ||
			resolveActivePreferredModelForProvider("openai");
		if (!resolved) {
			logger.warn(
				{ provider },
				"Active ModelManifestV2 has no eligible OpenAI model for speech polish",
			);
		}
		return resolved;
	}
	const explicitModel = process.env.DENTAL_SPEECH_POLISH_MODEL?.trim();
	if (explicitModel) return explicitModel;
	return null;
}

function speechPolishFailureReason(error: unknown): string {
	if (error instanceof SpeechProviderRequestError) {
		if (error.timedOut) return "серверная очистка не ответила вовремя";
		if (error.rateLimited || error.statusCode === 429)
			return "серверная очистка временно ограничила запросы";
		if (error.statusCode === 401 || error.statusCode === 403)
			return "серверный доступ к очистке отклонен";
		if (error.statusCode && error.statusCode >= 500)
			return "у сервиса очистки временный сбой";
		if (error.statusCode) return "сервис очистки отклонил запрос";
	}
	const message = sanitizeProviderErrorMessage(
		error instanceof Error ? error.message : String(error ?? ""),
	).toLowerCase();
	if (
		/fetch failed|network|econnreset|econnrefused|etimedout|timeout|socket|terminated|temporar|dns|enotfound/.test(
			message,
		)
	) {
		return "нет устойчивого соединения с сервисом очистки";
	}
	return "серверная очистка не вернула готовый текст";
}

function createSpeechPolishConfig(): SpeechPolishConfig {
	const requested = booleanFromEnv(process.env.DENTAL_SPEECH_NEURAL_POLISH);
	const provider = selectedPolishProvider();
	const explicitApiKey = apiKeyForProvider(provider);
	const resolvedBase = baseUrlForProvider(provider, {
		isByok: Boolean(explicitApiKey),
	});
	const baseUrl = resolvedBase?.url ?? null;
	const usesSealedGateway = resolvedBase?.usesSealedGateway ?? false;
	const keyProviderId = keyProviderForPolishProvider(provider);
	const modelName = modelForProvider(provider);
	const maxTranscriptChars = numberFromEnv(
		"DENTAL_SPEECH_POLISH_MAX_CHARS",
		8_000,
	);
	const keyPool = keyProviderId
		? getProviderKeyPoolSummary(keyProviderId)
		: null;
	const hasKey = Boolean(
		usesSealedGateway ||
			explicitApiKey ||
			(keyPool && keyPool.availableKeyCount > 0),
	);
	const warnings: string[] = [];

	if (!requested) {
		warnings.push(
			"Дополнительная очистка диктовки отключена; работает локальный стоматологический разбор.",
		);
	} else if (provider === "none" || !baseUrl || !modelName) {
		warnings.push(
			"Дополнительная очистка диктовки запрошена, но серверный маршрут не настроен полностью.",
		);
	} else if (!hasKey) {
		warnings.push(
			keyPool && keyPool.configuredKeyCount > 0
				? "Дополнительная очистка диктовки запрошена, но все серверные доступы временно на паузе."
				: "Дополнительная очистка диктовки запрошена, но серверный доступ не настроен.",
		);
	} else if (usesSealedGateway) {
		warnings.push(
			"Дополнительная очистка диктовки использует защищённый шлюз без передачи ключей клиенту.",
		);
	} else if (explicitApiKey) {
		warnings.push(
			"Дополнительная очистка диктовки использует отдельный серверный доступ; браузеру он не показывается.",
		);
	} else if (keyPool?.rotationEnabled) {
		warnings.push(
			`Резерв серверной очистки диктовки активен: доступно ${keyPool.availableKeyCount}/${keyPool.configuredKeyCount} маршрутов.`,
		);
	}

	return {
		deterministicEnabled: true,
		neuralEnabled:
			requested &&
			provider !== "none" &&
			Boolean(baseUrl && modelName && hasKey),
		provider,
		providerLabel: polishProviderLabels[provider],
		baseUrl,
		usesSealedGateway,
		explicitApiKey,
		keyProviderId,
		modelName,
		maxTranscriptChars,
		warnings,
	};
}

export function getSpeechPolishPolicy() {
	const config = createSpeechPolishConfig();
	return {
		deterministicEnabled: config.deterministicEnabled,
		neuralEnabled: config.neuralEnabled,
		providerLabel: config.providerLabel,
		modelName: config.modelName,
		maxTranscriptChars: config.maxTranscriptChars,
		warnings: config.warnings,
	};
}

function contentToString(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((item) => {
			if (typeof item === "string") return item;
			if (isPlainRecord(item) && typeof item.text === "string") {
				return item.text;
			}
			return "";
		})
		.join("");
}

function parseJsonObject(text: string): Record<string, unknown> {
	const trimmed = text.trim();
	const direct: unknown = JSON.parse(trimmed);
	if (!isPlainRecord(direct)) {
		throw new Error(
			"Дополнительная очистка диктовки вернула нечитаемый структурированный ответ.",
		);
	}
	return direct;
}

function safeParseJsonObject(text: string): Record<string, unknown> {
	try {
		return parseJsonObject(text);
	} catch {
		const match = text.match(/\{[\s\S]*\}/);
		if (!match?.[0])
			throw new Error(
				"Дополнительная очистка диктовки вернула нечитаемый структурированный ответ.",
			);
		return parseJsonObject(match[0]);
	}
}

function uniqueStrings(values: string[]): string[] {
	return Array.from(
		new Set(
			values
				.map((value) => sanitizeProviderErrorMessage(value).trim())
				.filter(Boolean),
		),
	);
}

function normalizeWarnings(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter(
			(item): item is string =>
				typeof item === "string" && item.trim().length > 0,
		)
		.slice(0, 8);
}

function extractToothCodes(text: string): string[] {
	return uniqueStrings(
		text.match(
			/\b(?:1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])\b/g,
		) ?? [],
	);
}

function extractDiagnosisCodes(text: string): string[] {
	return uniqueStrings(
		text.toUpperCase().match(/\bK(?:0[0-9]|1[0-4])(?:\.[0-9A-Z]+)?\b/g) ?? [],
	);
}

function addedTokens(before: string[], after: string[]): string[] {
	const known = new Set(before);
	return after.filter((item) => !known.has(item));
}

function safetyCheckNeuralPolish(
	source: string,
	result: string,
): { ok: boolean; warnings: string[] } {
	const warnings: string[] = [];
	const sourceLength = source.trim().length;
	const resultLength = result.trim().length;

	if (!result.trim()) {
		return {
			ok: false,
			warnings: ["Дополнительная очистка диктовки вернула пустой текст."],
		};
	}
	if (sourceLength > 80 && resultLength < sourceLength * 0.45) {
		return {
			ok: false,
			warnings: [
				"Дополнительная очистка диктовки удалила слишком много текста; сохранен локальный вариант.",
			],
		};
	}
	if (resultLength > Math.max(sourceLength * 1.7, sourceLength + 600)) {
		return {
			ok: false,
			warnings: [
				"Дополнительная очистка диктовки слишком расширила текст; сохранен локальный вариант.",
			],
		};
	}

	const addedTeeth = addedTokens(
		extractToothCodes(source),
		extractToothCodes(result),
	);
	if (addedTeeth.length) {
		return {
			ok: false,
			warnings: [
				`Дополнительная очистка диктовки добавила номера зубов ${addedTeeth.join(", ")}; сохранен локальный вариант.`,
			],
		};
	}

	const addedDiagnoses = addedTokens(
		extractDiagnosisCodes(source),
		extractDiagnosisCodes(result),
	);
	if (addedDiagnoses.length) {
		return {
			ok: false,
			warnings: [
				`Дополнительная очистка диктовки добавила коды диагноза ${addedDiagnoses.join(", ")}; сохранен локальный вариант.`,
			],
		};
	}

	warnings.push(
		"Дополнительная очистка диктовки принята после проверок длины, зубов и диагнозов; проверка врачом все равно обязательна.",
	);
	return { ok: true, warnings };
}

async function callOpenAiCompatiblePolish(input: {
	config: SpeechPolishConfig;
	transcript: string;
	specialty: DentalSpecialty;
	apiKey?: string | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	signal?: AbortSignal | undefined;
}): Promise<{ normalizedTranscript: string; warnings: string[] }> {
	if (!input.config.baseUrl || !input.config.modelName) {
		throw new Error("Дополнительная очистка диктовки не настроена.");
	}

	const isSealed = input.config.usesSealedGateway && !input.config.explicitApiKey;
	let content = "";
	try {
		const completion = await agentRouterClient.createChatCompletion({
			organizationId: input.organizationId ?? undefined,
			userId: input.userId ?? undefined,
			model: input.config.modelName,
			provider: input.config.provider,
			baseUrl: input.config.baseUrl,
			...(isSealed
				? { enforceSealedRelay: true, isByok: false }
				: {
						apiKey: input.apiKey,
						isByok: Boolean(input.config.explicitApiKey),
					}),
			temperature: 0,
			response_format: { type: "json_object" },
			feature: "speech_polish",
			timeoutMs: numberFromEnv("DENTAL_SPEECH_POLISH_TIMEOUT_MS", 30_000),
			...(input.signal ? { signal: input.signal } : {}),
			messages: [
				{
					role: "system",
					content: [
						"You are a cautious dental transcription editor for Russian dental dictation. Return strict JSON only.",
						"Fix punctuation, casing, obvious speech-to-text dental spelling errors, and layout formatting. Do NOT add new clinical facts, diagnoses, teeth, or treatments.",
						"Apply these corrections for common STT errors:",
						"- коффердам (not кофе дам or кофердам)",
						"- перкуссия (not дискуссия or экскурсия)",
						"- фиссуры / фиссура (not фигуры or фисуры)",
						"- рецессия (not репрессия)",
						"- депульпация / депульпирование (not депопуляция)",
						"- периодонтит, пульпит, кариес, зондирование, орально, вестибулярно, дистально, медиально.",
						"- КЛКТ, ОПТГ, RVG, ЭОД.",
						"Convert spoken Russian FDI tooth forms to digits when clear (e.g., 'три шесть' near tooth mentions becomes '36', 'зуб один один' becomes 'зуб 11').",
						"Ensure section headers like 'Жалобы:', 'Анамнез:', 'Объективно:', 'Диагноз:', 'Проведено:' or 'Лечение:', 'Рекомендации:' are on new lines if dictated.",
					].join(" "),
				},
				{
					role: "user",
					content: [
						`Dental specialty: ${input.specialty}.`,
						"Return JSON with keys normalizedTranscript and warnings.",
						"Rewrite only the text below:",
						input.transcript,
					].join("\n\n"),
				},
			],
		});
		content = contentToString(completion.choices[0]?.message?.content);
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

	const parsed = safeParseJsonObject(content);
	if (typeof parsed.normalizedTranscript !== "string") {
		throw new Error(
			"Дополнительная очистка диктовки вернула ответ без готового текста.",
		);
	}

	return {
		normalizedTranscript: parsed.normalizedTranscript.trim(),
		warnings: normalizeWarnings(parsed.warnings),
	};
}

function getSpeechPolishCascadeModels(): Array<{
	provider: SpeechPolishProvider;
	model: string;
}> {
	return resolveGeminiGroqManifestCascade([
		"chairside_fast",
		"clinical_reasoning",
		"clinical_vision",
	]);
}

async function callOpenAiCompatiblePolishWithKeyRotation(input: {
	config: SpeechPolishConfig;
	transcript: string;
	specialty: DentalSpecialty;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	privacyMode?: AiPrivacyMode | undefined;
	signal?: AbortSignal | undefined;
}): Promise<{ normalizedTranscript: string; warnings: string[]; modelUsed: string }> {
	const effectivePrivacyMode =
		input.privacyMode ?? getActiveAiPrivacyContext()?.privacyMode;
	if (effectivePrivacyMode === "disabled") {
		assertAiPrivacyAllowsOutbound("disabled", input.config.provider, input.config.baseUrl ?? undefined);
	}
	if (effectivePrivacyMode === "rf_only") {
		const rfTarget = resolveConfiguredRfFallbackTarget();
		if (rfTarget) {
			const res = await callOpenAiCompatiblePolish({
				config: {
					deterministicEnabled: true,
					neuralEnabled: true,
					provider: rfTarget.provider,
					providerLabel: polishProviderLabels[rfTarget.provider],
					baseUrl: rfTarget.baseUrl,
					usesSealedGateway: false,
					explicitApiKey: rfTarget.apiKey,
					keyProviderId: null,
					modelName: rfTarget.model,
					maxTranscriptChars: input.config.maxTranscriptChars,
					warnings: [],
				},
				transcript: input.transcript,
				specialty: input.specialty,
				apiKey: rfTarget.apiKey,
				organizationId: input.organizationId,
				userId: input.userId,
				signal: input.signal,
			});
			return { ...res, modelUsed: rfTarget.model };
		}
		if (
			input.config.neuralEnabled &&
			input.config.explicitApiKey &&
			isRfOrLocalAiTarget(input.config.provider, input.config.baseUrl ?? undefined)
		) {
			const res = await callOpenAiCompatiblePolish({
				...input,
				apiKey: input.config.explicitApiKey,
			});
			return { ...res, modelUsed: input.config.modelName ?? input.config.provider };
		}
		// Strictly forbid falling through to foreign Gemini/Groq cascade in rf_only mode.
		assertAiPrivacyAllowsOutbound(
			"rf_only",
			input.config.provider,
			input.config.baseUrl ?? undefined,
		);
	}

	let primaryError: unknown = null;
	// Попытка 1: Используем основную настроенную конфигурацию
	try {
		if (input.config.neuralEnabled) {
			if (input.config.usesSealedGateway && !input.config.explicitApiKey) {
				const res = await callOpenAiCompatiblePolish({
					...input,
					apiKey: undefined,
				});
				return { ...res, modelUsed: input.config.modelName ?? input.config.provider };
			}
			if (input.config.explicitApiKey) {
				const res = await callOpenAiCompatiblePolish({
					...input,
					apiKey: input.config.explicitApiKey,
				});
				return { ...res, modelUsed: input.config.modelName ?? input.config.provider };
			}
			const keyProviderId = input.config.keyProviderId;
			if (keyProviderId) {
				const triedFingerprints = new Set<string>();
				const maxAttempts = keyRetryLimit(keyProviderId);
				for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
					const keyCandidate = selectProviderKey(
						keyProviderId,
						triedFingerprints,
					);
					if (!keyCandidate) break;
					triedFingerprints.add(keyCandidate.fingerprint);
					try {
						const result = await callOpenAiCompatiblePolish({
							...input,
							apiKey: keyCandidate.value,
						});
						recordProviderKeySuccess(keyProviderId, keyCandidate);
						if (attempt > 0) {
							result.warnings.push(
								`Дополнительная очистка диктовки восстановилась после резервной попытки ${attempt + 1}.`,
							);
						}
						return { ...result, modelUsed: input.config.modelName ?? input.config.provider };
					} catch (error) {
						if (
							input.signal?.aborted ||
							error instanceof AiPrivacyBlockedError ||
							error instanceof AiQuotaExceededError
						) {
							throw error;
						}
						recordProviderKeyFailure(keyProviderId, keyCandidate, error);
						if (!shouldTryNextProviderKey(error)) break;
					}
				}
			}
		}
	} catch (err) {
		if (
			err instanceof AiPrivacyBlockedError ||
			err instanceof AiQuotaExceededError
		) {
			throw err;
		}
		primaryError = err;
		logger.warn(
			{ err: safeLogError(err), provider: input.config.provider, model: input.config.modelName },
			"Сбой основного провайдера очистки диктовки",
		);
	}

	// Попытка 2: Идем по динамическому каскаду моделей из активного ModelManifestV2
	for (const fallback of getSpeechPolishCascadeModels()) {
		if (input.signal?.aborted) break;
		// Пропускаем, если эта же модель только что упала в Попытке 1
		if (
			fallback.provider === input.config.provider &&
			fallback.model === input.config.modelName
		) {
			continue;
		}

		try {
			const sameProviderAsPrimary =
				fallback.provider === input.config.provider;
			const reusableByokKey = sameProviderAsPrimary
				? input.config.explicitApiKey
				: null;
			const fallbackBase = baseUrlForProvider(fallback.provider, {
				privacyMode: effectivePrivacyMode,
				isByok: Boolean(reusableByokKey),
			});
			const fallbackKeyProviderId = keyProviderForPolishProvider(
				fallback.provider,
			);
			if (!fallbackBase) continue;

			if (fallbackBase.usesSealedGateway) {
				// Keep explicitApiKey null on the Sealed Gateway path so callOpenAiCompatiblePolish
				// preserves isSealed=true / enforceSealedRelay=true and never leaks BYOK to the relay.
				const fallbackConfig: SpeechPolishConfig = {
					deterministicEnabled: true,
					neuralEnabled: true,
					provider: fallback.provider,
					providerLabel: polishProviderLabels[fallback.provider],
					baseUrl: fallbackBase.url,
					usesSealedGateway: true,
					explicitApiKey: null,
					keyProviderId: fallbackKeyProviderId,
					modelName: fallback.model,
					maxTranscriptChars: input.config.maxTranscriptChars,
					warnings: [],
				};
				const result = await callOpenAiCompatiblePolish({
					config: fallbackConfig,
					transcript: input.transcript,
					specialty: input.specialty,
					organizationId: input.organizationId,
					userId: input.userId,
					signal: input.signal,
				});
				result.warnings.push(
					`Текст очищен через резервную модель ${fallback.model} (${fallback.provider}).`,
				);
				return { ...result, modelUsed: fallback.model };
			}

			if (reusableByokKey) {
				const fallbackConfig: SpeechPolishConfig = {
					deterministicEnabled: true,
					neuralEnabled: true,
					provider: fallback.provider,
					providerLabel: polishProviderLabels[fallback.provider],
					baseUrl: fallbackBase.url,
					usesSealedGateway: false,
					explicitApiKey: reusableByokKey,
					keyProviderId: fallbackKeyProviderId,
					modelName: fallback.model,
					maxTranscriptChars: input.config.maxTranscriptChars,
					warnings: [],
				};
				const result = await callOpenAiCompatiblePolish({
					config: fallbackConfig,
					transcript: input.transcript,
					specialty: input.specialty,
					apiKey: reusableByokKey,
					organizationId: input.organizationId,
					userId: input.userId,
					signal: input.signal,
				});
				result.warnings.push(
					`Текст очищен через резервную модель ${fallback.model} (${fallback.provider}).`,
				);
				return { ...result, modelUsed: fallback.model };
			}

			if (!isDirectSpeechFallbackAllowed() || !fallbackKeyProviderId) continue;

			const triedFingerprints = new Set<string>();
			const keyCandidate = selectProviderKey(
				fallbackKeyProviderId,
				triedFingerprints,
			);
			if (!keyCandidate) {
				logger.warn(
					{ provider: fallback.provider },
					"Нет доступных ключей для провайдера в каскаде очистки диктовки",
				);
				continue;
			}

			const fallbackConfig: SpeechPolishConfig = {
				deterministicEnabled: true,
				neuralEnabled: true,
				provider: fallback.provider,
				providerLabel: polishProviderLabels[fallback.provider],
				baseUrl: fallbackBase.url,
				usesSealedGateway: false,
				explicitApiKey: null,
				keyProviderId: fallbackKeyProviderId,
				modelName: fallback.model,
				maxTranscriptChars: input.config.maxTranscriptChars,
				warnings: [],
			};

			const result = await callOpenAiCompatiblePolish({
				config: fallbackConfig,
				transcript: input.transcript,
				specialty: input.specialty,
				apiKey: keyCandidate.value,
				organizationId: input.organizationId,
				userId: input.userId,
				signal: input.signal,
			});

			recordProviderKeySuccess(fallbackKeyProviderId, keyCandidate);
			result.warnings.push(
				`Текст очищен через резервную модель ${fallback.model} (${fallback.provider}).`,
			);
			return { ...result, modelUsed: fallback.model };
		} catch (fallbackError) {
			if (
				fallbackError instanceof AiPrivacyBlockedError ||
				fallbackError instanceof AiQuotaExceededError
			) {
				throw fallbackError;
			}
			logger.warn(
				{ err: safeLogError(fallbackError), model: fallback.model, provider: fallback.provider },
				"Модель из каскада завершилась ошибкой",
			);
		}
	}

	if (primaryError) {
		throw primaryError;
	}
	throw new Error(
		"Сбой серверной очистки диктовки: все модели из каскада фоллбеков завершились ошибкой или лимиты исчерпаны.",
	);
}

export async function polishSpeechTranscript(
	input: SpeechTranscriptPolishRequest,
	options?: {
		readonly organizationId?: string | null | undefined;
		readonly userId?: string | null | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<SpeechTranscriptPolishResponse> {
	const deterministic = normalizeDentalSpeechTranscript(
		input.transcript,
		input.specialty,
	);
	let normalizedTranscript = deterministic.normalizedText;
	let polishMode: "deterministic" | "deterministic_neural" = "deterministic";
	let modelName: string | null = null;
	const neuralWarnings: string[] = [];

	const effectiveOrgId = resolveCurrentOrganizationId(options?.organizationId);
	const privacyPolicy = await resolveClinicAiPrivacyPolicy(effectiveOrgId);
	const config = createSpeechPolishConfig();
	if (config.neuralEnabled && privacyPolicy.privacyMode === "disabled") {
		neuralWarnings.push(
			"Дополнительная серверная очистка диктовки отключена политикой 152-ФЗ клиники (режим: disabled); сохранен локальный разбор.",
		);
	} else if (config.neuralEnabled) {
		if (normalizedTranscript.length > config.maxTranscriptChars) {
			neuralWarnings.push(
				"Дополнительная очистка диктовки пропущена: расшифровка длиннее настроенного лимита.",
			);
		} else {
			try {
				const neural = await callOpenAiCompatiblePolishWithKeyRotation({
					config,
					transcript: normalizedTranscript,
					specialty: input.specialty,
					organizationId: effectiveOrgId,
					userId: options?.userId ?? null,
					privacyMode: privacyPolicy.privacyMode,
					signal: options?.signal,
				});
				const safety = safetyCheckNeuralPolish(
					normalizedTranscript,
					neural.normalizedTranscript,
				);
				neuralWarnings.push(...neural.warnings, ...safety.warnings);
				if (safety.ok) {
					normalizedTranscript = neural.normalizedTranscript;
					polishMode = "deterministic_neural";
					modelName = neural.modelUsed;
				}
			} catch (error) {
				if (error instanceof AiPrivacyBlockedError) {
					neuralWarnings.push(
						`Дополнительная очистка диктовки заблокирована политикой 152-ФЗ (${error.privacyMode}); сохранен локальный текст.`,
					);
				} else if (error instanceof AiQuotaExceededError) {
					neuralWarnings.push(
						"Дополнительная очистка диктовки пропущена: исчерпана месячная квота ИИ клиники; сохранен локальный текст.",
					);
				} else {
					const message = speechPolishFailureReason(error);
					neuralWarnings.push(
						`Дополнительная очистка диктовки не выполнена; сохранен локальный текст: ${message}`,
					);
				}
			}
		}
	}

	const finalNormalization = normalizeDentalSpeechTranscript(
		normalizedTranscript,
		input.specialty,
	);
	const draft = buildRuleBasedVisitDraftFromTranscript(
		finalNormalization.normalizedText,
		input.specialty,
		{
			sourceLabel:
				polishMode === "deterministic_neural"
					? "Полировка речи: нейросеть + локальные правила"
					: "Полировка речи: локальные правила",
		},
	);

	return {
		rawTranscript: deterministic.rawText,
		normalizedTranscript: finalNormalization.normalizedText,
		changedPhrases: uniqueStrings([
			...deterministic.changedPhrases,
			...finalNormalization.changedPhrases,
		]),
		warnings: uniqueStrings([
			...deterministic.warnings,
			...finalNormalization.warnings,
			...neuralWarnings,
		]),
		polishMode,
		modelName,
		neuralWarnings: uniqueStrings(neuralWarnings),
		draft,
	};
}
