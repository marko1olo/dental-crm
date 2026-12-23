/**
 * perioApi.ts — Единый типизированный HTTP-клиент Пародонтограммы v2 (SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PATCH` / `DELETE`) отправляет RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проверяются по `res.ok`, проходят `unwrapApiEnvelope` (`parseJsonEnvelope`) и валидируются Zod (0 слепых `as T`).
 * - Инлайновые шаблонные URL внутри `fetch(...)` сохраняют полную видимость для `check-route-callers.mjs`.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	parseJsonEnvelope,
	readApiErrorMessage,
} from "../lib/apiResponseHandler";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
} from "../lib/denteRequestHeaders";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface PerioMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildPerioMutHeaders(
	options?: PerioMutationOptions,
	includeJsonContentType = true,
): Record<string, string> {
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(includeJsonContentType ? { "Content-Type": "application/json" } : {}),
		"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
	};
	if (options?.headers) {
		for (const [k, v] of Object.entries(options.headers)) {
			if (k.toLowerCase() !== denteAdminSecretHeaderName) {
				merged[k] = v;
			}
		}
	}
	return denteClinicalMutationHeaders(merged);
}

export const perioSiteCodeApiSchema = z.enum([
	"MV",
	"V",
	"DV",
	"ML",
	"L",
	"DL",
	"MB",
	"B",
	"DB",
]);
export type PerioSiteCodeApi = z.infer<typeof perioSiteCodeApiSchema>;

export const perioSiteDtoSchema = z
	.object({
		id: z.string().optional(),
		toothNumber: z.number().int().optional(),
		siteCode: z.string(),
		probingDepthMm: z.number().int().nullable().optional(),
		gingivalMarginMm: z.number().int().nullable().optional(),
		calMm: z.number().int().nullable().optional(),
		bleedingOnProbing: z.boolean().optional(),
		plaque: z.boolean().optional(),
		suppuration: z.boolean().optional(),
		calculus: z.boolean().optional(),
	})
	.passthrough();
export type PerioSiteDto = z.infer<typeof perioSiteDtoSchema>;

export const perioToothDtoSchema = z
	.object({
		id: z.string().optional(),
		toothNumber: z.number().int(),
		isPresent: z.boolean().optional(),
		isImplant: z.boolean().optional(),
		mobility: z.number().int().nullable().optional(),
		prognosis: z.string().nullable().optional(),
		furcationBuccal: z.string().nullable().optional(),
		furcationLingual: z.string().nullable().optional(),
		keratinizedGingivaMm: z.number().int().nullable().optional(),
		sites: z.array(perioSiteDtoSchema).optional(),
	})
	.passthrough();
export type PerioToothDto = z.infer<typeof perioToothDtoSchema>;

export const perioSnapshotDtoSchema = z
	.object({
		id: z.string(),
		organizationId: z.string().optional(),
		patientId: z.string().optional(),
		visitId: z.string().nullable().optional(),
		status: z.enum(["draft", "closed"]).or(z.string()),
		notes: z.string().nullable().optional(),
		recordedAt: z.string().optional(),
		closedAt: z.string().nullable().optional(),
		indices: z.record(z.string(), z.unknown()).nullable().optional(),
		teeth: z.array(perioToothDtoSchema).optional(),
	})
	.passthrough();
export type PerioSnapshotDto = z.infer<typeof perioSnapshotDtoSchema>;

const nullablePerioSnapshotSchema = perioSnapshotDtoSchema.nullable();
const perioSnapshotListSchema = z.array(perioSnapshotDtoSchema);
const perioSiteListSchema = z.array(perioSiteDtoSchema);
const perioToothListSchema = z.array(perioToothDtoSchema);

export interface PatchPerioToothPayload {
	readonly toothNumber?: number | undefined;
	readonly isPresent?: boolean | undefined;
	readonly isImplant?: boolean | undefined;
	readonly mobility?: number | null | undefined;
	readonly prognosis?: "good" | "fair" | "poor" | "hopeless" | null | undefined;
	readonly furcationBuccal?: "0" | "I" | "II" | "III" | null | undefined;
	readonly furcationLingual?: "0" | "I" | "II" | "III" | null | undefined;
	readonly keratinizedGingivaMm?: number | null | undefined;
}

export interface PatchPerioSitePayload {
	readonly toothNumber?: number | undefined;
	readonly siteCode?: PerioSiteCodeApi | undefined;
	readonly probingDepthMm?: number | null | undefined;
	readonly gingivalMarginMm?: number | null | undefined;
	readonly calMm?: number | null | undefined;
	readonly bleedingOnProbing?: boolean | undefined;
	readonly plaque?: boolean | undefined;
	readonly suppuration?: boolean | undefined;
	readonly calculus?: boolean | undefined;
}

function assertNonEmptyId(value: string, labelRu: string): string {
	const trimmed = value.trim();
	if (!trimmed) {
		throw new HttpResponseError(`Укажите ${labelRu}.`, 400);
	}
	return trimmed;
}

async function parsePerioEnvelope<T>(
	res: Response,
	schema: z.ZodType<T>,
	entityGenitiveRu: string,
	notFoundMessage: string,
): Promise<T> {
	return parseJsonEnvelope(
		res,
		schema,
		buildStandardReadErrorMessage(res.status, entityGenitiveRu, notFoundMessage),
	);
}

/**
 * GET /api/periodontogram/patients/:patientId/draft
 * Получить активный черновик пародонтограммы пациента.
 */
export async function fetchPatientPerioDraftApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<PerioSnapshotDto | null> {
	const cleanPatientId = assertNonEmptyId(patientId, "карту пациента");
	const res = await fetch(
		`/api/periodontogram/patients/${encodeURIComponent(cleanPatientId)}/draft`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		nullablePerioSnapshotSchema,
		"черновика пародонтограммы",
		"Черновик пародонтограммы не найден.",
	);
}

/**
 * POST /api/periodontogram/patients/:patientId/draft
 * Создать или открыть существующий черновик пародонтограммы.
 */
export async function createPatientPerioDraftApi(
	patientId: string,
	options?: PerioMutationOptions,
): Promise<PerioSnapshotDto> {
	const cleanPatientId = assertNonEmptyId(patientId, "карту пациента");
	const res = await fetch(
		`/api/periodontogram/patients/${encodeURIComponent(cleanPatientId)}/draft`,
		{
			method: "POST",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSnapshotDtoSchema,
		"создания черновика пародонтограммы",
		"Пациент не найден в этой клинике.",
	);
}

/**
 * GET /api/periodontogram/patients/:patientId/snapshots
 * История закрытых осмотров пародонтограммы пациента.
 */
export async function fetchPatientPerioSnapshotsApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<PerioSnapshotDto[]> {
	const cleanPatientId = assertNonEmptyId(patientId, "карту пациента");
	const res = await fetch(
		`/api/periodontogram/patients/${encodeURIComponent(cleanPatientId)}/snapshots`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSnapshotListSchema,
		"истории пародонтограмм",
		"Закрытые осмотры пародонтограммы пока отсутствуют.",
	);
}

/**
 * GET /api/periodontogram/snapshots/:id
 * Загрузить конкретный осмотр пародонтограммы по идентификатору.
 */
export async function fetchPerioSnapshotByIdApi(
	snapshotId: string,
	options?: ReadApiRequestOptions,
): Promise<PerioSnapshotDto> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSnapshotDtoSchema,
		"осмотра пародонтограммы",
		"Выбранный осмотр пародонтограммы не найден.",
	);
}

/**
 * DELETE /api/periodontogram/snapshots/:id
 * Удалить открытый черновик пародонтограммы (закрытые осмотры защищены на сервере).
 */
export async function deletePerioSnapshotApi(
	snapshotId: string,
	options?: PerioMutationOptions,
): Promise<void> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}`,
		{
			method: "DELETE",
			headers: buildPerioMutHeaders(options, false),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(
			res,
			"Не удалось удалить черновик пародонтограммы",
		);
		throw new HttpResponseError(msg, res.status);
	}
}

/**
 * POST /api/periodontogram/snapshots/:id/close
 * Закрыть черновик пародонтограммы и зафиксировать расчётные индексы.
 */
export async function closePerioSnapshotApi(
	snapshotId: string,
	payload: { readonly notes?: string | null | undefined } = {},
	options?: PerioMutationOptions,
): Promise<PerioSnapshotDto> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}/close`,
		{
			method: "POST",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify(
				payload.notes !== undefined ? { notes: payload.notes } : {},
			),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSnapshotDtoSchema,
		"закрытия осмотра пародонтограммы",
		"Черновик осмотра не найден или уже закрыт.",
	);
}

/**
 * PATCH /api/periodontogram/snapshots/:id/sites
 * Пакетное обновление точек зондирования черновика.
 */
export async function patchPerioSnapshotSitesApi(
	snapshotId: string,
	sites: readonly PatchPerioSitePayload[],
	options?: PerioMutationOptions,
): Promise<PerioSiteDto[]> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}/sites`,
		{
			method: "PATCH",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify({ sites }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSiteListSchema,
		"сохранения промеров точек",
		"Черновик осмотра не найден.",
	);
}

/**
 * PATCH /api/periodontogram/snapshots/:id/teeth
 * Пакетное обновление параметров зубов черновика.
 */
export async function patchPerioSnapshotTeethApi(
	snapshotId: string,
	teeth: readonly PatchPerioToothPayload[],
	options?: PerioMutationOptions,
): Promise<PerioToothDto[]> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}/teeth`,
		{
			method: "PATCH",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify({ teeth }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioToothListSchema,
		"сохранения параметров зубов",
		"Черновик осмотра не найден.",
	);
}

/**
 * PATCH /api/periodontogram/snapshots/:id/teeth/:toothNumber
 * Точечное обновление параметров одного зуба (подвижность, фуркация, наличие).
 */
export async function patchPerioSnapshotToothApi(
	snapshotId: string,
	toothNumber: number,
	payload: PatchPerioToothPayload,
	options?: PerioMutationOptions,
): Promise<PerioToothDto> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	if (!Number.isInteger(toothNumber) || toothNumber < 11 || toothNumber > 48) {
		throw new HttpResponseError("Укажите корректный номер зуба (11–48).", 400);
	}
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}/teeth/${encodeURIComponent(String(toothNumber))}`,
		{
			method: "PATCH",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioToothDtoSchema,
		"обновления зуба в пародонтограмме",
		"Зуб не найден в выбранном черновике.",
	);
}

/**
 * PATCH /api/periodontogram/snapshots/:id/teeth/:toothNumber/sites/:siteCode
 * Точечное сохранение одной точки зондирования зуба.
 */
export async function patchPerioSnapshotSingleSiteApi(
	snapshotId: string,
	toothNumber: number,
	siteCode: PerioSiteCodeApi,
	payload: PatchPerioSitePayload,
	options?: PerioMutationOptions,
): Promise<PerioSiteDto> {
	const cleanSnapshotId = assertNonEmptyId(snapshotId, "идентификатор осмотра");
	if (!Number.isInteger(toothNumber) || toothNumber < 11 || toothNumber > 48) {
		throw new HttpResponseError("Укажите корректный номер зуба (11–48).", 400);
	}
	const res = await fetch(
		`/api/periodontogram/snapshots/${encodeURIComponent(cleanSnapshotId)}/teeth/${encodeURIComponent(String(toothNumber))}/sites/${encodeURIComponent(siteCode)}`,
		{
			method: "PATCH",
			headers: buildPerioMutHeaders(options),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return parsePerioEnvelope(
		res,
		perioSiteDtoSchema,
		"сохранения точки зондирования",
		"Точка зондирования не найдена в черновике.",
	);
}
