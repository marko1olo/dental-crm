import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import test from "node:test";
import sttRunnerMod from "../src/stt/sttRunner.cjs";
import sttCatalogMod from "../src/stt/sttCatalog.cjs";
import lanBeaconMod from "../src/lanBeaconDesktopBridge.cjs";
import ipcSchemasMod from "../src/ipcSchemas.cjs";
import supervisorRuntimeMod from "../src/supervisorRuntimeHelpers.cjs";
import printerBridgeMod from "../src/printerAndSerialBridge.cjs";
import aiSecretsBridge from "../src/aiSecretsAndConnectivityBridge.cjs";
import supervisor from "../src/embeddedServerSupervisor.cjs";

function makeFakeChild() {
	const child = new EventEmitter();
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	child.stdin = { write: () => true, end: () => {} };
	child.pid = 424242;
	child.killed = false;
	child.kill = () => {
		child.killed = true;
		return true;
	};
	return child;
}

function speechBuffer() {
	const samples = 1600; // 100ms @ 16kHz
	const buf = Buffer.alloc(samples * 2);
	for (let i = 0; i < samples; i++) buf.writeInt16LE(3000, i * 2);
	return buf;
}

test("STT timeout tears down stdout/error listeners (no leak across repeated cycles)", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s58-stt-"));
	const catalog = sttCatalogMod;
	for (const packId of ["gigaam-v3-e2e-ctc-int8", "silero-vad-v5"]) {
		const pkg = catalog.getSttPackageById(packId, catalog.DEFAULT_STT_CATALOG);
		if (!pkg) continue;
		const packDir = path.join(storageRoot, path.basename(pkg.id));
		fs.mkdirSync(packDir, { recursive: true });
		fs.writeFileSync(path.join(packDir, path.basename(pkg.entryFileName)), "fixture");
	}
	const children = [];
	const runner = new sttRunnerMod.LocalSttRunner({
		storageRoot,
		binaryPath: "fake-sherpa-onnx",
		spawnFn: () => {
			const c = makeFakeChild();
			children.push(c);
			return c;
		},
		idleUnloadMs: 50,
	});

	const pending = runner.transcribePcm16({ pcm16LeBuffer: speechBuffer(), isOnline: false, rfOnly: true, preferCloudOnline: false });
	t.mock.timers.tick(15_000);
	await assert.rejects(pending, /STT_WORKER_TIMEOUT/);
	const firstChild = children[0];

	assert.ok(firstChild, "worker must have been spawned");
	assert.equal(firstChild.stdout.listenerCount("data"), 0, "stdout data listener must be removed on timeout");
	assert.equal(firstChild.listenerCount("error"), 0, "error listener must be removed on timeout");

	// second cycle: worker was killed -> respawn; no accumulated listeners on the new child
	const pending2 = runner.transcribePcm16({ pcm16LeBuffer: speechBuffer(), isOnline: false, rfOnly: true, preferCloudOnline: false });
	t.mock.timers.tick(15_000);
	await assert.rejects(pending2, /STT_WORKER_TIMEOUT/);
	const secondChild = children[1];
	assert.ok(secondChild, "second cycle must respawn after kill");
	assert.equal(secondChild.stdout.listenerCount("data"), 0);
	runner.dispose();
});

test("isLoopbackOrPrivateUrl allowlists loopback/RFC1918 only", () => {
	assert.ok(lanBeaconMod.isLoopbackOrPrivateUrl("http://127.0.0.1:5173/ingest-stream"));
	assert.ok(lanBeaconMod.isLoopbackOrPrivateUrl("http://localhost:9000/x"));
	assert.ok(lanBeaconMod.isLoopbackOrPrivateUrl("http://192.168.1.10/api"));
	assert.ok(lanBeaconMod.isLoopbackOrPrivateUrl("http://10.0.0.5"));
	assert.ok(lanBeaconMod.isLoopbackOrPrivateUrl("http://172.16.3.4"));
	assert.ok(!lanBeaconMod.isLoopbackOrPrivateUrl("https://evil.example.com/collect"));
	assert.ok(!lanBeaconMod.isLoopbackOrPrivateUrl("http://8.8.8.8/"));
	assert.ok(!lanBeaconMod.isLoopbackOrPrivateUrl("http://127.0.0.1.nip.io/"));
	assert.ok(!lanBeaconMod.isLoopbackOrPrivateUrl("file:///etc/passwd"));
	assert.ok(!lanBeaconMod.isLoopbackOrPrivateUrl("not a url"));
});

test("migration-extract schema: no passthrough, ingestUrl allowlisted", () => {
	const schema = ipcSchemasMod.ipcSchemas["dente:migration-extract-to-local-ndjson"];
	const ok = schema.parse({
		outputDir: "C:/tmp/out",
		ingestUrl: "http://127.0.0.1:8080/ingest-stream",
		authToken: "tok",
	});
	assert.equal(ok.ingestUrl, "http://127.0.0.1:8080/ingest-stream");
	assert.throws(() => schema.parse({ ingestUrl: "https://evil.example.com/collect" }));
	// unknown fields are stripped, not forwarded to the bridge
	const stripped = schema.parse({ rogueField: "x", tables: ["t1"] });
	assert.equal(stripped.rogueField, undefined);
});

test("restore-bak schema: serverInstance shape allowlist", () => {
	const schema = ipcSchemasMod.ipcSchemas["dente:migration-restore-bak-localdb"];
	assert.equal(schema.parse({ bakPath: "C:/b.bak" }).serverInstance, undefined);
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "(localdb)\\MSSQLLocalDB" }).serverInstance, "(localdb)\\MSSQLLocalDB");
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "SQLHOST\\SQL2019" }).serverInstance, "SQLHOST\\SQL2019");
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "127.0.0.1,1433" }).serverInstance, "127.0.0.1,1433");
	assert.throws(() => schema.parse({ bakPath: "C:/b.bak", serverInstance: "remotehost -E -Q evil" }));
	assert.throws(() => schema.parse({ bakPath: "C:/b.bak", serverInstance: "/? /o:log.txt" }));
});

test("writeRuntimeConfig persists atomically, reads back, and cleans up .tmp-* on fsync failure", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s58-runtime-"));
	try {
		const file = path.join(dir, "runtime.json");
		supervisorRuntimeMod.writeRuntimeConfig(file, { loopbackPort: 5173 });
		assert.equal(supervisorRuntimeMod.readRuntimeConfig(file).loopbackPort, 5173);
		supervisorRuntimeMod.writeRuntimeConfig(file, { engine: "embedded_pg18" });
		const reread = supervisorRuntimeMod.readRuntimeConfig(file);
		assert.equal(reread.loopbackPort, 5173);
		assert.equal(reread.engine, "embedded_pg18");
		assert.deepEqual(fs.readdirSync(dir), ["runtime.json"], "no tmp files may survive a successful write");

		const origContent = fs.readFileSync(file, "utf8");
		const origFsyncSync = fs.fsyncSync;
		fs.fsyncSync = () => {
			throw new Error("SIMULATED_RUNTIME_FSYNC_FAIL");
		};
		try {
			const failed = supervisorRuntimeMod.writeRuntimeConfig(file, { loopbackPort: 9999 });
			assert.equal(failed, null);
		} finally {
			fs.fsyncSync = origFsyncSync;
		}
		assert.equal(fs.readFileSync(file, "utf8"), origContent);
		assert.deepEqual(fs.readdirSync(dir), ["runtime.json"], "no .tmp-* files may survive fsync failure");
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("escapeHtml neutralizes markup in print form parameters", () => {
	assert.equal(printerBridgeMod.escapeHtml('<script>alert("x")</script>'), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
	assert.equal(printerBridgeMod.escapeHtml("Чек №42 & итого <0"), "Чек №42 &amp; итого &lt;0");
});

function makeStubApiSpawn(captured) {
	return (_cmd, args, opts) => {
		captured.push({ args: [...args], env: { ...opts.env } });
		const emitter = new EventEmitter();
		emitter.pid = 51515;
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

function withPatchedEnv(patch, fn) {
	const saved = new Map();
	for (const key of Object.keys(patch)) {
		saved.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined);
		if (patch[key] === undefined) {
			delete process.env[key];
		} else {
			process.env[key] = patch[key];
		}
	}
	return Promise.resolve()
		.then(fn)
		.finally(() => {
			for (const [key, prev] of saved.entries()) {
				if (prev === undefined) delete process.env[key];
				else process.env[key] = prev;
			}
		});
}

test("scrubPlatformProviderEnvKeys removes provider keys case-insensitively without mutating source", () => {
	const source = {
		PATH: "/usr/bin",
		GEMINI_API_KEY: "syn-gem",
		gemini_api_key: "syn-gem-lower",
		OPENAI_API_KEY: "syn-oai",
		ANTHROPIC_API_KEY: "syn-ant",
		GROQ_API_KEY: "syn-groq",
		YANDEX_API_KEY: "syn-ya",
		YANDEX_FOLDER_ID: "b1g-test",
		SALUTESPEECH_API_KEY: "syn-salute",
		GIGACHAT_API_KEY: "syn-giga",
		DEEPGRAM_API_KEY: "syn-dg",
		CLOUDFLARE_API_TOKEN: "syn-cf",
		DENTAL_SPEECH_POLISH_API_KEY: "syn-pol",
		CUSTOM_CLINIC_FLAG: "keep-me",
	};
	const { env, scrubbedKeys } = aiSecretsBridge.scrubPlatformProviderEnvKeys(source);
	assert.equal(source.GEMINI_API_KEY, "syn-gem");
	assert.equal(env.PATH, "/usr/bin");
	assert.equal(env.CUSTOM_CLINIC_FLAG, "keep-me");
	for (const key of Object.keys(source)) {
		if (key !== "PATH" && key !== "CUSTOM_CLINIC_FLAG") {
			assert.equal(key in env, false, `${key} must be scrubbed`);
			assert.ok(scrubbedKeys.includes(key), `${key} must be reported in scrubbedKeys`);
		}
	}
});

test("ensureManagedApiStarted scrubs inherited provider keys in packaged/prod builds unless direct fallback is enabled", async () => {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s58-envscrub-"));
	const fakeEntry = path.join(tmpDir, "server.js");
	fs.writeFileSync(fakeEntry, "// stub api\n", "utf8");
	const mockSafeStorage = {
		isEncryptionAvailable: () => true,
		encryptString: (text) => Buffer.from(`DPAPI::${Buffer.from(text, "utf8").toString("base64")}`, "utf8"),
		decryptString: (buf) => Buffer.from(buf.toString("utf8").slice("DPAPI::".length), "base64").toString("utf8"),
	};
	aiSecretsBridge.saveSealedAiProviderKey(
		{ providerId: "openai", apiKey: "syn-clinic-byok-openai-key" },
		{ userDataDir: tmpDir, safeStorage: mockSafeStorage },
	);

	try {
		await withPatchedEnv(
			{
				NODE_ENV: "development",
				DENTE_AI_ALLOW_DIRECT_FALLBACK: undefined,
				GEMINI_API_KEY: "syn-platform-gem",
				OPENAI_API_KEY: "syn-platform-oai",
				ANTHROPIC_API_KEY: "syn-platform-ant",
				GROQ_API_KEY: "syn-platform-groq",
				YANDEX_API_KEY: "syn-platform-ya",
				YANDEX_FOLDER_ID: "syn-platform-folder",
				SALUTESPEECH_API_KEY: "syn-platform-salute",
				GIGACHAT_API_KEY: "syn-platform-giga",
				KEEP_SAFE_ENV: "preserved-ok",
			},
			async () => {
				// 1. Packaged build without direct fallback scrubs inherited platform keys
				const packagedSpawns = [];
				await supervisor.ensureManagedApiStarted({
					apiBaseUrl: "http://127.0.0.1:49981",
					apiEntryPath: fakeEntry,
					isPackaged: true,
					startupTimeoutMs: 50,
					spawnFn: makeStubApiSpawn(packagedSpawns),
				});
				assert.equal(packagedSpawns.length, 1);
				const pkgEnv = packagedSpawns[0].env;
				assert.equal(pkgEnv.DENTE_AI_ALLOW_DIRECT_FALLBACK, "0");
				assert.equal(pkgEnv.KEEP_SAFE_ENV, "preserved-ok");
				for (const leaked of [
					"GEMINI_API_KEY",
					"OPENAI_API_KEY",
					"ANTHROPIC_API_KEY",
					"GROQ_API_KEY",
					"YANDEX_API_KEY",
					"YANDEX_FOLDER_ID",
					"SALUTESPEECH_API_KEY",
					"GIGACHAT_API_KEY",
				]) {
					assert.equal(leaked in pkgEnv, false, `Packaged childEnv must NOT leak ${leaked}`);
				}
				assert.equal(process.env.GEMINI_API_KEY, "syn-platform-gem", "process.env itself must not be mutated");

				// 2. Packaged build still hydrates explicit clinic-entered DPAPI BYOK key while scrubbing platform keys
				const byokSpawns = [];
				await supervisor.ensureManagedApiStarted({
					apiBaseUrl: "http://127.0.0.1:49982",
					apiEntryPath: fakeEntry,
					userDataDir: tmpDir,
					safeStorage: mockSafeStorage,
					isPackaged: true,
					startupTimeoutMs: 50,
					spawnFn: makeStubApiSpawn(byokSpawns),
				});
				assert.equal(byokSpawns.length, 1);
				assert.equal("GEMINI_API_KEY" in byokSpawns[0].env, false);
				assert.equal(byokSpawns[0].env.OPENAI_API_KEY, "syn-clinic-byok-openai-key");

				// 3. Explicit allowDirectFallback=true preserves inherited keys even in packaged mode
				const fallbackSpawns = [];
				await supervisor.ensureManagedApiStarted({
					apiBaseUrl: "http://127.0.0.1:49983",
					apiEntryPath: fakeEntry,
					isPackaged: true,
					allowDirectFallback: true,
					startupTimeoutMs: 50,
					spawnFn: makeStubApiSpawn(fallbackSpawns),
				});
				assert.equal(fallbackSpawns.length, 1);
				assert.equal(fallbackSpawns[0].env.DENTE_AI_ALLOW_DIRECT_FALLBACK, "1");
				assert.equal(fallbackSpawns[0].env.GEMINI_API_KEY, "syn-platform-gem");

				// 4. Dev mode preserves inherited keys
				const devSpawns = [];
				await supervisor.ensureManagedApiStarted({
					apiBaseUrl: "http://127.0.0.1:49984",
					apiEntryPath: fakeEntry,
					isDev: true,
					startupTimeoutMs: 50,
					spawnFn: makeStubApiSpawn(devSpawns),
				});
				assert.equal(devSpawns.length, 1);
				assert.equal(devSpawns[0].env.GEMINI_API_KEY, "syn-platform-gem");
				assert.equal(devSpawns[0].env.YANDEX_FOLDER_ID, "syn-platform-folder");
			},
		);

		// 5. NODE_ENV=production without explicit isPackaged defaults to scrubbing
		await withPatchedEnv(
			{
				NODE_ENV: "production",
				DENTE_AI_ALLOW_DIRECT_FALLBACK: undefined,
				GEMINI_API_KEY: "syn-prod-gem",
				GROQ_API_KEY: "syn-prod-groq",
			},
			async () => {
				const prodSpawns = [];
				await supervisor.ensureManagedApiStarted({
					apiBaseUrl: "http://127.0.0.1:49985",
					apiEntryPath: fakeEntry,
					startupTimeoutMs: 50,
					spawnFn: makeStubApiSpawn(prodSpawns),
				});
				assert.equal(prodSpawns.length, 1);
				assert.equal("GEMINI_API_KEY" in prodSpawns[0].env, false);
				assert.equal("GROQ_API_KEY" in prodSpawns[0].env, false);
			},
		);
	} finally {
		await supervisor.stopManagedServices();
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
});
