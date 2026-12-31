import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { ClinicalTask } from "../clinicalTasksTypes";

const LOCAL_STORAGE_KEY_PREFIX = "dente_clinical_local_tasks_";

function isStoredClinicalTask(value: unknown): value is ClinicalTask {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.patientId === "string" &&
		typeof value.title === "string" &&
		(value.status === "pending" ||
			value.status === "in_progress" ||
			value.status === "completed" ||
			value.status === "cancelled")
	);
}

export function getLocalTasks(patientId: string): ClinicalTask[] {
	try {
		const raw = safeLocalStorageGetItem(`${LOCAL_STORAGE_KEY_PREFIX}${patientId}`);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter(isStoredClinicalTask) : [];
	} catch (err: unknown) {
		clientLogger.warn("[clinicalTaskStorage] Failed to parse local tasks", err);
		return [];
	}
}

export function saveLocalTask(patientId: string, task: ClinicalTask): void {
	try {
		const current = getLocalTasks(patientId);
		const updated = [task, ...current.filter((t) => t.id !== task.id)];
		safeLocalStorageSetItem(
			`${LOCAL_STORAGE_KEY_PREFIX}${patientId}`,
			JSON.stringify(updated.slice(0, 50)),
		);
	} catch (err: unknown) {
		clientLogger.warn("[clinicalTaskStorage] Failed to save local task", err);
	}
}

export function updateLocalTaskStatus(
	patientId: string,
	taskId: string,
	status: ClinicalTask["status"],
): void {
	try {
		const current = getLocalTasks(patientId);
		const updated = current.map((t) =>
			t.id === taskId ? { ...t, status } : t,
		);
		safeLocalStorageSetItem(
			`${LOCAL_STORAGE_KEY_PREFIX}${patientId}`,
			JSON.stringify(updated),
		);
	} catch (err: unknown) {
		clientLogger.warn("[clinicalTaskStorage] Failed to update local task status", err);
	}
}

export function removeLocalTask(patientId: string, taskId: string): void {
	try {
		const current = getLocalTasks(patientId);
		const filtered = current.filter((t) => t.id !== taskId);
		if (filtered.length === current.length) return;
		safeLocalStorageSetItem(
			`${LOCAL_STORAGE_KEY_PREFIX}${patientId}`,
			JSON.stringify(filtered),
		);
	} catch (err: unknown) {
		clientLogger.warn("[clinicalTaskStorage] Failed to remove local task", err);
	}
}
