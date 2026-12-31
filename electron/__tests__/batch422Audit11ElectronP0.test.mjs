import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import denteHwAgentServer from "../src/denteHwAgentServer.cjs";
import posTerminalBridge from "../src/posTerminalBridge.cjs";
import updater from "../src/windowLifecycleAndUpdater.cjs";

describe("Batch422 Audit11 P0 — Electron POS fail-closed, signed updater, hw-agent origin/timeout/KKT", () => {
	it("sb_pilot fails closed (STALE_FILE_LOCKED) when stale e or p file cannot be deleted, without launching exe or reading old approval", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-sbpilot-"));
		try {
			const fakeExe = path.join(tmpDir, "sb_pilot.exe");
			const ePath = path.join(tmpDir, "e");
			const pPath = path.join(tmpDir, "p");
			fs.writeFileSync(fakeExe, "stub");
			fs.writeFileSync(ePath, posTerminalBridge.encodeCp866Buffer("0,Успешно\r\n4276********2106"));
			fs.writeFileSync(pPath, posTerminalBridge.encodeCp866Buffer("OLD SLIP"));

			let execCalls = 0;
			const lockedE = await posTerminalBridge.executeSbPilotCommand(
				{ sagaId: "s-lock-e", operation: "sale", amountKopecks: 150000 },
				{ sbPilotPath: fakeExe, workDir: tmpDir },
				{
					existsSyncFn: () => true,
					unlinkSyncFn: (target) => {
						if (target === ePath) {
							const err = new Error("file locked by antivirus");
							err.code = "EBUSY";
							throw err;
						}
					},
					execFileAsyncFn: async () => {
						execCalls += 1;
					},
				},
			);
			assert.equal(lockedE.approved, false);
			assert.equal(lockedE.hostCode, "STALE_FILE_LOCKED");
			assert.equal(execCalls, 0, "sb_pilot.exe must not run when stale `e` cannot be removed");

			const lockedP = await posTerminalBridge.executeSbPilotCommand(
				{ sagaId: "s-lock-p", operation: "sale", amountKopecks: 150000 },
				{ sbPilotPath: fakeExe, workDir: tmpDir },
				{
					existsSyncFn: () => true,
					unlinkSyncFn: (target) => {
						if (target === pPath) {
							const err = new Error("permission denied");
							err.code = "EPERM";
							throw err;
						}
					},
					execFileAsyncFn: async () => {
						execCalls += 1;
					},
				},
			);
			assert.equal(lockedP.approved, false);
			assert.equal(lockedP.hostCode, "STALE_FILE_LOCKED");
			assert.equal(execCalls, 0, "sb_pilot.exe must not run when stale `p` cannot be removed");

			// ENOENT race is tolerated cleanly
			const enoentRes = await posTerminalBridge.executeSbPilotCommand(
				{ sagaId: "s-enoent", operation: "sale", amountKopecks: 150000 },
				{ sbPilotPath: fakeExe, workDir: tmpDir },
				{
					existsSyncFn: () => true,
					unlinkSyncFn: () => {
						const err = new Error("gone");
						err.code = "ENOENT";
						throw err;
					},
					execFileAsyncFn: async () => {
						execCalls += 1;
					},
				},
			);
			assert.equal(execCalls, 1);
			assert.equal(enoentRes.approved, true);
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("downloadUpdateArtifactWithResume rejects unsigned artifacts and partial signature params (fail-closed)", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b422-upd-"));
		try {
			const payloadBuf = Buffer.from("DENTE-SIGNED-UPDATE-BINARY-V2");
			const expectedSha256 = crypto.createHash("sha256").update(payloadBuf).digest("hex");
			const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
			const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
			const validSig = crypto.sign(null, Buffer.from(expectedSha256, "utf8"), privateKey).toString("base64");
			const destPath = path.join(tmpDir, "setup.exe");
			const partPath = `${destPath}.part`;

			const makeFetch = () => async () => ({
				status: 200,
				headers: { get: (k) => (k.toLowerCase() === "content-length" ? String(payloadBuf.length) : null) },
				body: Readable.toWeb(Readable.from([payloadBuf])),
			});

			// Neither signature nor publicKey
			const missingBoth = await updater.downloadUpdateArtifactWithResume({
				url: "https://updates.dente.local/setup.exe",
				destPath,
				expectedSha256,
				fetchImpl: makeFetch(),
			});
			assert.equal(missingBoth.ok, false);
			assert.equal(missingBoth.code, "SIGNATURE_REQUIRED");
			assert.equal(fs.existsSync(destPath), false);
			assert.equal(fs.existsSync(partPath), false);

			// Only signatureBase64
			const missingKey = await updater.downloadUpdateArtifactWithResume({
				url: "https://updates.dente.local/setup.exe",
				destPath,
				expectedSha256,
				signatureBase64: validSig,
				fetchImpl: makeFetch(),
			});
			assert.equal(missingKey.ok, false);
			assert.equal(missingKey.code, "SIGNATURE_REQUIRED");
			assert.equal(fs.existsSync(destPath), false);

			// Signed artifact succeeds
			const signedOk = await updater.downloadUpdateArtifactWithResume({
				url: "https://updates.dente.local/setup.exe",
				destPath,
				expectedSha256,
				signatureBase64: validSig,
				publicKeyPem,
				fetchImpl: makeFetch(),
			});
			assert.equal(signedOk.ok, true);
			assert.deepEqual(await fsp.readFile(destPath), payloadBuf);
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("checkForDesktopUpdates blocks semver downgrade unless allowRollback=true", async () => {
		const fakeApp = { getVersion: () => "2.1.0" };
		const downgrade = await updater.checkForDesktopUpdates(fakeApp, {
			autoUpdater: { checkForUpdates: async () => ({ updateInfo: { version: "2.0.9" } }) },
		});
		assert.equal(downgrade.updateAvailable, false);

		const same = await updater.checkForDesktopUpdates(fakeApp, {
			autoUpdater: { checkForUpdates: async () => ({ updateInfo: { version: "2.1.0" } }) },
		});
		assert.equal(same.updateAvailable, false);

		const preDowngrade = await updater.checkForDesktopUpdates(fakeApp, {
			autoUpdater: { checkForUpdates: async () => ({ updateInfo: { version: "2.1.0-beta.1" } }) },
		});
		assert.equal(preDowngrade.updateAvailable, false);

		const upgrade = await updater.checkForDesktopUpdates(fakeApp, {
			autoUpdater: { checkForUpdates: async () => ({ updateInfo: { version: "2.2.0" } }) },
		});
		assert.equal(upgrade.updateAvailable, true);

		const explicitRollback = await updater.checkForDesktopUpdates(fakeApp, {
			allowRollback: true,
			autoUpdater: { checkForUpdates: async () => ({ updateInfo: { version: "2.0.9" } }) },
		});
		assert.equal(explicitRollback.updateAvailable, true);
	});

	it("denteHwAgentServer sets requestTimeout >= 95000, blocks demo/wildcard *.dentecrm.ru origins, and guards /api/hw/kkt body & SSRF", async () => {
		const token = "b422-hw-agent-token-0123456789";
		const agent = await denteHwAgentServer.startDenteHwAgentServer({ port: 0, pairingToken: token });
		try {
			assert.ok(agent.server.requestTimeout >= 95_000, `Expected requestTimeout >= 95000, got ${agent.server.requestTimeout}`);

			// Origin allowlist checks
			for (const denied of [
				"https://demo.dentecrm.ru",
				"https://evil.dentecrm.ru",
				"https://pay.dentecrm.ru",
				"https://updates.dentecrm.ru",
				"http://app.dentecrm.ru",
				"https://lan.dentecrm.ru",
			]) {
				assert.equal(denteHwAgentServer.isAllowedOrigin(denied), false, `Must reject ${denied}`);
				const res = await fetch(`${agent.baseUrl}/health`, { headers: { origin: denied } });
				assert.equal(res.status, 403, `HTTP must reject origin ${denied}`);
			}
			for (const allowed of [
				"https://app.dentecrm.ru",
				"https://dente.local:4443",
				"https://server.abc123.lan.dentecrm.ru:4443",
				"http://127.0.0.1:5173",
				"http://localhost:5173",
			]) {
				assert.equal(denteHwAgentServer.isAllowedOrigin(allowed), true, `Must allow ${allowed}`);
			}

			// KKT host & body validation
			const headers = { "content-type": "application/json", "x-dente-agent-token": token };
			for (const badHost of ["8.8.8.8", "169.254.169.254", "0.0.0.0", "172.15.0.1", "172.32.0.1", "evil.example", "fe80::1", "::ffff:8.8.8.8"]) {
				assert.equal(denteHwAgentServer.isAllowedKktHost(badHost), false, `Must block KKT host ${badHost}`);
				const r = await fetch(`${agent.baseUrl}/api/hw/kkt`, {
					method: "POST",
					headers,
					body: JSON.stringify({ host: badHost, port: 16732, protocol: "atol", payloadJson: {} }),
				});
				assert.equal(r.status, 403);
				assert.equal((await r.json()).errorCode, "KKT_HOST_FORBIDDEN");
			}
			for (const okHost of ["127.0.0.1", "localhost", "::1", "::ffff:127.0.0.1", "10.0.0.5", "172.16.0.10", "172.31.255.1", "192.168.1.55", "dente.local", "fd00::1"]) {
				assert.equal(denteHwAgentServer.isAllowedKktHost(okHost), true, `Must allow KKT host ${okHost}`);
			}

			for (const badPayload of [
				[],
				{ host: "127.0.0.1", port: 0 },
				{ host: "127.0.0.1", port: 70000 },
				{ host: "127.0.0.1", port: "16732" },
				{ host: "127.0.0.1", port: 16732, protocol: "unknown_kkt" },
				{ host: "127.0.0.1", port: 16732, timeoutMs: 50 },
				{ host: "127.0.0.1", port: 16732, payloadJson: 12345 },
			]) {
				const r = await fetch(`${agent.baseUrl}/api/hw/kkt`, {
					method: "POST",
					headers,
					body: JSON.stringify(badPayload),
				});
				assert.equal(r.status, 400, `Expected 400 for payload ${JSON.stringify(badPayload)}`);
			}
		} finally {
			await agent.close();
		}
	});
});
