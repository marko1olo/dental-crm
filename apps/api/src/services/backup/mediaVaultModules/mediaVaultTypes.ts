export const MEDIA_VAULT_FORMAT = "DENTE_MEDIA_VAULT_V1";
export const MEDIA_BLOB_MAGIC = Buffer.from("DENTEMV1", "ascii");
export const MEDIA_BLOB_BASE_HEADER_LEN = 24; // 8B magic + 12B IV + 4B flags
export const MEDIA_BLOB_FLAG_HAS_KID = 0x01;
export const MEDIA_BLOB_MAX_KID_LEN = 128;
export const STREAM_HIGH_WATER_MARK = 64 * 1024;
export const UUID_REGEX =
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

export interface DiscoveredMediaSource {
	readonly rootKind: MediaRootKind;
	readonly rootDir: string;
	readonly relativePath: string;
	readonly sourcePath: string;
}

export class MediaVaultPathTraversalError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MediaVaultPathTraversalError";
	}
}
