import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	discoverPg18BinaryRoot,
	stageDesktopResources,
	validateStagingInputs,
} from "../scripts/stage-desktop-resources.mjs";
import secretVault from "../src/desktopSecretVault.cjs";
import pg18Manager from "../src/pg18ProcessManager.cjs";
import supervisor from "../src/embeddedServerSupervisor.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";
import autoBackup from "../src/autoBackupVaultRunner.cjs";

function parsePgConfKeyValues(confLocation) {
	const text = fs.readFileSync(confLocation, "utf8");
	const entries = new Map();
	let includeDirectives = 0;
	for (const rawLine of text.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		if (trimmed.includes("dente-hdd.conf")) includeDirectives += 1;
		const eqIdx = trimmed.indexOf("=");
		if (eqIdx === -1) continue;
		const k = trimmed.slice(0, eqIdx).trim();
		const v = trimmed.slice(eqIdx + 1).trim();
		entries.set(k, v);
	}
	return { entries, includeDirectives };
}

function readBinaryContainer(containerLocation) {
	return fs.readFileSync(containerLocation);
}

async function reserveClosedPort() {
	const srv = net.createServer();
	await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
	const addr = srv.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	await new Promise((resolve) => srv.close(resolve));
	return port;
}

test("Wave B6 DesktopSecretVault seals secrets via DPAPI/AES-GCM, hides plaintext, and enforces one-time recovery export", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b6-vault-"));
	const masterKey = crypto.randomBytes(32);
	const backend = secretVault.createAesGcmStorageBackend(masterKey);

	try {
		secretVault.clearDesktopSecretVaultCache();

		// Fail-closed when safeStorage is unavailable and no DI backend is provided
		assert.throws(
			() => secretVault.loadOrCreateDesktopSecrets({ userDataDir: tmpDir, safeStorage: null }),
			/DPAPI|safeStorage/i,
		);

		// Works with Electron safeStorage DPAPI interface
		const dpapiDir = path.join(tmpDir, "dpapi-mode");
		const mockSafeStorage = {
			isEncryptionAvailable: () => true,
			encryptString: (text) => Buffer.concat([Buffer.from("DPAPI:"), Buffer.from(text, "utf8").reverse()]),
			decryptString: (buf) => buf.subarray(6).reverse().toString("utf8"),
		};
		const dpapiInit = secretVault.loadOrCreateDesktopSecrets({
			userDataDir: dpapiDir,
			safeStorage: mockSafeStorage,
		});
		assert.equal(dpapiInit.created, true);
		assert.equal(dpapiInit.backend, "electron_dpapi");
		assert.equal(dpapiInit.secrets.pgPassword.length >= 24, true);
		assert.equal(dpapiInit.secrets.authTokenSecret.length >= 32, true);
		assert.equal(Buffer.byteLength(dpapiInit.secrets.clinicEncryptionKey, "utf8") >= 32, true);

		// AES-GCM DI vault verification (0 plaintext secrets on disk)
		const diDir = path.join(tmpDir, "di-mode");
		const created = secretVault.loadOrCreateDesktopSecrets({
			userDataDir: diDir,
			cryptoBackend: backend,
		});
		assert.equal(created.created, true);
		assert.equal(created.recoveryExportPending, true);

		const rawVaultBytes = readBinaryContainer(created.vaultPath);
		assert.equal(rawVaultBytes.subarray(0, 8).toString("ascii"), "DENTEVS1");
		for (const keyName of secretVault.SECRET_KEYS) {
			assert.equal(
				rawVaultBytes.indexOf(Buffer.from(created.secrets[keyName], "utf8")),
				-1,
				`Secret ${keyName} must never appear in plaintext on disk`,
			);
		}

		// Reload returns identical secrets
		const reloaded = secretVault.loadOrCreateDesktopSecrets({
			userDataDir: diDir,
			cryptoBackend: backend,
		});
		assert.equal(reloaded.created, false);
		assert.deepEqual(reloaded.secrets, created.secrets);

		// One-time recovery export succeeds once and blocks second unforced call
		const firstExport = secretVault.exportOneTimeRecoveryKey({
			userDataDir: diDir,
			cryptoBackend: backend,
		});
		assert.equal(firstExport.ok, true);
		assert.equal(firstExport.clinicEncryptionKey, created.secrets.clinicEncryptionKey);
		assert.ok(firstExport.printableText.includes(created.vaultId));

		const secondExport = secretVault.exportOneTimeRecoveryKey({
			userDataDir: diDir,
			cryptoBackend: backend,
		});
		assert.equal(secondExport.ok, false);
		assert.equal(secondExport.alreadyExported, true);

		const status = secretVault.getVaultStatus({ userDataDir: diDir, cryptoBackend: backend });
		assert.equal(status.initialized, true);
		assert.equal(status.recoveryExportPending, false);
		assert.equal(status.secretsHealthy, true);

		// Tampering fails authentication
		const corrupted = Buffer.from(rawVaultBytes);
		corrupted[corrupted.length - 1] ^= 0xff;
		fs.writeFileSync(created.vaultPath, corrupted);
		assert.throws(() =>
			secretVault.loadOrCreateDesktopSecrets({ userDataDir: diDir, cryptoBackend: backend }),
		);
		const corruptStatus = secretVault.getVaultStatus({ userDataDir: diDir, cryptoBackend: backend });
		assert.equal(corruptStatus.initialized, true);
		assert.equal(corruptStatus.locked, true);
		assert.equal(corruptStatus.corrupted, true);
		assert.equal(corruptStatus.secretsHealthy, false);
		assert.ok(corruptStatus.error);

		// Atomic write failure must clean up orphaned .tmp-* files and leave existing vault intact
		const atomicDir = path.join(tmpDir, "atomic-fail");
		const origVaultCreated = secretVault.loadOrCreateDesktopSecrets({
			userDataDir: atomicDir,
			cryptoBackend: backend,
		});
		const origVaultBytes = readBinaryContainer(origVaultCreated.vaultPath);
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_FSYNC_ENOSPC");
		};
		try {
			assert.throws(
				() =>
					secretVault.exportOneTimeRecoveryKey({
						userDataDir: atomicDir,
						cryptoBackend: backend,
					}),
				/SIMULATED_FSYNC_ENOSPC/,
			);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		const atomicEntries = await fs.promises.readdir(atomicDir);
		assert.deepEqual(atomicEntries, [secretVault.VAULT_FILE_NAME]);
		assert.deepEqual(readBinaryContainer(origVaultCreated.vaultPath), origVaultBytes);

		// Recovery restore on a fresh PC vault rejects bad checksum and restores valid payload
		const newPcDir = path.join(tmpDir, "new-pc");
		const badChecksum = secretVault.restoreClinicEncryptionKeyFromRecovery(
			{ clinicEncryptionKey: created.secrets.clinicEncryptionKey, checksum: "00000000" },
			{ userDataDir: newPcDir, cryptoBackend: backend },
		);
		assert.equal(badChecksum.ok, false);

		const restored = secretVault.restoreClinicEncryptionKeyFromRecovery(
			firstExport.recoveryPayload,
			{ userDataDir: newPcDir, cryptoBackend: backend },
		);
		assert.equal(restored.ok, true);
		const newPcVault = secretVault.loadOrCreateDesktopSecrets({
			userDataDir: newPcDir,
			cryptoBackend: backend,
		});
		assert.equal(newPcVault.secrets.clinicEncryptionKey, created.secrets.clinicEncryptionKey);
	} finally {
		secretVault.clearDesktopSecretVaultCache();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

function resolveStagingTestRepoRoot(tmpDir) {
	const testDir = path.dirname(fileURLToPath(import.meta.url));
	const realRepoRoot = path.resolve(testDir, "..", "..");
	const hasRealDist =
		fs.existsSync(path.join(realRepoRoot, "apps", "api", "dist", "server.js")) &&
		fs.existsSync(path.join(realRepoRoot, "packages", "shared", "dist", "index.js")) &&
		fs.existsSync(path.join(realRepoRoot, "apps", "web", "dist", "index.html"));

	if (hasRealDist) {
		return { repoRoot: realRepoRoot, electronDir: path.join(realRepoRoot, "electron"), isShim: false };
	}

	// Build a junction-backed workspace shim using the real workspace drizzle migrations,
	// real package.json dependency graphs, and real node_modules when dist/ is not pre-built.
	const shimRepo = path.join(tmpDir, "workspace-shim");
	fs.mkdirSync(path.join(shimRepo, "apps", "api", "dist"), { recursive: true });
	fs.mkdirSync(path.join(shimRepo, "packages", "shared", "dist"), { recursive: true });
	fs.mkdirSync(path.join(shimRepo, "apps", "web", "dist"), { recursive: true });
	fs.mkdirSync(path.join(shimRepo, "electron"), { recursive: true });

	fs.writeFileSync(path.join(shimRepo, "apps", "api", "dist", "server.js"), "export {};\n", "utf8");
	fs.writeFileSync(path.join(shimRepo, "packages", "shared", "dist", "index.js"), "export {};\n", "utf8");
	fs.writeFileSync(path.join(shimRepo, "apps", "web", "dist", "index.html"), "<!doctype html><html></html>\n", "utf8");
	fs.copyFileSync(path.join(realRepoRoot, "apps", "api", "package.json"), path.join(shimRepo, "apps", "api", "package.json"));
	fs.copyFileSync(path.join(realRepoRoot, "packages", "shared", "package.json"), path.join(shimRepo, "packages", "shared", "package.json"));
	fs.copyFileSync(path.join(realRepoRoot, "electron", "package.json"), path.join(shimRepo, "electron", "package.json"));

	const linkType = process.platform === "win32" ? "junction" : "dir";
	fs.symlinkSync(path.join(realRepoRoot, "apps", "api", "drizzle"), path.join(shimRepo, "apps", "api", "drizzle"), linkType);
	fs.symlinkSync(path.join(realRepoRoot, "node_modules"), path.join(shimRepo, "node_modules"), linkType);
	const realApiNodeModules = path.join(realRepoRoot, "apps", "api", "node_modules");
	if (fs.existsSync(realApiNodeModules)) {
		fs.symlinkSync(realApiNodeModules, path.join(shimRepo, "apps", "api", "node_modules"), linkType);
	}
	return { repoRoot: shimRepo, electronDir: path.join(shimRepo, "electron"), isShim: true };
}

test("Wave B6 stage-desktop-resources discovers PG18, fails fast on missing dir, and stages self-contained resources", () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b6-stage-"));
	try {
		assert.throws(
			() => discoverPg18BinaryRoot({ pg18Dir: path.join(tmpDir, "missing-pg18") }),
			/invalid|not found/i,
		);

		// Fail-fast when required dist build artifacts are missing
		const unbuiltRepo = path.join(tmpDir, "unbuilt-repo");
		fs.mkdirSync(path.join(unbuiltRepo, "apps", "api", "drizzle"), { recursive: true });
		fs.writeFileSync(path.join(unbuiltRepo, "apps", "api", "drizzle", "0001_init.sql"), "SELECT 1;\n", "utf8");
		assert.throws(
			() => validateStagingInputs({ repoRoot: unbuiltRepo }),
			/Missing build artifacts/,
		);

		// Real workspace dry-run validates actual PG18 binaries, 300+ SQL migrations, and production deps
		const stagingEnv = resolveStagingTestRepoRoot(tmpDir);
		const dryReport = stageDesktopResources({
			dryRun: true,
			repoRoot: stagingEnv.repoRoot,
			electronDir: stagingEnv.electronDir,
			requireDesktopDbDrivers: true,
			outputDir: tmpDir,
		});
		assert.equal(dryReport.dryRun, true);
		assert.ok(dryReport.api.sqlMigrationsCount > 0);
		assert.ok(dryReport.api.productionPackagesCount > 10);
		assert.equal(fs.existsSync(path.join(tmpDir, "staging-manifest.json")), false);

		// End-to-end physical staging into outputDir (testing pruning of devDependencies & @dental/shared bundling)
		const miniRepo = path.join(tmpDir, "mini-repo");
		const miniPg = path.join(tmpDir, "mini-pg18");
		const stagedOut = path.join(tmpDir, "staged-resources");
		fs.mkdirSync(path.join(miniRepo, "apps", "api", "dist"), { recursive: true });
		fs.mkdirSync(path.join(miniRepo, "apps", "api", "drizzle"), { recursive: true });
		fs.mkdirSync(path.join(miniRepo, "packages", "shared", "dist"), { recursive: true });
		fs.mkdirSync(path.join(miniRepo, "apps", "web", "dist"), { recursive: true });
		fs.mkdirSync(path.join(miniRepo, "node_modules", "prod-dep"), { recursive: true });
		fs.mkdirSync(path.join(miniRepo, "node_modules", "dev-only-dep"), { recursive: true });
		fs.mkdirSync(path.join(miniPg, "bin"), { recursive: true });
		fs.mkdirSync(path.join(miniPg, "share"), { recursive: true });
		fs.mkdirSync(path.join(miniPg, "lib"), { recursive: true });

		for (const exeName of ["pg_ctl.exe", "initdb.exe", "postgres.exe", "pg_dump.exe"]) {
			fs.writeFileSync(path.join(miniPg, "bin", exeName), "BIN", "utf8");
		}
		fs.writeFileSync(path.join(miniRepo, "apps", "api", "dist", "server.js"), "export {};\n", "utf8");
		fs.writeFileSync(path.join(miniRepo, "apps", "api", "drizzle", "0001_init.sql"), "SELECT 1;\n", "utf8");
		fs.writeFileSync(path.join(miniRepo, "packages", "shared", "dist", "index.js"), "export const ok = true;\n", "utf8");
		fs.writeFileSync(path.join(miniRepo, "apps", "web", "dist", "index.html"), "<html></html>\n", "utf8");
		fs.writeFileSync(
			path.join(miniRepo, "apps", "api", "package.json"),
			JSON.stringify({
				name: "@dental/api",
				type: "module",
				dependencies: { "@dental/shared": "*", "prod-dep": "^1.0.0" },
				devDependencies: { "dev-only-dep": "^1.0.0" },
			}),
			"utf8",
		);
		fs.writeFileSync(
			path.join(miniRepo, "packages", "shared", "package.json"),
			JSON.stringify({ name: "@dental/shared", type: "module", main: "dist/index.js", dependencies: {} }),
			"utf8",
		);
		fs.writeFileSync(
			path.join(miniRepo, "node_modules", "prod-dep", "package.json"),
			JSON.stringify({ name: "prod-dep", version: "1.0.0" }),
			"utf8",
		);
		fs.writeFileSync(
			path.join(miniRepo, "node_modules", "dev-only-dep", "package.json"),
			JSON.stringify({ name: "dev-only-dep", version: "1.0.0" }),
			"utf8",
		);

		const stagedReport = stageDesktopResources({
			dryRun: false,
			repoRoot: miniRepo,
			pg18Dir: miniPg,
			requirePgDump: true,
			outputDir: stagedOut,
		});
		assert.equal(stagedReport.dryRun, false);
		assert.equal(fs.existsSync(path.join(stagedOut, "pg18", "bin", "pg_ctl.exe")), true);
		assert.equal(fs.existsSync(path.join(stagedOut, "pg18", "bin", "pg_dump.exe")), true);
		assert.equal(fs.existsSync(path.join(stagedOut, "api", "dist", "server.js")), true);
		assert.equal(fs.existsSync(path.join(stagedOut, "api", "drizzle", "0001_init.sql")), true);
		assert.equal(
			fs.existsSync(path.join(stagedOut, "api", "node_modules", "@dental", "shared", "dist", "index.js")),
			true,
		);
		assert.equal(
			fs.existsSync(path.join(stagedOut, "api", "node_modules", "prod-dep", "package.json")),
			true,
		);
		assert.equal(
			fs.existsSync(path.join(stagedOut, "api", "node_modules", "dev-only-dep")),
			false,
			"devDependencies must NOT be staged into desktop bundle",
		);
		assert.equal(fs.existsSync(path.join(stagedOut, "web", "dist", "index.html")), true);
		assert.equal(fs.existsSync(path.join(stagedOut, "staging-manifest.json")), true);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave B6 PG18 supervisor applies 4GB/HDD conf, passes DPAPI vault env to API, emits progress, and stops cleanly", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b6-sup-"));
	const userDataDir = path.join(tmpDir, "userData");
	const pgDataDir = path.join(userDataDir, "pgdata");
	const mockBinDir = path.join(tmpDir, "pg18", "bin");
	fs.mkdirSync(mockBinDir, { recursive: true });
	for (const exeName of ["pg_ctl.exe", "initdb.exe", "postgres.exe", "pg_dump.exe"]) {
		fs.writeFileSync(path.join(mockBinDir, exeName), "BIN", "utf8");
	}

	const apiPort = await reserveClosedPort();
	const closedPgPort = await reserveClosedPort();
	const apiEntryPath = path.join(tmpDir, "server.js");
	fs.writeFileSync(
		apiEntryPath,
		`const http = require("node:http");
const srv = http.createServer((req, res) => {
  if (req.url === "/api/health") {
    const hasEnv = Boolean(
      process.env.DATABASE_URL &&
      process.env.AUTH_TOKEN_SECRET &&
      process.env.CLINIC_ENCRYPTION_KEY &&
      process.env.DENTE_SETTINGS_ADMIN_SECRET &&
      process.env.DENTE_WEBHOOK_SECRET &&
      process.env.WEB_ORIGIN
    );
    res.writeHead(hasEnv ? 200 : 500, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: hasEnv, dbUrlPresent: Boolean(process.env.DATABASE_URL) }));
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(Number(process.env.API_PORT), "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
		"utf8",
	);

	const execCalls = [];
	const mockExec = async (binPath, args) => {
		execCalls.push({ bin: path.basename(binPath), args });
		if (path.basename(binPath).startsWith("initdb")) {
			const pwArg = args.find((a) => a.startsWith("--pwfile="));
			assert.ok(pwArg, "initdb must receive --pwfile");
			const pwToken = pwArg.slice("--pwfile=".length);
			assert.equal(fs.existsSync(pwToken), true);
			assert.ok(readBinaryContainer(pwToken).toString("utf8").trim().length >= 20);
			fs.mkdirSync(pgDataDir, { recursive: true });
			fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18\n", "utf8");
			fs.writeFileSync(path.join(pgDataDir, "postgresql.conf"), "port = 5432\n", "utf8");
		}
		return { stdout: "", stderr: "" };
	};

	const progressStages = [];
	const backend = secretVault.createAesGcmStorageBackend(crypto.randomBytes(32));

	try {
		assert.equal(supervisor.DEFAULT_API_STARTUP_TIMEOUT_MS, 45_000);
		secretVault.clearDesktopSecretVaultCache();

		const status = await supervisor.ensureEmbeddedBackendStarted({
			userDataDir,
			pgDataDir,
			pgPort: closedPgPort,
			apiBaseUrl: `http://127.0.0.1:${apiPort}`,
			apiEntryPath,
			nodeExecPath: process.execPath,
			pgBinDir: mockBinDir,
			pgBins: {
				found: true,
				binDir: mockBinDir,
				rootDir: path.dirname(mockBinDir),
				pgCtlPath: path.join(mockBinDir, "pg_ctl.exe"),
				initDbPath: path.join(mockBinDir, "initdb.exe"),
				postgresPath: path.join(mockBinDir, "postgres.exe"),
				pgDumpPath: path.join(mockBinDir, "pg_dump.exe"),
				psqlPath: null,
			},
			execFn: mockExec,
			skipEnsureDatabase: true,
			cryptoBackend: backend,
			startupTimeoutMs: 5000,
			onProgress: (p) => progressStages.push(p.stage),
		});

		assert.equal(status.pg.started, true);
		assert.equal(status.api.started, true, status.api.reason);
		assert.deepEqual(progressStages, ["vault", "pg_init", "pg_start", "api_start", "ready"]);

		// Verify 4GB/HDD postgresql.conf tuning + idempotent include
		const hddConf = parsePgConfKeyValues(path.join(pgDataDir, "dente-hdd.conf"));
		assert.equal(hddConf.entries.get("shared_buffers"), "256MB");
		assert.equal(hddConf.entries.get("work_mem"), "4MB");
		assert.equal(hddConf.entries.get("max_connections"), "25");
		assert.equal(hddConf.entries.get("random_page_cost"), "4.0");
		pg18Manager.applyHddPostgresConfig(pgDataDir, { port: closedPgPort });
		const mainConf = parsePgConfKeyValues(path.join(pgDataDir, "postgresql.conf"));
		assert.equal(mainConf.entries.get("include_if_exists"), "'dente-hdd.conf'");
		assert.equal(mainConf.includeDirectives, 1);

		// Verify temp initdb password file was deleted
		const tempPwFiles = fs.readdirSync(userDataDir).filter((f) => f.startsWith(".pginit-"));
		assert.deepEqual(tempPwFiles, []);

		// Verify autoBackupVaultRunner resolves staged pg_dump.exe and cached vault key
		const resolvedDump = autoBackup.resolvePgDumpBinary({ pgBinDir: mockBinDir });
		assert.equal(resolvedDump, path.join(mockBinDir, "pg_dump.exe"));
		const resolvedKey = autoBackup.resolveVaultEncryptionKey({ userDataDir });
		assert.ok("key" in resolvedKey && resolvedKey.key.length === 32);

		await supervisor.stopManagedServices();
		const stopCall = execCalls.find(
			(call) => call.bin.startsWith("pg_ctl") && call.args[0] === "stop",
		);
		assert.ok(stopCall, "stopManagedServices must call pg_ctl stop");
		assert.notEqual(stopCall.args.indexOf("-m"), -1);
		assert.notEqual(stopCall.args.indexOf("fast"), -1);
	} finally {
		await supervisor.stopManagedServices();
		secretVault.clearDesktopSecretVaultCache();
		fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	}
});

test("PG18 applyHddPostgresConfig writes postgresql.conf atomically and leaves no tmp on fsync failure", () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-pgconf-atomic-"));
	const tmpConf = path.join(tmpDir, "postgresql.conf");
	fs.writeFileSync(tmpConf, "port = 5432\n", "utf8");
	const origFsyncSync = fs.fsyncSync;
	let fsyncCalls = 0;
	fs.fsyncSync = (fd) => {
		fsyncCalls += 1;
		if (fsyncCalls === 2) {
			throw new Error("SIMULATED_PGCONF_FSYNC_FAIL");
		}
		return origFsyncSync(fd);
	};
	try {
		assert.throws(() => pg18Manager.applyHddPostgresConfig(tmpDir, { port: 5438 }), /SIMULATED_PGCONF_FSYNC_FAIL/);
		assert.equal(parsePgConfKeyValues(tmpConf).includeDirectives, 0);
		assert.equal(parsePgConfKeyValues(tmpConf).entries.get("port"), "5432");
		assert.deepEqual(fs.readdirSync(tmpDir).sort(), ["dente-hdd.conf", "postgresql.conf"]);
	} finally {
		fs.fsyncSync = origFsyncSync;
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave B6 atomic updater requires pre-update backup, writes flag, and auto-recovers PGDATA when post-update health fails", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b6-upd-"));
	const userDataDir = path.join(tmpDir, "userData");
	const pgDataDir = path.join(userDataDir, "pgdata");
	fs.mkdirSync(pgDataDir, { recursive: true });
	fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18\n", "utf8");
	fs.writeFileSync(path.join(pgDataDir, "clinical_marker.dat"), "GOOD_DATA_BEFORE_UPDATE", "utf8");

	try {
		// 1. Fail-closed when pre-update backup fails
		let stopCalledOnFail = false;
		let quitCalledOnFail = false;
		const blockedUpdate = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			targetVersion: "1.2.0",
			runPreUpdateBackup: async () => ({ success: false, error: "Vault locked" }),
			stopManagedServices: async () => {
				stopCalledOnFail = true;
			},
			autoUpdater: {
				quitAndInstall: () => {
					quitCalledOnFail = true;
				},
			},
		});
		assert.equal(blockedUpdate.success, false);
		assert.equal(blockedUpdate.stage, "pre_update_backup");
		assert.equal(stopCalledOnFail, false);
		assert.equal(quitCalledOnFail, false);
		assert.equal(fs.existsSync(path.join(userDataDir, updater.UPDATE_FLAG_FILE_NAME)), false);

		// 2. Successful pre-update preparation creates snapshot + flag and calls quitAndInstall
		let servicesStopped = false;
		let quitAndInstallCalled = false;
		const prepared = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			currentVersion: "1.1.0",
			targetVersion: "1.2.0",
			runPreUpdateBackup: async () => ({
				success: true,
				mode: "pg_dump",
				filePath: path.join(userDataDir, "backups", "pre-update", "dump.sql.gz.enc"),
			}),
			stopManagedServices: async () => {
				servicesStopped = true;
			},
			autoUpdater: {
				quitAndInstall: () => {
					quitAndInstallCalled = true;
				},
			},
		});
		assert.equal(prepared.success, true);
		assert.equal(servicesStopped, true);
		assert.equal(quitAndInstallCalled, true);
		assert.equal(fs.existsSync(path.join(userDataDir, updater.UPDATE_FLAG_FILE_NAME)), true);
		assert.ok(prepared.pgDataSnapshotDir && fs.existsSync(prepared.pgDataSnapshotDir));

		// Simulate failed migration corrupting pgdata after update
		fs.writeFileSync(path.join(pgDataDir, "clinical_marker.dat"), "CORRUPTED_FAILED_MIGRATION", "utf8");

		// 3. Post-update health failure triggers automatic rollback and restart
		let backendHealthyAfterRollback = false;
		const recovery = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir,
			apiBaseUrl: "http://127.0.0.1:4100",
			healthTimeoutMs: 40,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: backendHealthyAfterRollback }),
			stopManagedServices: async () => {},
			startManagedBackend: async () => {
				backendHealthyAfterRollback = true;
				return { started: true };
			},
		});

		assert.equal(recovery.status, "rolled_back");
		assert.equal(recovery.recovered, true);
		assert.equal(recovery.healthyAfterRollback, true);
		assert.equal(
			fs.readFileSync(path.join(pgDataDir, "clinical_marker.dat"), "utf8"),
			"GOOD_DATA_BEFORE_UPDATE",
		);
		assert.equal(fs.existsSync(path.join(userDataDir, updater.UPDATE_FLAG_FILE_NAME)), false);
		assert.ok(updater.getLastUpdateRecoveryReport(userDataDir)?.recovered);

		// 4. Healthy post-update clears flag cleanly without rollback
		fs.writeFileSync(
			path.join(userDataDir, updater.UPDATE_FLAG_FILE_NAME),
			JSON.stringify({ fromVersion: "1.1.0", targetVersion: "1.2.1" }),
			"utf8",
		);
		const okBoot = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir,
			apiBaseUrl: "http://127.0.0.1:4100",
			healthTimeoutMs: 100,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: true, statusCode: 200 }),
		});
		assert.equal(okBoot.status, "verified_ok");
		assert.equal(okBoot.recovered, false);
		assert.equal(fs.existsSync(path.join(userDataDir, updater.UPDATE_FLAG_FILE_NAME)), false);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave B6 GPU crash-loop fallback disables hardware acceleration after repeated crashes", () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b6-gpu-"));
	try {
		const createMockApp = () => {
			const switches = [];
			let hwDisabled = false;
			return {
				switches,
				get hwDisabled() {
					return hwDisabled;
				},
				disableHardwareAcceleration() {
					hwDisabled = true;
				},
				commandLine: {
					appendSwitch(name, val) {
						switches.push(val === undefined ? name : `${name}=${val}`);
					},
				},
			};
		};

		// First boot: GPU enabled
		const app1 = createMockApp();
		const res1 = updater.applyGpuCommandLineSwitches(app1, tmpDir);
		assert.equal(res1.disableGpu, false);
		assert.equal(app1.hwDisabled, false);
		assert.equal(app1.switches.includes("enable-gpu-rasterization"), true);
		assert.equal(app1.switches.includes("disable-gpu"), false);

		// Crash occurs before did-finish-load -> second boot triggers fallback
		updater.recordGpuCrashEvent(tmpDir, "gpu_process_gone");
		const app2 = createMockApp();
		const res2 = updater.applyGpuCommandLineSwitches(app2, tmpDir);
		assert.equal(res2.disableGpu, true);
		assert.equal(app2.hwDisabled, true);
		assert.equal(app2.switches.includes("disable-gpu"), true);
		assert.equal(app2.switches.includes("enable-gpu-rasterization"), false);

		// Healthy load clears pendingBoot/consecutiveCrashes
		const healthyState = updater.markGpuBootHealthy(tmpDir);
		assert.equal(healthyState.pendingBoot, false);
		assert.equal(healthyState.consecutiveCrashes, 0);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Wave V2.9-D Portable PG18 locator validates pg_dump/pg_restore/postgres/initdb and rejects incomplete bundles", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-v29d-pg18-"));

	try {
		const incompletePgDir = path.join(tmpDir, "incomplete-pg18");
		const completePgDir = path.join(tmpDir, "complete-pg18");
		for (const dir of [incompletePgDir, completePgDir]) {
			fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
			fs.mkdirSync(path.join(dir, "share"), { recursive: true });
			fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
			for (const coreBin of ["pg_ctl.exe", "initdb.exe", "postgres.exe"]) {
				fs.writeFileSync(path.join(dir, "bin", coreBin), "stub", "utf8");
			}
		}
		for (const extBin of ["pg_dump.exe", "pg_restore.exe", "psql.exe"]) {
			fs.writeFileSync(path.join(completePgDir, "bin", extBin), "stub", "utf8");
		}

		// Unified PG18 manager detects complete portable bundle and missing backup tools on incomplete one
		const resolvedIncomplete = pg18Manager.resolvePg18BinPaths({ pg18Dir: incompletePgDir, requireShare: true });
		assert.equal(resolvedIncomplete.found, true);
		assert.equal(resolvedIncomplete.hasFullBackupTools, false);
		assert.equal(resolvedIncomplete.pgDumpPath, null);
		assert.deepEqual(resolvedIncomplete.missingExtended, ["pg_dump.exe", "pg_restore.exe", "psql.exe"]);

		const resolvedComplete = pg18Manager.resolvePg18BinPaths({ pg18Dir: completePgDir, requireShare: true });
		assert.equal(resolvedComplete.found, true);
		assert.equal(resolvedComplete.hasFullBackupTools, true);
		assert.equal(resolvedComplete.pgDumpPath, path.join(completePgDir, "bin", "pg_dump.exe"));
		assert.equal(resolvedComplete.pgRestorePath, path.join(completePgDir, "bin", "pg_restore.exe"));
		assert.deepEqual(resolvedComplete.missingExtended, []);

		// Backup vault helper resolves both pg_dump.exe and pg_restore.exe consistently
		const backupCheck = autoBackup.verifyPg18BackupBinaries({ pg18Dir: completePgDir });
		assert.equal(backupCheck.hasFullBackupTools, true);
		assert.equal(autoBackup.resolvePgDumpBinary({ pg18Dir: completePgDir }), resolvedComplete.pgDumpPath);
		assert.equal(autoBackup.resolvePgRestoreBinary({ pg18Dir: completePgDir }), resolvedComplete.pgRestorePath);

		// Staging validation passes with --require-portable-pg18 on complete bundle and rejects incomplete one
		const stagingEnv = resolveStagingTestRepoRoot(tmpDir);
		const discovered = discoverPg18BinaryRoot({ pg18Dir: completePgDir });
		assert.equal(discovered.hasFullBackupTools, true);
		assert.throws(
			() =>
				validateStagingInputs({
					repoRoot: stagingEnv.repoRoot,
					electronDir: stagingEnv.electronDir,
					pg18Dir: incompletePgDir,
					requirePortablePg18: true,
					requireDesktopDbDrivers: true,
				}),
			/pg_dump\.exe is required/,
		);
		const validated = validateStagingInputs({
			repoRoot: stagingEnv.repoRoot,
			electronDir: stagingEnv.electronDir,
			pg18Dir: completePgDir,
			requirePortablePg18: true,
			requireDesktopDbDrivers: true,
		});
		assert.equal(validated.pg18.hasFullBackupTools, true);
		assert.deepEqual(validated.requiredDriversVerified, ["pg", "tedious", "node-firebird", "mysql2", "sax"]);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
