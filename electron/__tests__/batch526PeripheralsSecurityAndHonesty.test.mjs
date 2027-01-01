import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { openCbctPopoutWindow } from "../src/ctViewerBridge.cjs";
import { createWarmLanStandbyDaemon } from "../src/daemons/warmLanStandbyDaemon.cjs";
import { ipcSchemas } from "../src/ipcSchemas.cjs";
import {
	ensureClinicLanTlsFiles,
	needsSanCertificateRefresh,
	validateCaKeyPairAndValidity,
} from "../src/lanTlsAndDiscovery.cjs";
import {
	printDocumentSilent,
	printEscPosReceipt,
	printThermalLabel,
} from "../src/printerAndSerialBridge.cjs";
import {
	getTwainDevices,
	scanTwainDataSources,
} from "../src/twainWiaScannerBridge.cjs";
import { createWarmStandbySyncDaemon } from "../src/warmStandbySyncDaemon.cjs";

const tempDirs = [];
const activeServers = [];
const activeDaemons = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

async function startServer(handler) {
	const srv = http.createServer(handler);
	await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
	activeServers.push(srv);
	return `http://127.0.0.1:${srv.address().port}`;
}

afterEach(async () => {
	while (activeDaemons.length > 0) {
		activeDaemons.pop().stop();
	}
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

describe("Batch526 — Audit36-RO Electron Peripherals Security & Honesty", () => {
	it("1. twainWiaScannerBridge reports driverInstalled: true, connected: false for .ds files and installed software presets", async () => {
		const root = makeTempDir("dente-b526-twain-");
		const twainSub = path.join(root, "twain_32", "Vatech");
		fs.mkdirSync(twainSub, { recursive: true });
		fs.writeFileSync(path.join(twainSub, "EzSensor.ds"), "DS");

		const dsList = await scanTwainDataSources([path.join(root, "twain_32")]);
		assert.equal(dsList.length, 1);
		assert.equal(dsList[0].driverInstalled, true);
		assert.equal(dsList[0].connected, false);
		assert.equal(dsList[0].status, "driver_detected");

		const devices = await getTwainDevices({
			twainDirs: [path.join(root, "twain_32")],
			hotFolders: [],
			skipWia: true,
			skipSane: true,
			includeInstalledPresets: true,
		});
		const dsDev = devices.find((d) => d.source === "twain_ds");
		assert.ok(dsDev);
		assert.equal(dsDev.connected, false);
		for (const installed of devices.filter((d) => d.source === "installed_software")) {
			assert.equal(installed.driverInstalled, true);
			assert.equal(installed.connected, false);
			assert.equal(installed.status, "folder_configured");
		}
	});

	it("2. printerAndSerialBridge & ipcSchemas reject invalid thermal dimensions, PDF/pageSize injection, and SSRF host/port", async () => {
		for (const badDim of [0, -10, 5, 500, Number.NaN, Number.POSITIVE_INFINITY]) {
			const res = await printThermalLabel({ text: "test", widthMm: badDim, heightMm: 40 });
			assert.equal(res.success, false);
			assert.equal(res.code, "INVALID_THERMAL_DIMENSIONS");
			assert.throws(() => ipcSchemas["dente:print-thermal-label"].parse({ widthMm: badDim }));
		}

		const badPage = await printDocumentSilent({ pageSize: 'A4;}body{display:none' });
		assert.equal(badPage.success, false);
		assert.equal(badPage.code, "INVALID_PAGE_SIZE");
		assert.throws(() => ipcSchemas["dente:print-document-silent"].parse({ pageSize: "A4;evil" }));

		const badPdf = await printDocumentSilent({
			pageSize: "A4",
			pdfBase64: 'JVBERi0xLjQK" onload="alert(1)',
		});
		assert.equal(badPdf.success, false);
		assert.equal(badPdf.code, "INVALID_PDF_BASE64");
		assert.throws(() =>
			ipcSchemas["dente:print-document-silent"].parse({ pdfBase64: 'abc"def' }),
		);

		const ssrfHost = await printEscPosReceipt({ host: "169.254.169.254", port: 9100, text: "x" });
		assert.equal(ssrfHost.success, false);
		assert.equal(ssrfHost.code, "KKT_HOST_FORBIDDEN");

		const badPort = await printEscPosReceipt({ host: "127.0.0.1", port: 99999, text: "x" });
		assert.equal(badPort.success, false);
		assert.equal(badPort.code, "INVALID_PRINTER_PORT");

		// Strict POS config rejects unknown injected properties
		assert.throws(() =>
			ipcSchemas["dente:execute-pos-terminal"].parse({
				command: { operation: "sale", amountKopecks: 1000, evil: true },
			}),
		);
		assert.throws(() =>
			ipcSchemas["dente:execute-pos-terminal"].parse({
				command: { operation: "sale", amountKopecks: 1000 },
				config: { driver: "sb_pilot", unknownProp: "bad" },
			}),
		);
		assert.doesNotThrow(() =>
			ipcSchemas["dente:execute-pos-terminal"].parse({
				command: { operation: "sale", amountKopecks: 1000, authCode: "123456" },
				config: { driver: "inpas_dcservice", host: "127.0.0.1", port: 27015, allowInpasProbe: true },
			}),
		);
	});

	it("3. ctViewerBridge returns honest success: false without Electron BrowserWindow (no fake windowId 999)", async () => {
		const res = await openCbctPopoutWindow({ organizationId: "org-526", studyId: "study-526" });
		assert.equal(res.success, false);
		assert.equal(res.code, "ELECTRON_BROWSER_WINDOW_UNAVAILABLE");
		assert.equal("windowId" in res, false);
	});

	it("4. warmStandbySyncDaemon reports mediaDeltaDegraded on non-2xx delta, keeps failure counter >0, and rejects bad DENTEMV1 magic", async () => {
		const userDataDir = makeTempDir("dente-b526-standby-");
		const snapshotPayload = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(64)]);
		const snapshotSha = crypto.createHash("sha256").update(snapshotPayload).digest("hex");
		const badChunk = Buffer.from("NOT_A_MEDIA_CHUNK_MAGIC");
		const badChunkSha = crypto.createHash("sha256").update(badChunk).digest("hex");
		let mode = "delta_500";

		const baseUrl = await startServer((req, res) => {
			if (req.url === "/api/backup/snapshot") {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-snapshot-sha256": snapshotSha,
				});
				res.end(snapshotPayload);
				return;
			}
			if (req.url?.startsWith("/api/backup/media-vault/delta")) {
				if (mode === "delta_500") {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: false }));
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ hasMore: false, nextSeqId: 5, items: [{ sha256: badChunkSha }] }));
				return;
			}
			if (req.url === `/api/backup/media-vault/chunks/${badChunkSha}`) {
				res.writeHead(200, {
					"Content-Type": "application/octet-stream",
					"x-dente-media-sha256": badChunkSha,
					"x-dente-media-blob-sha256": badChunkSha,
				});
				res.end(badChunk);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const daemon = createWarmStandbySyncDaemon({
			userDataDir,
			primaryServerUrl: baseUrl,
			authToken: "tok",
		});
		activeDaemons.push(daemon);

		const degradedRes = await daemon.syncOnce();
		assert.equal(degradedRes.ok, false);
		assert.equal(degradedRes.mediaDeltaDegraded, true);
		assert.equal(degradedRes.status.consecutivePrimaryFailures, 1);
		assert.equal(degradedRes.status.roleStatus, "degraded");

		mode = "bad_magic";
		const badMagicRes = await daemon.syncOnce();
		assert.equal(badMagicRes.ok, false);
		assert.equal(badMagicRes.mediaDeltaDegraded, true);
		assert.match(String(badMagicRes.error), /DENTEMV1/);
		assert.equal(badMagicRes.status.consecutivePrimaryFailures, 2);
		assert.equal(
			fs.existsSync(path.join(userDataDir, "warm-standby", "media-vault", `${badChunkSha}.dentemv1`)),
			false,
		);
	});

	it("5. lanTlsAndDiscovery validates CA keypair match and refreshes leaf when old DHCP IP leaves SAN; warmLanStandbyDaemon fails closed in prod", async () => {
		const tlsDir = makeTempDir("dente-b526-tls-");
		const first = ensureClinicLanTlsFiles({
			userDataDir: tlsDir,
			clinicHex: "cafe52",
			lanIps: ["192.168.1.10", "192.168.1.20"],
		});
		assert.equal(first.caCreated, true);
		assert.equal(needsSanCertificateRefresh(["192.168.1.10", "192.168.1.20"], ["192.168.1.10"]), true);
		assert.equal(needsSanCertificateRefresh(["192.168.1.10"], ["192.168.1.10"]), false);

		// Replacing CA key with a mismatched EC key must fail closed instead of silently rotating
		const { privateKey: wrongKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
		const wrongKeyPem = wrongKey.export({ type: "pkcs8", format: "pem" });
		const check = validateCaKeyPairAndValidity(first.caCertPem, wrongKeyPem);
		assert.equal(check.ok, false);
		assert.equal(check.reason, "ca_key_cert_mismatch");
		fs.writeFileSync(first.caKeyPath, wrongKeyPem, "utf8");
		assert.throws(
			() => ensureClinicLanTlsFiles({ userDataDir: tlsDir, clinicHex: "cafe52", lanIps: ["192.168.1.10"] }),
			/LOCAL_ROOT_CA_INVALID:ca_key_cert_mismatch/,
		);

		// warmLanStandbyDaemon fail-closed in production without key or dev opt-out
		const standbyDir = makeTempDir("dente-b526-prod-standby-");
		const prodDaemon = createWarmLanStandbyDaemon({
			userDataDir: standbyDir,
			primaryServerUrl: "http://127.0.0.1:4100",
			nodeEnv: "production",
		});
		activeDaemons.push(prodDaemon);
		assert.equal(prodDaemon.getStatus().requireSignedSnapshot, true);

		const devDaemon = createWarmLanStandbyDaemon({
			userDataDir: standbyDir,
			primaryServerUrl: "http://127.0.0.1:4100",
			nodeEnv: "production",
			allowUnsignedSnapshotsForDev: true,
		});
		activeDaemons.push(devDaemon);
		assert.equal(devDaemon.getStatus().requireSignedSnapshot, false);
	});
});
