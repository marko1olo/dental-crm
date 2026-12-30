import { operatorReadableErrorDetail } from "../../../AppHelpers";
import { actionFailureToast } from "../../../lib/panelStateText";
import { jsonObjectOrNull } from "./attachmentTypes";

export interface AttachmentFailureState {
	readonly accessDenied: boolean;
	readonly accessDeniedReason: "archived" | "role" | null;
	readonly status: number | null;
	readonly message: string;
}

const ARCHIVED_PERMISSION = "patients.archived.attachments";
const ARCHIVED_DOWNLOAD_PERMISSION = "patients.archived.attachment.download";

function readServerPermission(rawBody: string): string {
	const json = jsonObjectOrNull(rawBody);
	return typeof json?.permission === "string" ? json.permission.trim() : "";
}

function readServerMessage(rawBody: string): string {
	const json = jsonObjectOrNull(rawBody);
	return typeof json?.message === "string" ? json.message.trim() : "";
}

export function resolveAttachmentListFailure(
	status: number,
	rawBody: string,
): AttachmentFailureState {
	if (status === 403) {
		const permission = readServerPermission(rawBody);
		const isArchived = permission === ARCHIVED_PERMISSION;
		return {
			accessDenied: true,
			accessDeniedReason: isArchived ? "archived" : "role",
			status: 403,
			message: isArchived
				? "Файлы архивной карты закрыты для вашей роли. Чтобы получить нужный документ, обратитесь к врачу или руководителю."
				: "Файлы этой карты закрыты для вашей роли. Чтобы получить нужный документ, обратитесь к врачу, администратору или координатору.",
		};
	}

	const detail = operatorReadableErrorDetail(readServerMessage(rawBody) || null);
	return {
		accessDenied: false,
		accessDeniedReason: null,
		status,
		message:
			detail ??
			(status === 404
				? "Пациент не найден в этой клинике."
				: actionFailureToast("Список вложений не загружен", status)),
	};
}

export function resolveAttachmentUploadFailure(
	status: number,
	rawBody: string,
): AttachmentFailureState {
	if (status === 403) {
		const permission = readServerPermission(rawBody);
		const isArchived = permission === ARCHIVED_PERMISSION;
		return {
			accessDenied: true,
			accessDeniedReason: isArchived ? "archived" : "role",
			status: 403,
			message: isArchived
				? "Добавлять файлы в архивную карту вашей роли нельзя. Передайте документ врачу или руководителю."
				: "Добавлять файлы в эту карту вашей роли нельзя. Передайте документ врачу или администратору.",
		};
	}

	const detail = operatorReadableErrorDetail(readServerMessage(rawBody) || null);
	return {
		accessDenied: false,
		accessDeniedReason: null,
		status,
		message:
			detail ??
			(status === 400
				? "Файл не передан."
				: actionFailureToast("Файл не загружен", status)),
	};
}

export function resolveAttachmentDownloadFailure(
	status: number,
	fallbackMessage: string,
): string {
	if (status === 403) {
		const isArchived = fallbackMessage.includes("архив");
		return isArchived
			? "Скачивать файлы архивной карты вашей роли нельзя. Обратитесь к врачу или руководителю."
			: "Скачивать этот файл вашей роли нельзя. Попросите врача или администратора помочь.";
	}
	return operatorReadableErrorDetail(fallbackMessage || null) ?? actionFailureToast("Файл не скачан", status);
}

/**
 * Prevents repeated GET /api/patients/:id/attachments requests for the same patient
 * after the server explicitly returned 403 (unless the user switched patients or forced a reload).
 */
export function shouldSkipAttachmentLoadOnAccessDenied(input: {
	readonly deniedForPatientId: string | null;
	readonly patientId: string;
	readonly force?: boolean | undefined;
}): boolean {
	if (input.force) return false;
	const normalizedId = input.patientId.trim();
	return Boolean(normalizedId && input.deniedForPatientId === normalizedId);
}

export function isArchivedAttachmentPermission(permission: string): boolean {
	return permission === ARCHIVED_PERMISSION || permission === ARCHIVED_DOWNLOAD_PERMISSION;
}
