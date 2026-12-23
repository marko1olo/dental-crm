/**
 * sanpinApi.ts — Единый типизированный HTTP-транспорт журнала стерилизации и автоклавирования.
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders`.
 * - Каждая мутация несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Честный разбор ответа: строгая проверка `res.ok`, `unwrapApiEnvelope` и `readApiErrorMessage`.
 */

import { generateUuidV7 } from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";

export interface SanpinRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function headersInitToRecord(headers: HeadersInit | undefined): Record<string, string> {
	const result: Record<string, string> = {};
	if (!headers) return result;
	if (typeof Headers !== "undefined" && headers instanceof Headers) {
		headers.forEach((value, key) => {
			if (key.toLowerCase() !== "x-dente-admin-secret") {
				result[key] = value;
			}
		});
		return result;
	}
	if (Array.isArray(headers)) {
		for (const [key, value] of headers) {
			if (key.toLowerCase() !== "x-dente-admin-secret") {
				result[key] = value;
			}
		}
		return result;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === "x-dente-admin-secret") continue;
		if (typeof value === "string") {
			result[key] = value;
		}
	}
	return result;
}

function buildSanpinReadHeaders(extra?: HeadersInit | undefined): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...headersInitToRecord(extra),
	});
}

function buildSanpinMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
): Record<string, string> {
	const cleaned = headersInitToRecord(extra);
	const resolvedKey =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	return denteClinicalMutationHeaders({
		Accept: "application/json",
		"Content-Type": "application/json",
		...cleaned,
		"Idempotency-Key": resolvedKey,
	});
}

async function readSanpinJsonStrict(
	res: Response,
	fallbackMessage: string,
): Promise<unknown> {
	if (!res.ok) {
		const message = await readApiErrorMessage(res, fallbackMessage);
		throw new HttpResponseError(message, res.status);
	}
	try {
		return await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[sanpinApi] Некорректный JSON-ответ сервера", err, {
			module: "sanpinApi",
		});
		throw new HttpResponseError(
			`${fallbackMessage}: некорректный ответ сервера`,
			res.status,
		);
	}
}

export async function fetchSterilizationCyclesApi(
	params?: {
		readonly period?: string | undefined;
		readonly autoclaveId?: string | undefined;
		readonly search?: string | undefined;
	},
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>[]> {
	const qs = new URLSearchParams();
	if (params?.period) qs.set("period", params.period);
	if (params?.autoclaveId && params.autoclaveId !== "all") {
		qs.set("autoclaveId", params.autoclaveId);
	}
	if (params?.search?.trim()) qs.set("search", params.search.trim());
	const query = qs.toString();
	const res = await fetch(
		query ? `/api/sanpin/sterilization?${query}` : "/api/sanpin/sterilization",
		{
			method: "GET",
			headers: buildSanpinReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось загрузить журнал автоклавирования",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (!Array.isArray(unwrapped)) {
		throw new HttpResponseError(
			"Не удалось разобрать данные журнала автоклавирования",
			res.status,
		);
	}
	return unwrapped.filter((item): item is Record<string, unknown> =>
		isPlainRecord(item),
	);
}

export async function createSterilizationCycleApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сохранить цикл автоклавирования",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createPsoQuickNormApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/pso/quick-norm", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать контроль очистки",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createMedicalWasteQuickShiftBundleApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/medical-waste/quick-shift-bundle", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать отходы смены",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createMedicalWasteEntryApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions & { readonly fetchImpl?: typeof fetch | undefined },
): Promise<Record<string, unknown>> {
	const fetchFn = options?.fetchImpl ?? fetch;
	const res = await fetchFn("/api/registers/medical-waste", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сохранить запись движения отходов",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createSterilizationQuickNormApi(
	payload: Record<string, unknown>,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/quick-norm", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать цикл стерилизации",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export interface SanpinTemperatureEquipmentPayload {
	readonly equipmentType: string;
	readonly name: string;
	readonly location: string;
	readonly meterDeviceName: string;
	readonly meterSerialNumber?: string | null | undefined;
	readonly verificationExpiryDate?: string | null | undefined;
	readonly targetTempMinCelsius: number;
	readonly targetTempMaxCelsius: number;
	readonly targetHumidityMinPercent?: number | null | undefined;
	readonly targetHumidityMaxPercent?: number | null | undefined;
	readonly isActive?: boolean | undefined;
}

export interface SanpinTemperatureLogPayload {
	readonly equipmentId: string;
	readonly measurementDate: string;
	readonly measurementPeriod: "morning" | "evening";
	readonly temperatureCelsius: number;
	readonly relativeHumidityPercent?: number | null | undefined;
	readonly deviationReason?: string | null | undefined;
	readonly correctiveAction?: string | null | undefined;
	readonly operatorId?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface SanpinBiohazardIncidentPayload {
	readonly incidentDateTime: string;
	readonly victimFullName: string;
	readonly victimRole: string;
	readonly victimStaffId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly patientFullName?: string | null | undefined;
	readonly patientCardNumber?: string | null | undefined;
	readonly patientInfectiousStatus?: string | null | undefined;
	readonly injuryType: string;
	readonly circumstances: string;
	readonly firstAidMeasures: string;
	readonly antiHivKitUsed: boolean;
	readonly bloodSampledForTesting: boolean;
	readonly arvProphylaxisRecommended: boolean;
	readonly arvProphylaxisStartedWithin72h: boolean;
	readonly arvDrugsPrescribed?: string | null | undefined;
	readonly chiefPhysicianNotified: boolean;
	readonly actSanPiNNumber?: string | null | undefined;
	readonly responsibleDoctorId?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface SanpinRegisterShiftSummary {
	readonly success: boolean;
	readonly date: string;
	readonly allPassed: boolean;
	readonly complianceStatusRu: string;
	readonly sterilizationRecords: readonly Record<string, unknown>[];
	readonly psoRecords: readonly Record<string, unknown>[];
	readonly wasteRecords: readonly Record<string, unknown>[];
	readonly microclimateRecords: readonly Record<string, unknown>[];
	readonly registers: {
		readonly pso: { readonly titleRu: string; readonly totalSamples: number; readonly passedSamples: number; readonly isCompliant: boolean };
		readonly sterilization: { readonly titleRu: string; readonly totalCycles: number; readonly passedCycles: number; readonly isCompliant: boolean };
		readonly medicalWaste: { readonly titleRu: string; readonly recordsCount: number; readonly classBWeightKg: number };
		readonly microclimate: { readonly titleRu: string; readonly measurementsCount: number };
		readonly bactericidal: { readonly titleRu: string; readonly sessionsCount: number };
	};
}

export interface SanpinRegulatoryExportReport {
	readonly success: boolean;
	readonly date: string;
	readonly presumedSterile: boolean;
	readonly regulatoryStandard: string;
	readonly messageRu: string;
	readonly summary: {
		readonly totalSterilizationCycles: number;
		readonly totalPsoBatches: number;
		readonly allPassed: boolean;
		readonly complianceStatusRu: string;
	};
	readonly forms: Record<string, unknown>;
}

export async function createTemperatureHumidityEquipmentApi(
	payload: SanpinTemperatureEquipmentPayload,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/temperature-humidity/equipments", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось добавить прибор контроля микроклимата",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function createTemperatureHumidityLogApi(
	payload: SanpinTemperatureLogPayload,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/temperature-humidity/logs", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось записать замер температуры и влажности",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function runTemperatureHumidityShiftAutopilotApi(
	payload: { readonly date?: string | undefined; readonly period?: "morning" | "evening" | undefined } = {},
	options?: SanpinRequestOptions,
): Promise<{ readonly success: boolean; readonly count: number; readonly logs: readonly Record<string, unknown>[] }> {
	const res = await fetch("/api/registers/temperature-humidity/shift-autopilot", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось зафиксировать норму микроклимата за смену",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const rec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
	const logs = Array.isArray(rec.logs)
		? rec.logs.filter((item): item is Record<string, unknown> => isPlainRecord(item))
		: [];
	return {
		success: rec.success !== false,
		count: typeof rec.count === "number" ? rec.count : logs.length,
		logs,
	};
}

export async function fetchEmergencyBiohazardLogsApi(
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>[]> {
	const res = await fetch("/api/registers/emergency-biohazard", {
		method: "GET",
		headers: buildSanpinReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось загрузить журнал аварийных ситуаций",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (!Array.isArray(unwrapped)) {
		throw new HttpResponseError(
			"Не удалось разобрать журнал аварийных ситуаций",
			res.status,
		);
	}
	return unwrapped.filter((item): item is Record<string, unknown> => isPlainRecord(item));
}

export async function createEmergencyBiohazardLogApi(
	payload: SanpinBiohazardIncidentPayload,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/registers/emergency-biohazard", {
		method: "POST",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сохранить запись аварийной ситуации",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function fetchSanpinRegulatoryExportApi(
	options?: SanpinRequestOptions,
): Promise<SanpinRegulatoryExportReport> {
	const res = await fetch("/api/registers/regulatory-export", {
		method: "GET",
		headers: buildSanpinReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось сформировать выгрузку санитарных журналов",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const rec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!rec || !isPlainRecord(rec.summary)) {
		throw new HttpResponseError(
			"Не удалось разобрать выгрузку санитарных журналов",
			res.status,
		);
	}
	const summaryRec = rec.summary;
	return {
		success: rec.success !== false,
		date: typeof rec.date === "string" ? rec.date : "",
		presumedSterile: rec.presumedSterile === true,
		regulatoryStandard: typeof rec.regulatoryStandard === "string" ? rec.regulatoryStandard : "",
		messageRu: typeof rec.messageRu === "string" ? rec.messageRu : "",
		summary: {
			totalSterilizationCycles:
				typeof summaryRec.totalSterilizationCycles === "number" ? summaryRec.totalSterilizationCycles : 0,
			totalPsoBatches:
				typeof summaryRec.totalPsoBatches === "number" ? summaryRec.totalPsoBatches : 0,
			allPassed: summaryRec.allPassed === true,
			complianceStatusRu:
				typeof summaryRec.complianceStatusRu === "string" ? summaryRec.complianceStatusRu : "",
		},
		forms: isPlainRecord(rec.forms) ? rec.forms : {},
	};
}

export async function fetchSanpinShiftSummaryApi(
	date?: string,
	options?: SanpinRequestOptions,
): Promise<SanpinRegisterShiftSummary> {
	const qs = date?.trim() ? `?date=${encodeURIComponent(date.trim())}` : "";
	const res = await fetch(`/api/registers/sanpin${qs}`, {
		method: "GET",
		headers: buildSanpinReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось загрузить сводку санитарных журналов за смену",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const rec = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!rec || !isPlainRecord(rec.registers)) {
		throw new HttpResponseError(
			"Не удалось разобрать сводку санитарных журналов за смену",
			res.status,
		);
	}
	const regs = rec.registers;
	const pso = isPlainRecord(regs.pso) ? regs.pso : {};
	const steril = isPlainRecord(regs.sterilization) ? regs.sterilization : {};
	const waste = isPlainRecord(regs.medicalWaste) ? regs.medicalWaste : {};
	const micro = isPlainRecord(regs.microclimate) ? regs.microclimate : {};
	const bact = isPlainRecord(regs.bactericidal) ? regs.bactericidal : {};
	const toRecordArray = (val: unknown): Record<string, unknown>[] =>
		Array.isArray(val) ? val.filter((item): item is Record<string, unknown> => isPlainRecord(item)) : [];

	return {
		success: rec.success !== false,
		date: typeof rec.date === "string" ? rec.date : "",
		allPassed: rec.allPassed === true,
		complianceStatusRu: typeof rec.complianceStatusRu === "string" ? rec.complianceStatusRu : "",
		sterilizationRecords: toRecordArray(rec.sterilizationRecords),
		psoRecords: toRecordArray(rec.psoRecords),
		wasteRecords: toRecordArray(rec.wasteRecords),
		microclimateRecords: toRecordArray(rec.microclimateRecords),
		registers: {
			pso: {
				titleRu: typeof pso.titleRu === "string" ? pso.titleRu : "Контроль предстерилизационной очистки",
				totalSamples: typeof pso.totalSamples === "number" ? pso.totalSamples : 0,
				passedSamples: typeof pso.passedSamples === "number" ? pso.passedSamples : 0,
				isCompliant: pso.isCompliant !== false,
			},
			sterilization: {
				titleRu: typeof steril.titleRu === "string" ? steril.titleRu : "Журнал автоклавирования",
				totalCycles: typeof steril.totalCycles === "number" ? steril.totalCycles : 0,
				passedCycles: typeof steril.passedCycles === "number" ? steril.passedCycles : 0,
				isCompliant: steril.isCompliant !== false,
			},
			medicalWaste: {
				titleRu: typeof waste.titleRu === "string" ? waste.titleRu : "Журнал медицинских отходов",
				recordsCount: typeof waste.recordsCount === "number" ? waste.recordsCount : 0,
				classBWeightKg: typeof waste.classBWeightKg === "number" ? waste.classBWeightKg : 0,
			},
			microclimate: {
				titleRu: typeof micro.titleRu === "string" ? micro.titleRu : "Температура и влажность",
				measurementsCount: typeof micro.measurementsCount === "number" ? micro.measurementsCount : 0,
			},
			bactericidal: {
				titleRu: typeof bact.titleRu === "string" ? bact.titleRu : "Обеззараживание воздуха",
				sessionsCount: typeof bact.sessionsCount === "number" ? bact.sessionsCount : 0,
			},
		},
	};
}

export async function deleteBactericidalEquipmentApi(
	equipmentId: string,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmed = equipmentId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Не указан прибор обеззараживания для удаления", 400);
	}
	const res = await fetch(`/api/registers/bactericidal/equipments/${encodeURIComponent(trimmed)}`, {
		method: "DELETE",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось удалить облучатель из списка оборудования",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function deletePreSterilizationCleaningEntryApi(
	entryId: string,
	options?: SanpinRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmed = entryId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Не указана запись контроля очистки для удаления", 400);
	}
	const res = await fetch(`/api/registers/pso/${encodeURIComponent(trimmed)}`, {
		method: "DELETE",
		headers: buildSanpinMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readSanpinJsonStrict(
		res,
		"Не удалось удалить запись предстерилизационной очистки",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}
