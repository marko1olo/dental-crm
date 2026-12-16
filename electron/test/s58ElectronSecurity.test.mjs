import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { LocalSttRunner } = require("../src/stt/sttRunner.cjs");
const { isLoopbackOrPrivateUrl } = require("../src/lanBeaconDesktopBridge.cjs");
const { ipcSchemas } = require("../src/ipcSchemas.cjs");
const {
	writeRuntimeConfig,
	readRuntimeConfig,
} = require("../src/supervisorRuntimeHelpers.cjs");
const { escapeHtml } = require("../src/printerAndSerialBridge.cjs");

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
	const catalog = require("../src/stt/sttCatalog.cjs");
	for (const packId of ["gigaam-v3-e2e-ctc-int8", "silero-vad-v5"]) {
		const pkg = catalog.getSttPackageById(packId, catalog.DEFAULT_STT_CATALOG);
		if (!pkg) continue;
		const packDir = path.join(storageRoot, path.basename(pkg.id));
		fs.mkdirSync(packDir, { recursive: true });
		fs.writeFileSync(path.join(packDir, path.basename(pkg.entryFileName)), "fixture");
	}
	const children = [];
	const runner = new LocalSttRunner({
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
	assert.ok(isLoopbackOrPrivateUrl("http://127.0.0.1:5173/ingest-stream"));
	assert.ok(isLoopbackOrPrivateUrl("http://localhost:9000/x"));
	assert.ok(isLoopbackOrPrivateUrl("http://192.168.1.10/api"));
	assert.ok(isLoopbackOrPrivateUrl("http://10.0.0.5"));
	assert.ok(isLoopbackOrPrivateUrl("http://172.16.3.4"));
	assert.ok(!isLoopbackOrPrivateUrl("https://evil.example.com/collect"));
	assert.ok(!isLoopbackOrPrivateUrl("http://8.8.8.8/"));
	assert.ok(!isLoopbackOrPrivateUrl("http://127.0.0.1.nip.io/"));
	assert.ok(!isLoopbackOrPrivateUrl("file:///etc/passwd"));
	assert.ok(!isLoopbackOrPrivateUrl("not a url"));
});

test("migration-extract schema: no passthrough, ingestUrl allowlisted", () => {
	const schema = ipcSchemas["dente:migration-extract-to-local-ndjson"];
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
	const schema = ipcSchemas["dente:migration-restore-bak-localdb"];
	assert.equal(schema.parse({ bakPath: "C:/b.bak" }).serverInstance, undefined);
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "(localdb)\\MSSQLLocalDB" }).serverInstance, "(localdb)\\MSSQLLocalDB");
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "SQLHOST\\SQL2019" }).serverInstance, "SQLHOST\\SQL2019");
	assert.equal(schema.parse({ bakPath: "C:/b.bak", serverInstance: "127.0.0.1,1433" }).serverInstance, "127.0.0.1,1433");
	assert.throws(() => schema.parse({ bakPath: "C:/b.bak", serverInstance: "remotehost -E -Q evil" }));
	assert.throws(() => schema.parse({ bakPath: "C:/b.bak", serverInstance: "/? /o:log.txt" }));
});

test("writeRuntimeConfig persists atomically and reads back", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-s58-runtime-"));
	const file = path.join(dir, "runtime.json");
	writeRuntimeConfig(file, { loopbackPort: 5173 });
	assert.equal(readRuntimeConfig(file).loopbackPort, 5173);
	writeRuntimeConfig(file, { engine: "embedded_pg18" });
	const reread = readRuntimeConfig(file);
	assert.equal(reread.loopbackPort, 5173);
	assert.equal(reread.engine, "embedded_pg18");
	const leftovers = fs.readdirSync(dir).filter((f) => f.includes(".tmp-"));
	assert.deepEqual(leftovers, [], "no tmp files may survive a successful write");
});

test("escapeHtml neutralizes markup in print form parameters", () => {
	assert.equal(escapeHtml('<script>alert("x")</script>'), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
	assert.equal(escapeHtml("Чек №42 & итого <0"), "Чек №42 &amp; итого &lt;0");
});
