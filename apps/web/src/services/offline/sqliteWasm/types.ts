import type { CachedPatientCard, PriceList804nItem } from "../types";

export const SQLITE_SEARCH_ROUTING_THRESHOLD = 2000;

export type SqliteStorageBackendMode =
	| "opfs_sync_access_handle"
	| "opfs_writable"
	| "idb_fallback"
	| "memory_fallback";

export interface SqliteIndexedPatientRecord {
	readonly patientId: string;
	readonly fullName: string;
	readonly phone?: string | undefined;
	readonly birthDate?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly card043?: CachedPatientCard["card043"] | undefined;
	readonly odontogram?: Record<string, unknown> | undefined;
	readonly cachedAt?: string | undefined;
	readonly cachedAtMs?: number | undefined;
}

export interface SqliteIndexedServiceRecord extends PriceList804nItem {
	readonly id?: string | undefined;
	readonly title?: string | undefined;
	readonly organizationId?: string | undefined;
}

export interface SqliteTombstoneInput {
	readonly entityKind: string;
	readonly entityId: string;
}

export interface SqliteIndexStats {
	readonly initialized: boolean;
	readonly organizationId: string;
	readonly backendMode: SqliteStorageBackendMode;
	readonly opfsSupported: boolean;
	readonly workerActive: boolean;
	readonly patientsCount: number;
	readonly servicesCount: number;
	readonly tombstonesAppliedCount: number;
	readonly deletedSlotsCount: number;
	readonly journalBytes: number;
}

export interface SqliteOpfsSnapshotPayload {
	readonly patients: SqliteIndexedPatientRecord[];
	readonly services: SqliteIndexedServiceRecord[];
}

export interface OpfsSyncAccessHandleLike {
	getSize(): number;
	read(buffer: ArrayBufferView, options?: { readonly at?: number | undefined }): number;
	write(buffer: ArrayBufferView, options?: { readonly at?: number | undefined }): number;
	truncate(newSize: number): void;
	flush(): void;
	close(): void;
}

export interface OpfsWritableStreamLike {
	write(data: Uint8Array | ArrayBuffer | string): Promise<void>;
	close(): Promise<void>;
}

export interface OpfsFileHandleLike {
	createSyncAccessHandle?: (() => Promise<OpfsSyncAccessHandleLike>) | undefined;
	createWritable?: (() => Promise<OpfsWritableStreamLike>) | undefined;
	getFile?: (() => Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>) | undefined;
}

export interface OpfsDirectoryHandleLike {
	getDirectoryHandle?(
		name: string,
		options?: { readonly create?: boolean | undefined },
	): Promise<OpfsDirectoryHandleLike>;
	getFileHandle(
		name: string,
		options?: { readonly create?: boolean | undefined },
	): Promise<OpfsFileHandleLike>;
}

export interface OpfsStorageManagerLike {
	getDirectory(): Promise<OpfsDirectoryHandleLike>;
}

export function isRecordObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isOpfsSyncAccessHandle(value: unknown): value is OpfsSyncAccessHandleLike {
	if (!isRecordObject(value)) return false;
	return (
		typeof value.getSize === "function" &&
		typeof value.read === "function" &&
		typeof value.write === "function" &&
		typeof value.truncate === "function" &&
		typeof value.flush === "function" &&
		typeof value.close === "function"
	);
}

export function isOpfsFileHandle(value: unknown): value is OpfsFileHandleLike {
	if (!isRecordObject(value)) return false;
	return (
		typeof value.createSyncAccessHandle === "function" ||
		typeof value.createWritable === "function" ||
		typeof value.getFile === "function"
	);
}

export function isOpfsDirectoryHandle(value: unknown): value is OpfsDirectoryHandleLike {
	if (!isRecordObject(value)) return false;
	return typeof value.getFileHandle === "function";
}

export function isOpfsStorageManager(value: unknown): value is OpfsStorageManagerLike {
	if (!isRecordObject(value)) return false;
	return typeof value.getDirectory === "function";
}

export type SqliteWorkerRequestPayload =
	| {
			readonly type: "init";
			readonly organizationId: string;
	  }
	| {
			readonly type: "hydrateSnapshot";
			readonly snapshot: SqliteOpfsSnapshotPayload;
			readonly backendModeOverride?: SqliteStorageBackendMode | undefined;
	  }
	| {
			readonly type: "upsertPatients";
			readonly patients: readonly SqliteIndexedPatientRecord[];
	  }
	| {
			readonly type: "upsertServices";
			readonly services: readonly SqliteIndexedServiceRecord[];
	  }
	| {
			readonly type: "deleteTombstones";
			readonly tombstones: readonly SqliteTombstoneInput[];
	  }
	| {
			readonly type: "searchPatients";
			readonly query: string;
			readonly limit?: number | undefined;
	  }
	| {
			readonly type: "searchServices";
			readonly query: string;
			readonly limit?: number | undefined;
	  }
	| {
			readonly type: "exportSnapshot";
	  }
	| {
			readonly type: "getStats";
	  }
	| {
			readonly type: "compact";
	  }
	| {
			readonly type: "clear";
	  }
	| {
			readonly type: "close";
	  };

export interface SqliteWorkerRequestEnvelope {
	readonly requestId: number;
	readonly payload: SqliteWorkerRequestPayload;
}

export type SqliteWorkerResponseData =
	| { readonly kind: "stats"; readonly stats: SqliteIndexStats }
	| { readonly kind: "upsert"; readonly upsertedCount: number; readonly stats: SqliteIndexStats }
	| { readonly kind: "delete"; readonly deletedCount: number; readonly stats: SqliteIndexStats }
	| { readonly kind: "patients"; readonly items: CachedPatientCard[] }
	| { readonly kind: "services"; readonly items: PriceList804nItem[] }
	| { readonly kind: "snapshot"; readonly snapshot: SqliteOpfsSnapshotPayload }
	| { readonly kind: "void" };

export type SqliteWorkerResponseEnvelope =
	| {
			readonly requestId: number;
			readonly ok: true;
			readonly data: SqliteWorkerResponseData;
	  }
	| {
			readonly requestId: number;
			readonly ok: false;
			readonly error: string;
	  };

export function isSqliteWorkerResponseEnvelope(
	value: unknown,
): value is SqliteWorkerResponseEnvelope {
	if (!isRecordObject(value)) return false;
	return typeof value.requestId === "number" && typeof value.ok === "boolean";
}

export function isSqliteWorkerRequestEnvelope(
	value: unknown,
): value is SqliteWorkerRequestEnvelope {
	if (!isRecordObject(value)) return false;
	if (typeof value.requestId !== "number") return false;
	return isRecordObject(value.payload) && typeof value.payload.type === "string";
}
