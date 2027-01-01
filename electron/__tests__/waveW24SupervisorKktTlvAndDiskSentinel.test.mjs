import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import kktTlv from "../src/kktTlvEncoder.cjs";
import kktDriver from "../src/kktHardwareDriver.cjs";
import diskSentinel from "../src/diskSpaceSentinel.cjs";
import leaseArb from "../src/resourceLeaseArbitrator.cjs";
import jobGuard from "../src/processJobObjectGuard.cjs";

const GIB = 1024 * 1024 * 1024;
const tempDirs = [];

function makeTempDir(prefix) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("Wave W24 — KKT FFD 1.2 TLV Encoder (Order ED-7-20/1038@), DiskSpaceSentinel, ResourceLease & JobObject", () => {
	it("1. Encodes mixed clinic receipt TLV: Art.149 no-VAT (1105/1183) + USN 5%/7%/5/105/7/107 (1199/1115/1119/1120) + 1020 + 1215 and rejects phantom 10531/701", () => {
		const res = kktTlv.encodeFfd12ReceiptTlv({
			operationType: "income",
			items: [
				{ name: "Имплантация (ст.149)", priceKopecks: 4_500_000n, quantity: 1, vatRate: "vat_none" },
				{ name: "Щётка звуковая (УСН 5%)", priceKopecks: 210_000n, quantity: 1, vatRate: "vat_5" },
				{ name: "Ирригатор (УСН 7%)", priceKopecks: 535_000n, quantity: 1, vatRate: "vat_7" },
				{ name: "Аванс каппа (5/105)", priceKopecks: 105_000n, quantity: 1, vatRate: "vat_5_105" },
				{ name: "Аванс гель (7/107)", priceKopecks: 107_000n, quantity: 1, vatRate: "vat_7_107" },
			],
			payments: { prepaidKopecks: 1_000_000n },
		});

		assert.equal(kktTlv.resolveTag1199VatCode("vat_none"), 6);
		assert.equal(kktTlv.resolveTag1199VatCode("vat_5"), 7);
		assert.equal(kktTlv.resolveTag1199VatCode("vat_7"), 8);
		assert.equal(kktTlv.resolveTag1199VatCode("vat_5_105"), 9);
		assert.equal(kktTlv.resolveTag1199VatCode("vat_7_107"), 10);
		// Order FNS No. ED-7-20/1050@ (08.12.2025) https://www.nalog.gov.ru/ — tag 1199: 22% = 11, 22/122 = 12
		assert.equal(kktTlv.resolveTag1199VatCode("vat_22"), 11);
		assert.equal(kktTlv.resolveTag1199VatCode("vat22"), 11);
		assert.equal(kktTlv.resolveTag1199VatCode(11), 11);
		assert.equal(kktTlv.resolveTag1199VatCode("vat_22_122"), 12);
		assert.equal(kktTlv.resolveTag1199VatCode("vat122"), 12);
		assert.equal(kktTlv.resolveTag1199VatCode(12), 12);
		assert.equal(kktTlv.computeItemVatKopecksBigInt(122_000n, 11), 22_000n);
		assert.equal(kktTlv.computeItemVatKopecksBigInt(122_000n, 12), 22_000n);
		assert.throws(() => kktTlv.resolveTag1199VatCode("vat_99"), RangeError);
		assert.throws(() => kktTlv.resolveTag1199VatCode("vat_12"), RangeError);

		const res2026 = kktTlv.encodeFfd12ReceiptTlv({
			operationType: "income",
			items: [
				{ name: "Товар 22%", priceKopecks: 122_000n, quantity: 1, vatRate: "vat_22" },
				{ name: "Аванс 22/122", priceKopecks: 244_000n, quantity: 1, vatRate: "vat_22_122" },
			],
		});
		const tag1115_2026 = kktTlv.decodeTlvStream(res2026.tlvBuffer).find((t) => t.tagId === 1115);
		assert.ok(tag1115_2026);
		const blocks2026 = kktTlv.decodeTlvStream(tag1115_2026.value).filter((t) => t.tagId === 1119);
		const map2026 = new Map();
		for (const blk of blocks2026) {
			const children = kktTlv.decodeTlvStream(blk.value);
			map2026.set(
				children.find((c) => c.tagId === 1199).value[0],
				kktTlv.decodeVlnBigInt(children.find((c) => c.tagId === 1120).value),
			);
		}
		assert.equal(map2026.get(11), 22_000n);
		assert.equal(map2026.get(12), 44_000n);

		const topTags = kktTlv.decodeTlvStream(res.tlvBuffer);
		const tagIds = topTags.map((t) => t.tagId);

		// Art. 149 NK RF medical services -> Tags 1105 and 1183 exact BigInt kopecks
		const tag1105 = topTags.find((t) => t.tagId === 1105);
		const tag1183 = topTags.find((t) => t.tagId === 1183);
		assert.ok(tag1105, "Tag 1105 must be present for Art.149 no-VAT medical service");
		assert.ok(tag1183, "Tag 1183 must be present for Art.149 no-VAT medical service");
		assert.equal(kktTlv.decodeVlnBigInt(tag1105.value), 4_500_000n);
		assert.equal(kktTlv.decodeVlnBigInt(tag1183.value), 4_500_000n);

		// Structured STLV Tag 1115 -> [Tag 1119 -> (Tag 1199 + Tag 1120)]
		const tag1115 = topTags.find((t) => t.tagId === 1115);
		assert.ok(tag1115, "Tag 1115 STLV VAT container must be encoded");
		const tag1119Blocks = kktTlv.decodeTlvStream(tag1115.value).filter((t) => t.tagId === 1119);
		assert.equal(tag1119Blocks.length, 4, "Must encode 4 distinct USN VAT blocks (5%, 7%, 5/105, 7/107)");

		const decodedVatByCode = new Map();
		for (const blk of tag1119Blocks) {
			const children = kktTlv.decodeTlvStream(blk.value);
			const t1199 = children.find((c) => c.tagId === 1199);
			const t1120 = children.find((c) => c.tagId === 1120);
			assert.ok(t1199 && t1120, "Each 1119 block must contain 1199 (rate code) and 1120 (VAT sum)");
			decodedVatByCode.set(t1199.value[0], kktTlv.decodeVlnBigInt(t1120.value));
		}
		assert.equal(decodedVatByCode.get(7), 10_000n, "210000 * 5/105 = 10000 kop");
		assert.equal(decodedVatByCode.get(8), 35_000n, "535000 * 7/107 = 35000 kop");
		assert.equal(decodedVatByCode.get(9), 5_000n, "105000 * 5/105 = 5000 kop");
		assert.equal(decodedVatByCode.get(10), 7_000n, "107000 * 7/107 = 7000 kop");

		// Tag 1020 receipt grand total
		const tag1020 = topTags.find((t) => t.tagId === 1020);
		assert.ok(tag1020, "Tag 1020 must be encoded for receipt total");
		assert.equal(kktTlv.decodeVlnBigInt(tag1020.value), 5_457_000n);

		// Tag 1215 advance offset
		const tag1215 = topTags.find((t) => t.tagId === 1215);
		assert.ok(tag1215, "Tag 1215 must be encoded for prepaid advance offset");
		assert.equal(kktTlv.decodeVlnBigInt(tag1215.value), 1_000_000n);

		// Phantom MDLP/non-FFD tags 10531 and 701 must NOT appear and must fail closed
		assert.equal(tagIds.includes(10531), false, "Tag 10531 must not be emitted in FFD 1.2 TLV");
		assert.equal(tagIds.includes(701), false, "Tag 701 must not be emitted in FFD 1.2 TLV");
		assert.throws(
			() =>
				kktTlv.encodeFfd12ReceiptTlv({
					operationType: "income",
					items: [{ name: "Тест", priceKopecks: 10_000n, quantity: 1, vatRate: "vat_none" }],
					tag10531: "MDLP_ACCEPT_10531",
				}),
			RangeError,
		);
		assert.throws(
			() =>
				kktTlv.encodeFfd12ReceiptTlv({
					operationType: "income",
					items: [{ name: "Тест", priceKopecks: 10_000n, quantity: 1, vatRate: "vat_none" }],
					tag701: "MDLP_DOC_701",
				}),
			RangeError,
		);
		assert.throws(
			() => kktTlv.orderReceiptTagEntries([{ tagId: 1054, buf: Buffer.alloc(0) }, { tagId: 10531, buf: Buffer.alloc(0) }]),
			RangeError,
		);
		assert.throws(
			() => kktTlv.orderReceiptTagEntries([{ tagId: 1054, buf: Buffer.alloc(0) }, { tagId: 701, buf: Buffer.alloc(0) }]),
			RangeError,
		);
	});

	it("2. Enforces 24h FN shift guard and blocks expired shift in printFiscalReceiptTcpSocket", async () => {
		const nowMs = Date.parse("2026-12-10T12:00:00.000Z");
		const okShift = kktTlv.evaluateFnShift24hGuard({
			shiftOpenedAtUtc: new Date(nowMs - 8 * 3600_000).toISOString(),
			nowMs,
		});
		assert.equal(okShift.allowedToPrint, true);
		assert.equal(okShift.status, "ok");

		const warnShift = kktTlv.evaluateFnShift24hGuard({
			shiftOpenedAtUtc: new Date(nowMs - (23 * 60 + 50) * 60_000).toISOString(),
			nowMs,
		});
		assert.equal(warnShift.allowedToPrint, true);
		assert.equal(warnShift.status, "warning_close_soon");

		const expiredIso = new Date(nowMs - (24 * 60 + 5) * 60_000).toISOString();
		const blockedShift = kktTlv.evaluateFnShift24hGuard({ shiftOpenedAtUtc: expiredIso, nowMs });
		assert.equal(blockedShift.allowedToPrint, false);
		assert.equal(blockedShift.status, "blocked_shift_expired_24h");

		const driverRes = await kktDriver.printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: 16732,
			protocol: "atol",
			payloadJson: JSON.stringify({
				totalKopecks: 150000,
				shiftOpenedAtUtc: new Date(Date.now() - 25 * 3600_000).toISOString(),
			}),
		});
		assert.equal(driverRes.success, false);
		assert.equal(driverRes.errorCode, "FN_SHIFT_24H_EXPIRED");
	});

	it("3. DiskSpaceSentinel enforces < 5 GiB warning and < 1.5 GiB critical pauseHeavyTasks against ENOSPC", async () => {
		assert.equal(diskSentinel.DISK_WARNING_THRESHOLD_BYTES, 5 * GIB);
		assert.equal(diskSentinel.DISK_CRITICAL_PAUSE_THRESHOLD_BYTES, Math.round(1.5 * GIB));

		const okEval = diskSentinel.evaluateDiskSpaceBytes(12 * GIB);
		assert.equal(okEval.level, "ok");
		assert.equal(okEval.pauseHeavyTasks, false);

		const warnEval = diskSentinel.evaluateDiskSpaceBytes(3.5 * GIB);
		assert.equal(warnEval.level, "warning");
		assert.equal(warnEval.warning, true);
		assert.equal(warnEval.pauseHeavyTasks, false);
		assert.equal(warnEval.allowCashAndKkt, true);

		const critEval = diskSentinel.evaluateDiskSpaceBytes(1.2 * GIB);
		assert.equal(critEval.level, "critical");
		assert.equal(critEval.ok, false);
		assert.equal(critEval.pauseHeavyTasks, true);
		assert.equal(critEval.allowCashAndKkt, true);

		let mockFreeBytes = 8 * GIB;
		const transitions = [];
		const sentinel = new diskSentinel.DiskSpaceSentinel({
			targetDir: os.tmpdir(),
			statfsFn: async () => ({ bsize: 4096, bavail: Math.floor(mockFreeBytes / 4096) }),
		});
		const unsub = sentinel.subscribe((snap) => transitions.push(snap.level));

		await sentinel.checkNow();
		assert.equal(sentinel.shouldPauseHeavyTasks(), false);

		mockFreeBytes = 4 * GIB;
		await sentinel.checkNow();
		assert.equal(sentinel.shouldPauseHeavyTasks(), false);

		mockFreeBytes = 1 * GIB;
		await sentinel.checkNow();
		assert.equal(sentinel.shouldPauseHeavyTasks(), true);
		assert.deepEqual(transitions, ["ok", "warning", "critical"]);
		unsub();
	});

	it("4. ElectronResourceLeaseArbitrator enforces strict priority KKT > API > STT > CBCT and < 400 MB emergency", () => {
		assert.ok(leaseArb.WORKLOAD_PRIORITY_HIERARCHY.kkt_fiscal < leaseArb.WORKLOAD_PRIORITY_HIERARCHY.api_pg18);
		assert.ok(leaseArb.WORKLOAD_PRIORITY_HIERARCHY.api_pg18 < leaseArb.WORKLOAD_PRIORITY_HIERARCHY.stt_on_device);
		assert.ok(leaseArb.WORKLOAD_PRIORITY_HIERARCHY.stt_on_device < leaseArb.WORKLOAD_PRIORITY_HIERARCHY.cbct_slicer);

		const arb = new leaseArb.ElectronResourceLeaseArbitrator(400);
		const evicted = [];

		const cbct = arb.acquire({
			workload: "cbct_slicer",
			holderId: "cbct-1",
			requestedRamMb: 64,
			nowMs: 1000,
			onEvict: () => evicted.push("cbct"),
		});
		const stt = arb.acquire({
			workload: "stt_on_device",
			holderId: "stt-1",
			requestedRamMb: 320,
			nowMs: 1000,
			onEvict: () => evicted.push("stt"),
		});
		assert.equal(cbct.granted, true);
		assert.equal(stt.granted, true);

		// KKT (priority 0) requests 64 MB when 384/400 MB is used -> must preempt lowest priority (cbct) first
		const kkt = arb.acquire({
			workload: "kkt_fiscal",
			holderId: "kkt-1",
			requestedRamMb: 64,
			nowMs: 1000,
		});
		assert.equal(kkt.granted, true);
		assert.deepEqual(evicted, ["cbct"]);

		// Lower-priority CBCT cannot preempt KKT or STT
		const cbctRetry = arb.acquire({
			workload: "cbct_slicer",
			holderId: "cbct-2",
			requestedRamMb: 64,
			nowMs: 1000,
		});
		assert.equal(cbctRetry.granted, false);
		assert.equal(cbctRetry.reason, "denied_higher_priority_active");

		// Release STT, acquire CBCT, then trigger < 400 MiB OS emergency -> CBCT evicted, KKT survives
		arb.release(stt.lease.leaseId);
		let emergencyEvictedCbct = false;
		const cbct2 = arb.acquire({
			workload: "cbct_slicer",
			holderId: "cbct-3",
			requestedRamMb: 64,
			nowMs: 1000,
			onEvict: () => { emergencyEvictedCbct = true; },
		});
		assert.equal(cbct2.granted, true);

		const pressure = arb.evaluateOsMemoryPressure(250 * leaseArb.MIB);
		assert.equal(pressure.lowSpecEmergency, true);
		assert.equal(emergencyEvictedCbct, true);
		assert.equal(arb.getSnapshot().activeLeases.length, 1);
		assert.equal(arb.getSnapshot().activeLeases[0].workload, "kkt_fiscal");
	});

	it("5. ProcessJobObjectGuard blocks shell:true, enforces windowsHide:true, cleans stale PIDs, and kills trees", async () => {
		const pidDir = makeTempDir("dente-job-pids-");
		fs.writeFileSync(path.join(pidDir, "stale-worker-999999.pid"), "999999\n", "utf8");

		let capturedOpts = null;
		const fakeChild = new EventEmitter();
		fakeChild.pid = 54321;
		fakeChild.killed = false;
		fakeChild.exitCode = null;
		fakeChild.kill = (sig) => {
			if (sig === "SIGTERM") {
				fakeChild.killed = true;
				fakeChild.exitCode = 0;
				queueMicrotask(() => fakeChild.emit("exit", 0, "SIGTERM"));
			}
			return true;
		};

		const guard = new jobGuard.ProcessJobObjectGuard({
			pidDir,
			spawnFn: (_cmd, _args, opts) => {
				capturedOpts = opts;
				return fakeChild;
			},
		});
		assert.equal(guard.jobFlags, jobGuard.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE);

		assert.throws(
			() => guard.spawnManagedProcess("node", ["-v"], { shell: true }),
			/SECURITY_BAN_SHELL_TRUE/,
		);

		const cleaned = guard.cleanupStalePidFiles();
		assert.equal(cleaned.scanned, 1);
		assert.equal(cleaned.removed, 1);

		const child = guard.spawnManagedProcess("node", ["server.js"], { label: "api-test" });
		assert.equal(child.pid, 54321);
		assert.equal(capturedOpts.windowsHide, true);
		assert.equal(capturedOpts.shell, false);
		assert.equal(guard.getTrackedSnapshot().length, 1);

		const termRes = await guard.terminateProcessTree(child, { gracefulTimeoutMs: 500 });
		assert.equal(termRes.terminated, true);
		assert.equal(termRes.method, "sigterm");
		assert.equal(guard.getTrackedSnapshot().length, 0);
	});
});
