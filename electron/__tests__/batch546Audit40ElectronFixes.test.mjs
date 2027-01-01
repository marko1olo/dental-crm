import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import Module from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import ctViewer from "../src/ctViewerBridge.cjs";
import hwAgent from "../src/denteHwAgentServer.cjs";
import lanTls from "../src/lanTlsAndDiscovery.cjs";
import { createOsControlBridge, defaultOsControlBridge } from "../src/osControlBridge.cjs";
import { encodeCp866Buffer } from "../src/posTerminalBridge.cjs";
import printerBridge from "../src/printerAndSerialBridge.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";

const tempDirs = [];
const servers = [];

function makeTempDir(prefix = "dente-b546-") {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeHeaders(map) {
	return {
		get(key) {
			return map[String(key).toLowerCase()] ?? null;
		},
	};
}

function makeMinimalZip(entries) {
	// Pure Node store-only ZIP builder (method 0, CRC32) for testing yauzl extraction paths.
	const crcTable = new Uint32Array(256);
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crcTable[n] = c >>> 0;
	}
	const crc32 = (buf) => {
		let c = 0xffffffff;
		for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const locals = [];
	const centrals = [];
	let offset = 0;
	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
		const crc = crc32(dataBuf);
		const local = Buffer.alloc(30 + nameBuf.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(dataBuf.length, 18);
		local.writeUInt32LE(dataBuf.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		nameBuf.copy(local, 30);
		locals.push(local, dataBuf);

		const central = Buffer.alloc(46 + nameBuf.length);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(dataBuf.length, 20);
		central.writeUInt32LE(dataBuf.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt32LE(offset, 42);
		nameBuf.copy(central, 46);
		centrals.push(central);
		offset += local.length + dataBuf.length;
	}
	const centralBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, centralBuf, eocd]);
}

afterEach(async () => {
	while (servers.length > 0) {
		const srv = servers.pop();
		await new Promise((resolve) => srv.close(() => resolve()));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch546 Audit40-RO Electron hardening", () => {
	it("1. lanTlsAndDiscovery: SID ACL for Cyrillic users, UTCTime/GeneralizedTime, IPv6 SAN, mandatory TLS pin", () => {
		const calls = [];
		const aclRes = lanTls.restrictWindowsPrivateKeyAcl("C:\\Users\\Врач\\lan-tls\\ca-key.pem", {
			platform: "win32",
			execFileSyncFn: (exe, args) => {
				calls.push({ exe, args });
				if (exe === "whoami.exe") return '"CLINIC\\Администратор","S-1-5-21-1111111111-2222222222-3333333333-1001"\r\n';
				return "";
			},
		});
		assert.equal(aclRes.applied, true);
		assert.equal(calls.length, 2);
		assert.equal(calls[1].exe, "icacls.exe");
		assert.ok(calls[1].args.includes("*S-1-5-21-1111111111-2222222222-3333333333-1001:(F)"));

		const unresolved = lanTls.restrictWindowsPrivateKeyAcl("C:\\Users\\Врач\\ca-key.pem", {
			platform: "win32",
			execFileSyncFn: () => "NO_SID_HERE",
		});
		assert.equal(unresolved.applied, false);
		assert.equal(unresolved.reason, "sid_unresolved");

		// UTCTime (0x17) <= 2049, GeneralizedTime (0x18) >= 2050
		const t2049 = lanTls.derAsn1Time(new Date("2049-12-31T23:59:59Z"));
		assert.equal(t2049[0], 0x17);
		assert.equal(t2049.subarray(2).toString("ascii"), "491231235959Z");

		const t2050 = lanTls.derAsn1Time(new Date("2050-01-01T00:00:00Z"));
		assert.equal(t2050[0], 0x18);
		assert.equal(t2050.subarray(2).toString("ascii"), "20500101000000Z");

		// IPv6 SAN bytes + full X509 verification
		const v6Loop = lanTls.parseIpv6ToBytes("::1");
		assert.equal(v6Loop.length, 16);
		assert.equal(v6Loop[15], 1);
		const v6Mapped = lanTls.parseIpv6ToBytes("::ffff:192.168.1.50");
		assert.deepEqual([...v6Mapped.subarray(12)], [192, 168, 1, 50]);
		assert.equal(lanTls.parseIpv6ToBytes("2001:::1"), null);

		const ca = lanTls.generateLocalClinicCa("Batch546 Root CA");
		const leaf = lanTls.issueLanLeafCertificate({
			...ca,
			clinicHex: "b546",
			lanIps: ["192.168.1.25", "::1", "2001:db8::42"],
		});
		assert.equal(
			lanTls.verifyCertificateAgainstTrustedCa({
				leafCertPem: leaf.certPem,
				trustedCaCertPem: ca.caCertPem,
				hostname: "[::1]",
			}).trusted,
			true,
		);
		assert.equal(
			lanTls.verifyCertificateAgainstTrustedCa({
				leafCertPem: leaf.certPem,
				trustedCaCertPem: ca.caCertPem,
				hostname: "2001:db8::42",
			}).trusted,
			true,
		);

		const tlsDir = makeTempDir("dente-b546-tls-");
		const ens = lanTls.ensureClinicLanTlsFiles({
			userDataDir: tlsDir,
			clinicHex: "b546",
			lanIps: ["192.168.1.25", "fe80::1"],
		});
		assert.ok(ens.ipAddresses.includes("fe80::1"));

		// Mandatory pin (fail-closed without 64-hex expectedFingerprintSha256)
		assert.equal(lanTls.saveTrustedLanCaCert({ userDataDir: tlsDir, caCertPem: ca.caCertPem }).code, "CA_FINGERPRINT_REQUIRED");
		assert.equal(
			lanTls.saveTrustedLanCaCert({ userDataDir: tlsDir, caCertPem: ca.caCertPem, expectedFingerprintSha256: "short" }).code,
			"CA_FINGERPRINT_REQUIRED",
		);
		assert.equal(
			lanTls.saveTrustedLanCaCert({ userDataDir: tlsDir, caCertPem: ca.caCertPem, expectedFingerprintSha256: "0".repeat(64) }).code,
			"CA_FINGERPRINT_MISMATCH",
		);
		assert.equal(
			lanTls.saveTrustedLanCaCert({ userDataDir: tlsDir, caCertPem: ca.caCertPem, expectedFingerprintSha256: ca.caFingerprintSha256 }).ok,
			true,
		);
	});

	it("2. windowLifecycleAndUpdater: 3-field health check, null/null ETag reset, symlink refusal, and recovery containment", async () => {
		// Incomplete counters rejected
		const partialSrv = http.createServer((_req, res) => {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: true, activeFiscalSagasCount: 0 }));
		});
		servers.push(partialSrv);
		await new Promise((r) => partialSrv.listen(0, "127.0.0.1", r));
		const partialRes = await updater.fetchActiveUpdateBlockers(`http://127.0.0.1:${partialSrv.address().port}`);
		assert.equal(partialRes.available, false);
		assert.equal(partialRes.reason, "counters_incomplete");

		// All 3 counters present accepted
		const fullSrv = http.createServer((_req, res) => {
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ ok: true, activeFiscalSagasCount: 1, activeKktPrintsCount: 2, activeOfflineLeasesCount: 3 }));
		});
		servers.push(fullSrv);
		await new Promise((r) => fullSrv.listen(0, "127.0.0.1", r));
		const fullRes = await updater.fetchActiveUpdateBlockers(`http://127.0.0.1:${fullSrv.address().port}`);
		assert.equal(fullRes.available, true);
		assert.equal(fullRes.activeFiscalSagasCount, 1);
		assert.equal(fullRes.activeKktPrintsCount, 2);
		assert.equal(fullRes.activeOfflineLeasesCount, 3);

		// 206 with BOTH savedMeta=null and responseEtag=null MUST reset to byte 0
		const dir = makeTempDir("dente-b546-upd-");
		const payload = Buffer.from("DENTE-B546-FULL-ARTIFACT-CONTENT-123456");
		const expectedSha256 = crypto.createHash("sha256").update(payload).digest("hex");
		const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
		const sig = crypto.sign(null, Buffer.from(expectedSha256, "utf8"), privateKey).toString("base64");
		const destPath = path.join(dir, "DENTE-Setup.exe");
		const partPath = `${destPath}.part`;
		await fsp.writeFile(partPath, Buffer.from("STALE_BYTES"));

		let reqCount = 0;
		const noEtagRes = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/DENTE-Setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: sig,
			publicKeyPem,
			fetchImpl: async () => {
				reqCount += 1;
				if (reqCount === 1) {
					return {
						status: 206,
						headers: makeHeaders({ "content-range": `bytes 11-${payload.length - 1}/${payload.length}` }),
						body: Readable.toWeb(Readable.from([payload.subarray(11)])),
					};
				}
				return {
					status: 200,
					headers: makeHeaders({ etag: '"v9"', "content-length": String(payload.length) }),
					body: Readable.toWeb(Readable.from([payload])),
				};
			},
		});
		assert.equal(noEtagRes.ok, true);
		assert.equal(noEtagRes.resetOccurred, true);
		assert.equal(noEtagRes.resumedFromBytes, 0);
		assert.deepEqual(await fsp.readFile(destPath), payload);

		// Symlink partPath rejected via lstat (skipped only if OS denies symlink creation)
		const symDir = makeTempDir("dente-b546-updsym-");
		const outsideTarget = path.join(symDir, "outside.bin");
		await fsp.writeFile(outsideTarget, "SECRET");
		const symDest = path.join(symDir, "setup.exe");
		const symPart = `${symDest}.part`;
		let symlinkCreated = false;
		try {
			await fsp.symlink(outsideTarget, symPart);
			symlinkCreated = true;
		} catch (symErr) {
			assert.ok(symErr.code === "EPERM" || symErr.code === "EACCES");
		}
		if (symlinkCreated) {
			const symRes = await updater.downloadUpdateArtifactWithResume({
				url: "https://updates.dente.local/setup.exe",
				destPath: symDest,
				expectedSha256,
				signatureBase64: sig,
				publicKeyPem,
				fetchImpl: async () => {
					throw new Error("MUST NOT FETCH");
				},
			});
			assert.equal(symRes.ok, false);
			assert.equal(symRes.code, "SYMLINK_FORBIDDEN");
		}

		// verifyPostUpdateHealthOrRecover blocks out-of-root snapshot paths & reports manual backup fallback
		const flagPath = path.join(dir, updater.UPDATE_FLAG_FILE_NAME);
		const outsideSnap = makeTempDir("dente-b546-outside-snap-");
		await fsp.writeFile(path.join(outsideSnap, "PG_VERSION"), "18");
		await fsp.writeFile(
			flagPath,
			JSON.stringify({
				fromVersion: "0.1.0",
				targetVersion: "0.2.0",
				pgDataSnapshotDir: outsideSnap,
				pgDataDir: path.join(dir, "pgdata"),
			}),
		);
		const escapeReport = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir: dir,
			apiBaseUrl: "http://127.0.0.1:1",
			healthTimeoutMs: 0,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: false, error: "down" }),
			stopManagedServices: async () => {},
		});
		assert.equal(escapeReport.status, "recovery_failed");
		assert.equal(escapeReport.recovered, false);

		await fsp.writeFile(
			flagPath,
			JSON.stringify({
				fromVersion: "0.1.0",
				targetVersion: "0.2.0",
				pgDataSnapshotDir: null,
				backupFilePath: path.join(dir, "backup.dentalbackup"),
			}),
		);
		const manualReport = await updater.verifyPostUpdateHealthOrRecover({
			userDataDir: dir,
			apiBaseUrl: "http://127.0.0.1:1",
			healthTimeoutMs: 0,
			pollIntervalMs: 10,
			probeApiHealth: async () => ({ reachable: false, error: "down" }),
			stopManagedServices: async () => {},
		});
		assert.equal(manualReport.status, "recovery_failed");
		assert.equal(manualReport.backupFilePath, path.join(dir, "backup.dentalbackup"));
	});

	it("3. printerAndSerialBridge: sandboxed file:// print window with cleanup, PDF > 2MB, CP866 ESC t 17, POSIX raw error", async () => {
		const sanitized = printerBridge.sanitizePrintHtml('<script>alert(1)</script><div onclick="evil()">Чек</div><iframe src="https://evil"></iframe>');
		assert.equal(/<script/i.test(sanitized), false);
		assert.equal(/<iframe/i.test(sanitized), false);
		assert.equal(/onclick=/i.test(sanitized), false);
		assert.ok(/content-security-policy/i.test(sanitized));

		const created = [];
		const originalLoad = Module._load;
		Module._load = function patchedElectron(request, parent, isMain) {
			if (request === "electron") {
				return {
					BrowserWindow: class FakePrintWindow {
						constructor(opts) {
							this.opts = opts;
							this.loadedUrl = null;
							this.destroyed = false;
							this.events = new Map();
							this.windowOpenHandler = null;
							this.webContents = {
								on: (ev, cb) => this.events.set(ev, cb),
								setWindowOpenHandler: (fn) => { this.windowOpenHandler = fn; },
								print: (_printOpts, cb) => cb(true, ""),
							};
							created.push(this);
						}
						async loadURL(url) {
							this.loadedUrl = url;
							this.events.get("did-finish-load")?.();
						}
						destroy() {
							this.destroyed = true;
						}
					},
				};
			}
			return originalLoad.call(this, request, parent, isMain);
		};

		try {
			// > 1.6 MiB PDF uses temp file:// (never 2 MB data: URL) and removes both temp files after print
			const bigPdf = Buffer.alloc(1_600_000, 0x25);
			const res = await printerBridge.printDocumentSilent({
				pdfBase64: bigPdf.toString("base64"),
				title: "Большой акт",
				printerName: "PDF Test",
			});
			assert.equal(res.success, true);
			assert.equal(created.length, 1);
			const win = created[0];
			assert.equal(win.opts.webPreferences.sandbox, true);
			assert.ok(win.loadedUrl.startsWith("file://"));
			const htmlPath = fileURLToPath(win.loadedUrl);
			assert.equal(fs.existsSync(htmlPath), false, "temp HTML must be cleaned up after print");
			assert.equal(win.windowOpenHandler().action, "deny");
			let prevented = false;
			win.events.get("will-navigate")({ preventDefault: () => { prevented = true; } }, "https://evil.example");
			assert.equal(prevented, true);
		} finally {
			Module._load = originalLoad;
		}

		// Invalid timeoutMs & rawEscPosBase64 rejected
		assert.equal((await printerBridge.printEscPosReceipt({ timeoutMs: 0, text: "x" })).code, "INVALID_PRINT_TIMEOUT");
		assert.equal((await printerBridge.printEscPosReceipt({ timeoutMs: 99_999, text: "x" })).code, "INVALID_PRINT_TIMEOUT");
		assert.equal((await printerBridge.printEscPosReceipt({ rawEscPosBase64: "!!!bad!!!" })).code, "INVALID_RAW_BASE64");

		// CP866 + ESC t 17 sent over TCP loopback
		const receivedChunks = [];
		const tcpSrv = net.createServer((sock) => {
			sock.on("data", (chunk) => receivedChunks.push(chunk));
		});
		servers.push(tcpSrv);
		await new Promise((r) => tcpSrv.listen(0, "127.0.0.1", r));
		const tcpRes = await printerBridge.printEscPosReceipt({
			host: "127.0.0.1",
			port: tcpSrv.address().port,
			text: "Чек 150 ₽",
			cutPaper: true,
		});
		assert.equal(tcpRes.success, true);
		await new Promise((r) => setTimeout(r, 30));
		const sent = Buffer.concat(receivedChunks);
		assert.deepEqual([...sent.subarray(0, 5)], [0x1b, 0x40, 0x1b, 0x74, 0x11]);
		assert.ok(sent.includes(encodeCp866Buffer("Чек 150")));

		// POSIX raw printerName + rawEscPosBase64 returns explicit error instead of blank page success
		const posixRaw = await printerBridge.printEscPosReceipt(
			{ printerName: "CUPS-Receipt", rawEscPosBase64: Buffer.from([0x1b, 0x40]).toString("base64") },
			{ platform: "linux" },
		);
		assert.equal(posixRaw.success, false);
		assert.equal(posixRaw.code, "RAW_SPOOLER_UNSUPPORTED_PLATFORM");
	});

	it("4. denteHwAgentServer: allowlist, rawBase64 w/o printerName 400, nested proto guard, redacted 500, PNA gating", async () => {
		const seenEscpos = [];
		const agent = await hwAgent.startDenteHwAgentServer({
			port: 0,
			pairingToken: "b546-hw-token-1234567890",
			printerBridge: {
				getSystemPrinters: async () => [],
				getWindowsSerialPorts: async () => [],
				getPosixSerialPorts: async () => [],
				printEscPosReceipt: async (params) => {
					seenEscpos.push(params);
					if (params.text === "BOOM_INTERNAL") {
						throw new Error("SECRET_INTERNAL_STACK_PATH_C:\\Users\\Admin");
					}
					return { success: true };
				},
				printRawSpoolerBytes: async () => ({ success: true }),
				printThermalLabel: async () => ({ success: true }),
			},
		});
		try {
			const headers = {
				"content-type": "application/json",
				"x-dente-agent-token": "b546-hw-token-1234567890",
				origin: "https://app.dentecrm.ru",
			};

			// PNA header absent on 401
			const unauth = await fetch(`${agent.baseUrl}/api/hw/devices`, {
				headers: { origin: "https://app.dentecrm.ru", "x-dente-agent-token": "wrong" },
			});
			assert.equal(unauth.status, 401);
			assert.equal(unauth.headers.get("access-control-allow-private-network"), null);

			// PNA header present on allowed authenticated 200
			const healthOk = await fetch(`${agent.baseUrl}/health`, {
				headers: { origin: "https://app.dentecrm.ru" },
			});
			assert.equal(healthOk.status, 200);
			assert.equal(healthOk.headers.get("access-control-allow-private-network"), "true");

			// Allowlist strips unexpected properties
			const printOk = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
				method: "POST",
				headers,
				body: JSON.stringify({ text: "Чек", evilExtra: "drop-me" }),
			});
			assert.equal(printOk.status, 200);
			assert.equal("evilExtra" in seenEscpos[0], false);

			// rawBase64 without printerName -> 400
			const rawNoPrinter = await fetch(`${agent.baseUrl}/api/hw/print-label`, {
				method: "POST",
				headers,
				body: JSON.stringify({ rawBase64: Buffer.from("ZPL").toString("base64") }),
			});
			assert.equal(rawNoPrinter.status, 400);
			assert.equal((await rawNoPrinter.json()).errorCode, "PRINTER_NAME_REQUIRED_FOR_RAW");

			// second-display rejects null and nested __proto__
			const sdNull = await fetch(`${agent.baseUrl}/api/hw/second-display`, {
				method: "POST",
				headers,
				body: "null",
			});
			assert.equal(sdNull.status, 400);

			assert.equal(
				hwAgent.validateTwainRequestBody({
					options: JSON.parse('{"nested":{"__proto__":{"p":1}}}'),
				}).ok,
				false,
			);

			// scanner/last rejects oversized barcode
			const badBarcode = await fetch(`${agent.baseUrl}/api/hw/scanner/last`, {
				method: "POST",
				headers,
				body: JSON.stringify({ barcode: "1".repeat(600) }),
			});
			assert.equal(badBarcode.status, 400);

			// Unexpected error -> 500 without leaking err.message
			const boom = await fetch(`${agent.baseUrl}/api/hw/print-escpos`, {
				method: "POST",
				headers,
				body: JSON.stringify({ text: "BOOM_INTERNAL" }),
			});
			assert.equal(boom.status, 500);
			const boomJson = await boom.json();
			assert.equal(JSON.stringify(boomJson).includes("SECRET_INTERNAL_STACK_PATH"), false);
		} finally {
			await agent.close();
		}
	});

	it("5. ctViewerBridge: wx blocks duplicates, temp PHI cleaned on viewer exit, openCbctPopoutWindow requires orgId", async () => {
		const dir = makeTempDir("dente-b546-ct-");
		const dupZipPath = path.join(dir, "dup.zip");
		await fsp.writeFile(
			dupZipPath,
			makeMinimalZip([
				{ name: "study/slice.dcm", data: "DICOM1" },
				{ name: "study/slice.dcm", data: "DICOM2" },
			]),
		);
		await assert.rejects(
			() => ctViewer.extractCtZipForExternalViewer(dupZipPath, { tempRootDir: path.join(dir, "tmp") }),
			/ZIP_DUPLICATE_ENTRY_BLOCKED/,
		);

		const cleanZipPath = path.join(dir, "ok.zip");
		await fsp.writeFile(cleanZipPath, makeMinimalZip([{ name: "study/slice.dcm", data: "DICOM_PHI" }]));
		const fakeExe = path.join(dir, "viewer.exe");
		await fsp.writeFile(fakeExe, "MZ");
		const fakeChild = new EventEmitter();
		fakeChild.pid = 999999;
		fakeChild.unref = () => {};

		const launchRes = await ctViewer.launchExternalCtViewer(
			{
				viewerId: "test-viewer",
				exePath: fakeExe,
				studyPath: cleanZipPath,
				tempRootDir: path.join(dir, "ct-temp"),
				spawnFn: () => fakeChild,
			},
			{
				knownCandidates: [{ id: "test-viewer", name: "Test Viewer", vendor: "test", paths: [fakeExe] }],
				tempCleanupGraceMs: 0,
			},
		);
		assert.equal(launchRes.success, true);
		assert.ok(launchRes.extractedTempRoot);
		assert.equal(fs.existsSync(launchRes.extractedTempRoot), true);
		fakeChild.emit("exit", 0);
		await new Promise((r) => setTimeout(r, 40));
		assert.equal(fs.existsSync(launchRes.extractedTempRoot), false, "PHI temp folder must be deleted on viewer exit");

		const noOrg = await ctViewer.openCbctPopoutWindow({ studyId: "study-1" });
		assert.equal(noOrg.success, false);
		assert.equal(noOrg.code, "ORGANIZATION_ID_REQUIRED");
	});

	it("6. osControlBridge: fail-closed close, coordinate/scroll validation, POSIX serial ports, lazy default dispose", async () => {
		const bridge = createOsControlBridge({
			platform: "linux",
			worker: {
				call: async (op) => {
					if (op === "windows.list") return { ok: true, data: { windows: [{ hwnd: 101, pid: 55555 }] } };
					if (op === "windows.close") throw new Error("MUST NOT CLOSE WHEN INSPECT FAILS");
					return { ok: true, data: {} };
				},
				dispose: async () => {},
			},
			execFileAsyncFn: async (cmd) => {
				if (cmd === "ps") throw new Error("ps unavailable");
				return { stdout: "" };
			},
		});

		const closeFail = await bridge.performWindowAction("close", { hwnd: 101 });
		assert.equal(closeFail.ok, false);
		assert.equal(closeFail.code, "WINDOW_PID_CHECK_FAILED");

		assert.equal((await bridge.performInputAction("mouse_move", { x: Number.NaN, y: 10 })).code, "INVALID_COORDINATES");
		assert.equal((await bridge.performInputAction("mouse_move", { x: 99_999, y: 10 })).code, "INVALID_COORDINATES");
		assert.equal((await bridge.performInputAction("mouse_drag", { fromX: 0, fromY: 0, toX: Number.POSITIVE_INFINITY, toY: 10 })).code, "INVALID_COORDINATES");
		assert.equal((await bridge.performInputAction("scroll", { deltaY: 99_999 })).code, "INVALID_SCROLL_DELTA");
		assert.equal((await bridge.performInputAction("mouse_click", { button: "side" })).code, "INVALID_MOUSE_BUTTON");

		// POSIX serial ports used outside win32
		const status = await bridge.getSystemStatus();
		assert.equal(status.ok, true);
		assert.equal(status.platform, "linux");
		assert.ok(Array.isArray(status.serialPorts));

		// Lazy default singleton dispose does not fail when never used
		await defaultOsControlBridge.dispose();
	});
});
