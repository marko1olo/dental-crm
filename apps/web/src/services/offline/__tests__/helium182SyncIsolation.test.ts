import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	buildChairsideDraftKey,
	executeStaffLogoutBarrier,
} from "../../../lib/chairsideSessionBarrier";
import { useOfflineStore } from "../../../store/offlineStore";
import { SyncEngine } from "../../sync/syncEngine";
import { LanMeshReplicationService } from "../lanMeshReplicationService";
import { saveToLocalStorageSafe } from "../storage/idbLocalStorageFallback";
import { inMemoryMutationsMap } from "../storage/idbMemory";
import {
	enqueueOfflineMutation,
	getOfflineMutationById,
	getPendingOfflineMutations,
	recoverStaleSyncingMutations,
	updateOfflineMutationStatus,
} from "../storage/syncQueue";
import { resetOfflineDbConnection } from "../storage/idbDatabase";
import { executeDrainOutbox } from "../sync/syncDrainQueue";

describe("Helium-182 Web offline recovery, LAN mesh auth, org isolation & backoff", () => {
	const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
	const originalLsDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	let storageMap = new Map<string, string>();
	let quotaBlockPrefix: string | null = null;

	beforeEach(() => {
		resetOfflineDbConnection();
		storageMap = new Map<string, string>();
		quotaBlockPrefix = null;
		const mockLs = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => {
				if (quotaBlockPrefix && k.includes(quotaBlockPrefix)) {
					throw new Error("QuotaExceededError");
				}
				storageMap.set(k, String(v));
			},
			removeItem: (k: string) => {
				storageMap.delete(k);
			},
			clear: () => storageMap.clear(),
			get length() {
				return storageMap.size;
			},
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
		};
		Object.defineProperty(globalThis, "localStorage", {
			value: mockLs,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				localStorage: mockLs,
				location: { hostname: "clinic.local", search: "", hash: "#schedule" },
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		resetOfflineDbConnection();
		if (originalWindowDesc) Object.defineProperty(globalThis, "window", originalWindowDesc);
		else delete (globalThis as { window?: unknown }).window;
		if (originalLsDesc) Object.defineProperty(globalThis, "localStorage", originalLsDesc);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	});

	it("1. idbMutationRecovery uses syncingStartedAtMs instead of creation timestampMs", async () => {
		const twoMinAgoIso = new Date(Date.now() - 120_000).toISOString();
		const freshSync = await enqueueOfflineMutation({
			entityType: "visit",
			entityId: "v-1",
			payload: { note: "active" },
			timestamp: twoMinAgoIso,
			organizationId: "org-a",
		});
		await updateOfflineMutationStatus(freshSync.mutationId, "syncing");

		const stuckSync = await enqueueOfflineMutation({
			entityType: "visit",
			entityId: "v-2",
			payload: { note: "stuck" },
			timestamp: twoMinAgoIso,
			organizationId: "org-a",
		});
		await updateOfflineMutationStatus(stuckSync.mutationId, "syncing");
		const stuckMem = inMemoryMutationsMap.get(stuckSync.mutationId);
		assert.ok(stuckMem);
		stuckMem.syncingStartedAtMs = Date.now() - 65_000;

		const recovered = await recoverStaleSyncingMutations(60_000);
		assert.equal(recovered, 1);
		assert.equal(inMemoryMutationsMap.get(freshSync.mutationId)?.status, "syncing");
		assert.equal(inMemoryMutationsMap.get(stuckSync.mutationId)?.status, "pending");
	});

	it("2. idbMutationCrud hides mutations without organizationId from scoped tenant queries", async () => {
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-no-org",
			payload: { fullName: "Unscoped" },
		});
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-org-a",
			payload: { fullName: "Tenant A" },
			organizationId: "org-a",
		});

		const orgAPending = await getPendingOfflineMutations({ organizationId: "org-a" });
		assert.equal(orgAPending.length, 1);
		assert.equal(orgAPending[0]?.entityId, "p-org-a");
		const orgBPending = await getPendingOfflineMutations({ organizationId: "org-b" });
		assert.equal(orgBPending.length, 0);
	});

	it("3. lanMeshReplicationService sends Authorization, holds vectorClock on 500, and applies rejected/quarantined/conflict_resolved", async () => {
		storageMap.set("dente_staff_token", "staff-mesh-jwt-123");
		const mRejected = await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-rej",
			payload: { a: 1 },
			organizationId: "org-mesh",
		});
		const mQuar = await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-quar",
			payload: { a: 2 },
			organizationId: "org-mesh",
		});
		const mResolved = await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-res",
			payload: { a: 3 },
			organizationId: "org-mesh",
		});

		const mesh = new LanMeshReplicationService();
		mesh.configure({ organizationId: "org-mesh", nodeRole: "doctor_tablet" });
		const peer = {
			nodeId: "peer-1",
			role: "primary_server" as const,
			name: "Primary",
			organizationId: "org-mesh",
			baseUrl: "http://127.0.0.1:4100",
			ipAddresses: ["127.0.0.1"],
			port: 4100,
			lastSeenIso: new Date().toISOString(),
			status: "online" as const,
		};

		const clockBefore = mesh.getVectorClock();
		let seenAuthHeader: string | null = null;
		const failRes = await mesh.replicateWithPeer(peer, {
			fetchImpl: async (_url, init) => {
				const hdrs = new Headers(init?.headers);
				seenAuthHeader = hdrs.get("Authorization");
				return new Response("boom", { status: 500 });
			},
		});
		assert.equal(failRes, null);
		assert.equal(seenAuthHeader, "Bearer staff-mesh-jwt-123");
		assert.deepEqual(mesh.getVectorClock(), clockBefore, "vectorClock must NOT advance on HTTP 500");

		const okRes = await mesh.replicateWithPeer(peer, {
			fetchImpl: async () =>
				new Response(
					JSON.stringify({
						exchangeId: "ex-1",
						responderNodeId: "peer-1",
						responderVectorClock: { "peer-1": 5 },
						processedMutationsCount: 3,
						appliedMutationsCount: 0,
						mergedMutationsCount: 1,
						duplicateMutationsCount: 0,
						returnMutations: [],
						results: [
							{
								mutationId: mRejected.mutationId,
								idempotencyKey: mRejected.idempotencyKey,
								status: "rejected",
								entityKind: "patient",
								entityId: "p-rej",
								appliedAt: new Date().toISOString(),
								error: "Temporary failure",
							},
							{
								mutationId: mQuar.mutationId,
								idempotencyKey: mQuar.idempotencyKey,
								status: "quarantined",
								entityKind: "patient",
								entityId: "p-quar",
								appliedAt: new Date().toISOString(),
								error: "Schema mismatch",
							},
							{
								mutationId: mResolved.mutationId,
								idempotencyKey: mResolved.idempotencyKey,
								status: "conflict_resolved",
								entityKind: "patient",
								entityId: "p-res",
								appliedAt: new Date().toISOString(),
							},
						],
						responderTime: new Date().toISOString(),
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});
		assert.ok(okRes !== null);
		assert.equal(inMemoryMutationsMap.get(mRejected.mutationId)?.status, "failed");
		assert.equal(inMemoryMutationsMap.get(mQuar.mutationId)?.status, "quarantined");
		// synced mutations are cleared by clearSyncedOfflineMutations()
		assert.equal(await getOfflineMutationById(mResolved.mutationId), null);
		assert.equal(mesh.getVectorClock()["peer-1"], 5);
	});

	it("4. syncEngine keeps lastSyncTimestampIso unchanged and emits sync_error on !pullRes.ok", async () => {
		const engine = new SyncEngine({
			organizationId: "org-sync-1",
			autoSyncOnReconnect: false,
		});
		const events: Array<{ type: string; data: unknown }> = [];
		engine.subscribe((ev) => events.push(ev));

		await engine.syncBidirectional({
			fetchImpl: async () =>
				new Response(
					JSON.stringify({ serverTime: "2026-12-01T10:00:00.000Z", latestSeqId: 10 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});
		assert.equal(engine.getProgressState().lastSyncTimestampIso, "2026-12-01T10:00:00.000Z");
		assert.equal(storageMap.get("dente_last_sync_timestamp_v1:org-sync-1"), "2026-12-01T10:00:00.000Z");

		await engine.syncBidirectional({
			fetchImpl: async () => new Response("server down", { status: 503 }),
		});
		assert.equal(engine.getProgressState().lastSyncTimestampIso, "2026-12-01T10:00:00.000Z");
		assert.match(engine.getProgressState().lastSyncError || "", /503/);
		assert.ok(events.some((e) => e.type === "sync_error"));
		engine.destroy();
	});

	it("5. chairsideSessionBarrier never uses default_org and wipes in-memory outbox on logout", async () => {
		assert.equal(buildChairsideDraftKey("", "staff-1", "visit-1").includes("default_org"), false);
		await enqueueOfflineMutation({
			entityType: "patient",
			entityId: "p-leak",
			payload: { secret: true },
			organizationId: "org-logout",
		});
		assert.equal(inMemoryMutationsMap.size, 1);

		await executeStaffLogoutBarrier({ organizationId: "org-logout" });
		assert.equal(inMemoryMutationsMap.size, 0);
	});

	it("6. idbLocalStorageFallback preserves direct key on chunk quota failure & offlineStore/syncDrainQueue handle backoff", async () => {
		storageMap.set("big_key", "PREVIOUS_DIRECT_VALUE");
		quotaBlockPrefix = "big_key__chk_1";
		const oversized = "x".repeat(600 * 1024);
		const saved = saveToLocalStorageSafe("big_key", oversized);
		assert.equal(saved, false);
		assert.equal(storageMap.get("big_key"), "PREVIOUS_DIRECT_VALUE");
		assert.equal(storageMap.get("big_key__chk_0"), undefined);

		// offlineStore sets lastSyncError on partial failure and scopes pending queue
		useOfflineStore.setState({
			networkState: { isOnline: true, isLan: false, tier: "cloud", lastCheckedAt: Date.now() },
			activeOrganizationId: "org-store-1",
		});
		const m1 = await enqueueOfflineMutation({ entityType: "visit", entityId: "v-s1", payload: {}, organizationId: "org-store-1" });
		await enqueueOfflineMutation({ entityType: "visit", entityId: "v-s2", payload: {}, organizationId: "org-store-1" });
		const res = await useOfflineStore.getState().syncOutbox(async (mut) => mut.mutationId === m1.mutationId);
		assert.equal(res.syncedCount, 1);
		assert.equal(res.failedCount, 1);
		assert.match(useOfflineStore.getState().lastSyncError || "", /1/);

		// syncDrainQueue skips failed mutation before nextRetryAtMs and quarantines after 10 retries
		const drainSkip = await executeDrainOutbox(
			{
				organizationId: "org-store-1",
				fetchImpl: async () => {
					throw new Error("SHOULD_NOT_STORM_BEFORE_BACKOFF");
				},
			},
			() => {},
		);
		assert.equal(drainSkip.processedCount, 0);

		const targetM = await enqueueOfflineMutation({ entityType: "visit", entityId: "v-ex", payload: {}, organizationId: "org-store-2" });
		for (let i = 0; i < 10; i++) {
			await updateOfflineMutationStatus(targetM.mutationId, "failed", `err-${i}`);
		}
		const drainQuar = await executeDrainOutbox({ organizationId: "org-store-2" }, () => {});
		assert.equal(drainQuar.quarantinedCount, 1);
		assert.equal(inMemoryMutationsMap.get(targetM.mutationId)?.status, "quarantined");
	});
});
