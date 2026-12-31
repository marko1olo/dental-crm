/**
 * clinicalImplantsPassportApi.ts — Типизированный клиент цифровых паспортов имплантатов,
 * сканирования маркировки (GS1 DataMatrix) и замеров стабильности ISQ (Osstell RFA).
 * Реэкспортируется через канонический SSOT surgeryHubApi.ts (Мандаты 8e, 8be, 8bi, 8bo, 8zp).
 */

import {
	generateUuidV7,
	implantBoneDensitySchema,
	implantPassportStatusSchema,
	isPermanentFdiTooth,
	manufacturerClaimBodySchema,
	osseointegrationCheckpointStatusSchema,
	osseointegrationMilestoneTypeSchema,
	recordIsqMeasurementSchema,
	scanInstallImplantBodySchema,
	stabilityEvaluationStatusSchema,
	updateImplantCheckpointBodySchema,
	type ManufacturerClaimBody,
	type ScanInstallImplantBody,
	type UpdateImplantCheckpointBody,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorPayload,
	sanitizeServerErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../../lib/denteRequestHeaders";
import {
	isValidPublicImplantPassportToken,
	PUBLIC_IMPLANT_PASSPORT_API_PREFIX,
} from "../../lib/publicPortalRoute";
import { clientLogger } from "../../services/logging/clientLogger";

export interface ImplantApiRequestOptions {
	readonly signal?: AbortSignal | undefined;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
}

const uuidSchema = z.string().uuid();

function buildSanitizedExtraHeaders(
	extra: Readonly<Record<string, string>> | undefined,
	stripContentType: boolean,
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	if (!stripContentType) return cleaned;
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(cleaned)) {
		if (key.toLowerCase() === "content-type") continue;
		out[key] = value;
	}
	return out;
}

function readCleanStatusFallback(status: number, actionLabel: string): string {
	if (status === 400) {
		return `Не удалось ${actionLabel}: проверьте заполненные поля и попробуйте снова.`;
	}
	if (status === 401) {
		return "Сессия сотрудника истекла. Войдите снова и повторите действие.";
	}
	if (status === 403) {
		return `Недостаточно прав, чтобы ${actionLabel}. Обратитесь к руководителю клиники.`;
	}
	if (status === 404) {
		return "Запись пациента или имплантата не найдена в текущей клинике.";
	}
	if (status === 409) {
		return "Этот серийный номер уже зарегистрирован или данные устарели. Обновите список.";
	}
	if (status === 422) {
		return `Не удалось ${actionLabel}: проверьте срок годности изделия и клинические параметры.`;
	}
	if (status === 429) {
		return "Слишком много запросов подряд. Подождите несколько секунд и повторите.";
	}
	if (status >= 500) {
		return `Не удалось ${actionLabel} — сервер временно недоступен. Введённые данные сохранены на экране.`;
	}
	return `Не удалось ${actionLabel}. Проверьте связь и повторите попытку.`;
}

async function buildCleanHttpError(
	res: Response,
	actionLabel: string,
): Promise<HttpResponseError> {
	const payload = await readApiErrorPayload(res);
	const fallback = readCleanStatusFallback(res.status, actionLabel);
	const root = unwrapApiEnvelope(payload);
	const source = isPlainRecord(root) ? root : isPlainRecord(payload) ? payload : null;
	const serverMessage =
		source && typeof source.message === "string"
			? sanitizeServerErrorMessage(source.message, fallback)
			: fallback;
	const code =
		source && typeof source.error === "string" && source.error.trim().length > 0
			? source.error.trim()
			: undefined;
	return new HttpResponseError(serverMessage, res.status, {
		...(code !== undefined ? { code } : {}),
		retryable: res.status >= 500 || res.status === 429,
	});
}

async function parseValidatedJson<TSchema extends z.ZodTypeAny>(
	res: Response,
	schema: TSchema,
	actionLabel: string,
): Promise<z.output<TSchema>> {
	if (!res.ok) {
		throw await buildCleanHttpError(res, actionLabel);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[clinicalImplantsPassportApi] Не удалось разобрать ответ сервера", err, {
			module: "clinicalImplantsPassportApi",
		});
		throw new HttpResponseError(
			`Не удалось ${actionLabel}: получен некорректный ответ сервера. Повторите попытку.`,
			res.status,
			{ retryable: true },
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = schema.safeParse(unwrapped);
	if (parsed.success) {
		return parsed.data;
	}
	if (unwrapped !== raw) {
		const rawParsed = schema.safeParse(raw);
		if (rawParsed.success) {
			return rawParsed.data;
		}
	}
	clientLogger.warn(
		"[clinicalImplantsPassportApi] Ответ сервера не прошёл проверку структуры",
		{ status: res.status, issues: parsed.error.issues },
		{ module: "clinicalImplantsPassportApi" },
	);
	throw new HttpResponseError(
		`Не удалось ${actionLabel}: формат ответа сервера не совпал с ожидаемым. Обновите страницу или повторите позже.`,
		res.status,
	);
}

const numericOrStringNumberSchema = z.union([
	z.number().finite(),
	z
		.string()
		.trim()
		.min(1)
		.refine((val) => Number.isFinite(Number(val)), "Ожидалось число")
		.transform((val) => Number(val)),
]);

export const implantCheckpointSchema = z.object({
	id: z.string().min(1),
	passportId: z.string().min(1),
	milestoneType: osseointegrationMilestoneTypeSchema,
	dueDate: z.string().min(1),
	completedAt: z.string().nullable(),
	isqValue: numericOrStringNumberSchema.nullable(),
	torqueNcm: numericOrStringNumberSchema.nullable(),
	clinicalNotes: z.string().nullable(),
	status: osseointegrationCheckpointStatusSchema,
	completedByUserId: z.string().nullable(),
	createdAt: z.string().min(1),
	updatedAt: z.string().min(1),
});

export type ImplantCheckpointDto = z.infer<typeof implantCheckpointSchema>;

export const implantPassportDtoSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().min(1),
	patientId: z.string().min(1),
	visitId: z.string().nullable(),
	installedByDoctorId: z.string().nullable(),
	toothNumber: z.number().int(),
	stockItemId: z.string().nullable(),
	stockBatchId: z.string().nullable(),
	gtin: z.string().min(1),
	lotNumber: z.string().min(1),
	serialNumber: z.string().nullable(),
	catalogArticle: z.string().nullable(),
	expiryDate: z.string().nullable(),
	manufacturerName: z.string().nullable(),
	systemName: z.string().nullable(),
	diameterMm: numericOrStringNumberSchema.nullable(),
	lengthMm: numericOrStringNumberSchema.nullable(),
	boneDensityType: implantBoneDensitySchema.nullable(),
	sinusLiftPerformed: z.boolean(),
	primaryTorqueNcm: numericOrStringNumberSchema.nullable(),
	primaryIsq: numericOrStringNumberSchema.nullable(),
	secondaryIsq: numericOrStringNumberSchema.nullable(),
	installedAt: z.string().min(1),
	expectedLoadingDate: z.string().nullable(),
	loadedAt: z.string().nullable(),
	explantedAt: z.string().nullable(),
	explantationReason: z.string().nullable(),
	status: implantPassportStatusSchema,
	warrantyCertificateId: z.string().nullable(),
	manufacturerClaimJson: z.unknown().nullable(),
	createdAt: z.string().min(1),
	updatedAt: z.string().min(1),
});

export type ImplantPassportDto = z.infer<typeof implantPassportDtoSchema>;

export const implantPassportWithCheckpointsSchema = implantPassportDtoSchema.extend({
	checkpoints: z.array(implantCheckpointSchema),
});

export type ImplantPassportWithCheckpointsDto = z.infer<typeof implantPassportWithCheckpointsSchema>;

export const listPatientImplantPassportsResponseSchema = z.object({
	passports: z.array(implantPassportWithCheckpointsSchema),
});

export const parsedGs1UdiSchema = z.object({
	valid: z.boolean(),
	rawNormalized: z.string(),
	gtin: z.string().nullable(),
	gtinValidChecksum: z.boolean(),
	expiryDateRaw: z.string().nullable(),
	expiryDateIso: z.string().nullable(),
	isExpired: z.boolean(),
	lotNumber: z.string().nullable(),
	serialNumber: z.string().nullable(),
	catalogArticle: z.string().nullable(),
	errors: z.array(z.string()),
});

export const scanInstallImplantResponseSchema = z.object({
	passport: implantPassportDtoSchema,
	checkpoints: z.array(implantCheckpointSchema),
	qrToken: z.string().min(1),
	qrPublicPath: z.string().min(1),
	parsedUdi: parsedGs1UdiSchema.nullable(),
	stockDeducted: z.boolean(),
	mdlpEnqueued: z.boolean(),
});

export type ScanInstallImplantResponse = z.infer<typeof scanInstallImplantResponseSchema>;

export const implantIsqMeasurementDtoSchema = z.object({
	id: z.string().min(1),
	organizationId: z.string().min(1),
	installationId: z.string().min(1),
	measuredByDoctorId: z.string().nullable(),
	visitId: z.string().nullable(),
	measuredAt: z.string().min(1),
	daysPostOp: z.number().int().min(0),
	isqMesiodistal: z.number().int().min(1).max(100),
	isqBuccolingual: z.number().int().min(1).max(100),
	isqDistopalatal: z.number().int().min(1).max(100).nullable(),
	isqMean: numericOrStringNumberSchema,
	isqAnisotropyDelta: z.number().int().min(0),
	stabilityStatus: stabilityEvaluationStatusSchema,
	recommendedLoadingDecision: z.string(),
	isBiologicalDipDetected: z.boolean(),
	smartpegCode: z.string().nullable(),
	notes: z.string().nullable(),
	createdAt: z.string().min(1),
});

export type ImplantIsqMeasurementDto = z.infer<typeof implantIsqMeasurementDtoSchema>;

export const implantIsqEvaluationSchema = z.object({
	status: stabilityEvaluationStatusSchema,
	decisionRationale: z.string(),
	isBiologicalDip: z.boolean(),
});

export type ImplantIsqEvaluationDto = z.infer<typeof implantIsqEvaluationSchema>;

export const recordImplantIsqResponseSchema = z.object({
	success: z.boolean().optional(),
	measurement: implantIsqMeasurementDtoSchema,
	evaluation: implantIsqEvaluationSchema,
});

export type RecordImplantIsqResponse = z.infer<typeof recordImplantIsqResponseSchema>;

export const patientImplantInstallationSummarySchema = z.object({
	id: z.string().min(1),
	toothNumberFdi: z.number().int(),
	implantBrand: z.string().min(1),
	implantDiameterMm: numericOrStringNumberSchema,
	implantLengthMm: numericOrStringNumberSchema,
	installedAt: z.string().min(1),
	finalInsertionTorqueNcm: numericOrStringNumberSchema,
	baselineIsq: z.number().int().nullable().optional(),
	lotNumber: z.string().nullable().optional(),
});

export type PatientImplantInstallationSummary = z.infer<
	typeof patientImplantInstallationSummarySchema
>;

export const listPatientImplantInstallationsResponseSchema = z.object({
	installations: z.array(patientImplantInstallationSummarySchema),
});

export interface RecordImplantIsqPayload {
	readonly daysPostOp: number;
	readonly isqMesiodistal: number;
	readonly isqBuccolingual: number;
	readonly isqDistopalatal?: number | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly smartpegCode?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

function resolveValidatedIdempotencyKey(rawKey: string | undefined): string {
	if (rawKey !== undefined) {
		const trimmed = rawKey.trim();
		const parsed = uuidSchema.safeParse(trimmed);
		if (!parsed.success) {
			throw new HttpResponseError("Некорректный ключ повторной отправки операции.", 400);
		}
		return parsed.data;
	}
	return generateUuidV7();
}

/**
 * GET /api/clinical/implants/:patientId/passports
 */
export async function fetchPatientImplantPassportsApi(
	patientId: string,
	options?: ImplantApiRequestOptions,
): Promise<readonly ImplantPassportWithCheckpointsDto[]> {
	const trimmedPatientId = patientId.trim();
	const parsedId = uuidSchema.safeParse(trimmedPatientId);
	if (!parsedId.success) {
		throw new HttpResponseError(
			"Выберите карту пациента из списка, чтобы загрузить паспорта имплантатов.",
			400,
		);
	}
	const headers = denteClinicalReadHeaders(buildSanitizedExtraHeaders(options?.headers, true));
	const res = await fetch(
		`/api/clinical/implants/${encodeURIComponent(parsedId.data)}/passports`,
		{
			method: "GET",
			headers,
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	const data = await parseValidatedJson(
		res,
		listPatientImplantPassportsResponseSchema,
		"загрузить паспорта имплантатов",
	);
	return data.passports;
}

/**
 * GET /api/clinical/implants/patient/:patientId
 */
export async function fetchPatientImplantInstallationsRawApi(
	patientId: string,
	options?: ImplantApiRequestOptions,
): Promise<readonly Record<string, unknown>[] | null> {
	const trimmedPatientId = patientId.trim();
	const parsedId = uuidSchema.safeParse(trimmedPatientId);
	if (!parsedId.success) {
		throw new HttpResponseError(
			"Выберите карту пациента из списка, чтобы загрузить установленные имплантаты.",
			400,
		);
	}
	const headers = denteClinicalReadHeaders(buildSanitizedExtraHeaders(options?.headers, true));
	const res = await fetch(
		`/api/clinical/implants/patient/${encodeURIComponent(parsedId.data)}`,
		{
			method: "GET",
			headers,
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	if (!res.ok) {
		throw await buildCleanHttpError(res, "загрузить установленные имплантаты");
	}
	let rawBody: unknown;
	try {
		rawBody = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[clinicalImplantsPassportApi] Не удалось разобрать список имплантатов", err, {
			module: "clinicalImplantsPassportApi",
		});
		throw new HttpResponseError(
			"Не удалось загрузить установленные имплантаты: получен некорректный ответ сервера.",
			res.status,
			{ retryable: true },
		);
	}
	const body = unwrapApiEnvelope(rawBody);
	if (!isPlainRecord(body) || !Array.isArray(body.installations)) {
		throw new HttpResponseError(
			"Не удалось загрузить установленные имплантаты: формат ответа сервера не совпал с ожидаемым.",
			res.status,
		);
	}
	return body.installations.filter(isPlainRecord);
}

/**
 * Типизированная выборка установленных имплантатов поверх единого SSOT-запроса.
 */
export async function fetchPatientImplantInstallationsApi(
	patientId: string,
	options?: ImplantApiRequestOptions,
): Promise<readonly PatientImplantInstallationSummary[]> {
	const rawRows = await fetchPatientImplantInstallationsRawApi(patientId, options);
	if (!rawRows || rawRows.length === 0) {
		return [];
	}
	const parsed = listPatientImplantInstallationsResponseSchema.safeParse({
		installations: rawRows,
	});
	if (!parsed.success) {
		clientLogger.warn(
			"[clinicalImplantsPassportApi] Список установленных имплантатов не прошёл проверку структуры",
			{ issues: parsed.error.issues },
			{ module: "clinicalImplantsPassportApi" },
		);
		throw new HttpResponseError(
			"Не удалось загрузить установленные имплантаты: формат ответа сервера не совпал с ожидаемым.",
			200,
		);
	}
	return parsed.data.installations;
}

/**
 * POST /api/clinical/implants/scan-install
 */
export async function scanInstallImplantApi(
	payload: ScanInstallImplantBody,
	options?: ImplantApiRequestOptions,
): Promise<ScanInstallImplantResponse> {
	const parsedBody = scanInstallImplantBodySchema.safeParse(payload);
	if (!parsedBody.success) {
		throw new HttpResponseError(
			"Проверьте данные имплантата: укажите постоянный зуб и код маркировки или партию с кодом товара.",
			400,
		);
	}
	const validBody = parsedBody.data;
	if (!isPermanentFdiTooth(validBody.toothNumber)) {
		throw new HttpResponseError(
			"Имплантат устанавливают только в позицию постоянного зуба (11–18, 21–28, 31–38, 41–48).",
			400,
		);
	}
	const hasRawCode = Boolean(validBody.rawGs1Datamatrix && validBody.rawGs1Datamatrix.trim().length >= 14);
	const hasManualPair = Boolean(validBody.gtin && validBody.lotNumber);
	if (!hasRawCode && !hasManualPair) {
		throw new HttpResponseError(
			"Отсканируйте код с упаковки либо введите код товара (14 цифр) и номер партии.",
			400,
		);
	}
	const idempotencyKey = resolveValidatedIdempotencyKey(options?.idempotencyKey);
	const headers = denteClinicalMutationHeaders({
		...buildSanitizedExtraHeaders(options?.headers, false),
		"Content-Type": "application/json",
		"Idempotency-Key": idempotencyKey,
	});
	const res = await fetch("/api/clinical/implants/scan-install", {
		method: "POST",
		headers,
		body: JSON.stringify(validBody),
		...(options?.signal !== undefined ? { signal: options.signal } : {}),
	});
	return parseValidatedJson(
		res,
		scanInstallImplantResponseSchema,
		"зарегистрировать имплантат",
	);
}

/**
 * POST /api/clinical/implants/:installationId/isq
 */
export async function recordImplantIsqApi(
	installationId: string,
	payload: RecordImplantIsqPayload,
	options?: ImplantApiRequestOptions,
): Promise<RecordImplantIsqResponse> {
	const trimmedInstallationId = installationId.trim();
	const parsedId = uuidSchema.safeParse(trimmedInstallationId);
	if (!parsedId.success) {
		throw new HttpResponseError(
			"Выберите установленный имплантат пациента перед сохранением замера.",
			400,
		);
	}
	const requestBody = {
		daysPostOp: payload.daysPostOp,
		isqMesiodistal: payload.isqMesiodistal,
		isqBuccolingual: payload.isqBuccolingual,
		...(payload.isqDistopalatal !== undefined ? { isqDistopalatal: payload.isqDistopalatal } : {}),
		...(payload.visitId !== undefined ? { visitId: payload.visitId } : {}),
		...(payload.smartpegCode !== undefined ? { smartpegCode: payload.smartpegCode } : {}),
		...(payload.notes !== undefined ? { notes: payload.notes } : {}),
	};
	const parsedBody = recordIsqMeasurementSchema.safeParse({
		...requestBody,
		installationId: parsedId.data,
	});
	if (!parsedBody.success) {
		throw new HttpResponseError(
			"Проверьте замеры стабильности: значения вдоль и поперёк ряда должны быть от 1 до 100, срок — не отрицательным.",
			400,
		);
	}
	const idempotencyKey = resolveValidatedIdempotencyKey(options?.idempotencyKey);
	const headers = denteClinicalMutationHeaders({
		...buildSanitizedExtraHeaders(options?.headers, false),
		"Content-Type": "application/json",
		"Idempotency-Key": idempotencyKey,
	});
	const res = await fetch(
		`/api/clinical/implants/${encodeURIComponent(parsedId.data)}/isq`,
		{
			method: "POST",
			headers,
			body: JSON.stringify(requestBody),
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	return parseValidatedJson(
		res,
		recordImplantIsqResponseSchema,
		"сохранить замер стабильности",
	);
}

export const clinicImplantRegistryResponseSchema = z
	.object({
		success: z.boolean().optional(),
		count: z.number().int().nonnegative().optional(),
		installations: z.array(patientImplantInstallationSummarySchema),
	})
	.passthrough();

export type ClinicImplantRegistryResponse = z.infer<
	typeof clinicImplantRegistryResponseSchema
>;

export const genericImplantMutationResponseSchema = z
	.record(z.string(), z.unknown());

export const publicImplantCheckpointDtoSchema = z.object({
	milestoneType: osseointegrationMilestoneTypeSchema,
	dueDate: z.string().min(1),
	completedAt: z.string().nullable(),
	status: osseointegrationCheckpointStatusSchema,
});

export const publicImplantPassportDtoSchema = z.object({
	passportId: z.string().min(1),
	toothNumber: z.number().int(),
	gtin: z.string().min(1),
	lotNumber: z.string().min(1),
	serialNumber: z.string().nullable(),
	catalogArticle: z.string().nullable(),
	expiryDate: z.string().nullable(),
	manufacturerName: z.string().nullable(),
	systemName: z.string().nullable(),
	diameterMm: numericOrStringNumberSchema.nullable(),
	lengthMm: numericOrStringNumberSchema.nullable(),
	installedAt: z.string().min(1),
	expectedLoadingDate: z.string().nullable(),
	loadedAt: z.string().nullable(),
	explantedAt: z.string().nullable(),
	status: implantPassportStatusSchema,
	clinicDisplayName: z.string(),
	clinicTimezone: z.string().min(1).optional(),
	checkpoints: z.array(publicImplantCheckpointDtoSchema),
});

export type PublicImplantPassportViewDto = z.infer<typeof publicImplantPassportDtoSchema>;

export const publicImplantPassportResponseSchema = z.object({
	passport: publicImplantPassportDtoSchema,
});

/**
 * GET /api/public/implant-passport/:token
 * Публичный запрос паспорта имплантата без служебных заголовков клиники и без ПДн пациента.
 */
export async function fetchPublicImplantPassportApi(
	token: string,
	options?: { readonly signal?: AbortSignal | undefined },
): Promise<PublicImplantPassportViewDto> {
	const trimmed = typeof token === "string" ? token.trim() : "";
	if (!isValidPublicImplantPassportToken(trimmed)) {
		throw new HttpResponseError(
			"Паспорт имплантата не найден. Проверьте ссылку паспорта или отсканируйте код на бланке ещё раз.",
			404,
			{ code: "ImplantPassportNotFound", retryable: false },
		);
	}
	const res = await fetch(
		`${PUBLIC_IMPLANT_PASSPORT_API_PREFIX}${encodeURIComponent(trimmed)}`,
		{
			method: "GET",
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		throw new HttpResponseError(
			"Паспорт имплантата не найден. Проверьте ссылку паспорта или отсканируйте код на бланке ещё раз.",
			404,
			{ code: "ImplantPassportNotFound", retryable: false },
		);
	}
	const data = await parseValidatedJson(
		res,
		publicImplantPassportResponseSchema,
		"загрузить паспорт имплантата",
	);
	return data.passport;
}

/**
 * GET /api/clinical/implants
 */
export async function fetchClinicImplantRegistryApi(
	params?: {
		readonly patientId?: string | undefined;
		readonly toothNumberFdi?: number | undefined;
		readonly limit?: number | undefined;
	},
	options?: ImplantApiRequestOptions,
): Promise<readonly PatientImplantInstallationSummary[]> {
	const search = new URLSearchParams();
	if (params?.patientId && uuidSchema.safeParse(params.patientId.trim()).success) {
		search.set("patientId", params.patientId.trim());
	}
	if (params?.toothNumberFdi !== undefined && Number.isInteger(params.toothNumberFdi)) {
		search.set("toothNumberFdi", String(params.toothNumberFdi));
	}
	if (params?.limit !== undefined && Number.isInteger(params.limit) && params.limit > 0) {
		search.set("limit", String(Math.min(100, params.limit)));
	}
	const qs = search.toString();
	const headers = denteClinicalReadHeaders(
		buildSanitizedExtraHeaders(options?.headers, true),
	);
	const res = await fetch(`/api/clinical/implants${qs ? `?${qs}` : ""}`, {
		method: "GET",
		headers,
		...(options?.signal !== undefined ? { signal: options.signal } : {}),
	});
	const data = await parseValidatedJson(
		res,
		clinicImplantRegistryResponseSchema,
		"загрузить реестр имплантатов клиники",
	);
	return data.installations;
}

/**
 * PATCH /api/clinical/implants/checkpoints/:id
 */
export async function updateImplantCheckpointApi(
	checkpointId: string,
	payload: UpdateImplantCheckpointBody,
	options?: ImplantApiRequestOptions,
): Promise<Record<string, unknown>> {
	const parsedId = uuidSchema.safeParse(checkpointId.trim());
	if (!parsedId.success) {
		throw new HttpResponseError("Некорректный идентификатор контрольного осмотра.", 400);
	}
	const parsedBody = updateImplantCheckpointBodySchema.safeParse(payload);
	if (!parsedBody.success) {
		throw new HttpResponseError(
			"Проверьте параметры отметки контрольного осмотра имплантата.",
			400,
		);
	}
	const idempotencyKey = resolveValidatedIdempotencyKey(options?.idempotencyKey);
	const headers = denteClinicalMutationHeaders({
		...buildSanitizedExtraHeaders(options?.headers, false),
		"Content-Type": "application/json",
		"Idempotency-Key": idempotencyKey,
	});
	const res = await fetch(
		`/api/clinical/implants/checkpoints/${encodeURIComponent(parsedId.data)}`,
		{
			method: "PATCH",
			headers,
			body: JSON.stringify(parsedBody.data),
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	return parseValidatedJson(
		res,
		genericImplantMutationResponseSchema,
		"обновить контрольный осмотр имплантата",
	);
}

/**
 * POST /api/clinical/implants/:id/manufacturer-claim
 */
export async function createImplantManufacturerClaimApi(
	passportId: string,
	payload: ManufacturerClaimBody,
	options?: ImplantApiRequestOptions,
): Promise<Record<string, unknown>> {
	const parsedId = uuidSchema.safeParse(passportId.trim());
	if (!parsedId.success) {
		throw new HttpResponseError("Выберите паспорт имплантата для оформления рекламации.", 400);
	}
	const parsedBody = manufacturerClaimBodySchema.safeParse(payload);
	if (!parsedBody.success) {
		throw new HttpResponseError(
			"Укажите клиническую причину рекламации производителю (минимум 3 символа).",
			400,
		);
	}
	const idempotencyKey = resolveValidatedIdempotencyKey(options?.idempotencyKey);
	const headers = denteClinicalMutationHeaders({
		...buildSanitizedExtraHeaders(options?.headers, false),
		"Content-Type": "application/json",
		"Idempotency-Key": idempotencyKey,
	});
	const res = await fetch(
		`/api/clinical/implants/${encodeURIComponent(parsedId.data)}/manufacturer-claim`,
		{
			method: "POST",
			headers,
			body: JSON.stringify(parsedBody.data),
			...(options?.signal !== undefined ? { signal: options.signal } : {}),
		},
	);
	return parseValidatedJson(
		res,
		genericImplantMutationResponseSchema,
		"оформить рекламацию производителю",
	);
}

export function getImplantPassportStatusLabel(
	status: z.infer<typeof implantPassportStatusSchema>,
): string {
	switch (status) {
		case "osseointegrating":
			return "Приживается";
		case "ready_for_loading":
			return "Готов к нагрузке";
		case "loaded":
			return "Нагружен";
		case "explanted":
			return "Удалён";
	}
}

export function getMilestoneTypeLabel(
	milestoneType: z.infer<typeof osseointegrationMilestoneTypeSchema>,
): string {
	switch (milestoneType) {
		case "suture_removal":
			return "Снятие швов";
		case "control_xray_1m":
			return "Контрольный снимок";
		case "isq_healing_abutment":
			return "Замер стабильности";
		case "prosthetic_handoff":
			return "Передача в ортопедию";
	}
}

export function getMilestoneStatusLabel(
	status: z.infer<typeof osseointegrationCheckpointStatusSchema>,
): string {
	switch (status) {
		case "pending":
			return "Ожидает";
		case "completed":
			return "Выполнено";
		case "skipped":
			return "Пропущено";
		case "failed":
			return "Срыв срока";
	}
}

export function getStabilityStatusLabel(
	status: z.infer<typeof stabilityEvaluationStatusSchema>,
): string {
	switch (status) {
		case "primary_mechanical_high":
			return "Высокая первичная";
		case "primary_mechanical_adequate":
			return "Достаточная первичная";
		case "biological_dip_phase":
			return "Временное снижение";
		case "secondary_osseointegrated":
			return "Прижился";
		case "fibrous_encapsulation_failing":
			return "Риск потери";
		case "integrated_stable":
			return "Стабилен";
	}
}

export function computeDaysPostOp(
	installedAtIso: string,
	clinicTimeZone: string = DEFAULT_CLINIC_TIMEZONE,
	now: Date = new Date(),
): number {
	const safeTz = isValidIanaTimeZone(clinicTimeZone) ? clinicTimeZone : DEFAULT_CLINIC_TIMEZONE;
	const installedDate = new Date(installedAtIso);
	if (Number.isNaN(installedDate.getTime())) return 0;
	const startYmd = formatDateIsoInTimeZone(installedDate, safeTz);
	const todayYmd = getClinicTodayYmd(safeTz, now);
	const startMs = Date.parse(`${startYmd}T00:00:00Z`);
	const todayMs = Date.parse(`${todayYmd}T00:00:00Z`);
	if (!Number.isFinite(startMs) || !Number.isFinite(todayMs)) return 0;
	const diffDays = Math.floor((todayMs - startMs) / 86_400_000);
	return Math.max(0, Math.min(1825, diffDays));
}
