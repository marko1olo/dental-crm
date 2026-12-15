import { logger } from "../../../utils/logger";
import { CLINICAL_CACHE_STORE_NAME, resolveActiveOfflineOrgScope } from "../storage/constants";
import { isIndexedDbAvailable, withIdbTransactionRetry } from "../storage/idbDatabase";
import type { PatientClinicalCacheRecord } from "../storage/types";
import type { CachedPatientCard, PriceList804nItem } from "../types";
import {
	type SqliteWorkerRequestHandler,
	createSqliteWorkerMessageHandler,
} from "./sqliteWorker";
import {
	type OpfsStorageManagerLike,
	type SqliteIndexStats,
	type SqliteIndexedPatientRecord,
	type SqliteIndexedServiceRecord,
	type SqliteOpfsSnapshotPayload,
	type SqliteTombstoneInput,
	type SqliteWorkerRequestEnvelope,
	type SqliteWorkerRequestPayload,
	type SqliteWorkerResponseData,
	isRecordObject,
	isSqliteWorkerResponseEnvelope,
} from "./types";

const IDB_SNAPSHOT_KEY_PREFIX = "__sqlite_fts_snapshot_v1__:";
const WORKER_RPC_TIMEOUT_MS = 10_000;
const WORKER_INIT_TIMEOUT_MS = 2_500;
const IDB_FALLBACK_PERSIST_DEBOUNCE_MS = 400;

export type PatientIndexInput = SqliteIndexedPatientRecord | CachedPatientCard;

function isCachedPatientCardInput(val: PatientIndexInput): val is CachedPatientCard {
	return "personalInfo" in val && isRecordObject(val.personalInfo);
}

function normalizePatientInput(input: PatientIndexInput): SqliteIndexedPatientRecord {
	if (isCachedPatientCardInput(input)) {
		return {
			patientId: input.patientId,
			fullName: input.personalInfo.fullName,
			phone: input.personalInfo.phone,
			birthDate: input.personalInfo.birthDate,
			organizationId: input.organizationId,
			card043: input.card043,
			odontogram: input.odontogram,
			cachedAt: input.cachedAt,
			cachedAtMs: input.cachedAtMs,
		};
	}
	return input;
}

function isSnapshotPayload(val: unknown): val is SqliteOpfsSnapshotPayload {
	if (!isRecordObject(val)) return false;
	return Array.isArray(val.patients) && Array.isArray(val.services);
}

async function readIdbFallbackSnapshot(
	organizationId: string,
): Promise<SqliteOpfsSnapshotPayload | null> {
	if (!isIndexedDbAvailable()) return null;
	const cacheKey = `${IDB_SNAPSHOT_KEY_PREFIX}${organizationId}`;
	try {
		return await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) return null;
			return new Promise<SqliteOpfsSnapshotPayload | null>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readonly");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				const req = store.get(cacheKey);
				req.onsuccess = () => {
					const raw: unknown = req.result;
					if (isRecordObject(raw) && isSnapshotPayload(raw.data)) {
						resolve(raw.data);
						return;
					}
					resolve(null);
				};
				req.onerror = () => reject(req.error ?? new Error("Failed to read IDB FTS snapshot"));
			});
		});
	} catch (err: unknown) {
		logger.warn("[SqliteSearchEngine] Failed to read IDB fallback snapshot:", err);
		return null;
	}
}

async function writeIdbFallbackSnapshot(
	organizationId: string,
	snapshot: SqliteOpfsSnapshotPayload,
): Promise<void> {
	if (!isIndexedDbAvailable()) return;
	const cacheKey = `${IDB_SNAPSHOT_KEY_PREFIX}${organizationId}`;
	const nowMs = Date.now();
	const record: PatientClinicalCacheRecord<SqliteOpfsSnapshotPayload> = {
		cacheKey,
		entityKind: "sqlite_fts_snapshot",
		entityId: organizationId,
		data: snapshot,
		cachedAtMs: nowMs,
		cachedAtIso: new Date(nowMs).toISOString(),
		organizationId,
	};
	try {
		await withIdbTransactionRetry(async (db) => {
			if (!db.objectStoreNames.contains(CLINICAL_CACHE_STORE_NAME)) return;
			return new Promise<void>((resolve, reject) => {
				const tx = db.transaction(CLINICAL_CACHE_STORE_NAME, "readwrite");
				const store = tx.objectStore(CLINICAL_CACHE_STORE_NAME);
				store.put(record);
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error ?? new Error("Failed to persist IDB FTS snapshot"));
			});
		});
	} catch (err: unknown) {
		logger.warn("[SqliteSearchEngine] Failed to persist IDB fallback snapshot:", err);
	}
}

export interface SqliteSearchEngineOptions {
	readonly organizationId?: string | undefined;
	readonly preferWorker?: boolean | undefined;
	readonly storageManager?: OpfsStorageManagerLike | null | undefined;
	readonly enableIdbFallback?: boolean | undefined;
}

interface PendingRpcCall {
	readonly resolve: (data: SqliteWorkerResponseData) => void;
	readonly reject: (error: Error) => void;
	readonly timer: ReturnType<typeof setTimeout>;
}

export class SqliteSearchEngine {
	private readonly organizationId: string;
	private readonly preferWorker: boolean;
	private readonly storageManagerOverride: OpfsStorageManagerLike | null | undefined;
	private readonly enableIdbFallback: boolean;

	private worker: Worker | null = null;
	private localHandler: SqliteWorkerRequestHandler | null = null;
	private initPromise: Promise<SqliteIndexStats> | null = null;
	private isInitialized = false;
	private idbFallbackActive = false;
	private idbPersistTimer: ReturnType<typeof setTimeout> | null = null;

	private nextRequestId = 1;
	private readonly pendingCalls = new Map<number, PendingRpcCall>();

	constructor(options?: SqliteSearchEngineOptions) {
		this.organizationId = resolveActiveOfflineOrgScope(options?.organizationId);
		this.preferWorker = options?.preferWorker ?? true;
		this.storageManagerOverride = options?.storageManager;
		this.enableIdbFallback = options?.enableIdbFallback ?? true;
	}

	public async init(): Promise<SqliteIndexStats> {
		if (this.initPromise) {
			return this.initPromise;
		}
		this.initPromise = this.performInit();
		try {
			return await this.initPromise;
		} catch (err: unknown) {
			this.initPromise = null;
			throw err;
		}
	}

	private async performInit(): Promise<SqliteIndexStats> {
		let stats: SqliteIndexStats | null = null;

		const canTryWorker =
			this.preferWorker &&
			this.storageManagerOverride === undefined &&
			typeof window !== "undefined" &&
			typeof Worker !== "undefined";

		if (canTryWorker) {
			try {
				const worker = new Worker(new URL("./sqliteWorker.ts", import.meta.url), {
					type: "module",
				});
				this.attachWorkerListeners(worker);
				this.worker = worker;
				const resp = await this.sendWorkerRpc(
					{ type: "init", organizationId: this.organizationId },
					WORKER_INIT_TIMEOUT_MS,
				);
				if (resp.kind === "stats") {
					stats = resp.stats;
				}
			} catch (workerErr: unknown) {
				logger.warn(
					"[SqliteSearchEngine] WebWorker unavailable, falling back to in-process FTS engine:",
					workerErr,
				);
				this.teardownWorker("Worker initialization failed");
			}
		}

		if (!stats) {
			this.localHandler = createSqliteWorkerMessageHandler({
				storageManager: this.storageManagerOverride,
				workerActive: false,
			});
			const resp = await this.localHandler({
				type: "init",
				organizationId: this.organizationId,
			});
			if (resp.kind !== "stats") {
				throw new Error("Unexpected init response from local SQLite FTS handler");
			}
			stats = resp.stats;
		}

		if (!stats.opfsSupported && this.enableIdbFallback && isIndexedDbAvailable()) {
			this.idbFallbackActive = true;
			const snapshot = await readIdbFallbackSnapshot(this.organizationId);
			const hydrateResp = await this.dispatch({
				type: "hydrateSnapshot",
				snapshot: snapshot ?? { patients: [], services: [] },
				backendModeOverride: "idb_fallback",
			});
			if (hydrateResp.kind === "stats") {
				stats = hydrateResp.stats;
			}
		} else {
			this.idbFallbackActive = false;
		}

		this.isInitialized = true;
		return stats;
	}

	private attachWorkerListeners(worker: Worker): void {
		worker.onmessage = (event: MessageEvent) => {
			const raw: unknown = event.data;
			if (!isSqliteWorkerResponseEnvelope(raw)) return;
			const pending = this.pendingCalls.get(raw.requestId);
			if (!pending) return;
			this.pendingCalls.delete(raw.requestId);
			clearTimeout(pending.timer);
			if (raw.ok) {
				pending.resolve(raw.data);
			} else {
				pending.reject(new Error(raw.error));
			}
		};
		worker.onerror = (errEvent: ErrorEvent) => {
			logger.warn("[SqliteSearchEngine] Worker runtime error:", errEvent.message);
			this.teardownWorker(errEvent.message || "Worker runtime error");
		};
	}

	private teardownWorker(reason: string): void {
		if (this.worker) {
			try {
				this.worker.terminate();
			} catch (termErr: unknown) {
				logger.debug("[SqliteSearchEngine] Worker terminate warning:", termErr);
			}
			this.worker = null;
		}
		for (const [reqId, pending] of this.pendingCalls.entries()) {
			clearTimeout(pending.timer);
			pending.reject(new Error(reason));
			this.pendingCalls.delete(reqId);
		}
	}

	private sendWorkerRpc(
		payload: SqliteWorkerRequestPayload,
		timeoutMs = WORKER_RPC_TIMEOUT_MS,
	): Promise<SqliteWorkerResponseData> {
		const activeWorker = this.worker;
		if (!activeWorker) {
			return Promise.reject(new Error("SQLite worker is not active"));
		}
		const requestId = this.nextRequestId++;
		const envelope: SqliteWorkerRequestEnvelope = { requestId, payload };

		return new Promise<SqliteWorkerResponseData>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pendingCalls.delete(requestId);
				reject(new Error(`SQLite worker RPC timeout after ${timeoutMs}ms (${payload.type})`));
			}, timeoutMs);
			if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
				timer.unref();
			}

			this.pendingCalls.set(requestId, { resolve, reject, timer });
			activeWorker.postMessage(envelope);
		});
	}

	private async dispatch(payload: SqliteWorkerRequestPayload): Promise<SqliteWorkerResponseData> {
		if (this.worker) {
			return this.sendWorkerRpc(payload);
		}
		if (this.localHandler) {
			return this.localHandler(payload);
		}
		throw new Error("SqliteSearchEngine is not initialized");
	}

	private async ensureInitialized(): Promise<void> {
		if (!this.isInitialized) {
			await this.init();
		}
	}

	private scheduleIdbFallbackPersist(): void {
		if (!this.idbFallbackActive) return;
		if (this.idbPersistTimer !== null) {
			clearTimeout(this.idbPersistTimer);
		}
		this.idbPersistTimer = setTimeout(() => {
			this.idbPersistTimer = null;
			void this.flushIdbFallbackSnapshot().catch((err: unknown) => {
				logger.warn("[SqliteSearchEngine] Async IDB fallback flush failed:", err);
			});
		}, IDB_FALLBACK_PERSIST_DEBOUNCE_MS);
		if (
			typeof this.idbPersistTimer === "object" &&
			this.idbPersistTimer !== null &&
			"unref" in this.idbPersistTimer &&
			typeof this.idbPersistTimer.unref === "function"
		) {
			this.idbPersistTimer.unref();
		}
	}

	public async flushIdbFallbackSnapshot(): Promise<void> {
		if (!this.idbFallbackActive || !this.isInitialized) return;
		const resp = await this.dispatch({ type: "exportSnapshot" });
		if (resp.kind === "snapshot") {
			await writeIdbFallbackSnapshot(this.organizationId, resp.snapshot);
		}
	}

	public async upsertPatients(
		patients: readonly PatientIndexInput[],
	): Promise<{ readonly upsertedCount: number; readonly stats: SqliteIndexStats }> {
		await this.ensureInitialized();
		if (patients.length === 0) {
			return { upsertedCount: 0, stats: await this.getStats() };
		}
		const normalized = patients.map(normalizePatientInput);
		const resp = await this.dispatch({
			type: "upsertPatients",
			patients: normalized,
		});
		if (resp.kind !== "upsert") {
			throw new Error("Unexpected response from upsertPatients");
		}
		this.scheduleIdbFallbackPersist();
		return { upsertedCount: resp.upsertedCount, stats: resp.stats };
	}

	public async upsertServices(
		services: readonly SqliteIndexedServiceRecord[],
	): Promise<{ readonly upsertedCount: number; readonly stats: SqliteIndexStats }> {
		await this.ensureInitialized();
		if (services.length === 0) {
			return { upsertedCount: 0, stats: await this.getStats() };
		}
		const resp = await this.dispatch({
			type: "upsertServices",
			services,
		});
		if (resp.kind !== "upsert") {
			throw new Error("Unexpected response from upsertServices");
		}
		this.scheduleIdbFallbackPersist();
		return { upsertedCount: resp.upsertedCount, stats: resp.stats };
	}

	public async deleteTombstones(
		tombstones: readonly SqliteTombstoneInput[],
	): Promise<{ readonly deletedCount: number; readonly stats: SqliteIndexStats }> {
		await this.ensureInitialized();
		if (tombstones.length === 0) {
			return { deletedCount: 0, stats: await this.getStats() };
		}
		const resp = await this.dispatch({
			type: "deleteTombstones",
			tombstones,
		});
		if (resp.kind !== "delete") {
			throw new Error("Unexpected response from deleteTombstones");
		}
		if (resp.deletedCount > 0) {
			this.scheduleIdbFallbackPersist();
		}
		return { deletedCount: resp.deletedCount, stats: resp.stats };
	}

	public async searchPatients(query: string, limit = 50): Promise<CachedPatientCard[]> {
		await this.ensureInitialized();
		const resp = await this.dispatch({
			type: "searchPatients",
			query,
			limit,
		});
		if (resp.kind !== "patients") {
			throw new Error("Unexpected response from searchPatients");
		}
		return resp.items;
	}

	public async searchServices(query: string, limit = 50): Promise<PriceList804nItem[]> {
		await this.ensureInitialized();
		const resp = await this.dispatch({
			type: "searchServices",
			query,
			limit,
		});
		if (resp.kind !== "services") {
			throw new Error("Unexpected response from searchServices");
		}
		return resp.items;
	}

	public async getStats(): Promise<SqliteIndexStats> {
		await this.ensureInitialized();
		const resp = await this.dispatch({ type: "getStats" });
		if (resp.kind !== "stats") {
			throw new Error("Unexpected response from getStats");
		}
		return resp.stats;
	}

	public async compact(): Promise<SqliteIndexStats> {
		await this.ensureInitialized();
		const resp = await this.dispatch({ type: "compact" });
		if (resp.kind !== "stats") {
			throw new Error("Unexpected response from compact");
		}
		this.scheduleIdbFallbackPersist();
		return resp.stats;
	}

	public async clear(): Promise<void> {
		await this.ensureInitialized();
		await this.dispatch({ type: "clear" });
		this.scheduleIdbFallbackPersist();
	}

	public async close(): Promise<void> {
		if (this.idbPersistTimer !== null) {
			clearTimeout(this.idbPersistTimer);
			this.idbPersistTimer = null;
		}
		if (this.isInitialized) {
			try {
				await this.dispatch({ type: "close" });
			} catch (err: unknown) {
				logger.debug("[SqliteSearchEngine] Close dispatch skipped:", err);
			}
		}
		this.teardownWorker("SqliteSearchEngine closed");
		this.localHandler = null;
		this.isInitialized = false;
		this.initPromise = null;
	}
}

const enginesByOrg = new Map<string, SqliteSearchEngine>();

export function getSqliteSearchEngine(
	organizationId?: string | undefined,
	options?: Omit<SqliteSearchEngineOptions, "organizationId"> | undefined,
): SqliteSearchEngine {
	const orgScope = resolveActiveOfflineOrgScope(organizationId);
	const existing = enginesByOrg.get(orgScope);
	if (existing) {
		return existing;
	}
	const created = new SqliteSearchEngine({
		...options,
		organizationId: orgScope,
	});
	enginesByOrg.set(orgScope, created);
	return created;
}

export function getActiveSqliteSearchEngines(): SqliteSearchEngine[] {
	return Array.from(enginesByOrg.values());
}

export async function resetSqliteSearchEngines(): Promise<void> {
	const list = Array.from(enginesByOrg.values());
	enginesByOrg.clear();
	await Promise.all(
		list.map((engine) =>
			engine.close().catch((err: unknown) => {
				logger.debug("[SqliteSearchEngine] Engine close during reset skipped:", err);
			}),
		),
	);
}
