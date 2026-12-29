/**
 * neon13HardwareWatchFolderKktStandbyRedTeam.test.mjs
 *
 * Real SUT Red-Team suite for:
 * - Watch Folder 08P security: Zip-Slip (../../evil.dcm), symlink escape, .exe/.bat/.ps1/.dll block
 * - 2-pass stability (400ms x 2 + fs.open lock) + streaming SHA-256 deduplication
 * - ctViewerBridge streaming yauzl extraction (Zip-Slip & executable filter)
 * - warmStandbySyncDaemon: resource lease release (0 RAM leak), pre-rename SHA-256/magic verification
 *   preserving last-known-good latest.dentetb2, and hard HTTP timeout (no hang)
 * - kktHardwareDriver: hanging TCP/HTTP timeouts, abrupt USB/TCP socket drop without unhandledRejection
 * - desktopLogger & supportBundleBuilder: 152-FZ PII & JSON/PEM/API-key secret redaction
 * - pg18ProcessManager: stale postmaster.pid cleanup vs live PID preservation
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, it } from "node:test";
import yauzl from "yauzl";
import pathGuard from "../src/pathGuard.cjs";
import twainBridge from "../src/twainWiaScannerBridge.cjs";
import ctViewerBridge from "../src/ctViewerBridge.cjs";
import ctDownloadsScanner from "../src/ctDownloadsScanner.cjs";
import warmStandbyModule from "../src/warmStandbySyncDaemon.cjs";
import resourceLeaseModule from "../src/resourceLeaseArbitrator.cjs";
import kktDriver from "../src/kktHardwareDriver.cjs";
import desktopLogger from "../src/desktopLogger.cjs";
import supportBundleBuilder from "../src/supportBundleBuilder.cjs";
import pg18Manager from "../src/pg18ProcessManager.cjs";

function readSavedSnapshotBytes(target) {
	return fs.readFileSync(target);
}

const tempDirs = [];
const activeServers = [];
const activeSockets = new Set();
const activeWatchIds = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function makeSyntheticDicomBuffer(tagText = "TEST_SLICE_001") {
	const preamble = Buffer.alloc(128, 0);
	const magic = Buffer.from("DICM", "ascii");
	const payload = Buffer.from(tagText, "utf8");
	return Buffer.concat([preamble, magic, payload]);
}

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++) {
		crc ^= buf[i];
		for (let j = 0; j < 8; j++) {
			crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function createSyntheticZip(entries) {
	const localParts = [];
	const centralParts = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content);
		const compData = zlib.deflateRawSync(content);
		const crc = crc32(content);

		const localHdr = Buffer.alloc(30);
		localHdr.writeUInt32LE(0x04034b50, 0);
		localHdr.writeUInt16LE(20, 4);
		localHdr.writeUInt16LE(0, 6);
		localHdr.writeUInt16LE(8, 8);
		localHdr.writeUInt16LE(0, 10);
		localHdr.writeUInt16LE(0, 12);
		localHdr.writeUInt32LE(crc, 14);
		localHdr.writeUInt32LE(compData.length, 18);
		localHdr.writeUInt32LE(content.length, 22);
		localHdr.writeUInt16LE(nameBuf.length, 26);
		localHdr.writeUInt16LE(0, 28);
		localParts.push(localHdr, nameBuf, compData);

		const cdHdr = Buffer.alloc(46);
		cdHdr.writeUInt32LE(0x02014b50, 0);
		cdHdr.writeUInt16LE(20, 4);
		cdHdr.writeUInt16LE(20, 6);
		cdHdr.writeUInt16LE(0, 8);
		cdHdr.writeUInt16LE(8, 10);
		cdHdr.writeUInt16LE(0, 12);
		cdHdr.writeUInt16LE(0, 14);
		cdHdr.writeUInt32LE(crc, 16);
		cdHdr.writeUInt32LE(compData.length, 20);
		cdHdr.writeUInt32LE(content.length, 24);
		cdHdr.writeUInt16LE(nameBuf.length, 28);
		cdHdr.writeUInt16LE(0, 30);
		cdHdr.writeUInt16LE(0, 32);
		cdHdr.writeUInt16LE(0, 34);
		cdHdr.writeUInt16LE(0, 36);
		cdHdr.writeUInt32LE(entry.externalAttr || 0, 38);
		cdHdr.writeUInt32LE(offset, 42);
		centralParts.push(cdHdr, nameBuf);

		offset += 30 + nameBuf.length + compData.length;
	}

	const cdOffset = offset;
	const cdBuf = Buffer.concat(centralParts);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(cdOffset, 16);
	eocd.writeUInt16LE(0, 20);

	return Buffer.concat([...localParts, cdBuf, eocd]);
}

function readZipToMap(zipBuffer) {
	return new Promise((resolve, reject) => {
		yauzl.fromBuffer(zipBuffer, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err || new Error("Invalid zip buffer"));
				return;
			}
			const out = {};
			zipfile.on("error", reject);
			zipfile.on("end", () => resolve(out));
			zipfile.on("entry", (entry) => {
				zipfile.openReadStream(entry, (sErr, stream) => {
					if (sErr || !stream) {
						reject(sErr || new Error("Stream error"));
						return;
					}
					const chunks = [];
					stream.on("data", (c) => chunks.push(c));
					stream.on("end", () => {
						out[entry.fileName] = Buffer.concat(chunks).toString("utf8");
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});
}

function tryCreateSymlink(target, linkPath, type = "file") {
	try {
		fs.symlinkSync(target, linkPath, type);
		return true;
	} catch (err) {
		if (type === "dir") {
			try {
				fs.symlinkSync(target, linkPath, "junction");
				return true;
			} catch {
				return false;
			}
		}
		if (err && (err.code === "EPERM" || err.code === "EACCES")) {
			return false;
		}
		throw err;
	}
}

afterEach(async () => {
	while (activeWatchIds.length > 0) {
		twainBridge.unwatchDicomFolder(activeWatchIds.pop());
	}
	twainBridge.closeAllWatchers();

	for (const sock of activeSockets) {
		sock.destroy();
	}
	activeSockets.clear();
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(() => resolve()));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
		}
	}
});

describe("Neon-13 Red-Team: Watch Folder 08P, PathGuard, ZIP Extraction, KKT, WarmStandby & 152-FZ Logs", () => {
	it("1. pathGuard blocks Zip-Slip, forward-slash UNC, null-byte, symlink-parent non-existent leaf, and executables", () => {
		const rootDir = makeTempDir("dente-pg-root-");
		const outsideDir = makeTempDir("dente-pg-out-");

		assert.equal(pathGuard.validateEntryInsideRoot(rootDir, "../../evil.dcm").allowed, false);
		assert.equal(pathGuard.validateEntryInsideRoot(rootDir, "C:\\Windows\\evil.dcm").allowed, false);
		assert.equal(pathGuard.validateEntryInsideRoot(rootDir, "slice\0.dcm").allowed, false);
		assert.equal(pathGuard.validateEntryInsideRoot(rootDir, "sub/slice_01.dcm").allowed, true);

		assert.equal(pathGuard.isPathAllowed("//attacker-smb/share", [rootDir]).allowed, false);
		assert.equal(pathGuard.isPathAllowed("\\\\attacker-smb\\share", [rootDir]).allowed, false);
		assert.equal(pathGuard.isPathAllowed(`${rootDir}\0`, [rootDir]).allowed, false);

		assert.equal(pathGuard.isBlockedExecutableName("Viewer.exe"), true);
		assert.equal(pathGuard.isBlockedExecutableName("dropper.PS1"), true);
		assert.equal(pathGuard.isBlockedExecutableName("launch.bat"), true);
		assert.equal(pathGuard.isBlockedExecutableName("hook.dll"), true);
		assert.equal(pathGuard.isBlockedExecutableName("autorun.inf"), true);
		assert.equal(pathGuard.isBlockedExecutableName("autorun.inf "), true);
		assert.equal(pathGuard.isBlockedExecutableName("shortcut.lnk"), true);
		assert.equal(pathGuard.isBlockedExecutableName("shortcut.lnk. "), true);
		assert.equal(pathGuard.isBlockedExecutableName("Viewer.exe "), true);
		assert.equal(pathGuard.isBlockedExecutableName("dropper.bat."), true);
		assert.equal(pathGuard.isBlockedExecutableName("ct_slice_001.dcm"), false);

		const junctionLink = path.join(rootDir, "escaped_link");
		if (tryCreateSymlink(outsideDir, junctionLink, "dir")) {
			const escapedFutureFile = path.join(junctionLink, "future_slice.dcm");
			assert.equal(
				pathGuard.isPathAllowed(escapedFutureFile, [rootDir]).allowed,
				false,
				"Symlink/junction parent with non-existent leaf must NOT bypass root containment",
			);
		}
	});

	it("2. twainWiaScannerBridge rejects ../../evil.dcm, executables, symlinks; waits for 2-pass stability and deduplicates by SHA-256", async () => {
		const watchDir = makeTempDir("dente-watch-08p-");
		const outsideDir = makeTempDir("dente-watch-outside-");
		const outsideDcm = path.join(outsideDir, "evil.dcm");
		fs.writeFileSync(outsideDcm, makeSyntheticDicomBuffer("OUTSIDE_SECRET"));

		// Zip-Slip / traversal attempt
		const traversalRes = await twainBridge.inspectAndStabilizeWatchFile(
			watchDir,
			"../../evil.dcm",
			{ stabilityIntervalMs: 25, requiredStablePasses: 2 },
		);
		assert.equal(traversalRes.accepted, false);
		assert.equal(traversalRes.code, "PATH_TRAVERSAL_REJECTED");

		// Executable rejection (.exe / .bat / .ps1 / .dll)
		for (const exeName of ["viewer.exe", "run.bat", "inject.ps1", "evil.dll"]) {
			const exePath = path.join(watchDir, exeName);
			fs.writeFileSync(exePath, Buffer.from("MZ_FAKE_BINARY"));
			const exeRes = await twainBridge.inspectAndStabilizeWatchFile(watchDir, exeName, {
				stabilityIntervalMs: 25,
				requiredStablePasses: 2,
			});
			assert.equal(exeRes.accepted, false);
			assert.equal(exeRes.code, "EXECUTABLE_BLOCKED");
		}

		// Symlink rejection (when OS allows symlinks/junctions)
		const linkedDir = path.join(watchDir, "linked_out");
		if (tryCreateSymlink(outsideDir, linkedDir, "dir")) {
			const linkedRes = await twainBridge.inspectAndStabilizeWatchFile(
				watchDir,
				"linked_out/evil.dcm",
				{ stabilityIntervalMs: 25, requiredStablePasses: 2 },
			);
			assert.equal(linkedRes.accepted, false);
			assert.equal(linkedRes.code, "SYMLINK_REJECTED");
		}

		const symFile = path.join(watchDir, "sym_slice.dcm");
		if (tryCreateSymlink(outsideDcm, symFile, "file")) {
			const symRes = await twainBridge.inspectAndStabilizeWatchFile(watchDir, "sym_slice.dcm", {
				stabilityIntervalMs: 25,
				requiredStablePasses: 2,
			});
			assert.equal(symRes.accepted, false);
			assert.ok(
				symRes.code === "SYMLINK_REJECTED" || symRes.code === "PATH_TRAVERSAL_REJECTED",
			);
		}

		// Growing (half-written) file must NOT pass prematurely
		const growingFile = path.join(watchDir, "growing_ct.dcm");
		fs.writeFileSync(growingFile, makeSyntheticDicomBuffer("CHUNK_0"));
		let growCount = 0;
		const growTimer = setInterval(() => {
			growCount += 1;
			fs.appendFileSync(growingFile, Buffer.alloc(1024, growCount));
		}, 20);
		try {
			const unstableRes = await twainBridge.inspectAndStabilizeWatchFile(watchDir, "growing_ct.dcm", {
				stabilityIntervalMs: 45,
				requiredStablePasses: 2,
				maxAttempts: 3,
			});
			assert.equal(unstableRes.accepted, false);
			assert.equal(unstableRes.code, "FILE_UNSTABLE_TIMEOUT");
		} finally {
			clearInterval(growTimer);
		}

		// Stable file succeeds with streaming SHA-256
		const stableContent = makeSyntheticDicomBuffer("STABLE_CT_SLICE_99");
		const expectedHash = crypto.createHash("sha256").update(stableContent).digest("hex");
		const stableFile = path.join(watchDir, "stable_slice.dcm");
		fs.writeFileSync(stableFile, stableContent);

		const stableRes = await twainBridge.inspectAndStabilizeWatchFile(watchDir, "stable_slice.dcm", {
			stabilityIntervalMs: 30,
			requiredStablePasses: 2,
		});
		assert.equal(stableRes.accepted, true);
		assert.equal(stableRes.sha256, expectedHash);
		assert.equal(stableRes.sizeBytes, stableContent.length);

		// Live watcher deduplicates identical content by SHA-256 even under a different filename
		const detected = [];
		const duplicates = [];
		const watchRes = twainBridge.setupDicomFolderWatch(
			watchDir,
			"org-test",
			() => null,
			{
				stabilityIntervalMs: 30,
				requiredStablePasses: 2,
				onDetected: (evt) => detected.push(evt),
				onDuplicate: (evt) => duplicates.push(evt),
			},
		);
		assert.equal(watchRes.success, true);
		activeWatchIds.push(watchDir);

		const dupPayload = makeSyntheticDicomBuffer("DEDUP_CONTENT_UNIQUE_777");
		fs.writeFileSync(path.join(watchDir, "scan_a.dcm"), dupPayload);
		await new Promise((r) => setTimeout(r, 250));
		fs.writeFileSync(path.join(watchDir, "scan_b_copy.dcm"), dupPayload);
		await new Promise((r) => setTimeout(r, 250));

		assert.equal(detected.length, 1, "Unique content must trigger detection exactly once");
		assert.ok(duplicates.length >= 1, "Second file with identical SHA-256 must be deduplicated");
		assert.equal(detected[0].sha256, duplicates[0].sha256);
	});

	it("3. ctViewerBridge blocks Zip-Slip and filters .exe during streaming yauzl extraction; ctDownloadsScanner detects .7z/.rar", async () => {
		const workDir = makeTempDir("dente-ct-zip-");

		// Malicious Zip-Slip archive
		const slipZipPath = path.join(workDir, "malicious_slip.zip");
		fs.writeFileSync(
			slipZipPath,
			createSyntheticZip([
				{ name: "../../evil.dcm", content: makeSyntheticDicomBuffer("EVIL_SLIP") },
			]),
		);
		await assert.rejects(
			() => ctViewerBridge.extractCtZipForExternalViewer(slipZipPath),
			/ZIP_SLIP_BLOCKED/,
		);

		// Mixed legitimate DICOM + .exe viewer archive: extracts only .dcm, drops .exe
		const mixedZipPath = path.join(workDir, "mixed_ct.zip");
		fs.writeFileSync(
			mixedZipPath,
			createSyntheticZip([
				{ name: "Ez3D/Viewer.exe", content: Buffer.from("MZ_VIEWER_BINARY") },
				{ name: "autorun.inf", content: Buffer.from("[autorun]\nopen=Viewer.exe") },
				{ name: "DICOM/slice_001.dcm", content: makeSyntheticDicomBuffer("CLEAN_SLICE_1") },
			]),
		);
		const extractedTarget = await ctViewerBridge.extractCtZipForExternalViewer(mixedZipPath);
		const extractRoot = path.dirname(extractedTarget);
		tempDirs.push(extractRoot);
		assert.equal(fs.existsSync(path.join(extractedTarget, "slice_001.dcm")), true);
		assert.equal(fs.existsSync(path.join(extractRoot, "Ez3D", "Viewer.exe")), false);
		assert.equal(fs.existsSync(path.join(extractRoot, "autorun.inf")), false);

		// ctDownloadsScanner detects .7z and .rar external CT archives and skips .exe
		const mediaDir = makeTempDir("dente-ext-media-");
		fs.writeFileSync(path.join(mediaDir, "patient_cbct.7z"), Buffer.alloc(256, 0x37));
		fs.writeFileSync(path.join(mediaDir, "patient_cbct.rar"), Buffer.alloc(256, 0x52));
		fs.writeFileSync(path.join(mediaDir, "Viewer.exe"), Buffer.from("MZ_FAKE"));
		const scanRes = await ctDownloadsScanner.scanExternalCtMediaDirectory(mediaDir);
		const names = scanRes.archiveFiles.map((i) => path.basename(i.path)).sort();
		assert.deepEqual(names, ["patient_cbct.7z", "patient_cbct.rar"]);
		assert.equal(scanRes.skippedExecutableFilesCount, 1);
	});

	it("4. warmStandbySyncDaemon releases 48 MB lease (0 leak), preserves valid latest.dentetb2 on corrupt download, and times out hanging HTTP", async () => {
		const userDataDir = makeTempDir("dente-standby-redteam-");
		const arbitrator = new resourceLeaseModule.ElectronResourceLeaseArbitrator({ maxRamMb: 400 });

		const goodSnapshot = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(1024)]);
		const goodSha = crypto.createHash("sha256").update(goodSnapshot).digest("hex");
		const corruptPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(1024)]);

		let mode = "good";
		const server = http.createServer((req, res) => {
			if (req.url === "/api/backup/snapshot") {
				if (mode === "hang") {
					// Intentionally never respond to test hard fetch timeout
					return;
				}
				if (mode === "corrupt_sha") {
					res.writeHead(200, {
						"Content-Type": "application/octet-stream",
						"x-dente-snapshot-sha256": goodSha,
					});
					res.end(corruptPayload);
					return;
				}
				if (mode === "bad_magic") {
					const bad = Buffer.from("NOT_DENTE_SNAPSHOT_DATA_000000");
					res.writeHead(200, {
						"Content-Type": "application/octet-stream",
						"x-dente-snapshot-sha256": crypto.createHash("sha256").update(bad).digest("hex"),
					});
					res.end(bad);
					return;
				}
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": goodSha,
				});
				res.end(goodSnapshot);
				return;
			}
			if (req.url?.startsWith("/api/backup/media-vault/delta")) {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ nextSeqId: 1, items: [] }));
				return;
			}
			res.writeHead(404);
			res.end();
		});
		server.on("connection", (sock) => {
			activeSockets.add(sock);
			sock.on("close", () => activeSockets.delete(sock));
		});
		await new Promise((r) => server.listen(0, "127.0.0.1", r));
		activeServers.push(server);
		const baseUrl = `http://127.0.0.1:${server.address().port}`;

		const daemon = warmStandbyModule.createWarmStandbySyncDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			authToken: "clinic-test-token",
			resourceArbitrator: arbitrator,
			requestTimeoutMs: 120,
		});

		// 10 consecutive good syncs must NEVER leak the 48 MB lease
		for (let i = 0; i < 10; i++) {
			const res = await daemon.syncOnce();
			assert.equal(res.ok, true);
			assert.equal(
				arbitrator.getSnapshot().usedRamMb,
				0,
				`Lease must be released after sync #${i + 1} (no 48 MB leak)`,
			);
		}
		const latestSnapshot = path.join(userDataDir, "warm-standby", "latest.dentetb2");
		assert.deepEqual(readSavedSnapshotBytes(latestSnapshot), goodSnapshot);

		// Corrupted SHA-256 download must fail AND preserve existing valid latest.dentetb2
		mode = "corrupt_sha";
		const corruptRes = await daemon.syncOnce();
		assert.equal(corruptRes.ok, false);
		assert.match(corruptRes.error || "", /SHA-256 mismatch/);
		assert.deepEqual(
			readSavedSnapshotBytes(latestSnapshot),
			goodSnapshot,
			"Last-known-good failover snapshot must remain intact after corrupt download",
		);
		assert.equal(arbitrator.getSnapshot().usedRamMb, 0);

		// Bad magic download must fail AND preserve existing valid latest.dentetb2
		mode = "bad_magic";
		const badMagicRes = await daemon.syncOnce();
		assert.equal(badMagicRes.ok, false);
		assert.match(badMagicRes.error || "", /magic prefix/i);
		assert.deepEqual(readSavedSnapshotBytes(latestSnapshot), goodSnapshot);

		// Hanging primary server must abort via fetchTimeoutMs without hanging forever
		mode = "hang";
		const startedAt = Date.now();
		const hangRes = await daemon.syncOnce();
		const elapsedMs = Date.now() - startedAt;
		assert.equal(hangRes.ok, false);
		assert.match(hangRes.error || "", /WARM_STANDBY_HTTP_TIMEOUT|aborted|timeout/i);
		assert.ok(elapsedMs < 2000, `Expected fast timeout, took ${elapsedMs}ms`);
		assert.equal(arbitrator.getSnapshot().usedRamMb, 0);
	});

	it("5. kktHardwareDriver handles TCP hang timeout, abrupt socket drop, and ATOL HTTP 500 cleanly without unhandledRejection", async () => {
		const unhandled = [];
		const onUnhandled = (reason) => unhandled.push(reason);
		process.on("unhandledRejection", onUnhandled);

		try {
			// A) Hanging TCP socket -> structured timeout error
			const hangServer = net.createServer((socket) => {
				activeSockets.add(socket);
				socket.resume();
				socket.on("error", () => {});
				socket.on("close", () => activeSockets.delete(socket));
			});
			await new Promise((r) => hangServer.listen(0, "127.0.0.1", r));
			activeServers.push(hangServer);

			const hangStatus = await kktDriver.checkKktStatusTcpSocket({
				host: "127.0.0.1",
				port: hangServer.address().port,
				timeoutMs: 120,
			});
			assert.equal(hangStatus.online, false);
			assert.equal(hangStatus.status, "unreachable");
			assert.equal(hangStatus.errorCode, "KKT_TIMEOUT");

			// B) Abruptly reset socket (simulates USB-COM / Ethernet cable pull mid-frame)
			const dropServer = net.createServer((socket) => {
				activeSockets.add(socket);
				socket.on("error", () => {});
				socket.on("close", () => activeSockets.delete(socket));
				socket.once("data", () => {
					socket.destroy();
				});
			});
			await new Promise((r) => dropServer.listen(0, "127.0.0.1", r));
			activeServers.push(dropServer);

			const dropReceipt = await kktDriver.printShtrihMFiscalReceipt({
				host: "127.0.0.1",
				port: dropServer.address().port,
				timeoutMs: 400,
				payloadJson: {
					receiptType: "sell",
					items: [{ name: "Консультация", priceKopecks: 150000, quantity: 1 }],
				},
			});
			assert.equal(dropReceipt.success, false);
			assert.equal(dropReceipt.status, "hardware_offline");

			// C) ATOL v2 server returns HTTP 500 on poll -> structured ATOL_HTTP_500 error
			const atol500Server = http.createServer((req, res) => {
				if (req.method === "POST" && req.url === "/api/v2/requests") {
					res.writeHead(201, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ status: "wait" }));
					return;
				}
				res.writeHead(500, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "driver_crash" }));
			});
			atol500Server.on("connection", (sock) => {
				activeSockets.add(sock);
				sock.on("close", () => activeSockets.delete(sock));
			});
			await new Promise((r) => atol500Server.listen(0, "127.0.0.1", r));
			activeServers.push(atol500Server);

			const atolRes = await kktDriver.printAtol10FiscalReceipt({
				host: "127.0.0.1",
				port: atol500Server.address().port,
				timeoutMs: 1000,
				payloadJson: {
					receiptType: "sell",
					items: [{ name: "Пломба", priceKopecks: 500000, quantity: 1 }],
				},
			});
			assert.equal(atolRes.success, false);
			assert.equal(atolRes.errorCode, "ATOL_HTTP_500");

			await new Promise((r) => setTimeout(r, 30));
			assert.equal(unhandled.length, 0, "Zero unhandledRejection events allowed on KKT failures");
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});

	it("6. desktopLogger and supportBundleBuilder scrub JSON secrets, PEM keys, API keys, DSNs, phones, emails, and SNILS", async () => {
		const rawSecrets = [
			'{"pgPassword":"PgUltraSecret99","x-dente-agent-token":"agentTok888","apiKey":"AIzaSyD123456789012345678901234567"}',
			"postgres://dente_user:SuperDbPass42@127.0.0.1:5432/dente",
			"Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sigSecret123",
			"-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n-----END PRIVATE KEY-----",
			"Пациент: +7 (916) 444-55-66, СНИЛС 112-233-445 95, mail patient@clinic.ru",
		].join("\n");

		const scrubbedLog = desktopLogger.redactLogText(rawSecrets);
		const scrubbedMeta = JSON.stringify(
			desktopLogger.redactLogMeta({
				pgPassword: "PgUltraSecret99",
				authorization: "Bearer secretToken12345",
				nested: { databaseUrl: "postgres://u:MyPass@127.0.0.1:5432/db" },
			}),
		);

		const bundleBuf = await supportBundleBuilder.buildAnonymizedSupportBundleBuffer({
			appVersion: "2.5.0",
			platform: "win32",
			logsText: rawSecrets,
			systemHealth: { ok: true },
		});
		const zipEntries = await readZipToMap(bundleBuf);
		const combinedZipText = Object.values(zipEntries).join("\n");

		const mustNeverLeak = [
			"PgUltraSecret99",
			"agentTok888",
			"AIzaSyD123456789012345678901234567",
			"SuperDbPass42",
			"sigSecret123",
			"MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw",
			"444-55-66",
			"112-233-445",
			"patient@clinic.ru",
		];

		for (const secret of mustNeverLeak) {
			assert.equal(scrubbedLog.includes(secret), false, `desktopLogger leaked: ${secret}`);
			assert.equal(combinedZipText.includes(secret), false, `supportBundle leaked: ${secret}`);
		}
		assert.equal(scrubbedMeta.includes("PgUltraSecret99"), false);
		assert.equal(scrubbedMeta.includes("secretToken12345"), false);
		assert.equal(scrubbedMeta.includes("MyPass"), false);
	});

	it("7. pg18ProcessManager.cleanupStalePostmasterPid removes dead PID file and preserves live PID file", () => {
		const pgDataDir = makeTempDir("dente-pg18-pid-");
		const pidPath = path.join(pgDataDir, "postmaster.pid");

		// Live current process PID must be preserved
		fs.writeFileSync(pidPath, `${process.pid}\nC:/pgdata\n`, "utf8");
		const liveRes = pg18Manager.cleanupStalePostmasterPid(pgDataDir);
		assert.equal(liveRes.removed, false);
		assert.equal(liveRes.reason, "process_alive");
		assert.equal(fs.existsSync(pidPath), true);

		// Dead/non-existent PID must be cleaned up
		fs.writeFileSync(pidPath, "99999999\nC:/pgdata\n", "utf8");
		const deadRes = pg18Manager.cleanupStalePostmasterPid(pgDataDir);
		assert.equal(deadRes.removed, true);
		assert.equal(deadRes.reason, "stale_removed");
		assert.equal(fs.existsSync(pidPath), false);
	});
});
