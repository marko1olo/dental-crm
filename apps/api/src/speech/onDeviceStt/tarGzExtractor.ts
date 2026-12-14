/**
 * @file apps/api/src/speech/onDeviceStt/tarGzExtractor.ts
 * @description Pure-Node streaming `.tar.gz` extractor with strict Zip-Slip / Path-Traversal,
 * symlink/device blocking, and decompression-bomb size limits.
 * Eliminates external `tar` CLI dependency (which breaks on Windows / Cyrillic paths).
 */

import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { createGunzip } from "node:zlib";

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const DEFAULT_MAX_SINGLE_FILE_BYTES = 1_536 * 1024 * 1024; // 1.5 GiB
const DEFAULT_MAX_ENTRY_COUNT = 4096;

export class TarExtractionSecurityError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "TarExtractionSecurityError";
		this.code = code;
	}
}

export class TarExtractionLimitError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "TarExtractionLimitError";
		this.code = code;
	}
}

export interface ExtractTarGzOptions {
	readonly maxTotalUncompressedBytes?: number | undefined;
	readonly maxSingleFileBytes?: number | undefined;
	readonly maxEntryCount?: number | undefined;
}

export interface ExtractTarGzResult {
	readonly extractedFiles: readonly string[];
	readonly totalBytesWritten: number;
	readonly entryCount: number;
}

function readNullTerminatedUtf8(buf: Buffer, start: number, length: number): string {
	const slice = buf.subarray(start, start + length);
	const nulIdx = slice.indexOf(0);
	const effective = nulIdx === -1 ? slice : slice.subarray(0, nulIdx);
	return effective.toString("utf8");
}

function parseTarSize(buf: Buffer, start: number, length: number): number {
	const firstByte = buf[start] ?? 0;
	// GNU base-256 binary size encoding (high bit set)
	if ((firstByte & 0x80) !== 0) {
		let value = 0;
		for (let i = 1; i < length; i += 1) {
			value = value * 256 + (buf[start + i] ?? 0);
		}
		return value;
	}
	const raw = readNullTerminatedUtf8(buf, start, length).trim();
	if (!raw) return 0;
	const parsed = Number.parseInt(raw, 8);
	if (!Number.isFinite(parsed) || parsed < 0) {
		throw new TarExtractionSecurityError(
			"TAR_INVALID_SIZE_HEADER",
			`Invalid tar entry size header: "${raw}"`,
		);
	}
	return parsed;
}

function verifyTarHeaderChecksum(header: Buffer): boolean {
	const storedRaw = readNullTerminatedUtf8(header, 148, 8).trim();
	const stored = Number.parseInt(storedRaw, 8);
	if (!Number.isFinite(stored)) return false;

	let unsignedSum = 0;
	let signedSum = 0;
	for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
		const b = i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
		unsignedSum += b;
		signedSum += b > 127 ? b - 256 : b;
	}
	return stored === unsignedSum || stored === signedSum;
}

function isZeroBlock(block: Buffer): boolean {
	for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
		if (block[i] !== 0) return false;
	}
	return true;
}

function parsePaxRecords(data: Buffer): Map<string, string> {
	const records = new Map<string, string>();
	const text = data.toString("utf8");
	let offset = 0;
	while (offset < text.length) {
		const spaceIdx = text.indexOf(" ", offset);
		if (spaceIdx === -1) break;
		const len = Number.parseInt(text.slice(offset, spaceIdx), 10);
		if (!Number.isFinite(len) || len <= 0) break;
		const record = text.slice(spaceIdx + 1, offset + len);
		const eqIdx = record.indexOf("=");
		if (eqIdx > 0) {
			const key = record.slice(0, eqIdx);
			const val = record.slice(eqIdx + 1).replace(/\n$/, "");
			records.set(key, val);
		}
		offset += len;
	}
	return records;
}

/**
 * Resolves a tar archive entry path strictly inside `resolvedTargetDir`.
 * Blocks Zip-Slip (`../`), absolute POSIX/Windows paths, drive letters, UNC paths, and NUL bytes.
 */
export function resolveSafeTarEntryPath(
	resolvedTargetDir: string,
	rawEntryPath: string,
): string {
	if (rawEntryPath.includes("\0")) {
		throw new TarExtractionSecurityError(
			"TAR_PATH_NULL_BYTE",
			"Tar archive entry path contains a NUL byte.",
		);
	}
	const unified = rawEntryPath.replace(/\\/g, "/");
	if (
		unified.startsWith("/") ||
		/^[A-Za-z]:/.test(unified) ||
		unified.startsWith("//")
	) {
		throw new TarExtractionSecurityError(
			"TAR_PATH_TRAVERSAL",
			`Blocked absolute path in tar archive: "${rawEntryPath}"`,
		);
	}

	const rawSegments = unified.split("/").filter((seg) => seg.length > 0 && seg !== ".");
	for (const seg of rawSegments) {
		if (seg === "..") {
			throw new TarExtractionSecurityError(
				"TAR_PATH_TRAVERSAL",
				`Blocked path traversal segment ".." in tar archive: "${rawEntryPath}"`,
			);
		}
	}

	const destination = path.resolve(resolvedTargetDir, ...rawSegments);
	const boundaryPrefix = resolvedTargetDir.endsWith(path.sep)
		? resolvedTargetDir
		: `${resolvedTargetDir}${path.sep}`;
	if (destination !== resolvedTargetDir && !destination.startsWith(boundaryPrefix)) {
		throw new TarExtractionSecurityError(
			"TAR_PATH_TRAVERSAL",
			`Tar archive entry escapes target directory: "${rawEntryPath}"`,
		);
	}
	return destination;
}

async function writeChunkWithBackpressure(
	stream: ReturnType<typeof createWriteStream>,
	chunk: Buffer,
): Promise<void> {
	if (chunk.length === 0) return;
	if (stream.write(chunk)) return;
	await new Promise<void>((resolve, reject) => {
		const onDrain = () => {
			stream.off("error", onError);
			resolve();
		};
		const onError = (err: Error) => {
			stream.off("drain", onDrain);
			reject(err);
		};
		stream.once("drain", onDrain);
		stream.once("error", onError);
	});
}

async function closeWriteStream(
	stream: ReturnType<typeof createWriteStream>,
): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		stream.once("error", reject);
		stream.end(() => resolve());
	});
}

/**
 * Streams a `.tar.gz` file directly through `zlib.createGunzip()` and extracts regular files
 * and directories strictly inside `targetDir` with constant memory overhead.
 */
export async function extractTarGzSafely(
	archivePath: string,
	targetDir: string,
	options: ExtractTarGzOptions = {},
): Promise<ExtractTarGzResult> {
	const resolvedTargetDir = path.resolve(targetDir);
	const maxTotalBytes = options.maxTotalUncompressedBytes ?? DEFAULT_MAX_TOTAL_BYTES;
	const maxSingleFileBytes =
		options.maxSingleFileBytes ?? DEFAULT_MAX_SINGLE_FILE_BYTES;
	const maxEntryCount = options.maxEntryCount ?? DEFAULT_MAX_ENTRY_COUNT;

	await fs.mkdir(resolvedTargetDir, { recursive: true });

	const extractedFiles: string[] = [];
	let totalBytesWritten = 0;
	let entryCount = 0;

	type ParserMode =
		| "header"
		| "file_data"
		| "meta_data"
		| "skip_data"
		| "padding"
		| "eof";

	let mode: ParserMode = "header";
	let pendingBuf: Buffer<ArrayBufferLike> = Buffer.alloc(0);
	let remainingDataBytes = 0;
	let paddingBytes = 0;
	let consecutiveZeroBlocks = 0;

	let activeWriteStream: ReturnType<typeof createWriteStream> | null = null;
	let activeMetaKind: "gnu_longname" | "pax_local" | "pax_global" | null = null;
	let activeMetaChunks: Buffer[] = [];
	let nextGnuLongName: string | null = null;
	let nextPaxPath: string | null = null;
	let nextPaxSize: number | null = null;
	let globalPaxPath: string | null = null;

	const fileStream = createReadStream(archivePath);
	const gunzip = createGunzip();
	fileStream.on("error", (err) => {
		gunzip.destroy(err);
	});
	fileStream.pipe(gunzip);

	try {
		for await (const rawChunk of gunzip) {
			const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
			if (mode === "eof") {
				continue;
			}
			pendingBuf = pendingBuf.length > 0 ? Buffer.concat([pendingBuf, chunk]) : chunk;

			while (pendingBuf.length > 0 && mode !== "eof") {
				if (mode === "header") {
					if (pendingBuf.length < TAR_BLOCK_SIZE) break;
					const header = pendingBuf.subarray(0, TAR_BLOCK_SIZE);
					pendingBuf = pendingBuf.subarray(TAR_BLOCK_SIZE);

					if (isZeroBlock(header)) {
						consecutiveZeroBlocks += 1;
						if (consecutiveZeroBlocks >= 2) {
							mode = "eof";
						}
						continue;
					}
					consecutiveZeroBlocks = 0;

					if (!verifyTarHeaderChecksum(header)) {
						throw new TarExtractionSecurityError(
							"TAR_CHECKSUM_INVALID",
							"Corrupted tar header checksum.",
						);
					}

					const nameField = readNullTerminatedUtf8(header, 0, 100);
					const prefixField = readNullTerminatedUtf8(header, 345, 155);
					const ustarPath = prefixField ? `${prefixField}/${nameField}` : nameField;
					const typeFlag = String.fromCharCode(header[156] ?? 0);
					const rawSize = parseTarSize(header, 124, 12);
					const entrySize = nextPaxSize ?? rawSize;
					const pad = (TAR_BLOCK_SIZE - (entrySize % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;

					// Handle GNU longname / PAX extended metadata entries
					if (typeFlag === "L" || typeFlag === "x" || typeFlag === "g") {
						if (entrySize > 1024 * 1024) {
							throw new TarExtractionLimitError(
								"TAR_METADATA_TOO_LARGE",
								"Tar metadata header exceeds 1 MiB safety limit.",
							);
						}
						activeMetaKind =
							typeFlag === "L"
								? "gnu_longname"
								: typeFlag === "x"
									? "pax_local"
									: "pax_global";
						activeMetaChunks = [];
						remainingDataBytes = entrySize;
						paddingBytes = pad;
						mode = entrySize > 0 ? "meta_data" : "header";
						continue;
					}

					const effectivePath = nextPaxPath ?? nextGnuLongName ?? globalPaxPath ?? ustarPath;
					nextGnuLongName = null;
					nextPaxPath = null;
					nextPaxSize = null;

					// Reject links and special devices to prevent symlink escapes
					if (
						typeFlag === "1" ||
						typeFlag === "2" ||
						typeFlag === "3" ||
						typeFlag === "4" ||
						typeFlag === "6"
					) {
						throw new TarExtractionSecurityError(
							"TAR_UNSUPPORTED_LINK_OR_DEVICE",
							`Blocked symlink/hardlink/device entry "${effectivePath}" (typeFlag=${typeFlag}) in tar archive.`,
						);
					}

					entryCount += 1;
					if (entryCount > maxEntryCount) {
						throw new TarExtractionLimitError(
							"TAR_ENTRY_LIMIT_EXCEEDED",
							`Tar archive exceeded maximum entry limit (${maxEntryCount}).`,
						);
					}

					const destPath = resolveSafeTarEntryPath(resolvedTargetDir, effectivePath);

					if (typeFlag === "5" || effectivePath.endsWith("/")) {
						if (destPath !== resolvedTargetDir) {
							await fs.mkdir(destPath, { recursive: true });
						}
						remainingDataBytes = entrySize;
						paddingBytes = pad;
						mode = entrySize > 0 ? "skip_data" : pad > 0 ? "padding" : "header";
						continue;
					}

					if (typeFlag === "0" || typeFlag === "\0") {
						if (entrySize > maxSingleFileBytes) {
							throw new TarExtractionLimitError(
								"TAR_SINGLE_FILE_LIMIT_EXCEEDED",
								`Tar file "${effectivePath}" (${entrySize} bytes) exceeds limit (${maxSingleFileBytes} bytes).`,
							);
						}
						if (totalBytesWritten + entrySize > maxTotalBytes) {
							throw new TarExtractionLimitError(
								"TAR_TOTAL_SIZE_LIMIT_EXCEEDED",
								`Tar archive total uncompressed size exceeds limit (${maxTotalBytes} bytes).`,
							);
						}
						if (destPath === resolvedTargetDir) {
							throw new TarExtractionSecurityError(
								"TAR_PATH_INVALID_FILE",
								`Invalid file entry path "${effectivePath}".`,
							);
						}
						await fs.mkdir(path.dirname(destPath), { recursive: true });
						activeWriteStream = createWriteStream(destPath);
						extractedFiles.push(destPath);

						if (entrySize === 0) {
							await closeWriteStream(activeWriteStream);
							activeWriteStream = null;
							mode = "header";
						} else {
							remainingDataBytes = entrySize;
							paddingBytes = pad;
							mode = "file_data";
						}
						continue;
					}

					// Unknown benign vendor extension headers (e.g. 'K' GNU longlink already blocked via '1'/'2', 'V' volume header): skip payload safely
					remainingDataBytes = entrySize;
					paddingBytes = pad;
					mode = entrySize > 0 ? "skip_data" : pad > 0 ? "padding" : "header";
					continue;
				}

				if (mode === "file_data") {
					const take = Math.min(pendingBuf.length, remainingDataBytes);
					const slice = pendingBuf.subarray(0, take);
					pendingBuf = pendingBuf.subarray(take);
					remainingDataBytes -= take;
					totalBytesWritten += take;

					if (totalBytesWritten > maxTotalBytes) {
						throw new TarExtractionLimitError(
							"TAR_TOTAL_SIZE_LIMIT_EXCEEDED",
							`Tar archive exceeded maximum total uncompressed bytes (${maxTotalBytes}).`,
						);
					}

					if (activeWriteStream) {
						await writeChunkWithBackpressure(activeWriteStream, slice);
					}
					if (remainingDataBytes === 0) {
						if (activeWriteStream) {
							await closeWriteStream(activeWriteStream);
							activeWriteStream = null;
						}
						mode = paddingBytes > 0 ? "padding" : "header";
					}
					continue;
				}

				if (mode === "meta_data") {
					const take = Math.min(pendingBuf.length, remainingDataBytes);
					activeMetaChunks.push(Buffer.from(pendingBuf.subarray(0, take)));
					pendingBuf = pendingBuf.subarray(take);
					remainingDataBytes -= take;

					if (remainingDataBytes === 0) {
						const fullMeta = Buffer.concat(activeMetaChunks);
						if (activeMetaKind === "gnu_longname") {
							const nul = fullMeta.indexOf(0);
							nextGnuLongName = (nul === -1 ? fullMeta : fullMeta.subarray(0, nul)).toString("utf8");
						} else if (activeMetaKind === "pax_local" || activeMetaKind === "pax_global") {
							const records = parsePaxRecords(fullMeta);
							const paxPath = records.get("path");
							const paxSize = records.get("size");
							if (activeMetaKind === "pax_global") {
								if (paxPath) globalPaxPath = paxPath;
							} else {
								if (paxPath) nextPaxPath = paxPath;
								if (paxSize) {
									const parsedSize = Number.parseInt(paxSize, 10);
									if (Number.isFinite(parsedSize) && parsedSize >= 0) {
										nextPaxSize = parsedSize;
									}
								}
							}
						}
						activeMetaChunks = [];
						activeMetaKind = null;
						mode = paddingBytes > 0 ? "padding" : "header";
					}
					continue;
				}

				if (mode === "skip_data") {
					const take = Math.min(pendingBuf.length, remainingDataBytes);
					pendingBuf = pendingBuf.subarray(take);
					remainingDataBytes -= take;
					if (remainingDataBytes === 0) {
						mode = paddingBytes > 0 ? "padding" : "header";
					}
					continue;
				}

				if (mode === "padding") {
					const take = Math.min(pendingBuf.length, paddingBytes);
					pendingBuf = pendingBuf.subarray(take);
					paddingBytes -= take;
					if (paddingBytes === 0) {
						mode = "header";
					}
				}
			}
		}

		if (remainingDataBytes > 0 || activeWriteStream) {
			throw new TarExtractionSecurityError(
				"TAR_TRUNCATED_ARCHIVE",
				"Unexpected end of tar.gz archive before completing active entry.",
			);
		}

		return {
			extractedFiles,
			totalBytesWritten,
			entryCount,
		};
	} catch (err) {
		if (activeWriteStream) {
			activeWriteStream.destroy();
			activeWriteStream = null;
		}
		fileStream.destroy();
		gunzip.destroy();
		throw err;
	}
}
