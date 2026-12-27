import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";
import { getPosixSerialPorts } from "../src/printerAndSerialBridge.cjs";
import {
	hasBinaryOnPath,
	parseSaneDeviceList,
	querySaneDevices,
} from "../src/twainWiaScannerBridge.cjs";

test("getPosixSerialPorts filters Linux USB/ACM and macOS cu.* ports without shell execution", async () => {
	const winRes = await getPosixSerialPorts({ platform: "win32" });
	assert.deepEqual(winRes, []);

	const linuxPorts = await getPosixSerialPorts({
		platform: "linux",
		devDir: "/dev",
		readdirFn: async () => ["ttyS0", "ttyS1", "ttyUSB1", "ttyACM0", "ttyUSB0", "rfcomm0", "null"],
	});
	assert.deepEqual(
		linuxPorts.map((p) => p.path),
		["/dev/rfcomm0", "/dev/ttyACM0", "/dev/ttyUSB0", "/dev/ttyUSB1"],
	);

	const macPorts = await getPosixSerialPorts({
		platform: "darwin",
		devDir: "/dev",
		readdirFn: async () => [
			"cu.debug-console",
			"cu.Bluetooth-Incoming-Port",
			"cu.usbserial-110",
			"cu.usbmodem2101",
			"tty.usbserial-110",
		],
	});
	assert.deepEqual(
		macPorts.map((p) => p.path),
		["/dev/cu.usbmodem2101", "/dev/cu.usbserial-110"],
	);

	const missingDir = await getPosixSerialPorts({
		platform: "linux",
		devDir: "/dev-missing",
		readdirFn: async () => {
			const err = new Error("ENOENT");
			err.code = "ENOENT";
			throw err;
		},
	});
	assert.deepEqual(missingDir, []);
});

test("parseSaneDeviceList, querySaneDevices, and hasBinaryOnPath behave honestly without shell injection", async () => {
	const sampleStdout = [
		"device `pixma:04A9176D_123456' is a CANON Canon PIXMA TS5000 multi-function peripheral",
		"device `escl:http://127.0.0.1:60000' is a HP DeskJet flatbed scanner",
		"No other scanners found.",
	].join("\n");

	const parsed = parseSaneDeviceList(sampleStdout);
	assert.equal(parsed.length, 2);
	assert.equal(parsed[0].source, "sane");
	assert.equal(parsed[0].deviceId, "pixma:04A9176D_123456");
	assert.equal(parsed[1].deviceId, "escl:http://127.0.0.1:60000");

	// Skipped on Windows
	const winDevices = await querySaneDevices({ platform: "win32" });
	assert.deepEqual(winDevices, []);

	// Invokes scanimage -L via execFile on POSIX and tolerates ENOENT cleanly
	let capturedArgs = null;
	const found = await querySaneDevices({
		platform: "linux",
		execFileAsyncFn: async (cmd, args) => {
			capturedArgs = { cmd, args };
			return { stdout: sampleStdout };
		},
	});
	assert.deepEqual(capturedArgs, { cmd: "scanimage", args: ["-L"] });
	assert.equal(found.length, 2);

	const missing = await querySaneDevices({
		platform: "darwin",
		execFileAsyncFn: async () => {
			const err = new Error("not found");
			err.code = "ENOENT";
			throw err;
		},
	});
	assert.deepEqual(missing, []);

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-path-check-"));
	try {
		const fakeBin = path.join(tmpDir, "scanimage");
		fs.writeFileSync(fakeBin, "#!/bin/sh\n", "utf8");
		assert.equal(hasBinaryOnPath("scanimage", { pathEnv: tmpDir, pathDelimiter: ":" }), true);
		assert.equal(hasBinaryOnPath("scanimage", { pathEnv: path.join(tmpDir, "empty"), pathDelimiter: ":" }), false);
		assert.equal(hasBinaryOnPath("../scanimage", { pathEnv: tmpDir, pathDelimiter: ":" }), false);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("denteHwAgentServer reports honest capabilities and invokes POSIX probes cleanly", async () => {
	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "tok-posix-probe-test",
		printerBridge: {
			getSystemPrinters: async () => [],
			getWindowsSerialPorts: async () => [],
			getPosixSerialPorts: async () => [{ path: "/dev/ttyUSB0", manufacturer: "Linux USB Serial Device" }],
		},
		twainBridge: {
			hasBinaryOnPath: (name) => name === "scanimage",
			getTwainDevices: async (opts) => [
				{
					id: "sane-mock",
					source: "sane",
					skipWia: opts.skipWia,
					skipSane: opts.skipSane,
				},
			],
		},
	});

	try {
		const healthRes = await fetch(`${agent.baseUrl}/health`);
		assert.equal(healthRes.status, 200);
		const health = await healthRes.json();
		const isWin32 = process.platform === "win32";
		assert.equal(health.capabilities.serialPorts, isWin32 || process.platform === "darwin" || process.platform === "linux");
		assert.equal(health.capabilities.scanners, isWin32 || process.platform === "darwin" || process.platform === "linux");

		const devRes = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { "x-dente-agent-token": "tok-posix-probe-test" },
		});
		assert.equal(devRes.status, 200);
		const devices = await devRes.json();
		assert.equal(devices.twain[0].skipWia, !isWin32);
		assert.equal(devices.twain[0].skipSane, isWin32);
		if (!isWin32) {
			assert.equal(devices.serialPorts[0].path, "/dev/ttyUSB0");
		}
	} finally {
		await agent.close();
	}
});
