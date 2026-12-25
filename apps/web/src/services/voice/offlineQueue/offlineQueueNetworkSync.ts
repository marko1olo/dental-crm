/**
 * offlineQueueNetworkSync.ts — Обработчик сетевой синхронизации с Speech API Fastify
 */

import {
	speechTranscriptionChunkSchema,
	type SpeechTranscriptionChunk,
} from "@dental/shared";
import { generateUuidV7 } from "@dental/shared/sync/hashing";
import { z } from "zod";
import { HttpResponseError, isPlainRecord, parseJsonResponse } from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";
import { logger } from "../../../utils/logger";
import type { PendingTranscriptionRecord } from "./types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOICE_SYNC_FETCH_TIMEOUT_MS = 30_000;

async function fetchWithAbortTimeout(url: string, init: RequestInit): Promise<Response> {
	const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
	const timer = controller ? setTimeout(() => controller.abort(), VOICE_SYNC_FETCH_TIMEOUT_MS) : null;
	if (timer && typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
	try {
		return await fetch(url, {
			...init,
			...(controller ? { signal: controller.signal } : {}),
		});
	} finally {
		if (timer) clearTimeout(timer);
	}
}

function toCleanUuid(value?: string | null): string | null {
	if (!value) return null;
	const trimmed = value.trim();
	return UUID_PATTERN.test(trimmed) ? trimmed : null;
}

function unwrapEnvelope(json: unknown): Record<string, unknown> {
	if (isPlainRecord(json) && isPlainRecord(json.data)) {
		return json.data;
	}
	return isPlainRecord(json) ? json : {};
}

export interface PostSpeechTranscribeChunkOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly useAbortTimeout?: boolean | undefined;
	readonly endpoint?: string | undefined;
	readonly credentials?: RequestCredentials | undefined;
	readonly omitJsonContentType?: boolean | undefined;
	readonly throwOnNonOk?: boolean | undefined;
}

/**
 * Канонический POST /api/speech/transcribe-chunk (SSOT для потоковой диктовки, очереди и приёма).
 */
export async function postSpeechTranscribeChunkRaw(
	body: BodyInit,
	options?: PostSpeechTranscribeChunkOptions,
): Promise<Response> {
	const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
	const omitJsonContentType = isFormData || Boolean(options?.omitJsonContentType);
	const callerHeaders: Record<string, string> = {};
	if (options?.headers) {
		for (const [key, value] of Object.entries(options.headers)) {
			if (omitJsonContentType && key.toLowerCase() === "content-type") continue;
			callerHeaders[key] = value;
		}
	}
	const existingKey = Object.entries(callerHeaders).find(
		([key, value]) => key.toLowerCase() === "idempotency-key" && value.trim().length > 0,
	)?.[1];
	const headers = denteClinicalMutationHeaders({
		...(omitJsonContentType ? {} : { "Content-Type": "application/json" }),
		...callerHeaders,
		"Idempotency-Key": options?.idempotencyKey?.trim() || existingKey?.trim() || generateUuidV7(),
	});
	const controller =
		options?.useAbortTimeout && !options.signal && typeof AbortController !== "undefined"
			? new AbortController()
			: null;
	const timer = controller ? setTimeout(() => controller.abort(), VOICE_SYNC_FETCH_TIMEOUT_MS) : null;
	if (timer && typeof timer === "object" && "unref" in timer && typeof timer.unref === "function") {
		timer.unref();
	}
	try {
		const res = await fetch(resolveApiUrl(options?.endpoint ?? "/api/speech/transcribe-chunk"), {
			method: "POST",
			...(options?.credentials !== undefined ? { credentials: options.credentials } : {}),
			headers,
			body,
			...(options?.signal ? { signal: options.signal } : controller ? { signal: controller.signal } : {}),
		});
		if (options?.throwOnNonOk && !res.ok) {
			const errorMsg = `HTTP ${res.status} ${res.statusText} for speech chunk upload`;
			logger.error(`[networkUtils] ${errorMsg}`);
			throw new HttpResponseError(errorMsg, res.status);
		}
		return res;
	} finally {
		if (timer) clearTimeout(timer);
	}
}

export async function executeDefaultSyncHandler(
	record: PendingTranscriptionRecord,
	syncEndpoint?: string,
): Promise<{ success: boolean; text?: string; error?: string }> {
	if (typeof fetch === "undefined") {
		return { success: false, error: "fetch API is not available" };
	}

	const deterministicKey = record.idempotencyKey ?? generateUuidV7();

	if (record.audioBase64) {
		const visitId = toCleanUuid(record.context?.visitId);
		const patientId = toCleanUuid(record.context?.patientId);
		const organizationId = toCleanUuid(record.context?.organizationId);
		const payload = {
			recordingId: record.id,
			chunkIndex: 0,
			mimeType: "audio/wav" as const,
			audioBase64: record.audioBase64,
			durationMs: record.durationMs,
			source: visitId ? ("visit" as const) : ("document" as const),
			...(organizationId ? { organizationId } : {}),
			patientId,
			visitId,
			specialty: record.specialty || "therapy",
			language: "ru",
		};

		const response = await postSpeechTranscribeChunkRaw(JSON.stringify(payload), {
			endpoint: syncEndpoint,
			credentials: "include",
			idempotencyKey: deterministicKey,
			useAbortTimeout: true,
		});

		if (!response.ok) {
			return {
				success: false,
				error: `Бэкенд вернул статус ${response.status}`,
			};
		}

		const rawJson: unknown = await response.json();
		const data = unwrapEnvelope(rawJson);
		const chunkObj = isPlainRecord(data.chunk) ? data.chunk : null;
		const chunkTranscript = chunkObj && typeof chunkObj.transcript === "string" ? chunkObj.transcript : undefined;
		const dataText = typeof data.text === "string" ? data.text : undefined;
		const textResult = chunkTranscript ?? dataText ?? record.rawText;
		return {
			success: true,
			...(textResult ? { text: textResult } : {}),
		};
	}

	if (record.rawText && record.rawText.trim()) {
		const polishPayload = {
			transcript: record.rawText.trim(),
			specialty: record.specialty || "universal",
			source: "recording_chunk" as const,
		};

		try {
			const response = await fetchWithAbortTimeout("/api/speech/polish-transcript", {
				method: "POST",
				credentials: "include",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": deterministicKey,
				}),
				body: JSON.stringify(polishPayload),
			});

			if (response.ok) {
				const rawJson: unknown = await response.json();
				const data = unwrapEnvelope(rawJson);
				const norm = typeof data.normalizedTranscript === "string" ? data.normalizedTranscript : "";
				const polished = typeof data.polishedTranscript === "string" ? data.polishedTranscript : "";
				const fallbackText = typeof data.text === "string" ? data.text : "";
				return {
					success: true,
					text: norm || polished || fallbackText || record.rawText,
				};
			}
		} catch (polishErr: unknown) {
			// Если полировка недоступна, сохраняем исходный распознанный текст
			logger.warn("[offlineQueueNetworkSync] Transcript polish unavailable, keeping raw transcript:", polishErr);
		}

		return {
			success: true,
			text: record.rawText,
		};
	}

	return {
		success: true,
		text: record.rawText || "",
	};
}

const speechChunksListSchema = z.array(speechTranscriptionChunkSchema);

export async function fetchSpeechRecordingChunks(input: {
	readonly recordingId: string;
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
}): Promise<readonly SpeechTranscriptionChunk[]> {
	const params = new URLSearchParams({ recordingId: input.recordingId.trim() });
	if (input.visitId?.trim()) params.set("visitId", input.visitId.trim());
	if (input.patientId?.trim()) params.set("patientId", input.patientId.trim());
	const response = await fetchWithAbortTimeout(`/api/speech/chunks?${params.toString()}`, {
		method: "GET",
		credentials: "include",
		cache: "no-store",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	return parseJsonResponse(
		response,
		speechChunksListSchema,
		"Не удалось загрузить фрагменты диктовки",
	);
}
