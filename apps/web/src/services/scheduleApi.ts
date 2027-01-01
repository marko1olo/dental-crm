/**
 * scheduleApi.ts — Единый типизированный HTTP-транспорт расписания DENTE CRM (W07 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 *   0 вызовов `denteAdminSecretRequestHeaders` и 0 заголовков `x-dente-admin-secret`.
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проходят через `parseJsonResponse` / `readApiErrorMessage` / `unwrapApiEnvelope` без слепых `as T`.
 * - При `409 SLOT_CONFLICT` возвращает структурированный `ScheduleSlotConflictError` с `suggestedSlots`,
 *   никогда не закрывая модалку и не сбрасывая черновик.
 */

import {
	chairSchema,
	generateUuidV7,
	type Appointment,
	type Chair,
	type CreateAppointmentInput,
	type Dashboard,
	type MinimalLabOrderForSchedule,
	type Patient,
	type UrgentScheduleRequest,
} from "@dental/shared";
import { createPatientRecord, PatientConflictError } from "./patientsApi";
import { createStaffMemberApi } from "./settingsApi";
import {
	fetchLabOrdersRequest,
	patchLabOrderStatusRequest,
} from "./labOrdersApi";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonResponse,
	readApiErrorMessage,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";

export interface ScheduleRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly apiUrlPrefix?: string | undefined;
	readonly keepalive?: boolean | undefined;
	readonly credentials?: RequestCredentials | undefined;
}

export class ScheduleSlotConflictError extends HttpResponseError {
	public readonly suggestedSlots: readonly string[];

	constructor(message: string, status: number, suggestedSlots: readonly string[] = []) {
		super(message, status, { code: "SLOT_CONFLICT" });
		this.name = "ScheduleSlotConflictError";
		this.suggestedSlots = suggestedSlots;
	}
}

export function buildScheduleReadHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function buildScheduleMutationHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key":
			idempotencyKey?.trim() ||
			cleaned["Idempotency-Key"]?.trim() ||
			generateUuidV7(),
	});
}

function buildUrl(path: string, prefix?: string | undefined): string {
	return prefix ? `${prefix}${path}` : path;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
	return isPlainRecord(value);
}

// ============================================================================
// 1. CHAIRS & DOCTORS (Zero clinical_admin_secret_leak)
// ============================================================================

export interface ScheduleChairMutationPayload {
	readonly name: string;
	readonly room?: string | null | undefined;
	readonly specialization?: string | null | undefined;
	readonly color?: string | null | undefined;
	readonly active?: boolean | undefined;
	readonly defaultDoctorId?: string | null | undefined;
}

export async function fetchScheduleChairs(
	options?: ScheduleRequestOptions,
): Promise<Chair[]> {
	const res = await fetch(buildUrl("/api/settings/chairs", options?.apiUrlPrefix), {
		method: "GET",
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось загрузить список кресел");
		throw new HttpResponseError(message, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = z.array(chairSchema).safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError("Некорректный ответ сервера со списком кресел", 502);
	}
	return parsed.data;
}

export async function saveScheduleChair(
	payload: ScheduleChairMutationPayload,
	chairId?: string | null | undefined,
	options?: ScheduleRequestOptions,
): Promise<Record<string, unknown>> {
	const isEdit = Boolean(chairId && chairId.trim());
	const endpoint = isEdit && chairId
		? `/api/settings/chairs/${encodeURIComponent(chairId)}`
		: "/api/settings/chairs";
	const res = await fetch(buildUrl(endpoint, options?.apiUrlPrefix), {
		method: isEdit ? "PUT" : "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось сохранить кресло");
		throw new HttpResponseError(message, res.status);
	}
	const text = await res.text();
	if (!text.trim()) return {};
	const parsed: unknown = JSON.parse(text);
	const unwrapped = unwrapApiEnvelope(parsed);
	return isPlainRecord(unwrapped) ? unwrapped : {};
}

export interface QuickAddDoctorApiPayload {
	readonly fullName: string;
	readonly role: "doctor";
	readonly specialties: readonly string[];
	readonly phone?: string | null | undefined;
}

export async function quickCreateScheduleDoctor(
	payload: QuickAddDoctorApiPayload,
	options?: ScheduleRequestOptions,
): Promise<Record<string, unknown>> {
	const headerRecord: Record<string, string> = {};
	if (options?.headers) {
		new Headers(options.headers).forEach((value, key) => {
			headerRecord[key] = value;
		});
	}
	return createStaffMemberApi(
		{ ...payload },
		{
			headers: Object.keys(headerRecord).length > 0 ? headerRecord : undefined,
			idempotencyKey: options?.idempotencyKey,
			signal: options?.signal,
			apiUrlPrefix: options?.apiUrlPrefix,
		},
	);
}

// ============================================================================
// 2. APPOINTMENTS (Create / Update / Status / Next-Stage / Open Visit)
// ============================================================================

export interface ScheduleAppointmentMutationResponse {
	readonly appointment?: Appointment | undefined;
	readonly dashboard?: Dashboard | undefined;
	readonly raw: unknown;
}

export interface ScheduleAppointmentsPage<TAppointment = Record<string, unknown>> {
	readonly appointments: TAppointment[];
	readonly hasMore: boolean;
	readonly truncated: boolean;
}

export interface FetchScheduleAppointmentsParams {
	readonly date?: string | undefined;
	readonly period?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly patientId?: string | undefined;
}

/**
 * Parses GET /api/appointments preserving server pagination/truncation flags (`hasMore` / `truncated`)
 * that would otherwise be stripped when unwrapping `.data`.
 */
export function parseScheduleAppointmentsResponse(
	raw: unknown,
): ScheduleAppointmentsPage<Record<string, unknown>> | null {
	if (Array.isArray(raw)) {
		return {
			appointments: raw.filter(isPlainRecord),
			hasMore: false,
			truncated: false,
		};
	}
	if (!isPlainRecord(raw)) return null;
	const list = Array.isArray(raw.appointments)
		? raw.appointments
		: Array.isArray(raw.data)
			? raw.data
			: null;
	if (!list) return null;
	const hasMore = raw.hasMore === true;
	const truncated = raw.truncated === true || hasMore;
	return {
		appointments: list.filter(isPlainRecord),
		hasMore,
		truncated,
	};
}

/**
 * Fetches GET /api/appointments preserving `hasMore` / `truncated` metadata.
 */
export async function fetchScheduleAppointmentsPage(
	params?: FetchScheduleAppointmentsParams,
	options?: ScheduleRequestOptions,
): Promise<ScheduleAppointmentsPage<Record<string, unknown>>> {
	const search = new URLSearchParams();
	if (params?.date?.trim()) search.set("date", params.date.trim());
	if (params?.period?.trim()) search.set("period", params.period.trim());
	if (params?.doctorId?.trim()) search.set("doctorId", params.doctorId.trim());
	if (params?.patientId?.trim()) search.set("patientId", params.patientId.trim());
	const qs = search.toString();
	const res = await fetch(
		buildUrl(qs ? `/api/appointments?${qs}` : "/api/appointments", options?.apiUrlPrefix),
		{
			method: "GET",
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => parseScheduleAppointmentsResponse(v) !== null,
		"Не удалось загрузить расписание",
		{ unwrapEnvelope: false },
	);
	const page = parseScheduleAppointmentsResponse(raw);
	if (!page) {
		throw new HttpResponseError("Некорректный ответ сервера со списком записей", res.status);
	}
	return page;
}

function isAppointmentLike(value: unknown): value is Appointment {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.startsAt === "string" &&
		typeof value.endsAt === "string" &&
		typeof value.status === "string"
	);
}

function isDashboardLike(value: unknown): value is Dashboard {
	return (
		isPlainRecord(value) &&
		Array.isArray(value.appointments) &&
		Array.isArray(value.patients)
	);
}

async function throwBookingHttpError(res: Response, fallbackMessage: string): Promise<never> {
	const payload = await readApiErrorPayload(res);
	const record = isPlainRecord(payload) ? payload : null;
	const innerError = record && isPlainRecord(record.error) ? record.error : null;
	const code =
		(typeof record?.code === "string" ? record.code : undefined) ??
		(typeof innerError?.code === "string" ? innerError.code : undefined) ??
		(typeof record?.error === "string" ? record.error : undefined);
	const reason = typeof record?.reason === "string" ? record.reason : undefined;
	const suggestedSlots = Array.isArray(record?.suggestedSlots)
		? record.suggestedSlots.filter((s): s is string => typeof s === "string")
		: [];
	const messageFromPayload =
		(typeof record?.message === "string" && record.message.trim() ? record.message.trim() : null) ??
		(typeof innerError?.message === "string" && innerError.message.trim()
			? innerError.message.trim()
			: null) ??
		(typeof record?.error === "string" && record.error.trim() ? record.error.trim() : null);

	const isConflict =
		res.status === 409 ||
		code === "SLOT_CONFLICT" ||
		code === "APPOINTMENT_CONFLICT" ||
		code === "AppointmentCreateRejected" ||
		code === "resource_overlap" ||
		code === "overlap" ||
		reason === "resource_overlap";

	if (isConflict) {
		throw new ScheduleSlotConflictError(
			messageFromPayload || "Слот уже занят другим приёмом. Выберите другое время или кресло.",
			res.status,
			suggestedSlots,
		);
	}

	throw new HttpResponseError(
		messageFromPayload || `${fallbackMessage} (HTTP ${res.status})`,
		res.status,
		{ ...(code ? { code } : {}) },
	);
}

export async function createScheduleAppointment(
	payload: CreateAppointmentInput | Record<string, unknown>,
	options?: ScheduleRequestOptions,
): Promise<ScheduleAppointmentMutationResponse> {
	const res = await fetch(buildUrl("/api/appointments", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		await throwBookingHttpError(res, "Ошибка создания записи на сервере");
	}
	const raw = await parseJsonResponse(res, (v): v is unknown => v !== undefined, "Ошибка создания записи", {
		unwrapEnvelope: false,
	});
	const unwrapped = unwrapApiEnvelope(raw);
	const appointment =
		isPlainRecord(unwrapped) && isAppointmentLike(unwrapped.appointment)
			? unwrapped.appointment
			: isAppointmentLike(unwrapped)
				? unwrapped
				: undefined;
	const dashboard =
		isPlainRecord(unwrapped) && isDashboardLike(unwrapped.dashboard)
			? unwrapped.dashboard
			: undefined;
	return { appointment, dashboard, raw };
}

export async function updateScheduleAppointment(
	appointmentId: string,
	payload: Record<string, unknown>,
	options?: ScheduleRequestOptions,
): Promise<ScheduleAppointmentMutationResponse> {
	const res = await fetch(
		buildUrl(`/api/appointments/${encodeURIComponent(appointmentId)}`, options?.apiUrlPrefix),
		{
			method: "PATCH",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		await throwBookingHttpError(res, "Ошибка обновления записи на сервере");
	}
	const raw = await parseJsonResponse(res, (v): v is unknown => v !== undefined, "Ошибка обновления записи", {
		unwrapEnvelope: false,
	});
	const unwrapped = unwrapApiEnvelope(raw);
	const appointment =
		isPlainRecord(unwrapped) && isAppointmentLike(unwrapped.appointment)
			? unwrapped.appointment
			: isAppointmentLike(unwrapped)
				? unwrapped
				: undefined;
	const dashboard =
		isPlainRecord(unwrapped) && isDashboardLike(unwrapped.dashboard)
			? unwrapped.dashboard
			: undefined;
	return { appointment, dashboard, raw };
}

export const patchAppointment = updateScheduleAppointment;

export async function updateScheduleAppointmentStatus(
	appointmentId: string,
	payload: { readonly status: string; readonly reason?: string | undefined },
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(
		buildUrl(`/api/appointments/${encodeURIComponent(appointmentId)}/status`, options?.apiUrlPrefix),
		{
			method: "PATCH",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка смены статуса записи");
		throw new HttpResponseError(message, res.status);
	}
}

export async function createNextStageScheduleAppointment(
	parentAppointmentId: string,
	payload: Record<string, unknown>,
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		buildUrl(
			`/api/appointments/${encodeURIComponent(parentAppointmentId)}/next-stage`,
			options?.apiUrlPrefix,
		),
		{
			method: "POST",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		await throwBookingHttpError(res, "Не удалось запланировать следующий этап");
	}
	return parseJsonResponse(res, (v): v is unknown => v !== undefined, "Не удалось прочитать созданный визит", {
		unwrapEnvelope: false,
	});
}

export async function openVisitForAppointment(
	appointmentId: string,
	options?: ScheduleRequestOptions,
): Promise<{ readonly visit?: Record<string, unknown> | undefined }> {
	const res = await fetch(
		buildUrl(`/api/appointments/${encodeURIComponent(appointmentId)}/visit`, options?.apiUrlPrefix),
		{
			method: "POST",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось открыть визит по записи");
		throw new HttpResponseError(message, res.status);
	}
	const parsed = await parseJsonResponse(res, isObjectRecord, "Некорректный ответ при открытии визита");
	const visitCandidate = parsed.visit;
	return { visit: isPlainRecord(visitCandidate) && typeof visitCandidate.id === "string" ? visitCandidate : undefined };
}

// ============================================================================
// 3. SCHEDULE CLIPBOARD
// ============================================================================

const scheduleClipboardItemSchema = z.object({
	id: z.string(),
	appointmentId: z.string(),
	patientName: z.string(),
	doctorName: z.string(),
	serviceTitle: z.string(),
	durationMinutes: z.number(),
	clipboardStatus: z.string(),
	copiedAt: z.string(),
});

export type ScheduleClipboardItemDto = z.infer<typeof scheduleClipboardItemSchema>;

export async function fetchScheduleClipboardItems(
	options?: ScheduleRequestOptions,
): Promise<ScheduleClipboardItemDto[]> {
	const res = await fetch(buildUrl("/api/schedule/clipboard-items", options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	let parsedRaw: unknown = null;
	try {
		parsedRaw = rawText.trim() ? JSON.parse(rawText) : null;
	} catch {
		throw new HttpResponseError(
			`Ответ сервера не прочитан (HTTP ${res.status}). Проверьте работу сервера клиники.`,
			res.status,
		);
	}
	if (!res.ok) {
		const unwrappedErr = unwrapApiEnvelope(parsedRaw);
		const serverMsg =
			isPlainRecord(unwrappedErr) && typeof unwrappedErr.message === "string"
				? unwrappedErr.message
				: isPlainRecord(parsedRaw) && typeof parsedRaw.message === "string"
					? parsedRaw.message
					: "Не удалось загрузить буфер расписания";
		throw new HttpResponseError(serverMsg, res.status);
	}
	const candidate = unwrapApiEnvelope(parsedRaw);
	const validated = z.array(scheduleClipboardItemSchema).safeParse(candidate);
	if (!validated.success) {
		throw new HttpResponseError(
			"Сервер ответил, но списка буфера в ответе нет.",
			res.status,
		);
	}
	return validated.data;
}

export async function copyAppointmentToScheduleClipboard(
	appointmentId: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(buildUrl("/api/schedule/clipboard-items", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ appointmentId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось скопировать запись в буфер");
		throw new HttpResponseError(message, res.status);
	}
}

export async function deleteScheduleClipboardItem(
	id: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(
		buildUrl(`/api/schedule/clipboard-items/${encodeURIComponent(id)}`, options?.apiUrlPrefix),
		{
			method: "DELETE",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось убрать запись из буфера");
		throw new HttpResponseError(message, res.status);
	}
}

export async function pasteScheduleClipboardItem(
	id: string,
	startsAtIso: string,
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		buildUrl(`/api/schedule/clipboard-items/${encodeURIComponent(id)}/paste`, options?.apiUrlPrefix),
		{
			method: "POST",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({ startsAt: startsAtIso }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось вставить приём из буфера");
		throw new HttpResponseError(message, res.status);
	}
	const text = await res.text();
	if (!text.trim()) return null;
	const parsed: unknown = JSON.parse(text);
	return parsed;
}

// ============================================================================
// 4. TIME RESERVATIONS
// ============================================================================

export interface ScheduleTimeReservationDto {
	id: string;
	organizationId: string;
	chairName: string;
	reservationType: string;
	startTime: string;
	endTime: string;
	bookingLocked: boolean;
	hatchingStyle: string;
	note: string;
	createdAt: string;
}

function normalizeTimeReservation(value: unknown): ScheduleTimeReservationDto | null {
	if (!isPlainRecord(value) || typeof value.id !== "string") return null;
	const startTime =
		typeof value.startTime === "string"
			? value.startTime
			: typeof value.startsAt === "string"
				? value.startsAt
				: null;
	const endTime =
		typeof value.endTime === "string"
			? value.endTime
			: typeof value.endsAt === "string"
				? value.endsAt
				: null;
	if (!startTime || !endTime) return null;
	return {
		id: value.id,
		organizationId: typeof value.organizationId === "string" ? value.organizationId : "",
		chairName: typeof value.chairName === "string" ? value.chairName : "Все кресла",
		reservationType: typeof value.reservationType === "string" ? value.reservationType : "other",
		startTime,
		endTime,
		bookingLocked: value.bookingLocked !== false,
		hatchingStyle: typeof value.hatchingStyle === "string" ? value.hatchingStyle : "diagonal_amber",
		note: typeof value.note === "string" ? value.note : "",
		createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
	};
}

export async function fetchScheduleTimeReservations(
	dateKey?: string | undefined,
	options?: ScheduleRequestOptions,
): Promise<ScheduleTimeReservationDto[]> {
	const query = dateKey ? `?date=${encodeURIComponent(dateKey)}` : "";
	const res = await fetch(buildUrl(`/api/schedule/time-reservations${query}`, options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => Array.isArray(v) || isPlainRecord(v),
		"Не удалось загрузить технологические резервы",
		{ unwrapEnvelope: false },
	);
	const payload = unwrapApiEnvelope(raw);
	const rows = Array.isArray(payload)
		? payload
		: isPlainRecord(raw) && Array.isArray(raw.data)
			? raw.data
			: [];
	const normalized: ScheduleTimeReservationDto[] = [];
	for (const row of rows) {
		const item = normalizeTimeReservation(row);
		if (item) normalized.push(item);
	}
	return normalized;
}

export interface CreateScheduleTimeReservationInput {
	readonly chairName: string;
	readonly reservationType: string;
	readonly startTime: string;
	readonly endTime: string;
	readonly bookingLocked: boolean;
	readonly hatchingStyle: string;
	readonly note: string;
}

export async function createScheduleTimeReservation(
	payload: CreateScheduleTimeReservationInput,
	options?: ScheduleRequestOptions,
): Promise<ScheduleTimeReservationDto | null> {
	const res = await fetch(buildUrl("/api/schedule/time-reservations", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка сохранения резерва времени");
		throw new HttpResponseError(message, res.status);
	}
	const text = await res.text();
	if (!text.trim()) return null;
	const parsed: unknown = JSON.parse(text);
	return normalizeTimeReservation(unwrapApiEnvelope(parsed));
}

export async function deleteScheduleTimeReservation(
	id: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(
		buildUrl(`/api/schedule/time-reservations/${encodeURIComponent(id)}`, options?.apiUrlPrefix),
		{
			method: "DELETE",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось снять технологический резерв");
		throw new HttpResponseError(message, res.status);
	}
}

// ============================================================================
// 5. DOCTOR SHIFTS & ROSTER
// ============================================================================

export async function fetchScheduleShifts(
	options?: ScheduleRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(buildUrl("/api/schedule/shifts", options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => isPlainRecord(v) || Array.isArray(v),
		"Не удалось загрузить график смен",
		{ unwrapEnvelope: false },
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.shifts)) {
		return unwrapped.shifts;
	}
	if (Array.isArray(unwrapped)) return unwrapped;
	return [];
}

export async function saveScheduleShifts(
	payload: {
		readonly shifts: readonly unknown[];
		readonly dateIso?: string | undefined;
		readonly chairId?: string | undefined;
	},
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(buildUrl("/api/schedule/shifts", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось сохранить график смен врачей");
		throw new HttpResponseError(message, res.status);
	}
}

// ============================================================================
// 6. WAITLIST
// ============================================================================

export async function fetchScheduleWaitlist(
	options?: ScheduleRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(buildUrl("/api/waitlist", options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => Array.isArray(v) || isPlainRecord(v),
		"Не удалось загрузить лист ожидания",
		{ unwrapEnvelope: false },
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function createScheduleWaitlistEntry(
	payload: Record<string, unknown>,
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(buildUrl("/api/waitlist", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonResponse(
		res,
		isObjectRecord,
		"Не удалось сохранить заявку в лист ожидания",
	);
}

export async function updateScheduleWaitlistStatus(
	entryId: string,
	status: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(
		buildUrl(`/api/waitlist/${encodeURIComponent(entryId)}`, options?.apiUrlPrefix),
		{
			method: "PUT",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({ status }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось обновить статус заявки в листе ожидания");
		throw new HttpResponseError(message, res.status);
	}
}

export async function fulfillScheduleWaitlistEntry(
	entryId: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const patchRes = await fetch(
		buildUrl(`/api/waitlist/${encodeURIComponent(entryId)}/status`, options?.apiUrlPrefix),
		{
			method: "PATCH",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({ status: "fulfilled" }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (patchRes.ok) return;
	await updateScheduleWaitlistStatus(entryId, "fulfilled", {
		...options,
		idempotencyKey: generateUuidV7(),
	});
}

export async function fetchAppointmentWaitlistMatchesRaw(
	appointmentId: string,
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		buildUrl(
			`/api/appointments/${encodeURIComponent(appointmentId)}/waitlist-matches`,
			options?.apiUrlPrefix,
		),
		{
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseJsonResponse(
		res,
		(v): v is unknown => isPlainRecord(v),
		"Не удалось подобрать кандидатов из листа ожидания",
		{ unwrapEnvelope: false },
	);
}

// ============================================================================
// 7. FREED SLOTS, DAY CONFIRMATIONS, REMINDERS & URGENT REQUESTS
// ============================================================================

export async function fetchFreedSlotsReportRaw(
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(buildUrl("/api/schedule/freed-slots", options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonResponse(
		res,
		isObjectRecord,
		"Не удалось получить список освободившихся окон",
		{ unwrapEnvelope: false },
	);
}

export async function fetchDayConfirmationsRaw(
	requestPath: string,
	options?: ScheduleRequestOptions,
): Promise<unknown> {
	const res = await fetch(buildUrl(requestPath, options?.apiUrlPrefix), {
		headers: buildScheduleReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonResponse(
		res,
		isObjectRecord,
		"Не удалось загрузить список подтверждений",
		{ unwrapEnvelope: false },
	);
}

export async function dispatchScheduleTomorrowReminders(
	payload: Record<string, unknown>,
	options?: ScheduleRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(
		buildUrl("/api/schedule/tomorrow-reminders/dispatch", options?.apiUrlPrefix),
		{
			method: "POST",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parseJsonResponse(
		res,
		isObjectRecord,
		"Ошибка сервера при отправке напоминаний",
	);
}

function isUrgentScheduleRequestItem(value: unknown): value is UrgentScheduleRequest {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.organizationId === "string" &&
		typeof value.patientName === "string" &&
		typeof value.requestType === "string" &&
		typeof value.urgencyLevel === "string" &&
		typeof value.doctorName === "string" &&
		typeof value.preferredSlotTime === "string" &&
		typeof value.isResolved === "boolean" &&
		typeof value.createdAt === "string"
	);
}

export async function fetchUrgentScheduleRequestsApi(
	options?: ScheduleRequestOptions,
): Promise<UrgentScheduleRequest[]> {
	const res = await fetch(
		buildUrl("/api/schedule/urgent-schedule-requests", options?.apiUrlPrefix),
		{
			credentials: "include",
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => Array.isArray(v),
		"Не удалось загрузить срочные обращения",
	);
	return Array.isArray(raw) ? raw.filter(isUrgentScheduleRequestItem) : [];
}

export async function resolveUrgentScheduleRequestApi(
	id: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await fetch(
		buildUrl(
			`/api/schedule/urgent-schedule-requests/${encodeURIComponent(id)}/resolve`,
			options?.apiUrlPrefix,
		),
		{
			method: "PATCH",
			credentials: "include",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка отметки срочного обращения");
		throw new HttpResponseError(message, res.status);
	}
}

// ============================================================================
// 8. DOCTOR CALENDAR ICAL SYNC
// ============================================================================

// ============================================================================
// 9. SCHEDULE LAB ORDERS & QUICK INLINE PATIENT CREATION
// ============================================================================

function isMinimalLabOrderItem(value: unknown): value is MinimalLabOrderForSchedule {
	return isPlainRecord(value);
}

export async function fetchPatientLabOrdersForSchedule(
	patientId: string,
	options?: ScheduleRequestOptions,
): Promise<MinimalLabOrderForSchedule[]> {
	const res = await fetchLabOrdersRequest(
		{ patientId },
		{
			apiUrlPrefix: options?.apiUrlPrefix,
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await parseJsonResponse(
		res,
		(v): v is unknown => Array.isArray(v) || isPlainRecord(v),
		"Не удалось загрузить наряды лаборатории",
		{ unwrapEnvelope: false },
	);
	const payload = unwrapApiEnvelope(raw);
	if (Array.isArray(payload)) {
		return payload.filter(isMinimalLabOrderItem);
	}
	if (isPlainRecord(payload) && Array.isArray(payload.items)) {
		return payload.items.filter(isMinimalLabOrderItem);
	}
	return [];
}

export async function confirmLabOrderFittingFromSchedule(
	orderId: string,
	payload: { readonly status: string; readonly stage: string; readonly notes: string },
	options?: ScheduleRequestOptions,
): Promise<void> {
	const res = await patchLabOrderStatusRequest(orderId, { ...payload }, {
		apiUrlPrefix: options?.apiUrlPrefix,
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		idempotencyKey: options?.idempotencyKey,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось подтвердить примерку наряда ЗТЛ");
		throw new HttpResponseError(message, res.status);
	}
}

function isPatientRecord(value: unknown): value is Patient {
	return isPlainRecord(value) && typeof value.id === "string" && typeof value.fullName === "string";
}

export interface QuickCreateSchedulePatientResult {
	readonly patient: Patient | null;
	readonly existingPatientId?: string | undefined;
	readonly wasConflict: boolean;
}

export async function quickCreateSchedulePatient(
	payload: {
		readonly fullName: string;
		readonly phone: string | null;
		readonly birthDate?: string | null | undefined;
		readonly allowDuplicate?: boolean | undefined;
	},
	options?: ScheduleRequestOptions,
): Promise<QuickCreateSchedulePatientResult> {
	try {
		const unwrapped = await createPatientRecord(
			{ ...payload },
			{
				headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
				idempotencyKey: options?.idempotencyKey,
				signal: options?.signal,
				apiUrlPrefix: options?.apiUrlPrefix,
			},
		);
		const candidate =
			isPlainRecord(unwrapped) && "patient" in unwrapped
				? unwrapped.patient
				: unwrapped;
		return {
			patient: isPatientRecord(candidate) ? candidate : null,
			wasConflict: false,
		};
	} catch (err: unknown) {
		if (err instanceof PatientConflictError && err.status === 409) {
			const unwrapped = unwrapApiEnvelope(err.duplicateData);
			let existingPatient: Patient | null = null;
			let existingPatientId: string | undefined;
			if (isPlainRecord(unwrapped)) {
				if (isPatientRecord(unwrapped.existingPatient)) {
					existingPatient = unwrapped.existingPatient;
				} else if (
					isPlainRecord(unwrapped.existingPatient) &&
					typeof unwrapped.existingPatient.id === "string"
				) {
					existingPatientId = unwrapped.existingPatient.id;
				}
				if (typeof unwrapped.existingPatientId === "string") {
					existingPatientId = unwrapped.existingPatientId;
				}
			}
			return {
				patient: existingPatient,
				...(existingPatientId ? { existingPatientId } : {}),
				wasConflict: true,
			};
		}
		throw err;
	}
}

export const scheduleSlotItemSchema = z
	.object({
		id: z.string(),
		patientId: z.string(),
		doctorUserId: z.string().nullable(),
		assistantUserId: z.string().nullable(),
		chairId: z.string().nullable(),
		status: z.string(),
		startsAt: z.string(),
		endsAt: z.string(),
		reason: z.string().nullable(),
		comment: z.string().nullable(),
		isOverbooking: z.boolean(),
	})
	.passthrough();

export type ScheduleSlotItem = z.infer<typeof scheduleSlotItemSchema>;

export const scheduleSlotsResponseSchema = z
	.object({
		ok: z.boolean(),
		date: z.string(),
		isSoloPractice: z.boolean(),
		workplacesCount: z.number().int().nonnegative(),
		effectiveChairId: z.string().nullable(),
		slotsCount: z.number().int().nonnegative(),
		slots: z.array(scheduleSlotItemSchema),
	})
	.passthrough();

export type ScheduleSlotsResponse = z.infer<typeof scheduleSlotsResponseSchema>;

export interface FetchScheduleSlotsParams {
	readonly date?: string | undefined;
	readonly chairId?: string | undefined;
	readonly doctorId?: string | undefined;
}

/**
 * Загружает сетку слотов расписания на выбранную дату (`GET /api/schedule/slots`).
 */
export async function fetchScheduleSlotsApi(
	params?: FetchScheduleSlotsParams,
	options?: ScheduleRequestOptions,
): Promise<ScheduleSlotsResponse> {
	const search = new URLSearchParams();
	if (params?.date?.trim()) search.set("date", params.date.trim());
	if (params?.chairId?.trim()) search.set("chairId", params.chairId.trim());
	if (params?.doctorId?.trim()) search.set("doctorId", params.doctorId.trim());
	const qs = search.toString();
	const res = await fetch(
		buildUrl(qs ? `/api/schedule/slots?${qs}` : "/api/schedule/slots", options?.apiUrlPrefix),
		{
			method: "GET",
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const record = isPlainRecord(errPayload) ? errPayload : null;
		const serverMsg =
			typeof record?.message === "string" && record.message.trim().length > 0
				? record.message.trim()
				: null;
		const cleanMsg =
			serverMsg && !/\b(?:HTTP\s*\d{3}|SQL|UUID|JSON|ECONNREFUSED)\b/i.test(serverMsg)
				? serverMsg
				: res.status === 400
					? "Проверьте дату и фильтр врача или кресла."
					: res.status === 403
						? "Недостаточно прав для просмотра расписания."
						: res.status >= 500
							? "Не удалось загрузить слоты расписания. Повторите попытку позже."
							: "Не удалось загрузить слоты расписания.";
		throw new HttpResponseError(cleanMsg, res.status);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch {
		throw new HttpResponseError(
			"Не удалось загрузить слоты расписания. Сервер вернул повреждённый ответ.",
			res.status,
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = scheduleSlotsResponseSchema.safeParse(unwrapped);
	if (parsed.success) return parsed.data;
	if (unwrapped !== raw) {
		const rawParsed = scheduleSlotsResponseSchema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data;
	}
	throw new HttpResponseError(
		"Не удалось загрузить слоты расписания. Неожиданный формат ответа сервера.",
		res.status,
	);
}

export async function deleteWaitlistEntryApi(
	waitlistId: string,
	options?: ScheduleRequestOptions,
): Promise<void> {
	const trimmedId = waitlistId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите запись листа ожидания.", 400);
	}
	const res = await fetch(
		buildUrl(`/api/waitlist/${encodeURIComponent(trimmedId)}`, options?.apiUrlPrefix),
		{
			method: "DELETE",
			headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить запись из листа ожидания");
		throw new HttpResponseError(msg, res.status);
	}
}

const appointmentDetailResponseSchema = z.record(z.string(), z.unknown());

export async function fetchScheduleAppointmentByIdApi(
	appointmentId: string,
	options?: ScheduleRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = appointmentId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор записи расписания.", 400);
	}
	const res = await fetch(
		buildUrl(`/api/appointments/${encodeURIComponent(trimmedId)}`, options?.apiUrlPrefix),
		{
			method: "GET",
			headers: buildScheduleReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить запись расписания");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonResponse(
		res,
		(v): v is Record<string, unknown> => appointmentDetailResponseSchema.safeParse(v).success,
		"Некорректный ответ при загрузке записи расписания",
	);
}

// ============================================================================
// 10. SCHEDULE SLOT LEASES (CORE-7: acquire / heartbeat / release)
// ============================================================================

export class ScheduleSlotLeasedError extends HttpResponseError {
	public readonly expiresAt?: string | undefined;
	public readonly remainingSeconds?: number | undefined;
	public readonly holderName?: string | undefined;

	constructor(
		message: string,
		status: number,
		extra?: {
			readonly expiresAt?: string | undefined;
			readonly remainingSeconds?: number | undefined;
			readonly holderName?: string | undefined;
		},
	) {
		super(message, status, { code: "SLOT_LEASED" });
		this.name = "ScheduleSlotLeasedError";
		this.expiresAt = extra?.expiresAt;
		this.remainingSeconds = extra?.remainingSeconds;
		this.holderName = extra?.holderName;
	}
}

export interface AcquireScheduleSlotLeaseInput {
	readonly chairId?: string | null | undefined;
	readonly doctorUserId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly startsAt: string;
	readonly endsAt: string;
	readonly holderSessionId: string;
	readonly source?: string | undefined;
	readonly durationSeconds?: number | undefined;
}

export interface HeartbeatScheduleSlotLeaseInput {
	readonly leaseToken: string;
	readonly holderSessionId?: string | undefined;
	readonly extensionSeconds?: number | undefined;
}

export interface ReleaseScheduleSlotLeaseInput {
	readonly leaseToken: string;
	readonly holderSessionId?: string | undefined;
}

const acquireSlotLeaseResponseSchema = z
	.object({
		success: z.literal(true),
		leaseToken: z.string().min(1),
		expiresAt: z.string(),
		remainingSeconds: z.number(),
		renewed: z.boolean().optional(),
	})
	.passthrough();

const heartbeatSlotLeaseResponseSchema = z
	.object({
		success: z.literal(true),
		expiresAt: z.string(),
		remainingSeconds: z.number(),
	})
	.passthrough();

const releaseSlotLeaseResponseSchema = z
	.object({
		success: z.literal(true),
		released: z.boolean(),
	})
	.passthrough();

export type AcquireScheduleSlotLeaseResponse = z.infer<typeof acquireSlotLeaseResponseSchema>;
export type HeartbeatScheduleSlotLeaseResponse = z.infer<typeof heartbeatSlotLeaseResponseSchema>;
export type ReleaseScheduleSlotLeaseResponse = z.infer<typeof releaseSlotLeaseResponseSchema>;

export async function acquireScheduleSlotLeaseApi(
	payload: AcquireScheduleSlotLeaseInput,
	options?: ScheduleRequestOptions,
): Promise<AcquireScheduleSlotLeaseResponse> {
	const res = await fetch(buildUrl("/api/schedule/leases/acquire", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			...(payload.chairId !== undefined ? { chairId: payload.chairId } : {}),
			...(payload.doctorUserId !== undefined ? { doctorUserId: payload.doctorUserId } : {}),
			...(payload.patientId !== undefined ? { patientId: payload.patientId } : {}),
			startsAt: payload.startsAt,
			endsAt: payload.endsAt,
			holderSessionId: payload.holderSessionId,
			...(payload.source !== undefined ? { source: payload.source } : {}),
			...(payload.durationSeconds !== undefined
				? { durationSeconds: payload.durationSeconds }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		const rec = isPlainRecord(errPayload) ? errPayload : null;
		const code =
			typeof rec?.error === "string"
				? rec.error
				: typeof rec?.code === "string"
					? rec.code
					: undefined;
		const msg =
			typeof rec?.message === "string" && rec.message.trim().length > 0
				? rec.message.trim()
				: "Не удалось временно закрепить слот расписания";
		if (res.status === 409 && code === "SLOT_LEASED") {
			throw new ScheduleSlotLeasedError(msg, res.status, {
				expiresAt: typeof rec?.expiresAt === "string" ? rec.expiresAt : undefined,
				remainingSeconds:
					typeof rec?.remainingSeconds === "number" ? rec.remainingSeconds : undefined,
				holderName:
					typeof rec?.holderName === "string" && rec.holderName.trim().length > 0
						? rec.holderName.trim()
						: undefined,
			});
		}
		throw new HttpResponseError(msg, res.status, { ...(code ? { code } : {}) });
	}
	return parseJsonResponse(
		res,
		(v): v is AcquireScheduleSlotLeaseResponse =>
			acquireSlotLeaseResponseSchema.safeParse(v).success,
		"Некорректный ответ при удержании слота расписания",
	);
}

export async function heartbeatScheduleSlotLeaseApi(
	payload: HeartbeatScheduleSlotLeaseInput,
	options?: ScheduleRequestOptions,
): Promise<HeartbeatScheduleSlotLeaseResponse> {
	const res = await fetch(buildUrl("/api/schedule/leases/heartbeat", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			leaseToken: payload.leaseToken,
			...(payload.holderSessionId !== undefined
				? { holderSessionId: payload.holderSessionId }
				: {}),
			...(payload.extensionSeconds !== undefined
				? { extensionSeconds: payload.extensionSeconds }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось продлить удержание слота расписания");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonResponse(
		res,
		(v): v is HeartbeatScheduleSlotLeaseResponse =>
			heartbeatSlotLeaseResponseSchema.safeParse(v).success,
		"Некорректный ответ при продлении удержания слота расписания",
	);
}

export async function releaseScheduleSlotLeaseApi(
	payload: ReleaseScheduleSlotLeaseInput,
	options?: ScheduleRequestOptions,
): Promise<ReleaseScheduleSlotLeaseResponse> {
	const res = await fetch(buildUrl("/api/schedule/leases/release", options?.apiUrlPrefix), {
		method: "POST",
		headers: buildScheduleMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			leaseToken: payload.leaseToken,
			...(payload.holderSessionId !== undefined
				? { holderSessionId: payload.holderSessionId }
				: {}),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
		...(options?.keepalive ? { keepalive: true } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось освободить слот расписания");
		throw new HttpResponseError(msg, res.status);
	}
	return parseJsonResponse(
		res,
		(v): v is ReleaseScheduleSlotLeaseResponse =>
			releaseSlotLeaseResponseSchema.safeParse(v).success,
		"Некорректный ответ при освобождении слота расписания",
	);
}
