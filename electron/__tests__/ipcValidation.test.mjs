/**
 * E4b (S9-1) — Unit- and inventory-tests for the validatedHandle IPC wrapper.
 *
 * Acceptance (per wave spec):
 *  - Unit: valid input → handler receives zod-parsed data; invalid input →
 *    rejected, handler never called; no PHI/secrets in error messages.
 *  - Inventory: every ipcMain.handle channel in electron/src is registered
 *    through validatedHandle — zero bare registrations, and every channel
 *    literal in the registrar sources has a schema in ipcSchemas.cjs.
 *  - Smoke: critical handlers reject type-invalid / injection-shaped input.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { registerSttIpcHandlers } from "../src/stt/index.cjs";
import {
	assertTrustedIpcSender,
	createValidatedHandle,
	IPC_HANDLER_ERROR_CODE,
	IPC_UNTRUSTED_SENDER_CODE,
	IPC_VALIDATION_ERROR_CODE,
	VALIDATED_HANDLE_FLAG,
} from "../src/ipcValidation.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ZOD = (await import("zod")).z;

/** Mock ipcMain: records what lands in .handle(); bare vs validated is proven via the wrapper flag. */
function makeMockIpcMain() {
	const registered = new Map();
	return {
		registered,
		handle(channel, fn) {
			registered.set(channel, fn);
		},
	};
}

function isFlaggedValidated(fn) {
	return Boolean(fn && fn[VALIDATED_HANDLE_FLAG] === true);
}

const TEST_APP_ORIGIN = "http://127.0.0.1:4199";

function makeTrustedWindow(url = `${TEST_APP_ORIGIN}/`) {
	const mainFrame = { url };
	const webContents = { mainFrame };
	return {
		isDestroyed: () => false,
		webContents,
		validEvent: { sender: webContents, senderFrame: mainFrame },
	};
}

function makeTrustedSenderGuard(win = makeTrustedWindow()) {
	return {
		win,
		senderGuard: (event, channel) =>
			assertTrustedIpcSender(event, {
				getMainWindow: () => win,
				getAllowedOrigins: () => [TEST_APP_ORIGIN],
				channel,
			}),
	};
}

function makeMockDeps(tmpDir, win = makeTrustedWindow()) {
	return {
		dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
		getMainWindow: () => win,
		getAllowedOrigins: () => [TEST_APP_ORIGIN],
		validEvent: win.validEvent,
		toggleFullScreen: () => ({}),
		toggleKioskMode: () => ({}),
		getWindowState: () => ({}),
		checkForDesktopUpdates: async () => ({}),
		installDesktopUpdate: async () => ({}),
		getUserDataDir: () => tmpDir,
	};
}

test("E4b: real ipcSchemas + validatedHandle validate fiscal TCP payloads and enforce zod constraints", async () => {
	const registered = new Map();
	const { win, senderGuard } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({
		ipcMain: { handle: (c, f) => registered.set(c, f) },
		senderGuard,
	});
	let received = null;
	const wrapped = validatedHandle(
		"dente:print-fiscal-receipt-tcp",
		ipcSchemas["dente:print-fiscal-receipt-tcp"],
		async (data) => {
			received = data;
			return { ok: true };
		},
	);
	assert.equal(isFlaggedValidated(wrapped), true);

	const okRes = await wrapped(
		win.validEvent,
		{ host: "192.168.1.50", port: 5555, protocol: "atol", timeoutMs: 3000, __proto_junk: "strip-me" },
	);
	assert.deepEqual(okRes, { ok: true });
	assert.deepEqual(received, { host: "192.168.1.50", port: 5555, protocol: "atol", timeoutMs: 3000 });

	for (const badPayload of [
		{ port: 0 },
		{ port: 65536 },
		{ port: 3.14 },
		{ port: "5555" },
		{ protocol: "unknown_kkt" },
		{ timeoutMs: -1 },
	]) {
		received = null;
		await assert.rejects(
			() => wrapped(win.validEvent, badPayload),
			(err) => {
				assert.ok(err instanceof Error);
				assert.equal(err.code, IPC_VALIDATION_ERROR_CODE);
				assert.equal(err.channel, "dente:print-fiscal-receipt-tcp");
				return true;
			},
			`Must reject invalid payload: ${JSON.stringify(badPayload)}`,
		);
		assert.equal(received, null, `Handler must not run for invalid payload: ${JSON.stringify(badPayload)}`);
	}
});

test("E4b: validatedHandle passes zod-parsed data to the handler and strips junk", async () => {
	const registered = new Map();
	const { win, senderGuard } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({
		ipcMain: { handle: (c, f) => registered.set(c, f) },
		senderGuard,
	});
	let received;
	const wrapped = validatedHandle(
		"test:parsed-ok",
		ZOD.object({ amountKopecks: ZOD.number().int().nonnegative() }),
		async (data) => {
			received = data;
			return { ok: true };
		},
	);
	assert.equal(isFlaggedValidated(wrapped), true, "validatedHandle must return the flagged wrapper");
	const result = await wrapped(win.validEvent, { amountKopecks: 1500, junk: "strip-me" });
	assert.deepEqual(result, { ok: true });
	assert.deepEqual(received, { amountKopecks: 1500 }, "handler must receive zod-parsed data only");
});

test("E4b: validatedHandle rejects invalid input without invoking the handler", async () => {
	const registered = new Map();
	const { win, senderGuard } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({
		ipcMain: { handle: (c, f) => registered.set(c, f) },
		senderGuard,
	});
	let handlerCalled = false;
	const wrapped = validatedHandle(
		"test:reject-bad",
		ZOD.object({ host: ZOD.string().min(1) }),
		async () => {
			handlerCalled = true;
			return {};
		},
	);
	await assert.rejects(
		() => wrapped(win.validEvent, { junk: true }),
		(err) => {
			assert.ok(err instanceof Error);
			assert.equal(err.code, IPC_VALIDATION_ERROR_CODE);
			assert.equal(err.channel, "test:reject-bad");
			return true;
		},
	);
	assert.equal(handlerCalled, false, "handler must not run on invalid input");
});

test("E4b: validation errors never echo the rejected payload (no PHI/secrets in messages)", async () => {
	const registered = new Map();
	const { win, senderGuard } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({
		ipcMain: { handle: (c, f) => registered.set(c, f) },
		senderGuard,
	});
	const wrapped = validatedHandle(
		"test:no-phi",
		ZOD.object({ apiKey: ZOD.string().min(40) }),
		async () => ({}),
	);
	const secret = "sk-live-SUPERSECRETVALUE0123456789abcdef";
	try {
		await wrapped(win.validEvent, { apiKey: secret });
		assert.fail("expected rejection");
	} catch (err) {
		assert.ok(!String(err.message).includes(secret), "error message must not echo the secret");
		assert.ok(!String(err.stack).includes(secret), "error stack must not echo the secret");
	}
});

test("E4b: validatedHandle defaults requireTrustedSender to true and fails closed without senderGuard", async () => {
	const { win } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({ ipcMain: { handle: () => {} } });
	let called = false;
	const wrapped = validatedHandle("test:default-guarded", ZOD.undefined(), async () => {
		called = true;
		return { ok: true };
	});
	await assert.rejects(
		() => wrapped(win.validEvent, undefined),
		(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.reason === "sender_guard_unavailable",
	);
	assert.equal(called, false);
});

test("E4b: validatedHandle fails fast when the channel has no schema", () => {
	const registered = new Map();
	const { validatedHandle } = createValidatedHandle({ ipcMain: { handle: (c, f) => registered.set(c, f) } });
	assert.throws(
		() => validatedHandle("test:no-schema", undefined, async () => ({})),
		/schema is required/,
	);
	assert.equal(registered.size, 0, "handler must not be registered without a schema");
});

test("E4b inventory: all 88 dente:* channels register through validatedHandle — zero bare ipcMain.handle and zero dente:os-*", (t) => {
	const tmpDir = fs.mkdtempSync(path.join(__dirname, "dente-e4b-inventory-"));
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	const mockIpcMain = makeMockIpcMain();
	registerIpcHandlers({ ipcMain: mockIpcMain, ...makeMockDeps(tmpDir) });

	assert.equal(mockIpcMain.registered.size, 88, `expected exactly 88 dente:* channels, got ${mockIpcMain.registered.size}`);
	for (const [channel, fn] of mockIpcMain.registered) {
		assert.ok(
			isFlaggedValidated(fn),
			`channel registered without validatedHandle: ${channel}`,
		);
		assert.ok(channel.startsWith("dente:"), `channel must use the dente: prefix: ${channel}`);
		assert.ok(!channel.startsWith("dente:os-"), `dente:os-* must only run via dente-hw-agent, not IPC: ${channel}`);
	}
});

test("E4b inventory: STT facade registers exactly 5 channels through validatedHandle", () => {
	const mockIpcMain = makeMockIpcMain();
	const options = {
		downloader: {
			listPackagesStatus: async () => [],
			downloadPackage: async () => ({}),
			cancelDownload: () => true,
			deletePackage: async () => ({}),
			onProgress: () => () => {},
		},
		runner: {
			unloadWorker: () => {},
			dispose: () => {},
			async transcribePcm16() { return {}; },
		},
	};
	registerSttIpcHandlers(mockIpcMain, options);
	assert.equal(mockIpcMain.registered.size, 5, "stt facade registers exactly 5 channels");
	for (const [channel, fn] of mockIpcMain.registered) {
		assert.ok(isFlaggedValidated(fn), `stt channel registered without validatedHandle: ${channel}`);
	}
});

test("E4b inventory: every channel literal in both registrar sources has a schema (rg-scan)", () => {
	const sources = [
		path.join(__dirname, "../src/ipcHandlers.cjs"),
		path.join(__dirname, "../src/stt/index.cjs"),
	];
	const bareHandleSites = [];
	const channels = new Set();
	for (const file of sources) {
		const content = fs.readFileSync(file, "utf8");
		// rg-scan: a bare ipcMain.handle( call must not exist anywhere.
		for (const match of content.matchAll(/ipcMain\s*\.\s*handle\s*\(/g)) {
			bareHandleSites.push(`${path.basename(file)}:${content.slice(0, match.index).split("\n").length}`);
		}
		for (const match of content.matchAll(/(?:validatedHandle|handleIpc)\(\s*"([^"]+)"/g)) {
			channels.add(match[1]);
		}
	}
	assert.deepEqual(bareHandleSites, [], `bare ipcMain.handle sites must be zero: ${JSON.stringify(bareHandleSites)}`);
	assert.equal(channels.size, 93, `expected 93 distinct channels across registrars, found ${channels.size}`);

	const missing = [...channels].filter((ch) => !ipcSchemas[ch]);
	assert.deepEqual(missing, [], `channels without a schema in ipcSchemas.cjs: ${JSON.stringify(missing)}`);
	assert.equal(Object.keys(ipcSchemas).length, 93, "ipcSchemas must cover exactly the 93 channels, no more");
	for (const schemaKey of Object.keys(ipcSchemas)) {
		assert.ok(!schemaKey.startsWith("dente:os-"), `forbidden OS IPC schema must stay removed: ${schemaKey}`);
	}
});

test("E4b smoke: critical handlers reject type-invalid and injection-shaped input", async (t) => {
	const tmpDir = fs.mkdtempSync(path.join(__dirname, "dente-e4b-smoke-"));
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	const mockIpcMain = makeMockIpcMain();
	const deps = makeMockDeps(tmpDir);
	registerIpcHandlers({ ipcMain: mockIpcMain, ...deps });

	const cases = [
		// channel, invalid payload, why
		["dente:launch-external-ct-viewer", { exePath: 123 }, "exePath must be a string path"],
		["dente:print-fiscal-receipt-tcp", { host: "kkt", port: "not-a-port" }, "port must be a number"],
		["dente:save-sealed-ai-key", { providerId: "openai" }, "apiKey is required"],
		["dente:migration-restore-bak-localdb", { bakPath: "C:\\x\r\nevil" }, "path must not contain control characters"],
		["dente:watch-dicom-folder", { folderPath: "C:\\w%2e%2escape" }, "path must not contain URL-encoded traversal"],
		["dente:execute-pos-terminal", 42, "command must be a string or object"],
		["dente:probe-lan-server", "file:///etc/passwd", "only http(s) URLs are probeable"],
		["dente:get-diagnostic-journal", { limit: 999 }, "limit must not exceed 200"],
		["dente:rollback-to-previous-version", { confirmed: false }, "rollback requires explicit confirmed=true"],
		["dente:rollback-to-previous-version", {}, "rollback requires confirmation payload"],
		["dente:trust-lan-ca", { caCertPem: "too-short" }, "caCertPem must be a valid PEM length"],
	];
	for (const [channel, payload, why] of cases) {
		const handler = mockIpcMain.registered.get(channel);
		assert.equal(typeof handler, "function", `critical channel must be registered: ${channel}`);
		await assert.rejects(() => handler(deps.validEvent, payload), /IPC input validation failed/, `${channel}: ${why}`);
	}
});

test("E4b smoke: valid input on a critical handler reaches the bridge with dangerous junk stripped", async (t) => {
	const tmpDir = fs.mkdtempSync(path.join(__dirname, "dente-e4b-smoke2-"));
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	const mockIpcMain = makeMockIpcMain();
	const deps = makeMockDeps(tmpDir);
	registerIpcHandlers({ ipcMain: mockIpcMain, ...deps });

	const handler = mockIpcMain.registered.get("dente:match-photo-protocol-slot");
	await assert.doesNotReject(
		() => handler(deps.validEvent, "IMG_0001.jpg"),
		"valid scalar input must pass validation and reach the bridge",
	);

	// Regression guard: PreLoginTopologyStep sends clinicServerUrl: null and clinicHexId: null for solo_local.
	const saveWsHandler = mockIpcMain.registered.get("dente:save-workstation-local-config");
	const saveSoloRes = await saveWsHandler(
		deps.validEvent,
		{
			nodeRole: "solo_local",
			topologyConfigured: true,
			clinicServerUrl: null,
			clinicHexId: null,
		},
	);
	assert.equal(saveSoloRes.ok, true);
	assert.equal(saveSoloRes.config.nodeRole, "solo_local");
	assert.equal(saveSoloRes.config.clinicServerUrl, null);
});

test("E4b: unexpected handler errors drop raw stack/secrets/paths while preserving domain codes", async () => {
	const { win, senderGuard } = makeTrustedSenderGuard();
	const { validatedHandle } = createValidatedHandle({
		ipcMain: { handle: () => {} },
		senderGuard,
	});
	const secret = "sk-live-SUPERSECRETVALUE0123456789abcdef";
	const uncoded = validatedHandle(
		"test:uncoded-crash",
		ZOD.undefined(),
		async () => {
			throw new Error(`SELECT * FROM patients WHERE key=${secret} at C:\\Clinic\\private.key`);
		},
	);
	await assert.rejects(
		() => uncoded(win.validEvent, undefined),
		(err) => {
			assert.ok(err instanceof Error);
			assert.equal(err.code, IPC_HANDLER_ERROR_CODE);
			assert.equal(err.channel, "test:uncoded-crash");
			assert.equal(err.message, "IPC handler failed for test:uncoded-crash");
			assert.equal(err.message.includes(secret), false);
			assert.equal(err.message.includes("private.key"), false);
			assert.equal(String(err.stack).includes("ipcValidation.test.mjs"), false);
			assert.equal(String(err.stack).includes(secret), false);
			return true;
		},
	);

	const osErrno = validatedHandle(
		"test:os-errno",
		ZOD.undefined(),
		async () => {
			const e = new Error("ENOENT: no such file or directory, open 'C:\\Clinic\\secret.pem'");
			e.code = "ENOENT";
			throw e;
		},
	);
	await assert.rejects(
		() => osErrno(win.validEvent, undefined),
		(err) => {
			assert.equal(err.code, "ENOENT");
			assert.equal(err.message, "IPC handler failed for test:os-errno");
			assert.equal(err.message.includes("secret.pem"), false);
			assert.equal(String(err.stack).includes("ipcValidation.test.mjs"), false);
			return true;
		},
	);

	const domainErr = validatedHandle(
		"test:domain-code",
		ZOD.undefined(),
		async () => {
			const e = new Error(`Package checksum pending; token=${secret}`);
			e.code = "STT_SHA256_PENDING_RELEASE";
			throw e;
		},
	);
	await assert.rejects(
		() => domainErr(win.validEvent, undefined),
		(err) => {
			assert.equal(err.code, "STT_SHA256_PENDING_RELEASE");
			assert.equal(err.message.includes(secret), false);
			assert.equal(err.message.includes("[REDACTED_SECRET]"), true);
			assert.equal(String(err.stack).includes("ipcValidation.test.mjs"), false);
			return true;
		},
	);
});
