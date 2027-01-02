import type {
	DentalSpecialty,
	SpeechChunkUploadInput,
	SpeechGatewayProvider,
	SpeechTranscriptionResponse,
	SpeechTranscriptionStatus,
} from "@dental/shared";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { buildDentalSttPrompt } from "../dentalPrompt.js";
import { getActiveDefaultGeminiBidiModel } from "../geminiBidi/types.js";
import { transcribeWithGeminiLiveStt } from "../geminiLiveStt.js";
import {
	resolveActiveCloudflareWhisperModel,
	resolveActiveDeepgramSttModel,
	resolveActiveGeminiSpeechMultimodalModel,
	resolveActiveGroqWhisperModel,
	resolveActiveOpenAiSttModel,
} from "../../ai/router/manifestCascadeHelper.js";
import {
	fetchWithProviderTimeout,
	getProviderKeyPoolSummary,
	keyRetryLimit,
	providerHttpError,
	providerKeyCount,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	shouldTryNextProviderKey,
	SpeechProviderRequestError,
} from "../keyPool.js";
import {
	buildSealedSpeechAuthHeaders,
	resolveSpeechAudioTranscriptionsEndpoint,
	resolveSpeechGeminiBatchEndpoint,
} from "../speechGatewayResolver.js";
import { recordSpeechTranscriptionChunk } from "../storage.js";
import { transcribeAssemblyAi } from "./assemblyAiClient.js";
import {
	confidenceFromWhisperLogprob,
	decodeBase64Audio,
	fileNameForMime,
	isHallucinatedTranscript,
	normalizeLanguage,
	publicProviderFailureReason,
	publicSpeechProviderFailure,
} from "./audioBufferUtils.js";
import {
	cloudflareAccountId,
	isLocalSpeechProvider,
	isWiredServerProvider,
	localSpeechApiKey,
	localSpeechTimeoutMs,
	localSpeechTranscribeUrl,
	providerConfigMissingEnvVars,
} from "./localBridgeProbe.js";
import { getSpeechGatewayStatus } from "./speechSessionManager.js";
import { buildSpeechTranscriptionQuality } from "./transcriptionQuality.js";
import {
	providerLabels,
	type ProviderTranscript,
	SpeechAsyncJobTimeoutError,
} from "./types.js";
import { transcribeLocalVoskBridge } from "./voskClient.js";
import {
	resolveSaluteSpeechConfig,
	resolveYandexSpeechKitConfig,
	transcribeSaluteSpeech,
	transcribeYandexSpeechKit,
} from "./rfSttProviders.js";
import {
	assertAiPrivacyAllowsOutbound,
	assertAiQuotaAvailable,
	isRfOrLocalAiTarget,
	isValidPrivacyOrgUuid,
	recordAiUsage,
	releaseAiQuotaReservation,
	resolveClinicAiPrivacyPolicy,
	resolveCurrentOrganizationId,
	runWithAiPrivacyContext,
} from "../../ai/privacy/index.js";

const logger = createApiLogger("speechTranscriptionEngine");

function extractGeminiCandidateText(payload: Record<string, unknown>): string | undefined {
	if (!Array.isArray(payload.candidates)) return undefined;
	const firstCandidate = payload.candidates[0];
	if (!isPlainRecord(firstCandidate) || !isPlainRecord(firstCandidate.content)) {
		return undefined;
	}
	if (!Array.isArray(firstCandidate.content.parts)) return undefined;
	const firstPart = firstCandidate.content.parts[0];
	if (!isPlainRecord(firstPart)) return undefined;
	return typeof firstPart.text === "string" ? firstPart.text : undefined;
}

export async function transcribeOpenAiCompatible(input: {
	endpoint: string;
	apiKey?: string | null;
	model: string;
	audio: Buffer;
	mimeType: string;
	language: string;
	responseFormat?: "json" | "verbose_json";
	prompt?: string | null;
	timeoutMs?: number;
	extraHeaders?: Record<string, string> | undefined;
	providerHint?: string | undefined;
	signal?: AbortSignal | undefined;
}): Promise<ProviderTranscript> {
	const form = new FormData();
	form.append(
		"file",
		new Blob([new Uint8Array(input.audio)], { type: input.mimeType }),
		fileNameForMime(input.mimeType),
	);
	form.append("model", input.model);
	if (input.providerHint) form.append("provider", input.providerHint);
	form.append("language", normalizeLanguage(input.language));
	form.append("response_format", input.responseFormat ?? "json");
	if (input.prompt?.trim()) form.append("prompt", input.prompt.trim());

	const headers: Record<string, string> = { ...(input.extraHeaders ?? {}) };
	if (input.apiKey?.trim()) {
		headers.Authorization = `Bearer ${input.apiKey.trim()}`;
	}

	const response = await fetchWithProviderTimeout(
		input.endpoint,
		{
			method: "POST",
			headers,
			body: form,
		},
		input.timeoutMs,
		input.signal ? { signal: input.signal } : undefined,
	);
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "OpenAI-Compatible STT",
		operation: "transcribe",
	});
	const payload = isPlainRecord(parsedJson.data) ? parsedJson.data : null;
	if (!response.ok) {
		throw providerHttpError(
			response.status,
			response.statusText,
			extractResponseErrorMessage(parsedJson.data, parsedJson.rawText),
		);
	}
	if (parsedJson.parseFailed || !payload) {
		throw new SpeechProviderRequestError(
			"OpenAI-compatible STT returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}

	const segments = Array.isArray(payload.segments)
		? payload.segments.filter(isPlainRecord)
		: [];
	const segmentWarnings: string[] = [];
	const segmentAvgLogprobs = segments
		.map((segment) => segment.avg_logprob)
		.filter((value): value is number => typeof value === "number");
	const noSpeechSegments = segments.filter(
		(segment) =>
			typeof segment.no_speech_prob === "number" && segment.no_speech_prob > 0.6,
	).length;
	const compressedSegments = segments.filter(
		(segment) =>
			typeof segment.compression_ratio === "number" &&
			segment.compression_ratio > 2.4,
	).length;
	if (noSpeechSegments) {
		segmentWarnings.push(
			`${noSpeechSegments} фрагмент(ов) похожи на тишину; проверьте, не попал ли в запись пустой участок.`,
		);
	}
	if (compressedSegments) {
		segmentWarnings.push(
			`${compressedSegments} фрагмент(ов) похожи на сжатый или повторяющийся звук; проверьте текст перед сохранением.`,
		);
	}

	return {
		text: typeof payload.text === "string" ? payload.text.trim() : "",
		confidence: confidenceFromWhisperLogprob(segmentAvgLogprobs),
		warnings: segmentWarnings,
	};
}

export async function transcribeLocalWhisperBridge(input: {
	audio: Buffer;
	mimeType: string;
	language: string;
}): Promise<ProviderTranscript> {
	const endpoint = localSpeechTranscribeUrl("local_whisper");
	if (!endpoint) {
		throw new Error(
			"Локальный модуль Whisper.cpp не настроен: укажите адрес локального модуля в серверных настройках клиники.",
		);
	}

	const result = await transcribeOpenAiCompatible({
		endpoint,
		apiKey: localSpeechApiKey("local_whisper"),
		model:
			process.env.DENTAL_LOCAL_WHISPER_MODEL ??
			process.env.WHISPER_CPP_MODEL ??
			"whisper.cpp",
		audio: input.audio,
		mimeType: input.mimeType,
		language: input.language,
		responseFormat: "verbose_json",
		timeoutMs: localSpeechTimeoutMs(),
	});
	result.warnings.push(
		"Использован локальный модуль Whisper.cpp; текст нужно проверить, потому что точность зависит от размера и настроек локальной модели.",
	);
	return result;
}

export async function transcribeDeepgram(input: {
	apiKey?: string | undefined;
	audio: Buffer;
	mimeType: string;
	language: string;
	specialty?: DentalSpecialty | null;
	source?: SpeechChunkUploadInput["source"];
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	signal?: AbortSignal | undefined;
}): Promise<ProviderTranscript> {
	const language = normalizeLanguage(input.language);
	const route = resolveSpeechAudioTranscriptionsEndpoint({
		provider: "deepgram_streaming",
		isByok: input.isByok,
		privacyMode: input.privacyMode,
	});
	if (route.usesSealedGateway) {
		return transcribeOpenAiCompatible({
			endpoint: route.url,
			model: resolveActiveDeepgramSttModel(),
			providerHint: "deepgram_streaming",
			audio: input.audio,
			mimeType: input.mimeType,
			language,
			extraHeaders: buildSealedSpeechAuthHeaders(route),
			signal: input.signal,
		});
	}
	const url = new URL(route.url);
	url.searchParams.set("model", resolveActiveDeepgramSttModel());
	url.searchParams.set("language", language);
	url.searchParams.set("smart_format", "true");
	url.searchParams.set("punctuate", "true");

	const response = await fetchWithProviderTimeout(
		url,
		{
			method: "POST",
			headers: {
				Authorization: `Token ${input.apiKey ?? ""}`,
				"Content-Type": input.mimeType,
			},
			body: new Uint8Array(input.audio),
		},
		undefined,
		input.signal ? { signal: input.signal } : undefined,
	);
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Deepgram",
		operation: "transcribe",
	});
	const payload = isPlainRecord(parsedJson.data) ? parsedJson.data : null;
	if (!response.ok) {
		throw providerHttpError(
			response.status,
			response.statusText,
			extractResponseErrorMessage(parsedJson.data, parsedJson.rawText),
		);
	}
	if (parsedJson.parseFailed || !payload) {
		throw new SpeechProviderRequestError(
			"Deepgram returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}
	const results = isPlainRecord(payload.results) ? payload.results : null;
	const firstChannel =
		results && Array.isArray(results.channels) && isPlainRecord(results.channels[0])
			? results.channels[0]
			: null;
	const alternative =
		firstChannel &&
		Array.isArray(firstChannel.alternatives) &&
		isPlainRecord(firstChannel.alternatives[0])
			? firstChannel.alternatives[0]
			: null;
	return {
		text:
			alternative && typeof alternative.transcript === "string"
				? alternative.transcript.trim()
				: "",
		confidence:
			alternative && typeof alternative.confidence === "number"
				? alternative.confidence
				: null,
		warnings: [],
	};
}

export async function transcribeCloudflareWhisper(input: {
	apiKey?: string | undefined;
	audio: Buffer;
	mimeType: string;
	language?: string | undefined;
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	signal?: AbortSignal | undefined;
}): Promise<ProviderTranscript> {
	const accountId = cloudflareAccountId();
	const model = resolveActiveCloudflareWhisperModel();
	const route = resolveSpeechAudioTranscriptionsEndpoint({
		provider: "cloudflare_whisper",
		isByok: input.isByok,
		privacyMode: input.privacyMode,
		cloudflareAccountId: accountId,
		cloudflareModel: model,
	});
	if (route.usesSealedGateway) {
		return transcribeOpenAiCompatible({
			endpoint: route.url,
			model,
			providerHint: "cloudflare_whisper",
			audio: input.audio,
			mimeType: input.mimeType,
			language: input.language ?? "ru",
			extraHeaders: buildSealedSpeechAuthHeaders(route),
			signal: input.signal,
		});
	}
	if (!accountId) {
		throw new Error(
			"Cloudflare Workers AI Whisper не настроен полностью: заполните недостающий пункт в серверных настройках распознавания.",
		);
	}

	const response = await fetchWithProviderTimeout(
		route.url,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${input.apiKey ?? ""}`,
				"Content-Type": input.mimeType || "application/octet-stream",
			},
			body: new Uint8Array(input.audio),
		},
		undefined,
		input.signal ? { signal: input.signal } : undefined,
	);
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Cloudflare Workers AI Whisper",
		operation: "transcribe",
	});
	const payload = isPlainRecord(parsedJson.data) ? parsedJson.data : null;
	if (!response.ok || payload?.success === false) {
		throw providerHttpError(
			response.status,
			response.statusText,
			extractResponseErrorMessage(parsedJson.data, parsedJson.rawText),
		);
	}
	if (parsedJson.parseFailed || !payload) {
		throw new SpeechProviderRequestError(
			"Cloudflare Workers AI Whisper returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}

	const result = isPlainRecord(payload.result) ? payload.result : payload;
	return {
		text: typeof result.text === "string" ? result.text.trim() : "",
		confidence: null,
		warnings: [],
	};
}

export async function transcribeGeminiMultimodal(input: {
	apiKey?: string | undefined;
	audio: Buffer;
	mimeType: string;
	language: string;
	prompt?: string | null;
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	signal?: AbortSignal | undefined;
}): Promise<ProviderTranscript> {
	const model = resolveActiveGeminiSpeechMultimodalModel();
	const route = resolveSpeechGeminiBatchEndpoint({
		model,
		isByok: input.isByok,
		privacyMode: input.privacyMode,
	});
	const targetUrl = new URL(route.url);
	const trimmedApiKey = input.apiKey?.trim() ?? "";

	const baseMimeType = input.mimeType.split(";")[0] || "audio/webm";
	const base64Audio = input.audio.toString("base64");

	const textPrompt = `Transcribe the following audio accurately in ${input.language}. Do not add any conversational filler. ${input.prompt ?? ""}`;

	const response = await fetchWithProviderTimeout(
		targetUrl.toString(),
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(!route.usesSealedGateway && trimmedApiKey
					? { "x-goog-api-key": trimmedApiKey }
					: {}),
				...buildSealedSpeechAuthHeaders(route),
			},
			body: JSON.stringify({
				contents: [
					{
						parts: [
							{ text: textPrompt },
							{ inline_data: { mime_type: baseMimeType, data: base64Audio } },
						],
					},
				],
				generationConfig: {
					temperature: 0.1,
				},
			}),
		},
		undefined,
		input.signal ? { signal: input.signal } : undefined,
	);

	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Google Gemini Multimodal",
		model,
		operation: "transcribe",
	});
	const payload = isPlainRecord(parsedJson.data) ? parsedJson.data : null;
	if (!response.ok) {
		throw providerHttpError(
			response.status,
			response.statusText,
			extractResponseErrorMessage(parsedJson.data, parsedJson.rawText) ||
				(payload ? JSON.stringify(payload) : undefined),
		);
	}
	if (parsedJson.parseFailed || !payload) {
		throw new SpeechProviderRequestError(
			`Invalid response format from Gemini: ${parsedJson.rawText.slice(0, 200) || "invalid JSON"}`,
			{ statusCode: 502, retryable: true },
		);
	}

	const text = extractGeminiCandidateText(payload);
	if (typeof text !== "string") {
		throw new Error(
			`Invalid response format from Gemini: ${JSON.stringify(payload)}`,
		);
	}

	const cleanText = text.trim();
	return {
		text: cleanText,
		confidence: null,
		warnings: [],
	};
}

export async function transcribeWithProvider(input: {
	providerId: SpeechGatewayProvider;
	audio: Buffer;
	mimeType: string;
	language: string;
	specialty?: DentalSpecialty | null;
	source?: SpeechChunkUploadInput["source"];
	abortSignal?: AbortSignal;
	isByok?: boolean | undefined;
	privacyMode?: "disabled" | "rf_only" | "anonymized_cloud" | undefined;
	organizationId?: string | null | undefined;
	/** Канал для сообщений, которые обязаны дойти до врача даже на отказе распознавания. */
	warnings: string[];
}): Promise<ProviderTranscript> {
	const resolvedOrgScope = resolveCurrentOrganizationId(input.organizationId);
	if (input.providerId === "local_whisper") {
		return transcribeLocalWhisperBridge({
			audio: input.audio,
			mimeType: input.mimeType,
			language: input.language,
		});
	}
	if (input.providerId === "vosk_local") {
		return transcribeLocalVoskBridge({
			audio: input.audio,
			mimeType: input.mimeType,
			language: input.language,
			specialty: input.specialty ?? null,
			...(input.source ? { source: input.source } : {}),
		});
	}
	if (input.providerId === "on_device_stt") {
		throw new Error(
			`${providerLabels.on_device_stt} не выполняется на сервере API. Используйте серверный поток распознавания или локальный мост.`,
		);
	}

	if (
		input.providerId === "groq_whisper" ||
		input.providerId === "openai_transcribe" ||
		input.providerId === "deepgram_streaming" ||
		input.providerId === "cloudflare_whisper"
	) {
		const sealedAudioRoute = resolveSpeechAudioTranscriptionsEndpoint({
			provider: input.providerId,
			isByok: input.isByok,
			privacyMode: input.privacyMode,
		});
		if (sealedAudioRoute.usesSealedGateway) {
			const prompt =
				input.providerId === "groq_whisper" || input.providerId === "openai_transcribe"
					? buildDentalSttPrompt({
							providerId: input.providerId,
							specialty: input.specialty ?? null,
							source: input.source ?? "visit",
						})
					: null;
			const model =
				input.providerId === "groq_whisper"
					? resolveActiveGroqWhisperModel({
							preferEnvVars: ["GROQ_STT_MODEL", "GROQ_WHISPER_MODEL"],
						})
					: input.providerId === "openai_transcribe"
						? resolveActiveOpenAiSttModel()
						: input.providerId === "deepgram_streaming"
							? resolveActiveDeepgramSttModel()
							: resolveActiveCloudflareWhisperModel();
			return transcribeOpenAiCompatible({
				endpoint: sealedAudioRoute.url,
				model,
				providerHint: input.providerId,
				audio: input.audio,
				mimeType: input.mimeType,
				language: input.language,
				...(input.providerId === "groq_whisper" ? { responseFormat: "verbose_json" as const } : {}),
				prompt,
				extraHeaders: buildSealedSpeechAuthHeaders(sealedAudioRoute),
				signal: input.abortSignal,
			});
		}
	}

	if (input.providerId === "google_speech" || input.providerId === "gemini_transcribe_live") {
		const sealedGoogleRoute = resolveSpeechGeminiBatchEndpoint({
			model:
				input.providerId === "gemini_transcribe_live"
					? getActiveDefaultGeminiBidiModel()
					: resolveActiveGeminiSpeechMultimodalModel(),
			isByok: input.isByok,
			privacyMode: input.privacyMode,
		});
		if (sealedGoogleRoute.usesSealedGateway) {
			if (input.providerId === "google_speech") {
				const prompt = buildDentalSttPrompt({
					providerId: "google_speech",
					specialty: input.specialty ?? null,
					source: input.source ?? "visit",
				});
				return transcribeGeminiMultimodal({
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					prompt,
					isByok: input.isByok,
					privacyMode: input.privacyMode,
					signal: input.abortSignal,
				});
			}
			return transcribeWithGeminiLiveStt({
				audio: input.audio,
				mimeType: input.mimeType,
				specialty: input.specialty ?? null,
				language: input.language,
				organizationId: resolvedOrgScope,
				config: {
					providerId: "gemini_transcribe_live",
					organizationId: resolvedOrgScope,
				},
			});
		}
	}

	if (!providerKeyCount(input.providerId)) {
		throw new Error(
			`Для ${providerLabels[input.providerId]} не настроен серверный доступ. До подключения врач может использовать локальный текст или браузерную диктовку.`,
		);
	}
	const missingConfigEnvVars = providerConfigMissingEnvVars(input.providerId);
	if (missingConfigEnvVars.length) {
		throw new Error(
			`${providerLabels[input.providerId]}: не хватает серверных настроек (${missingConfigEnvVars.length})`,
		);
	}

	const activeModelForKeyScope =
		input.providerId === "groq_whisper"
			? resolveActiveGroqWhisperModel({
					preferEnvVars: ["GROQ_STT_MODEL", "GROQ_WHISPER_MODEL"],
				})
			: input.providerId === "openai_transcribe"
				? resolveActiveOpenAiSttModel()
				: input.providerId === "deepgram_streaming"
					? resolveActiveDeepgramSttModel()
					: input.providerId === "cloudflare_whisper"
						? resolveActiveCloudflareWhisperModel()
						: input.providerId === "google_speech"
							? resolveActiveGeminiSpeechMultimodalModel()
							: input.providerId === "gemini_transcribe_live"
								? getActiveDefaultGeminiBidiModel()
								: input.providerId;
	const keyScopeOptions = {
		model: activeModelForKeyScope,
		orgScope: resolvedOrgScope,
	};

	const triedFingerprints = new Set<string>();
	const maxAttempts = keyRetryLimit(input.providerId);
	let lastError: unknown = null;

	for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
		if (input.abortSignal?.aborted) break;
		const keyCandidate = selectProviderKey(
			input.providerId,
			triedFingerprints,
			"round_robin",
			keyScopeOptions,
		);
		if (!keyCandidate) break;
		triedFingerprints.add(keyCandidate.fingerprint);

		try {
			let result: ProviderTranscript;
			if (input.providerId === "groq_whisper") {
				const prompt = buildDentalSttPrompt({
					providerId: "groq_whisper",
					specialty: input.specialty ?? null,
					source: input.source ?? "visit",
				});
				const groqRoute = resolveSpeechAudioTranscriptionsEndpoint({
					provider: "groq_whisper",
					isByok: true,
					privacyMode: input.privacyMode,
				});
				result = await transcribeOpenAiCompatible({
					endpoint: groqRoute.url,
					apiKey: keyCandidate.value,
					model: resolveActiveGroqWhisperModel({
						preferEnvVars: ["GROQ_STT_MODEL", "GROQ_WHISPER_MODEL"],
					}),
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					responseFormat: "verbose_json",
					prompt,
					signal: input.abortSignal,
				});
			} else if (input.providerId === "openai_transcribe") {
				const prompt = buildDentalSttPrompt({
					providerId: "openai_transcribe",
					specialty: input.specialty ?? null,
					source: input.source ?? "visit",
				});
				const openaiRoute = resolveSpeechAudioTranscriptionsEndpoint({
					provider: "openai_transcribe",
					isByok: true,
					privacyMode: input.privacyMode,
				});
				result = await transcribeOpenAiCompatible({
					endpoint: openaiRoute.url,
					apiKey: keyCandidate.value,
					model: resolveActiveOpenAiSttModel(),
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					prompt,
					signal: input.abortSignal,
				});
			} else if (input.providerId === "deepgram_streaming") {
				result = await transcribeDeepgram({
					apiKey: keyCandidate.value,
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					isByok: true,
					privacyMode: input.privacyMode,
					signal: input.abortSignal,
				});
			} else if (input.providerId === "assemblyai_async") {
				result = await transcribeAssemblyAi({
					apiKey: keyCandidate.value,
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					warnings: input.warnings,
					...(input.abortSignal ? { signal: input.abortSignal } : {}),
				});
			} else if (input.providerId === "cloudflare_whisper") {
				result = await transcribeCloudflareWhisper({
					apiKey: keyCandidate.value,
					audio: input.audio,
					mimeType: input.mimeType,
					isByok: true,
					privacyMode: input.privacyMode,
					signal: input.abortSignal,
				});
			} else if (input.providerId === "google_speech") {
				const prompt = buildDentalSttPrompt({
					providerId: "google_speech",
					specialty: input.specialty ?? null,
					source: input.source ?? "visit",
				});
				result = await transcribeGeminiMultimodal({
					apiKey: keyCandidate.value,
					audio: input.audio,
					mimeType: input.mimeType,
					language: input.language,
					prompt,
					isByok: true,
					privacyMode: input.privacyMode,
					signal: input.abortSignal,
				});
			} else if (input.providerId === "gemini_transcribe_live") {
				result = await transcribeWithGeminiLiveStt({
					audio: input.audio,
					mimeType: input.mimeType,
					specialty: input.specialty ?? null,
					language: input.language,
					organizationId: resolvedOrgScope,
					config: {
						apiKey: keyCandidate.value,
						providerId: "gemini_transcribe_live",
						organizationId: resolvedOrgScope,
					},
				});
			} else {
				throw new Error(
					`${providerLabels[input.providerId]} есть в каталоге, но прямое серверное распознавание пока не включено. Выберите подключенный источник или браузерную диктовку.`,
				);
			}

			recordProviderKeySuccess(input.providerId, keyCandidate, keyScopeOptions);
			if (attempt > 0) {
				result.warnings.push(
					`${providerLabels[input.providerId]} восстановился после резервной попытки N ${attempt + 1}.`,
				);
			}
			return result;
		} catch (error) {
			lastError = error;
			if (error instanceof SpeechAsyncJobTimeoutError) {
				break;
			}
			recordProviderKeyFailure(input.providerId, keyCandidate, error, keyScopeOptions);
			if (input.abortSignal?.aborted || !shouldTryNextProviderKey(error)) break;
		}
	}

	const summary = getProviderKeyPoolSummary(input.providerId);
	const detail = publicProviderFailureReason(lastError);
	if (
		lastError instanceof SpeechAsyncJobTimeoutError ||
		lastError instanceof SpeechProviderRequestError
	) {
		throw lastError;
	}
	throw new Error(
		`${providerLabels[input.providerId]} не распознал фрагмент после ${triedFingerprints.size}/${maxAttempts} попыток; доступных маршрутов ${summary.availableKeyCount}/${summary.configuredKeyCount}. ${detail}. Локальный черновик и очередь повтора сохранены.`,
	);
}

export async function transcribeSpeechChunk(
	input: SpeechChunkUploadInput,
	options?: {
		organizationId?: string | null | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<SpeechTranscriptionResponse> {
	const gateway = getSpeechGatewayStatus();
	const audio = decodeBase64Audio(input.audioBase64, gateway.maxChunkBytes);
	const localTranscript = input.localTranscript?.trim() ?? "";
	const warnings: string[] = [];
	let transcript = "";
	let confidence: number | null = null;
	let responseStatus: SpeechTranscriptionStatus = "failed";
	let usedProviderId: SpeechGatewayProvider = gateway.providerId;
	let usedProviderLabel = gateway.providerLabel;

	const effectiveOrgId = resolveCurrentOrganizationId(options?.organizationId);
	const privacyPolicy = await resolveClinicAiPrivacyPolicy(effectiveOrgId);
	const audioSeconds = Math.max(
		1,
		Math.round((input.durationMs ?? 5_000) / 1000),
	);

	if (!audio.byteLength && localTranscript) {
		transcript = localTranscript;
		responseStatus = "fallback_text";
		warnings.push(
			"Сохранен браузерный или локальный текст без отправки аудио во внешний контур.",
		);
	} else if (privacyPolicy.privacyMode === "disabled") {
		transcript = localTranscript;
		responseStatus = localTranscript ? "fallback_text" : "needs_provider_key";
		warnings.push(
			"Серверное распознавание речи отключено политикой 152-ФЗ клиники (режим: disabled).",
		);
	} else {
		const isRfOnly = privacyPolicy.privacyMode === "rf_only";
		const yandexSttCfg = resolveYandexSpeechKitConfig();
		const saluteSttCfg = resolveSaluteSpeechConfig();
		const hasYandexStt = yandexSttCfg !== null;
		const hasSaluteStt = saluteSttCfg !== null;
		const hasRfSttConfigured =
			hasYandexStt ||
			hasSaluteStt ||
			isLocalSpeechProvider(gateway.providerId) ||
			gateway.fallbackProviderIds.some((id) => isLocalSpeechProvider(id));

		if (
			!isRfOnly &&
			!gateway.serverTranscriptionEnabled &&
			!gateway.serverTranscriptionCurrentlyAvailable
		) {
			transcript = localTranscript;
			responseStatus = "needs_provider_key";
			warnings.push(...gateway.warnings);
			if (!transcript) {
				warnings.push(
					"Аудио принято, но серверное распознавание не запущено без доступного источника.",
				);
			}
		} else if (
			!isRfOnly &&
			!gateway.serverTranscriptionCurrentlyAvailable
		) {
			transcript = localTranscript;
			responseStatus = localTranscript ? "fallback_text" : "needs_provider_key";
			warnings.push(...gateway.warnings);
			warnings.push(
				"Аудио не отправлено: сейчас нет доступного источника распознавания или локального модуля; сохраните клиентскую очередь аудио и повторите позже.",
			);
		} else if (isRfOnly && !hasRfSttConfigured) {
			transcript = localTranscript;
			responseStatus = localTranscript ? "fallback_text" : "needs_provider_key";
			warnings.push(
				"В режиме 152-ФЗ \"rf_only\" зарубежные STT-провайдеры заблокированы; настройте Yandex SpeechKit, Sber SaluteSpeech или локальный Whisper/Vosk.",
			);
		} else {
			let sttReservationId: string | undefined;
			let sttUsageRecorded = false;
			if (effectiveOrgId && isValidPrivacyOrgUuid(effectiveOrgId)) {
				const quotaRes = await assertAiQuotaAvailable(effectiveOrgId, {
					isByok: privacyPolicy.routingMode === "custom_byok",
					hasByokKey: privacyPolicy.routingMode === "custom_byok",
					provider: isRfOnly ? "yandex_speechkit" : gateway.providerId,
					estimatedRequestedTokens: Math.max(100, audioSeconds * 50),
					reserve: true,
				});
				sttReservationId = quotaRes.reservationId;
			}

			try {
				await runWithAiPrivacyContext(
					{
						organizationId: effectiveOrgId ?? undefined,
						privacyMode: privacyPolicy.privacyMode,
						feature: "speech_stt",
						isByok: privacyPolicy.routingMode === "custom_byok",
					},
					async () => {
						if (isRfOnly || privacyPolicy.preferredSttProvider === "yandex_speechkit") {
							if (hasYandexStt) {
								try {
									const yandexRes = await transcribeYandexSpeechKit({
										audio,
										mimeType: input.mimeType,
										language: input.language,
									});
									if (yandexRes.text) {
										transcript = yandexRes.text;
										responseStatus = "transcribed";
										usedProviderLabel = "Yandex SpeechKit (РФ)";
										await recordAiUsage({
											organizationId: effectiveOrgId,
											provider: "yandex_speechkit",
											model: yandexRes.model ?? yandexSttCfg?.model ?? "yandex_speechkit",
											feature: "speech_stt",
											privacyMode: privacyPolicy.privacyMode,
											isByok: privacyPolicy.routingMode === "custom_byok",
											audioSeconds,
											costBucket: "voice_stt",
											reservationId: sttReservationId,
										});
										sttUsageRecorded = true;
										return;
									}
								} catch (err: unknown) {
									warnings.push(
										publicSpeechProviderFailure("Yandex SpeechKit", err),
									);
								}
							}
							if (hasSaluteStt) {
								try {
									const saluteRes = await transcribeSaluteSpeech({
										audio,
										mimeType: input.mimeType,
									});
									if (saluteRes.text) {
										transcript = saluteRes.text;
										responseStatus = "transcribed";
										usedProviderLabel = "Sber SaluteSpeech (РФ)";
										await recordAiUsage({
											organizationId: effectiveOrgId,
											provider: "salute_speech",
											model: saluteRes.model ?? saluteSttCfg?.model ?? "salute_speech",
											feature: "speech_stt",
											privacyMode: privacyPolicy.privacyMode,
											isByok: privacyPolicy.routingMode === "custom_byok",
											audioSeconds,
											costBucket: "voice_stt",
											reservationId: sttReservationId,
										});
										sttUsageRecorded = true;
										return;
									}
								} catch (err: unknown) {
									warnings.push(
										publicSpeechProviderFailure("Sber SaluteSpeech", err),
									);
								}
							}
						}

						const rawAttempts =
							input.preferredProvider && input.preferredProvider !== "none"
								? [
										input.preferredProvider,
										...gateway.fallbackProviderIds.filter(
											(id) => id !== input.preferredProvider,
										),
									]
								: gateway.fallbackProviderIds.length
									? [...gateway.fallbackProviderIds]
									: [gateway.providerId];
						const providerAttempts = isRfOnly
							? rawAttempts.filter((id) => isRfOrLocalAiTarget(id))
							: rawAttempts;

						for (const providerId of providerAttempts) {
							if (options?.signal?.aborted) break;
							if (
								!isWiredServerProvider(providerId) &&
								!isLocalSpeechProvider(providerId)
							) {
								continue;
							}
							// Defense-in-depth 152-FZ outbound check per candidate STT provider.
							assertAiPrivacyAllowsOutbound(privacyPolicy.privacyMode, providerId);
							try {
								const providerResult = await transcribeWithProvider({
									providerId,
									audio,
									mimeType: input.mimeType,
									language: input.language,
									specialty: input.specialty ?? null,
									source: input.source,
									isByok: privacyPolicy.routingMode === "custom_byok",
									privacyMode: privacyPolicy.privacyMode,
									organizationId: effectiveOrgId,
									...(options?.signal ? { abortSignal: options.signal } : {}),
									warnings,
								});
								usedProviderId = providerId;
								usedProviderLabel = providerLabels[providerId];
								confidence = providerResult.confidence;
								warnings.push(...providerResult.warnings);
								if (providerResult.text) {
									const hallucinationCheck = isHallucinatedTranscript(
										providerResult.text,
									);
									if (hallucinationCheck.hallucinated) {
										warnings.push(
											`Фрагмент распознан как шум и не добавлен в текст (${hallucinationCheck.reason}).`,
										);
										if (localTranscript) {
											transcript = localTranscript;
											responseStatus = "fallback_text";
										} else {
											transcript = "";
											responseStatus = "transcribed";
										}
										break;
									} else {
										transcript = providerResult.text;
										responseStatus = "transcribed";
										await recordAiUsage({
											organizationId: effectiveOrgId,
											provider: providerId,
											model: providerId,
											feature: "speech_stt",
											privacyMode: privacyPolicy.privacyMode,
											isByok: privacyPolicy.routingMode === "custom_byok",
											audioSeconds,
											costBucket: "voice_stt",
											isLocal: false,
											reservationId: sttReservationId,
										});
										sttUsageRecorded = true;
										break;
									}
								}
								warnings.push(`${providerLabels[providerId]} не вернул текст.`);
								if (localTranscript) {
									transcript = localTranscript;
									responseStatus = "fallback_text";
									break;
								}
							} catch (error) {
								warnings.push(
									publicSpeechProviderFailure(providerLabels[providerId], error),
								);
							}
						}
					},
				);
			} finally {
				if (sttReservationId && !sttUsageRecorded && effectiveOrgId) {
					await releaseAiQuotaReservation(effectiveOrgId, sttReservationId);
				}
			}

			if (responseStatus === "failed") {
				transcript = localTranscript;
				responseStatus = localTranscript ? "fallback_text" : "failed";
				if (localTranscript) {
					warnings.push(
						"Локальный текст сохранен, врач может продолжать без блокировки.",
					);
				} else {
					warnings.push(
						"Ни один источник распознавания из резервной цепочки не вернул текст.",
					);
				}
			}
		}
	}

	const quality = buildSpeechTranscriptionQuality({
		transcript,
		confidence,
		status: responseStatus,
		warnings,
		byteLength: audio.byteLength,
		durationMs: input.durationMs ?? null,
		providerLabel: usedProviderLabel,
	});

	const chunk = await recordSpeechTranscriptionChunk({
		organizationId: effectiveOrgId ?? null,
		recordingId: input.recordingId,
		chunkIndex: input.chunkIndex,
		source: input.source,
		patientId: input.patientId ?? null,
		visitId: input.visitId ?? null,
		providerId: usedProviderId,
		providerLabel: usedProviderLabel,
		mimeType: input.mimeType,
		byteLength: audio.byteLength,
		durationMs: input.durationMs ?? null,
		language: input.language,
		transcript,
		confidence,
		status: responseStatus,
		quality,
		warnings,
		clientRecordedAt: input.clientRecordedAt ?? null,
	});

	return { chunk, gateway };
}
