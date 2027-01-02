import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { parseStrictInteger } from "@dental/shared";
import sevenBin from "7zip-bin";
import { createExtractorFromData, createExtractorFromFile } from "node-unrar-js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	ArchiveSecurityError,
	DEFAULT_ARCHIVE_MAX_ENTRIES,
	DEFAULT_ARCHIVE_MAX_ENTRY_BYTES,
	DEFAULT_ARCHIVE_MAX_NESTING_DEPTH,
	DEFAULT_ARCHIVE_MAX_RATIO,
	DEFAULT_ARCHIVE_MAX_TOTAL_BYTES,
	HEAD_PROBE_BYTES,
	RATIO_CHECK_MIN_UNCOMPRESSED_BYTES,
	type RejectedArchiveEntry,
	type StreamZipOptions,
	type SupportedArchiveFormat,
	type ZipArchiveEntrySummary,
	type ZipArchiveInspection,
	extractZipEntryToFile,
	inspectZipArchive,
	isIgnoredArchivePath,
	validateArchiveEntryPath,
} from "./archiveUnpacker.js";
import { identifyFormat } from "./signatures.js";

const execFileAsync = promisify(execFile);
const logger = createApiLogger("migrationArchiveContainers");

export const DEFAULT_SEVEN_ZIP_LIST_TIMEOUT_MS = 30_000;
export const DEFAULT_SEVEN_ZIP_EXTRACT_TIMEOUT_MS = 120_000;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_SYMLINK_MODE = 0o120000;
const WIN_FILE_ATTRIBUTE_REPARSE_POINT = 0x0400;

function isTimeoutOrAbortError(err: unknown): boolean {
	if (typeof err !== "object" || err === null) return false;
	const code = Reflect.get(err, "code");
	const name = Reflect.get(err, "name");
	const killed = Reflect.get(err, "killed");
	return killed === true || code === "ETIMEDOUT" || code === "ABORT_ERR" || name === "AbortError";
}

function buildSevenZipExecOptions(timeoutMs: number, signal?: AbortSignal) {
	return {
		windowsHide: true as const,
		maxBuffer: 8 * 1024 * 1024,
		timeout: timeoutMs,
		killSignal: "SIGKILL" as const,
		...(signal ? { signal } : {}),
	};
}

/**
 * Inspects optional runtime symlink/attribute metadata on a node-unrar-js FileHeader.
 * Note: node-unrar-js v2 comments out `hostOS` and `fileAttr` in `Extractor.js:158,164`
 * and stubs `___syscall_symlink` as a no-op in `unrar.js`, so filesystem-level
 * `lstat` + `realpath` validation in `assertSafeExtractedFile` remains mandatory.
 */
export function isRarHeaderSymlink(fileHeader: object): boolean {
	const flags = Reflect.get(fileHeader, "flags");
	if (typeof flags === "object" && flags !== null && Reflect.get(flags, "symlink") === true) {
		return true;
	}
	const rawAttr = Reflect.get(fileHeader, "fileAttr");
	if (typeof rawAttr === "number" && Number.isFinite(rawAttr)) {
		if ((rawAttr & UNIX_FILE_TYPE_MASK) === UNIX_SYMLINK_MODE) return true;
		if ((rawAttr & WIN_FILE_ATTRIBUTE_REPARSE_POINT) !== 0) return true;
	}
	return false;
}

interface RawListedEntry {
	rawPath: string;
	compressedSizeBytes: number;
	declaredUncompressedBytes: number;
	encrypted: boolean;
	isDirectory: boolean;
	isSymlink: boolean;
}

interface ValidatedArchivePlanEntry {
	entryName: string;
	baseName: string;
	rawPath: string;
	compressedSizeBytes: number;
	declaredUncompressedBytes: number;
}

async function assertSafeExtractedFile(
	rootDir: string,
	candidatePath: string,
	entryName: string,
) {
	let info: Awaited<ReturnType<typeof lstat>>;
	try {
		info = await lstat(candidatePath);
	} catch (err: unknown) {
		logger.debug(
			{ err: safeLogError(err), filePath: candidatePath },
			"[archiveContainers] File missing or unreadable during archive lstat",
		);
		return null;
	}
	if (info.isSymbolicLink()) {
		await removeFileSafe(candidatePath);
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Отклонена символическая ссылка в распакованном архиве: «${entryName}».`,
			entryName,
		);
	}
	if (!info.isFile()) return null;

	const [realRoot, realCandidate] = await Promise.all([
		realpath(rootDir),
		realpath(candidatePath),
	]);
	const normalizedRoot = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
	if (!realCandidate.startsWith(normalizedRoot)) {
		await removeFileSafe(candidatePath);
		throw new ArchiveSecurityError(
			"zip_slip_traversal",
			`Отклонён выход реального пути за пределы каталога распаковки: «${entryName}».`,
			entryName,
		);
	}
	return info;
}

async function removeFileSafe(filePath: string): Promise<void> {
	try {
		await rm(filePath, { force: true });
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), filePath },
			"[archiveContainers] Failed to remove temporary extracted file",
		);
	}
}

async function readHeadFromDisk(filePath: string, maxBytes: number): Promise<Buffer> {
	const handle = await open(filePath, "r");
	try {
		const info = await handle.stat();
		const targetBytes = Math.min(maxBytes, info.size);
		const buf = Buffer.alloc(targetBytes);
		if (targetBytes > 0) {
			await handle.read(buf, 0, targetBytes, 0);
		}
		return buf;
	} finally {
		await handle.close();
	}
}

function assertArchiveNestingAllowed(options?: StreamZipOptions): void {
	const currentDepth = options?.currentDepth ?? 0;
	const maxDepth = options?.maxNestingDepth ?? DEFAULT_ARCHIVE_MAX_NESTING_DEPTH;
	if (currentDepth >= maxDepth) {
		throw new ArchiveSecurityError(
			"zip_read_error",
			`Превышена максимальная глубина вложенности архивов (${maxDepth}). Распакуйте вложенный архив вручную.`,
		);
	}
}

function planArchiveSafety(
	rawEntries: RawListedEntry[],
	options?: StreamZipOptions,
): {
	accepted: ValidatedArchivePlanEntry[];
	rejectedEntries: RejectedArchiveEntry[];
	warnings: string[];
} {
	const maxEntries = options?.maxEntries ?? DEFAULT_ARCHIVE_MAX_ENTRIES;
	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_ARCHIVE_MAX_TOTAL_BYTES;
	const maxCompressionRatio = options?.maxCompressionRatio ?? DEFAULT_ARCHIVE_MAX_RATIO;
	const quarantineUnsafe = options?.quarantineUnsafeEntries ?? false;

	const accepted: ValidatedArchivePlanEntry[] = [];
	const rejectedEntries: RejectedArchiveEntry[] = [];
	const warnings: string[] = [];
	let declaredTotal = 0;

	const rejectOrThrow = (err: ArchiveSecurityError, entryName: string): void => {
		if (!quarantineUnsafe) throw err;
		rejectedEntries.push({
			entryName,
			code: err.code,
			reason: err.message,
		});
		warnings.push(err.message);
	};

	for (const raw of rawEntries) {
		if (raw.isDirectory) continue;

		if (raw.isSymlink) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_slip_traversal",
					`Отклонена символическая или жёсткая ссылка в архиве: «${raw.rawPath}».`,
					raw.rawPath,
				),
				raw.rawPath,
			);
			continue;
		}

		const trimmedRawPath = raw.rawPath.trimStart();
		if (trimmedRawPath.startsWith("@") || trimmedRawPath.startsWith("-")) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_slip_traversal",
					`Отклонено небезопасное имя записи в архиве (префикс аргумента): «${raw.rawPath}».`,
					raw.rawPath,
				),
				raw.rawPath,
			);
			continue;
		}

		if (raw.encrypted) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_encrypted_entry",
					`Зашифрованный или запароленный файл в архиве «${raw.rawPath}» не поддерживается: снимите пароль перед загрузкой.`,
					raw.rawPath,
				),
				raw.rawPath,
			);
			continue;
		}

		let cleanPath: string;
		try {
			cleanPath = validateArchiveEntryPath(raw.rawPath);
		} catch (secErr: unknown) {
			const error =
				secErr instanceof ArchiveSecurityError
					? secErr
					: new ArchiveSecurityError("zip_slip_traversal", String(secErr), raw.rawPath);
			rejectOrThrow(error, raw.rawPath);
			continue;
		}

		if (isIgnoredArchivePath(cleanPath)) continue;
		if (options?.skipEntry?.(cleanPath, raw.declaredUncompressedBytes)) continue;

		if (accepted.length >= maxEntries) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_entry_limit_reached",
					`Превышен лимит файлов в архиве (${maxEntries}).`,
					cleanPath,
				),
				cleanPath,
			);
			continue;
		}

		if (raw.declaredUncompressedBytes > maxEntryBytes) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${cleanPath}» превышает лимит размера распаковки (${Math.round(maxEntryBytes / (1024 * 1024))} МБ).`,
					cleanPath,
				),
				cleanPath,
			);
			continue;
		}

		declaredTotal += raw.declaredUncompressedBytes;
		if (declaredTotal > maxTotalBytes) {
			rejectOrThrow(
				new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Суммарный размер архива превышает лимит ${Math.round(maxTotalBytes / (1024 * 1024))} МБ.`,
					cleanPath,
				),
				cleanPath,
			);
			continue;
		}

		if (raw.declaredUncompressedBytes >= RATIO_CHECK_MIN_UNCOMPRESSED_BYTES) {
			const denominator = Math.max(1, raw.compressedSizeBytes);
			const ratio = raw.declaredUncompressedBytes / denominator;
			if (ratio > maxCompressionRatio) {
				rejectOrThrow(
					new ArchiveSecurityError(
						"zip_bomb_ratio_exceeded",
						`Аномальная степень сжатия файла «${cleanPath}» (x${Math.round(ratio)} > x${maxCompressionRatio}).`,
						cleanPath,
					),
					cleanPath,
				);
				continue;
			}
		}

		accepted.push({
			entryName: cleanPath,
			baseName: path.posix.basename(cleanPath),
			rawPath: raw.rawPath,
			compressedSizeBytes: raw.compressedSizeBytes,
			declaredUncompressedBytes: raw.declaredUncompressedBytes,
		});
	}

	return { accepted, rejectedEntries, warnings };
}

function parseSevenZipSltOutput(stdout: string): RawListedEntry[] {
	const entries: RawListedEntry[] = [];
	const marker = "\n----------";
	const markerIdx = stdout.indexOf(marker);
	const body = markerIdx >= 0 ? stdout.slice(markerIdx + marker.length) : stdout;
	const blocks = body.split(/\r?\n\r?\n/);

	for (const block of blocks) {
		const trimmed = block.trim();
		if (!trimmed) continue;
		const fields = new Map<string, string>();
		for (const line of trimmed.split(/\r?\n/)) {
			const eqIdx = line.indexOf(" = ");
			if (eqIdx <= 0) continue;
			const key = line.slice(0, eqIdx).trim();
			const val = line.slice(eqIdx + 3).trim();
			fields.set(key, val);
		}
		const rawPath = fields.get("Path");
		if (!rawPath) continue;
		const folderFlag = fields.get("Folder");
		const attrs = fields.get("Attributes") ?? "";
		const mode = fields.get("Mode") ?? "";
		const firstAttrToken = attrs.split(/\s+/)[0] ?? "";
		const hasWinSymlinkAttr = /^[A-Z]+$/.test(firstAttrToken) && firstAttrToken.includes("L");
		const hasUnixSymlinkAttr =
			/(?:^|\s)l[rwxstST-]{9}(?:\s|$)/.test(attrs) ||
			/(?:^|\s)l[rwxstST-]{9}(?:\s|$)/.test(mode);
		const hasLinkField =
			Boolean(fields.get("Symbolic Link")?.trim()) ||
			Boolean(fields.get("Hard Link")?.trim());
		const isSymlink = hasLinkField || hasWinSymlinkAttr || hasUnixSymlinkAttr;
		const isDirectory = folderFlag === "+" || attrs.startsWith("D");
		const sizeRaw = parseStrictInteger(fields.get("Size"), 10) ?? 0;
		const packedRaw = parseStrictInteger(fields.get("Packed Size"), 10) ?? 0;
		const encrypted = fields.get("Encrypted") === "+";
		entries.push({
			rawPath,
			declaredUncompressedBytes: sizeRaw,
			compressedSizeBytes: packedRaw,
			encrypted,
			isDirectory,
			isSymlink,
		});
	}
	return entries;
}

async function withArchiveSourceFile<T>(
	source: string | Buffer,
	ext: string,
	fn: (archivePath: string) => Promise<T>,
): Promise<T> {
	if (typeof source === "string") {
		return await fn(source);
	}
	const tempRoot = await mkdtemp(path.join(tmpdir(), "dente-arc-src-"));
	try {
		const tempArchive = path.join(tempRoot, `source.${ext}`);
		await writeFile(tempArchive, source);
		return await fn(tempArchive);
	} finally {
		await rm(tempRoot, { recursive: true, force: true }).catch((rmErr: unknown) => {
			logger.warn(
				{ err: safeLogError(rmErr), tempRoot },
				"[archiveContainers] Failed to cleanup temporary archive buffer dir",
			);
		});
	}
}

async function listSevenZipRawEntries(
	archivePath: string,
	options?: { readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined },
): Promise<RawListedEntry[]> {
	try {
		const timeoutMs = options?.timeoutMs ?? DEFAULT_SEVEN_ZIP_LIST_TIMEOUT_MS;
		const { stdout } = await execFileAsync(
			sevenBin.path7za,
			["l", "-slt", "-p", archivePath],
			buildSevenZipExecOptions(timeoutMs, options?.signal),
		);
		return parseSevenZipSltOutput(stdout);
	} catch (err: unknown) {
		if (isTimeoutOrAbortError(err)) {
			throw new ArchiveSecurityError(
				"zip_read_error",
				"Превышено время ожидания чтения списка файлов 7-Zip.",
			);
		}
		const msg = err instanceof Error ? err.message : String(err);
		if (/wrong password|encrypted/i.test(msg)) {
			throw new ArchiveSecurityError(
				"zip_encrypted_entry",
				"Архив 7-Zip защищён паролем (заголовки зашифрованы). Снимите пароль перед загрузкой.",
			);
		}
		throw new ArchiveSecurityError(
			"zip_read_error",
			`Не удалось прочитать список файлов 7-Zip: ${msg}`,
		);
	}
}

async function runSevenZipExtractEntries(
	archivePath: string,
	rawEntryPaths: string[],
	outputDir: string,
	options?: { readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined },
): Promise<void> {
	if (rawEntryPaths.length === 0) return;
	await mkdir(outputDir, { recursive: true });
	const timeoutMs = options?.timeoutMs ?? DEFAULT_SEVEN_ZIP_EXTRACT_TIMEOUT_MS;
	const MAX_ARGS_PER_BATCH = 100;
	const MAX_CMD_CHARS_PER_BATCH = 16_000;
	let batch: string[] = [];
	let batchChars = 0;

	const flushBatch = async (paths: string[]): Promise<void> => {
		if (paths.length === 0) return;
		try {
			await execFileAsync(
				sevenBin.path7za,
				["x", "-y", "-p", `-o${outputDir}`, "--", archivePath, ...paths],
				buildSevenZipExecOptions(timeoutMs, options?.signal),
			);
		} catch (err: unknown) {
			if (isTimeoutOrAbortError(err)) {
				throw new ArchiveSecurityError(
					"zip_read_error",
					"Превышено время ожидания распаковки архива 7-Zip.",
				);
			}
			const msg = err instanceof Error ? err.message : String(err);
			if (/wrong password|encrypted/i.test(msg)) {
				throw new ArchiveSecurityError(
					"zip_encrypted_entry",
					"Архив 7-Zip защищён паролем. Снимите пароль перед загрузкой.",
				);
			}
			throw new ArchiveSecurityError(
				"zip_read_error",
				`Не удалось распаковать файлы из 7-Zip: ${msg}`,
			);
		}
	};

	for (const entryPath of rawEntryPaths) {
		const nextChars = batchChars + entryPath.length + 3;
		if (batch.length > 0 && (batch.length >= MAX_ARGS_PER_BATCH || nextChars > MAX_CMD_CHARS_PER_BATCH)) {
			await flushBatch(batch);
			batch = [];
			batchChars = 0;
		}
		batch.push(entryPath);
		batchChars += entryPath.length + 3;
	}
	await flushBatch(batch);
}

export async function inspectSevenZipArchive(
	source: string | Buffer,
	options?: StreamZipOptions,
): Promise<ZipArchiveInspection> {
	assertArchiveNestingAllowed(options);
	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_ARCHIVE_MAX_TOTAL_BYTES;

	const execOptions = { timeoutMs: options?.timeoutMs, signal: options?.signal };

	return await withArchiveSourceFile(source, "7z", async (archivePath) => {
		const rawEntries = await listSevenZipRawEntries(archivePath, execOptions);
		const plan = planArchiveSafety(rawEntries, options);
		if (plan.accepted.length === 0) {
			return {
				entries: [],
				rejectedEntries: plan.rejectedEntries,
				warnings: plan.warnings,
			};
		}

		const tempExtractDir = await mkdtemp(path.join(tmpdir(), "dente-7z-probe-"));
		try {
			await runSevenZipExtractEntries(
				archivePath,
				plan.accepted.map((item) => item.rawPath),
				tempExtractDir,
				execOptions,
			);

			const entries: ZipArchiveEntrySummary[] = [];
			let actualTotal = 0;
			for (const item of plan.accepted) {
				const candidatePath = path.resolve(tempExtractDir, item.entryName);
				if (!candidatePath.startsWith(tempExtractDir + path.sep)) {
					throw new ArchiveSecurityError(
						"zip_slip_traversal",
						`Отклонён выход целевого пути 7-Zip: «${item.entryName}».`,
						item.entryName,
					);
				}
				const info = await assertSafeExtractedFile(tempExtractDir, candidatePath, item.entryName);
				if (!info) continue;
				if (info.size > maxEntryBytes || actualTotal + info.size > maxTotalBytes) {
					throw new ArchiveSecurityError(
						"zip_bomb_size_limit_exceeded",
						`Распакованный файл «${item.entryName}» превысил безопасный лимит размера.`,
						item.entryName,
					);
				}
				actualTotal += info.size;
				const head = await readHeadFromDisk(candidatePath, HEAD_PROBE_BYTES);
				entries.push({
					entryName: item.entryName,
					baseName: item.baseName,
					compressedSizeBytes: item.compressedSizeBytes,
					declaredUncompressedBytes: item.declaredUncompressedBytes || info.size,
					format: identifyFormat(head, item.baseName),
				});
			}

			return {
				entries,
				rejectedEntries: plan.rejectedEntries,
				warnings: plan.warnings,
			};
		} finally {
			await rm(tempExtractDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), tempExtractDir },
					"[archiveContainers] Failed to cleanup 7z inspection temp dir",
				);
			});
		}
	});
}

export async function extractSevenZipEntryToFile(
	source: string | Buffer,
	entryName: string,
	targetDir: string,
	options?: StreamZipOptions,
): Promise<{ filePath: string; entryName: string } | null> {
	assertArchiveNestingAllowed(options);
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

	const execOptions = { timeoutMs: options?.timeoutMs, signal: options?.signal };

	return await withArchiveSourceFile(source, "7z", async (archivePath) => {
		const rawEntries = await listSevenZipRawEntries(archivePath, execOptions);
		const plan = planArchiveSafety(rawEntries, options);
		const matched = plan.accepted.find((e) => e.entryName === safeTargetName);
		if (!matched) return null;

		await runSevenZipExtractEntries(archivePath, [matched.rawPath], resolvedRoot, execOptions);
		const info = await assertSafeExtractedFile(resolvedRoot, targetPath, safeTargetName);
		if (!info) return null;

		const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
		if (info.size > maxEntryBytes) {
			await removeFileSafe(targetPath);
			throw new ArchiveSecurityError(
				"zip_bomb_size_limit_exceeded",
				`Файл «${safeTargetName}» превысил лимит размера распаковки.`,
				safeTargetName,
			);
		}
		return { filePath: targetPath, entryName: safeTargetName };
	});
}

async function listRarRawEntries(
	source: string | Buffer,
	targetPathForFile?: string,
) {
	try {
		const extractor =
			typeof source === "string"
				? await createExtractorFromFile({
						filepath: source,
						...(targetPathForFile ? { targetPath: targetPathForFile } : {}),
					})
				: await createExtractorFromData({
						data: Uint8Array.from(source).buffer,
					});

		const list = extractor.getFileList();
		if (list.arcHeader.flags.headerEncrypted) {
			throw new ArchiveSecurityError(
				"zip_encrypted_entry",
				"Архив RAR защищён паролем (заголовки зашифрованы). Снимите пароль перед загрузкой.",
			);
		}
		const headers = [...list.fileHeaders];
		const rawEntries: RawListedEntry[] = headers.map((fh) => ({
			rawPath: fh.name,
			compressedSizeBytes: fh.packSize,
			declaredUncompressedBytes: fh.unpSize,
			encrypted: fh.flags.encrypted,
			isDirectory: fh.flags.directory,
			isSymlink: isRarHeaderSymlink(fh),
		}));
		return { rawEntries, extractor };
	} catch (err: unknown) {
		if (err instanceof ArchiveSecurityError) throw err;
		const msg = err instanceof Error ? err.message : String(err);
		if (/password|encrypt/i.test(msg)) {
			throw new ArchiveSecurityError(
				"zip_encrypted_entry",
				"Архив RAR защищён паролем. Снимите пароль перед загрузкой.",
			);
		}
		throw new ArchiveSecurityError("zip_read_error", `Не удалось прочитать архив RAR: ${msg}`);
	}
}

export async function inspectRarArchive(
	source: string | Buffer,
	options?: StreamZipOptions,
): Promise<ZipArchiveInspection> {
	assertArchiveNestingAllowed(options);
	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_ARCHIVE_MAX_TOTAL_BYTES;
	const tempDir = typeof source === "string" ? await mkdtemp(path.join(tmpdir(), "dente-rar-probe-")) : null;

	try {
		const { rawEntries, extractor } = await listRarRawEntries(source, tempDir ?? undefined);
		const plan = planArchiveSafety(rawEntries, options);
		if (plan.accepted.length === 0) {
			return {
				entries: [],
				rejectedEntries: plan.rejectedEntries,
				warnings: plan.warnings,
			};
		}

		const wantedNames = new Set(plan.accepted.map((item) => item.rawPath));
		const extracted = extractor.extract({
			files: (fh) => wantedNames.has(fh.name) && !fh.flags.directory,
		});

		const byRawPath = new Map<string, ValidatedArchivePlanEntry>();
		for (const item of plan.accepted) {
			byRawPath.set(item.rawPath, item);
		}

		const entries: ZipArchiveEntrySummary[] = [];
		let actualTotal = 0;

		for (const arcFile of extracted.files) {
			const matched = byRawPath.get(arcFile.fileHeader.name);
			if (!matched) continue;

			let head: Buffer;
			let actualSize = arcFile.fileHeader.unpSize;
			if (tempDir) {
				const diskPath = path.resolve(tempDir, matched.entryName);
				if (!diskPath.startsWith(tempDir + path.sep)) {
					throw new ArchiveSecurityError(
						"zip_slip_traversal",
						`Отклонён выход целевого пути RAR: «${matched.entryName}».`,
						matched.entryName,
					);
				}
				const info = await assertSafeExtractedFile(tempDir, diskPath, matched.entryName);
				if (!info) continue;
				actualSize = info.size;
				head = await readHeadFromDisk(diskPath, HEAD_PROBE_BYTES);
			} else {
				const bytes = arcFile.extraction;
				if (!(bytes instanceof Uint8Array)) continue;
				actualSize = bytes.byteLength;
				head = Buffer.from(bytes.subarray(0, Math.min(HEAD_PROBE_BYTES, bytes.byteLength)));
			}

			if (actualSize > maxEntryBytes || actualTotal + actualSize > maxTotalBytes) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${matched.entryName}» превысил безопасный лимит размера распаковки RAR.`,
					matched.entryName,
				);
			}
			actualTotal += actualSize;

			entries.push({
				entryName: matched.entryName,
				baseName: matched.baseName,
				compressedSizeBytes: matched.compressedSizeBytes,
				declaredUncompressedBytes: matched.declaredUncompressedBytes || actualSize,
				format: identifyFormat(head, matched.baseName),
			});
		}

		return {
			entries,
			rejectedEntries: plan.rejectedEntries,
			warnings: plan.warnings,
		};
	} catch (err: unknown) {
		if (err instanceof ArchiveSecurityError) throw err;
		const msg = err instanceof Error ? err.message : String(err);
		if (/password|encrypt/i.test(msg)) {
			throw new ArchiveSecurityError(
				"zip_encrypted_entry",
				"Архив RAR защищён паролем. Снимите пароль перед загрузкой.",
			);
		}
		throw new ArchiveSecurityError("zip_read_error", `Ошибка при чтении RAR: ${msg}`);
	} finally {
		if (tempDir) {
			await rm(tempDir, { recursive: true, force: true }).catch((rmErr: unknown) => {
				logger.warn(
					{ err: safeLogError(rmErr), tempDir },
					"[archiveContainers] Failed to cleanup RAR probe temp dir",
				);
			});
		}
	}
}

export async function extractRarEntryToFile(
	source: string | Buffer,
	entryName: string,
	targetDir: string,
	options?: StreamZipOptions,
): Promise<{ filePath: string; entryName: string } | null> {
	assertArchiveNestingAllowed(options);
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

	await mkdir(resolvedRoot, { recursive: true });
	const { rawEntries, extractor } = await listRarRawEntries(
		source,
		typeof source === "string" ? resolvedRoot : undefined,
	);
	const plan = planArchiveSafety(rawEntries, options);
	const matched = plan.accepted.find((item) => item.entryName === safeTargetName);
	if (!matched) return null;

	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const extracted = extractor.extract({
		files: (fh) => fh.name === matched.rawPath && !fh.flags.directory,
	});

	for (const arcFile of extracted.files) {
		if (arcFile.fileHeader.name !== matched.rawPath) continue;
		if (typeof source !== "string") {
			const bytes = arcFile.extraction;
			if (!(bytes instanceof Uint8Array)) return null;
			if (bytes.byteLength > maxEntryBytes) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${safeTargetName}» превысил лимит размера распаковки RAR.`,
					safeTargetName,
				);
			}
			await mkdir(path.dirname(targetPath), { recursive: true });
			await writeFile(targetPath, bytes);
		}
		const info = await assertSafeExtractedFile(resolvedRoot, targetPath, safeTargetName);
		if (!info) return null;
		if (info.size > maxEntryBytes) {
			await removeFileSafe(targetPath);
			throw new ArchiveSecurityError(
				"zip_bomb_size_limit_exceeded",
				`Файл «${safeTargetName}» превысил лимит размера распаковки RAR.`,
				safeTargetName,
			);
		}
		return { filePath: targetPath, entryName: safeTargetName };
	}

	return null;
}

export async function inspectArchive(
	source: string | Buffer,
	formatId: SupportedArchiveFormat,
	options?: StreamZipOptions,
): Promise<ZipArchiveInspection> {
	assertArchiveNestingAllowed(options);
	if (formatId === "seven_zip") return await inspectSevenZipArchive(source, options);
	if (formatId === "rar") return await inspectRarArchive(source, options);
	return await inspectZipArchive(source, options);
}

export async function extractArchiveEntryToFile(
	source: string | Buffer,
	formatId: SupportedArchiveFormat,
	entryName: string,
	targetDir: string,
	options?: StreamZipOptions,
): Promise<{ filePath: string; entryName: string } | null> {
	assertArchiveNestingAllowed(options);
	if (formatId === "seven_zip") {
		return await extractSevenZipEntryToFile(source, entryName, targetDir, options);
	}
	if (formatId === "rar") {
		return await extractRarEntryToFile(source, entryName, targetDir, options);
	}
	return await extractZipEntryToFile(source, entryName, targetDir, options);
}

export interface ListedArchiveEntryMetadata {
	readonly entryName: string;
	readonly baseName: string;
	readonly compressedSizeBytes: number;
	readonly declaredUncompressedBytes: number;
}

/**
 * Читает только оглавление архива (.7z / .rar) с применением всех проверок безопасности,
 * без распаковки содержимого на диск или в ОЗУ.
 */
export async function listArchiveEntries(
	source: string | Buffer,
	formatId: "seven_zip" | "rar",
	options?: StreamZipOptions,
): Promise<{
	entries: ListedArchiveEntryMetadata[];
	rejectedEntries: RejectedArchiveEntry[];
	warnings: string[];
}> {
	assertArchiveNestingAllowed(options);
	if (formatId === "seven_zip") {
		const execOptions = { timeoutMs: options?.timeoutMs, signal: options?.signal };
		return await withArchiveSourceFile(source, "7z", async (archivePath) => {
			const rawEntries = await listSevenZipRawEntries(archivePath, execOptions);
			const plan = planArchiveSafety(rawEntries, options);
			return {
				entries: plan.accepted.map((item) => ({
					entryName: item.entryName,
					baseName: item.baseName,
					compressedSizeBytes: item.compressedSizeBytes,
					declaredUncompressedBytes: item.declaredUncompressedBytes,
				})),
				rejectedEntries: plan.rejectedEntries,
				warnings: plan.warnings,
			};
		});
	}

	const { rawEntries } = await listRarRawEntries(source);
	const plan = planArchiveSafety(rawEntries, options);
	return {
		entries: plan.accepted.map((item) => ({
			entryName: item.entryName,
			baseName: item.baseName,
			compressedSizeBytes: item.compressedSizeBytes,
			declaredUncompressedBytes: item.declaredUncompressedBytes,
		})),
		rejectedEntries: plan.rejectedEntries,
		warnings: plan.warnings,
	};
}

/**
 * Пакетно распаковывает только проверенные записи из .7z / .rar в целевой каталог
 * с проверкой symlink, realpath containment, per-entry и суммарного лимита байт.
 */
export async function extractArchiveEntriesToDir(
	source: string | Buffer,
	formatId: "seven_zip" | "rar",
	entryNames: readonly string[],
	targetDir: string,
	options?: StreamZipOptions,
): Promise<Array<{ filePath: string; entryName: string }>> {
	assertArchiveNestingAllowed(options);
	const wantedSafeNames = new Set(entryNames.map((name) => validateArchiveEntryPath(name)));
	if (wantedSafeNames.size === 0) return [];

	const resolvedRoot = path.resolve(targetDir);
	await mkdir(resolvedRoot, { recursive: true });
	const maxEntryBytes = options?.maxEntryBytes ?? DEFAULT_ARCHIVE_MAX_ENTRY_BYTES;
	const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_ARCHIVE_MAX_TOTAL_BYTES;

	const snapshotPreExisting = async (paths: string[]): Promise<Set<string>> => {
		const existing = new Set<string>();
		for (const candidate of paths) {
			try {
				await lstat(candidate);
				existing.add(candidate);
			} catch (err: unknown) {
				const code = typeof err === "object" && err !== null && "code" in err ? Reflect.get(err, "code") : undefined;
				if (code !== "ENOENT") {
					logger.debug({ err: safeLogError(err), candidate }, "[archiveContainers] Pre-extract lstat warning");
				}
			}
		}
		return existing;
	};

	const assertDeclaredBatchWithinLimits = (items: ValidatedArchivePlanEntry[], label: string): void => {
		let declaredTotal = 0;
		for (const item of items) {
			if (item.declaredUncompressedBytes > maxEntryBytes) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${item.entryName}» превышает лимит размера распаковки ${label}.`,
					item.entryName,
				);
			}
			declaredTotal += item.declaredUncompressedBytes;
			if (declaredTotal > maxTotalBytes) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Суммарный размер выбранных файлов превышает лимит распаковки ${label}.`,
					item.entryName,
				);
			}
		}
	};

	if (formatId === "seven_zip") {
		const execOptions = { timeoutMs: options?.timeoutMs, signal: options?.signal };
		return await withArchiveSourceFile(source, "7z", async (archivePath) => {
			const rawEntries = await listSevenZipRawEntries(archivePath, execOptions);
			const plan = planArchiveSafety(rawEntries, options);
			const selected = plan.accepted.filter((item) => wantedSafeNames.has(item.entryName));
			if (selected.length === 0) return [];
			assertDeclaredBatchWithinLimits(selected, "7-Zip");

			const candidatePaths = selected
				.map((item) => path.resolve(resolvedRoot, item.entryName))
				.filter((targetPath) => targetPath.startsWith(resolvedRoot + path.sep));
			const preExisting = await snapshotPreExisting(candidatePaths);
			const extracted: Array<{ filePath: string; entryName: string }> = [];
			let succeeded = false;

			try {
				await runSevenZipExtractEntries(
					archivePath,
					selected.map((item) => item.rawPath),
					resolvedRoot,
					execOptions,
				);

				let actualTotal = 0;
				for (const item of selected) {
					const targetPath = path.resolve(resolvedRoot, item.entryName);
					if (!targetPath.startsWith(resolvedRoot + path.sep)) {
						throw new ArchiveSecurityError(
							"zip_slip_traversal",
							`Отклонён выход целевого пути 7-Zip: «${item.entryName}».`,
							item.entryName,
						);
					}
					const info = await assertSafeExtractedFile(resolvedRoot, targetPath, item.entryName);
					if (!info) continue;
					if (info.size > maxEntryBytes || actualTotal + info.size > maxTotalBytes) {
						throw new ArchiveSecurityError(
							"zip_bomb_size_limit_exceeded",
							`Файл «${item.entryName}» превысил безопасный лимит размера распаковки 7-Zip.`,
							item.entryName,
						);
					}
					actualTotal += info.size;
					extracted.push({ filePath: targetPath, entryName: item.entryName });
				}
				succeeded = true;
				return extracted;
			} finally {
				if (!succeeded) {
					const cleanupSet = new Set<string>(
						candidatePaths.filter((candidate) => !preExisting.has(candidate)),
					);
					for (const item of extracted) {
						if (!preExisting.has(item.filePath)) cleanupSet.add(item.filePath);
					}
					await Promise.all(Array.from(cleanupSet).map((p) => removeFileSafe(p)));
				}
			}
		});
	}

	const { rawEntries, extractor } = await listRarRawEntries(
		source,
		typeof source === "string" ? resolvedRoot : undefined,
	);
	const plan = planArchiveSafety(rawEntries, options);
	const selected = plan.accepted.filter((item) => wantedSafeNames.has(item.entryName));
	if (selected.length === 0) return [];
	assertDeclaredBatchWithinLimits(selected, "RAR");

	const byRawPath = new Map<string, ValidatedArchivePlanEntry>();
	for (const item of selected) {
		byRawPath.set(item.rawPath, item);
	}
	const candidatePaths = selected
		.map((item) => path.resolve(resolvedRoot, item.entryName))
		.filter((targetPath) => targetPath.startsWith(resolvedRoot + path.sep));
	const preExisting = await snapshotPreExisting(candidatePaths);
	const results: Array<{ filePath: string; entryName: string }> = [];
	let succeeded = false;

	try {
		const extractedFiles = extractor.extract({
			files: (fh) => byRawPath.has(fh.name) && !fh.flags.directory,
		});

		let actualTotal = 0;
		for (const arcFile of extractedFiles.files) {
			const matched = byRawPath.get(arcFile.fileHeader.name);
			if (!matched) continue;
			if (
				arcFile.fileHeader.unpSize > maxEntryBytes ||
				actualTotal + arcFile.fileHeader.unpSize > maxTotalBytes
			) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${matched.entryName}» превысил безопасный лимит размера распаковки RAR.`,
					matched.entryName,
				);
			}
			const targetPath = path.resolve(resolvedRoot, matched.entryName);
			if (!targetPath.startsWith(resolvedRoot + path.sep)) {
				throw new ArchiveSecurityError(
					"zip_slip_traversal",
					`Отклонён выход целевого пути RAR: «${matched.entryName}».`,
					matched.entryName,
				);
			}
			if (typeof source !== "string") {
				const bytes = arcFile.extraction;
				if (!(bytes instanceof Uint8Array)) continue;
				if (bytes.byteLength > maxEntryBytes || actualTotal + bytes.byteLength > maxTotalBytes) {
					throw new ArchiveSecurityError(
						"zip_bomb_size_limit_exceeded",
						`Файл «${matched.entryName}» превысил безопасный лимит размера распаковки RAR.`,
						matched.entryName,
					);
				}
				await mkdir(path.dirname(targetPath), { recursive: true });
				await writeFile(targetPath, bytes);
			}
			const info = await assertSafeExtractedFile(resolvedRoot, targetPath, matched.entryName);
			if (!info) continue;
			if (info.size > maxEntryBytes || actualTotal + info.size > maxTotalBytes) {
				throw new ArchiveSecurityError(
					"zip_bomb_size_limit_exceeded",
					`Файл «${matched.entryName}» превысил безопасный лимит размера распаковки RAR.`,
					matched.entryName,
				);
			}
			actualTotal += info.size;
			results.push({ filePath: targetPath, entryName: matched.entryName });
		}
		succeeded = true;
		return results;
	} finally {
		if (!succeeded) {
			const cleanupSet = new Set<string>(
				candidatePaths.filter((candidate) => !preExisting.has(candidate)),
			);
			for (const item of results) {
				if (!preExisting.has(item.filePath)) cleanupSet.add(item.filePath);
			}
			await Promise.all(Array.from(cleanupSet).map((p) => removeFileSafe(p)));
		}
	}
}
