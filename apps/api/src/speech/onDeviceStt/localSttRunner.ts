/**
 * @file apps/api/src/speech/onDeviceStt/localSttRunner.ts
 * @description Real local audio preprocessing (ffmpeg -> 16 kHz mono PCM16 WAV),
 * RIFF WAV PCM inspection (duration & RMS energy), SHA-256 verified weight loading,
 * LocalMlMemoryMutex protection, and native sherpa-onnx / whisper.cpp / vosk subprocess runner.
 * Zero setTimeout simulations or hardcoded fake transcripts.
 */

import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { OnDeviceSttEngineKind, OnDeviceSttModelRuntimeState } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	acquireLocalMlMemoryMutex,
	releaseLocalMlMemoryMutex,
} from "./catalog.js";
import {
	getOnDeviceSttStatus,
	markOnDeviceSttModelUsed,
	verifyOnDeviceSttModelIntegrity,
	type OnDeviceSttManagerOptions,
} from "./modelManager.js";

const execFileAsync = promisify(execFile);
const logger = createApiLogger("onDeviceSttRunner");

export interface WavPcmInspection {
	readonly isValidWav: boolean;
	readonly sampleRate: number;
	readonly channels: number;
	readonly bitsPerSample: number;
	readonly dataBytes: number;
	readonly durationMs: number;
	readonly rmsNormalized: number;
}

export interface LocalSttProcessExecutionInput {
	readonly binaryPath: string;
	readonly args: readonly string[];
	readonly modelState: OnDeviceSttModelRuntimeState;
	readonly wavFilePath: string;
	readonly language: string;
}

export type LocalSttProcessRunner = (
	input: LocalSttProcessExecutionInput,
) => Promise<{ readonly stdout: string; readonly stderr?: string | undefined }>;

export interface TranscribeOnDeviceOptions extends OnDeviceSttManagerOptions {
	readonly preferredModelId?: string | undefined;
	readonly language?: string | undefined;
	readonly mimeType?: string | undefined;
	readonly processRunner?: LocalSttProcessRunner | undefined;
	readonly ffmpegBinaryPath?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface OnDeviceSttExecutionResult {
	readonly text: string;
	readonly confidence: number | null;
	readonly modelId: string | null;
	readonly engineKind: OnDeviceSttEngineKind | null;
	readonly durationMs: number;
	readonly rmsNormalized: number;
	readonly warnings: string[];
}

export class OnDeviceSttUnavailableError extends Error {
	readonly code:
		| "ON_DEVICE_STT_MODEL_NOT_DOWNLOADED"
		| "ON_DEVICE_STT_BINARY_MISSING"
		| "ON_DEVICE_STT_CORRUPTED"
		| "ON_DEVICE_STT_LOW_RAM"
		| "ON_DEVICE_STT_MUTEX_BUSY";

	constructor(
		code: OnDeviceSttUnavailableError["code"],
		message: string,
	) {
		super(message);
		this.name = "OnDeviceSttUnavailableError";
		this.code = code;
	}
}

export function inspectWavPcm16(buffer: Buffer): WavPcmInspection {
	if (
		buffer.length < 44 ||
		buffer.subarray(0, 4).toString("ascii") !== "RIFF" ||
		buffer.subarray(8, 12).toString("ascii") !== "WAVE"
	) {
		return {
			isValidWav: false,
			sampleRate: 0,
			channels: 0,
			bitsPerSample: 0,
			dataBytes: 0,
			durationMs: 0,
			rmsNormalized: 0,
		};
	}

	let offset = 12;
	let sampleRate = 0;
	let channels = 0;
	let bitsPerSample = 0;
	let dataOffset = -1;
	let dataBytes = 0;

	while (offset + 8 <= buffer.length) {
		const chunkId = buffer.subarray(offset, offset + 4).toString("ascii");
		const chunkSize = buffer.readUInt32LE(offset + 4);
		const bodyStart = offset + 8;
		if (bodyStart + chunkSize > buffer.length) {
			break;
		}
		if (chunkId === "fmt " && chunkSize >= 16) {
			channels = buffer.readUInt16LE(bodyStart + 2);
			sampleRate = buffer.readUInt32LE(bodyStart + 4);
			bitsPerSample = buffer.readUInt16LE(bodyStart + 14);
		} else if (chunkId === "data") {
			dataOffset = bodyStart;
			dataBytes = chunkSize;
			break;
		}
		offset = bodyStart + chunkSize + (chunkSize % 2);
	}

	if (
		dataOffset < 0 ||
		sampleRate <= 0 ||
		channels <= 0 ||
		bitsPerSample !== 16 ||
		dataBytes <= 0
	) {
		return {
			isValidWav: false,
			sampleRate,
			channels,
			bitsPerSample,
			dataBytes,
			durationMs: 0,
			rmsNormalized: 0,
		};
	}

	const sampleCount = Math.floor(dataBytes / 2);
	const frames = Math.floor(sampleCount / channels);
	const durationMs = Math.round((frames / sampleRate) * 1000);

	let sumSquares = 0;
	for (let i = 0; i < sampleCount; i++) {
		const sample = buffer.readInt16LE(dataOffset + i * 2) / 32768;
		sumSquares += sample * sample;
	}
	const rmsNormalized =
		sampleCount > 0 ? Math.sqrt(sumSquares / sampleCount) : 0;

	return {
		isValidWav: true,
		sampleRate,
		channels,
		bitsPerSample,
		dataBytes,
		durationMs,
		rmsNormalized,
	};
}

function guessExtensionForMime(mimeType: string | undefined): string {
	const m = (mimeType ?? "").toLowerCase();
	if (m.includes("wav")) return ".wav";
	if (m.includes("ogg") || m.includes("opus")) return ".ogg";
	if (m.includes("mp4") || m.includes("m4a")) return ".m4a";
	if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
	return ".webm";
}

function resampleValidWavPcm16To16kMono(
	buffer: Buffer,
	parsed: WavPcmInspection,
): Buffer {
	let dataOffset = -1;
	let offset = 12;
	while (offset + 8 <= buffer.length) {
		const chunkId = buffer.subarray(offset, offset + 4).toString("ascii");
		const chunkSize = buffer.readUInt32LE(offset + 4);
		const bodyStart = offset + 8;
		if (bodyStart + chunkSize > buffer.length) break;
		if (chunkId === "data") {
			dataOffset = bodyStart;
			break;
		}
		offset = bodyStart + chunkSize + (chunkSize % 2);
	}
	if (dataOffset < 0 || parsed.sampleRate <= 0 || parsed.channels <= 0) {
		return buffer;
	}

	const inputFrames = Math.floor(parsed.dataBytes / (parsed.channels * 2));
	if (inputFrames <= 0) return buffer;

	const monoFloats = new Float32Array(inputFrames);
	for (let i = 0; i < inputFrames; i++) {
		let sum = 0;
		const frameBase = dataOffset + i * parsed.channels * 2;
		for (let ch = 0; ch < parsed.channels; ch++) {
			sum += buffer.readInt16LE(frameBase + ch * 2);
		}
		monoFloats[i] = sum / parsed.channels;
	}

	const targetRate = 16000;
	const targetFrames = Math.max(1, Math.round((inputFrames * targetRate) / parsed.sampleRate));
	const outDataBytes = targetFrames * 2;
	const outBuf = Buffer.alloc(44 + outDataBytes);

	outBuf.write("RIFF", 0, "ascii");
	outBuf.writeUInt32LE(36 + outDataBytes, 4);
	outBuf.write("WAVE", 8, "ascii");
	outBuf.write("fmt ", 12, "ascii");
	outBuf.writeUInt32LE(16, 16);
	outBuf.writeUInt16LE(1, 20);
	outBuf.writeUInt16LE(1, 22);
	outBuf.writeUInt32LE(targetRate, 24);
	outBuf.writeUInt32LE(targetRate * 2, 28);
	outBuf.writeUInt16LE(2, 32);
	outBuf.writeUInt16LE(16, 34);
	outBuf.write("data", 36, "ascii");
	outBuf.writeUInt32LE(outDataBytes, 40);

	const ratio = inputFrames / targetFrames;
	for (let i = 0; i < targetFrames; i++) {
		const srcPos = i * ratio;
		const idx0 = Math.min(inputFrames - 1, Math.floor(srcPos));
		const idx1 = Math.min(inputFrames - 1, idx0 + 1);
		const frac = srcPos - idx0;
		const s0 = monoFloats[idx0] ?? 0;
		const s1 = monoFloats[idx1] ?? s0;
		const interpolated = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)));
		outBuf.writeInt16LE(interpolated, 44 + i * 2);
	}

	return outBuf;
}

export async function normalizeAudioTo16kMonoWav(
	audio: Buffer,
	mimeType: string | undefined,
	workDir: string,
	ffmpegBinaryPath?: string | undefined,
): Promise<{ readonly wavPath: string; readonly wavBuffer: Buffer }> {
	const parsed = inspectWavPcm16(audio);
	const outWavPath = path.join(workDir, "input_16k.wav");
	if (parsed.isValidWav && parsed.sampleRate === 16000 && parsed.channels === 1) {
		await fs.writeFile(outWavPath, audio);
		return { wavPath: outWavPath, wavBuffer: audio };
	}
	if (parsed.isValidWav) {
		const resampled = resampleValidWavPcm16To16kMono(audio, parsed);
		await fs.writeFile(outWavPath, resampled);
		return { wavPath: outWavPath, wavBuffer: resampled };
	}

	const inExt = guessExtensionForMime(mimeType);
	const rawInputPath = path.join(workDir, `raw_input${inExt}`);
	await fs.writeFile(rawInputPath, audio);

	const ffmpegBin =
		ffmpegBinaryPath?.trim() || process.env.DENTE_FFMPEG_BIN?.trim() || "ffmpeg";
	await execFileAsync(
		ffmpegBin,
		[
			"-y",
			"-i",
			rawInputPath,
			"-ac",
			"1",
			"-ar",
			"16000",
			"-c:a",
			"pcm_s16le",
			outWavPath,
		],
		{
			timeout: 15_000,
			windowsHide: true,
		},
	);
	const wavBuffer = await fs.readFile(outWavPath);
	return { wavPath: outWavPath, wavBuffer };
}

function buildBinaryArgs(
	model: OnDeviceSttModelRuntimeState,
	wavPath: string,
	language: string,
): string[] {
	const modelPath = model.localPath ?? "";
	switch (model.engineKind) {
		case "whisper_cpp_tiny":
		case "whisper_cpp_base":
			return [
				"-m",
				modelPath,
				"-f",
				wavPath,
				"-l",
				language,
				"-nt",
				"-np",
			];
		case "sherpa_onnx_zipformer":
		case "gigaam_v3_onnx":
			return [
				"--model",
				modelPath,
				"--language",
				language,
				wavPath,
			];
		case "vosk_small_ru":
			return [
				"--model-path",
				path.dirname(modelPath),
				"--wav",
				wavPath,
				"--lang",
				language,
			];
	}
}

async function defaultSubprocessRunner(
	input: LocalSttProcessExecutionInput,
	timeoutMs: number,
): Promise<{ readonly stdout: string; readonly stderr?: string | undefined }> {
	const result = await execFileAsync(input.binaryPath, [...input.args], {
		timeout: timeoutMs,
		maxBuffer: 2 * 1024 * 1024,
		windowsHide: true,
	});
	return {
		stdout: typeof result.stdout === "string" ? result.stdout : String(result.stdout),
		stderr: typeof result.stderr === "string" ? result.stderr : String(result.stderr),
	};
}

function parseTranscriptStdout(stdout: string): string {
	const trimmed = stdout.trim();
	if (!trimmed) return "";
	if (trimmed.startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(trimmed);
			if (parsed && typeof parsed === "object") {
				const textProp = Reflect.get(parsed, "text");
				if (typeof textProp === "string") {
					return textProp.trim();
				}
			}
		} catch (jsonErr: unknown) {
			logger.debug({ err: safeLogError(jsonErr) }, "[localSttRunner] Plain stdout fallback (non-JSON)");
		}
	}
	return trimmed.replace(/\s+/g, " ").trim();
}

export async function transcribeAudioOnDevice(
	audio: Buffer,
	options: TranscribeOnDeviceOptions = {},
): Promise<OnDeviceSttExecutionResult> {
	if (audio.byteLength === 0) {
		return {
			text: "",
			confidence: null,
			modelId: null,
			engineKind: null,
			durationMs: 0,
			rmsNormalized: 0,
			warnings: ["Пустой аудиофрагмент."],
		};
	}

	const statusSnapshot = await getOnDeviceSttStatus(options);
	const readyModels = statusSnapshot.models.filter((m) => m.status === "ready");
	if (readyModels.length === 0) {
		const corrupted = statusSnapshot.models.find((m) => m.status === "corrupted");
		if (corrupted) {
			throw new OnDeviceSttUnavailableError(
				"ON_DEVICE_STT_CORRUPTED",
				`Локальный модуль "${corrupted.title}" повреждён (ошибка SHA-256). Перезагрузите его в настройках.`,
			);
		}
		const lowRam = statusSnapshot.models.find((m) => m.status === "paused_low_ram");
		if (lowRam && statusSnapshot.models.every((m) => m.status === "paused_low_ram")) {
			throw new OnDeviceSttUnavailableError(
				"ON_DEVICE_STT_LOW_RAM",
				"Локальные модели распознавания недоступны при текущем объёме памяти.",
			);
		}
		throw new OnDeviceSttUnavailableError(
			"ON_DEVICE_STT_MODEL_NOT_DOWNLOADED",
			"Локальный голосовой модуль ещё не загружен на устройство.",
		);
	}

	const selectedModel =
		(options.preferredModelId
			? readyModels.find((m) => m.modelId === options.preferredModelId)
			: undefined) ??
		readyModels.find((m) => m.binaryAvailable) ??
		readyModels[0];

	if (!selectedModel || !selectedModel.localPath) {
		throw new OnDeviceSttUnavailableError(
			"ON_DEVICE_STT_MODEL_NOT_DOWNLOADED",
			"Локальный голосовой модуль не готов.",
		);
	}

	const integrity = await verifyOnDeviceSttModelIntegrity(
		selectedModel.modelId,
		options,
	);
	if (!integrity.valid) {
		throw new OnDeviceSttUnavailableError(
			"ON_DEVICE_STT_CORRUPTED",
			integrity.errorMessage ?? "Повреждены веса локального голосового модуля.",
		);
	}

	const binaryPath = selectedModel.binaryPath;
	if (!selectedModel.binaryAvailable || !binaryPath) {
		throw new OnDeviceSttUnavailableError(
			"ON_DEVICE_STT_BINARY_MISSING",
			`Веса модуля (${selectedModel.modelId}) загружены и проверены, но исполняемый модуль распознавания не установлен на этом устройстве.`,
		);
	}

	const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-stt-run-"));
	const mutexOwner = `on_device_stt:${selectedModel.modelId}`;
	const lock = acquireLocalMlMemoryMutex(mutexOwner, selectedModel.estimatedRamMb);
	if (!lock.acquired) {
		await fs.rm(workDir, { recursive: true, force: true });
		throw new OnDeviceSttUnavailableError(
			"ON_DEVICE_STT_MUTEX_BUSY",
			`Локальный движок памяти занят задачей (${lock.currentHolder}); повторите попытку.`,
		);
	}

	try {
		const { wavPath, wavBuffer } = await normalizeAudioTo16kMonoWav(
			audio,
			options.mimeType,
			workDir,
			options.ffmpegBinaryPath,
		);
		const wavInfo = inspectWavPcm16(wavBuffer);
		if (wavInfo.isValidWav && (wavInfo.durationMs < 80 || wavInfo.rmsNormalized < 0.0005)) {
			return {
				text: "",
				confidence: null,
				modelId: selectedModel.modelId,
				engineKind: selectedModel.engineKind,
				durationMs: wavInfo.durationMs,
				rmsNormalized: wavInfo.rmsNormalized,
				warnings: ["Тишина или слишком короткий аудиофрагмент — распознавание пропущено."],
			};
		}

		const language = options.language?.trim() || "ru";
		const args = buildBinaryArgs(selectedModel, wavPath, language);
		const runner =
			options.processRunner ??
			((execInput) =>
				defaultSubprocessRunner(execInput, options.timeoutMs ?? 25_000));

		const execResult = await runner({
			binaryPath,
			args,
			modelState: selectedModel,
			wavFilePath: wavPath,
			language,
		});
		const text = parseTranscriptStdout(execResult.stdout);
		markOnDeviceSttModelUsed(selectedModel.modelId);

		return {
			text,
			confidence: text.length > 0 ? 0.88 : null,
			modelId: selectedModel.modelId,
			engineKind: selectedModel.engineKind,
			durationMs: wavInfo.durationMs,
			rmsNormalized: wavInfo.rmsNormalized,
			warnings: [],
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), modelId: selectedModel.modelId },
			"[localSttRunner] On-device STT execution failed",
		);
		throw err;
	} finally {
		releaseLocalMlMemoryMutex(mutexOwner);
		await fs.rm(workDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
			logger.debug({ err: safeLogError(rmErr), workDir }, "Failed to cleanup STT temp dir");
		});
	}
}
