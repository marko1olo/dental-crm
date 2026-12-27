/**
 * systemStatusApi.ts — Канонический HTTP-транспорт проверки состояния сервера клиники.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { resolveApiOrigin, resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface HealthProbeResult {
	readonly ok: boolean;
	readonly status: number;
	readonly latencyMs: number;
}

export interface HealthProbeOptions {
	readonly baseUrl?: string | null | undefined;
	readonly method?: "GET" | "HEAD" | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly signal?: AbortSignal | null | undefined;
}

export async function probeServerHealthApi(
	signalOrOptions?: AbortSignal | HealthProbeOptions,
): Promise<HealthProbeResult> {
	const options: HealthProbeOptions =
		signalOrOptions && typeof signalOrOptions === "object" && "aborted" in signalOrOptions
			? { signal: signalOrOptions }
			: (signalOrOptions ?? {});
	const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
	const origin = resolveApiOrigin(options.baseUrl);
	const res = await fetch(`${origin}/api/health`, {
		method: options.method ?? "GET",
		cache: "no-store",
		...(options.headers ? { headers: options.headers } : {}),
		...(options.signal ? { signal: options.signal } : {}),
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
		available: z.boolean().optional(),
		reason: z.string().nullable().optional(),
		provider: z.string(),
		endpoint: z.string().optional(),
		routing: z.string().optional(),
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
			.passthrough()
			.optional(),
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

const auditEventIngestResponseSchema = z
	.object({
		success: z.literal(true),
		count: z.number().int().nonnegative(),
		insertedIds: z.array(z.string()),
	})
	.passthrough();

export type AuditEventIngestResult = z.infer<typeof auditEventIngestResponseSchema>;

export async function ingestAuditEventsApi(
	events: Record<string, unknown> | readonly Record<string, unknown>[],
	options?: ClinicalRequestOptions,
): Promise<AuditEventIngestResult> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/audit/events"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		body: JSON.stringify(events),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		auditEventIngestResponseSchema,
		"systemStatusApi",
		"журнала аудита",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"журнала аудита",
				"Сервис журнала аудита недоступен.",
			),
	);
}
