/**
 * dicomWasmCodecLoader.ts — Ленивый загрузчик WASM-кодеков DICOM и Deflate-потоков.
 *
 * Загружается ТОЛЬКО по требованию через dynamic import() при встрече сжатых
 * трансфер-синтаксисов (JPEG 2000, JPEG-LS, HTJ2K, Baseline/Extended JPEG, Deflated),
 * не раздувая стартовый entry-бандл и защищая 4 ГБ ОЗУ от zip-bomb и утечек WASM-памяти.
 */

import { clientLogger } from "../../../services/logging/clientLogger";

export const DEFAULT_MAX_INFLATE_BYTES = 64 * 1024 * 1024; // 64 MB ceiling against zip-bombs
const INFLATE_INPUT_CHUNK_BYTES = 64 * 1024;

export type WasmCodecId = "openjpeg" | "charls" | "openjph" | "libjpeg_turbo_8bit";

export interface WasmDecodedFrame {
	readonly width: number;
	readonly height: number;
	readonly bitsPerSample: number;
	readonly componentCount: number;
	readonly isSigned?: boolean | undefined;
	readonly bytes: Uint8Array;
}

export type WasmCodecDecodeResult =
	| { readonly ok: true; readonly frame: WasmDecodedFrame }
	| { readonly ok: false; readonly reason: "WASM_CODEC_UNAVAILABLE" | "CORRUPT_PIXEL_DATA"; readonly detailRu: string };

export type InflateRawResult =
	| { readonly ok: true; readonly data: Uint8Array }
	| { readonly ok: false; readonly reason: "LIMIT_EXCEEDED" | "CORRUPT_STREAM" | "CODEC_UNAVAILABLE"; readonly detailRu: string };

interface WasmFrameInfoLike {
	readonly width: number;
	readonly height: number;
	readonly bitsPerSample: number;
	readonly componentCount: number;
	readonly isSigned?: boolean | undefined;
}

interface WasmDecoderInstance {
	getEncodedBuffer(size: number): Uint8Array;
	decode(): void;
	decodeSubResolution?: ((level: number) => void) | undefined;
	getFrameInfo(): WasmFrameInfoLike;
	getDecodedBuffer(): Uint8Array;
	delete?: (() => void) | undefined;
}

interface OpenJpegModule {
	J2KDecoder: new () => WasmDecoderInstance;
}

interface CharlsModule {
	JpegLSDecoder: new () => WasmDecoderInstance;
}

interface OpenJphModule {
	HTJ2KDecoder: new () => WasmDecoderInstance;
}

interface LibjpegTurboModule {
	JPEGDecoder: new () => WasmDecoderInstance;
}

interface PakoInflateInstance {
	err: number;
	msg?: string | undefined;
	onData?: ((chunk: Uint8Array) => void) | undefined;
	push(data: Uint8Array, mode?: boolean | number): boolean;
}

interface PakoModule {
	Inflate: new (options?: { raw?: boolean; chunkSize?: number }) => PakoInflateInstance;
}

export interface WasmCodecLoaderOverrides {
	readonly importModule?: ((codec: WasmCodecId | "pako") => Promise<unknown>) | undefined;
}

const isNodeRuntime = (): boolean =>
	typeof process !== "undefined" &&
	typeof process.versions === "object" &&
	typeof process.versions.node === "string" &&
	Reflect.get(process, "type") !== "renderer";

function resolveFactoryFn(mod: unknown): ((arg?: Record<string, unknown>) => Promise<unknown>) | null {
	if (typeof mod === "function") {
		return mod as (arg?: Record<string, unknown>) => Promise<unknown>;
	}
	if (mod && typeof mod === "object" && "default" in mod && typeof mod.default === "function") {
		return mod.default as (arg?: Record<string, unknown>) => Promise<unknown>;
	}
	return null;
}

function isObjectWithCtor(mod: unknown, ctorName: string): boolean {
	return (
		mod !== null &&
		typeof mod === "object" &&
		ctorName in mod &&
		typeof Reflect.get(mod, ctorName) === "function"
	);
}

function resolveBrowserWasmHref(codec: WasmCodecId): string | null {
	if (isNodeRuntime()) return null;
	try {
		switch (codec) {
			case "openjpeg":
				return new URL("@cornerstonejs/codec-openjpeg/decodewasm", import.meta.url).href;
			case "charls":
				return new URL("@cornerstonejs/codec-charls/decodewasm", import.meta.url).href;
			case "openjph":
				return new URL("@cornerstonejs/codec-openjph/wasm", import.meta.url).href;
			case "libjpeg_turbo_8bit":
				return new URL("@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasm", import.meta.url).href;
		}
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] Failed to resolve browser WASM URL", err, { codec });
		return null;
	}
}

async function importCodecPackage(codec: WasmCodecId | "pako"): Promise<unknown> {
	switch (codec) {
		case "openjpeg":
			return import("@cornerstonejs/codec-openjpeg/decodewasmjs");
		case "charls":
			return import("@cornerstonejs/codec-charls/decodewasmjs");
		case "openjph":
			return import("@cornerstonejs/codec-openjph/wasmjs");
		case "libjpeg_turbo_8bit":
			return import("@cornerstonejs/codec-libjpeg-turbo-8bit/decodewasmjs");
		case "pako":
			return import("pako");
	}
}

const codecInstancePromises = new Map<WasmCodecId, Promise<unknown>>();
const cachedDecoders = new Map<WasmCodecId, WasmDecoderInstance>();
let pakoPromise: Promise<PakoModule> | null = null;

async function loadCodecModule(
	codec: WasmCodecId,
	overrides?: WasmCodecLoaderOverrides,
): Promise<unknown> {
	if (!overrides?.importModule) {
		const existing = codecInstancePromises.get(codec);
		if (existing) return existing;
	}

	const promise = (async () => {
		const rawMod = overrides?.importModule
			? await overrides.importModule(codec)
			: await importCodecPackage(codec);
		const factory = resolveFactoryFn(rawMod);
		if (!factory) {
			throw new Error(`WASM codec factory missing for ${codec}`);
		}
		const wasmHref = resolveBrowserWasmHref(codec);
		const moduleArg: Record<string, unknown> = wasmHref
			? {
					locateFile: (fileName: string) => (fileName.endsWith(".wasm") ? wasmHref : fileName),
				}
			: {};
		return factory(moduleArg);
	})().catch((err: unknown) => {
		if (!overrides?.importModule) {
			codecInstancePromises.delete(codec);
		}
		throw err;
	});

	if (!overrides?.importModule) {
		codecInstancePromises.set(codec, promise);
	}
	return promise;
}

function getOrCreateDecoder(codec: WasmCodecId, mod: unknown, useCache: boolean): WasmDecoderInstance {
	if (useCache) {
		const cached = cachedDecoders.get(codec);
		if (cached) return cached;
	}

	let decoder: WasmDecoderInstance;
	switch (codec) {
		case "openjpeg": {
			if (!isObjectWithCtor(mod, "J2KDecoder")) throw new Error("J2KDecoder unavailable");
			decoder = new (mod as OpenJpegModule).J2KDecoder();
			break;
		}
		case "charls": {
			if (!isObjectWithCtor(mod, "JpegLSDecoder")) throw new Error("JpegLSDecoder unavailable");
			decoder = new (mod as CharlsModule).JpegLSDecoder();
			break;
		}
		case "openjph": {
			if (!isObjectWithCtor(mod, "HTJ2KDecoder")) throw new Error("HTJ2KDecoder unavailable");
			decoder = new (mod as OpenJphModule).HTJ2KDecoder();
			break;
		}
		case "libjpeg_turbo_8bit": {
			if (!isObjectWithCtor(mod, "JPEGDecoder")) throw new Error("JPEGDecoder unavailable");
			decoder = new (mod as LibjpegTurboModule).JPEGDecoder();
			break;
		}
	}

	if (useCache) {
		cachedDecoders.set(codec, decoder);
	}
	return decoder;
}

function invalidateDecoder(codec: WasmCodecId, decoder: WasmDecoderInstance, useCache: boolean): void {
	if (useCache) {
		cachedDecoders.delete(codec);
	}
	try {
		decoder.delete?.();
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] Failed to dispose WASM decoder", err, { codec });
	}
}

/**
 * Инициализирует указанный WASM-кодек без декодирования кадра (для прогрева/диагностики).
 */
export async function ensureWasmCodecLoaded(
	codec: WasmCodecId,
	overrides?: WasmCodecLoaderOverrides,
): Promise<boolean> {
	try {
		const mod = await loadCodecModule(codec, overrides);
		const useCache = !overrides?.importModule;
		const dec = getOrCreateDecoder(codec, mod, useCache);
		if (!useCache) {
			try {
				dec.delete?.();
			} catch (err: unknown) {
				clientLogger.warn("[dicomWasmCodecLoader] Temp decoder cleanup warning", err, { codec });
			}
		}
		return true;
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] WASM codec unavailable", err, { codec });
		return false;
	}
}

/**
 * Декодирует один сжатый кадр через выбранный WASM-кодек.
 * Немедленно копирует декодированные байты из WASM heap во избежание перезаписи следующим кадром.
 */
export async function decodeFrameWithWasmCodec(
	codec: WasmCodecId,
	compressedFrame: Uint8Array,
	overrides?: WasmCodecLoaderOverrides,
): Promise<WasmCodecDecodeResult> {
	let mod: unknown;
	try {
		mod = await loadCodecModule(codec, overrides);
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] Failed to load WASM codec module", err, { codec });
		return {
			ok: false,
			reason: "WASM_CODEC_UNAVAILABLE",
			detailRu: "Модуль WASM-декодирования недоступен в текущей среде браузера.",
		};
	}

	if (compressedFrame.byteLength < 2) {
		return {
			ok: false,
			reason: "CORRUPT_PIXEL_DATA",
			detailRu: "Сжатый поток кадра DICOM пуст или повреждён.",
		};
	}

	const useCache = !overrides?.importModule;
	let decoder: WasmDecoderInstance;
	try {
		decoder = getOrCreateDecoder(codec, mod, useCache);
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] Failed to instantiate WASM decoder", err, { codec });
		return {
			ok: false,
			reason: "WASM_CODEC_UNAVAILABLE",
			detailRu: "Не удалось инициализировать WASM-декодер снимка.",
		};
	}

	try {
		const encodedInWasm = decoder.getEncodedBuffer(compressedFrame.byteLength);
		encodedInWasm.set(compressedFrame);
		if (codec === "openjph" && typeof decoder.decodeSubResolution === "function") {
			decoder.decodeSubResolution(0);
		} else {
			decoder.decode();
		}

		const frameInfo = decoder.getFrameInfo();
		const decodedInWasm = decoder.getDecodedBuffer();
		const width = Number(frameInfo?.width ?? 0);
		const height = Number(frameInfo?.height ?? 0);
		const bitsPerSample = Number(frameInfo?.bitsPerSample ?? 0);
		const componentCount = Number(frameInfo?.componentCount ?? 1);

		if (
			!Number.isInteger(width) ||
			!Number.isInteger(height) ||
			width <= 0 ||
			height <= 0 ||
			bitsPerSample <= 0 ||
			componentCount <= 0 ||
			decodedInWasm.byteLength === 0
		) {
			invalidateDecoder(codec, decoder, useCache);
			return {
				ok: false,
				reason: "CORRUPT_PIXEL_DATA",
				detailRu: "Сжатый кадр КЛКТ повреждён и не содержит корректных пикселей.",
			};
		}

		const expectedMinBytes =
			width * height * componentCount * (bitsPerSample > 8 ? 2 : 1);
		if (decodedInWasm.byteLength < expectedMinBytes) {
			invalidateDecoder(codec, decoder, useCache);
			return {
				ok: false,
				reason: "CORRUPT_PIXEL_DATA",
				detailRu: "Декодированный кадр меньше ожидаемого размера матрицы.",
			};
		}

		const copiedBytes = new Uint8Array(decodedInWasm.byteLength);
		copiedBytes.set(decodedInWasm);

		if (!useCache) {
			invalidateDecoder(codec, decoder, false);
		}

		return {
			ok: true,
			frame: {
				width,
				height,
				bitsPerSample,
				componentCount,
				...(typeof frameInfo.isSigned === "boolean" ? { isSigned: frameInfo.isSigned } : {}),
				bytes: copiedBytes,
			},
		};
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] WASM decode failed", err, { codec });
		invalidateDecoder(codec, decoder, useCache);
		return {
			ok: false,
			reason: "CORRUPT_PIXEL_DATA",
			detailRu: "Не удалось декодировать сжатый поток пикселей КЛКТ.",
		};
	}
}

async function loadPakoModule(overrides?: WasmCodecLoaderOverrides): Promise<PakoModule> {
	if (!overrides?.importModule && pakoPromise) {
		return pakoPromise;
	}
	const promise = (async () => {
		const rawMod = overrides?.importModule
			? await overrides.importModule("pako")
			: await importCodecPackage("pako");
		const candidate =
			rawMod && typeof rawMod === "object" && "default" in rawMod ? rawMod.default : rawMod;
		if (!isObjectWithCtor(candidate, "Inflate")) {
			throw new Error("pako.Inflate unavailable");
		}
		return candidate as PakoModule;
	})().catch((err: unknown) => {
		if (!overrides?.importModule) {
			pakoPromise = null;
		}
		throw err;
	});

	if (!overrides?.importModule) {
		pakoPromise = promise;
	}
	return promise;
}

/**
 * Распаковывает raw-deflate поток (RFC 1951, DICOM 1.2.840.10008.1.2.1.99) с потоковым
 * жёстким контролем лимита maxDecodedBytes против zip-bomb.
 */
export async function inflateRawWithLimit(
	compressed: Uint8Array,
	maxDecodedBytes: number = DEFAULT_MAX_INFLATE_BYTES,
	overrides?: WasmCodecLoaderOverrides,
): Promise<InflateRawResult> {
	if (compressed.byteLength === 0) {
		return {
			ok: false,
			reason: "CORRUPT_STREAM",
			detailRu: "Сжатый Deflate-поток пуст.",
		};
	}
	const hardCap = Math.max(1024, Math.min(maxDecodedBytes, DEFAULT_MAX_INFLATE_BYTES));

	let pako: PakoModule;
	try {
		pako = await loadPakoModule(overrides);
	} catch (err: unknown) {
		clientLogger.warn("[dicomWasmCodecLoader] Failed to load pako inflate module", err);
		return {
			ok: false,
			reason: "CODEC_UNAVAILABLE",
			detailRu: "Модуль распаковки Deflated DICOM недоступен.",
		};
	}

	const chunks: Uint8Array[] = [];
	let totalOut = 0;
	let limitExceeded = false;

	const inflator = new pako.Inflate({ raw: true, chunkSize: INFLATE_INPUT_CHUNK_BYTES });
	inflator.onData = (chunk: Uint8Array) => {
		if (limitExceeded) return;
		totalOut += chunk.byteLength;
		if (totalOut > hardCap) {
			limitExceeded = true;
			chunks.length = 0;
			return;
		}
		chunks.push(new Uint8Array(chunk));
	};

	for (let offset = 0; offset < compressed.byteLength; offset += INFLATE_INPUT_CHUNK_BYTES) {
		const end = Math.min(offset + INFLATE_INPUT_CHUNK_BYTES, compressed.byteLength);
		const isFinal = end >= compressed.byteLength;
		inflator.push(compressed.subarray(offset, end), isFinal);
		if (limitExceeded) {
			return {
				ok: false,
				reason: "LIMIT_EXCEEDED",
				detailRu: `Распакованный размер Deflated DICOM превышает безопасный лимит ${Math.round(hardCap / (1024 * 1024))} МБ.`,
			};
		}
		if (inflator.err !== 0) {
			return {
				ok: false,
				reason: "CORRUPT_STREAM",
				detailRu: `Поток Deflated DICOM повреждён (${inflator.msg || `код ${inflator.err}`}).`,
			};
		}
	}

	const merged = new Uint8Array(totalOut);
	let writePos = 0;
	for (const chunk of chunks) {
		merged.set(chunk, writePos);
		writePos += chunk.byteLength;
	}
	return { ok: true, data: merged };
}
