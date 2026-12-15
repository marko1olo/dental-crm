import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
	enqueueOfflineMutation,
	getPendingOfflineMutations,
	offlineSyncService,
} from "../../index";
import { buildSyncBatchSuccessResponse, createMockFetch, setupStressTestEnv } from "./testEnvironment";

describe("STRESS 19: Browser visibilitychange & focus event handlers", () => {
	let env: ReturnType<typeof setupStressTestEnv>;
	beforeEach(() => { env = setupStressTestEnv(); });
	afterEach(() => { env.cleanup(); });

	test("Trigger automatic immediate outbox drain upon tab focus", async () => {
		const orgId = "org-visibility-test-19";

		await enqueueOfflineMutation({ entityType: "DIARY_043_DRAFT", entityId: "vis-1", payload: { a: 1 }, organizationId: orgId });
		await enqueueOfflineMutation({ entityType: "ODONTOGRAM_STATUS", entityId: "vis-2", payload: { a: 2 }, organizationId: orgId });
		await enqueueOfflineMutation({ entityType: "DOCUMENT_DRAFT", entityId: "vis-3", payload: { a: 3 }, organizationId: orgId });

		let drainExecuted = false;
		let syncedMutationCount = 0;
		const mockGatewayFetch = createMockFetch(async (_url, init) => {
			drainExecuted = true;
			return buildSyncBatchSuccessResponse(init, {
				onMutation: () => {
					syncedMutationCount++;
				},
			});
		});

		const documentListeners = new Map<string, () => void>();
		const windowListeners = new Map<string, () => void>();
		const mockDoc = {
			visibilityState: "visible",
			addEventListener: (event: string, fn: () => void) => { documentListeners.set(event, fn); },
			removeEventListener: (event: string) => { documentListeners.delete(event); },
		};

		const prevDocDesc = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", {
			value: mockDoc,
			configurable: true,
			writable: true,
		});
		const prevWinValue: unknown = Reflect.get(globalThis, "window");
		const baseWin = typeof prevWinValue === "object" && prevWinValue !== null ? prevWinValue : {};
		Object.defineProperty(globalThis, "window", {
			value: {
				...baseWin,
				addEventListener: (event: string, fn: () => void) => { windowListeners.set(event, fn); },
				removeEventListener: (event: string) => { windowListeners.delete(event); },
			},
			configurable: true,
			writable: true,
		});
		const prevFetch = globalThis.fetch;
		globalThis.fetch = mockGatewayFetch;

		try {
			offlineSyncService.cleanupBrowserLifecycleListeners();
			offlineSyncService.initBrowserLifecycleListeners();

			assert.ok(documentListeners.has("visibilitychange"));
			assert.ok(windowListeners.has("focus"));
			assert.ok(windowListeners.has("online"));

			mockDoc.visibilityState = "visible";
			const visHandler = documentListeners.get("visibilitychange");
			assert.ok(visHandler);
			visHandler();

			const deadline = Date.now() + 3000;
			while (syncedMutationCount < 3 && Date.now() < deadline) {
				await new Promise((resolve) => setTimeout(resolve, 50));
			}

			assert.strictEqual(drainExecuted, true);
			assert.strictEqual(syncedMutationCount, 3);
			const pendingAfter = await getPendingOfflineMutations({ organizationId: orgId });
			assert.strictEqual(pendingAfter.length, 0);
		} finally {
			offlineSyncService.cleanupBrowserLifecycleListeners();
			if (prevDocDesc) {
				Object.defineProperty(globalThis, "document", prevDocDesc);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
			globalThis.fetch = prevFetch;
		}
	});
});
