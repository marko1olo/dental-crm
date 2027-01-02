/**
 * batch632Audit61ElectronSec.test.mjs
 *
 * Regression tests for Audit61-RO Electron security fixes:
 * - A61-03: runVaultBackupCycle rejects non-master nodeRole; unified vault/env-key gate across main & IPC
 * - A61-04: migrationLocalBridge TOCTOU symlink defense (private mkdtemp(0o700) staging + O_NOFOLLOW/dev/ino checks)
 * - A61-06:
 *   1) imagingExchangeProtocols unconditionally bans .bat/.cmd/.ps1 and FORBIDDEN_SHELL_BASENAMES even in allowedExecutables
 *   2) isSafeExtraCliArg blocks @file.rsp and key=value overrides; formatCommandLineBridge rejects traversal/UNC in path opts
 *   3) Vatech linkage.xml writes into userData/bridge-temp (never shared os.tmpdir()) and cleans up after spawn exit/error
 *   4) IPC dente:print-escpos-receipt enforces validateNetworkPrinterTarget + workstation allowlist (parity with HTTP agent)
 *   5) denteHwAgentServer validates printerName against workstation printer allowlist
 *   6) printerAndSerialBridge strips raw ESC/GS/NUL control chars from user receipt text while keeping driver commands
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import { runVaultBackupCycle } from "../src/autoBackupVaultRunner.cjs";
import {
	startDenteHwAgentServer,
	validateAllowedPrinterName,
} from "../src/denteHwAgentServer.cjs";
import { clearDesktopSecretVaultCache } from "../src/desktopSecretVault.cjs";
import {
	buildCliArgsFromTemplate,
	formatCommandLineBridge,
	getVendorCliTemplate,
	isSafeExtraCliArg,
	launchCliBridge,
	validateImagingExecutablePath,
} from "../src/imagingExchangeProtocols.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import {
	extractToLocalNdjson,
	restoreBakLocalDb,
} from "../src/migrationLocalBridge.cjs";
import { encodeCp866Buffer } from "../src/posTerminalBridge.cjs";
import {
	printEscPosReceipt,
	sanitizeEscPosText,
} from "../src/printerAndSerialBridge.cjs";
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
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		if (typeof srv.close === "function") {
			await srv.close();
		} else {
			await new Promise((r) => srv.close(() => r()));
		}
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch632 Audit61-RO Electron Security", () => {
	it("A61-03: runVaultBackupCycle rejects non-master nodeRole and aligns vault/env encryption key gate", async () => {
		const userDataDir = makeTempDir("dente-b632-vault-");
		const prevEnvKey = process.env.CLINIC_ENCRYPTION_KEY;
		try {
			delete process.env.CLINIC_ENCRYPTION_KEY;

			// Non-master roles MUST be refused even with an encryption key
			for (const badRole of ["client_workstation", "warm_standby", "branch_cache", "cloud_saas"]) {
				const res = await runVaultBackupCycle({
					nodeRole: badRole,
					userDataDir,
					encryptionKey: "synthetic-strong-key-material-32-bytes-minimum!",
				});
				assert.equal(res.success, false, `Expected refusal for ${badRole}`);
				assert.equal(res.code, "BACKUP_ROLE_FORBIDDEN");
			}

			// Missing vault AND missing env key -> VAULT_NOT_INITIALIZED
			const uninit = await runVaultBackupCycle({
				nodeRole: "solo_local",
				requireVaultSecrets: true,
				userDataDir,
			});
			assert.equal(uninit.success, false);
			assert.equal(uninit.code, "VAULT_NOT_INITIALIZED");

			// Explicit env key on solo_local passes init gate (reaches pg_dump or API rather than VAULT_NOT_INITIALIZED)
			const { registered, validEvent } = setupIpcHarness(userDataDir);
			await saveWorkstationLocalConfig({ nodeRole: "client_workstation" }, { userDataDir });
			process.env.CLINIC_ENCRYPTION_KEY = "synthetic-env-key-for-batch632-32-bytes-min";
			const ipcClientRole = await registered.get("dente:run-vault-backup")(validEvent, {});
			assert.equal(ipcClientRole.success, false);
			assert.equal(ipcClientRole.code, "BACKUP_ROLE_FORBIDDEN");
		} finally {
			if (prevEnvKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
			else process.env.CLINIC_ENCRYPTION_KEY = prevEnvKey;
		}
	});

	it("A61-04: migrationLocalBridge stages .bak into private temp dir and rejects symlink swap before sqlcmd/gbak", async () => {
		const root = makeTempDir("dente-b632-mig-");
		const bakPath = path.join(root, "clinic.bak");
		fs.writeFileSync(bakPath, "BAK_CONTENT_123", "utf8");

		const seenSql = [];
		const okRes = await restoreBakLocalDb(
			{ bakPath },
			{
				runSqlCmdFn: async (sqlText) => {
					seenSql.push(sqlText);
					if (sqlText.startsWith("RESTORE FILELISTONLY")) {
						return "LogicalName\tPhysicalName\tType\nData\tC:\\d.mdf\tD\n";
					}
					return "";
				},
			},
		);
		assert.equal(okRes.ok, true, okRes.error);
		const fileListSql = seenSql.find((q) => q.startsWith("RESTORE FILELISTONLY")) || "";
		assert.equal(fileListSql.includes(bakPath), false, "sqlcmd must read staged private copy, not raw user path");
		assert.ok(fileListSql.includes("staged_source.bak"), "sqlcmd must read staged_source.bak inside mkdtemp");

		// Symlinked .bak rejected before staging
		const linkBak = path.join(root, "linked.bak");
		fs.symlinkSync(bakPath, linkBak, "file");
		let sqlCalled = 0;
		const symRes = await restoreBakLocalDb(
			{ bakPath: linkBak },
			{
				runSqlCmdFn: async () => {
					sqlCalled += 1;
					return "";
				},
			},
		);
		assert.equal(symRes.ok, false);
		assert.equal(symRes.code, "SYMLINK_SOURCE_PATH");
		assert.equal(sqlCalled, 0);

		// Symlinked outputDir rejected before writing NDJSON
		const realOut = path.join(root, "real_out");
		fs.mkdirSync(realOut, { recursive: true });
		const linkOut = path.join(root, "link_out");
		fs.symlinkSync(realOut, linkOut, process.platform === "win32" ? "junction" : "dir");
		const outRes = await extractToLocalNdjson({
			outputDir: linkOut,
			connectorKind: "sqlite_ro",
			tables: ["patients"],
		});
		assert.equal(outRes.ok, false);
		assert.equal(outRes.code, "UNSAFE_OUTPUT_DIR");
	});

	it("A61-06: imagingExchangeProtocols bans .bat/.cmd/shells even in allowedExecutables, blocks @file.rsp, and cleans Vatech linkage.xml in userData/bridge-temp", async () => {
		const root = makeTempDir("dente-b632-img-");
		const userDataDir = path.join(root, "userData");
		fs.mkdirSync(userDataDir, { recursive: true });

		// 1. .bat / .cmd / cmd.exe rejected even if explicitly passed in allowedExecutables (BatBadBut)
		for (const fileName of ["evil.bat", "evil.cmd", "cmd.exe", "powershell.exe", "drop.ps1"]) {
			const filePath = path.join(root, fileName);
			fs.writeFileSync(filePath, "echo hi", "utf8");
			const verdict = validateImagingExecutablePath(filePath, {
				platform: "win32",
				allowedExecutables: [filePath],
			});
			assert.equal(verdict.ok, false, `${fileName} MUST be denied even inside allowedExecutables`);
			assert.equal(verdict.code, "UNTRUSTED_EXECUTABLE_PATH");
		}

		// 2. @file.rsp and key=value rejected by isSafeExtraCliArg; UNC/traversal in path opts rejected
		assert.equal(isSafeExtraCliArg("@response.rsp"), false);
		assert.equal(isSafeExtraCliArg("config=evil.ini"), false);
		assert.equal(isSafeExtraCliArg(path.join(root, "safe.dcm")), true);
		assert.throws(
			() =>
				formatCommandLineBridge(
					getVendorCliTemplate("vatech"),
					{ patientId: "P1" },
					{ linkageXmlPath: "\\\\evil\\share\\linkage.xml" },
				),
			/UNSAFE_PATH_PARAM/,
		);
		assert.throws(
			() =>
				buildCliArgsFromTemplate(
					getVendorCliTemplate("genoray"),
					{ patientId: "P1" },
					{ importIniPath: "C:\\safe\\..\\evil.ini" },
				),
			/UNSAFE_PATH_PARAM/,
		);

		// 3. Vatech fallback writes into userData/bridge-temp (NOT os.tmpdir()/dente_vatech_bridge) and cleans up on child exit
		const fakeExe = "C:\\Program Files\\Vatech\\EzDent-i\\VTE2Loader32.exe";
		let capturedLinkagePath = "";
		let spawnedChild = null;
		const res = await launchCliBridge(
			{
				vendor: "vatech",
				exePath: fakeExe,
				patient: { patientId: "P-99", lastName: "Тест", firstName: "Пациент" },
			},
			{
				platform: "win32",
				userDataDir,
				allowedExecutables: [fakeExe],
				existsSyncFn: () => true,
				tempCleanupDelayMs: 60_000,
				spawnFn: (_cmd, args) => {
					capturedLinkagePath = args[1] || "";
					assert.ok(fs.existsSync(capturedLinkagePath), "linkage.xml must exist while child starts");
					const child = new EventEmitter();
					child.pid = 42424;
					child.unref = () => {};
					spawnedChild = child;
					return child;
				},
			},
		);
		assert.equal(res.success, true, res.error);
		assert.ok(
			capturedLinkagePath.startsWith(path.join(userDataDir, "bridge-temp")),
			`Expected linkage.xml inside userData/bridge-temp, got ${capturedLinkagePath}`,
		);
		assert.equal(
			capturedLinkagePath.includes("dente_vatech_bridge"),
			false,
			"Must not place PHI linkage.xml in shared os.tmpdir()",
		);
		spawnedChild.emit("exit", 0);
		assert.equal(fs.existsSync(capturedLinkagePath), false, "linkage.xml must be deleted when viewer exits");
	});

	it("A61-06: IPC dente:print-escpos-receipt & HTTP agent enforce printer allowlist/ports and strip ESC/GS from receipt text", async () => {
		// 1. Control byte stripping keeps \t, \r, \n and strips ESC (0x1B), GS (0x1D), NUL (0x00)
		const dirtyText = "Итог\x1b@\x1dp\x00\x1dV\x00\n\tСпасибо\r\n";
		const cleaned = sanitizeEscPosText(dirtyText);
		assert.equal(cleaned, "Итог@pV\n\tСпасибо\r\n");
		assert.equal(cleaned.includes("\x1b"), false);
		assert.equal(cleaned.includes("\x1d"), false);
		assert.equal(cleaned.includes("\x00"), false);

		// TCP wire check: driver init/CP866/cut commands intact, injected ESC/GS stripped from user text
		const received = [];
		const tcpSrv = net.createServer((sock) => sock.on("data", (chunk) => received.push(chunk)));
		activeServers.push(tcpSrv);
		await new Promise((r) => tcpSrv.listen(0, "127.0.0.1", r));
		const tcpRes = await printEscPosReceipt({
			host: "127.0.0.1",
			port: tcpSrv.address().port,
			text: "Сумма\x1bp\x00\x00\x1dV\x00100",
			cutPaper: true,
		});
		assert.equal(tcpRes.success, true);
		await new Promise((r) => setTimeout(r, 30));
		const wire = Buffer.concat(received);
		assert.deepEqual([...wire.subarray(0, 5)], [0x1b, 0x40, 0x1b, 0x74, 0x11], "Driver init & CP866 must remain intact");
		assert.deepEqual([...wire.subarray(wire.length - 3)], [0x1d, 0x56, 0x00], "Driver cut command must remain intact");
		const userPayload = wire.subarray(5, wire.length - 3);
		assert.equal(userPayload.includes(0x1b), false, "User payload must contain 0 ESC bytes");
		assert.equal(userPayload.includes(0x1d), false, "User payload must contain 0 GS bytes");
		assert.equal(userPayload.includes(0x00), false, "User payload must contain 0 NUL bytes");
		assert.deepEqual(userPayload, encodeCp866Buffer("СуммаpV100"));

		// 2. IPC dente:print-escpos-receipt blocks non-printer port and unregistered LAN host
		const userDataDir = makeTempDir("dente-b632-ipc-print-");
		const { registered, validEvent } = setupIpcHarness(userDataDir);
		const badPortRes = await registered.get("dente:print-escpos-receipt")(validEvent, {
			host: "127.0.0.1",
			port: 5432,
			text: "scan",
		});
		assert.equal(badPortRes.success, false);
		assert.equal(badPortRes.errorCode, "PRINT_PORT_FORBIDDEN");

		await saveWorkstationLocalConfig(
			{ peripherals: { printers: [{ host: "127.0.0.1", port: 9100 }, "ReceiptPrinter-1"] } },
			{ userDataDir },
		);
		const unregHostRes = await registered.get("dente:print-escpos-receipt")(validEvent, {
			host: "192.168.1.99",
			port: 9100,
			text: "x",
		});
		assert.equal(unregHostRes.success, false);
		assert.equal(unregHostRes.errorCode, "PRINT_PRINTER_NOT_REGISTERED");

		// 3. HTTP HW agent validates printerName against configured printer names
		assert.equal(validateAllowedPrinterName("ReceiptPrinter-1", ["ReceiptPrinter-1"]).ok, true);
		assert.equal(validateAllowedPrinterName("EvilSpooler", ["ReceiptPrinter-1"]).ok, false);

		const agent = await startDenteHwAgentServer({
			port: 0,
			pairingToken: "b632-agent-token-123456",
			allowedLabelPrinters: ["ReceiptPrinter-1"],
			printerBridge: {
				getSystemPrinters: async () => [],
				getWindowsSerialPorts: async () => [],
				printEscPosReceipt: async () => ({ success: true }),
				printRawSpoolerBytes: async () => ({ success: true }),
				printThermalLabel: async () => ({ success: true }),
			},
		});
		activeServers.push(agent);

		const blockedNameRes = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
			method: "POST",
			headers: { "x-dente-agent-token": "b632-agent-token-123456", "content-type": "application/json" },
			body: JSON.stringify({ printerName: "EvilSpooler", text: "hi" }),
		});
		assert.equal(blockedNameRes.status, 403);
		assert.equal((await blockedNameRes.json()).errorCode, "PRINT_PRINTER_NOT_REGISTERED");

		const allowedNameRes = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
			method: "POST",
			headers: { "x-dente-agent-token": "b632-agent-token-123456", "content-type": "application/json" },
			body: JSON.stringify({ printerName: "ReceiptPrinter-1", text: "hi" }),
		});
		assert.equal(allowedNameRes.status, 200);
	});
});
