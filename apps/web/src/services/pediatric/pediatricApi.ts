/**
 * pediatricApi.ts — Единый типизированный HTTP-клиент детского модуля DENTE CRM.
 *
 * Закрывает канонические маршруты:
 * - GET/POST /api/patients/:patientId/pediatric/bravery-diploma
 * - GET/POST /api/patients/:patientId/pediatric/parent-memo
 * - GET      /api/patients/:patientId/pediatric/indices
 * - GET      /api/pediatric/presets
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проходят через `parseJsonResponse` + Zod без слепых `as T`.
 * - Тексты ошибок для UI очищаются от HTTP/SQL/UUID через `sanitizeServerErrorMessage`.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	getErrorStatus,
	parseJsonResponse,
	sanitizeServerErrorMessage,
} from "../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../lib/denteRequestHeaders";

export const braveryDiplomaRecordSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	diplomaNumber: z.string(),
	patientName: z.string(),
	patientAgeYears: z.number().optional(),
	doctorName: z.string(),
	clinicName: z.string(),
	awardReasonRu: z.string(),
	awardedDateIso: z.string(),
	issueDateRu: z.string(),
	createdAt: z.string(),
});

export type BraveryDiplomaRecordDto = z.infer<typeof braveryDiplomaRecordSchema>;

const braveryDiplomaListResponseSchema = z.object({
	success: z.boolean(),
	diplomas: z.array(braveryDiplomaRecordSchema),
});

const braveryDiplomaSaveResponseSchema = z.object({
	success: z.boolean(),
	diploma: braveryDiplomaRecordSchema,
});

export const parentMemoRecordSchema = z.object({
	id: z.string(),
	patientId: z.string(),
	memoNumber: z.string(),
	patientName: z.string(),
	patientPhone: z.string().optional(),
	patientAgeYears: z.number().optional(),
	doctorName: z.string(),
	clinicName: z.string(),
	clinicPhone: z.string().optional(),
	franklRating: z.number().int().min(1).max(4).optional(),
	hasAnesthesia: z.boolean().optional(),
	hasPulpotomy: z.boolean().optional(),
	pulpotomyTooth: z.number().int().optional(),
	hasFissureSealing: z.boolean().optional(),
	fissureTeeth: z.string().optional(),
	hasSilvering: z.boolean().optional(),
	silveringTeeth: z.string().optional(),
	customNotes: z.string().optional(),
	memoText: z.string(),
	issuedDateIso: z.string(),
	issueDateRu: z.string(),
	createdAt: z.string(),
});

export type ParentMemoRecordDto = z.infer<typeof parentMemoRecordSchema>;

const parentMemoListResponseSchema = z.object({
	success: z.boolean(),
	memos: z.array(parentMemoRecordSchema),
});

const parentMemoSaveResponseSchema = z.object({
	success: z.boolean(),
	memo: parentMemoRecordSchema,
});

export const pediatricPresetDtoSchema = z.object({
	id: z.string(),
	titleRu: z.string(),
	shortLabelRu: z.string(),
	subtitleRu: z.string(),
	diagnosisIcd10: z.string(),
	diagnosisNameRu: z.string(),
	serviceCode: z.string(),
	serviceName: z.string(),
	materials: z.array(z.string()),
	defaultMaterial: z.string(),
	defaultSurfaces: z.array(z.string()),
	allowsSurfaces: z.boolean(),
	defaultToothFindingState: z.enum([
		"Filled",
		"EndoTreated",
		"Watch",
		"Healthy",
		"Extracted",
		"Crown",
	]),
});

export type PediatricPresetDto = z.infer<typeof pediatricPresetDtoSchema>;

const pediatricPresetsResponseSchema = z.object({
	success: z.boolean(),
	count: z.number().optional(),
	presets: z.array(pediatricPresetDtoSchema),
});

export const fedorovVolodkinaSchema = z.object({
	score: z.number(),
	ratingText: z.string(),
	evaluation: z.enum(["good", "moderate", "poor", "bad", "severe"]),
	isOptimal: z.boolean(),
});

export const pediatricIndicesResponseSchema = z.object({
	success: z.boolean(),
	dentitionType: z.enum(["primary", "mixed", "permanent"]),
	indices: z.object({
		permanent: z.object({
			kpuZ: z.number(),
			kpuP: z.number(),
			c: z.number(),
			p: z.number(),
			u: z.number(),
		}),
		primary: z.object({
			kp: z.number(),
			kpSurfaces: z.number(),
			c: z.number(),
			p: z.number(),
			prematurelyExtracted: z.number(),
			surfacesC: z.number(),
			surfacesP: z.number(),
		}),
		totalMixedIndex: z.number(),
		cariesActivity: z.enum(["high", "medium", "low"]),
		fedorovVolodkina: fedorovVolodkinaSchema,
	}),
	counts: z.object({
		primaryTeethCataloged: z.number(),
		permanentTeethCataloged: z.number(),
	}),
});

export type PediatricIndicesResponseDto = z.infer<typeof pediatricIndicesResponseSchema>;

export interface SaveBraveryDiplomaPayload {
	readonly patientName?: string | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly awardReasonRu?: string | undefined;
	readonly awardedDateIso?: string | undefined;
}

export interface SaveParentMemoPayload {
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly patientAgeYears?: number | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly franklRating?: number | undefined;
	readonly hasAnesthesia?: boolean | undefined;
	readonly hasPulpotomy?: boolean | undefined;
	readonly pulpotomyTooth?: number | undefined;
	readonly hasFissureSealing?: boolean | undefined;
	readonly fissureTeeth?: string | undefined;
	readonly hasSilvering?: boolean | undefined;
	readonly silveringTeeth?: string | undefined;
	readonly customNotes?: string | undefined;
	readonly memoText: string;
	readonly issuedDateIso?: string | undefined;
}

export function isAbortError(error: unknown): boolean {
	return (
		(error instanceof DOMException && error.name === "AbortError") ||
		(error instanceof Error && error.name === "AbortError")
	);
}

export function isIgnorableHydrationStatus(error: unknown): boolean {
	const status = getErrorStatus(error);
	return status === 404;
}

export function formatPediatricApiError(error: unknown, fallbackMessage: string): string {
	if (error instanceof HttpResponseError) {
		if (error.status >= 500) return fallbackMessage;
		return sanitizeServerErrorMessage(error.message, fallbackMessage);
	}
	return fallbackMessage;
}

export function mergePediatricPresetsWithServer<
	T extends {
		readonly id: string;
		readonly titleRu: string;
		readonly shortLabelRu: string;
		readonly subtitleRu: string;
		readonly diagnosisIcd10: string;
		readonly diagnosisNameRu: string;
		readonly serviceCode: string;
		readonly serviceName: string;
		readonly materials: readonly string[];
		readonly defaultMaterial: string;
		readonly defaultSurfaces: readonly string[];
		readonly allowsSurfaces: boolean;
		readonly defaultToothFindingState: PediatricPresetDto["defaultToothFindingState"];
	},
>(localPresets: readonly T[], serverPresets: readonly PediatricPresetDto[]): readonly T[] {
	if (serverPresets.length === 0) return localPresets;
	const byId = new Map(serverPresets.map((preset) => [preset.id, preset]));
	return localPresets.map((local) => {
		const remote = byId.get(local.id);
		if (!remote) return local;
		return {
			...local,
			titleRu: remote.titleRu,
			shortLabelRu: remote.shortLabelRu,
			subtitleRu: remote.subtitleRu,
			diagnosisIcd10: remote.diagnosisIcd10,
			diagnosisNameRu: remote.diagnosisNameRu,
			serviceCode: remote.serviceCode,
			serviceName: remote.serviceName,
			materials: [...remote.materials],
			defaultMaterial: remote.defaultMaterial,
			defaultSurfaces: [...remote.defaultSurfaces],
			allowsSurfaces: remote.allowsSurfaces,
			defaultToothFindingState: remote.defaultToothFindingState,
		};
	});
}

export async function fetchBraveryDiplomasApi(
	patientId: string,
	signal?: AbortSignal | undefined,
): Promise<readonly BraveryDiplomaRecordDto[]> {
	const trimmedId = patientId.trim();
	if (!trimmedId) return [];
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedId)}/pediatric/bravery-diploma`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			credentials: "include",
			...(signal ? { signal } : {}),
		},
	);
	const parsed = await parseJsonResponse(
		res,
		braveryDiplomaListResponseSchema,
		"Не удалось загрузить дипломы за храбрость",
	);
	return parsed.diplomas;
}

export async function saveBraveryDiplomaApi(
	patientId: string,
	payload: SaveBraveryDiplomaPayload,
	idempotencyKey: string = generateUuidV7(),
	signal?: AbortSignal | undefined,
): Promise<BraveryDiplomaRecordDto> {
	const trimmedId = patientId.trim();
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedId)}/pediatric/bravery-diploma`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			credentials: "include",
			body: JSON.stringify(payload),
			...(signal ? { signal } : {}),
		},
	);
	const parsed = await parseJsonResponse(
		res,
		braveryDiplomaSaveResponseSchema,
		"Не удалось сохранить диплом за храбрость",
	);
	return parsed.diploma;
}

export async function fetchParentMemosApi(
	patientId: string,
	signal?: AbortSignal | undefined,
): Promise<readonly ParentMemoRecordDto[]> {
	const trimmedId = patientId.trim();
	if (!trimmedId) return [];
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedId)}/pediatric/parent-memo`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			credentials: "include",
			...(signal ? { signal } : {}),
		},
	);
	const parsed = await parseJsonResponse(
		res,
		parentMemoListResponseSchema,
		"Не удалось загрузить памятки родителям",
	);
	return parsed.memos;
}

export async function saveParentMemoApi(
	patientId: string,
	payload: SaveParentMemoPayload,
	idempotencyKey: string = generateUuidV7(),
	signal?: AbortSignal | undefined,
): Promise<ParentMemoRecordDto> {
	const trimmedId = patientId.trim();
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedId)}/pediatric/parent-memo`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				Accept: "application/json",
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			}),
			credentials: "include",
			body: JSON.stringify(payload),
			...(signal ? { signal } : {}),
		},
	);
	const parsed = await parseJsonResponse(
		res,
		parentMemoSaveResponseSchema,
		"Не удалось сохранить памятку родителям",
	);
	return parsed.memo;
}

export async function fetchPediatricPresetsApi(
	signal?: AbortSignal | undefined,
): Promise<readonly PediatricPresetDto[]> {
	const res = await fetch("/api/pediatric/presets", {
		method: "GET",
		headers: { Accept: "application/json" },
		credentials: "include",
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonResponse(
		res,
		pediatricPresetsResponseSchema,
		"Не удалось загрузить детские протоколы",
	);
	return parsed.presets;
}

export async function fetchPediatricIndicesApi(
	patientId: string,
	signal?: AbortSignal | undefined,
): Promise<PediatricIndicesResponseDto> {
	const trimmedId = patientId.trim();
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedId)}/pediatric/indices`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			credentials: "include",
			...(signal ? { signal } : {}),
		},
	);
	return parseJsonResponse(
		res,
		pediatricIndicesResponseSchema,
		"Не удалось рассчитать детские индексы",
	);
}
