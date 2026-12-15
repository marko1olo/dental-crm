import {
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	resetGlobalClockSkew,
	syncPushBatchRequestSchema,
} from "@dental/shared";
import { resetOfflineDbConnection } from "../../index";
import { type MockIDBDatabase, setupMockIndexedDb } from "./mockIdb";

export interface StressTestEnv {
	getDb: () => MockIDBDatabase | null;
	getLocalStorageMap: () => Map<string, string>;
	cleanup: () => void;
}

export function setupStressTestEnv(): StressTestEnv {
	resetGlobalClockSkew();
	resetOfflineDbConnection();
	const localStorageMap = new Map<string, string>();
	const mockDbHolder = setupMockIndexedDb();
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");

	const mockLocalStorage = {
		getItem: (key: string) => localStorageMap.get(key) ?? null,
		setItem: (key: string, val: string) => localStorageMap.set(key, String(val)),
		removeItem: (key: string) => localStorageMap.delete(key),
		clear: () => localStorageMap.clear(),
		get length() { return localStorageMap.size; },
		key: (i: number) => Array.from(localStorageMap.keys())[i] ?? null,
	};

	Object.defineProperty(globalThis, "window", {
		value: {
			indexedDB: mockDbHolder.mockIndexedDb,
			localStorage: mockLocalStorage,
			location: { hostname: "clinic.local" },
			dispatchEvent: () => true,
		},
		configurable: true,
		writable: true,
	});

	const cleanup = () => {
		resetGlobalClockSkew();
		resetOfflineDbConnection();
		if (originalWindowDesc) {
			Object.defineProperty(globalThis, "window", originalWindowDesc);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	};

	return {
		getDb: mockDbHolder.getDb,
		getLocalStorageMap: () => localStorageMap,
		cleanup,
	};
}

export function createMockFetch(
	handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
): typeof fetch {
	const wrapped = (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
		handler(input, init);
	return Object.assign(wrapped, {
		preconnect: (_url: string | URL) => undefined,
	});
}

export function buildSyncBatchSuccessResponse(
	init?: RequestInit,
	options?: {
		entityIdOverride?: string;
		onMutation?: (mutation: SyncPushBatchRequest["mutations"][number]) => void;
	},
): Response {
	const rawBody: unknown = JSON.parse(String(init?.body || "{}"));
	const parsed = syncPushBatchRequestSchema.safeParse(rawBody);
	if (!parsed.success) {
		throw new Error(`Invalid sync batch request in test: ${parsed.error.message}`);
	}

	const nowIso = new Date().toISOString();
	const results: SyncPushBatchResponse["results"] = parsed.data.mutations.map((m) => {
		options?.onMutation?.(m);
		return {
			mutationId: m.mutationId,
			idempotencyKey: m.idempotencyKey,
			status: "applied",
			entityKind: m.entityKind,
			entityId: options?.entityIdOverride ?? m.entityId,
			appliedAt: nowIso,
		};
	});

	const responsePayload: SyncPushBatchResponse = {
		syncBatchId: parsed.data.syncBatchId,
		processedCount: results.length,
		appliedCount: results.length,
		duplicateCount: 0,
		mergedCount: 0,
		rejectedCount: 0,
		results,
		serverTime: nowIso,
	};

	return new Response(JSON.stringify(responsePayload), {
		status: 200,
		headers: { "Content-Type": "application/json" },
	});
}
