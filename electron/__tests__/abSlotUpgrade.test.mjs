/**
 * 6G Behavioral Tests — W28 Zero-Brick A/B Slot Updater, Ed25519 Manifest Verifier & 30s Watchdog.
 *
 * Covers:
 *   1. Successful upgrade slot_a -> slot_b with valid Ed25519 signature, streaming SHA-256,
 *      physical data/binary separation, pre-upgrade .dt2 checkpoint, and real loopback HTTP Watchdog confirm.
 *   2. Poisoned slot_b (healthcheck failure) -> retry pending on attempt 1 -> automatic rollback to slot_a
 *      on attempt 2 (failedAttempts >= 2), checkpoint restoration, and version quarantine.
 *   3. Security rejection: forged Ed25519 signature, tampered file SHA-256, path traversal, and anti-rollback
 *      (versionSeq <= currentVersionSeq).
 *   4. Quiet Upgrade Window blocks slot flip during active visit, live dictation, or pending PaymentFiscalSaga.
 *   5. Physical Data/Binary isolation guard rejects overlapping data and slot directories.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import updater from "../updater/index.cjs";

const tempDirs = [];

async function createSandboxEnv() {
	const root = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-w28-abslot-"));
	tempDirs.push(root);

	const programFilesRoot = path.join(root, "ProgramFiles", "DenteCRM");
	const programDataRoot = path.join(root, "ProgramData", "DenteCRM", "data");
	const layout = updater.resolveSlotLayout({ programFilesRoot, programDataRoot });

	await fsp.mkdir(layout.slotADir, { recursive: true });
	await fsp.mkdir(layout.slotBDir, { recursive: true });
	await fsp.mkdir(layout.pgdataDir, { recursive: true });
	await fsp.mkdir(layout.sttModelsDir, { recursive: true });
	await fsp.mkdir(layout.preUpgradeBackupsDir, { recursive: true });

	await fsp.writeFile(path.join(layout.pgdataDir, "PG_VERSION"), "18\n", "utf8");
	await fsp.writeFile(path.join(layout.sttModelsDir, "gigaam-v3.int8.bin"), "STT_WEIGHTS_SENTINEL", "utf8");

	const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
	const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
	const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });

	return { root, layout, publicKeyPem, privateKeyPem };
}

async function writeSignedReleaseToSlot({ slotDir, version, versionSeq, filesContent, privateKeyPem }) {
	const filesMeta = [];
	for (const [relPath, content] of Object.entries(filesContent)) {
		const absPath = path.join(slotDir, relPath);
		await fsp.mkdir(path.dirname(absPath), { recursive: true });
		const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
		await fsp.writeFile(absPath, buf);
		const digest = crypto.createHash("sha256").update(buf).digest("hex");
		filesMeta.push({ path: relPath, sizeBytes: buf.length, sha256: digest });
	}
	const manifest = {
		version,
		versionSeq,
		channel: "stable",
		publishedAtIso: "2026-12-10T05:00:00.000Z",
		files: filesMeta,
	};
	const signatureBase64 = updater.signManifestPayload({ manifest, privateKeyPem });
	return { manifest, signatureBase64 };
}

async function startEphemeralHealthServer(handler) {
	const server = http.createServer(handler);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	return {
		port: addr.port,
		close: () => new Promise((resolve) => server.close(() => resolve())),
	};
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) {
			await fsp.rm(dir, { recursive: true, force: true });
		}
	}
});

describe("W28 Zero-Brick A/B Slot Updater, Ed25519 Verifier & 30s Watchdog", () => {
	it("1. Upgrades slot_a -> slot_b with valid Ed25519 signature, checkpoint, and loopback HTTP Watchdog confirmation", async () => {
		const { layout, publicKeyPem, privateKeyPem } = await createSandboxEnv();
		updater.initActiveSlotState(layout, { active: "a", activeVersion: "2.8.0", activeVersionSeq: 280 });

		const { manifest, signatureBase64 } = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "2.9.0",
			versionSeq: 290,
			filesContent: {
				"app/main.cjs": "module.exports = { version: '2.9.0' };\n",
				"resources/api/server.js": "console.info('api 2.9.0');\n",
			},
			privateKeyPem,
		});

		const staged = await updater.stageAndSwitchSlot({
			layout,
			manifest,
			signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({
				activeVisitInProgress: false,
				activeDictationInProgress: false,
				pendingPaymentFiscalSagas: 0,
				activeKktPrints: 0,
			}),
			createCheckpointFn: async ({ checkpointPath }) => {
				await fsp.writeFile(checkpointPath, "DENTETB2_PRE_UPGRADE_SNAPSHOT_2.8.0", "utf8");
			},
		});

		assert.equal(staged.ok, true);
		assert.equal(staged.code, "SLOT_SWITCHED_PENDING_VERIFICATION");
		assert.equal(staged.previousSlot, "a");
		assert.equal(staged.targetSlot, "b");
		assert.equal(staged.state.active, "b");
		assert.equal(staged.state.previous, "a");
		assert.equal(staged.state.pendingVerification, true);
		assert.equal(staged.state.failedAttempts, 0);
		assert.equal(fs.existsSync(staged.checkpointPath), true);
		assert.equal(staged.checkpointPath.startsWith(layout.preUpgradeBackupsDir), true);

		const healthSrv = await startEphemeralHealthServer((req, res) => {
			if (req.url === "/api/health") {
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify({ ok: true, version: "2.9.0" }));
				return;
			}
			res.writeHead(404);
			res.end();
		});

		try {
			const probeHealthFn = updater.createLoopbackHealthProber({ port: healthSrv.port, timeoutMs: 1000 });
			const confirmed = await updater.runPostUpgradeWatchdog({
				layout,
				probeHealthFn,
				probeDdlReadyFn: async () => ({ ok: true }),
				probeRendererReadyFn: async () => ({ ok: true }),
				timeoutMs: 2000,
				pollIntervalMs: 30,
			});

			assert.equal(confirmed.ok, true);
			assert.equal(confirmed.status, "confirmed");
			assert.equal(confirmed.activeSlot, "b");
			assert.equal(confirmed.activeVersion, "2.9.0");
			assert.equal(confirmed.state.pendingVerification, false);
			assert.equal(confirmed.state.activeVersionSeq, 290);
			assert.equal(confirmed.state.failedAttempts, 0);

			const onDisk = updater.readActiveSlotState(layout);
			assert.equal(onDisk.active, "b");
			assert.equal(onDisk.pendingVerification, false);
			assert.equal(await fsp.readFile(path.join(layout.pgdataDir, "PG_VERSION"), "utf8"), "18\n");
			assert.equal(
				await fsp.readFile(path.join(layout.sttModelsDir, "gigaam-v3.int8.bin"), "utf8"),
				"STT_WEIGHTS_SENTINEL",
			);
		} finally {
			await healthSrv.close();
		}
	});

	it("2. Poisoned slot_b fails healthcheck -> automatic rollback to slot_a after 2 attempts + restores checkpoint + quarantines", async () => {
		const { layout, publicKeyPem, privateKeyPem } = await createSandboxEnv();
		updater.initActiveSlotState(layout, { active: "a", activeVersion: "2.9.0", activeVersionSeq: 290 });

		const { manifest, signatureBase64 } = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "2.9.1-poisoned",
			versionSeq: 291,
			filesContent: {
				"app/main.cjs": "throw new Error('poisoned boot crash');\n",
			},
			privateKeyPem,
		});

		const staged = await updater.stageAndSwitchSlot({
			layout,
			manifest,
			signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async ({ checkpointPath }) => {
				await fsp.writeFile(checkpointPath, "DENTETB2_SNAPSHOT_2.9.0", "utf8");
			},
		});
		assert.equal(staged.ok, true);
		assert.equal(staged.state.active, "b");

		let restoredCheckpointPath = null;
		const poisonedProbe = async () => ({ ok: false, reason: "ECONNREFUSED 127.0.0.1:4100" });

		const attempt1 = await updater.runPostUpgradeWatchdog({
			layout,
			probeHealthFn: poisonedProbe,
			restoreCheckpointFn: async ({ checkpointPath }) => {
				restoredCheckpointPath = checkpointPath;
			},
			timeoutMs: 60,
			pollIntervalMs: 20,
			maxFailedAttempts: 2,
		});
		assert.equal(attempt1.ok, false);
		assert.equal(attempt1.status, "attempt_failed_retry_pending");
		assert.equal(attempt1.failedAttempts, 1);
		assert.equal(attempt1.state.active, "b");
		assert.equal(attempt1.state.pendingVerification, true);
		assert.equal(restoredCheckpointPath, null, "Must not restore checkpoint before maxFailedAttempts reached");

		const attempt2 = await updater.runPostUpgradeWatchdog({
			layout,
			probeHealthFn: poisonedProbe,
			restoreCheckpointFn: async ({ checkpointPath }) => {
				restoredCheckpointPath = checkpointPath;
			},
			timeoutMs: 60,
			pollIntervalMs: 20,
			maxFailedAttempts: 2,
		});
		assert.equal(attempt2.ok, false);
		assert.equal(attempt2.status, "rolled_back");
		assert.equal(attempt2.restoredSlot, "a");
		assert.equal(attempt2.failedSlot, "b");
		assert.equal(attempt2.failedVersion, "2.9.1-poisoned");
		assert.equal(attempt2.checkpointRestored, true);
		assert.equal(restoredCheckpointPath, staged.checkpointPath);

		const onDisk = updater.readActiveSlotState(layout);
		assert.equal(onDisk.active, "a");
		assert.equal(onDisk.activeVersion, "2.9.0");
		assert.equal(onDisk.activeVersionSeq, 290);
		assert.equal(onDisk.pendingVerification, false);
		assert.equal(onDisk.quarantinedVersions.includes("2.9.1-poisoned"), true);

		const retryQuarantined = await updater.stageAndSwitchSlot({
			layout,
			manifest,
			signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async ({ checkpointPath }) => {
				await fsp.writeFile(checkpointPath, "SHOULD_NOT_BE_WRITTEN", "utf8");
			},
		});
		assert.equal(retryQuarantined.ok, false);
		assert.equal(retryQuarantined.code, "VERSION_QUARANTINED");
	});

	it("3. Rejects forged Ed25519 signature, tampered file SHA-256, path traversal, and anti-rollback versionSeq", async () => {
		const { layout, publicKeyPem, privateKeyPem } = await createSandboxEnv();
		updater.initActiveSlotState(layout, { active: "a", activeVersion: "3.0.0", activeVersionSeq: 300 });

		const attackerKeys = crypto.generateKeyPairSync("ed25519");
		const attackerPrivatePem = attackerKeys.privateKey.export({ type: "pkcs8", format: "pem" });
		const forged = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "3.1.0",
			versionSeq: 310,
			filesContent: { "app/main.cjs": "evil();\n" },
			privateKeyPem: attackerPrivatePem,
		});

		const forgedResult = await updater.stageAndSwitchSlot({
			layout,
			manifest: forged.manifest,
			signatureBase64: forged.signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async () => {
				throw new Error("Checkpoint must not run for forged signature");
			},
		});
		assert.equal(forgedResult.ok, false);
		assert.equal(forgedResult.code, "INVALID_SIGNATURE");
		assert.equal(updater.readActiveSlotState(layout).active, "a");

		const downgrade = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "2.9.9",
			versionSeq: 299,
			filesContent: { "app/main.cjs": "old();\n" },
			privateKeyPem,
		});
		const downgradeResult = await updater.stageAndSwitchSlot({
			layout,
			manifest: downgrade.manifest,
			signatureBase64: downgrade.signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async () => {
				throw new Error("Checkpoint must not run for downgrade");
			},
		});
		assert.equal(downgradeResult.ok, false);
		assert.equal(downgradeResult.code, "ANTI_ROLLBACK_REJECTED");
		assert.equal(updater.readActiveSlotState(layout).active, "a");

		const legit = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "3.2.0",
			versionSeq: 320,
			filesContent: { "app/main.cjs": "const clean = 1;\n" },
			privateKeyPem,
		});
		await fsp.writeFile(path.join(layout.slotBDir, "app/main.cjs"), "const clean = 2;\n", "utf8");
		const tamperedResult = await updater.stageAndSwitchSlot({
			layout,
			manifest: legit.manifest,
			signatureBase64: legit.signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async () => {
				throw new Error("Checkpoint must not run on SHA-256 mismatch");
			},
		});
		assert.equal(tamperedResult.ok, false);
		assert.equal(tamperedResult.code, "SHA256_MISMATCH");

		const traversalManifest = {
			version: "3.3.0",
			versionSeq: 330,
			files: [{ path: "../slot_a/escaped.cjs", sha256: "a".repeat(64) }],
		};
		const traversalSig = updater.signManifestPayload({ manifest: traversalManifest, privateKeyPem });
		const traversalResult = await updater.stageAndSwitchSlot({
			layout,
			manifest: traversalManifest,
			signatureBase64: traversalSig,
			publicKeyPem,
			activityProvider: async () => ({}),
			createCheckpointFn: async () => {
				throw new Error("Checkpoint must not run on path traversal");
			},
		});
		assert.equal(traversalResult.ok, false);
		assert.equal(traversalResult.code, "PATH_TRAVERSAL_REJECTED");
	});

	it("4. Quiet Upgrade Window blocks restart during active visit, live dictation, or pending PaymentFiscalSaga", async () => {
		const { layout, publicKeyPem, privateKeyPem } = await createSandboxEnv();
		updater.initActiveSlotState(layout, { active: "a", activeVersion: "3.0.0", activeVersionSeq: 300 });

		const { manifest, signatureBase64 } = await writeSignedReleaseToSlot({
			slotDir: layout.slotBDir,
			version: "3.1.0",
			versionSeq: 310,
			filesContent: { "app/main.cjs": "module.exports = '3.1.0';\n" },
			privateKeyPem,
		});

		const busyCases = [
			{
				label: "active visit",
				activity: { activeVisitInProgress: true, activeDictationInProgress: false, pendingPaymentFiscalSagas: 0 },
				expectedCode: "QUIET_WINDOW_ACTIVE_VISIT",
			},
			{
				label: "active dictation",
				activity: { activeVisitInProgress: false, activeDictationInProgress: true, pendingPaymentFiscalSagas: 0 },
				expectedCode: "QUIET_WINDOW_ACTIVE_DICTATION",
			},
			{
				label: "pending PaymentFiscalSaga",
				activity: { activeVisitInProgress: false, activeDictationInProgress: false, pendingPaymentFiscalSagas: 2 },
				expectedCode: "QUIET_WINDOW_PAYMENT_FISCAL_SAGA",
			},
		];

		for (const testCase of busyCases) {
			const res = await updater.stageAndSwitchSlot({
				layout,
				manifest,
				signatureBase64,
				publicKeyPem,
				activityProvider: async () => testCase.activity,
				createCheckpointFn: async () => {
					throw new Error(`Must not switch slot during ${testCase.label}`);
				},
			});
			assert.equal(res.ok, false, `Expected defer during ${testCase.label}`);
			assert.equal(res.deferred, true);
			assert.equal(res.code, "QUIET_WINDOW_BUSY");
			assert.equal(
				res.blockingReasons.some((r) => r.code === testCase.expectedCode),
				true,
				`Expected blocking reason ${testCase.expectedCode}`,
			);
			assert.equal(updater.readActiveSlotState(layout).active, "a");
		}

		const quietRes = await updater.stageAndSwitchSlot({
			layout,
			manifest,
			signatureBase64,
			publicKeyPem,
			activityProvider: async () => ({
				activeVisitInProgress: false,
				activeDictationInProgress: false,
				pendingPaymentFiscalSagas: 0,
				activeKktPrints: 0,
			}),
			createCheckpointFn: async ({ checkpointPath }) => {
				await fsp.writeFile(checkpointPath, "DENTETB2_QUIET_CHECKPOINT", "utf8");
			},
		});
		assert.equal(quietRes.ok, true);
		assert.equal(quietRes.state.active, "b");
	});

	it("5. Enforces physical separation between immutable dataDir and binary slots slot_a/slot_b", async () => {
		const root = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-w28-isolation-"));
		tempDirs.push(root);

		const badLayout = updater.resolveSlotLayout({
			programFilesRoot: path.join(root, "DenteCRM"),
			programDataRoot: path.join(root, "DenteCRM", "slot_a", "data"),
		});
		assert.throws(
			() => updater.assertDataBinarySeparation(badLayout),
			/DATA_BINARY_ISOLATION_VIOLATION/,
		);
	});
});
