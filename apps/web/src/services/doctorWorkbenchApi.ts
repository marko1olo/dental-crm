/**
 * doctorWorkbenchApi.ts — Typed HTTP transport for doctor workbench surfaces
 * (`doctor-portal/`, `doctor/`, `clinicalAiPersonalize/`).
 *
 * Invariants:
 * - Auth strictly uses `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Mutations send RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Responses pass through `parseJsonEnvelope` / `parseJsonResponse` + Zod / type guards (zero blind casts).
 * - Network/HTTP errors propagate with readable messages via `readApiErrorMessage`.
 */

import { z } from "zod";
import {
	clinicalTaskStatusSchema,
	generateUuidV7,
	type CashAdvanceAllocationPolicy,
	type ClinicalTaskStatus,
	type DoctorShiftAppointment,
	type IdentSalaryModel,
	type RawAppointmentInput,
	type TreatmentPlanPayload,
} from "@dental/shared";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	fetchVisitDiaryByVisitIdApi,
	lockDiaryEntryApi,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	parseJsonResponse,
	readApiErrorMessage,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "../services/logging/clientLogger";
import type {
	PersonalizedPlanResult,
	PostVisitPersonalizedResult,
} from "../components/clinicalAiPersonalize/types";
import type { EarningsDataState } from "../components/doctor/pieceRateWallet/types";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidDoctorUuid(value: string | null | undefined): boolean {
	return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Resolves a real doctor UUID, falling back from placeholder IDs (e.g. "doc-1")
 * to the authenticated staff user ID in browser storage when available.
 */
export function resolveDoctorUuid(
	candidateId: string | null | undefined,
): string {
	const trimmed = (candidateId || "").trim();
	if (UUID_REGEX.test(trimmed)) return trimmed;
	if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
		try {
			const rawUser = window.localStorage.getItem("dente_cached_active_staff_user");
			if (rawUser) {
				const parsedUser: unknown = JSON.parse(rawUser);
				if (isPlainRecord(parsedUser) && typeof parsedUser.id === "string") {
					const cachedId = parsedUser.id.trim();
					if (UUID_REGEX.test(cachedId)) return cachedId;
				}
			}
		} catch (err: unknown) {
			clientLogger.warn("[doctorWorkbenchApi] Не удалось прочитать профиль активного сотрудника", err, {
				module: "doctorWorkbenchApi",
			});
		}
	}
	return trimmed;
}

export interface FetchDoctorShiftAppointmentsParams {
	readonly doctorId: string;
	readonly date: string;
	readonly signal?: AbortSignal | undefined;
}

export interface PersistDoctorShiftBatchSigningParams {
	readonly doctorId: string;
	readonly doctorName: string;
	readonly shiftDateIso: string;
	readonly protocolHash: string;
	readonly signedAtIso: string;
	readonly targetIds: readonly string[];
	readonly updatedAppointments: readonly DoctorShiftAppointment[];
}

export interface PersistDoctorShiftBatchSigningResult {
	readonly shiftSaved: boolean;
	readonly lockedDiaryCount: number;
}

export interface FetchDoctorMyEarningsParams {
	readonly doctorId: string;
	readonly date: string;
	readonly identSalaryModel: IdentSalaryModel;
	readonly cashAdvancePolicy: CashAdvanceAllocationPolicy;
	readonly signal?: AbortSignal | undefined;
}

export interface PostVisitPersonalizeRequest {
	readonly careTopic: string;
	readonly procedureName: string;
	readonly toothOrArea: string;
	readonly doctorFullName: string;
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isPersonalizedPlanResult(value: unknown): value is PersonalizedPlanResult {
	return (
		isPlainRecord(value) &&
		typeof value.patientFriendlyExplanation === "string" &&
		typeof value.patientHygieneAdvice === "string"
	);
}

function isPostVisitPersonalizedResult(
	value: unknown,
): value is PostVisitPersonalizedResult {
	return (
		isPlainRecord(value) &&
		isStringArray(value.allowedAfter) &&
		typeof value.telegramSummary === "string"
	);
}

function isRawAppointmentArray(value: unknown): value is RawAppointmentInput[] {
	return (
		Array.isArray(value) &&
		value.every((item) => item !== null && typeof item === "object")
	);
}

function isAppointmentListOrWrapper(
	value: unknown,
): value is RawAppointmentInput[] | { appointments: RawAppointmentInput[] } {
	if (isRawAppointmentArray(value)) return true;
	if (isPlainRecord(value) && isRawAppointmentArray(value.appointments)) {
		return true;
	}
	return false;
}

function isNdflBreakdownShape(value: unknown): boolean {
	if (value === undefined) return true;
	if (!isPlainRecord(value)) return false;
	return (
		typeof value.rate13Kop === "number" &&
		Number.isFinite(value.rate13Kop) &&
		typeof value.rate15Kop === "number" &&
		Number.isFinite(value.rate15Kop) &&
		typeof value.rate18Kop === "number" &&
		Number.isFinite(value.rate18Kop) &&
		typeof value.rate20Kop === "number" &&
		Number.isFinite(value.rate20Kop) &&
		typeof value.rate22Kop === "number" &&
		Number.isFinite(value.rate22Kop)
	);
}

function isStornoItemsShape(value: unknown): boolean {
	if (value === undefined) return true;
	return (
		Array.isArray(value) &&
		value.every(
			(item) =>
				isPlainRecord(item) &&
				typeof item.id === "string" &&
				typeof item.refundedGrossKop === "number" &&
				Number.isFinite(item.refundedGrossKop) &&
				typeof item.stornoCommissionKop === "number" &&
				Number.isFinite(item.stornoCommissionKop),
		)
	);
}

function isRefundDeductionsShape(value: unknown): boolean {
	if (value === undefined) return true;
	return (
		Array.isArray(value) &&
		value.every(
			(item) =>
				isPlainRecord(item) &&
				typeof item.refundedGrossKop === "number" &&
				Number.isFinite(item.refundedGrossKop),
		)
	);
}

function isEarningsDataState(value: unknown): value is EarningsDataState {
	if (
		!isPlainRecord(value) ||
		!isPlainRecord(value.summary) ||
		!Array.isArray(value.appointments) ||
		!Array.isArray(value.specialtyBreakdown)
	) {
		return false;
	}
	return (
		isStornoItemsShape(value.stornoItems) &&
		isRefundDeductionsShape(value.refundDeductions) &&
		isNdflBreakdownShape(value.ndflBreakdownByRateKop) &&
		isNdflBreakdownShape(value.summary.ndflBreakdownByRateKop)
	);
}

function isDiaryVisitPayload(
	value: unknown,
): value is { diary?: { id?: unknown } | null } {
	return isPlainRecord(value);
}

function isOkResponse(value: unknown): value is Record<string, unknown> {
	return isPlainRecord(value) || value === null || typeof value === "boolean";
}

export async function fetchDoctorShiftAppointments(
	params: FetchDoctorShiftAppointmentsParams,
): Promise<RawAppointmentInput[]> {
	const resolvedDoctorId = resolveDoctorUuid(params.doctorId);
	const query = new URLSearchParams({
		date: params.date,
		...(isValidDoctorUuid(resolvedDoctorId)
			? { doctorId: resolvedDoctorId }
			: {}),
	});
	const res = await fetch(`/api/appointments?${query.toString()}`, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		...(params.signal ? { signal: params.signal } : {}),
	});

	const parsed = await parseJsonEnvelope(
		res,
		isAppointmentListOrWrapper,
		"Не удалось загрузить расписание смены врача",
	);
	return Array.isArray(parsed) ? parsed : parsed.appointments;
}

export async function persistDoctorShiftBatchSigning(
	params: PersistDoctorShiftBatchSigningParams,
): Promise<PersistDoctorShiftBatchSigningResult> {
	const { saveScheduleShifts } = await import("./scheduleApi");
	await saveScheduleShifts(
		{
			shifts: [
				{
					doctorId: params.doctorId,
					doctorName: params.doctorName,
					dateIso: params.shiftDateIso,
					shiftDateIso: params.shiftDateIso,
					protocolHash: params.protocolHash,
					signedAtIso: params.signedAtIso,
					signedAppointmentIds: params.targetIds,
					appointments: params.updatedAppointments,
				},
			],
		},
		{ idempotencyKey: generateUuidV7() },
	);

	let lockedDiaryCount = 0;
	for (const aptId of params.targetIds) {
		if (!UUID_REGEX.test(aptId)) continue;

		const diaryLookup = await fetchVisitDiaryByVisitIdApi(aptId, {
			credentials: "include",
		});
		const diaryId = diaryLookup?.id;
		if (typeof diaryId !== "string" || !UUID_REGEX.test(diaryId)) {
			continue;
		}

		await lockDiaryEntryApi(
			diaryId,
			{ pkcs7Signature: params.protocolHash },
			{ credentials: "include", idempotencyKey: generateUuidV7() },
		);
		lockedDiaryCount += 1;
	}

	return {
		shiftSaved: true,
		lockedDiaryCount,
	};
}

export async function fetchDoctorMyEarnings(
	params: FetchDoctorMyEarningsParams,
): Promise<EarningsDataState> {
	const resolvedDoctorId = resolveDoctorUuid(params.doctorId);
	const query = new URLSearchParams({
		...(resolvedDoctorId ? { doctorId: resolvedDoctorId } : {}),
		date: params.date,
		identSalaryModel: params.identSalaryModel,
		cashAdvancePolicy: params.cashAdvancePolicy,
	});

	let lastRes: Response | null = null;
	for (let attempt = 1; attempt <= 3; attempt++) {
		if (params.signal?.aborted) {
			throw new DOMException("Aborted", "AbortError");
		}
		const res = await fetch(`/api/doctor/my-earnings?${query.toString()}`, {
			method: "GET",
			credentials: "include",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			...(params.signal ? { signal: params.signal } : {}),
		});
		lastRes = res;
		if (
			res.ok ||
			(res.status >= 400 && res.status < 500 && res.status !== 408)
		) {
			break;
		}
		if (attempt < 3) {
			await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
		}
	}

	if (params.signal?.aborted) {
		throw new DOMException("Aborted", "AbortError");
	}
	if (!lastRes) {
		throw new HttpResponseError("Не удалось загрузить начисления врача", 500);
	}
	if (!lastRes.ok) {
		throw new HttpResponseError(
			await readApiErrorMessage(lastRes, "Не удалось загрузить начисления врача"),
			lastRes.status,
		);
	}

	return parseJsonEnvelope(
		lastRes,
		isEarningsDataState,
		"Не удалось загрузить начисления врача",
	);
}

export async function personalizeTreatmentPlanApi(
	payload: TreatmentPlanPayload,
): Promise<PersonalizedPlanResult> {
	const res = await fetch("/api/ai/treatment-plan-personalize", {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(payload),
	});

	return parseJsonResponse(
		res,
		isPersonalizedPlanResult,
		"Не удалось получить объяснение плана лечения",
	);
}

export async function personalizePostVisitApi(
	payload: PostVisitPersonalizeRequest,
): Promise<PostVisitPersonalizedResult> {
	const res = await fetch("/api/ai/post-visit-personalize", {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(payload),
	});

	return parseJsonResponse(
		res,
		isPostVisitPersonalizedResult,
		"Не удалось собрать памятку после приёма",
	);
}

export const scheduleWorkplaceSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		clinicId: z.string(),
		isActive: z.boolean(),
		equipment: z.string().nullable(),
		specializations: z.string().nullable(),
		workingHours: z.unknown(),
	})
	.passthrough();

export const scheduleWorkplacesResponseSchema = z
	.object({
		ok: z.literal(true),
		workplaces: z.array(scheduleWorkplaceSchema),
		count: z.number().int().nonnegative(),
		isSoloPractice: z.boolean(),
		primaryWorkplaceId: z.string().nullable(),
	})
	.passthrough();

export type ScheduleWorkplace = z.infer<typeof scheduleWorkplaceSchema>;
export type ScheduleWorkplacesResponse = z.infer<
	typeof scheduleWorkplacesResponseSchema
>;

function fallbackWorkplacesError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списка кабинетов и кресел",
		"Рабочие места клиники не найдены.",
	);
}

export async function fetchScheduleWorkplacesApi(
	options?: ReadApiRequestOptions,
): Promise<ScheduleWorkplacesResponse> {
	const res = await fetch("/api/schedule/workplaces", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		scheduleWorkplacesResponseSchema,
		"doctorWorkbenchApi",
		"списка кабинетов и кресел",
		fallbackWorkplacesError,
	);
}

export const taskPresetSchema = z
	.object({
		id: z.string(),
		title: z.string(),
		label: z.string(),
		description: z.string(),
		taskType: z.string(),
		slaDays: z.number().int().nonnegative(),
		priority: z.enum(["normal", "high", "urgent"]),
		hint: z.string(),
	})
	.passthrough();

export const taskPresetsListSchema = z.array(taskPresetSchema);

export type TaskPresetItem = z.infer<typeof taskPresetSchema>;

function fallbackTaskPresetsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"шаблонов задач клиники",
		"Шаблоны задач не найдены.",
	);
}

export async function fetchTaskPresetsApi(
	options?: ReadApiRequestOptions,
): Promise<TaskPresetItem[]> {
	const res = await fetch("/api/tasks/presets", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		taskPresetsListSchema,
		"doctorWorkbenchApi",
		"шаблонов задач клиники",
		fallbackTaskPresetsError,
	);
}

const taskMutationResponseSchema = z.record(z.string(), z.unknown());

const clinicalTaskRecordSchema = z
	.object({
		id: z.string().min(1),
		organizationId: z.string(),
		patientId: z.string().min(1),
		treatmentPlanId: z.string().nullable(),
		assignedDoctorId: z.string().nullable(),
		taskType: z.string(),
		status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
		title: z.string(),
		description: z.string().nullable(),
		dueAt: z.string().nullable(),
		completedAt: z.string().nullable().optional(),
		createdAt: z.string(),
		updatedAt: z.string().optional(),
	})
	.passthrough();

export type ClinicalTaskDto = z.infer<typeof clinicalTaskRecordSchema>;

export interface CreateClinicalTaskInput {
	readonly patientId: string;
	readonly title: string;
	readonly description?: string | null | undefined;
	readonly taskType?: string | undefined;
	readonly treatmentPlanId?: string | null | undefined;
	readonly assignedDoctorId?: string | null | undefined;
	readonly dueAt?: string | null | undefined;
}

export interface ClinicalTaskMutationOptions {
	readonly headers?: HeadersInit | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly idempotencyKey?: string | undefined;
}

export async function createClinicalTaskApi(
	input: CreateClinicalTaskInput,
	options?: ClinicalTaskMutationOptions,
): Promise<ClinicalTaskDto> {
	const trimmedPatientId = input.patientId.trim();
	const trimmedTitle = input.title.trim();
	if (!trimmedPatientId || !trimmedTitle) {
		throw new HttpResponseError("Укажите пациента и название задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const bodyPayload = {
		patientId: trimmedPatientId,
		title: trimmedTitle,
		...(input.description !== undefined ? { description: input.description } : {}),
		...(input.taskType !== undefined ? { taskType: input.taskType } : {}),
		...(input.treatmentPlanId !== undefined ? { treatmentPlanId: input.treatmentPlanId } : {}),
		...(input.assignedDoctorId !== undefined ? { assignedDoctorId: input.assignedDoctorId } : {}),
		...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
	};
	const res = await fetch("/api/clinical/tasks", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		body: JSON.stringify(bodyPayload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		clinicalTaskRecordSchema,
		"doctorWorkbenchApi",
		"создания клинической задачи",
		(statusCode) =>
			statusCode >= 500
				? "Не удалось создать клиническую задачу из-за сбоя сервера. Повторите попытку позже."
				: statusCode === 403 || statusCode === 401
					? "Недостаточно прав для создания клинической задачи."
					: statusCode === 404
						? "Пациент, план лечения или врач не найдены в этой клинике."
						: `Не удалось создать клиническую задачу (ответ ${statusCode}).`,
	);
}

export async function updateClinicalTaskStatusApi(
	taskId: string,
	status: "pending" | "in_progress" | "completed" | "cancelled",
	options?: ClinicalTaskMutationOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = taskId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const res = await fetch(`/api/clinical/tasks/${encodeURIComponent(trimmedId)}`, {
		method: "PATCH",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		body: JSON.stringify({ status }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		taskMutationResponseSchema,
		"doctorWorkbenchApi",
		"обновления статуса клинической задачи",
		(statusCode) =>
			statusCode >= 500
				? "Не удалось обновить статус клинической задачи из-за сбоя сервера. Повторите попытку позже."
				: statusCode === 403 || statusCode === 401
					? "Недостаточно прав для обновления статуса клинической задачи."
					: statusCode === 404
						? "Клиническая задача не найдена."
						: `Не удалось обновить статус клинической задачи (ответ ${statusCode}).`,
	);
}

export async function deleteClinicalTaskApi(
	taskId: string,
	options?: ClinicalTaskMutationOptions,
): Promise<void> {
	const trimmedId = taskId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const res = await fetch(`/api/clinical/tasks/${encodeURIComponent(trimmedId)}`, {
		method: "DELETE",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить клиническую задачу");
		throw new HttpResponseError(msg, res.status);
	}
}

export const clinicTaskTicketSchema = z
	.object({
		id: z.string().min(1),
		patientId: z.string().min(1),
		assignedToId: z.string().nullable(),
		title: z.string(),
		description: z.string().nullable(),
		status: clinicalTaskStatusSchema,
		priority: z.string(),
		createdAt: z.string(),
	})
	.passthrough();

export const clinicTaskTicketsListSchema = z.array(clinicTaskTicketSchema);

export type ClinicTaskTicketDto = z.infer<typeof clinicTaskTicketSchema>;
export type ClinicTaskTicketPriority = "low" | "normal" | "high" | "urgent";

export interface FetchClinicTasksFilters {
	readonly patientId?: string | undefined;
	readonly status?: ClinicalTaskStatus | undefined;
	readonly assignedToId?: string | undefined;
}

export interface CreateClinicTaskTicketInput {
	readonly patientId: string;
	readonly title: string;
	readonly description?: string | null | undefined;
	readonly assignedToId?: string | null | undefined;
	readonly priority?: ClinicTaskTicketPriority | undefined;
	readonly taskType?: string | undefined;
}

export async function fetchClinicTasksApi(
	filters?: FetchClinicTasksFilters,
	options?: ReadApiRequestOptions,
): Promise<ClinicTaskTicketDto[]> {
	const params = new URLSearchParams();
	if (filters?.patientId?.trim()) params.set("patientId", filters.patientId.trim());
	if (filters?.status) params.set("status", filters.status);
	if (filters?.assignedToId?.trim()) params.set("assignedToId", filters.assignedToId.trim());
	const qs = params.toString();
	const res = await fetch(`/api/tasks${qs ? `?${qs}` : ""}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		clinicTaskTicketsListSchema,
		"doctorWorkbenchApi",
		"списка задач клиники",
		(statusCode) =>
			buildStandardReadErrorMessage(
				statusCode,
				"списка задач клиники",
				"Задачи клиники не найдены.",
			),
	);
}

export async function createClinicTaskTicketApi(
	input: CreateClinicTaskTicketInput,
	options?: ClinicalTaskMutationOptions,
): Promise<ClinicTaskTicketDto> {
	const trimmedPatientId = input.patientId.trim();
	const trimmedTitle = input.title.trim();
	if (!trimmedPatientId || !trimmedTitle) {
		throw new HttpResponseError("Укажите пациента и название задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const bodyPayload = {
		patientId: trimmedPatientId,
		title: trimmedTitle,
		...(input.description !== undefined
			? { description: input.description === null ? null : input.description.trim() || null }
			: {}),
		...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
		...(input.priority !== undefined ? { priority: input.priority } : {}),
		...(input.taskType !== undefined ? { taskType: input.taskType } : {}),
	};
	const res = await fetch("/api/tasks", {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		body: JSON.stringify(bodyPayload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		clinicTaskTicketSchema,
		"doctorWorkbenchApi",
		"создания задачи клиники",
		(statusCode) =>
			statusCode === 400
				? "Проверьте поля задачи: нужен сохранённый пациент и название."
				: statusCode === 401 || statusCode === 403
					? "Недостаточно прав для создания задачи клиники."
					: statusCode === 404
						? "Пациент не найден в этой клинике."
						: statusCode >= 500
							? "Не удалось создать задачу клиники из-за сбоя сервера. Повторите попытку."
							: "Не удалось создать задачу клиники. Повторите попытку.",
	);
}

export async function updateClinicTaskStatusApi(
	taskId: string,
	status: "pending" | "in_progress" | "completed" | "cancelled",
	options?: ClinicalTaskMutationOptions,
): Promise<Record<string, unknown>> {
	const trimmedId = taskId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const res = await fetch(`/api/tasks/${encodeURIComponent(trimmedId)}`, {
		method: "PATCH",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		body: JSON.stringify({ status }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		taskMutationResponseSchema,
		"doctorWorkbenchApi",
		"обновления статуса задачи",
		(statusCode) =>
			buildStandardReadErrorMessage(
				statusCode,
				"обновления статуса задачи",
				"Задача не найдена.",
			),
	);
}

export async function deleteClinicTaskApi(
	taskId: string,
	options?: ClinicalTaskMutationOptions,
): Promise<void> {
	const trimmedId = taskId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор задачи.", 400);
	}
	const cleanedHeaders = stripForbiddenAdminSecret(options?.headers);
	const res = await fetch(`/api/tasks/${encodeURIComponent(trimmedId)}`, {
		method: "DELETE",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			...cleanedHeaders,
			"Idempotency-Key":
				options?.idempotencyKey?.trim() ||
				cleanedHeaders["Idempotency-Key"]?.trim() ||
				generateUuidV7(),
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить задачу");
		throw new HttpResponseError(msg, res.status);
	}
}
