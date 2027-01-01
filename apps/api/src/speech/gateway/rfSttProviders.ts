import {
	extractResponseErrorMessage,
	isPlainRecord,
	parseResponseJsonSafe,
} from "../../lib/safeHttpJson.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	fetchWithProviderTimeout,
	providerHttpError,
	SpeechProviderRequestError,
} from "../keyPool.js";
import type { ProviderTranscript } from "./types.js";

const logger = createApiLogger("rfSttProviders");

export function resolveYandexSpeechKitConfig(): {
	apiKey: string;
	folderId: string | null;
	endpoint: string;
	model: string | null;
} | null {
	const apiKey =
		process.env.YANDEX_SPEECHKIT_API_KEY?.trim() ||
		process.env.YANDEX_CLOUD_API_KEY?.trim() ||
		"";
	if (!apiKey) return null;
	const folderId = process.env.YANDEX_FOLDER_ID?.trim() || null;
	const endpoint =
		process.env.YANDEX_SPEECHKIT_STT_URL?.trim() ||
		"https://stt.api.cloud.yandex.net/speech/v1/stt:recognize";
	const model = process.env.YANDEX_SPEECHKIT_MODEL?.trim() || null;
	return { apiKey, folderId, endpoint, model };
}

export function resolveSaluteSpeechConfig(): {
	accessToken: string;
	endpoint: string;
	model: string | null;
} | null {
	const accessToken =
		process.env.SALUTESPEECH_ACCESS_TOKEN?.trim() ||
		process.env.SBER_SALUTESPEECH_TOKEN?.trim() ||
		"";
	if (!accessToken) return null;
	const endpoint =
		process.env.SALUTESPEECH_STT_URL?.trim() ||
		"https://smartspeech.sber.ru/rest/v1/speech:recognize";
	const model = process.env.SALUTESPEECH_MODEL?.trim() || null;
	return { accessToken, endpoint, model };
}

export async function transcribeYandexSpeechKit(input: {
	audio: Buffer;
	mimeType: string;
	language: string;
	apiKey?: string | undefined;
	folderId?: string | null | undefined;
	endpoint?: string | undefined;
}): Promise<ProviderTranscript> {
	const cfg = resolveYandexSpeechKitConfig();
	const apiKey = input.apiKey?.trim() || cfg?.apiKey || "";
	if (!apiKey) {
		throw new Error("Yandex SpeechKit: не задан YANDEX_SPEECHKIT_API_KEY.");
	}
	const endpointBase =
		input.endpoint ||
		cfg?.endpoint ||
		"https://stt.api.cloud.yandex.net/speech/v1/stt:recognize";
	const url = new URL(endpointBase);
	url.searchParams.set("lang", input.language.startsWith("en") ? "en-US" : "ru-RU");
	const folderId = input.folderId ?? cfg?.folderId;
	if (folderId) {
		url.searchParams.set("folderId", folderId);
	}
	if (input.mimeType.includes("ogg") || input.mimeType.includes("opus")) {
		url.searchParams.set("format", "oggopus");
	} else if (input.mimeType.includes("wav") || input.mimeType.includes("pcm")) {
		url.searchParams.set("format", "lpcm");
	}

	const response = await fetchWithProviderTimeout(url.toString(), {
		method: "POST",
		headers: {
			Authorization: `Api-Key ${apiKey}`,
			"Content-Type": input.mimeType || "application/octet-stream",
		},
		body: new Uint8Array(input.audio),
	});
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Yandex SpeechKit",
		operation: "recognize",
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
			"Yandex SpeechKit returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}

	const text = typeof payload.result === "string" ? payload.result.trim() : "";
	const responseModel =
		typeof payload.model === "string" && payload.model.trim()
			? payload.model.trim()
			: typeof payload.modelVersion === "string" && payload.modelVersion.trim()
				? payload.modelVersion.trim()
				: cfg?.model ?? null;
	return {
		text,
		confidence: null,
		warnings: [],
		model: responseModel,
	};
}

export async function transcribeSaluteSpeech(input: {
	audio: Buffer;
	mimeType: string;
	accessToken?: string | undefined;
	endpoint?: string | undefined;
}): Promise<ProviderTranscript> {
	const cfg = resolveSaluteSpeechConfig();
	const accessToken = input.accessToken?.trim() || cfg?.accessToken || "";
	if (!accessToken) {
		throw new Error("Sber SaluteSpeech: не задан SALUTESPEECH_ACCESS_TOKEN.");
	}
	const endpoint =
		input.endpoint ||
		cfg?.endpoint ||
		"https://smartspeech.sber.ru/rest/v1/speech:recognize";

	const response = await fetchWithProviderTimeout(endpoint, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${accessToken}`,
			"Content-Type": input.mimeType || "audio/ogg;codecs=opus",
		},
		body: new Uint8Array(input.audio),
	});
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Sber SaluteSpeech",
		operation: "recognize",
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
			"Sber SaluteSpeech returned invalid JSON response",
			{ statusCode: 502, retryable: true },
		);
	}

	let text = "";
	if (Array.isArray(payload.result)) {
		text = payload.result
			.filter((part): part is string => typeof part === "string")
			.join(" ")
			.trim();
	} else if (typeof payload.result === "string") {
		text = payload.result.trim();
	}
	const responseModel =
		typeof payload.model === "string" && payload.model.trim()
			? payload.model.trim()
			: cfg?.model ?? null;
	return {
		text,
		confidence: null,
		warnings: [],
		model: responseModel,
	};
}
