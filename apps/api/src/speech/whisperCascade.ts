import { Buffer } from "node:buffer";
import type { DentalSpecialty, SpeechTranscriptionSource } from "@dental/shared";
import { postProcessDentalSpeech } from "@dental/shared";
import {
	type AiPrivacyMode,
	assertAiPrivacyAllowsOutbound,
	assertAiQuotaAvailable,
	getActiveAiPrivacyContext,
	isRfOrLocalAiTarget,
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	recordAiUsage,
	releaseAiQuotaReservation,
	resolveClinicAiPrivacyPolicy,
	resolveCurrentOrganizationId,
} from "../ai/privacy/index.js";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../lib/safeHttpJson.js";
import { createApiLogger } from "../observability/logger.js";
import { buildDentalSttPrompt } from "./dentalPrompt.js";
import { transcribeGeminiBatch } from "./geminiBatchTranscribe.js";
import {
	resolveActiveCloudflareWhisperModel,
	resolveActiveGroqWhisperModel,
	resolveActiveOpenAiSttModel,
} from "../ai/router/manifestCascadeHelper.js";
import {
	fetchWithProviderTimeout,
	keyRetryLimit,
	numberFromEnv,
	providerHttpError,
	providerKeyCount,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	shouldTryNextProviderKey,
	SpeechProviderRequestError,
} from "./keyPool.js";
import {
	buildSealedSpeechAuthHeaders,
	isDirectSpeechFallbackAllowed,
	resolveSpeechAudioTranscriptionsEndpoint,
} from "./speechGatewayResolver.js";

export type WhisperProviderId =
	| "gemini_batch"
	| "groq_whisper"
	| "openai_transcribe"
	| "cloudflare_whisper"
	| "local_whisper";

export const WHISPER_HALLUCINATION_BLACKLIST: ReadonlyArray<string | RegExp> = [
	"Продолжение следует",
	"продолжение следует",
	"To be continued",
	"to be continued",
	"Субтитры создавал",
	"Субтитры сделал",
	"Субтитры подготовлены",
	"Субтитры предоставил",
	"DimaTorzok",
	"dimatorzok",
	"Amara.org",
	"amara.org",
	"Спасибо за просмотр",
	"спасибо за просмотр",
	"Спасибо за внимание",
	"спасибо за внимание",
	"Подписывайтесь на канал",
	"подписывайтесь на канал",
	"Ставьте лайки",
	"ставьте лайки",
	"Не забудьте подписаться",
	"www.youtube.com",
	"YouTube",
	"Редактор субтитров",
	"Корректор",
	"[Музыка]",
	"[музыка]",
	"(Музыка)",
	"(музыка)",
	"[Аплодисменты]",
	"(аплодисменты)",
	"[Смех]",
	"(смех)",
	"(помехи)",
	"[BLANK_AUDIO]",
	"BLANK_AUDIO",
	// Silent / punctuation-only hallucinations
	/^[\s.,!?…—–-]+$/,
	// Whisper cyclic repetition loops
	/^(.{1,60})\1{4,}$/s,
];

export function isHallucinatedWhisperTranscript(text: string): {
	hallucinated: boolean;
	reason: string;
} {
	const trimmed = text.trim();
	if (!trimmed) return { hallucinated: false, reason: "" };

	const normalized = trimmed
		.toLowerCase()
		.replace(/[.!?,;:\s]+$/g, "")
		.trim();

	for (const entry of WHISPER_HALLUCINATION_BLACKLIST) {
		if (typeof entry === "string") {
			const normalizedEntry = entry
				.toLowerCase()
				.replace(/[.!?,;:\s]+$/g, "")
				.trim();

			const isExact = normalized === normalizedEntry;
			const isDominant =
				normalized.startsWith(normalizedEntry) &&
				normalized.length <= normalizedEntry.length + 24;

			if (isExact || isDominant) {
				return {
					hallucinated: true,
					reason: `Blacklisted hallucination pattern: "${entry}"`,
				};
			}
		} else {
			if (entry.test(trimmed)) {
				return {
					hallucinated: true,
					reason: `Repetition loop detected (regex: ${entry.source})`,
				};
			}
		}
	}

	// Extreme word repetition check (same word repeated >= 5 times consecutively)
	const words = trimmed.split(/\s+/);
	if (words.length >= 5) {
		let runLen = 1;
		for (let i = 1; i < words.length; i++) {
			if (words[i]?.toLowerCase() === words[i - 1]?.toLowerCase()) {
				runLen++;
				if (runLen >= 5) {
					return {
						hallucinated: true,
						reason: `Consecutive word repetition loop: "${words[i - 1]}" x${runLen}`,
					};
				}
			} else {
				runLen = 1;
			}
		}
	}

	return { hallucinated: false, reason: "" };
}

export interface WhisperCascadeInput {
	audio: Buffer | Uint8Array;
	mimeType?: string | undefined;
	language?: string | undefined;
	specialty?: DentalSpecialty | null | undefined;
	source?: SpeechTranscriptionSource | null | undefined;
	preferredProviders?: WhisperProviderId[] | undefined;
	timeoutMs?: number | undefined;
	signal?: AbortSignal | undefined;
	customPrompt?: string | null | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	privacyModeOverride?: AiPrivacyMode | undefined;
}

export interface WhisperCascadeAttempt {
	provider: WhisperProviderId;
	success: boolean;
	durationMs: number;
	error?: string | undefined;
	hallucinationReason?: string | undefined;
	textPreview?: string | undefined;
	keyFingerprint?: string | undefined;
}

export interface WhisperCascadeResult {
	text: string;
	confidence: number | null;
	provider: WhisperProviderId;
	attempts: WhisperCascadeAttempt[];
	fallbackOccurred: boolean;
	warnings: string[];
	durationMs: number;
}

const logger = createApiLogger("whisperCascade");

function fileNameForMime(mimeType?: string | undefined): string {
	const base = mimeType?.split(";")[0]?.toLowerCase() || "";
	if (base.includes("wav")) return "recording.wav";
	if (base.includes("mp3") || base.includes("mpeg")) return "recording.mp3";
	if (base.includes("ogg")) return "recording.ogg";
	if (base.includes("webm")) return "recording.webm";
	if (base.includes("flac")) return "recording.flac";
	if (base.includes("m4a") || base.includes("aac")) return "recording.m4a";
	return "recording.wav";
}

function cloudflareAccountId(): string {
	return (
		process.env.CLOUDFLARE_ACCOUNT_ID ??
		process.env.CF_ACCOUNT_ID ??
		""
	).trim();
}

function getLocalWhisperUrl(): string | null {
	const explicit =
		process.env.DENTAL_LOCAL_WHISPER_TRANSCRIBE_URL?.trim() ||
		process.env.WHISPER_CPP_TRANSCRIBE_URL?.trim() ||
		process.env.LOCAL_WHISPER_TRANSCRIBE_URL?.trim();
	if (explicit) return explicit;

	const base =
		process.env.DENTAL_LOCAL_WHISPER_URL?.trim() ||
		process.env.WHISPER_CPP_URL?.trim() ||
		process.env.LOCAL_WHISPER_URL?.trim();
	if (!base) return null;

	const clean = base.replace(/\/+$/, "");
	if (clean.endsWith("/inference") || clean.endsWith("/transcribe")) return clean;
	return `${clean}/inference`;
}

function createWhisperAbortError(signal?: AbortSignal): Error {
	if (signal?.reason instanceof Error) {
		return signal.reason;
	}
	const err = new Error("Транскрибация прервана сигналом отмены.");
	err.name = "AbortError";
	return err;
}

// 0. Google Gemini Batch provider call (Priority Tier 1 Provider)
async function callGeminiBatchWhisper(
	audio: Buffer,
	mimeType: string,
	language: string,
	prompt: string | null,
	specialty?: DentalSpecialty | null,
	timeoutMs?: number,
	organizationId?: string | null,
	signal?: AbortSignal,
): Promise<{
	text: string;
	confidence: number | null;
	model: string;
	keyFingerprint?: string | undefined;
}> {
	const result = await transcribeGeminiBatch({
		audio,
		mimeType,
		language,
		specialty,
		customPrompt: prompt,
		speechBiasing: true,
		diarization: false,
		wordTimestamps: false,
		timeoutMs,
		signal,
		organizationId,
		skipOutboundGuard: true,
	});

	return {
		text: result.text,
		confidence: result.confidence,
		model: result.model,
		keyFingerprint: result.keyFingerprint,
	};
}

// 1. Groq Whisper provider call
async function callGroqWhisper(
	audio: Buffer,
	mimeType: string,
	language: string,
	prompt: string | null,
	timeoutMs: number,
	options?: {
		readonly isByok?: boolean | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{
	text: string;
	confidence: number | null;
	model: string;
	keyFingerprint?: string | undefined;
}> {
	// Groq Whisper API rejects uploads > 24-25 MB; fail over cleanly to next cascade provider instead of wasting a roundtrip.
	if (audio.byteLength > 24 * 1024 * 1024) {
		throw new SpeechProviderRequestError(
			`Аудиозапись (${Math.ceil(audio.byteLength / 1024 / 1024)} МБ) превышает лимит Groq Whisper (24 МБ).`,
			{ statusCode: 413, retryable: false },
		);
	}
	const model = resolveActiveGroqWhisperModel();
	const route = resolveSpeechAudioTranscriptionsEndpoint({
		provider: "groq_whisper",
		isByok: options?.isByok,
		privacyMode: options?.privacyMode,
	});

	if (route.usesSealedGateway) {
		const form = new FormData();
		form.append(
			"file",
			new Blob([new Uint8Array(audio)], { type: mimeType }),
			fileNameForMime(mimeType),
		);
		form.append("model", model);
		form.append("provider", "groq_whisper");
		form.append("language", language);
		form.append("response_format", "json");
		if (prompt?.trim()) form.append("prompt", prompt.trim());

		const response = await fetchWithProviderTimeout(
			route.url,
			{
				method: "POST",
				headers: buildSealedSpeechAuthHeaders(route),
				body: form,
			},
			timeoutMs,
			options?.signal ? { signal: options.signal } : undefined,
		);
		const parsedJson = await parseResponseJsonSafe(response, {
			logger,
			provider: "Groq Whisper",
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
				"Groq Whisper returned invalid JSON response",
				{ statusCode: 502, retryable: true },
			);
		}
		return {
			text: typeof payload.text === "string" ? payload.text.trim() : "",
			confidence: null,
			model,
		};
	}

	const triedFingerprints = new Set<string>();
	const maxAttempts = Math.max(1, keyRetryLimit("groq_whisper"));
	let lastError: unknown = null;

	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		if (options?.signal?.aborted) {
			throw createWhisperAbortError(options.signal);
		}
		const keyCandidate = selectProviderKey("groq_whisper", triedFingerprints);
		if (!keyCandidate) break;
		triedFingerprints.add(keyCandidate.fingerprint);

		const form = new FormData();
		form.append(
			"file",
			new Blob([new Uint8Array(audio)], { type: mimeType }),
			fileNameForMime(mimeType),
		);
		form.append("model", model);
		form.append("language", language);
		form.append("response_format", "json");
		if (prompt?.trim()) form.append("prompt", prompt.trim());

		try {
			const response = await fetchWithProviderTimeout(
				route.url,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${keyCandidate.value}`,
					},
					body: form,
				},
				timeoutMs,
				options?.signal ? { signal: options.signal } : undefined,
			);

			const parsedJson = await parseResponseJsonSafe(response, {
				logger,
				provider: "Groq Whisper",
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
					"Groq Whisper returned invalid JSON response",
					{ statusCode: 502, retryable: true },
				);
			}

			const text = typeof payload.text === "string" ? payload.text.trim() : "";
			recordProviderKeySuccess("groq_whisper", keyCandidate);
			return {
				text,
				confidence: null,
				model,
				keyFingerprint: keyCandidate.fingerprint,
			};
		} catch (err) {
			lastError = err;
			if (options?.signal?.aborted) {
				throw err;
			}
			recordProviderKeyFailure("groq_whisper", keyCandidate, err);
			if (!shouldTryNextProviderKey(err)) break;
		}
	}

	if (lastError instanceof SpeechProviderRequestError) throw lastError;
	throw new SpeechProviderRequestError(
		`Groq Whisper failed: ${lastError instanceof Error ? lastError.message : "No available keys"}`,
		{ statusCode: 503, retryable: true },
	);
}

// 2. OpenAI Whisper provider call
async function callOpenAiWhisper(
	audio: Buffer,
	mimeType: string,
	language: string,
	prompt: string | null,
	timeoutMs: number,
	options?: {
		readonly isByok?: boolean | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{
	text: string;
	confidence: number | null;
	model: string;
	keyFingerprint?: string | undefined;
}> {
	const model = resolveActiveOpenAiSttModel();
	const route = resolveSpeechAudioTranscriptionsEndpoint({
		provider: "openai_transcribe",
		isByok: options?.isByok,
		privacyMode: options?.privacyMode,
	});

	if (route.usesSealedGateway) {
		const form = new FormData();
		form.append(
			"file",
			new Blob([new Uint8Array(audio)], { type: mimeType }),
			fileNameForMime(mimeType),
		);
		form.append("model", model);
		form.append("provider", "openai_transcribe");
		form.append("language", language);
		form.append("response_format", "json");
		if (prompt?.trim()) form.append("prompt", prompt.trim());

		const response = await fetchWithProviderTimeout(
			route.url,
			{
				method: "POST",
				headers: buildSealedSpeechAuthHeaders(route),
				body: form,
			},
			timeoutMs,
			options?.signal ? { signal: options.signal } : undefined,
		);
		const parsedJson = await parseResponseJsonSafe(response, {
			logger,
			provider: "OpenAI Transcribe",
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
				"OpenAI Transcribe returned invalid JSON response",
				{ statusCode: 502, retryable: true },
			);
		}
		return {
			text: typeof payload.text === "string" ? payload.text.trim() : "",
			confidence: null,
			model,
		};
	}

	const triedFingerprints = new Set<string>();
	const maxAttempts = Math.max(1, keyRetryLimit("openai_transcribe"));
	let lastError: unknown = null;

	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		if (options?.signal?.aborted) {
			throw createWhisperAbortError(options.signal);
		}
		const keyCandidate = selectProviderKey(
			"openai_transcribe",
			triedFingerprints,
		);
		if (!keyCandidate) break;
		triedFingerprints.add(keyCandidate.fingerprint);

		const form = new FormData();
		form.append(
			"file",
			new Blob([new Uint8Array(audio)], { type: mimeType }),
			fileNameForMime(mimeType),
		);
		form.append("model", model);
		form.append("language", language);
		form.append("response_format", "json");
		if (prompt?.trim()) form.append("prompt", prompt.trim());

		try {
			const response = await fetchWithProviderTimeout(
				route.url,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${keyCandidate.value}`,
					},
					body: form,
				},
				timeoutMs,
				options?.signal ? { signal: options.signal } : undefined,
			);

			const parsedJson = await parseResponseJsonSafe(response, {
				logger,
				provider: "OpenAI Transcribe",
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
					"OpenAI Transcribe returned invalid JSON response",
					{ statusCode: 502, retryable: true },
				);
			}

			const text = typeof payload.text === "string" ? payload.text.trim() : "";
			recordProviderKeySuccess("openai_transcribe", keyCandidate);
			return {
				text,
				confidence: null,
				model,
				keyFingerprint: keyCandidate.fingerprint,
			};
		} catch (err) {
			lastError = err;
			if (options?.signal?.aborted) {
				throw err;
			}
			recordProviderKeyFailure("openai_transcribe", keyCandidate, err);
			if (!shouldTryNextProviderKey(err)) break;
		}
	}

	if (lastError instanceof SpeechProviderRequestError) throw lastError;
	throw new SpeechProviderRequestError(
		`OpenAI Whisper failed: ${lastError instanceof Error ? lastError.message : "No available keys"}`,
		{ statusCode: 503, retryable: true },
	);
}

// 3. Cloudflare Workers AI Whisper provider call
async function callCloudflareWhisper(
	audio: Buffer,
	mimeType: string,
	timeoutMs: number,
	options?: {
		readonly isByok?: boolean | undefined;
		readonly privacyMode?: AiPrivacyMode | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{
	text: string;
	confidence: number | null;
	model: string;
	keyFingerprint?: string | undefined;
}> {
	const model = resolveActiveCloudflareWhisperModel();
	const accountId = cloudflareAccountId();
	const route = resolveSpeechAudioTranscriptionsEndpoint({
		provider: "cloudflare_whisper",
		isByok: options?.isByok,
		privacyMode: options?.privacyMode,
		cloudflareAccountId: accountId,
		cloudflareModel: model,
	});

	if (route.usesSealedGateway) {
		const form = new FormData();
		form.append(
			"file",
			new Blob([new Uint8Array(audio)], { type: mimeType }),
			fileNameForMime(mimeType),
		);
		form.append("model", model);
		form.append("provider", "cloudflare_whisper");
		form.append("response_format", "json");

		const response = await fetchWithProviderTimeout(
			route.url,
			{
				method: "POST",
				headers: buildSealedSpeechAuthHeaders(route),
				body: form,
			},
			timeoutMs,
			options?.signal ? { signal: options.signal } : undefined,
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
			model,
		};
	}

	if (!accountId) {
		throw new SpeechProviderRequestError(
			"Cloudflare Account ID is not configured.",
			{ statusCode: 400, retryable: false },
		);
	}

	const triedFingerprints = new Set<string>();
	const maxAttempts = Math.max(1, keyRetryLimit("cloudflare_whisper"));
	let lastError: unknown = null;

	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		if (options?.signal?.aborted) {
			throw createWhisperAbortError(options.signal);
		}
		const keyCandidate = selectProviderKey(
			"cloudflare_whisper",
			triedFingerprints,
		);
		if (!keyCandidate) break;
		triedFingerprints.add(keyCandidate.fingerprint);

		try {
			const response = await fetchWithProviderTimeout(
				route.url,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${keyCandidate.value}`,
						"Content-Type": mimeType || "application/octet-stream",
					},
					body: new Uint8Array(audio),
				},
				timeoutMs,
				options?.signal ? { signal: options.signal } : undefined,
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
			const text = typeof result.text === "string" ? result.text.trim() : "";
			recordProviderKeySuccess("cloudflare_whisper", keyCandidate);
			return {
				text,
				confidence: null,
				model,
				keyFingerprint: keyCandidate.fingerprint,
			};
		} catch (err) {
			lastError = err;
			if (options?.signal?.aborted) {
				throw err;
			}
			recordProviderKeyFailure("cloudflare_whisper", keyCandidate, err);
			if (!shouldTryNextProviderKey(err)) break;
		}
	}

	if (lastError instanceof SpeechProviderRequestError) throw lastError;
	throw new SpeechProviderRequestError(
		`Cloudflare Workers AI Whisper failed: ${lastError instanceof Error ? lastError.message : "No available keys"}`,
		{ statusCode: 503, retryable: true },
	);
}

// 4. Local Whisper.cpp HTTP provider call
async function callLocalWhisper(
	audio: Buffer,
	mimeType: string,
	language: string,
	prompt: string | null,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<{ text: string; confidence: number | null; model: string }> {
	const endpoint = getLocalWhisperUrl();
	if (!endpoint) {
		throw new SpeechProviderRequestError(
			"Local Whisper.cpp endpoint is not configured.",
			{ statusCode: 400, retryable: false },
		);
	}

	const form = new FormData();
	form.append(
		"file",
		new Blob([new Uint8Array(audio)], { type: mimeType }),
		fileNameForMime(mimeType),
	);
	form.append("language", language);
	form.append("response_format", "json");
	if (prompt?.trim()) form.append("prompt", prompt.trim());

	const apiKey =
		process.env.DENTAL_LOCAL_WHISPER_API_KEY?.trim() ||
		process.env.WHISPER_CPP_API_KEY?.trim();
	const headers: Record<string, string> = {};
	if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

	const response = await fetchWithProviderTimeout(
		endpoint,
		{
			method: "POST",
			headers,
			body: form,
		},
		timeoutMs,
		signal ? { signal } : undefined,
	);

	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Local Whisper.cpp",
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
			"Local Whisper.cpp returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}

	const text = typeof payload.text === "string" ? payload.text.trim() : "";
	return { text, confidence: null, model: "local_whisper" };
}

export async function transcribeWhisperCascade(
	input: WhisperCascadeInput,
): Promise<WhisperCascadeResult> {
	const audioBuf = Buffer.isBuffer(input.audio)
		? input.audio
		: Buffer.from(input.audio);

	const maxAudioBytes = numberFromEnv("DENTAL_SPEECH_MAX_AUDIO_BYTES", 25 * 1024 * 1024);
	if (audioBuf.byteLength > maxAudioBytes) {
		throw new SpeechProviderRequestError(
			`Размер аудиофайла (${Math.ceil(audioBuf.byteLength / 1024 / 1024)} МБ) превышает максимальный лимит (${Math.ceil(maxAudioBytes / 1024 / 1024)} МБ) для каскада Whisper.`,
			{ statusCode: 413, retryable: false },
		);
	}

	const mimeType = input.mimeType || "audio/wav";
	const language = input.language || "ru";
	const timeoutMs =
		input.timeoutMs ?? numberFromEnv("DENTAL_WHISPER_CASCADE_TIMEOUT_MS", 30_000);

	const defaultCascade: WhisperProviderId[] = [
		"gemini_batch",
		"groq_whisper",
		"openai_transcribe",
		"cloudflare_whisper",
		"local_whisper",
	];

	const requestedProviders = input.preferredProviders?.length
		? input.preferredProviders
		: defaultCascade;

	const effectiveOrgId = resolveCurrentOrganizationId(input.organizationId);
	let privacyMode: AiPrivacyMode =
		input.privacyModeOverride ??
		getActiveAiPrivacyContext()?.privacyMode ??
		normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE) ??
		"anonymized_cloud";
	let isByok = false;

	if (effectiveOrgId && isValidPrivacyOrgUuid(effectiveOrgId)) {
		const policy = await resolveClinicAiPrivacyPolicy(
			effectiveOrgId,
			input.privacyModeOverride,
		);
		privacyMode = policy.privacyMode;
		isByok = policy.routingMode === "custom_byok";
	}

	if (privacyMode === "disabled") {
		assertAiPrivacyAllowsOutbound(
			"disabled",
			requestedProviders[0] ?? "groq_whisper",
		);
	}

	const providersToTry =
		privacyMode === "rf_only"
			? requestedProviders.filter((id) =>
					isRfOrLocalAiTarget(
						id === "local_whisper"
							? "local"
							: id === "gemini_batch"
								? "google"
								: id,
					),
				)
			: requestedProviders;

	if (privacyMode === "rf_only" && providersToTry.length === 0) {
		assertAiPrivacyAllowsOutbound(
			"rf_only",
			requestedProviders[0] ?? "groq_whisper",
		);
	}

	const hasCloudProviders = providersToTry.some((id) => id !== "local_whisper");
	let reservationId: string | undefined;
	let usageRecorded = false;
	if (hasCloudProviders && effectiveOrgId && isValidPrivacyOrgUuid(effectiveOrgId)) {
		const quotaRes = await assertAiQuotaAvailable(effectiveOrgId, {
			isByok,
			hasByokKey: isByok,
			provider: providersToTry.find((id) => id !== "local_whisper") ?? "groq_whisper",
			estimatedRequestedTokens: 300,
			reserve: true,
		});
		reservationId = quotaRes.reservationId;
		isByok = quotaRes.isByok;
	}

	const prompt =
		input.customPrompt?.trim() ||
		buildDentalSttPrompt({
			providerId: "groq_whisper",
			specialty: input.specialty ?? "universal",
			source: input.source ?? "visit",
		});

	const attempts: WhisperCascadeAttempt[] = [];
	const warnings: string[] = [];
	const cascadeStartTime = Date.now();

	let cascadeIndex = 0;
	try {
	for (const providerId of providersToTry) {
		if (input.signal?.aborted) {
			throw createWhisperAbortError(input.signal);
		}
		cascadeIndex++;
		const attemptStart = Date.now();

		try {
			let result: {
				text: string;
				confidence: number | null;
				model: string;
				keyFingerprint?: string | undefined;
			};

			if (providerId === "gemini_batch") {
				const directAllowed = isByok || isDirectSpeechFallbackAllowed();
				if (
					directAllowed &&
					!input.preferredProviders?.includes("gemini_batch") &&
					providerKeyCount("google_speech") === 0
				) {
					continue;
				}
				result = await callGeminiBatchWhisper(
					audioBuf,
					mimeType,
					language,
					prompt,
					input.specialty,
					timeoutMs,
					effectiveOrgId,
					input.signal,
				);
			} else if (providerId === "groq_whisper") {
				result = await callGroqWhisper(
					audioBuf,
					mimeType,
					language,
					prompt,
					timeoutMs,
					{ isByok, privacyMode, signal: input.signal },
				);
			} else if (providerId === "openai_transcribe") {
				result = await callOpenAiWhisper(
					audioBuf,
					mimeType,
					language,
					prompt,
					timeoutMs,
					{ isByok, privacyMode, signal: input.signal },
				);
			} else if (providerId === "cloudflare_whisper") {
				result = await callCloudflareWhisper(audioBuf, mimeType, timeoutMs, {
					isByok,
					privacyMode,
					signal: input.signal,
				});
			} else if (providerId === "local_whisper") {
				result = await callLocalWhisper(
					audioBuf,
					mimeType,
					language,
					prompt,
					timeoutMs,
					input.signal,
				);
			} else {
				continue;
			}

			const duration = Date.now() - attemptStart;
			const trimmedText = result.text.trim();

			// Check for empty or hallucinated result
			if (!trimmedText) {
				attempts.push({
					provider: providerId,
					success: false,
					durationMs: duration,
					error: "Empty transcription text returned",
					...(result.keyFingerprint
						? { keyFingerprint: result.keyFingerprint }
						: {}),
				});
				warnings.push(
					`Провайдер ${providerId} вернул пустой текст; переключение на следующий уровень каскада.`,
				);
				continue;
			}

			const hallucinationCheck = isHallucinatedWhisperTranscript(trimmedText);
			if (hallucinationCheck.hallucinated) {
				attempts.push({
					provider: providerId,
					success: false,
					durationMs: duration,
					hallucinationReason: hallucinationCheck.reason,
					textPreview: trimmedText.slice(0, 80),
					...(result.keyFingerprint
						? { keyFingerprint: result.keyFingerprint }
						: {}),
				});
				warnings.push(
					`Провайдер ${providerId} сгенерировал фантомную галлюцинацию (${hallucinationCheck.reason}); выполнено каскадное переключение.`,
				);
				continue;
			}

			// Successful transcription!
			const finalCleanText = postProcessDentalSpeech(trimmedText).text;
			attempts.push({
				provider: providerId,
				success: true,
				durationMs: duration,
				textPreview: finalCleanText.slice(0, 80),
				...(result.keyFingerprint
					? { keyFingerprint: result.keyFingerprint }
					: {}),
			});

			const fallbackOccurred = attempts.filter((a) => !a.success).length > 0;
			if (fallbackOccurred) {
				warnings.push(
					`Успешно распознано через резервный провайдер ${providerId} (уровень каскада ${cascadeIndex}).`,
				);
			}

			if (effectiveOrgId && isValidPrivacyOrgUuid(effectiveOrgId)) {
				await recordAiUsage({
					organizationId: effectiveOrgId,
					userId: input.userId ?? null,
					provider: providerId,
					model: result.model,
					feature: "speech_whisper_cascade",
					privacyMode,
					isByok,
					costBucket: "voice_stt",
					isLocal: providerId === "local_whisper",
					reservationId,
				});
				usageRecorded = true;
			}

			return {
				text: finalCleanText,
				confidence: result.confidence,
				provider: providerId,
				attempts,
				fallbackOccurred,
				warnings,
				durationMs: Date.now() - cascadeStartTime,
			};
		} catch (err) {
			if (input.signal?.aborted) {
				throw createWhisperAbortError(input.signal);
			}
			const duration = Date.now() - attemptStart;
			const errMsg = err instanceof Error ? err.message : String(err);
			attempts.push({
				provider: providerId,
				success: false,
				durationMs: duration,
				error: errMsg,
			});
			warnings.push(
				`Провайдер ${providerId} завершился с ошибкой: ${errMsg}; каскад продолжается.`,
			);
		}
	}

	const failureSummary = attempts
		.map(
			(a) =>
				`${a.provider}: ${a.error || a.hallucinationReason || "failed"} (${a.durationMs}ms)`,
		)
		.join("; ");

	throw new SpeechProviderRequestError(
		`Каскад Whisper исчерпал все доступные провайдеры (${providersToTry.join(" -> ")}): ${failureSummary}`,
		{ statusCode: 502, retryable: true },
	);
	} finally {
		if (reservationId && !usageRecorded && effectiveOrgId) {
			await releaseAiQuotaReservation(effectiveOrgId, reservationId);
		}
	}
}
