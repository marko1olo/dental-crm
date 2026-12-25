/**
 * apps/web/src/lib/query/useClinicMutation.ts
 *
 * Идемпотентная обёртка мутаций DENTE CRM поверх React Query (Пакет F1-A).
 * Инварианты:
 * - RFC 9562 UUIDv7 Idempotency-Key генерируется ровно 1 раз при инициации мутации
 *   и переиспользуется на всех ретраях и в Едином Outbox.
 * - В офлайне при offlinePolicy === "enqueue_outbox" пишет в единую очередь
 *   с понятным русским описанием без дев-жаргона.
 * - При !res.ok (4xx/5xx) пробрасывает HttpResponseError / Conflict409Error и
 *   показывает тост с повтором; при успехе точечно инвалидирует clinicQueryKeys.
 */

import { useCallback, useContext, useRef } from "react";
import {
	QueryClientContext,
	useMutation,
	type QueryClient,
	type QueryKey,
	type UseMutationResult,
} from "@tanstack/react-query";
import { denteQueryClient } from "../queryClient.js";
import { generateUuidV7 } from "@dental/shared";
import { showToast } from "../../components/GlobalToast.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { enqueueOfflineMutation } from "../../services/offline/storage/syncQueue/idbBatchOperations.js";
import { resolveActiveOfflineOrgScope } from "../../services/offline/storage/constants.js";
import type {
	EnqueueMutationInput,
	MutationAction,
	MutationEntityType,
	OfflineMutation,
} from "../../services/offline/types.js";
import {
	HttpResponseError,
	extractErrorMessageFromPayload,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	readApiErrorPayload,
	type JsonValidator,
} from "../apiResponseHandler.js";
import { denteClinicalMutationHeaders } from "../denteRequestHeaders.js";
import { isTransientNetworkFailure } from "../resilience/apiClientResilience.js";
import { resolveApiUrl } from "../resolveApiUrl.js";
import { createCombinedAbortSignal } from "./useClinicQuery.js";

const DEFAULT_MUTATION_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAYS_MS = [200, 600] as const;

export class Conflict409Error extends HttpResponseError {
	public readonly serverEntity: unknown;
	public readonly serverUpdatedAt: string | undefined;

	constructor(
		message: string,
		serverEntity: unknown = undefined,
		serverUpdatedAt?: string,
	) {
		super(message, 409);
		this.name = "Conflict409Error";
		this.serverEntity = serverEntity;
		this.serverUpdatedAt = serverUpdatedAt;
	}
}

export type ClinicMutationOfflinePolicy =
	| "enqueue_outbox"
	| "online_only_with_retry_toast";

export interface ClinicMutationDoctorSummary {
	readonly title: string;
	readonly patientName?: string | undefined;
}

export interface ClinicMutationOutboxMeta {
	readonly entityType?: MutationEntityType | undefined;
	readonly entityId?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly action?: MutationAction | undefined;
}

export interface ClinicMutationSuccessOutcome<TOutput> {
	readonly status: "synced";
	readonly data: TOutput;
	readonly idempotencyKey: string;
}

export interface ClinicMutationQueuedOutcome {
	readonly status: "queued_offline";
	readonly idempotencyKey: string;
	readonly mutationId: string;
	readonly summaryTitle: string;
	readonly patientName?: string | undefined;
}

export type ClinicMutationOutcome<TOutput> =
	| ClinicMutationSuccessOutcome<TOutput>
	| ClinicMutationQueuedOutcome;

export interface ClinicMutationRequestArgs<TInput> {
	readonly input: TInput;
	readonly headers: Record<string, string>;
	readonly idempotencyKey: string;
	readonly signal: AbortSignal;
	readonly body: BodyInit | undefined;
}

export interface ClinicMutationOptions<TInput, TOutput> {
	readonly endpoint?: string | ((input: TInput) => string) | undefined;
	readonly requestFn?: ((args: ClinicMutationRequestArgs<TInput>) => Promise<Response>) | undefined;
	readonly method: "POST" | "PUT" | "PATCH" | "DELETE";
	readonly responseSchema: JsonValidator<TOutput>;
	readonly invalidates: (output: TOutput, input: TInput) => readonly QueryKey[];
	readonly offlinePolicy: ClinicMutationOfflinePolicy;
	readonly entitySummaryForDoctor?: ((input: TInput) => ClinicMutationDoctorSummary) | undefined;
	readonly outboxMeta?: ((input: TInput) => ClinicMutationOutboxMeta) | undefined;
	readonly buildBody?: ((input: TInput) => BodyInit | Record<string, unknown> | undefined) | undefined;
	readonly headers?: Record<string, string> | undefined;
	readonly timeoutMs?: number | undefined;
	readonly maxTransientRetries?: number | undefined;
	readonly retryDelaysMs?: readonly number[] | undefined;
	readonly errorTitle?: string | undefined;
	readonly onSuccess?: ((output: TOutput, input: TInput) => void | Promise<void>) | undefined;
	readonly onEnqueuedOffline?:
		| ((result: ClinicMutationQueuedOutcome, input: TInput) => void | Promise<void>)
		| undefined;
	readonly onConflict409?: ((error: Conflict409Error, input: TInput) => void) | undefined;
	readonly onError?: ((error: Error, input: TInput) => void) | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly enqueueOutboxFn?:
		| ((entry: EnqueueMutationInput<unknown>) => Promise<OfflineMutation<unknown>>)
		| undefined;
	readonly isOnlineFn?: (() => boolean) | undefined;
	readonly showToastFn?: typeof showToast | undefined;
}

export interface ExecuteClinicMutationParams<TInput, TOutput> {
	readonly options: ClinicMutationOptions<TInput, TOutput>;
	readonly input: TInput;
	readonly queryClient: QueryClient;
	readonly idempotencyKey?: string | undefined;
	readonly onRetryWithSameKey?: (() => void) | undefined;
}

function methodToDefaultAction(
	method: "POST" | "PUT" | "PATCH" | "DELETE",
): MutationAction {
	if (method === "POST") return "create";
	if (method === "DELETE") return "delete";
	return "update";
}

function resolveBodyPayload<TInput, TOutput>(
	options: ClinicMutationOptions<TInput, TOutput>,
	input: TInput,
): { readonly serializedBody: BodyInit | undefined; readonly rawBody: unknown } {
	if (options.buildBody) {
		const built = options.buildBody(input);
		if (built === undefined) {
			return { serializedBody: undefined, rawBody: undefined };
		}
		if (
			typeof built === "string" ||
			(typeof FormData !== "undefined" && built instanceof FormData) ||
			(typeof Blob !== "undefined" && built instanceof Blob) ||
			(typeof URLSearchParams !== "undefined" && built instanceof URLSearchParams) ||
			built instanceof ArrayBuffer
		) {
			return { serializedBody: built, rawBody: built };
		}
		return { serializedBody: JSON.stringify(built), rawBody: built };
	}

	if (options.method === "DELETE" && (input === undefined || input === null)) {
		return { serializedBody: undefined, rawBody: undefined };
	}
	if (input === undefined) {
		return { serializedBody: undefined, rawBody: undefined };
	}
	return { serializedBody: JSON.stringify(input), rawBody: input };
}

function extractConflictDetails(
	payload: unknown,
	fallbackMessage: string,
): { readonly message: string; readonly serverEntity: unknown; readonly serverUpdatedAt: string | undefined } {
	const message = extractErrorMessageFromPayload(payload, fallbackMessage, 409);
	if (!isPlainRecord(payload)) {
		return { message, serverEntity: undefined, serverUpdatedAt: undefined };
	}
	const nestedData = isPlainRecord(payload.data) ? payload.data : null;
	const serverEntity =
		payload.serverEntity ??
		nestedData?.serverEntity ??
		payload.current ??
		payload.entity;
	const rawUpdatedAt =
		payload.serverUpdatedAt ??
		nestedData?.serverUpdatedAt ??
		payload.updatedAt;
	const serverUpdatedAt =
		typeof rawUpdatedAt === "string" && rawUpdatedAt.trim() !== ""
			? rawUpdatedAt.trim()
			: undefined;
	return { message, serverEntity, serverUpdatedAt };
}

function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		if (
			typeof timer === "object" &&
			timer !== null &&
			"unref" in timer &&
			typeof timer.unref === "function"
		) {
			timer.unref();
		}
	});
}

async function enqueueMutationForOffline<TInput, TOutput>(
	options: ClinicMutationOptions<TInput, TOutput>,
	input: TInput,
	resolvedEndpoint: string,
	rawBody: unknown,
	idempotencyKey: string,
	toastFn: typeof showToast,
): Promise<ClinicMutationQueuedOutcome> {
	const summary = options.entitySummaryForDoctor?.(input) ?? {
		title: "Сохранение изменений",
	};
	const meta = options.outboxMeta?.(input);
	const orgId = meta?.organizationId ?? resolveActiveOfflineOrgScope();
	const enqueueImpl = options.enqueueOutboxFn ?? enqueueOfflineMutation;

	const queued = await enqueueImpl({
		mutationId: idempotencyKey,
		idempotencyKey,
		entityType: meta?.entityType ?? "GENERIC",
		entityId: meta?.entityId ?? idempotencyKey,
		action: meta?.action ?? methodToDefaultAction(options.method),
		endpoint: resolvedEndpoint,
		organizationId: orgId,
		payload: {
			method: options.method,
			endpoint: resolvedEndpoint,
			body: rawBody,
			summaryForDoctor: summary,
		},
	});

	const queuedOutcome: ClinicMutationQueuedOutcome = {
		status: "queued_offline",
		idempotencyKey,
		mutationId: queued.mutationId,
		summaryTitle: summary.title,
		...(summary.patientName !== undefined ? { patientName: summary.patientName } : {}),
	};

	const patientSuffix = summary.patientName ? ` (${summary.patientName})` : "";
	toastFn(
		`Нет связи с сервером — «${summary.title}»${patientSuffix} сохранено локально и отправится автоматически.`,
		"info",
		5000,
	);

	await options.onEnqueuedOffline?.(queuedOutcome, input);
	return queuedOutcome;
}

/**
 * Исполняет идемпотентную мутацию с единым UUIDv7 Idempotency-Key.
 * Гарантирует неизменность ключа на всех ретраях, в Outbox и при повторе из тоста.
 */
export async function executeClinicMutation<TInput, TOutput>(
	params: ExecuteClinicMutationParams<TInput, TOutput>,
): Promise<ClinicMutationOutcome<TOutput>> {
	const { options, input, queryClient, onRetryWithSameKey } = params;
	const idempotencyKey = params.idempotencyKey ?? generateUuidV7();
	const toastFn = options.showToastFn ?? showToast;
	const resolvedEndpoint =
		typeof options.endpoint === "function"
			? options.endpoint(input)
			: (options.endpoint ?? "");
	const { serializedBody, rawBody } = resolveBodyPayload(options, input);
	const errorTitle = options.errorTitle ?? "Не удалось сохранить изменения";

	const isOnline = options.isOnlineFn
		? options.isOnlineFn()
		: typeof navigator === "undefined"
			? true
			: navigator.onLine !== false;

	if (!isOnline) {
		if (options.offlinePolicy === "enqueue_outbox") {
			return enqueueMutationForOffline(
				options,
				input,
				resolvedEndpoint,
				rawBody,
				idempotencyKey,
				toastFn,
			);
		}

		const offlineErr = new HttpResponseError(
			"Нет подключения к сети. Проверьте соединение и повторите действие.",
			0,
		);
		toastFn(
			offlineErr.message,
			"error",
			6000,
			onRetryWithSameKey
				? { label: "Повторить", onAction: onRetryWithSameKey }
				: undefined,
		);
		options.onError?.(offlineErr, input);
		throw offlineErr;
	}

	const fetchImpl =
		options.fetchFn ??
		(typeof window !== "undefined" && typeof window.fetch === "function"
			? window.fetch.bind(window)
			: globalThis.fetch);

	const maxRetries = Math.max(0, options.maxTransientRetries ?? 2);
	const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
	const targetUrl = resolveApiUrl(resolvedEndpoint);

	let lastResponse: Response | null = null;
	let lastError: unknown = null;

	for (let attempt = 0; attempt <= maxRetries; attempt++) {
		const { signal, cleanup } = createCombinedAbortSignal(
			undefined,
			options.timeoutMs ?? DEFAULT_MUTATION_TIMEOUT_MS,
		);

		try {
			const baseHeaders: Record<string, string> = {
				...(serializedBody !== undefined && typeof serializedBody === "string"
					? { "Content-Type": "application/json" }
					: {}),
				...(options.headers ?? {}),
				"Idempotency-Key": idempotencyKey,
				"X-Idempotency-Key": idempotencyKey,
			};
			const headers = denteClinicalMutationHeaders(baseHeaders);

			let response: Response;
			if (options.requestFn) {
				response = await options.requestFn({
					input,
					headers,
					idempotencyKey,
					signal,
					body: serializedBody,
				});
			} else {
				response = await fetchImpl(targetUrl, {
					method: options.method,
					headers,
					...(serializedBody !== undefined ? { body: serializedBody } : {}),
					signal,
				});
			}

			if (
				(response.status === 502 ||
					response.status === 503 ||
					response.status === 504) &&
				attempt < maxRetries
			) {
				lastResponse = response;
				const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 300;
				clientLogger.warn(
					`Transient HTTP ${response.status} on ${options.method} ${resolvedEndpoint}, retrying with same key`,
					{ attempt: attempt + 1, idempotencyKey },
					{ module: "ClinicMutation" },
				);
				await sleep(delay);
				continue;
			}

			if (response.status === 409) {
				const payload = await readApiErrorPayload(response);
				const conflict = extractConflictDetails(
					payload,
					"Данные были изменены на другом рабочем месте",
				);
				const conflictError = new Conflict409Error(
					conflict.message,
					conflict.serverEntity,
					conflict.serverUpdatedAt,
				);
				toastFn(
					conflict.message,
					"warning",
					7000,
					onRetryWithSameKey
						? { label: "Повторить", onAction: onRetryWithSameKey }
						: undefined,
				);
				options.onConflict409?.(conflictError, input);
				options.onError?.(conflictError, input);
				throw conflictError;
			}

			if (!response.ok) {
				const errMsg = await readApiErrorMessage(response, errorTitle);
				const httpError = new HttpResponseError(errMsg, response.status);
				toastFn(
					errMsg,
					"error",
					6000,
					onRetryWithSameKey
						? { label: "Повторить", onAction: onRetryWithSameKey }
						: undefined,
				);
				options.onError?.(httpError, input);
				throw httpError;
			}

			const parsedOutput = await parseJsonEnvelope(
				response,
				options.responseSchema,
				errorTitle,
			);

			const keysToInvalidate = options.invalidates(parsedOutput, input);
			await Promise.all(
				keysToInvalidate.map((queryKey) =>
					queryClient.invalidateQueries({ queryKey }),
				),
			);

			await options.onSuccess?.(parsedOutput, input);

			return {
				status: "synced",
				data: parsedOutput,
				idempotencyKey,
			};
		} catch (error: unknown) {
			if (error instanceof HttpResponseError) {
				throw error;
			}
			lastError = error;

			if (isTransientNetworkFailure(error) && attempt < maxRetries) {
				const delay = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 300;
				clientLogger.warn(
					`Network failure on ${options.method} ${resolvedEndpoint}, retrying with same key`,
					{
						attempt: attempt + 1,
						error: error instanceof Error ? error.message : String(error),
					},
					{ module: "ClinicMutation" },
				);
				await sleep(delay);
				continue;
			}

			const message =
				error instanceof Error && error.message.trim() !== ""
					? `${errorTitle}: ${error.message}`
					: errorTitle;
			const wrappedError = new HttpResponseError(message, 0);
			toastFn(
				message,
				"error",
				6000,
				onRetryWithSameKey
					? { label: "Повторить", onAction: onRetryWithSameKey }
					: undefined,
			);
			options.onError?.(wrappedError, input);
			throw wrappedError;
		} finally {
			cleanup();
		}
	}

	if (lastResponse) {
		const errMsg = await readApiErrorMessage(lastResponse, errorTitle);
		const httpError = new HttpResponseError(errMsg, lastResponse.status);
		toastFn(
			errMsg,
			"error",
			6000,
			onRetryWithSameKey
				? { label: "Повторить", onAction: onRetryWithSameKey }
				: undefined,
		);
		options.onError?.(httpError, input);
		throw httpError;
	}

	const fallbackErr = new HttpResponseError(
		lastError instanceof Error ? lastError.message : errorTitle,
		0,
	);
	toastFn(fallbackErr.message, "error", 6000);
	options.onError?.(fallbackErr, input);
	throw fallbackErr;
}

export function useClinicMutation<TInput, TOutput>(
	options: ClinicMutationOptions<TInput, TOutput>,
): UseMutationResult<ClinicMutationOutcome<TOutput>, HttpResponseError, TInput> {
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const optionsRef = useRef(options);
	optionsRef.current = options;

	// Храним пару (input, idempotencyKey) для ручного повтора из тоста без генерации нового UUID
	const lastAttemptRef = useRef<{
		readonly input: TInput;
		readonly idempotencyKey: string;
	} | null>(null);

	const runWithFixedKey = useCallback(
		async (
			input: TInput,
			fixedIdempotencyKey: string,
		): Promise<ClinicMutationOutcome<TOutput>> => {
			lastAttemptRef.current = {
				input,
				idempotencyKey: fixedIdempotencyKey,
			};
			return executeClinicMutation({
				options: optionsRef.current,
				input,
				queryClient,
				idempotencyKey: fixedIdempotencyKey,
				onRetryWithSameKey: () => {
					const latest = lastAttemptRef.current;
					if (latest) {
						void runWithFixedKey(latest.input, latest.idempotencyKey).catch(
							(retryErr: unknown) => {
								clientLogger.warn(
									"Manual retry from error toast failed",
									{
										error:
											retryErr instanceof Error
												? retryErr.message
												: String(retryErr),
									},
									{ module: "ClinicMutation" },
								);
							},
						);
					}
				},
			});
		},
		[queryClient],
	);

	return useMutation<ClinicMutationOutcome<TOutput>, HttpResponseError, TInput>({
		retry: false,
		mutationFn: async (input: TInput) => {
			// Критический инвариант: UUIDv7 создаётся ровно один раз на инициацию мутации
			const initialIdempotencyKey = generateUuidV7();
			return runWithFixedKey(input, initialIdempotencyKey);
		},
	}, queryClient);
}
