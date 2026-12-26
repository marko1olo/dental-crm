/**
 * naPopravkuRtaClient.ts — Клиент НаПоправку RTA API (`github.com/napopravku/rta-api-service-client`).
 *
 * Проверено по официальному клиенту и Postman-коллекции (`master`):
 * - Base URI: `https://rta-api.napopravku.ru/api/v1/` (`src/Remote/HttpClient.php:20`)
 * - Документация: `https://documenter.getpostman.com/view/24227456/2s9Xy3rBGX` (`README.md:27`)
 * - Авторизация: `Accept: application/json`, `Authorization: Bearer <token>`
 * - Реальные методы `src/RemoteRtaApiClient.php:44-62`:
 *   `GET clinics`, `POST clinics`, `GET doctors`, `POST doctors`,
 *   `GET slots`, `POST slots`, `GET clinics/services`, `POST clinics/services`,
 *   `GET appointments`, `POST appointments/set-received`.
 * - ВАЖНО (WebTruth): в публичном `rta-api-service-client` НЕТ методов
 *   `cancelAppointment` и `updateAppointmentStatus` — выдуманные пути не добавлены.
 * - Конверт ответов (`src/Remote/HttpClient.php:139`): `{ "result": ... }`.
 * - Регламент (`README.md:29-39`): опрос `getAppointments(is_received=false)` раз в ~2 мин,
 *   подтверждение `receiveAppointment` до 10-минутной автоотмены; слоты раз в <=10 мин; UTC.
 */

import { z } from "zod";
import { parseJsonStringSafe } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	AggregatorGatewayError,
	ssrfSafeAggregatorFetch,
} from "./aggregatorTransport.js";
import type { AggregatorHttpTransportOptions } from "./aggregatorTypes.js";

const logger = createApiLogger("naPopravkuRtaClient");

export const NAPOPRAVKU_RTA_DEFAULT_BASE_URL = "https://rta-api.napopravku.ru/api/v1/";
export const NAPOPRAVKU_RTA_DEFAULT_PER_PAGE = 10;
export const NAPOPRAVKU_RTA_MAX_PER_PAGE = 100;
export const NAPOPRAVKU_RTA_RECOMMENDED_POLL_INTERVAL_MS = 120_000;
export const NAPOPRAVKU_RTA_AUTO_CANCEL_MS = 600_000;
export const NAPOPRAVKU_RTA_MAX_SLOTS_INTERVAL_MS = 600_000;

const DEFAULT_MAX_POLL_PAGES = 10;

export type NaPopravkuRtaErrorCode =
	| "NA_POPRAVKU_MISSING_TOKEN"
	| "NA_POPRAVKU_INVALID_CONFIG"
	| "NA_POPRAVKU_INVALID_REQUEST"
	| "NA_POPRAVKU_AUTH_ERROR"
	| "NA_POPRAVKU_NOT_FOUND"
	| "NA_POPRAVKU_VALIDATION_ERROR"
	| "NA_POPRAVKU_RATE_LIMITED"
	| "NA_POPRAVKU_REMOTE_ERROR"
	| "NA_POPRAVKU_TIMEOUT"
	| "NA_POPRAVKU_ABORTED"
	| "NA_POPRAVKU_NETWORK_ERROR"
	| "NA_POPRAVKU_INVALID_RESPONSE";

export class NaPopravkuRtaError extends Error {
	readonly code: NaPopravkuRtaErrorCode;
	readonly statusCode: number;
	readonly retryable: boolean;
	readonly needsReauth: boolean;
	readonly validationErrors: Readonly<Record<string, readonly string[]>> | undefined;
	readonly humanMessageRu: string;

	constructor(input: {
		readonly code: NaPopravkuRtaErrorCode;
		readonly message: string;
		readonly statusCode: number;
		readonly retryable?: boolean | undefined;
		readonly needsReauth?: boolean | undefined;
		readonly validationErrors?: Readonly<Record<string, readonly string[]>> | undefined;
		readonly humanMessageRu: string;
	}) {
		super(input.message);
		this.name = "NaPopravkuRtaError";
		this.code = input.code;
		this.statusCode = input.statusCode;
		this.retryable = input.retryable === true;
		this.needsReauth = input.needsReauth === true;
		this.validationErrors = input.validationErrors;
		this.humanMessageRu = input.humanMessageRu;
	}
}

export interface NaPopravkuRtaClientConfig {
	readonly token: string;
	readonly baseUrl?: string | undefined;
	readonly transport?: AggregatorHttpTransportOptions | undefined;
}

export interface NaPopravkuRtaRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly transport?: AggregatorHttpTransportOptions | undefined;
}

const hhMmSchema = z
	.string()
	.regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Ожидается время в формате ЧЧ:ММ");

const dateYmdSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Ожидается дата в формате ГГГГ-ММ-ДД");

export const naPopravkuGetAppointmentsRequestSchema = z
	.object({
		page: z.number().int().min(1).max(10_000).optional(),
		perPage: z.number().int().min(1).max(NAPOPRAVKU_RTA_MAX_PER_PAGE).optional(),
		sortBy: z.string().trim().min(1).max(64).optional(),
		sortDir: z.enum(["asc", "desc"]).optional(),
		misClinicId: z.string().trim().min(1).max(160).optional(),
		uuids: z.array(z.string().trim().min(1).max(128)).max(100).optional(),
		from: z.string().trim().min(10).max(40).optional(),
		to: z.string().trim().min(10).max(40).optional(),
		isReceived: z.boolean().optional(),
		isCancelled: z.boolean().optional(),
		cancelledFrom: z.string().trim().min(10).max(40).optional(),
		cancelledTo: z.string().trim().min(10).max(40).optional(),
	})
	.strict();

export type NaPopravkuGetAppointmentsParams = z.input<
	typeof naPopravkuGetAppointmentsRequestSchema
>;

export const naPopravkuReceiveAppointmentRequestSchema = z
	.object({
		appointmentUuid: z.string().trim().min(1).max(128),
		message: z.string().trim().max(1_000).nullable().optional(),
		success: z.boolean().nullable().optional(),
	})
	.strict();

export type NaPopravkuReceiveAppointmentInput = z.input<
	typeof naPopravkuReceiveAppointmentRequestSchema
>;

const naPopravkuSlotIntervalSchema = z
	.object({
		from: hhMmSchema,
		to: hhMmSchema,
		duration: z.number().int().min(1).max(480).nullable().optional(),
	})
	.strict()
	.refine((slot) => slot.from < slot.to, {
		message: "Начало слота должно быть раньше окончания",
	});

export const naPopravkuPushSlotsRequestSchema = z
	.object({
		clinics: z
			.array(
				z
					.object({
						misClinicId: z.string().trim().min(1).max(160),
						doctors: z
							.array(
								z
									.object({
										misDoctorId: z.string().trim().min(1).max(160),
										dates: z
											.array(
												z
													.object({
														date: dateYmdSchema,
														slots: z.array(naPopravkuSlotIntervalSchema).max(200),
													})
													.strict(),
											)
											.max(90),
									})
									.strict(),
							)
							.max(500),
					})
					.strict(),
			)
			.min(1)
			.max(100),
	})
	.strict();

export type NaPopravkuPushSlotsInput = z.input<
	typeof naPopravkuPushSlotsRequestSchema
>;

const rtaClinicShortWireSchema = z
	.object({
		id: z.number().int().nonnegative(),
		name: z.string(),
		comment: z.string().nullable().optional(),
		last_activity_at: z.string().nullable().optional(),
		mis_clinic_id: z.string().min(1),
	})
	.passthrough();

const rtaDoctorShortWireSchema = z
	.object({
		id: z.number().int().nonnegative(),
		name: z.string(),
		comment: z.string().nullable().optional(),
		last_activity_at: z.string().nullable().optional(),
		mis_doctor_id: z.string().min(1),
	})
	.passthrough();

const rtaAppointmentWireSchema = z
	.object({
		uuid: z.string().min(1),
		clinic: rtaClinicShortWireSchema,
		doctor: rtaDoctorShortWireSchema,
		mis_service_id: z.string().nullable().optional(),
		start_time: z.string().min(1),
		end_time: z.string().min(1),
		patient_surname: z.string().nullable().optional(),
		patient_firstname: z.string().nullable().optional(),
		patient_father_name: z.string().nullable().optional(),
		patient_gender: z.string().nullable().optional(),
		patient_phone: z.string().nullable().optional(),
		patient_email: z.string().nullable().optional(),
		patient_birthday: z.string().nullable().optional(),
		comment: z.string().nullable().optional(),
		source: z.string().nullable().optional(),
		is_received: z.boolean(),
		is_cancelled: z.boolean(),
		created_at: z.string().nullable().optional(),
		updated_at: z.string().nullable().optional(),
		cancelled_at: z.string().nullable().optional(),
	})
	.passthrough();

const rtaListMetaWireSchema = z
	.object({
		total: z.number().int().nonnegative(),
		per_page: z.number().int().positive(),
		page: z.number().int().positive(),
		from: z.number().int().nonnegative().nullable().optional(),
		to: z.number().int().nonnegative().nullable().optional(),
		last_page: z.number().int().positive(),
	})
	.passthrough();

const rtaAppointmentListEnvelopeSchema = z
	.object({
		result: z
			.object({
				items: z.array(rtaAppointmentWireSchema),
				meta: rtaListMetaWireSchema,
			})
			.passthrough(),
	})
	.passthrough();

const rtaErrorEnvelopeSchema = z
	.object({
		message: z.string().optional(),
		errors: z.unknown().optional(),
	})
	.passthrough();

export interface NaPopravkuRtaShortClinic {
	readonly id: number;
	readonly name: string;
	readonly comment: string | null;
	readonly lastActivityAt: string | null;
	readonly misClinicId: string;
}

export interface NaPopravkuRtaShortDoctor {
	readonly id: number;
	readonly name: string;
	readonly comment: string | null;
	readonly lastActivityAt: string | null;
	readonly misDoctorId: string;
}

export interface NaPopravkuRtaAppointment {
	readonly uuid: string;
	readonly clinic: NaPopravkuRtaShortClinic;
	readonly doctor: NaPopravkuRtaShortDoctor;
	readonly misServiceId: string | null;
	readonly startTimeUtc: string;
	readonly endTimeUtc: string;
	readonly patientSurname: string | null;
	readonly patientFirstname: string | null;
	readonly patientFatherName: string | null;
	readonly patientGender: string | null;
	readonly patientPhone: string | null;
	readonly patientEmail: string | null;
	readonly patientBirthday: string | null;
	readonly comment: string | null;
	readonly source: string | null;
	readonly isReceived: boolean;
	readonly isCancelled: boolean;
	readonly createdAt: string | null;
	readonly updatedAt: string | null;
	readonly cancelledAt: string | null;
}

export interface NaPopravkuRtaListMeta {
	readonly total: number;
	readonly perPage: number;
	readonly page: number;
	readonly from: number | null;
	readonly to: number | null;
	readonly lastPage: number;
}

export interface NaPopravkuRtaAppointmentListResult {
	readonly items: readonly NaPopravkuRtaAppointment[];
	readonly meta: NaPopravkuRtaListMeta;
}

export interface NaPopravkuPollDecision {
	readonly success: boolean;
	readonly message?: string | null | undefined;
}

export interface NaPopravkuPollFailure {
	readonly uuid: string;
	readonly stage: "handler" | "receive";
	readonly errorCode: string;
	readonly message: string;
}

export interface NaPopravkuPollCycleInput {
	readonly config: NaPopravkuRtaClientConfig;
	readonly misClinicId?: string | undefined;
	readonly fromUtc?: string | undefined;
	readonly toUtc?: string | undefined;
	readonly perPage?: number | undefined;
	readonly maxPages?: number | undefined;
	readonly seenUuids?: ReadonlySet<string> | undefined;
	readonly ackAlreadySeen?: boolean | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly transport?: AggregatorHttpTransportOptions | undefined;
	readonly onAppointment: (
		appointment: NaPopravkuRtaAppointment,
	) => Promise<NaPopravkuPollDecision | void>;
}

export interface NaPopravkuPollCycleResult {
	readonly fetchedCount: number;
	readonly receivedCount: number;
	readonly skippedDuplicateCount: number;
	readonly cancelledCount: number;
	readonly pagesFetched: number;
	readonly hasMore: boolean;
	readonly processedUuids: readonly string[];
	readonly failed: readonly NaPopravkuPollFailure[];
}

function normalizeToken(token: string): string {
	const trimmed = token.trim();
	if (!trimmed) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_MISSING_TOKEN",
			message: "NaPopravku RTA bearer token is required",
			statusCode: 401,
			retryable: false,
			needsReauth: true,
			humanMessageRu: "Не задан ключ доступа НаПоправку. Добавьте ключ в настройках интеграции.",
		});
	}
	return trimmed;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_ABORTED",
			message: "NaPopravku RTA operation aborted",
			statusCode: 499,
			retryable: true,
			humanMessageRu: "Опрос НаПоправку остановлен по отмене операции.",
		});
	}
}

function buildRtaUrl(
	baseUrlRaw: string | undefined,
	relativePath: string,
	query?: URLSearchParams | undefined,
): string {
	const raw = (baseUrlRaw?.trim() || NAPOPRAVKU_RTA_DEFAULT_BASE_URL);
	if (relativePath.includes("..") || relativePath.startsWith("/") || relativePath.includes("\\")) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_CONFIG",
			message: `Unsafe RTA relative path: ${relativePath}`,
			statusCode: 400,
			humanMessageRu: "Некорректный адрес запроса НаПоправку.",
		});
	}

	let base: URL;
	try {
		base = new URL(raw.endsWith("/") ? raw : `${raw}/`);
	} catch {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_CONFIG",
			message: `Invalid NaPopravku RTA baseUrl: ${raw}`,
			statusCode: 400,
			humanMessageRu: "Указан некорректный адрес сервера НаПоправку.",
		});
	}

	const resolved = new URL(relativePath, base);
	if (resolved.origin !== base.origin || !resolved.pathname.startsWith(base.pathname)) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_CONFIG",
			message: "Resolved RTA URL escaped configured base path",
			statusCode: 400,
			humanMessageRu: "Адрес запроса НаПоправку выходит за пределы разрешённого пути.",
		});
	}

	if (query) {
		const qs = query.toString();
		if (qs) {
			resolved.search = qs;
		}
	}
	return resolved.toString();
}

function buildAppointmentsQuery(
	params: z.output<typeof naPopravkuGetAppointmentsRequestSchema>,
): URLSearchParams {
	const qs = new URLSearchParams();
	const page = params.page ?? 1;
	const perPage = params.perPage ?? NAPOPRAVKU_RTA_DEFAULT_PER_PAGE;
	// Matches Guzzle / PHP http_build_query nested format used by napopravku/rta-api-service-client
	qs.set("paging[page]", String(page));
	qs.set("paging[per_page]", String(perPage));

	if (params.sortBy !== undefined) {
		qs.set("sorting[sort_by]", params.sortBy);
	}
	if (params.sortDir !== undefined) {
		qs.set("sorting[sort_dir]", params.sortDir);
	}
	if (params.misClinicId !== undefined) {
		qs.set("mis_clinic_id", params.misClinicId);
	}
	if (params.uuids !== undefined) {
		params.uuids.forEach((uuid, idx) => {
			qs.set(`uuids[${idx}]`, uuid);
		});
	}
	if (params.from !== undefined) {
		qs.set("from", params.from);
	}
	if (params.to !== undefined) {
		qs.set("to", params.to);
	}
	// PHP Laravel boolean rules accept "1"/"0" and match Guzzle http_build_query(false => 0)
	if (params.isReceived !== undefined) {
		qs.set("is_received", params.isReceived ? "1" : "0");
	}
	if (params.isCancelled !== undefined) {
		qs.set("is_cancelled", params.isCancelled ? "1" : "0");
	}
	if (params.cancelledFrom !== undefined) {
		qs.set("cancelled_from", params.cancelledFrom);
	}
	if (params.cancelledTo !== undefined) {
		qs.set("cancelled_to", params.cancelledTo);
	}
	return qs;
}

function normalizeValidationErrors(
	raw: unknown,
): Readonly<Record<string, readonly string[]>> | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return undefined;
	}
	const out: Record<string, string[]> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (typeof val === "string") {
			out[key] = [val];
		} else if (Array.isArray(val)) {
			const strs = val.filter((entry): entry is string => typeof entry === "string");
			if (strs.length > 0) {
				out[key] = strs;
			}
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function mapHttpFailure(status: number, rawText: string): NaPopravkuRtaError {
	let remoteMessage: string | undefined;
	let validationErrors: Readonly<Record<string, readonly string[]>> | undefined;

	if (rawText.trim()) {
		const parsed = parseJsonStringSafe(rawText, {
			provider: "napopravku",
			operation: `http_${status}`,
			logger,
		});
		if (parsed.ok) {
			const env = rtaErrorEnvelopeSchema.safeParse(parsed.data);
			if (env.success) {
				remoteMessage = env.data.message?.trim() || undefined;
				validationErrors = normalizeValidationErrors(env.data.errors);
			}
		}
	}

	if (status === 401 || status === 403) {
		return new NaPopravkuRtaError({
			code: "NA_POPRAVKU_AUTH_ERROR",
			message: remoteMessage ?? `NaPopravku RTA authorization failed (${status})`,
			statusCode: status,
			retryable: false,
			needsReauth: true,
			humanMessageRu: "Сервис НаПоправку отклонил ключ доступа. Обновите ключ в настройках интеграции.",
		});
	}
	if (status === 404) {
		return new NaPopravkuRtaError({
			code: "NA_POPRAVKU_NOT_FOUND",
			message: remoteMessage ?? "NaPopravku RTA resource not found",
			statusCode: 404,
			retryable: false,
			humanMessageRu: "Запрошенная запись или раздел не найден в НаПоправку.",
		});
	}
	if (status === 422) {
		return new NaPopravkuRtaError({
			code: "NA_POPRAVKU_VALIDATION_ERROR",
			message: remoteMessage ?? "NaPopravku RTA validation failed",
			statusCode: 422,
			retryable: false,
			validationErrors,
			humanMessageRu: remoteMessage ?? "НаПоправку не принял переданные данные. Проверьте поля расписания и записи.",
		});
	}
	if (status === 429) {
		return new NaPopravkuRtaError({
			code: "NA_POPRAVKU_RATE_LIMITED",
			message: remoteMessage ?? "NaPopravku RTA rate limit exceeded",
			statusCode: 429,
			retryable: true,
			humanMessageRu: "НаПоправку временно ограничил частоту запросов. Повторим опрос в следующем цикле.",
		});
	}
	return new NaPopravkuRtaError({
		code: "NA_POPRAVKU_REMOTE_ERROR",
		message: remoteMessage ?? `NaPopravku RTA remote error (${status})`,
		statusCode: status,
		retryable: status >= 500,
		humanMessageRu: "Сервис НаПоправку временно недоступен. Повторите попытку позже.",
	});
}

function isAbortLikeError(err: unknown): boolean {
	if (!(err instanceof Error)) return false;
	return (
		err.name === "AbortError" ||
		err.name === "TimeoutError" ||
		/\b(abort(ed)?|timeout|timed out)\b/i.test(err.message)
	);
}

async function raceWithAbortSignal<T>(
	promise: Promise<T>,
	signal: AbortSignal | undefined,
): Promise<T> {
	if (!signal) return promise;
	assertNotAborted(signal);

	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			reject(
				new NaPopravkuRtaError({
					code: "NA_POPRAVKU_ABORTED",
					message: "NaPopravku RTA request aborted by caller signal",
					statusCode: 499,
					retryable: true,
					humanMessageRu: "Опрос НаПоправку остановлен по отмене операции.",
				}),
			);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(err: unknown) => {
				signal.removeEventListener("abort", onAbort);
				reject(err);
			},
		);
	});
}

async function executeRtaRequest(input: {
	readonly config: NaPopravkuRtaClientConfig;
	readonly method: "GET" | "POST";
	readonly path: string;
	readonly query?: URLSearchParams | undefined;
	readonly jsonBody?: unknown | undefined;
	readonly options?: NaPopravkuRtaRequestOptions | undefined;
}): Promise<{ readonly status: number; readonly rawText: string }> {
	const token = normalizeToken(input.config.token);
	assertNotAborted(input.options?.signal);

	const url = buildRtaUrl(input.config.baseUrl, input.path, input.query);
	const headers: Record<string, string> = {
		Accept: "application/json",
		Authorization: `Bearer ${token}`,
	};
	let body: string | undefined;
	if (input.method === "POST") {
		headers["Content-Type"] = "application/json";
		body = JSON.stringify(input.jsonBody ?? {});
	}

	const transport: AggregatorHttpTransportOptions = {
		...input.config.transport,
		...input.options?.transport,
		allowTestLoopback:
			input.options?.transport?.allowTestLoopback ??
			input.config.transport?.allowTestLoopback ??
			false,
	};

	const fetchPromise = ssrfSafeAggregatorFetch(
		"napopravku",
		url,
		{
			method: input.method,
			headers,
			...(body !== undefined ? { body } : {}),
		},
		transport,
	);

	let res: Awaited<typeof fetchPromise>;
	try {
		res = await raceWithAbortSignal(fetchPromise, input.options?.signal);
	} catch (err: unknown) {
		if (err instanceof AggregatorGatewayError || err instanceof NaPopravkuRtaError) {
			throw err;
		}
		logger.warn(
			{ path: input.path, method: input.method, err: safeLogError(err) },
			"NaPopravku RTA request failed",
		);
		if (isAbortLikeError(err)) {
			throw new NaPopravkuRtaError({
				code: "NA_POPRAVKU_TIMEOUT",
				message: "NaPopravku RTA request timed out",
				statusCode: 504,
				retryable: true,
				humanMessageRu: "НаПоправку не ответил вовремя. Повторим попытку в следующем цикле.",
			});
		}
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_NETWORK_ERROR",
			message: err instanceof Error ? err.message : "NaPopravku RTA network error",
			statusCode: 502,
			retryable: true,
			humanMessageRu: "Не удалось связаться с НаПоправку. Проверьте подключение и повторите попытку.",
		});
	}

	if (!res.ok) {
		throw mapHttpFailure(res.status, res.rawText);
	}
	return { status: res.status, rawText: res.rawText };
}

function mapWireAppointment(
	wire: z.output<typeof rtaAppointmentWireSchema>,
): NaPopravkuRtaAppointment {
	return {
		uuid: wire.uuid,
		clinic: {
			id: wire.clinic.id,
			name: wire.clinic.name,
			comment: wire.clinic.comment ?? null,
			lastActivityAt: wire.clinic.last_activity_at ?? null,
			misClinicId: wire.clinic.mis_clinic_id,
		},
		doctor: {
			id: wire.doctor.id,
			name: wire.doctor.name,
			comment: wire.doctor.comment ?? null,
			lastActivityAt: wire.doctor.last_activity_at ?? null,
			misDoctorId: wire.doctor.mis_doctor_id,
		},
		misServiceId: wire.mis_service_id ?? null,
		startTimeUtc: wire.start_time,
		endTimeUtc: wire.end_time,
		patientSurname: wire.patient_surname ?? null,
		patientFirstname: wire.patient_firstname ?? null,
		patientFatherName: wire.patient_father_name ?? null,
		patientGender: wire.patient_gender ?? null,
		patientPhone: wire.patient_phone ?? null,
		patientEmail: wire.patient_email ?? null,
		patientBirthday: wire.patient_birthday ?? null,
		comment: wire.comment ?? null,
		source: wire.source ?? null,
		isReceived: wire.is_received,
		isCancelled: wire.is_cancelled,
		createdAt: wire.created_at ?? null,
		updatedAt: wire.updated_at ?? null,
		cancelledAt: wire.cancelled_at ?? null,
	};
}

/**
 * `GET appointments` (`RemoteRtaApiClient::getAppointments`).
 * Фильтры `from`/`to` работают строго в UTC (`README.md:37`).
 */
export async function getAppointments(
	config: NaPopravkuRtaClientConfig,
	params: NaPopravkuGetAppointmentsParams = {},
	options?: NaPopravkuRtaRequestOptions,
): Promise<NaPopravkuRtaAppointmentListResult> {
	const parsedParams = naPopravkuGetAppointmentsRequestSchema.safeParse(params);
	if (!parsedParams.success) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_REQUEST",
			message: `Invalid getAppointments parameters: ${parsedParams.error.message}`,
			statusCode: 400,
			humanMessageRu: "Некорректные параметры запроса записей НаПоправку.",
		});
	}

	const res = await executeRtaRequest({
		config,
		method: "GET",
		path: "appointments",
		query: buildAppointmentsQuery(parsedParams.data),
		options,
	});

	if (!res.rawText.trim()) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_RESPONSE",
			message: "NaPopravku RTA returned an empty body for GET appointments",
			statusCode: 502,
			retryable: true,
			humanMessageRu: "НаПоправку вернул пустой ответ вместо списка записей.",
		});
	}

	const jsonResult = parseJsonStringSafe(res.rawText, {
		provider: "napopravku",
		operation: "getAppointments",
		logger,
	});
	if (!jsonResult.ok) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_RESPONSE",
			message: "NaPopravku RTA returned malformed JSON for GET appointments",
			statusCode: 502,
			retryable: true,
			humanMessageRu: "НаПоправку вернул повреждённый ответ вместо списка записей.",
		});
	}

	const envelope = rtaAppointmentListEnvelopeSchema.safeParse(jsonResult.data);
	if (!envelope.success) {
		logger.warn(
			{ issueCount: envelope.error.issues.length, firstPath: envelope.error.issues[0]?.path.join(".") },
			"NaPopravku RTA GET appointments response failed schema validation",
		);
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_RESPONSE",
			message: `NaPopravku RTA GET appointments response schema mismatch: ${envelope.error.issues[0]?.message ?? "unknown"}`,
			statusCode: 502,
			retryable: true,
			humanMessageRu: "Формат ответа НаПоправку не соответствует ожидаемой схеме.",
		});
	}

	return {
		items: envelope.data.result.items.map(mapWireAppointment),
		meta: {
			total: envelope.data.result.meta.total,
			perPage: envelope.data.result.meta.per_page,
			page: envelope.data.result.meta.page,
			from: envelope.data.result.meta.from ?? null,
			to: envelope.data.result.meta.to ?? null,
			lastPage: envelope.data.result.meta.last_page,
		},
	};
}

/**
 * `POST appointments/set-received` (`RemoteRtaApiClient::receiveAppointment`).
 * Подтверждает обработку записи до 10-минутной автоотмены.
 */
export async function receiveAppointment(
	config: NaPopravkuRtaClientConfig,
	input: NaPopravkuReceiveAppointmentInput,
	options?: NaPopravkuRtaRequestOptions,
): Promise<void> {
	const parsed = naPopravkuReceiveAppointmentRequestSchema.safeParse(input);
	if (!parsed.success) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_REQUEST",
			message: `Invalid receiveAppointment payload: ${parsed.error.message}`,
			statusCode: 400,
			humanMessageRu: "Некорректные данные для подтверждения записи НаПоправку.",
		});
	}

	const res = await executeRtaRequest({
		config,
		method: "POST",
		path: "appointments/set-received",
		jsonBody: {
			appointment_uuid: parsed.data.appointmentUuid,
			message: parsed.data.message ?? null,
			success: parsed.data.success ?? null,
		},
		options,
	});

	if (res.rawText.trim()) {
		const check = parseJsonStringSafe(res.rawText, {
			provider: "napopravku",
			operation: "receiveAppointment",
			logger,
		});
		if (!check.ok) {
			throw new NaPopravkuRtaError({
				code: "NA_POPRAVKU_INVALID_RESPONSE",
				message: "NaPopravku RTA returned malformed JSON for POST appointments/set-received",
				statusCode: 502,
				retryable: true,
				humanMessageRu: "НаПоправку вернул некорректный ответ при подтверждении записи.",
			});
		}
	}
}

/**
 * `POST slots` (`RemoteRtaApiClient::updateSlots`).
 * Слоты нужно передавать каждые <=10 минут; при `duration !== null` НаПоправку
 * автоматически режет интервал на слоты указанной длительности (`README.md:41-68`).
 */
export async function pushScheduleSlots(
	config: NaPopravkuRtaClientConfig,
	input: NaPopravkuPushSlotsInput,
	options?: NaPopravkuRtaRequestOptions,
): Promise<void> {
	const parsed = naPopravkuPushSlotsRequestSchema.safeParse(input);
	if (!parsed.success) {
		throw new NaPopravkuRtaError({
			code: "NA_POPRAVKU_INVALID_REQUEST",
			message: `Invalid pushScheduleSlots payload: ${parsed.error.message}`,
			statusCode: 400,
			humanMessageRu: "Некорректный формат слотов для выгрузки в НаПоправку.",
		});
	}

	const wireBody = {
		clinics: parsed.data.clinics.map((clinic) => ({
			mis_clinic_id: clinic.misClinicId,
			doctors: clinic.doctors.map((doctor) => ({
				mis_doctor_id: doctor.misDoctorId,
				dates: doctor.dates.map((dateEntry) => ({
					date: dateEntry.date,
					slots: dateEntry.slots.map((slot) => ({
						from: slot.from,
						to: slot.to,
						duration: slot.duration ?? null,
					})),
				})),
			})),
		})),
	};

	const res = await executeRtaRequest({
		config,
		method: "POST",
		path: "slots",
		jsonBody: wireBody,
		options,
	});

	if (res.rawText.trim()) {
		const check = parseJsonStringSafe(res.rawText, {
			provider: "napopravku",
			operation: "pushScheduleSlots",
			logger,
		});
		if (!check.ok) {
			throw new NaPopravkuRtaError({
				code: "NA_POPRAVKU_INVALID_RESPONSE",
				message: "NaPopravku RTA returned malformed JSON for POST slots",
				statusCode: 502,
				retryable: true,
				humanMessageRu: "НаПоправку вернул некорректный ответ при обновлении слотов.",
			});
		}
	}
}

/**
 * Один ограниченный идемпотентный цикл опроса `getAppointments(is_received=false)`
 * с подтверждением `receiveAppointment`.
 *
 * Двухфазная схема исключает offset-pagination drift: сначала читаются все страницы
 * `1..min(lastPage, maxPages)` без мутации `is_received`, и только затем вызываются
 * `onAppointment` и `POST appointments/set-received`.
 * При ошибке обработчика `onAppointment` запись НЕ помечается принятой —
 * следующий 2-минутный цикл безопасно повторит обработку.
 */
export async function runNaPopravkuPollCycle(
	input: NaPopravkuPollCycleInput,
): Promise<NaPopravkuPollCycleResult> {
	const perPage = Math.min(
		NAPOPRAVKU_RTA_MAX_PER_PAGE,
		Math.max(1, input.perPage ?? NAPOPRAVKU_RTA_MAX_PER_PAGE),
	);
	const maxPages = Math.min(100, Math.max(1, input.maxPages ?? DEFAULT_MAX_POLL_PAGES));
	const ackAlreadySeen = input.ackAlreadySeen !== false;
	const cycleSeen = new Set<string>();
	const collectedAppointments: NaPopravkuRtaAppointment[] = [];
	const processedUuids: string[] = [];
	const failed: NaPopravkuPollFailure[] = [];

	let fetchedCount = 0;
	let receivedCount = 0;
	let skippedDuplicateCount = 0;
	let cancelledCount = 0;
	let pagesFetched = 0;
	let hasMore = false;

	const reqOptions: NaPopravkuRtaRequestOptions = {
		signal: input.signal,
		transport: input.transport,
	};

	for (let page = 1; page <= maxPages; page += 1) {
		assertNotAborted(input.signal);
		const pageResult = await getAppointments(
			input.config,
			{
				isReceived: false,
				page,
				perPage,
				sortBy: "created_at",
				sortDir: "asc",
				...(input.misClinicId !== undefined ? { misClinicId: input.misClinicId } : {}),
				...(input.fromUtc !== undefined ? { from: input.fromUtc } : {}),
				...(input.toUtc !== undefined ? { to: input.toUtc } : {}),
			},
			reqOptions,
		);
		pagesFetched += 1;
		for (const item of pageResult.items) {
			collectedAppointments.push(item);
		}

		if (page >= pageResult.meta.lastPage) {
			hasMore = false;
			break;
		}
		if (page === maxPages) {
			hasMore = true;
		}
	}

	for (const appointment of collectedAppointments) {
		assertNotAborted(input.signal);
		fetchedCount += 1;
		if (appointment.isCancelled) {
			cancelledCount += 1;
		}

		const alreadySeen =
			cycleSeen.has(appointment.uuid) ||
			input.seenUuids?.has(appointment.uuid) === true;

		if (alreadySeen) {
			skippedDuplicateCount += 1;
			if (!ackAlreadySeen || cycleSeen.has(appointment.uuid)) {
				continue;
			}
			// Повторное подтверждение после падения между сохранением в БД и set-received.
			try {
				await receiveAppointment(
					input.config,
					{
						appointmentUuid: appointment.uuid,
						success: true,
						message: "Повторное подтверждение уже принятой записи",
					},
					reqOptions,
				);
				receivedCount += 1;
				cycleSeen.add(appointment.uuid);
			} catch (err: unknown) {
				if (err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_ABORTED") {
					throw err;
				}
				logger.warn(
					{ uuid: appointment.uuid, err: safeLogError(err) },
					"Failed to re-acknowledge already seen NaPopravku appointment",
				);
				failed.push({
					uuid: appointment.uuid,
					stage: "receive",
					errorCode:
						err instanceof NaPopravkuRtaError || err instanceof AggregatorGatewayError
							? err.code
							: "NA_POPRAVKU_RECEIVE_ERROR",
					message: err instanceof Error ? err.message : String(err),
				});
			}
			continue;
		}

		cycleSeen.add(appointment.uuid);

		let decision: NaPopravkuPollDecision = { success: true, message: null };
		try {
			const rawDecision = await input.onAppointment(appointment);
			if (rawDecision) {
				decision = rawDecision;
			}
		} catch (err: unknown) {
			if (err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_ABORTED") {
				throw err;
			}
			logger.warn(
				{ uuid: appointment.uuid, err: safeLogError(err) },
				"NaPopravku appointment handler failed; leaving unacknowledged for retry",
			);
			failed.push({
				uuid: appointment.uuid,
				stage: "handler",
				errorCode: "NA_POPRAVKU_HANDLER_ERROR",
				message: err instanceof Error ? err.message : String(err),
			});
			continue;
		}

		processedUuids.push(appointment.uuid);

		try {
			await receiveAppointment(
				input.config,
				{
					appointmentUuid: appointment.uuid,
					success: decision.success,
					message: decision.message ?? null,
				},
				reqOptions,
			);
			receivedCount += 1;
		} catch (err: unknown) {
			if (err instanceof NaPopravkuRtaError && err.code === "NA_POPRAVKU_ABORTED") {
				throw err;
			}
			logger.warn(
				{ uuid: appointment.uuid, err: safeLogError(err) },
				"NaPopravku set-received call failed",
			);
			failed.push({
				uuid: appointment.uuid,
				stage: "receive",
				errorCode:
					err instanceof NaPopravkuRtaError || err instanceof AggregatorGatewayError
						? err.code
						: "NA_POPRAVKU_RECEIVE_ERROR",
				message: err instanceof Error ? err.message : String(err),
			});
		}
	}

	return {
		fetchedCount,
		receivedCount,
		skippedDuplicateCount,
		cancelledCount,
		pagesFetched,
		hasMore,
		processedUuids,
		failed,
	};
}

export function formatNaPopravkuPatientFullName(
	appointment: Pick<
		NaPopravkuRtaAppointment,
		"patientSurname" | "patientFirstname" | "patientFatherName"
	>,
): string | null {
	const parts = [
		appointment.patientSurname?.trim(),
		appointment.patientFirstname?.trim(),
		appointment.patientFatherName?.trim(),
	].filter((part): part is string => Boolean(part && part.length > 0));
	return parts.length > 0 ? parts.join(" ") : null;
}
