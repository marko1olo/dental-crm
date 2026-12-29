import {
	UNSCOPED_OFFLINE_ORG_SCOPE,
	normalizeOfflineOrgScope,
} from "../../../lib/offlineOrgScopeConstants";
import { logger } from "../../../utils/logger";
import {
	FRAME_TAG_DELETE_TOMBSTONES,
	FRAME_TAG_UPSERT_PATIENTS,
	FRAME_TAG_UPSERT_SERVICES,
	SqliteFtsCore,
	encodeOpfsFrame,
	encodeOpfsFullSnapshotFile,
	encodeOpfsMagicHeader,
	replayOpfsJournalBytes,
} from "./ftsCore";
import {
	type OpfsFileHandleLike,
	type OpfsStorageManagerLike,
	type OpfsSyncAccessHandleLike,
	type SqliteIndexStats,
	type SqliteStorageBackendMode,
	type SqliteWorkerRequestEnvelope,
	type SqliteWorkerRequestPayload,
	type SqliteWorkerResponseData,
	type SqliteWorkerResponseEnvelope,
	isOpfsDirectoryHandle,
	isOpfsFileHandle,
	isOpfsStorageManager,
	isOpfsSyncAccessHandle,
	isSqliteWorkerRequestEnvelope,
} from "./types";

interface OpfsBackingState {
	mode: SqliteStorageBackendMode;
	opfsSupported: boolean;
	syncHandle: OpfsSyncAccessHandleLike | null;
	fileHandle: OpfsFileHandleLike | null;
	journalOffset: number;
}

function sanitizeOrgFileName(orgScope: string): string {
	const cleaned = orgScope.replace(/[^a-zA-Z0-9_-]/g, "_");
	return `dente_fts_${cleaned || UNSCOPED_OFFLINE_ORG_SCOPE}.bin`;
}

async function openOpfsBacking(
	organizationId: string,
	core: SqliteFtsCore,
	storageManagerOverride?: OpfsStorageManagerLike | null | undefined,
): Promise<OpfsBackingState> {
	const storageCandidate: unknown =
		storageManagerOverride !== undefined
			? storageManagerOverride
			: typeof navigator !== "undefined"
				? navigator.storage
				: undefined;

	if (!isOpfsStorageManager(storageCandidate)) {
		return {
			mode: "memory_fallback",
			opfsSupported: false,
			syncHandle: null,
			fileHandle: null,
			journalOffset: 0,
		};
	}

	try {
		const rootDir = await storageCandidate.getDirectory();
		let targetDir = rootDir;
		if (typeof rootDir.getDirectoryHandle === "function") {
			try {
				const subDir = await rootDir.getDirectoryHandle("dente_sqlite_fts", { create: true });
				if (isOpfsDirectoryHandle(subDir)) {
					targetDir = subDir;
				}
			} catch (subDirErr: unknown) {
				logger.debug("[SqliteWorker] OPFS subdir open skipped, using root OPFS dir:", subDirErr);
			}
		}

		const fileHandle = await targetDir.getFileHandle(sanitizeOrgFileName(organizationId), {
			create: true,
		});
		if (!isOpfsFileHandle(fileHandle)) {
			return {
				mode: "memory_fallback",
				opfsSupported: false,
				syncHandle: null,
				fileHandle: null,
				journalOffset: 0,
			};
		}

		if (typeof fileHandle.createSyncAccessHandle === "function") {
			try {
				const syncCandidate: unknown = await fileHandle.createSyncAccessHandle();
				if (isOpfsSyncAccessHandle(syncCandidate)) {
					const existingSize = syncCandidate.getSize();
					let journalOffset = 0;
					if (existingSize > 0) {
						const existingBytes = new Uint8Array(existingSize);
						syncCandidate.read(existingBytes, { at: 0 });
						const replay = replayOpfsJournalBytes(core, existingBytes);
						journalOffset = replay.validBytesOffset;
						if (journalOffset === 0) {
							syncCandidate.truncate(0);
							const header = encodeOpfsMagicHeader();
							syncCandidate.write(header, { at: 0 });
							syncCandidate.flush();
							journalOffset = header.byteLength;
						} else if (journalOffset < existingSize) {
							syncCandidate.truncate(journalOffset);
							syncCandidate.flush();
						}
					} else {
						const header = encodeOpfsMagicHeader();
						syncCandidate.write(header, { at: 0 });
						syncCandidate.flush();
						journalOffset = header.byteLength;
					}

					return {
						mode: "opfs_sync_access_handle",
						opfsSupported: true,
						syncHandle: syncCandidate,
						fileHandle,
						journalOffset,
					};
				}
			} catch (syncErr: unknown) {
				logger.warn("[SqliteWorker] createSyncAccessHandle unavailable, trying writable OPFS:", syncErr);
			}
		}

		if (typeof fileHandle.createWritable === "function") {
			let journalOffset = 0;
			if (typeof fileHandle.getFile === "function") {
				try {
					const file = await fileHandle.getFile();
					const buf = await file.arrayBuffer();
					const bytes = new Uint8Array(buf);
					const replay = replayOpfsJournalBytes(core, bytes);
					journalOffset = replay.validBytesOffset;
				} catch (readErr: unknown) {
					logger.warn("[SqliteWorker] Failed to read OPFS writable file:", readErr);
				}
			}
			return {
				mode: "opfs_writable",
				opfsSupported: true,
				syncHandle: null,
				fileHandle,
				journalOffset,
			};
		}
	} catch (opfsErr: unknown) {
		logger.warn("[SqliteWorker] OPFS directory unavailable, falling back to IDB/memory:", opfsErr);
	}

	return {
		mode: "memory_fallback",
		opfsSupported: false,
		syncHandle: null,
		fileHandle: null,
		journalOffset: 0,
	};
}

export interface SqliteWorkerMessageHandlerOptions {
	readonly storageManager?: OpfsStorageManagerLike | null | undefined;
	readonly workerActive?: boolean | undefined;
}

export type SqliteWorkerRequestHandler = (
	payload: SqliteWorkerRequestPayload,
) => Promise<SqliteWorkerResponseData>;

export function createSqliteWorkerMessageHandler(
	options?: SqliteWorkerMessageHandlerOptions,
): SqliteWorkerRequestHandler {
	const core = new SqliteFtsCore();
	let initialized = false;
	let organizationId = UNSCOPED_OFFLINE_ORG_SCOPE;
	const workerActive = options?.workerActive ?? false;

	let backing: OpfsBackingState = {
		mode: "memory_fallback",
		opfsSupported: false,
		syncHandle: null,
		fileHandle: null,
		journalOffset: 0,
	};

	const buildStats = (): SqliteIndexStats => {
		const counts = core.getCounts();
		return {
			initialized,
			organizationId,
			backendMode: backing.mode,
			opfsSupported: backing.opfsSupported,
			workerActive,
			patientsCount: counts.patientsCount,
			servicesCount: counts.servicesCount,
			tombstonesAppliedCount: counts.tombstonesAppliedCount,
			deletedSlotsCount: counts.deletedSlotsCount,
			journalBytes: backing.journalOffset,
		};
	};

	const rewriteFullSnapshotToOpfs = async (): Promise<void> => {
		const fullBytes = encodeOpfsFullSnapshotFile(core.exportSnapshot());
		if (backing.syncHandle) {
			backing.syncHandle.truncate(0);
			backing.syncHandle.write(fullBytes, { at: 0 });
			backing.syncHandle.flush();
			backing.journalOffset = fullBytes.byteLength;
			return;
		}
		if (backing.mode === "opfs_writable" && backing.fileHandle?.createWritable) {
			const writable = await backing.fileHandle.createWritable();
			await writable.write(fullBytes);
			await writable.close();
			backing.journalOffset = fullBytes.byteLength;
		}
	};

	const appendDeltaToOpfs = async (frameTag: number, payload: unknown): Promise<void> => {
		if (core.needsCompaction()) {
			core.compact();
			await rewriteFullSnapshotToOpfs();
			return;
		}
		if (backing.syncHandle) {
			const frame = encodeOpfsFrame(frameTag, payload);
			backing.syncHandle.write(frame, { at: backing.journalOffset });
			backing.syncHandle.flush();
			backing.journalOffset += frame.byteLength;
			return;
		}
		if (backing.mode === "opfs_writable" && backing.fileHandle?.createWritable) {
			await rewriteFullSnapshotToOpfs();
		}
	};

	return async (payload: SqliteWorkerRequestPayload): Promise<SqliteWorkerResponseData> => {
		switch (payload.type) {
			case "init": {
				if (backing.syncHandle) {
					try {
						backing.syncHandle.close();
					} catch (closeErr: unknown) {
						logger.debug("[SqliteWorker] Previous syncHandle close warning:", closeErr);
					}
					backing.syncHandle = null;
				}
				core.clear();
				organizationId = normalizeOfflineOrgScope(payload.organizationId);
				backing = await openOpfsBacking(
					organizationId,
					core,
					options?.storageManager,
				);
				initialized = true;
				return { kind: "stats", stats: buildStats() };
			}
			case "hydrateSnapshot": {
				core.clear();
				if (payload.snapshot.patients.length > 0) {
					core.upsertPatients(payload.snapshot.patients);
				}
				if (payload.snapshot.services.length > 0) {
					core.upsertServices(payload.snapshot.services);
				}
				if (payload.backendModeOverride && backing.mode === "memory_fallback") {
					backing.mode = payload.backendModeOverride;
				}
				if (backing.opfsSupported) {
					await rewriteFullSnapshotToOpfs();
				}
				return { kind: "stats", stats: buildStats() };
			}
			case "upsertPatients": {
				const upsertedCount = core.upsertPatients(payload.patients);
				if (upsertedCount > 0) {
					await appendDeltaToOpfs(FRAME_TAG_UPSERT_PATIENTS, payload.patients);
				}
				return { kind: "upsert", upsertedCount, stats: buildStats() };
			}
			case "upsertServices": {
				const upsertedCount = core.upsertServices(payload.services);
				if (upsertedCount > 0) {
					await appendDeltaToOpfs(FRAME_TAG_UPSERT_SERVICES, payload.services);
				}
				return { kind: "upsert", upsertedCount, stats: buildStats() };
			}
			case "deleteTombstones": {
				const deletedCount = core.deleteTombstones(payload.tombstones);
				if (deletedCount > 0) {
					await appendDeltaToOpfs(FRAME_TAG_DELETE_TOMBSTONES, payload.tombstones);
				}
				return { kind: "delete", deletedCount, stats: buildStats() };
			}
			case "searchPatients": {
				const items = core.searchPatients(payload.query, payload.limit);
				return { kind: "patients", items };
			}
			case "searchServices": {
				const items = core.searchServices(payload.query, payload.limit);
				return { kind: "services", items };
			}
			case "exportSnapshot": {
				return { kind: "snapshot", snapshot: core.exportSnapshot() };
			}
			case "getStats": {
				return { kind: "stats", stats: buildStats() };
			}
			case "compact": {
				core.compact();
				await rewriteFullSnapshotToOpfs();
				return { kind: "stats", stats: buildStats() };
			}
			case "clear": {
				core.clear();
				if (backing.syncHandle) {
					backing.syncHandle.truncate(0);
					const header = encodeOpfsMagicHeader();
					backing.syncHandle.write(header, { at: 0 });
					backing.syncHandle.flush();
					backing.journalOffset = header.byteLength;
				} else if (backing.mode === "opfs_writable" && backing.fileHandle?.createWritable) {
					const header = encodeOpfsMagicHeader();
					const writable = await backing.fileHandle.createWritable();
					await writable.write(header);
					await writable.close();
					backing.journalOffset = header.byteLength;
				} else {
					backing.journalOffset = 0;
				}
				return { kind: "void" };
			}
			case "close": {
				if (backing.syncHandle) {
					try {
						backing.syncHandle.flush();
						backing.syncHandle.close();
					} catch (closeErr: unknown) {
						logger.debug("[SqliteWorker] Close syncHandle warning:", closeErr);
					}
					backing.syncHandle = null;
				}
				initialized = false;
				return { kind: "void" };
			}
		}
	};
}

interface DedicatedWorkerScopeLike {
	postMessage(message: SqliteWorkerResponseEnvelope): void;
	addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

function isWorkerScope(val: unknown): val is DedicatedWorkerScopeLike {
	const workerGlobalCtor: unknown = Reflect.get(globalThis, "WorkerGlobalScope");
	if (typeof workerGlobalCtor !== "function") return false;
	if (typeof val !== "object" || val === null) return false;
	return (
		val instanceof workerGlobalCtor &&
		"postMessage" in val &&
		typeof val.postMessage === "function" &&
		"addEventListener" in val &&
		typeof val.addEventListener === "function"
	);
}

const maybeWorkerSelf: unknown = typeof self !== "undefined" ? self : undefined;
if (isWorkerScope(maybeWorkerSelf)) {
	const workerScope = maybeWorkerSelf;
	const handleMessage = createSqliteWorkerMessageHandler({ workerActive: true });

	workerScope.addEventListener("message", (event: MessageEvent) => {
		const raw: unknown = event.data;
		if (!isSqliteWorkerRequestEnvelope(raw)) return;
		const req: SqliteWorkerRequestEnvelope = raw;

		void handleMessage(req.payload)
			.then((data) => {
				const okResp: SqliteWorkerResponseEnvelope = {
					requestId: req.requestId,
					ok: true,
					data,
				};
				workerScope.postMessage(okResp);
			})
			.catch((err: unknown) => {
				const errResp: SqliteWorkerResponseEnvelope = {
					requestId: req.requestId,
					ok: false,
					error: err instanceof Error ? err.message : String(err),
				};
				workerScope.postMessage(errResp);
			});
	});
}
