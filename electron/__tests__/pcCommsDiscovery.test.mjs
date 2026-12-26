import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import test from "node:test";
import {
	discoverPcComms,
	parseRegQueryValue,
} from "../src/pcCommsDiscovery.cjs";
import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";

test("pcCommsDiscovery: non-win32 returns explicit unsupported status without running executables", async () => {
	let execCalled = false;
	const res = await discoverPcComms({
		platform: "linux",
		execFileFn: async () => {
			execCalled = true;
			return { stdout: "" };
		},
	});
	assert.equal(res.ok, true);
	assert.equal(res.platform, "linux");
	assert.equal(res.status, "unsupported");
	assert.equal(execCalled, false);
	assert.equal(res.telProtocolHandler, null);
	assert.equal(res.phoneLink.found, false);
	assert.deepEqual(res.softphones, []);
	assert.deepEqual(res.kktDrivers, []);
	assert.deepEqual(res.remoteSupport, []);
});

test("pcCommsDiscovery: win32 parses tel:, Phone Link, messengers, softphones, 1C ibases.v8i, KKT, CryptoPro & remote support", async () => {
	const existingPaths = new Set(
		[
			"C:\\Users\\Admin\\AppData\\Local\\WhatsApp\\WhatsApp.exe",
			"C:\\Users\\Admin\\AppData\\Roaming\\Telegram Desktop\\Telegram.exe",
			"C:\\Users\\Admin\\AppData\\Local\\MicroSIP\\MicroSIP.exe",
			"C:\\Program Files (x86)\\Zoiper5\\Zoiper5.exe",
			"C:\\Users\\Admin\\AppData\\Roaming\\1C\\1CEStart\\ibases.v8i",
			"C:\\Program Files (x86)\\ATOL\\Drivers10",
			"C:\\Program Files\\Crypto Pro\\CSP\\csptest.exe",
			"C:\\Program Files (x86)\\AnyDesk\\AnyDesk.exe",
		].map((p) => p.toLowerCase()),
	);
	const ibasesContent = [
		"[Зубная клиника Бухгалтерия]",
		"Connect=File=\"C:\\1C\\Base1\";",
		"[Зарплата и кадры]",
		"Connect=File=\"C:\\1C\\Base2\";",
	].join("\r\n");

	const execCalls = [];
	const res = await discoverPcComms({
		platform: "win32",
		env: {
			LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
			APPDATA: "C:\\Users\\Admin\\AppData\\Roaming",
			ProgramFiles: "C:\\Program Files",
			"ProgramFiles(x86)": "C:\\Program Files (x86)",
		},
		fsImpl: {
			existsSync: (p) => existingPaths.has(path.win32.normalize(p).toLowerCase()),
			statSync: () => ({ size: Buffer.byteLength(ibasesContent, "utf8") }),
			readFileSync: () => ibasesContent,
		},
		execFileFn: async (bin, args, opts) => {
			assert.equal(opts.windowsHide, true, "Every child exec must set windowsHide: true");
			execCalls.push({ bin, args });
			if (bin === "reg.exe") {
				const joined = args.join(" ");
				if (joined.includes("UrlAssociations\\tel\\UserChoice")) {
					return {
						stdout:
							"HKEY_CURRENT_USER\\...\\UserChoice\r\n    ProgId    REG_SZ    AppXYourPhoneTel\r\n",
					};
				}
				if (joined.includes("HKCR\\tel\\shell\\open\\command")) {
					return {
						stdout:
							"HKEY_CLASSES_ROOT\\tel\\shell\\open\\command\r\n    (По умолчанию)    REG_SZ    \"C:\\Program Files\\PhoneLink\\Phone.exe\" \"%1\"\r\n",
					};
				}
				const err = new Error("ERROR: The system was unable to find the specified registry key or value.");
				err.code = 1;
				err.stderr = err.message;
				throw err;
			}
			if (bin === "powershell.exe") {
				return {
					stdout:
						"Microsoft.YourPhone|1.25012.100.0\r\n5319275A.WhatsAppDesktop|2.2504.2.0\r\n",
				};
			}
			throw new Error(`Unexpected executable: ${bin}`);
		},
	});

	assert.equal(res.ok, true);
	assert.equal(res.status, "ready");
	assert.equal(res.telProtocolHandler?.progId, "AppXYourPhoneTel");
	assert.equal(res.phoneLink.found, true);
	assert.equal(res.phoneLink.version, "1.25012.100.0");
	assert.equal(res.whatsappDesktop.found, true);
	assert.equal(res.telegramDesktop.found, true);
	assert.deepEqual(
		res.softphones.map((s) => s.id),
		["microsip", "zoiper"],
	);
	assert.equal(res.oneCIbases.found, true);
	assert.equal(res.oneCIbases.databaseCount, 2);
	assert.deepEqual(
		res.kktDrivers.map((k) => k.id),
		["atol"],
	);
	assert.equal(res.cryptoPro.found, true);
	assert.deepEqual(
		res.remoteSupport.map((r) => r.id),
		["anydesk"],
	);
	assert.equal(res.warnings.length, 0);
	assert.ok(execCalls.length >= 2);
});

test("pcCommsDiscovery: surfaces access-denied errors in warnings without silent catch", async () => {
	const res = await discoverPcComms({
		platform: "win32",
		env: {
			LOCALAPPDATA: "C:\\EmptyLocal",
			APPDATA: "C:\\EmptyRoaming",
			ProgramFiles: "C:\\NoPF",
			"ProgramFiles(x86)": "C:\\NoPF86",
		},
		fsImpl: {
			existsSync: () => false,
			statSync: () => ({ size: 0 }),
			readFileSync: () => "",
		},
		execFileFn: async () => {
			const err = new Error("Access is denied");
			err.code = 1;
			err.stderr = "ERROR: Access is denied.";
			throw err;
		},
	});
	assert.equal(res.ok, true);
	assert.ok(res.warnings.length > 0, "Real errors must be surfaced in warnings");
	assert.equal(
		parseRegQueryValue("    (Default)    REG_SZ    \"C:\\App\\app.exe\" \"%1\"", "(Default)"),
		"\"C:\\App\\app.exe\" \"%1\"",
	);
});

test("denteHwAgentServer: GET /comms-discovery requires X-Dente-Agent-Token and returns discovery payload", async () => {
	const token = crypto.randomBytes(16).toString("hex");
	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: token,
		commsDiscoveryFn: async () => ({
			ok: true,
			platform: "win32",
			status: "ready",
			telProtocolHandler: { progId: "AppXYourPhoneTel", command: null },
			phoneLink: { found: true, version: "1.0", source: "appx" },
			whatsappDesktop: { found: false, path: null, version: null, source: null },
			telegramDesktop: { found: true, path: "C:\\TG\\Telegram.exe", source: "desktop_exe" },
			softphones: [],
			oneCIbases: { found: false, path: null, databaseCount: 0 },
			kktDrivers: [],
			cryptoPro: { found: false, path: null },
			remoteSupport: [],
			warnings: [],
		}),
	});
	try {
		const unauthRes = await fetch(`${agent.baseUrl}/comms-discovery`);
		assert.equal(unauthRes.status, 401);

		const authRes = await fetch(`${agent.baseUrl}/comms-discovery`, {
			headers: { "X-Dente-Agent-Token": token },
		});
		assert.equal(authRes.status, 200);
		const body = await authRes.json();
		assert.equal(body.ok, true);
		assert.equal(body.phoneLink.found, true);
		assert.equal(body.telegramDesktop.found, true);
	} finally {
		await agent.close();
	}
});
