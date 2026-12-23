import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import autoBackupVaultRunner from "../src/autoBackupVaultRunner.cjs";
import pg18Manager from "../src/pg18ProcessManager.cjs";
import {
	ElectronResourceLeaseArbitrator,
	resolveMemoryGovernorProfile,
} from "../src/resourceLeaseArbitrator.cjs";

test("autoBackupVaultRunner fails closed without CLINIC_ENCRYPTION_KEY and never emits plaintext .sql.gz", async () => {
	const vaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-vault-nokey-"));
	const prevKey = process.env.CLINIC_ENCRYPTION_KEY;
	delete process.env.CLINIC_ENCRYPTION_KEY;

	try {
		const resMissing = await autoBackupVaultRunner.runPgDumpStreamBackup({ vaultDir: vaultRoot });
		assert.equal(resMissing.success, false);
		assert.equal(resMissing.error.includes("CLINIC_ENCRYPTION_KEY"), true);
		assert.deepEqual(await autoBackupVaultRunner.listVaultBackups({ vaultDir: vaultRoot }), []);

		const resPlaceholder = await autoBackupVaultRunner.runPgDumpStreamBackup({
			vaultDir: vaultRoot,
			encryptionKey: "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET",
		});
		assert.equal(resPlaceholder.success, false);
		assert.deepEqual(await autoBackupVaultRunner.listVaultBackups({ vaultDir: vaultRoot }), []);
	} finally {
		if (prevKey !== undefined) process.env.CLINIC_ENCRYPTION_KEY = prevKey;
		fs.rmSync(vaultRoot, { recursive: true, force: true });
	}
});

test("autoBackupVaultRunner encrypts local pg_dump stream with AEAD AES-256-GCM + AuthTag and rejects tampering", async () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-vault-gcm-"));
	const fakeDumpScript = path.join(tmpRoot, "mock_pg_dump.cjs");
	const sampleSql = "-- PostgreSQL database dump\nCOPY public.patients FROM stdin;\n1\tTest\n\\.\n";
	fs.writeFileSync(
		fakeDumpScript,
		`process.stdout.write(${JSON.stringify(sampleSql)});\n`,
		"utf8",
	);

	const rawKey = "0123456789abcdef0123456789abcdef";
	try {
		const res = await autoBackupVaultRunner.runPgDumpStreamBackup({
			vaultDir: path.join(tmpRoot, "vault"),
			pgDumpPath: process.execPath,
			spawnFn: (_bin, _args, opts) => spawn(process.execPath, [fakeDumpScript], opts),
			pgPassword: "test-pg-password",
			encryptionKey: rawKey,
		});

		assert.equal(res.success, true, res.error);
		assert.equal(res.encryption, "aes-256-gcm");
		assert.ok(res.fileName.endsWith(".sql.gz.enc"));

		const encrypted = fs.readFileSync(res.filePath);
		assert.deepEqual(
			encrypted.subarray(0, autoBackupVaultRunner.VAULT_MAGIC.length),
			autoBackupVaultRunner.VAULT_MAGIC,
		);

		const ivStart = autoBackupVaultRunner.VAULT_MAGIC.length;
		const cipherStart = ivStart + autoBackupVaultRunner.VAULT_GCM_IV_BYTES;
		const tagStart = encrypted.length - autoBackupVaultRunner.VAULT_GCM_TAG_BYTES;
		const iv = encrypted.subarray(ivStart, cipherStart);
		const ciphertext = encrypted.subarray(cipherStart, tagStart);
		const authTag = encrypted.subarray(tagStart);

		const decipher = crypto.createDecipheriv(
			"aes-256-gcm",
			Buffer.from(rawKey, "utf8"),
			iv,
		);
		decipher.setAuthTag(authTag);
		const gunzipped = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
		const plaintext = zlib.gunzipSync(gunzipped).toString("utf8");
		assert.equal(plaintext, sampleSql);

		// Flip a byte in ciphertext and prove GCM AuthTag fails authentication
		const tampered = Buffer.from(ciphertext);
		tampered[0] = tampered[0] ^ 0xff;
		const badDecipher = crypto.createDecipheriv(
			"aes-256-gcm",
			Buffer.from(rawKey, "utf8"),
			iv,
		);
		badDecipher.setAuthTag(authTag);
		assert.throws(() => {
			Buffer.concat([badDecipher.update(tampered), badDecipher.final()]);
		});
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("triggerApiBackup and runVaultBackupCycle call /api/settings/backup/create with staff token", async () => {
	const received = [];
	const srv = http.createServer((req, res) => {
		let body = "";
		req.on("data", (c) => {
			body += c;
		});
		req.on("end", () => {
			received.push({
				method: req.method,
				url: req.url,
				auth: req.headers.authorization,
				staffToken: req.headers["x-dente-staff-token"],
				body,
			});
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ success: true, format: "DENTETB2" }));
		});
	});

	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	const { port } = srv.address();
	try {
		const baseUrl = `http://127.0.0.1:${port}`;
		const res = await autoBackupVaultRunner.triggerApiBackup(baseUrl, "staff-tok-123");
		assert.equal(res.ok, true);
		assert.equal(received.length, 1);
		assert.equal(received[0].method, "POST");
		assert.equal(received[0].url, "/api/settings/backup/create");
		assert.equal(received[0].auth, "Bearer staff-tok-123");
		assert.equal(received[0].staffToken, undefined);
		assert.equal(received[0].body, "{}");

		const cycleRes = await autoBackupVaultRunner.runVaultBackupCycle({
			apiBaseUrl: () => baseUrl,
			authToken: () => "staff-tok-456",
		});
		assert.equal(cycleRes.success, true);
		assert.equal(cycleRes.mode, "api");
		assert.equal(received[1].url, "/api/settings/backup/create");
	} finally {
		await new Promise((r) => srv.close(r));
	}
});

test("G-08 4GB RAM Tier 0 Potato: PG18 dente-hdd.conf writes 128MB/15, backup uses gzip level 1 + <=15 MB/s throttle & defers to KKT/STT arbitrator", async () => {
	const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-g08-potato-"));
	const pgDataDir = path.join(tmpRoot, "pgdata");
	const fakeDumpScript = path.join(tmpRoot, "mock_pg_dump.cjs");
	fs.writeFileSync(fakeDumpScript, 'process.stdout.write("SELECT 1;\\n");\n', "utf8");

	try {
		const potatoProfile = resolveMemoryGovernorProfile({
			totalMemoryBytes: 4 * 1024 * 1024 * 1024,
			env: {},
		});
		assert.equal(potatoProfile.tier, "potato");
		assert.equal(potatoProfile.apiMaxOldSpaceMb, 640);
		assert.equal(potatoProfile.pg.sharedBuffers, "128MB");
		assert.equal(potatoProfile.pg.maxConnections, 15);

		const confPath = pg18Manager.applyHddPostgresConfig(pgDataDir, {
			port: 5432,
			host: "127.0.0.1",
			memoryTier: potatoProfile.tier,
			sharedBuffers: potatoProfile.pg.sharedBuffers,
			maxConnections: potatoProfile.pg.maxConnections,
			maintenanceWorkMem: potatoProfile.pg.maintenanceWorkMem,
			workMem: potatoProfile.pg.workMem,
			effectiveCacheSize: potatoProfile.pg.effectiveCacheSize,
			walBuffers: potatoProfile.pg.walBuffers,
		});
		const confSettings = new Map();
		for (const rawLine of fs.readFileSync(confPath, "utf8").split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("#")) continue;
			const sep = line.indexOf("=");
			if (sep <= 0) continue;
			confSettings.set(line.slice(0, sep).trim(), line.slice(sep + 1).trim());
		}
		assert.equal(confSettings.get("shared_buffers"), "128MB");
		assert.equal(confSettings.get("max_connections"), "15");
		assert.notEqual(confSettings.get("shared_buffers"), "256MB");
		assert.notEqual(confSettings.get("max_connections"), "25");

		const arbitrator = new ElectronResourceLeaseArbitrator(400);
		const kktLease = arbitrator.acquire({ workload: "kkt_fiscal", holderId: "kkt-0", requestedRamMb: 64 });
		const sttLease = arbitrator.acquire({ workload: "stt_on_device", holderId: "stt-0", requestedRamMb: 320 });
		assert.equal(kktLease.granted, true);
		assert.equal(sttLease.granted, true);

		// While Priority 0 KKT + Priority 2 STT hold RAM pool, backup MUST defer cleanly
		const deferred = await autoBackupVaultRunner.runPgDumpStreamBackup({
			vaultDir: path.join(tmpRoot, "vault"),
			memoryProfile: potatoProfile,
			resourceArbitrator: arbitrator,
			pgDumpPath: process.execPath,
			spawnFn: (_bin, _args, opts) => spawn(process.execPath, [fakeDumpScript], opts),
			encryptionKey: "0123456789abcdef0123456789abcdef",
		});
		assert.equal(deferred.success, false);
		assert.equal(deferred.paused, true);
		assert.equal(deferred.reason, "denied_higher_priority_active");

		// Once STT finishes, throttled backup succeeds with gzip level 1 and <= 15 MB/s
		arbitrator.release(sttLease.lease.leaseId);
		const okRes = await autoBackupVaultRunner.runPgDumpStreamBackup({
			vaultDir: path.join(tmpRoot, "vault"),
			memoryProfile: potatoProfile,
			resourceArbitrator: arbitrator,
			pgDumpPath: process.execPath,
			spawnFn: (_bin, _args, opts) => spawn(process.execPath, [fakeDumpScript], opts),
			encryptionKey: "0123456789abcdef0123456789abcdef",
		});
		assert.equal(okRes.success, true, okRes.error);
		assert.equal(okRes.memoryTier, "potato");
		assert.equal(okRes.gzipLevel, 1);
		assert.ok(okRes.throttleBytesPerSec <= 15 * 1024 * 1024);
		assert.equal(arbitrator.getSnapshot().activeLeases.some((l) => l.workload === "backup_vault"), false);
	} finally {
		fs.rmSync(tmpRoot, { recursive: true, force: true });
	}
});

test("08V §6 triggerOffsiteBackupAndDeltaPush runs for solo_local/server_host, skips client_workstation/cloud_saas, defers on KKT/STT or <400MB RAM, and guards re-entrancy", async () => {
	const received = [];
	let releaseSlowRequest = null;
	const srv = http.createServer((req, res) => {
		let body = "";
		req.on("data", (c) => {
			body += c;
		});
		req.on("end", () => {
			const record = {
				method: req.method,
				url: req.url,
				auth: req.headers.authorization,
				idempotencyKey: req.headers["idempotency-key"],
				body: body ? JSON.parse(body) : null,
			};
			received.push(record);
			if (record.body?.nodeId === "slow-node") {
				releaseSlowRequest = () => {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(JSON.stringify({ success: true, status: "ok", mode: "delta" }));
				};
				return;
			}
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ success: true, status: "ok", mode: record.body?.mode || "delta" }));
		});
	});

	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	const { port } = srv.address();
	const baseUrl = `http://127.0.0.1:${port}`;
	const healthyFreeMem = 2 * 1024 * 1024 * 1024;

	try {
		// 1. Strictly skip non-master roles (0 HTTP calls!)
		for (const nonMasterRole of ["client_workstation", "cloud_saas", "warm_standby"]) {
			const skipped = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
				nodeRole: nonMasterRole,
				apiBaseUrl: baseUrl,
				authToken: "owner-tok-1",
				freeMemoryBytes: healthyFreeMem,
			});
			assert.equal(skipped.skipped, true);
			assert.equal(skipped.reason, "role_not_master");
		}
		assert.equal(received.length, 0);

		// 2. Defer immediately when OS free RAM < 400 MB
		const lowRamRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "solo_local",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-1",
			freeMemoryBytes: 256 * 1024 * 1024,
		});
		assert.equal(lowRamRes.ok, false);
		assert.equal(lowRamRes.paused, true);
		assert.equal(lowRamRes.reason, "low_os_memory_under_400mb");
		assert.equal(received.length, 0);

		// 3. Defer cleanly when KKT + STT occupy priority lease budget
		const arbitrator = new ElectronResourceLeaseArbitrator(400);
		const kktLease = arbitrator.acquire({ workload: "kkt_fiscal", holderId: "kkt-1", requestedRamMb: 64 });
		const sttLease = arbitrator.acquire({ workload: "stt_on_device", holderId: "stt-1", requestedRamMb: 320 });
		const busyRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "server_host",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-1",
			resourceArbitrator: arbitrator,
			freeMemoryBytes: healthyFreeMem,
		});
		assert.equal(busyRes.ok, false);
		assert.equal(busyRes.paused, true);
		assert.equal(busyRes.reason, "denied_higher_priority_active");
		assert.equal(received.length, 0);
		arbitrator.release(sttLease.lease.leaseId);
		arbitrator.release(kktLease.lease.leaseId);

		// 4. Master roles (solo_local & server_host) push with UUID Idempotency-Key and <=15 MB/s throttle
		const soloRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "solo_local",
			nodeId: "clinic-solo-1",
			mode: "both",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-solo",
			resourceArbitrator: arbitrator,
			freeMemoryBytes: healthyFreeMem,
		});
		assert.equal(soloRes.ok, true);
		assert.ok(soloRes.throttleBytesPerSec <= 15 * 1024 * 1024);
		assert.equal(received.length, 1);
		assert.equal(received[0].url, "/api/settings/backup/offsite-push");
		assert.equal(received[0].auth, "Bearer owner-tok-solo");
		assert.match(String(received[0].idempotencyKey), /^[0-9a-f-]{36}$/i);
		assert.equal(received[0].body.mode, "both");

		const hostRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "server_host",
			nodeId: "clinic-host-1",
			mode: "delta",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-host",
			resourceArbitrator: arbitrator,
			freeMemoryBytes: healthyFreeMem,
		});
		assert.equal(hostRes.ok, true);
		assert.equal(received.length, 2);
		assert.equal(received[1].body.mode, "delta");

		// 5. Re-entrancy lock prevents overlapping double push for the same master node
		const firstSlow = autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "server_host",
			nodeId: "slow-node",
			mode: "delta",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-host",
			resourceArbitrator: arbitrator,
			freeMemoryBytes: healthyFreeMem,
		});
		const duplicateConcurrent = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "server_host",
			nodeId: "slow-node",
			mode: "delta",
			apiBaseUrl: baseUrl,
			authToken: "owner-tok-host",
			resourceArbitrator: arbitrator,
			freeMemoryBytes: healthyFreeMem,
		});
		assert.equal(duplicateConcurrent.skipped, true);
		assert.equal(duplicateConcurrent.reason, "already_in_progress");
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(typeof releaseSlowRequest, "function");
		releaseSlowRequest();
		const finishedSlow = await firstSlow;
		assert.equal(finishedSlow.ok, true);

		// 6. WAN = 0% (unreachable loopback port) returns deferred without throwing
		const offlineRes = await autoBackupVaultRunner.triggerOffsiteBackupAndDeltaPush({
			nodeRole: "solo_local",
			nodeId: "offline-node",
			apiBaseUrl: "http://127.0.0.1:1",
			authToken: "owner-tok-offline",
			timeoutMs: 1200,
			freeMemoryBytes: healthyFreeMem,
		});
		assert.equal(offlineRes.ok, false);
		assert.equal(offlineRes.deferred, true);
	} finally {
		await new Promise((r) => srv.close(r));
	}
});
