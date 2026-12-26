/**
 * assistantTtsApi.ts — Typed HTTP client for `POST /api/speech/tts`.
 *
 * Uses `denteClinicalReadHeaders` (`staffToken || clinicToken` in `Authorization`),
 * strict `res.ok` verification, Zod contract validation on JSON fallback payload,
 * `AbortSignal` support, and <= 4 MB binary response guard (Mandates 8be, 8bi, 8bf).
 */

import { z } from "zod";
import {
	HttpResponseError,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../lib/resolveApiUrl";

export const MAX_ASSISTANT_TTS_AUDIO_BYTES = 4 * 1024 * 1024;

export type AssistantTtsVoice =
	| "calm_female"
	| "soft_female"
	| "calm_male"
	| "deep_male"
	| "Kore"
	| "Aoede"
	| "Charon"
	| "Orus";

export type AssistantTtsPrivacyMode = "disabled" | "rf_only" | "anonymized_cloud";

export interface AssistantTtsRequestParams {
	readonly text: string;
	readonly voice?: AssistantTtsVoice | undefined;
	readonly lang?: "ru" | "ru-RU" | "en" | "en-US" | undefined;
	readonly speed?: number | undefined;
	readonly maxChars?: number | undefined;
	readonly privacyMode?: AssistantTtsPrivacyMode | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}

export type AssistantTtsResponse =
	| {
			readonly mode: "audio";
			readonly audioBuffer: ArrayBuffer;
			readonly mimeType: string;
			readonly provider: string;
			readonly cached: boolean;
	  }
	| {
			readonly mode: "client_synthesis";
			readonly spokenText: string;
			readonly reason: string;
			readonly provider: string;
	  };

const clientSynthesisPayloadSchema = z.object({
	mode: z.literal("client_synthesis"),
	spokenText: z.string(),
	reason: z.string().optional(),
	provider: z.string().optional(),
});

export async function requestAssistantTts(
	params: AssistantTtsRequestParams,
): Promise<AssistantTtsResponse> {
	const cleanedText = params.text.trim();
	if (!cleanedText) {
		return {
			mode: "client_synthesis",
			spokenText: "",
			reason: "empty_text",
			provider: "browser_speech_synthesis",
		};
	}

	const fetchFn = params.fetchFn ?? fetch;
	const res = await fetchFn(resolveApiUrl("/api/speech/tts"), {
		method: "POST",
		credentials: "include",
		headers: denteClinicalReadHeaders({
			"Content-Type": "application/json",
			Accept: "audio/wav, application/json",
		}),
		body: JSON.stringify({
			text: cleanedText,
			...(params.voice !== undefined ? { voice: params.voice } : {}),
			...(params.lang !== undefined ? { lang: params.lang } : {}),
			...(params.speed !== undefined ? { speed: params.speed } : {}),
			...(params.maxChars !== undefined ? { maxChars: params.maxChars } : {}),
			...(params.privacyMode !== undefined ? { privacyMode: params.privacyMode } : {}),
		}),
		...(params.signal ? { signal: params.signal } : {}),
	});

	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось озвучить ответ ассистента");
		throw new HttpResponseError(message, res.status);
	}

	const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
	if (contentType.includes("audio/")) {
		const audioBuffer = await res.arrayBuffer();
		if (audioBuffer.byteLength <= 44 || audioBuffer.byteLength > MAX_ASSISTANT_TTS_AUDIO_BYTES) {
			throw new HttpResponseError(
				"Получен некорректный размер аудиофайла озвучки",
				res.status,
			);
		}
		return {
			mode: "audio",
			audioBuffer,
			mimeType: contentType.split(";")[0]?.trim() || "audio/wav",
			provider: res.headers.get("x-tts-provider") ?? "gemini_tts",
			cached: res.headers.get("x-tts-cached") === "1",
		};
	}

	const rawJson: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawJson);
	const parsed = clientSynthesisPayloadSchema.safeParse(unwrapped);
	if (!parsed.success) {
		const rawParsed = clientSynthesisPayloadSchema.safeParse(rawJson);
		if (!rawParsed.success) {
			throw new HttpResponseError(
				"Сервер вернул неожиданный формат ответа озвучки",
				res.status,
			);
		}
		return {
			mode: "client_synthesis",
			spokenText: rawParsed.data.spokenText,
			reason: rawParsed.data.reason ?? "provider_unavailable",
			provider: rawParsed.data.provider ?? "browser_speech_synthesis",
		};
	}

	return {
		mode: "client_synthesis",
		spokenText: parsed.data.spokenText,
		reason: parsed.data.reason ?? "provider_unavailable",
		provider: parsed.data.provider ?? "browser_speech_synthesis",
	};
}
