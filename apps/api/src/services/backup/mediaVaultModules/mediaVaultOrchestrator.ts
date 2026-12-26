import fsp from "node:fs/promises";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { UPLOADS_DIR } from "../../../routes/fileModules/common.js";
import { dicomStoragePackagingService } from "../../dicom/DicomStoragePackagingService.js";
import {
	GCM_AUTH_TAG_LENGTH,
	isEncryptionKidRevoked,
	resolveEncryptionKeyWithKid,
} from "../backupCryptoUtils.js";
import {
	computeFileSha256AndSizeStream,
	decryptMediaBlobWithKey,
	encryptMediaFileStreaming,
	readEncryptedMediaBlobHeader,
} from "./mediaVaultCryptoStream.js";
import { collectMediaDecryptionKeys } from "./mediaVaultBlobVerify.js";
import {
	assertNoSymlinkInHierarchy,
	discoverTenantMediaSources,
} from "./mediaVaultDiscovery.js";
import {
	defaultScansBaseDir,
	getMediaManifestPathForArchive,
	getMediaVaultDirForBackup,
	parseMediaVaultManifest,
	resolveSafeVaultTarget,
} from "./mediaVaultPathsAndManifest.pure.js";
import {
	type CreateMediaVaultBackupOptions,
	type CreateMediaVaultBackupResult,
	MEDIA_BLOB_BASE_HEADER_LEN,
	MEDIA_VAULT_FORMAT,
	type MediaRootKind,
	type MediaVaultEntry,
	type MediaVaultManifest,
	MediaVaultPathTraversalError,
	type RestoreMediaVaultOptions,
	type RestoreMediaVaultResult,
} from "./mediaVaultTypes.js";

const logger = createApiLogger("mediaVaultSync");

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
		const { sha256, sizeBytes, mtimeMs } =
			await computeFileSha256AndSizeStream(src.sourcePath);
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
	const manifestPayload = JSON.stringify(manifest, null, 2);
	let manifestFh: fsp.FileHandle | null = null;
	try {
		manifestFh = await fsp.open(manifestPartPath, "w", 0o600);
		await manifestFh.writeFile(manifestPayload, "utf8");
		await manifestFh.sync();
		await manifestFh.close();
		manifestFh = null;
		await fsp.rename(manifestPartPath, manifestPath);
	} catch (manifestErr) {
		if (manifestFh) {
			try {
				await manifestFh.close();
			} catch (closeErr) {
				logger.debug(
					{ err: safeLogError(closeErr), manifestPartPath },
					"Failed to close partial media vault manifest handle",
				);
			}
		}
		try {
			await fsp.unlink(manifestPartPath);
		} catch (unlinkErr) {
			logger.debug(
				{ err: safeLogError(unlinkErr), manifestPartPath },
				"Failed to unlink partial media vault manifest",
			);
		}
		throw manifestErr;
	}

	return {
		manifestPath,
		totalFiles: entries.length,
		uploadedFiles,
		deduplicatedFiles,
		totalBytes,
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

	const MAX_MEDIA_MANIFEST_BYTES = 64 * 1024 * 1024;
	const manifestStat = await fsp.lstat(manifestPath);
	if (manifestStat.isSymbolicLink()) {
		throw new MediaVaultPathTraversalError(
			`Symbolic link media manifest is disallowed: ${manifestPath}`,
		);
	}
	if (!manifestStat.isFile() || manifestStat.size > MAX_MEDIA_MANIFEST_BYTES) {
		throw new Error(
			`Invalid media manifest file size (${manifestStat.size} bytes, limit ${MAX_MEDIA_MANIFEST_BYTES})`,
		);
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
			logger.debug(
				{ err: safeLogError(err), targetPath },
				"Existing media target missing or unreadable; restoring from vault",
			);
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

		const keysToTry = collectMediaDecryptionKeys(
			options.encryptionKey32Bytes,
			preferredKid,
			options.candidateKeys,
		);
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
					{
						err: safeLogError(err),
						blobPath,
						organizationId: options.expectedOrganizationId,
					},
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
