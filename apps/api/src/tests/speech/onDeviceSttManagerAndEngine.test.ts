import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { OnDeviceSttModelCatalogEntry } from "@dental/shared";
import {
	acquireLocalMlMemoryMutex,
	detectHardwareTier,
	ON_DEVICE_STT_CATALOG,
	releaseLocalMlMemoryMutex,
} from "../../speech/onDeviceStt/catalog.js";
import {
	downloadOnDeviceSttModel,
	getOnDeviceSttStatus,
	removeOnDeviceSttModel,
	resetOnDeviceSttRuntimeProgressForTest,
	resolveOnDeviceSttStorageRoot,
	verifyOnDeviceSttModelIntegrity,
} from "../../speech/onDeviceStt/modelManager.js";
import {
	inspectWavPcm16,
	normalizeAudioTo16kMonoWav,
	OnDeviceSttUnavailableError,
	transcribeAudioOnDevice,
} from "../../speech/onDeviceStt/localSttRunner.js";

async function readWavSampleRateFromDisk(location: string): Promise<number> {
	const rawBytes = await fs.readFile(location);
	return inspectWavPcm16(rawBytes).sampleRate;
}

function createTestWavBuffer(options: {
	readonly sampleRate: number;
	readonly channels: number;
	readonly durationMs: number;
	readonly amplitude: number;
}): Buffer {
	const frames = Math.floor((options.sampleRate * options.durationMs) / 1000);
	const dataBytes = frames * options.channels * 2;
	const buf = Buffer.alloc(44 + dataBytes);

	buf.write("RIFF", 0, "ascii");
	buf.writeUInt32LE(36 + dataBytes, 4);
	buf.write("WAVE", 8, "ascii");
	buf.write("fmt ", 12, "ascii");
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20); // PCM
	buf.writeUInt16LE(options.channels, 22);
	buf.writeUInt32LE(options.sampleRate, 24);
	buf.writeUInt32LE(options.sampleRate * options.channels * 2, 28);
	buf.writeUInt16LE(options.channels * 2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write("data", 36, "ascii");
	buf.writeUInt32LE(dataBytes, 40);

	for (let i = 0; i < frames; i++) {
		const sampleVal =
			options.amplitude === 0
				? 0
				: Math.round(
						Math.sin((2 * Math.PI * 440 * i) / options.sampleRate) *
							options.amplitude *
							32767,
					);
		for (let ch = 0; ch < options.channels; ch++) {
			buf.writeInt16LE(sampleVal, 44 + (i * options.channels + ch) * 2);
		}
	}

	return buf;
}

describe("Telegram-style On-Device STT: Catalog, 4GB Guard, SHA-256 Download & Real Audio Runner", () => {
	let tmpDir: string;
	let sttDir: string;
	let server: http.Server;
	let baseUrl: string;
	let modelPayload: Buffer;
	let modelSha256: string;
	let corruptServeMode = false;

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-stt-test-"));
		sttDir = path.join(tmpDir, "app_data", "models", "stt");
		modelPayload = Buffer.from("DENTE_ONNX_QUANTIZED_WEIGHTS_V1_42KB_DATA".repeat(256), "utf8");
		modelSha256 = createHash("sha256").update(modelPayload).digest("hex");

		server = http.createServer((_req, res) => {
			const bytes = corruptServeMode
				? Buffer.from("CORRUPTED_TAMPERED_WEIGHTS", "utf8")
				: modelPayload;
			res.writeHead(200, {
				"Content-Type": "application/octet-stream",
				"Content-Length": String(bytes.byteLength),
			});
			res.end(bytes);
		});
		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	after(async () => {
		resetOnDeviceSttRuntimeProgressForTest();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await fs.rm(tmpDir, { recursive: true, force: true });
	});

	function buildTestCatalog(): OnDeviceSttModelCatalogEntry[] {
		return ON_DEVICE_STT_CATALOG.map((entry) =>
			entry.modelId === "sherpa-onnx-zipformer-ru"
				? {
						...entry,
						sha256: modelSha256,
						downloadUrl: `${baseUrl}/sherpa.onnx`,
					}
				: entry,
		);
	}

	it("1. Resolves isolated app_data/models/stt path outside DENTETB2 backups & updater slots", () => {
		const resolved = resolveOnDeviceSttStorageRoot(sttDir);
		assert.ok(resolved.endsWith(path.join("app_data", "models", "stt")));
		assert.equal(resolved.includes("backups"), false);
		assert.equal(resolved.includes("slot_a"), false);
		assert.equal(resolved.includes("slot_b"), false);
	});

	it("2. Enforces 4 GB potato RAM OOM guard (blocks GigaAM v3 ~1 GB RAM, allows Sherpa/Vosk/Whisper Tiny)", async () => {
		const fourGbBytes = 4 * 1024 * 1024 * 1024;
		const hw = detectHardwareTier(fourGbBytes);
		assert.equal(hw.hardwareTier, "potato_4gb");

		const status = await getOnDeviceSttStatus({
			storageRootDir: sttDir,
			totalMemBytesOverride: fourGbBytes,
			catalog: buildTestCatalog(),
		});
		assert.equal(status.hardwareTier, "potato_4gb");

		const gigaam = status.models.find((m) => m.modelId === "gigaam-v3-onnx-int8");
		const sherpa = status.models.find((m) => m.modelId === "sherpa-onnx-zipformer-ru");
		assert.ok(gigaam && sherpa);
		assert.equal(gigaam.status, "paused_low_ram");
		assert.equal(sherpa.status, "not_downloaded");

		await assert.rejects(
			() =>
				downloadOnDeviceSttModel("gigaam-v3-onnx-int8", {
					storageRootDir: sttDir,
					totalMemBytesOverride: fourGbBytes,
					catalog: buildTestCatalog(),
					allowLocalHttp: true,
				}),
			/STT_LOW_RAM_BLOCKED/,
		);
	});

	it("3. Rejects corrupted SHA-256 download, accepts verified streaming download, and detects disk tampering", async () => {
		resetOnDeviceSttRuntimeProgressForTest();
		const testCatalog = buildTestCatalog();

		// Unprovisioned checksum in seed catalog MUST fail closed (never accept dummy hashes)
		await assert.rejects(
			() =>
				downloadOnDeviceSttModel("vosk-small-ru", {
					storageRootDir: sttDir,
					totalMemBytesOverride: 4 * 1024 * 1024 * 1024,
					allowLocalHttp: true,
				}),
			/STT_CHECKSUM_UNPROVISIONED/,
		);

		// Corrupted stream -> rejected & cleaned up
		corruptServeMode = true;
		await assert.rejects(
			() =>
				downloadOnDeviceSttModel("sherpa-onnx-zipformer-ru", {
					storageRootDir: sttDir,
					totalMemBytesOverride: 4 * 1024 * 1024 * 1024,
					catalog: testCatalog,
					allowLocalHttp: true,
				}),
			/STT_SHA256_MISMATCH/,
		);

		// Valid stream -> downloaded, SHA-256 verified, status = ready
		corruptServeMode = false;
		const state = await downloadOnDeviceSttModel("sherpa-onnx-zipformer-ru", {
			storageRootDir: sttDir,
			totalMemBytesOverride: 4 * 1024 * 1024 * 1024,
			catalog: testCatalog,
			allowLocalHttp: true,
		});
		assert.equal(state.status, "ready");
		assert.equal(state.progressPct, 100);
		assert.equal(state.verifiedSha256, modelSha256);
		assert.ok(state.localPath);

		// Tamper file on disk after download -> integrity check catches corruption
		await fs.appendFile(state.localPath, Buffer.from("TAMPER"));
		const tamperedCheck = await verifyOnDeviceSttModelIntegrity(
			"sherpa-onnx-zipformer-ru",
			{ storageRootDir: sttDir, catalog: testCatalog },
		);
		assert.equal(tamperedCheck.valid, false);
		assert.equal(tamperedCheck.status, "corrupted");

		// Cleanup and re-download cleanly for runner tests
		await removeOnDeviceSttModel("sherpa-onnx-zipformer-ru", {
			storageRootDir: sttDir,
			catalog: testCatalog,
		});
		await downloadOnDeviceSttModel("sherpa-onnx-zipformer-ru", {
			storageRootDir: sttDir,
			totalMemBytesOverride: 4 * 1024 * 1024 * 1024,
			catalog: testCatalog,
			allowLocalHttp: true,
		});
	});

	it("4. Inspects real WAV PCM16 audio, normalizes 44.1kHz stereo via ffmpeg, enforces LocalMlMemoryMutex, and refuses missing binary honestly", async () => {
		const testCatalog = buildTestCatalog();
		const silenceWav = createTestWavBuffer({
			sampleRate: 16000,
			channels: 1,
			durationMs: 300,
			amplitude: 0,
		});
		const voicedWav = createTestWavBuffer({
			sampleRate: 16000,
			channels: 1,
			durationMs: 500,
			amplitude: 0.4,
		});

		const silenceInfo = inspectWavPcm16(silenceWav);
		assert.equal(silenceInfo.isValidWav, true);
		assert.equal(silenceInfo.rmsNormalized, 0);

		const voicedInfo = inspectWavPcm16(voicedWav);
		assert.equal(voicedInfo.isValidWav, true);
		assert.equal(voicedInfo.sampleRate, 16000);
		assert.equal(voicedInfo.channels, 1);
		assert.ok(voicedInfo.durationMs >= 490 && voicedInfo.durationMs <= 510);
		assert.ok(voicedInfo.rmsNormalized > 0.25);

		// Without native binary -> honest OnDeviceSttUnavailableError (NEVER fake setTimeout text!)
		await assert.rejects(
			() =>
				transcribeAudioOnDevice(voicedWav, {
					storageRootDir: sttDir,
					catalog: testCatalog,
					binaryProbeFn: () => ({ available: false, binaryPath: null }),
				}),
			(err: unknown) =>
				err instanceof OnDeviceSttUnavailableError &&
				err.code === "ON_DEVICE_STT_BINARY_MISSING",
		);

		// Silence WAV skips binary runner cleanly
		const silentResult = await transcribeAudioOnDevice(silenceWav, {
			storageRootDir: sttDir,
			catalog: testCatalog,
			binaryProbeFn: () => ({ available: true, binaryPath: "/opt/sherpa-onnx" }),
			processRunner: async () => {
				throw new Error("Should not invoke STT runner on digital silence");
			},
		});
		assert.equal(silentResult.text, "");
		assert.ok(silentResult.warnings.length > 0);

		// Mutex contention blocks concurrent heavy inference
		const lock = acquireLocalMlMemoryMutex("cbct_segmentation", 1800);
		assert.equal(lock.acquired, true);
		await assert.rejects(
			() =>
				transcribeAudioOnDevice(voicedWav, {
					storageRootDir: sttDir,
					catalog: testCatalog,
					binaryProbeFn: () => ({ available: true, binaryPath: "/opt/sherpa-onnx" }),
					processRunner: async () => ({ stdout: "should not run" }),
				}),
			(err: unknown) =>
				err instanceof OnDeviceSttUnavailableError &&
				err.code === "ON_DEVICE_STT_MUTEX_BUSY",
		);
		releaseLocalMlMemoryMutex("cbct_segmentation");

		// Real ffmpeg resampling test: 44.1 kHz stereo WAV -> 16 kHz mono WAV
		const stereo44k = createTestWavBuffer({
			sampleRate: 44100,
			channels: 2,
			durationMs: 300,
			amplitude: 0.35,
		});
		const ffmpegWork = await fs.mkdtemp(path.join(tmpDir, "ffmpeg-norm-"));
		const normalized = await normalizeAudioTo16kMonoWav(
			stereo44k,
			"audio/wav",
			ffmpegWork,
		);
		const normInspect = inspectWavPcm16(normalized.wavBuffer);
		assert.equal(normInspect.isValidWav, true);
		assert.equal(normInspect.sampleRate, 16000);
		assert.equal(normInspect.channels, 1);

		// Real voiced execution invokes binary with verified model weights & 16k WAV path
		let capturedArgs: readonly string[] = [];
		const okResult = await transcribeAudioOnDevice(stereo44k, {
			storageRootDir: sttDir,
			catalog: testCatalog,
			language: "ru",
			mimeType: "audio/wav",
			binaryProbeFn: () => ({ available: true, binaryPath: "sherpa-onnx-offline" }),
			processRunner: async (execInput) => {
				capturedArgs = execInput.args;
				const diskRate = await readWavSampleRateFromDisk(execInput.wavFilePath);
				assert.equal(diskRate, 16000);
				return {
					stdout: JSON.stringify({
						text: "Зуб шестнадцатый кариес дентина на жевательной поверхности",
					}),
				};
			},
		});
		assert.equal(
			okResult.text,
			"Зуб шестнадцатый кариес дентина на жевательной поверхности",
		);
		assert.equal(okResult.modelId, "sherpa-onnx-zipformer-ru");
		assert.equal(capturedArgs[0], "--model");
	});
});
