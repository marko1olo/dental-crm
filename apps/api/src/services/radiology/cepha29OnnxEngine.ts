/**
 * apps/api/src/services/radiology/cepha29OnnxEngine.ts
 *
 * Боевой офлайн-движок детекции 29 цефалометрических ориентиров
 * `CephaloHRNet-W32-Cepha29` (landmarks-cepha29.int8.onnx, 28.37 МБ, 152-ФЗ).
 *
 * Инварианты эксплуатации (4 ГБ ОЗУ / HDD, без утечек):
 * - Lazy load `onnxruntime-node` (`intraOpNumThreads: 2`, `executionProviders: ["cpu"]`).
 * - Строгая очередь `concurrency = 1` (защита от OOM при одновременных запросах).
 * - Автовыгрузка `session.release()` после 5 мин простоя (`timer.unref()`).
 * - Валидация magic bytes (JPEG / PNG / WebP; отказ SVG/HTML/XML), `limitInputPixels = 25 МП`.
 * - Нулевые заглушки: при отсутствии файла модели или сбое runtime — честный `Cepha29ModelUnavailableError` (503).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
	CEPHA29_CORE_16_KEYS,
	CEPHA29_INPUT_SIZE,
	CEPHA29_MAX_IMAGE_BYTES,
	DEFAULT_AUTO_FLIP_CONF16_THRESHOLD,
	buildSnAnchoredOraxisFallback,
	computeLetterboxTransform,
	decodeCepha29AllChannels,
	mapCepha29ChannelsToClinical,
	reconcileCephLandmarksWithOraxisFallback,
	rgbBufferToCepha29NchwTensor,
	type CephDetectionMode,
	type CephFacingDirection,
	type CephFacingRequest,
	type CephHybridFallbackMode,
	type CephHybridPointMeta,
	type CephPreprocessMode,
	type Cepha29AllLandmarksMap,
	type Cepha29DetectResponse,
	type Cepha29Point2D,
} from "@dental/shared/radiology/cepha29Math";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("cepha29OnnxEngine");

export const CEPHA29_MODEL_NAME = "CephaloHRNet-W32-Cepha29";
export const CEPHA29_DEFAULT_IDLE_UNLOAD_MS = 5 * 60 * 1000;
export const CEPHA29_DEFAULT_TIMEOUT_MS = 15_000;
export const CEPHA29_MAX_INPUT_PIXELS = 25_000_000;
export const CEPHA29_MIN_DIMENSION_PX = 64;

export class Cepha29ModelUnavailableError extends Error {
	readonly statusCode = 503;
	readonly code = "ModelUnavailable";

	constructor(message = "Модуль автоматической разметки снимков ТРГ временно недоступен на сервере.") {
		super(message);
		this.name = "Cepha29ModelUnavailableError";
	}
}

export class Cepha29InvalidImageError extends Error {
	readonly statusCode = 400;
	readonly code = "InvalidImage";

	constructor(message: string) {
		super(message);
		this.name = "Cepha29InvalidImageError";
	}
}

export class Cepha29TimeoutError extends Error {
	readonly statusCode = 504;
	readonly code = "InferenceTimeout";

	constructor(message = "Превышено время анализа снимка ТРГ. Повторите попытку.") {
		super(message);
		this.name = "Cepha29TimeoutError";
	}
}

export class Cepha29AbortedError extends Error {
	readonly statusCode = 499;
	readonly code = "InferenceAborted";

	constructor(message = "Запрос на анализ снимка ТРГ отменён клиентом.") {
		super(message);
		this.name = "Cepha29AbortedError";
	}
}

export interface OnnxTensorLike {
	readonly data: Float32Array | unknown;
}

export interface OnnxSessionLike {
	readonly inputNames: readonly string[];
	readonly outputNames: readonly string[];
	run(feeds: Readonly<Record<string, unknown>>): Promise<Readonly<Record<string, OnnxTensorLike>>>;
	release(): Promise<void>;
}

export interface OnnxRuntimeModuleLike {
	readonly Tensor: new (
		type: "float32",
		data: Float32Array,
		dims: readonly [1, 3, number, number],
	) => unknown;
	readonly InferenceSession: {
		create(
			modelPath: string,
			options: {
				readonly intraOpNumThreads: number;
				readonly executionProviders: readonly ["cpu"];
			},
		): Promise<OnnxSessionLike>;
	};
}

export interface Cepha29EngineOptions {
	readonly modelPath?: string | undefined;
	readonly idleUnloadMs?: number | undefined;
	readonly timeoutMs?: number | undefined;
	readonly intraOpNumThreads?: number | undefined;
	readonly autoFlipThreshold?: number | undefined;
	readonly loadOrtModule?: (() => Promise<OnnxRuntimeModuleLike>) | undefined;
}

export interface Cepha29DetectInput {
	readonly imageBuffer: Buffer;
	readonly facing?: CephFacingRequest | undefined;
	readonly mode?: CephDetectionMode | undefined;
	readonly preprocess?: CephPreprocessMode | undefined;
	readonly pixelCenterOffset?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface Cepha29EngineStatus {
	readonly loaded: boolean;
	readonly modelPath: string | null;
	readonly activeRuns: number;
	readonly maxObservedConcurrency: number;
	readonly queueDepth: number;
	readonly loadCount: number;
	readonly releaseCount: number;
}

export function resolveDefaultCepha29ModelPath(): string | null {
	const explicit = process.env.DENTE_CEPHA29_MODEL_PATH?.trim();
	if (explicit) {
		return path.resolve(explicit);
	}
	const moduleDir = path.dirname(fileURLToPath(import.meta.url));
	const candidates = [
		path.resolve(moduleDir, "../../../../web/public/models/cephalometric/landmarks-cepha29.int8.onnx"),
		path.resolve(process.cwd(), "apps/web/public/models/cephalometric/landmarks-cepha29.int8.onnx"),
		path.resolve(process.cwd(), "../web/public/models/cephalometric/landmarks-cepha29.int8.onnx"),
	];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}
	return null;
}

/**
 * Декодирует сырой Base64 или `data:image/...;base64,...` в Buffer с жёсткой проверкой лимита.
 */
export function decodeImageBase64Strict(rawInput: string): Buffer {
	const trimmed = rawInput.trim();
	if (!trimmed) {
		throw new Cepha29InvalidImageError("Передано пустое изображение ТРГ.");
	}

	let base64Body = trimmed;
	if (trimmed.startsWith("data:")) {
		const commaIdx = trimmed.indexOf(",");
		if (commaIdx <= 0) {
			throw new Cepha29InvalidImageError("Некорректный формат data-URL снимка.");
		}
		const header = trimmed.slice(5, commaIdx).toLowerCase();
		if (header.includes("svg") || header.includes("html") || header.includes("xml")) {
			throw new Cepha29InvalidImageError("Поддерживаются только растровые снимки JPEG, PNG и WebP.");
		}
		if (!header.includes(";base64")) {
			throw new Cepha29InvalidImageError("Снимок должен быть закодирован в формате base64.");
		}
		base64Body = trimmed.slice(commaIdx + 1).replace(/\s+/g, "");
	} else {
		base64Body = trimmed.replace(/\s+/g, "");
	}

	if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
		throw new Cepha29InvalidImageError("Переданы некорректные символы в Base64-строке снимка.");
	}

	const approxBytes = Math.floor((base64Body.length * 3) / 4);
	if (approxBytes > CEPHA29_MAX_IMAGE_BYTES + 4) {
		throw new Cepha29InvalidImageError("Размер файла снимка превышает допустимый лимит (12 МБ).");
	}

	const buf = Buffer.from(base64Body, "base64");
	if (buf.byteLength === 0) {
		throw new Cepha29InvalidImageError("Не удалось декодировать содержимое снимка.");
	}
	if (buf.byteLength > CEPHA29_MAX_IMAGE_BYTES) {
		throw new Cepha29InvalidImageError("Размер файла снимка превышает допустимый лимит (12 МБ).");
	}
	return buf;
}

export type SupportedRasterMime = "image/jpeg" | "image/png" | "image/webp";

/**
 * Проверяет magic bytes растрового изображения (JPEG, PNG, WebP).
 * Отклоняет SVG/HTML/XML, пустые буферы и произвольные бинарные файлы.
 */
export function validateRasterMagicBytes(buf: Buffer): SupportedRasterMime {
	if (!Buffer.isBuffer(buf) || buf.byteLength < 12) {
		throw new Cepha29InvalidImageError("Файл снимка повреждён или пуст. Загрузите JPEG, PNG или WebP.");
	}
	// Быстрый отказ текстовых форматов (SVG/HTML/XML)
	const headSample = buf.subarray(0, Math.min(256, buf.byteLength)).toString("utf8").trimStart().toLowerCase();
	if (
		headSample.startsWith("<svg") ||
		headSample.startsWith("<?xml") ||
		headSample.startsWith("<!doctype") ||
		headSample.startsWith("<html")
	) {
		throw new Cepha29InvalidImageError("Файлы SVG, HTML и XML не принимаются. Загрузите JPEG, PNG или WebP.");
	}

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		buf[0] === 0x89 &&
		buf[1] === 0x50 &&
		buf[2] === 0x4e &&
		buf[3] === 0x47 &&
		buf[4] === 0x0d &&
		buf[5] === 0x0a &&
		buf[6] === 0x1a &&
		buf[7] === 0x0a
	) {
		return "image/png";
	}
	// JPEG: FF D8 FF
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
		return "image/jpeg";
	}
	// WebP: RIFF....WEBP
	if (
		buf.subarray(0, 4).toString("ascii") === "RIFF" &&
		buf.subarray(8, 12).toString("ascii") === "WEBP"
	) {
		return "image/webp";
	}
	throw new Cepha29InvalidImageError("Неподдерживаемый формат файла. Загрузите снимок JPEG, PNG или WebP.");
}

async function defaultLoadOrtModule(): Promise<OnnxRuntimeModuleLike> {
	const mod = await import("onnxruntime-node");
	if (!mod || typeof mod.InferenceSession?.create !== "function" || typeof mod.Tensor !== "function") {
		throw new Cepha29ModelUnavailableError("Среда выполнения нейросети не поддерживает InferenceSession.");
	}
	return mod as OnnxRuntimeModuleLike;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
	if (signal?.aborted) {
		return Promise.reject(new Cepha29AbortedError());
	}
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		const cleanup = () => {
			if (timer) clearTimeout(timer);
			if (signal && onAbort) {
				signal.removeEventListener("abort", onAbort);
			}
		};
		const timer = setTimeout(() => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Cepha29TimeoutError());
		}, timeoutMs);
		if (typeof timer.unref === "function") {
			timer.unref();
		}
		const onAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Cepha29AbortedError());
		};
		if (signal) {
			signal.addEventListener("abort", onAbort, { once: true });
		}
		promise.then(
			(val) => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(val);
			},
			(err: unknown) => {
				if (settled) return;
				settled = true;
				cleanup();
				reject(err);
			},
		);
	});
}

interface SinglePassDecoded {
	readonly facing: CephFacingDirection;
	readonly channels: Cepha29AllLandmarksMap;
	readonly meanConf16: number;
	readonly meanConfSoft: number;
	readonly confidentHardCount: number;
	readonly confidentSoftCount: number;
	readonly inferenceMs: number;
}

export class Cepha29OnnxEngine {
	private readonly explicitModelPath: string | undefined;
	private readonly idleUnloadMs: number;
	private readonly defaultTimeoutMs: number;
	private readonly intraOpNumThreads: number;
	private readonly autoFlipThreshold: number;
	private readonly loadOrtModule: () => Promise<OnnxRuntimeModuleLike>;

	private ortModule: OnnxRuntimeModuleLike | null = null;
	private session: OnnxSessionLike | null = null;
	private loadedModelPath: string | null = null;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;
	private queueChain: Promise<void> = Promise.resolve();
	private activeRuns = 0;
	private maxObservedConcurrency = 0;
	private queueDepth = 0;
	private loadCount = 0;
	private releaseCount = 0;

	constructor(options: Cepha29EngineOptions = {}) {
		this.explicitModelPath = options.modelPath;
		this.idleUnloadMs = options.idleUnloadMs ?? CEPHA29_DEFAULT_IDLE_UNLOAD_MS;
		this.defaultTimeoutMs = options.timeoutMs ?? CEPHA29_DEFAULT_TIMEOUT_MS;
		this.intraOpNumThreads = options.intraOpNumThreads ?? 2;
		this.autoFlipThreshold = options.autoFlipThreshold ?? DEFAULT_AUTO_FLIP_CONF16_THRESHOLD;
		this.loadOrtModule = options.loadOrtModule ?? defaultLoadOrtModule;
	}

	getStatus(): Cepha29EngineStatus {
		return {
			loaded: this.session !== null,
			modelPath: this.loadedModelPath,
			activeRuns: this.activeRuns,
			maxObservedConcurrency: this.maxObservedConcurrency,
			queueDepth: this.queueDepth,
			loadCount: this.loadCount,
			releaseCount: this.releaseCount,
		};
	}

	private clearIdleTimer(): void {
		if (this.idleTimer) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
	}

	private scheduleIdleUnload(): void {
		this.clearIdleTimer();
		if (this.idleUnloadMs <= 0 || !this.session) return;
		this.idleTimer = setTimeout(() => {
			void this.release().catch((err: unknown) => {
				logger.warn({ err: safeLogError(err) }, "Failed to release idle Cepha29 ONNX session");
			});
		}, this.idleUnloadMs);
		if (typeof this.idleTimer.unref === "function") {
			this.idleTimer.unref();
		}
	}

	private resolveModelPath(): string {
		if (this.explicitModelPath) {
			const resolved = path.resolve(this.explicitModelPath);
			if (!fs.existsSync(resolved)) {
				throw new Cepha29ModelUnavailableError("Файл модели автоматической разметки ТРГ не найден на сервере.");
			}
			return resolved;
		}
		const resolved = resolveDefaultCepha29ModelPath();
		if (!resolved || !fs.existsSync(resolved)) {
			throw new Cepha29ModelUnavailableError("Файл модели автоматической разметки ТРГ не найден на сервере.");
		}
		return resolved;
	}

	private async ensureSession(): Promise<{ ort: OnnxRuntimeModuleLike; session: OnnxSessionLike }> {
		const modelPath = this.resolveModelPath();
		if (this.session && this.ortModule && this.loadedModelPath === modelPath) {
			return { ort: this.ortModule, session: this.session };
		}
		if (this.session) {
			await this.release();
		}
		let ort: OnnxRuntimeModuleLike;
		try {
			ort = this.ortModule ?? (await this.loadOrtModule());
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "ONNX runtime could not be loaded");
			throw new Cepha29ModelUnavailableError("Среда автоматической разметки ТРГ недоступна на этом сервере.");
		}
		try {
			const session = await ort.InferenceSession.create(modelPath, {
				intraOpNumThreads: this.intraOpNumThreads,
				executionProviders: ["cpu"],
			});
			this.ortModule = ort;
			this.session = session;
			this.loadedModelPath = modelPath;
			this.loadCount += 1;
			logger.info({ modelName: CEPHA29_MODEL_NAME, intraOpNumThreads: this.intraOpNumThreads }, "Cepha29 ONNX session loaded");
			return { ort, session };
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Failed to initialize Cepha29 ONNX session");
			throw new Cepha29ModelUnavailableError("Не удалось инициализировать модель автоматической разметки ТРГ.");
		}
	}

	async release(): Promise<void> {
		this.clearIdleTimer();
		const active = this.session;
		this.session = null;
		this.loadedModelPath = null;
		if (!active) return;
		this.releaseCount += 1;
		try {
			await active.release();
			logger.info({ modelName: CEPHA29_MODEL_NAME }, "Cepha29 ONNX session released");
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Error while releasing Cepha29 ONNX session");
		}
	}

	private runExclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
		if (signal?.aborted) {
			return Promise.reject(new Cepha29AbortedError());
		}
		this.queueDepth += 1;
		const job = this.queueChain.then(async () => {
			if (signal?.aborted) {
				throw new Cepha29AbortedError();
			}
			this.clearIdleTimer();
			this.activeRuns += 1;
			if (this.activeRuns > this.maxObservedConcurrency) {
				this.maxObservedConcurrency = this.activeRuns;
			}
			try {
				return await fn();
			} finally {
				this.activeRuns -= 1;
				this.queueDepth = Math.max(0, this.queueDepth - 1);
				if (this.queueDepth === 0) {
					this.scheduleIdleUnload();
				}
			}
		});
		// Ensure subsequent queued jobs proceed even if this job rejects
		this.queueChain = job.then(
			() => undefined,
			() => undefined,
		);
		return job;
	}

	async detect(input: Cepha29DetectInput): Promise<Cepha29DetectResponse> {
		const startedAt = performance.now();
		validateRasterMagicBytes(input.imageBuffer);
		if (input.imageBuffer.byteLength > CEPHA29_MAX_IMAGE_BYTES) {
			throw new Cepha29InvalidImageError("Размер файла снимка превышает допустимый лимит (12 МБ).");
		}

		const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
		const facingRequest: CephFacingRequest = input.facing ?? "auto";
		const modeUsed: CephDetectionMode = input.mode ?? "hybrid";
		const preprocessUsed: CephPreprocessMode = input.preprocess ?? "stretch";
		const pixelCenterOffset = input.pixelCenterOffset ?? (preprocessUsed === "stretch" ? 0 : 0.5);

		// Decode & validate raster dimensions outside the ONNX lock
		let normalizedRaw: Buffer;
		let srcWidth: number;
		let srcHeight: number;
		try {
			const decoded = await sharp(input.imageBuffer, {
				limitInputPixels: CEPHA29_MAX_INPUT_PIXELS,
				failOn: "error",
			})
				.rotate()
				.removeAlpha()
				.toColourspace("srgb")
				.raw()
				.toBuffer({ resolveWithObject: true });
			normalizedRaw = decoded.data;
			srcWidth = decoded.info.width;
			srcHeight = decoded.info.height;
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Rejected unreadable or oversized raster for Cepha29");
			throw new Cepha29InvalidImageError("Не удалось прочитать снимок. Проверьте, что файл не повреждён.");
		}

		if (srcWidth < CEPHA29_MIN_DIMENSION_PX || srcHeight < CEPHA29_MIN_DIMENSION_PX) {
			throw new Cepha29InvalidImageError(
				`Разрешение снимка слишком мало (${srcWidth}x${srcHeight}). Требуется минимум ${CEPHA29_MIN_DIMENSION_PX}x${CEPHA29_MIN_DIMENSION_PX} пикс.`,
			);
		}

		const letterbox =
			preprocessUsed === "letterbox"
				? computeLetterboxTransform(srcWidth, srcHeight, CEPHA29_INPUT_SIZE)
				: undefined;

		const runWork = () =>
			this.runExclusive(async () => {
				const { ort, session } = await this.ensureSession();
				const inputName = session.inputNames[0] ?? "input";
				const outputName = session.outputNames[0] ?? "heatmaps";

				const executePass = async (facing: CephFacingDirection): Promise<SinglePassDecoded> => {
					let pipeline = sharp(normalizedRaw, {
						raw: { width: srcWidth, height: srcHeight, channels: 3 },
					});
					if (facing === "left") {
						pipeline = pipeline.flop();
					}
					const rgbBuf =
						preprocessUsed === "letterbox"
							? await pipeline
									.resize(CEPHA29_INPUT_SIZE, CEPHA29_INPUT_SIZE, {
										fit: "contain",
										background: { r: 0, g: 0, b: 0 },
									})
									.raw()
									.toBuffer()
							: await pipeline
									.resize(CEPHA29_INPUT_SIZE, CEPHA29_INPUT_SIZE, { fit: "fill" })
									.raw()
									.toBuffer();

					const tensorData = rgbBufferToCepha29NchwTensor(rgbBuf, CEPHA29_INPUT_SIZE);
					const inputTensor = new ort.Tensor("float32", tensorData, [
						1,
						3,
						CEPHA29_INPUT_SIZE,
						CEPHA29_INPUT_SIZE,
					]);
					const t0 = performance.now();
					const outputs = await session.run({ [inputName]: inputTensor });
					const inferenceMs = Math.max(0, Math.round(performance.now() - t0));
					const heatmapsTensor = outputs[outputName];
					const rawData = heatmapsTensor?.data;
					if (!(rawData instanceof Float32Array)) {
						throw new Cepha29ModelUnavailableError("Модель вернула некорректный формат тепловых карт.");
					}

					const decodedAll = decodeCepha29AllChannels(rawData, srcWidth, srcHeight, {
						facing,
						letterbox,
						pixelCenterOffset,
					});
					return {
						facing,
						channels: decodedAll.channels,
						meanConf16: decodedAll.meanConf16,
						meanConfSoft: decodedAll.meanConfSoft,
						confidentHardCount: decodedAll.confidentHardCount,
						confidentSoftCount: decodedAll.confidentSoftCount,
						inferenceMs,
					};
				};

				let chosenPass: SinglePassDecoded;
				let autoFlipTriggered = false;
				let passCount: 1 | 2 = 1;
				let totalInferenceMs = 0;

				if (facingRequest === "left" || facingRequest === "right") {
					chosenPass = await executePass(facingRequest);
					totalInferenceMs = chosenPass.inferenceMs;
				} else {
					const rightPass = await executePass("right");
					totalInferenceMs = rightPass.inferenceMs;
					if (rightPass.meanConf16 >= this.autoFlipThreshold) {
						chosenPass = rightPass;
					} else {
						const leftPass = await executePass("left");
						totalInferenceMs += leftPass.inferenceMs;
						passCount = 2;
						if (leftPass.meanConf16 > rightPass.meanConf16) {
							chosenPass = leftPass;
							autoFlipTriggered = true;
						} else {
							chosenPass = rightPass;
						}
					}
				}

				const clinical = mapCepha29ChannelsToClinical(chosenPass.channels);
				let finalLandmarks: Record<string, Cepha29Point2D> = { ...clinical.landmarks };
				let fallbackUsed: CephHybridFallbackMode = "none";
				let replacedKeys: string[] = [];
				let doubtfulKeys: string[] = [];
				let warningsRu: string[] = [];
				let metaOut: Record<string, CephHybridPointMeta> | undefined;
				let goVerticalScaleKy: number | undefined;

				if (modeUsed === "hybrid") {
					const oraxisFallback = buildSnAnchoredOraxisFallback(
						clinical.landmarks,
						clinical.confidences,
						srcWidth,
						srcHeight,
						chosenPass.facing,
					);
					const reconciled = reconcileCephLandmarksWithOraxisFallback(
						clinical.landmarks,
						clinical.confidences,
						oraxisFallback,
						{
							coreKeys: CEPHA29_CORE_16_KEYS,
							frameWidth: srcWidth,
							frameHeight: srcHeight,
						},
					);
					const cleanLandmarks: Record<string, Cepha29Point2D> = {};
					for (const [k, pt] of Object.entries(reconciled.landmarks)) {
						if (pt) cleanLandmarks[k] = { x: Number(pt.x.toFixed(2)), y: Number(pt.y.toFixed(2)) };
					}
					finalLandmarks = cleanLandmarks;
					fallbackUsed = reconciled.fallbackUsed;
					replacedKeys = [...reconciled.replacedKeys];
					doubtfulKeys = [...reconciled.doubtfulKeys];
					warningsRu = [...reconciled.warningsRu];
					const cleanMeta: Record<string, CephHybridPointMeta> = {};
					for (const [k, m] of Object.entries(reconciled.meta)) {
						if (m) cleanMeta[k] = m;
					}
					metaOut = cleanMeta;
					goVerticalScaleKy = reconciled.goVerticalScaleKy;
				}

				const cleanConfidences: Record<string, number> = {};
				for (const [k, v] of Object.entries(clinical.confidences)) {
					if (typeof v === "number" && Number.isFinite(v)) {
						cleanConfidences[k] = Number(v.toFixed(4));
					}
				}

				const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
				return {
					ok: true as const,
					modelName: CEPHA29_MODEL_NAME,
					preprocessUsed,
					modeUsed,
					imageWidth: srcWidth,
					imageHeight: srcHeight,
					landmarks: finalLandmarks,
					allLandmarks29: chosenPass.channels,
					confidences: cleanConfidences,
					meanConf16: Number(chosenPass.meanConf16.toFixed(4)),
					meanConfSoft: Number(chosenPass.meanConfSoft.toFixed(4)),
					confidentHardCount: chosenPass.confidentHardCount,
					confidentSoftCount: chosenPass.confidentSoftCount,
					latencyMs,
					inferenceMs: totalInferenceMs,
					facingUsed: chosenPass.facing,
					autoFlipTriggered,
					passCount,
					fallbackUsed,
					replacedKeys,
					doubtfulKeys,
					warningsRu,
					...(metaOut ? { meta: metaOut } : {}),
					...(goVerticalScaleKy !== undefined ? { goVerticalScaleKy: Number(goVerticalScaleKy.toFixed(4)) } : {}),
				};
			}, input.signal);

		return withTimeout(runWork(), timeoutMs, input.signal);
	}
}

export function createCepha29OnnxEngine(options?: Cepha29EngineOptions): Cepha29OnnxEngine {
	return new Cepha29OnnxEngine(options);
}

export const defaultCepha29OnnxEngine = createCepha29OnnxEngine();
