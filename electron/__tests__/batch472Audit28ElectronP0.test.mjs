import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";

import { executeArcus2Command } from "../src/arcus2TerminalBridge.cjs";
import { openCbctPopoutWindow } from "../src/ctViewerBridge.cjs";
import { registerIpcHandlers } from "../src/ipcHandlers.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import { IPC_VALIDATION_ERROR_CODE } from "../src/ipcValidation.cjs";
import kktParsers from "../src/kktResponseParsers.cjs";
import lanTls from "../src/lanTlsAndDiscovery.cjs";
import posBridge from "../src/posTerminalBridge.cjs";
import twainBridge from "../src/twainWiaScannerBridge.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";

const tempDirs = [];
const activeServers = [];

function makeTempDir(prefix = "dente-b472-") {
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

function buildShtrihCloseFrame({ errorCode = 0, operator = 30, fd = 123, fp = 456789, shiftNum = 7, corruptCrc = false } = {}) {
	const body = Buffer.alloc(10, 0);
	body.writeUInt32LE(fd, 0);
	body.writeUInt32LE(fp, 4);
	body.writeUInt16LE(shiftNum, 8);
	const len = 3 + body.length; // cmd + err + op + body
	const frameNoCrc = Buffer.concat([Buffer.from([0x02, len, 0x85, errorCode, operator]), body]);
	let crc = kktParsers.computeXorChecksum(frameNoCrc, 1, frameNoCrc.length);
	if (corruptCrc) crc ^= 0xff;
	return Buffer.concat([frameNoCrc, Buffer.from([crc])]);
}

function setupIpcHarness(userDataDir) {
	const mainFrame = { url: "http://127.0.0.1:4199/" };
	const win = { isDestroyed: () => false, webContents: { mainFrame } };
	const validEvent = { sender: win.webContents, senderFrame: mainFrame };
	const registered = new Map();
	registerIpcHandlers({
		ipcMain: { handle: (ch, fn) => registered.set(ch, fn) },
		getMainWindow: () => win,
		getAllowedOrigins: () => ["http://127.0.0.1:4199"],
		getUserDataDir: () => userDataDir,
	});
	return { registered, validEvent };
}

afterEach(async () => {
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(() => resolve()));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch472 Audit28-RO Electron P0 fixes", () => {
	it("1. POS SSRF & executable allowlist block public/metadata hosts, credentials, untrusted exes, and protected dirs", async () => {
		const userDataDir = makeTempDir("dente-b472-pos-");
		const protectedDirs = [path.join(userDataDir, "pgdata"), path.join(userDataDir, "vault")];
		fs.mkdirSync(protectedDirs[0], { recursive: true });

		for (const badHost of ["8.8.8.8", "169.254.169.254", "metadata.google.internal", "evil.example"]) {
			const res = await posBridge.executeInpasDcServiceCommand(
				{ operation: "sale", amountKopecks: 10000 },
				{ host: badHost, port: 27015 },
			);
			assert.equal(res.approved, false);
			assert.equal(res.hostCode, "POS_HOST_FORBIDDEN", `Inpas must reject ${badHost}`);
		}

		for (const badUrl of [
			"http://169.254.169.254/latest/meta-data/",
			"http://8.8.8.8:8080/pay",
			"http://evil.example/pay",
		]) {
			const res = await posBridge.executeTbankSmartPosCommand(
				{ operation: "sale", amountKopecks: 10000 },
				{ allowCustomGateway: true, customEndpointUrl: badUrl },
			);
			assert.equal(res.approved, false);
			assert.equal(res.hostCode, "POS_HOST_FORBIDDEN", `Tbank gateway must reject ${badUrl}`);
		}

		const credRes = await posBridge.executeTbankSmartPosCommand(
			{ operation: "sale", amountKopecks: 10000 },
			{ allowCustomGateway: true, customEndpointUrl: "http://user:pass@127.0.0.1:8080/pay" },
		);
		assert.equal(credRes.approved, false);
		assert.equal(credRes.hostCode, "POS_DRIVER_NOT_SUPPORTED");

		const badExeCandidates = [
			"C:\\Windows\\System32\\cmd.exe",
			path.join(userDataDir, "evil.exe"),
			path.join(protectedDirs[0], "sb_pilot.exe"),
			"\\\\evil-share\\bin\\sb_pilot.exe",
			`${userDataDir}${path.sep}..${path.sep}sb_pilot.exe`,
		];
		for (const badExe of badExeCandidates) {
			const sberRes = await posBridge.executeSbPilotCommand(
				{ operation: "sale", amountKopecks: 10000 },
				{ sbPilotPath: badExe, workDir: userDataDir },
				{ protectedDirs, existsSyncFn: () => true, execFileAsyncFn: async () => { throw new Error("MUST NOT SPAWN"); } },
			);
			assert.equal(sberRes.approved, false);
			assert.equal(sberRes.hostCode, "UNTRUSTED_EXECUTABLE_PATH", `sb_pilot must reject ${badExe}`);

			const probeRes = await posBridge.probePosTerminalAvailability(
				{ driver: "sb_pilot", sbPilotPath: badExe },
				{ protectedDirs, existsSyncFn: () => true },
			);
			assert.equal(probeRes.ok, false);
			assert.equal(probeRes.hostCode, "UNTRUSTED_EXECUTABLE_PATH");

			const arcusRes = await executeArcus2Command(
				{ operation: "sale", amountKopecks: 10000 },
				{ arcus2ExePath: badExe, workDir: userDataDir },
				{ protectedDirs, existsSyncFn: () => true, execFileAsyncFn: async () => { throw new Error("MUST NOT SPAWN"); } },
			);
			assert.equal(arcusRes.approved, false);
			assert.equal(arcusRes.hostCode, "UNTRUSTED_EXECUTABLE_PATH", `arcus2 must reject ${badExe}`);
		}

		// IPC schema & handler defense-in-depth
		const { registered, validEvent } = setupIpcHarness(userDataDir);
		await assert.rejects(
			() =>
				registered.get("dente:execute-pos-terminal")(validEvent, {
					command: { operation: "sale", amountKopecks: 10000 },
					config: { driver: "inpas_dcservice", host: "8.8.8.8" },
				}),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
		);
		await assert.rejects(
			() =>
				registered.get("dente:execute-pos-terminal")(validEvent, {
					command: { operation: "sale", amountKopecks: 10000 },
					config: {
						driver: "tbank_smartpos",
						allowCustomGateway: true,
						customEndpointUrl: "http://169.254.169.254/latest/meta-data",
					},
				}),
			(err) => err?.code === IPC_VALIDATION_ERROR_CODE,
		);
		const ipcExeBlocked = await registered.get("dente:execute-pos-terminal")(validEvent, {
			command: { operation: "sale", amountKopecks: 10000 },
			config: { driver: "sb_pilot", sbPilotPath: path.join(protectedDirs[0], "sb_pilot.exe") },
		});
		assert.equal(ipcExeBlocked.approved, false);
		assert.equal(ipcExeBlocked.hostCode, "UNTRUSTED_EXECUTABLE_PATH");
	});

	it("2. sb_pilot & arcus2 return ambiguous POS_TIMEOUT on exec timeout without result file, preserving real approval if file exists", async () => {
		const workDir = makeTempDir("dente-b472-timeout-");
		const sberExe = path.join(workDir, "sb_pilot.exe");
		const arcusExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(sberExe, "MZ");
		fs.writeFileSync(arcusExe, "MZ");

		const sberTimeout = await posBridge.executeSbPilotCommand(
			{ sagaId: "s-to", operation: "sale", amountKopecks: 50000, timeoutMs: 1000 },
			{ sbPilotPath: sberExe, workDir },
			{
				execFileAsyncFn: async () => {
					const err = new Error("Command timed out");
					err.killed = true;
					err.signal = "SIGTERM";
					throw err;
				},
			},
		);
		assert.equal(sberTimeout.approved, false);
		assert.equal(sberTimeout.hostCode, "POS_TIMEOUT");
		assert.equal(sberTimeout.ambiguous, true);
		assert.equal(sberTimeout.requiresReconciliation, true);

		// Real `e` file written right before kill must still be parsed honestly
		const sberLateResult = await posBridge.executeSbPilotCommand(
			{ sagaId: "s-late", operation: "sale", amountKopecks: 50000, timeoutMs: 1000 },
			{ sbPilotPath: sberExe, workDir },
			{
				execFileAsyncFn: async () => {
					fs.writeFileSync(path.join(workDir, "e"), posBridge.encodeCp866Buffer("0,Успешно"));
					const err = new Error("Command timed out");
					err.killed = true;
					throw err;
				},
			},
		);
		assert.equal(sberLateResult.approved, true);

		const arcusTimeout = await executeArcus2Command(
			{ sagaId: "a-to", operation: "sale", amountKopecks: 50000, timeoutMs: 1000 },
			{ arcus2ExePath: arcusExe, workDir },
			{
				execFileAsyncFn: async () => {
					const err = new Error("Command timed out");
					err.code = "ETIMEDOUT";
					throw err;
				},
			},
		);
		assert.equal(arcusTimeout.approved, false);
		assert.equal(arcusTimeout.hostCode, "POS_TIMEOUT");
		assert.equal(arcusTimeout.ambiguous, true);
		assert.equal(arcusTimeout.requiresReconciliation, true);
	});

	it("3. INPAS DualConnector XML rejects hostCode '1'/'01' and decodes XML entities safely in single pass", () => {
		const codeOne = posBridge.parseInpasDcServiceXml('<response><field id="39">1</field><field id="19">Свяжитесь с банком</field></response>');
		assert.equal(codeOne.approved, false);
		assert.equal(codeOne.hostCode, "1");

		const codeZeroOne = posBridge.parseInpasDcServiceXml('<response><field id="39">01</field></response>');
		assert.equal(codeZeroOne.approved, false);

		const approvedDecoded = posBridge.parseInpasDcServiceXml(
			'<response><field id="39">00</field><field id="14">998877665544</field><field id="19">Оплата &amp; чек &quot;Денте&quot; &lt;OK&gt; &apos;1&apos; &#x2116;5 &amp;lt;literal&amp;gt;</field></response>',
		);
		assert.equal(approvedDecoded.approved, true);
		assert.equal(approvedDecoded.hostCode, "00");
		assert.equal(approvedDecoded.humanMessage, 'Оплата & чек "Денте" <OK> \'1\' №5 &lt;literal&gt;');
	});

	it("4. kktResponseParsers rejects bare 0x06 ACK, empty/foreign JSON {}, bad STX/LEN/CRC, and accepts valid SHTRIH-M frame", () => {
		// Status frame rejects empty/foreign JSON
		for (const badJson of ["{}", '{"foo":"bar"}', '{"errorCode":0}', '{"results":[]}']) {
			const res = kktParsers.parseKktStatusFrame("atol", Buffer.from(badJson, "utf8"), 10);
			assert.equal(res.online, false, `Status must reject ${badJson}`);
			assert.equal(res.status, "protocol_error");
			assert.equal(res.protocolError, true);
		}

		// Receipt response rejects bare 0x06 ACK and 0x15 NAK
		const ackRes = kktParsers.parseKktTcpResponse("atol", Buffer.from([0x06]), {});
		assert.equal(ackRes.success, false);
		assert.equal(ackRes.status, "protocol_error");
		assert.equal(ackRes.errorCode, "KKT_ACK_WITHOUT_FISCAL_DATA");

		const nakRes = kktParsers.parseKktTcpResponse("shtrih", Buffer.from([0x15]), {});
		assert.equal(nakRes.success, false);
		assert.equal(nakRes.status, "protocol_error");
		assert.equal(nakRes.errorCode, "KKT_NAK_REJECTED");

		// Receipt response rejects empty/foreign JSON without FD/FP/FN
		for (const badJson of ["{}", '{"ok":true}', '{"results":[]}', '{"results":[{"errorCode":0}]}']) {
			const res = kktParsers.parseKktTcpResponse("atol", Buffer.from(badJson, "utf8"), {});
			assert.equal(res.success, false, `Receipt must reject ${badJson}`);
			assert.equal(res.status, "protocol_error");
			assert.equal(res.errorCode, "KKT_INVALID_FISCAL_RESPONSE");
		}

		// Binary branch: missing STX, truncated LEN+3, bad XOR CRC, unsupported protocol, short body
		const badStx = Buffer.from([0x03, 0x0d, 0x85, 0x00, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
		assert.equal(kktParsers.parseKktTcpResponse("shtrih", badStx, {}).status, "protocol_error");

		const validFrame = buildShtrihCloseFrame({ fd: 321, fp: 654321, shiftNum: 11 });
		const truncated = validFrame.subarray(0, validFrame.length - 2);
		assert.equal(kktParsers.parseKktTcpResponse("shtrih", truncated, {}).status, "protocol_error");

		const badCrc = buildShtrihCloseFrame({ fd: 321, fp: 654321, shiftNum: 11, corruptCrc: true });
		const crcRes = kktParsers.parseKktTcpResponse("shtrih", badCrc, {});
		assert.equal(crcRes.success, false);
		assert.equal(crcRes.status, "protocol_error");
		assert.equal(crcRes.errorCode, "KKT_CRC_MISMATCH");

		assert.equal(
			kktParsers.parseKktTcpResponse("atol", validFrame, {}).errorCode,
			"KKT_UNSUPPORTED_BINARY_LAYOUT",
		);

		const shortOkFrameHeader = Buffer.from([0x02, 0x03, 0x85, 0x00, 30]);
		const shortOkFrame = Buffer.concat([
			shortOkFrameHeader,
			Buffer.from([kktParsers.computeXorChecksum(shortOkFrameHeader, 1, shortOkFrameHeader.length)]),
		]);
		assert.equal(
			kktParsers.parseKktTcpResponse("shtrih", shortOkFrame, {}).errorCode,
			"KKT_INCOMPLETE_FISCAL_FRAME",
		);

		// Valid frame (even with trailing garbage bytes) parses FD/FP/shiftNum strictly inside LEN+3
		const withGarbage = Buffer.concat([validFrame, Buffer.from([0xff, 0xff, 0xff, 0xff])]);
		const okRes = kktParsers.parseKktTcpResponse("shtrih", withGarbage, {});
		assert.equal(okRes.success, true);
		assert.equal(okRes.status, "printed");
		assert.equal(okRes.fiscalDocNum, "321");
		assert.equal(okRes.fiscalSign, "654321");
		assert.equal(okRes.shiftNum, 11);
	});

	it("5. lanTlsAndDiscovery validates strict IPv4 lanIps, checks CA validity dates, parses first PEM block, and supports IPv6 host check", () => {
		const userDataDir = makeTempDir("dente-b472-tls-");
		const ca = lanTls.generateLocalClinicCa("Test Clinic Root CA");
		const ca2 = lanTls.generateLocalClinicCa("Second Cert In Chain");

		for (const badIp of ["999.1.1.1", "192.168.1.300", "1.2.3", "01.2.3.4", "evil.host"]) {
			assert.throws(
				() => lanTls.issueLanLeafCertificate({ ...ca, clinicHex: "abc123", lanIps: [badIp] }),
				/INVALID_SAN_IPV4/,
				`issueLanLeafCertificate must reject ${badIp}`,
			);
			assert.throws(
				() => lanTls.ensureClinicLanTlsFiles({ userDataDir, clinicHex: "abc123", lanIps: [badIp] }),
				/INVALID_SAN_IPV4/,
				`ensureClinicLanTlsFiles must reject ${badIp}`,
			);
			assert.throws(() => ipcSchemas["dente:ensure-lan-tls"].parse({ lanIps: [badIp] }));
		}

		// Expired and not-yet-valid CA rejected on save & skipped on load
		const pastMs = Date.parse("2000-01-01T00:00:00Z");
		const futureMs = Date.parse("2099-01-01T00:00:00Z");
		assert.equal(lanTls.saveTrustedLanCaCert({ userDataDir, caCertPem: ca.caCertPem, nowMs: futureMs }).code, "CA_CERTIFICATE_EXPIRED");
		assert.equal(lanTls.saveTrustedLanCaCert({ userDataDir, caCertPem: ca.caCertPem, nowMs: pastMs }).code, "CA_CERTIFICATE_EXPIRED");
		assert.equal(lanTls.saveTrustedLanCaCert({ userDataDir, caCertPem: ca.caCertPem }).code, "CA_FINGERPRINT_REQUIRED");

		const saved = lanTls.saveTrustedLanCaCert({
			userDataDir,
			caCertPem: ca.caCertPem,
			expectedFingerprintSha256: ca.caFingerprintSha256,
		});
		assert.equal(saved.ok, true);
		assert.equal(lanTls.loadTrustedLanCaCert(userDataDir, { nowMs: futureMs }), null);
		assert.equal(lanTls.loadTrustedLanCaCert(userDataDir, { nowMs: pastMs }), null);
		assert.equal(lanTls.loadTrustedLanCaCert(userDataDir)?.caFingerprintSha256, ca.caFingerprintSha256);

		// parseCertificateDerFromPem takes ONLY first PEM block
		const chainPem = `${ca.caCertPem}\n${ca2.caCertPem}`;
		const firstDer = lanTls.parseCertificateDerFromPem(chainPem);
		const expectedFirstDer = new crypto.X509Certificate(ca.caCertPem).raw;
		assert.deepEqual(firstDer, expectedFirstDer);

		// verifyCertificateAgainstTrustedCa handles IPv6 ::1 via checkIP (mismatch against IPv4-only leaf)
		const leaf = lanTls.issueLanLeafCertificate({ ...ca, clinicHex: "abc123", lanIps: ["192.168.1.50"] });
		const ipv6Check = lanTls.verifyCertificateAgainstTrustedCa({
			leafCertPem: leaf.certPem,
			trustedCaCertPem: ca.caCertPem,
			hostname: "[::1]",
		});
		assert.equal(ipv6Check.trusted, false);
		assert.equal(ipv6Check.reason, "hostname_or_ip_san_mismatch");
	});

	it("6. windowLifecycleAndUpdater runs real safety gate, keeps flag on failed rollback, and enforces ETag + maxDownloadBytes", async () => {
		const userDataDir = makeTempDir("dente-b472-upd-");
		const pgDataDir = path.join(userDataDir, "pgdata");
		fs.mkdirSync(pgDataDir, { recursive: true });
		fs.writeFileSync(path.join(pgDataDir, "PG_VERSION"), "18\n");
		fs.writeFileSync(path.join(pgDataDir, "blob.bin"), Buffer.alloc(1024 * 1024, 0x22));

		// Real statfs failure must fail closed (never MAX_SAFE_INTEGER)
		const statFail = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			targetVersion: "2.0.0",
			statfsFn: async () => {
				throw new Error("STATFS_UNAVAILABLE");
			},
			runPreUpdateBackup: async () => {
				throw new Error("Backup must not run when disk probe fails");
			},
		});
		assert.equal(statFail.success, false);
		assert.equal(statFail.errorCode, "DISK_SPACE_CHECK_FAILED");

		// Low free disk space blocks update even when caller does not pass freeDiskBytes
		const lowDisk = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			targetVersion: "2.0.0",
			statfsFn: async () => ({ bsize: 4096, bavail: 100 }), // ~400 KiB
			runPreUpdateBackup: async () => {
				throw new Error("Backup must not run on low disk");
			},
		});
		assert.equal(lowDisk.success, false);
		assert.equal(lowDisk.errorCode, "INSUFFICIENT_DISK_SPACE");

		// Active fiscal saga reported by local API blocks update
		const apiSrv = http.createServer((req, res) => {
			if (req.url === "/api/health/ready") {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ ok: true, activeFiscalSagasCount: 2, activeKktPrintsCount: 0, activeOfflineLeasesCount: 0 }));
				return;
			}
			res.writeHead(404);
			res.end();
		});
		activeServers.push(apiSrv);
		await new Promise((r) => apiSrv.listen(0, "127.0.0.1", r));
		const apiBaseUrl = `http://127.0.0.1:${apiSrv.address().port}`;

		const sagaBlocked = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			apiBaseUrl,
			targetVersion: "2.0.0",
			statfsFn: async () => ({ bsize: 4096, bavail: 5_000_000 }), // ~20 GiB
			runPreUpdateBackup: async () => {
				throw new Error("Backup must not run with active saga");
			},
		});
		assert.equal(sagaBlocked.success, false);
		assert.equal(sagaBlocked.errorCode, "ACTIVE_FISCAL_SAGA_IN_FLIGHT");

		// Strict active ops gate fails closed when telemetry counters are missing
		const strictBlocked = await updater.installDesktopUpdate({
			userDataDir,
			pgDataDir,
			targetVersion: "2.0.0",
			strictActiveOpsGate: true,
			statfsFn: async () => ({ bsize: 4096, bavail: 5_000_000 }),
			runPreUpdateBackup: async () => ({ success: true }),
		});
		assert.equal(strictBlocked.success, false);
		assert.equal(strictBlocked.errorCode, "ACTIVE_OPS_TELEMETRY_UNAVAILABLE");

		// downloadUpdateArtifactWithResume: 206 missing ETag when savedMeta.etag is set resets to byte 0
		const payloadBuf = Buffer.from("DENTE-UPDATE-PAYLOAD-ETAG-AND-CAP-CHECK");
		const expectedSha256 = crypto.createHash("sha256").update(payloadBuf).digest("hex");
		const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
		const validSig = crypto.sign(null, Buffer.from(expectedSha256, "utf8"), privateKey).toString("base64");
		const destPath = path.join(userDataDir, "setup.exe");
		const partPath = `${destPath}.part`;
		const metaPath = `${partPath}.meta.json`;
		await fsp.writeFile(partPath, Buffer.from("STALE12345"));
		await fsp.writeFile(metaPath, JSON.stringify({ etag: '"v1"', url: "https://updates.dente.local/setup.exe" }));

		let reqNum = 0;
		const missingEtagReset = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/setup.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			fetchImpl: async () => {
				reqNum += 1;
				if (reqNum === 1) {
					return {
						status: 206,
						headers: makeHeaders({ "content-range": `bytes 10-${payloadBuf.length - 1}/${payloadBuf.length}` }),
						body: Readable.toWeb(Readable.from([payloadBuf.subarray(10)])),
					};
				}
				return {
					status: 200,
					headers: makeHeaders({ etag: '"v2"', "content-length": String(payloadBuf.length) }),
					body: Readable.toWeb(Readable.from([payloadBuf])),
				};
			},
		});
		assert.equal(missingEtagReset.ok, true);
		assert.equal(missingEtagReset.resetOccurred, true);
		assert.equal(missingEtagReset.resumedFromBytes, 0);
		assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		await fsp.rm(destPath, { force: true });

		// maxDownloadBytes cap blocks oversized stream without Content-Length and deletes .part
		const tooLarge = await updater.downloadUpdateArtifactWithResume({
			url: "https://updates.dente.local/huge.exe",
			destPath,
			expectedSha256,
			signatureBase64: validSig,
			publicKeyPem,
			maxDownloadBytes: 16,
			fetchImpl: async () => ({
				status: 200,
				headers: makeHeaders({}),
				body: Readable.toWeb(Readable.from([Buffer.alloc(32, 0x41)])),
			}),
		});
		assert.equal(tooLarge.ok, false);
		assert.equal(tooLarge.code, "ARTIFACT_TOO_LARGE");
		assert.equal(fs.existsSync(partPath), false);
	});

	it("7. twainWiaScannerBridge blocks helper filePath outside tempDir, unlinks allowed path, bumps handledHashes>=2048, and rejects nonexistent watch dir", async () => {
		const workDir = makeTempDir("dente-b472-twain-");
		const tempDir = path.join(workDir, "temp");
		const secretDir = path.join(workDir, "secret");
		fs.mkdirSync(tempDir, { recursive: true });
		fs.mkdirSync(secretDir, { recursive: true });
		const secretFile = path.join(secretDir, "patient-secret.txt");
		fs.writeFileSync(secretFile, "SENSITIVE_DATA");
		const fakeHelper = path.join(workDir, "dente-twain-helper.exe");
		fs.writeFileSync(fakeHelper, "MZ");

		const escapedRes = await twainBridge.acquireViaOutOfProcessTwainHelper(
			"twain-1",
			{ twainHelperPath: fakeHelper },
			{
				tempDir,
				execFileAsyncFn: async () => ({
					stdout: JSON.stringify({ success: true, filePath: secretFile }),
				}),
			},
		);
		assert.equal(escapedRes.success, false);
		assert.equal(escapedRes.status, "invalid_temp_output");
		assert.equal(escapedRes.dataBase64, undefined);
		assert.equal(fs.existsSync(secretFile), true, "Blocked outside file must NOT be deleted or exfiltrated");

		const customInsideTemp = path.join(tempDir, "custom-capture.png");
		const insideRes = await twainBridge.acquireViaOutOfProcessTwainHelper(
			"twain-1",
			{ twainHelperPath: fakeHelper },
			{
				tempDir,
				execFileAsyncFn: async () => {
					fs.writeFileSync(customInsideTemp, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
					return { stdout: JSON.stringify({ success: true, filePath: customInsideTemp }) };
				},
			},
		);
		assert.equal(insideRes.success, true);
		assert.equal(fs.existsSync(customInsideTemp), false, "Allowed helper file inside tempDir must be unlinked in finally");

		assert.ok(twainBridge.MAX_HANDLED_FILES_PER_WATCHER >= 2048);

		const nonexistentWatchDir = path.join(workDir, "does-not-exist-yet");
		const watchRes = twainBridge.setupDicomFolderWatch(nonexistentWatchDir, "cb-test", () => null);
		assert.equal(watchRes.success, false);
		assert.equal(fs.existsSync(nonexistentWatchDir), false, "setupDicomFolderWatch must NOT auto-mkdir nonexistent directories");
	});

	it("8. ctViewerBridge openCbctPopoutWindow isolates popout windows by organizationId:studyId", async () => {
		const createdWindows = [];
		let nextId = 100;
		const originalLoad = Module._load;
		Module._load = function patchedElectron(request, parent, isMain) {
			if (request === "electron") {
				return {
					BrowserWindow: class FakeBrowserWindow {
						constructor(options) {
							this.id = nextId++;
							this.options = options;
							this.listeners = new Map();
							this.showCalls = 0;
							this.focusCalls = 0;
							this.webContents = { on: () => {}, setWindowOpenHandler: () => {} };
							createdWindows.push(this);
						}
						loadURL() {}
						on(event, cb) {
							this.listeners.set(event, cb);
						}
						isDestroyed() {
							return false;
						}
						show() {
							this.showCalls += 1;
						}
						focus() {
							this.focusCalls += 1;
						}
					},
				};
			}
			return originalLoad.call(this, request, parent, isMain);
		};

		try {
			const winA1 = await openCbctPopoutWindow({ organizationId: "org-alpha", studyId: "study-shared-1" });
			const winB1 = await openCbctPopoutWindow({ organizationId: "org-beta", studyId: "study-shared-1" });
			const winA2 = await openCbctPopoutWindow({ organizationId: "org-alpha", studyId: "study-shared-1" });

			assert.equal(winA1.isNewWindow, true);
			assert.equal(winB1.isNewWindow, true);
			assert.notEqual(winA1.windowId, winB1.windowId, "Different orgs with same studyId must get separate windows");
			assert.equal(winA2.isNewWindow, false);
			assert.equal(winA2.windowId, winA1.windowId, "Same org+studyId must reuse existing window");
			assert.equal(createdWindows.length, 2);

			// Also verify schema keeps organizationId
			const parsed = ipcSchemas["dente:open-cbct-popout-window"].parse({
				organizationId: "org-alpha",
				studyId: "study-shared-1",
			});
			assert.equal(parsed.organizationId, "org-alpha");

			for (const w of createdWindows) {
				w.listeners.get("closed")?.();
			}
		} finally {
			Module._load = originalLoad;
		}
	});
});
