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
	readJsonPayloadStrict,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { SterilizerFormData } from "./types.js";

export interface SterilizerApiRequestOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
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

export async function fetchSterilizerEquipmentsApi(
	options?: SterilizerApiRequestOptions,
): Promise<SterilizerEquipment[]> {
	const res = await fetch("/api/sanpin/sterilization/equipments", {
		method: "GET",
		headers: getSterilizerReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка загрузки оборудования стерилизации", {
		logModule: "sterilizerEquipmentFormApi",
	});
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
	const raw = await readJsonPayloadStrict(res, "Ошибка сохранения аппарата", {
		logModule: "sterilizerEquipmentFormApi",
	});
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
	const raw = await readJsonPayloadStrict(res, "Ошибка обновления данных аппарата", {
		logModule: "sterilizerEquipmentFormApi",
	});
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
