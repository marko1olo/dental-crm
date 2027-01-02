import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { type FormatSignature, type SourceFormatId, identifyFormat } from "./signatures.js";

const logger = createApiLogger("migrationArchiveUnpacker");

export const DEFAULT_ARCHIVE_MAX_ENTRIES = 1000;
export const DEFAULT_ARCHIVE_MAX_ENTRY_BYTES = 128 * 1024 * 1024;
export const DEFAULT_ARCHIVE_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
export const DEFAULT_ARCHIVE_MAX_RATIO = 100;
export const DEFAULT_ARCHIVE_MAX_NESTING_DEPTH = 3;
export const RATIO_CHECK_MIN_UNCOMPRESSED_BYTES = 64 * 1024;
export const HEAD_PROBE_BYTES = 4096;

export type SupportedArchiveFormat = "zip_archive" | "seven_zip" | "rar";

export function isArchiveFormatId(formatId: SourceFormatId): formatId is SupportedArchiveFormat {
	return formatId === "zip_archive" || formatId === "seven_zip" || formatId === "rar";
}

export type ArchiveSecurityErrorCode =
	| "zip_slip_traversal"
	| "zip_bomb_size_limit_exceeded"
	| "zip_bomb_ratio_exceeded"
	| "zip_entry_limit_reached"
	| "zip_encrypted_entry"
	| "zip_read_error";

export class ArchiveSecurityError extends Error {
	readonly code: ArchiveSecurityErrorCode;
	readonly entryName?: string | undefined;

	constructor(
		code: ArchiveSecurityErrorCode,
		message: string,
		entryName?: string,
	) {
		super(message);
		this.name = "ArchiveSecurityError";
		this.code = code;
		this.entryName = entryName;
	}
}

export interface RejectedArchiveEntry {
	readonly entryName: string;
	readonly code: ArchiveSecurityErrorCode;
	readonly reason: string;
}

export interface StreamZipOptions {
	readonly maxEntries?: number | undefined;
	readonly maxEntryBytes?: number | undefined;
	readonly maxTotalBytes?: number | undefined;
	readonly maxCompressionRatio?: number | undefined;
	readonly maxNestingDepth?: number | undefined;
	readonly currentDepth?: number | undefined;
	/** Если true — небезопасные записи отклоняются в rejectedEntries вместо выброса ошибки. */
	readonly quarantineUnsafeEntries?: boolean | undefined;
	/** Необязательный фильтр пропуска нерелевантных записей (например .exe/.dll) до распаковки. */
	readonly skipEntry?: ((cleanPath: string, rawSizeBytes: number) => boolean) | undefined;
	/** Таймаут вызова внешнего архиватора (7-Zip) в мс. */
	readonly timeoutMs?: number | undefined;
	/** Сигнал отмены длительных операций инспекции/распаковки (7-Zip). */
	readonly signal?: AbortSignal | undefined;
}

export interface ArchiveEntryDescriptor {
	readonly entryName: string;
	readonly baseName: string;
	readonly compressedSizeBytes: number;
	readonly declaredUncompressedBytes: number;
	openStream(): Promise<Readable>;
	readHead(maxBytes?: number): Promise<Buffer>;
}

export interface ZipArchiveEntrySummary {
	readonly entryName: string;
	readonly baseName: string;
	readonly compressedSizeBytes: number;
	readonly declaredUncompressedBytes: number;
	readonly format: FormatSignature;
}

export interface ZipArchiveInspection {
	readonly entries: ZipArchiveEntrySummary[];
	readonly rejectedEntries: RejectedArchiveEntry[];
	readonly warnings: string[];
}

function containsControlChar(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		if (value.charCodeAt(i) < 32) return true;
	}
	return false;
}

/**
 * Валидирует путь записи архива против Zip-Slip (path traversal `../`, абсолютные пути, диски Windows, null-байты).
 */
export function validateArchiveEntryPath(rawEntryName: string): string {
	if (!rawEntryName || containsControlChar(rawEntryName)) {
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Отклонён небезопасный путь в архиве: «${rawEntryName}».`,
			rawEntryName,
		);
	}

	const normalized = rawEntryName.replace(/\\/g, "/");
	if (
		normalized.startsWith("/") ||
		/^[A-Za-z]:/.test(normalized) ||
		normalized.startsWith("//")
	) {
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Отклонён абсолютный путь в архиве (Zip-Slip): «${rawEntryName}».`,
			rawEntryName,
		);
	}

	const segments = normalized.split("/");
	for (const segment of segments) {
		if (segment === "..") {
			throw new ArchiveSecurityError(
				"zip_slip_traversal",
				`Отклонён выход за пределы каталога в архиве (Zip-Slip): «${rawEntryName}».`,
				rawEntryName,
			);
		}
	}

	const clean = segments.filter((seg) => seg !== "" && seg !== ".").join("/");
	if (!clean) {
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Пустой или некорректный путь в архиве: «${rawEntryName}».`,
			rawEntryName,
		);
	}

	return clean;
}

export function isIgnoredArchivePath(normalizedPath: string): boolean {
	if (normalizedPath.endsWith("/")) return true;
	return (
		normalizedPath.startsWith("__MACOSX/") ||
		normalizedPath.endsWith("/.DS_Store") ||
		normalizedPath === ".DS_Store" ||
		normalizedPath.includes("/~$") ||
		normalizedPath.startsWith("~$")
	);
}

class ArchiveBudgetTransform extends Transform {
	private entryBytes = 0;

	constructor(
		private readonly entryName: string,
		private readonly compressedSizeBytes: number,
		private readonly maxEntryBytes: number,
		private readonly maxCompressionRatio: number,
		private readonly sharedBudget: { used: number; maxTotal: number },
	) {
		super();
	}

	override _transform(
		chunk: Buffer | string,
		_encoding: BufferEncoding,
		callback: TransformCallback,
	): void {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		this.entryBytes += buf.byteLength;

		if (this.entryBytes > this.maxEntryBytes) {
			callback(
				new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${this.entryName}» превысил лимит размера распаковки (${Math.round(this.maxEntryBytes / (1024 * 1024))} МБ).`,
					this.entryName,
				),
			);
			return;
		}

		this.sharedBudget.used += buf.byteLength;
		if (this.sharedBudget.used > this.sharedBudget.maxTotal) {
			callback(
				new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Суммарный размер распакованных данных архива превысил предел (${Math.round(this.sharedBudget.maxTotal / (1024 * 1024))} МБ).`,
					this.entryName,
				),
			);
			return;
		}

		if (this.entryBytes > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES) {
			const effectiveCompressed = Math.max(1, this.compressedSizeBytes);
			const ratio = this.entryBytes / effectiveCompressed;
			if (ratio > this.maxCompressionRatio) {
				callback(
					new ArchiveSecurityError(
						"zip_bomb_ratio_exceeded",
						`Обнаружена подозрительно высокая степень сжатия (${Math.round(ratio)}:1) для «${this.entryName}» — возможна Zip-бомба.`,
						this.entryName,
					),
				);
				return;
			}
		}

		callback(null, buf);
	}
}

async function readStreamHead(stream: Readable, maxBytes: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	try {
		for await (const chunk of stream) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			const needed = Math.min(buf.byteLength, maxBytes - total);
			if (needed > 0) {
				chunks.push(buf.subarray(0, needed));
				total += needed;
			}
			if (total >= maxBytes) {
				stream.destroy();
				break;
			}
		}
	} catch (err: unknown) {
		if (!(err instanceof ArchiveSecurityError)) {
			logger.debug(
				{ err: safeLogError(err) },
				"[archiveUnpacker] Stream head probe terminated early",
			);
		} else {
			throw err;
		}
	}
	return Buffer.concat(chunks, total);
}

/**
 * Потоковый обход записей ZIP-архива (yauzl lazyEntries) без распаковки всего архива в ОЗУ.
 * Гарантирует защиту от Zip-Slip (`../`) и Zip-Bomb (коэффициент сжатия и лимит байт).
 */
export async function streamZipArchiveEntries(
	source: string | Buffer,
	visitor: (entry: ArchiveEntryDescriptor) => Promise<void | "stop">,
	options?: StreamZipOptions,
): Promise<{
	visitedCount: number;
	rejectedEntries: RejectedArchiveEntry[];
	warnings: string[];
}> {
	const maxEntries = options?.maxEntries ?? DEFAULT_ARCHIVE_MAX_ENTRIES;
	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_ARCHIVE_MAX_TOTAL_BYTES;
	const maxCompressionRatio =
		options?.maxCompressionRatio ?? DEFAULT_ARCHIVE_MAX_RATIO;
	const quarantineUnsafe = options?.quarantineUnsafeEntries ?? false;

	const rejectedEntries: RejectedArchiveEntry[] = [];
	const warnings: string[] = [];

	if (Buffer.isBuffer(source) && source.byteLength < 22) {
		throw new ArchiveSecurityError(
			"zip_read_error",
			"Архив ZIP повреждён или слишком мал.",
		);
	}

	let visitedCount = 0;
	let zipfile: yauzl.ZipFile | undefined;
	const sharedBudget = { used: 0, maxTotal: maxTotalBytes };

	try {
		zipfile = Buffer.isBuffer(source)
			? await yauzl.fromBufferPromise(source, { lazyEntries: true })
			: await yauzl.openPromise(source, { lazyEntries: true });

		for await (const entry of zipfile.eachEntry()) {
			const rawName = entry.fileName;
			if (rawName.replace(/\\/g, "/").endsWith("/")) continue;

			let safeName: string;
			try {
				safeName = validateArchiveEntryPath(rawName);
			} catch (secErr: unknown) {
				if (secErr instanceof ArchiveSecurityError) {
					if (!quarantineUnsafe) throw secErr;
					rejectedEntries.push({
						entryName: rawName,
						code: secErr.code,
						reason: secErr.message,
					});
					warnings.push(secErr.message);
					continue;
				}
				throw secErr;
			}

			if (isIgnoredArchivePath(safeName)) continue;

			// Reject Unix symlink entries (S_IFLNK = 0o120000 in upper 16 bits of externalFileAttributes)
			const unixFileType = (entry.externalFileAttributes >>> 16) & 0o170000;
			if (unixFileType === 0o120000) {
				const err = new ArchiveSecurityError(
					"zip_slip_traversal",
					`Отклонена символическая ссылка в ZIP-архиве: «${safeName}».`,
					safeName,
				);
				if (!quarantineUnsafe) throw err;
				rejectedEntries.push({
					entryName: safeName,
					code: err.code,
					reason: err.message,
				});
				warnings.push(err.message);
				continue;
			}

			if (visitedCount >= maxEntries) {
				const err = new ArchiveSecurityError(
					"zip_entry_limit_reached",
					`Архив содержит слишком много файлов (больше ${maxEntries}).`,
					safeName,
				);
				if (!quarantineUnsafe) throw err;
				warnings.push(err.message);
				break;
			}
			visitedCount += 1;

			if (entry.isEncrypted()) {
				const err = new ArchiveSecurityError(
					"zip_encrypted_entry",
					`Файл «${safeName}» в архиве зашифрован паролем — распакуйте его перед переносом.`,
					safeName,
				);
				if (!quarantineUnsafe) throw err;
				rejectedEntries.push({
					entryName: safeName,
					code: err.code,
					reason: err.message,
				});
				warnings.push(err.message);
				continue;
			}

			if (
				entry.uncompressedSize > maxEntryBytes ||
				sharedBudget.used + entry.uncompressedSize > maxTotalBytes
			) {
				const err = new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Запись «${safeName}» превышает безопасный предел размера архива.`,
					safeName,
				);
				if (!quarantineUnsafe) throw err;
				rejectedEntries.push({
					entryName: safeName,
					code: err.code,
					reason: err.message,
				});
				warnings.push(err.message);
				break;
			}

			if (entry.uncompressedSize > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES) {
				const declaredRatio =
					entry.uncompressedSize / Math.max(1, entry.compressedSize);
				if (declaredRatio > maxCompressionRatio) {
					const err = new ArchiveSecurityError(
						"zip_bomb_ratio_exceeded",
						`Подозрительная степень сжатия (${Math.round(declaredRatio)}:1) для «${safeName}» — возможна Zip-бомба.`,
						safeName,
					);
					if (!quarantineUnsafe) throw err;
					rejectedEntries.push({
						entryName: safeName,
						code: err.code,
						reason: err.message,
					});
					warnings.push(err.message);
					break;
				}
			}

			const activeZip = zipfile;
			const openEntryStream = async (): Promise<Readable> => {
				const rawStream = await activeZip.openReadStreamPromise(entry);
				const limiter = new ArchiveBudgetTransform(
					safeName,
					entry.compressedSize,
					maxEntryBytes,
					maxCompressionRatio,
					sharedBudget,
				);
				rawStream.on("error", (err) => limiter.destroy(err));
				limiter.on("close", () => {
					if (!rawStream.destroyed) rawStream.destroy();
				});
				return rawStream.pipe(limiter);
			};

			const descriptor: ArchiveEntryDescriptor = {
				entryName: safeName,
				baseName: path.posix.basename(safeName),
				compressedSizeBytes: entry.compressedSize,
				declaredUncompressedBytes: entry.uncompressedSize,
				openStream: openEntryStream,
				readHead: async (maxBytes = HEAD_PROBE_BYTES) => {
					const stream = await openEntryStream();
					return readStreamHead(stream, maxBytes);
				},
			};

			const decision = await visitor(descriptor);
			if (decision === "stop") break;
		}
	} catch (error: unknown) {
		if (error instanceof ArchiveSecurityError) throw error;
		const message = error instanceof Error ? error.message : String(error);
		if (/invalid relative path|invalid characters in fileName|absolute path/i.test(message)) {
			throw new ArchiveSecurityError(
				"zip_slip_traversal",
				`Отклонён небезопасный путь в ZIP-архиве: ${message}`,
			);
		}
		throw new ArchiveSecurityError(
			"zip_read_error",
			`Ошибка чтения ZIP-архива: ${message}`,
		);
	} finally {
		if (zipfile) {
			try {
				zipfile.close();
			} catch (closeErr: unknown) {
				logger.debug(
					{ err: safeLogError(closeErr) },
					"[archiveUnpacker] ZipFile close already completed",
				);
			}
		}
	}

	return { visitedCount, rejectedEntries, warnings };
}

/**
 * Инспектирует содержимое ZIP-архива, читая только первые 4 КБ каждого файла.
 */
export async function inspectZipArchive(
	source: string | Buffer,
	options?: StreamZipOptions,
): Promise<ZipArchiveInspection> {
	const entries: ZipArchiveEntrySummary[] = [];

	const { rejectedEntries, warnings } = await streamZipArchiveEntries(
		source,
		async (entry) => {
			const head = await entry.readHead(HEAD_PROBE_BYTES);
			const format = identifyFormat(head, entry.baseName);
			entries.push({
				entryName: entry.entryName,
				baseName: entry.baseName,
				compressedSizeBytes: entry.compressedSizeBytes,
				declaredUncompressedBytes: entry.declaredUncompressedBytes,
				format,
			});
		},
		options,
	);

	return { entries, rejectedEntries, warnings };
}

/**
 * Потоково извлекает одну безопасную запись архива на диск в целевую директорию.
 */
export async function extractZipEntryToFile(
	source: string | Buffer,
	entryName: string,
	targetDir: string,
	options?: StreamZipOptions,
): Promise<{ filePath: string; entryName: string } | null> {
	const safeTargetName = validateArchiveEntryPath(entryName);
	const resolvedRoot = path.resolve(targetDir);
	const targetPath = path.resolve(resolvedRoot, safeTargetName);
	if (!targetPath.startsWith(resolvedRoot + path.sep)) {
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Отклонён выход целевого пути за пределы директории: «${entryName}».`,
			entryName,
		);
	}

	let extracted = false;
	await streamZipArchiveEntries(
		source,
		async (entry) => {
			if (entry.entryName !== safeTargetName) return;
			await mkdir(path.dirname(targetPath), { recursive: true });
			const stream = await entry.openStream();
			try {
				await pipeline(stream, createWriteStream(targetPath));
				extracted = true;
			} catch (pipeErr: unknown) {
				await rm(targetPath, { force: true }).catch((rmErr: unknown) => {
					logger.warn(
						{ err: safeLogError(rmErr), targetPath },
						"[archiveUnpacker] Failed to cleanup partial extracted entry",
					);
				});
				throw pipeErr;
			}
			return "stop";
		},
		options,
	);

	return extracted ? { filePath: targetPath, entryName: safeTargetName } : null;
}
