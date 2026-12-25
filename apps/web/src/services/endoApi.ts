/**
 * endoApi.ts — Канонический HTTP-клиент эндодонтической студии и быстрой панели (W12B-2 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `buildClinicalReadHeaders` / `buildClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Мутации (`POST`) несут RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Строгая проверка `res.ok`, безопасный JSON-разбор и `HttpResponseError` без немых `.catch(() => null/[])`.
 */

import type { EndoCanalData, EndoToothClinicalData } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	readClinicalJsonStrict,
} from "./emrApi";

export interface ToothEndoLoadResult {
	readonly canals?: EndoCanalData[] | undefined;
	readonly rotarySystem?: string | undefined;
	readonly irrigation?: string | undefined;
	readonly radiologyControl?: string | undefined;
	readonly stageStamp?: string | undefined;
}

export interface SaveToothEndoProtocolPayload {
	readonly toothNumber: number;
	readonly canals: readonly EndoCanalData[];
	readonly irrigation?: string | undefined;
	readonly rotarySystem?: string | undefined;
	readonly radiologyControl?: string | undefined;
	readonly apexLocator?: string | undefined;
	readonly stageStamp?: string | undefined;
	readonly notes?: string | undefined;
	readonly visitId?: string | undefined;
}

export interface DeductEndoMaterialsPayload {
	readonly materials: readonly {
		readonly inventoryItemId: string;
		readonly id: string;
		readonly itemId: string;
		readonly name: string;
		readonly itemName: string;
		readonly quantity: number;
		readonly unitCostRub: number;
	}[];
	readonly allowOverdraft: boolean;
	readonly reason: string;
	readonly notes: string;
}

function parseToothEndoPayload(raw: unknown): ToothEndoLoadResult | null {
	const unwrapped = unwrapApiEnvelope(raw);
	const root = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!root) return null;
	const clinical = isPlainRecord(root.clinicalData) ? root.clinicalData : root;
	if (!isPlainRecord(clinical)) return null;
	const canals = Array.isArray(clinical.canals) ? (clinical.canals as EndoCanalData[]) : undefined;
	return {
		...(canals && canals.length > 0 ? { canals } : {}),
		...(typeof clinical.rotarySystem === "string" ? { rotarySystem: clinical.rotarySystem } : {}),
		...(typeof clinical.irrigation === "string" ? { irrigation: clinical.irrigation } : {}),
		...(typeof clinical.radiologyControl === "string" ? { radiologyControl: clinical.radiologyControl } : {}),
		...(typeof clinical.stageStamp === "string" ? { stageStamp: clinical.stageStamp } : {}),
	};
}

function resolveEndoRequestUrl(path: string, baseUrl?: string): string {
	return baseUrl ? `${baseUrl}${path}` : resolveApiUrl(path);
}

export async function fetchToothEndoDataApi(
	patientId: string,
	toothNumber: number,
	options?: ClinicalRequestOptions,
): Promise<ToothEndoLoadResult | null> {
	const res = await fetch(
		resolveApiUrl(
			`/api/patients/${encodeURIComponent(patientId)}/tooth-states/${encodeURIComponent(String(toothNumber))}/endo`,
		),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить эндодонтические данные зуба", "endoApi");
	return parseToothEndoPayload(raw);
}

export async function saveToothEndoProtocolApi(
	patientId: string,
	toothNumber: number,
	payload: SaveToothEndoProtocolPayload | EndoToothClinicalData | Record<string, unknown>,
	options?: ClinicalRequestOptions & { readonly baseUrl?: string | undefined },
): Promise<void> {
	const res = await fetch(
		resolveEndoRequestUrl(
			`/api/patients/${encodeURIComponent(patientId)}/tooth-states/${encodeURIComponent(String(toothNumber))}/endo`,
			options?.baseUrl,
		),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось сохранить протокол корневых каналов");
}

export async function deductEndoInventoryMaterialsApi(
	payload: DeductEndoMaterialsPayload,
	options?: ClinicalRequestOptions & { readonly baseUrl?: string | undefined },
): Promise<void> {
	const res = await fetch(resolveEndoRequestUrl("/api/inventory/deduct", options?.baseUrl), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось списать расходные материалы эндодонтии");
}
