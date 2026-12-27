/**
 * DENTE CRM — Client-Side Conflict Resolution & Clinical Audit Trail Engine
 *
 * Provides:
 * 1. Field-Level Last-Write-Wins (LWW) resolution with Vector Clocks
 * 2. Multi-domain clinical CRDT merges (Visit diaries, Odontogram surfaces, Appointments, Services)
 * 3. Persistent Clinical Conflict Audit Log inside unified `dente_clinic_outbox_v1` local store (chunked, HDD-safe)
 */

import {
	type ConflictResolutionStrategy,
	type FieldConflictDetail,
	type MutationVector,
	type SyncMutationEntityKind,
	type VectorClock,
	mergeFieldLevelCrdt,
	mergeOdontogramTeethCrdt,
	resolveCashOperationCrdt,
	resolveForm043DiaryCrdt,
	resolveScheduleAppointmentCrdt,
} from "@dental/shared";
import { logger } from "../../utils/logger";
import {
	CLINICAL_CACHE_STORE_NAME,
	LOCAL_STORAGE_CLINICAL_CACHE_PREFIX,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	resolveActiveOfflineOrgScope,
} from "../offline/storage/constants";
import {
	cancelBatchedStorePut,
	flushBatchedStoreWrites,
	queueBatchedStorePut,
	yieldToMainThread,
} from "../offline/storage/idbBatchBuffer";
import {
	isIndexedDbAvailable,
	withIdbTransactionRetry,
} from "../offline/storage/idbDatabase";
import {
	getFromLocalStorageSafe,
	removeFromLocalStorageSafe,
	saveToLocalStorageSafe,
} from "../offline/storage/idbLocalStorageFallback";
import type { PatientClinicalCacheRecord } from "../offline/storage/types";
import type { ConflictAuditRecord } from "./types";

const conflictAuditTrail: ConflictAuditRecord[] = [];
const MAX_AUDIT_TRAIL_SIZE = 1000;
const CONFLICT_AUDIT_ENTITY_KIND = "conflict_audit_trail";
const CONFLICT_AUDIT_META_KEY = "conflict_audit_trail:meta";
const CONFLICT_AUDIT_CHUNK_PREFIX = "conflict_audit_trail:chunk:";
const CONFLICT_AUDIT_CHUNK_SIZE = 50;
let conflictIdSeq = 0;

interface ConflictAuditMeta {
	readonly totalChunks: number;
	readonly totalCount: number;
	readonly updatedAtIso: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isConflictResolutionStrategy(value: unknown): value is ConflictResolutionStrategy {
	return (
		value === "lww" ||
		value === "crdt" ||
		value === "field_merge" ||
		value === "somatic_safety_union" ||
		value === "server_wins" ||
		value === "client_wins" ||
		value === "manual"
	);
}

function isSyncEntityKindValue(value: unknown): value is SyncMutationEntityKind {
	return (
		value === "patient" ||
		value === "visit" ||
		value === "visit_diary" ||
		value === "payment" ||
		value === "patient_invoice" ||
		value === "appointment" ||
		value === "treatment_item" ||
		value === "clinical_task" ||
		value === "odontogram_state" ||
		value === "patient_administrative_profile"
	);
}

function parseConflictAuditRecord(raw: unknown): ConflictAuditRecord | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.conflictId !== "string" ||
		!isSyncEntityKindValue(raw.entityKind) ||
		typeof raw.entityId !== "string" ||
		typeof raw.mutationId !== "string" ||
		typeof raw.field !== "string" ||
		!isConflictResolutionStrategy(raw.strategy) ||
		(raw.winner !== "client" && raw.winner !== "server" && raw.winner !== "merged") ||
		typeof raw.resolvedAtIso !== "string" ||
		typeof raw.reason !== "string"
	) {
		return null;
	}
	const rawOrgId =
		typeof raw.organizationId === "string" && raw.organizationId.trim().length > 0
			? raw.organizationId.trim()
			: undefined;
	return {
		conflictId: raw.conflictId,
		entityKind: raw.entityKind,
		entityId: raw.entityId,
		mutationId: raw.mutationId,
		...(rawOrgId !== undefined ? { organizationId: rawOrgId } : {}),
		field: raw.field,
		clientValue: raw.clientValue,
		serverValue: raw.serverValue,
		resolvedValue: raw.resolvedValue,
		strategy: raw.strategy,
		winner: raw.winner,
		resolvedAtIso: raw.resolvedAtIso,
		reason: raw.reason,
	};
}

function buildAuditChunks(records: readonly ConflictAuditRecord[]): {
	chunks: ConflictAuditRecord[][];
	meta: ConflictAuditMeta;
} {
	const chunks: ConflictAuditRecord[][] = [];
	for (let i = 0; i < records.length; i += CONFLICT_AUDIT_CHUNK_SIZE) {
		chunks.push(records.slice(i, i + CONFLICT_AUDIT_CHUNK_SIZE));
	}
	return {
		chunks,
		meta: {
			totalChunks: chunks.length,
			totalCount: records.length,
			updatedAtIso: new Date().toISOString(),
		},
	};
}

function queuePersistConflictAuditChunks(recordsSnapshot: readonly ConflictAuditRecord[]): void {
	const { chunks, meta } = buildAuditChunks(recordsSnapshot);
	const nowMs = Date.now();
	const nowIso = new Date(nowMs).toISOString();

	const metaRecord: PatientClinicalCacheRecord<ConflictAuditMeta> = {
		cacheKey: CONFLICT_AUDIT_META_KEY,
		entityKind: CONFLICT_AUDIT_ENTITY_KIND,
		entityId: "meta",
		data: meta,
		cachedAtMs: nowMs,
		cachedAtIso: nowIso,
	};
	queueBatchedStorePut({
		storeName: CLINICAL_CACHE_STORE_NAME,
		key: CONFLICT_AUDIT_META_KEY,
		record: metaRecord,
		localStorageKey: `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${CONFLICT_AUDIT_META_KEY}`,
		serializedValue: JSON.stringify(metaRecord),
	});

	for (let idx = 0; idx < chunks.length; idx++) {
		const chunkKey = `${CONFLICT_AUDIT_CHUNK_PREFIX}${idx}`;
		const chunkRecord: PatientClinicalCacheRecord<ConflictAuditRecord[]> = {
			cacheKey: chunkKey,
			entityKind: CONFLICT_AUDIT_ENTITY_KIND,
			entityId: `chunk_${idx}`,
			data: chunks[idx] ?? [],
			cachedAtMs: nowMs,
			cachedAtIso: nowIso,
		};
		queueBatchedStorePut({
			storeName: CLINICAL_CACHE_STORE_NAME,
			key: chunkKey,
			record: chunkRecord,
			localStorageKey: `${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${chunkKey}`,
			serializedValue: JSON.stringify(chunkRecord),
		});
	}

	const maxChunks = Math.ceil(MAX_AUDIT_TRAIL_SIZE / CONFLICT_AUDIT_CHUNK_SIZE);
	for (let staleIdx = chunks.length; staleIdx < maxChunks; staleIdx++) {
		const staleKey = `${CONFLICT_AUDIT_CHUNK_PREFIX}${staleIdx}`;
		cancelBatchedStorePut(CLINICAL_CACHE_STORE_NAME, staleKey);
		removeFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${staleKey}`);
	}
}

export async function flushConflictAuditTrailPersistence(): Promise<void> {
	const snapshot = [...conflictAuditTrail];
	queuePersistConflictAuditChunks(snapshot);
	await flushBatchedStoreWrites();

	if (!isIndexedDbAvailable()) {
		return;
	}

	const { chunks, meta } = buildAuditChunks(snapshot);
	const nowMs = Date.now();
	const nowIso = new Date(nowMs).toISOString();

	try {
		await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
				return;
			}
			await new Promise<void>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const metaRecord: PatientClinicalCacheRecord<ConflictAuditMeta> = {
					cacheKey: CONFLICT_AUDIT_META_KEY,
					entityKind: CONFLICT_AUDIT_ENTITY_KIND,
					entityId: "meta",
					data: meta,
					cachedAtMs: nowMs,
					cachedAtIso: nowIso,
				};
				store.put(metaRecord);
				for (let idx = 0; idx < chunks.length; idx++) {
					const chunkKey = `${CONFLICT_AUDIT_CHUNK_PREFIX}${idx}`;
					const chunkRecord: PatientClinicalCacheRecord<ConflictAuditRecord[]> = {
						cacheKey: chunkKey,
						entityKind: CONFLICT_AUDIT_ENTITY_KIND,
						entityId: `chunk_${idx}`,
						data: chunks[idx] ?? [],
						cachedAtMs: nowMs,
						cachedAtIso: nowIso,
					};
					store.put(chunkRecord);
				}
				const maxChunks = Math.ceil(MAX_AUDIT_TRAIL_SIZE / CONFLICT_AUDIT_CHUNK_SIZE);
				for (let staleIdx = chunks.length; staleIdx < maxChunks; staleIdx++) {
					store.delete(`${CONFLICT_AUDIT_CHUNK_PREFIX}${staleIdx}`);
				}
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error ?? new Error("Failed to flush conflict audit chunks to IDB"));
				tx.onabort = () => reject(tx.error ?? new Error("Conflict audit IDB flush transaction aborted"));
			});
		});
	} catch (err: unknown) {
		logger.warn("[conflictResolver] Failed to flush conflictAuditTrail to IDB outbox, localStorage fallback preserved", err);
	}
}

function readConflictAuditFromLocalStorage(): ConflictAuditRecord[] {
	const rawMeta = getFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${CONFLICT_AUDIT_META_KEY}`);
	if (!rawMeta) return [];
	try {
		const parsedMetaWrap: unknown = JSON.parse(rawMeta);
		const metaPayload = isPlainRecord(parsedMetaWrap) ? parsedMetaWrap.data : null;
		const totalChunks =
			isPlainRecord(metaPayload) && typeof metaPayload.totalChunks === "number"
				? Math.max(0, Math.min(Math.ceil(MAX_AUDIT_TRAIL_SIZE / CONFLICT_AUDIT_CHUNK_SIZE), metaPayload.totalChunks))
				: 0;
		const loaded: ConflictAuditRecord[] = [];
		for (let idx = 0; idx < totalChunks; idx++) {
			const chunkKey = `${CONFLICT_AUDIT_CHUNK_PREFIX}${idx}`;
			const rawChunk = getFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${chunkKey}`);
			if (!rawChunk) continue;
			const parsedChunkWrap: unknown = JSON.parse(rawChunk);
			const chunkArr = isPlainRecord(parsedChunkWrap) && Array.isArray(parsedChunkWrap.data) ? parsedChunkWrap.data : [];
			for (const entry of chunkArr) {
				const rec = parseConflictAuditRecord(entry);
				if (rec) loaded.push(rec);
			}
		}
		return loaded;
	} catch (err: unknown) {
		logger.warn("[conflictResolver] Failed to read conflictAuditTrail from localStorage fallback", err);
		return [];
	}
}

function filterAuditRecords(
	records: readonly ConflictAuditRecord[],
	filter?: {
		entityKind?: SyncMutationEntityKind | undefined;
		entityId?: string | undefined;
		organizationId?: string | undefined;
	},
): ConflictAuditRecord[] {
	if (!filter) return [...records];
	const hasOrgFilter = filter.organizationId !== undefined;
	const requestedOrg =
		typeof filter.organizationId === "string" ? filter.organizationId.trim() : "";
	if (hasOrgFilter && (!requestedOrg || requestedOrg === UNSCOPED_OFFLINE_ORG_SCOPE)) {
		return [];
	}
	return records.filter((r) => {
		if (filter.entityKind && r.entityKind !== filter.entityKind) return false;
		if (filter.entityId && r.entityId !== filter.entityId) return false;
		if (hasOrgFilter) {
			const recOrg = typeof r.organizationId === "string" ? r.organizationId.trim() : "";
			if (!recOrg || recOrg !== requestedOrg) return false;
		}
		return true;
	});
}

function mergeIntoRamAuditTrail(loaded: readonly ConflictAuditRecord[]): void {
	const seen = new Map<string, ConflictAuditRecord>();
	for (const existing of conflictAuditTrail) {
		seen.set(existing.conflictId, existing);
	}
	for (const rec of loaded) {
		if (!seen.has(rec.conflictId)) {
			seen.set(rec.conflictId, rec);
		}
	}
	const sorted = Array.from(seen.values()).sort((a, b) =>
		b.resolvedAtIso.localeCompare(a.resolvedAtIso),
	);
	conflictAuditTrail.length = 0;
	for (const rec of sorted.slice(0, MAX_AUDIT_TRAIL_SIZE)) {
		conflictAuditTrail.push(rec);
	}
}

export async function loadConflictAuditTrailFromIdb(filter?: {
	entityKind?: SyncMutationEntityKind | undefined;
	entityId?: string | undefined;
	organizationId?: string | undefined;
}): Promise<ConflictAuditRecord[]> {
	const loaded: ConflictAuditRecord[] = [];

	if (isIndexedDbAvailable()) {
		try {
			const cacheRecords = await withIdbTransactionRetry(async (db) => {
				if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
					return [] as Array<PatientClinicalCacheRecord<unknown>>;
				}
				return new Promise<Array<PatientClinicalCacheRecord<unknown>>>((resolve, reject) => {
					const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readonly");
					const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
					const req = store.getAll();
					req.onsuccess = () => {
						const rows = Array.isArray(req.result) ? req.result : [];
						const filtered: Array<PatientClinicalCacheRecord<unknown>> = [];
						for (const row of rows) {
							if (
								isPlainRecord(row) &&
								row.entityKind === CONFLICT_AUDIT_ENTITY_KIND &&
								typeof row.cacheKey === "string" &&
								row.cacheKey.startsWith(CONFLICT_AUDIT_CHUNK_PREFIX)
							) {
								filtered.push({
									cacheKey: row.cacheKey,
									entityKind: CONFLICT_AUDIT_ENTITY_KIND,
									entityId: typeof row.entityId === "string" ? row.entityId : "",
									data: row.data,
									cachedAtMs: typeof row.cachedAtMs === "number" ? row.cachedAtMs : 0,
									cachedAtIso: typeof row.cachedAtIso === "string" ? row.cachedAtIso : "",
								});
							}
						}
						resolve(filtered);
					};
					req.onerror = () => reject(req.error ?? new Error("Failed to read conflict audit chunks from IDB"));
				});
			});

			cacheRecords.sort((a, b) => a.cacheKey.localeCompare(b.cacheKey));
			for (let idx = 0; idx < cacheRecords.length; idx++) {
				const rec = cacheRecords[idx];
				if (rec && Array.isArray(rec.data)) {
					for (const item of rec.data) {
						const parsed = parseConflictAuditRecord(item);
						if (parsed) loaded.push(parsed);
					}
				}
				if ((idx + 1) % 4 === 0) {
					await yieldToMainThread();
				}
			}
		} catch (err: unknown) {
			logger.warn("[conflictResolver] Failed to load conflictAuditTrail from IDB outbox, reading localStorage fallback", err);
			loaded.push(...readConflictAuditFromLocalStorage());
		}
	} else {
		loaded.push(...readConflictAuditFromLocalStorage());
	}

	if (loaded.length === 0) {
		loaded.push(...readConflictAuditFromLocalStorage());
	}

	if (loaded.length > 0) {
		mergeIntoRamAuditTrail(loaded);
	}

	return filterAuditRecords(conflictAuditTrail, filter);
}

export function recordConflictAudit(params: {
	entityKind: SyncMutationEntityKind;
	entityId: string;
	mutationId: string;
	organizationId?: string | undefined;
	conflicts: FieldConflictDetail[];
}): ConflictAuditRecord[] {
	const nowIso = new Date().toISOString();
	const explicitOrg =
		typeof params.organizationId === "string" ? params.organizationId.trim() : "";
	const resolvedOrg = explicitOrg || resolveActiveOfflineOrgScope();
	const scopedOrgId =
		resolvedOrg && resolvedOrg !== UNSCOPED_OFFLINE_ORG_SCOPE ? resolvedOrg : undefined;
	const records: ConflictAuditRecord[] = [];

	for (const c of params.conflicts) {
		const rec: ConflictAuditRecord = {
			conflictId: `cfl-${Date.now()}-${++conflictIdSeq}`,
			entityKind: params.entityKind,
			entityId: params.entityId,
			mutationId: params.mutationId,
			...(scopedOrgId !== undefined ? { organizationId: scopedOrgId } : {}),
			field: c.field,
			clientValue: c.clientValue,
			serverValue: c.serverValue,
			resolvedValue: c.resolvedValue,
			strategy: c.strategy,
			winner: c.winner,
			resolvedAtIso: nowIso,
			reason: c.reason,
		};
		records.push(rec);
		conflictAuditTrail.unshift(rec);
	}

	if (conflictAuditTrail.length > MAX_AUDIT_TRAIL_SIZE) {
		conflictAuditTrail.splice(MAX_AUDIT_TRAIL_SIZE);
	}

	if (records.length > 0) {
		queuePersistConflictAuditChunks([...conflictAuditTrail]);
	}

	return records;
}

export function getConflictAuditTrail(filter?: {
	entityKind?: SyncMutationEntityKind | undefined;
	entityId?: string | undefined;
	organizationId?: string | undefined;
}): ConflictAuditRecord[] {
	return filterAuditRecords(conflictAuditTrail, filter);
}

async function clearPersistedConflictAuditTrail(): Promise<void> {
	const maxChunks = Math.ceil(MAX_AUDIT_TRAIL_SIZE / CONFLICT_AUDIT_CHUNK_SIZE);
	cancelBatchedStorePut(CLINICAL_CACHE_STORE_NAME, CONFLICT_AUDIT_META_KEY);
	removeFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${CONFLICT_AUDIT_META_KEY}`);
	for (let idx = 0; idx < maxChunks; idx++) {
		const key = `${CONFLICT_AUDIT_CHUNK_PREFIX}${idx}`;
		cancelBatchedStorePut(CLINICAL_CACHE_STORE_NAME, key);
		removeFromLocalStorageSafe(`${LOCAL_STORAGE_CLINICAL_CACHE_PREFIX}${key}`);
	}

	if (!isIndexedDbAvailable()) {
		return;
	}

	await withIdbTransactionRetry(async (db) => {
		if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) {
			return;
		}
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
			const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
			const req = store.getAll();
			req.onsuccess = () => {
				const rows = Array.isArray(req.result) ? req.result : [];
				for (const row of rows) {
					if (
						isPlainRecord(row) &&
						row.entityKind === CONFLICT_AUDIT_ENTITY_KIND &&
						typeof row.cacheKey === "string"
					) {
						store.delete(row.cacheKey);
					}
				}
			};
			req.onerror = () => reject(req.error ?? new Error("Failed to read conflict audit keys for cleanup"));
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error("Failed to delete conflict audit chunks from IDB"));
			tx.onabort = () => reject(tx.error ?? new Error("Conflict audit IDB cleanup aborted"));
		});
	});
}

export async function clearConflictAuditTrailAsync(): Promise<void> {
	conflictAuditTrail.length = 0;
	try {
		await clearPersistedConflictAuditTrail();
	} catch (err: unknown) {
		logger.warn("[conflictResolver] Failed to clear persisted conflictAuditTrail from IDB outbox", err);
	}
}

export function clearConflictAuditTrail(): void {
	conflictAuditTrail.length = 0;
	void clearPersistedConflictAuditTrail().catch((err: unknown) => {
		logger.warn("[conflictResolver] Async cleanup of persisted conflictAuditTrail failed", err);
	});
}

export interface ResolveEntityConflictOptions<T extends Record<string, unknown> = Record<string, unknown>> {
	entityKind: SyncMutationEntityKind;
	entityId: string;
	serverEntity: T | null;
	clientPatch: Partial<T>;
	clientUpdatedAt: string;
	serverUpdatedAt?: string | null | undefined;
	serverVector?: MutationVector | undefined;
	clientVector?: MutationVector | undefined;
	clientId?: string | undefined;
	authorUserId?: string | undefined;
	organizationId?: string | undefined;
}

export function resolveEntityConflict<T extends Record<string, unknown> = Record<string, unknown>>(
	options: ResolveEntityConflictOptions<T>,
): {
	resolvedEntity: T;
	updatedVector: MutationVector;
	changedFields: string[];
	conflicts: FieldConflictDetail[];
	hasConflicts: boolean;
	strategy: ReturnType<typeof mergeFieldLevelCrdt<T>>["strategy"];
} {
	const serverEntityRecord: Record<string, unknown> | null = options.serverEntity
		? { ...options.serverEntity }
		: null;
	const clientPatchRecord: Record<string, unknown> = { ...options.clientPatch };

	const res = mergeFieldLevelCrdt<T>({
		entityKind: options.entityKind,
		entityId: options.entityId,
		serverEntity: serverEntityRecord,
		serverVector: options.serverVector,
		clientPatch: clientPatchRecord,
		clientVector: options.clientVector,
		clientUpdatedAt: options.clientUpdatedAt,
		serverUpdatedAt: options.serverUpdatedAt,
		clientId: options.clientId,
		authorUserId: options.authorUserId,
	});

	if (res.conflicts.length > 0) {
		recordConflictAudit({
			entityKind: options.entityKind,
			entityId: options.entityId,
			mutationId: `local-${options.entityId}`,
			...(options.organizationId !== undefined
				? { organizationId: options.organizationId }
				: {}),
			conflicts: res.conflicts,
		});
	}

	return {
		resolvedEntity: res.mergedEntity,
		updatedVector: res.updatedVector,
		changedFields: res.changedFields,
		conflicts: res.conflicts,
		hasConflicts: res.hasConflicts,
		strategy: res.strategy,
	};
}

export interface Clinical043DiaryRecord {
	id?: string | undefined;
	patientId?: string | undefined;
	visitId?: string | undefined;
	complaints?: string | null | undefined;
	anamnesis?: string | null | undefined;
	objective?: string | null | undefined;
	diagnosis?: string | null | undefined;
	icd10Code?: string | null | undefined;
	treatment?: string | null | undefined;
	recommendations?: string | null | undefined;
	toothNumbers?: number[] | string[] | null | undefined;
	serviceCodes804n?: string[] | null | undefined;
	updatedAt?: string | null | undefined;
	authorName?: string | null | undefined;
	authorRole?: string | null | undefined;
	deviceId?: string | null | undefined;
	[key: string]: unknown;
}

export interface Clinical043SectionDiff {
	field: string;
	labelRu: string;
	doctorValue: string;
	cloudValue: string;
	isDifferent: boolean;
	recommendedStrategy: "doctor" | "cloud" | "merge" | "identical";
}

export const CLINICAL_043_SECTIONS: Array<{ field: string; labelRu: string }> = [
	{ field: "complaints", labelRu: "Жалобы пациента" },
	{ field: "anamnesis", labelRu: "Анамнез заболевания и жизни" },
	{ field: "objective", labelRu: "Объективный осмотр (полость рта, слизистая)" },
	{ field: "diagnosis", labelRu: "Клинический диагноз" },
	{ field: "icd10Code", labelRu: "Код МКБ-10" },
	{ field: "treatment", labelRu: "Проведенное лечение и протокол манипуляций" },
	{ field: "recommendations", labelRu: "Рекомендации, назначения и уход" },
	{ field: "toothNumbers", labelRu: "Формула зубов" },
	{ field: "serviceCodes804n", labelRu: "Оказанные услуги" },
];

/**
 * Calculates side-by-side differences between doctor's offline diary and cloud/assistant diary.
 */
export function calculate043ClinicalDiff(
	doctorVersion: Clinical043DiaryRecord,
	cloudVersion: Clinical043DiaryRecord,
): Clinical043SectionDiff[] {
	const diffs: Clinical043SectionDiff[] = [];

	for (const section of CLINICAL_043_SECTIONS) {
		const docRaw = doctorVersion[section.field];
		const cloudRaw = cloudVersion[section.field];

		const docStr = Array.isArray(docRaw)
			? docRaw.join(", ")
			: typeof docRaw === "string"
				? docRaw.trim()
				: docRaw !== null && docRaw !== undefined
					? String(docRaw)
					: "";

		const cloudStr = Array.isArray(cloudRaw)
			? cloudRaw.join(", ")
			: typeof cloudRaw === "string"
				? cloudRaw.trim()
				: cloudRaw !== null && cloudRaw !== undefined
					? String(cloudRaw)
					: "";

		const isDifferent = docStr !== cloudStr;

		let recommendedStrategy: "doctor" | "cloud" | "merge" | "identical" = "identical";
		if (isDifferent) {
			if (!docStr && cloudStr) {
				recommendedStrategy = "cloud";
			} else if (docStr && !cloudStr) {
				recommendedStrategy = "doctor";
			} else if (section.field === "diagnosis" || section.field === "icd10Code") {
				recommendedStrategy = "doctor";
			} else {
				recommendedStrategy = "merge";
			}
		}

		diffs.push({
			field: section.field,
			labelRu: section.labelRu,
			doctorValue: docStr,
			cloudValue: cloudStr,
			isDifferent,
			recommendedStrategy,
		});
	}

	return diffs;
}

/**
 * Merges two clinical diary records non-destructively without losing text.
 */
export function mergeClinical043DiariesNonDestructive(
	doctorVersion: Clinical043DiaryRecord,
	cloudVersion: Clinical043DiaryRecord,
	overrides?: Record<string, "doctor" | "cloud" | "merge">,
): Clinical043DiaryRecord {
	const merged: Clinical043DiaryRecord = {
		...cloudVersion,
		...doctorVersion,
	};

	const doctorAuthor = doctorVersion.authorName || "Врач (моя запись)";
	const cloudAuthor = cloudVersion.authorName || "Коллега (на сервере)";

	for (const section of CLINICAL_043_SECTIONS) {
		const field = section.field;
		const choice = overrides?.[field] || "merge";

		const docVal = doctorVersion[field];
		const cloudVal = cloudVersion[field];

		if (choice === "doctor") {
			merged[field] = docVal;
			continue;
		}
		if (choice === "cloud") {
			merged[field] = cloudVal;
			continue;
		}

		if (Array.isArray(docVal) || Array.isArray(cloudVal)) {
			const docArr = Array.isArray(docVal) ? docVal : [];
			const cloudArr = Array.isArray(cloudVal) ? cloudVal : [];
			merged[field] = Array.from(new Set([...docArr, ...cloudArr]));
			continue;
		}

		const docText = typeof docVal === "string" ? docVal.trim() : "";
		const cloudText = typeof cloudVal === "string" ? cloudVal.trim() : "";

		if (!docText && cloudText) {
			merged[field] = cloudText;
		} else if (docText && !cloudText) {
			merged[field] = docText;
		} else if (docText === cloudText) {
			merged[field] = docText;
		} else if (docText && cloudText) {
			if (field === "diagnosis" || field === "icd10Code") {
				merged[field] = `${docText} (Сопутств. с сервера: ${cloudText})`;
			} else {
				merged[field] = `[${doctorAuthor}]: ${docText}\n\n[${cloudAuthor}]: ${cloudText}`;
			}
		} else {
			merged[field] = "";
		}
	}

	merged.updatedAt = new Date().toISOString();
	return merged;
}

const APPOINTMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
	scheduled: "Записан",
	confirmed: "Подтверждён",
	arrived: "Пациент в клинике",
	in_progress: "На приёме",
	completed: "Приём завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
};

function formatRuDateValue(raw: unknown): string {
	if (typeof raw !== "string") return "";
	const trimmed = raw.trim();
	if (!trimmed) return "";
	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}))?/.exec(trimmed);
	if (isoMatch) {
		const datePart = `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
		return isoMatch[4] ? `${datePart} · ${isoMatch[4]}` : datePart;
	}
	return trimmed;
}

function formatAppointmentFieldValue(field: string, value: unknown): string {
	if (value === null || value === undefined) return "";
	if (field === "status" && typeof value === "string") {
		return APPOINTMENT_STATUS_LABELS[value] ?? value;
	}
	if (field === "date" || field === "startsAt" || field === "endsAt") {
		return formatRuDateValue(value);
	}
	if (typeof value === "string") return value.trim();
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return "";
}

export const APPOINTMENT_CONFLICT_SECTIONS: ReadonlyArray<{ readonly field: string; readonly labelRu: string }> = [
	{ field: "patientName", labelRu: "Пациент" },
	{ field: "doctorName", labelRu: "Лечащий врач" },
	{ field: "chairName", labelRu: "Кресло / Кабинет" },
	{ field: "date", labelRu: "Дата визита" },
	{ field: "startTime", labelRu: "Время начала" },
	{ field: "endTime", labelRu: "Время окончания" },
	{ field: "startsAt", labelRu: "Начало приёма" },
	{ field: "serviceTitle", labelRu: "Запланированная процедура" },
	{ field: "status", labelRu: "Статус визита" },
	{ field: "notes", labelRu: "Комментарий к записи" },
];

/**
 * Calculates human-readable section diffs for 409 appointment slot conflicts.
 */
export function calculateAppointmentConflictDiff(
	localSlot: Record<string, unknown>,
	serverSlot: Record<string, unknown>,
): Clinical043SectionDiff[] {
	const diffs: Clinical043SectionDiff[] = [];

	for (const section of APPOINTMENT_CONFLICT_SECTIONS) {
		const docStr = formatAppointmentFieldValue(section.field, localSlot[section.field]);
		const cloudStr = formatAppointmentFieldValue(section.field, serverSlot[section.field]);
		if (!docStr && !cloudStr) continue;

		const isDifferent = docStr !== cloudStr;
		let recommendedStrategy: "doctor" | "cloud" | "merge" | "identical" = "identical";
		if (isDifferent) {
			if (!docStr && cloudStr) {
				recommendedStrategy = "cloud";
			} else if (docStr && !cloudStr) {
				recommendedStrategy = "doctor";
			} else if (section.field === "notes") {
				recommendedStrategy = "merge";
			} else {
				recommendedStrategy = "cloud";
			}
		}

		diffs.push({
			field: section.field,
			labelRu: section.labelRu,
			doctorValue: docStr,
			cloudValue: cloudStr,
			isDifferent,
			recommendedStrategy,
		});
	}

	return diffs;
}

export function mergeAppointmentConflictRecords(
	localSlot: Record<string, unknown>,
	serverSlot: Record<string, unknown>,
	overrides?: Record<string, "doctor" | "cloud" | "merge">,
): Record<string, unknown> {
	const merged: Record<string, unknown> = {
		...serverSlot,
		...localSlot,
	};
	for (const section of APPOINTMENT_CONFLICT_SECTIONS) {
		const field = section.field;
		const choice = overrides?.[field] ?? (field === "notes" ? "merge" : "doctor");
		if (choice === "cloud") {
			merged[field] = serverSlot[field];
			continue;
		}
		if (choice === "doctor") {
			merged[field] = localSlot[field] ?? serverSlot[field];
			continue;
		}
		const localNotes = typeof localSlot[field] === "string" ? localSlot[field].trim() : "";
		const serverNotes = typeof serverSlot[field] === "string" ? serverSlot[field].trim() : "";
		if (localNotes && serverNotes && localNotes !== serverNotes) {
			merged[field] = `[Моя запись]: ${localNotes}\n\n[На сервере]: ${serverNotes}`;
		} else {
			merged[field] = localNotes || serverNotes;
		}
	}
	merged.updatedAt = new Date().toISOString();
	return merged;
}

export {
	mergeOdontogramTeethCrdt,
	resolveCashOperationCrdt,
	resolveForm043DiaryCrdt,
	resolveScheduleAppointmentCrdt,
};
