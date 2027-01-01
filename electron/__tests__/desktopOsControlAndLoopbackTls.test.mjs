import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import test from "node:test";
import { PassThrough } from "node:stream";

import { createLoopbackServer } from "../src/loopbackHttpServer.cjs";
import { startDenteHwAgentServer } from "../src/denteHwAgentServer.cjs";
import { createOsControlBridge } from "../src/osControlBridge.cjs";
import { Win32DesktopWorker } from "../src/win32DesktopWorker.cjs";
import supervisor from "../src/embeddedServerSupervisor.cjs";
import lanTls from "../src/lanTlsAndDiscovery.cjs";

function makeFakeApiSpawn(captured) {
	return (_cmd, args, opts) => {
		captured.push({ args: [...args], env: { ...opts.env }, cwd: opts.cwd });
		const emitter = new EventEmitter();
		emitter.pid = 61616;
		emitter.killed = false;
		emitter.exitCode = 0;
		emitter.stderr = new EventEmitter();
		emitter.kill = () => {
			emitter.killed = true;
			return true;
		};
		queueMicrotask(() => emitter.emit("exit", 0, null));
		return emitter;
	};
}

function makeFakeWin32Spawn(onCommand) {
	return () => {
		const child = new EventEmitter();
		child.pid = 71717;
		child.killed = false;
		child.exitCode = null;
		child.stdout = new PassThrough();
		child.stderr = new PassThrough();
		child.stdin = new PassThrough();
		let buf = "";
		child.stdin.on("data", (chunk) => {
			buf += chunk.toString("utf8");
			let nl;
			while ((nl = buf.indexOf("\n")) !== -1) {
				const line = buf.slice(0, nl).trim();
				buf = buf.slice(nl + 1);
				if (!line) continue;
				const req = JSON.parse(line);
				const data = onCommand(req);
				child.stdout.write(`${JSON.stringify({ id: req.id, ok: true, data })}\n`);
			}
		});
		child.kill = () => {
			child.killed = true;
			child.exitCode = 0;
			queueMicrotask(() => child.emit("exit", 0, null));
			return true;
		};
		return child;
	};
}

test("ensureManagedApiStarted passes desktop attestation & hw-agent env vars for standalone and keeps remote clean", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-desktop-env-"));
	const fakeEntry = path.join(tmpDir, "server.js");
	fs.writeFileSync(fakeEntry, "// stub\n", "utf8");
	const spawns = [];

	try {
		await supervisor.ensureManagedApiStarted({
			apiBaseUrl: "http://127.0.0.1:49951",
			apiEntryPath: fakeEntry,
			userDataDir: tmpDir,
			hwAgentBaseUrl: "http://127.0.0.1:4199",
			hwAgentToken: "syn-hw-agent-token-xyz",
			isPackaged: true,
			startupTimeoutMs: 40,
			spawnFn: makeFakeApiSpawn(spawns),
		});
		assert.equal(spawns.length, 1);
		const env = spawns[0].env;
		assert.equal(env.IS_DESKTOP_EXE, "true");
		assert.equal(env.WORKSTATION_MODE, "true");
		assert.equal(env.DENTE_HW_AGENT_URL, "http://127.0.0.1:4199");
		assert.equal(env.DENTE_HW_AGENT_TOKEN, "syn-hw-agent-token-xyz");
		assert.match(env.DENTE_DESKTOP_ATTESTATION_SECRET, /^[0-9a-f]{64}$/);
		assert.equal(env.DENTAL_DROPZONE_PATH, path.join(tmpDir, "dropzone"));
		assert.equal(env.DENTE_CAPTURES_DIR, path.join(tmpDir, "captures"));
		assert.equal(spawns[0].cwd, path.join(tmpDir, "app_data"));

		// Remote mode must skip launching local backend and must not spawn API
		const remoteRes = await supervisor.ensureEmbeddedBackendStarted({
			argv: ["--remote"],
			env: {},
			startHwAgentOnThinClient: false,
		});
		assert.equal(remoteRes.api.skipped, true);
		assert.equal(remoteRes.api.env, undefined);
		assert.equal(spawns.length, 1);

		// Standalone ensureEmbeddedBackendStarted launches dente-hw-agent on ephemeral port when requested
		const standaloneRes = await supervisor.ensureEmbeddedBackendStarted({
			argv: [],
			env: {},
			userDataDir: tmpDir,
			hwAgentPort: 0,
			skipVault: true,
			skipDiskGuard: true,
			startApiWithoutPg: true,
			pgPort: 1,
			apiBaseUrl: "http://127.0.0.1:49952",
			apiEntryPath: fakeEntry,
			startupTimeoutMs: 40,
			spawnFn: makeFakeApiSpawn(spawns),
		});
		assert.equal(standaloneRes.mode, "standalone");
		assert.equal(standaloneRes.hwAgent.started, true);
		assert.match(standaloneRes.hwAgent.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
		assert.equal(standaloneRes.hwAgent.pairingToken, undefined, "public status must not leak pairingToken");
		assert.equal(spawns.length, 2);
		assert.equal(spawns[1].env.DENTE_HW_AGENT_URL, standaloneRes.hwAgent.baseUrl);
		assert.match(spawns[1].env.DENTE_HW_AGENT_TOKEN, /^[0-9a-f]{64}$/);
	} finally {
		await supervisor.stopManagedServices();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("loopbackHttpServer proxies HTTPS upstream with local CA, sets X-Dente-Loopback-Attest, strips spoofed x-forwarded-for", async () => {
	const ca = lanTls.generateLocalClinicCa();
	const leaf = lanTls.issueLanLeafCertificate({
		...ca,
		clinicHex: "looptest",
		lanIps: ["127.0.0.1"],
	});

	let seenHeaders = null;
	const upstream = https.createServer({ key: leaf.keyPem, cert: leaf.certPem }, (req, res) => {
		seenHeaders = req.headers;
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: true }));
	});
	await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
	const upstreamPort = upstream.address().port;

	const proxy = createLoopbackServer({
		webDistDir: os.tmpdir(),
		getApiBaseUrl: () => `https://127.0.0.1:${upstreamPort}`,
		getCaCertPem: () => ca.caCertPem,
		getAttestationSecret: () => "attest-secret-999",
	});
	await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
	const proxyPort = proxy.address().port;

	try {
		const res = await fetch(`http://127.0.0.1:${proxyPort}/api/test`, {
			headers: {
				"x-forwarded-for": "203.0.113.99",
				"x-dente-loopback-attest": "spoofed-by-client",
			},
		});
		assert.equal(res.status, 200);
		assert.equal(seenHeaders["x-forwarded-for"], undefined);
		assert.equal(seenHeaders["x-dente-loopback-attest"], "attest-secret-999");
	} finally {
		await new Promise((r) => proxy.close(r));
		await new Promise((r) => upstream.close(r));
	}
});

test("denteHwAgentServer protects /api/os/* and /api/hw/* with X-Dente-Agent-Token and guards protected PIDs", async () => {
	const seenOps = [];
	const fakeWorker = new Win32DesktopWorker({
		platform: "win32",
		spawnFn: makeFakeWin32Spawn((req) => {
			seenOps.push(req);
			if (req.op === "windows.list") {
				return { windows: [{ hwnd: 101, title: "DENTE", pid: 4242 }] };
			}
			if (req.op === "input.hotkey") return { hotkey: req.params.keys };
			if (req.op === "input.type_text") return { typed: true, length: req.params.text.length };
			return { ok: true };
		}),
	});
	let clipText = "initial";
	const fakeElectron = {
		clipboard: {
			readText: () => clipText,
			writeText: (t) => { clipText = t; },
		},
	};
	const osBridge = createOsControlBridge({
		platform: "win32",
		worker: fakeWorker,
		electronApi: fakeElectron,
		getProtectedPids: () => [99991],
	});
	const agent = await startDenteHwAgentServer({
		port: 0,
		pairingToken: "tok-os-test-123",
		osControlToken: "tok-os-control-456",
		osControlBridge: osBridge,
	});

	try {
		// 401 without respective scoped token across OS & HW endpoints
		for (const route of ["/api/os/windows", "/api/os/clipboard", "/api/os/system", "/api/hw/twain/devices", "/api/hw/scanner/last"]) {
			const unauth = await fetch(`${agent.baseUrl}${route}`);
			assert.equal(unauth.status, 401, `${route} must require scoped agent token`);
		}

		const headers = {
			"x-dente-agent-token": "tok-os-test-123",
			"x-dente-os-token": "tok-os-control-456",
			"content-type": "application/json",
		};

		const winRes = await fetch(`${agent.baseUrl}/api/os/windows`, { headers });
		assert.equal(winRes.status, 200);
		const winJson = await winRes.json();
		assert.equal(winJson.windows[0].title, "DENTE");

		// Cyrillic input uses clipboard paste path and preserves Cyrillic text
		const typeRes = await fetch(`${agent.baseUrl}/api/os/input`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "type_text", text: "Привет, доктор!" }),
		});
		assert.equal(typeRes.status, 200);
		const typeJson = await typeRes.json();
		assert.equal(typeJson.method, "clipboard_paste");
		assert.equal(clipText, "Привет, доктор!");

		// Protected PID kill must return 403
		const killProtected = await fetch(`${agent.baseUrl}/api/os/processes`, {
			method: "POST",
			headers,
			body: JSON.stringify({ action: "kill", pid: 99991 }),
		});
		assert.equal(killProtected.status, 403);
		const killJson = await killProtected.json();
		assert.equal(killJson.code, "PROTECTED_PID");

		// Scanner buffer POST -> GET roundtrip
		const postScan = await fetch(`${agent.baseUrl}/api/hw/scanner/last`, {
			method: "POST",
			headers,
			body: JSON.stringify({ barcode: "010460123456789021SER1\x1d91EE06" }),
		});
		assert.equal(postScan.status, 200);
		const getScan = await fetch(`${agent.baseUrl}/api/hw/scanner/last`, { headers });
		const getScanJson = await getScan.json();
		assert.equal(getScanJson.ok, true);
		assert.equal(getScanJson.record.gtin, "04601234567890");
	} finally {
		await osBridge.dispose();
		await agent.close();
	}
});

test("loopbackHttpServer SSE proxy: /api/agent/chat and Accept: text/event-stream bypass 30s timeout and keep-alive agent", async () => {
	const http = await import("node:http");
	const fs = await import("node:fs");
	const os = await import("node:os");
	const path = await import("node:path");
	const { createLoopbackServer } = await import("../src/loopbackHttpServer.cjs");

	const tempDist = fs.mkdtempSync(path.join(os.tmpdir(), "dente-lb-sse-"));
	fs.writeFileSync(path.join(tempDist, "index.html"), "<!doctype html><title>ok</title>");

	const seenRequests = [];
	const upstream = http.createServer((req, res) => {
		seenRequests.push({
			url: req.url,
			accept: req.headers.accept ?? "",
			connection: req.headers.connection ?? "",
		});
		if (req.url === "/api/agent/chat" || req.url === "/api/custom-stream") {
			res.writeHead(200, {
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache",
			});
			res.write("data: {\"type\":\"token\",\"delta\":\"ok\"}\n\n");
			setTimeout(() => {
				res.end("data: [DONE]\n\n");
			}, 40);
			return;
		}
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ ok: true }));
	});
	await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
	const upstreamPort = upstream.address().port;

	const proxyServer = createLoopbackServer({
		webDistDir: tempDist,
		getApiBaseUrl: () => `http://127.0.0.1:${upstreamPort}`,
	});
	await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
	const proxyUrl = `http://127.0.0.1:${proxyServer.address().port}`;
	try {
		const agentRes = await fetch(`${proxyUrl}/api/agent/chat`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ message: "hi" }),
		});
		assert.equal(agentRes.status, 200);
		assert.equal(agentRes.headers.get("content-type"), "text/event-stream; charset=utf-8");
		const agentText = await agentRes.text();
		assert.match(agentText, /\[DONE\]/);

		const customSseRes = await fetch(`${proxyUrl}/api/custom-stream`, {
			headers: { Accept: "text/event-stream" },
		});
		assert.equal(customSseRes.status, 200);
		assert.match(await customSseRes.text(), /\[DONE\]/);

		const normalRes = await fetch(`${proxyUrl}/api/patients`);
		assert.equal(normalRes.status, 200);
		assert.deepEqual(await normalRes.json(), { ok: true });

		// Streaming paths use agent:false (Connection: close), normal REST uses keep-alive
		assert.equal(seenRequests[0].url, "/api/agent/chat");
		assert.equal(seenRequests[0].connection.toLowerCase(), "close");
		assert.equal(seenRequests[1].url, "/api/custom-stream");
		assert.equal(seenRequests[1].connection.toLowerCase(), "close");
		assert.equal(seenRequests[2].url, "/api/patients");
		assert.equal(seenRequests[2].connection.toLowerCase(), "keep-alive");
	} finally {
		await new Promise((resolve) => proxyServer.close(resolve));
		await new Promise((resolve) => upstream.close(resolve));
		fs.rmSync(tempDist, { recursive: true, force: true });
	}
});
