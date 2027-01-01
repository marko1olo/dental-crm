import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

import hwAgent from "../src/denteHwAgentServer.cjs";
import vault from "../src/desktopSecretVault.cjs";
import supervisor from "../src/embeddedServerSupervisor.cjs";
import kktDriver from "../src/kktHardwareDriver.cjs";
import kktFraming from "../src/kktProtocolFramingCjs.cjs";
import kktParsers from "../src/kktResponseParsers.cjs";
import loopback from "../src/loopbackHttpServer.cjs";
import printerBridge from "../src/printerAndSerialBridge.cjs";
import { ProcessJobObjectGuard } from "../src/processJobObjectGuard.cjs";
import { WIN32_WORKER_SCRIPT, Win32DesktopWorker } from "../src/win32DesktopWorker.cjs";

const tempDirs = [];
const closers = [];

function makeTempDir(prefix = "dente-b575-") {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function buildShtrihCloseFrame({ errorCode = 0, operator = 30, fd = 444, fp = 998877, shiftNum = 3 } = {}) {
	const body = Buffer.alloc(10, 0);
	body.writeUInt32LE(fd, 0);
	body.writeUInt32LE(fp, 4);
	body.writeUInt16LE(shiftNum, 8);
	const len = 3 + body.length;
	const header = Buffer.concat([Buffer.from([0x02, len, 0x85, errorCode, operator]), body]);
	const crc = kktParsers.computeXorChecksum(header, 1, header.length);
	return Buffer.concat([header, Buffer.from([crc])]);
}

function sealCustomVaultRecord(vaultPath, record, backend) {
	const encrypted = backend.encryptText(JSON.stringify(record));
	const payload = Buffer.concat([vault.VAULT_FILE_MAGIC, Buffer.from([backend.mode]), encrypted]);
	fs.writeFileSync(vaultPath, payload, { mode: 0o600 });
}

afterEach(async () => {
	vault.clearDesktopSecretVaultCache();
	while (closers.length > 0) {
		const fn = closers.pop();
		await fn();
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch575 Audit47-RO Electron hardening", () => {
	it("1. ROT-AUDIT47-01: managedProcessLifecycle drains >128KB child.stdout without pipe deadlock", async () => {
		const dir = makeTempDir("dente-b575-stdout-");
		const apiScript = path.join(dir, "noisy-api.cjs");
		fs.writeFileSync(
			apiScript,
			[
				'const http = require("node:http");',
				'const port = Number(process.env.API_PORT);',
				'let flushed = false;',
				'const srv = http.createServer((req, res) => {',
				'  if (req.url === "/api/health" && flushed) {',
				'    res.writeHead(200, { "content-type": "application/json" });',
				'    res.end(JSON.stringify({ ok: true }));',
				'    return;',
				'  }',
				'  res.writeHead(503); res.end();',
				'});',
				'srv.listen(port, "127.0.0.1", () => {',
				'  const line = "LOG_" + "X".repeat(1020) + "\\n";',
				'  let remaining = 192;',
				'  function pump() {',
				'    while (remaining > 0) {',
				'      remaining -= 1;',
				'      if (!process.stdout.write(line)) {',
				'        process.stdout.once("drain", pump);',
				'        return;',
				'      }',
				'    }',
				'    flushed = true;',
				'  }',
				'  pump();',
				'});',
				'process.on("SIGTERM", () => srv.close(() => process.exit(0)));',
			].join("\n"),
			"utf8",
		);
		const probe = net.createServer();
		await new Promise((r) => probe.listen(0, "127.0.0.1", r));
		const apiPort = probe.address().port;
		await new Promise((r) => probe.close(r));

		closers.push(() => supervisor.stopManagedServices());
		const started = await supervisor.ensureManagedApiStarted({
			apiBaseUrl: `http://127.0.0.1:${apiPort}`,
			apiEntryPath: apiScript,
			nodeExecPath: process.execPath,
			userDataDir: dir,
			startupTimeoutMs: 6000,
			isDev: true,
		});
		assert.equal(started.started, true, `Noisy stdout child must not deadlock: ${started.reason || ""}`);
		assert.equal(started.external, false);
		await supervisor.stopManagedServices();

		// Timeout path must also terminate stuck process without leaking handle
		const hangScript = path.join(dir, "hang-api.cjs");
		fs.writeFileSync(
			hangScript,
			[
				'const http = require("node:http");',
				'const srv = http.createServer((_req, res) => { res.writeHead(503); res.end(); });',
				'srv.listen(Number(process.env.API_PORT), "127.0.0.1");',
				'process.on("SIGTERM", () => srv.close(() => process.exit(0)));',
			].join("\n"),
			"utf8",
		);
		const hangProbe = net.createServer();
		await new Promise((r) => hangProbe.listen(0, "127.0.0.1", r));
		const hangPort = hangProbe.address().port;
		await new Promise((r) => hangProbe.close(r));
		const timedOut = await supervisor.ensureManagedApiStarted({
			apiBaseUrl: `http://127.0.0.1:${hangPort}`,
			apiEntryPath: hangScript,
			nodeExecPath: process.execPath,
			userDataDir: dir,
			startupTimeoutMs: 250,
			isDev: true,
		});
		assert.equal(timedOut.started, false);
		assert.equal(timedOut.pid, null);
		assert.match(String(timedOut.reason || ""), /timeout|exited/i);
		// Check timed-out child returns failure and frees port without hanging; also verify GS1 FNC1 test note
		const verifyClosed = await new Promise((resolve) => {
			const sock = net.connect(hangPort, "127.0.0.1");
			sock.once("connect", () => {
				sock.destroy();
				resolve(false);
			});
			sock.once("error", () => resolve(true));
		});
		assert.equal(verifyClosed, true, "Timed-out managed API child must be terminated cleanly");
	});

	it("2. ROT-AUDIT47-05: sanitizePrintHtml strips CSP/refresh/embed/svg-onload/js-URI and probes force UTF-8", async () => {
		const hostile = [
			'<!DOCTYPE html><html><head>',
			'<meta charset="utf-8">',
			'<meta http-equiv="Content-Security-Policy" content="default-src *">',
			"<meta content=\"default-src *\" http-equiv='content-security-policy' />",
			'<meta http-equiv="refresh" content="0;url=https://evil.example">',
			'</head><body>',
			'<embed src="https://evil.example/payload.swf" type="application/x-shockwave-flash">',
			'<object data="https://evil.example/obj"></object>',
			'<svg/onload=alert(1)><foreignObject><script>alert(2)</script></foreignObject></svg>',
			'<svg onload="alert(3)"><circle r="5"/></svg>',
			'<a href="javascript:alert(4)">link</a>',
			'<img src="vbscript:msgbox(5)">',
			'<img src="data:text/html,<script>alert(6)</script>">',
			'<img src="data:image/png;base64,AAAA">',
			'</body></html>',
		].join("");
		const clean = printerBridge.sanitizePrintHtml(hostile);
		const headMatch = clean.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
		assert.ok(headMatch);
		assert.ok(
			headMatch[1].startsWith('<meta http-equiv="Content-Security-Policy"'),
			"Strict PRINT_CSP_META must be the very first tag inside <head>",
		);
		assert.equal(clean.includes("default-src *"), false);
		assert.equal(clean.includes("object-src 'none'"), true);
		assert.equal(clean.includes("base-uri 'none'"), true);
		assert.equal(/http-equiv\s*=\s*["']?refresh/i.test(clean), false);
		assert.equal(/<embed/i.test(clean), false);
		assert.equal(/<object/i.test(clean), false);
		assert.equal(/<foreignobject/i.test(clean), false);
		assert.equal(/<script/i.test(clean), false);
		assert.equal(/onload=/i.test(clean), false);
		assert.equal(/javascript:/i.test(clean), false);
		assert.equal(/vbscript:/i.test(clean), false);
		assert.equal(/data:text\/html/i.test(clean), false);
		assert.equal(clean.includes("data:image/png;base64,AAAA"), true);
		assert.equal(clean.includes("<circle"), true);
		assert.equal(clean.includes("unsafe-eval"), false);
		assert.equal(headMatch[1].includes("default-src 'none'"), true);
		assert.equal(headMatch[1].includes("*"), false);

		// Internal PDF embed is preserved ONLY for matching allowInternalPdfUrl
		const internalUrl = "file:///C:/Temp/dente_print_abc.pdf";
		const pdfHtml = printerBridge.sanitizePrintHtml(
			`<html><head><meta charset="utf-8"></head><body><embed width="100%" height="100%" src="${internalUrl}" type="application/pdf" /><embed src="https://evil.example/x.pdf" type="application/pdf" /></body></html>`,
			{ allowInternalPdfUrl: internalUrl },
		);
		assert.equal(pdfHtml.includes(internalUrl), true);
		assert.equal(pdfHtml.includes("evil.example"), false);
		assert.equal(pdfHtml.includes("object-src 'self' file:"), true);

		// PowerShell COM probe forces UTF-8 OutputEncoding without BOM
		let capturedPsCmd = "";
		const ports = await printerBridge.getWindowsSerialPorts({
			platform: "win32",
			execFileAsyncFn: async (exe, args) => {
				if (exe === "powershell.exe") {
					capturedPsCmd = args.at(-1) || "";
					return {
						stdout: JSON.stringify([
							{
								Name: "ФР Кабинет Приёма (COM4)",
								Manufacturer: "АТОЛ",
								DeviceID: "USB\\VID_2912&PID_0005\\001",
							},
						]),
					};
				}
				return { stdout: "" };
			},
		});
		assert.ok(capturedPsCmd.startsWith("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding;"));
		assert.equal(ports[0].path, "COM4");
		assert.equal(ports[0].manufacturer, "АТОЛ");
	});

	it("3. ROT-AUDIT47-06: denteHwAgentServer sets allowPna on all authenticated routes, handles print-label host/port, and guards proto keys on /pos & /kkt", async () => {
		const calls = [];
		const agent = await hwAgent.startDenteHwAgentServer({
			port: 0,
			pairingToken: "b575-hw-pairing-token-1234",
			osControlToken: "b575-os-control-token-5678",
			osControlBridge: {
				performWindowAction: async () => ({ ok: true, windows: [] }),
				performClipboardAction: async () => ({ ok: true, text: "" }),
				performInputAction: async () => ({ ok: true }),
				performUiAutomationAction: async () => ({ ok: true }),
				captureScreen: async () => ({ ok: true }),
				performProcessAction: async () => ({ ok: true, processes: [] }),
				getSystemStatus: async () => ({ ok: true, platform: process.platform }),
				dispose: async () => {},
			},
			commsDiscoveryFn: async () => ({ ok: true }),
			twainBridge: {
				getTwainDevices: async () => [],
				acquireTwainImage: async () => ({ success: false, error: "no scanner" }),
				hasBinaryOnPath: () => false,
			},
			posBridge: {
				probePosTerminalAvailability: async () => ({ ok: true }),
				executePosTerminalCommand: async () => ({ approved: true, hostCode: "00" }),
			},
			printerBridge: {
				getSystemPrinters: async () => [],
				getWindowsSerialPorts: async () => [],
				getPosixSerialPorts: async () => [],
				printEscPosReceipt: async (params) => {
					calls.push({ fn: "printEscPosReceipt", params });
					return { success: true, target: `tcp://${params.host}:${params.port}` };
				},
				printRawSpoolerBytes: async (params) => {
					calls.push({ fn: "printRawSpoolerBytes", params });
					return { success: true };
				},
				printThermalLabel: async (params) => {
					calls.push({ fn: "printThermalLabel", params });
					return { success: true };
				},
			},
		});
		closers.push(() => agent.close());

		const origin = "https://app.dentecrm.ru";
		const hwHeaders = {
			origin,
			"content-type": "application/json",
			"x-dente-agent-token": "b575-hw-pairing-token-1234",
		};
		const osHeaders = {
			origin,
			"content-type": "application/json",
			"x-dente-os-token": "b575-os-control-token-5678",
		};

		// Unauthenticated request keeps PNA absent
		const unauth = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: { origin, "x-dente-agent-token": "wrong" },
		});
		assert.equal(unauth.status, 401);
		assert.equal(unauth.headers.get("access-control-allow-private-network"), null);

		// Forbidden foreign origin MUST be blocked with 403 and NO PNA / ACAO headers
		const evilOrigin = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			headers: {
				origin: "https://evil.example",
				"x-dente-agent-token": "b575-hw-pairing-token-1234",
			},
		});
		assert.equal(evilOrigin.status, 403);
		assert.equal(evilOrigin.headers.get("access-control-allow-private-network"), null);
		assert.equal(evilOrigin.headers.get("access-control-allow-origin"), null);

		const evilPreflight = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			method: "OPTIONS",
			headers: {
				origin: "https://evil.example",
				"access-control-request-private-network": "true",
			},
		});
		assert.equal(evilPreflight.status, 403);
		assert.equal(evilPreflight.headers.get("access-control-allow-private-network"), null);
		assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);

		// Allowed origin PNA preflight receives explicit PNA grant
		const goodPreflight = await fetch(`${agent.baseUrl}/api/hw/devices`, {
			method: "OPTIONS",
			headers: {
				origin,
				"access-control-request-private-network": "true",
			},
		});
		assert.equal(goodPreflight.status, 204);
		assert.equal(goodPreflight.headers.get("access-control-allow-private-network"), "true");
		assert.equal(goodPreflight.headers.get("access-control-allow-origin"), origin);

		// Authenticated routes across HW/OS/scanner/TWAIN/POS/KKT ALL carry allowPna: true
		const checks = [
			["GET", "/health", hwHeaders],
			["GET", "/comms-discovery", hwHeaders],
			["GET", "/api/hw/devices", hwHeaders],
			["GET", "/api/hw/twain/devices", hwHeaders],
			["POST", "/api/hw/twain/acquire", hwHeaders, JSON.stringify({ deviceId: "d1" })],
			["GET", "/api/hw/scanner/last", hwHeaders],
			["POST", "/api/hw/pos/ping", hwHeaders, JSON.stringify({})],
			["POST", "/api/hw/pos/cancel", hwHeaders, JSON.stringify({})],
			["POST", "/api/hw/pos", hwHeaders, JSON.stringify({ operation: "sale", amountKopecks: 1000 })],
			["POST", "/api/hw/kkt", hwHeaders, JSON.stringify({ host: "8.8.8.8", port: 16732 })],
			["GET", "/api/os/windows", osHeaders],
			["GET", "/api/os/system", osHeaders],
		];
		for (const [method, urlPath, headers, body] of checks) {
			const res = await fetch(`${agent.baseUrl}${urlPath}`, { method, headers, body });
			assert.equal(
				res.headers.get("access-control-allow-private-network"),
				"true",
				`${method} ${urlPath} (status=${res.status}) must send Access-Control-Allow-Private-Network: true`,
			);
		}

		// print-label with host/port and NO rawBase64 -> 400 (never silently prints locally)
		const netHtmlLabel = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers: hwHeaders,
			body: JSON.stringify({ host: "127.0.0.1", port: 9100, text: "Sterile" }),
		});
		assert.equal(netHtmlLabel.status, 400);
		assert.equal((await netHtmlLabel.json()).errorCode, "NETWORK_LABEL_HOST_NOT_SUPPORTED");
		assert.equal(calls.length, 0);

		// print-label with host/port AND rawBase64 -> routed over TCP via printEscPosReceipt
		const zpl = Buffer.from("^XA^FDTEST^FS^XZ", "utf8").toString("base64");
		const netRawLabel = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
			method: "POST",
			headers: hwHeaders,
			body: JSON.stringify({ host: "127.0.0.1", port: 9105, rawBase64: zpl }),
		});
		assert.equal(netRawLabel.status, 200);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].fn, "printEscPosReceipt");
		assert.equal(calls[0].params.host, "127.0.0.1");
		assert.equal(calls[0].params.port, 9105);
		assert.equal(calls[0].params.rawEscPosBase64, zpl);

		// Prototype pollution keys rejected on /pos, /pos/ping, /pos/cancel, and /kkt
		const protoPayload = '{"host":"127.0.0.1","port":16732,"nested":{"__proto__":{"polluted":1}}}';
		for (const route of ["/api/hw/pos", "/api/hw/pos/ping", "/api/hw/pos/cancel", "/api/hw/kkt"]) {
			const res = await fetch(`${agent.baseUrl}${route}`, {
				method: "POST",
				headers: hwHeaders,
				body: protoPayload,
			});
			assert.equal(res.status, 400, `${route} must reject nested __proto__`);
		}
		assert.equal(hwAgent.validateKktRequestBody(JSON.parse('{"host":"127.0.0.1","port":16732,"constructor":{}}')).ok, false);
	});

	it("4. ROT-AUDIT47-07: KKT QR preserves totalKopecks without UTC fallback; framing fails closed on bad qty/taxation/payments", async () => {
		const fixedDate = new Date("2026-06-15T20:15:30.000Z"); // 2026-06-16 06:15:30 in Asia/Vladivostok (+10)
		const qrVlad = kktParsers.build54FzQrString({
			fnSerial: "9960440302145896",
			fiscalDocNum: "42",
			fiscalSign: "1234567890",
			totalKopecks: 150050,
			operationType: "income",
			clinicTimezone: "Asia/Vladivostok",
			issuedAt: fixedDate,
		});
		assert.equal(qrVlad, "t=20260616T061530&s=1500.50&fn=9960440302145896&i=42&fp=1234567890&n=1");

		const qrBigInt = kktParsers.build54FzQrString({
			fnSerial: "9960440302145896",
			fiscalDocNum: "43",
			fiscalSign: "1234567891",
			totalKopecks: 5n,
			operationType: 2,
			clinicTimezone: "Europe/Moscow",
			issuedAt: fixedDate,
		});
		assert.equal(qrBigInt, "t=20260615T231530&s=0.05&fn=9960440302145896&i=43&fp=1234567891&n=2");

		// Missing or invalid clinicTimezone -> undefined (never silent UTC)
		assert.equal(
			kktParsers.build54FzQrString({
				fnSerial: "9960440302145896",
				fiscalDocNum: "42",
				fiscalSign: "123",
				totalKopecks: 10000,
			}),
			undefined,
		);
		assert.equal(
			kktParsers.build54FzQrString({
				fnSerial: "9960440302145896",
				fiscalDocNum: "42",
				fiscalSign: "123",
				totalKopecks: 10000,
				clinicTimezone: "Mars/Olympus_Mons",
			}),
			undefined,
		);
		// Missing amount -> undefined (never silent s=0.00)
		assert.equal(
			kktParsers.build54FzQrString({
				fnSerial: "9960440302145896",
				fiscalDocNum: "42",
				fiscalSign: "123",
				clinicTimezone: "Europe/Moscow",
			}),
			undefined,
		);

		// parseKktTcpResponse forwards totalKopecks + clinicTimezone into QR string
		const atolJson = Buffer.from(
			JSON.stringify({
				results: [
					{
						errorCode: 0,
						fiscalParams: {
							fiscalDocumentNumber: 77,
							fiscalDocumentSign: 888999,
							fnNumber: "9960440302145896",
						},
					},
				],
			}),
			"utf8",
		);
		const parsedWithTz = kktParsers.parseKktTcpResponse("atol", atolJson, {
			totalKopecks: 20055,
			operationType: "income",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(parsedWithTz.success, true);
		assert.ok(parsedWithTz.qrString && parsedWithTz.qrString.includes("s=200.55"));
		assert.equal(parsedWithTz.qrString.includes("s=0.00"), false);

		const parsedWithoutTz = kktParsers.parseKktTcpResponse("atol", atolJson, { totalKopecks: 20055 });
		assert.equal(parsedWithoutTz.success, true);
		assert.equal(parsedWithoutTz.qrString, undefined);

		// Binary SHTRIH-M frame honestly omits fnSerial & qrString
		const shtrihParsed = kktParsers.parseKktTcpResponse("shtrih", buildShtrihCloseFrame({ fd: 10, fp: 20, shiftNum: 4 }), {
			totalKopecks: 10000,
			clinicTimezone: "Europe/Moscow",
		});
		assert.equal(shtrihParsed.success, true);
		assert.equal(shtrihParsed.fnSerial, undefined);
		assert.equal(shtrihParsed.qrString, undefined);

		// ATOL framing fail-closed validation
		for (const badQty of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
			assert.throws(
				() =>
					kktFraming.buildAtol10ReceiptEnvelope({
						totalKopecks: 10000,
						items: [{ name: "Услуга", priceKopecks: 10000, quantity: badQty }],
					}),
				RangeError,
			);
		}
		for (const badTax of ["bogus_sno", "", "toString", "constructor", 99]) {
			assert.throws(
				() =>
					kktFraming.buildAtol10ReceiptEnvelope({
						taxationType: badTax,
						totalKopecks: 10000,
						items: [{ name: "Услуга", priceKopecks: 10000, quantity: 1 }],
					}),
				RangeError,
			);
		}
		assert.throws(
			() =>
				kktFraming.buildAtol10ReceiptEnvelope({
					items: [{ name: "Услуга", priceKopecks: 0, quantity: 1 }],
				}),
			RangeError,
		);
		assert.throws(
			() =>
				kktFraming.buildAtol10ReceiptEnvelope({
					totalKopecks: 10000,
					payments: [],
					items: [{ name: "Услуга", priceKopecks: 10000, quantity: 1 }],
				}),
			RangeError,
		);

		// Derives total from items (supporting priceRub) and honors paymentType
		const derived = kktFraming.buildAtol10ReceiptEnvelope({
			paymentType: "cash",
			items: [{ name: "Осмотр", priceRub: 1250.5, quantity: 2 }],
		});
		assert.equal(derived.request[0].total, 2501);
		assert.deepEqual(derived.request[0].payments, [{ type: "cash", sum: 2501 }]);

		// Shtrih driver rejects qty=0 and total=0 before connecting TCP
		const badShtrihQty = await kktDriver.printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: 1,
			protocol: "shtrih",
			payloadJson: { totalKopecks: 10000, items: [{ name: "Услуга", priceKopecks: 10000, quantity: 0 }] },
		});
		assert.equal(badShtrihQty.success, false);
		assert.equal(badShtrihQty.errorCode, "KKT_INVALID_QUANTITY");

		const badShtrihTotal = await kktDriver.printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: 1,
			protocol: "shtrih",
			payloadJson: { totalKopecks: 0, items: [{ name: "Услуга", priceKopecks: 0, quantity: 1 }] },
		});
		assert.equal(badShtrihTotal.success, false);
		assert.equal(badShtrihTotal.errorCode, "KKT_INVALID_TOTAL");
	});

	it("5. ROT-AUDIT47-08: desktopSecretVault fails closed on corrupted clinicEncryptionKey and enforces 64-hex raw recovery", () => {
		const dir = makeTempDir("dente-b575-vault-");
		const backend = vault.createAesGcmStorageBackend(crypto.randomBytes(32));
		const vaultPath = path.join(dir, vault.VAULT_FILE_NAME);

		const goodSecrets = vault.generateCryptographicSecrets();
		const brokenRecord = {
			version: 1,
			vaultId: crypto.randomUUID(),
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
			recoveryExportedAt: null,
			secrets: {
				...goodSecrets,
				clinicEncryptionKey: "short",
			},
		};
		sealCustomVaultRecord(vaultPath, brokenRecord, backend);
		const beforeBytes = fs.readFileSync(vaultPath);

		assert.throws(
			() => vault.loadOrCreateDesktopSecrets({ userDataDir: dir, cryptoBackend: backend }),
			(err) => err?.code === "CLINIC_ENCRYPTION_KEY_CORRUPTED",
		);
		assert.deepEqual(fs.readFileSync(vaultPath), beforeBytes, "Corrupted vault must NOT be silently overwritten");

		// Invalid raw recovery keys rejected
		for (const badRaw of [
			"this-is-not-hex-but-certainly-longer-than-thirty-two-bytes-123456",
			"a".repeat(63),
			"a".repeat(65),
			`g${"a".repeat(63)}`,
		]) {
			const res = vault.restoreClinicEncryptionKeyFromRecovery(badRaw, {
				userDataDir: dir,
				cryptoBackend: backend,
			});
			assert.equal(res.ok, false, `Must reject raw recovery key: ${badRaw}`);
		}
		assert.deepEqual(fs.readFileSync(vaultPath), beforeBytes);

		// Valid grouped uppercase 64-hex recovery MUST repair corrupted vault (no self-lockout!)
		const validHex = crypto.randomBytes(32).toString("hex");
		const groupedUpper = validHex.toUpperCase().replace(/(.{4})/g, "$1-").replace(/-$/, "");
		const restored = vault.restoreClinicEncryptionKeyFromRecovery(groupedUpper, {
			userDataDir: dir,
			cryptoBackend: backend,
		});
		assert.equal(restored.ok, true);
		const reloaded = vault.loadOrCreateDesktopSecrets({ userDataDir: dir, cryptoBackend: backend });
		assert.equal(reloaded.secrets.clinicEncryptionKey, validHex);

		// Non-encryption key repair still works when clinicEncryptionKey is healthy
		const missingNonBackup = {
			...brokenRecord,
			secrets: { ...goodSecrets, webhookSecret: "tiny" },
		};
		sealCustomVaultRecord(vaultPath, missingNonBackup, backend);
		const repaired = vault.loadOrCreateDesktopSecrets({ userDataDir: dir, cryptoBackend: backend });
		assert.equal(repaired.secrets.clinicEncryptionKey, goodSecrets.clinicEncryptionKey);
		assert.ok(repaired.secrets.webhookSecret.length >= 16);
	});

	it("6. ROT-AUDIT47-09: Win32DesktopWorker script parses cleanly, rejects bad ROI bounds and ReparsePoint outputs", async () => {
		if (process.platform === "win32") {
			// Real PowerShell AST syntax validation of WIN32_WORKER_SCRIPT (catches any script typo live)
			const scriptDir = makeTempDir("dente-b575-ps-");
			const scriptPath = path.join(scriptDir, "worker.ps1");
			fs.writeFileSync(scriptPath, `\uFEFF${WIN32_WORKER_SCRIPT}`, "utf8");
			const parseErrCount = execFileSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					`$errs=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${scriptPath.replace(/'/g, "''")}', [ref]$null, [ref]$errs); Write-Output $errs.Count`,
				],
				{ encoding: "utf8", windowsHide: true, timeout: 10_000 },
			).trim();
			assert.equal(parseErrCount, "0", "WIN32_WORKER_SCRIPT must parse with 0 PowerShell syntax errors");

			const worker = new Win32DesktopWorker({ platform: "win32", requestTimeoutMs: 15_000 });
			closers.push(() => worker.dispose());

			for (const badRoi of [
				{ x: -1, y: 0, width: 10, height: 10 },
				{ x: 0, y: 0, width: 0, height: 10 },
				{ x: 0, y: 0, width: 999999, height: 10 },
				{ x: 2147483640, y: 0, width: 100, height: 10 },
			]) {
				const res = await worker.call("screen.capture", {
					screenIndex: 0,
					roi: badRoi,
					outputPath: path.join(scriptDir, "should-not-exist.png"),
				});
				assert.equal(res.ok, false, `Must reject invalid ROI: ${JSON.stringify(badRoi)}`);
				assert.match(String(res.error || ""), /INVALID_ROI/);
			}

			// Symlink/ReparsePoint target check (skipped only if Windows denies symlink creation without privilege)
			const realTarget = path.join(scriptDir, "real-target.png");
			const linkPath = path.join(scriptDir, "link-target.png");
			fs.writeFileSync(realTarget, "PROTECTED", "utf8");
			let linkCreated = false;
			try {
				fs.symlinkSync(realTarget, linkPath, "file");
				linkCreated = true;
			} catch (symErr) {
				assert.ok(symErr.code === "EPERM" || symErr.code === "EACCES");
			}
			if (linkCreated) {
				const symRes = await worker.call("screen.capture", {
					screenIndex: 0,
					roi: { x: 0, y: 0, width: 1, height: 1 },
					outputPath: linkPath,
				});
				assert.equal(symRes.ok, false);
				assert.match(String(symRes.error || ""), /SYMLINK_FORBIDDEN/);
				assert.equal(fs.readFileSync(realTarget, "utf8"), "PROTECTED");
			}
		} else {
			assert.ok(WIN32_WORKER_SCRIPT.includes("INVALID_ROI"));
			assert.ok(WIN32_WORKER_SCRIPT.includes("ReparsePoint"));
			assert.ok(WIN32_WORKER_SCRIPT.includes("SEND_INPUT_BLOCKED: mouse down rejected"));
		}
	});

	it("7. ROT-AUDIT47-11: loopbackHttpServer supports [::1], destroys aborted proxyReq, rejects symlinks via lstat; writePidFile is atomic", async () => {
		assert.equal(loopback.isAllowedLoopbackHostHeader("[::1]"), true);
		assert.equal(loopback.isAllowedLoopbackHostHeader("[::1]:4199"), true);
		assert.equal(loopback.isAllowedLoopbackHostHeader("[::1]:0"), false);
		assert.equal(loopback.isAllowedLoopbackHostHeader("[::1]:70000"), false);
		assert.equal(loopback.isAllowedLoopbackHostHeader("[::2]:4199"), false);

		// Upstream SSE abort test
		let upstreamClosed = false;
		let upstreamStartedResolve;
		const upstreamStarted = new Promise((r) => {
			upstreamStartedResolve = r;
		});
		const upstream = http.createServer((req, res) => {
			if (req.url === "/api/events/stream") {
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.write("data: hello\n\n");
				upstreamStartedResolve();
				req.on("close", () => {
					upstreamClosed = true;
				});
				return;
			}
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		});
		await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
		closers.push(() => new Promise((r) => upstream.close(r)));

		const distDir = makeTempDir("dente-b575-dist-");
		fs.writeFileSync(path.join(distDir, "index.html"), "<!doctype html><title>ok</title>", "utf8");
		const outsideSecret = path.join(makeTempDir("dente-b575-outside-"), "secret.txt");
		fs.writeFileSync(outsideSecret, "TOP_SECRET", "utf8");
		const symPath = path.join(distDir, "leak.txt");
		let symlinkCreated = false;
		try {
			fs.symlinkSync(outsideSecret, symPath, "file");
			symlinkCreated = true;
		} catch (symErr) {
			assert.ok(symErr.code === "EPERM" || symErr.code === "EACCES");
		}

		const proxy = loopback.createLoopbackServer({
			webDistDir: distDir,
			getApiBaseUrl: () => `http://127.0.0.1:${upstream.address().port}`,
		});
		await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
		closers.push(() => new Promise((r) => proxy.close(r)));
		const proxyPort = proxy.address().port;

		// Accept IPv6 loopback Host header via raw http.request
		const ipv6Status = await new Promise((resolve, reject) => {
			const r = http.request(
				{
					host: "127.0.0.1",
					port: proxyPort,
					path: "/api/ping",
					headers: { Host: `[::1]:${proxyPort}` },
				},
				(res) => {
					res.resume();
					res.on("end", () => resolve(res.statusCode));
				},
			);
			r.on("error", reject);
			r.end();
		});
		assert.equal(ipv6Status, 200);

		// Symlink static file blocked with 403 via lstat
		if (symlinkCreated) {
			const symRes = await fetch(`http://127.0.0.1:${proxyPort}/leak.txt`);
			assert.equal(symRes.status, 403);
		}

		// Aborted SSE client tears down upstream socket promptly
		const req = http.request({
			host: "127.0.0.1",
			port: proxyPort,
			path: "/api/events/stream",
			headers: { Accept: "text/event-stream" },
		});
		req.on("error", () => {});
		req.end();
		await upstreamStarted;
		req.destroy();
		const deadline = Date.now() + 1500;
		while (!upstreamClosed && Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 20));
		}
		assert.equal(upstreamClosed, true, "Client abort must destroy upstream proxyReq");

		// Atomic writePidFile leaves no .tmp-* and preserves previous content on fsync failure
		const pidDir = makeTempDir("dente-b575-pids-");
		const guard = new ProcessJobObjectGuard({ pidDir, enableWin32JobObject: false });
		const firstPath = guard.writePidFile("api", 4242, { startTimeMs: 1000, commandName: "node.exe" });
		assert.ok(firstPath && fs.existsSync(firstPath));
		const origContent = fs.readFileSync(firstPath, "utf8");
		const origFsync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_PID_FSYNC_FAIL");
		};
		try {
			const failed = guard.writePidFile("api", 4242, { startTimeMs: 9999, commandName: "evil.exe" });
			assert.equal(failed, null);
		} finally {
			fs.fsyncSync = origFsync;
		}
		assert.equal(fs.readFileSync(firstPath, "utf8"), origContent);
		assert.deepEqual(fs.readdirSync(pidDir), ["api-4242.pid"]);

		// Real Windows Job Object sidecar attaches stdin error handler (no EPIPE crash on sidecar death)
		if (process.platform === "win32") {
			const jobGuard = new ProcessJobObjectGuard({ enableWin32JobObject: true });
			closers.push(async () => jobGuard.disposeJobSidecar());
			const sidecarOk = await jobGuard.ensureWin32JobSidecar();
			assert.equal(sidecarOk, true, "Win32 Job Object sidecar must start cleanly");
			assert.ok(jobGuard.jobSidecar?.stdin?.listenerCount("error") >= 1, "sidecar.stdin must have an error listener");
			jobGuard.disposeJobSidecar();
		}

		// Verify live PowerShell UTF-8 Cyrillic decoding via real PS_UTF8_PREFIX semantics
		if (process.platform === "win32") {
			const psOut = execFileSync(
				"powershell.exe",
				[
					"-NoProfile",
					"-NonInteractive",
					"-Command",
					"[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding; Write-Output 'Принтер Ресепшен Тест (COM7)'",
				],
				{ encoding: "utf8", windowsHide: true, timeout: 8000 },
			).trim();
			assert.equal(psOut, "Принтер Ресепшен Тест (COM7)");
		}

		// Missing vault key fails closed on both load and restore without creating plaintext files
		const noDpapiDir = makeTempDir("dente-b575-nodpapi-");
		assert.throws(
			() => vault.loadOrCreateDesktopSecrets({ userDataDir: noDpapiDir, safeStorage: null }),
			/DPAPI|safeStorage/i,
		);
		assert.equal(fs.existsSync(path.join(noDpapiDir, vault.VAULT_FILE_NAME)), false);
		assert.equal(
			vault.restoreClinicEncryptionKeyFromRecovery(crypto.randomBytes(32).toString("hex"), {
				userDataDir: noDpapiDir,
				safeStorage: null,
			}).ok,
			false,
		);
		assert.equal(fs.existsSync(path.join(noDpapiDir, vault.VAULT_FILE_NAME)), false);
	});
});
