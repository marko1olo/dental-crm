import type { DentalSpecialty, SpeechChunkUploadInput } from "@dental/shared";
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
import { fileNameForMime, normalizeLanguage } from "./audioBufferUtils.js";
import {
	localSpeechApiKey,
	localSpeechTimeoutMs,
	localSpeechTranscribeUrl,
} from "./localBridgeProbe.js";
import type { ProviderTranscript } from "./types.js";

const logger = createApiLogger("voskClient");

function stringFromRecord(
	record: Record<string, unknown>,
	keys: string[],
): string {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return "";
}

function numberFromUnknown(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function averageConfidence(values: number[]): number | null {
	const filtered = values.filter(
		(value) => Number.isFinite(value) && value >= 0 && value <= 1,
	);
	if (!filtered.length) return null;
	return Math.max(
		0,
		Math.min(
			1,
			filtered.reduce((sum, value) => sum + value, 0) / filtered.length,
		),
	);
}

function textFromVoskPayload(payload: Record<string, unknown>): string {
	const directText = stringFromRecord(payload, [
		"text",
		"transcript",
		"partial",
	]);
	if (directText) return directText;

	const result = payload.result;
	if (isPlainRecord(result)) {
		const resultText = stringFromRecord(result, [
			"text",
			"transcript",
		]);
		if (resultText) return resultText;
	}
	if (Array.isArray(result)) {
		const words = result
			.map((item) =>
				isPlainRecord(item)
					? stringFromRecord(item, ["word", "text"])
					: "",
			)
			.filter(Boolean);
		if (words.length) return words.join(" ");
	}

	const alternatives = payload.alternatives;
	if (Array.isArray(alternatives)) {
		const alternative = alternatives.find(isPlainRecord);
		if (alternative)
			return stringFromRecord(alternative, ["text", "transcript"]);
	}

	return "";
}

function confidenceFromVoskPayload(
	payload: Record<string, unknown>,
): number | null {
	const directConfidence = numberFromUnknown(payload.confidence);
	if (directConfidence !== null)
		return Math.max(0, Math.min(1, directConfidence));

	const result = payload.result;
	if (Array.isArray(result)) {
		return averageConfidence(
			result
				.map((item) =>
					isPlainRecord(item)
						? numberFromUnknown(item.conf)
						: null,
				)
				.filter((value): value is number => value !== null),
		);
	}

	const alternatives = payload.alternatives;
	if (Array.isArray(alternatives)) {
		return averageConfidence(
			alternatives
				.map((item) =>
					isPlainRecord(item)
						? numberFromUnknown(item.confidence)
						: null,
				)
				.filter((value): value is number => value !== null),
		);
	}

	return null;
}

export async function transcribeLocalVoskBridge(input: {
	audio: Buffer;
	mimeType: string;
	language: string;
	specialty?: DentalSpecialty | null;
	source?: SpeechChunkUploadInput["source"];
}): Promise<ProviderTranscript> {
	const endpoint = localSpeechTranscribeUrl("vosk_local");
	if (!endpoint) {
		throw new Error(
			"Локальный модуль Vosk не настроен: укажите адрес локального модуля в серверных настройках клиники.",
		);
	}

	const form = new FormData();
	form.append(
		"file",
		new Blob([new Uint8Array(input.audio)], { type: input.mimeType }),
		fileNameForMime(input.mimeType),
	);
	form.append("language", normalizeLanguage(input.language));
	if (input.source) form.append("source", input.source);
	if (input.specialty) form.append("specialty", input.specialty);

	const headers: Record<string, string> = {};
	const apiKey = localSpeechApiKey("vosk_local");
	if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

	const response = await fetchWithProviderTimeout(
		endpoint,
		{
			method: "POST",
			headers,
			body: form,
		},
		localSpeechTimeoutMs(),
	);
	const parsedJson = await parseResponseJsonSafe(response, {
		logger,
		provider: "Vosk Local",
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
			"Локальный модуль Vosk вернул некорректный JSON-ответ.",
			{ statusCode: 502, retryable: true },
		);
	}

	const text = textFromVoskPayload(payload);
	return {
		text,
		confidence: confidenceFromVoskPayload(payload),
		warnings: text
			? [
					"Использован локальный модуль Vosk; пунктуацию и стоматологические термины нужно проверить перед подписанием.",
				]
			: [
					"Локальный модуль Vosk не вернул текст; оставьте печатный локальный черновик как восстановление.",
				],
	};
}
