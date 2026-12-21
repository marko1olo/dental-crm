/**
 * systemStatusApi.ts — Канонический HTTP-транспорт проверки состояния сервера клиники.
 */

import { z } from "zod";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface HealthProbeResult {
	readonly ok: boolean;
	readonly status: number;
	readonly latencyMs: number;
}

export async function probeServerHealthApi(signal?: AbortSignal): Promise<HealthProbeResult> {
	const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
	const res = await fetch(resolveApiUrl("/api/health"), {
		method: "GET",
		cache: "no-store",
		...(signal ? { signal } : {}),
	});
	const finishedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
	return {
		ok: res.ok,
		status: res.status,
		latencyMs: Math.max(1, Math.round(finishedAt - startedAt)),
	};
}

export const speechLiveStatusResponseSchema = z
	.object({
		ok: z.literal(true),
		provider: z.string(),
		endpoint: z.string(),
		routing: z.string(),
		model: z.string(),
		proxy: z
			.object({
				enabled: z.boolean(),
				url: z.string().nullable().optional(),
				protocol: z.string().nullable().optional(),
				host: z.string().nullable().optional(),
				port: z.number().nullable().optional(),
				hasAuth: z.boolean().optional(),
			})
			.passthrough(),
		keyPool: z
			.object({
				configuredKeyCount: z.number().int().nonnegative(),
				availableKeyCount: z.number().int().nonnegative(),
				coolingDownKeyCount: z.number().int().nonnegative(),
				rotationEnabled: z.boolean(),
			})
			.passthrough(),
		dentalVocabularyTermsCount: z.number().int().nonnegative(),
	})
	.passthrough();

export type SpeechLiveStatusResponse = z.infer<typeof speechLiveStatusResponseSchema>;

export async function fetchSpeechLiveStatusApi(
	options?: ReadApiRequestOptions,
): Promise<SpeechLiveStatusResponse> {
	const res = await fetch(resolveApiUrl("/api/v1/speech/live/status"), {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		speechLiveStatusResponseSchema,
		"systemStatusApi",
		"статуса голосовой диктовки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"статуса голосовой диктовки",
				"Сервис голосовой диктовки сейчас недоступен.",
			),
	);
}
