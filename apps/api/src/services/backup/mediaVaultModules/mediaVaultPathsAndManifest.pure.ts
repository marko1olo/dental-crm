import path from "node:path";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	MEDIA_VAULT_FORMAT,
	type MediaRootKind,
	type MediaVaultEntry,
	type MediaVaultManifest,
	MediaVaultPathTraversalError,
} from "./mediaVaultTypes.js";

export function defaultScansBaseDir(): string {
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

export function normalizePosixRelativePath(rawRel: string): string {
	return rawRel.replace(/\\/g, "/");
}

/**
 * Жёсткая проверка tenant-jail: запрещает absolute paths, `..`, нулевые байты,
 * Windows drive letters и побеги за пределы корня.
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

export function normalizeCandidateRelativeUnderRoot(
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

export type { MediaRootKind };
