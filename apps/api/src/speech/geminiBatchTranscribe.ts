import { randomInt } from "node:crypto";
import type { DentalSpecialty } from "@dental/shared";
import {
	isDedicatedGeminiTranscribeModel,
	resolveActiveBatchSttModelCascade,
} from "../ai/router/manifestCascadeHelper.js";
import {
	assertAiPrivacyAllowsOutbound,
	getActiveAiPrivacyContext,
	isValidPrivacyOrgUuid,
	normalizeAiPrivacyMode,
	recordAiUsage,
	resolveCurrentOrganizationId,
	withAiOutboundGuard,
} from "../ai/privacy/index.js";
import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { buildDentalSttPrompt } from "./dentalPrompt.js";
import {
	fetchWithProviderTimeout,
	keyRetryLimit,
	numberFromEnv,
	providerHttpError,
	recordProviderKeyFailure,
	recordProviderKeySuccess,
	selectProviderKey,
	shouldTryNextProviderKey,
	SpeechProviderRequestError,
} from "./keyPool.js";
import {
	buildSealedSpeechAuthHeaders,
	resolveSpeechGeminiBatchEndpoint,
} from "./speechGatewayResolver.js";

export interface GeminiWordTimestamp {
	word: string;
	startOffsetMs: number;
	endOffsetMs: number;
	speaker?: string | undefined;
	confidence?: number | null | undefined;
}

export interface GeminiSpeakerSegment {
	speaker: string;
	role?: string | undefined;
	text: string;
	startOffsetMs: number;
	endOffsetMs: number;
	words?: GeminiWordTimestamp[] | undefined;
}

export interface GeminiBatchTranscribeInput {
	audio?: Buffer | Uint8Array | undefined;
	mimeType?: string | undefined;
	fileUri?: string | undefined;
	language?: string | undefined;
	specialty?: DentalSpecialty | null | undefined;
	diarization?: boolean | undefined;
	speakerRoles?: Record<string, string> | undefined;
	wordTimestamps?: boolean | undefined;
	speechBiasing?: string[] | boolean | undefined;
	customPrompt?: string | null | undefined;
	apiKey?: string | undefined;
	timeoutMs?: number | undefined;
	signal?: AbortSignal | undefined;
	organizationId?: string | null | undefined;
	userId?: string | null | undefined;
	skipOutboundGuard?: boolean | undefined;
}

export interface GeminiBatchTranscribeResult {
	text: string;
	language: string;
	model: string;
	durationMs: number | null;
	segments: GeminiSpeakerSegment[];
	words: GeminiWordTimestamp[];
	speakers: string[];
	confidence: number | null;
	warnings: string[];
	keyFingerprint?: string | undefined;
}

const SUPPORTED_MIME_TYPES = new Set([
	"audio/wav",
	"audio/x-wav",
	"audio/wave",
	"audio/mp3",
	"audio/mpeg",
	"audio/ogg",
	"audio/vorbis",
	"audio/webm",
	"audio/flac",
	"audio/x-flac",
	"audio/aac",
	"audio/m4a",
	"audio/mp4",
]);

export function normalizeAudioMimeType(mimeType?: string | undefined): string {
	if (!mimeType) return "audio/wav";
	const base = mimeType.split(";")[0]?.trim().toLowerCase() || "audio/wav";
	if (SUPPORTED_MIME_TYPES.has(base)) return base;
	if (base.includes("wav")) return "audio/wav";
	if (base.includes("mp3") || base.includes("mpeg")) return "audio/mp3";
	if (base.includes("ogg")) return "audio/ogg";
	if (base.includes("webm")) return "audio/webm";
	if (base.includes("flac")) return "audio/flac";
	if (base.includes("m4a") || base.includes("aac")) return "audio/aac";
	return "audio/wav";
}

function getGeminiBatchModelCascade(): readonly string[] {
	const explicit =
		process.env.GOOGLE_SPEECH_BATCH_MODEL?.trim() ||
		process.env.GEMINI_BATCH_MODEL?.trim() ||
		process.env.GOOGLE_SPEECH_MODEL?.trim() ||
		"";
	const manifestCascade = resolveActiveBatchSttModelCascade();
	return explicit ? Array.from(new Set([explicit, ...manifestCascade])) : manifestCascade;
}

function getGeminiBatchModel(): string {
	const cascade = getGeminiBatchModelCascade();
	if (!cascade[0]) {
		throw new SpeechProviderRequestError(
			"В активном манифесте моделей отсутствует модель пакетного распознавания речи.",
			{ statusCode: 503, retryable: false },
		);
	}
	return cascade[0];
}

function isDedicatedTranscribeModel(model: string): boolean {
	return isDedicatedGeminiTranscribeModel(model);
}

function isBatchModelUnsupportedError(err: unknown): boolean {
	if (err instanceof SpeechProviderRequestError) {
		if (err.statusCode === 404 || err.statusCode === 410) return true;
		if (err.statusCode === 400 && /not found|unsupported|json mode|unknown model/i.test(err.message)) {
			return true;
		}
	}
	if (err instanceof Error) {
		return /404|not found|unsupported model|json mode is not enabled/i.test(err.message);
	}
	return false;
}

function geminiBatchTimeoutMs(): number {
	return numberFromEnv("DENTAL_GEMINI_BATCH_TIMEOUT_MS", 120_000);
}

const GEMINI_BATCH_MAX_TRANSIENT_RETRIES = 2;
const GEMINI_BATCH_RETRY_BASE_MS = 150;
const GEMINI_BATCH_RETRY_JITTER_MAX_MS = 100;
const GEMINI_BATCH_RETRY_AFTER_CAP_MS = 2_000;

export function estimateAudioDurationMs(
	audio: Buffer | Uint8Array | undefined,
	mimeType?: string | undefined,
): number | null {
	if (!audio || audio.byteLength < 44) return null;
	const buf = Buffer.isBuffer(audio)
		? audio
		: Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength);
	const normalizedMime = normalizeAudioMimeType(mimeType);
	const looksLikeWav =
		buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE";
	if (!looksLikeWav && normalizedMime !== "audio/wav") {
		return null;
	}
	if (!looksLikeWav) return null;

	let offset = 12;
	let byteRate = 0;
	let dataSize = 0;
	while (offset + 8 <= buf.byteLength) {
		const chunkId = buf.toString("ascii", offset, offset + 4);
		const chunkSize = buf.readUInt32LE(offset + 4);
		const dataStart = offset + 8;
		if (chunkId === "fmt " && dataStart + 16 <= buf.byteLength) {
			const channels = buf.readUInt16LE(dataStart + 2);
			const sampleRate = buf.readUInt32LE(dataStart + 4);
			const headerByteRate = buf.readUInt32LE(dataStart + 8);
			const bitsPerSample = buf.readUInt16LE(dataStart + 14);
			byteRate =
				headerByteRate > 0
					? headerByteRate
					: Math.round((sampleRate * channels * bitsPerSample) / 8);
		} else if (chunkId === "data") {
			dataSize = Math.min(chunkSize, Math.max(0, buf.byteLength - dataStart));
			break;
		}
		const paddedSize = chunkSize + (chunkSize % 2);
		if (paddedSize < 0) break;
		offset = dataStart + paddedSize;
	}
	if (byteRate <= 0 || dataSize <= 0) return null;
	return Math.max(1, Math.round((dataSize / byteRate) * 1000));
}

function isTransientRetryStatus(status: number): boolean {
	return status === 429 || status === 503;
}

function parseRetryAfterMs(response: Response): number | null {
	const raw = response.headers.get("retry-after")?.trim();
	if (!raw) return null;
	const seconds = Number(raw);
	if (Number.isFinite(seconds) && seconds > 0) {
		return Math.min(GEMINI_BATCH_RETRY_AFTER_CAP_MS, Math.round(seconds * 1000));
	}
	return null;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0 || signal?.aborted) return Promise.resolve();
	return new Promise<void>((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		if (typeof timer.unref === "function") timer.unref();
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

async function isTransientSealedGateway429(response: Response): Promise<boolean> {
	if (parseRetryAfterMs(response) !== null) return true;
	try {
		const raw = await response.clone().text();
		if (!raw.trim()) return false;
		const parsed: unknown = JSON.parse(raw);
		if (!isPlainRecord(parsed)) return false;
		const errObj = isPlainRecord(parsed.error) ? parsed.error : null;
		if (!errObj) return false;
		return errObj.code === "RATE_LIMIT_EXCEEDED" || errObj.retryable === true;
	} catch (parseErr: unknown) {
		logger.debug(
			{ err: safeLogError(parseErr) },
			"Failed to inspect sealed gateway 429 body for retryable signal",
		);
		return false;
	}
}

async function fetchGeminiBatchWithRetry(
	url: string,
	init: RequestInit,
	timeoutMs: number,
	options?: {
		readonly signal?: AbortSignal | undefined;
		readonly usesSealedGateway?: boolean | undefined;
	},
): Promise<Response> {
	const signal = options?.signal;
	const usesSealedGateway = options?.usesSealedGateway === true;
	let lastResponse: Response | null = null;
	for (let attempt = 0; attempt <= GEMINI_BATCH_MAX_TRANSIENT_RETRIES; attempt += 1) {
		const response = await fetchWithProviderTimeout(
			url,
			init,
			timeoutMs,
			signal ? { signal } : undefined,
		);
		lastResponse = response;
		if (
			!isTransientRetryStatus(response.status) ||
			attempt >= GEMINI_BATCH_MAX_TRANSIENT_RETRIES ||
			signal?.aborted
		) {
			return response;
		}
		// Sealed VPS relay already rotates its own upstream key pool on 429;
		// only retry sealed 429 when the gateway explicitly marks it transient
		// (Retry-After / RATE_LIMIT_EXCEEDED / retryable:true).
		if (usesSealedGateway && response.status === 429) {
			const shouldRetry429 = await isTransientSealedGateway429(response);
			if (!shouldRetry429) {
				return response;
			}
		}
		const retryAfterMs = parseRetryAfterMs(response);
		const delayMs =
			retryAfterMs ??
			GEMINI_BATCH_RETRY_BASE_MS * 2 ** attempt + randomInt(0, GEMINI_BATCH_RETRY_JITTER_MAX_MS);
		logger.warn(
			{ status: response.status, attempt: attempt + 1, delayMs },
			"Gemini batch STT received transient status; retrying with jitter backoff",
		);
		await sleepAbortable(delayMs, signal);
	}
	if (!lastResponse) {
		throw new SpeechProviderRequestError(
			"Google Gemini Batch Transcribe не вернул ответ после повторных попыток.",
			{ statusCode: 503, retryable: true },
		);
	}
	return lastResponse;
}

async function parseGeminiBatchHttpResult(
	response: Response,
	model: string,
	language: string,
	estimatedDurationMs: number | null,
	warnings: string[] = [],
	keyFingerprint?: string,
): Promise<GeminiBatchTranscribeResult> {
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Google Gemini Batch Transcribe",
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
			"Google Gemini Batch Transcribe вернул некорректный JSON-ответ.",
			{ statusCode: 502, retryable: true },
		);
	}

	const candidateText = extractGeminiBatchCandidateText(payload);
	if (!candidateText) {
		throw new SpeechProviderRequestError(
			`Google Gemini Batch Transcribe вернул пустой результат: ${JSON.stringify(payload)}`,
			{ statusCode: 502, retryable: true },
		);
	}

	const parsed = parseGeminiBatchResponse(candidateText, language);
	const mergedWarnings = parsed.parseWarning
		? [...warnings, parsed.parseWarning]
		: warnings;
	return {
		text: parsed.text,
		language: parsed.language,
		model,
		durationMs: parsed.durationMs ?? estimatedDurationMs,
		segments: parsed.segments,
		words: parsed.words,
		speakers: parsed.speakers,
		confidence: parsed.confidence,
		warnings: mergedWarnings,
		...(keyFingerprint ? { keyFingerprint } : {}),
	};
}

function buildBatchTranscriptionPrompt(input: {
	language: string;
	diarization: boolean;
	wordTimestamps: boolean;
	speakerRoles?: Record<string, string> | undefined;
	speechBiasing?: string[] | boolean | undefined;
	specialty?: DentalSpecialty | null | undefined;
	customPrompt?: string | null | undefined;
}): string {
	const language = input.language || "ru";
	const defaultRoles: Record<string, string> = {
		"Speaker 1": "Врач",
		"Speaker 2": "Пациент",
		"Speaker 3": "Ассистент",
		...input.speakerRoles,
	};

	const roleHints = Object.entries(defaultRoles)
		.map(([spk, role]) => `${spk} (${role})`)
		.join(", ");

	let biasingTerms = "";
	if (Array.isArray(input.speechBiasing) && input.speechBiasing.length > 0) {
		biasingTerms = `\nСтоматологический глоссарий для распознавания: ${input.speechBiasing.join(", ")}.`;
	} else if (input.speechBiasing !== false) {
		const dentalTerms = buildDentalSttPrompt({
			providerId: "google_speech",
			specialty: input.specialty ?? "universal",
			source: "visit",
		});
		if (dentalTerms) {
			biasingTerms = `\nСтоматологический глоссарий: ${dentalTerms}`;
		}
	}

	const promptLines = [
		`Ты — медицинский транскрибатор стоматологической клиники. Выполни высокоточную дословную расшифровку предоставленной аудиозаписи на языке '${language}'.`,
		"КРИТИЧЕСКИЕ ИНВАРИАНТЫ:",
		"1. Запрещены любые галлюцинации, приветствия, рассуждения или добавления от себя.",
		"2. Точно сохраняй клиническую терминологию (формулу зубов FDI 11-48, диагнозы МКБ-10, названия препаратов, поверхностей зубов МОД).",
	];

	if (input.diarization) {
		promptLines.push(
			`3. Диаризация спикеров: раздели реплики участников диалога. Используй роли: ${roleHints}.`,
		);
	}

	if (input.wordTimestamps) {
		promptLines.push(
			"4. Таймкоды слов: укажи точное время начала и окончания каждого произнесенного слова в миллисекундах (startOffsetMs, endOffsetMs).",
		);
	}

	if (biasingTerms) {
		promptLines.push(biasingTerms);
	}

	if (input.customPrompt?.trim()) {
		promptLines.push(`Дополнительные указания врача: ${input.customPrompt.trim()}`);
	}

	promptLines.push(
		"\nОтвет верни СТРОГО в формате JSON без разметки markdown со следующей структурой:",
		JSON.stringify(
			{
				text: "Полный текст расшифровки диалога",
				language,
				durationMs: 12000,
				speakers: ["Speaker 1 (Врач)", "Speaker 2 (Пациент)"],
				segments: [
					{
						speaker: "Speaker 1 (Врач)",
						role: "Врач",
						text: "Здравствуйте, на что жалуетесь?",
						startOffsetMs: 0,
						endOffsetMs: 2500,
						words: [
							{
								word: "Здравствуйте",
								startOffsetMs: 0,
								endOffsetMs: 900,
								speaker: "Speaker 1 (Врач)",
								confidence: 0.98,
							},
						],
					},
				],
				words: [
					{
						word: "Здравствуйте",
						startOffsetMs: 0,
						endOffsetMs: 900,
						speaker: "Speaker 1 (Врач)",
						confidence: 0.98,
					},
				],
			},
			null,
			2,
		),
	);

	return promptLines.join("\n");
}

function parseTimeOffset(val: unknown): number {
	if (typeof val === "number" && Number.isFinite(val)) {
		return Math.max(0, Math.floor(val));
	}
	if (typeof val === "string") {
		// handle "1.5s", "1500ms", "00:01:23.456"
		const str = val.trim();
		if (str.endsWith("ms")) {
			const n = Number.parseFloat(str.slice(0, -2));
			if (Number.isFinite(n)) return Math.max(0, Math.floor(n));
		}
		if (str.endsWith("s")) {
			const n = Number.parseFloat(str.slice(0, -1));
			if (Number.isFinite(n)) return Math.max(0, Math.floor(n * 1000));
		}
		if (str.includes(":")) {
			const parts = str.split(":").map(Number);
			const p0 = parts[0];
			const p1 = parts[1];
			const p2 = parts[2];
			if (
				parts.length === 2 &&
				typeof p0 === "number" &&
				Number.isFinite(p0) &&
				typeof p1 === "number" &&
				Number.isFinite(p1)
			) {
				return Math.floor((p0 * 60 + p1) * 1000);
			}
			if (
				parts.length === 3 &&
				typeof p0 === "number" &&
				Number.isFinite(p0) &&
				typeof p1 === "number" &&
				Number.isFinite(p1) &&
				typeof p2 === "number" &&
				Number.isFinite(p2)
			) {
				return Math.floor((p0 * 3600 + p1 * 60 + p2) * 1000);
			}
		}
		const direct = Number(str);
		if (Number.isFinite(direct)) return Math.max(0, Math.floor(direct));
	}
	return 0;
}

function parseGeminiBatchResponse(
	rawText: string,
	fallbackLanguage: string,
): {
	text: string;
	language: string;
	durationMs: number | null;
	segments: GeminiSpeakerSegment[];
	words: GeminiWordTimestamp[];
	speakers: string[];
	confidence: number | null;
	parseWarning?: string | undefined;
} {
	let jsonStr = rawText.trim();
	if (jsonStr.startsWith("```")) {
		jsonStr = jsonStr.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
	}

	try {
		const rawParsed: unknown = JSON.parse(jsonStr);
		if (!isPlainRecord(rawParsed)) {
			throw new Error("Gemini batch JSON response is not an object");
		}
		const parsed = rawParsed;
		const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
		const language =
			typeof parsed.language === "string" ? parsed.language : fallbackLanguage;
		const durationMs =
			typeof parsed.durationMs === "number" ? parsed.durationMs : null;

		const rawSegments = Array.isArray(parsed.segments)
			? parsed.segments.filter(isPlainRecord)
			: [];
		const segments: GeminiSpeakerSegment[] = rawSegments.map(
			(seg) => {
				const segSpeaker =
					typeof seg.speaker === "string"
						? seg.speaker.trim()
						: "Speaker 1 (Врач)";
				const segRole =
					typeof seg.role === "string" ? seg.role.trim() : undefined;
				const segText = typeof seg.text === "string" ? seg.text.trim() : "";
				const startOffsetMs = parseTimeOffset(seg.startOffsetMs ?? seg.start);
				const endOffsetMs = parseTimeOffset(seg.endOffsetMs ?? seg.end);

				const segWordsRaw = Array.isArray(seg.words)
					? seg.words.filter(isPlainRecord)
					: [];
				const segWords: GeminiWordTimestamp[] = segWordsRaw.map(
					(w) => ({
						word: String(w.word || "").trim(),
						startOffsetMs: parseTimeOffset(w.startOffsetMs ?? w.start),
						endOffsetMs: parseTimeOffset(w.endOffsetMs ?? w.end),
						speaker: typeof w.speaker === "string" ? w.speaker : segSpeaker,
						confidence:
							typeof w.confidence === "number" ? w.confidence : undefined,
					}),
				);

				return {
					speaker: segSpeaker,
					role: segRole,
					text: segText,
					startOffsetMs,
					endOffsetMs,
					words: segWords.length > 0 ? segWords : undefined,
				};
			},
		);

		const rawWords = Array.isArray(parsed.words)
			? parsed.words.filter(isPlainRecord)
			: [];
		const words: GeminiWordTimestamp[] = rawWords.map(
			(w) => ({
				word: String(w.word || "").trim(),
				startOffsetMs: parseTimeOffset(w.startOffsetMs ?? w.start),
				endOffsetMs: parseTimeOffset(w.endOffsetMs ?? w.end),
				speaker: typeof w.speaker === "string" ? w.speaker : undefined,
				confidence: typeof w.confidence === "number" ? w.confidence : undefined,
			}),
		);

		// If top-level words were not provided, flatten from segments
		if (words.length === 0 && segments.length > 0) {
			for (const seg of segments) {
				if (seg.words && seg.words.length > 0) {
					words.push(...seg.words);
				}
			}
		}

		// Extract unique speakers
		const speakersSet = new Set<string>();
		if (Array.isArray(parsed.speakers)) {
			for (const s of parsed.speakers) {
				if (typeof s === "string" && s.trim()) speakersSet.add(s.trim());
			}
		}
		for (const seg of segments) {
			if (seg.speaker) speakersSet.add(seg.speaker);
		}

		const fullText =
			text || segments.map((s) => `${s.speaker}: ${s.text}`).join("\n");

		return {
			text: fullText,
			language,
			durationMs,
			segments,
			words,
			speakers: Array.from(speakersSet),
			confidence: typeof parsed.confidence === "number" ? parsed.confidence : null,
		};
	} catch (parseErr) {
		logger.debug(
			{ err: safeLogError(parseErr) },
			"Falling back to line-by-line Gemini batch transcript parsing",
		);
		// Fallback: parse conversational line-by-line speaker headers
		const lines = rawText.split("\n").map((l) => l.trim()).filter(Boolean);
		const segments: GeminiSpeakerSegment[] = [];
		const speakersSet = new Set<string>();
		let totalText = "";

		for (const line of lines) {
			const speakerMatch = line.match(/^([^:]+?):\s*(.+)$/);
			if (speakerMatch && speakerMatch[1] && speakerMatch[2]) {
				const spk = speakerMatch[1].trim();
				const content = speakerMatch[2].trim();
				speakersSet.add(spk);
				segments.push({
					speaker: spk,
					text: content,
					startOffsetMs: 0,
					endOffsetMs: 0,
				});
				totalText += (totalText ? "\n" : "") + line;
			} else {
				totalText += (totalText ? "\n" : "") + line;
			}
		}

		return {
			text: totalText || rawText.trim(),
			language: fallbackLanguage,
			durationMs: null,
			segments,
			words: [],
			speakers: Array.from(speakersSet),
			confidence: null,
			parseWarning:
				"Ответ распознавания речи был обрезан или повреждён — текст восстановлен построчно без части таймкодов.",
		};
	}
}

const logger = createApiLogger("geminiBatchTranscribe");

function extractGeminiBatchCandidateText(
	payload: Record<string, unknown>,
): string {
	if (!Array.isArray(payload.candidates)) return "";
	const firstCandidate = payload.candidates[0];
	if (!isPlainRecord(firstCandidate) || !isPlainRecord(firstCandidate.content)) {
		return "";
	}
	if (!Array.isArray(firstCandidate.content.parts)) return "";
	const firstPart = firstCandidate.content.parts[0];
	if (!isPlainRecord(firstPart)) return "";
	return typeof firstPart.text === "string" ? firstPart.text : "";
}

export async function transcribeGeminiBatch(
	input: GeminiBatchTranscribeInput,
): Promise<GeminiBatchTranscribeResult> {
	if (!input.audio && !input.fileUri) {
		throw new SpeechProviderRequestError(
			"Необходимо передать бинарные данные аудио (audio) или Google File URI (fileUri).",
			{ statusCode: 400, retryable: false },
		);
	}

	const modelCascade = getGeminiBatchModelCascade();
	const primaryModel = modelCascade[0] ?? getGeminiBatchModel();
	const isByok = Boolean(input.apiKey?.trim());
	const route = resolveSpeechGeminiBatchEndpoint({ model: primaryModel, isByok });
	const privacyEndpoint = route.url;
	if (input.skipOutboundGuard !== true) {
		const orgId = resolveCurrentOrganizationId(input.organizationId);
		if (orgId && isValidPrivacyOrgUuid(orgId)) {
			return withAiOutboundGuard(
				{
					organizationId: orgId,
					userId: input.userId ?? null,
					provider: "google",
					model: primaryModel,
					baseUrl: privacyEndpoint,
					feature: "speech_batch_transcribe",
					isByok,
					hasByokKey: isByok,
					estimatedRequestedTokens: 500,
					reserve: true,
				},
				async (guard) => {
					const estimatedDurationMs = estimateAudioDurationMs(input.audio, input.mimeType);
					const result = await executeGeminiBatchCascade(input, modelCascade);
					const effectiveDurationMs = result.durationMs ?? estimatedDurationMs;
					const audioSeconds =
						effectiveDurationMs !== null && effectiveDurationMs > 0
							? Math.max(1, Math.round(effectiveDurationMs / 1000))
							: 0;
					await recordAiUsage({
						organizationId: orgId,
						userId: input.userId ?? null,
						provider: "google",
						model: result.model,
						feature: "speech_batch_transcribe",
						privacyMode: guard.policy.privacyMode,
						isByok: guard.isByok,
						audioSeconds,
						costBucket: "voice_stt",
						reservationId: guard.quota.reservationId,
					});
					return result;
				},
			);
		}
		const activeMode =
			getActiveAiPrivacyContext()?.privacyMode ??
			normalizeAiPrivacyMode(process.env.DENTE_AI_PRIVACY_MODE);
		if (activeMode === "disabled" || activeMode === "rf_only") {
			assertAiPrivacyAllowsOutbound(activeMode, "google", privacyEndpoint);
		}
	}

	return executeGeminiBatchCascade(input, modelCascade);
}

async function executeGeminiBatchCascade(
	input: GeminiBatchTranscribeInput,
	modelCascade: readonly string[],
): Promise<GeminiBatchTranscribeResult> {
	let lastError: unknown = null;
	for (let i = 0; i < modelCascade.length; i += 1) {
		const model = modelCascade[i];
		if (!model) continue;
		try {
			const res = await executeGeminiBatchRequest(input, model);
			if (i > 0) {
				res.warnings.push(`Использована резервная модель распознавания ${model}.`);
			}
			return res;
		} catch (err: unknown) {
			lastError = err;
			const hasNext = i + 1 < modelCascade.length;
			if (hasNext && isBatchModelUnsupportedError(err)) {
				logger.warn(
					{ model, nextModel: modelCascade[i + 1], err: safeLogError(err) },
					"Gemini batch STT model rejected request; falling back to next cascade model",
				);
				continue;
			}
			throw err;
		}
	}
	if (lastError instanceof SpeechProviderRequestError) {
		throw lastError;
	}
	throw new SpeechProviderRequestError(
		`Не удалось расшифровать аудиозапись: ${lastError instanceof Error ? lastError.message : "все модели недоступны"}`,
		{ statusCode: 503, retryable: true },
	);
}

async function executeGeminiBatchRequest(
	input: GeminiBatchTranscribeInput,
	model: string,
): Promise<GeminiBatchTranscribeResult> {
	const mimeType = normalizeAudioMimeType(input.mimeType);
	const language = input.language || "ru";
	const diarization = input.diarization !== false;
	const wordTimestamps = input.wordTimestamps !== false;
	const timeoutMs = input.timeoutMs ?? geminiBatchTimeoutMs();

	const systemPrompt = buildBatchTranscriptionPrompt({
		language,
		diarization,
		wordTimestamps,
		speakerRoles: input.speakerRoles,
		speechBiasing: input.speechBiasing,
		specialty: input.specialty,
		customPrompt: input.customPrompt,
	});

	const contentParts: Array<Record<string, unknown>> = [{ text: systemPrompt }];

	if (input.audio) {
		const base64Data = Buffer.isBuffer(input.audio)
			? input.audio.toString("base64")
			: Buffer.from(input.audio).toString("base64");

		contentParts.push({
			inline_data: {
				mime_type: mimeType,
				data: base64Data,
			},
		});
	} else if (input.fileUri) {
		contentParts.push({
			file_data: {
				file_uri: input.fileUri,
				mime_type: mimeType,
			},
		});
	}

	// Live Google API probe verified: dedicated `gemini-transcribe-1` and `gemini-3.5-transcribe`
	// reject `responseMimeType: "application/json"` with HTTP 400 ("JSON mode is not enabled for this model").
	// Never set `maxOutputTokens` ceiling in Gemini STT (08S §2 table 6).
	const dedicatedTranscribe = isDedicatedTranscribeModel(model);
	const requestBody = {
		contents: [
			{
				role: "user",
				parts: contentParts,
			},
		],
		generationConfig: dedicatedTranscribe
			? {
					temperature: 0.0,
				}
			: {
					temperature: 0.0,
					responseMimeType: "application/json",
				},
	};

	const isByok = Boolean(input.apiKey?.trim());
	const route = resolveSpeechGeminiBatchEndpoint({ model, isByok });
	const estimatedDurationMs = estimateAudioDurationMs(input.audio, input.mimeType);

	// Default path: Sealed VPS Gateway (no provider key in query string or headers).
	if (route.usesSealedGateway) {
		const response = await fetchGeminiBatchWithRetry(
			route.url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...buildSealedSpeechAuthHeaders(route),
				},
				body: JSON.stringify(requestBody),
			},
			timeoutMs,
			{ signal: input.signal, usesSealedGateway: true },
		);
		return parseGeminiBatchHttpResult(response, model, language, estimatedDurationMs);
	}

	// Direct BYOK execution (pass API key via x-goog-api-key header, never ?key= in URL)
	if (input.apiKey) {
		const response = await fetchGeminiBatchWithRetry(
			route.url,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-goog-api-key": input.apiKey.trim(),
				},
				body: JSON.stringify(requestBody),
			},
			timeoutMs,
			{ signal: input.signal, usesSealedGateway: false },
		);
		return parseGeminiBatchHttpResult(response, model, language, estimatedDurationMs);
	}

	// Direct Key Pool rotation (only when direct fallback is explicitly enabled)
	const keyScopeOptions = {
		model,
		orgScope: resolveCurrentOrganizationId(input.organizationId),
	};
	const triedFingerprints = new Set<string>();
	const maxAttempts = Math.max(1, keyRetryLimit("google_speech"));
	let lastError: unknown = null;

	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		const keyCandidate = selectProviderKey(
			"google_speech",
			triedFingerprints,
			"round_robin",
			keyScopeOptions,
		);
		if (!keyCandidate) break;
		triedFingerprints.add(keyCandidate.fingerprint);

		try {
			const response = await fetchWithProviderTimeout(
				route.url,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"x-goog-api-key": keyCandidate.value,
					},
					body: JSON.stringify(requestBody),
				},
				timeoutMs,
				input.signal ? { signal: input.signal } : undefined,
			);

			const warnings: string[] = [];
			if (attempt > 0) {
				warnings.push(
					`Google Gemini Batch Transcribe восстановился после резервной попытки N ${attempt + 1}.`,
				);
			}
			const parsedResult = await parseGeminiBatchHttpResult(
				response,
				model,
				language,
				estimatedDurationMs,
				warnings,
				keyCandidate.fingerprint,
			);
			recordProviderKeySuccess("google_speech", keyCandidate, keyScopeOptions);
			return parsedResult;
		} catch (err) {
			lastError = err;
			recordProviderKeyFailure("google_speech", keyCandidate, err, keyScopeOptions);
			if (input.signal?.aborted || !shouldTryNextProviderKey(err)) break;
		}
	}

	if (lastError instanceof SpeechProviderRequestError) {
		throw lastError;
	}
	throw new SpeechProviderRequestError(
		`Google Gemini Batch Transcribe не смог расшифровать аудио: ${lastError instanceof Error ? lastError.message : "Ключи не настроены или исчерпали квоту"}`,
		{ statusCode: 503, retryable: true },
	);
}
