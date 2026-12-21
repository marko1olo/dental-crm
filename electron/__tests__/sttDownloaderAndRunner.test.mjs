/**
 * @file electron/__tests__/sttDownloaderAndRunner.test.mjs
 * @description 6G test suite for W05 Electron Offline Voice OS:
 * - dentalHotwordsRu.txt (>= 400 unique dental terms + boosting weights)
 * - sttCatalog.cjs (RU GigaAM-v3/v4 + HF Moonshine v2 / Parakeet TDT v3 / Whisper Turbo, MIT/Apache-2.0 only)
 * - sttDownloader.cjs (streaming download -> .tmp -> SHA-256 check -> atomic rename, Range resume, 1-byte tamper reject, deletePackage freedBytes)
 * - sttRunner.cjs (Silero VAD v5 silence gate, Gemini Live BiDi online primary, local sherpa-onnx + hotwords + windowsHide + Job Object + RAM lease preemption + idleUnloadMs + cloud fallback)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import sttModule from "../src/stt/index.cjs";
import fleetGuard from "../src/zeroBrickFleetGuard.cjs";

function createSpeechPcm16Buffer(durationMs = 200, amplitude = 8000) {
	const samples = Math.floor((16000 * durationMs) / 1000);
	const buf = Buffer.alloc(samples * 2);
	for (let i = 0; i < samples; i++) {
		const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amplitude);
		buf.writeInt16LE(val, i * 2);
	}
	return buf;
}

function createSilencePcm16Buffer(durationMs = 200) {
	const samples = Math.floor((16000 * durationMs) / 1000);
	return Buffer.alloc(samples * 2, 0);
}

describe("W05 — Electron Offline STT OS (Hotwords, Catalog, Streaming Downloader, Silero VAD + sherpa-onnx Runner)", () => {
	it("1. Loads >= 400 unique dental hotwords with valid boosting weights and verifies permissive licenses (0 AGPL/NC)", () => {
		const hotwords = sttModule.loadDentalHotwords();
		assert.ok(
			hotwords.length >= 400,
			`Expected >= 400 unique dental hotwords, got ${hotwords.length}`,
		);
		const terms = new Set(hotwords.map((h) => h.term.toLowerCase()));
		for (const required of [
			"апекслокатор",
			"гуттаперча",
			"фуркация",
			"рецессия",
			"периодонтит",
			"пульпит",
			"мезиально",
			"дистально",
			"вестибулярно",
			"окклюзионно",
			"straumann",
			"osstem",
			"e-max",
			"артикаин",
			"коффердам",
		]) {
			assert.ok(terms.has(required), `Missing required dental hotword: ${required}`);
		}
		for (const item of hotwords) {
			assert.ok(
				item.boost >= 1.5 && item.boost <= 2.5,
				`Hotword boost out of range for ${item.term}: ${item.boost}`,
			);
		}

		const catalog = sttModule.resolveSttCatalog();
		const ids = catalog.map((p) => p.id);
		assert.ok(ids.includes("silero-vad-v5"));
		assert.ok(ids.includes("gigaam-v3-e2e-ctc-int8"));
		assert.ok(ids.includes("gigaam-v4-zapformer-int8"));
		assert.ok(ids.includes("moonshine-v2-intl-int8"));
		assert.ok(ids.includes("sensevoice-small-int8"));
		assert.ok(ids.includes("nvidia-parakeet-tdt-v3-int8"));
		assert.ok(ids.includes("whisper-large-v3-turbo-int8"));

		// Disallowed AGPL / Non-Commercial license in remote manifest MUST throw
		assert.throws(
			() =>
				sttModule.resolveSttCatalog([
					{
						id: "evil-agpl-model",
						license: "AGPL-3.0",
						sha256: "a".repeat(64),
					},
				]),
			/STT_DISALLOWED_LICENSE/,
		);

		// Default catalog must carry honest PENDING_RELEASE_SHA256 sentinel (0 synthetic hashes)
		assert.equal(sttModule.PENDING_RELEASE_SHA256, "0".repeat(64));
		assert.equal(sttModule.isPendingReleaseSha256(sttModule.PENDING_RELEASE_SHA256), true);
		assert.equal(sttModule.isPendingReleaseSha256("a".repeat(64)), false);
		for (const pkg of sttModule.DEFAULT_STT_CATALOG) {
			assert.equal(
				pkg.sha256,
				sttModule.PENDING_RELEASE_SHA256,
				`Expected PENDING_RELEASE_SHA256 for ${pkg.id}`,
			);
			assert.equal(sttModule.isPendingReleaseSha256(pkg.sha256), true);
		}
	});

	it("1b. Fails closed on PENDING_RELEASE_SHA256 and malformed hashes without fetching or accepting disk files", async () => {
		const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-stt-pending-"));
		try {
			let fetchCalls = 0;
			const pendingPkg = sttModule.getSttPackageById("gigaam-v3-e2e-ctc-int8");
			const { packDir, finalWeightsPath } = sttModule.resolvePackagePaths(tmpRoot, pendingPkg);
			await fsp.mkdir(packDir, { recursive: true });
			await fsp.writeFile(finalWeightsPath, Buffer.from("unsigned-weights", "utf8"));

			const pendingDownloader = new sttModule.SttPackageDownloader({
				storageRoot: tmpRoot,
				catalog: sttModule.DEFAULT_STT_CATALOG,
				fetchImpl: async () => {
					fetchCalls += 1;
					return new Response("should-not-be-fetched", { status: 200 });
				},
			});

			const verifyPending = await pendingDownloader.verifyInstalledPackage("gigaam-v3-e2e-ctc-int8");
			assert.equal(verifyPending.valid, false);
			assert.equal(verifyPending.installed, false);
			assert.equal(verifyPending.reason, "PENDING_RELEASE_SHA256");
			assert.equal(verifyPending.weightsPath, null);

			await assert.rejects(
				() => pendingDownloader.downloadPackage("gigaam-v3-e2e-ctc-int8"),
				/STT_SHA256_PENDING_RELEASE/,
			);
			assert.equal(fetchCalls, 0, "Pending release package must never trigger HTTP fetch");

			const malformedCatalog = [{ ...pendingPkg, sha256: "not-a-valid-sha" }];
			const malformedDownloader = new sttModule.SttPackageDownloader({
				storageRoot: tmpRoot,
				catalog: malformedCatalog,
				fetchImpl: async () => {
					fetchCalls += 1;
					return new Response("should-not-be-fetched", { status: 200 });
				},
			});
			const verifyBad = await malformedDownloader.verifyInstalledPackage("gigaam-v3-e2e-ctc-int8");
			assert.equal(verifyBad.valid, false);
			assert.equal(verifyBad.reason, "INVALID_EXPECTED_SHA256");
			await assert.rejects(
				() => malformedDownloader.downloadPackage("gigaam-v3-e2e-ctc-int8"),
				/STT_INVALID_SHA256/,
			);
			assert.equal(fetchCalls, 0);
		} finally {
			await fsp.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it("2. Streams download into .tmp, verifies SHA-256 before atomic rename, rejects 1-byte tamper, supports Range resume, and frees disk on delete", async () => {
		const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-stt-test-"));
		try {
			const validBytes = Buffer.from("FAKE_ONNX_WEIGHTS_PAYLOAD_2026_DENTE_STT_V5".repeat(256), "utf8");
			const validSha = crypto.createHash("sha256").update(validBytes).digest("hex");

			const testCatalog = [
				{
					...sttModule.getSttPackageById("gigaam-v3-e2e-ctc-int8"),
					cdnUrl: "https://updates.dentecrm.ru/models/stt/test-pack.onnx",
					fallbackUrls: [],
					sha256: validSha,
					sizeBytes: validBytes.byteLength,
				},
			];

			// 2a. Valid streaming download + progress events + atomic rename
			const progressEvents = [];
			const downloader = new sttModule.SttPackageDownloader({
				storageRoot: tmpRoot,
				catalog: testCatalog,
				fetchImpl: async (_url, init) => {
					const rangeHeader = init && init.headers && init.headers.Range;
					let slice = validBytes;
					let status = 200;
					if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
						const start = Number.parseInt(rangeHeader.slice(6), 10);
						slice = validBytes.subarray(start);
						status = 206;
					}
					const stream = new ReadableStream({
						start(controller) {
							const mid = Math.floor(slice.byteLength / 2);
							controller.enqueue(slice.subarray(0, mid));
							controller.enqueue(slice.subarray(mid));
							controller.close();
						},
					});
					return new Response(stream, {
						status,
						headers: { "content-length": String(slice.byteLength) },
					});
				},
			});
			downloader.onProgress((ev) => progressEvents.push(ev));

			const res = await downloader.downloadPackage("gigaam-v3-e2e-ctc-int8");
			assert.equal(res.ok, true);
			assert.equal(res.sha256, validSha);
			assert.equal(fs.existsSync(res.weightsPath), true);
			assert.equal(progressEvents.some((e) => e.status === "downloading"), true);
			assert.equal(progressEvents.some((e) => e.status === "verifying"), true);
			assert.equal(progressEvents.some((e) => e.status === "ready" && e.progressPct === 100), true);

			// Delete package and assert real disk reclamation
			const delRes = await downloader.deletePackage("gigaam-v3-e2e-ctc-int8");
			assert.equal(delRes.ok, true);
			assert.equal(delRes.removed, true);
			assert.ok(delRes.freedBytes >= validBytes.byteLength);
			assert.equal(fs.existsSync(res.weightsPath), false);

			// 2b. Range resume from partial .part file
			const { tmpDir, tmpPath } = sttModule.resolvePackagePaths(tmpRoot, testCatalog[0]);
			await fsp.mkdir(tmpDir, { recursive: true });
			await fsp.writeFile(tmpPath, validBytes.subarray(0, 512));
			const resumed = await downloader.downloadPackage("gigaam-v3-e2e-ctc-int8", { resume: true });
			assert.equal(resumed.ok, true);
			assert.equal(resumed.sizeBytes, validBytes.byteLength);

			// 2c. 1-byte tampered payload MUST reject with STT_SHA256_MISMATCH and delete .tmp
			await downloader.deletePackage("gigaam-v3-e2e-ctc-int8");
			const tamperedBytes = Buffer.from(validBytes);
			tamperedBytes[10] ^= 0xff;
			const tamperDownloader = new sttModule.SttPackageDownloader({
				storageRoot: tmpRoot,
				catalog: testCatalog,
				fetchImpl: async () =>
					new Response(tamperedBytes, {
						status: 200,
						headers: { "content-length": String(tamperedBytes.byteLength) },
					}),
			});
			await assert.rejects(
				() => tamperDownloader.downloadPackage("gigaam-v3-e2e-ctc-int8"),
				/STT_SHA256_MISMATCH/,
			);
			assert.equal(fs.existsSync(tmpPath), false, ".tmp file must be removed on SHA-256 mismatch");
			assert.equal(fs.existsSync(res.weightsPath), false, "Corrupted weights must never be promoted");
		} finally {
			await fsp.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it("3. Runs Silero VAD gate, respects Gemini Live online primary, launches sherpa-onnx with hotwords & RAM lease preemption, unloads after idleUnloadMs, and falls back honestly", async () => {
		const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-stt-runner-"));
		try {
			const pkg = sttModule.getSttPackageById("gigaam-v3-e2e-ctc-int8");
			const { packDir, finalWeightsPath } = sttModule.resolvePackagePaths(tmpRoot, pkg);
			await fsp.mkdir(packDir, { recursive: true });
			await fsp.writeFile(finalWeightsPath, Buffer.from("mock-weights", "utf8"));

			const arbitrator = new fleetGuard.ElectronResourceLeaseArbitrator(280);
			let slicerEvicted = false;
			const slicerLease = arbitrator.acquire({
				workload: "cbct_slicer",
				holderId: "bg_slicer",
				requestedRamMb: 64,
				onEvict: () => {
					slicerEvicted = true;
				},
			});
			assert.equal(slicerLease.granted, true);

			let spawnedCommand = null;
			let spawnedArgs = null;
			let spawnedOptions = null;
			let childKilled = false;
			const jobAssignedPids = [];

			const mockSpawn = (cmd, args, opts) => {
				spawnedCommand = cmd;
				spawnedArgs = args;
				spawnedOptions = opts;
				const child = new EventEmitter();
				child.pid = 42424;
				child.killed = false;
				child.stdin = new PassThrough();
				child.stdout = new PassThrough();
				child.stderr = new PassThrough();
				child.stdin.on("data", () => {
					child.stdout.write(`${JSON.stringify({ text: "Зуб 36 кариес дентина, анестезия артикаин" })}\n`);
				});
				child.kill = () => {
					child.killed = true;
					childKilled = true;
					child.emit("exit", 0);
					return true;
				};
				return child;
			};

			const cloudCalls = [];
			const runner = new sttModule.LocalSttRunner({
				storageRoot: tmpRoot,
				binaryPath: "C:\\tools\\sherpa-onnx-offline.exe",
				idleUnloadMs: 90,
				spawnFn: mockSpawn,
				leaseArbitrator: arbitrator,
				jobObjectAssignFn: (pid) => jobAssignedPids.push(pid),
				cloudFallbackFn: async (input) => {
					cloudCalls.push(input);
					return { text: "Облачная диктовка", engineUsed: "gemini_live_bidi" };
				},
			});

			try {
				// 3a. Pure silence is blocked by Silero VAD gate without touching ASR or cloud
				const silenceRes = await runner.transcribePcm16({
					pcm16LeBuffer: createSilencePcm16Buffer(200),
					isOnline: false,
				});
				assert.equal(silenceRes.ok, true);
				assert.equal(silenceRes.text, "");
				assert.equal(silenceRes.engineUsed, "silero_vad_filtered");
				assert.equal(spawnedCommand, null);

				// 3b. Online normal mode keeps Google Gemini Live BiDi as primary
				const onlineRes = await runner.transcribePcm16({
					pcm16LeBuffer: createSpeechPcm16Buffer(200),
					isOnline: true,
					rfOnly: false,
				});
				assert.equal(onlineRes.ok, true);
				assert.equal(onlineRes.engineUsed, "gemini_live_bidi");
				assert.equal(cloudCalls.length, 1);

				// 3c. Offline dictation spawns local sherpa-onnx with windowsHide, hotwords, RAM preemption, and Job Object
				const offlineRes = await runner.transcribePcm16({
					pcm16LeBuffer: createSpeechPcm16Buffer(200),
					isOnline: false,
				});
				assert.equal(offlineRes.ok, true);
				assert.equal(offlineRes.text, "Зуб 36 кариес дентина, анестезия артикаин");
				assert.equal(spawnedOptions.windowsHide, true);
				assert.ok(spawnedArgs.includes("--decoding-method") && spawnedArgs.includes("modified_beam_search"));
				assert.ok(spawnedArgs.includes("--hotwords-file"));
				assert.equal(slicerEvicted, true, "Low-priority CBCT slicer lease must yield RAM to STT on 4 GB PC");
				assert.deepEqual(jobAssignedPids, [42424]);
				assert.equal(runner.isWorkerLoaded(), true);

				// 3d. After idleUnloadMs (90ms), worker is automatically unloaded & RAM lease released
				await new Promise((r) => setTimeout(r, 150));
				assert.equal(childKilled, true, "Worker must unload automatically after idleUnloadMs");
				assert.equal(runner.isWorkerLoaded(), false);
				assert.equal(runner.getStateSnapshot().activeLeaseId, null);

				// 3e. Honest fallback when local weights are missing
				await fsp.rm(finalWeightsPath, { force: true });
				const fallbackRes = await runner.transcribePcm16({
					pcm16LeBuffer: createSpeechPcm16Buffer(200),
					isOnline: false,
					rfOnly: true,
				});
				assert.equal(fallbackRes.ok, true);
				assert.equal(fallbackRes.fallbackUsed, true);
				assert.equal(fallbackRes.fallbackReason, "WEIGHTS_NOT_DOWNLOADED");
			} finally {
				runner.dispose();
			}
		} finally {
			await fsp.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});
