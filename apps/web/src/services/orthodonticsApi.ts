/**
 * orthodonticsApi.ts — Канонический HTTP-клиент ортодонтической студии, ТРГ и домашнего фотоконтроля (W12A SSOT).
 */

import { z } from "zod";
import {
	generateUuidV7,
	type CompleteOrthoMilestoneBody,
	type CreateOrthoCourseBody,
	type TerminateOrthoZozppExecuteBody,
	type TerminateOrthoZozppPreviewBody,
} from "@dental/shared";
import { HttpResponseError, isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	buildStandardReadErrorMessage,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
	readClinicalJsonStrict,
} from "./emrApi";

export interface PortalOrthoCheckinInput {
	readonly clinicSlug?: string | null | undefined;
	readonly portalToken: string;
	readonly payload: Record<string, unknown>;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export async function submitPortalOrthoCheckinApi(input: PortalOrthoCheckinInput): Promise<void> {
	const path = input.clinicSlug
		? `/api/portal/${encodeURIComponent(input.clinicSlug)}/ortho/checkins`
		: "/api/portal/ortho/checkins";
	const res = await fetch(resolveApiUrl(path), {
		method: "POST",
		headers: {
			Accept: "application/json",
			"Content-Type": "application/json",
			Authorization: `Bearer ${input.portalToken}`,
			"Idempotency-Key": input.idempotencyKey?.trim() || generateUuidV7(),
		},
		body: JSON.stringify(input.payload),
		...(input.signal ? { signal: input.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось отправить фотоотчёт врачу");
}

export async function requestCephCriticAdvisoryApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-critic`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Не удалось выполнить проверку разметки ТРГ", "orthodonticsApi");
}

export async function saveCephAnalysisV2Api(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ analysisId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analyses`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось сохранить расчёт ТРГ", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const analysisId =
		isPlainRecord(unwrapped) && isPlainRecord(unwrapped.analysis) && typeof unwrapped.analysis.id === "string"
			? unwrapped.analysis.id
			: undefined;
	return { ...(analysisId ? { analysisId } : {}), raw };
}

export async function exportOrthoTimelapseApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/timelapse/export`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось сформировать таймлапс");
}

export async function fetchOrthoRemoteInboxApi(
	status = "pending_review",
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/remote-inbox?status=${encodeURIComponent(status)}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить входящие фотоотчёты", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function submitOrthoRemoteVerdictApi(
	checkinId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/remote-inbox/${encodeURIComponent(checkinId)}/verdict`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось сохранить решение по фотоотчёту");
}

export async function saveCephAnalysisStudyApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analysis`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readClinicalJsonStrict(res, "Не удалось сохранить цефалометрический анализ", "orthodonticsApi");
}

export async function fetchPatientCephAnalysisStudyApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown | null> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analysis`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	return readClinicalJsonStrict(res, "Не удалось загрузить цефалометрический анализ", "orthodonticsApi");
}

export async function postOrthodonticsActionApi(
	patientId: string,
	actionPath: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const normalizedAction = actionPath.replace(/^\/+/, "");
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/${normalizedAction}`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка сервера (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function autosaveVisitDraftFromOrthoApi(
	visitId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/draft/autosave`), {
		method: "PUT",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось сохранить черновик ортодонтического визита");
}

export async function fetchPatientOrthoProgressApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/progress`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить ортодонтический прогресс", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export const cephAnalysisRecordSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string(),
		visitId: z.string().nullable(),
		studyId: z.string().nullable(),
		method: z.enum(["steiner", "ricketts", "bjork", "mcnamara"]),
		stage: z.enum([
			"diagnostic",
			"mid_treatment",
			"retention",
			"post_treatment",
		]),
		rulerMmPerPx: z.string().nullable(),
		landmarksJson: z.record(z.string(), z.unknown()),
		measurementsJson: z.record(z.string(), z.unknown()),
		superpositionBaselineId: z.string().nullable(),
		aiCriticFindingId: z.string().nullable(),
		advisoryNotesJson: z.array(z.unknown()),
		doctorVerifiedAt: z.string().nullable(),
		doctorVerifiedBy: z.string().nullable(),
		notes: z.string().nullable(),
		createdBy: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const cephAnalysesListResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(cephAnalysisRecordSchema),
	})
	.passthrough();

export const orthoActivationRecordSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string(),
		courseId: z.string().nullable(),
		visitId: z.string().nullable(),
		performedByUserId: z.string().nullable(),
		arch: z.enum(["upper", "lower", "both"]),
		activationDate: z.string(),
		upperWireSpec: z.string().nullable(),
		lowerWireSpec: z.string().nullable(),
		alignerStepNumber: z.number().int().nullable(),
		elasticsConfig: z.string().nullable(),
		iprPerformedJson: z.array(z.unknown()),
		iprTotalMm: z.string(),
		iprSoftWarning: z.boolean(),
		attachmentsJson: z.array(z.unknown()),
		tadPositionsFdi: z.array(z.string()),
		retentionPlan: z.string().nullable(),
		milestoneFeeKopecks: bigintKopecksJsonSchema,
		consumablesWrittenOff: z.boolean(),
		nextActivationDueAt: z.string().nullable(),
		notes: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const orthoActivationsListResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(orthoActivationRecordSchema),
	})
	.passthrough();

export const orthoTimelapseExportRecordSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string(),
		courseId: z.string().nullable(),
		audienceScope: z.enum(["patient_private", "clinic_portfolio_public"]),
		consentSignatureId: z.string().nullable(),
		consentRevokedAt: z.string().nullable(),
		eyeBlurApplied: z.boolean(),
		cropPreset: z.enum([
			"intraoral_occlusal",
			"smile_macro",
			"full_face_blurred",
		]),
		frameIdsJson: z.array(z.unknown()),
		exportFormat: z.enum(["mp4", "gif", "collage_png"]),
		storageKey: z.string().nullable(),
		createdBy: z.string().nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const orthoTimelapseListResponseSchema = z
	.object({
		ok: z.literal(true),
		data: z.array(orthoTimelapseExportRecordSchema),
	})
	.passthrough();

export type CephAnalysisRecord = z.infer<typeof cephAnalysisRecordSchema>;
export type OrthoActivationRecord = z.infer<typeof orthoActivationRecordSchema>;
export type OrthoTimelapseExportRecord = z.infer<
	typeof orthoTimelapseExportRecordSchema
>;

function fallbackCephAnalysesError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"расчётов ТРГ пациента",
		"Пациент не найден.",
	);
}

function fallbackOrthoActivationsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"журнала активаций пациента",
		"Пациент не найден.",
	);
}

function fallbackOrthoTimelapseError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"таймлапсов пациента",
		"Пациент не найден.",
	);
}

export async function fetchPatientCephAnalysesApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<CephAnalysisRecord[]> {
	const res = await fetch(
		`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analyses`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		cephAnalysesListResponseSchema,
		"orthodonticsApi",
		"расчётов ТРГ пациента",
		fallbackCephAnalysesError,
	);
	return parsed.data;
}

export async function fetchPatientOrthoActivationsApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<OrthoActivationRecord[]> {
	const res = await fetch(
		`/api/orthodontics/${encodeURIComponent(patientId)}/activations`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		orthoActivationsListResponseSchema,
		"orthodonticsApi",
		"журнала активаций пациента",
		fallbackOrthoActivationsError,
	);
	return parsed.data;
}

export async function fetchPatientOrthoTimelapseApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<OrthoTimelapseExportRecord[]> {
	const res = await fetch(
		`/api/orthodontics/${encodeURIComponent(patientId)}/timelapse`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		orthoTimelapseListResponseSchema,
		"orthodonticsApi",
		"таймлапсов пациента",
		fallbackOrthoTimelapseError,
	);
	return parsed.data;
}

const genericOrthoCourseSchema = z.record(z.string(), z.unknown());

/**
 * POST /api/ortho/courses
 */
export async function createOrthoCourseApi(
	input: CreateOrthoCourseBody,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/ortho/courses", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		genericOrthoCourseSchema,
		"orthodonticsApi",
		"создания ортодонтического курса",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"создания ортодонтического курса",
				"Пациент или план лечения не найдены.",
			),
	);
}

/**
 * POST /api/ortho/courses/:id/milestones/:milestoneId/complete
 */
export async function completeOrthoMilestoneApi(
	courseId: string,
	milestoneId: string,
	input: CompleteOrthoMilestoneBody = {},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(
		`/api/ortho/courses/${encodeURIComponent(courseId.trim())}/milestones/${encodeURIComponent(milestoneId.trim())}/complete`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericOrthoCourseSchema,
		"orthodonticsApi",
		"завершения этапа ортодонтического курса",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"завершения этапа ортодонтического курса",
				"Этап курса не найден.",
			),
	);
}

/**
 * POST /api/ortho/courses/:id/terminate-zozpp/preview
 */
export async function previewOrthoZozppTerminationApi(
	courseId: string,
	input: TerminateOrthoZozppPreviewBody = {},
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(
		`/api/ortho/courses/${encodeURIComponent(courseId.trim())}/terminate-zozpp/preview`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericOrthoCourseSchema,
		"orthodonticsApi",
		"расчёта возврата при расторжении курса",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"расчёта возврата при расторжении курса",
				"Ортодонтический курс не найден.",
			),
	);
}

/**
 * POST /api/ortho/courses/:id/terminate-zozpp/execute
 */
export async function executeOrthoZozppTerminationApi(
	courseId: string,
	input: TerminateOrthoZozppExecuteBody,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(
		`/api/ortho/courses/${encodeURIComponent(courseId.trim())}/terminate-zozpp/execute`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(input),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		genericOrthoCourseSchema,
		"orthodonticsApi",
		"расторжения ортодонтического курса",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"расторжения ортодонтического курса",
				"Ортодонтический курс не найден.",
			),
	);
}
