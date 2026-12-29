import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { afterEach, describe, it } from "node:test";
import guard from "../src/zeroBrickFleetGuard.cjs";
import desktopLogger from "../src/desktopLogger.cjs";

const tempDirs = [];

async function makeTempDir(prefix) {
	const dir = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("Electron Zero-Brick Fleet Upgrade Guard & 4GB Resource/HDD Throttler", () => {
	it("1. Durable fsync JSON writes produce clean atomic files with 0 leftover temp files", async () => {
		const tmpDir = await makeTempDir("dente-zero-brick-json-");
		const syncPath = path.join(tmpDir, "nested", "boot-state-sync.json");
		const asyncPath = path.join(tmpDir, "nested", "boot-state-async.json");

		guard.writeJsonDurableSync(syncPath, { slot: "slot_a", version: "2.5.0" });
		await guard.writeJsonDurableAsync(asyncPath, { slot: "slot_b", version: "2.6.0" });

		assert.deepEqual(guard.readJsonDurableSync(syncPath), { slot: "slot_a", version: "2.5.0" });
		assert.deepEqual(guard.readJsonDurableSync(asyncPath), { slot: "slot_b", version: "2.6.0" });

		const nestedFiles = await fsp.readdir(path.join(tmpDir, "nested"));
		assert.deepEqual(nestedFiles.sort(), ["boot-state-async.json", "boot-state-sync.json"]);
	});

	it("2. Disk headroom guard & UpdateSafetyGate reject insufficient space, active fiscal sagas, and quarantined versions", async () => {
		const tmpDir = await makeTempDir("dente-zero-brick-disk-");
		const lowDiskCheck = await guard.checkDiskFreeSpaceGuard({
			targetDir: tmpDir,
			pgdataSizeBytes: 1_000_000_000, // 1 GB -> needs >= 3 GB
			statfsFn: async () => ({ bsize: 4096, bavail: 500_000 }), // ~2.04 GB < 3 GB
		});
		assert.equal(lowDiskCheck.ok, false);
		assert.equal(lowDiskCheck.requiredFreeBytes, 3_000_000_000);

		const okDiskCheck = await guard.checkDiskFreeSpaceGuard({
			targetDir: tmpDir,
			pgdataSizeBytes: 1_000_000_000,
			statfsFn: async () => ({ bsize: 4096, bavail: 1_000_000 }), // ~4.09 GB >= 3 GB
		});
		assert.equal(okDiskCheck.ok, true);

		const blockedBySaga = guard.evaluateUpdateSafetyGate({
			freeDiskBytes: 10_000_000_000,
			pgdataSizeBytes: 500_000_000,
			activeFiscalSagasCount: 1,
			targetVersion: "2.6.0",
			quarantinedVersions: [],
		});
		assert.equal(blockedBySaga.allowed, false);
		assert.equal(blockedBySaga.code, "ACTIVE_FISCAL_SAGA_IN_FLIGHT");

		const blockedByQuarantine = guard.evaluateUpdateSafetyGate({
			freeDiskBytes: 10_000_000_000,
			pgdataSizeBytes: 500_000_000,
			activeFiscalSagasCount: 0,
			targetVersion: "2.6.1-bad",
			quarantinedVersions: ["2.6.1-bad"],
		});
		assert.equal(blockedByQuarantine.allowed, false);
		assert.equal(blockedByQuarantine.code, "VERSION_QUARANTINED");

		const gateOpen = guard.evaluateUpdateSafetyGate({
			freeDiskBytes: 10_000_000_000,
			pgdataSizeBytes: 500_000_000,
			activeFiscalSagasCount: 0,
			activeKktPrintsCount: 0,
			targetVersion: "2.6.2",
			quarantinedVersions: ["2.6.1-bad"],
		});
		assert.equal(gateOpen.allowed, true);
		assert.equal(gateOpen.code, "GATE_OPEN");
	});

	it("3. Shadow Pre-Migration Dry-Run aborts broken migrations cleanly & cleans temp workspace without harming live data", async () => {
		const tmpDir = await makeTempDir("dente-zero-brick-shadow-");
		const shadowDir = path.join(tmpDir, "shadow-pg");
		const liveMarkerPath = path.join(tmpDir, "live-pgdata-marker.txt");
		await fsp.writeFile(liveMarkerPath, "live-unmodified", "utf8");

		const failedDryRun = await guard.runShadowPreMigrationDryRun({
			shadowWorkDir: shadowDir,
			backupSnapshotPath: liveMarkerPath,
			applyShadowMigrationsFn: async ({ shadowWorkDir }) => {
				await fsp.writeFile(path.join(shadowWorkDir, "broken.sql"), "BAD DDL", "utf8");
				throw new Error("DDL 0335 syntax error in shadow");
			},
		});
		assert.equal(failedDryRun.ok, false);
		assert.equal(failedDryRun.stage, "shadow_dry_run_failed");
		assert.equal(fs.existsSync(shadowDir), false, "Shadow temp dir must be cleaned up");
		assert.equal(await fsp.readFile(liveMarkerPath, "utf8"), "live-unmodified");
	});

	it("4. A/B Slot Flip commits healthy upgrades and rolls back + quarantines broken boots", async () => {
		const tmpDir = await makeTempDir("dente-zero-brick-ab-");
		const statePath = path.join(tmpDir, guard.BOOT_SLOT_STATE_FILENAME);
		const init = guard.initOrReadBootSlotState(statePath, "2.5.0");
		assert.equal(init.activeSlot, "slot_a");
		assert.equal(init.standbySlot, "slot_b");

		// Healthy upgrade slot_a -> slot_b
		guard.prepareAbSlotFlip({ statePath, targetVersion: "2.6.0", bootTrials: 2 });
		const committed = await guard.verifyAndCommitOrRollbackBoot({
			statePath,
			probeHealthReadyFn: async () => true,
			timeoutMs: 1000,
			pollIntervalMs: 50,
		});
		assert.equal(committed.ok, true);
		assert.equal(committed.status, "committed");
		assert.equal(committed.state.activeSlot, "slot_b");
		assert.equal(committed.state.activeVersion, "2.6.0");

		// Broken upgrade slot_b -> slot_a fails readiness -> rolls back to slot_b + restores PGDATA + quarantines 2.6.1-broken
		let pgdataRestored = false;
		guard.prepareAbSlotFlip({ statePath, targetVersion: "2.6.1-broken", bootTrials: 2 });
		const rolledBack = await guard.verifyAndCommitOrRollbackBoot({
			statePath,
			probeHealthReadyFn: async () => false,
			restorePgdataFn: async () => {
				pgdataRestored = true;
			},
			timeoutMs: 120,
			pollIntervalMs: 30,
		});
		assert.equal(rolledBack.ok, false);
		assert.equal(rolledBack.status, "rolled_back");
		assert.equal(pgdataRestored, true);
		assert.equal(rolledBack.state.activeSlot, "slot_b");
		assert.equal(rolledBack.state.activeVersion, "2.6.0");
		assert.equal(rolledBack.state.quarantinedVersions.includes("2.6.1-broken"), true);

		assert.throws(
			() => guard.prepareAbSlotFlip({ statePath, targetVersion: "2.6.1-broken" }),
			/VERSION_QUARANTINED:2\.6\.1-broken/,
		);
	});

	it("5. TokenBucketThrottleTransform preserves data integrity under cap & ElectronResourceLeaseArbitrator enforces priority preemption", async () => {
		const payload = Buffer.alloc(160 * 1024, 0x41);
		const throttle = new guard.TokenBucketThrottleTransform({ bytesPerSec: 15 * 1024 * 1024 });
		const chunks = [];
		await pipeline(
			Readable.from([payload.subarray(0, 65536), payload.subarray(65536)]),
			throttle,
			async function (source) {
				for await (const chunk of source) {
					chunks.push(chunk);
				}
			},
		);
		assert.equal(Buffer.concat(chunks).length, payload.length);
		assert.equal(throttle.totalBytesProcessed, payload.length);

		const arb = new guard.ElectronResourceLeaseArbitrator(448);
		let evicted = false;
		arb.acquire({ workload: "stt_on_device", holderId: "stt", requestedRamMb: 320, ttlMs: 40_000 });
		arb.acquire({ workload: "backup_vault", holderId: "bkp", requestedRamMb: 64, ttlMs: 40_000 });
		arb.acquire({
			workload: "cbct_slicer",
			holderId: "cbct",
			requestedRamMb: 64,
			ttlMs: 20_000,
			onEvict: () => {
				evicted = true;
			},
		});
		const kkt = arb.acquire({ workload: "kkt_fiscal", holderId: "kkt", requestedRamMb: 64 });
		assert.equal(kkt.granted, true);
		assert.equal(kkt.lease.preemptedLeaseIds.length, 1);
		assert.equal(evicted, true);
	});

	it("6. RT-1 electron-builder.json configures predictable artifactName without spaces and deleteAppDataOnUninstall=false", async () => {
		const builderJsonPath = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "electron-builder.json");
		const cfg = JSON.parse(await fsp.readFile(builderJsonPath, "utf8"));
		assert.equal(cfg.nsis?.artifactName, "DENTE-Setup-${version}.exe");
		assert.equal(cfg.nsis?.deleteAppDataOnUninstall, false);
		assert.equal(cfg.portable?.artifactName, "DENTE-Portable-${version}.exe");
	});

	it("7. writeBufferDurableSync enforces default 0o600 mode, partial-write loop, EBUSY retries, and tmp cleanup on fsync/rename errors", async () => {
		const tmpDir = await makeTempDir("dente-zero-brick-buf-");
		const targetPath = path.join(tmpDir, "secret.bin");
		const seenOpenArgs = [];
		const origOpenSync = fs.openSync;
		const origWriteSync = fs.writeSync;
		const origFsyncSync = fs.fsyncSync;
		const origRenameSync = fs.renameSync;

		try {
			// Default mode 0o600, exclusive flag "wx", and partial write loop
			const initialPayload = Buffer.from("ALPHA-BETA-GAMMA-DELTA", "utf8");
			let writeCall = 0;
			fs.openSync = (p, flags, mode) => {
				seenOpenArgs.push({ p, flags, mode });
				return origOpenSync(p, flags, mode);
			};
			fs.writeSync = (fd, buf, offset, length, position) => {
				writeCall += 1;
				if (writeCall === 1 && length > 5) {
					return origWriteSync(fd, buf, offset, 5, position);
				}
				return origWriteSync(fd, buf, offset, length, position);
			};
			guard.writeBufferDurableSync(targetPath, initialPayload);
			assert.equal(seenOpenArgs[0].flags, "wx");
			assert.equal(seenOpenArgs[0].mode, 0o600);
			assert.equal(writeCall, 2, "Partial write must loop until full buffer is flushed");
			assert.deepEqual(await fsp.readFile(targetPath), initialPayload);
			assert.deepEqual(await fsp.readdir(tmpDir), ["secret.bin"]);

			// Explicit mode 0o644 and TypedArray input
			fs.writeSync = origWriteSync;
			seenOpenArgs.length = 0;
			const typed = new Uint8Array([1, 2, 3, 4, 5]);
			const pubPath = path.join(tmpDir, "public.pem");
			guard.writeBufferDurableSync(pubPath, typed, { mode: 0o644 });
			assert.equal(seenOpenArgs[0].mode, 0o644);
			assert.deepEqual(await fsp.readFile(pubPath), Buffer.from([1, 2, 3, 4, 5]));

			// Input validation
			assert.throws(() => guard.writeBufferDurableSync("", "x"), TypeError);
			assert.throws(() => guard.writeBufferDurableSync(targetPath, { bad: true }), TypeError);

			// fsync failure cleans up .tmp-* and preserves original file
			fs.fsyncSync = () => {
				throw new Error("SIMULATED_BUF_FSYNC_FAIL");
			};
			assert.throws(
				() => guard.writeBufferDurableSync(targetPath, Buffer.from("OVERWRITE")),
				/SIMULATED_BUF_FSYNC_FAIL/,
			);
			fs.fsyncSync = origFsyncSync;
			assert.deepEqual(await fsp.readFile(targetPath), initialPayload);
			assert.deepEqual((await fsp.readdir(tmpDir)).sort(), ["public.pem", "secret.bin"]);

			// Transient EBUSY on renameSync retries and succeeds with 0 leftover .tmp-*
			let busyAttempts = 0;
			fs.renameSync = (src, dest) => {
				busyAttempts += 1;
				if (busyAttempts <= 2) {
					throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
				}
				return origRenameSync(src, dest);
			};
			guard.writeBufferDurableSync(targetPath, Buffer.from("AFTER_EBUSY"), {
				renameRetries: 2,
				renameRetryDelayMs: 1,
			});
			assert.equal(busyAttempts, 3);
			assert.equal(await fsp.readFile(targetPath, "utf8"), "AFTER_EBUSY");
			assert.deepEqual((await fsp.readdir(tmpDir)).sort(), ["public.pem", "secret.bin"]);

			// Permanent EBUSY stops after bounded retries, cleans up .tmp-*, preserves previous data
			let permanentBusy = 0;
			fs.renameSync = () => {
				permanentBusy += 1;
				throw Object.assign(new Error("EBUSY_PERM"), { code: "EBUSY" });
			};
			assert.throws(
				() => guard.writeBufferDurableSync(targetPath, Buffer.from("NEVER_COMMITTED"), {
					renameRetries: 2,
					renameRetryDelayMs: 1,
				}),
				/EBUSY_PERM/,
			);
			assert.equal(permanentBusy, 3);
			assert.equal(await fsp.readFile(targetPath, "utf8"), "AFTER_EBUSY");
			assert.deepEqual((await fsp.readdir(tmpDir)).sort(), ["public.pem", "secret.bin"]);
			// Non-retryable rename error (EACCES) fails immediately without retry
			let accAttempts = 0;
			fs.renameSync = () => {
				accAttempts += 1;
				throw Object.assign(new Error("EACCES_DENIED"), { code: "EACCES" });
			};
			assert.throws(
				() => guard.writeBufferDurableSync(targetPath, Buffer.from("DENIED"), {
					renameRetries: 2,
					renameRetryDelayMs: 1,
				}),
				/EACCES_DENIED/,
			);
			assert.equal(accAttempts, 1);
			assert.deepEqual((await fsp.readdir(tmpDir)).sort(), ["public.pem", "secret.bin"]);
		} finally {
			fs.openSync = origOpenSync;
			fs.writeSync = origWriteSync;
			fs.fsyncSync = origFsyncSync;
			fs.renameSync = origRenameSync;
		}
	});

	it("8. desktopLogger.configureDesktopLogFile blocks symlink and non-regular desktop.log / logs / rotated .1 paths", async () => {
		const tmpDir = await makeTempDir("dente-logger-lstat-");
		const outsideDir = await makeTempDir("dente-logger-out-");
		const outsideFile = path.join(outsideDir, "victim.log");
		await fsp.writeFile(outsideFile, "DO_NOT_TOUCH", "utf8");
		try {
			// Regular file succeeds
			const okPath = desktopLogger.configureDesktopLogFile(tmpDir);
			assert.equal(okPath, path.join(tmpDir, "logs", "desktop.log"));

			// Directory at desktop.log is refused
			const dirLogRoot = await makeTempDir("dente-logger-dirfile-");
			await fsp.mkdir(path.join(dirLogRoot, "logs", "desktop.log"), { recursive: true });
			assert.equal(desktopLogger.configureDesktopLogFile(dirLogRoot), null);

			// Directory at desktop.log.1 blocks rotation cleanly when log > 2 MiB
			const dirRotRoot = await makeTempDir("dente-logger-dirrot-");
			await fsp.mkdir(path.join(dirRotRoot, "logs", "desktop.log.1"), { recursive: true });
			const bigLogPath = path.join(dirRotRoot, "logs", "desktop.log");
			await fsp.writeFile(bigLogPath, Buffer.alloc(2 * 1024 * 1024 + 64, 0x61));
			assert.equal(desktopLogger.configureDesktopLogFile(dirRotRoot), null);
			assert.equal(fs.existsSync(bigLogPath), true);

			// Symlink desktop.log (existing target + dangling target) and symlink logs dir
			const symRoot = await makeTempDir("dente-logger-sym-");
			await fsp.mkdir(path.join(symRoot, "logs"), { recursive: true });
			const symLog = path.join(symRoot, "logs", "desktop.log");
			let symSupported = false;
			try {
				fs.symlinkSync(outsideFile, symLog, "file");
				symSupported = true;
			} catch (err) {
				if (!err || (err.code !== "EPERM" && err.code !== "EACCES")) throw err;
			}
			if (symSupported) {
				assert.equal(desktopLogger.configureDesktopLogFile(symRoot), null);
				const testLog = desktopLogger.createDesktopLogger("SymTest");
				testLog.error("MUST_NOT_REACH_VICTIM");
				assert.equal(await fsp.readFile(outsideFile, "utf8"), "DO_NOT_TOUCH");

				// Dangling symlink (existsSync returns false, lstatSync catches it!)
				await fsp.unlink(symLog);
				const danglingTarget = path.join(outsideDir, "dangling.log");
				fs.symlinkSync(danglingTarget, symLog, "file");
				assert.equal(desktopLogger.configureDesktopLogFile(symRoot), null);
				assert.equal(fs.existsSync(danglingTarget), false);

				// Symlink logs directory
				const symLogsRoot = await makeTempDir("dente-logger-symlogs-");
				fs.symlinkSync(outsideDir, path.join(symLogsRoot, "logs"), "dir");
				assert.equal(desktopLogger.configureDesktopLogFile(symLogsRoot), null);
			}
		} finally {
			desktopLogger.configureDesktopLogFile(null);
		}
	});
});
