import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import aiSecretsBridge from "../src/aiSecretsAndConnectivityBridge.cjs";
import autoBackupVaultRunner from "../src/autoBackupVaultRunner.cjs";
import { createBranchCacheLeaseDaemon } from "../src/branchCacheLeaseDaemon.cjs";
import { DiskSpaceSentinel } from "../src/diskSpaceSentinel.cjs";

const tempDirs = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function captureIntervals() {
	const realSetInterval = globalThis.setInterval;
	const realClearInterval = globalThis.clearInterval;
	const created = [];
	const cleared = [];

	globalThis.setInterval = (fn, ms, ...args) => {
		const handle = {
			fn,
			ms,
			args,
			unreffed: false,
			cleared: false,
			unref() {
				handle.unreffed = true;
				return handle;
			},
		};
		created.push(handle);
		return handle;
	};
	globalThis.clearInterval = (handle) => {
		if (handle && typeof handle === "object" && "unreffed" in handle) {
			handle.cleared = true;
			cleared.push(handle);
			return;
		}
		realClearInterval(handle);
	};

	return {
		created,
		cleared,
		restore() {
			globalThis.setInterval = realSetInterval;
			globalThis.clearInterval = realClearInterval;
		},
	};
}

function createDeferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Electron 4 daemon setInterval lifecycle: unref, double-start, inFlight overlap, stop, error safety", () => {
	it("1. aiSecretsAndConnectivityBridge.createOnlineManifestSyncWatcher", async () => {
		const spy = captureIntervals();
		const gate = createDeferred();
		let probeCalls = 0;
		let wanCalls = 0;

		try {
			const watcher = aiSecretsBridge.createOnlineManifestSyncWatcher({
				allowShortIntervalForTest: true,
				intervalMs: 25,
				probeOnlineFn: async () => {
					probeCalls += 1;
					if (probeCalls === 1) {
						await gate.promise;
					}
					return true;
				},
				onOnlineRecovered: async () => {
					throw new Error("simulated manifest failure");
				},
				onWanRecovered: async () => {
					wanCalls += 1;
				},
			});

			watcher.start();
			watcher.start(); // double-start must NOT create a second interval
			assert.equal(spy.created.length, 1);
			assert.equal(spy.created[0].unreffed, true);

			// Overlapping tick while initial checkOnce() is still awaiting gate
			spy.created[0].fn();
			const skipped = await watcher.checkOnce();
			assert.equal(skipped.skipped, true);
			assert.equal(skipped.reason, "in_flight");
			assert.equal(probeCalls, 1);

			// Stop while initial probe is in-flight prevents post-stop callbacks
			watcher.stop();
			watcher.stop(); // double-stop safe
			assert.equal(spy.created[0].cleared, true);
			assert.equal(spy.cleared.length, 1);

			gate.resolve();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(wanCalls, 0, "onWanRecovered must not run after stop()");

			// Restart resets stopped flag and catches callback errors without unhandledRejection
			watcher.start();
			assert.equal(spy.created.length, 2);
			assert.equal(spy.created[1].unreffed, true);
			await new Promise((r) => setTimeout(r, 15));
			watcher.stop();
			assert.equal(spy.created[1].cleared, true);
		} finally {
			spy.restore();
		}
	});

	it("2. autoBackupVaultRunner.createAutoBackupScheduler", async () => {
		const spy = captureIntervals();
		const gate = createDeferred();
		let cycleCalls = 0;
		let offsiteCalls = 0;

		try {
			const scheduler = autoBackupVaultRunner.createAutoBackupScheduler({
				nodeRole: "solo_local",
				allowShortIntervalForTest: true,
				intervalMs: 25,
				deltaIntervalMs: 60_000,
				runBackupCycleFn: async () => {
					cycleCalls += 1;
					if (cycleCalls === 1) {
						await gate.promise;
						return { success: true };
					}
					throw new Error("simulated backup cycle error");
				},
				triggerOffsitePushFn: async () => {
					offsiteCalls += 1;
					return { ok: true };
				},
			});

			scheduler.start();
			scheduler.start(); // double-start must NOT create a second interval
			assert.equal(spy.created.length, 1);
			assert.equal(spy.created[0].unreffed, true);

			// Trigger first tick, then trigger overlapping tick while gate is pending
			spy.created[0].fn();
			spy.created[0].fn();
			assert.equal(cycleCalls, 1, "inFlight guard must block overlapping backup cycle");

			// Stop while backup is in-flight prevents post-stop offsite push
			scheduler.stop();
			scheduler.stop(); // double-stop safe
			assert.equal(spy.created[0].cleared, true);
			assert.equal(spy.cleared.length, 1);

			gate.resolve();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(offsiteCalls, 0, "offsite push must not run after stop()");

			// Restart handles thrown error safely without crashing or leaking inFlight
			scheduler.start();
			assert.equal(spy.created.length, 2);
			assert.equal(spy.created[1].unreffed, true);
			spy.created[1].fn();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(cycleCalls, 2);
			scheduler.stop();
			assert.equal(spy.created[1].cleared, true);
		} finally {
			spy.restore();
		}
	});

	it("3. branchCacheLeaseDaemon.createBranchCacheLeaseDaemon", async () => {
		const spy = captureIntervals();
		const userDataDir = makeTempDir("dente-lease-interval-");
		const gate = createDeferred();
		let fetchCalls = 0;

		try {
			const daemon = createBranchCacheLeaseDaemon({
				userDataDir,
				cloudApiBaseUrl: "http://127.0.0.1:49999",
				clinicId: "clinic-1",
				deviceId: "dev-1",
				legalInn: "7701234567",
				authToken: "tok",
				refreshIntervalMs: 50,
				fetchFn: async () => {
					fetchCalls += 1;
					await gate.promise;
					return {
						ok: true,
						status: 200,
						async json() {
							return {
								lease: {
									leaseId: "lease-1",
									leaseEpoch: 1,
									clinicId: "clinic-1",
									deviceId: "dev-1",
									legalInn: "7701234567",
									expiresAt: new Date(Date.now() + 3600_000).toISOString(),
									escrowReserves: [],
								},
							};
						},
					};
				},
			});

			daemon.start();
			daemon.start(); // double-start guard
			assert.equal(spy.created.length, 1);
			assert.equal(spy.created[0].unreffed, true);

			// Seed a pending settlement so onWanRecovered awaits settle before refresh
			const pendingRes = daemon.onWanRecovered();
			spy.created[0].fn(); // overlapping interval tick must skip
			const busyRes = await daemon.onWanRecovered();
			assert.equal(busyRes.skipped, true);
			assert.equal(busyRes.reason, "daemon_busy");
			assert.equal(fetchCalls, 1);

			daemon.stop();
			daemon.stop(); // double-stop safe
			assert.equal(spy.created[0].cleared, true);
			assert.equal(spy.cleared.length, 1);

			gate.resolve();
			await pendingRes;
			const afterStop = await daemon.onWanRecovered();
			assert.equal(afterStop.skipped, true);
			assert.equal(afterStop.reason, "stopped");
		} finally {
			spy.restore();
		}
	});

	it("4. diskSpaceSentinel.DiskSpaceSentinel", async () => {
		const spy = captureIntervals();
		const targetDir = makeTempDir("dente-disk-interval-");
		const gate = createDeferred();
		let statCalls = 0;
		const transitions = [];

		try {
			const sentinel = new DiskSpaceSentinel({
				targetDir,
				pollIntervalMs: 50,
				statfsFn: async () => {
					statCalls += 1;
					if (statCalls === 1) {
						await gate.promise;
						return { bsize: 4096, bavail: 100 }; // critical
					}
					throw new Error("simulated ENOENT statfs error");
				},
			});
			sentinel.subscribe((snap) => transitions.push(snap.level));

			sentinel.start();
			sentinel.start(); // double-start guard
			assert.equal(spy.created.length, 1);
			assert.equal(spy.created[0].unreffed, true);

			// Overlapping tick while first statfs probe is still pending
			const firstPromise = sentinel.checkNow();
			spy.created[0].fn();
			const coalescedPromise = sentinel.checkNow();
			assert.equal(statCalls, 1, "inFlight guard must prevent parallel statfs probes");

			// Stop prevents listener notification after shutdown
			sentinel.stop();
			sentinel.stop(); // double-stop safe
			assert.equal(spy.created[0].cleared, true);
			assert.equal(spy.cleared.length, 1);

			gate.resolve();
			const [r1, r2] = await Promise.all([firstPromise, coalescedPromise]);
			assert.equal(r1.level, "critical");
			assert.equal(r2.level, "critical");
			assert.deepEqual(transitions, [], "listeners must not fire after stop()");

			// Restart handles statfs errors safely without unhandledRejection
			sentinel.start();
			assert.equal(spy.created.length, 2);
			assert.equal(spy.created[1].unreffed, true);
			spy.created[1].fn();
			await new Promise((r) => setTimeout(r, 15));
			assert.equal(statCalls, 2);
			sentinel.stop();
			assert.equal(spy.created[1].cleared, true);
		} finally {
			spy.restore();
		}
	});
});
