import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { eq } from "drizzle-orm";
import { attachments, imagingStudies } from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { UPLOADS_DIR } from "../../routes/fileModules/common.js";
import { dicomStoragePackagingService } from "../dicom/DicomStoragePackagingService.js";
import {
	GCM_AUTH_TAG_LENGTH,
	IV_LENGTH,
	isEncryptionKidRevoked,
	removePartialFile,
	resolveBackupCandidateKeys,
	resolveEncryptionKeyWithKid,
} from "./backupCryptoUtils.js";

const logger = createApiLogger("mediaVaultSync");

export const MEDIA_VAULT_FORMAT = "DENTE_MEDIA_VAULT_V1";
export const MEDIA_BLOB_MAGIC = Buffer.from("DENTEMV1", "ascii");
const MEDIA_BLOB_BASE_HEADER_LEN = 24; // 8B magic + 12B IV + 4B flags
const MEDIA_BLOB_FLAG_HAS_KID = 0x01;
const MEDIA_BLOB_MAX_KID_LEN = 128;
const STREAM_HIGH_WATER_MARK = 64 * 1024;
const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaRootKind = "uploads" | "dicom" | "scans";

export interface MediaVaultEntry {
	readonly vaultKey: string;
	readonly rootKind: MediaRootKind;
	readonly relativePath: string;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly mtimeMs: number;
	readonly blobFilename: string;
	readonly kid: string;
	readonly deduplicated: boolean;
}

export interface MediaVaultManifest {
	readonly format: typeof MEDIA_VAULT_FORMAT;
	readonly version: 1;
	readonly organizationId: string;
	readonly archiveFilename: string;
	readonly createdAt: string;
	readonly totalFiles: number;
	readonly uploadedFiles: number;
	readonly deduplicatedFiles: number;
	readonly totalBytes: number;
	readonly entries: readonly MediaVaultEntry[];
}

export interface CreateMediaVaultBackupOptions {
	readonly archivePath: string;
	readonly uploadsDir?: string | undefined;
	readonly dicomDir?: string | undefined;
	readonly scansDir?: string | undefined;
	readonly skipDbDiscovery?: boolean | undefined;
	readonly extraUploadRelativePaths?: readonly string[] | undefined;
	readonly extraDicomRelativePaths?: readonly string[] | undefined;
}

export interface CreateMediaVaultBackupResult {
	readonly manifestPath: string;
	readonly totalFiles: number;
	readonly uploadedFiles: number;
	readonly deduplicatedFiles: number;
	readonly totalBytes: number;
}

export interface RestoreMediaVaultOptions {
	readonly archivePath: string;
	readonly manifestPath?: string | undefined;
	readonly expectedOrganizationId: string;
	readonly encryptionKey32Bytes?: Buffer | undefined;
	readonly candidateKeys?: readonly Buffer[] | undefined;
	readonly uploadsDir?: string | undefined;
	readonly dicomDir?: string | undefined;
	readonly scansDir?: string | undefined;
}

export interface RestoreMediaVaultResult {
	readonly manifestFound: boolean;
	readonly manifestPath: string;
	readonly restoredFiles: number;
	readonly skippedUnchangedFiles: number;
	readonly bytesRestored: number;
}

export class MediaVaultPathTraversalError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MediaVaultPathTraversalError";
	}
}

function defaultScansBaseDir(): string {
	return path.resolve(process.cwd(), "storage", "scans");
}

export function getMediaManifestPathForArchive(archivePath: string): string {
	return `${archivePath}.media-manifest.json`;
}

export function getMediaVaultDirForBackup(
	archivePath: string,
	organizationId: string,
): string {
	const dir = path.dirname(archivePath);
	const orgTag = path.basename(organizationId);
	return path.join(dir, "media-vault", `org_${orgTag}`);
}

function normalizePosixRelativePath(rawRel: string): string {
	return rawRel.replace(/\\/g, "/");
}

/**
 * Жёсткая проверка tenant-jail: запрещает absolute paths, `..`, нулевые байты,
 * Windows drive letters и symlink-побеги за пределы корня.
 */
export function resolveSafeVaultTarget(
	rootDir: string,
	rawRelativePath: string,
): { resolvedPath: string; normalizedRelativePath: string } {
	if (!rawRelativePath || typeof rawRelativePath !== "string") {
		throw new MediaVaultPathTraversalError(
			"Empty relative path in media vault entry",
		);
	}
	if (rawRelativePath.includes("\0")) {
		throw new MediaVaultPathTraversalError(
			"Null byte detected in media vault relative path",
		);
	}
	const posix = normalizePosixRelativePath(rawRelativePath.trim());
	if (
		posix.startsWith("/") ||
		posix.startsWith("\\") ||
		/^[a-zA-Z]:/.test(posix) ||
		path.isAbsolute(rawRelativePath)
	) {
		throw new MediaVaultPathTraversalError(
			`Absolute path disallowed in media vault: ${rawRelativePath}`,
		);
	}
	const segments = posix.split("/").filter((seg) => seg.length > 0);
	if (segments.length === 0) {
		throw new MediaVaultPathTraversalError(
			`Invalid empty segments in media vault path: ${rawRelativePath}`,
		);
	}
	for (const seg of segments) {
		if (seg === "." || seg === ".." || seg.includes("..")) {
			throw new MediaVaultPathTraversalError(
				`Path traversal segment disallowed in media vault: ${rawRelativePath}`,
			);
		}
	}

	const normalizedRelativePath = segments.join("/");
	const resolvedRoot = path.resolve(rootDir);
	const resolvedPath = path.resolve(resolvedRoot, ...segments);
	if (
		resolvedPath !== resolvedRoot &&
		!resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)
	) {
		throw new MediaVaultPathTraversalError(
			`Resolved path escapes root jail: ${rawRelativePath}`,
		);
	}
	return { resolvedPath, normalizedRelativePath };
}

async function assertNoSymlinkInHierarchy(
	rootDir: string,
	targetPath: string,
): Promise<void> {
	const resolvedRoot = path.resolve(rootDir);
	const rel = path.relative(resolvedRoot, targetPath);
	if (rel.startsWith("..") || path.isAbsolute(rel)) {
		throw new MediaVaultPathTraversalError(
			`Target escapes root during symlink check: ${targetPath}`,
		);
	}
	const parts = rel.split(path.sep).filter((p) => p.length > 0);
	let current = resolvedRoot;
	for (const part of parts) {
		current = path.join(current, part);
		try {
			const lst = await fsp.lstat(current);
			if (lst.isSymbolicLink()) {
				throw new MediaVaultPathTraversalError(
					`Symbolic link disallowed inside tenant media jail: ${current}`,
				);
			}
		} catch (err) {
			if (err instanceof MediaVaultPathTraversalError) throw err;
			const code =
				isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
			if (code === "ENOENT") {
				break;
			}
			throw err;
		}
	}
}

async function computeFileSha256AndSizeStream(
	filePath: string,
): Promise<{ sha256: string; sizeBytes: number; mtimeMs: number }> {
	const stat = await fsp.lstat(filePath);
	if (stat.isSymbolicLink()) {
		throw new MediaVaultPathTraversalError(
			`Symbolic link media file is not allowed: ${filePath}`,
		);
	}
	if (!stat.isFile()) {
		throw new Error(`Media vault entry is not a regular file: ${filePath}`);
	}
	const hash = crypto.createHash("sha256");
	let bytesSeen = 0;
	const stream = fs.createReadStream(filePath, {
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	for await (const chunk of stream) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		hash.update(buf);
		bytesSeen += buf.length;
	}
	return {
		sha256: hash.digest("hex"),
		sizeBytes: bytesSeen,
		mtimeMs: Math.trunc(stat.mtimeMs),
	};
}

function buildMediaBlobAad(
	organizationId: string,
	sha256: string,
	sizeBytes: number,
): Buffer {
	return Buffer.from(
		`${MEDIA_VAULT_FORMAT}:${organizationId}:${sha256}:${sizeBytes}`,
		"utf8",
	);
}

function buildMediaBlobHeader(iv: Buffer, kid: string): Buffer {
	const kidBytes = Buffer.from(kid.slice(0, MEDIA_BLOB_MAX_KID_LEN), "utf8");
	const flags =
		kidBytes.length > 0
			? MEDIA_BLOB_FLAG_HAS_KID | ((kidBytes.length & 0xff) << 8)
			: 0;
	const base = Buffer.alloc(MEDIA_BLOB_BASE_HEADER_LEN);
	MEDIA_BLOB_MAGIC.copy(base, 0);
	iv.copy(base, 8);
	base.writeUInt32BE(flags >>> 0, 20);
	return kidBytes.length > 0 ? Buffer.concat([base, kidBytes]) : base;
}

async function encryptMediaFileStreaming(params: {
	readonly sourcePath: string;
	readonly targetBlobPath: string;
	readonly organizationId: string;
	readonly sha256: string;
	readonly sizeBytes: number;
	readonly encryptionKey: Buffer;
	readonly kid: string;
}): Promise<void> {
	const {
		sourcePath,
		targetBlobPath,
		organizationId,
		sha256,
		sizeBytes,
		encryptionKey,
		kid,
	} = params;
	const partPath = `${targetBlobPath}.part`;
	const iv = crypto.randomBytes(IV_LENGTH);
	const headerBuf = buildMediaBlobHeader(iv, kid);
	const aad = buildMediaBlobAad(organizationId, sha256, sizeBytes);

	const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
	cipher.setAAD(aad);

	const outStream = fs.createWriteStream(partPath, {
		flags: "w",
		mode: 0o600,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	outStream.write(headerBuf);

	try {
		const readStream = fs.createReadStream(sourcePath, {
			highWaterMark: STREAM_HIGH_WATER_MARK,
		});
		await pipeline(readStream, cipher, outStream);
		const authTag = cipher.getAuthTag();
		await fsp.appendFile(partPath, authTag);
		const fh = await fsp.open(partPath, "r+");
		try {
			await fh.sync();
		} finally {
			await fh.close();
		}
		await fsp.rename(partPath, targetBlobPath);
	} catch (err) {
		removePartialFile(partPath);
		throw err;
	}
}

async function decryptMediaBlobWithKey(params: {
	readonly blobPath: string;
	readonly targetPath: string;
	readonly organizationId: string;
	readonly expectedSha256: string;
	readonly expectedSizeBytes: number;
	readonly decryptionKey: Buffer;
	readonly headerLen: number;
	readonly iv: Buffer;
	readonly authTag: Buffer;
	readonly fileSize: number;
}): Promise<void> {
	const {
		blobPath,
		targetPath,
		organizationId,
		expectedSha256,
		expectedSizeBytes,
		decryptionKey,
		headerLen,
		iv,
		authTag,
		fileSize,
	} = params;

	const partPath = `${targetPath}.part`;
	const aad = buildMediaBlobAad(
		organizationId,
		expectedSha256,
		expectedSizeBytes,
	);
	const decipher = crypto.createDecipheriv("aes-256-gcm", decryptionKey, iv);
	decipher.setAAD(aad);
	decipher.setAuthTag(authTag);

	const sha256Hash = crypto.createHash("sha256");
	let bytesDecrypted = 0;
	const digestTransform = new Transform({
		transform(chunk, _encoding, callback) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			sha256Hash.update(buf);
			bytesDecrypted += buf.length;
			callback(null, buf);
		},
	});

	const readStream = fs.createReadStream(blobPath, {
		start: headerLen,
		end: fileSize - GCM_AUTH_TAG_LENGTH - 1,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});
	const writeStream = fs.createWriteStream(partPath, {
		flags: "w",
		mode: 0o600,
		highWaterMark: STREAM_HIGH_WATER_MARK,
	});

	try {
		await pipeline(readStream, decipher, digestTransform, writeStream);
		const actualSha256 = sha256Hash.digest("hex");
		if (
			actualSha256 !== expectedSha256 ||
			bytesDecrypted !== expectedSizeBytes
		) {
			throw new Error(
				`Media vault blob integrity mismatch (expected sha256=${expectedSha256.slice(0, 12)} bytes=${expectedSizeBytes}, got sha256=${actualSha256.slice(0, 12)} bytes=${bytesDecrypted})`,
			);
		}
		const fh = await fsp.open(partPath, "r+");
		try {
			await fh.sync();
		} finally {
			await fh.close();
		}
		await fsp.rename(partPath, targetPath);
	} catch (err) {
		readStream.destroy();
		writeStream.destroy();
		removePartialFile(partPath);
		throw err;
	}
}

async function readEncryptedMediaBlobHeader(blobPath: string): Promise<{
	readonly headerLen: number;
	readonly iv: Buffer;
	readonly authTag: Buffer;
	readonly kid: string | null;
	readonly fileSize: number;
}> {
	const stat = await fsp.stat(blobPath);
	if (stat.size < MEDIA_BLOB_BASE_HEADER_LEN + GCM_AUTH_TAG_LENGTH) {
		throw new Error(`Corrupted encrypted media blob: ${blobPath}`);
	}
	const base = Buffer.alloc(MEDIA_BLOB_BASE_HEADER_LEN);
	const fh = await fsp.open(blobPath, "r");
	try {
		await fh.read(base, 0, MEDIA_BLOB_BASE_HEADER_LEN, 0);
		const magic = base.subarray(0, 8).toString("ascii");
		if (magic !== "DENTEMV1") {
			throw new Error(`Invalid encrypted media blob magic: ${magic}`);
		}
		const flags = base.readUInt32BE(20);
		let headerLen = MEDIA_BLOB_BASE_HEADER_LEN;
		let kid: string | null = null;
		if ((flags & MEDIA_BLOB_FLAG_HAS_KID) !== 0) {
			const kidLen = (flags >>> 8) & 0xff;
			if (kidLen < 1 || kidLen > MEDIA_BLOB_MAX_KID_LEN) {
				throw new Error("Corrupted media blob header: invalid kid length");
			}
			headerLen = MEDIA_BLOB_BASE_HEADER_LEN + kidLen;
			if (stat.size < headerLen + GCM_AUTH_TAG_LENGTH) {
				throw new Error("Corrupted encrypted media blob header bounds");
			}
			const kidBuf = Buffer.alloc(kidLen);
			await fh.read(kidBuf, 0, kidLen, MEDIA_BLOB_BASE_HEADER_LEN);
			kid = kidBuf.toString("utf8");
		}
		const authTag = Buffer.alloc(GCM_AUTH_TAG_LENGTH);
		await fh.read(
			authTag,
			0,
			GCM_AUTH_TAG_LENGTH,
			stat.size - GCM_AUTH_TAG_LENGTH,
		);
		return {
			headerLen,
			iv: base.subarray(8, 20),
			authTag,
			kid,
			fileSize: stat.size,
		};
	} finally {
		await fh.close();
	}
}

async function walkRegularFilesRecursive(
	rootDir: string,
	subPath = "",
): Promise<string[]> {
	const targetDir = subPath ? path.join(rootDir, subPath) : rootDir;
	let entries: fs.Dirent[];
	try {
		const lst = await fsp.lstat(targetDir);
		if (lst.isSymbolicLink() || !lst.isDirectory()) return [];
		entries = await fsp.readdir(targetDir, { withFileTypes: true });
	} catch (err) {
		const code =
			isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
		if (code === "ENOENT" || code === "ENOTDIR") return [];
		throw err;
	}

	const collected: string[] = [];
	const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
	for (const entry of sorted) {
		if (entry.isSymbolicLink()) continue;
		const rel = subPath ? `${subPath}/${entry.name}` : entry.name;
		if (entry.isDirectory()) {
			const nested = await walkRegularFilesRecursive(rootDir, rel);
			collected.push(...nested);
		} else if (entry.isFile() && !entry.name.endsWith(".part")) {
			collected.push(normalizePosixRelativePath(rel));
		}
	}
	return collected;
}

interface DiscoveredMediaSource {
	readonly rootKind: MediaRootKind;
	readonly rootDir: string;
	readonly relativePath: string;
	readonly sourcePath: string;
}

function normalizeCandidateRelativeUnderRoot(
	rootDir: string,
	storedPath: string,
): string | null {
	const trimmed = storedPath.trim();
	if (!trimmed || trimmed.includes("\0")) return null;
	if (!path.isAbsolute(trimmed)) {
		return normalizePosixRelativePath(trimmed);
	}
	const resolvedRoot = path.resolve(rootDir);
	const resolvedCandidate = path.resolve(trimmed);
	if (resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)) {
		return normalizePosixRelativePath(
			path.relative(resolvedRoot, resolvedCandidate),
		);
	}
	return null;
}

async function discoverTenantMediaSources(
	organizationId: string,
	options: CreateMediaVaultBackupOptions,
): Promise<DiscoveredMediaSource[]> {
	const uploadsRoot = path.resolve(options.uploadsDir ?? UPLOADS_DIR);
	const dicomRoot = path.resolve(
		options.dicomDir ?? dicomStoragePackagingService.getSystemStorageDir(),
	);
	const scansRoot = path.resolve(options.scansDir ?? defaultScansBaseDir());
	const orgScansRoot = path.join(scansRoot, path.basename(organizationId));

	const discovered = new Map<string, DiscoveredMediaSource>();
	const addCandidate = async (
		rootKind: MediaRootKind,
		rootDir: string,
		rawRel: string,
	): Promise<void> => {
		try {
			const { resolvedPath, normalizedRelativePath } = resolveSafeVaultTarget(
				rootDir,
				rawRel,
			);
			await assertNoSymlinkInHierarchy(rootDir, resolvedPath);
			const st = await fsp.lstat(resolvedPath);
			if (!st.isFile() || st.isSymbolicLink()) return;
			const key = `${rootKind}:${normalizedRelativePath}`;
			if (!discovered.has(key)) {
				discovered.set(key, {
					rootKind,
					rootDir,
					relativePath: normalizedRelativePath,
					sourcePath: resolvedPath,
				});
			}
		} catch (err) {
			if (err instanceof MediaVaultPathTraversalError) {
				logger.warn(
					{ err: err.message, organizationId, rootKind, rawRel },
					"Rejected suspicious media source path outside tenant jail",
				);
				return;
			}
			const code =
				isPlainRecord(err) && typeof err.code === "string" ? err.code : "";
			if (code !== "ENOENT") {
				logger.debug(
					{ err: safeLogError(err), organizationId, rootKind, rawRel },
					"Skipping inaccessible media source during discovery",
				);
			}
		}
	};

	const uploadRelPaths = new Set<string>(
		options.extraUploadRelativePaths ?? [],
	);
	const dicomRelPaths = new Set<string>(
		options.extraDicomRelativePaths ?? [],
	);

	// 1. DB discovery for tenant-scoped attachments & DICOM studies (uploads & system DICOM roots are shared across clinics)
	if (!options.skipDbDiscovery && UUID_REGEX.test(organizationId)) {
		try {
			const dbMedia = await withTenantReadCtx(organizationId, async (tx) => {
				const attachmentRows = await tx
					.select({ storagePath: attachments.storagePath })
					.from(attachments)
					.where(eq(attachments.organizationId, organizationId));
				const dicomRows = await tx
					.select({ storagePath: imagingStudies.storagePath })
					.from(imagingStudies)
					.where(eq(imagingStudies.organizationId, organizationId));
				return { attachmentRows, dicomRows };
			});

			for (const row of dbMedia.attachmentRows) {
				const rel = normalizeCandidateRelativeUnderRoot(
					uploadsRoot,
					row.storagePath,
				);
				if (rel) uploadRelPaths.add(rel);
			}
			for (const row of dbMedia.dicomRows) {
				if (!row.storagePath) continue;
				const rel = normalizeCandidateRelativeUnderRoot(
					dicomRoot,
					row.storagePath,
				);
				if (!rel) continue;
				const { resolvedPath } = resolveSafeVaultTarget(dicomRoot, rel);
				try {
					const st = await fsp.lstat(resolvedPath);
					if (st.isDirectory()) {
						const nested = await walkRegularFilesRecursive(dicomRoot, rel);
						for (const childRel of nested) dicomRelPaths.add(childRel);
					} else if (st.isFile()) {
						dicomRelPaths.add(rel);
					}
				} catch (dicomStatErr) {
					logger.debug(
						{ err: safeLogError(dicomStatErr), organizationId, rel },
						"DICOM storage path not found on local host",
					);
				}
			}
		} catch (dbErr) {
			logger.warn(
				{ err: safeLogError(dbErr), organizationId },
				"Failed to query tenant attachment/DICOM metadata for media vault sync",
			);
		}
	}

	// Org-scoped subdirectories under uploads/dicom (if present)
	for (const rel of await walkRegularFilesRecursive(
		uploadsRoot,
		path.basename(organizationId),
	)) {
		uploadRelPaths.add(rel);
	}
	for (const rel of await walkRegularFilesRecursive(
		dicomRoot,
		path.basename(organizationId),
	)) {
		dicomRelPaths.add(rel);
	}

	for (const rel of uploadRelPaths) {
		await addCandidate("uploads", uploadsRoot, rel);
	}
	for (const rel of dicomRelPaths) {
		// extraDicomRelativePaths might point to a directory or file
		try {
			const { resolvedPath } = resolveSafeVaultTarget(dicomRoot, rel);
			const st = await fsp.lstat(resolvedPath);
			if (st.isDirectory()) {
				for (const nestedRel of await walkRegularFilesRecursive(
					dicomRoot,
					rel,
				)) {
					await addCandidate("dicom", dicomRoot, nestedRel);
				}
				continue;
			}
		} catch (dirStatErr) {
			logger.debug(
				{ err: safeLogError(dirStatErr), organizationId, rel },
				"Extra DICOM candidate path not readable as dir",
			);
		}
		await addCandidate("dicom", dicomRoot, rel);
	}

	// 3. 3D Scans root is strictly jailed per-org: storage/scans/<orgId>/<sessionId>/...
	for (const rel of await walkRegularFilesRecursive(orgScansRoot)) {
		await addCandidate("scans", orgScansRoot, rel);
	}

	return [...discovered.values()].sort((a, b) =>
		`${a.rootKind}:${a.relativePath}`.localeCompare(
			`${b.rootKind}:${b.relativePath}`,
		),
	);
}

/**
 * Потоково синхронизирует бинарные корни клиники (`uploads`, `dicom`, `scans`) в
 * инкрементальный зашифрованный `media-vault` рядом с `.dentalbackup`:
 * - строго `concurrency = 1` (бережно к 5400 RPM HDD);
 * - строго `fs.createReadStream` (0 `fs.readFileSync`);
 * - content-addressed SHA-256 дедупликация неизменённых файлов.
 */
export async function createTenantMediaVaultBackup(
	organizationId: string,
	options: CreateMediaVaultBackupOptions,
): Promise<CreateMediaVaultBackupResult> {
	const keyResult = resolveEncryptionKeyWithKid();
	if ("error" in keyResult) {
		throw new Error(keyResult.error);
	}

	const manifestPath = getMediaManifestPathForArchive(options.archivePath);
	const vaultDir = getMediaVaultDirForBackup(
		options.archivePath,
		organizationId,
	);
	await fsp.mkdir(vaultDir, { recursive: true });

	const sources = await discoverTenantMediaSources(organizationId, options);
	const entries: MediaVaultEntry[] = [];
	let uploadedFiles = 0;
	let deduplicatedFiles = 0;
	let totalBytes = 0;

	// Строгая последовательная обработка (concurrency = 1) для 5400 RPM HDD и низкого V8 Heap.
	for (const src of sources) {
		const { sha256, sizeBytes, mtimeMs } = await computeFileSha256AndSizeStream(
			src.sourcePath,
		);
		const blobFilename = `${sha256}_${sizeBytes}.enc`;
		const blobPath = path.join(vaultDir, blobFilename);
		const minValidBlobSize =
			MEDIA_BLOB_BASE_HEADER_LEN + GCM_AUTH_TAG_LENGTH;

		let alreadyInVault = false;
		try {
			const blobStat = await fsp.stat(blobPath);
			if (blobStat.isFile() && blobStat.size >= minValidBlobSize) {
				alreadyInVault = true;
			}
		} catch (statErr) {
			logger.debug(
				{ err: safeLogError(statErr), blobPath },
				"Media vault blob not cached yet, encrypting stream",
			);
			alreadyInVault = false;
		}

		if (alreadyInVault) {
			deduplicatedFiles += 1;
		} else {
			await encryptMediaFileStreaming({
				sourcePath: src.sourcePath,
				targetBlobPath: blobPath,
				organizationId,
				sha256,
				sizeBytes,
				encryptionKey: keyResult.key,
				kid: keyResult.kid,
			});
			uploadedFiles += 1;
		}

		totalBytes += sizeBytes;
		entries.push({
			vaultKey: `${src.rootKind}:${src.relativePath}`,
			rootKind: src.rootKind,
			relativePath: src.relativePath,
			sha256,
			sizeBytes,
			mtimeMs,
			blobFilename,
			kid: keyResult.kid,
			deduplicated: alreadyInVault,
		});
	}

	const manifest: MediaVaultManifest = {
		format: MEDIA_VAULT_FORMAT,
		version: 1,
		organizationId,
		archiveFilename: path.basename(options.archivePath),
		createdAt: new Date().toISOString(),
		totalFiles: entries.length,
		uploadedFiles,
		deduplicatedFiles,
		totalBytes,
		entries,
	};

	const manifestPartPath = `${manifestPath}.part`;
	await fsp.writeFile(
		manifestPartPath,
		JSON.stringify(manifest, null, 2),
		"utf8",
	);
	await fsp.rename(manifestPartPath, manifestPath);

	return {
		manifestPath,
		totalFiles: entries.length,
		uploadedFiles,
		deduplicatedFiles,
		totalBytes,
	};
}

export function parseMediaVaultManifest(raw: unknown): MediaVaultManifest {
	if (
		!isPlainRecord(raw) ||
		raw.format !== MEDIA_VAULT_FORMAT ||
		raw.version !== 1 ||
		typeof raw.organizationId !== "string" ||
		!Array.isArray(raw.entries)
	) {
		throw new Error("Invalid media-manifest.json format");
	}
	const entries: MediaVaultEntry[] = [];
	for (const item of raw.entries) {
		if (!isPlainRecord(item)) {
			throw new Error("Invalid entry in media-manifest.json");
		}
		const rootKind = item.rootKind;
		if (
			rootKind !== "uploads" &&
			rootKind !== "dicom" &&
			rootKind !== "scans"
		) {
			throw new Error(
				`Unsupported rootKind in media-manifest.json: ${String(rootKind)}`,
			);
		}
		if (
			typeof item.relativePath !== "string" ||
			typeof item.sha256 !== "string" ||
			!/^[a-f0-9]{64}$/i.test(item.sha256) ||
			typeof item.sizeBytes !== "number" ||
			!Number.isFinite(item.sizeBytes) ||
			item.sizeBytes < 0 ||
			typeof item.blobFilename !== "string" ||
			item.blobFilename.includes("/") ||
			item.blobFilename.includes("\\") ||
			item.blobFilename.includes("..")
		) {
			throw new Error("Corrupted entry metadata in media-manifest.json");
		}
		entries.push({
			vaultKey:
				typeof item.vaultKey === "string"
					? item.vaultKey
					: `${rootKind}:${item.relativePath}`,
			rootKind,
			relativePath: item.relativePath,
			sha256: item.sha256.toLowerCase(),
			sizeBytes: item.sizeBytes,
			mtimeMs: typeof item.mtimeMs === "number" ? item.mtimeMs : 0,
			blobFilename: item.blobFilename,
			kid: typeof item.kid === "string" ? item.kid : "",
			deduplicated: Boolean(item.deduplicated),
		});
	}
	return {
		format: MEDIA_VAULT_FORMAT,
		version: 1,
		organizationId: raw.organizationId,
		archiveFilename:
			typeof raw.archiveFilename === "string" ? raw.archiveFilename : "",
		createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
		totalFiles: entries.length,
		uploadedFiles:
			typeof raw.uploadedFiles === "number" ? raw.uploadedFiles : 0,
		deduplicatedFiles:
			typeof raw.deduplicatedFiles === "number" ? raw.deduplicatedFiles : 0,
		totalBytes: typeof raw.totalBytes === "number" ? raw.totalBytes : 0,
		entries,
	};
}

/**
 * Потоково восстанавливает зашифрованный media vault из `media-manifest.json`
 * с проверкой GCM AuthTag, SHA-256 и жёстким tenant-jail (защита от path traversal).
 */
export async function restoreTenantMediaVault(
	options: RestoreMediaVaultOptions,
): Promise<RestoreMediaVaultResult> {
	const manifestPath =
		options.manifestPath ?? getMediaManifestPathForArchive(options.archivePath);
	try {
		await fsp.access(manifestPath);
	} catch (accessErr) {
		logger.debug(
			{ err: safeLogError(accessErr), manifestPath },
			"Media vault manifest not present alongside backup archive",
		);
		return {
			manifestFound: false,
			manifestPath,
			restoredFiles: 0,
			skippedUnchangedFiles: 0,
			bytesRestored: 0,
		};
	}

	const rawText = await fsp.readFile(manifestPath, "utf8");
	const manifest = parseMediaVaultManifest(JSON.parse(rawText));
	if (manifest.organizationId !== options.expectedOrganizationId) {
		throw new Error(
			`Media manifest organization mismatch: expected ${options.expectedOrganizationId}, got ${manifest.organizationId}`,
		);
	}

	const vaultDir = getMediaVaultDirForBackup(
		options.archivePath,
		options.expectedOrganizationId,
	);
	const uploadsRoot = path.resolve(options.uploadsDir ?? UPLOADS_DIR);
	const dicomRoot = path.resolve(
		options.dicomDir ?? dicomStoragePackagingService.getSystemStorageDir(),
	);
	const scansRoot = path.join(
		path.resolve(options.scansDir ?? defaultScansBaseDir()),
		path.basename(options.expectedOrganizationId),
	);

	const rootByKind: Record<MediaRootKind, string> = {
		uploads: uploadsRoot,
		dicom: dicomRoot,
		scans: scansRoot,
	};

	let restoredFiles = 0;
	let skippedUnchangedFiles = 0;
	let bytesRestored = 0;

	for (const entry of manifest.entries) {
		const targetRoot = rootByKind[entry.rootKind];
		const { resolvedPath: targetPath } = resolveSafeVaultTarget(
			targetRoot,
			entry.relativePath,
		);
		await assertNoSymlinkInHierarchy(targetRoot, targetPath);

		// Пропускаем уже существующий идентичный файл по SHA-256 + размеру
		try {
			const existing = await computeFileSha256AndSizeStream(targetPath);
			if (
				existing.sha256 === entry.sha256 &&
				existing.sizeBytes === entry.sizeBytes
			) {
				skippedUnchangedFiles += 1;
				continue;
			}
		} catch (err) {
			if (err instanceof MediaVaultPathTraversalError) throw err;
			// File missing or differs — proceed with restore
		}

		const { resolvedPath: blobPath } = resolveSafeVaultTarget(
			vaultDir,
			entry.blobFilename,
		);
		const blobMeta = await readEncryptedMediaBlobHeader(blobPath);
		const preferredKid = blobMeta.kid ?? (entry.kid || null);
		if (preferredKid && isEncryptionKidRevoked(preferredKid)) {
			throw new Error(
				`Media blob key "${preferredKid}" is revoked in KeyRing`,
			);
		}

		const seen = new Set<string>();
		const keysToTry: Buffer[] = [];
		const pushKey = (buf: Buffer | undefined): void => {
			if (!buf) return;
			const hex = buf.toString("hex");
			if (seen.has(hex)) return;
			seen.add(hex);
			keysToTry.push(buf);
		};
		for (const k of resolveBackupCandidateKeys(
			options.encryptionKey32Bytes,
			preferredKid,
		)) {
			pushKey(k);
		}
		for (const k of options.candidateKeys ?? []) {
			pushKey(k);
		}
		if (keysToTry.length === 0) {
			throw new Error("No valid decryption key available for media vault");
		}

		await fsp.mkdir(path.dirname(targetPath), { recursive: true });
		await assertNoSymlinkInHierarchy(targetRoot, targetPath);

		let lastErr: unknown;
		let restored = false;
		for (const key of keysToTry) {
			try {
				await decryptMediaBlobWithKey({
					blobPath,
					targetPath,
					organizationId: options.expectedOrganizationId,
					expectedSha256: entry.sha256,
					expectedSizeBytes: entry.sizeBytes,
					decryptionKey: key,
					headerLen: blobMeta.headerLen,
					iv: blobMeta.iv,
					authTag: blobMeta.authTag,
					fileSize: blobMeta.fileSize,
				});
				restored = true;
				break;
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), blobPath, organizationId: options.expectedOrganizationId },
					"Media vault blob candidate key attempt failed; trying next key",
				);
				lastErr = err;
			}
		}
		if (!restored) {
			throw lastErr instanceof Error
				? lastErr
				: new Error("Failed to decrypt media vault entry");
		}

		restoredFiles += 1;
		bytesRestored += entry.sizeBytes;
	}

	return {
		manifestFound: true,
		manifestPath,
		restoredFiles,
		skippedUnchangedFiles,
		bytesRestored,
	};
}

/**
 * Потоково проверяет расшифровку (AES-256-GCM AuthTag) и SHA-256 контрольную
 * сумму зашифрованного блоба из Media Vault без записи на диск и без `readFileSync`.
 */
export async function verifyMediaVaultBlobSha256Streaming(params: {
	readonly blobPath: string;
	readonly organizationId: string;
	readonly entry: MediaVaultEntry;
	readonly encryptionKey32Bytes: Buffer;
	readonly candidateKeys?: readonly Buffer[] | undefined;
}): Promise<{ readonly verified: boolean; readonly bytesDecrypted: number; readonly actualSha256: string }> {
	const blobMeta = await readEncryptedMediaBlobHeader(params.blobPath);
	const preferredKid = blobMeta.kid ?? (params.entry.kid || null);
	if (preferredKid && isEncryptionKidRevoked(preferredKid)) {
		throw new Error(`Media blob key "${preferredKid}" is revoked in KeyRing`);
	}

	const seen = new Set<string>();
	const keysToTry: Buffer[] = [];
	const pushKey = (buf: Buffer | undefined): void => {
		if (!buf) return;
		const hex = buf.toString("hex");
		if (seen.has(hex)) return;
		seen.add(hex);
		keysToTry.push(buf);
	};
	for (const k of resolveBackupCandidateKeys(params.encryptionKey32Bytes, preferredKid)) {
		pushKey(k);
	}
	for (const k of params.candidateKeys ?? []) {
		pushKey(k);
	}
	if (keysToTry.length === 0) {
		throw new Error("No valid decryption key available for media vault verification");
	}

	const aad = buildMediaBlobAad(
		params.organizationId,
		params.entry.sha256,
		params.entry.sizeBytes,
	);

	let lastErr: unknown;
	for (const decryptionKey of keysToTry) {
		const decipher = crypto.createDecipheriv("aes-256-gcm", decryptionKey, blobMeta.iv);
		decipher.setAAD(aad);
		decipher.setAuthTag(blobMeta.authTag);

		const sha256Hash = crypto.createHash("sha256");
		let bytesDecrypted = 0;
		const sink = new Writable({
			write(chunk, _encoding, callback) {
				const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
				sha256Hash.update(buf);
				bytesDecrypted += buf.length;
				callback();
			},
		});

		const readStream = fs.createReadStream(params.blobPath, {
			start: blobMeta.headerLen,
			end: blobMeta.fileSize - GCM_AUTH_TAG_LENGTH - 1,
			highWaterMark: STREAM_HIGH_WATER_MARK,
		});

		try {
			await pipeline(readStream, decipher, sink);
			const actualSha256 = sha256Hash.digest("hex");
			const verified =
				actualSha256 === params.entry.sha256 &&
				bytesDecrypted === params.entry.sizeBytes;
			return { verified, bytesDecrypted, actualSha256 };
		} catch (err) {
			readStream.destroy();
			sink.destroy();
			lastErr = err;
		}
	}

	throw lastErr instanceof Error
		? lastErr
		: new Error("Failed to verify media vault blob integrity");
}
