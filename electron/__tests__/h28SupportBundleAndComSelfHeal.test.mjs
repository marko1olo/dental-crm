import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import yauzl from "yauzl";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import selfHealingEngine from "../src/selfHealingEngine.cjs";
import supportBundleBuilder from "../src/supportBundleBuilder.cjs";

const require = createRequire(import.meta.url);

function readZipEntries(zipBuffer) {
	return new Promise((resolve, reject) => {
		yauzl.fromBuffer(zipBuffer, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err || new Error("Invalid zip buffer"));
				return;
			}
			const files = {};
			zipfile.on("error", reject);
			zipfile.on("end", () => resolve(files));
			zipfile.on("entry", (entry) => {
				zipfile.openReadStream(entry, (streamErr, stream) => {
					if (streamErr || !stream) {
						reject(streamErr || new Error("Failed to open zip entry stream"));
						return;
					}
					const chunks = [];
					stream.on("data", (c) => chunks.push(c));
					stream.on("end", () => {
						files[entry.fileName] = Buffer.concat(chunks).toString("utf8");
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});
}

test("H-28 Zero-PHI dente-diag.zip strips all PII (FIO, phones, SNILS, passports, ICD-10) and DB/JWT secrets", async () => {
	const oversizedLogs = [
		...Array.from({ length: 550 }, (_, idx) => `2026-12-15T10:00:${String(idx % 60).padStart(2, "0")}Z [INFO] [Boot] Line ${idx}`),
		"Patient Сидоров Алексей Николаевич +7 (916) 555-44-33 email: sidorov@mail.ru СНИЛС 112-233-445 95 паспорт 45 11 654321",
		"Обращение: Козлова М. В., тел. 8-903-111-22-33, международный +998 90 987-65-43, карта 4276 3800 1234 5678",
		"Диагноз: K04.7, K10.2, S02.5, ФИО КАПС: ПЕТРОВ ПЕТР ПЕТРОВИЧ",
		"DB: postgres://dente_admin:UltraSecretDbPass99!@127.0.0.1:5432/dente PGPASSWORD=MyPgSecretPassword",
		"Auth: Bearer dnt_live_plain_token_987654321 JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.secretSig999",
		'VAULT_KEK_HEX="deadbeefcafebabe1234567890" CLINIC_ENCRYPTION_KEY=hexsecretkey999',
	].join("\n");

	const zipBuf = await supportBundleBuilder.buildAnonymizedSupportBundleBuffer({
		appVersion: "2.4.0",
		platform: "win32",
		workstations: [
			{
				displayName: "Стойка администратора",
				patientName: "Смирнов Дмитрий Олегович",
				snils: "123-456-789 00",
				databaseUrl: "postgres://admin:PgPass123@localhost:5432/clinic",
			},
		],
		systemHealth: {
			localDbRunning: true,
			diagnosis: "K02.1 кариес дентина",
			freeDiskGb: 120,
		},
		kktStatus: {
			online: true,
			cashierPhone: "+7 999 888-77-66",
		},
		frictionTelemetry: {
			totalEventsCount: 2,
			recentEvents: [
				{
					kind: "form_validation_error",
					note: "Смирнова Анна +7 (925) 333-22-11 K04.0",
				},
			],
		},
		logsText: oversizedLogs,
	});

	assert.ok(zipBuf.length < 2 * 1024 * 1024, "Bundle must stay well under 2 MB");
	const entries = await readZipEntries(zipBuf);
	assert.ok(entries["support-summary.json"]);
	assert.ok(entries["hardware-logs.txt"]);
	assert.ok(entries["system-health.json"]);
	assert.ok(entries["kkt-status.json"]);
	assert.ok(entries["friction-telemetry.json"]);

	const logLines = entries["hardware-logs.txt"].split("\n");
	assert.ok(logLines.length <= supportBundleBuilder.MAX_LOG_LINES, "Logs must be capped to 500 lines");

	const combined = Object.values(entries).join("\n");
	const forbiddenStrings = [
		"Сидоров",
		"Козлова",
		"ПЕТРОВ",
		"Смирнов",
		"Смирнова",
		"916",
		"903",
		"998",
		"999",
		"925",
		"sidorov@mail.ru",
		"112-233-445",
		"123-456-789",
		"654321",
		"4276 3800",
		"K04.7",
		"K10.2",
		"S02.5",
		"K02.1",
		"K04.0",
		"UltraSecretDbPass99",
		"MyPgSecretPassword",
		"PgPass123",
		"dnt_live_plain_token_987654321",
		"eyJhbGciOiJIUzI1NiJ9",
		"deadbeefcafebabe1234567890",
		"hexsecretkey999",
	];
	for (const forbidden of forbiddenStrings) {
		assert.equal(
			combined.includes(forbidden),
			false,
			`Leaked forbidden PII/secret substring in dente-diag.zip: ${forbidden}`,
		);
	}
});

test("H-28 Self-Healing Engine auto-discovers shifted KKT COM port, prevents empty-VID false match, and cleans only .tmp cache", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-h28-heal-"));
	try {
		const cacheDir = path.join(tmpDir, "cbct-cache");
		const pgDataDir = path.join(tmpDir, "pgdata");
		fs.mkdirSync(cacheDir, { recursive: true });
		fs.mkdirSync(pgDataDir, { recursive: true });
		fs.writeFileSync(path.join(cacheDir, "slice_preview.tmp"), "temp-bytes", "utf8");
		fs.writeFileSync(path.join(cacheDir, "study_001.dcm"), "DICM-KEEP", "utf8");
		fs.writeFileSync(path.join(pgDataDir, "important.tmp"), "DO_NOT_DELETE", "utf8");

		let probedPort = null;
		const outcomes = await selfHealingEngine.runSelfHealingActions(
			["rebind_usb_com", "cleanup_temp_cache", "restart_print_spooler"],
			{
				knownKktPort: "COM3",
				kktUsbVid: "2912",
				tempCacheDir: cacheDir,
			},
			{
				listSerialPortsFn: async () => [
					{ path: "COM5", vendorId: "0x2912", productId: "0x000A", serialNumber: "COM5", manufacturer: "ATOL" },
				],
				probeKktPortFn: async (port) => {
					probedPort = port;
					return { ok: true, kktSerialNumber: "0010670000099999" };
				},
				execFileAsyncFn: async () => ({ stdout: "STATE : 4 RUNNING" }),
			},
		);

		assert.equal(outcomes[0].action, "rebind_usb_com");
		assert.equal(outcomes[0].status, "repaired");
		assert.equal(outcomes[0].port, "COM5");
		assert.equal(outcomes[0].probeOk, true);
		assert.equal(outcomes[0].statusCode, 200);
		assert.equal(outcomes[0].checkedPortsCount, 1);
		assert.deepEqual(outcomes[0].checkedPorts, ["COM5"]);
		assert.equal(Number.isFinite(Date.parse(outcomes[0].checkedAtIso)), true);
		assert.equal(outcomes[0].rebound[0].oldPort, "COM3");
		assert.equal(outcomes[0].rebound[0].newPort, "COM5");
		assert.equal(probedPort, "COM5");
		assert.equal(outcomes[0].rebound[0].kktVerified, true);
		assert.equal(outcomes[0].rebound[0].statusCode, 200);

		// When bindings are empty, auto-discover known KKT USB vendor port and probe it
		const autoDiscovered = await selfHealingEngine.rebindUsbComPortsAsync(
			{},
			{
				listSerialPortsFn: async () => [
					{ path: "COM1", vendorId: "0x0000", manufacturer: "Generic" },
					{ path: "COM7", vendorId: "0x2912", productId: "0x000A", manufacturer: "ATOL" },
				],
				probeKktPortFn: async (port) => ({ ok: true, statusCode: 200, kktSerialNumber: "SN-7" }),
			},
		);
		assert.equal(autoDiscovered.port, "COM7");
		assert.equal(autoDiscovered.probeOk, true);
		assert.equal(autoDiscovered.statusCode, 200);
		assert.equal(autoDiscovered.checkedPortsCount, 2);
		assert.deepEqual(autoDiscovered.checkedPorts, ["COM1", "COM7"]);

		// When no KKT port is found, returns honest null port + checkedPorts list
		const notFoundOutcome = await selfHealingEngine.rebindUsbComPortsAsync(
			{},
			{
				listSerialPortsFn: async () => [
					{ path: "COM1", manufacturer: "Unknown" },
				],
				probeKktPortFn: async () => ({ ok: false, statusCode: 503 }),
			},
		);
		assert.equal(notFoundOutcome.port, null);
		assert.equal(notFoundOutcome.probeOk, false);
		assert.equal(notFoundOutcome.checkedPortsCount, 1);
		assert.deepEqual(notFoundOutcome.checkedPorts, ["COM1"]);

		assert.equal(outcomes[1].action, "cleanup_temp_cache");
		assert.equal(outcomes[1].status, "repaired");
		assert.equal(fs.existsSync(path.join(cacheDir, "slice_preview.tmp")), false);
		assert.equal(fs.existsSync(path.join(cacheDir, "study_001.dcm")), true);

		// Empty VID must NEVER falsely match a port without VID
		const noFalseMatch = selfHealingEngine.rebindUsbComPorts({
			bindings: [{ id: "b-empty", deviceRole: "scanner", lastComPort: "COM2" }],
			detectedPorts: [{ path: "COM8", manufacturer: "Unknown" }],
		});
		assert.equal(noFalseMatch.status, "healthy");
		assert.equal(noFalseMatch.rebound.length, 0);

		// Symlinked pinpad.ini must be refused instead of followed
		const pinpadTarget = path.join(tmpDir, "outside_pinpad.ini");
		fs.writeFileSync(pinpadTarget, "ComPort=1\r\n", "utf8");
		const pinpadLink = path.join(tmpDir, "pinpad_link.ini");
		let pinpadSymCreated = false;
		try {
			fs.symlinkSync(pinpadTarget, pinpadLink, "file");
			pinpadSymCreated = true;
		} catch (err) {
			if (!err || (err.code !== "EPERM" && err.code !== "EACCES")) throw err;
		}
		if (pinpadSymCreated) {
			assert.throws(
				() =>
					selfHealingEngine.rebindUsbComPorts({
						bindings: [{ id: "pos-1", deviceRole: "pos_terminal", lastComPort: "COM1", usbVid: "2912" }],
						detectedPorts: [{ path: "COM9", vendorId: "0x2912", productId: "0x000A" }],
						pinpadIniPath: pinpadLink,
					}),
				/symlink/i,
			);
			assert.equal(fs.readFileSync(pinpadTarget, "utf8"), "ComPort=1\r\n");
		}

		// Protected pgdata directory must be rejected
		const protectedRes = await selfHealingEngine.cleanupTempCacheAction({ tempCacheDir: pgDataDir });
		assert.equal(protectedRes.status, "failed");
		assert.equal(fs.existsSync(path.join(pgDataDir, "important.tmp")), true);

		// Spooler check error must return manual_required rather than silent fake healthy
		const spoolerErrOutcomes = await selfHealingEngine.runSelfHealingActions(
			["restart_print_spooler"],
			{},
			{
				execFileAsyncFn: async () => {
					throw new Error("Access denied");
				},
			},
		);
		assert.equal(spoolerErrOutcomes[0].status, process.platform === "win32" ? "manual_required" : "healthy");
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("H-28 Electron Preload exposes runSelfHealing & buildSupportBundle returning dente-diag.zip", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-h28-preload-"));
	const registeredHandlers = new Map();
	let exposedApi = null;

	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const trustedWin = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: trustedWin.webContents, senderFrame: mainFrame };

	const mockElectron = {
		contextBridge: {
			exposeInMainWorld(_key, api) {
				exposedApi = api;
			},
		},
		ipcRenderer: {
			async invoke(channel, ...args) {
				const fn = registeredHandlers.get(channel);
				assert.equal(typeof fn, "function", `Unregistered IPC channel: ${channel}`);
				return await fn(validEvent, ...args);
			},
			on() {},
			removeListener() {},
		},
	};

	registerIpcHandlers({
		ipcMain: {
			handle(channel, fn) {
				registeredHandlers.set(channel, fn);
			},
		},
		dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
		getMainWindow: () => trustedWin,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
		toggleFullScreen: () => ({ isFullScreen: false, isKiosk: false }),
		toggleKioskMode: () => ({ isFullScreen: false, isKiosk: false }),
		getWindowState: () => ({ isFullScreen: false, isKiosk: false }),
		checkForDesktopUpdates: async () => ({ updateAvailable: false, currentVersion: "0.1.0" }),
		installDesktopUpdate: async () => ({ success: false }),
		getUserDataDir: () => tmpDir,
	});

	const preloadPath = require.resolve("../preload.cjs");
	const originalLoad = Module._load;
	delete require.cache[preloadPath];
	Module._load = function patchedLoad(request, parent, isMain) {
		if (request === "electron") return mockElectron;
		return originalLoad.call(this, request, parent, isMain);
	};
	try {
		require(preloadPath);
	} finally {
		Module._load = originalLoad;
		delete require.cache[preloadPath];
	}

	try {
		const healRes = await exposedApi.runSelfHealing({
			actions: ["rotate_kkt_shift"],
			context: { shiftExceeded24h: false },
		});
		assert.equal(Array.isArray(healRes), true);
		assert.equal(healRes[0].action, "rotate_kkt_shift");
		assert.equal(healRes[0].status, "healthy");

		const bundleRes = await exposedApi.buildSupportBundle({
			appVersion: "2.4.0",
			logsText: "Иванов Иван +7 999 000-11-22 K02.1",
		});
		assert.equal(bundleRes.filename, "dente-diag.zip");
		assert.ok(bundleRes.sizeBytes > 100);
		const zipBuf = Buffer.from(bundleRes.zipBase64, "base64");
		const entries = await readZipEntries(zipBuf);
		assert.equal(entries["hardware-logs.txt"].includes("Иванов"), false);
		assert.equal(entries["hardware-logs.txt"].includes("999"), false);
		assert.equal(entries["hardware-logs.txt"].includes("K02.1"), false);
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("RT-1 supportBundleBuilder & desktopLogger redact ROT-063 AI provider keys, query ?key=, and headers BEFORE truncation", async () => {
	const synthSecrets = [
		`AQ.${"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcdefghijkl".slice(0, 50)}`,
		"sk-mod-o-synthTenant99-deadbeef0123456789",
		"clop_vk_synthKeyValue123456",
		"dl_sk_synthKeyValue123456",
		"keen_synthKeyValue123456",
		"tvly-synthKeyValue123456",
		"gsk_synthGroqKey1234567890",
		"SYNTH_QUERY_SECRET_VALUE_42",
		"SYNTH_X_API_KEY_HEADER_99",
		"SYNTH_X_GOOG_KEY_HEADER_88",
	];
	const rawLines = [
		...Array.from({ length: 520 }, (_, i) => `2026-12-26T12:00:00Z [INFO] Line ${i}`),
		// Key split right across a tail byte boundary if truncated before scrubbing
		`${"Z".repeat(20)} ${synthSecrets[0]} ${synthSecrets[1]} ${synthSecrets[2]}`,
		`${synthSecrets[3]} ${synthSecrets[4]} ${synthSecrets[5]} ${synthSecrets[6]}`,
		`https://generativelanguage.googleapis.com/v1beta/models?key=${synthSecrets[7]}&alt=json`,
		`headers x-api-key: ${synthSecrets[8]} x-goog-api-key="${synthSecrets[9]}"`,
		"Пациент Морозов Илья Сергеевич тел +7 916 444-55-66 СНИЛС 223-344-556 12",
	].join("\n");

	const scrubbedDirect = supportBundleBuilder.scrubSupportText(rawLines);
	const zipBuf = await supportBundleBuilder.buildAnonymizedSupportBundleBuffer({
		appVersion: "0.1.0",
		logsText: rawLines,
	});
	const entries = await readZipEntries(zipBuf);
	const combined = `${scrubbedDirect}\n${entries["hardware-logs.txt"]}`;

	for (const leak of [
		...synthSecrets,
		"Морозов",
		"444-55-66",
		"223-344-556",
	]) {
		assert.equal(combined.includes(leak), false, `ROT-063 secret/PII leaked: ${leak}`);
	}
	assert.equal(entries["hardware-logs.txt"].includes("[REDACTED_API_KEY]"), true);
	assert.equal(entries["hardware-logs.txt"].includes("[REDACTED_SECRET]"), true);
	assert.equal(entries["hardware-logs.txt"].includes("[REDACTED_FIO]"), true);
});
