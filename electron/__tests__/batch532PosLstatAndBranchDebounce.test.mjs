import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import posTerminalBridge from "../src/posTerminalBridge.cjs";
import { createBranchCacheNodeDaemon } from "../src/daemons/branchCacheNodeDaemon.cjs";

const tempDirs = [];
const activeServers = [];
const activeDaemons = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

async function startServer(handler) {
	const server = http.createServer(handler);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	activeServers.push(server);
	const addr = server.address();
	return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
	while (activeDaemons.length > 0) {
		activeDaemons.pop().stop();
	}
	while (activeServers.length > 0) {
		const srv = activeServers.pop();
		await new Promise((resolve) => srv.close(resolve));
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
});

describe("Batch532 — POS sb_pilot lstat/size cap & BranchCache size cap + debounce flush", () => {
	it("1. readSbPilotResultFileSafe and executeSbPilotCommand reject symlinks and oversized e/p files", async () => {
		const tmpDir = makeTempDir("dente-b532-pos-");
		const exePath = path.join(tmpDir, "sb_pilot.exe");
		const realTarget = path.join(tmpDir, "secret.txt");
		const ePath = path.join(tmpDir, "e");
		const pPath = path.join(tmpDir, "p");

		fs.writeFileSync(exePath, "stub");
		fs.writeFileSync(realTarget, "0,Успешно\r\n4276********2106");

		// Oversized `e` file must be rejected cleanly
		fs.writeFileSync(ePath, "0".repeat(2048));
		const oversizedRes = await posTerminalBridge.readSbPilotResultFileSafe(ePath, 1024);
		assert.equal(oversizedRes.ok, false);
		assert.equal(oversizedRes.code, "RESULT_FILE_TOO_LARGE");

		// executeSbPilotCommand propagates RESULT_FILE_TOO_LARGE when post-exec `e` exceeds cap
		const execOversized = await posTerminalBridge.executeSbPilotCommand(
			{ sagaId: "s-big", operation: "sale", amountKopecks: 10000 },
			{ sbPilotPath: exePath, workDir: tmpDir },
			{
				maxResultFileBytes: 1024,
				unlinkSyncFn: () => {
					const err = new Error("gone");
					err.code = "ENOENT";
					throw err;
				},
				execFileAsyncFn: async () => {
					fs.writeFileSync(ePath, "0".repeat(2048));
				},
			},
		);
		assert.equal(execOversized.approved, false);
		assert.equal(execOversized.hostCode, "RESULT_FILE_TOO_LARGE");

		// Symlink check on `e` (and `p`) — fail closed without reading link target
		fs.rmSync(ePath, { force: true });
		let symlinkCreated = false;
		try {
			fs.symlinkSync(realTarget, ePath, "file");
			symlinkCreated = true;
		} catch (err) {
			// Windows non-elevated environment without Developer Mode may return EPERM for file symlinks
			if (err?.code === "EPERM") {
				const origLstat = fs.promises.lstat;
				fs.promises.lstat = async (target) => {
					if (target === ePath) {
						return {
							isSymbolicLink: () => true,
							isFile: () => false,
							size: 16,
						};
					}
					return origLstat.call(fs.promises, target);
				};
				try {
					const mockedLinkRes = await posTerminalBridge.readSbPilotResultFileSafe(ePath, 1024);
					assert.equal(mockedLinkRes.ok, false);
					assert.equal(mockedLinkRes.code, "UNTRUSTED_RESULT_FILE");
					assert.ok(mockedLinkRes.error.includes("символической ссылкой"));
				} finally {
					fs.promises.lstat = origLstat;
				}
			} else {
				throw err;
			}
		}

		if (symlinkCreated) {
			const linkRes = await posTerminalBridge.readSbPilotResultFileSafe(ePath, 1024);
			assert.equal(linkRes.ok, false);
			assert.equal(linkRes.code, "UNTRUSTED_RESULT_FILE");
			assert.ok(linkRes.error.includes("символической ссылкой"));

			const execLinkRes = await posTerminalBridge.executeSbPilotCommand(
				{ sagaId: "s-link", operation: "sale", amountKopecks: 10000 },
				{ sbPilotPath: exePath, workDir: tmpDir },
				{
					unlinkSyncFn: () => {
						const err = new Error("gone");
						err.code = "ENOENT";
						throw err;
					},
					execFileAsyncFn: async () => {},
				},
			);
			assert.equal(execLinkRes.approved, false);
			assert.equal(execLinkRes.hostCode, "UNTRUSTED_RESULT_FILE");
		}

		// Valid regular file within cap reads cleanly
		fs.rmSync(ePath, { force: true });
		fs.rmSync(pPath, { force: true });
		fs.writeFileSync(ePath, posTerminalBridge.encodeCp866Buffer("0,Успешно\r\n4276********2106"));
		const okRead = await posTerminalBridge.readSbPilotResultFileSafe(ePath, 1024);
		assert.equal(okRead.ok, true);
		assert.ok(Buffer.isBuffer(okRead.buffer) && okRead.buffer.length > 0);
	});

	it("2. branchCacheNodeDaemon enforces maxCacheFileBytes on startup and coalesces multi-page + rapid pull writes via debounce + stop() flush", async () => {
		const cacheKey = crypto.randomBytes(32);

		// A) Oversized entities-cache.json rejected without parsing into memory
		const bigDir = makeTempDir("dente-b532-cache-big-");
		const bigCacheDir = path.join(bigDir, "branch-cache");
		fs.mkdirSync(bigCacheDir, { recursive: true });
		fs.writeFileSync(path.join(bigCacheDir, "entities-cache.json"), Buffer.alloc(4096, 0x41));
		const bigDaemon = createBranchCacheNodeDaemon({
			userDataDir: bigDir,
			cacheEncryptionKey: cacheKey,
			maxCacheFileBytes: 1024,
		});
		activeDaemons.push(bigDaemon);
		assert.equal(bigDaemon.getStatus().cacheEncryptionError, "CACHE_FILE_TOO_LARGE");
		assert.equal(bigDaemon.getStatus().cachedEntitiesCount, 0);

		// B) 5-page single pull writes entities-cache.json exactly ONCE (not 5 times)
		let pageCounter = 0;
		const baseUrl = await startServer((req, res) => {
			if (req.url?.startsWith("/api/sync/pull")) {
				pageCounter += 1;
				const url = new URL(req.url, "http://127.0.0.1");
				const cursor = url.searchParams.get("cursor");
				const pageNum = cursor ? Number(cursor.replace("p", "")) : 1;
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						nextSeqId: pageNum * 10,
						latestSeqId: 50,
						hasMore: pageNum < 5,
						nextCursor: pageNum < 5 ? `p${pageNum + 1}` : null,
						patients: [{ id: `pat-${pageCounter}`, fullName: `Пациент ${pageCounter}` }],
					}),
				);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const multiPageDir = makeTempDir("dente-b532-cache-pages-");
		const multiDaemon = createBranchCacheNodeDaemon({
			userDataDir: multiPageDir,
			cloudApiBaseUrl: baseUrl,
			cacheEncryptionKey: cacheKey,
			persistDebounceMs: 0,
		});
		activeDaemons.push(multiDaemon);
		const pullRes = await multiDaemon.pullDeltaOnce();
		assert.equal(pullRes.ok, true);
		assert.equal(pullRes.pagesFetched, 5);
		assert.equal(multiDaemon.getStatus().cachedEntitiesCount, 5);
		assert.equal(multiDaemon.getStatus().cacheWritesCount, 1, "5-page pull must encrypt and write disk exactly ONCE");

		// C) Rapid burst of 20 separate pulls with deferPersistAcrossPulls coalesces to 0 before debounce, then 1 on stop()
		let singleSeq = 0;
		const burstUrl = await startServer((req, res) => {
			if (req.url?.startsWith("/api/sync/pull")) {
				singleSeq += 1;
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						nextSeqId: singleSeq,
						latestSeqId: singleSeq,
						hasMore: false,
						patients: [{ id: `burst-${singleSeq}`, fullName: `Берст ${singleSeq}` }],
					}),
				);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		const burstDir = makeTempDir("dente-b532-cache-burst-");
		const burstDaemon = createBranchCacheNodeDaemon({
			userDataDir: burstDir,
			cloudApiBaseUrl: burstUrl,
			cacheEncryptionKey: cacheKey,
			persistDebounceMs: 5_000,
			deferPersistAcrossPulls: true,
		});
		for (let i = 0; i < 20; i += 1) {
			const res = await burstDaemon.pullDeltaOnce();
			assert.equal(res.ok, true);
		}
		assert.equal(burstDaemon.getStatus().cachedEntitiesCount, 20);
		assert.equal(burstDaemon.getStatus().cacheWritesCount, 0, "Debounced burst must NOT re-encrypt on every upsert");
		burstDaemon.stop();
		assert.equal(burstDaemon.getStatus().cacheWritesCount, 1, "stop() must flush pending dirty cache exactly ONCE");

		// Reload confirms all 20 entities survived encrypted flush on stop()
		const reloaded = createBranchCacheNodeDaemon({
			userDataDir: burstDir,
			cacheEncryptionKey: cacheKey,
		});
		activeDaemons.push(reloaded);
		assert.equal(reloaded.getStatus().cachedEntitiesCount, 20);
		assert.equal(reloaded.getCachedEntity("patient", "burst-20")?.fullName, "Берст 20");
	});
});
