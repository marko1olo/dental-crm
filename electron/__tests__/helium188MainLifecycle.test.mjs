import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import desktopMain from "../main.cjs";
import { ProcessJobObjectGuard } from "../src/processJobObjectGuard.cjs";

const tempDirs = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

function createSpyService(name, events) {
	return {
		start() {
			events.push(`${name}:start`);
		},
		stop() {
			events.push(`${name}:stop`);
		},
	};
}

describe("Helium-188 Electron main.cjs lifecycle wiring", () => {
	it("1. initializeDesktopPidGuard removes stale .pid files, preserves live other-process PID, ignores non-.pid, and handles missing dirs", () => {
		const userDataDir = makeTempDir("dente-h188-pid-");
		const pidDir = path.join(userDataDir, "pids");
		fs.mkdirSync(pidDir, { recursive: true });

		const liveChild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
			stdio: "ignore",
			windowsHide: true,
		});
		try {
			const staleFile = path.join(pidDir, "dente-api-9999999.pid");
			const liveFile = path.join(pidDir, `live-${liveChild.pid}.pid`);
			const unrelatedFile = path.join(pidDir, "keep.txt");
			fs.writeFileSync(staleFile, "9999999\n", "utf8");
			fs.writeFileSync(liveFile, `${liveChild.pid}\n`, "utf8");
			fs.writeFileSync(unrelatedFile, "not-a-pid", "utf8");

			const guard = new ProcessJobObjectGuard();
			const res = desktopMain.initializeDesktopPidGuard({ userDataDir, jobGuard: guard });
			assert.equal(guard.pidDir, pidDir);
			assert.equal(res.scanned, 2);
			assert.equal(res.removed, 1);
			assert.deepEqual(res.reapedPids, []);
			assert.equal(fs.existsSync(staleFile), false);
			assert.equal(fs.existsSync(liveFile), true);
			assert.equal(fs.existsSync(unrelatedFile), true);
		} finally {
			liveChild.kill("SIGTERM");
		}

		// Missing userDataDir must return cleanly without throwing
		const missing = desktopMain.initializeDesktopPidGuard({ userDataDir: null, jobGuard: new ProcessJobObjectGuard() });
		assert.deepEqual(missing, { scanned: 0, removed: 0, reapedPids: [] });

		// Failing guard must be logged and return error metadata without crashing main process
		const warnings = [];
		const broken = desktopMain.initializeDesktopPidGuard({
			userDataDir,
			jobGuard: {
				cleanupStalePidFiles() {
					throw new Error("EACCES pid dir");
				},
			},
			log: {
				info() {},
				warn(msg, meta) {
					warnings.push({ msg, meta });
				},
			},
		});
		assert.equal(broken.removed, 0);
		assert.equal(warnings.length, 1);
		assert.match(String(broken.error), /EACCES pid dir/);
	});

	it("2. startRoleBasedBackgroundServices never starts warm_standby or branch_cache daemons for solo_local, client_workstation, or null roles", async () => {
		for (const nodeRole of ["solo_local", "client_workstation", null]) {
			const userDataDir = makeTempDir(`dente-h188-role-${nodeRole || "null"}-`);
			const events = [];
			let warmCreated = 0;
			let branchCreated = 0;
			let backupCreated = 0;

			const handles = desktopMain.startRoleBasedBackgroundServices({
				userDataDir,
				wsIdentity: { nodeRole, deviceFingerprint: "dev-fp-1" },
				diskSentinelOptions: {
					statfsFn: async () => ({ bsize: 4096, bavail: Math.floor((8 * 1024 * 1024 * 1024) / 4096) }),
					pollIntervalMs: 60_000,
				},
				createWarmStandbyFn: () => {
					warmCreated += 1;
					return createSpyService("warm", events);
				},
				createBranchCacheFn: () => {
					branchCreated += 1;
					return createSpyService("branch", events);
				},
				createBackupSchedulerFn: () => {
					backupCreated += 1;
					return createSpyService("backup", events);
				},
				createManifestWatcherFn: () => createSpyService("manifest", events),
			});

			assert.equal(warmCreated, 0, `warm_standby must not start for role=${String(nodeRole)}`);
			assert.equal(branchCreated, 0, `branch_cache must not start for role=${String(nodeRole)}`);
			assert.equal(handles.warmStandbyDaemon, null);
			assert.equal(handles.branchLeaseDaemon, null);
			assert.ok(handles.diskSentinel, `diskSentinel must start for role=${String(nodeRole)}`);
			assert.equal(backupCreated, nodeRole === "solo_local" ? 1 : 0);

			const stop1 = desktopMain.stopDesktopBackgroundServices(handles);
			assert.ok(stop1.stopped.includes("diskSentinel"));
			assert.ok(stop1.stopped.includes("manifestWatcher"));
			assert.equal(handles.diskSentinel, null);

			// Repeat stop must be completely idempotent
			const stop2 = desktopMain.stopDesktopBackgroundServices(handles);
			assert.deepEqual(stop2.stopped, []);
		}
	});

	it("3. startRoleBasedBackgroundServices wires warm_standby with diskSentinel + optional Ed25519 key and wires branch_cache properly", async () => {
		const events = [];
		const transitions = [];
		let capturedWarmOpts = null;
		let capturedBranchOpts = null;

		const warmDir = makeTempDir("dente-h188-warm-");
		let resolveInitialDisk = null;
		const initialDiskSettled = new Promise((resolve) => {
			resolveInitialDisk = resolve;
		});
		const warmHandles = desktopMain.startRoleBasedBackgroundServices({
			userDataDir: warmDir,
			wsIdentity: {
				nodeRole: "warm_standby",
				clinicServerUrl: "https://dente.local:4443",
				workstationId: "ws-standby-2",
				deviceFingerprint: "fp-warm-2",
			},
			env: { DENTE_SNAPSHOT_PUBLIC_KEY_PEM: "PEM-PUB-TEST", DENTE_STAFF_TOKEN: "tok-w" },
			diskSentinelOptions: {
				statfsFn: async () => ({ bsize: 4096, bavail: Math.floor((1 * 1024 * 1024 * 1024) / 4096) }),
				pollIntervalMs: 60_000,
			},
			onDiskTransition: (snap) => {
				transitions.push(snap.level);
				if (resolveInitialDisk) {
					const fn = resolveInitialDisk;
					resolveInitialDisk = null;
					fn();
				}
			},
			createWarmStandbyFn: (opts) => {
				capturedWarmOpts = opts;
				return createSpyService("warm", events);
			},
			createBranchCacheFn: () => {
				throw new Error("branch_cache must NOT be created for warm_standby");
			},
			createBackupSchedulerFn: () => {
				throw new Error("backupScheduler must NOT be created for warm_standby");
			},
			createManifestWatcherFn: () => createSpyService("manifest", events),
		});

		assert.ok(capturedWarmOpts);
		assert.equal(capturedWarmOpts.nodeId, "ws-standby-2");
		assert.equal(capturedWarmOpts.snapshotPublicKeyPem, "PEM-PUB-TEST");
		assert.equal(capturedWarmOpts.diskSentinel, warmHandles.diskSentinel);
		await initialDiskSettled;
		assert.equal(warmHandles.diskSentinel.shouldPauseHeavyTasks(), true);
		assert.deepEqual(transitions, ["critical"]);
		desktopMain.stopDesktopBackgroundServices(warmHandles);

		// branch_cache starts branchNode + diskSentinel + manifestWatcher, NOT warmStandby or backupScheduler
		const branchDir = makeTempDir("dente-h188-branch-");
		const branchEvents = [];
		const branchHandles = desktopMain.startRoleBasedBackgroundServices({
			userDataDir: branchDir,
			wsIdentity: {
				nodeRole: "branch_cache",
				clinicId: "clinic-br-7",
				clinicServerUrl: "https://cloud.example.ru",
				deviceFingerprint: "fp-br-7",
			},
			env: { DENTE_STAFF_TOKEN: "tok-b" },
			diskSentinelOptions: {
				statfsFn: async () => ({ bsize: 4096, bavail: Math.floor((10 * 1024 * 1024 * 1024) / 4096) }),
				pollIntervalMs: 60_000,
			},
			createWarmStandbyFn: () => {
				throw new Error("warm_standby must NOT be created for branch_cache");
			},
			createBranchCacheFn: (opts) => {
				capturedBranchOpts = opts;
				return createSpyService("branch", branchEvents);
			},
			createBackupSchedulerFn: () => {
				throw new Error("backupScheduler must NOT be created for branch_cache");
			},
			createManifestWatcherFn: () => createSpyService("manifest", branchEvents),
		});

		assert.equal(capturedBranchOpts.clinicId, "clinic-br-7");
		assert.equal(capturedBranchOpts.deviceId, "fp-br-7");
		assert.equal(branchHandles.backupScheduler, null);
		assert.ok(branchEvents.includes("branch:start"));
		assert.equal(branchEvents.includes("backup:start"), false);
		assert.ok(branchEvents.includes("manifest:start"));

		// Verify stop continues stopping remaining handles even if one throws
		const warnings = [];
		branchHandles.branchLeaseDaemon = {
			stop() {
				throw new Error("stop boom");
			},
		};
		const stopRes = desktopMain.stopDesktopBackgroundServices(branchHandles, {
			warn(msg, meta) {
				warnings.push({ msg, meta });
			},
		});
		assert.ok(stopRes.stopped.includes("diskSentinel"));
		assert.equal(stopRes.stopped.includes("backupScheduler"), false);
		assert.ok(stopRes.stopped.includes("manifestWatcher"));
		assert.equal(warnings.length, 1);
		assert.equal(branchHandles.branchLeaseDaemon, null);
	});

	it("4. COOP/COEP/CORP isolation headers remain enforced strictly on clinic app origin", () => {
		const allowedOrigins = new Set(["http://127.0.0.1:4100"]);
		const localHeaders = desktopMain.applyAppOriginIsolationHeaders(
			"http://127.0.0.1:4100/assets/app.js",
			{ "Content-Type": ["application/javascript"] },
			allowedOrigins,
		);
		assert.deepEqual(localHeaders["Cross-Origin-Opener-Policy"], ["same-origin"]);
		assert.deepEqual(localHeaders["Cross-Origin-Embedder-Policy"], ["require-corp"]);
		assert.deepEqual(localHeaders["Cross-Origin-Resource-Policy"], ["same-origin"]);
		assert.deepEqual(localHeaders["Cache-Control"], ["public, max-age=31536000, immutable"]);

		const extHeaders = desktopMain.applyAppOriginIsolationHeaders(
			"https://oauth.example.com/login",
			{ "Content-Type": ["text/html"] },
			allowedOrigins,
		);
		assert.equal(extHeaders["Cross-Origin-Opener-Policy"], undefined);
		assert.equal(extHeaders["Cross-Origin-Embedder-Policy"], undefined);
		assert.equal(extHeaders["Cross-Origin-Resource-Policy"], undefined);
	});

	it("5. startRoleBasedBackgroundServices wires WAN recovery offsite push strictly for solo_local/server_host (0 calls for client_workstation)", async () => {
		const triggered = [];
		const makeWatcherCapture = (role) => {
			let capturedOpts = null;
			const dir = makeTempDir(`dente-wan-${role}-`);
			const handles = desktopMain.startRoleBasedBackgroundServices({
				userDataDir: dir,
				wsIdentity: { nodeRole: role, workstationId: `ws-${role}` },
				getLoopbackBaseUrlFn: () => "http://127.0.0.1:4100",
				env: { DENTE_STAFF_TOKEN: "tok-wan" },
				diskSentinelOptions: {
					statfsFn: async () => ({ bsize: 4096, bavail: Math.floor((8 * 1024 * 1024 * 1024) / 4096) }),
					pollIntervalMs: 60_000,
				},
				createBackupSchedulerFn: () => createSpyService("backup", []),
				createManifestWatcherFn: (opts) => {
					capturedOpts = opts;
					return createSpyService("manifest", []);
				},
				triggerOffsiteBackupFn: async (opts) => {
					triggered.push({ role: opts.nodeRole, nodeId: opts.nodeId, mode: opts.mode });
					return { ok: true };
				},
			});
			return { handles, capturedOpts };
		};

		const solo = makeWatcherCapture("solo_local");
		await solo.capturedOpts.onWanRecovered();
		desktopMain.stopDesktopBackgroundServices(solo.handles);

		const host = makeWatcherCapture("server_host");
		await host.capturedOpts.onWanRecovered();
		desktopMain.stopDesktopBackgroundServices(host.handles);

		const thin = makeWatcherCapture("client_workstation");
		await thin.capturedOpts.onWanRecovered();
		desktopMain.stopDesktopBackgroundServices(thin.handles);

		assert.deepEqual(triggered, [
			{ role: "solo_local", nodeId: "ws-solo_local", mode: "both" },
			{ role: "server_host", nodeId: "ws-server_host", mode: "both" },
		]);
	});
});
