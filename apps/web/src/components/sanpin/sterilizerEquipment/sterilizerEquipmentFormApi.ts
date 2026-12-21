import {
	generateUuidV7,
	type CreateSterilizerEquipmentDto,
	type SterilizerEquipment,
	type UpdateSterilizerEquipmentDto,
} from "@dental/shared";
import { showToast } from "../../GlobalToast.js";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import {
	denteAdminSecretHeaderName,
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders.js";
import { z } from "zod";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "../../../services/emrApi.js";
import type { SterilizerFormData } from "./types.js";

export interface SterilizerApiRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function stripForbiddenAdminSecret(
	headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	if (!headers) return {};
	const clean: Record<string, string> = {};
	for (const [key, val] of Object.entries(headers)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		clean[key] = val;
	}
	return clean;
}

export function getSterilizerReadHeaders(
	extra?: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function getSterilizerAuthHeaders(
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

function isSterilizerEquipmentItem(value: unknown): value is SterilizerEquipment {
	return isPlainRecord(value) && typeof value.id === "string";
}

function extractSterilizerList(raw: unknown): SterilizerEquipment[] {
	const firstLayer = isPlainRecord(raw) && "data" in raw ? raw.data : raw;
	const unwrapped = unwrapApiEnvelope(firstLayer);
	if (Array.isArray(unwrapped)) {
		return unwrapped.filter(isSterilizerEquipmentItem);
	}
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.equipments)) {
		return unwrapped.equipments.filter(isSterilizerEquipmentItem);
	}
	return [];
}

async function readSterilizerJsonStrict(
	res: Response,
	fallbackMessage: string,
): Promise<unknown> {
	const text = await res.text();
	if (!text.trim()) return null;
	try {
		return JSON.parse(text);
	} catch (err: unknown) {
		clientLogger.warn("[sterilizerEquipmentFormApi] Invalid JSON response", err, {
			status: res.status,
		});
		throw new HttpResponseError(
			`${fallbackMessage}: некорректный JSON-ответ сервера`,
			res.status,
		);
	}
}

export async function fetchSterilizerEquipmentsApi(
	options?: SterilizerApiRequestOptions,
): Promise<SterilizerEquipment[]> {
	const res = await fetch("/api/sanpin/sterilization/equipments", {
		method: "GET",
		headers: getSterilizerReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка загрузки оборудования ЦСО");
		throw new HttpResponseError(message, res.status);
	}
	const raw = await readSterilizerJsonStrict(res, "Ошибка загрузки оборудования ЦСО");
	return extractSterilizerList(raw);
}

export async function createSterilizerEquipmentApi(
	payload: CreateSterilizerEquipmentDto | Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<SterilizerEquipment | Record<string, unknown> | null> {
	const res = await fetch("/api/sanpin/sterilization/equipments", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка сохранения аппарата");
		throw new HttpResponseError(message, res.status);
	}
	const raw = await readSterilizerJsonStrict(res, "Ошибка сохранения аппарата");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : null;
}

export async function updateSterilizerEquipmentApi(
	equipmentId: string,
	payload: UpdateSterilizerEquipmentDto | Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<SterilizerEquipment | Record<string, unknown> | null> {
	const res = await fetch(
		`/api/sanpin/sterilization/equipments/${encodeURIComponent(equipmentId)}`,
		{
			method: "PUT",
			headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Ошибка обновления данных аппарата");
		throw new HttpResponseError(message, res.status);
	}
	const raw = await readSterilizerJsonStrict(res, "Ошибка обновления данных аппарата");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : null;
}

export async function deleteSterilizerEquipmentApi(
	equipmentId: string,
	body?: Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<void> {
	const res = await fetch(
		`/api/sanpin/sterilization/equipments/${encodeURIComponent(equipmentId)}`,
		{
			method: "DELETE",
			headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось удалить аппарат");
		throw new HttpResponseError(message, res.status);
	}
}

export async function submitSterilizerData(
	formData: SterilizerFormData,
	editingEquipment: SterilizerEquipment | null | undefined,
	isEditing: boolean,
): Promise<boolean> {
	if (!formData.name.trim()) {
		showToast("Укажите наименование аппарата в клинике", "warning");
		return false;
	}
	if (!formData.brandModel.trim()) {
		showToast("Укажите марку/модель аппарата", "warning");
		return false;
	}
	if (!formData.serialNumber.trim()) {
		showToast("Укажите заводской серийный номер аппарата", "warning");
		return false;
	}
	if (formData.chamberVolumeLiters <= 0) {
		showToast("Объем камеры должен быть больше 0 литров", "warning");
		return false;
	}

	try {
		const payload: CreateSterilizerEquipmentDto | UpdateSterilizerEquipmentDto = {
			name: formData.name.trim(),
			brandModel: formData.brandModel.trim(),
			serialNumber: formData.serialNumber.trim(),
			inventoryNumber: formData.inventoryNumber.trim() || null,
			deviceType: formData.deviceType,
			deviceClass: formData.deviceClass,
			chamberVolumeLiters: Number(formData.chamberVolumeLiters),
			locationRoom: formData.locationRoom.trim(),
			verificationExpiryDate: formData.verificationExpiryDate || null,
			lastMaintenanceDate: formData.lastMaintenanceDate || null,
			nextMaintenanceDate: formData.nextMaintenanceDate || null,
			commissioningDate: formData.commissioningDate || null,
			status: formData.status,
			notes: formData.notes.trim() || null,
		};

		if (isEditing && editingEquipment) {
			await updateSterilizerEquipmentApi(editingEquipment.id, payload);
		} else {
			await createSterilizerEquipmentApi(payload);
		}
		showToast(`Данные аппарата «${formData.name}» сохранены`, "success");
		return true;
	} catch (err: unknown) {
		if (err instanceof HttpResponseError) {
			showToast(err.message || "Ошибка сохранения аппарата", "error");
			return false;
		}
		clientLogger.warn("submitSterilizerData failed", err);
		showToast("Сетевая ошибка сохранения", "error");
		return false;
	}
}

export async function submitSterilizerStatusChange(
	equipmentId: string,
	body: Record<string, unknown>,
	successMsg: string,
): Promise<boolean> {
	try {
		await updateSterilizerEquipmentApi(equipmentId, body);
		showToast(successMsg, "success");
		return true;
	} catch (err: unknown) {
		if (err instanceof HttpResponseError) {
			showToast(err.message || "Ошибка изменения статуса", "error");
			return false;
		}
		clientLogger.warn("submitSterilizerStatusChange failed", err);
		showToast("Сетевая ошибка", "error");
		return false;
	}
}

export const sterilizationDailyTestSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		autoclaveId: z.string().nullable().optional(),
		testType: z.string(),
		cycleTemperatureCelsius: z.union([z.string(), z.number()]).nullable().optional(),
		cyclePressureBar: z.union([z.string(), z.number()]).nullable().optional(),
		vacuumLeakRateMbarPerMin: z.union([z.string(), z.number()]).nullable().optional(),
		colorChangeVerified: z.boolean(),
		testResult: z.string(),
		operatorId: z.string().nullable().optional(),
		operatorName: z.string().nullable().optional(),
		notes: z.string().nullable().optional(),
		timestamp: z.string(),
		createdAt: z.string(),
	})
	.passthrough();

export const sterilizationDailyTestsListSchema = z.array(sterilizationDailyTestSchema);

export type SterilizationDailyTestDto = z.infer<typeof sterilizationDailyTestSchema>;

function fallbackDailyTestsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"ежедневных тестов автоклавов",
		"Ежедневные тесты автоклавов не найдены.",
	);
}

export async function fetchSterilizationDailyTestsApi(
	options?: ReadApiRequestOptions,
): Promise<SterilizationDailyTestDto[]> {
	const res = await fetch("/api/sanpin/sterilization/daily-tests", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		sterilizationDailyTestsListSchema,
		"sterilizerEquipmentFormApi",
		"ежедневных тестов автоклавов",
		fallbackDailyTestsError,
	);
}

export const temperatureHumidityEquipmentSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		equipmentType: z.string(),
		name: z.string(),
		location: z.string(),
		meterDeviceName: z.string(),
		meterSerialNumber: z.string().nullable().optional(),
		verificationExpiryDate: z.string().nullable().optional(),
		targetTempMinCelsius: z.number(),
		targetTempMaxCelsius: z.number(),
		targetHumidityMinPercent: z.number().nullable().optional(),
		targetHumidityMaxPercent: z.number().nullable().optional(),
		isActive: z.boolean(),
	})
	.passthrough();

export const temperatureHumidityEquipmentsListSchema = z.array(
	temperatureHumidityEquipmentSchema,
);

export type TemperatureHumidityEquipmentDto = z.infer<
	typeof temperatureHumidityEquipmentSchema
>;

function fallbackTempEquipmentsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списка приборов контроля температуры и влажности",
		"Приборы контроля температуры и влажности не найдены.",
	);
}

export async function fetchTemperatureHumidityEquipmentsApi(
	options?: ReadApiRequestOptions,
): Promise<TemperatureHumidityEquipmentDto[]> {
	const res = await fetch("/api/registers/temperature-humidity/equipments", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		temperatureHumidityEquipmentsListSchema,
		"sterilizerEquipmentFormApi",
		"списка приборов контроля температуры и влажности",
		fallbackTempEquipmentsError,
	);
}

const sanpinSimpleMutationSchema = z.record(z.string(), z.unknown());

export async function createSterilizationDailyTestApi(
	payload: Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/daily-tests", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sanpinSimpleMutationSchema,
		"sterilizerEquipmentFormApi",
		"записи ежедневного теста автоклава",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"записи ежедневного теста автоклава",
				"Автоклав не найден.",
			),
	);
}

export async function generateSterilizationBarcodeApi(
	payload: { readonly cycleId: string | number; readonly trayCode: string; readonly packagingType?: string | undefined },
	options?: SterilizerApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/generate-barcode", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sanpinSimpleMutationSchema,
		"sterilizerEquipmentFormApi",
		"формирования штрихкода упаковки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"формирования штрихкода упаковки",
				"Цикл стерилизации не найден.",
			),
	);
}

export async function scanSterilizationBarcodeApi(
	payload: Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/scan", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sanpinSimpleMutationSchema,
		"sterilizerEquipmentFormApi",
		"регистрации скана упаковки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"регистрации скана упаковки",
				"Упаковка не найдена.",
			),
	);
}

export async function linkSterilizationToVisitApi(
	payload: { readonly visitId: string; readonly barcode?: string | null | undefined; readonly isEmergencyAdmission?: boolean | undefined },
	options?: SterilizerApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/link", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sanpinSimpleMutationSchema,
		"sterilizerEquipmentFormApi",
		"привязки стерильного лотка к приёму",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"привязки стерильного лотка к приёму",
				"Приём или лоток не найдены.",
			),
	);
}

export async function unsealSterilizationPackageApi(
	payload: Record<string, unknown>,
	options?: SterilizerApiRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/sanpin/sterilization/unseal", {
		method: "POST",
		headers: getSterilizerAuthHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		sanpinSimpleMutationSchema,
		"sterilizerEquipmentFormApi",
		"вскрытия стерильной упаковки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"вскрытия стерильной упаковки",
				"Упаковка не найдена.",
			),
	);
}
