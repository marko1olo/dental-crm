/**
 * niftiIo/streamDecompress.ts — Layer 1 byte-order helpers and streaming gzip/deflate decompression
 * with strict output byte cap against gzip/zlib bombs.
 */

import {
	DEFAULT_MAX_DECOMPRESSED_BYTES,
	Nifti1IoError,
	type StreamDecompressCancelErrorHandler,
	type StreamDecompressFormat,
	type StreamDecompressOptions,
} from "./types";

const DECOMPRESS_INPUT_CHUNK_BYTES = 64 * 1024;
let defaultCancelErrorHandler: StreamDecompressCancelErrorHandler | undefined;

/**
 * Optional DI hook for upper app layers to observe rejected `reader.cancel()` calls during abort
 * without pulling `clientLogger` or UI stores into Layer 1 decompression code.
 */
export function setDefaultDecompressDebugLogger(
	handler: StreamDecompressCancelErrorHandler | undefined,
): void {
	defaultCancelErrorHandler = handler;
}

export function isGzipMagicBytes(bytes: Uint8Array): boolean {
	return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export function createAbortError(message = "Распаковка отменена."): Error {
	if (typeof DOMException === "function") {
		return new DOMException(message, "AbortError");
	}
	const err = new Error(message);
	err.name = "AbortError";
	return err;
}

/**
 * Returns an owned `ArrayBuffer` without copying when `bytes` already spans the full backing buffer.
 */
export function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	if (
		bytes.byteOffset === 0 &&
		bytes.byteLength === bytes.buffer.byteLength &&
		bytes.buffer instanceof ArrayBuffer
	) {
		return bytes.buffer;
	}
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

function resolveMaxOutputBytes(options: StreamDecompressOptions): number {
	return options.maxOutputBytes !== undefined &&
		Number.isFinite(options.maxOutputBytes) &&
		options.maxOutputBytes > 0
		? Math.floor(options.maxOutputBytes)
		: DEFAULT_MAX_DECOMPRESSED_BYTES;
}

function createChunkedSourceStream(
	inputBytes: Uint8Array,
	signal: AbortSignal | undefined,
): ReadableStream<Uint8Array<ArrayBuffer>> {
	let offset = 0;
	return new ReadableStream<Uint8Array<ArrayBuffer>>({
		pull(controller) {
			if (signal?.aborted) {
				controller.error(createAbortError());
				return;
			}
			if (offset >= inputBytes.byteLength) {
				controller.close();
				return;
			}
			const end = Math.min(offset + DECOMPRESS_INPUT_CHUNK_BYTES, inputBytes.byteLength);
			const slice = inputBytes.subarray(offset, end);
			const ownedChunk = new Uint8Array(slice.byteLength);
			ownedChunk.set(slice);
			offset = end;
			controller.enqueue(ownedChunk);
		},
	});
}

function mergeChunks(chunks: Uint8Array[], totalBytes: number): Uint8Array {
	if (chunks.length === 1) {
		const single = chunks[0];
		if (single) {
			return new Uint8Array(toOwnedArrayBuffer(single));
		}
	}
	const merged = new Uint8Array(totalBytes);
	let writeOffset = 0;
	for (let i = 0; i < chunks.length; i++) {
		const chunk = chunks[i];
		if (!chunk) continue;
		merged.set(chunk, writeOffset);
		writeOffset += chunk.byteLength;
	}
	chunks.length = 0;
	return merged;
}

/**
 * Streams compressed volume bytes through native `DecompressionStream` (`gzip` or zlib `deflate`)
 * while enforcing a strict output byte cap on every chunk to defeat gzip/zlib bombs without extra deps.
 */
export async function decompressStreamWithLimit(
	input: ArrayBuffer | Uint8Array,
	options: StreamDecompressOptions = {},
): Promise<Uint8Array> {
	const signal = options.signal;
	if (signal?.aborted) {
		throw createAbortError();
	}
	if (typeof DecompressionStream !== "function" || typeof ReadableStream !== "function") {
		throw new Nifti1IoError(
			"COMPRESSED_UNSUPPORTED",
			"В этом браузере недоступна потоковая распаковка архивов. Распакуйте файл вручную.",
		);
	}

	const inputBytes =
		input instanceof Uint8Array
			? input
			: new Uint8Array(input);
	if (inputBytes.byteLength === 0) {
		throw new Nifti1IoError(
			"TRUNCATED_DATA",
			"Сжатый файл пуст или повреждён.",
		);
	}

	const maxOutputBytes = resolveMaxOutputBytes(options);
	const format: StreamDecompressFormat =
		options.format ?? (isGzipMagicBytes(inputBytes) ? "gzip" : "deflate");

	const sourceStream = createChunkedSourceStream(inputBytes, signal);
	const reader = sourceStream.pipeThrough(new DecompressionStream(format)).getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	const onCancelError = options.onCancelError ?? defaultCancelErrorHandler;
	const onAbort = () => {
		void reader.cancel(createAbortError()).then(undefined, (cancelErr: unknown) => {
			if (onCancelError) {
				onCancelError(cancelErr, {
					module: "cbctNiftiIo",
					format,
				});
			}
		});
	};
	if (signal) {
		signal.addEventListener("abort", onAbort, { once: true });
	}

	try {
		while (true) {
			if (signal?.aborted) {
				await reader.cancel(createAbortError());
				throw createAbortError();
			}
			const step = await reader.read();
			if (signal?.aborted) {
				throw createAbortError();
			}
			if (step.done) break;
			const chunk = step.value;
			if (!chunk || chunk.byteLength === 0) continue;
			totalBytes += chunk.byteLength;
			if (totalBytes > maxOutputBytes) {
				const maxMb = Math.max(1, Math.round(maxOutputBytes / (1024 * 1024)));
				const limitErr = new Nifti1IoError(
					"VOXEL_LIMIT_EXCEEDED",
					`Распакованный объём превышает допустимый предел памяти (${maxMb} МБ).`,
				);
				await reader.cancel(limitErr);
				throw limitErr;
			}
			chunks.push(chunk);
		}
	} catch (err: unknown) {
		if (err instanceof Nifti1IoError) throw err;
		if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
			throw createAbortError();
		}
		throw new Nifti1IoError(
			"DECOMPRESS_FAILED",
			"Не удалось распаковать сжатый файл исследования — возможно, он повреждён или обрезан.",
		);
	} finally {
		if (signal) {
			signal.removeEventListener("abort", onAbort);
		}
		reader.releaseLock();
	}

	return mergeChunks(chunks, totalBytes);
}
