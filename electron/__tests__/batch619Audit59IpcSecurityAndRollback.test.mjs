/**
 * Batch619 — Audit59-RO Electron Native IPC Security & Atomic Rollback Regression Tests
 * Covers A59-01, A59-02, A59-03, A59-04, A59-05.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { runVaultBackupCycle, triggerApiBackup } from "../src/autoBackupVaultRunner.cjs";
import { startDenteHwAgentServer, validateNetworkPrinterTarget } from "../src/denteHwAgentServer.cjs";
import {
	clearDesktopSecretVaultCache,
	createAesGcmStorageBackend,
	loadOrCreateDesktopSecrets,
} from "../src/desktopSecretVault.cjs";
import { setActiveApiBaseUrl, setTrustedLanCaPem } from "../src/embeddedServerSupervisor.cjs";
import {
	buildCliArgsFromTemplate,
	getVendorCliTemplate,
	launchCliBridge,
	launchSlidaExport,
	launchVddsExport,
	validateImagingExecutablePath,
} from "../src/imagingExchangeProtocols.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import { IPC_VALIDATION_ERROR_CODE } from "../src/ipcValidation.cjs";
import { ensureClinicLanTlsFiles } from "../src/lanTlsAndDiscovery.cjs";
import {
	extractToLocalNdjson,
	isSafeIngestUrl,
	restoreBakLocalDb,
	validateMigrationOutputDir,
} from "../src/migrationLocalBridge.cjs";
import { saveWorkstationLocalConfig } from "../src/workstationIdentityBridge.cjs";

const APP_ORIGIN = "http://127.0.0.1:4199";
const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function setupIpcHarness(userDataDir) {
	const mainFrame = { url: `${APP_ORIGIN}/` };
	const win = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: win.webContents, senderFrame: mainFrame };
	const registered = new Map();
	registerIpcHandlers({
		ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
		getMainWindow: () => win,
		getAllowedOrigins: () => [APP_ORIGIN],
		getUserDataDir: () => userDataDir,
	});
	return { registered, validEvent };
}

afterEach(async () => {
	clearDesktopSecretVaultCache();
	setActiveApiBaseUrl(null);
	setTrustedLanCaPem(null);
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		if (typeof srv.close === "function") {
			await srv.close();
		} else {
			await new Promise((resolve) => srv.close(() => resolve()));
		}
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch619 Audit59-RO Electron Native IPC Security", () => {
	it("A59-01: run-vault-backup blocks RFC1918 SSRF, enforces .strict(), fails closed on null vault, and forwards caCertPem on HTTPS server_host", async () => {
		const userDataDir = makeTempDir("dente-b619-vault-");
		const { registered, validEvent } = setupIpcHarness(userDataDir);

		// 1. RFC1918 SSRF and extra fields rejected at schema & IPC layer
		for (const badUrl of [
			"http://192.168.1.50:4100",
			"http://10.0.0.2:4100",
			"http://172.16.0.9:4100",
			"https://evil.example",
			"http://user:pass@127.0.0.1:4100",
		]) {
			await assert.rejects(
				() => registered.get("dente:run-vault-backup")(validEvent, { apiBaseUrl: badUrl }),
				(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
				`Expected IPC_VALIDATION_ERROR_CODE for ${badUrl}`,
			);
			const directRes = await triggerApiBackup(badUrl, "tok");
			assert.equal(directRes.ok, false);
			assert.equal(directRes.reason, "untrusted_api_base_url");
		}
		assert.throws(() =>
			ipcSchemas["dente:run-vault-backup"].parse({
				apiBaseUrl: "http://127.0.0.1:4100",
				extraField: "nope",
			}),
		);

		// 2. Uninitialized vault fails closed with VAULT_NOT_INITIALIZED (no silent pg_dump fallback)
		const coldRes = await registered.get("dente:run-vault-backup")(validEvent, {});
		assert.equal(coldRes.success, false);
		assert.equal(coldRes.code, "VAULT_NOT_INITIALIZED");

		const directNullVault = await runVaultBackupCycle({
			nodeRole: "server_host",
			vaultSecrets: null,
			userDataDir,
		});
		assert.equal(directNullVault.success, false);
		assert.equal(directNullVault.code, "VAULT_NOT_INITIALIZED");

		// 3. On HTTPS server_host with self-signed Local Root CA, IPC forwards caCertPem and completes API backup
		const tlsMat = ensureClinicLanTlsFiles({
			userDataDir,
			clinicHex: "b619ca",
			httpsPort: 4443,
		});
		setTrustedLanCaPem(tlsMat.caCertPem);

		const received = [];
		const httpsSrv = https.createServer(
			{
				cert: fs.readFileSync(tlsMat.leafCertPath, "utf8"),
				key: fs.readFileSync(tlsMat.leafKeyPath, "utf8"),
			},
			(req, res) => {
				received.push({ method: req.method, url: req.url, auth: req.headers.authorization });
				res.writeHead(200, { "content-type": "application/json" });
				res.end(JSON.stringify({ success: true, format: "DENTETB2" }));
			},
		);
		await new Promise((resolve) => httpsSrv.listen(0, "127.0.0.1", resolve));
		activeServers.push({ close: () => new Promise((r) => httpsSrv.close(() => r())) });
		const httpsPort = httpsSrv.address().port;
		const httpsBaseUrl = `https://127.0.0.1:${httpsPort}`;
		setActiveApiBaseUrl(httpsBaseUrl);

		await saveWorkstationLocalConfig({ nodeRole: "server_host", clinicHexId: "b619ca" }, { userDataDir });
		const masterKey = crypto.randomBytes(32);
		loadOrCreateDesktopSecrets({
			userDataDir,
			cryptoBackend: createAesGcmStorageBackend(masterKey),
		});

		// Mismatched loopback port rejected when activeApiBaseUrl is pinned
		const mismatchRes = await registered.get("dente:run-vault-backup")(validEvent, {
			apiBaseUrl: "http://127.0.0.1:1",
		});
		assert.equal(mismatchRes.success, false);
		assert.equal(mismatchRes.code, "UNTRUSTED_API_BASE_URL");

		// Valid call omits apiBaseUrl -> uses trusted active HTTPS URL + pinned caCertPem
		const okRes = await registered.get("dente:run-vault-backup")(validEvent, {});
		assert.equal(okRes.success, true);
		assert.equal(okRes.mode, "api");
		assert.equal(received.length, 1);
		assert.equal(received[0].url, "/api/settings/backup/create");
		assert.ok(String(received[0].auth).startsWith("Bearer "));
	});

	it("A59-02: imaging bridges enforce protectedDirs, trusted exe roots, registered ini paths, and quote-safe array argv", async () => {
		const root = makeTempDir("dente-b619-img-");
		const userDataDir = path.join(root, "userData");
		const pgdataDir = path.join(userDataDir, "pgdata");
		const vaultDir = path.join(userDataDir, "vault");
		const downloadsDir = path.join(root, "Downloads");
		const tempBinDir = path.join(root, "Temp");
		fs.mkdirSync(pgdataDir, { recursive: true });
		fs.mkdirSync(vaultDir, { recursive: true });
		fs.mkdirSync(downloadsDir, { recursive: true });
		fs.mkdirSync(tempBinDir, { recursive: true });

		const protectedDirs = [
			pgdataDir,
			vaultDir,
			path.join(userDataDir, "backups"),
			path.join(userDataDir, "lan-tls"),
			path.join(userDataDir, "win32-worker"),
		];

		// 1. SLIDA sifiledb.ini redirecting siomin.sdx into protected vault/pgdata must fail closed
		const hostileIni = path.join(root, "sifiledb.ini");
		fs.writeFileSync(
			hostileIni,
			`[FromStation0]\r\nFile=${path.join(vaultDir, "siomin.sdx")}\r\n`,
			"utf8",
		);
		assert.throws(
			() => launchSlidaExport(
				{ vendor: "sirona", targetDir: path.join(root, "out"), sifiledbPath: hostileIni, patient: { patientId: "P1" } },
				{ protectedDirs },
			),
			/UNSAFE_SIOMIN_PATH/,
		);

		// 2. Executable with allowlisted vendor name in Downloads/Temp MUST be rejected without DI root override
		const fakeDownloadsExe = path.join(downloadsDir, "ezdent-i.exe");
		const fakeTempExe = path.join(tempBinDir, "VTE2Loader32.exe");
		fs.writeFileSync(fakeDownloadsExe, "MZ", "ascii");
		fs.writeFileSync(fakeTempExe, "MZ", "ascii");
		assert.equal(validateImagingExecutablePath(fakeDownloadsExe, { platform: "win32", protectedDirs }).ok, false);
		assert.equal(validateImagingExecutablePath(fakeTempExe, { platform: "win32", protectedDirs }).ok, false);

		// 3. Executable inside protectedDirs AND outputDir inside protectedDirs both fail closed (never write linkage.xml)
		const protectedVatechExe = path.join(vaultDir, "VTE2Loader32.exe");
		fs.writeFileSync(protectedVatechExe, "MZ", "ascii");
		const protectedCliRes = await launchCliBridge(
			{ vendor: "vatech", exePath: protectedVatechExe, patient: { patientId: "P1" } },
			{ protectedDirs, allowedExecutables: [protectedVatechExe] },
		);
		assert.equal(protectedCliRes.success, false);
		assert.equal(protectedCliRes.code, "UNTRUSTED_EXECUTABLE_PATH");
		assert.equal(fs.existsSync(path.join(vaultDir, "linkage.xml")), false);

		const allowedBinDir = path.join(root, "AllowedVatech");
		fs.mkdirSync(allowedBinDir, { recursive: true });
		const allowedVatechExe = path.join(allowedBinDir, "VTE2Loader32.exe");
		fs.writeFileSync(allowedVatechExe, "MZ", "ascii");
		const protectedOutCliRes = await launchCliBridge(
			{ vendor: "vatech", exePath: allowedVatechExe, outputDir: vaultDir, patient: { patientId: "P1" } },
			{ protectedDirs, allowedExecutableRoots: [allowedBinDir] },
		);
		assert.equal(protectedOutCliRes.success, false);
		assert.equal(protectedOutCliRes.code, "PROTECTED_OUTPUT_DIR");
		assert.equal(fs.existsSync(path.join(vaultDir, "linkage.xml")), false);

		// 4. IPC rejects arbitrary unregistered sifiledbPath / mmiIniPath from renderer
		const { registered, validEvent } = setupIpcHarness(userDataDir);
		const slidaIpc = await registered.get("dente:launch-slida-export")(validEvent, {
			vendor: "sirona",
			targetDir: path.join(root, "out"),
			sifiledbPath: hostileIni,
			patient: { patientId: "P1" },
		});
		assert.equal(slidaIpc.success, false);
		assert.equal(slidaIpc.code, "UNTRUSTED_CONFIG_PATH");

		const rogueMmi = path.join(root, "VDDS_MMI.INI");
		fs.writeFileSync(rogueMmi, `[MMI]\r\nPATDATIMPORT=${fakeDownloadsExe}\r\n`, "utf8");
		const vddsIpc = await registered.get("dente:launch-vdds-export")(validEvent, {
			targetDir: path.join(root, "out"),
			mmiIniPath: rogueMmi,
			executePatdat: true,
		});
		assert.equal(vddsIpc.success, false);
		assert.equal(vddsIpc.code, "UNTRUSTED_CONFIG_PATH");

		const vddsProtected = launchVddsExport(
			{ targetDir: path.join(root, "out"), mmiIniPath: path.join(vaultDir, "VDDS_MMI.INI") },
			{ protectedDirs },
		);
		assert.equal(vddsProtected.success, false);
		assert.equal(vddsProtected.code, "UNSAFE_MMI_INI_PATH");

		// 5. Template tokenization happens BEFORE value substitution so quotes/spaces in paths stay in one argv slot
		const quotedDir = path.join(root, 'dir with "quote" space');
		const args = buildCliArgsFromTemplate(
			getVendorCliTemplate("vatech"),
			{ patientId: "P-42" },
			{ linkageXmlPath: path.join(quotedDir, "linkage.xml") },
		);
		assert.deepEqual(args, ["-x", path.join(quotedDir, "linkage.xml"), "-c", "P-42"]);
	});

	it("A59-03: migrationLocalBridge blocks UNC, traversal, symlinks, protectedDirs, userData root, .ssh/Startup, and foreign RFC1918 ingestUrl", async () => {
		const root = makeTempDir("dente-b619-mig-");
		const userDataDir = path.join(root, "userData");
		const pgdataDir = path.join(userDataDir, "pgdata");
		const sshDir = path.join(root, ".ssh");
		const startupDir = path.join(root, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
		fs.mkdirSync(pgdataDir, { recursive: true });
		fs.mkdirSync(sshDir, { recursive: true });
		fs.mkdirSync(startupDir, { recursive: true });
		fs.writeFileSync(path.join(userDataDir, "workstation.json"), "{}", "utf8");

		const protectedDirs = [
			pgdataDir,
			path.join(userDataDir, "backups"),
			path.join(userDataDir, "vault"),
			path.join(userDataDir, "lan-tls"),
			path.join(userDataDir, "win32-worker"),
		];

		// UNC, traversal, protectedDirs, userData root, .ssh, Startup
		let sqlCmdCalls = 0;
		for (const [badBak, expectedCode] of [
			["\\\\evil.example\\share\\x.bak", "UNSAFE_SOURCE_PATH"],
			[`${root}${path.sep}..${path.sep}escape.bak`, "UNSAFE_SOURCE_PATH"],
			[path.join(pgdataDir, "x.bak"), "PROTECTED_SOURCE_PATH"],
			[path.join(userDataDir, "workstation.json"), "PROTECTED_SOURCE_PATH"],
			[path.join(sshDir, "id_rsa"), "PROTECTED_SOURCE_PATH"],
			[path.join(startupDir, "payload.bak"), "PROTECTED_SOURCE_PATH"],
		]) {
			const res = await restoreBakLocalDb(
				{ bakPath: badBak },
				{
					protectedDirs,
					userDataDir,
					runSqlCmdFn: async () => {
						sqlCmdCalls += 1;
						return "";
					},
				},
			);
			assert.equal(res.ok, false, `restoreBakLocalDb must reject ${badBak}`);
			assert.equal(res.code, expectedCode, `restoreBakLocalDb must return ${expectedCode} for ${badBak}`);
		}
		assert.equal(sqlCmdCalls, 0, "runSqlCmdFn must never execute for unsafe .bak paths");

		for (const badOut of [
			"\\\\evil.example\\share\\out",
			userDataDir,
			pgdataDir,
			sshDir,
			startupDir,
		]) {
			const check = validateMigrationOutputDir(badOut, protectedDirs, { userDataDir });
			assert.equal(check.ok, false, `validateMigrationOutputDir must reject ${badOut}`);
		}

		// Real symlink rejection for fbkPath
		const realFbk = path.join(root, "real.fbk");
		const linkDir = path.join(root, "link_dir");
		fs.writeFileSync(realFbk, "FBK", "utf8");
		fs.symlinkSync(root, linkDir, process.platform === "win32" ? "junction" : "dir");
		const fbkSymRes = await extractToLocalNdjson(
			{
				outputDir: path.join(root, "out"),
				connectorKind: "firebird_ro",
				fbkPath: path.join(linkDir, "real.fbk"),
			},
			{ protectedDirs, userDataDir },
		);
		assert.equal(fbkSymRes.ok, false);
		assert.equal(fbkSymRes.code, "SYMLINK_SOURCE_PATH");

		// Foreign RFC1918 ingestUrl rejected unless matching pinnedClinicServerUrl origin
		assert.equal(isSafeIngestUrl("http://127.0.0.1:4100/api/migration/upload", null), true);
		assert.equal(isSafeIngestUrl("http://192.168.1.99:8080/steal", null), false);
		assert.equal(
			isSafeIngestUrl("https://192.168.1.99:4443/steal", "https://dente.local:4443"),
			false,
		);
		assert.equal(
			isSafeIngestUrl("http://192.168.1.50:4443/api/migration/upload", "https://192.168.1.50:4443"),
			false,
		);
		assert.equal(
			isSafeIngestUrl("https://192.168.1.50:4443/api/migration/upload", "https://192.168.1.50:4443"),
			true,
		);

		const { registered, validEvent } = setupIpcHarness(userDataDir);
		await saveWorkstationLocalConfig(
			{ nodeRole: "client_workstation", clinicServerUrl: "https://dente.local:4443" },
			{ userDataDir },
		);
		const exfilIpc = await registered.get("dente:migration-extract-to-local-ndjson")(validEvent, {
			outputDir: path.join(root, "out"),
			connectorKind: "sqlite_ro",
			ingestUrl: "http://192.168.1.99:9000/exfil",
		});
		assert.equal(exfilIpc.ok, false);
		assert.equal(exfilIpc.code, "UNTRUSTED_INGEST_URL");
	});

	it("A59-04: hardened ipcSchemas strictly reject extra keys and prototype pollution, guard fencingEpoch/URL, and roll back workstation.json + runtime.json atomically on TLS failure", async () => {
		// Behavioral runtime verification across ALL previously-passthrough schemas (zero source-grep)
		const strictRejectCases = [
			["dente:launch-slida-export", { patient: { patientId: "P1", __b619_extra: 1 } }],
			["dente:print-document-silent", { margins: { marginType: "none", __b619_extra: 1 } }],
			["dente:export-recovery-key", { __b619_extra: 1 }],
			["dente:restore-recovery-key", { __b619_extra: 1 }],
			["dente:discover-lan-servers", { __b619_extra: 1 }],
			["dente:rediscover-relocated-lan-server", { __b619_extra: 1 }],
			["dente:run-vault-backup", { __b619_extra: 1 }],
			["dente:migration-restore-bak-localdb", { bakPath: "C:\\x.bak", __b619_extra: 1 }],
			["dente:migration-extract-to-local-ndjson", { __b619_extra: 1 }],
			["dente:migration-scan-imaging-root", { rootDir: "C:\\x", __b619_extra: 1 }],
			["dente:save-workstation-local-config", { __b619_extra: 1 }],
			["dente:save-workstation-local-config", { peripherals: JSON.parse('{"__proto__":{"polluted":1}}') }],
			["dente:save-workstation-local-config", { localBridges: JSON.parse('{"nested":{"constructor":{"prototype":{"x":1}}}}') }],
			["dente:second-display-update", { __b619_extra: 1 }],
			["dente:second-display-update", { scene: { mode: "idle", __b619_extra: 1 } }],
			["dente:run-self-healing", { __b619_extra: 1 }],
			["dente:run-self-healing", { context: { __b619_extra: 1 } }],
			["dente:build-support-bundle", { __b619_extra: 1 }],
			["dente:warm-standby-sync-now", { __b619_extra: 1 }],
			["dente:warm-standby-promote", { __b619_extra: 1 }],
			["dente:branch-lease-refresh", { leasePublicKeyPem: "spoof" }],
			["dente:branch-lease-settle", { __b619_extra: 1 }],
		];
		for (const [channel, payload] of strictRejectCases) {
			assert.equal(
				ipcSchemas[channel].safeParse(payload).success,
				false,
				`${channel} must strictly reject ${JSON.stringify(payload)}`,
			);
		}

		const userDataDir = makeTempDir("dente-b619-atomic-");
		const { registered, validEvent } = setupIpcHarness(userDataDir);

		// Establish valid solo_local baseline
		const initRes = await registered.get("dente:save-workstation-local-config")(validEvent, {
			nodeRole: "solo_local",
			displayName: "Ресепшен 1",
		});
		assert.equal(initRes.ok, true);
		const wsPath = path.join(userDataDir, "workstation.json");
		const rtPath = path.join(userDataDir, "runtime.json");
		const beforeWs = fs.readFileSync(wsPath, "utf8");
		const beforeRt = fs.readFileSync(rtPath, "utf8");

		// Guard fencingEpoch & external clinicServerUrl tampering
		const epochRes = await registered.get("dente:save-workstation-local-config")(validEvent, {
			fencingEpoch: 99,
		});
		assert.equal(epochRes.ok, false);
		assert.equal(epochRes.code, "FENCING_EPOCH_PROTECTED");

		const badUrlRes = await registered.get("dente:save-workstation-local-config")(validEvent, {
			clinicServerUrl: "https://attacker.example",
		});
		assert.equal(badUrlRes.ok, false);
		assert.equal(badUrlRes.code, "CLINIC_SERVER_URL_NOT_ALLOWLISTED");

		// Force ensureClinicLanTlsFiles() failure by blocking lan-tls path with a regular file
		fs.writeFileSync(path.join(userDataDir, "lan-tls"), "blocker", "utf8");
		const switchFail = await registered.get("dente:save-workstation-local-config")(validEvent, {
			nodeRole: "server_host",
			clinicHexId: "deadbeef",
		});
		assert.equal(switchFail.ok, false);
		assert.equal(switchFail.code, "LAN_TLS_BOOTSTRAP_FAILED");

		// ZERO split-brain: both workstation.json and runtime.json remain byte-identical to solo_local baseline
		assert.equal(fs.readFileSync(wsPath, "utf8"), beforeWs);
		assert.equal(fs.readFileSync(rtPath, "utf8"), beforeRt);
		assert.equal(JSON.parse(beforeWs).nodeRole, "solo_local");
		assert.equal(JSON.parse(beforeRt).nodeRole, "solo_local");
	});

	it("A59-05: denteHwAgentServer restricts /api/hw/print-label and /api/hw/print-escpos to standard printer ports or registered allowlist", async () => {
		const token = "b619-hw-agent-secret-token";
		const calls = [];
		const mockPrinter = {
			getSystemPrinters: async () => [],
			getWindowsSerialPorts: async () => [],
			printEscPosReceipt: async (args) => {
				calls.push(args);
				return { success: true };
			},
			printRawSpoolerBytes: async () => ({ success: true }),
			printThermalLabel: async () => ({ success: true }),
		};

		// 1. Default policy (no registry): blocks LAN scan ports (22, 445, 5432, 3389, 8080), allows 9100/9105/631/515
		assert.equal(validateNetworkPrinterTarget("192.168.1.10", 22, []).ok, false);
		assert.equal(validateNetworkPrinterTarget("192.168.1.10", 5432, []).code ?? validateNetworkPrinterTarget("192.168.1.10", 5432, []).errorCode, "PRINT_PORT_FORBIDDEN");
		assert.equal(validateNetworkPrinterTarget("192.168.1.10", 9100, []).ok, true);
		assert.equal(validateNetworkPrinterTarget("192.168.1.10", 9105, []).ok, true);

		const agent = await startDenteHwAgentServer({
			port: 0,
			pairingToken: token,
			printerBridge: mockPrinter,
			allowedLabelPrinters: [{ host: "127.0.0.1", port: 9100 }],
		});
		activeServers.push(agent);

		const headers = { "x-dente-agent-token": token, "content-type": "application/json" };
		const zpl = Buffer.from("^XA^FDTEST^FS^XZ", "utf8").toString("base64");

		// Unregistered host/port blocked even on 9100
		const blockedHost = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ host: "192.168.1.55", port: 9100, rawBase64: zpl }),
		});
		assert.equal(blockedHost.status, 403);
		assert.equal((await blockedHost.json()).errorCode, "PRINT_PRINTER_NOT_REGISTERED");

		// Unregistered port on loopback blocked
		const blockedPort = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ host: "127.0.0.1", port: 5432, rawBase64: zpl }),
		});
		assert.equal(blockedPort.status, 403);
		assert.equal((await blockedPort.json()).errorCode, "PRINT_PRINTER_NOT_REGISTERED");

		// Bad timeout rejected
		const badTimeout = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ host: "127.0.0.1", port: 9100, rawBase64: zpl, timeoutMs: 999999 }),
		});
		assert.equal(badTimeout.status, 400);
		assert.equal((await badTimeout.json()).errorCode, "INVALID_PRINT_TIMEOUT");

		// Registered printer succeeds
		const okPrint = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers,
			body: JSON.stringify({ host: "127.0.0.1", port: 9100, rawBase64: zpl, timeoutMs: 5000 }),
		});
		assert.equal(okPrint.status, 200);
		assert.equal(calls.length, 1);

		// /api/hw/print-escpos enforces same allowlist
		const blockedEscpos = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
			method: "POST",
			headers,
			body: JSON.stringify({ host: "192.168.1.55", port: 22, text: "scan" }),
		});
		assert.equal(blockedEscpos.status, 403);
		assert.equal((await blockedEscpos.json()).errorCode, "PRINT_PRINTER_NOT_REGISTERED");
	});
});
