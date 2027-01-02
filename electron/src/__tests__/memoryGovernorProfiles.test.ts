import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import supervisor from "../embeddedServerSupervisor.cjs";
import pgManager from "../pg18ProcessManager.cjs";
import zeroBrick from "../zeroBrickFleetGuard.cjs";

const GIB = 1024 * 1024 * 1024;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	await supervisor.stopManagedServices();
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}
});

describe("MINE-15: Hardware-Aware Memory Governor, PG18 Tiering & Zero-Brick Integration", () => {
	it("1. Resolves potato (<= 4.5 GB), standard (<= 10 GB), and pro (> 10 GB) profiles cleanly", () => {
		const potato4g = supervisor.resolveMemoryGovernorProfile({ totalMemoryBytes: 4 * GIB, env: {} });
		assert.equal(potato4g.tier, "potato");
		assert.equal(potato4g.apiMaxOldSpaceMb, 640);
		assert.equal(potato4g.pg.sharedBuffers, "128MB");
		assert.equal(potato4g.pg.maxConnections, 15);
		assert.equal(potato4g.pg.maintenanceWorkMem, "32MB");
		assert.equal(potato4g.allowResidentMlWorkers, false);
		assert.equal(potato4g.cbctMaxVolumeDim, 256);
		assert.equal(potato4g.env.DENTE_MEMORY_TIER, "potato");
		assert.equal(potato4g.env.DENTE_LOW_SPEC, "1");
		assert.equal(potato4g.env.DENTE_LOW_SPEC_MODE, "1");
		assert.equal(potato4g.env.DENTE_PG_POOL_MAX, "5");

		const potatoBoundary = supervisor.resolveMemoryGovernorProfile({
			totalMemoryBytes: Math.round(4.5 * GIB),
			env: {},
		});
		assert.equal(potatoBoundary.tier, "potato");

		const standard8g = supervisor.resolveMemoryGovernorProfile({ totalMemoryBytes: 8 * GIB, env: {} });
		assert.equal(standard8g.tier, "standard");
		assert.equal(standard8g.apiMaxOldSpaceMb, 1024);
		assert.equal(standard8g.pg.sharedBuffers, "256MB");
		assert.equal(standard8g.pg.maxConnections, 25);
		assert.equal(standard8g.env.DENTE_MEMORY_TIER, "standard");

		const standardBoundary = supervisor.resolveMemoryGovernorProfile({
			totalMemoryBytes: 10 * GIB,
			env: {},
		});
		assert.equal(standardBoundary.tier, "standard");

		const pro16g = supervisor.resolveMemoryGovernorProfile({ totalMemoryBytes: 16 * GIB, env: {} });
		assert.equal(pro16g.tier, "pro");
		assert.equal(pro16g.apiMaxOldSpaceMb, 1536);
		assert.equal(pro16g.pg.sharedBuffers, "256MB");
		assert.equal(pro16g.pg.maxConnections, 25);
		assert.equal(pro16g.pg.effectiveCacheSize, "2GB");
		assert.equal(pro16g.allowResidentMlWorkers, true);
		assert.equal(pro16g.cbctMaxVolumeDim, 512);
		assert.equal(pro16g.env.DENTE_MEMORY_TIER, "pro");
		assert.equal(pro16g.env.DENTE_LOW_SPEC, "0");
		assert.equal(pro16g.env.DENTE_LOW_SPEC_MODE, "0");

		const envOverride = supervisor.resolveMemoryGovernorProfile({
			totalMemoryBytes: 16 * GIB,
			env: { DENTE_MEMORY_TIER: "potato" },
		});
		assert.equal(envOverride.tier, "potato");
		assert.equal(envOverride.overridden, true);
		assert.equal(envOverride.apiMaxOldSpaceMb, 640);
	});

	it("2. Generates 4 GB potato PG18 config with shared_buffers=128MB, max_connections=15, maintenance_work_mem=32MB", async () => {
		const potato = supervisor.resolveMemoryGovernorProfile({ totalMemoryBytes: 4 * GIB, env: {} });
		const cfgText = pgManager.buildHddPostgresConfigText({
			port: 5432,
			host: "127.0.0.1",
			memoryTier: potato.tier,
			...potato.pg,
		});
		const parseKv = (text: string): Record<string, string> => {
			const map: Record<string, string> = {};
			for (const rawLine of text.split(/\r?\n/)) {
				const line = rawLine.trim();
				if (!line || line.startsWith("#")) continue;
				const eqIdx = line.indexOf("=");
				if (eqIdx > 0) {
					map[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
				}
			}
			return map;
		};
		const parsed = parseKv(cfgText);
		assert.equal(parsed.shared_buffers, "128MB");
		assert.equal(parsed.max_connections, "15");
		assert.equal(parsed.maintenance_work_mem, "32MB");

		const pgDir = makeTempDir("dente-pg-potato-");
		const confPath = pgManager.applyHddPostgresConfig(pgDir, {
			port: 5432,
			host: "127.0.0.1",
			memoryTier: potato.tier,
			...potato.pg,
		});
		const onDiskParsed = parseKv(await fs.promises.readFile(confPath, "utf8"));
		assert.equal(onDiskParsed.shared_buffers, "128MB");
		assert.equal(onDiskParsed.max_connections, "15");
	});

	it("3. Spawns managed API child with dynamic --max-old-space-size and DENTE_MEMORY_TIER (no hardcoded 1536)", async () => {
		const tmpDir = makeTempDir("dente-api-spawn-");
		const fakeEntry = path.join(tmpDir, "server.js");
		fs.writeFileSync(fakeEntry, "// stub entry\n", "utf8");

		const capturedSpawns: Array<{ args: string[]; env: Record<string, string | undefined> }> = [];
		const makeFakeSpawn = () => (_cmd: string, args: string[], opts: { env: Record<string, string | undefined> }) => {
			capturedSpawns.push({ args: [...args], env: { ...opts.env } });
			const emitter = new EventEmitter() as EventEmitter & {
				pid: number;
				killed: boolean;
				exitCode: number | null;
				stderr: EventEmitter;
				kill: () => boolean;
			};
			emitter.pid = 42424;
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

		await supervisor.ensureManagedApiStarted({
			apiBaseUrl: "http://127.0.0.1:49991",
			apiEntryPath: fakeEntry,
			totalMemoryBytes: 4 * GIB,
			startupTimeoutMs: 50,
			spawnFn: makeFakeSpawn(),
		});
		assert.equal(capturedSpawns.length, 1);
		assert.equal(capturedSpawns[0]?.args[0], "--max-old-space-size=640");
		assert.equal(capturedSpawns[0]?.args[1], fakeEntry);
		assert.equal(capturedSpawns[0]?.env.DENTE_MEMORY_TIER, "potato");
		assert.equal(capturedSpawns[0]?.env.DENTE_PG_POOL_MAX, "5");
		assert.equal(capturedSpawns[0]?.env.DENTE_LOW_SPEC, "1");
		assert.equal(capturedSpawns[0]?.env.DENTE_LOW_SPEC_MODE, "1");
		assert.equal(capturedSpawns[0]?.env.DENTE_AI_ALLOW_DIRECT_FALLBACK, "0");

		await supervisor.ensureManagedApiStarted({
			apiBaseUrl: "http://127.0.0.1:49992",
			apiEntryPath: fakeEntry,
			totalMemoryBytes: 8 * GIB,
			startupTimeoutMs: 50,
			spawnFn: makeFakeSpawn(),
		});
		assert.equal(capturedSpawns.length, 2);
		assert.equal(capturedSpawns[1]?.args[0], "--max-old-space-size=1024");
		assert.equal(capturedSpawns[1]?.env.DENTE_MEMORY_TIER, "standard");

		await supervisor.ensureManagedApiStarted({
			apiBaseUrl: "http://127.0.0.1:49993",
			apiEntryPath: fakeEntry,
			totalMemoryBytes: 16 * GIB,
			startupTimeoutMs: 50,
			spawnFn: makeFakeSpawn(),
		});
		assert.equal(capturedSpawns.length, 3);
		assert.equal(capturedSpawns[2]?.args[0], "--max-old-space-size=1536");
		assert.equal(capturedSpawns[2]?.env.DENTE_MEMORY_TIER, "pro");
	});

	it("4. Integrates ResourceGovernor preemption on 4 GB potato tier and Zero-Brick boot slot lifecycle", async () => {
		supervisor.configureMemoryGovernor({ totalMemoryBytes: 4 * GIB });

		let cbctEvicted = false;
		const cbctLease = supervisor.acquireResourceLease({
			workload: "cbct_slicer",
			holderId: "cbct-worker-1",
			requestedRamMb: 64,
			nowMs: 1_000,
			onEvict: () => {
				cbctEvicted = true;
			},
		});
		assert.equal(cbctLease.granted, true);

		const sttLease = supervisor.acquireResourceLease({
			workload: "stt_on_device",
			holderId: "gigaam-1",
			requestedRamMb: 320,
			nowMs: 1_000,
		});
		assert.equal(sttLease.granted, true);

		// 64 (cbct) + 320 (stt) = 384 MB used out of 448 MB.
		// Requesting ai_vision (128 MB, priority 1) exceeds 448 MB and must preempt lower-priority cbct_slicer (priority 2).
		const visionLease = supervisor.acquireResourceLease({
			workload: "ai_vision",
			holderId: "dfine-1",
			requestedRamMb: 128,
			nowMs: 1_000,
		});
		assert.equal(visionLease.granted, true);
		assert.equal(cbctEvicted, true, "cbct_slicer must be evicted when higher-priority ai_vision needs RAM on 4 GB");
		assert.deepEqual(visionLease.lease?.preemptedLeaseIds, [cbctLease.lease?.leaseId]);

		// Over hard-cap request must fail closed
		const overCap = supervisor.acquireResourceLease({
			workload: "cbct_slicer",
			holderId: "cbct-huge",
			requestedRamMb: 256,
			nowMs: 1_000,
		});
		assert.equal(overCap.granted, false);
		assert.equal(overCap.reason, "denied_hard_cap");

		const snap = supervisor.getMemoryGovernorSnapshot();
		assert.equal(snap.tier, "potato");
		assert.equal(snap.poolBudgetMb, 448);
		assert.equal(snap.usedRamMb, 448);
		assert.equal(snap.availableRamMb, 0);

		if (sttLease.lease) {
			assert.equal(supervisor.releaseResourceLease(sttLease.lease.leaseId), true);
		}
		if (visionLease.lease) {
			assert.equal(supervisor.releaseResourceLease(visionLease.lease.leaseId), true);
		}

		// Verify Zero-Brick boot slot rollback when API fails to boot on a pending A/B slot flip
		const userDataDir = makeTempDir("dente-zerobrick-");
		const bootSlotPath = path.join(userDataDir, "boot-slot-state.json");
		zeroBrick.prepareAbSlotFlip({ statePath: bootSlotPath, targetVersion: "2.1.0-bad", bootTrials: 1 });

		const embedded = await supervisor.ensureEmbeddedBackendStarted({
			userDataDir,
			skipVault: true,
			pgHost: "127.0.0.1",
			pgPort: 59997,
			pgBins: { found: false, checked: ["none"] },
			apiBaseUrl: "http://127.0.0.1:59998",
			totalMemoryBytes: 4 * GIB,
			bootVerifyTimeoutMs: 50,
			statfsFn: async () => ({ bsize: 4096, bavail: 2_000_000 }),
		});
		assert.equal(embedded.memoryProfile?.tier, "potato");
		assert.equal(embedded.resourceGovernor?.poolBudgetMb, 448);
		assert.equal(embedded.diskGuard?.ok, true);
		assert.equal(
			embedded.bootSlot?.pendingVersion,
			null,
			"Failed boot on pending slot must roll back pendingVersion via zeroBrickFleetGuard",
		);
	});
});
