/**
 * Batch32 — Security regression tests for:
 * 1. Default-on requireTrustedSender across all 89 dente:* IPC channels (except splash read-only dente:get-startup-progress).
 * 2. Trusted sender + top-level frame + exact origin allowlist on all 5 stt:* channels (fail-closed without senderGuard).
 * 3. SSRF / URL-credential / cleartext-HTTP protections on clinicServerUrl, run-vault-backup,
 *    trigger-ai-manifest-sync, warm-standby-sync-now, branch-lease-refresh/settle, and bridge functions.
 * 4. Executable allowlist enforcement in ctViewerBridge.launchExternalCtViewer (IPC + direct call).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { triggerLoopbackManifestSync } from "../src/aiSecretsAndConnectivityBridge.cjs";
import { triggerApiBackup } from "../src/autoBackupVaultRunner.cjs";
import { createBranchCacheLeaseDaemon } from "../src/branchCacheLeaseDaemon.cjs";
import { isAllowedCtViewerExecutable, launchExternalCtViewer } from "../src/ctViewerBridge.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import {
	IPC_UNTRUSTED_SENDER_CODE,
	IPC_VALIDATION_ERROR_CODE,
} from "../src/ipcValidation.cjs";
import {
	isCredentialFreeHttpUrl,
	isHttpsOrLoopbackPrivateUrl,
	isHttpsOrStrictLoopbackUrl,
	isStrictLoopbackUrl,
} from "../src/lanBeaconDesktopBridge.cjs";
import { registerSttIpcHandlers } from "../src/stt/index.cjs";
import { createWarmStandbySyncDaemon } from "../src/warmStandbySyncDaemon.cjs";

const APP_ORIGIN = "http://127.0.0.1:4199";
const APP_URL = `${APP_ORIGIN}/workspace`;

function makeTmpDir(prefix) {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeWindow(url = APP_URL) {
	const mainFrame = { url };
	const webContents = { mainFrame };
	return {
		isDestroyed: () => false,
		webContents,
		validEvent: { sender: webContents, senderFrame: mainFrame },
	};
}

function setupIpc(tmpDir, { win = makeWindow(), allowedOrigins = [APP_ORIGIN] } = {}) {
	const registered = new Map();
	registerIpcHandlers({
		ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
		dialog: { async showOpenDialog() { return { canceled: true, filePaths: [] }; } },
		getMainWindow: () => win,
		getAllowedOrigins: () => allowedOrigins,
		toggleFullScreen: () => ({}),
		toggleKioskMode: () => ({}),
		getWindowState: () => ({}),
		checkForDesktopUpdates: async () => ({}),
		installDesktopUpdate: async () => ({}),
		getUserDataDir: () => tmpDir,
	});
	return { registered, win };
}

const P0_SAMPLE_CHANNELS = [
	["dente:launch-cli-bridge", {}],
	["dente:launch-slida-export", {}],
	["dente:launch-vdds-export", {}],
	["dente:launch-external-ct-viewer", {}],
	["dente:export-recovery-key", {}],
	["dente:export-recovery-key-sheet", {}],
	["dente:restore-recovery-key", "invalid"],
	["dente:save-sealed-ai-key", { providerId: "openai", apiKey: "sk-test-123456" }],
	["dente:delete-sealed-ai-key", "openai"],
	["dente:run-vault-backup", {}],
	["dente:list-vault-backups", {}],
	["dente:install-update", undefined],
	["dente:rollback-to-previous-version", { confirmed: true }],
	["dente:save-workstation-local-config", {}],
	["dente:rediscover-relocated-lan-server", {}],
	["dente:trust-lan-ca", { caCertPem: "x".repeat(80) }],
	["dente:ensure-lan-tls", {}],
	["dente:switch-local-database-mode", "embedded-postgres"],
	["dente:warm-standby-sync-now", {}],
	["dente:warm-standby-promote", {}],
	["dente:branch-lease-refresh", {}],
	["dente:branch-lease-settle", {}],
	["dente:migration-restore-bak-localdb", undefined],
	["dente:migration-extract-to-local-ndjson", {}],
	["dente:migration-probe-connection", {}],
	["dente:print-fiscal-receipt-tcp", {}],
	["dente:print-atol10-fiscal-receipt", {}],
	["dente:print-shtrih-fiscal-receipt", {}],
	["dente:execute-pos-terminal", {}],
];

test("Batch32: all 88 dente:* channels reject untrusted senders by default; only splash dente:get-startup-progress allows data:text/html", async (t) => {
	const tmpDir = makeTmpDir("dente-b32-sender-");
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	const { registered, win } = setupIpc(tmpDir);
	assert.equal(registered.size, 89);

	// 1. Every single channel except dente:get-startup-progress MUST reject a foreign/empty event.
	for (const [channel, handler] of registered) {
		if (channel === "dente:get-startup-progress") continue;
		await assert.rejects(
			() => handler({ sender: {}, senderFrame: { url: "https://evil.example/" } }, undefined),
			(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.channel === channel,
			`Expected IPC_UNTRUSTED_SENDER_CODE for untrusted event on ${channel}`,
		);
	}

	// 2. Hostile frame URLs, subframes, missing senderFrame, and credentials-in-URL MUST fail on all 29 P0 channels.
	const hostileUrls = [
		"https://evil.example/",
		"https://127.0.0.1.evil.com/",
		"http://127.0.0.1:4199@evil.com/",
		"javascript:alert(1)",
		"file:///C:/Windows/evil.html",
		"about:blank",
		"data:text/html,<script>alert(1)</script>",
		"",
	];
	for (const badUrl of hostileUrls) {
		const hostileWin = makeWindow(badUrl);
		const hostile = setupIpc(tmpDir, { win: hostileWin });
		for (const [channel, payload] of P0_SAMPLE_CHANNELS) {
			const fn = hostile.registered.get(channel);
			await assert.rejects(
				() => fn(hostileWin.validEvent, payload),
				(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.channel === channel,
				`${channel} must reject frame URL ${JSON.stringify(badUrl)}`,
			);
		}
	}

	// Subframe & missing senderFrame & missing mainFrame fail closed
	for (const badEvent of [
		null,
		{ sender: win.webContents, senderFrame: null },
		{ sender: win.webContents, senderFrame: { url: APP_URL } },
	]) {
		const fn = registered.get("dente:export-recovery-key");
		await assert.rejects(
			() => fn(badEvent, {}),
			(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE,
		);
	}

	const winWithoutMainFrame = { isDestroyed: () => false, webContents: {} };
	const noMainFrameHarness = setupIpc(tmpDir, { win: winWithoutMainFrame });
	await assert.rejects(
		() => noMainFrameHarness.registered.get("dente:export-recovery-key")(
			{ sender: winWithoutMainFrame.webContents, senderFrame: { url: APP_URL } },
			{},
		),
		(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.reason === "subframe_rejected",
	);

	// 3. Splash exception: dente:get-startup-progress works from data:text/html and exposes ONLY non-sensitive progress keys.
	const splashWin = makeWindow("data:text/html;charset=utf-8,<h1>DENTE</h1>");
	const splashHarness = setupIpc(tmpDir, { win: splashWin });
	const progress = await splashHarness.registered.get("dente:get-startup-progress")(splashWin.validEvent, undefined);
	assert.equal(typeof progress.stage, "string");
	assert.equal(typeof progress.progress, "number");
	assert.equal(typeof progress.message, "string");
	for (const forbiddenKey of ["token", "authToken", "secret", "userDataDir", "pgPassword", "clinicEncryptionKey"]) {
		assert.equal(forbiddenKey in progress, false, `get-startup-progress must not expose ${forbiddenKey}`);
	}

	// 4. Trusted LAN-proxied loopback renderer succeeds normally on read/write channels.
	const status = await registered.get("dente:get-loopback-url")(win.validEvent, undefined);
	assert.ok("loopbackUrl" in status);
});

test("Batch32: all 5 stt:* IPC channels fail closed without senderGuard and enforce trusted sender when wired", async () => {
	const makeSttMocks = () => ({
		downloader: {
			listPackagesStatus: async () => [{ id: "gigaam-v3-e2e-ctc-int8" }],
			downloadPackage: async (packId) => ({ ok: true, packId }),
			cancelDownload: () => true,
			deletePackage: async () => ({ ok: true }),
			onProgress: () => () => {},
		},
		runner: {
			unloadWorker: () => {},
			dispose: () => {},
			transcribePcm16: async () => ({ ok: true, text: "norm" }),
		},
	});
	const sttCalls = [
		["stt:list-packages", undefined],
		["stt:download-package", { packId: "gigaam-v3-e2e-ctc-int8" }],
		["stt:cancel-download", { packId: "gigaam-v3-e2e-ctc-int8" }],
		["stt:delete-package", { packId: "gigaam-v3-e2e-ctc-int8" }],
		["stt:transcribe-pcm16", { isOnline: false }],
	];

	// Fail-closed when neither senderGuard nor getMainWindow is passed
	const unguardedMap = new Map();
	registerSttIpcHandlers({ handle: (ch, fn) => unguardedMap.set(ch, fn) }, makeSttMocks());
	const win = makeWindow();
	for (const [ch, payload] of sttCalls) {
		await assert.rejects(
			() => unguardedMap.get(ch)(win.validEvent, payload),
			(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.reason === "sender_guard_unavailable",
			`${ch} must fail closed without senderGuard`,
		);
	}

	// Enforces trusted origin when getMainWindow is provided
	const guardedMap = new Map();
	registerSttIpcHandlers(
		{ handle: (ch, fn) => guardedMap.set(ch, fn) },
		{
			...makeSttMocks(),
			getMainWindow: () => win,
			getAllowedOrigins: () => [APP_ORIGIN],
		},
	);
	for (const [ch, payload] of sttCalls) {
		await assert.rejects(
			() => guardedMap.get(ch)({ sender: {}, senderFrame: { url: "https://evil.example/" } }, payload),
			(err) => err?.code === IPC_UNTRUSTED_SENDER_CODE && err?.channel === ch,
			`${ch} must reject untrusted sender`,
		);
		await assert.doesNotReject(
			() => guardedMap.get(ch)(win.validEvent, payload),
			`${ch} must allow trusted mainWindow sender`,
		);
	}
});

test("Batch32: URL helpers, IPC schemas, and bridges block SSRF, credentialed URLs, and cleartext public HTTP", async (t) => {
	const tmpDir = makeTmpDir("dente-b32-ssrf-");
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	// Pure helper boundary checks
	assert.equal(isCredentialFreeHttpUrl("https://clinic.dentecrm.ru"), true);
	assert.equal(isCredentialFreeHttpUrl("https://user:pass@clinic.dentecrm.ru"), false);
	assert.equal(isCredentialFreeHttpUrl("http://127.0.0.1:4100@evil.com"), false);
	assert.equal(isCredentialFreeHttpUrl("javascript:alert(1)"), false);

	assert.equal(isStrictLoopbackUrl("http://127.0.0.1:4100"), true);
	assert.equal(isStrictLoopbackUrl("http://localhost:4100"), true);
	assert.equal(isStrictLoopbackUrl("http://[::1]:4100"), true);
	assert.equal(isStrictLoopbackUrl("http://192.168.1.20:4100"), false);
	assert.equal(isStrictLoopbackUrl("http://[::]:4100"), false);
	assert.equal(isStrictLoopbackUrl("http://127.0.0.1.evil.com"), false);
	assert.equal(isStrictLoopbackUrl("http://user:pass@127.0.0.1:4100"), false);
	assert.equal(isStrictLoopbackUrl("https://evil.example"), false);

	assert.equal(isHttpsOrStrictLoopbackUrl("https://app.dentecrm.ru"), true);
	assert.equal(isHttpsOrStrictLoopbackUrl("http://127.0.0.1:4100"), true);
	assert.equal(isHttpsOrStrictLoopbackUrl("http://localhost:4100"), true);
	assert.equal(isHttpsOrStrictLoopbackUrl("http://[::1]:4100"), true);
	assert.equal(isHttpsOrStrictLoopbackUrl("http://evil.example"), false);
	assert.equal(isHttpsOrStrictLoopbackUrl("http://192.168.1.20:4100"), false);
	assert.equal(isHttpsOrStrictLoopbackUrl("https://user:pass@app.dentecrm.ru"), false);

	assert.equal(isHttpsOrLoopbackPrivateUrl("https://dente.local:4443"), true);
	assert.equal(isHttpsOrLoopbackPrivateUrl("https://server.a1b2c3.lan.dentecrm.ru:4443"), true);
	assert.equal(isHttpsOrLoopbackPrivateUrl("http://192.168.1.10:4100"), true);
	assert.equal(isHttpsOrLoopbackPrivateUrl("http://evil.example"), false);
	assert.equal(isHttpsOrLoopbackPrivateUrl("https://user:pass@dente.local:4443"), false);

	const { registered, win } = setupIpc(tmpDir);

	// 1. clinicServerUrl schema rejects javascript:, file:, credentials, and cleartext public HTTP
	for (const badClinicUrl of [
		"javascript:alert(1)",
		"file:///etc/passwd",
		"data:text/html,hi",
		"https://user:pass@dente.local:4443",
		"http://127.0.0.1:4100@evil.com",
		"http://evil.example/api",
		"",
	]) {
		await assert.rejects(
			() => registered.get("dente:save-workstation-local-config")(win.validEvent, { clinicServerUrl: badClinicUrl }),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
			`clinicServerUrl must reject ${JSON.stringify(badClinicUrl)}`,
		);
	}
	for (const okClinicUrl of [
		null,
		"https://dente.local:4443",
		"https://clinic.dentecrm.ru",
		"http://127.0.0.1:4100",
	]) {
		const res = await registered.get("dente:save-workstation-local-config")(win.validEvent, {
			clinicServerUrl: okClinicUrl,
		});
		assert.equal(res.ok, true);
	}

	// 2. dente:run-vault-backup rejects external hosts, credentials, and metadata IP; strips unknown dangerous fields
	for (const badBackupUrl of [
		"https://evil.example",
		"http://8.8.8.8:8080",
		"http://169.254.169.254/latest/meta-data/",
		"http://user:pass@127.0.0.1:4100",
		"file:///C:/backups",
	]) {
		await assert.rejects(
			() => registered.get("dente:run-vault-backup")(win.validEvent, { apiBaseUrl: badBackupUrl }),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
			`run-vault-backup must reject ${badBackupUrl}`,
		);
	}
	assert.throws(
		() =>
			ipcSchemas["dente:run-vault-backup"].parse({
				apiBaseUrl: "http://127.0.0.1:4100",
				pgDumpPath: "C:\\Windows\\System32\\cmd.exe",
				vaultDir: "C:\\outside",
			}),
		"run-vault-backup must strictly reject pgDumpPath and vaultDir",
	);
	assert.throws(
		() =>
			ipcSchemas["dente:run-vault-backup"].parse({
				apiBaseUrl: "http://192.168.1.50:4100",
			}),
		"run-vault-backup must reject arbitrary RFC1918 apiBaseUrl",
	);

	// Layer-0 bridge guard in triggerApiBackup
	const blockedBackup = await triggerApiBackup("https://evil.example", "secret-token");
	assert.equal(blockedBackup.ok, false);
	assert.equal(blockedBackup.reason, "untrusted_api_base_url");

	// 3. dente:trigger-ai-manifest-sync strictly allows loopback only (rejects external & RFC1918)
	for (const badLoopback of [
		"https://evil.example",
		"http://8.8.8.8:4100",
		"http://192.168.1.50:4100",
		"http://127.0.0.1.nip.io:4100",
		"http://user:pass@127.0.0.1:4100",
	]) {
		await assert.rejects(
			() => registered.get("dente:trigger-ai-manifest-sync")(win.validEvent, { loopbackUrl: badLoopback }),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
			`trigger-ai-manifest-sync must reject ${badLoopback}`,
		);
		let fetched = false;
		const bridgeRes = await triggerLoopbackManifestSync({
			loopbackUrl: badLoopback,
			authToken: "tok",
			clinicToken: "ctok",
			fetchFn: async () => {
				fetched = true;
				return new Response("{}", { status: 200 });
			},
		});
		assert.equal(bridgeRes.synced, false);
		assert.equal(bridgeRes.errorCode, "untrusted_loopback_url");
		assert.equal(fetched, false, `Must never call fetch for ${badLoopback}`);
	}
	for (const okLoopback of ["http://127.0.0.1:4100", "http://localhost:4100", "http://[::1]:4100"]) {
		assert.doesNotThrow(() => ipcSchemas["dente:trigger-ai-manifest-sync"].parse({ loopbackUrl: okLoopback }));
		const bridgeOk = await triggerLoopbackManifestSync({
			loopbackUrl: okLoopback,
			fetchFn: async () => new Response(JSON.stringify({ synced: true }), { status: 200 }),
		});
		assert.equal(bridgeOk.synced, true);
	}

	// 4. branch-lease-refresh / settle allow cloud HTTPS & loopback HTTP, block cleartext external HTTP & credentials
	for (const ch of ["dente:branch-lease-refresh", "dente:branch-lease-settle"]) {
		assert.doesNotThrow(() => ipcSchemas[ch].parse({ cloudApiBaseUrl: "https://app.dentecrm.ru" }));
		assert.doesNotThrow(() => ipcSchemas[ch].parse({ cloudApiBaseUrl: "http://127.0.0.1:4100" }));
		assert.doesNotThrow(() => ipcSchemas[ch].parse({ cloudApiBaseUrl: "http://localhost:4100" }));
		assert.doesNotThrow(() => ipcSchemas[ch].parse({ cloudApiBaseUrl: "http://[::1]:4100" }));
		for (const badCloud of [
			"http://evil.example",
			"http://192.168.1.50:4100",
			"https://user:pass@app.dentecrm.ru",
			"javascript:alert(1)",
		]) {
			await assert.rejects(
				() => registered.get(ch)(win.validEvent, { cloudApiBaseUrl: badCloud }),
				(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
				`${ch} must reject ${badCloud}`,
			);
		}
	}
	// Layer-0 guard in branchCacheLeaseDaemon
	let leaseFetched = false;
	const leaseDaemon = createBranchCacheLeaseDaemon({
		userDataDir: makeTmpDir("dente-b32-lease-"),
		cloudApiBaseUrl: "http://evil.example",
		clinicId: "c1",
		deviceId: "d1",
		authToken: "secret",
		fetchFn: async () => {
			leaseFetched = true;
			return new Response("{}", { status: 200 });
		},
	});
	const blockedLease = await leaseDaemon.refreshLease();
	assert.equal(blockedLease.ok, false);
	assert.equal(blockedLease.reason, "untrusted_cloud_api_url");
	assert.equal(leaseFetched, false);

	// 5. warm-standby-sync-now blocks cross-origin snapshotEndpoint / mediaDeltaEndpoint both in schema and daemon
	await assert.rejects(
		() =>
			registered.get("dente:warm-standby-sync-now")(win.validEvent, {
				primaryServerUrl: "http://evil.example",
			}),
		(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
	);
	await assert.rejects(
		() =>
			registered.get("dente:warm-standby-sync-now")(win.validEvent, {
				primaryServerUrl: "https://dente.local:4443",
				snapshotEndpoint: "//evil.example/steal",
			}),
		(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
	);
	let standbyFetched = false;
	const standby = createWarmStandbySyncDaemon({
		userDataDir: makeTmpDir("dente-b32-standby-"),
		primaryServerUrl: "https://dente.local:4443",
		authToken: "secret-bearer",
		fetchFn: async () => {
			standbyFetched = true;
			return new Response("{}", { status: 200 });
		},
	});
	const blockedStandby = await standby.syncOnce({
		snapshotEndpoint: "https://evil.example/api/backup/snapshot",
	});
	assert.equal(blockedStandby.ok, false);
	assert.match(blockedStandby.error || "", /cross-origin/i);
	assert.equal(standbyFetched, false);
});

test("Batch32: launchExternalCtViewer enforces KNOWN_CT_VIEWER_CANDIDATES or .dcm association allowlist", async (t) => {
	const tmpDir = makeTmpDir("dente-b32-ct-");
	t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

	const evilExe = path.join(tmpDir, "cmd.exe");
	fs.writeFileSync(evilExe, "MZ_FAKE");

	assert.equal(
		await isAllowedCtViewerExecutable(evilExe, { getDcmAssociationFn: async () => null }),
		false,
	);
	let spawned = false;
	const blocked = await launchExternalCtViewer(
		{
			exePath: evilExe,
			spawnFn: () => {
				spawned = true;
				return { pid: 1, once() {}, unref() {} };
			},
		},
		{ getDcmAssociationFn: async () => null },
	);
	assert.equal(blocked.success, false);
	assert.equal(blocked.code, "UNTRUSTED_CT_VIEWER_PATH");
	assert.equal(spawned, false);

	// IPC path also rejects arbitrary exePath
	const { registered, win } = setupIpc(tmpDir);
	const ipcRes = await registered.get("dente:launch-external-ct-viewer")(win.validEvent, {
		exePath: evilExe,
	});
	assert.equal(ipcRes.success, false);
	assert.equal(ipcRes.code, "UNTRUSTED_CT_VIEWER_PATH");
});
