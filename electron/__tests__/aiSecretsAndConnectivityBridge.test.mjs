import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import aiSecretsBridge from "../src/aiSecretsAndConnectivityBridge.cjs";

async function readSealedVaultBytes(filePath) {
	return fs.promises.readFile(filePath);
}

function createMockSafeStorage() {
	return {
		isEncryptionAvailable() {
			return true;
		},
		encryptString(plaintext) {
			return Buffer.from(`DPAPI::${Buffer.from(plaintext, "utf8").toString("base64")}`, "utf8");
		},
		decryptString(buf) {
			const raw = buf.toString("utf8");
			assert.ok(raw.startsWith("DPAPI::"));
			return Buffer.from(raw.slice("DPAPI::".length), "base64").toString("utf8");
		},
	};
}

test("Electron DPAPI AI secret sealing never leaks keys to renderer and hydrates only main-process childEnv", async () => {
	const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-ai-seal-"));
	try {
		const rawSecret = "AIzaSyD-REAL-TEST-SECRET-KEY-987654";

		// Fail-closed without DPAPI safeStorage
		assert.throws(
			() =>
				aiSecretsBridge.saveSealedAiProviderKey(
					{ providerId: "gemini", apiKey: rawSecret },
					{ userDataDir: vaultRoot, safeStorage: null },
				),
			/DPAPI|safeStorage/i,
		);

		const mockSafe = createMockSafeStorage();
		const saveResult = aiSecretsBridge.saveSealedAiProviderKey(
			{ providerId: "gemini", apiKey: rawSecret },
			{ userDataDir: vaultRoot, safeStorage: mockSafe },
		);
		assert.equal(saveResult.ok, true);
		assert.equal(saveResult.configured, true);
		assert.equal(JSON.stringify(saveResult).indexOf(rawSecret), -1);

		// Encrypted disk file must not contain plaintext key
		const sealedBytes = await readSealedVaultBytes(
			path.join(vaultRoot, aiSecretsBridge.AI_KEYS_FILE_NAME),
		);
		assert.equal(sealedBytes.subarray(0, 8).toString("ascii"), "DENTEAI1");
		assert.equal(sealedBytes.indexOf(Buffer.from(rawSecret, "utf8")), -1);

		// Renderer status check must NEVER expose raw API key
		const statuses = aiSecretsBridge.getSealedAiProviderKeyStatuses({
			userDataDir: vaultRoot,
			safeStorage: mockSafe,
		});
		assert.equal(statuses.configuredCount, 1);
		assert.equal(statuses.providers[0].providerId, "gemini");
		assert.equal(JSON.stringify(statuses).indexOf(rawSecret), -1);

		// Main-process embedded API childEnv receives decrypted env vars
		const childEnv = aiSecretsBridge.loadSealedAiKeysForServerEnv(vaultRoot, {
			safeStorage: mockSafe,
		});
		assert.equal(childEnv.GEMINI_API_KEY, rawSecret);

		// Delete removes key cleanly
		const delRes = aiSecretsBridge.deleteSealedAiProviderKey("gemini", {
			userDataDir: vaultRoot,
			safeStorage: mockSafe,
		});
		assert.equal(delRes.removed, true);
		assert.equal(
			aiSecretsBridge.getSealedAiProviderKeyStatuses({
				userDataDir: vaultRoot,
				safeStorage: mockSafe,
			}).configuredCount,
			0,
		);

		// Encryption mode mismatch must fail closed
		const aiFilePath = path.join(vaultRoot, aiSecretsBridge.AI_KEYS_FILE_NAME);
		const validAiBytes = await readSealedVaultBytes(aiFilePath);
		const wrongModeBytes = Buffer.from(validAiBytes);
		wrongModeBytes[8] = 99;
		fs.writeFileSync(aiFilePath, wrongModeBytes);
		const mismatchStatus = aiSecretsBridge.getSealedAiProviderKeyStatuses({
			userDataDir: vaultRoot,
			safeStorage: mockSafe,
		});
		assert.equal(mismatchStatus.configuredCount, 0);
		assert.match(mismatchStatus.error || "", /mode mismatch/i);
		fs.writeFileSync(aiFilePath, validAiBytes);

		// Atomic write failure must clean up orphaned .tmp files and preserve existing sealed AI keys
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_AI_KEYS_FSYNC_FAIL");
		};
		try {
			assert.throws(
				() =>
					aiSecretsBridge.saveSealedAiProviderKey(
						{ providerId: "openai", apiKey: "sk-proj-synthetic-key-1234567890" },
						{ userDataDir: vaultRoot, safeStorage: mockSafe },
					),
				/SIMULATED_AI_KEYS_FSYNC_FAIL/,
			);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		assert.deepEqual(
			fs.readdirSync(vaultRoot),
			[aiSecretsBridge.AI_KEYS_FILE_NAME],
			"No orphaned .tmp or .tmp-* file may remain after fsync failure",
		);
		assert.deepEqual(await readSealedVaultBytes(aiFilePath), validAiBytes);

		// triggerLoopbackManifestSync scrubs secrets from fetch error messages
		const syncErrRes = await aiSecretsBridge.triggerLoopbackManifestSync({
			loopbackUrl: "http://127.0.0.1:4100",
			fetchFn: async () => {
				throw new Error(`fetch failed with ${rawSecret} Bearer secretTok999`);
			},
		});
		assert.equal(syncErrRes.synced, false);
		assert.equal(syncErrRes.errorMessage.includes(rawSecret), false);
		assert.equal(syncErrRes.errorMessage.includes("secretTok999"), false);

		// Error messages must scrub accidental key-like fragments
		const scrubbed = aiSecretsBridge.scrubSecretLikeText(
			`Upstream failed with ${rawSecret} and Bearer tok_12345`,
		);
		assert.equal(scrubbed.includes(rawSecret), false);
		assert.equal(scrubbed.includes("tok_12345"), false);

		// Gateway env defaults keep direct provider fallback OFF by default
		const defaultGwEnv = aiSecretsBridge.resolveAiGatewayEnvDefaults({ env: {} });
		assert.equal(defaultGwEnv.DENTE_AI_ALLOW_DIRECT_FALLBACK, "0");
		assert.equal("DENTE_AI_GATEWAY_URL" in defaultGwEnv, false);

		const configuredGwEnv = aiSecretsBridge.resolveAiGatewayEnvDefaults({
			aiGatewayUrl: "https://relay.dentecrm.ru",
			allowDirectFallback: false,
			env: {},
		});
		assert.equal(configuredGwEnv.DENTE_AI_GATEWAY_URL, "https://relay.dentecrm.ru");
		assert.equal(configuredGwEnv.DENTE_AI_ALLOW_DIRECT_FALLBACK, "0");

		const enabledFallbackEnv = aiSecretsBridge.resolveAiGatewayEnvDefaults({
			env: { DENTE_AI_ALLOW_DIRECT_FALLBACK: "1" },
		});
		assert.equal(enabledFallbackEnv.DENTE_AI_ALLOW_DIRECT_FALLBACK, "1");
	} finally {
		fs.rmSync(vaultRoot, { recursive: true, force: true });
	}
});

test("Electron STT storage path stays isolated in app_data/models/stt outside backups and updater slots", () => {
	const userDataRoot = path.join("C:", "Users", "Doctor", "AppData", "Roaming", "DenteCRM");
	const appData = aiSecretsBridge.resolveDesktopAppDataDir(userDataRoot);
	const sttStorage = aiSecretsBridge.resolveDesktopSttModelsDir(userDataRoot);
	assert.equal(appData, path.join(userDataRoot, "app_data"));
	assert.equal(sttStorage, path.join(userDataRoot, "app_data", "models", "stt"));
	assert.equal(sttStorage.indexOf("backups"), -1);
	assert.equal(sttStorage.indexOf("slot_a"), -1);
	assert.equal(sttStorage.indexOf("slot_b"), -1);
});

test("Electron online connectivity watcher triggers ModelManifestV2 sync on offline -> online transition", async () => {
	let syncCalls = 0;
	const server = http.createServer((req, res) => {
		if (req.url === "/api/ai/models/network-online" && req.method === "POST") {
			syncCalls += 1;
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true, syncResult: { synced: true, manifestSeq: 12 } }));
			return;
		}
		res.writeHead(404);
		res.end();
	});

	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	const loopbackUrl = `http://127.0.0.1:${addr.port}`;

	try {
		let onlineState = false;
		const watcher = aiSecretsBridge.createOnlineManifestSyncWatcher({
			probeOnlineFn: async () => onlineState,
			onOnlineRecovered: async () => {
				await aiSecretsBridge.triggerLoopbackManifestSync({ loopbackUrl });
			},
		});

		const first = await watcher.checkOnce();
		assert.equal(first.online, false);
		assert.equal(first.triggeredSync, false);
		assert.equal(syncCalls, 0);

		onlineState = true;
		const second = await watcher.checkOnce();
		assert.equal(second.online, true);
		assert.equal(second.triggeredSync, true);
		assert.equal(syncCalls, 1);

		// Staying online does not spam redundant reconnect triggers
		const third = await watcher.checkOnce();
		assert.equal(third.online, true);
		assert.equal(third.triggeredSync, false);
		assert.equal(syncCalls, 1);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
});
