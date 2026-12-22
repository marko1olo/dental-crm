/**
 * @file apps/api/src/speech/onDeviceStt/modelManager.ts
 * @description Telegram-style On-Demand downloader, SHA-256 weight verifier,
 * storage root isolator (`app_data/models/stt/`, excluded from DENTETB2 & updater slots),
 * and 4 GB RAM OOM guard for local on-device STT models.
 */

import { createHash } from "node:crypto";
import { createWriteStream, existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type {
	OnDeviceSttModelCatalogEntry,
	OnDeviceSttModelRuntimeState,
	OnDeviceSttModelStatus,
	OnDeviceSttStatusResponse,
} from "@dental/shared";
import { validateSsrfSafeAiBaseUrl } from "../../ai/router/modelAdapters.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	detectHardwareTier,
	getActiveLocalMlMutexHolder,
	isModelSafeForHardware,
	ON_DEVICE_STT_CATALOG,
} from "./catalog.js";
import { extractTarGzSafely } from "./tarGzExtractor.js";

const logger = createApiLogger("onDeviceSttManager");

interface MutableProgressState {
	status: OnDeviceSttModelStatus;
	downloadedBytes: number;
	totalBytes: number;
	errorMessage: string | null;
	lastUsedAt: string | null;
}

const runtimeProgress = new Map<string, MutableProgressState>();

export interface OnDeviceSttManagerOptions {
	readonly storageRootDir?: string | undefined;
	readonly totalMemBytesOverride?: number | undefined;
	readonly catalog?: readonly OnDeviceSttModelCatalogEntry[] | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly allowLocalHttp?: boolean | undefined;
	readonly maxDownloadBytes?: number | undefined;
	readonly binaryProbeFn?:
		| ((entry: OnDeviceSttModelCatalogEntry) => {
				readonly available: boolean;
				readonly binaryPath: string | null;
		  })
		| undefined;
}

interface VerifiedMetadataFile {
	readonly modelId: string;
	readonly verifiedSha256: string;
	readonly bytes: number;
	readonly mtimeMs?: number | undefined;
	readonly verifiedAt: string;
}

export function resolveOnDeviceSttStorageRoot(
	overrideDir?: string | undefined,
): string {
	if (overrideDir && overrideDir.trim().length > 0) {
		return path.resolve(overrideDir.trim());
	}
	const envDir = process.env.DENTE_ON_DEVICE_STT_DIR?.trim();
	if (envDir && envDir.length > 0) {
		return path.resolve(envDir);
	}
	const dataDir =
		process.env.DENTE_DATA_DIR?.trim() ||
		path.join(os.tmpdir(), "dente-crm-runtime");
	const normalizedDataDir = path.resolve(dataDir);
	if (path.basename(normalizedDataDir).toLowerCase() === "app_data") {
		return path.join(normalizedDataDir, "models", "stt");
	}
	return path.join(normalizedDataDir, "app_data", "models", "stt");
}

function resolveCatalog(
	overrideCatalog?: readonly OnDeviceSttModelCatalogEntry[] | undefined,
): readonly OnDeviceSttModelCatalogEntry[] {
	return overrideCatalog ?? ON_DEVICE_STT_CATALOG;
}

export function findOnDeviceSttCatalogEntry(
	modelId: string,
	overrideCatalog?: readonly OnDeviceSttModelCatalogEntry[] | undefined,
): OnDeviceSttModelCatalogEntry | undefined {
	return resolveCatalog(overrideCatalog).find((e) => e.modelId === modelId);
}

function resolveModelPaths(
	storageRoot: string,
	entry: OnDeviceSttModelCatalogEntry,
): {
	readonly modelDir: string;
	readonly weightsPath: string;
	readonly tmpPath: string;
	readonly metadataPath: string;
} {
	const safeSubdir = path.basename(entry.relativeSubdir);
	const safeFile = path.basename(entry.entryFileName);
	const modelDir = path.join(storageRoot, safeSubdir);
	const weightsPath = path.join(modelDir, safeFile);
	return {
		modelDir,
		weightsPath,
		tmpPath: `${weightsPath}.download.tmp`,
		metadataPath: path.join(modelDir, ".verified.json"),
	};
}

export async function computeFileSha256(filePath: string): Promise<string> {
	const hash = createHash("sha256");
	const fh = await fs.open(filePath, "r");
	try {
		const buf = Buffer.allocUnsafe(64 * 1024);
		let bytesRead = 0;
		do {
			const res = await fh.read(buf, 0, buf.length, null);
			bytesRead = res.bytesRead;
			if (bytesRead > 0) {
				hash.update(buf.subarray(0, bytesRead));
			}
		} while (bytesRead > 0);
	} finally {
		await fh.close();
	}
	return hash.digest("hex");
}

function findExecutableInDirOrPath(candidateNames: readonly string[]): string | null {
	const dataDir = process.env.DENTE_DATA_DIR?.trim();
	const extraBins = dataDir ? [path.join(path.resolve(dataDir), "bin")] : [];
	const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
	for (const dir of [...extraBins, ...pathDirs]) {
		for (const name of candidateNames) {
			const full = path.join(dir, name);
			if (existsSync(full)) return full;
		}
	}
	return null;
}

export function probeLocalSttBinary(
	entry: OnDeviceSttModelCatalogEntry,
): { readonly available: boolean; readonly binaryPath: string | null } {
	const envMap: Record<OnDeviceSttModelCatalogEntry["engineKind"], string | undefined> = {
		sherpa_onnx_zipformer: process.env.DENTE_SHERPA_ONNX_BIN?.trim(),
		whisper_cpp_tiny: process.env.DENTE_WHISPER_CLI_BIN?.trim(),
		whisper_cpp_base: process.env.DENTE_WHISPER_CLI_BIN?.trim(),
		vosk_small_ru: process.env.DENTE_VOSK_RUNNER_BIN?.trim(),
		gigaam_v3_onnx: process.env.DENTE_SHERPA_ONNX_BIN?.trim(),
	};
	const configured = envMap[entry.engineKind];
	if (configured && configured.length > 0) {
		const isExplicitPath = configured.includes(path.sep) || configured.includes("/");
		if (!isExplicitPath || existsSync(configured)) {
			return { available: true, binaryPath: configured };
		}
		logger.warn(
			{ configured, engineKind: entry.engineKind },
			"[onDeviceStt] Configured STT binary path does not exist on disk",
		);
		return { available: false, binaryPath: null };
	}

	const defaultNames: Record<OnDeviceSttModelCatalogEntry["engineKind"], readonly string[]> = {
		sherpa_onnx_zipformer: ["sherpa-onnx-offline.exe", "sherpa-onnx-offline"],
		whisper_cpp_tiny: ["whisper-cli.exe", "whisper-cli"],
		whisper_cpp_base: ["whisper-cli.exe", "whisper-cli"],
		vosk_small_ru: ["vosk-runner.exe", "vosk-runner"],
		gigaam_v3_onnx: ["sherpa-onnx-offline.exe", "sherpa-onnx-offline"],
	};
	const discovered = findExecutableInDirOrPath(defaultNames[entry.engineKind]);
	if (discovered) {
		return { available: true, binaryPath: discovered };
	}
	return { available: false, binaryPath: null };
}

function isLoopbackUrl(urlStr: string): boolean {
	if (!URL.canParse(urlStr)) return false;
	const parsed = new URL(urlStr);
	return (
		(parsed.protocol === "http:" || parsed.protocol === "https:") &&
		(parsed.hostname === "127.0.0.1" ||
			parsed.hostname === "localhost" ||
			parsed.hostname === "::1" ||
			parsed.hostname === "[::1]")
	);
}

async function readVerifiedMetadata(
	metadataPath: string,
): Promise<VerifiedMetadataFile | null> {
	try {
		const raw = await fs.readFile(metadataPath, "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return null;
		const modelId = Reflect.get(parsed, "modelId");
		const verifiedSha256 = Reflect.get(parsed, "verifiedSha256");
		const bytes = Reflect.get(parsed, "bytes");
		const mtimeMs = Reflect.get(parsed, "mtimeMs");
		const verifiedAt = Reflect.get(parsed, "verifiedAt");
		if (
			typeof modelId === "string" &&
			typeof verifiedSha256 === "string" &&
			typeof bytes === "number" &&
			typeof verifiedAt === "string"
		) {
			return {
				modelId,
				verifiedSha256,
				bytes,
				mtimeMs: typeof mtimeMs === "number" ? mtimeMs : undefined,
				verifiedAt,
			};
		}
		return null;
	} catch (err: unknown) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT") {
			logger.warn({ err: safeLogError(err), metadataPath }, "[onDeviceStt] Corrupted .verified.json metadata");
		}
		return null;
	}
}

export async function verifyOnDeviceSttModelIntegrity(
	modelId: string,
	options: OnDeviceSttManagerOptions = {},
): Promise<{
	readonly valid: boolean;
	readonly status: OnDeviceSttModelStatus;
	readonly weightsPath: string | null;
	readonly actualSha256: string | null;
	readonly errorMessage: string | null;
}> {
	const entry = findOnDeviceSttCatalogEntry(modelId, options.catalog);
	if (!entry) {
		return {
			valid: false,
			status: "unsupported_device",
			weightsPath: null,
			actualSha256: null,
			errorMessage: `Неизвестная модель распознавания: ${modelId}`,
		};
	}

	const root = resolveOnDeviceSttStorageRoot(options.storageRootDir);
	const { weightsPath } = resolveModelPaths(root, entry);

	try {
		const stat = await fs.stat(weightsPath);
		if (!stat.isFile() || stat.size === 0) {
			return {
				valid: false,
				status: "corrupted",
				weightsPath,
				actualSha256: null,
				errorMessage: "Файл весов пуст или повреждён.",
			};
		}
		if (!entry.sha256) {
			return {
				valid: false,
				status: "corrupted",
				weightsPath,
				actualSha256: null,
				errorMessage: "Контрольная сумма модели не задана в подписанной конфигурации.",
			};
		}
		const actualSha = await computeFileSha256(weightsPath);
		if (actualSha.toLowerCase() !== entry.sha256.toLowerCase()) {
			return {
				valid: false,
				status: "corrupted",
				weightsPath,
				actualSha256: actualSha,
				errorMessage: "Контрольная сумма SHA-256 локальной модели не совпадает.",
			};
		}
		return {
			valid: true,
			status: "ready",
			weightsPath,
			actualSha256: actualSha,
			errorMessage: null,
		};
	} catch (err: unknown) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ENOENT") {
			return {
				valid: false,
				status: "not_downloaded",
				weightsPath: null,
				actualSha256: null,
				errorMessage: null,
			};
		}
		return {
			valid: false,
			status: "corrupted",
			weightsPath,
			actualSha256: null,
			errorMessage: err instanceof Error ? err.message : String(err),
		};
	}
}

export async function downloadOnDeviceSttModel(
	modelId: string,
	options: OnDeviceSttManagerOptions & {
		readonly forceRedownload?: boolean | undefined;
	} = {},
): Promise<OnDeviceSttModelRuntimeState> {
	const entry = findOnDeviceSttCatalogEntry(modelId, options.catalog);
	if (!entry) {
		throw new Error(`STT_MODEL_NOT_FOUND: ${modelId}`);
	}

	const { hardwareTier, systemRamMb } = detectHardwareTier(
		options.totalMemBytesOverride,
	);
	const hwGuard = isModelSafeForHardware(entry, hardwareTier, systemRamMb);
	if (!hwGuard.allowed) {
		runtimeProgress.set(modelId, {
			status: "paused_low_ram",
			downloadedBytes: 0,
			totalBytes: Math.round(entry.archiveSizeMb * 1024 * 1024),
			errorMessage: hwGuard.reason,
			lastUsedAt: null,
		});
		throw new Error(`STT_LOW_RAM_BLOCKED: ${hwGuard.reason}`);
	}
	if (!entry.sha256) {
		throw new Error(
			`STT_CHECKSUM_UNPROVISIONED: SHA-256 checksum for ${modelId} must be provisioned by a signed manifest before downloading`,
		);
	}

	const root = resolveOnDeviceSttStorageRoot(options.storageRootDir);
	const { modelDir, weightsPath, tmpPath, metadataPath } = resolveModelPaths(
		root,
		entry,
	);

	if (!options.forceRedownload) {
		const existingCheck = await verifyOnDeviceSttModelIntegrity(modelId, options);
		if (existingCheck.valid) {
			const stat = await fs.stat(weightsPath);
			runtimeProgress.set(modelId, {
				status: "ready",
				downloadedBytes: stat.size,
				totalBytes: stat.size,
				errorMessage: null,
				lastUsedAt: new Date().toISOString(),
			});
			const states = await getOnDeviceSttStatus(options);
			const found = states.models.find((m) => m.modelId === modelId);
			if (found) return found;
		}
	}

	let parsedDownloadUrl: URL;
	try {
		parsedDownloadUrl = new URL(entry.downloadUrl);
	} catch {
		throw new Error("STT_DOWNLOAD_URL_INVALID");
	}
	const protocol = parsedDownloadUrl.protocol.toLowerCase();
	if (protocol !== "https:" && protocol !== "http:") {
		throw new Error("STT_DOWNLOAD_URL_INVALID_PROTOCOL");
	}
	const allowLocal = Boolean(
		options.allowLocalHttp ||
			(options.fetchFn && isLoopbackUrl(parsedDownloadUrl.href)) ||
			(isLoopbackUrl(parsedDownloadUrl.href) &&
				process.env.DENTE_MODEL_MANIFEST_ALLOW_LOCAL_HTTP === "true"),
	);
	if (protocol === "http:" && !allowLocal) {
		throw new Error("STT_DOWNLOAD_URL_REQUIRES_HTTPS");
	}
	if (protocol === "https:") {
		const ssrf = await validateSsrfSafeAiBaseUrl(parsedDownloadUrl.href);
		if (!ssrf.valid) {
			throw new Error(`STT_DOWNLOAD_URL_BLOCKED: ${ssrf.error ?? "blocked"}`);
		}
	}

	await fs.mkdir(modelDir, { recursive: true });

	const approxTotalBytes = Math.round(entry.archiveSizeMb * 1024 * 1024);
	const maxAllowedBytes =
		options.maxDownloadBytes !== undefined && options.maxDownloadBytes > 0
			? options.maxDownloadBytes
			: Math.max(10 * 1024 * 1024, Math.ceil(approxTotalBytes * 1.25));
	runtimeProgress.set(modelId, {
		status: "downloading",
		downloadedBytes: 0,
		totalBytes: approxTotalBytes,
		errorMessage: null,
		lastUsedAt: null,
	});

	const fetchImpl = options.fetchFn ?? fetch;
	const hash = createHash("sha256");
	let downloadedBytes = 0;

	try {
		const response = await fetchImpl(parsedDownloadUrl.href, {
			method: "GET",
			redirect: "error",
			signal: AbortSignal.timeout(120_000),
		});
		if (!response.ok || !response.body) {
			throw new Error(`HTTP ${response.status} downloading ${modelId}`);
		}

		const contentLenHeader = response.headers.get("content-length");
		const parsedTotal = contentLenHeader
			? Number.parseInt(contentLenHeader, 10)
			: approxTotalBytes;
		if (
			contentLenHeader &&
			Number.isFinite(parsedTotal) &&
			parsedTotal > maxAllowedBytes
		) {
			throw new Error(
				`STT_DOWNLOAD_TOO_LARGE: declared ${parsedTotal} exceeds limit ${maxAllowedBytes}`,
			);
		}
		const totalBytes =
			Number.isFinite(parsedTotal) && parsedTotal > 0
				? parsedTotal
				: approxTotalBytes;

		const writeStream = createWriteStream(tmpPath);
		const reader = Readable.fromWeb(
			response.body as import("node:stream/web").ReadableStream<Uint8Array>,
		);

		await new Promise<void>((resolve, reject) => {
			let aborted = false;
			const fail = (err: Error) => {
				if (aborted) return;
				aborted = true;
				reader.destroy();
				writeStream.destroy();
				reject(err);
			};
			writeStream.on("error", fail);
			reader.on("error", fail);
			reader.on("data", (chunk: Buffer) => {
				if (aborted) return;
				downloadedBytes += chunk.byteLength;
				if (downloadedBytes > maxAllowedBytes) {
					fail(
						new Error(
							`STT_DOWNLOAD_TOO_LARGE: received ${downloadedBytes} exceeds limit ${maxAllowedBytes}`,
						),
					);
					return;
				}
				hash.update(chunk);
				runtimeProgress.set(modelId, {
					status: "downloading",
					downloadedBytes,
					totalBytes: Math.max(totalBytes, downloadedBytes),
					errorMessage: null,
					lastUsedAt: null,
				});
				if (!writeStream.write(chunk)) {
					reader.pause();
					writeStream.once("drain", () => {
						if (!aborted) reader.resume();
					});
				}
			});
			reader.on("end", () => {
				if (aborted) return;
				writeStream.end(() => resolve());
			});
		});

		runtimeProgress.set(modelId, {
			status: "verifying",
			downloadedBytes,
			totalBytes: downloadedBytes,
			errorMessage: null,
			lastUsedAt: null,
		});

		const expectedSha = entry.sha256;
		const actualSha = hash.digest("hex").toLowerCase();
		if (actualSha !== expectedSha.toLowerCase()) {
			await fs.rm(tmpPath, { force: true });
			const mismatchMsg = `SHA-256 mismatch for ${modelId}: expected ${expectedSha.slice(0, 12)}..., got ${actualSha.slice(0, 12)}...`;
			runtimeProgress.set(modelId, {
				status: "corrupted",
				downloadedBytes: 0,
				totalBytes: downloadedBytes,
				errorMessage: "Контрольная сумма SHA-256 загруженного файла не совпала; файл удалён.",
				lastUsedAt: null,
			});
			throw new Error(`STT_SHA256_MISMATCH: ${mismatchMsg}`);
		}

		if (entry.archiveFormat === "tar_gz") {
			await extractTarGzSafely(tmpPath, modelDir);
			await fs.rm(tmpPath, { force: true });
		} else {
			await fs.rename(tmpPath, weightsPath);
		}
		const finalStat = await fs.stat(weightsPath).catch((statErr: unknown) => {
			logger.debug({ err: safeLogError(statErr), weightsPath }, "[onDeviceStt] Final weights stat deferred");
			return null;
		});
		const meta: VerifiedMetadataFile = {
			modelId: entry.modelId,
			verifiedSha256: actualSha,
			bytes: finalStat?.size ?? downloadedBytes,
			mtimeMs: finalStat?.mtimeMs,
			verifiedAt: new Date().toISOString(),
		};
		await fs.writeFile(metadataPath, JSON.stringify(meta, null, 2), "utf8");

		runtimeProgress.set(modelId, {
			status: "ready",
			downloadedBytes,
			totalBytes: downloadedBytes,
			errorMessage: null,
			lastUsedAt: meta.verifiedAt,
		});

		const statusSnap = await getOnDeviceSttStatus(options);
		const readyState = statusSnap.models.find((m) => m.modelId === modelId);
		if (!readyState) {
			throw new Error(`Model ${modelId} missing from status snapshot after save`);
		}
		return readyState;
	} catch (err: unknown) {
		await fs.rm(tmpPath, { force: true }).catch((rmErr: unknown) => {
			logger.debug({ err: safeLogError(rmErr), tmpPath }, "Cleanup tmp failed");
		});
		const prev = runtimeProgress.get(modelId);
		if (!prev || prev.status !== "corrupted") {
			runtimeProgress.set(modelId, {
				status: "not_downloaded",
				downloadedBytes: 0,
				totalBytes: approxTotalBytes,
				errorMessage: err instanceof Error ? err.message : String(err),
				lastUsedAt: null,
			});
		}
		throw err;
	}
}

export async function removeOnDeviceSttModel(
	modelId: string,
	options: OnDeviceSttManagerOptions = {},
): Promise<boolean> {
	const entry = findOnDeviceSttCatalogEntry(modelId, options.catalog);
	if (!entry) return false;
	const root = resolveOnDeviceSttStorageRoot(options.storageRootDir);
	const { modelDir } = resolveModelPaths(root, entry);
	runtimeProgress.delete(modelId);
	await fs.rm(modelDir, { recursive: true, force: true });
	return true;
}

export async function getOnDeviceSttStatus(
	options: OnDeviceSttManagerOptions = {},
): Promise<OnDeviceSttStatusResponse> {
	const storageRootPath = resolveOnDeviceSttStorageRoot(options.storageRootDir);
	const { hardwareTier, systemRamMb } = detectHardwareTier(
		options.totalMemBytesOverride,
	);
	const catalog = resolveCatalog(options.catalog);
	const activeMutexHolder = getActiveLocalMlMutexHolder();
	const models: OnDeviceSttModelRuntimeState[] = [];
	const warnings: string[] = [];
	let readyEngineCount = 0;

	for (const entry of catalog) {
		const { weightsPath, metadataPath } = resolveModelPaths(storageRootPath, entry);
		const hwCheck = isModelSafeForHardware(entry, hardwareTier, systemRamMb);
		const binaryProbe = options.binaryProbeFn
			? options.binaryProbeFn(entry)
			: probeLocalSttBinary(entry);
		const activeProgress = runtimeProgress.get(entry.modelId);

		let status: OnDeviceSttModelStatus = "not_downloaded";
		let downloadedBytes = 0;
		const approxTotalBytes = Math.round(entry.archiveSizeMb * 1024 * 1024);
		let totalBytes = approxTotalBytes;
		let localPath: string | null = null;
		let verifiedSha256: string | null = null;
		let errorMessage: string | null = activeProgress?.errorMessage ?? null;

		if (!hwCheck.allowed) {
			status = "paused_low_ram";
			errorMessage = hwCheck.reason;
		} else if (
			activeProgress &&
			(activeProgress.status === "downloading" ||
				activeProgress.status === "verifying")
		) {
			status = activeProgress.status;
			downloadedBytes = activeProgress.downloadedBytes;
			totalBytes = activeProgress.totalBytes;
		} else {
			try {
				const stat = await fs.stat(weightsPath);
				if (stat.isFile() && stat.size > 0) {
					const meta = await readVerifiedMetadata(metadataPath);
					const fastMetadataMatch =
						Boolean(entry.sha256) &&
						meta !== null &&
						meta.modelId === entry.modelId &&
						meta.bytes === stat.size &&
						meta.mtimeMs !== undefined &&
						Math.abs(meta.mtimeMs - stat.mtimeMs) < 10 &&
						meta.verifiedSha256.toLowerCase() === entry.sha256?.toLowerCase();

					if (fastMetadataMatch && meta) {
						status = "ready";
						downloadedBytes = stat.size;
						totalBytes = stat.size;
						localPath = weightsPath;
						verifiedSha256 = meta.verifiedSha256;
						errorMessage = null;
						readyEngineCount += 1;
					} else if (!entry.sha256) {
						status = "corrupted";
						downloadedBytes = stat.size;
						totalBytes = stat.size;
						localPath = weightsPath;
						errorMessage = "Отсутствует эталонная контрольная сумма SHA-256.";
					} else {
						const actualSha = await computeFileSha256(weightsPath);
						if (actualSha.toLowerCase() === entry.sha256.toLowerCase()) {
							status = "ready";
							downloadedBytes = stat.size;
							totalBytes = stat.size;
							localPath = weightsPath;
							verifiedSha256 = actualSha;
							errorMessage = null;
							readyEngineCount += 1;
						} else {
							status = "corrupted";
							downloadedBytes = stat.size;
							totalBytes = stat.size;
							localPath = weightsPath;
							errorMessage = "Повреждены локальные веса модели (ошибка SHA-256).";
						}
					}
				}
			} catch (err: unknown) {
				const code =
					err && typeof err === "object" && "code" in err ? String(err.code) : "";
				if (code !== "ENOENT") {
					status = "corrupted";
					errorMessage = err instanceof Error ? err.message : String(err);
				} else if (activeProgress?.status === "corrupted") {
					status = "corrupted";
				}
			}
		}

		const progressPct =
			status === "ready"
				? 100
				: totalBytes > 0
					? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
					: 0;

		models.push({
			modelId: entry.modelId,
			engineKind: entry.engineKind,
			title: entry.title,
			language: entry.language,
			diskSizeMb: entry.diskSizeMb,
			archiveSizeMb: entry.archiveSizeMb,
			estimatedRamMb: entry.estimatedRamMb,
			cpuRtfEstimate: entry.cpuRtfEstimate,
			minSystemRamGb: entry.minSystemRamGb,
			recommendedForMobileApk: entry.recommendedForMobileApk,
			recommendedForLowSpec4Gb: entry.recommendedForLowSpec4Gb,
			status,
			downloadedBytes,
			totalBytes,
			progressPct,
			localPath,
			verifiedSha256,
			binaryAvailable: binaryProbe.available,
			binaryPath: binaryProbe.binaryPath,
			errorMessage,
			lastUsedAt: activeProgress?.lastUsedAt ?? null,
		});
	}

	if (activeMutexHolder) {
		warnings.push(
			`Идёт ресурсоёмкая задача (${activeMutexHolder}); загрузка тяжёлых локальных моделей временно приостановлена.`,
		);
	}

	return {
		storageRootPath,
		excludedFromBackup: true,
		hardwareTier,
		systemRamMb,
		activeMutexHolder,
		readyEngineCount,
		models,
		warnings,
	};
}

export async function getOnDeviceSttReadyModelIds(
	options: OnDeviceSttManagerOptions = {},
): Promise<string[]> {
	const status = await getOnDeviceSttStatus(options);
	return status.models
		.filter((m) => m.status === "ready")
		.map((m) => m.modelId);
}

export function markOnDeviceSttModelUsed(modelId: string): void {
	const prev = runtimeProgress.get(modelId);
	runtimeProgress.set(modelId, {
		status: prev?.status ?? "ready",
		downloadedBytes: prev?.downloadedBytes ?? 0,
		totalBytes: prev?.totalBytes ?? 0,
		errorMessage: prev?.errorMessage ?? null,
		lastUsedAt: new Date().toISOString(),
	});
}

export function resetOnDeviceSttRuntimeProgressForTest(): void {
	runtimeProgress.clear();
}
