/**
 * offlineOutboxFacade.ts — Lean Single-File Outbox Compatibility Layer (SYNC-5).
 *
 * Replaces the fragmented 8-file `crdtEngine/` tree with a minimal HLC-backed coordinator
 * and FDI delegates (`clinical/dentalFormulaFdi.ts`) so existing web tests and components
 * remain 100% intact with zero duplicate CRDT engines.
 */

import {
	ALL_FDI_TEETH,
	DECIDUOUS_TEETH,
	PERMANENT_TEETH,
	isValidFdiToothNumber,
} from "../clinical/dentalFormulaFdi.js";
export { ALL_FDI_TEETH };
import {
	calibrateClockSkew,
	createVectorClock,
	getAdjustedNowIso,
	getAdjustedNowMs,
	getGlobalClockSkew,
	incrementVectorClock,
	mergeFieldLevelCrdt,
} from "./crdt.js";
import {
	type OdontogramToothState,
	mergeOdontogramTeethCrdt,
	resolveForm043DiaryCrdt,
	resolveScheduleAppointmentCrdt,
} from "./crdtDomain.js";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
} from "./hashing.js";
import { HybridLogicalClock } from "./hlc.js";
import type {
	FieldConflictDetail,
	MutationVector,
	SyncMutationAction,
	SyncMutationEntityKind,
	SyncMutationEnvelope,
	SyncPushBatchRequest,
	SyncPushBatchResponse,
	SyncTierMode,
	VectorClock,
} from "./types.js";

export const FDI_ADULT_TEETH: readonly number[] = PERMANENT_TEETH;
export const FDI_PEDIATRIC_TEETH: readonly number[] = DECIDUOUS_TEETH;
export function isFdiToothNumber(num: number): boolean {
	return isValidFdiToothNumber(num);
}

export type CrdtOutboxStatus = "pending" | "in_flight" | "committed" | "failed";

export interface CrdtOutboxQueueItem {
	readonly id: string;
	readonly mutationId: string;
	readonly idempotencyKey: string;
	readonly entityKind: SyncMutationEntityKind;
	readonly entityId: string;
	readonly action: SyncMutationAction;
	readonly payload: unknown;
	readonly payloadHash: string;
	readonly lamportTime: number;
	readonly vectorClock: VectorClock;
	readonly mutationVector?: MutationVector | undefined;
	readonly authorUserId?: string | undefined;
	readonly clientId: string;
	readonly organizationId?: string | undefined;
	status: CrdtOutboxStatus;
	retryCount: number;
	lastError?: string | undefined;
	lockOwner?: string | undefined;
	readonly createdAtIso: string;
	readonly createdAtMs: number;
	updatedAtIso: string;
}

export interface SoapMedicalDiaryRecord extends Record<string, unknown> {
	id: string;
	patientId?: string | undefined;
	complaints?: string | undefined;
	statusLocalis?: string | undefined;
	treatmentProtocol?: string[] | undefined;
	prescriptions?: string[] | undefined;
	diagnosisCode?: string | undefined;
	updatedAt?: string | undefined;
}

export interface CrdtSyncEngineStatus {
	readonly mode: "ONLINE_SYNCED" | "OFFLINE_BUFFERING" | "REPLICATING" | "ERROR";
	readonly isOnline: boolean;
	readonly totalPending: number;
	readonly inFlightCount: number;
	readonly failedCount: number;
	readonly committedCount: number;
	readonly bufferedRecordsCount: {
		appointments: number;
		odontograms: number;
		diaries: number;
		patients: number;
		payments: number;
	};
	readonly oldestPendingTimestampMs: number | null;
	readonly lastSyncTimestampIso: string | null;
	readonly lastSyncError: string | null;
	readonly clockSkewMs: number;
	readonly lamportTime: number;
	readonly activeTier: SyncTierMode;
	readonly survivabilityGrade: "HEALTHY" | "DEGRADED" | "CRITICAL";
	readonly storageDriver: string;
}

export interface CrdtBatchApplyResult {
	readonly processedCount: number;
	readonly appliedCount: number;
	readonly duplicateCount: number;
	readonly mergedCount: number;
	readonly rejectedCount: number;
	readonly conflicts: FieldConflictDetail[];
	readonly errors: string[];
}

export interface CrdtSyncSummary {
	readonly pushedBatch: CrdtBatchApplyResult;
	readonly serverTime?: string | undefined;
	readonly syncedAtIso: string;
	readonly success: boolean;
}

export type CrdtSyncEngineEventType =
	| "status_changed"
	| "mutation_enqueued"
	| "sync_start"
	| "sync_complete"
	| "sync_error"
	| "conflict_resolved";

export type CrdtSyncEngineListener = (event: {
	type: CrdtSyncEngineEventType;
	status?: CrdtSyncEngineStatus | undefined;
	mutation?: CrdtOutboxQueueItem | undefined;
	conflicts?: FieldConflictDetail[] | undefined;
	error?: string | undefined;
}) => void;

export interface CrdtStorageDriver {
	readonly name: string;
	isAvailable(): boolean;
	saveEntity<T>(kind: SyncMutationEntityKind, id: string, data: T, vector?: MutationVector | undefined): Promise<void>;
	loadEntity(kind: SyncMutationEntityKind, id: string): Promise<{ data: unknown; vector?: MutationVector | undefined } | null>;
	listEntities(kind: SyncMutationEntityKind): Promise<Array<{ id: string; data: unknown; vector?: MutationVector | undefined }>>;
	deleteEntity(kind: SyncMutationEntityKind, id: string): Promise<void>;
	enqueueOutbox(item: CrdtOutboxQueueItem): Promise<void>;
	getPendingOutbox(): Promise<CrdtOutboxQueueItem[]>;
	getOutboxItem(id: string): Promise<CrdtOutboxQueueItem | null>;
	updateOutboxStatus(id: string, status: CrdtOutboxStatus, error?: string | undefined, lockOwner?: string | undefined): Promise<void>;
	pruneCommittedOutbox(): Promise<number>;
	saveKv(key: string, value: unknown): Promise<void>;
	loadKv(key: string): Promise<unknown>;
	clear(): Promise<void>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOdontogramToothState(value: unknown): value is OdontogramToothState {
	return (
		isPlainRecord(value) &&
		typeof value.toothNumber === "number" &&
		typeof value.statusCode === "string" &&
		Array.isArray(value.surfaces)
	);
}

export interface CrdtSyncEngineOptions {
	nodeId?: string | undefined;
	organizationId?: string | undefined;
	storageDriver?: CrdtStorageDriver | undefined;
	initialOnline?: boolean | undefined;
	autoSyncIntervalMs?: number | undefined;
}

export class MemoryCrdtStorageDriver implements CrdtStorageDriver {
	public readonly name = "memory";
	private readonly entities = new Map<string, { data: unknown; vector?: MutationVector | undefined }>();
	private readonly outbox = new Map<string, CrdtOutboxQueueItem>();
	private readonly kv = new Map<string, unknown>();

	public isAvailable(): boolean {
		return true;
	}

	public async saveEntity<T>(
		kind: SyncMutationEntityKind,
		id: string,
		data: T,
		vector?: MutationVector | undefined,
	): Promise<void> {
		this.entities.set(`${kind}:${id}`, { data, ...(vector ? { vector } : {}) });
	}

	public async loadEntity(
		kind: SyncMutationEntityKind,
		id: string,
	): Promise<{ data: unknown; vector?: MutationVector | undefined } | null> {
		const found = this.entities.get(`${kind}:${id}`);
		if (!found) return null;
		return { data: found.data, ...(found.vector ? { vector: found.vector } : {}) };
	}

	public async listEntities(
		kind: SyncMutationEntityKind,
	): Promise<Array<{ id: string; data: unknown; vector?: MutationVector | undefined }>> {
		const result: Array<{ id: string; data: unknown; vector?: MutationVector | undefined }> = [];
		const prefix = `${kind}:`;
		for (const [key, val] of this.entities.entries()) {
			if (key.startsWith(prefix)) {
				result.push({
					id: key.slice(prefix.length),
					data: val.data,
					...(val.vector ? { vector: val.vector } : {}),
				});
			}
		}
		return result;
	}

	public async deleteEntity(kind: SyncMutationEntityKind, id: string): Promise<void> {
		this.entities.delete(`${kind}:${id}`);
	}

	public async enqueueOutbox(item: CrdtOutboxQueueItem): Promise<void> {
		this.outbox.set(item.id, { ...item });
	}

	public async getPendingOutbox(): Promise<CrdtOutboxQueueItem[]> {
		return Array.from(this.outbox.values())
			.filter((it) => it.status === "pending" || it.status === "failed")
			.sort((a, b) => a.createdAtMs - b.createdAtMs);
	}

	public async getOutboxItem(id: string): Promise<CrdtOutboxQueueItem | null> {
		const item = this.outbox.get(id);
		return item ? { ...item } : null;
	}

	public async updateOutboxStatus(
		id: string,
		status: CrdtOutboxStatus,
		error?: string | undefined,
		lockOwner?: string | undefined,
	): Promise<void> {
		const item = this.outbox.get(id);
		if (!item) return;
		item.status = status;
		item.updatedAtIso = getAdjustedNowIso();
		if (error !== undefined) item.lastError = error;
		if (lockOwner !== undefined) item.lockOwner = lockOwner;
		if (status === "failed") item.retryCount += 1;
	}

	public async pruneCommittedOutbox(): Promise<number> {
		let removed = 0;
		for (const [key, item] of this.outbox.entries()) {
			if (item.status === "committed") {
				this.outbox.delete(key);
				removed += 1;
			}
		}
		return removed;
	}

	public async saveKv(key: string, value: unknown): Promise<void> {
		this.kv.set(key, value);
	}

	public async loadKv(key: string): Promise<unknown> {
		const val = this.kv.get(key);
		return val !== undefined ? val : null;
	}

	public async clear(): Promise<void> {
		this.entities.clear();
		this.outbox.clear();
		this.kv.clear();
	}
}

export class CrdtSyncEngine {
	private readonly nodeId: string;
	private readonly organizationId?: string | undefined;
	private readonly storage: CrdtStorageDriver;
	private readonly hlc: HybridLogicalClock;
	private vectorClock: VectorClock;
	private isOnlineState: boolean;
	private lastSyncTimestampIso: string | null = null;
	private lastSyncError: string | null = null;
	private readonly listeners = new Set<CrdtSyncEngineListener>();
	private autoSyncTimer: ReturnType<typeof setInterval> | null = null;
	private isSyncing = false;
	private logicalCounter = 0;

	constructor(options?: CrdtSyncEngineOptions) {
		this.nodeId = options?.nodeId || `clinic-node-${Date.now().toString(36)}`;
		this.organizationId = options?.organizationId;
		this.storage = options?.storageDriver || new MemoryCrdtStorageDriver();
		this.hlc = new HybridLogicalClock(this.nodeId);
		this.vectorClock = createVectorClock(this.nodeId, 1);
		const navOnline =
			typeof globalThis === "object" &&
			"navigator" in globalThis &&
			typeof globalThis.navigator?.onLine === "boolean"
				? globalThis.navigator.onLine
				: true;
		this.isOnlineState = options?.initialOnline ?? navOnline;

		if (options?.autoSyncIntervalMs && options.autoSyncIntervalMs > 0) {
			const timer = setInterval(() => {
				// Heartbeat placeholder; caller drives forceSync()
			}, options.autoSyncIntervalMs);
			if (typeof timer === "object" && timer !== null && "unref" in timer) {
				timer.unref();
			}
			this.autoSyncTimer = timer;
		}
	}

	public getNodeId(): string {
		return this.nodeId;
	}

	public getOrganizationId(): string | undefined {
		return this.organizationId;
	}

	public getStorage(): CrdtStorageDriver {
		return this.storage;
	}

	public setOnline(online: boolean): void {
		const changed = this.isOnlineState !== online;
		this.isOnlineState = online;
		if (changed) {
			this.emit("status_changed", { status: this.getStatus() });
		}
	}

	public isOnline(): boolean {
		return this.isOnlineState;
	}

	public subscribe(listener: CrdtSyncEngineListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private nextLogical(): number {
		this.hlc.tick(getAdjustedNowMs());
		this.logicalCounter += 1;
		return this.logicalCounter;
	}

	private emit(
		type: CrdtSyncEngineEventType,
		data: {
			status?: CrdtSyncEngineStatus | undefined;
			mutation?: CrdtOutboxQueueItem | undefined;
			conflicts?: FieldConflictDetail[] | undefined;
			error?: string | undefined;
		},
	): void {
		for (const listener of this.listeners) {
			try {
				listener({ type, ...data });
			} catch (err) {
				console.warn("[CrdtSyncEngine] listener error:", err);
			}
		}
	}

	public async saveAppointmentOffline(
		appointment: { id: string; [key: string]: unknown },
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		const nowIso = getAdjustedNowIso();
		const lamport = this.nextLogical();
		this.vectorClock = incrementVectorClock(this.vectorClock, this.nodeId);
		const existing = await this.storage.loadEntity(
			"appointment",
			appointment.id,
		);
		const existingData = existing && isPlainRecord(existing.data) ? existing.data : null;
		const resolved = resolveScheduleAppointmentCrdt({
			existingAppointment: existingData,
			incomingAppointment: appointment,
			existingClock: this.vectorClock,
			incomingClock: this.vectorClock,
			existingUpdatedAt:
				typeof existingData?.updatedAt === "string" ? existingData.updatedAt : undefined,
			incomingUpdatedAt: nowIso,
			nodeId: this.nodeId,
		});
		const entityPayload = {
			...resolved.resolvedAppointment,
			id: appointment.id,
			...(this.organizationId ? { organizationId: this.organizationId } : {}),
			updatedAt: nowIso,
		};
		await this.storage.saveEntity("appointment", appointment.id, entityPayload);
		return this.enqueueMutation({
			entityKind: "appointment",
			entityId: appointment.id,
			action: existing ? "update" : "create",
			payload: entityPayload,
			lamportTime: lamport,
			...(authorId ? { authorUserId: authorId } : {}),
		});
	}

	public async saveOdontogramOffline(
		patientId: string,
		teeth: OdontogramToothState[],
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		const nowIso = getAdjustedNowIso();
		const lamport = this.nextLogical();
		this.vectorClock = incrementVectorClock(this.vectorClock, this.nodeId);
		const existing = await this.storage.loadEntity("odontogram_state", patientId);
		const existingTeethRaw = existing && isPlainRecord(existing.data) ? existing.data.teeth : undefined;
		const existingTeeth = Array.isArray(existingTeethRaw)
			? existingTeethRaw.filter(isOdontogramToothState)
			: [];
		const mergedTeeth = mergeOdontogramTeethCrdt(existingTeeth, teeth);
		const entityPayload = {
			patientId,
			...(this.organizationId ? { organizationId: this.organizationId } : {}),
			teeth: mergedTeeth,
			updatedAt: nowIso,
		};
		await this.storage.saveEntity("odontogram_state", patientId, entityPayload);
		return this.enqueueMutation({
			entityKind: "odontogram_state",
			entityId: patientId,
			action: "upsert",
			payload: entityPayload,
			lamportTime: lamport,
			...(authorId ? { authorUserId: authorId } : {}),
		});
	}

	public async saveToothSurfaceOffline(
		patientId: string,
		toothNumber: number,
		statusCode: string,
		surfaces: string[] = [],
		notes?: string | undefined,
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		if (!isFdiToothNumber(toothNumber)) {
			throw new Error(`Недопустимый номер зуба по стандарту FDI: ${toothNumber}`);
		}
		return this.saveOdontogramOffline(
			patientId,
			[
				{
					toothNumber,
					statusCode,
					surfaces,
					...(notes ? { notes } : {}),
					updatedAt: getAdjustedNowIso(),
				},
			],
			authorId,
		);
	}

	public async saveSoapDiaryOffline(
		diary: SoapMedicalDiaryRecord,
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		const nowIso = getAdjustedNowIso();
		const lamport = this.nextLogical();
		this.vectorClock = incrementVectorClock(this.vectorClock, this.nodeId);
		const existing = await this.storage.loadEntity("visit_diary", diary.id);
		const existingData = existing && isPlainRecord(existing.data) ? existing.data : null;
		const resolved = resolveForm043DiaryCrdt({
			existingDiary: existingData,
			incomingDiary: diary,
			existingClock: this.vectorClock,
			incomingClock: this.vectorClock,
			existingUpdatedAt:
				typeof existingData?.updatedAt === "string" ? existingData.updatedAt : undefined,
			incomingUpdatedAt: nowIso,
			nodeId: this.nodeId,
		});
		const entityPayload = {
			...resolved.resolvedDiary,
			id: diary.id,
			...(this.organizationId ? { organizationId: this.organizationId } : {}),
			updatedAt: nowIso,
		};
		await this.storage.saveEntity("visit_diary", diary.id, entityPayload);
		return this.enqueueMutation({
			entityKind: "visit_diary",
			entityId: diary.id,
			action: existing ? "update" : "create",
			payload: entityPayload,
			lamportTime: lamport,
			...(authorId ? { authorUserId: authorId } : {}),
		});
	}

	public async savePatientOffline(
		patient: { id: string; fullName: string; [key: string]: unknown },
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		const nowIso = getAdjustedNowIso();
		const lamport = this.nextLogical();
		this.vectorClock = incrementVectorClock(this.vectorClock, this.nodeId);
		const existing = await this.storage.loadEntity("patient", patient.id);
		const existingData = existing && isPlainRecord(existing.data) ? existing.data : null;
		const merged = mergeFieldLevelCrdt({
			entityKind: "patient",
			entityId: patient.id,
			serverEntity: existingData,
			...(existing?.vector ? { serverVector: existing.vector } : {}),
			clientPatch: patient,
			clientUpdatedAt: nowIso,
			clientId: this.nodeId,
			...(authorId ? { authorUserId: authorId } : {}),
		});
		await this.storage.saveEntity("patient", patient.id, merged.mergedEntity, merged.updatedVector);
		return this.enqueueMutation({
			entityKind: "patient",
			entityId: patient.id,
			action: existing ? "update" : "create",
			payload: merged.mergedEntity,
			mutationVector: merged.updatedVector,
			lamportTime: lamport,
			...(authorId ? { authorUserId: authorId } : {}),
		});
	}

	public async savePaymentOffline(
		payment: {
			paymentId: string;
			patientId: string;
			amountKopecks: number;
			paymentMethod: "cash" | "card" | "sbp" | "deposit" | "installment";
			status?: "draft" | "fiscalized" | "refunded" | "voided" | undefined;
			[key: string]: unknown;
		},
		authorId?: string | undefined,
	): Promise<CrdtOutboxQueueItem> {
		const nowIso = getAdjustedNowIso();
		const lamport = this.nextLogical();
		this.vectorClock = incrementVectorClock(this.vectorClock, this.nodeId);
		const entityPayload = {
			...payment,
			id: payment.paymentId,
			status: payment.status || "draft",
			...(this.organizationId ? { organizationId: this.organizationId } : {}),
			updatedAt: nowIso,
		};
		await this.storage.saveEntity("payment", payment.paymentId, entityPayload);
		return this.enqueueMutation({
			entityKind: "payment",
			entityId: payment.paymentId,
			action: "create",
			payload: entityPayload,
			lamportTime: lamport,
			...(authorId ? { authorUserId: authorId } : {}),
		});
	}

	public async enqueueMutation(input: {
		entityKind: SyncMutationEntityKind;
		entityId: string;
		action: SyncMutationAction;
		payload: unknown;
		mutationVector?: MutationVector | undefined;
		authorUserId?: string | undefined;
		lamportTime?: number | undefined;
	}): Promise<CrdtOutboxQueueItem> {
		const mutationId = generateUuidV7();
		const nowMs = getAdjustedNowMs();
		const nowIso = getAdjustedNowIso(nowMs);
		const item: CrdtOutboxQueueItem = {
			id: `outbox_${mutationId}`,
			mutationId,
			idempotencyKey: createCompositeIdempotencyKey(mutationId, input.payload),
			entityKind: input.entityKind,
			entityId: input.entityId,
			action: input.action,
			payload: input.payload,
			payloadHash: computePayloadHash(input.payload),
			lamportTime: input.lamportTime ?? this.nextLogical(),
			vectorClock: { ...this.vectorClock },
			...(input.mutationVector ? { mutationVector: input.mutationVector } : {}),
			...(input.authorUserId ? { authorUserId: input.authorUserId } : {}),
			clientId: this.nodeId,
			...(this.organizationId ? { organizationId: this.organizationId } : {}),
			status: "pending",
			retryCount: 0,
			createdAtIso: nowIso,
			createdAtMs: nowMs,
			updatedAtIso: nowIso,
		};
		await this.storage.enqueueOutbox(item);
		this.emit("mutation_enqueued", { mutation: item, status: this.getStatus() });
		return item;
	}

	public async createPushBatch(limit = 50): Promise<SyncPushBatchRequest | null> {
		const pending = await this.storage.getPendingOutbox();
		if (pending.length === 0) return null;
		const batchItems = pending.slice(0, Math.max(1, Math.min(200, limit)));
		const batchId = generateUuidV7();
		const nowIso = getAdjustedNowIso();
		const mutations: SyncMutationEnvelope[] = batchItems.map((item) => ({
			mutationId: item.mutationId,
			idempotencyKey: item.idempotencyKey,
			payloadHash: item.payloadHash,
			entityKind: item.entityKind,
			entityId: item.entityId,
			action: item.action,
			payload:
				typeof item.payload === "object" && item.payload !== null && !Array.isArray(item.payload)
					? Object.fromEntries(Object.entries(item.payload))
					: { value: item.payload },
			updatedAt: item.createdAtIso,
			...(item.mutationVector ? { mutationVector: item.mutationVector } : {}),
			...(item.vectorClock ? { vectorClock: item.vectorClock } : {}),
			clientId: item.clientId,
			...(item.authorUserId &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.authorUserId)
				? { authorUserId: item.authorUserId }
				: {}),
		}));

		for (const item of batchItems) {
			await this.storage.updateOutboxStatus(item.id, "in_flight", undefined, batchId);
		}
		return { syncBatchId: batchId, clientId: this.nodeId, mutations, sentAt: nowIso };
	}

	public async applyPushBatchResponse(
		response: SyncPushBatchResponse,
	): Promise<CrdtBatchApplyResult> {
		if (response.serverTime) {
			calibrateClockSkew(response.serverTime);
		}
		const result: CrdtBatchApplyResult = {
			processedCount: response.processedCount,
			appliedCount: response.appliedCount,
			duplicateCount: response.duplicateCount,
			mergedCount: response.mergedCount,
			rejectedCount: response.rejectedCount,
			conflicts: [],
			errors: [],
		};

		for (const mutationResult of response.results) {
			const outboxId = `outbox_${mutationResult.mutationId}`;
			if (
				mutationResult.status === "applied" ||
				mutationResult.status === "duplicate" ||
				mutationResult.status === "merged" ||
				mutationResult.status === "conflict_resolved"
			) {
				await this.storage.updateOutboxStatus(outboxId, "committed");
				if (mutationResult.currentServerEntity) {
					await this.storage.saveEntity(
						mutationResult.entityKind,
						mutationResult.entityId,
						mutationResult.currentServerEntity,
					);
				}
			} else if (mutationResult.status === "rejected") {
				const errMsg = mutationResult.error || "Mutation rejected by server gateway";
				await this.storage.updateOutboxStatus(outboxId, "failed", errMsg);
				result.errors.push(`[${mutationResult.mutationId}] ${errMsg}`);
			}
			if (mutationResult.conflictDetails && mutationResult.conflictDetails.length > 0) {
				result.conflicts.push(...mutationResult.conflictDetails);
			}
		}

		await this.storage.pruneCommittedOutbox();
		return result;
	}

	public async forceSync(
		gatewayPushFn: (batch: SyncPushBatchRequest) => Promise<SyncPushBatchResponse>,
		batchLimit = 50,
	): Promise<CrdtSyncSummary> {
		if (this.isSyncing) {
			return {
				pushedBatch: {
					processedCount: 0,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					conflicts: [],
					errors: ["Синхронизация уже выполняется"],
				},
				syncedAtIso: getAdjustedNowIso(),
				success: false,
			};
		}
		this.isSyncing = true;
		this.lastSyncError = null;
		this.emit("sync_start", { status: this.getStatus() });

		try {
			const batch = await this.createPushBatch(batchLimit);
			if (!batch) {
				const emptyResult: CrdtSyncSummary = {
					pushedBatch: {
						processedCount: 0,
						appliedCount: 0,
						duplicateCount: 0,
						mergedCount: 0,
						rejectedCount: 0,
						conflicts: [],
						errors: [],
					},
					syncedAtIso: getAdjustedNowIso(),
					success: true,
				};
				this.lastSyncTimestampIso = emptyResult.syncedAtIso;
				this.emit("sync_complete", { status: this.getStatus() });
				return emptyResult;
			}
			const response = await gatewayPushFn(batch);
			const applyResult = await this.applyPushBatchResponse(response);
			const summary: CrdtSyncSummary = {
				pushedBatch: applyResult,
				serverTime: response.serverTime,
				syncedAtIso: getAdjustedNowIso(),
				success: applyResult.rejectedCount === 0,
			};
			this.lastSyncTimestampIso = summary.syncedAtIso;
			this.emit("sync_complete", { status: this.getStatus(), conflicts: applyResult.conflicts });
			return summary;
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.lastSyncError = errorMsg;
			this.emit("sync_error", { error: errorMsg, status: this.getStatus() });
			return {
				pushedBatch: {
					processedCount: 0,
					appliedCount: 0,
					duplicateCount: 0,
					mergedCount: 0,
					rejectedCount: 0,
					conflicts: [],
					errors: [errorMsg],
				},
				syncedAtIso: getAdjustedNowIso(),
				success: false,
			};
		} finally {
			this.isSyncing = false;
		}
	}

	public async getTelemetry(): Promise<CrdtSyncEngineStatus> {
		const pending = await this.storage.getPendingOutbox();
		const [appointments, odontograms, diaries, patients, payments] = await Promise.all([
			this.storage.listEntities("appointment"),
			this.storage.listEntities("odontogram_state"),
			this.storage.listEntities("visit_diary"),
			this.storage.listEntities("patient"),
			this.storage.listEntities("payment"),
		]);

		let pendingCount = 0;
		let inFlightCount = 0;
		let failedCount = 0;
		let committedCount = 0;
		let oldestPendingTimestampMs: number | null = null;
		for (const it of pending) {
			if (it.status === "pending") {
				pendingCount += 1;
				if (oldestPendingTimestampMs === null || it.createdAtMs < oldestPendingTimestampMs) {
					oldestPendingTimestampMs = it.createdAtMs;
				}
			} else if (it.status === "in_flight") inFlightCount += 1;
			else if (it.status === "failed") failedCount += 1;
			else if (it.status === "committed") committedCount += 1;
		}

		const mode: CrdtSyncEngineStatus["mode"] = !this.isOnlineState
			? "OFFLINE_BUFFERING"
			: this.isSyncing || inFlightCount > 0
				? "REPLICATING"
				: failedCount > 0
					? "ERROR"
					: "ONLINE_SYNCED";

		const survivabilityGrade: CrdtSyncEngineStatus["survivabilityGrade"] =
			failedCount > 10 || (pendingCount > 500 && !this.isOnlineState)
				? "CRITICAL"
				: pendingCount > 0 || failedCount > 0 || !this.isOnlineState
					? "DEGRADED"
					: "HEALTHY";

		return {
			mode,
			isOnline: this.isOnlineState,
			totalPending: pendingCount,
			inFlightCount,
			failedCount,
			committedCount,
			bufferedRecordsCount: {
				appointments: appointments.length,
				odontograms: odontograms.length,
				diaries: diaries.length,
				patients: patients.length,
				payments: payments.length,
			},
			oldestPendingTimestampMs,
			lastSyncTimestampIso: this.lastSyncTimestampIso,
			lastSyncError: this.lastSyncError,
			clockSkewMs: getGlobalClockSkew(),
			lamportTime: this.logicalCounter,
			activeTier: this.isOnlineState ? "cloud_postgresql" : "autonomous_offline",
			survivabilityGrade,
			storageDriver: this.storage.name,
		};
	}

	public getStatus(): CrdtSyncEngineStatus {
		return {
			mode: !this.isOnlineState
				? "OFFLINE_BUFFERING"
				: this.isSyncing
					? "REPLICATING"
					: "ONLINE_SYNCED",
			isOnline: this.isOnlineState,
			totalPending: 0,
			inFlightCount: 0,
			failedCount: 0,
			committedCount: 0,
			bufferedRecordsCount: {
				appointments: 0,
				odontograms: 0,
				diaries: 0,
				patients: 0,
				payments: 0,
			},
			oldestPendingTimestampMs: null,
			lastSyncTimestampIso: this.lastSyncTimestampIso,
			lastSyncError: this.lastSyncError,
			clockSkewMs: getGlobalClockSkew(),
			lamportTime: this.logicalCounter,
			activeTier: this.isOnlineState ? "cloud_postgresql" : "autonomous_offline",
			survivabilityGrade: this.isOnlineState ? "HEALTHY" : "DEGRADED",
			storageDriver: this.storage.name,
		};
	}

	public destroy(): void {
		if (this.autoSyncTimer) {
			clearInterval(this.autoSyncTimer);
			this.autoSyncTimer = null;
		}
		this.listeners.clear();
	}
}
