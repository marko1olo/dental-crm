import { showToast } from "../../../components/GlobalToast";
import { getErrorStatus, isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
} from "../../../lib/safeLocalStorage";
import { normalizedLocalOrganizationId } from "../../AuthOnboardingHelpers";
import { isDentalSpecialty } from "../../clinicProfileUtils";
import {
	localSavedAtFresh,
	organizationScopedLocalStorageKey,
} from "../../localStorageHelpers";
import { logger } from "../../logger";
import {
	openSpeechChunkDb,
	savePendingVisitSavesToLocalStorage,
	speechChunkIndexedDbAvailable,
} from "../../../helpers/speechHelpers";
import { sensitiveLocalDraftRetentionMs } from "../documentDraftHelpers";
import {
	pendingVisitSaveQueueKey,
	pendingVisitSaveStoreName,
} from "./constants";
import {
	createLocalQueueId,
	localQueueOrganizationMatches,
} from "./normalizers";
import { isNullableString } from "../../typeGuards";
import { isVisitNoteDraft } from "./visitDraftGuards";
import type { PendingVisitSave } from "./types";

export function pendingVisitSaveQueueLocalKey(
	organizationId: string | null | undefined = null,
): string {
	return organizationScopedLocalStorageKey(
		pendingVisitSaveQueueKey,
		organizationId,
	);
}

export function parsePendingVisitSaveQueue(
	raw: string | null,
	activeOrganizationId: string | null | undefined,
	legacyOrganizationFallback: string | null | undefined = null,
): PendingVisitSave[] {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((item): PendingVisitSave[] => {
			const normalized = normalizePendingVisitSave(
				item,
				activeOrganizationId,
				legacyOrganizationFallback,
			);
			return normalized ? [normalized] : [];
		});
	} catch (err: unknown) {
		logger.warn(
			"[pendingQueue] Не удалось разобрать JSON локальной очереди визитов",
			err,
		);
		return [];
	}
}

export function normalizePendingVisitSave(
	value: unknown,
	activeOrganizationId: string | null | undefined,
	legacyOrganizationFallback: string | null | undefined = null,
): PendingVisitSave | null {
	if (!isPlainRecord(value)) return null;
	const id = value.id;
	const visitId = value.visitId;
	const queuedAt = value.queuedAt;
	const draft = value.draft;
	const doctorSummary = value.doctorSummary;
	const transcript = value.transcript;
	const selectedSpecialty = value.selectedSpecialty;
	const organizationId =
		normalizedLocalOrganizationId(
			typeof value.organizationId === "string" ? value.organizationId : null,
		) ?? normalizedLocalOrganizationId(legacyOrganizationFallback);
	if (
		value.version !== 1 ||
		typeof id !== "string" ||
		!localQueueOrganizationMatches(organizationId, activeOrganizationId) ||
		typeof visitId !== "string" ||
		typeof queuedAt !== "string" ||
		!localSavedAtFresh(queuedAt, sensitiveLocalDraftRetentionMs) ||
		!isVisitNoteDraft(draft) ||
		!isNullableString(doctorSummary) ||
		typeof transcript !== "string" ||
		!isDentalSpecialty(selectedSpecialty)
	) {
		return null;
	}
	const normalizedBaseRevision =
		typeof value.baseRevision === "number" &&
		Number.isInteger(value.baseRevision)
			? value.baseRevision
			: null;
	return {
		version: 1,
		id,
		organizationId,
		visitId,
		clientMutationId:
			typeof value.clientMutationId === "string"
				? value.clientMutationId
				: id,
		baseRevision: normalizedBaseRevision,
		queuedAt,
		draft,
		doctorSummary,
		transcript,
		selectedSpecialty,
	};
}

export function sortPendingVisitSaves(
	queue: PendingVisitSave[],
): PendingVisitSave[] {
	return queue
		.slice()
		.sort((left, right) => left.queuedAt.localeCompare(right.queuedAt));
}

export function loadPendingVisitSavesFromLocalStorage(
	organizationId: string | null | undefined = null,
): PendingVisitSave[] {
	if (typeof window === "undefined") return [];
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	const localKey = pendingVisitSaveQueueLocalKey(normalizedOrganizationId);
	const scopedRaw = safeLocalStorageGetItem(localKey);
	const legacyRaw = normalizedOrganizationId
		? safeLocalStorageGetItem(pendingVisitSaveQueueKey)
		: null;
	const byId = new Map<string, PendingVisitSave>();
	for (const item of parsePendingVisitSaveQueue(
		scopedRaw,
		normalizedOrganizationId,
	)) {
		byId.set(item.id, item);
	}
	for (const item of parsePendingVisitSaveQueue(
		legacyRaw,
		normalizedOrganizationId,
		normalizedOrganizationId,
	)) {
		byId.set(item.id, item);
	}
	const queue = sortPendingVisitSaves(Array.from(byId.values()));
	if (normalizedOrganizationId && legacyRaw) {
		savePendingVisitSavesToLocalStorage(queue, normalizedOrganizationId);
		safeLocalStorageRemoveItem(pendingVisitSaveQueueKey);
	}
	return queue;
}

export function pendingVisitSaveIndexedDbAvailable(): boolean {
	return speechChunkIndexedDbAvailable();
}

export async function readPendingVisitSavesFromIndexedDb(
	organizationId: string | null | undefined = null,
): Promise<PendingVisitSave[]> {
	const db = await openSpeechChunkDb();
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	const values = await new Promise<unknown[]>((resolve, reject) => {
		const transaction = db.transaction(pendingVisitSaveStoreName, "readonly");
		const request = transaction.objectStore(pendingVisitSaveStoreName).getAll();
		request.onsuccess = () =>
			resolve(Array.isArray(request.result) ? request.result : []);
		request.onerror = () =>
			reject(request.error ?? new Error("Local visit queue read failed"));
		transaction.onerror = () =>
			reject(
				transaction.error ?? new Error("Local visit queue transaction failed"),
			);
	});
	const queue: PendingVisitSave[] = [];
	const staleIds: string[] = [];
	for (const value of values) {
		const record = isPlainRecord(value) ? value : {};
		const candidateId = typeof record.id === "string" ? record.id : null;
		const candidateOrgId =
			typeof record.organizationId === "string"
				? record.organizationId
				: null;
		const candidateQueuedAt =
			typeof record.queuedAt === "string" ? record.queuedAt : null;
		const normalized = normalizePendingVisitSave(
			value,
			normalizedOrganizationId,
			normalizedOrganizationId,
		);
		if (normalized) {
			queue.push(normalized);
		} else if (candidateId !== null) {
			const itemOrganizationId =
				normalizedLocalOrganizationId(candidateOrgId) ??
				normalizedOrganizationId;
			const stale =
				candidateQueuedAt !== null &&
				!localSavedAtFresh(candidateQueuedAt, sensitiveLocalDraftRetentionMs);
			const malformedActiveRecord = localQueueOrganizationMatches(
				itemOrganizationId,
				normalizedOrganizationId,
			);
			if (stale || malformedActiveRecord) {
				staleIds.push(candidateId);
			}
		}
	}
	if (staleIds.length) {
		await Promise.allSettled(
			staleIds.map((id) => deletePendingVisitSaveFromIndexedDb(id)),
		);
	}
	return sortPendingVisitSaves(queue);
}

export async function savePendingVisitSavesToIndexedDb(
	queue: PendingVisitSave[],
	organizationId: string | null | undefined = null,
): Promise<void> {
	const db = await openSpeechChunkDb();
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	const scopedQueue = sortPendingVisitSaves(
		queue
			.map((item) => ({
				...item,
				organizationId:
					normalizedLocalOrganizationId(item.organizationId) ??
					normalizedOrganizationId,
			}))
			.filter(
				(item) =>
					localQueueOrganizationMatches(
						item.organizationId,
						normalizedOrganizationId,
					) && localSavedAtFresh(item.queuedAt, sensitiveLocalDraftRetentionMs),
			),
	);
	await new Promise<void>((resolve, reject) => {
		const transaction = db.transaction(pendingVisitSaveStoreName, "readwrite");
		const store = transaction.objectStore(pendingVisitSaveStoreName);
		const request = store.getAll();
		request.onsuccess = () => {
			const existing = Array.isArray(request.result) ? request.result : [];
			for (const value of existing) {
				const record = isPlainRecord(value) ? value : {};
				const candidateId = typeof record.id === "string" ? record.id : null;
				const candidateOrgId =
					typeof record.organizationId === "string"
						? record.organizationId
						: null;
				const candidateQueuedAt =
					typeof record.queuedAt === "string" ? record.queuedAt : null;
				const itemOrganizationId =
					normalizedLocalOrganizationId(candidateOrgId) ??
					normalizedOrganizationId;
				const stale =
					candidateQueuedAt !== null &&
					!localSavedAtFresh(
						candidateQueuedAt,
						sensitiveLocalDraftRetentionMs,
					);
				if (
					candidateId !== null &&
					(localQueueOrganizationMatches(
						itemOrganizationId,
						normalizedOrganizationId,
					) ||
						stale)
				) {
					store.delete(candidateId);
				}
			}
			for (const item of scopedQueue) {
				store.put(item);
			}
		};
		request.onerror = () =>
			reject(request.error ?? new Error("Local visit queue read failed"));
		transaction.oncomplete = () => resolve();
		transaction.onerror = () =>
			reject(transaction.error ?? new Error("Local visit queue save failed"));
		transaction.onabort = () =>
			reject(transaction.error ?? new Error("Local visit queue save aborted"));
	});
}

export async function deletePendingVisitSaveFromIndexedDb(
	id: string,
): Promise<void> {
	const db = await openSpeechChunkDb();
	await new Promise<void>((resolve, reject) => {
		const transaction = db.transaction(pendingVisitSaveStoreName, "readwrite");
		transaction.objectStore(pendingVisitSaveStoreName).delete(id);
		transaction.oncomplete = () => resolve();
		transaction.onerror = () =>
			reject(transaction.error ?? new Error("Local visit queue delete failed"));
		transaction.onabort = () =>
			reject(
				transaction.error ?? new Error("Local visit queue delete aborted"),
			);
	});
}

export async function migratePendingVisitSavesFromLocalStorage(
	organizationId: string | null | undefined = null,
): Promise<void> {
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	const legacyQueue = loadPendingVisitSavesFromLocalStorage(
		normalizedOrganizationId,
	);
	if (!legacyQueue.length || !pendingVisitSaveIndexedDbAvailable()) return;
	const existing = await readPendingVisitSavesFromIndexedDb(
		normalizedOrganizationId,
	).catch((err: unknown) => {
		logger.error("[Dente] read visit saves error:", err);
		showToast(
			actionFailureToast(
				"Ошибка чтения очереди приёмов",
				getErrorStatus(err),
			),
			"error",
		);
		return [];
	});
	const byId = new Map<string, PendingVisitSave>();
	for (const item of [...existing, ...legacyQueue]) {
		byId.set(item.id, item);
	}
	await savePendingVisitSavesToIndexedDb(
		sortPendingVisitSaves(Array.from(byId.values())),
		normalizedOrganizationId,
	);
	safeLocalStorageRemoveItem(
		pendingVisitSaveQueueLocalKey(normalizedOrganizationId),
	);
	if (normalizedOrganizationId)
		safeLocalStorageRemoveItem(pendingVisitSaveQueueKey);
}

export async function loadPendingVisitSaves(
	organizationId: string | null | undefined = null,
): Promise<PendingVisitSave[]> {
	if (!pendingVisitSaveIndexedDbAvailable())
		return loadPendingVisitSavesFromLocalStorage(organizationId);
	try {
		await migratePendingVisitSavesFromLocalStorage(organizationId);
		return await readPendingVisitSavesFromIndexedDb(organizationId);
	} catch (err: unknown) {
		logger.warn(
			"[pendingQueue] Сбой чтения очереди визитов из основного хранилища, переход на резервное хранилище браузера",
			err,
		);
		return loadPendingVisitSavesFromLocalStorage(organizationId);
	}
}

export async function savePendingVisitSaves(
	queue: PendingVisitSave[],
	organizationId: string | null | undefined = null,
): Promise<void> {
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	if (pendingVisitSaveIndexedDbAvailable()) {
		try {
			await savePendingVisitSavesToIndexedDb(queue, normalizedOrganizationId);
			safeLocalStorageRemoveItem(
				pendingVisitSaveQueueLocalKey(normalizedOrganizationId),
			);
			if (normalizedOrganizationId)
				safeLocalStorageRemoveItem(pendingVisitSaveQueueKey);
			return;
		} catch (err: unknown) {
			// Keep accepted visits retryable on restricted browsers.
			logger.warn(
				"[pendingQueue] Не удалось сохранить очередь визитов в основное хранилище, пишем в резервное хранилище браузера",
				err,
			);
		}
	}
	savePendingVisitSavesToLocalStorage(queue, normalizedOrganizationId);
}

export async function queuePendingVisitSave(
	save: Omit<
		PendingVisitSave,
		"version" | "id" | "queuedAt" | "organizationId"
	>,
	organizationId: string | null | undefined = null,
): Promise<PendingVisitSave> {
	const normalizedOrganizationId =
		normalizedLocalOrganizationId(organizationId);
	const queued: PendingVisitSave = {
		...save,
		version: 1,
		id: createLocalQueueId(),
		organizationId: normalizedOrganizationId,
		queuedAt: new Date().toISOString(),
	};
	const existing = await loadPendingVisitSaves(normalizedOrganizationId);
	const withoutSameVisit = existing.filter(
		(item) => item.visitId !== queued.visitId,
	);
	await savePendingVisitSaves(
		[...withoutSameVisit, queued],
		normalizedOrganizationId,
	);
	return queued;
}

export function latestPendingVisitSaveAt(
	queue: PendingVisitSave[],
): string | null {
	const latest = queue[queue.length - 1];
	return latest?.queuedAt ?? null;
}
